import type { ReactElement } from "react";
import type { StartLocalJobRequest } from "../../desktop/src/contracts.js";
import { DEFAULT_TRANSCRIPTION_PRECISION } from "../../../packages/provider-contracts/src/index.js";
import { Icon } from "./icons.js";
import type { HomeUiCopy } from "./home-i18n.js";
import type { UiLanguage } from "./i18n.js";
import { counted } from "./plural.js";
import { fillPrecisionSentence, type PrecisionCopy } from "./precision-i18n.js";
import { fileStem, formatDuration, transcriptionPrecisionNote } from "./presentation.js";
import { hasFailedTranslations, type ExportQueueItem } from "./queue.js";
import { translationTargetsOf } from "../../desktop/src/translation-targets.js";
import type { QueueUiCopy } from "./queue-i18n.js";

/**
 * Las filas de la cola de exportación.
 *
 * ## Por qué vive fuera de `App.tsx`
 *
 * No es una preferencia de organización: es lo que permite **probar esto**. `renderToStaticMarkup`
 * no ejecuta efectos, y `App` pide la cola dentro de un `useEffect`, así que montando la ventana
 * entera un puente que devuelve seis filas produce exactamente el mismo marcado que uno que devuelve
 * cero. Medido: la llamada al proceso principal ni siquiera ocurre.
 *
 * Con las filas en un componente que recibe lo que pinta, P1-08 pasa de comprobar que la cabecera se
 * dibuja a comprobar los seis estados de verdad —pendiente, corriendo, pausado, completado, fallido y
 * completado sin algunas traducciones—, en los nueve idiomas. La casa ya había topado con esto:
 * `tests/queue-failed-translations.test.ts` comprueba el filtro **leyendo el código fuente** porque
 * «vive dentro del componente y montarlo entero costaría mucha más maquinaria».
 *
 * Es una extracción **presentacional y nada más**: no decide, no guarda y no llama al proceso
 * principal. Todo lo que pasa al pulsar algo entra por props, y por eso la ventana sigue siendo la
 * que manda sobre la cola.
 */
export interface QueueListProps {
  items: readonly ExportQueueItem[];
  /** Sólo los dos textos que la fila necesita del diccionario grande. */
  copy: { thisComputer: string; track: string };
  queueCopy: QueueUiCopy;
  /** `studioCopy.review`: el título del botón que abre la revisión. */
  reviewLabel: string;
  /** `audioChannelCopy.channel`: la palabra «canal» en el idioma de la interfaz. */
  channelLabel: string;
  precisionCopy: PrecisionCopy;
  /** Los textos del Inicio: hoy sólo «N bloques guardados». */
  homeCopy: HomeUiCopy;
  language: UiLanguage;
  /**
   * Bloques guardados por fila, de `job:recoverable` (D-100). Una fila que no está aquí no dice nada:
   * no saberlo no es lo mismo que tener cero, y escribir «0 guardados» de un trabajo de Azure sería
   * falso.
   */
  savedBlocks?: Readonly<Record<string, number>>;
  /** Hay algo en marcha que impide tocar esta fila. */
  busy: boolean;
  queueRunning: boolean;
  onOpenFolder(item: ExportQueueItem): void;
  onReview(item: ExportQueueItem): void;
  onRetry(id: string): void;
  onEdit(item: ExportQueueItem): void;
  onRemove(id: string): void;
}

/**
 * Los idiomas de un trabajo, resumidos para la fila. Cadena vacía cuando no se pidió ninguno.
 *
 * Sale de `translationTargetsOf` y no de leer los campos a mano: es la única función que decide qué
 * idiomas tiene un trabajo, y con la forma vieja y la nueva conviviendo, un segundo criterio aquí
 * enseñaría en la fila algo distinto de lo que el trabajo va a hacer.
 */
export function translationTargetsSummary(request: StartLocalJobRequest): string {
  const targets = translationTargetsOf(request);
  return targets.length > 0 ? ` → ${targets.map((target) => target.toUpperCase()).join(", ")}` : "";
}

