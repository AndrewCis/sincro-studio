import { useEffect, useRef, useState } from "react";
import type {
  DesktopQcEvaluateRequest,
  DesktopQcExportFormat,
  DesktopQcExportRequest,
  DesktopQcExportResult,
  DesktopStudioCue
} from "../../desktop/src/contracts.js";
import {
  formatQcTimecode,
  type QcProfile,
  type QcReport
} from "../../../packages/subtitle-core/src/index.js";
import { friendlyErrorMessage } from "./errors.js";
import { Icon } from "./icons.js";
import { useModalFocus } from "./use-modal-focus.js";
import type { UiLanguage } from "./i18n.js";
import { QC_UI_COPY } from "./qc-i18n.js";
import {
  fillQcSentence,
  formatQcValue,
  qcCaveatText,
  qcCodeTallies,
  qcExportSuggestedName,
  qcProfileDisplayName,
  qcReportForExport
} from "./qc.js";

/**
 * El reporte de entrega dentro del estudio (P1-14).
 *
 * Dos piezas: un bloque compacto en la columna de herramientas —perfil, recuento y poco más— y el
 * documento entero en una ventana aparte, que es donde caben la tabla, lo que no se comprobó y las
 * advertencias. La invariante 11 pide justamente eso: que lo avanzado no invada la pantalla de
 * trabajo.
 *
 * **Cambiar de perfil vuelve a medir y no recompone.** No es un matiz de implementación: si elegir un
 * perfil más estricto reenvolviera las líneas, el documento diría «0 incidencias» sobre un archivo
 * distinto del que el usuario entregó. Por eso aquí sólo se llama a `evaluateQcDocument`, que no
 * devuelve cues, y el texto se lo dice al usuario en vez de esperar a que lo deduzca.
 */

/**
 * Cuántas incidencias se pintan en la tabla.
 *
 * Un largometraje con un perfil estricto puede pasar del millar, y meterlas todas en el DOM deja la
 * ventana pegajosa justo cuando el usuario la está leyendo. Se recorta la **vista**, nunca el
 * documento: lo exportado las lleva todas, y la interfaz lo dice con `showingFirst` en vez de
 * enseñar una lista incompleta que parece completa.
 */
const VISIBLE_ISSUE_LIMIT = 200;

/** Espera antes de volver a medir. Cada tecla en el estudio cambia los cues; medir cada una sobra. */
const EVALUATION_DEBOUNCE_MS = 350;

type QcPanelStatus = "idle" | "measuring" | "ready" | "failed";

/** El reporte se abre encima del estudio: sin atrapar el foco, el teclado se va a lo de detrás. */
interface QcReportPanelProps {
  language: UiLanguage;
  profiles: readonly QcProfile[];
  selectedProfileId: string;
  cues: DesktopStudioCue[];
  mediaDurationMs: number;
  /** Cadencia del medio, o null cuando no se conoce: entonces el reporte va en milisegundos y lo dice. */
  frameRate: number | null;
  /** Nombre del archivo, **sin ruta** (invariante 8). */
  documentName: string;
  desktopAvailable: boolean;
  open: boolean;
  onOpenChange(open: boolean): void;
  onSelectProfile(id: string): void;
  onEvaluate(request: DesktopQcEvaluateRequest): Promise<QcReport>;
  onExport(request: DesktopQcExportRequest): Promise<DesktopQcExportResult | null>;
  onSeekCue(cueId: number): void;
}

