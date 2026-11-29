import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  AzureDeviceCodePrompt,
  AzureSettingsInput,
  AzureSettingsPublic,
  DesktopCleanupPlan,
  DesktopComputeCapabilities,
  LocalEngineMemoryReport,
  TranscriptionPrecision,
  DesktopJobLogDocument,
  DesktopJobLogSummary,
  DesktopJobProgress,
  DesktopModelsSnapshot,
  DesktopJobResult,
  DesktopConformResult,
  DesktopMediaInspection,
  DesktopQcEvaluateRequest,
  DesktopQcExportRequest,
  DesktopQcExportResult,
  DesktopQcProfilesSnapshot,
  DesktopQueueItemRecord,
  DesktopRetentionPolicy,
  DesktopStorageCategory,
  DesktopStoragePlan,
  DesktopStorageUsage,
  DesktopStudioCue,
  DesktopLocalEngineProgress,
  DesktopLocalEngineResult,
  DesktopLocalEngineStatus,
  DesktopNlePluginResult,
  DesktopStudioDocument,
  DesktopStudioSaveFormat,
  DesktopStudioSaveResult,
  ExportDestination,
  RemoteMediaProgress,
  StartLocalJobRequest
} from "../../desktop/src/contracts.js";
import { isDesktopErrorCode } from "../../desktop/src/errors.js";
import {
  MAXIMUM_TRANSLATION_TARGETS,
  translationOutcomesOf,
  translationTargetsOf
} from "../../desktop/src/translation-targets.js";
import { AZURE_UI_COPY } from "./azure-i18n.js";
import { AUDIO_CHANNEL_UI_COPY } from "./audio-channel-i18n.js";
import { EXPORT_UI_COPY } from "./export-i18n.js";
import { MODELS_UI_COPY } from "./models-i18n.js";
import { ENGINE_COPY } from "./engine-i18n.js";
import { NLE_COPY } from "./nle-i18n.js";
import { STORAGE_UI_COPY } from "./storage-i18n.js";
import {
  fillStorageSentence,
  PROTECTED_RETENTION_CATEGORIES,
  RETENTION_CATEGORY_ORDER,
  STORAGE_CATEGORY_ORDER,
  storageCategoryHint,
  storageCategoryLabel,
  withRetentionDays
} from "./storage.js";
import { DIAGNOSTICS_UI_COPY } from "./diagnostics-i18n.js";
import {
  isUiLanguage,
  LANGUAGE_FIELD_LABEL,
  numberLocale,
  stageLabel,
  UI_COPY,
  UI_LANGUAGE_OPTIONS,
  type UiLanguage
} from "./i18n.js";
import { Icon } from "./icons.js";
import { JOB_LOG_UI_COPY } from "./job-log-i18n.js";
import { ERROR_UI_COPY } from "./error-i18n.js";
import { localizedErrorMessage } from "./errors.js";
import { useModalFocus } from "./use-modal-focus.js";
import {
  fileStem, buildSubtitlePreview, channelPositionLabel, formatBytes, formatDuration, formatJobLogTime, formatMemoryMiB, outputFormatForDeliverables, precisionFacts, STAGE_IDS, transcriptionModelLabel, transcriptionPrecisionNote } from "./presentation.js";
import { fillPrecisionSentence, PRECISION_LABELS, PRECISION_UI_COPY } from "./precision-i18n.js";
import { QC_UI_COPY } from "./qc-i18n.js";
import { QcProfilesPanel } from "./QcProfiles.js";
import { QueueList, translationTargetsSummary } from "./QueueList.js";
import { RunningCard, runningMetrics } from "./RunningCard.js";
import { HOME_UI_COPY, fillHomeText } from "./home-i18n.js";
import { counted } from "./plural.js";
import { QUEUE_UI_COPY } from "./queue-i18n.js";
import { exportQueueGroups,
  hasFailedTranslations,
  queueItemsWithFailedTranslations,
  requeueFailedTranslations,
  createExportQueueItem,
  exportQueueCounts,
  manualMinGapPatch,
  minGapRequestFields,
  replaceExportQueueItemRequest,
  resolveRequestMinGapMs,
  runSequentialExportQueue,
  type ExportQueueItem
} from "./queue.js";
import { RECORDING_UI_COPY } from "./recording-i18n.js";
import { SOURCE_UI_COPY } from "./source-i18n.js";
import { SubtitleStudio } from "./Studio.js";
import { STUDIO_UI_COPY } from "./studio-i18n.js";
import { THEME_UI_COPY } from "./theme-i18n.js";
import { TRANSLATION_UI_COPY } from "./translation-i18n.js";
import { TRANSLATION_TARGETS_UI_COPY } from "./translation-targets-i18n.js";
import {
  isTranslationLanguage,
  LOCAL_TRANSLATION_PROFILES,
  TRANSLATION_LANGUAGES,
  type LocalTranslationProfile,
  type TranslationLanguage
} from "../../../packages/translation-core/src/index.js";
import {
  COMMON_FRAME_RATES,
  DEFAULT_SUBTITLE_CONFIG,
  FRAME_RATE_RANGE,
  MIN_GAP_RANGE_MS,
  resolveMinGap,
  type MinGapMode
} from "../../../packages/subtitle-core/src/index.js";
import { deliveryFormatsForFrameRate } from "../../../packages/subtitle-core/src/delivery-formats.js";
import { parseGlossary, previewGlossary } from "../../../packages/subtitle-core/src/glossary.js";
import {
  DEFAULT_TRANSCRIPTION_PRECISION,
  LOCAL_ENGINE_OBSERVED_RUNNING_FLOOR_MIB,
  QUANTIZED_FALLBACK_PRECISION
} from "../../../packages/provider-contracts/src/index.js";

type ViewState = "empty" | "inspecting" | "ready" | "running" | "complete" | "error";
type ThemeMode = "light" | "dark";
type ExportPreset = "subtitles" | "files" | "all" | "custom";
type SourceMode = "file" | "url" | "recording";
type RecordingState = "idle" | "starting" | "recording" | "stopping";

interface QueueEditorState {
  itemId: string;
  request: StartLocalJobRequest;
}

interface StudioTarget {
  inspection: DesktopMediaInspection;
  request: StartLocalJobRequest;
  result: DesktopJobResult;
}

const LANGUAGE_OPTIONS: Array<{ value: StartLocalJobRequest["locale"]; label: string }> = [
  { value: "es-EC", label: "Español · Ecuador" },
  { value: "es-ES", label: "Español · España" },
  { value: "es-MX", label: "Español · México" },
  { value: "en-US", label: "English · United States" },
  { value: "fr-FR", label: "Français · France" },
  { value: "de-DE", label: "Deutsch · Deutschland" },
  { value: "it-IT", label: "Italiano · Italia" },
  { value: "pt-BR", label: "Português · Brasil" },
  { value: "ja-JP", label: "日本語 · Japón" },
  { value: "ko-KR", label: "한국어 · Corea" },
  { value: "zh-CN", label: "中文 · China" }
];
const mockInspection: DesktopMediaInspection = {
  path: "F:\\Studio\\Proyecto\\documental-cacao.mp4",
  filename: "La Revolución del Cacao.mp4",
  sizeBytes: 1_589_425_131,
  durationMs: 785_076,
  formatName: "mov,mp4,m4a,3gp,3g2,mj2",
  audioTracks: [{ audioOrdinal: 0, codec: "aac", channels: 2, channelLayout: "stereo", sampleRate: 48_000, language: "es", title: "Programa", isDefault: true }],
  sourceType: "file",
  sourceUrl: null,
  // 23,976 en la muestra de la vista previa web justamente porque es la cadencia que rompe los 80 ms.
  frameRate: 24_000 / 1_001
};

const EMPTY_AZURE_FORM: AzureSettingsInput = {
  authMode: "api-key",
  region: "",
  endpoint: "",
  tenantId: "organizations",
  clientId: "",
  key: "",
  containerSasUrl: "",
  ratePerHourUsd: 1
};
const TRANSLATION_LANGUAGE_FALLBACKS: Partial<Record<TranslationLanguage, string>> = {
  ba: "Bashkir",
  ff: "Fula",
  ns: "Northern Sotho",
  ss: "Swati"
};

/** La lista de idiomas elegida, tal como se guarda entre sesiones (P1-05). */
const TRANSLATION_TARGETS_KEY = "sincro.translationTargets";
/**
 * La clave de antes de P1-05, con **un** idioma dentro.
 *
 * Se sigue leyendo y se sigue escribiendo. Leyéndola, quien tenía el francés elegido lo encuentra
 * elegido después de actualizar en vez de una casilla vacía que nadie le explicó; escribiéndola, si
 * un día vuelve a una versión anterior su elección sigue ahí. Es la misma regla que el resto de la
 * tanda —el singular se queda y significa lo de siempre— aplicada a `localStorage`.
 */
const LEGACY_TRANSLATION_TARGET_KEY = "sincro.translationTarget";

/**
 * Los idiomas guardados, en las dos formas, normalizados por **la misma función** que usa el trabajo.
 *
 * No se valida aquí a mano a propósito: si la interfaz decidiera por su cuenta qué es una lista
 * válida, un día aceptaría algo que el proceso principal rechaza —o al revés— y el usuario vería una
 * elección que no se ejecuta. `translationTargetsOf` ya quita repetidos, respeta el orden y recorta
 * al tope.
 */
function storedTranslationTargets(): TranslationLanguage[] {
  let guardados: unknown;
  const crudo = localStorage.getItem(TRANSLATION_TARGETS_KEY);
  if (crudo !== null) {
    // Lo que hay en `localStorage` lo pudo tocar cualquiera; un JSON roto no puede impedir arrancar.
    try {
      guardados = JSON.parse(crudo);
    } catch {
      guardados = undefined;
    }
  }
  return translationTargetsOf({
    // Una lista ilegible se trata como ausente, y entonces manda la clave vieja: es exactamente lo
    // que hace la cola con una petición encolada antes de P1-05.
    ...(Array.isArray(guardados) ? { translationTargets: guardados } : {}),
    translationTarget: localStorage.getItem(LEGACY_TRANSLATION_TARGET_KEY)
  });
}

/**
 * Por qué idioma va la traducción, leído del texto del avance.
 *
 * El puente sólo manda `detail`, y `translationProgressStep` le pone delante el código en mayúsculas
 * cuando hay más de un idioma («FR · Traduciendo…»). **Es el único canal que nombra el idioma en
 * marcha**: `DesktopJobProgress` no tiene campo para él y ese contrato no es de este archivo.
 *
 * Por eso el prefijo se acepta sólo si coincide con un idioma **de los pedidos**: si el formato
 * cambiara, aquí no coincidiría nada, se devolvería -1 y la interfaz dejaría de nombrar idiomas en
 * vez de nombrar el equivocado. Con un solo idioma no hay prefijo ni hace falta: es ése.
 */
function translationLanguageInProgress(detail: string, targets: readonly TranslationLanguage[]): number {
  if (targets.length === 0) return -1;
  if (targets.length === 1) return 0;
  const prefijo = /^([A-Za-z-]{2,8})\s·\s/u.exec(detail)?.[1]?.toLowerCase();
  return prefijo ? targets.findIndex((target) => target === prefijo) : -1;
}

/**
 * Los idiomas de una fila de la cola, en códigos y separados por comas: ` → FR, DE, JA`.
 *
 * Salen de la función común, así que una fila encolada antes de P1-05 —que sólo trae
 * `translationTarget`— se sigue viendo igual que el día que se encoló. Van en código y no con su
 * nombre porque la línea ya lleva el motor, el idioma del audio, la pista y los entregables: con
 * cuatro idiomas escritos enteros, nadie leería ninguno.
 */

/** Tamaños de modelo en GB con un decimal: los MiB exactos no ayudan a decidir si cabe. */
function formatGigabytes(bytes: number): string {
  return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
}

/**
 * Deja la separación entre cues dentro del rango que acepta el compositor.
 *
 * Recibe el texto del campo, no un número, porque un `<input type="number">` vacío entrega la cadena
 * vacía y `Number("")` es 0: con la conversión hecha fuera, borrar el campo apagaba la regla
 * profesional —0 ms es la salida anterior a P1-18— sin ninguna señal que lo distinguiera de una
 * elección deliberada. Vacío vuelve al valor por defecto; el resto se recorta al rango para que el
 * proceso principal no rechace el trabajo entero por un valor pegado a mano.
 */
function clampMinGap(value: string): number {
  if (value.trim().length === 0) return DEFAULT_SUBTITLE_CONFIG.minGapMs;
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return DEFAULT_SUBTITLE_CONFIG.minGapMs;
  return Math.max(MIN_GAP_RANGE_MS.minimum, Math.min(MIN_GAP_RANGE_MS.maximum, Math.round(parsed)));
}

/**
 * Deja la cadencia forzada dentro del rango aceptable, igual que `clampMinGap` con los milisegundos.
 *
 * Campo vacío devuelve null y eso significa «no hay cadencia forzada»: en ese estado el modo de
 * cadencia de proyecto se degrada a la del medio en vez de inventar un número.
 */
function clampFrameRate(value: string): number | null {
  if (value.trim().length === 0) return null;
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return null;
  return Math.max(FRAME_RATE_RANGE.minimum, Math.min(FRAME_RATE_RANGE.maximum, parsed));
}

/**
 * Cadencia con los decimales que hacen falta y ni uno más: 23,976 y no 23,976023976; 25 y no 25,000.
 * Se formatea con el idioma de la interfaz porque media Europa escribe la coma decimal.
 */
function formatFrameRate(fps: number, language: UiLanguage): string {
  return new Intl.NumberFormat(language, { maximumFractionDigits: 3 }).format(fps);
}

/** Rellena `{ms}` y `{fps}` de las frases de i18n, que cada idioma ordena a su manera. */
function fillMinGapSentence(template: string, minGapMs: number, fps: number, language: UiLanguage): string {
  return template.replace("{ms}", String(minGapMs)).replace("{fps}", formatFrameRate(fps, language));
}

