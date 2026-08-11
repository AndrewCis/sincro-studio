import { useMemo, useState } from "react";
import type { DesktopQcProfilesSnapshot } from "../../desktop/src/contracts.js";
import {
  QC_CODES,
  type QcCode,
  type QcProfile,
  type QcSeverity
} from "../../../packages/subtitle-core/src/index.js";
import { Icon } from "./icons.js";
import type { UiLanguage } from "./i18n.js";
import { QC_UI_COPY } from "./qc-i18n.js";
import {
  MAX_CUE_DURATION_MS,
  MIN_GAP_RANGE_MS,
  QC_CHARACTERS_RANGE,
  QC_LINES_RANGE,
  QC_PROFILE_NAME_MAX,
  QC_READING_SPEED_RANGE,
  fillQcSentence,
  qcCheckSummary,
  qcFormErrorText,
  qcFormErrors,
  qcFormFromDuplicate,
  qcFormFromProfile,
  qcInvitesFirstProfile,
  qcLimitRows,
  qcProfileDisplayName,
  qcProfileFromForm,
  qcStoreStatusText,
  type QcProfileForm
} from "./qc.js";

/**
 * Gestión de perfiles de QC (P1-14), dentro de Configuración.
 *
 * Vive aquí y no en la pantalla principal por la invariante 11 —lo avanzado se mantiene en
 * Configuración— y sigue la organización que estrenó la pestaña de Disco en P1-11: una pestaña
 * propia, una tarjeta por elemento, la explicación al lado de lo que explica y ninguna acción
 * destructiva sin una confirmación que diga qué se pierde.
 *
 * La regla que más se nota al usarlo: **un perfil de fábrica no se edita, se duplica**. Por eso sus
 * tarjetas no traen los botones de editar ni borrar y sí traen la frase que lo explica, en vez de
 * enseñar botones apagados que el usuario tenga que adivinar por qué no responden.
 */

interface QcProfilesPanelProps {
  language: UiLanguage;
  snapshot: DesktopQcProfilesSnapshot | null;
  desktopAvailable: boolean;
  busy: boolean;
  error: string;
  onSelect(id: string): void;
  onSave(profile: QcProfile): Promise<boolean>;
  onDelete(id: string): void;
}