export function QcReportPanel({
  language,
  profiles,
  selectedProfileId,
  cues,
  mediaDurationMs,
  frameRate,
  documentName,
  desktopAvailable,
  open,
  onOpenChange,
  onSelectProfile,
  onEvaluate,
  onExport,
  onSeekCue
}: QcReportPanelProps) {
  const copy = QC_UI_COPY[language];
  /**
   * El reporte se abre encima del estudio. Escape no se le pasa porque el estudio ya lo maneja para
   * todas sus ventanas; atenderlo aquí también cerraría dos cosas de una pulsación.
   */
  const qcModalRef = useRef<HTMLElement | null>(null);
  const [report, setReport] = useState<QcReport | null>(null);
  const [status, setStatus] = useState<QcPanelStatus>("idle");
  const [failure, setFailure] = useState("");
  const [exporting, setExporting] = useState<DesktopQcExportFormat | null>(null);
  const [exportMessage, setExportMessage] = useState("");
  const [exportFailure, setExportFailure] = useState("");
  useModalFocus(qcModalRef, { active: open && report !== null });

  useEffect(() => {
    if (!desktopAvailable || !selectedProfileId) return;
    let cancelled = false;
    setStatus("measuring");
    // Se mide con retraso y no en cada tecla: el documento entero cruza el puente en cada medida.
    const timer = window.setTimeout(() => {
      const request: DesktopQcEvaluateRequest = {
        profileId: selectedProfileId,
        cues,
        frameRate: frameRate === null ? null : { fps: frameRate },
        documentName
      };
      // `exactOptionalPropertyTypes`: una duración ausente se omite, no se manda como `undefined`.
      // Y una duración de cero es lo que devuelve la inspección cuando el contenedor no la declara,
      // así que tampoco viaja: el reporte declara que no pudo comprobar el final del medio en vez de
      // marcar todos los cues.
      if (Number.isFinite(mediaDurationMs) && mediaDurationMs > 0) request.mediaDurationMs = mediaDurationMs;
      onEvaluate(request)
        .then((next) => {
          if (cancelled) return;
          setReport(next);
          setStatus("ready");
          setFailure("");
        })
        .catch((caught: unknown) => {
          if (cancelled) return;
          setReport(null);
          setStatus("failed");
          setFailure(friendlyErrorMessage(caught));
        });
    }, EVALUATION_DEBOUNCE_MS);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [cues, desktopAvailable, documentName, frameRate, mediaDurationMs, onEvaluate, selectedProfileId]);

  // Una medición fallida deja el documento sin reporte. Si la ventana estaba abierta hay que cerrarla
  // de verdad y no sólo dejar de pintarla: con el estado abierto y nada dentro, la tecla Escape del
  // estudio se gastaba en cerrar algo que ya no se veía.
  useEffect(() => {
    if (open && report === null) onOpenChange(false);
  }, [onOpenChange, open, report]);

  async function exportReport(format: DesktopQcExportFormat): Promise<void> {
    if (!report) return;
    setExporting(format);
    setExportMessage("");
    setExportFailure("");
    try {
      const result = await onExport({
        // El nombre del perfil de fábrica sale traducido: el documento lo abre el cliente del usuario.
        report: qcReportForExport(report, copy),
        format,
        interfaceLanguage: language,
        suggestedName: qcExportSuggestedName(documentName)
      });
      // `null` es que el usuario cerró el diálogo de guardado: no es un fallo y no se anuncia como tal.
      if (result) {
        setExportMessage(fillQcSentence(copy.exportSaved, {
          name: result.path.split(/[\\/]/u).at(-1) ?? ""
        }));
      }
    } catch (caught) {
      setExportFailure(friendlyErrorMessage(caught));
    } finally {
      setExporting(null);
    }
  }

  const tallies = report ? qcCodeTallies(report) : [];
  const visibleIssues = report ? report.issues.slice(0, VISIBLE_ISSUE_LIMIT) : [];

  return <>
    <div className="studio-qc">
      <div className="studio-qc-head">
        <strong>{copy.reportTitle}</strong>
        {status === "measuring" && <span className="studio-qc-measuring" role="status">{copy.measuring}</span>}
      </div>
      <label className="studio-qc-profile">
        <span>{copy.profileLabel}</span>
        <select
          value={selectedProfileId}
          disabled={!desktopAvailable || profiles.length === 0}
          onChange={(event) => onSelectProfile(event.target.value)}
        >
          <optgroup label={copy.factoryBadge}>
            {profiles.filter((profile) => profile.origin === "factory").map((profile) =>
              <option key={profile.id} value={profile.id}>{qcProfileDisplayName(copy, language, profile)}</option>)}
          </optgroup>
          {profiles.some((profile) => profile.origin === "user") && <optgroup label={copy.userBadge}>
            {profiles.filter((profile) => profile.origin === "user").map((profile) =>
              <option key={profile.id} value={profile.id}>{profile.name}</option>)}
          </optgroup>}
        </select>
      </label>
      <small className="studio-qc-intro">{copy.reportIntro}</small>
      {status === "failed" && <p className="studio-qc-failed" role="status">{copy.measureFailed} {failure}</p>}
      {report && <div className="studio-qc-counts">
        {/* Severidad con icono y palabra, nunca sólo con el color: es la misma pareja de iconos que
            ya usan las insignias de cada cue —triángulo para el incumplimiento, reloj para el
            consejo—, para que el usuario no tenga que aprender dos vocabularios. */}
        <span className="studio-qc-count blocking">
          <Icon name="warning"/> {fillQcSentence(copy.blockingCount, { n: report.counts.blocking })}
        </span>
        <span className="studio-qc-count advisory">
          <Icon name="clock"/> {fillQcSentence(copy.advisoryCount, { n: report.counts.advisory })}
        </span>
      </div>}
      {report && report.issues.length === 0 && <p className="studio-qc-clean">{copy.cleanTitle}</p>}
      <button
        type="button"
        className="studio-qc-open"
        disabled={!report}
        aria-expanded={open}
        onClick={() => onOpenChange(true)}
      ><Icon name="file"/> {copy.openReport}</button>
    </div>

    {/* El fondo se posiciona respecto a la ventana y no respecto a la columna de herramientas: este
        panel vive dentro de `.studio-tools-scroll`, que es una capa absoluta con su propio scroll, y
        con el posicionamiento heredado la ventana del reporte salía encajada dentro de esa columna
        de 310 px. Ver `.studio-qc-backdrop`. */}
    {open && report && <div className="studio-modal-backdrop studio-qc-backdrop">
      <section className="studio-qc-modal" ref={qcModalRef} role="dialog" aria-modal="true" aria-labelledby="studio-qc-title">
        <header>
          <div>
            <span className="eyebrow">{copy.reportTitle}</span>
            <h2 id="studio-qc-title">{documentName}</h2>
            <p>
              {qcProfileDisplayName(copy, language, report.profile)}
              {" · "}
              {fillQcSentence(copy.cuesExamined, { n: report.cueCount })}
            </p>
          </div>
          <button type="button" autoFocus aria-label={copy.closeReport} onClick={() => onOpenChange(false)}>
            <Icon name="x"/>
          </button>
        </header>

        <div className="studio-qc-modal-scroll">
          <div className="studio-qc-counts">
            <span className="studio-qc-count blocking">
              <Icon name="warning"/> {fillQcSentence(copy.blockingCount, { n: report.counts.blocking })}
            </span>
            <span className="studio-qc-count advisory">
              <Icon name="clock"/> {fillQcSentence(copy.advisoryCount, { n: report.counts.advisory })}
            </span>
            {/* Cuenta hallazgos, así que los nombra como hallazgos —«Demasiadas líneas 3»—, igual
                que la tabla de abajo, la insignia del cue y el documento que se exporta. */}
            {tallies.map((tally) => <span key={tally.code} className="studio-qc-tally">
              {copy.findingNames[tally.code]} <b>{tally.blocking + tally.advisory}</b>
            </span>)}
          </div>

          {/* Aquí sí se nombran las comprobaciones y no los hallazgos: lo que quedó apagado es la
              regla, no un defecto, y «Apagado en este perfil: Demasiadas líneas» diría que se apagó
              el defecto. Es además el nombre con el que el usuario acaba de verlo en la ficha del
              perfil. Ver `codeNames` y `findingNames` en `qc-i18n.ts`. */}
          {(report.uncheckedCodes.length > 0 || report.unverifiableCodes.length > 0) && <section className="studio-qc-block">
            <h3>{copy.notCheckedHeading}</h3>
            {report.uncheckedCodes.length > 0 && <p>
              <b>{copy.uncheckedCodes}</b> {report.uncheckedCodes.map((code) => copy.codeNames[code]).join(", ")}
            </p>}
            {report.unverifiableCodes.length > 0 && <p>
              <b>{copy.unverifiableCodes}</b> {report.unverifiableCodes.map((code) => copy.codeNames[code]).join(", ")}
            </p>}
          </section>}

          <section className="studio-qc-block">
            <h3>{copy.caveatsHeading}</h3>
            <ul className="studio-qc-caveats">
              {report.caveats.map((caveat) => <li key={caveat}>{qcCaveatText(copy, language, report, caveat)}</li>)}
            </ul>
          </section>

          {report.issues.length > 0 && <section className="studio-qc-block">
            <h3>{copy.issuesHeading}</h3>
            <div className="studio-qc-table-scroll">
              <table className="studio-qc-table">
                <thead>
                  <tr>
                    <th scope="col">{copy.columnCue}</th>
                    <th scope="col">{copy.columnIn}</th>
                    <th scope="col">{copy.columnIssue}</th>
                    <th scope="col">{copy.columnMeasured}</th>
                    <th scope="col">{copy.columnLimit}</th>
                    <th scope="col">{copy.columnSeverity}</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleIssues.map((issue, index) => <tr key={`${issue.cueId}-${issue.code}-${index}`}>
                    <td>
                      <button
                        type="button"
                        className="studio-qc-goto"
                        aria-label={fillQcSentence(copy.goToCue, { n: issue.cueId })}
                        onClick={() => {
                          onSeekCue(issue.cueId);
                          onOpenChange(false);
                        }}
                      >{issue.cueId}</button>
                    </td>
                    <td className="studio-qc-time">{formatQcTimecode(issue.startMs, report.frameRate)}</td>
                    {/* La columna se titula «Incidencia»: nombra lo que le pasa a este cue, con las
                        mismas palabras que la insignia del cue y que el CSV y el PDF exportados. */}
                    <td>{copy.findingNames[issue.code]}</td>
                    <td className="studio-qc-time">{formatQcValue(copy, language, issue.measured, issue.unit)}</td>
                    <td className="studio-qc-time">{formatQcValue(copy, language, issue.limit, issue.unit)}</td>
                    <td>
                      <span className={`studio-qc-severity ${issue.severity}`}>
                        <Icon name={issue.severity === "blocking" ? "warning" : "clock"}/>
                        {copy.severityNames[issue.severity]}
                      </span>
                    </td>
                  </tr>)}
                </tbody>
              </table>
            </div>
            {report.issues.length > visibleIssues.length
              && <p className="studio-qc-truncated">{fillQcSentence(copy.showingFirst, { n: visibleIssues.length })}</p>}
          </section>}
        </div>

        {/*
          Exportar queda bloqueado mientras se mide, y no sólo mientras se exporta: la medida se
          lanza con retraso y `report` sigue siendo la ANTERIOR durante esa ventana, así que cambiar
          de perfil y pulsar exportar en menos de medio segundo escribía un documento que decía un
          perfil y traía las incidencias de otro. Es el mismo aval falso de siempre, por la puerta
          del tiempo.
        */}
        <footer>
          <div className="studio-qc-export-state" role="status">
            {exportMessage && <span className="success">{exportMessage}</span>}
            {exportFailure && <span className="error">{copy.exportFailed} {exportFailure}</span>}
          </div>
          <button
            type="button"
            onClick={() => { void exportReport("csv"); }}
            disabled={exporting !== null || !desktopAvailable || status === "measuring"}
          ><Icon name="save"/> {exporting === "csv" ? copy.exporting : copy.exportCsv}</button>
          <button
            type="button"
            className="primary-button"
            onClick={() => { void exportReport("pdf"); }}
            disabled={exporting !== null || !desktopAvailable || status === "measuring"}
          ><Icon name="save"/> {exporting === "pdf" ? copy.exporting : copy.exportPdf}</button>
        </footer>
      </section>
    </div>}
  </>;
}

/** Perfil aplicado, para que el estudio marque cada cue con la severidad que le pone ese perfil. */
export function selectedQcProfile(profiles: readonly QcProfile[], id: string): QcProfile | null {
  return profiles.find((profile) => profile.id === id) ?? null;
}