export function QueueList(props: QueueListProps): ReactElement {
  const { copy, queueCopy, precisionCopy, channelLabel, reviewLabel, busy, queueRunning, homeCopy, language } = props;
  /** «En pausa · 9 bloques guardados»: lo que sobrevive, junto al estado que lo hace importar. */
  const savedSuffix = (item: ExportQueueItem): string => {
    const saved = props.savedBlocks?.[item.id];
    if (saved === undefined || saved <= 0 || (item.status !== "paused" && item.status !== "failed")) return "";
    return ` · ${saved} ${counted(language, saved, homeCopy.savedBlocks)}`;
  };
  return <div className="queue-list">
    {/* La fila terminada a la que le faltan idiomas se marca con `incomplete`: sin clase propia,
        `.queue-item.completed .queue-state` la pintaba blanco sobre verde y el aviso se leía como
        éxito. El icono sigue siendo el check —el trabajo está hecho— y quien cuenta lo que falta es
        el texto de al lado, no el color. */}
    {props.items.map((item) => <article className={`queue-item ${item.status}${
      item.status === "completed" && hasFailedTranslations(item.result) ? " incomplete" : ""
    }`} key={item.id}>
      <span className="queue-state"><Icon name={
        item.status === "completed" ? "check"
          : item.status === "failed" ? "warning" : item.status === "running" ? "spark" : "clock"
      }/></span>
      <div className="queue-file">
        <strong>{fileStem(item.inspection.filename)}</strong>
        <small>{item.request.provider === "azure" ? "Azure Speech" : copy.thisComputer} · {item.request.locale} · {copy.track} {item.request.trackOrdinal + 1}{item.request.channelIndex !== null ? ` / ${channelLabel} ${item.request.channelIndex + 1}` : ""} · {formatDuration(item.inspection.durationMs)} · {item.request.exportSettings.exportSrt ? "SRT" : ""}{item.request.exportSettings.exportSrt && item.request.exportSettings.exportText ? " + " : ""}{item.request.exportSettings.exportText ? "TXT" : ""}{item.request.exportSettings.embedSubtitles ? " + Video" : ""}{translationTargetsSummary(item.request)}{
          // Sólo cuando no es la de fábrica: un trabajo encolado para transcribirse con menos bits
          // tiene que verse antes de arrancar la cola, y repetir «float16» en cada fila sería ruido
          // que acabaría haciendo que nadie leyera esta línea.
          item.request.provider === "local" && item.request.precision && item.request.precision !== DEFAULT_TRANSCRIPTION_PRECISION
            ? ` · ${precisionCopy.usedLabel} ${item.request.precision}`
            : ""
        }</small>
        {item.status === "running" && <div className="queue-progress"><i style={{ width: `${(item.progress?.fraction ?? 0) * 100}%` }}/></div>}
        {/* Con qué se transcribió DE VERDAD este elemento, en la fila y no en un panel que la cola
            no enseña. La línea de arriba dice lo pedido; ésta dice lo que salió, y son cosas
            distintas en cuanto falta memoria. Sin esto, una tanda de diez archivos podía salir
            entera en nf4 sin que la interfaz lo dijera ni una vez: el aviso vive en la tarjeta de
            resultado y `runQueue` la borra al empezar. */}
        {item.status === "completed" && item.result && (() => {
          const note = transcriptionPrecisionNote(item.result);
          if (!note) return null;
          const alerta = note.differs || note.missing;
          const texto = note.missing
            ? precisionCopy.usedMissing
            : note.differs
              ? fillPrecisionSentence(precisionCopy.usedDiffers, { requested: note.requested, used: note.used })
              : `${precisionCopy.usedLabel} · ${note.used}`;
          return <p className={alerta ? "queue-precision alert" : "queue-precision"} title={texto}>{texto}</p>;
        })()}
        {item.error && <p title={item.error}>{item.error}</p>}
      </div>
      {/**
        * La insignia del pausado lleva `title` y las otras no, y es a propósito: «En pausa» a secas
        * no dice si hay que volver a empezar. El texto explica que iniciar la cola sigue donde se
        * quedó, que es justo lo que el usuario se pregunta al volver.
        */}
      <span
        className={`queue-status${item.status === "paused" ? " paused" : ""}`}
        {...(item.status === "paused" ? { title: queueCopy.pausedHint } : {})}
      >{item.status === "pending" ? queueCopy.pending
        : item.status === "paused" ? `${queueCopy.paused}${savedSuffix(item)}`
        : item.status === "running" ? `${queueCopy.running} ${Math.round((item.progress?.fraction ?? 0) * 100)}%`
        : item.status === "completed"
          ? hasFailedTranslations(item.result) ? queueCopy.completedWithFailures : queueCopy.completed
        : `${queueCopy.failed}${savedSuffix(item)}`}</span>
      {/* Las acciones que se hacen al ver la fila llevan texto; las de mantenimiento —editar y
          quitar—, sólo icono con su `title`. Es la jerarquía del Inicio (D-101): lo que importa al
          leer «terminado» es revisarlo, no editar su configuración. */}
      <div className="queue-item-actions">
        {item.status === "completed" && item.result && <button className="queue-action primary" type="button" onClick={() => props.onReview(item)} disabled={busy}>{reviewLabel}</button>}
        {item.status === "completed" && item.result && <button className="queue-action" type="button" onClick={() => props.onOpenFolder(item)}>{queueCopy.openFolder}</button>}
        {item.status === "failed" && <button className="queue-action primary" type="button" onClick={() => props.onRetry(item.id)} disabled={queueRunning}>{queueCopy.retry}</button>}
        {item.status !== "running" && <button type="button" onClick={() => props.onEdit(item)} disabled={busy} title={queueCopy.edit}><Icon name="edit"/></button>}
        {item.status !== "running" && <button type="button" onClick={() => props.onRemove(item.id)} disabled={queueRunning} title={queueCopy.remove}><Icon name="x"/></button>}
      </div>
    </article>)}
  </div>;
}