function formatRecordingElapsed(milliseconds: number): string {
  const totalSeconds = Math.floor(milliseconds / 1_000);
  const hours = Math.floor(totalSeconds / 3_600);
  const minutes = Math.floor(totalSeconds % 3_600 / 60);
  const seconds = totalSeconds % 60;
  return hours > 0
    ? `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`
    : `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

interface TranslationTargetOption {
  code: TranslationLanguage;
  label: string;
}

/** El nombre del idioma en la interfaz; el código en mayúsculas sólo si `Intl` no lo conoce. */
function translationTargetLabel(
  options: readonly TranslationTargetOption[],
  code: TranslationLanguage
): string {
  return options.find((option) => option.code === code)?.label ?? code.toUpperCase();
}

interface TranslationTargetsFieldProps {
  language: UiLanguage;
  /** Los idiomas que se pueden pedir, ya localizados y ordenados por nombre. */
  options: readonly TranslationTargetOption[];
  /** Los elegidos, **en el orden en que se eligieron**, que es el orden en que se traducen. */
  selected: readonly TranslationLanguage[];
  disabled: boolean;
  onChange: (targets: TranslationLanguage[]) => void;
  /** Prefijo de los `id`: el campo puede estar dos veces en pantalla —la principal y el editor. */
  fieldId: string;
}

/**
 * La lista de idiomas a los que traducir (P1-05).
 *
 * Es un componente y no JSX repetido porque el mismo campo vive en dos sitios —la pantalla de
 * preparación y el editor de la cola— y **tienen que comportarse igual**. Antes eran dos
 * desplegables de un idioma, y ahí el descuido era barato; ahora, con el orden y el tope de por
 * medio, dos copias divergirían: el editor dejaría pedir nueve idiomas o perdería el orden de una
 * fila encolada, y quien lo mirara vería una elección que no es la que se va a ejecutar.
 *
 * El orden se enseña numerado a propósito. Se traduce en ese orden, así que quien cancela a la mitad
 * se lleva hechos los primeros: sin el número, `orderMatters` sería una promesa sin nada que señalar.
 */
function TranslationTargetsField({
  language,
  options,
  selected,
  disabled,
  onChange,
  fieldId
}: TranslationTargetsFieldProps) {
  const copy = TRANSLATION_TARGETS_UI_COPY[language];
  const chipsRef = useRef<HTMLDivElement | null>(null);
  const addRef = useRef<HTMLSelectElement | null>(null);
  /**
   * Dónde estaba el idioma que se acaba de quitar.
   *
   * Su botón desaparece con él y el foco se cae al documento: quien navega sólo con el teclado
   * tendría que tabular desde el principio de la página para quitar el siguiente. Con la posición
   * guardada, el foco pasa al chip que ocupó su sitio —o al selector cuando ya no queda ninguno—,
   * que es donde estaría la mano si esto fuera papel.
   */
  const focusAfterRemoval = useRef<number | null>(null);

  useEffect(() => {
    const position = focusAfterRemoval.current;
    if (position === null) return;
    focusAfterRemoval.current = null;
    const buttons = chipsRef.current?.querySelectorAll<HTMLButtonElement>(".translation-chip button") ?? [];
    // Con la lista vacía el contenedor ya no existe y `Math.min` cae a -1: entonces manda el selector.
    const target = buttons[Math.min(position, buttons.length - 1)];
    (target ?? addRef.current)?.focus();
  }, [selected]);

  const limitReached = selected.length >= MAXIMUM_TRANSLATION_TARGETS;
  const available = options.filter((option) => !selected.includes(option.code));
  const limit = String(MAXIMUM_TRANSLATION_TARGETS);

  function addTarget(code: string): void {
    // Las tres guardas son el mismo respeto al tope que hace cumplir `translationTargetsOf`: aquí
    // sólo evitan que el desplegable pida algo que el proceso principal recortaría sin decirlo.
    if (!isTranslationLanguage(code) || limitReached || selected.includes(code)) return;
    onChange([...selected, code]);
  }

  function removeTarget(position: number): void {
    focusAfterRemoval.current = position;
    onChange(selected.filter((_, index) => index !== position));
  }

  return <div className="translation-targets">
    <span className="field-label" id={`${fieldId}-label`}>{copy.translateTo}</span>
    {selected.length > 0
      ? <div className="translation-chips" ref={chipsRef} role="list" aria-labelledby={`${fieldId}-label`}>
        {selected.map((code, position) => {
          const name = translationTargetLabel(options, code);
          return <span className="translation-chip" role="listitem" key={code}>
            <b>{position + 1}</b>
            <span>{name}</span>
            {/* El nombre accesible dice QUÉ idioma quita. Ocho botones llamados «Quitar» en fila
                dejan a quien usa un lector de pantalla sin saber cuál está tocando (D-092). */}
            <button
              type="button"
              aria-label={copy.removeLanguage.replace("{language}", name)}
              disabled={disabled}
              onClick={() => removeTarget(position)}
            ><Icon name="x"/></button>
          </span>;
        })}
      </div>
      : <p className="translation-chips-empty">{copy.noTranslation}</p>}
    <select
      id={fieldId}
      ref={addRef}
      className="translation-add"
      value=""
      aria-label={copy.addLanguage}
      disabled={disabled || limitReached}
      onChange={(event) => addTarget(event.target.value)}
    >
      <option value="">{copy.addLanguage}</option>
      {available.map((option) => <option value={option.code} key={option.code}>{option.label}</option>)}
    </select>
    {selected.length > 0 && <p className="character-help">
      {counted(language, selected.length, copy.selectedCount).replace("{count}", String(selected.length))}
    </p>}
    {selected.length > 1 && <p className="character-help">{copy.orderMatters}</p>}
    {/* El tope se dice CON su motivo. Un límite a secas se lee como un capricho del programa, y a un
        capricho se le busca la vuelta; con el coste delante —cada idioma es una pasada completa del
        modelo— la decisión de quedarse en ocho es del usuario y está informada. */}
    {limitReached && <p className="character-help translation-limit">
      {counted(language, MAXIMUM_TRANSLATION_TARGETS, copy.limitReached).replace("{count}", limit)}
      {" "}
      {counted(language, MAXIMUM_TRANSLATION_TARGETS, copy.limitWhy).replace("{count}", limit)}
    </p>}
  </div>;
}

export function App() {
  const [view, setView] = useState<ViewState>("empty");
  const [inspection, setInspection] = useState<DesktopMediaInspection | null>(null);
  const [sourceMode, setSourceMode] = useState<SourceMode>("file");
  const [dragActive, setDragActive] = useState(false);
  const dragDepth = useRef(0);
  const [remoteUrl, setRemoteUrl] = useState("");
  const [remoteProgress, setRemoteProgress] = useState<RemoteMediaProgress | null>(null);
  const [trackOrdinal, setTrackOrdinal] = useState(0);
  const [channelIndex, setChannelIndex] = useState<number | null>(null);
  const [locale, setLocale] = useState<StartLocalJobRequest["locale"]>(() => {
    const saved = localStorage.getItem("sincro.transcriptionLocale");
    return LANGUAGE_OPTIONS.some((option) => option.value === saved) ? saved as StartLocalJobRequest["locale"] : "es-EC";
  });
  const [uiLanguage, setUiLanguage] = useState<UiLanguage>(() => {
    const saved = localStorage.getItem("sincro.interfaceLanguage");
    if (isUiLanguage(saved)) return saved;
    const browserLanguage = navigator.language.split("-")[0] ?? "es";
    return isUiLanguage(browserLanguage) ? browserLanguage : "es";
  });
  const [theme, setTheme] = useState<ThemeMode>(() => localStorage.getItem("sincro.theme") === "dark" ? "dark" : "light");
  /**
   * Con cuántos bits transcribe el motor de este equipo.
   *
   * La máxima de fábrica, y no la reducida, aunque la reducida sea más rápida: su 0,34 % de
   * palabras distintas se midió sobre locución limpia y nadie lo ha comprobado con audio sucio.
   * Sólo se ofrecen dos porque sólo hay dos decisiones que tomar; 8 bits responde a otra pregunta
   * y vive en la CLI.
   */
  const [precision, setPrecision] = useState<TranscriptionPrecision>(() =>
    localStorage.getItem("sincro.precision") === QUANTIZED_FALLBACK_PRECISION
      ? QUANTIZED_FALLBACK_PRECISION
      : DEFAULT_TRANSCRIPTION_PRECISION
  );
  /**
   * Encendido de fábrica, y es una decisión de producto que conviene poder discutir: cuando la GPU
   * se llena a mitad de un trabajo, la alternativa a bajar la precisión no es la calidad máxima,
   * es que el trabajo no termine.
   *
   * Se enciende porque **queda escrito donde se puede mirar**: la pantalla de resultado lo avisa, la
   * fila de la cola también y el registro del trabajo lo guarda. El texto decía además que quedaba
   * anotado «en el archivo entregado» y eso era falso —lo anota el `*.qa.json` de artefactos, que no
   * se entrega—, así que la frase se corrigió: encender esto de fábrica no puede apoyarse en una
   * promesa que el programa no cumple. Quien entregue a un cliente que no admite ni una coma
   * distinta lo apaga aquí.
   */
  const [precisionFallback, setPrecisionFallback] = useState(() =>
    localStorage.getItem("sincro.precisionFallback") !== "false"
  );
  /**
   * La oferta abierta cuando la memoria no llega. `resolve` la cierra con la elección del usuario.
   *
   * Es una promesa y no un estado suelto porque quien pregunta es el arranque del trabajo y tiene
   * que esperar la respuesta: decidir por él era exactamente el problema.
   */
  const [precisionOffer, setPrecisionOffer] = useState<{
    report: LocalEngineMemoryReport;
    resolve: (choice: TranscriptionPrecision | null) => void;
  } | null>(null);
  const [provider, setProvider] = useState<StartLocalJobRequest["provider"]>("local");
  const [durationSeconds, setDurationSeconds] = useState(1);
  const [charactersPerLine, setCharactersPerLine] = useState(42);
  const [maxLines, setMaxLines] = useState(2);
  // Separación entre cues: vive junto a caracteres/líneas porque es el tercer parámetro que sólo
  // recompone datos normalizados (invariante 5). Cambiarlo nunca vuelve a transcribir.
  const [minGapMs, setMinGapMs] = useState(DEFAULT_SUBTITLE_CONFIG.minGapMs);
  // Automático es el valor por defecto de un proyecto nuevo. Que el contrato trate la ausencia del
  // campo como «manual» es otra cosa y está explicado en `resolveMinGap`: un trabajo viejo no puede
  // cambiar de separación por haber actualizado el programa.
  const [minGapMode, setMinGapMode] = useState<MinGapMode>("automatic");
  const [projectFrameRate, setProjectFrameRate] = useState<number | null>(null);
  /**
   * Los idiomas a los que traducir, en el orden en que los eligió el usuario (P1-05).
   *
   * El orden es un dato, no una casualidad de la interfaz: se traduce en él, así que quien cancela a
   * la mitad se lleva hechos los que puso primero. Ni se ordena alfabéticamente ni se deja que un
   * `Set` decida.
   */
  const [translationTargets, setTranslationTargets] = useState<TranslationLanguage[]>(storedTranslationTargets);
  const [translationProfile, setTranslationProfile] = useState<LocalTranslationProfile>(() => {
    const saved = localStorage.getItem("sincro.translationProfile");
    return LOCAL_TRANSLATION_PROFILES.includes(saved as LocalTranslationProfile)
      ? saved as LocalTranslationProfile
      : "auto";
  });
  const [exportDestination, setExportDestination] = useState<ExportDestination>(() =>
    localStorage.getItem("sincro.exportDestination") === "source-folder" ? "source-folder" : "sincro-folder"
  );
  const [exportSrt, setExportSrt] = useState(() => localStorage.getItem("sincro.exportSrt") !== "false");
  const [exportText, setExportText] = useState(() => localStorage.getItem("sincro.exportText") === "true");
  const [embedSubtitles, setEmbedSubtitles] = useState(() =>
    localStorage.getItem("sincro.embedSubtitles") === "true"
  );
  /**
   * Los formatos profesionales (P1-16). Apagados de fábrica, uno a uno y no como grupo: cada uno va a
   * un destino distinto —iTT a Apple, EBU-STL a una emisora europea— y quien entrega a uno rara vez
   * entrega a los otros tres.
   */
  const [exportTtml, setExportTtml] = useState(() => localStorage.getItem("sincro.exportTtml") === "true");
  const [exportItt, setExportItt] = useState(() => localStorage.getItem("sincro.exportItt") === "true");
  const [exportStl, setExportStl] = useState(() => localStorage.getItem("sincro.exportStl") === "true");
  const [exportAss, setExportAss] = useState(() => localStorage.getItem("sincro.exportAss") === "true");
  /** La pista de audio original (P1-06). No sale de la transcripcion sino del medio. */
  const [exportAudio, setExportAudio] = useState(() => localStorage.getItem("sincro.exportAudio") === "true");
  /**
   * El glosario del proyecto (P1-04), tal y como lo escribio el usuario.
   *
   * Se guarda el TEXTO y no las entradas ya leidas: asi el usuario recupera exactamente lo que
   * escribio --sus comentarios, su orden, sus lineas a medias-- en vez de una version normalizada
   * que no reconoce. Las entradas se derivan al vuelo.
   */
  const [glossaryText, setGlossaryText] = useState(() => localStorage.getItem("sincro.glossary") ?? "");
  /** La linea de prueba de la vista previa. No se guarda: es un banco, no un ajuste. */
  const [glossaryPreview, setGlossaryPreview] = useState("");
  const [exportPreset, setExportPreset] = useState<ExportPreset>(() => {
    const saved = localStorage.getItem("sincro.exportPreset");
    return saved === "files" || saved === "all" || saved === "custom" ? saved : "subtitles";
  });
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<"general" | "azure" | "export" | "qc" | "models" | "storage">("general");
  /**
   * Instalación del plugin de DaVinci Resolve.
   *
   * `null` es «todavía no se ha intentado», que no es lo mismo que «falló». El resultado se queda
   * en pantalla a propósito: el plugin no aparece hasta reiniciar Resolve, así que si el mensaje se
   * borrase solo, el usuario no tendría ninguna forma de saber si llegó a instalarse.
   */
  /**
   * El motor local: su estado, su progreso y el desenlace.
   *
   * Las tres piezas viven separadas porque significan cosas distintas y se borran en momentos
   * distintos: el estado se relee, el progreso sólo existe mientras dura, y el desenlace se queda en
   * pantalla hasta la siguiente vez —son entre diez y treinta minutos y el usuario puede no estar
   * mirando cuando termine—.
   */
  const [engineStatus, setEngineStatus] = useState<DesktopLocalEngineStatus | null>(null);
  const [engineProgress, setEngineProgress] = useState<DesktopLocalEngineProgress | null>(null);
  const [engineResult, setEngineResult] = useState<DesktopLocalEngineResult | null>(null);
  const [engineInstalling, setEngineInstalling] = useState(false);
  /**
   * El token de Hugging Face nunca se lee de vuelta: sólo se sabe si hay uno guardado. Por eso el
   * estado son dos cosas y no una —lo que hay guardado y lo que se está escribiendo—, y el campo
   * queda vacío al recargar aunque el token exista.
   */
  const [tokenPresent, setTokenPresent] = useState(false);
  const [tokenDraft, setTokenDraft] = useState("");
  const [tokenBusy, setTokenBusy] = useState(false);
  const [tokenError, setTokenError] = useState<string | null>(null);
  const [nlePluginState, setNlePluginState] = useState<"idle" | "working">("idle");
  const [nlePluginResult, setNlePluginResult] = useState<DesktopNlePluginResult | null>(null);
  const [models, setModels] = useState<DesktopModelsSnapshot | null>(null);
  const [modelProgress, setModelProgress] = useState<Record<string, number>>({});
  const [modelBusy, setModelBusy] = useState<string | null>(null);
  const [modelError, setModelError] = useState("");
  const [pendingCleanup, setPendingCleanup] = useState<{ id: string; action: "repair" | "remove"; plan: DesktopCleanupPlan } | null>(null);
  const [storageUsage, setStorageUsage] = useState<DesktopStorageUsage | null>(null);
  const [storageMeasuring, setStorageMeasuring] = useState(false);
  const [storageBusy, setStorageBusy] = useState<DesktopStorageCategory | null>(null);
  const [storageError, setStorageError] = useState("");
  const [pendingStorage, setPendingStorage] = useState<{
    category: DesktopStorageCategory;
    includeReferenced: boolean;
    plan: DesktopStoragePlan;
  } | null>(null);
  const [retentionPolicy, setRetentionPolicy] = useState<DesktopRetentionPolicy | null>(null);
  const [retentionMessage, setRetentionMessage] = useState("");
  // Los perfiles de QC son un solo estado —lista y selección— y viven aquí porque los usan dos
  // pantallas: la pestaña de Configuración y el estudio. Ver `DesktopQcProfilesSnapshot`.
  const [qcProfiles, setQcProfiles] = useState<DesktopQcProfilesSnapshot | null>(null);
  const [qcBusy, setQcBusy] = useState(false);
  const [qcError, setQcError] = useState("");
  const [azureSettings, setAzureSettings] = useState<AzureSettingsPublic | null>(null);
  const [computeCapabilities, setComputeCapabilities] = useState<DesktopComputeCapabilities | null>(null);
  const [azureForm, setAzureForm] = useState<AzureSettingsInput>(EMPTY_AZURE_FORM);
  const [azureBusy, setAzureBusy] = useState(false);
  const [azureMessage, setAzureMessage] = useState("");
  const [diagnosticBusy, setDiagnosticBusy] = useState(false);
  const [diagnosticMessage, setDiagnosticMessage] = useState("");
  const [appVersion, setAppVersion] = useState("");
  const [jobLogs, setJobLogs] = useState<DesktopJobLogSummary[] | null>(null);
  const [jobLogOpen, setJobLogOpen] = useState(false);
  const [jobLogDocument, setJobLogDocument] = useState<DesktopJobLogDocument | null>(null);
  const [jobLogBusy, setJobLogBusy] = useState(false);
  const [jobLogMessage, setJobLogMessage] = useState("");
  const [azureDeviceCode, setAzureDeviceCode] = useState<AzureDeviceCodePrompt | null>(null);
  const [previewText, setPreviewText] = useState(() => UI_COPY[uiLanguage].previewText);
  const [previewTextEdited, setPreviewTextEdited] = useState(false);
  const [progress, setProgress] = useState<DesktopJobProgress | null>(null);
  const [result, setResult] = useState<DesktopJobResult | null>(null);
  const [completedRequest, setCompletedRequest] = useState<StartLocalJobRequest | null>(null);
  const [error, setError] = useState("");
  const [queue, setQueue] = useState<ExportQueueItem[]>([]);
  const [queueRunning, setQueueRunning] = useState(false);
  const [queuePreparing, setQueuePreparing] = useState(false);
  const [queueEditor, setQueueEditor] = useState<QueueEditorState | null>(null);
  const [queueHydrated, setQueueHydrated] = useState(false);
  /**
   * Qué pantalla se ve (D-101): el Inicio, que es la cola agrupada por estado, o «Nuevo proyecto»,
   * que es el asistente de siempre. La máquina de estados del trabajo (`view`) no cambia: esto sólo
   * decide dónde se mira.
   */
  const [screen, setScreen] = useState<"home" | "create">("home");
  /** Bloques guardados por fila de la cola, de `job:recoverable` (D-100). */
  const [savedBlocks, setSavedBlocks] = useState<Record<string, number>>({});
  const [queuePersistenceAvailable, setQueuePersistenceAvailable] = useState(false);
  const [queuePersistenceError, setQueuePersistenceError] = useState("");
  const activeQueueIdRef = useRef<string | null>(null);
  const queueStopRequestedRef = useRef(false);
  const [recordingState, setRecordingState] = useState<RecordingState>("idle");
  const [recordingElapsedMs, setRecordingElapsedMs] = useState(0);
  const [recordingOutputOpen, setRecordingOutputOpen] = useState(false);
  const [recordingInspection, setRecordingInspection] = useState<DesktopMediaInspection | null>(null);
  const [recordingSrt, setRecordingSrt] = useState(true);
  const [recordingText, setRecordingText] = useState(false);
  const [studioTarget, setStudioTarget] = useState<StudioTarget | null>(null);
  const [studioDocument, setStudioDocument] = useState<DesktopStudioDocument | null>(null);
  // El resultado del reconformado vive fuera del estudio porque éste se remonta al cambiar el corte.
  const [studioConform, setStudioConform] = useState<DesktopConformResult | null>(null);
  const [conformedFilename, setConformedFilename] = useState("");
  const [studioLoading, setStudioLoading] = useState(false);
  const [studioError, setStudioError] = useState("");
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const microphoneStreamRef = useRef<MediaStream | null>(null);
  const recordingSessionIdRef = useRef<string | null>(null);
  const recordingWritesRef = useRef<Promise<void>>(Promise.resolve());
  const recordingWriteErrorRef = useRef<unknown>(null);
  const recordingStartedAtRef = useRef(0);

  const desktopAvailable = Boolean(window.sincro);
  /**
   * El texto de un fallo, en el idioma de la interfaz.
   *
   * Vive dentro del componente y no fuera porque necesita `uiLanguage`, que es estado. Estaba fuera
   * cuando todos los errores salían en español; ahora que se traducen, el idioma es un dato de la
   * llamada.
   */
  function errorMessage(error: unknown): string {
    return localizedErrorMessage(error, uiLanguage);
  }

  /**
   * Los diálogos, cada uno con su referencia para atrapar el foco.
   *
   * `aria-modal` le dice al lector de pantalla que lo de detrás no cuenta, pero **no impide que el
   * teclado se vaya allí**. Medido antes de esto: al abrir Configuración el foco se quedaba en el
   * botón de detrás, cinco controles del fondo seguían alcanzables y Escape no cerraba. Ver D-092.
   */
  const settingsRef = useRef<HTMLElement | null>(null);
  const queueEditorRef = useRef<HTMLElement | null>(null);
  const jobLogRef = useRef<HTMLElement | null>(null);
  const recordingRef = useRef<HTMLElement | null>(null);
  const precisionRef = useRef<HTMLElement | null>(null);
  useModalFocus(settingsRef, { active: settingsOpen, onClose: () => setSettingsOpen(false) });
  // `queueEditorItem` se calcula mucho más abajo; aquí basta con que el editor esté abierto, que es
  // lo mismo salvo un render intermedio en el que el elemento ya no existe y el diálogo tampoco.
  useModalFocus(queueEditorRef, { active: queueEditor !== null, onClose: () => setQueueEditor(null) });
  useModalFocus(jobLogRef, { active: jobLogOpen, onClose: () => setJobLogOpen(false) });

  const copy = UI_COPY[uiLanguage];
  const azureCopy = AZURE_UI_COPY[uiLanguage];
  const audioChannelCopy = AUDIO_CHANNEL_UI_COPY[uiLanguage];
  const exportCopy = EXPORT_UI_COPY[uiLanguage];
  const modelsCopy = MODELS_UI_COPY[uiLanguage];
  const nleCopy = NLE_COPY[uiLanguage];
  const engineCopy = ENGINE_COPY[uiLanguage];
  const qcCopy = QC_UI_COPY[uiLanguage];
  const precisionCopy = PRECISION_UI_COPY[uiLanguage];
  // Las cifras que se enseñan salen del catálogo medido, nunca del texto traducido, y se escriben
  // con el separador decimal del idioma elegido: convivían «2.6» y «0.34» dentro de frases en
  // español que ponen coma en el resto de sus números.
  const maximumPrecisionFacts = precisionFacts(DEFAULT_TRANSCRIPTION_PRECISION, uiLanguage);
  const reducedPrecisionFacts = precisionFacts(QUANTIZED_FALLBACK_PRECISION, uiLanguage);
  const storageCopy = STORAGE_UI_COPY[uiLanguage];
  // La caché de modelos ya tiene su propio gestor: aquí sólo se suma para que el total del disco no
  // mienta por omisión, y el botón lleva a la pestaña donde se limpia de verdad.
  const modelCacheBytes = (models?.models ?? []).reduce((total, model) => total + model.presentBytes, 0);
  const diagnosticsCopy = DIAGNOSTICS_UI_COPY[uiLanguage];
  const jobLogCopy = JOB_LOG_UI_COPY[uiLanguage];
  const queueCopy = QUEUE_UI_COPY[uiLanguage];
  const homeCopy = HOME_UI_COPY[uiLanguage];
  const recordingCopy = RECORDING_UI_COPY[uiLanguage];
  const sourceCopy = SOURCE_UI_COPY[uiLanguage];
  const studioCopy = STUDIO_UI_COPY[uiLanguage];
  const themeCopy = THEME_UI_COPY[uiLanguage];
  const translationCopy = TRANSLATION_UI_COPY[uiLanguage];
  const translationTargetsCopy = TRANSLATION_TARGETS_UI_COPY[uiLanguage];
  const translationLanguageNames = useMemo(
    () => new Intl.DisplayNames([numberLocale(uiLanguage)], { type: "language" }),
    [uiLanguage]
  );
  const translationLanguageOptions = useMemo(
    () => TRANSLATION_LANGUAGES
      .map(({ code }) => {
        const localized = translationLanguageNames.of(code);
        return {
          code,
          label: !localized || localized.toLocaleLowerCase() === code
            ? TRANSLATION_LANGUAGE_FALLBACKS[code] ?? code.toUpperCase()
            : localized
        };
      })
      .sort((left, right) => left.label.localeCompare(right.label, numberLocale(uiLanguage))),
    [translationLanguageNames, uiLanguage]
  );
  const subtitlePreview = useMemo(
    () => buildSubtitlePreview(previewText, charactersPerLine, maxLines),
    [charactersPerLine, maxLines, previewText]
  );
  /**
   * Separación que se va a usar de verdad, con el mismo resolutor que el proceso principal.
   *
   * Sin archivo elegido todavía no hay cadencia, así que en automático el resultado sale como
   * «no se sabe» y la interfaz lo dice. Es correcto: es literalmente lo que pasa.
   */
  const resolvedMinGap = useMemo(
    () => resolveMinGap({
      mode: minGapMode,
      projectFrameRate,
      minGapMs,
      mediaFrameRate: inspection?.frameRate ?? null
    }),
    [inspection, minGapMode, minGapMs, projectFrameRate]
  );
  /**
   * Qué formatos profesionales admite la cadencia de este trabajo. Se calcula con la misma función
   * que usa la exportación, importada del núcleo: dos copias de estas reglas acabarían ofreciendo una
   * casilla que el proceso principal rechaza.
   */
  /** El glosario leido, con sus problemas, para poder ensenar ambas cosas sin releerlo en cada render. */
  const glossary = useMemo(() => parseGlossary(glossaryText), [glossaryText]);

  const formatosAdmitidos = useMemo(
    () => deliveryFormatsForFrameRate(resolvedMinGap.frameRate),
    [resolvedMinGap.frameRate]
  );
  const activeQueueItem = queue.find((item) => item.status === "running") ?? null;
  const processingProvider = activeQueueItem?.request.provider ?? provider;
  /**
   * Los idiomas del trabajo que está corriendo, leídos de **su** petición y no de los ajustes.
   *
   * `completedRequest` es la petición con la que arrancó el trabajo suelto: si el usuario cambia la
   * lista mientras corre, la pantalla tiene que seguir contando lo que se está ejecutando. Sólo se
   * cae a los ajustes cuando todavía no hay ninguna petición, que es el estado de antes de empezar.
   */
  /**
   * Los idiomas que el avance ya nombró en esta pasada.
   *
   * Es lo único que se puede afirmar sin suponer el orden de ejecución, que no es el de la lista
   * porque los idiomas se agrupan por modelo. Se limpia al cambiar de trabajo.
   */
  const translationLanguagesSeenRef = useRef<{ jobId: string | null; seen: Set<string> }>({ jobId: null, seen: new Set() });
  const processingTranslationTargets = translationTargetsOf(
    activeQueueItem?.request ?? completedRequest ?? { translationTargets }
  );
  const displayStageIds = STAGE_IDS.filter((stage) => {
    if (processingProvider === "azure" && (stage === "vad" || stage === "aligning")) return false;
    if (processingTranslationTargets.length === 0 && stage === "translating") return false;
    return true;
  });
  const activeStage = progress ? displayStageIds.indexOf(progress.stage) : -1;
  const persistedQueueSignature = useMemo(() => JSON.stringify(
    queue.map(({ id, inspection: itemInspection, request, status, result: itemResult, error: itemError }) => ({
      id,
      inspection: itemInspection,
      request,
      status,
      result: itemResult,
      error: itemError
    } satisfies DesktopQueueItemRecord))
  ), [queue]);

  useEffect(() => {
    let active = true;
    if (!window.sincro) {
      setQueueHydrated(true);
      return () => {
        active = false;
      };
    }
    void window.sincro.loadExportQueue()
      .then((items) => {
        if (!active) return;
        setQueue(items.map((item) => ({ ...item, progress: null })));
        setQueuePersistenceAvailable(true);
        setQueuePersistenceError("");
      })
      .catch((caught) => {
        if (!active) return;
        setQueuePersistenceAvailable(false);
        setQueuePersistenceError(errorMessage(caught));
      })
      .finally(() => {
        if (active) setQueueHydrated(true);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!queueHydrated || !queuePersistenceAvailable || !window.sincro) return;
    const items = JSON.parse(persistedQueueSignature) as DesktopQueueItemRecord[];
    void window.sincro.saveExportQueue(items)
      .then(() => setQueuePersistenceError(""))
      .catch((caught) => setQueuePersistenceError(errorMessage(caught)));
  }, [persistedQueueSignature, queueHydrated, queuePersistenceAvailable]);

  useEffect(() => window.sincro?.onJobProgress((event) => {
    setProgress(event);
    const queueItemId = activeQueueIdRef.current;
    if (queueItemId) {
      setQueue((current) => current.map((item) =>
        item.id === queueItemId ? { ...item, progress: event } : item
      ));
    } else {
      setView(event.stage === "complete" ? "complete" : "running");
    }
  }), []);

  useEffect(() => window.sincro?.onRemoteMediaProgress((event) => {
    setRemoteProgress(event);
  }), []);

  useEffect(() => window.sincro?.onAzureDeviceCode((prompt) => {
    setAzureDeviceCode(prompt);
  }), []);

  useEffect(() => {
    if (recordingState !== "recording") return;
    const updateElapsed = () => setRecordingElapsedMs(performance.now() - recordingStartedAtRef.current);
    updateElapsed();
    const interval = window.setInterval(updateElapsed, 250);
    return () => window.clearInterval(interval);
  }, [recordingState]);

  useEffect(() => () => {
    const recorder = mediaRecorderRef.current;
    if (recorder && recorder.state !== "inactive") {
      recorder.ondataavailable = null;
      recorder.stop();
    }
    for (const track of microphoneStreamRef.current?.getTracks() ?? []) track.stop();
    const sessionId = recordingSessionIdRef.current;
    if (sessionId) void window.sincro?.cancelAudioRecording(sessionId);
  }, []);

  const refreshModels = useCallback(async () => {
    const snapshot = await window.sincro?.getModels().catch(() => null);
    if (snapshot) setModels(snapshot);
  }, []);

  useEffect(() => {
    void refreshModels();
    return window.sincro?.onModelProgress((progress) => {
      setModelProgress((current) => ({ ...current, [progress.modelId]: progress.fraction }));
    });
  }, [refreshModels]);

  async function runModelAction(id: string, action: () => Promise<DesktopModelsSnapshot>): Promise<void> {
    setModelBusy(id);
    setModelError("");
    try {
      setModels(await action());
    } catch (caught) {
      setModelError(errorMessage(caught));
    } finally {
      setModelBusy(null);
      setModelProgress((current) => { const next = { ...current }; delete next[id]; return next; });
    }
  }

  async function requestCleanup(id: string, action: "repair" | "remove"): Promise<void> {
    const plan = await window.sincro?.planModelCleanup(id, action).catch((caught: unknown) => {
      setModelError(errorMessage(caught));
      return null;
    });
    // El plan se enseña antes de tocar nada: es la misma promesa que hace el motor de limpieza.
    if (plan) setPendingCleanup({ id, action, plan });
  }

  /**
   * Mide el disco a petición y no al abrir Configuración.
   *
   * Recorrer `artifacts/` de un usuario con meses de trabajo puede tardar, así que la medición vive
   * detrás de su propia pestaña, avisa mientras corre y nunca bloquea el resto de la interfaz.
   */
  const refreshStorage = useCallback(async () => {
    if (!window.sincro) return;
    setStorageMeasuring(true);
    setStorageError("");
    try {
      setStorageUsage(await window.sincro.getStorageUsage());
    } catch (caught) {
      setStorageError(errorMessage(caught));
    } finally {
      setStorageMeasuring(false);
    }
  }, []);

  const refreshRetentionPolicy = useCallback(async () => {
    const policy = await window.sincro?.getRetentionPolicy().catch(() => null);
    if (policy) setRetentionPolicy(policy);
  }, []);

  async function requestStorageCleanup(category: DesktopStorageCategory, includeReferenced: boolean): Promise<void> {
    setStorageError("");
    const plan = await window.sincro?.planStorageCleanup(category, includeReferenced).catch((caught: unknown) => {
      setStorageError(errorMessage(caught));
      return null;
    });
    // Igual que con los modelos: primero el plan, y sólo después de confirmarlo se borra algo.
    if (plan) setPendingStorage({ category, includeReferenced, plan });
  }

  async function applyStorageCleanup(category: DesktopStorageCategory, includeReferenced: boolean): Promise<void> {
    setStorageBusy(category);
    setStorageError("");
    try {
      setStorageUsage(await window.sincro!.applyStorageCleanup(category, includeReferenced));
    } catch (caught) {
      setStorageError(errorMessage(caught));
    } finally {
      setStorageBusy(null);
    }
  }

  async function saveRetentionPolicy(policy: DesktopRetentionPolicy): Promise<void> {
    setRetentionMessage("");
    try {
      setRetentionPolicy(await window.sincro!.saveRetentionPolicy(policy));
      setRetentionMessage(storageCopy.policySaved);
    } catch (caught) {
      setStorageError(errorMessage(caught));
    }
  }

  /**
   * Lee perfiles y selección de golpe.
   *
   * Todas las operaciones del puente devuelven el estado entero, así que aquí no se recompone nada:
   * guardar, borrar y elegir sustituyen la instantánea completa. Es lo que evita que la lista siga
   * enseñando un perfil que ya se borró.
   */
  const refreshEngine = useCallback(async () => {
    if (window.sincro) setEngineStatus(await window.sincro.localEngineStatus());
  }, []);

  const refreshToken = useCallback(async () => {
    if (!window.sincro) return;
    const status = await window.sincro.getHuggingFaceTokenStatus().catch(() => null);
    if (status) setTokenPresent(status.present);
  }, []);

  const saveToken = useCallback(async () => {
    if (!window.sincro) return;
    setTokenBusy(true);
    setTokenError(null);
    try {
      const status = await window.sincro.setHuggingFaceToken(tokenDraft);
      setTokenPresent(status.present);
      // Se limpia el campo al guardar: dejar el token a la vista no aporta nada y lo expone a
      // cualquiera que mire la pantalla.
      setTokenDraft("");
    } catch (error) {
      setTokenError(errorMessage(error));
    } finally {
      setTokenBusy(false);
    }
  }, [tokenDraft]);

  const clearToken = useCallback(async () => {
    if (!window.sincro) return;
    setTokenBusy(true);
    setTokenError(null);
    try {
      setTokenPresent((await window.sincro.clearHuggingFaceToken()).present);
    } catch (error) {
      setTokenError(errorMessage(error));
    } finally {
      setTokenBusy(false);
    }
  }, []);

  const installLocalEngine = useCallback(async () => {
    if (!window.sincro) return;
    setEngineInstalling(true);
    setEngineResult(null);
    setEngineProgress(null);
    try {
      setEngineResult(await window.sincro.installLocalEngine());
    } finally {
      /**
       * En `finally` y borrando el progreso: si el botón se quedara en «Instalando…» tras un fallo
       * del puente, el usuario no podría ni reintentar. Y un progreso que sobrevive al final se lee
       * como que sigue trabajando.
       */
      setEngineInstalling(false);
      setEngineProgress(null);
      void refreshEngine();
    }
  }, [refreshEngine]);

  const installResolvePlugin = useCallback(async () => {
    setNlePluginState("working");
    try {
      if (window.sincro) setNlePluginResult(await window.sincro.installResolvePlugin());
    } finally {
      // En `finally` porque el botón tiene que volver aunque el puente muera: dejarlo en «Instalando…»
      // para siempre es peor que un mensaje de error, porque no se puede ni reintentar.
      setNlePluginState("idle");
    }
  }, []);

  const refreshQcProfiles = useCallback(async () => {
    if (!window.sincro) return;
    setQcError("");
    try {
      setQcProfiles(await window.sincro.listQcProfiles());
    } catch (caught) {
      // Va explícito y no por `errorMessage` porque esto es un `useCallback`: sin declarar
      // el idioma en las dependencias, el aviso saldría en el idioma que hubiera al montar.
      setQcError(localizedErrorMessage(caught, uiLanguage));
    }
  }, [uiLanguage]);

  async function runQcProfileAction(
    action: (bridge: NonNullable<typeof window.sincro>) => Promise<DesktopQcProfilesSnapshot>
  ): Promise<boolean> {
    if (!window.sincro) return false;
    setQcBusy(true);
    setQcError("");
    try {
      setQcProfiles(await action(window.sincro));
      return true;
    } catch (caught) {
      setQcError(errorMessage(caught));
      return false;
    } finally {
      setQcBusy(false);
    }
  }

  const selectQcProfile = useCallback((id: string) => {
    void runQcProfileAction((bridge) => bridge.selectQcProfile(id));
  }, []);

  // `async` y no una flecha directa a propósito: sin el puente, la llamada revienta con un
  // `TypeError`, y dentro de una función asíncrona eso llega como promesa rechazada —que el panel del
  // estudio sabe enseñar— en vez de como excepción suelta dentro de un temporizador.
  const evaluateQcDocument = useCallback(
    async (request: DesktopQcEvaluateRequest) => window.sincro!.evaluateQcDocument(request),
    []
  );

  const exportQcReport = useCallback(
    async (request: DesktopQcExportRequest): Promise<DesktopQcExportResult | null> =>
      window.sincro!.exportQcReport(request),
    []
  );

  useEffect(() => {
    // Se leen una vez al arrancar y no al abrir la pestaña: el estudio también los necesita, y llegar
    // allí con la lista vacía dejaría el reporte sin perfil hasta la primera medición.
    void refreshQcProfiles();
    void refreshEngine();
    void refreshToken();
  }, [refreshQcProfiles, refreshEngine, refreshToken]);

  /**
   * El progreso del motor local, mientras dura la instalación.
   *
   * Se suscribe al montar y no al pulsar: son entre diez y treinta minutos, el usuario puede irse a
   * otra pestaña y volver, y perderse los avisos por el camino dejaría la barra clavada donde
   * estuviera — que es exactamente lo que este proyecto ya sabe que se lee como «se colgó».
   */
  useEffect(() => window.sincro?.onLocalEngineProgress(setEngineProgress), []);

  /**
   * Al aparecer un medio inspeccionado se pasa a «Nuevo proyecto»: es el siguiente paso, se haya
   * elegido el archivo en el Inicio vacío o arrastrado encima de la cola.
   */
  const hadInspectionRef = useRef(false);
  useEffect(() => {
    if (inspection && !hadInspectionRef.current && view !== "running") setScreen("create");
    hadInspectionRef.current = inspection !== null;
  }, [inspection, view]);

  /**
   * Cuántos bloques guardados tiene cada trabajo local en pausa o fallido (D-100). Se pide sólo por
   * esas filas, y sólo cuando cambia cuáles son: es una lectura del disco por fila.
   */
  const savedBlocksKey = queue
    .filter((item) => (item.status === "paused" || item.status === "failed") && item.request.provider === "local")
    .map((item) => `${item.id}:${item.status}`)
    .join("|");
  useEffect(() => {
    if (!window.sincro || savedBlocksKey === "") return;
    let active = true;
    const pedidos = queue.filter((item) => savedBlocksKey.includes(`${item.id}:`));
    void Promise.all(pedidos.map(async (item) => {
      const recuento = await window.sincro?.recoverableBlocks(item.request).catch(() => null);
      return [item.id, recuento?.saved ?? null] as const;
    })).then((pares) => {
      if (!active) return;
      setSavedBlocks((current) => {
        const next = { ...current };
        for (const [id, saved] of pares) {
          if (saved === null) delete next[id];
          else next[id] = saved;
        }
        return next;
      });
    });
    return () => { active = false; };
    // La cola entera no entra: cambia con cada aviso de avance, y esto sólo depende de qué filas hay.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [savedBlocksKey]);

  /**
   * La versión, una vez al arrancar. Un ejecutable no cambia de versión mientras está abierto.
   *
   * Si falla se queda vacía y la línea no se dibuja, en vez de enseñar un hueco o un «desconocida»
   * que no ayuda a nadie: en la vista previa del navegador no hay proceso principal al que
   * preguntar, y ahí no hay ninguna compilación que reportar.
   */
  useEffect(() => {
    void window.sincro?.getAppVersion()
      .then(setAppVersion)
      .catch(() => setAppVersion(""));
  }, []);

  useEffect(() => {
    // Capabilities are read once: a machine does not grow a GPU while the window is open.
    void window.sincro?.getComputeCapabilities()
      .then(setComputeCapabilities)
      .catch(() => setComputeCapabilities(null));
  }, []);

  useEffect(() => {
    void window.sincro?.getAzureSettings().then((settings) => {
      setAzureSettings(settings);
      setAzureForm({
        authMode: settings.authMode,
        region: settings.region,
        endpoint: settings.endpoint,
        tenantId: settings.tenantId,
        clientId: settings.clientId,
        key: "",
        containerSasUrl: "",
        ratePerHourUsd: settings.ratePerHourUsd
      });
    }).catch(() => null);
  }, []);

  useEffect(() => localStorage.setItem("sincro.transcriptionLocale", locale), [locale]);
  /**
   * La elección se guarda en las dos formas, y las dos importan.
   *
   * La lista es la verdad. La clave vieja lleva el primero porque una versión anterior de la
   * aplicación sólo sabe leer ésa: sin ella, volver atrás dejaría la casilla vacía y el usuario
   * transcribiría sin traducir sin que nadie se lo hubiera dicho. Es la misma regla que la cola
   * aplica a las peticiones encoladas, aquí sobre `localStorage`.
   */
  useEffect(() => {
    localStorage.setItem(TRANSLATION_TARGETS_KEY, JSON.stringify(translationTargets));
    const first = translationTargets[0];
    if (first) localStorage.setItem(LEGACY_TRANSLATION_TARGET_KEY, first);
    else localStorage.removeItem(LEGACY_TRANSLATION_TARGET_KEY);
  }, [translationTargets]);
  useEffect(() => localStorage.setItem("sincro.translationProfile", translationProfile), [translationProfile]);
  useEffect(() => localStorage.setItem("sincro.precision", precision), [precision]);
  useEffect(() => localStorage.setItem("sincro.precisionFallback", String(precisionFallback)), [precisionFallback]);
  useEffect(() => localStorage.setItem("sincro.exportDestination", exportDestination), [exportDestination]);
  useEffect(() => localStorage.setItem("sincro.exportSrt", String(exportSrt)), [exportSrt]);
  useEffect(() => localStorage.setItem("sincro.exportText", String(exportText)), [exportText]);
  useEffect(() => localStorage.setItem("sincro.embedSubtitles", String(embedSubtitles)), [embedSubtitles]);
  useEffect(() => localStorage.setItem("sincro.exportTtml", String(exportTtml)), [exportTtml]);
  useEffect(() => localStorage.setItem("sincro.exportItt", String(exportItt)), [exportItt]);
  useEffect(() => localStorage.setItem("sincro.exportStl", String(exportStl)), [exportStl]);
  useEffect(() => localStorage.setItem("sincro.exportAss", String(exportAss)), [exportAss]);
  useEffect(() => localStorage.setItem("sincro.exportAudio", String(exportAudio)), [exportAudio]);
  useEffect(() => localStorage.setItem("sincro.glossary", glossaryText), [glossaryText]);
  useEffect(() => localStorage.setItem("sincro.exportPreset", exportPreset), [exportPreset]);

  useEffect(() => {
    localStorage.setItem("sincro.interfaceLanguage", uiLanguage);
    document.documentElement.lang = uiLanguage;
  }, [uiLanguage]);

  useEffect(() => {
    localStorage.setItem("sincro.theme", theme);
    document.documentElement.dataset.theme = theme;
    document.documentElement.style.colorScheme = theme;
  }, [theme]);

  useEffect(() => {
    if (!previewTextEdited) setPreviewText(copy.previewText);
  }, [copy.previewText, previewTextEdited]);

  function acceptInspection(media: DesktopMediaInspection): void {
    setInspection(media);
    setTrackOrdinal(media.audioTracks.find((track) => track.isDefault)?.audioOrdinal ?? media.audioTracks[0]?.audioOrdinal ?? 0);
    setChannelIndex(null);
    setDurationSeconds(Math.max(1, Math.min(86_400, Math.ceil(media.durationMs / 1_000))));
    setResult(null);
    setCompletedRequest(null);
    setProgress(null);
    setView("ready");
  }

  function jobRequestFor(
    media: DesktopMediaInspection,
    selectedTrackOrdinal: number,
    selectedChannelIndex: number | null,
    selectedDurationSeconds: number
  ): StartLocalJobRequest {
    return {
      provider,
      sourcePath: media.path,
      sourceUrl: media.sourceUrl,
      trackOrdinal: selectedTrackOrdinal,
      channelIndex: selectedChannelIndex,
      locale,
      durationSeconds: selectedDurationSeconds,
      charactersPerLine,
      maxLines,
      // Los tres viajan juntos: el modo decide, los milisegundos siguen siendo la verdad de bajo
      // nivel y el proceso principal vuelve a resolver con la cadencia del medio que él inspecciona.
      ...minGapRequestFields({ minGapMs, minGapMode, projectFrameRate }),
      outputFormat,
      /**
       * Los dos campos viajan juntos, y el singular lleva el primero de la lista **a propósito**:
       * una versión anterior de la aplicación —o el plugin de un NLE que todavía no sepa de la
       * lista— sólo lee ése, y sin él ese trabajo se reanudaría sin traducir nada en vez de traducir
       * lo primero que pidió el usuario. Quién manda cuando están los dos lo decide
       * `translationTargetsOf`, que es el único sitio donde se decide.
       */
      translationTarget: translationTargets[0] ?? null,
      translationTargets: [...translationTargets],
      translationProfile,
      // La precisión se congela con el trabajo, no se lee al ejecutarlo: un elemento encolado ayer
      // tiene que transcribirse con lo que se decidió ayer, aunque hoy el ajuste esté en otra cosa.
      precision,
      precisionFallback,
      // Una instantanea de lo que hay AHORA: el trabajo se reanudara con este glosario aunque el
      // usuario lo cambie despues. Vacio se omite, para que una peticion sin glosario siga siendo
      // identica a las de antes de que esto existiera.
      ...(glossary.entries.length > 0 ? { glossary: glossary.entries } : {}),
      exportSettings: {
        destination: exportDestination,
        exportSrt,
        exportText,
        embedSubtitles: embedSubtitles && media.sourceType === "file",
        /**
         * Sólo se piden los que esta cadencia admite. La interfaz ya apaga las casillas imposibles,
         * pero el usuario pudo marcar EBU-STL con un archivo a 25 fps y cambiar después a uno de 24:
         * la casilla se apaga y este filtro impide que la elección vieja viaje igualmente.
         */
        exportTtml: exportTtml && formatosAdmitidos.ttml,
        exportItt: exportItt && formatosAdmitidos.itt,
        exportStl: exportStl && formatosAdmitidos.stl,
        exportAss: exportAss && formatosAdmitidos.ass,
        exportAudio,
        // La misma cadencia que resolvió la separación entre cues: una sola verdad por trabajo.
        deliveryFrameRate: resolvedMinGap.frameRate
      }
    };
  }

  /**
   * Pregunta con qué precisión transcribir cuando la memoria no llega, y no decide por el usuario.
   *
   * Devuelve la precisión con la que arrancar, o `null` si prefiere cancelar. Cuando hay memoria de
   * sobra —o el motor no es el local, o no se puede consultar— devuelve la pedida sin molestar a
   * nadie: la pregunta sólo aparece cuando de verdad hay algo que decidir.
   *
   * Se consulta justo antes de arrancar y no al abrir la aplicación, porque lo que importa es la
   * memoria que hay cuando el usuario pulsa: entre una cosa y otra pudo abrir DaVinci Resolve.
   */
  async function confirmPrecision(
    requested: TranscriptionPrecision,
    jobProvider: StartLocalJobRequest["provider"]
  ): Promise<TranscriptionPrecision | null> {
    if (!window.sincro || jobProvider !== "local") return requested;
    const report = await window.sincro.checkLocalEngineMemory(requested).catch(() => null);
    if (!report || report.requested.outcome === "sufficient" || !report.offered) return requested;
    return new Promise<TranscriptionPrecision | null>((resolve) => {
      setPrecisionOffer({ report, resolve });
    });
  }

  function answerPrecisionOffer(choice: TranscriptionPrecision | null): void {
    precisionOffer?.resolve(choice);
    setPrecisionOffer(null);
  }

  async function inspectPath(path: string): Promise<void> {
    setView("inspecting");
    setError("");
    setRemoteProgress(null);
    try {
      const media = desktopAvailable ? await window.sincro!.inspectMedia(path) : mockInspection;
      acceptInspection(media);
    } catch (caught) {
      setError(errorMessage(caught));
      setView("error");
    }
  }

  async function inspectPaths(paths: string[], queueAll = false): Promise<void> {
    if (paths.length === 0) return;
    if (paths.length === 1 && !queueAll) {
      await inspectPath(paths[0]!);
      return;
    }
    if (!window.sincro) {
      if (queueAll) {
        const defaultTrack = mockInspection.audioTracks[0]?.audioOrdinal ?? 0;
        const mockDuration = Math.max(1, Math.ceil(mockInspection.durationMs / 1_000));
        setQueue((current) => [...current, createExportQueueItem(
          crypto.randomUUID(),
          mockInspection,
          jobRequestFor(mockInspection, defaultTrack, null, mockDuration)
        )]);
      } else {
        acceptInspection(mockInspection);
      }
      return;
    }

    setQueuePreparing(true);
    setView("inspecting");
    setError("");
    setRemoteProgress(null);
    const inspected: DesktopMediaInspection[] = [];
    const failures: string[] = [];
    try {
      for (const path of paths) {
        try {
          inspected.push(await window.sincro.inspectMedia(path));
        } catch (caught) {
          const filename = path.split(/[\\/]/).at(-1) ?? path;
          failures.push(`${filename}: ${errorMessage(caught)}`);
        }
      }
      const additions = inspected.map((media) => {
        const defaultTrack = media.audioTracks.find((track) => track.isDefault)?.audioOrdinal
          ?? media.audioTracks[0]?.audioOrdinal
          ?? 0;
        const mediaDuration = Math.max(1, Math.min(86_400, Math.ceil(media.durationMs / 1_000)));
        return createExportQueueItem(
          crypto.randomUUID(),
          media,
          jobRequestFor(media, defaultTrack, null, mediaDuration)
        );
      });
      setQueue((current) => [...current, ...additions]);
      setInspection(null);
      setResult(null);
      setProgress(null);
      setView(failures.length > 0 && additions.length === 0 ? "error" : "empty");
      setError(failures.join("\n"));
    } finally {
      setQueuePreparing(false);
    }
  }

  async function chooseMedia(): Promise<void> {
    if (!desktopAvailable) {
      await inspectPath(mockInspection.path);
      return;
    }
    const paths = await window.sincro!.pickMediaFiles();
    await inspectPaths(paths);
  }

  async function chooseQueueMedia(): Promise<void> {
    if (!desktopAvailable) {
      await inspectPaths([mockInspection.path], true);
      return;
    }
    const paths = await window.sincro!.pickMediaFiles();
    await inspectPaths(paths, true);
  }

  function handleDragEnter(event: React.DragEvent<HTMLElement>): void {
    event.preventDefault();
    if (!event.dataTransfer.types.includes("Files") || isBusy) return;
    dragDepth.current += 1;
    setDragActive(true);
  }

  function handleDragLeave(event: React.DragEvent<HTMLElement>): void {
    event.preventDefault();
    dragDepth.current = Math.max(0, dragDepth.current - 1);
    if (dragDepth.current === 0) setDragActive(false);
  }

  async function handleFileDrop(event: React.DragEvent<HTMLElement>): Promise<void> {
    event.preventDefault();
    dragDepth.current = 0;
    setDragActive(false);
    if (isBusy) return;
    const files = Array.from(event.dataTransfer.files);
    if (files.length === 0) return;
    setSourceMode("file");
    if (!window.sincro) {
      await inspectPath(mockInspection.path);
      return;
    }
    const paths = files.map((file) => window.sincro!.getPathForFile(file)).filter(Boolean);
    if (paths.length === 0) {
      setError("No se pudo leer la ruta del archivo arrastrado.");
      setView("error");
      return;
    }
    await inspectPaths(paths);
  }

  async function inspectRemoteUrl(): Promise<void> {
    if (!remoteUrl.trim()) return;
    setView("inspecting");
    setError("");
    setRemoteProgress({ stage: "validating", fraction: null, detail: sourceCopy.downloadPreparing });
    try {
      const media = desktopAvailable
        ? await window.sincro!.inspectRemoteMedia(remoteUrl)
        : { ...mockInspection, filename: "video-del-enlace.webm", sourceType: "url" as const, sourceUrl: remoteUrl };
      acceptInspection(media);
    } catch (caught) {
      setError(errorMessage(caught));
      setView("error");
    }
  }

  async function startAudioRecording(): Promise<void> {
    if (!window.sincro || !navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      setError(recordingCopy.desktopOnly);
      setView("error");
      return;
    }
    setRecordingState("starting");
    setRecordingElapsedMs(0);
    setError("");
    recordingWriteErrorRef.current = null;
    recordingWritesRef.current = Promise.resolve();
    let stream: MediaStream | null = null;
    let sessionId: string | null = null;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true
        },
        video: false
      });
      const mimeType = [
        "audio/webm;codecs=opus",
        "audio/webm",
        "audio/ogg;codecs=opus",
        "audio/ogg"
      ].find((candidate) => MediaRecorder.isTypeSupported(candidate));
      const recorder = mimeType
        ? new MediaRecorder(stream, { mimeType, audioBitsPerSecond: 128_000 })
        : new MediaRecorder(stream);
      const session = await window.sincro.startAudioRecording(recorder.mimeType || mimeType || "audio/webm");
      sessionId = session.id;
      recordingSessionIdRef.current = session.id;
      microphoneStreamRef.current = stream;
      mediaRecorderRef.current = recorder;
      recorder.ondataavailable = (event) => {
        if (event.data.size === 0 || recordingWriteErrorRef.current) return;
        const append = recordingWritesRef.current.then(async () => {
          const bytes = new Uint8Array(await event.data.arrayBuffer());
          await window.sincro!.appendAudioRecording(session.id, bytes);
        });
        recordingWritesRef.current = append.catch((caught: unknown) => {
          recordingWriteErrorRef.current ??= caught;
        });
      };
      recorder.onerror = () => {
        recordingWriteErrorRef.current ??= new Error(recordingCopy.microphoneError);
      };
      recordingStartedAtRef.current = performance.now();
      recorder.start(1_000);
      setRecordingState("recording");
    } catch (caught) {
      for (const track of stream?.getTracks() ?? []) track.stop();
      if (sessionId) await window.sincro.cancelAudioRecording(sessionId).catch(() => undefined);
      recordingSessionIdRef.current = null;
      microphoneStreamRef.current = null;
      mediaRecorderRef.current = null;
      setRecordingState("idle");
      setError(`${recordingCopy.microphoneError} ${errorMessage(caught)}`);
      setView("error");
    }
  }

  async function stopAudioRecording(): Promise<void> {
    const recorder = mediaRecorderRef.current;
    const sessionId = recordingSessionIdRef.current;
    if (!recorder || !sessionId || !window.sincro) return;
    setRecordingState("stopping");
    setError("");
    try {
      if (recorder.state !== "inactive") {
        await new Promise<void>((resolveStop) => {
          recorder.addEventListener("stop", () => resolveStop(), { once: true });
          recorder.stop();
        });
      }
      for (const track of microphoneStreamRef.current?.getTracks() ?? []) track.stop();
      await recordingWritesRef.current;
      if (recordingWriteErrorRef.current) throw recordingWriteErrorRef.current;
      const media = await window.sincro.finishAudioRecording(sessionId);
      recordingSessionIdRef.current = null;
      setRecordingInspection(media);
      setRecordingSrt(true);
      setRecordingText(false);
      setRecordingOutputOpen(true);
      setView("empty");
    } catch (caught) {
      await window.sincro.cancelAudioRecording(sessionId).catch(() => undefined);
      recordingSessionIdRef.current = null;
      setError(errorMessage(caught));
      setView("error");
    } finally {
      for (const track of microphoneStreamRef.current?.getTracks() ?? []) track.stop();
      microphoneStreamRef.current = null;
      mediaRecorderRef.current = null;
      setRecordingState("idle");
    }
  }

  function toggleRecordingOutput(output: "srt" | "text", checked: boolean): void {
    const nextSrt = output === "srt" ? checked : recordingSrt;
    const nextText = output === "text" ? checked : recordingText;
    if (!nextSrt && !nextText) return;
    if (output === "srt") setRecordingSrt(checked);
    else setRecordingText(checked);
  }

  function confirmRecordingOutputs(): void {
    if (!recordingInspection || (!recordingSrt && !recordingText)) return;
    setExportSrt(recordingSrt);
    setExportText(recordingText);
    setEmbedSubtitles(false);
    setExportDestination("sincro-folder");
    setExportPreset(recordingSrt && recordingText ? "files" : recordingSrt ? "subtitles" : "custom");
    acceptInspection(recordingInspection);
    setRecordingInspection(null);
    setRecordingOutputOpen(false);
  }

  function changeSource(): void {
    if (isBusy) return;
    setInspection(null);
    setResult(null);
    setCompletedRequest(null);
    setProgress(null);
    setRemoteProgress(null);
    setError("");
    setView("empty");
  }

  async function runJob(): Promise<void> {
    if (!inspection || !window.sincro) return;
    // Se pregunta antes de mover la vista a «en curso»: enseñar una barra de progreso encima de un
    // diálogo que todavía no se ha contestado haría creer que el trabajo ya arrancó.
    const chosen = await confirmPrecision(precision, provider);
    if (chosen === null) return;
    // Lo que corre se mira en el Inicio, en «Ahora mismo» (D-101).
    setScreen("home");
    const request = { ...jobRequestFor(inspection, trackOrdinal, channelIndex, durationSeconds), precision: chosen };
    setView("running");
    setResult(null);
    setCompletedRequest(request);
    setError("");
    setProgress({ jobId: "pending", stage: "analyzing", fraction: 0, detail: copy.startingLocalJob, elapsedMs: 0 });
    try {
      const completed = await window.sincro.startLocalJob(
        request
      );
      setResult(completed);
      setView("complete");
    } catch (caught) {
      setError(errorMessage(caught));
      setView("error");
    }
  }

  async function openSubtitleStudio(target: StudioTarget): Promise<void> {
    if (!window.sincro) return;
    setStudioTarget(target);
    setStudioDocument(null);
    setStudioConform(null);
    setConformedFilename("");
    setStudioError("");
    setStudioLoading(true);
    try {
      const document = await window.sincro.openStudio({
        sourcePath: target.inspection.path,
        normalizedPath: target.result.normalizedPath,
        outputDirectory: target.result.outputDirectory,
        trackOrdinal: target.request.trackOrdinal,
        channelIndex: target.request.channelIndex,
        startSeconds: target.request.startSeconds ?? 0,
        durationSeconds: target.result.durationSeconds,
        charactersPerLine: target.request.charactersPerLine,
        maxLines: target.request.maxLines,
        // La del trabajo, no la del compositor: revisar tiene que enseñar los tiempos entregados.
        // Se vuelve a resolver con los mismos datos que usó el trabajo —su modo, su cadencia forzada
        // y la cadencia del medio que quedó guardada en la inspección—, porque si el trabajo se
        // compuso en automático a 83 ms, abrir el estudio con los 80 ms del campo manual movería los
        // OUT que se entregaron. Un trabajo anterior a P1-18 no trae nada y cae en el valor
        // por defecto, que es con el que se compuso.
        minGapMs: resolveRequestMinGapMs(target.request, target.inspection)
      });
      setStudioDocument(document);
    } catch (caught) {
      setStudioError(errorMessage(caught));
    } finally {
      setStudioLoading(false);
    }
  }

  function closeSubtitleStudio(): void {
    setStudioTarget(null);
    setStudioDocument(null);
    setStudioConform(null);
    setConformedFilename("");
    setStudioError("");
    setStudioLoading(false);
  }

  /**
   * Recompone lo que no está editado a mano.
   *
   * Los cues viajan enteros porque el proceso principal no guarda cuáles tocó el usuario: los tiene
   * el estudio, que es donde se editan. Mandarlos es lo que permite que la recomposición respete el
   * trabajo manual en vez de preguntarle al usuario si acepta perderlo.
   */
  async function recomposeStudio(
    cues: DesktopStudioCue[],
    charactersPerLine: number,
    lines: number,
    minGapMs: number
  ): Promise<Pick<DesktopStudioDocument, "cues" | "warningCount">> {
    if (!window.sincro || !studioDocument) throw new Error("La sesión de revisión ya no está disponible.");
    return window.sincro.recomposeStudio({
      sessionId: studioDocument.sessionId,
      cues,
      charactersPerLine,
      maxLines: lines,
      minGapMs
    });
  }

  /**
   * Guarda el trabajo manual sin exportar nada. Lo llama el estudio solo, tras una pausa al editar.
   *
   * Devuelve `null` cuando no se pudo escribir, y el estudio lo enseña: una persistencia que falla
   * en silencio es peor que no tenerla, porque el usuario cierra tranquilo creyendo que está a salvo.
   */
  async function persistStudioProject(
    cues: DesktopStudioCue[],
    charactersPerLine: number,
    lines: number,
    minGapMs: number
  ): Promise<string | null> {
    if (!window.sincro || !studioDocument) return null;
    const result = await window.sincro.persistStudioProject({
      sessionId: studioDocument.sessionId,
      cues,
      charactersPerLine,
      maxLines: lines,
      minGapMs
    });
    return result.projectPath;
  }

  /** Vuelve a una versión guardada, con la configuración que tenía entonces. */
  async function restoreStudioVersion(
    savedAt: string
  ): Promise<Pick<DesktopStudioDocument, "cues" | "warningCount" | "charactersPerLine" | "maxLines" | "minGapMs">> {
    if (!window.sincro || !studioDocument) throw new Error("La sesión de revisión ya no está disponible.");
    return window.sincro.restoreStudioVersion({ sessionId: studioDocument.sessionId, savedAt });
  }

  /** Elige el medio de la versión nueva del corte. Inspeccionarlo es lo que lo autoriza. */
  async function pickRevisedCut(): Promise<DesktopMediaInspection | null> {
    if (!window.sincro) return null;
    const path = await window.sincro.pickMedia();
    if (!path) return null;
    return window.sincro.inspectMedia(path);
  }

  /**
   * Traslada los subtítulos al corte nuevo y **reemplaza el documento del estudio**.
   *
   * El estudio se remonta al cambiar `mediaUrl`, y eso es deliberado: el historial de deshacer
   * guarda tiempos del corte anterior, así que deshacer después del traslado colocaría subtítulos
   * de la versión vieja sobre el video nuevo. Los huérfanos viven fuera del estudio justamente para
   * sobrevivir a ese remontaje.
   */
  async function conformStudio(
    revisedPath: string,
    trackOrdinal: number,
    cues: DesktopStudioCue[],
    charactersPerLine: number,
    lines: number,
    minGapMs: number
  ): Promise<DesktopConformResult> {
    if (!window.sincro || !studioDocument) throw new Error("La sesión de revisión ya no está disponible.");
    const result = await window.sincro.conformStudio({
      sessionId: studioDocument.sessionId,
      revisedPath,
      trackOrdinal,
      cues,
      charactersPerLine,
      maxLines: lines,
      minGapMs
    });
    setStudioDocument({
      ...studioDocument,
      mediaUrl: result.mediaUrl,
      waveformDataUrl: result.waveformDataUrl,
      durationMs: result.durationMs,
      sourceStartMs: 0,
      trackOrdinal,
      charactersPerLine,
      maxLines: lines,
      minGapMs,
      cues: result.cues,
      warningCount: result.warningCount
    });
    setStudioConform(result);
    setConformedFilename(revisedPath.split(/[\\/]/u).at(-1) ?? revisedPath);
    return result;
  }

  async function saveStudio(
    cues: DesktopStudioCue[],
    charactersPerLine: number,
    lines: number,
    minGapMs: number,
    formats: DesktopStudioSaveFormat[]
  ): Promise<DesktopStudioSaveResult> {
    if (!window.sincro || !studioDocument) throw new Error("La sesión de revisión ya no está disponible.");
    return window.sincro.saveStudio({
      sessionId: studioDocument.sessionId,
      cues,
      charactersPerLine,
      maxLines: lines,
      minGapMs,
      formats
    });
  }

  async function cancelJob(): Promise<void> {
    if (progress?.jobId && progress.jobId !== "pending") await window.sincro?.cancelJob(progress.jobId);
  }

  function enqueueCurrent(): void {
    if (!inspection) return;
    setQueue((current) => [...current, createExportQueueItem(
      crypto.randomUUID(),
      inspection,
      jobRequestFor(inspection, trackOrdinal, channelIndex, durationSeconds)
    )]);
    setInspection(null);
    setResult(null);
    setCompletedRequest(null);
    setProgress(null);
    setError("");
    setView("empty");
    setScreen("home");
  }

  /**
   * «Nuevo proyecto»: el asistente de siempre, desde cero. Mientras algo corre no se puede, por lo
   * mismo que antes no se podía elegir otro archivo: hay una sola máquina de estados del trabajo, y
   * empezar a inspeccionar otro medio pisaría la del que está en marcha.
   */
  function startNewProject(): void {
    if (isBusy) return;
    changeSource();
    setScreen("create");
  }

  async function runQueue(): Promise<void> {
    if (!window.sincro || queueRunning) return;
    /**
     * Se corren los pendientes **y los pausados**: reanudar es volver a darle a empezar, y los
     * checkpoints hacen que un pausado siga donde lo dejó en vez de repetir lo hecho. Pedir un botón
     * aparte de «reanudar» sería un clic más para lo mismo.
     */
    const pendingItems = queue.filter((item) => item.status === "pending" || item.status === "paused");
    if (pendingItems.length === 0) return;

    // Se pregunta una sola vez y antes de empezar, no en mitad de la tanda: interrumpir una cola de
    // ocho archivos en el quinto para preguntar es peor que preguntar al pulsar. La respuesta se
    // aplica a los elementos que pedían esa misma precisión y no a todos, para no pisar la decisión
    // de uno que se encoló con otra distinta.
    const pendingLocal = pendingItems.filter((item) => item.request.provider === "local");
    let items = pendingItems;
    if (pendingLocal.length > 0) {
      const asked = pendingLocal[0]!.request.precision ?? DEFAULT_TRANSCRIPTION_PRECISION;
      const chosen = await confirmPrecision(asked, "local");
      if (chosen === null) return;
      if (chosen !== asked) {
        const updated = new Map(pendingLocal
          .filter((item) => (item.request.precision ?? DEFAULT_TRANSCRIPTION_PRECISION) === asked)
          .map((item) => [item.id, { ...item, request: { ...item.request, precision: chosen } }]));
        items = pendingItems.map((item) => updated.get(item.id) ?? item);
        setQueue((current) => current.map((entry) => updated.get(entry.id) ?? entry));
      }
    }

    queueStopRequestedRef.current = false;
    setQueueRunning(true);
    setView("running");
    setResult(null);
    setCompletedRequest(null);
    setError("");
    await runSequentialExportQueue(
      items,
      (item) => window.sincro!.startLocalJob(item.request),
      {
        shouldStop: () => queueStopRequestedRef.current,
        onStart: (item) => {
          activeQueueIdRef.current = item.id;
          setProgress({
            jobId: "pending",
            stage: "analyzing",
            fraction: 0,
            detail: copy.startingLocalJob,
            elapsedMs: 0
          });
          setQueue((current) => current.map((entry) =>
            entry.id === item.id
              ? { ...entry, status: "running", progress: null, result: null, error: "" }
              : entry
          ));
        },
        onSuccess: (item, completed) => {
          setQueue((current) => current.map((entry) =>
            entry.id === item.id
              ? { ...entry, status: "completed", progress: null, result: completed, error: "" }
              : entry
          ));
        },
        onFailure: (item, caught) => {
          const stopped = queueStopRequestedRef.current;
          setQueue((current) => current.map((entry) =>
            entry.id === item.id
              ? {
                ...entry,
                // Pausar no es fallar ni descartar (P1-01): el elemento queda pausado, que dice que
                // tiene trabajo hecho detrás, y eso sobrevive a cerrar la aplicación.
                status: stopped ? "paused" : "failed",
                progress: null,
                error: stopped ? "" : errorMessage(caught)
              }
              : entry
          ));
        }
      }
    );
    activeQueueIdRef.current = null;
    setQueueRunning(false);
    setProgress(null);
    setView(inspection ? "ready" : "empty");
  }

  async function stopQueue(): Promise<void> {
    queueStopRequestedRef.current = true;
    if (progress?.jobId && progress.jobId !== "pending") {
      await window.sincro?.cancelJob(progress.jobId);
    }
  }

  function removeQueueItem(id: string): void {
    if (queueRunning) return;
    if (queueEditor?.itemId === id) setQueueEditor(null);
    setQueue((current) => current.filter((item) => item.id !== id));
  }

  function openQueueItemEditor(item: ExportQueueItem): void {
    if (queueRunning || item.status === "running") return;
    const request = item.request;
    setQueueEditor({
      itemId: item.id,
      request: {
        ...request,
        exportSettings: {
          ...request.exportSettings,
          exportSrt: request.exportSettings.exportSrt ?? request.outputFormat !== "text",
          exportText: request.exportSettings.exportText ?? request.outputFormat !== "srt",
          embedSubtitles: request.exportSettings.embedSubtitles && item.inspection.sourceType === "file"
        }
      }
    });
  }

  function updateQueueEditorRequest(patch: Partial<StartLocalJobRequest>): void {
    setQueueEditor((current) => current
      ? { ...current, request: { ...current.request, ...patch } }
      : current
    );
  }

  function updateQueueEditorExport(patch: Partial<StartLocalJobRequest["exportSettings"]>): void {
    setQueueEditor((current) => current
      ? {
        ...current,
        request: {
          ...current.request,
          exportSettings: { ...current.request.exportSettings, ...patch }
        }
      }
      : current
    );
  }

  function changeQueueEditorDeliverable(deliverable: "srt" | "text" | "video", checked: boolean): void {
    if (!queueEditor) return;
    const settings = queueEditor.request.exportSettings;
    const nextSrt = deliverable === "srt" ? checked : Boolean(settings.exportSrt);
    const nextText = deliverable === "text" ? checked : Boolean(settings.exportText);
    const nextVideo = deliverable === "video" ? checked : settings.embedSubtitles;
    const item = queue.find((entry) => entry.id === queueEditor.itemId);
    const videoAvailable = item?.inspection.sourceType === "file";
    if (!nextSrt && !nextText && !(nextVideo && videoAvailable)) return;
    if (deliverable === "srt") updateQueueEditorExport({ exportSrt: checked });
    if (deliverable === "text") updateQueueEditorExport({ exportText: checked });
    if (deliverable === "video") updateQueueEditorExport({ embedSubtitles: checked && videoAvailable });
  }

  function saveQueueItemEditor(): void {
    if (!queueEditor) return;
    const item = queue.find((entry) => entry.id === queueEditor.itemId);
    if (!item) {
      setQueueEditor(null);
      return;
    }
    const request = queueEditor.request;
    const track = item.inspection.audioTracks.find((candidate) => candidate.audioOrdinal === request.trackOrdinal)
      ?? item.inspection.audioTracks[0];
    if (!track) return;
    const channelIndex = request.channelIndex !== null
      && request.channelIndex >= 0
      && request.channelIndex < (track.channels ?? 0)
      ? request.channelIndex
      : null;
    const exportSrt = Boolean(request.exportSettings.exportSrt);
    const exportText = Boolean(request.exportSettings.exportText);
    const embedSubtitles = request.exportSettings.embedSubtitles && item.inspection.sourceType === "file";
    if (!exportSrt && !exportText && !embedSubtitles) return;
    const updatedRequest: StartLocalJobRequest = {
      ...request,
      provider: request.provider,
      trackOrdinal: track.audioOrdinal,
      channelIndex,
      outputFormat: outputFormatForDeliverables(exportSrt, exportText),
      exportSettings: {
        destination: item.inspection.sourceType === "file"
          ? request.exportSettings.destination
          : "sincro-folder",
        exportSrt,
        exportText,
        embedSubtitles
      }
    };
    setQueue((current) => current.map((entry) =>
      entry.id === item.id ? replaceExportQueueItemRequest(entry, updatedRequest) : entry
    ));
    setQueueEditor(null);
  }

  function retryQueueItem(id: string): void {
    if (queueRunning) return;
    setQueue((current) => current.map((item) =>
      item.id === id ? { ...item, status: "pending", progress: null, error: "" } : item
    ));
  }

  /**
   * Quita las filas terminadas, **menos las que se dejaron traducciones**.
   *
   * Es la mitad del problema que resolvía esta tanda: enseñar el check verde de un trabajo al que le
   * faltan idiomas ya escondía la noticia, y dejarla al alcance de este botón la borraba antes de
   * que nadie la leyera. Quien quiera quitarlas puede hacerlo fila a fila, que es una decisión
   * consciente en vez de una limpieza que se lleva algo por delante.
   */
  function clearCompletedQueueItems(): void {
    if (queueRunning) return;
    setQueue((current) => current.filter((item) => (
      item.status !== "completed" || hasFailedTranslations(item.result)
    )));
  }

  /**
   * Vuelve a encolar todo lo que se quedó sin traducción, de una vez.
   *
   * Cuando el traductor estaba mal configurado el problema era **uno** y las filas son veinte, y ni
   * `runQueue` ni el botón de reintentar de una fila fallida las alcanzan en bloque. Sin esto habría
   * que tocarlas a mano una por una para arreglar algo que ya se arregló.
   */
  function requeueFailedTranslationItems(): void {
    if (queueRunning) return;
    setQueue((current) => requeueFailedTranslations(current));
  }

  function openSettings(tab: "general" | "azure" | "export" | "models" = "general"): void {
    setSettingsTab(tab);
    if (tab === "models") void refreshModels();
    setAzureMessage("");
    setSettingsOpen(true);
  }

  /**
   * Abre el visor y carga la lista de registros.
   *
   * Se pide al abrir y no al arrancar la aplicación: la lista lee cada archivo del disco para
   * resumirlo, y hacerlo en cada arranque gastaría trabajo para algo que casi nunca se mira.
   */
  async function openJobLogs(): Promise<void> {
    if (!window.sincro) return;
    setJobLogOpen(true);
    setJobLogMessage("");
    setJobLogDocument(null);
    setJobLogBusy(true);
    try {
      const available = await window.sincro.listJobLogs();
      setJobLogs(available);
      // Con un solo registro no hay nada que elegir: se abre directamente el que hay.
      if (available.length === 1) await showJobLog(available[0]!.jobId);
    } catch (caught) {
      setJobLogs([]);
      setJobLogMessage(errorMessage(caught));
    } finally {
      setJobLogBusy(false);
    }
  }

  async function showJobLog(jobId: string): Promise<void> {
    if (!window.sincro) return;
    setJobLogBusy(true);
    setJobLogMessage("");
    try {
      setJobLogDocument(await window.sincro.readJobLog(jobId));
    } catch (caught) {
      setJobLogMessage(errorMessage(caught));
    } finally {
      setJobLogBusy(false);
    }
  }

  async function exportJobLog(jobId: string): Promise<void> {
    if (!window.sincro) return;
    setJobLogBusy(true);
    setJobLogMessage("");
    try {
      const exported = await window.sincro.exportJobLog(jobId);
      setJobLogMessage(exported ? jobLogCopy.exported : jobLogCopy.canceled);
    } catch (caught) {
      setJobLogMessage(errorMessage(caught));
    } finally {
      setJobLogBusy(false);
    }
  }

  async function exportDiagnostics(): Promise<void> {
    if (!window.sincro) return;
    setDiagnosticBusy(true);
    setDiagnosticMessage("");
    try {
      const exported = await window.sincro.exportDiagnostics({
        interfaceLanguage: uiLanguage,
        theme,
        view,
        provider,
        queue: queueCounts,
        lastError: error || studioError || queuePersistenceError,
        azure: {
          configured: Boolean(azureSettings?.configured),
          connected: Boolean(azureSettings?.connected),
          authMode: azureSettings?.authMode ?? null
        }
      });
      setDiagnosticMessage(exported ? diagnosticsCopy.exported : diagnosticsCopy.canceled);
    } catch (caught) {
      setDiagnosticMessage(errorMessage(caught));
    } finally {
      setDiagnosticBusy(false);
    }
  }

  function applyExportPreset(preset: Exclude<ExportPreset, "custom">): void {
    setExportPreset(preset);
    setExportSrt(true);
    setExportText(preset !== "subtitles");
    setEmbedSubtitles(preset === "all");
  }

  function changeDeliverable(deliverable: "srt" | "text" | "video", checked: boolean): void {
    const nextSrt = deliverable === "srt" ? checked : exportSrt;
    const nextText = deliverable === "text" ? checked : exportText;
    const nextVideo = deliverable === "video" ? checked : embedSubtitles;
    const videoAvailable = !inspection || inspection.sourceType === "file";
    if (!nextSrt && !nextText && !(nextVideo && videoAvailable)) return;
    if (deliverable === "srt") setExportSrt(checked);
    if (deliverable === "text") setExportText(checked);
    if (deliverable === "video") setEmbedSubtitles(checked);
    setExportPreset("custom");
  }

  async function saveAndConnectAzure(): Promise<void> {
    if (!window.sincro) {
      setAzureMessage(azureCopy.azureNeedsSetup);
      return;
    }
    setAzureBusy(true);
    setAzureMessage(azureForm.authMode === "api-key" ? azureCopy.testingConnection : azureCopy.connectingAccount);
    setAzureDeviceCode(null);
    try {
      const saved = await window.sincro.saveAzureSettings(azureForm);
      setAzureSettings(saved);
      const connection = azureForm.authMode === "api-key"
        ? await window.sincro.testAzureConnection()
        : await window.sincro.connectAzureAccount();
      setAzureSettings(connection.settings);
      setAzureMessage(connection.message);
      setAzureForm((current) => ({ ...current, key: "", containerSasUrl: "" }));
    } catch (caught) {
      setAzureMessage(errorMessage(caught));
    } finally {
      setAzureBusy(false);
    }
  }

  async function disconnectAzure(): Promise<void> {
    if (!window.sincro) return;
    setAzureBusy(true);
    try {
      const cleared = await window.sincro.disconnectAzure();
      setAzureSettings(cleared);
      setAzureForm(EMPTY_AZURE_FORM);
      setProvider("local");
      setAzureMessage("");
      setAzureDeviceCode(null);
    } finally {
      setAzureBusy(false);
    }
  }

  const isBusy = !queueHydrated || view === "running" || view === "inspecting" || queueRunning || queuePreparing || recordingState !== "idle";
  const azureReady = Boolean(azureSettings?.connected);
  // Until capabilities are known the local engine stays offered: assuming the worst would
  // hide the main path on every start while detection is still in flight.
  const localEngineReady = computeCapabilities === null || computeCapabilities.localEngineSupported;
  const estimatedAzureCost = durationSeconds / 3_600 * (azureSettings?.ratePerHourUsd ?? azureForm.ratePerHourUsd);
  const selectedTrack = inspection?.audioTracks.find((track) => track.audioOrdinal === trackOrdinal) ?? null;
  const effectiveEmbedSubtitles = embedSubtitles && (!inspection || inspection.sourceType === "file");
  const hasSelectedDeliverable = exportSrt || exportText || effectiveEmbedSubtitles;
  const usesSubtitleLayout = exportSrt || effectiveEmbedSubtitles;
  const outputFormat = outputFormatForDeliverables(exportSrt, exportText);
  const queueCounts = exportQueueCounts(queue);
  // Los pausados tambien se pueden correr, asi que cuentan para saber si hay algo que iniciar.
  const runnableQueueCount = queueCounts.pending + queueCounts.paused;
  // Las filas terminadas a las que les falta algún idioma. El botón de relanzarlas en bloque sólo
  // aparece cuando hay alguna: un botón permanente para un caso que casi nunca ocurre es ruido.
  const queueWithFailedTranslations = queueItemsWithFailedTranslations(queue);
  const exportPresetMatchesSelection =
    (exportPreset === "subtitles" && exportSrt && !exportText && !effectiveEmbedSubtitles) ||
    (exportPreset === "files" && exportSrt && exportText && !effectiveEmbedSubtitles) ||
    (exportPreset === "all" && exportSrt && exportText && effectiveEmbedSubtitles);
  const displayedExportPreset = exportPreset === "custom" || !exportPresetMatchesSelection
    ? "custom"
    : exportPreset;
  const queueEditorItem = queueEditor
    ? queue.find((item) => item.id === queueEditor.itemId) ?? null
    : null;
  const queueEditorTrack = queueEditorItem && queueEditor
    ? queueEditorItem.inspection.audioTracks.find((track) => track.audioOrdinal === queueEditor.request.trackOrdinal)
      ?? queueEditorItem.inspection.audioTracks[0]
      ?? null
    : null;
  // Los idiomas de la fila que se está editando, por la función común: la fila pudo encolarse antes
  // de P1-05 y traer sólo el singular, y abrir el editor no puede convertir eso en «no traducir».
  const queueEditorTargets = translationTargetsOf(queueEditor?.request ?? {});
  const queueEditorExportSrt = Boolean(queueEditor?.request.exportSettings.exportSrt);
  const queueEditorExportText = Boolean(queueEditor?.request.exportSettings.exportText);
  const queueEditorEmbed = Boolean(
    queueEditor?.request.exportSettings.embedSubtitles
    && queueEditorItem?.inspection.sourceType === "file"
  );
  const queueEditorUsesSubtitleLayout = queueEditorExportSrt || queueEditorEmbed;
  // La separación que aplicará esa fila, resuelta con su propio modo y con la cadencia que quedó
  // guardada al inspeccionar. Una fila anterior a los modos cae en sus milisegundos de siempre.
  const queueEditorMinGapMs = resolveRequestMinGapMs(queueEditor?.request, queueEditorItem?.inspection);
  const queueEditorHasDeliverable = queueEditorExportSrt || queueEditorExportText || queueEditorEmbed;
  const queueEditorCanSave = Boolean(
    queueEditorItem
    && queueEditorTrack
    && queueEditorHasDeliverable
    && (queueEditor?.request.provider !== "azure" || azureReady)
  );

  const queueGroups = exportQueueGroups(queue, view === "running" ? activeQueueItem?.id ?? null : null);
  const liveMetrics = view === "running" ? runningMetrics(progress, uiLanguage, homeCopy) : [];
  // El aviso de «antes de empezar» sólo con un dato que lo diga: sin puente no se sabe, y no saber no
  // es lo mismo que faltar.
  const setupNeeded = (models !== null && models.missingRequired > 0) || (engineStatus !== null && engineStatus.status !== "ready");
  const runningItem = activeQueueItem;
  const runningInspection = runningItem?.inspection ?? inspection;
  const runningRequest = runningItem?.request ?? completedRequest;
  const outputsOf = (request: StartLocalJobRequest): string => [
    request.exportSettings.exportSrt ? "SRT" : "",
    request.exportSettings.exportText ? "TXT" : "",
    request.exportSettings.embedSubtitles ? "Video" : ""
  ].filter(Boolean).join(" + ");
  const runningMeta = runningInspection && runningRequest
    ? `${formatDuration(runningInspection.durationMs)} · ${copy.track} ${runningRequest.trackOrdinal + 1} · ${outputsOf(runningRequest)}${translationTargetsSummary(runningRequest)}`
    : "";
  const queueMaterialMs = queue.reduce((total, item) => total + item.inspection.durationMs, 0);
  const showDraft = inspection !== null && result === null && view !== "running" && view !== "inspecting" && screen === "home";
  const homeIsEmpty = queue.length === 0 && view !== "running" && result === null && inspection === null;
  const dropCard = <section
          className={`drop-card ${view === "inspecting" ? "loading" : ""} ${dragActive ? "drag-active" : ""}`}
          onDragEnter={handleDragEnter}
          onDragOver={(event) => { event.preventDefault(); if (!isBusy) event.dataTransfer.dropEffect = "copy"; }}
          onDragLeave={handleDragLeave}
          onDrop={(event) => { void handleFileDrop(event); }}
        >
          <div className="source-tabs" role="tablist">
            <button type="button" role="tab" aria-selected={sourceMode === "file"} className={sourceMode === "file" ? "active" : ""} onClick={() => setSourceMode("file")} disabled={view === "inspecting" || recordingState !== "idle"}><Icon name="file"/> {sourceCopy.localFile}</button>
            <button type="button" role="tab" aria-selected={sourceMode === "url"} className={sourceMode === "url" ? "active" : ""} onClick={() => setSourceMode("url")} disabled={view === "inspecting" || recordingState !== "idle"}><Icon name="link"/> {sourceCopy.videoLink}</button>
            <button type="button" role="tab" aria-selected={sourceMode === "recording"} className={sourceMode === "recording" ? "active" : ""} onClick={() => setSourceMode("recording")} disabled={view === "inspecting" || recordingState !== "idle"}><Icon name="microphone"/> {recordingCopy.recordAudio}</button>
          </div>
          {sourceMode === "file" ? <>
            <div className="upload-icon"><Icon name="upload" /></div>
            <h2>{view === "inspecting" ? copy.analyzingFile : copy.chooseMedia}</h2>
            <p>{copy.supportedFormats}</p>
            <button className="primary-button" onClick={chooseMedia} disabled={view === "inspecting"}><Icon name="folder" /> {copy.chooseFile}</button>
            <small>{copy.noRecompress}</small>
          </> : sourceMode === "url" ? <form className="url-source-form" onSubmit={(event) => { event.preventDefault(); void inspectRemoteUrl(); }}>
            <div className="upload-icon"><Icon name="link" /></div>
            <h2>{view === "inspecting" ? sourceCopy.downloadPreparing : sourceCopy.pasteVideoLink}</h2>
            {view === "inspecting" ? <>
              <p>{remoteProgress?.detail ?? sourceCopy.downloadPreparing}</p>
              <div className="remote-progress"><i style={{ width: `${(remoteProgress?.fraction ?? 0.08) * 100}%` }}/></div>
            </> : <>
              <div className="url-input"><Icon name="link"/><input type="url" required value={remoteUrl} onChange={(event) => setRemoteUrl(event.target.value)} placeholder={sourceCopy.linkPlaceholder} aria-label={sourceCopy.pasteVideoLink}/></div>
              <button className="primary-button" type="submit"><Icon name="spark"/> {sourceCopy.analyzeLink}</button>
            </>}
            <small>{sourceCopy.linkHelp}</small>
          </form> : <div className={`recording-source ${recordingState}`}>
            <div className="recording-icon"><Icon name="microphone"/><i /></div>
            <h2>{recordingState === "recording" || recordingState === "stopping" ? recordingCopy.recording : recordingCopy.title}</h2>
            <strong className="recording-timer" aria-live="polite">{formatRecordingElapsed(recordingElapsedMs)}</strong>
            <p>{recordingState === "stopping" || recordingState === "starting" ? recordingCopy.preparing : recordingCopy.idleHint}</p>
            {recordingState === "recording"
              ? <button className="recording-stop-button" type="button" onClick={() => { void stopAudioRecording(); }}><Icon name="stop"/> {recordingCopy.stop}</button>
              : recordingState === "idle"
                ? <button className="primary-button recording-start-button" type="button" onClick={() => { void startAudioRecording(); }} disabled={!desktopAvailable}><Icon name="microphone"/> {recordingCopy.start}</button>
                : <button className="primary-button recording-start-button" type="button" disabled><Icon name="clock"/> {recordingCopy.preparing}</button>}
            {!desktopAvailable && <small>{recordingCopy.desktopOnly}</small>}
          </div>}
        </section>;
  const queueListProps = {
    copy,
    queueCopy,
    homeCopy,
    language: uiLanguage,
    savedBlocks,
    reviewLabel: studioCopy.review,
    channelLabel: audioChannelCopy.channel,
    precisionCopy,
    busy: isBusy,
    queueRunning,
    onOpenFolder: (item: ExportQueueItem) => window.sincro?.openOutput(item.result!.outputDirectory),
    onReview: (item: ExportQueueItem) => { void openSubtitleStudio({ inspection: item.inspection, request: item.request, result: item.result! }); },
    onRetry: retryQueueItem,
    onEdit: openQueueItemEditor,
    onRemove: removeQueueItem
  };

  return <div className="app-frame">
    {/* La barra es de las dos pantallas: identidad, estado del motor y, mientras algo corre, sus
        números. Es lo que hace que el Inicio y «Nuevo proyecto» se sientan un solo programa. */}
    <header className="app-bar">
      <div className="brand">
        <span className="brand-mark"><i /><i /><i /><i /></span>
        <span>Sincro <b>Studio</b></span>
      </div>
      {screen === "create" && <button className="bar-back" type="button" onClick={() => setScreen("home")}><Icon name="chevron"/> {homeCopy.home}</button>}
      <div className="bar-status">
        {/* Sólo cuando falta. «Motor local listo» se retiró de la cabecera antes de la línea base por
            redundante, y lo sigue siendo: cuando todo va bien no hay nada que decir. Que falte sí lo
            es, y además se ve desde «Nuevo proyecto», donde el aviso del Inicio no está. */}
        {engineStatus && engineStatus.status !== "ready" && <span className="bar-engine missing">
          <span className="bar-dot" aria-hidden="true"/>{homeCopy.engineMissing}
        </span>}
        {liveMetrics.map((metric) => <span className="bar-metric" key={metric}>{metric}</span>)}
      </div>
      <div className="bar-actions">
        {screen === "home" && <button
          className="primary-button"
          type="button"
          onClick={startNewProject}
          disabled={isBusy}
          {...(isBusy ? { title: homeCopy.busyHint } : {})}
        ><Icon name="upload"/> {copy.newProject}</button>}
        <button className="settings-button" type="button" onClick={() => openSettings("general")} disabled={recordingState !== "idle"}><Icon name="settings"/> {copy.settings}</button>
      </div>
    </header>

    {screen === "home" ? <main className="home">
      {queuePersistenceError && <section className="error-card"><Icon name="warning"/><div><strong>{copy.stepFailed}</strong><p>{queuePersistenceError}</p></div></section>}

      {setupNeeded && <section className="home-notice">
        <Icon name="warning"/>
        <div>
          <strong>{homeCopy.setupTitle}</strong>
          <p>{fillHomeText(homeCopy.setupBody, { place: `${copy.settings} › ${modelsCopy.modelsTab}` })}</p>
        </div>
        <button className="secondary-button" type="button" onClick={() => openSettings("models")}>{homeCopy.setupAction}</button>
      </section>}

      {view === "running" && progress && <section className="home-group" aria-label={homeCopy.nowRunning}>
        <div className="home-group-head">
          <span className="eyebrow">{homeCopy.nowRunning}</span>
        </div>
        <RunningCard
          title={runningInspection ? fileStem(runningInspection.filename) : processingProvider === "azure" ? copy.cloudProcessing : copy.processingLocally}
          meta={runningMeta}
          progress={progress}
          stageText={stageLabel(uiLanguage, progress.stage)}
          language={uiLanguage}
          copy={homeCopy}
          stopLabel={queueRunning ? queueCopy.stopQueue : copy.cancel}
          elapsedLabel={copy.elapsed}
          onStop={() => { void (queueRunning ? stopQueue() : cancelJob()); }}
          onViewLog={() => { void openJobLogs(); }}
        >
          <div className="stage-line" style={{ gridTemplateColumns: `repeat(${displayStageIds.length}, 1fr)` }}>{displayStageIds.map((stage, index) => <div className={`${index < activeStage ? "done" : ""} ${index === activeStage ? "current" : ""}`} key={stage}><span>{index < activeStage ? <Icon name="check"/> : index + 1}</span><small>{stageLabel(uiLanguage, stage)}</small></div>)}</div>
          {/**
            * Por qué idioma va la traducción y cuáles quedan detrás.
            *
            * Con cuatro idiomas, «Traduciendo subtítulos» a secas no dice nada de lo que el usuario
            * quiere saber cuando se plantea cancelar: si el que le importaba ya salió, cancelar es
            * barato; si va el segundo de cuatro, no.
            *
            * **El orden de ejecución no es el de la lista**, porque los idiomas se agrupan por modelo
            * para cargarlo una sola vez. Por eso el estado no se deduce de la posición —eso daba por
            * hecho un idioma sin empezar, y por pendiente uno ya traducido— sino de cuáles ha
            * nombrado el avance: el que suena ahora va en marcha, los que sonaron antes están hechos,
            * y del resto no se afirma nada.
            *
            * **Lo que sigue sin saberse aquí es si alguno falló.** El desenlace real llega en la
            * tarjeta de resultado, que lee `translations`. Cerrar ese hueco pide un evento de avance
            * con el fallo dentro, y ese contrato vive en `contracts.ts`.
            */}
          {progress.stage === "translating" && processingTranslationTargets.length > 0 && (() => {
            const running = translationLanguageInProgress(progress.detail, processingTranslationTargets);
            const runningLanguage = running < 0 ? null : processingTranslationTargets[running] ?? null;
            // Se acumula aquí y no en un efecto porque es una lectura del avance que ya tenemos
            // delante; un efecto llegaría un repintado tarde y enseñaría el estado anterior.
            const memoria = translationLanguagesSeenRef.current;
            const jobId = activeQueueItem?.id ?? null;
            if (memoria.jobId !== jobId) { memoria.jobId = jobId; memoria.seen = new Set(); }
            if (runningLanguage) memoria.seen.add(runningLanguage);
            const translationLanguagesSeen = memoria.seen;
            return <div className="translation-progress">
              {/* La frase va aparte y es la única que se anuncia: la lista entera repetida en cada
                  aviso de avance dejaría a un lector de pantalla hablando sin parar. */}
              {runningLanguage && <p className="translation-progress-now" aria-live="polite">
                {translationTargetsCopy.translatingLanguage.replace(
                  "{language}",
                  translationTargetLabel(translationLanguageOptions, runningLanguage)
                )}
              </p>}
              <div className="translation-progress-list" role="list">
                {processingTranslationTargets.map((target, index) => {
                  const name = translationTargetLabel(translationLanguageOptions, target);
                  const state = target === runningLanguage
                    ? "current"
                    : translationLanguagesSeen.has(target) ? "done" : "pending";
                  const sentence = state === "current"
                    ? translationTargetsCopy.translatingLanguage.replace("{language}", name)
                    : state === "done"
                      ? translationTargetsCopy.languageDone.replace("{language}", name)
                      : name;
                  return <span
                    className={`translation-progress-item ${state}`}
                    role="listitem"
                    aria-label={sentence}
                    title={sentence}
                    key={target}
                  ><Icon name={state === "done" ? "check" : state === "current" ? "spark" : "clock"}/><span>{name}</span></span>;
                })}
              </div>
            </div>;
          })()}
        </RunningCard>
      </section>}

      {error && <section className="error-card"><Icon name="warning"/><div><strong>{copy.stepFailed}</strong><p>{error}</p></div><button className="secondary-button" onClick={() => setView(inspection ? "ready" : "empty")}>{copy.back}</button></section>}

      {result && <section className="home-group" aria-label={homeCopy.justFinished}>
        <div className="home-group-head">
          <span className="eyebrow">{homeCopy.justFinished}</span>
          <button className="text-button" type="button" onClick={changeSource} disabled={isBusy}>{homeCopy.dismiss}</button>
        </div>
        {result && <section className="result-card">
          <div className="result-hero"><span className="success-mark"><Icon name="check"/></span><div><span className="eyebrow">{copy.processCompleted}</span><h2>{result.embeddedVideoPath && !result.srtPath && !result.textPath ? exportCopy.embeddedReady : result.textPath && !result.srtPath ? sourceCopy.textReadySentence : result.textPath && result.srtPath ? sourceCopy.bothReadySentence : copy.srtReadySentence}</h2><p>{inspection?.filename}</p></div><div className="result-actions">{inspection && completedRequest && <button className="secondary-button" onClick={() => { void openSubtitleStudio({ inspection, request: completedRequest, result }); }}><Icon name="edit"/> {studioCopy.review}</button>}<button className="primary-button" onClick={() => window.sincro?.openOutput(result.outputDirectory)}><Icon name="folder"/> {copy.openFolder}</button></div></div>
          <div className="metrics">
            <div><span>{copy.totalTime}</span><strong>{formatDuration(result.elapsedMs)}</strong></div>
            <div><span>{copy.subtitles}</span><strong>{result.srtPath || result.embeddedVideoPath ? result.cueCount : "—"}</strong></div>
            <div><span>{copy.words}</span><strong>{result.wordCount.toLocaleString(numberLocale(uiLanguage))}</strong></div>
            <div><span>{copy.peakVram}</span><strong>{result.peakVramMiB === null ? "—" : `${Math.round(result.peakVramMiB)} MiB`}</strong></div>
            <div><span>{copy.outsideSpeech}</span><strong>{result.wordsOutsideSpeech ?? "—"}</strong></div>
            <div><span>{copy.cost}</span><strong>${result.estimatedCostUsd.toFixed(4)}</strong></div>
          </div>
          {/**
            * Lo que salió de traducir, idioma por idioma.
            *
            * Sale de `translationOutcomesOf`, que es la única función que sabe leer las dos formas:
            * un resultado guardado antes de P1-05 no trae la lista y de sus campos en singular se
            * deriva una de un solo elemento, así que una tarjeta de hace un mes se sigue viendo.
            *
            * **Los que salieron y los que no se enseñan a la vez.** Enseñar sólo el fallo haría creer
            * que se perdió la tanda entera —y quien lo cree cancela lo que sí estaba bien—, y enseñar
            * sólo el éxito escondería que falta un archivo que alguien va a entregar.
            */}
          {(() => {
            const outcomes = translationOutcomesOf(result);
            if (outcomes.length === 0) return null;
            const delivered = outcomes.filter((outcome) => outcome.failure === null);
            const failed = outcomes.filter((outcome) => outcome.failure !== null);
            return <>
              {delivered.length > 0 && <div className="translation-result-note">
                <Icon name="check"/>
                <span>
                  <strong>{translationCopy.translatedOutput} · {counted(uiLanguage, delivered.length, translationTargetsCopy.selectedCount).replace("{count}", String(delivered.length))}</strong>
                  <small>{translationCopy.originalPreserved}</small>
                  <ul className="translation-result-languages">
                    {/* La posición entra en la clave porque la lista guardada no se saneó por
                        idiomas repetidos: el tope y los repetidos limitan lo que se PIDE, no lo que
                        ya ocurrió, y recortar aquí escondería un archivo que está en el disco. */}
                    {delivered.map((outcome, position) => <li key={`${outcome.targetLanguage}-${position}`}>
                      {translationTargetLabel(translationLanguageOptions, outcome.targetLanguage)} · {outcome.model?.split("/").pop() ?? translationCopy.translationTime} · {formatDuration(outcome.elapsedMs)}{outcome.fallbackReason ? ` · ${translationCopy.fallbackUsed}: ${outcome.fallbackReason}` : ""}
                    </li>)}
                  </ul>
                </span>
              </div>}
              {failed.length > 0 && <div className="warning-note">
                <Icon name="warning"/>
                <span>
                  {/* El titular sólo aparece cuando salió algo, porque es lo que dice esa frase: que
                      los que sí salieron están en la carpeta. Sin ninguno, la lista habla sola y no
                      se promete una carpeta con traducciones que no existen. */}
                  {delivered.length > 0 && <strong>{counted(uiLanguage, failed.length, translationTargetsCopy.partialResult).replace("{count}", String(failed.length))}</strong>}
                  <ul className="translation-result-languages">
                    {failed.map((outcome, position) => {
                      const name = translationTargetLabel(translationLanguageOptions, outcome.targetLanguage);
                      /**
                       * Con un código conocido se enseña el texto de `error-i18n`, que dice qué pasó
                       * **y qué hacer**; sin él queda el aviso genérico, que al menos nombra el
                       * idioma en vez de dejar una etiqueta técnica en pantalla (D-091).
                       */
                      return <li key={`${outcome.targetLanguage}-${position}`}>{isDesktopErrorCode(outcome.failure)
                        ? `${name} · ${ERROR_UI_COPY[uiLanguage][outcome.failure]}`
                        : translationTargetsCopy.languageFailed.replace("{language}", name)}</li>;
                    })}
                  </ul>
                </span>
              </div>}
            </>;
          })()}
          {result.embeddedVideoPath && <div className="translation-result-note"><Icon name="check"/><span><strong>{exportCopy.embeddedReady}</strong><small>{exportCopy.embeddedReadyHint}</small></span></div>}
          {result.warningCount > 0 && <div className="warning-note"><Icon name="warning"/><span><strong>{result.warningCount} {counted(uiLanguage, result.warningCount, copy.reviewPoints)}</strong><small>{copy.reviewHint}</small></span></div>}
          {/* Con qué se hizo. Está aquí, en la pantalla que se mira al terminar, y no sólo dentro
              del `.qa.json`: un usuario que eligió calidad máxima y recibió parte del texto en
              precisión reducida tiene que enterarse sin abrir un archivo JSON. Cuando coincide con
              lo pedido es una línea neutra; cuando no, es un aviso.

              La lista vacía **también** se pinta, y como aviso. Antes el bloque entero desaparecía,
              así que un trabajo que no declaró ninguna precisión —un fallo aguas arriba— se veía
              exactamente igual que uno que no se degradó: un dato ausente no puede parecerse a un
              «todo bien». */}
          {(() => {
            const note = transcriptionPrecisionNote(result);
            if (!note) return null;
            const alerta = note.differs || note.missing;
            return <div className={alerta ? "warning-note" : "translation-result-note"}>
              <Icon name={alerta ? "warning" : "check"}/>
              <span>
                <strong>{precisionCopy.usedLabel}{note.missing ? "" : ` · ${note.used}`}</strong>
                <small>{note.missing
                  ? precisionCopy.usedMissing
                  : note.differs
                    ? fillPrecisionSentence(precisionCopy.usedDiffers, { requested: note.requested, used: note.used })
                    : transcriptionModelLabel("local")}</small>
                {note.unknownFragments > 0 && <small>{fillPrecisionSentence(precisionCopy.usedUnknown, { n: note.unknownFragments })}</small>}
              </span>
            </div>;
          })()}
        </section>}
      </section>}

      {showDraft && inspection && <section className="home-draft">
        <Icon name="file"/>
        <div><span className="eyebrow">{homeCopy.draftTitle}</span><strong>{fileStem(inspection.filename)}</strong></div>
        <button className="secondary-button" type="button" onClick={changeSource}>{homeCopy.draftDiscard}</button>
        <button className="primary-button" type="button" onClick={() => setScreen("create")}>{homeCopy.draftContinue}</button>
      </section>}

      {queue.length > 0 && <div className="home-queue-bar">
        <span>{queue.length} {counted(uiLanguage, queue.length, queueCopy.files)} · {formatDuration(queueMaterialMs)}</span>
        <button className="secondary-button" type="button" onClick={() => { void chooseQueueMedia(); }} disabled={isBusy}><Icon name="folder"/> {queueCopy.addFiles}</button>
        {!queueRunning && runnableQueueCount > 0 && <button className="primary-button" type="button" onClick={() => { void runQueue(); }} disabled={!desktopAvailable || isBusy}><Icon name="spark"/> {queueCounts.completed > 0 || queueCounts.failed > 0 || queueCounts.paused > 0 ? queueCopy.resumeQueue : queueCopy.startQueue}</button>}
      </div>}

      {queueGroups.waiting.length > 0 && <section className="home-group" aria-label={homeCopy.waiting}>
        <div className="home-group-head"><span className="eyebrow">{homeCopy.waiting}</span><small>{queueGroups.waiting.length}</small></div>
        <QueueList items={queueGroups.waiting} {...queueListProps}/>
      </section>}

      {queueGroups.failed.length > 0 && <section className="home-group" aria-label={homeCopy.withErrors}>
        <div className="home-group-head"><span className="eyebrow">{homeCopy.withErrors}</span><small>{queueGroups.failed.length}</small></div>
        <QueueList items={queueGroups.failed} {...queueListProps}/>
      </section>}

      {queueGroups.finished.length > 0 && <section className="home-group" aria-label={homeCopy.finished}>
        <div className="home-group-head">
          <span className="eyebrow">{homeCopy.finished}</span>
          <small>{queueGroups.finished.length}</small>
          <div className="home-group-actions">
            {queueWithFailedTranslations.length > 0 && <button
              className="secondary-button"
              type="button"
              onClick={requeueFailedTranslationItems}
              disabled={queueRunning}
              title={queueCopy.retryFailedHint}
            ><Icon name="spark"/> {queueCopy.retryFailedTranslations}</button>}
            {queueCounts.completed > 0 && <button className="secondary-button" type="button" onClick={clearCompletedQueueItems} disabled={queueRunning}>{queueCopy.clearCompleted}</button>}
          </div>
        </div>
        <QueueList items={queueGroups.finished} {...queueListProps}/>
      </section>}

      {homeIsEmpty && <>
        <section className="page-heading home-hero">
          <div><span className="eyebrow">{copy.createSubtitlesEyebrow}</span><h1>{copy.heroTitle}</h1><p>{copy.heroIntro}</p></div>
        </section>
        {dropCard}
      </>}

      <p className={`home-privacy ${provider === "azure" ? "cloud" : ""}`}>
        <Icon name={provider === "azure" ? "spark" : "lock"}/>
        <strong>{provider === "azure" ? azureCopy.cloudPrivacyTitle : copy.privateByDesign}</strong>
        <span>{provider === "azure" ? azureCopy.cloudPrivacyBody : copy.audioStaysLocal}</span>
      </p>
    </main> : <main className="create">
      <section className="page-heading">
        <div><span className="eyebrow">{copy.newProject}</span><h1>{copy.heroTitle}</h1><p>{copy.heroIntro}</p></div>
        {inspection && <button className="text-button" onClick={changeSource} disabled={isBusy}>{sourceCopy.changeSource}</button>}
      </section>

      {error && <section className="error-card"><Icon name="warning"/><div><strong>{copy.stepFailed}</strong><p>{error}</p></div><button className="secondary-button" onClick={() => setView(inspection ? "ready" : "empty")}>{copy.back}</button></section>}

      {!inspection && dropCard}

      {inspection && <div className="configuration-grid">
          <section className="panel file-panel">
            <div className="section-label"><span>01</span> {inspection.sourceType === "url" ? sourceCopy.selectedLink : inspection.sourceType === "recording" ? recordingCopy.selectedRecording : copy.selectedFile}</div>
            <div className="file-summary">
              <div className="file-icon"><Icon name={inspection.sourceType === "url" ? "link" : inspection.sourceType === "recording" ? "microphone" : "file"} /></div>
              <div className="file-copy"><h2>{fileStem(inspection.filename)}</h2><p>{inspection.filename.split(".").at(-1)?.toUpperCase()} · {formatDuration(inspection.durationMs)} · {formatBytes(inspection.sizeBytes)}</p>{inspection.sourceUrl && <small>{new URL(inspection.sourceUrl).hostname}</small>}</div>
              <span className="ready-check"><Icon name="check" /></span>
            </div>
            <label className="field-label" htmlFor="track">{copy.audioTrack}</label>
            <div className="select-wrap"><Icon name="audio"/><select id="track" value={trackOrdinal} onChange={(event) => { setTrackOrdinal(Number(event.target.value)); setChannelIndex(null); }} disabled={isBusy}>
              {inspection.audioTracks.map((track) => <option value={track.audioOrdinal} key={track.audioOrdinal}>{copy.track} {track.audioOrdinal + 1} · {track.title || (track.language !== "und" ? track.language : "") || copy.unlabeled} · {track.codec.toUpperCase()} {track.channels ? `· ${track.channels} ${counted(uiLanguage, track.channels, copy.channels)}` : ""}</option>)}
            </select><Icon name="chevron"/></div>
            {selectedTrack && (selectedTrack.channels ?? 0) > 1 && <div className="channel-field">
              <label className="field-label" htmlFor="channel">{audioChannelCopy.audioChannel}</label>
              <div className="select-wrap"><Icon name="audio"/><select id="channel" value={channelIndex === null ? "mix" : String(channelIndex)} onChange={(event) => setChannelIndex(event.target.value === "mix" ? null : Number(event.target.value))} disabled={isBusy}>
                <option value="mix">{audioChannelCopy.mixAllChannels}</option>
                {Array.from({ length: selectedTrack.channels ?? 0 }, (_, index) => <option value={index} key={index}>{audioChannelCopy.channel} {index + 1} · {channelPositionLabel(index, selectedTrack.channels ?? 0, selectedTrack.channelLayout)}</option>)}
              </select><Icon name="chevron"/></div>
            </div>}
          </section>

          <section className="panel engine-panel">
            <div className="section-label"><span>02</span> {copy.transcriptionEngine}</div>
            <div className="engine-options">
              <button className={`engine-card ${provider === "local" ? "selected" : ""} ${localEngineReady ? "" : "needs-setup"}`} type="button" onClick={() => setProvider("local")} disabled={isBusy || !localEngineReady}><span className="engine-radio">{provider === "local" && <i />}</span><span className="engine-icon local"><Icon name="gpu"/></span><span><strong>{copy.thisComputer}</strong><small>{localEngineReady ? copy.privateNoCost : copy.localEngineUnavailable}</small></span><span className={localEngineReady ? "recommended" : "soon"}>{localEngineReady ? (provider === "local" ? copy.active : "Local") : (computeCapabilities?.deviceName ?? "CPU")}</span><small className="engine-models">{transcriptionModelLabel("local")}</small></button>
              <button className={`engine-card ${provider === "azure" ? "selected" : ""} ${azureReady ? "" : "needs-setup"}`} type="button" onClick={() => azureReady ? setProvider("azure") : openSettings("azure")} disabled={isBusy}><span className="engine-radio">{provider === "azure" && <i />}</span><span className="engine-icon azure"><Icon name="spark"/></span><span><strong>Azure Speech</strong><small>{azureReady ? azureCopy.audioUploadedTemporarily : azureCopy.azureNeedsSetup}</small></span><span className={azureReady ? "recommended" : "soon"}>{azureReady ? azureCopy.azureReady : azureCopy.configureAzure}</span><small className="engine-models">{transcriptionModelLabel("azure")}</small></button>
            </div>
          </section>

          <section className="panel settings-panel">
            <div className="section-label"><span>03</span> {sourceCopy.subtitleSettings}</div>
            <div className={`settings-layout ${usesSubtitleLayout ? "" : "text-only"}`}>
              <div className="settings-controls">
                <div className="settings-row single">
                  <div className="language-summary"><span>{copy.audioLanguage}</span><button type="button" onClick={() => openSettings("general")} disabled={isBusy}><strong>{LANGUAGE_OPTIONS.find((option) => option.value === locale)?.label}</strong><small>{copy.changeInSettings}</small><Icon name="chevron"/></button></div>
                </div>
                <div className="settings-row single translation-row">
                  <TranslationTargetsField
                    language={uiLanguage}
                    options={translationLanguageOptions}
                    selected={translationTargets}
                    disabled={isBusy}
                    onChange={setTranslationTargets}
                    fieldId="translation-targets"
                  />
                </div>
                <p className="character-help">{translationCopy.translationHint}{translationTargets.length > 0 ? ` ${translationCopy.profiles[translationProfile].label}.` : ""}</p>
                {usesSubtitleLayout && <><div className="character-control">
                  <div className="control-heading"><label htmlFor="characters">{copy.charactersPerLine}</label><input aria-label={copy.exactCharactersAria} type="number" min="1" max="80" value={charactersPerLine} onChange={(event) => setCharactersPerLine(Math.max(1, Math.min(80, Number(event.target.value) || 1)))} disabled={isBusy}/></div>
                  <input id="characters" type="range" min="1" max="80" value={charactersPerLine} onChange={(event) => setCharactersPerLine(Number(event.target.value))} disabled={isBusy}/>
                  <div className="presets">{[1, 20, 32, 37, 42, 48, 60, 80].map((value) => <button type="button" className={charactersPerLine === value ? "active" : ""} onClick={() => setCharactersPerLine(value)} disabled={isBusy} key={value}>{value}</button>)}</div>
                </div>
                <div className="line-control"><span>{copy.maxLinesPerCue}</span><div>{[1, 2, 3, 4].map((value) => <button type="button" className={maxLines === value ? "active" : ""} onClick={() => setMaxLines(value)} disabled={isBusy} key={value}>{value} {value === 1 ? copy.line : copy.lines}</button>)}</div></div>
                <div className="line-control gap-mode-control">
                  <span>{copy.minGapModeLabel}</span>
                  <div>{([
                    ["automatic", copy.minGapModeAutomatic],
                    ["project-frame-rate", copy.minGapModeProjectFrameRate],
                    ["manual", copy.minGapModeManual]
                  ] as const).map(([value, label]) => <button type="button" className={minGapMode === value ? "active" : ""} onClick={() => setMinGapMode(value)} disabled={isBusy} key={value}>{label}</button>)}</div>
                </div>
                {minGapMode === "project-frame-rate" && <div className="character-control">
                  <div className="control-heading"><label htmlFor="project-fps">{copy.projectFrameRateLabel}</label><input id="project-fps" aria-label={copy.exactProjectFrameRateAria} type="number" step="0.001" min={FRAME_RATE_RANGE.minimum} max={FRAME_RATE_RANGE.maximum} value={projectFrameRate === null ? "" : projectFrameRate} onChange={(event) => setProjectFrameRate(clampFrameRate(event.target.value))} disabled={isBusy}/></div>
                  <div className="presets">{COMMON_FRAME_RATES.map((value) => <button type="button" className={projectFrameRate === value ? "active" : ""} onClick={() => setProjectFrameRate(value)} disabled={isBusy} key={value}>{formatFrameRate(value, uiLanguage)} {copy.framesPerSecondShort}</button>)}</div>
                </div>}
                <div className="character-control">
                  {/* Los milisegundos siguen visibles en los tres modos porque son la verdad de bajo
                      nivel y el usuario tiene derecho a ver el número exacto que se va a entregar.
                      Sólo se editan en el modo manual: dejarlos editables en automático crearía un
                      control que parece hacer algo y no hace nada. */}
                  <div className="control-heading"><label htmlFor="min-gap">{copy.minGapBetweenCues}</label><input aria-label={copy.exactMinGapAria} type="number" min={MIN_GAP_RANGE_MS.minimum} max={MIN_GAP_RANGE_MS.maximum} value={resolvedMinGap.minGapMs} onChange={(event) => setMinGapMs(clampMinGap(event.target.value))} disabled={isBusy || minGapMode !== "manual"}/></div>
                  <input id="min-gap" type="range" min={MIN_GAP_RANGE_MS.minimum} max={MIN_GAP_RANGE_MS.maximum} value={resolvedMinGap.minGapMs} onChange={(event) => setMinGapMs(clampMinGap(event.target.value))} disabled={isBusy || minGapMode !== "manual"}/>
                  {/* 1 ms es la salida anterior a P1-18; 80 ms el estándar de entrega; 200 ms el aire que piden algunos clientes. */}
                  {minGapMode === "manual" && <div className="presets">{[1, 40, 80, 120, 200].map((value) => <button type="button" className={minGapMs === value ? "active" : ""} onClick={() => setMinGapMs(value)} disabled={isBusy} key={value}>{value} {copy.millisecondsShort}</button>)}</div>}
                </div>
                {/* Decir de dónde salió el número, o admitir que no se sabe. Fingir que se conoce la
                    cadencia es peor que reconocerlo: el usuario entregaría sin saber que va corto. */}
                {resolvedMinGap.source === "media-frame-rate" && resolvedMinGap.frameRate !== null
                  && <p className="character-help">{fillMinGapSentence(copy.minGapFromMedia, resolvedMinGap.minGapMs, resolvedMinGap.frameRate, uiLanguage)}</p>}
                {resolvedMinGap.source === "project-frame-rate" && resolvedMinGap.frameRate !== null
                  && <p className="character-help">{fillMinGapSentence(copy.minGapFromProject, resolvedMinGap.minGapMs, resolvedMinGap.frameRate, uiLanguage)}</p>}
                {resolvedMinGap.source === "default" && minGapMode !== "manual"
                  && <p className="character-help frame-rate-unknown">{copy.frameRateUnknownWarning}</p>}
                <p className="character-help">{copy.minGapHelp}</p>
                <p className="character-help">{copy.longWordHelp}</p></>}
                {!usesSubtitleLayout && <div className="text-output-note"><Icon name="file"/><span><strong>{sourceCopy.textOption}</strong><small>{sourceCopy.textHelp}</small></span></div>}
              </div>
              {usesSubtitleLayout ? <figure className="subtitle-preview" aria-live="polite">
                <figcaption><span>{copy.realPreview}</span><strong>{copy.cue} 1 / {subtitlePreview.cueCount}</strong></figcaption>
                <label className="preview-editor"><span>{azureCopy.previewTextLabel}</span><textarea value={previewText} onChange={(event) => { setPreviewText(event.target.value); setPreviewTextEdited(true); }} disabled={isBusy} /><button type="button" onClick={() => { setPreviewText(copy.previewText); setPreviewTextEdited(false); }} disabled={isBusy}>{azureCopy.restoreExample}</button></label>
                <div className="preview-screen">
                  <div className="preview-safe-area" aria-hidden="true" />
                  <div className="preview-caption">{subtitlePreview.lines.map((line, index) => <p key={`${index}-${line}`}>{line}</p>)}</div>
                </div>
                <p className="preview-explanation">{azureCopy.previewExplanation}</p>
                <small>{subtitlePreview.visibleText.length} {counted(uiLanguage, subtitlePreview.visibleText.length, copy.charactersInCue)} · {charactersPerLine} {copy.perLine} · {copy.upTo} {maxLines} {maxLines === 1 ? copy.line : copy.lines}</small>
              </figure> : <figure className="plain-text-preview" aria-live="polite">
                <figcaption>{sourceCopy.textPreviewTitle}</figcaption>
                <textarea value={previewText} onChange={(event) => { setPreviewText(event.target.value); setPreviewTextEdited(true); }} disabled={isBusy}/>
                <p>{sourceCopy.textPreviewExplanation}</p>
              </figure>}
            </div>
          </section>

          {view !== "running" && !result && <section className="action-card">
            <div><Icon name={provider === "azure" ? "spark" : "lock"}/><span><strong>{provider === "azure" ? "Azure Speech" : copy.localRoute}</strong><small>{provider === "azure" ? azureCopy.audioUploadedTemporarily : "Silero VAD → Cohere → Qwen"}</small></span></div>
            <div className="estimate"><span><Icon name="clock"/> {formatDuration(durationSeconds * 1_000)} · {Math.ceil(durationSeconds / 600)} × 10 min</span><span>${provider === "azure" ? estimatedAzureCost.toFixed(4) : "0.00"}</span></div>
            <div className="action-buttons"><button className="secondary-button" type="button" onClick={enqueueCurrent} disabled={isBusy || !hasSelectedDeliverable}><Icon name="upload"/> {queueCopy.addCurrent}</button><button className="primary-button wide" onClick={runJob} disabled={!desktopAvailable || isBusy || !hasSelectedDeliverable}><Icon name="spark"/> {!usesSubtitleLayout && exportText ? sourceCopy.createTextButton : exportSrt && exportText ? sourceCopy.createBothButton : copy.createSubtitlesButton}</button></div>
            {!desktopAvailable && <small className="preview-hint">{copy.webPreviewHint}</small>}
          </section>}
        </div>}
    </main>}
    {studioTarget && studioLoading && <div className="studio-shell studio-loading" role="dialog" aria-modal="true"><span className="pulse"/><strong>{studioCopy.loading}</strong></div>}
    {studioTarget && !studioLoading && studioError && <div className="studio-shell studio-loading studio-load-error" role="dialog" aria-modal="true"><Icon name="warning"/><strong>{copy.stepFailed}</strong><p>{studioError}</p><button className="primary-button" type="button" onClick={closeSubtitleStudio}>{studioCopy.close}</button></div>}
    {studioTarget && studioDocument && <SubtitleStudio
      key={studioDocument.mediaUrl}
      document={studioDocument}
      filename={studioConform ? conformedFilename : studioTarget.inspection.filename}
      language={uiLanguage}
      onClose={closeSubtitleStudio}
      homeLabel={homeCopy.home}
      onRecompose={recomposeStudio}
      onPersist={persistStudioProject}
      onRestoreVersion={restoreStudioVersion}
      onSave={saveStudio}
      onPickRevisedCut={pickRevisedCut}
      onConform={conformStudio}
      conform={studioConform}
      onDismissConform={() => setStudioConform(null)}
      onOpenFolder={() => { void window.sincro?.openOutput(studioTarget.result.outputDirectory); }}
      qcProfiles={qcProfiles?.profiles ?? []}
      qcSelectedProfileId={qcProfiles?.selectedProfileId ?? ""}
      onSelectQcProfile={selectQcProfile}
      onEvaluateQc={evaluateQcDocument}
      onExportQcReport={exportQcReport}
      // La cadencia sale de la inspección del medio que se abrió; null es «no se conoce» y entonces
      // el reporte va en milisegundos y lo declara. `DesktopConformResult` no trae cadencia, así que
      // tras reconformar contra un corte con otra cadencia ésta sigue siendo la del original.
      frameRate={studioTarget.inspection.frameRate}
    />}
    {recordingOutputOpen && <div className="modal-backdrop recording-output-backdrop">
      <section className="recording-output-modal" ref={recordingRef} role="dialog" aria-modal="true" aria-labelledby="recording-output-title">
        <header>
          <span className="recording-output-icon"><Icon name="microphone"/></span>
          <div><span className="eyebrow">{recordingCopy.selectedRecording}</span><h2 id="recording-output-title">{recordingCopy.chooseOutputTitle}</h2><p>{recordingCopy.chooseOutputHint}</p></div>
        </header>
        <fieldset className="recording-output-options">
          <label className={recordingSrt ? "active" : ""}>
            <input type="checkbox" checked={recordingSrt} onChange={(event) => toggleRecordingOutput("srt", event.target.checked)}/>
            <span className="export-checkbox">{recordingSrt && <Icon name="check"/>}</span>
            <span><strong>{recordingCopy.timedSrt}</strong><small>{recordingCopy.timedSrtHint}</small></span>
          </label>
          <label className={recordingText ? "active" : ""}>
            <input type="checkbox" checked={recordingText} onChange={(event) => toggleRecordingOutput("text", event.target.checked)}/>
            <span className="export-checkbox">{recordingText && <Icon name="check"/>}</span>
            <span><strong>{recordingCopy.plainText}</strong><small>{recordingCopy.plainTextHint}</small></span>
          </label>
        </fieldset>
        <footer><span>{recordingSrt && recordingText ? "SRT + TXT" : recordingSrt ? "SRT" : "TXT"}</span><button className="primary-button" type="button" onClick={confirmRecordingOutputs}><Icon name="chevron"/> {recordingCopy.continue}</button></footer>
      </section>
    </div>}
    {queueEditor && queueEditorItem && <div className="modal-backdrop queue-editor-backdrop" role="presentation" onMouseDown={() => setQueueEditor(null)}>
      <section className="queue-editor-modal" ref={queueEditorRef} role="dialog" aria-modal="true" aria-labelledby="queue-editor-title" onMouseDown={(event) => event.stopPropagation()}>
        <header>
          <div className="queue-editor-heading">
            <span className="queue-editor-file-icon"><Icon name={queueEditorItem.inspection.sourceType === "recording" ? "microphone" : queueEditorItem.inspection.sourceType === "url" ? "link" : "file"}/></span>
            <div><span className="eyebrow">{queueCopy.editTitle}</span><h2 id="queue-editor-title">{fileStem(queueEditorItem.inspection.filename)}</h2><p>{queueCopy.editHint}</p></div>
          </div>
          <button type="button" aria-label={copy.cancel} onClick={() => setQueueEditor(null)}><Icon name="x"/></button>
        </header>
        <div className="queue-editor-scroll">
          <fieldset className="queue-editor-section">
            <legend>{copy.transcriptionEngine}</legend>
            <div className="queue-editor-engines">
              <button type="button" className={queueEditor.request.provider === "local" ? "active" : ""} onClick={() => updateQueueEditorRequest({ provider: "local" })}><span className="engine-icon local"><Icon name="gpu"/></span><span><strong>{copy.thisComputer}</strong><small>{copy.privateNoCost}</small></span></button>
              <button type="button" className={queueEditor.request.provider === "azure" ? "active" : ""} onClick={() => updateQueueEditorRequest({ provider: "azure" })} disabled={!azureReady}><span className="engine-icon azure"><Icon name="spark"/></span><span><strong>Azure Speech</strong><small>{azureReady ? azureCopy.azureReady : azureCopy.azureNeedsSetup}</small></span></button>
            </div>
          </fieldset>

          <div className="queue-editor-fields">
            <label><span>{copy.audioLanguage}</span><select value={queueEditor.request.locale} onChange={(event) => updateQueueEditorRequest({ locale: event.target.value as StartLocalJobRequest["locale"] })}>{LANGUAGE_OPTIONS.map((option) => <option value={option.value} key={option.value}>{option.label} · {option.value}</option>)}</select></label>
            <label><span>{copy.audioTrack}</span><select value={queueEditorTrack?.audioOrdinal ?? 0} onChange={(event) => updateQueueEditorRequest({ trackOrdinal: Number(event.target.value), channelIndex: null })}>{queueEditorItem.inspection.audioTracks.map((track) => <option value={track.audioOrdinal} key={track.audioOrdinal}>{copy.track} {track.audioOrdinal + 1} · {track.title || copy.unlabeled} · {track.codec.toUpperCase()}</option>)}</select></label>
            {queueEditorTrack && (queueEditorTrack.channels ?? 0) > 1 && <label><span>{audioChannelCopy.audioChannel}</span><select value={queueEditor.request.channelIndex === null ? "mix" : String(queueEditor.request.channelIndex)} onChange={(event) => updateQueueEditorRequest({ channelIndex: event.target.value === "mix" ? null : Number(event.target.value) })}><option value="mix">{audioChannelCopy.mixAllChannels}</option>{Array.from({ length: queueEditorTrack.channels ?? 0 }, (_, index) => <option value={index} key={index}>{audioChannelCopy.channel} {index + 1} · {channelPositionLabel(index, queueEditorTrack.channels ?? 0, queueEditorTrack.channelLayout)}</option>)}</select></label>}
            {/* El mismo campo que la pantalla de preparación, no una copia: una fila encolada con
                cuatro idiomas tiene que poder editarse sin perder tres por el camino. */}
            <TranslationTargetsField
              language={uiLanguage}
              options={translationLanguageOptions}
              selected={queueEditorTargets}
              disabled={false}
              onChange={(targets) => updateQueueEditorRequest({
                translationTargets: targets,
                translationTarget: targets[0] ?? null
              })}
              fieldId="queue-editor-translation-targets"
            />
            {queueEditorTargets.length > 0 && <label><span>{translationCopy.translationEngine}</span><select value={queueEditor.request.translationProfile ?? "auto"} onChange={(event) => updateQueueEditorRequest({ translationProfile: event.target.value as LocalTranslationProfile })}>{LOCAL_TRANSLATION_PROFILES.map((profile) => <option value={profile} key={profile}>{translationCopy.profiles[profile].label}</option>)}</select></label>}
          </div>

          <fieldset className="queue-editor-section">
            <legend>{exportCopy.deliverables}</legend>
            <div className="queue-editor-deliverables">
              <label className={queueEditorExportSrt ? "active" : ""}><input type="checkbox" checked={queueEditorExportSrt} onChange={(event) => changeQueueEditorDeliverable("srt", event.target.checked)}/><span className="export-checkbox">{queueEditorExportSrt && <Icon name="check"/>}</span><span><strong>{sourceCopy.srtOption}</strong><small>{sourceCopy.srtHelp}</small></span></label>
              <label className={queueEditorExportText ? "active" : ""}><input type="checkbox" checked={queueEditorExportText} onChange={(event) => changeQueueEditorDeliverable("text", event.target.checked)}/><span className="export-checkbox">{queueEditorExportText && <Icon name="check"/>}</span><span><strong>{sourceCopy.textOption}</strong><small>{sourceCopy.textHelp}</small></span></label>
              <label className={`${queueEditorEmbed ? "active" : ""} ${queueEditorItem.inspection.sourceType !== "file" ? "disabled" : ""}`}><input type="checkbox" checked={queueEditorEmbed} disabled={queueEditorItem.inspection.sourceType !== "file"} onChange={(event) => changeQueueEditorDeliverable("video", event.target.checked)}/><span className="export-checkbox">{queueEditorEmbed && <Icon name="check"/>}</span><span><strong>{exportCopy.embedSubtitles}</strong><small>{exportCopy.embedHint}</small></span></label>
            </div>
          </fieldset>

          {queueEditorUsesSubtitleLayout && <fieldset className="queue-editor-section queue-editor-layout">
            <legend>{sourceCopy.subtitleSettings}</legend>
            <label><span>{copy.charactersPerLine}</span><div><input type="range" min="1" max="80" value={queueEditor.request.charactersPerLine} onChange={(event) => updateQueueEditorRequest({ charactersPerLine: Number(event.target.value) })}/><input className="queue-editor-number" type="number" min="1" max="80" value={queueEditor.request.charactersPerLine} onChange={(event) => updateQueueEditorRequest({ charactersPerLine: Math.max(1, Math.min(80, Number(event.target.value) || 1)) })}/></div></label>
            <div className="queue-editor-lines"><span>{copy.maxLinesPerCue}</span><div>{[1, 2, 3, 4].map((value) => <button type="button" className={queueEditor.request.maxLines === value ? "active" : ""} onClick={() => updateQueueEditorRequest({ maxLines: value })} key={value}>{value}</button>)}</div></div>
            {/* Un elemento encolado antes de P1-18 no trae separación: se muestra la que se aplicará.
                Se enseña la separación ya resuelta —con el modo y la cadencia guardadas en la propia
                fila— para que el número del editor sea el que va a salir. Tocar el control pasa la
                fila a manual a propósito: quien mueve los milisegundos está pidiendo esos
                milisegundos, y dejarlo en automático haría un control que no hace nada. */}
            <label><span>{copy.minGapBetweenCues} ({copy.millisecondsShort})</span><div><input type="range" min={MIN_GAP_RANGE_MS.minimum} max={MIN_GAP_RANGE_MS.maximum} value={queueEditorMinGapMs} onChange={(event) => updateQueueEditorRequest(manualMinGapPatch(clampMinGap(event.target.value)))}/><input className="queue-editor-number" aria-label={copy.exactMinGapAria} type="number" min={MIN_GAP_RANGE_MS.minimum} max={MIN_GAP_RANGE_MS.maximum} value={queueEditorMinGapMs} onChange={(event) => updateQueueEditorRequest(manualMinGapPatch(clampMinGap(event.target.value)))}/></div></label>
          </fieldset>}

          <fieldset className="queue-editor-section">
            <legend>{exportCopy.destination}</legend>
            <div className="queue-editor-destination">
              <button type="button" className={queueEditor.request.exportSettings.destination === "sincro-folder" ? "active" : ""} onClick={() => updateQueueEditorExport({ destination: "sincro-folder" })}><Icon name="folder"/><span><strong>{exportCopy.sincroFolder}</strong><small>{exportCopy.sincroFolderHint}</small></span></button>
              <button type="button" className={queueEditor.request.exportSettings.destination === "source-folder" ? "active" : ""} onClick={() => updateQueueEditorExport({ destination: "source-folder" })} disabled={queueEditorItem.inspection.sourceType !== "file"}><Icon name="file"/><span><strong>{exportCopy.sourceFolder}</strong><small>{exportCopy.sourceFolderHint}</small></span></button>
            </div>
          </fieldset>
        </div>
        <footer><button className="secondary-button" type="button" onClick={() => setQueueEditor(null)}>{copy.cancel}</button><button className="primary-button" type="button" onClick={saveQueueItemEditor} disabled={!queueEditorCanSave}><Icon name="check"/> {queueCopy.saveChanges}</button></footer>
      </section>
    </div>}
    {/* La oferta. No se cierra pulsando fuera y no tiene aspa: las tres salidas son explícitas,
        porque cualquier cierre accidental tendría que significar una de las tres y elegirla por él
        es justo lo que no se hace. Cancelar deja el trabajo en la cola, que es lo que ya prometía
        el mensaje anterior y sigue siendo verdad. */}
    {precisionOffer && <div className="modal-backdrop" role="presentation">
      <section className="settings-modal precision-offer" ref={precisionRef} role="dialog" aria-modal="true" aria-labelledby="precision-offer-title" onMouseDown={(event) => event.stopPropagation()}>
        <header><div><span className="eyebrow"><Icon name="warning"/></span><h2 id="precision-offer-title">{precisionCopy.offerTitle}</h2></div></header>
        <div className="settings-modal-scroll">
          <p>{fillPrecisionSentence(precisionCopy.offerIntro, {
            device: precisionOffer.report.deviceName,
            free: formatMemoryMiB(precisionOffer.report.freeMiB ?? 0, uiLanguage),
            required: formatMemoryMiB(precisionOffer.report.requested.requiredMiB, uiLanguage)
          })}</p>
          {/* Lo que se sabe, dicho como se sabe: por encima del punto medido hay evidencia de que
              funciona —más lento—; por debajo no hay ninguna y se dice que no se promete nada. */}
          <p>{precisionOffer.report.requested.outcome === "below-requirement"
            ? fillPrecisionSentence(precisionCopy.offerEvidence, { floor: formatMemoryMiB(LOCAL_ENGINE_OBSERVED_RUNNING_FLOOR_MIB, uiLanguage) })
            : precisionCopy.offerNoEvidence}</p>
          <p>{fillPrecisionSentence(precisionCopy.fitHint, reducedPrecisionFacts.values)}</p>
          {/* La memoria que pide la reducida está extrapolada de un tramo de 24 minutos, no medida
              sobre un trabajo largo como los 5.900 de la máxima. Se dice aquí, junto al número, y no
              sólo en el comentario del catálogo: quien decide con esta cifra tiene derecho a saber
              de qué tipo de cifra se trata. */}
          {reducedPrecisionFacts.estimated && <p className="precision-estimated">{precisionCopy.estimatedRequirement}</p>}
        </div>
        <footer>
          <button className="secondary-button" type="button" onClick={() => answerPrecisionOffer(null)}>{precisionCopy.offerCancel} · {precisionCopy.offerCancelHint}</button>
          <button className="secondary-button" type="button" onClick={() => answerPrecisionOffer(precisionOffer.report.requested.precision)}>{precisionCopy.offerKeep}</button>
          <button className="primary-button" type="button" onClick={() => answerPrecisionOffer(precisionOffer.report.offered?.precision ?? QUANTIZED_FALLBACK_PRECISION)}>{fillPrecisionSentence(precisionCopy.offerSwitch, { required: formatMemoryMiB(precisionOffer.report.offered?.requiredMiB ?? reducedPrecisionFacts.requiredMiB, uiLanguage) })}</button>
        </footer>
      </section>
    </div>}
    {settingsOpen && <div className="modal-backdrop" role="presentation" onMouseDown={() => setSettingsOpen(false)}>
      <section className="settings-modal" ref={settingsRef} role="dialog" aria-modal="true" aria-labelledby="settings-title" onMouseDown={(event) => event.stopPropagation()}>
        <header><div><span className="eyebrow">{copy.preferences}</span><h2 id="settings-title">{copy.settings}</h2></div><button type="button" aria-label={copy.closeSettings} onClick={() => setSettingsOpen(false)}><Icon name="x"/></button></header>
        <div className="settings-tabs" role="tablist"><button className={settingsTab === "general" ? "active" : ""} type="button" role="tab" aria-selected={settingsTab === "general"} onClick={() => setSettingsTab("general")}>{azureCopy.generalTab}</button><button className={settingsTab === "export" ? "active" : ""} type="button" role="tab" aria-selected={settingsTab === "export"} onClick={() => setSettingsTab("export")}>{exportCopy.exportTab}</button><button className={settingsTab === "qc" ? "active" : ""} type="button" role="tab" aria-selected={settingsTab === "qc"} onClick={() => { setSettingsTab("qc"); void refreshQcProfiles(); }}>{qcCopy.tab}</button><button className={settingsTab === "models" ? "active" : ""} type="button" role="tab" aria-selected={settingsTab === "models"} onClick={() => { setSettingsTab("models"); void refreshModels(); }}>{modelsCopy.modelsTab} <i className={models && models.missingRequired === 0 ? "connected" : ""}/></button><button className={settingsTab === "storage" ? "active" : ""} type="button" role="tab" aria-selected={settingsTab === "storage"} onClick={() => { setSettingsTab("storage"); void refreshStorage(); void refreshRetentionPolicy(); }}>{storageCopy.storageTab}</button><button className={settingsTab === "azure" ? "active" : ""} type="button" role="tab" aria-selected={settingsTab === "azure"} onClick={() => setSettingsTab("azure")}>Azure Speech <i className={azureReady ? "connected" : ""}/></button></div>
        <div className="settings-modal-scroll">
          {settingsTab === "general" && <>
            <label className="settings-field" htmlFor="interface-language"><span>{LANGUAGE_FIELD_LABEL[uiLanguage]}</span><select id="interface-language" value={uiLanguage} onChange={(event) => setUiLanguage(event.target.value as UiLanguage)}>{UI_LANGUAGE_OPTIONS.map((option) => <option value={option.value} key={option.value}>{option.label}</option>)}</select><small>{copy.interfaceLanguageHint}</small></label>
            <fieldset className="theme-setting">
              <legend>{themeCopy.appearance}</legend>
              <div>
                <button type="button" className={theme === "light" ? "active" : ""} aria-pressed={theme === "light"} onClick={() => setTheme("light")}><Icon name="sun"/><span><strong>{themeCopy.light}</strong><small>{themeCopy.appearanceHint}</small></span></button>
                <button type="button" className={theme === "dark" ? "active" : ""} aria-pressed={theme === "dark"} onClick={() => setTheme("dark")}><Icon name="moon"/><span><strong>{themeCopy.dark}</strong><small>{themeCopy.appearanceHint}</small></span></button>
              </div>
              <p className="theme-setting-note">{themeCopy.studioNote}</p>
            </fieldset>
            <label className="settings-field" htmlFor="transcription-language"><span>{copy.audioLanguage}</span><select id="transcription-language" value={locale} onChange={(event) => setLocale(event.target.value as StartLocalJobRequest["locale"])} disabled={isBusy}>{LANGUAGE_OPTIONS.map((option) => <option value={option.value} key={option.value}>{option.label} · {option.value}</option>)}</select><small>{copy.audioLanguageHint}</small></label>
            <label className="settings-field" htmlFor="translation-profile"><span>{translationCopy.translationEngine}</span><select id="translation-profile" value={translationProfile} onChange={(event) => setTranslationProfile(event.target.value as LocalTranslationProfile)} disabled={isBusy}>{LOCAL_TRANSLATION_PROFILES.map((profile) => <option value={profile} key={profile}>{translationCopy.profiles[profile].label}</option>)}</select><small>{translationCopy.profiles[translationProfile].hint}</small></label>
            <label className="settings-field" htmlFor="transcription-precision">
              <span>{precisionCopy.setting}</span>
              <select id="transcription-precision" value={precision} onChange={(event) => setPrecision(event.target.value as TranscriptionPrecision)} disabled={isBusy}>
                <option value={DEFAULT_TRANSCRIPTION_PRECISION}>{precisionCopy.maximumLabel} · {PRECISION_LABELS[DEFAULT_TRANSCRIPTION_PRECISION]}</option>
                <option value={QUANTIZED_FALLBACK_PRECISION}>{precisionCopy.fitLabel} · {PRECISION_LABELS[QUANTIZED_FALLBACK_PRECISION]}</option>
              </select>
              {/* El coste va debajo de la opción elegida y con las cifras medidas: elegir «que quepa»
                  sin saber qué se paga por ello es lo que este trabajo existe para evitar. */}
              <small>{precision === DEFAULT_TRANSCRIPTION_PRECISION
                ? fillPrecisionSentence(precisionCopy.maximumHint, maximumPrecisionFacts.values)
                : fillPrecisionSentence(precisionCopy.fitHint, reducedPrecisionFacts.values)}</small>
              {/* «Necesita 2900 MiB» se leía con el mismo tono que los 5900 de la máxima, y no son
                  lo mismo: aquéllos están medidos sobre 189 minutos y éstos extrapolados desde 24.
                  El catálogo ya lo distinguía con `requirementBasis`; lo que faltaba era enseñarlo. */}
              {(precision === DEFAULT_TRANSCRIPTION_PRECISION ? maximumPrecisionFacts : reducedPrecisionFacts).estimated
                && <small className="precision-estimated">{precisionCopy.estimatedRequirement}</small>}
              <small>{precisionCopy.settingHint}</small>
            </label>
            <label className="settings-field precision-fallback" htmlFor="precision-fallback">
              <span>{precisionCopy.fallbackLabel}</span>
              <input id="precision-fallback" type="checkbox" checked={precisionFallback} onChange={(event) => setPrecisionFallback(event.target.checked)} disabled={isBusy}/>
              <small>{precisionCopy.fallbackHint}</small>
            </label>
            <div className="settings-info"><Icon name="lock"/><span><strong>{copy.localProcessing}</strong><small>{copy.localPreferenceHint}</small></span></div>
            {/**
              * El glosario del proyecto (P1-04). Va en General y no en Exportación porque no decide
              * en qué archivo sale el texto sino **qué dice**, que es una decisión de contenido.
              *
              * Se enseñan tres cosas y las tres importan: cuántos términos leyó, cuántas líneas no
              * pudo leer —una línea mal escrita que desaparece en silencio es peor que una que se
              * queja— y una vista previa, que es lo que permite comprobar un término sin volver a
              * transcribir una hora de audio.
              */}
            <fieldset className="glossary-setting">
              <legend>{copy.glossaryTitle}</legend>
              <p>{copy.glossaryHint}</p>
              <textarea
                className="glossary-input"
                rows={6}
                spellCheck={false}
                value={glossaryText}
                placeholder={copy.glossaryPlaceholder}
                onChange={(event) => setGlossaryText(event.target.value)}
              />
              <div className="glossary-summary">
                <span>{copy.glossaryCount}: {glossary.entries.length}</span>
                {glossary.problems.length > 0 && <span className="glossary-problems">
                  {copy.glossaryProblems}: {glossary.problems.length} ({glossary.problems.map((problema) => problema.line).join(", ")})
                </span>}
              </div>
              {glossary.entries.length > 0 && <label className="glossary-preview">
                <span>{copy.glossaryPreviewLabel}</span>
                <input
                  type="text"
                  value={glossaryPreview}
                  onChange={(event) => setGlossaryPreview(event.target.value)}
                  placeholder={copy.glossaryPlaceholder.split("\n")[0]}
                />
                <output>{previewGlossary(glossaryPreview, glossary.entries)}</output>
              </label>}
            </fieldset>
            <div className="diagnostics-setting">
              <span className="diagnostics-icon"><Icon name="file"/></span>
              <span><strong>{diagnosticsCopy.title}</strong><small>{diagnosticsCopy.description}</small>{diagnosticMessage && <em>{diagnosticMessage}</em>}</span>
              <button className="secondary-button" type="button" onClick={() => { void exportDiagnostics(); }} disabled={diagnosticBusy || !desktopAvailable}>{diagnosticBusy ? diagnosticsCopy.exporting : diagnosticsCopy.exportButton}</button>
            </div>
            <div className="diagnostics-setting">
              <span className="diagnostics-icon"><Icon name="clock"/></span>
              <span><strong>{jobLogCopy.title}</strong><small>{jobLogCopy.description}</small></span>
              <button className="secondary-button" type="button" onClick={() => { void openJobLogs(); }} disabled={!desktopAvailable}>{jobLogCopy.openButton}</button>
            </div>
            {/* La versión, pegada a los dos botones de soporte y no en un «Acerca de» aparte: éste es
                el sitio al que se llega cuando algo falla, y lo primero que hay que poder copiar en
                el informe es con qué compilación pasó. */}
            {appVersion && <small className="app-version">{diagnosticsCopy.appVersion.replace("{v}", appVersion)}</small>}
          <fieldset className="nle-setting">
            <legend>{nleCopy.title}</legend>
            <p>{nleCopy.intro}</p>
            <button type="button" onClick={() => { void installResolvePlugin(); }} disabled={nlePluginState === "working"}>
              {nlePluginState === "working" ? nleCopy.installing : nleCopy.install}
            </button>
            {/* Los dos requisitos se dicen ANTES de intentarlo: los dos son motivos legítimos de
                fallo y saberlos de antemano ahorra un intento y un mensaje de error. */}
            <small>{nleCopy.needsStudio}</small>
            <small>{nleCopy.needsRestart}</small>
            {nlePluginResult && <p className={nlePluginResult.ok ? "nle-ok" : "nle-error"}>{nlePluginResult.message}</p>}
          </fieldset>
          </>}
          {settingsTab === "export" && <div className="export-settings">
            <div className="export-settings-intro"><span className="engine-icon local"><Icon name="folder"/></span><div><strong>{exportCopy.title}</strong><p>{exportCopy.description}</p></div></div>
            <fieldset className={`export-presets ${displayedExportPreset === "custom" ? "custom" : ""}`}>
              <legend><span>{exportCopy.generalSelections}</span>{displayedExportPreset === "custom" && <em>{exportCopy.custom}</em>}</legend>
              <div>
                <button type="button" className={displayedExportPreset === "subtitles" ? "active" : ""} onClick={() => applyExportPreset("subtitles")}><strong>{sourceCopy.srtOption}</strong><small>{sourceCopy.srtHelp}</small></button>
                <button type="button" className={displayedExportPreset === "files" ? "active" : ""} onClick={() => applyExportPreset("files")}><strong>{sourceCopy.bothOption}</strong><small>{sourceCopy.bothHelp}</small></button>
                <button type="button" className={displayedExportPreset === "all" ? "active" : ""} onClick={() => applyExportPreset("all")} disabled={Boolean(inspection && inspection.sourceType !== "file")}><strong>{exportCopy.allDeliverables}</strong><small>{exportCopy.allDeliverablesHint}</small></button>
              </div>
            </fieldset>
            <fieldset className="export-deliverables">
              <legend>{exportCopy.deliverables}</legend>
              <label className={exportSrt ? "active" : ""}>
                <input type="checkbox" checked={exportSrt} onChange={(event) => changeDeliverable("srt", event.target.checked)}/>
                <span className="export-checkbox">{exportSrt && <Icon name="check"/>}</span>
                <span><strong>{sourceCopy.srtOption}</strong><small>{sourceCopy.srtHelp}</small></span>
              </label>
              <label className={exportText ? "active" : ""}>
                <input type="checkbox" checked={exportText} onChange={(event) => changeDeliverable("text", event.target.checked)}/>
                <span className="export-checkbox">{exportText && <Icon name="check"/>}</span>
                <span><strong>{sourceCopy.textOption}</strong><small>{sourceCopy.textHelp}</small></span>
              </label>
              <label className={`${effectiveEmbedSubtitles ? "active" : ""} ${inspection && inspection.sourceType !== "file" ? "disabled" : ""}`}>
                <input type="checkbox" checked={effectiveEmbedSubtitles} onChange={(event) => changeDeliverable("video", event.target.checked)} disabled={Boolean(inspection && inspection.sourceType !== "file")}/>
                <span className="export-checkbox">{effectiveEmbedSubtitles && <Icon name="check"/>}</span>
                <span><strong>{exportCopy.embedSubtitles}</strong><small>{exportCopy.embedHint}</small></span>
              </label>
              {/**
                * La pista de audio original (P1-06). Va con los entregables de siempre y no con los
                * formatos profesionales porque no sale de la transcripción: sale del medio, y se
                * puede pedir sola.
                *
                * El aviso cambia según haya un canal elegido, y eso no es un detalle: copiar la
                * pista conserva el códec original intacto, mientras que **extraer un canal suelto
                * obliga a rehacer el audio**. Decir «se copia sin recodificar» en ese caso sería
                * mentir sobre lo que el usuario va a recibir.
                */}
              <label className={exportAudio ? "active" : ""}>
                <input type="checkbox" checked={exportAudio} onChange={(event) => setExportAudio(event.target.checked)}/>
                <span className="export-checkbox">{exportAudio && <Icon name="check"/>}</span>
                <span>
                  <strong>{exportCopy.audioOption}</strong>
                  <small>{channelIndex === null ? exportCopy.audioHint : exportCopy.audioChannelHint}</small>
                </span>
              </label>
            </fieldset>
            {/**
              * Los formatos profesionales, en su propio bloque y apagados de fábrica. Van aparte de
              * los entregables de siempre porque no son alternativas entre sí: quien entrega a una
              * emisora europea pide EBU-STL y quien entrega a Apple pide iTT, y casi nadie los dos.
              *
              * Las casillas que la cadencia no admite se apagan **con el motivo escrito**, en vez de
              * dejar marcar algo que la exportación va a rechazar al final de una hora de trabajo.
              */}
            <fieldset className="export-deliverables export-professional">
              <legend>{exportCopy.professionalFormats}</legend>
              {/**
                * El aviso se resalta cuando es el motivo ACTIVO de que las cuatro estén apagadas.
                * Sin SRT no hay de dónde escribirlas —salen de él—, y dejar marcar algo que la
                * validación rechazará al pulsar iniciar es enseñar el error en el peor momento.
                */}
              <p className={`export-professional-hint ${exportSrt ? "" : "urgente"}`}>{exportCopy.professionalHint}</p>
              {([
                ["ttml", exportCopy.ttmlOption, exportTtml, setExportTtml, formatosAdmitidos.ttml && exportSrt, ""],
                ["itt", exportCopy.ittOption, exportItt, setExportItt, formatosAdmitidos.itt && exportSrt, exportSrt ? exportCopy.needsFrameRate : ""],
                ["stl", exportCopy.stlOption, exportStl, setExportStl, formatosAdmitidos.stl && exportSrt, exportSrt ? exportCopy.needsStlFrameRate : ""],
                ["ass", exportCopy.assOption, exportAss, setExportAss, formatosAdmitidos.ass && exportSrt, ""]
              ] as const).map(([clave, etiqueta, marcado, cambiar, admitido, motivo]) => (
                <label key={clave} className={`${marcado && admitido ? "active" : ""} ${admitido ? "" : "disabled"}`}>
                  <input
                    type="checkbox"
                    checked={marcado && admitido}
                    disabled={!admitido}
                    onChange={(event) => cambiar(event.target.checked)}
                  />
                  <span className="export-checkbox">{marcado && admitido && <Icon name="check"/>}</span>
                  <span><strong>{etiqueta}</strong>{!admitido && motivo && <small>{motivo}</small>}</span>
                </label>
              ))}
            </fieldset>
            <fieldset className="export-destination">
              <legend>{exportCopy.destination}</legend>
              <button type="button" className={exportDestination === "sincro-folder" ? "active" : ""} onClick={() => setExportDestination("sincro-folder")}><Icon name="folder"/><span><strong>{exportCopy.sincroFolder}</strong><small>{exportCopy.sincroFolderHint}</small></span></button>
              <button type="button" className={exportDestination === "source-folder" ? "active" : ""} onClick={() => setExportDestination("source-folder")} disabled={Boolean(inspection && inspection.sourceType !== "file")}><Icon name="file"/><span><strong>{exportCopy.sourceFolder}</strong><small>{exportCopy.sourceFolderHint}</small></span></button>
            </fieldset>
            {inspection?.sourceType === "url" && <p className="export-link-hint">{exportCopy.linkFallback}</p>}
            <div className="settings-info export-safe"><Icon name="lock"/><span><strong>{exportCopy.originalSafe}</strong><small>{copy.noRecompress}</small></span></div>
          </div>}
          {settingsTab === "models" && <div className="models-settings">
            {/*
              El motor va ARRIBA de los modelos, y no es cosmético: sin intérprete los modelos no
              sirven para nada, y el mensaje que ve el usuario cuando falta —«Instálalo desde
              Configuración → Modelos»— apunta aquí. Hasta hoy apuntaba a un sitio vacío.
            */}
            <fieldset className="engine-setting">
              <legend>{engineCopy.title}</legend>
              <p>{engineCopy.intro}</p>
              <p className="engine-state">
                <strong>
                  {engineStatus?.status === "ready" ? engineCopy.statusReady
                    : engineStatus?.status === "incomplete" ? engineCopy.statusIncomplete
                    : engineCopy.statusMissing}
                </strong>
                {engineStatus?.detail && <small>{engineStatus.detail}</small>}
              </p>
              {/*
                Con qué variante se instalaría, ANTES de descargar 2,7 GB. Y si no hay tarjeta se
                dice que quedaría en CPU y qué significa: descubrirlo después de media hora de
                descarga y de una transcripción de horas es la peor forma de enterarse.
              */}
              {engineStatus && (engineStatus.gpuVariant
                ? <small className="engine-note">{engineCopy.willUse}: {engineStatus.gpuVariant}</small>
                : <small className="engine-note engine-warning">{engineCopy.cpuOnly}</small>)}
              {engineStatus?.directory && <small className="engine-note">{engineCopy.location}: {engineStatus.directory}</small>}
              {engineInstalling && engineProgress && <div className="engine-progress">
                <div className="progress-track"><i style={{ width: `${Math.round((engineProgress.fraction ?? 0) * 100)}%` }}/></div>
                <small>{engineProgress.detail}{engineProgress.fraction !== null && ` · ${Math.round(engineProgress.fraction * 100)} %`}</small>
              </div>}
              <div className="engine-buttons">
                <button type="button" className="secondary-button" onClick={() => { void installLocalEngine(); }} disabled={engineInstalling || !desktopAvailable}>
                  {engineInstalling ? engineCopy.installing : engineCopy.install}
                </button>
                {engineInstalling && <button type="button" className="secondary-button" onClick={() => { void window.sincro?.cancelLocalEngineInstall(); }}>
                  {engineCopy.cancel}
                </button>}
              </div>
              {engineResult && <p className={engineResult.ok ? "engine-ok" : "engine-error"}>{engineResult.message}</p>}
            </fieldset>
            {/**
              * El acceso a Hugging Face, encima de la lista y no al final: sin token, el modelo de
              * transcripción —el obligatorio— no se puede descargar, así que el botón «Descargar»
              * de más abajo falla. Ponerlo después sería enseñar la puerta cerrada antes que la llave.
              */}
            <fieldset className="token-setting">
              <legend>{modelsCopy.tokenTitle}</legend>
              <p>{modelsCopy.tokenExplain}</p>
              <p className={tokenPresent ? "models-ok" : "models-alert"}>
                {tokenPresent ? modelsCopy.tokenPresent : modelsCopy.tokenMissing}
              </p>
              <div className="token-row">
                <input
                  type="password"
                  className="token-input"
                  aria-label={modelsCopy.tokenTitle}
                  placeholder="hf_..."
                  autoComplete="off"
                  spellCheck={false}
                  value={tokenDraft}
                  disabled={!desktopAvailable || tokenBusy}
                  onChange={(event) => setTokenDraft(event.target.value)}
                />
                <button
                  className="primary-button"
                  type="button"
                  disabled={!desktopAvailable || tokenBusy || tokenDraft.trim().length === 0}
                  onClick={() => void saveToken()}
                >{modelsCopy.tokenSave}</button>
                {tokenPresent && <button
                  className="secondary-button"
                  type="button"
                  disabled={!desktopAvailable || tokenBusy}
                  onClick={() => void clearToken()}
                >{modelsCopy.tokenClear}</button>}
              </div>
              <small className="token-link">{modelsCopy.tokenLink}</small>
              {tokenError && <p className="models-alert">{tokenError}</p>}
            </fieldset>
            <p className="models-intro">{modelsCopy.intro}</p>
            <div className="models-summary">
              <span>{modelsCopy.cacheLocation}: <code>{models?.cacheRoot ?? "—"}</code></span>
              <span>{modelsCopy.freeSpace}: {models?.freeBytes == null ? modelsCopy.freeSpaceUnknown : formatGigabytes(models.freeBytes)}</span>
            </div>
            <p className={models && models.missingRequired > 0 ? "models-alert" : "models-ok"}>
              {models && models.missingRequired > 0
                ? `${modelsCopy.missingRequired} ${formatGigabytes(models.pendingRequiredBytes)} ${modelsCopy.pendingDownload}.`
                : modelsCopy.allReady}
            </p>
            {modelError && <p className="models-alert">{modelError}</p>}
            <ul className="models-list">
              {(models?.models ?? []).map((model) => {
                const fraction = modelProgress[model.id];
                const busy = modelBusy === model.id;
                return (
                  <li key={model.id} className={`model-card ${model.status}`}>
                    <div className="model-head">
                      <strong>{model.purpose === "transcription" ? modelsCopy.purposeTranscription : model.purpose === "alignment" ? modelsCopy.purposeAlignment : modelsCopy.purposeTranslation}</strong>
                      <span className="model-status">{model.status === "ready" ? modelsCopy.statusReady : model.status === "incomplete" ? modelsCopy.statusIncomplete : modelsCopy.statusMissing}</span>
                      <span className="model-size">{formatGigabytes(model.approximateBytes)}</span>
                      <span className="model-requirement">{model.requirement === "required" ? modelsCopy.required : modelsCopy.optional}</span>
                    </div>
                    <small className="model-repository">{model.repository} · {model.license}</small>
                    <p className="model-detail">{model.status === "ready" ? model.detail : `${model.detail} ${model.neededFor}`}</p>
                    {fraction !== undefined && <progress value={fraction} max={1} />}
                    <div className="model-actions">
                      {model.status !== "ready" && !busy && <button className="primary-button" type="button" onClick={() => void runModelAction(model.id, () => window.sincro!.downloadModel(model.id))}>{modelsCopy.download}</button>}
                      {busy && <button className="secondary-button" type="button" onClick={() => void window.sincro?.cancelModelDownload(model.id)}>{modelsCopy.cancel}</button>}
                      {model.status === "incomplete" && !busy && <button className="secondary-button" type="button" onClick={() => void requestCleanup(model.id, "repair")}>{modelsCopy.repair}</button>}
                      {model.status !== "missing" && !busy && <button className="secondary-button danger" type="button" onClick={() => void requestCleanup(model.id, "remove")}>{modelsCopy.remove}</button>}
                    </div>
                  </li>
                );
              })}
            </ul>
            <small className="models-footnote">{modelsCopy.keepOriginal}</small>
            {pendingCleanup && <div className="model-confirm">
              <p><strong>{pendingCleanup.action === "remove" ? modelsCopy.confirmRemove : modelsCopy.confirmRepair}</strong></p>
              <p>{pendingCleanup.plan.detail}</p>
              {pendingCleanup.plan.removesRequiredModel && <p className="models-alert">{modelsCopy.removeWarning}</p>}
              <div className="model-actions">
                <button className="secondary-button" type="button" onClick={() => setPendingCleanup(null)}>{modelsCopy.cancel}</button>
                <button className="primary-button danger" type="button" disabled={pendingCleanup.action === "repair" && pendingCleanup.plan.items === 0} onClick={() => {
                  const { id, action } = pendingCleanup;
                  setPendingCleanup(null);
                  void runModelAction(id, () => window.sincro!.applyModelCleanup(id, action));
                }}>{pendingCleanup.action === "remove" ? modelsCopy.remove : modelsCopy.repair}</button>
              </div>
            </div>}
          </div>}
          {settingsTab === "qc" && <QcProfilesPanel
            language={uiLanguage}
            snapshot={qcProfiles}
            desktopAvailable={desktopAvailable}
            busy={qcBusy}
            error={qcError}
            onSelect={selectQcProfile}
            onSave={(profile) => runQcProfileAction((bridge) => bridge.saveQcProfile(profile))}
            onDelete={(id) => { void runQcProfileAction((bridge) => bridge.deleteQcProfile(id)); }}
          />}
          {settingsTab === "storage" && <div className="storage-settings">
            <div className="export-settings-intro"><span className="engine-icon local"><Icon name="folder"/></span><div><strong>{storageCopy.title}</strong><p>{storageCopy.intro}</p></div></div>
            <div className="storage-summary">
              <span>{storageCopy.total}: <strong>{formatBytes((storageUsage?.totalBytes ?? 0) + modelCacheBytes)}</strong></span>
              <button className="secondary-button" type="button" onClick={() => { void refreshStorage(); }} disabled={storageMeasuring || !desktopAvailable}>{storageMeasuring ? storageCopy.measuring : storageCopy.refresh}</button>
            </div>
            {storageError && <p className="models-alert">{storageError}</p>}
            {storageUsage && storageUsage.unresolvedQueueJobs > 0 && <p className="storage-note">{fillStorageSentence(storageCopy.unresolved, { n: storageUsage.unresolvedQueueJobs })}</p>}
            <ul className="storage-list">
              {STORAGE_CATEGORY_ORDER.map((category) => {
                const usage = storageUsage?.categories.find((entry) => entry.category === category);
                const bytes = usage?.bytes ?? 0;
                const busy = storageBusy === category;
                return (
                  <li key={category} className="storage-card">
                    <div className="storage-head">
                      <strong>{storageCategoryLabel(storageCopy, category)}</strong>
                      <span className="storage-size">{bytes === 0 ? storageCopy.empty : formatBytes(bytes)}</span>
                    </div>
                    <small className="storage-hint">{storageCategoryHint(storageCopy, category)}</small>
                    <div className="storage-meta">
                      {usage && usage.entries > 0 && <span>{fillStorageSentence(storageCopy.entries, { n: usage.entries })}</span>}
                      {usage && usage.referencedEntries > 0 && usage.cleanable && <span className="storage-referenced" title={storageCopy.inUseExplained}>{fillStorageSentence(storageCopy.inUse, { n: usage.referencedEntries })}</span>}
                      {usage?.partial && <span className="storage-referenced">{storageCopy.partial}</span>}
                    </div>
                    <div className="model-actions">
                      {usage?.cleanable
                        ? <button className="secondary-button danger" type="button" disabled={busy || bytes === 0 || !desktopAvailable} onClick={() => { void requestStorageCleanup(category, false); }}>{busy ? storageCopy.cleaning : storageCopy.clean}</button>
                        : <span className="storage-locked">{storageCopy.notCleanable}</span>}
                    </div>
                  </li>
                );
              })}
              <li className="storage-card">
                <div className="storage-head">
                  <strong>{storageCopy.categoryModels}</strong>
                  <span className="storage-size">{modelCacheBytes === 0 ? storageCopy.empty : formatBytes(modelCacheBytes)}</span>
                </div>
                <small className="storage-hint">{storageCopy.categoryModelsHint}</small>
                <div className="model-actions">
                  <button className="secondary-button" type="button" onClick={() => { setSettingsTab("models"); void refreshModels(); }}>{storageCopy.managedElsewhere}</button>
                </div>
              </li>
            </ul>
            <small className="models-footnote">{storageCopy.nothingDeletedYet}</small>
            {pendingStorage && <div className="model-confirm">
              <p><strong>{storageCopy.confirmTitle}</strong> {storageCategoryLabel(storageCopy, pendingStorage.category)}</p>
              <p>{pendingStorage.plan.items === 0
                ? storageCopy.confirmNothing
                : fillStorageSentence(storageCopy.confirmFrees, { n: pendingStorage.plan.items, size: formatBytes(pendingStorage.plan.freedBytes) })}</p>
              {pendingStorage.plan.keptReferencedItems > 0 && <p className="storage-note">{fillStorageSentence(storageCopy.confirmKeeps, { n: pendingStorage.plan.keptReferencedItems, size: formatBytes(pendingStorage.plan.keptReferencedBytes) })}</p>}
              {(pendingStorage.plan.keptReferencedItems > 0 || pendingStorage.includeReferenced) && <label className="storage-include">
                <input type="checkbox" checked={pendingStorage.includeReferenced} onChange={(event) => { void requestStorageCleanup(pendingStorage.category, event.target.checked); }}/>
                <span><strong>{storageCopy.includeReferenced}</strong><small>{storageCopy.includeReferencedWarning}</small></span>
              </label>}
              <div className="model-actions">
                <button className="secondary-button" type="button" onClick={() => setPendingStorage(null)}>{storageCopy.cancel}</button>
                <button className="primary-button danger" type="button" disabled={pendingStorage.plan.items === 0} onClick={() => {
                  const { category, includeReferenced } = pendingStorage;
                  setPendingStorage(null);
                  void applyStorageCleanup(category, includeReferenced);
                }}>{storageCopy.confirm}</button>
              </div>
            </div>}
            {retentionPolicy && <fieldset className="retention-policy">
              <legend>{storageCopy.policyTitle}</legend>
              <p className="storage-hint">{storageCopy.policyHint}</p>
              <label className={`retention-toggle ${retentionPolicy.enabled ? "active" : ""}`}>
                <input type="checkbox" checked={retentionPolicy.enabled} onChange={(event) => { setRetentionMessage(""); setRetentionPolicy({ ...retentionPolicy, enabled: event.target.checked }); }}/>
                <span><strong>{storageCopy.policyEnabled}</strong><small>{retentionPolicy.enabled ? storageCopy.policyProtected : storageCopy.policyDisabledNote}</small></span>
              </label>
              <div className="retention-days">
                {RETENTION_CATEGORY_ORDER.map((category) => {
                  const days = retentionPolicy.days[category];
                  return <label key={category} className={PROTECTED_RETENTION_CATEGORIES.includes(category) ? "protected" : ""}>
                    <span>{storageCategoryLabel(storageCopy, category)}</span>
                    <input type="number" min="0" max="365" step="1" value={days} disabled={!retentionPolicy.enabled} onChange={(event) => { setRetentionMessage(""); setRetentionPolicy(withRetentionDays(retentionPolicy, category, Number(event.target.value))); }}/>
                    <small>{days === 0 ? storageCopy.policyNever : storageCopy.policyDays}</small>
                  </label>;
                })}
              </div>
              <div className="model-actions">
                {retentionMessage && <span className="retention-saved">{retentionMessage}</span>}
                <button className="primary-button" type="button" disabled={!desktopAvailable} onClick={() => { void saveRetentionPolicy(retentionPolicy); }}>{storageCopy.save}</button>
              </div>
            </fieldset>}
          </div>}
          {settingsTab === "azure" && <div className="azure-settings">
            <div className="azure-settings-intro"><span className="engine-icon azure"><Icon name="spark"/></span><div><strong>Azure Speech Batch</strong><p>{azureCopy.azureDescription}</p></div><span className={`azure-connection-state ${azureReady ? "connected" : ""}`}>{azureReady ? azureCopy.azureReady : azureCopy.azureNeedsSetup}</span></div>
            <fieldset className="auth-mode"><legend>{azureCopy.authMethod}</legend><button type="button" className={azureForm.authMode === "api-key" ? "active" : ""} onClick={() => setAzureForm((value) => ({ ...value, authMode: "api-key" }))} disabled={azureBusy}>{azureCopy.apiKeyMode}</button><button type="button" className={azureForm.authMode === "entra" ? "active" : ""} onClick={() => setAzureForm((value) => ({ ...value, authMode: "entra" }))} disabled={azureBusy}>{azureCopy.accountMode}</button></fieldset>
            <div className="azure-fields">
              {azureForm.authMode === "api-key" && <label className="settings-field"><span>{azureCopy.region}</span><input value={azureForm.region} onChange={(event) => setAzureForm((value) => ({ ...value, region: event.target.value }))} placeholder="eastus" disabled={azureBusy}/><small>{azureCopy.regionHint}</small></label>}
              <label className="settings-field"><span>{azureCopy.endpoint}</span><input type="url" value={azureForm.endpoint} onChange={(event) => setAzureForm((value) => ({ ...value, endpoint: event.target.value }))} placeholder="https://my-resource.cognitiveservices.azure.com" disabled={azureBusy}/><small>{azureForm.authMode === "api-key" ? azureCopy.endpointKeyHint : azureCopy.endpointAccountHint}</small></label>
              {azureForm.authMode === "api-key" && <label className="settings-field"><span>{azureCopy.speechKey}</span><input type="password" value={azureForm.key ?? ""} onChange={(event) => setAzureForm((value) => ({ ...value, key: event.target.value }))} placeholder={azureCopy.speechKeyPlaceholder} autoComplete="off" disabled={azureBusy}/>{azureSettings?.keyStored && <small className="secret-stored"><Icon name="check"/> {azureCopy.secretStored}</small>}</label>}
              {azureForm.authMode === "entra" && <><label className="settings-field"><span>{azureCopy.tenantId}</span><input value={azureForm.tenantId} onChange={(event) => setAzureForm((value) => ({ ...value, tenantId: event.target.value }))} placeholder="organizations" disabled={azureBusy}/></label><label className="settings-field"><span>{azureCopy.clientId}</span><input value={azureForm.clientId} onChange={(event) => setAzureForm((value) => ({ ...value, clientId: event.target.value }))} placeholder="00000000-0000-0000-0000-000000000000" disabled={azureBusy}/><small>{azureCopy.clientIdHint}</small></label></>}
              <label className="settings-field azure-wide"><span>{azureCopy.containerSas}</span><input type="password" value={azureForm.containerSasUrl ?? ""} onChange={(event) => setAzureForm((value) => ({ ...value, containerSasUrl: event.target.value }))} placeholder="https://storage.blob.core.windows.net/container?sv=…" autoComplete="off" disabled={azureBusy}/>{azureSettings?.containerSasStored && <small className="secret-stored"><Icon name="check"/> {azureCopy.secretStored}</small>}<small>{azureCopy.containerSasHint}</small></label>
              <label className="settings-field"><span>{azureCopy.ratePerHour}</span><input type="number" min="0" max="1000" step="0.01" value={azureForm.ratePerHourUsd} onChange={(event) => setAzureForm((value) => ({ ...value, ratePerHourUsd: Number(event.target.value) }))} disabled={azureBusy}/></label>
            </div>
            {azureDeviceCode && <div className="device-code"><div><strong>{azureCopy.deviceCodeTitle}</strong><p>{azureCopy.deviceCodeHint}</p></div><code>{azureDeviceCode.userCode}</code><button type="button" onClick={() => window.sincro?.openExternal(azureDeviceCode.verificationUri)}>{azureCopy.openMicrosoft}</button></div>}
            {azureMessage && <div className={`azure-message ${azureReady ? "success" : ""}`}><Icon name={azureReady ? "check" : "warning"}/><span>{azureMessage}</span></div>}
          </div>}
        </div>
        <footer>{settingsTab === "azure" ? <><button className="secondary-button danger" type="button" onClick={disconnectAzure} disabled={azureBusy || !azureSettings?.configured}>{azureCopy.disconnectAzure}</button><button className="primary-button" type="button" onClick={saveAndConnectAzure} disabled={azureBusy || !desktopAvailable}>{azureBusy ? (azureForm.authMode === "api-key" ? azureCopy.testingConnection : azureCopy.connectingAccount) : (azureForm.authMode === "api-key" ? azureCopy.saveAndTest : azureCopy.saveAndConnect)}</button></> : <button className="primary-button" type="button" onClick={() => setSettingsOpen(false)}>{copy.saveSettings}</button>}</footer>
      </section>
    </div>}
    {jobLogOpen && <div className="modal-backdrop" role="presentation" onMouseDown={() => setJobLogOpen(false)}>
      <section className="job-log-modal" ref={jobLogRef} role="dialog" aria-modal="true" aria-labelledby="job-log-title" onMouseDown={(event) => event.stopPropagation()}>
        <header>
          <div><span className="eyebrow">{copy.preferences}</span><h2 id="job-log-title">{jobLogCopy.title}</h2></div>
          <button type="button" aria-label={jobLogCopy.close} onClick={() => setJobLogOpen(false)}><Icon name="x"/></button>
        </header>
        <div className="job-log-body">
          <nav className="job-log-list" aria-label={jobLogCopy.title}>
            {jobLogs !== null && jobLogs.length === 0 && <p className="job-log-empty">{jobLogCopy.empty}</p>}
            {(jobLogs ?? []).map((summary) => <button
              type="button"
              key={summary.jobId}
              className={`job-log-entry ${summary.outcome} ${jobLogDocument?.jobId === summary.jobId ? "active" : ""}`}
              onClick={() => { void showJobLog(summary.jobId); }}
            >
              <strong>{summary.sourceName || summary.jobId.slice(0, 8)}</strong>
              <small>{formatJobLogTime(summary.startedAt, uiLanguage)} · {summary.provider === "azure" ? "Azure Speech" : copy.thisComputer}</small>
              <em>{jobLogCopy.outcome[summary.outcome]} · {summary.entryCount} {counted(uiLanguage, summary.entryCount, jobLogCopy.entries)}</em>
            </button>)}
          </nav>
          <div className="job-log-detail">
            {jobLogBusy && <p className="job-log-empty">{jobLogCopy.loading}</p>}
            {jobLogMessage && <div className="job-log-message"><Icon name="warning"/><span>{jobLogMessage}</span></div>}
            {jobLogDocument && <>
              {jobLogDocument.rotated && <div className="job-log-message"><Icon name="warning"/><span>{jobLogCopy.rotatedWarning}</span></div>}
              {jobLogDocument.unreadableLines > 0 && <div className="job-log-message"><Icon name="warning"/><span>{jobLogCopy.unreadableWarning}</span></div>}
              <ol className="job-log-lines">
                {jobLogDocument.entries.map((entry) => <li key={entry.seq}>
                  <time>{formatJobLogTime(entry.ts, uiLanguage, true)}</time>
                  <code>{entry.event}</code>
                  <span>{entry.detail ?? ""}</span>
                  {entry.data && <small>{JSON.stringify(entry.data)}</small>}
                </li>)}
              </ol>
            </>}
          </div>
        </div>
        <footer>
          <small className="job-log-privacy"><Icon name="lock"/> {jobLogCopy.redactionNote}</small>
          <button
            className="primary-button"
            type="button"
            disabled={!jobLogDocument || jobLogBusy}
            onClick={() => { if (jobLogDocument) void exportJobLog(jobLogDocument.jobId); }}
          >{jobLogBusy ? jobLogCopy.exporting : jobLogCopy.exportButton}</button>
        </footer>
      </section>
    </div>}
  </div>;
}