export function QcProfilesPanel({
  language,
  snapshot,
  desktopAvailable,
  busy,
  error,
  onSelect,
  onSave,
  onDelete
}: QcProfilesPanelProps) {
  const copy = QC_UI_COPY[language];
  const [form, setForm] = useState<QcProfileForm | null>(null);
  const [pendingDelete, setPendingDelete] = useState<QcProfile | null>(null);
  const profiles = snapshot?.profiles ?? [];
  const formErrors = useMemo(() => form ? qcFormErrors(form) : [], [form]);
  // Cómo se leyó el archivo de perfiles. Los tres estados dicen cosas distintas y sobre todo piden
  // cosas distintas: con `unavailable` los perfiles del usuario siguen ahí y rehacerlos es el error.
  const storeStatus = snapshot ? qcStoreStatusText(copy, snapshot.storeStatus) : null;

  function startDuplicate(profile: QcProfile): void {
    setForm(qcFormFromDuplicate(
      copy,
      language,
      profile,
      profiles.map((entry) => entry.id),
      // El reloj entra aquí y no dentro del ayudante para que éste siga siendo puro y comprobable.
      Date.now().toString(36)
    ));
  }

  /**
   * Guarda y sólo cierra el formulario si el proceso principal aceptó el perfil.
   *
   * Cerrarlo pase lo que pase habría tirado lo que el usuario acababa de escribir en el caso en que
   * el perfil se rechaza; el motivo del rechazo se enseña arriba, junto al resto de errores del panel.
   */
  async function submit(): Promise<void> {
    if (!form || formErrors.length > 0) return;
    if (await onSave(qcProfileFromForm(form))) setForm(null);
  }

  function updateLimit(key: keyof QcProfileForm["limits"], value: number): void {
    setForm((current) => current ? { ...current, limits: { ...current.limits, [key]: value } } : current);
  }

  function updateSeverity(code: QcCode, severity: QcSeverity): void {
    setForm((current) => current ? { ...current, severity: { ...current.severity, [code]: severity } } : current);
  }

  return <div className="qc-settings">
    <div className="export-settings-intro">
      <span className="engine-icon local"><Icon name="check"/></span>
      <div><strong>{copy.title}</strong><p>{copy.intro}</p></div>
    </div>
    <p className="qc-note"><Icon name="warning"/> <span>{copy.notContractual}</span></p>
    {!desktopAvailable && <p className="models-alert">{copy.unavailable}</p>}
    {error && <p className="models-alert">{error}</p>}
    {storeStatus && <p className="models-alert">{storeStatus}</p>}
    {snapshot && snapshot.discardedProfileCount > 0
      && <p className="qc-note">{fillQcSentence(copy.discarded, { n: snapshot.discardedProfileCount })}</p>}

    {form
      ? <form
        className="qc-editor"
        onSubmit={(event) => { event.preventDefault(); void submit(); }}
        aria-labelledby="qc-editor-title"
      >
        <h3 id="qc-editor-title">{form.isNew ? copy.newTitle : copy.editTitle}</h3>
        {form.basedOnName && <p className="qc-hint">{fillQcSentence(copy.basedOn, { name: form.basedOnName })}</p>}
        <label className="qc-field">
          <span>{copy.nameLabel}</span>
          <input
            value={form.name}
            maxLength={QC_PROFILE_NAME_MAX}
            autoFocus
            aria-invalid={formErrors.includes("name-required") || formErrors.includes("name-slash")}
            onChange={(event) => setForm((current) => current ? { ...current, name: event.target.value } : current)}
          />
        </label>

        <fieldset className="qc-limits-fields">
          <legend>{copy.limitsHeading}</legend>
          <label>
            <span>{copy.limitNames.maxCharactersPerLine}</span>
            <input
              type="number"
              min={QC_CHARACTERS_RANGE.minimum}
              max={QC_CHARACTERS_RANGE.maximum}
              step="1"
              value={form.limits.maxCharactersPerLine}
              onChange={(event) => updateLimit("maxCharactersPerLine", Math.round(Number(event.target.value)))}
            />
            <small>{copy.unitCharacters}</small>
          </label>
          <label>
            <span>{copy.limitNames.maxLines}</span>
            <select
              value={form.limits.maxLines}
              onChange={(event) => updateLimit("maxLines", Number(event.target.value))}
            >
              {[QC_LINES_RANGE.minimum, 2, 3, QC_LINES_RANGE.maximum].map((value) =>
                <option key={value} value={value}>{value}</option>)}
            </select>
            <small>{copy.unitLines}</small>
          </label>
          <label>
            <span>{copy.limitNames.minDurationMs}</span>
            <input
              type="number"
              min="0.1"
              step="0.1"
              value={form.limits.minDurationMs / 1_000}
              onChange={(event) => updateLimit("minDurationMs", Math.round(Number(event.target.value) * 1_000))}
            />
            <small>{copy.unitSeconds}</small>
          </label>
          <label>
            <span>{copy.limitNames.maxDurationMs}</span>
            {/* El techo es el del núcleo, en segundos porque el campo está en segundos. Sin él, el
                navegador daba por bueno un 999 que la aplicación iba a rechazar después. */}
            <input
              type="number"
              min="0.1"
              max={MAX_CUE_DURATION_MS / 1_000}
              step="0.1"
              value={form.limits.maxDurationMs / 1_000}
              onChange={(event) => updateLimit("maxDurationMs", Math.round(Number(event.target.value) * 1_000))}
            />
            <small>{copy.unitSeconds}</small>
          </label>
          <label>
            <span>{copy.limitNames.maxCharactersPerSecond}</span>
            <input
              type="number"
              min={QC_READING_SPEED_RANGE.minimum}
              max={QC_READING_SPEED_RANGE.maximum}
              step="0.5"
              value={form.limits.maxCharactersPerSecond}
              onChange={(event) => updateLimit("maxCharactersPerSecond", Number(event.target.value))}
            />
            <small>{copy.unitCps}</small>
          </label>
          <label>
            <span>{copy.limitNames.minGapMs}</span>
            <input
              type="number"
              min={MIN_GAP_RANGE_MS.minimum}
              max={MIN_GAP_RANGE_MS.maximum}
              step="1"
              value={form.limits.minGapMs}
              onChange={(event) => updateLimit("minGapMs", Math.round(Number(event.target.value)))}
            />
            <small>{copy.unitMilliseconds}</small>
          </label>
        </fieldset>

        <fieldset className="qc-severity-fields">
          <legend>{copy.checksHeading}</legend>
          <p className="qc-hint">{copy.checksHint}</p>
          {QC_CODES.map((code) => <label key={code}>
            <span>{copy.codeNames[code]}</span>
            <select
              value={form.severity[code]}
              onChange={(event) => updateSeverity(code, event.target.value as QcSeverity)}
            >
              <option value="blocking">{copy.severityNames.blocking}</option>
              <option value="advisory">{copy.severityNames.advisory}</option>
              <option value="off">{copy.severityNames.off}</option>
            </select>
          </label>)}
        </fieldset>

        {formErrors.length > 0 && <ul className="qc-errors" role="alert">
          {formErrors.map((code) => <li key={code}>{qcFormErrorText(copy, code)}</li>)}
        </ul>}

        <div className="model-actions">
          <button className="secondary-button" type="button" onClick={() => setForm(null)}>{copy.cancel}</button>
          <button
            className="primary-button"
            type="submit"
            disabled={busy || formErrors.length > 0 || !desktopAvailable}
          >{busy ? copy.saving : copy.save}</button>
        </div>
      </form>
      : <ul className="qc-profile-list">
        {profiles.map((profile) => {
          const selected = snapshot?.selectedProfileId === profile.id;
          const name = qcProfileDisplayName(copy, language, profile);
          return <li
            key={profile.id}
            className={`qc-profile-card ${selected ? "selected" : ""}`}
            aria-current={selected ? "true" : undefined}
          >
            <div className="qc-profile-head">
              <strong>{name}</strong>
              <span className="qc-badge">{profile.origin === "factory" ? copy.factoryBadge : copy.userBadge}</span>
              {/* El estado no se comunica sólo con el borde de color: lleva icono y palabra. */}
              {selected && <span className="qc-selected"><Icon name="check"/> {copy.inUse}</span>}
            </div>
            <dl className="qc-limit-list">
              {qcLimitRows(copy, language, profile.limits, profile.severity).map((row) => <div key={row.key}>
                <dt>{row.label}</dt>
                <dd>{row.value}{row.note && <em> · {row.note}</em>}</dd>
              </div>)}
            </dl>
            {/* Se enumeran las tres severidades. Con sólo el consejo y lo apagado, la ficha del
                perfil estricto —siete códigos como incumplimiento— no pintaba ni una línea y lo que
                define a ese perfil había que deducirlo del silencio. */}
            <div className="qc-check-summary">
              {qcCheckSummary(copy, profile).map((row) => <span key={row.severity}>
                <b>{row.label}:</b> {row.codes.map((code) => copy.codeNames[code]).join(", ")}
              </span>)}
            </div>
            {profile.origin === "factory" && <small className="qc-hint">{copy.factoryLocked}</small>}
            <div className="model-actions">
              {!selected && <button
                className="secondary-button"
                type="button"
                disabled={busy || !desktopAvailable}
                onClick={() => onSelect(profile.id)}
              >{copy.use}</button>}
              <button
                className="secondary-button"
                type="button"
                disabled={busy || !desktopAvailable}
                onClick={() => startDuplicate(profile)}
              >{copy.duplicate}</button>
              {profile.origin === "user" && <>
                <button
                  className="secondary-button"
                  type="button"
                  disabled={busy || !desktopAvailable}
                  onClick={() => setForm(qcFormFromProfile(profile))}
                >{copy.edit}</button>
                <button
                  className="secondary-button danger"
                  type="button"
                  disabled={busy || !desktopAvailable}
                  onClick={() => setPendingDelete(profile)}
                >{copy.remove}</button>
              </>}
            </div>
          </li>;
        })}
        {/* Con la lista vacía —que es el estado permanente sin puente de escritorio— el panel decía a
            la vez que los perfiles no están disponibles y que dupliques uno de fábrica que no se ve:
            `[].every(...)` es `true` por definición. El criterio entero, incluido el archivo que no
            se pudo leer, está en `qcInvitesFirstProfile`, que sí se puede probar sin montar React. */}
        {qcInvitesFirstProfile(snapshot) && <li className="qc-empty">{copy.noUserProfiles}</li>}
      </ul>}

    <small className="models-footnote">{copy.linesNote}</small>

    {pendingDelete && <div className="model-confirm" role="alertdialog" aria-labelledby="qc-delete-title">
      <p><strong id="qc-delete-title">{copy.removeTitle}</strong></p>
      <p>{fillQcSentence(copy.removeBody, { name: qcProfileDisplayName(copy, language, pendingDelete) })}</p>
      <div className="model-actions">
        {/* El foco entra por el botón que no destruye nada: quien navega con teclado no confirma un
            borrado sin haberlo leído. */}
        <button className="secondary-button" type="button" autoFocus onClick={() => setPendingDelete(null)}>{copy.cancel}</button>
        <button className="primary-button danger" type="button" onClick={() => {
          const { id } = pendingDelete;
          setPendingDelete(null);
          onDelete(id);
        }}>{copy.remove}</button>
      </div>
    </div>}
  </div>;
}
