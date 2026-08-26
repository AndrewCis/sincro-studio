import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type WheelEvent as ReactWheelEvent
} from "react";
import type {
  DesktopConformProgress,
  DesktopConformResult,
  DesktopMediaInspection,
  DesktopQcEvaluateRequest,
  DesktopQcExportRequest,
  DesktopQcExportResult,
  DesktopShotResult,
  DesktopStudioCue,
  DesktopStudioDocument,
  DesktopStudioSaveFormat,
  DesktopStudioSaveResult
} from "../../desktop/src/contracts.js";
import { isDesktopErrorCode } from "../../desktop/src/errors.js";
import { localizedErrorMessage } from "./errors.js";
import {
  MIN_GAP_RANGE_MS,
  isUsableFrameRate,
  type QcProfile,
  type QcReport
} from "../../../packages/subtitle-core/src/index.js";
import { ERROR_UI_COPY } from "./error-i18n.js";
import { Icon } from "./icons.js";
import type { UiLanguage } from "./i18n.js";
import { counted } from "./plural.js";
import { useModalFocus } from "./use-modal-focus.js";
import { QcReportPanel, selectedQcProfile } from "./QcReport.js";
import { SHOTS_UI_COPY } from "./shots-i18n.js";
import { STUDIO_UI_COPY } from "./studio-i18n.js";
import {
  DEFAULT_SHOT_SNAP_FRAMES,
  SHOT_SNAP_FRAME_RANGE,
  absoluteStudioMediaSeconds,
  clampStudioTime,
  editStudioCueTiming,
  shotSnapToleranceMs,
  shouldPauseCuePlayback,
  studioCueEndCeiling,
  studioCueStartFloor,
  studioScrollForZoomAnchor,
  studioTimeFromPointer,
  type StudioCueTimingEdit
} from "./studio-timeline.js";
import {
  STUDIO_WARNING_COPY,
  studioDocumentWarnings,
  studioSeverityLabel
} from "./studio-warnings.js";

interface SubtitleStudioProps {
  document: DesktopStudioDocument;
  filename: string;
  language: UiLanguage;
  onClose(): void;
  onRecompose(
    cues: DesktopStudioCue[],
    charactersPerLine: number,
    maxLines: number,
    minGapMs: number
  ): Promise<Pick<DesktopStudioDocument, "cues" | "warningCount">>;
  /** Guarda el trabajo manual sin exportar. Devuelve dónde quedó, o `null` si no se pudo. */
  onPersist(
    cues: DesktopStudioCue[],
    charactersPerLine: number,
    maxLines: number,
    minGapMs: number
  ): Promise<string | null>;
  onRestoreVersion(
    savedAt: string
  ): Promise<Pick<DesktopStudioDocument, "cues" | "warningCount" | "charactersPerLine" | "maxLines" | "minGapMs">>;
  onSave(cues: DesktopStudioCue[], charactersPerLine: number, maxLines: number, minGapMs: number, formats: DesktopStudioSaveFormat[]): Promise<DesktopStudioSaveResult>;
  onPickRevisedCut(): Promise<DesktopMediaInspection | null>;
  onConform(
    revisedPath: string,
    trackOrdinal: number,
    cues: DesktopStudioCue[],
    charactersPerLine: number,
    maxLines: number,
    minGapMs: number
  ): Promise<DesktopConformResult>;
  /** Resultado del último reconformado, o null si no se ha hecho ninguno en esta revisión. */
  conform: DesktopConformResult | null;
  onDismissConform(): void;
  onOpenFolder(): void;
  /** Perfiles de QC y el elegido (P1-14). Vacío mientras el proceso principal no los haya dado. */
  qcProfiles: readonly QcProfile[];
  qcSelectedProfileId: string;
  onSelectQcProfile(id: string): void;
  onEvaluateQc(request: DesktopQcEvaluateRequest): Promise<QcReport>;
  onExportQcReport(request: DesktopQcExportRequest): Promise<DesktopQcExportResult | null>;
  /** Cadencia del medio, o null cuando no se conoce. Sólo se usa para los códigos de tiempo. */
  frameRate: number | null;
}

/**
 * La fecha de una versión, en el idioma de la interfaz.
 *
 * El proceso principal guarda ISO 8601 y no un texto ya formateado: quien sabe en qué idioma habla
 * el usuario es la interfaz, y el archivo de proyecto tiene que poder leerse igual dentro de un año
 * con el programa en otro idioma. Si la fecha no se puede interpretar se enseña tal cual, que dice
 * menos pero no miente.
 */
function versionLabel(savedAt: string, language: UiLanguage): string {
  const date = new Date(savedAt);
  if (Number.isNaN(date.getTime())) return savedAt;
  return new Intl.DateTimeFormat(language, {
    dateStyle: "medium",
    timeStyle: "short"
  }).format(date);
}

/**
 * Cuántas marcas de corte se pintan como elementos.
 *
 * El imán las usa todas —vive en el editor y no en el DOM—; esto acota sólo lo que se dibuja. Sobre
 * una línea de tiempo de mil pixeles, cinco mil marcas ya caen a menos de un pixel cada una: pintar
 * más no añade nada que el ojo pueda ver y sí ahoga cada arrastre, que repinta la pista entera.
 *
 * Con el umbral que se distribuye no hay material que llegue aquí —lo más picado que se midió da
 * unos tres mil cortes en noventa minutos—, así que esto es un tope de forma, no un caso conocido.
 */
const MAXIMUM_SHOT_MARKS = 5_000;

interface PlayerFeedback {
  id: number;
  kind: "play" | "pause";
}

interface TimelineEditGesture {
  pointerId: number;
  cueIndex: number;
  mode: StudioCueTimingEdit;
  startClientX: number;
  originalCues: DesktopStudioCue[];
  changed: boolean;
}

interface TimelineZoomAnchor {
  ratio: number;
  pointerOffset: number;
}

function cloneCues(cues: readonly DesktopStudioCue[]): DesktopStudioCue[] {
  return cues.map((cue) => ({
    ...cue,
    lines: [...cue.lines],
    warningCodes: [...cue.warningCodes]
  }));
}

function normalizeCueIds(cues: readonly DesktopStudioCue[]): DesktopStudioCue[] {
  return cues.map((cue, index) => ({ ...cue, id: index + 1 }));
}

function formatStudioTime(milliseconds: number): string {
  const safe = Math.max(0, Math.round(milliseconds));
  const hours = Math.floor(safe / 3_600_000);
  const minutes = Math.floor((safe % 3_600_000) / 60_000);
  const seconds = Math.floor((safe % 60_000) / 1_000);
  const millis = safe % 1_000;
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}.${String(millis).padStart(3, "0")}`;
}

function matchingCue(cue: DesktopStudioCue, search: string): boolean {
  return Boolean(search.trim()) && cue.text.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase());
}

/**
 * Separación escrita a mano, dentro del rango que acepta el compositor.
 *
 * Vaciar el campo vuelve a la separación con la que se abrió la revisión, no a 0: 0 significa «sin
 * exigencia editorial» y apagaría en silencio la regla mientras el usuario todavía está tecleando.
 */
function clampStudioMinGap(value: string, fallback: number): number {
  if (value.trim().length === 0) return fallback;
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(MIN_GAP_RANGE_MS.minimum, Math.min(MIN_GAP_RANGE_MS.maximum, Math.round(parsed)));
}

/**
 * La lista vacía de cortes, siempre la misma.
 *
 * Se arrastra en cada pulso del mouse mientras se mueve un cue y entra en las dependencias de la
 * memoria de las marcas: un `[]` nuevo en cada render volvería a construir mil marcas por gesto.
 */
const NO_SHOTS: readonly number[] = [];

/**
 * Fotogramas de tolerancia escritos a mano, dentro del rango que ofrece el estudio.
 *
 * Vaciar el campo vuelve a los de fábrica y no a cero, por lo mismo que en la separación mínima:
 * cero apaga el imán de cortes, y apagarlo mientras el usuario todavía está tecleando el número no
 * es lo que pidió.
 */
function clampShotSnapFrames(value: string): number {
  if (value.trim().length === 0) return DEFAULT_SHOT_SNAP_FRAMES;
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return DEFAULT_SHOT_SNAP_FRAMES;
  return Math.max(
    SHOT_SNAP_FRAME_RANGE.minimum,
    Math.min(SHOT_SNAP_FRAME_RANGE.maximum, Math.round(parsed))
  );
}

/**
 * Lo que se lee debajo del botón cuando el análisis termina.
 *
 * **No todo `failure` se traduce con la tabla de errores.** «Este archivo no tiene pista de video»
 * es un hecho del material, no un fallo del programa, y `shots-i18n.ts` lo dice con esas palabras;
 * enseñarlo con el texto de error sonaría a que algo se rompió. Los otros dos códigos sí salen de
 * `ERROR_UI_COPY`, que es donde viven y donde ya están en los nueve idiomas.
 *
 * **Cero cortes no es un fallo.** Un plano secuencia no tiene ninguno, y por eso el caso sin cortes
 * y el caso cancelado se dicen distinto: son dos pantallas, no una.
 *
 * Un código que este ejecutable no conozca se enseña tal cual, igual que hace `localizedErrorMessage`:
 * el peor caso es un texto técnico, nunca una línea en blanco.
 */
function shotSummary(result: DesktopShotResult, language: UiLanguage): string {
  const copy = SHOTS_UI_COPY[language];
  if (result.failure === "shots_no_video") return copy.audioOnly;
  if (result.failure !== null) {
    return isDesktopErrorCode(result.failure) ? ERROR_UI_COPY[language][result.failure] : result.failure;
  }
  if (result.shots.length === 0) return copy.noShots;
  return `${result.shots.length} ${counted(language, result.shots.length, copy.shotsFound)}`;
}

export function SubtitleStudio({
  document,
  filename,
  language,
  onClose,
  onRecompose,
  onPersist,
  onRestoreVersion,
  onSave,
  onPickRevisedCut,
  onConform,
  conform,
  onDismissConform,
  onOpenFolder,
  qcProfiles,
  qcSelectedProfileId,
  onSelectQcProfile,
  onEvaluateQc,
  onExportQcReport,
  frameRate
}: SubtitleStudioProps) {
  const copy = STUDIO_UI_COPY[language];
  const shotsCopy = SHOTS_UI_COPY[language];
  const playerRef = useRef<HTMLVideoElement | null>(null);
  const playerFrameRef = useRef<HTMLDivElement | null>(null);
  const timelineScrollRef = useRef<HTMLDivElement | null>(null);
  const timelineCanvasRef = useRef<HTMLDivElement | null>(null);
  const cuesContainerRef = useRef<HTMLElement | null>(null);
  const saveMenuRef = useRef<HTMLDetailsElement | null>(null);
  const pendingSeekRef = useRef<number | null>(0);
  const scrubbingRef = useRef(false);
  const timelineEditRef = useRef<TimelineEditGesture | null>(null);
  const timelineZoomAnchorRef = useRef<TimelineZoomAnchor | null>(null);
  const timelineManualUntilRef = useRef(0);
  const directPlayerInteractionRef = useRef(false);
  const interactionTimeoutRef = useRef<number | null>(null);
  const feedbackTimeoutRef = useRef<number | null>(null);
  const feedbackSequenceRef = useRef(0);
  const cueElementsRef = useRef(new Map<number, HTMLElement>());
  const conformSummaryRef = useRef<HTMLElement | null>(null);
  const undoRef = useRef<DesktopStudioCue[][]>([]);
  const redoRef = useRef<DesktopStudioCue[][]>([]);
  const [cues, setCues] = useState(() => cloneCues(document.cues));
  /**
   * Los cues con los que se abrió, por identidad.
   *
   * Sirve de única señal de «aquí todavía no ha pasado nada». No vale `revision`, que sólo sube al
   * recomponer: escribir el texto de un cue —el caso que más importa guardar— no la toca.
   */
  const untouchedCuesRef = useRef(cues);
  const [charactersPerLine, setCharactersPerLine] = useState(document.charactersPerLine);
  const [maxLines, setMaxLines] = useState(document.maxLines);
  // Nace con la separación del trabajo: es la que hace que lo que se ve aquí sean los tiempos que se
  // entregaron. Cambiarla sólo recompone datos normalizados, igual que caracteres y líneas.
  const [minGapMs, setMinGapMs] = useState(document.minGapMs);
  const [currentMs, setCurrentMs] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [timelineZoom, setTimelineZoom] = useState(1);
  const [magneticSnap, setMagneticSnap] = useState(true);
  /**
   * Lo que devolvió el último análisis de cortes de plano, o `null` si todavía no se pidió ninguno.
   *
   * Nace en `null` y se queda ahí hasta que el usuario pulse: detectar decodifica el video entero y
   * en una película larga son minutos, así que nunca arranca solo al abrir la revisión. Distinguir
   * «no se ha pedido» de «se pidió y no hay cortes» es justamente lo que permite enseñar el aviso
   * del coste antes y el resultado después.
   *
   * El estudio se remonta con el corte nuevo al reconformar —`key={mediaUrl}` en `App.tsx`—, así que
   * esto no puede quedarse describiendo un material que ya no está debajo.
   */
  const [shotResult, setShotResult] = useState<DesktopShotResult | null>(null);
  const [detectingShots, setDetectingShots] = useState(false);
  const [shotProgress, setShotProgress] = useState(0);
  const [shotSnap, setShotSnap] = useState(true);
  const [shotSnapFrames, setShotSnapFrames] = useState(DEFAULT_SHOT_SNAP_FRAMES);
  const [helpOpen, setHelpOpen] = useState(false);
  const [playerFeedback, setPlayerFeedback] = useState<PlayerFeedback | null>(null);
  const [search, setSearch] = useState("");
  const [replacement, setReplacement] = useState("");
  const [shiftMs, setShiftMs] = useState(0);
  const [revision, setRevision] = useState(0);
  const [openWarningCueId, setOpenWarningCueId] = useState<number | null>(null);
  // La ventana del reporte vive aquí y no dentro del panel para que Escape la cierre a ella y no al
  // estudio entero, que es lo que hace el mismo atajo cuando no hay nada abierto encima.
  const [qcReportOpen, setQcReportOpen] = useState(false);
  const [busy, setBusy] = useState<"recompose" | "save" | "conform" | null>(null);
  const [message, setMessage] = useState("");
  const [savedResult, setSavedResult] = useState<DesktopStudioSaveResult | null>(null);
  const [conformOpen, setConformOpen] = useState(false);
  const [revisedCut, setRevisedCut] = useState<DesktopMediaInspection | null>(null);
  const [conformTrack, setConformTrack] = useState(document.trackOrdinal);
  const [conformProgress, setConformProgress] = useState<DesktopConformProgress | null>(null);
  const [conformError, setConformError] = useState("");
  /**
   * El reconformado es un diálogo encima del estudio, y sin esto el teclado se paseaba por los
   * controles de detrás. Escape no se le pasa: el estudio ya lo maneja para todas sus ventanas y
   * atenderlo dos veces cerraría también lo de debajo.
   */
  const conformRef = useRef<HTMLElement | null>(null);
  useModalFocus(conformRef, { active: conformOpen });
  const [versions, setVersions] = useState(document.versions);
  const [versionsOpen, setVersionsOpen] = useState(false);
  /** `null` mientras no se haya intentado guardar el proyecto en esta sesión. */
  const [projectSaved, setProjectSaved] = useState<boolean | null>(null);

  const activeCueIndex = useMemo(
    () => cues.findIndex((cue) => currentMs >= cue.startMs && currentMs <= cue.endMs),
    [cues, currentMs]
  );
  const matchCount = useMemo(
    () => search.trim() ? cues.filter((cue) => matchingCue(cue, search)).length : 0,
    [cues, search]
  );
  const manualCount = useMemo(() => cues.filter((cue) => cue.manuallyEdited).length, [cues]);
  const qcProfile = useMemo(
    () => selectedQcProfile(qcProfiles, qcSelectedProfileId),
    [qcProfiles, qcSelectedProfileId]
  );
  const cueWarnings = useMemo(
    // La insignia del cue se mide con el perfil elegido y con la misma función que el reporte: sin
    // esto, la insignia publicaba el límite de la composición —«límite: 42»— junto a un reporte que
    // decía 37, y llamaba «sugerencia» a lo que el reporte llamaba incumplimiento. Sin perfil —el
    // proceso principal todavía no los ha dado— se mide con el predeterminado ajustado al trabajo, y
    // los tres números que lo ajustan son los tres que están aquí al lado en las herramientas: sin
    // pasar `maxLines`, un trabajo compuesto a tres líneas se medía contra dos y la insignia acusaba
    // a un cue que cumplía.
    () => studioDocumentWarnings(cues, charactersPerLine, minGapMs, document.durationMs, language, qcProfile, maxLines),
    [charactersPerLine, cues, document.durationMs, language, maxLines, minGapMs, qcProfile]
  );
  const warningCount = useMemo(
    () => cueWarnings.reduce((total, warnings) => total + warnings.length, 0),
    [cueWarnings]
  );
  const shots = shotResult?.shots ?? NO_SHOTS;
  /**
   * La cadencia con la que se mide la tolerancia del imán.
   *
   * Manda la del análisis, que es con la que se cuantizaron los cortes; sólo si el análisis no la
   * conoció se cae a la de la inspección del medio. Si no la sabe ninguno de los dos, la conversión
   * asume 25 fps y la interfaz lo dice con `assumedFrameRate` en vez de callarlo.
   */
  const shotFrameRate = shotResult?.fps ?? frameRate;
  /**
   * Cero milisegundos apaga el imán de cortes dentro de `editStudioCueTiming`, y eso es exactamente
   * lo que hace falta con el interruptor apagado o sin cortes detectados: la lista de candidatos
   * vuelve a ser la de siempre y el editor se comporta como antes de que los cortes existieran.
   */
  const shotToleranceMs = shotSnap && shots.length > 0
    ? shotSnapToleranceMs(shotSnapFrames, shotFrameRate)
    : 0;
  /**
   * Las marcas se memorizan porque la línea de tiempo se vuelve a pintar en cada `timeupdate` del
   * reproductor y en cada pulso del mouse mientras se arrastra un cue. Una película larga pasa del
   * millar de cortes: sin esto, cada gesto reconstruiría mil elementos que no han cambiado.
   */
  const shotMarks = useMemo(
    () => shots.slice(0, MAXIMUM_SHOT_MARKS).map((atMs) => <span
      className="studio-shot-mark"
      key={atMs}
      style={{ left: `${atMs / document.durationMs * 100}%` }}
    />),
    [document.durationMs, shots]
  );

  function markDirectPlayerInteraction(): void {
    directPlayerInteractionRef.current = true;
    if (interactionTimeoutRef.current !== null) window.clearTimeout(interactionTimeoutRef.current);
    interactionTimeoutRef.current = window.setTimeout(() => {
      directPlayerInteractionRef.current = false;
      interactionTimeoutRef.current = null;
    }, 800);
  }

  function showPlayerFeedback(kind: PlayerFeedback["kind"]): void {
    feedbackSequenceRef.current += 1;
    setPlayerFeedback({ id: feedbackSequenceRef.current, kind });
    if (feedbackTimeoutRef.current !== null) window.clearTimeout(feedbackTimeoutRef.current);
    feedbackTimeoutRef.current = window.setTimeout(() => {
      setPlayerFeedback(null);
      feedbackTimeoutRef.current = null;
    }, 620);
  }

  function consumeDirectPlayerInteraction(kind: PlayerFeedback["kind"]): void {
    if (!directPlayerInteractionRef.current) return;
    directPlayerInteractionRef.current = false;
    if (interactionTimeoutRef.current !== null) {
      window.clearTimeout(interactionTimeoutRef.current);
      interactionTimeoutRef.current = null;
    }
    showPlayerFeedback(kind);
  }

  function commit(update: (current: DesktopStudioCue[]) => DesktopStudioCue[]): void {
    setCues((current) => {
      const next = normalizeCueIds(update(cloneCues(current)));
      if (next === current) return current;
      undoRef.current = [...undoRef.current.slice(-99), cloneCues(current)];
      redoRef.current = [];
      setRevision((value) => value + 1);
      setMessage("");
      setSavedResult(null);
      return next;
    });
  }

  function undo(): void {
    const previous = undoRef.current.pop();
    if (!previous) return;
    setCues((current) => {
      redoRef.current.push(cloneCues(current));
      return cloneCues(previous);
    });
    setRevision((value) => value + 1);
    setMessage("");
  }

  function redo(): void {
    const next = redoRef.current.pop();
    if (!next) return;
    setCues((current) => {
      undoRef.current.push(cloneCues(current));
      return cloneCues(next);
    });
    setRevision((value) => value + 1);
    setMessage("");
  }

  function seek(relativeMs: number, autoplay = false): void {
    const player = playerRef.current;
    const target = clampStudioTime(relativeMs, document.durationMs);
    pendingSeekRef.current = target;
    setCurrentMs(target);
    if (!player) return;
    if (player.readyState === HTMLMediaElement.HAVE_NOTHING) {
      player.load();
      return;
    }
    player.currentTime = Math.min(
      absoluteStudioMediaSeconds(target, document.sourceStartMs, document.durationMs),
      Number.isFinite(player.duration) ? Math.max(0, player.duration - 0.001) : Number.POSITIVE_INFINITY
    );
    pendingSeekRef.current = null;
    if (autoplay) void player.play();
  }

  function toggleCuePlayback(index: number): void {
    const cue = cues[index];
    if (!cue) return;
    const player = playerRef.current;
    if (player && shouldPauseCuePlayback(player.paused, activeCueIndex, index)) {
      player.pause();
      return;
    }
    seek(cue.startMs, true);
  }

  function togglePlayerPlayback(): void {
    const player = playerRef.current;
    if (!player) return;
    markDirectPlayerInteraction();
    if (player.paused) void player.play();
    else player.pause();
  }

  function toggleMuted(): void {
    const player = playerRef.current;
    if (!player) return;
    const next = !player.muted;
    player.muted = next;
    setMuted(next);
  }

  /**
   * Los dos imanes no pueden contradecirse, y por eso se encienden y se apagan juntos.
   *
   * El imán de cortes no es un imán aparte: `editStudioCueTiming` sólo mira la lista de candidatos
   * cuando el imán general está encendido, así que «imantar a los cambios de plano» encendido con el
   * general apagado sería un interruptor que dice hacer algo y no hace nada. Encender el de cortes
   * enciende el general —que se ve, porque su botón se ilumina—; apagar el general apaga el de
   * cortes, que es lo que acaba de dejar de ocurrir.
   */
  function toggleMagneticSnap(): void {
    const next = !magneticSnap;
    setMagneticSnap(next);
    if (!next) setShotSnap(false);
  }

  function toggleShotSnap(): void {
    const next = !shotSnap;
    setShotSnap(next);
    if (next) setMagneticSnap(true);
  }

  async function toggleFullscreen(): Promise<void> {
    const next = !fullscreen;
    setFullscreen(next);
    try {
      if (window.sincro) {
        await window.sincro.setWindowFullscreen(next);
      } else if (!next && window.document.fullscreenElement) {
        await window.document.exitFullscreen();
      } else {
        await playerFrameRef.current?.requestFullscreen();
      }
    } catch (caught) {
      setFullscreen(!next);
      setMessage(localizedErrorMessage(caught, language));
    }
  }

  function pointerTime(event: ReactPointerEvent<HTMLDivElement>): number {
    const progressTrack = event.currentTarget.querySelector<HTMLElement>(".studio-progress-track");
    const bounds = (progressTrack ?? event.currentTarget).getBoundingClientRect();
    return studioTimeFromPointer(event.clientX, bounds.left, bounds.width, document.durationMs);
  }

  function beginScrub(event: ReactPointerEvent<HTMLDivElement>): void {
    if (event.button !== 0) return;
    event.preventDefault();
    scrubbingRef.current = true;
    event.currentTarget.setPointerCapture(event.pointerId);
    seek(pointerTime(event));
  }

  function moveScrub(event: ReactPointerEvent<HTMLDivElement>): void {
    if (!scrubbingRef.current) return;
    event.preventDefault();
    seek(pointerTime(event));
  }

  function finishScrub(event: ReactPointerEvent<HTMLDivElement>): void {
    if (!scrubbingRef.current) return;
    event.preventDefault();
    seek(pointerTime(event));
    scrubbingRef.current = false;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  }

  function cancelScrub(event: ReactPointerEvent<HTMLDivElement>): void {
    scrubbingRef.current = false;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  }

  function timelineWheel(event: ReactWheelEvent<HTMLDivElement>): void {
    const scroller = timelineScrollRef.current;
    if (!scroller) return;
    event.preventDefault();
    if (event.shiftKey || Math.abs(event.deltaX) > Math.abs(event.deltaY)) {
      scroller.scrollLeft += event.deltaX + event.deltaY;
      return;
    }
    const bounds = scroller.getBoundingClientRect();
    const pointerOffset = Math.max(0, Math.min(bounds.width, event.clientX - bounds.left));
    const contentPosition = (scroller.scrollLeft + pointerOffset) / Math.max(1, scroller.scrollWidth);
    const direction = event.deltaY < 0 ? 1 : -1;
    const nextZoom = Math.max(1, Math.min(24, Number((timelineZoom * (direction > 0 ? 1.22 : 1 / 1.22)).toFixed(3))));
    if (nextZoom === timelineZoom) return;
    timelineZoomAnchorRef.current = { ratio: contentPosition, pointerOffset };
    timelineManualUntilRef.current = window.performance.now() + 900;
    setTimelineZoom(nextZoom);
  }

  function beginTimelineCueEdit(
    event: ReactPointerEvent<HTMLElement>,
    cueIndex: number,
    mode: StudioCueTimingEdit
  ): void {
    if (event.button !== 0 || busy !== null) return;
    event.preventDefault();
    event.stopPropagation();
    timelineEditRef.current = {
      pointerId: event.pointerId,
      cueIndex,
      mode,
      startClientX: event.clientX,
      originalCues: cloneCues(cues),
      changed: false
    };
    event.currentTarget.setPointerCapture(event.pointerId);
    seek(cues[cueIndex]?.startMs ?? currentMs);
  }

  function moveTimelineCueEdit(event: ReactPointerEvent<HTMLElement>): void {
    const gesture = timelineEditRef.current;
    const canvas = timelineCanvasRef.current;
    if (!gesture || gesture.pointerId !== event.pointerId || !canvas) return;
    event.preventDefault();
    event.stopPropagation();
    const canvasWidth = canvas.getBoundingClientRect().width;
    if (canvasWidth <= 0) return;
    const deltaMs = (event.clientX - gesture.startClientX) / canvasWidth * document.durationMs;
    // Los cortes se suman a los candidatos del imán con su propia tolerancia: la del vecino son diez
    // píxeles traducidos a milisegundos y depende del zoom, la del corte son fotogramas y no.
    const timing = editStudioCueTiming(
      gesture.originalCues,
      gesture.cueIndex,
      gesture.mode,
      deltaMs,
      document.durationMs,
      magneticSnap,
      document.durationMs / canvasWidth * 10,
      minGapMs,
      shots,
      shotToleranceMs
    );
    const original = gesture.originalCues[gesture.cueIndex];
    if (!original) return;
    gesture.changed = timing.startMs !== original.startMs || timing.endMs !== original.endMs;
    setCues(gesture.originalCues.map((cue, index) => index === gesture.cueIndex
      ? { ...cue, ...timing, manuallyEdited: true }
      : { ...cue }
    ));
    setCurrentMs(timing.startMs);
  }

  function finishTimelineCueEdit(event: ReactPointerEvent<HTMLElement>): void {
    const gesture = timelineEditRef.current;
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    timelineEditRef.current = null;
    if (!gesture.changed) return;
    undoRef.current = [...undoRef.current.slice(-99), cloneCues(gesture.originalCues)];
    redoRef.current = [];
    setRevision((value) => value + 1);
    setMessage("");
    setSavedResult(null);
  }

  function cancelTimelineCueEdit(event: ReactPointerEvent<HTMLElement>): void {
    const gesture = timelineEditRef.current;
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    timelineEditRef.current = null;
    setCues(cloneCues(gesture.originalCues));
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  }

  function timelineKeyDown(event: ReactKeyboardEvent<HTMLDivElement>): void {
    const step = event.shiftKey ? 5_000 : 1_000;
    if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      event.preventDefault();
      seek(currentMs + (event.key === "ArrowLeft" ? -step : step));
    } else if (event.key === "Home" || event.key === "End") {
      event.preventDefault();
      seek(event.key === "Home" ? 0 : document.durationMs);
    }
  }

  function updateText(index: number, text: string): void {
    commit((current) => current.map((cue, cueIndex) =>
      cueIndex === index
        ? { ...cue, text, lines: text.split(/\r?\n/u), manuallyEdited: true }
        : cue
    ));
  }

  // Los topes son los mismos del arrastre: escribir el tiempo a mano no debe poder dejar al usuario
  // en el estado que el propio editor marca como defecto (`short_gap`).
  function updateTime(index: number, field: "startMs" | "endMs", seconds: number): void {
    if (!Number.isFinite(seconds)) return;
    commit((current) => current.map((cue, cueIndex) => {
      if (cueIndex !== index) return cue;
      const requested = Math.round(seconds * 1_000);
      if (field === "startMs") {
        const minimum = studioCueStartFloor(current, cueIndex, minGapMs);
        return { ...cue, startMs: Math.max(minimum, Math.min(cue.endMs - 1, requested)), manuallyEdited: true };
      }
      const maximum = studioCueEndCeiling(current, cueIndex, document.durationMs, minGapMs);
      return { ...cue, endMs: Math.min(maximum, Math.max(cue.startMs + 1, requested)), manuallyEdited: true };
    }));
  }

  function splitCue(index: number): void {
    commit((current) => {
      const cue = current[index];
      if (!cue) return current;
      const tokens = cue.text.trim().split(/\s+/u).filter(Boolean);
      if (tokens.length < 2 || cue.endMs - cue.startMs < 4) return current;
      const requested = currentMs > cue.startMs + 1 && currentMs < cue.endMs - 1
        ? currentMs
        : Math.round((cue.startMs + cue.endMs) / 2);
      const ratio = (requested - cue.startMs) / (cue.endMs - cue.startMs);
      const tokenIndex = Math.max(1, Math.min(tokens.length - 1, Math.round(tokens.length * ratio)));
      const left: DesktopStudioCue = {
        ...cue,
        endMs: requested - 1,
        text: tokens.slice(0, tokenIndex).join(" "),
        lines: [tokens.slice(0, tokenIndex).join(" ")],
        warningCodes: [],
        manuallyEdited: true
      };
      const right: DesktopStudioCue = {
        ...cue,
        startMs: requested,
        text: tokens.slice(tokenIndex).join(" "),
        lines: [tokens.slice(tokenIndex).join(" ")],
        warningCodes: [],
        manuallyEdited: true
      };
      return [...current.slice(0, index), left, right, ...current.slice(index + 1)];
    });
  }

  function mergePrevious(index: number): void {
    if (index < 1) return;
    commit((current) => {
      const previous = current[index - 1];
      const cue = current[index];
      if (!previous || !cue) return current;
      const merged: DesktopStudioCue = {
        ...previous,
        endMs: cue.endMs,
        text: `${previous.text.trim()} ${cue.text.trim()}`.trim(),
        lines: [`${previous.text.trim()} ${cue.text.trim()}`.trim()],
        warningCodes: [],
        manuallyEdited: true
      };
      return [...current.slice(0, index - 1), merged, ...current.slice(index + 1)];
    });
  }

  function replaceAll(): void {
    if (!search) return;
    const expression = new RegExp(search.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&"), "giu");
    if (matchCount === 0) {
      setMessage(copy.noMatches);
      return;
    }
    commit((current) => current.map((cue) => matchingCue(cue, search)
      ? {
        ...cue,
        text: cue.text.replace(expression, replacement),
        lines: [cue.text.replace(expression, replacement)],
        manuallyEdited: true
      }
      : cue
    ));
  }

  function applyShift(): void {
    if (!Number.isFinite(shiftMs) || shiftMs === 0 || cues.length === 0) return;
    const minimum = -cues[0]!.startMs;
    const maximum = document.durationMs - cues.at(-1)!.endMs;
    const safeShift = Math.max(minimum, Math.min(maximum, Math.round(shiftMs)));
    commit((current) => current.map((cue) => ({
      ...cue,
      startMs: cue.startMs + safeShift,
      endMs: cue.endMs + safeShift,
      manuallyEdited: true
    })));
    setShiftMs(0);
  }

  /**
   * Busca los cortes de plano del medio, a petición del usuario y nunca antes.
   *
   * Los milisegundos llegan ya trasladados al tramo que se revisa —lo hace el proceso principal—,
   * así que se pueden pasar al editor junto a los cues sin convertir nada por el camino.
   *
   * Los finales sin cortes no llegan como excepción sino en `failure`: cancelar no es un error y
   * «este archivo no tiene video» tampoco. Lo que sí puede llegar lanzado es un defecto —sesión que
   * no existe, dos análisis a la vez—, y ése se enseña en el pie como el resto.
   */
  async function runShotDetection(): Promise<void> {
    if (!window.sincro || detectingShots) return;
    setDetectingShots(true);
    setShotProgress(0);
    setMessage("");
    try {
      setShotResult(await window.sincro.detectShots({ sessionId: document.sessionId }));
    } catch (caught) {
      setShotResult(null);
      setMessage(localizedErrorMessage(caught, language));
    } finally {
      setDetectingShots(false);
    }
  }

  /**
   * Parar **descarta** lo que llevaba leído, y conviene decirlo aquí porque el nombre no lo sugiere.
   *
   * Los cortes se parsean al final, sobre el texto completo: un análisis a medias no es una lista de
   * cortes más corta, es una lista que no sabe dónde termina. Entregar eso pintaría marcas hasta el
   * minuto cuarenta y ninguna después, y el usuario no tendría cómo distinguir «aquí se paró» de
   * «aquí dejó de haber cortes» —que es justo el error silencioso que este producto no admite—.
   *
   * El análisis vuelve por su camino normal con `shots_cancelled`, así que el panel dice por qué no
   * hay cortes en vez de quedarse igual que antes de pulsar.
   */
  function cancelShotDetection(): void {
    void window.sincro?.cancelShots({ sessionId: document.sessionId });
  }

  /**
   * El aviso de avance sólo se escucha mientras dura el análisis.
   *
   * Vive en un efecto y no dentro de `runShotDetection` para que cerrar el estudio a media detección
   * lo desenganche: la promesa sigue viva en el proceso principal y su `finally` llegaría a un
   * componente que ya no está.
   *
   * La fracción llega a trompicones —FFmpeg vacía su salida a bloques— y sobre material con pocos
   * cortes puede no llegar ninguna hasta el final. Por eso al lado hay un pulso que dice que se está
   * trabajando: una barra quieta en cero miente menos que una animada a mano, pero sola parece que
   * el programa se colgó.
   */
  useEffect(() => {
    if (!detectingShots) return undefined;
    const stopListening = window.sincro?.onShotProgress((progress) => {
      if (progress.sessionId === document.sessionId) setShotProgress(progress.fraction);
    });
    return () => stopListening?.();
  }, [detectingShots, document.sessionId]);

  /**
   * Al desmontarse el estudio se cancela el análisis que siguiera vivo.
   *
   * Sin esto, cerrar la revisión —o reconformar, que remonta el componente porque cambia el medio—
   * dejaba a FFmpeg decodificando la película entera durante minutos, sin ningún control en pantalla
   * para pararlo: el único botón de cancelar se había ido con el componente. La interfaz promete en
   * los nueve idiomas que se puede cancelar cuando quieras, y esto es lo que hace que sea verdad.
   *
   * Va en un efecto propio con dependencias vacías, y el estado vive en una referencia, porque un
   * efecto que dependiera de `detectingShots` cancelaría también al terminar bien: su limpieza corre
   * en cada cambio, no sólo al desmontar.
   */
  const shotRunRef = useRef<{ detecting: boolean; sessionId: string }>({
    detecting: false,
    sessionId: document.sessionId
  });
  shotRunRef.current = { detecting: detectingShots, sessionId: document.sessionId };
  useEffect(() => () => {
    const { detecting, sessionId } = shotRunRef.current;
    if (detecting) void window.sincro?.cancelShots({ sessionId });
  }, []);

  /**
   * Recomponer ya no borra nada, así que ya no pregunta.
   *
   * La pregunta existía porque recomponer volvía a componer desde las palabras y se llevaba por
   * delante el texto reescrito a mano. Ahora los cues editados viajan en la petición y salen
   * intactos: lo único que cambia son los que nadie tocó. Ver D-088.
   */
  async function recompose(): Promise<void> {
    setBusy("recompose");
    setMessage("");
    try {
      const recomposed = await onRecompose(cues, charactersPerLine, maxLines, minGapMs);
      undoRef.current = [...undoRef.current.slice(-99), cloneCues(cues)];
      redoRef.current = [];
      setCues(cloneCues(recomposed.cues));
      setRevision((value) => value + 1);
      setSavedResult(null);
    } catch (caught) {
      setMessage(localizedErrorMessage(caught, language));
    } finally {
      setBusy(null);
    }
  }

  // El resumen aparece al final de una columna que ya viene llena, así que sin esto nace fuera de
  // la parte visible: el usuario reconformaría y no vería que hay subtítulos esperando su criterio.
  useEffect(() => {
    if (conform) conformSummaryRef.current?.scrollIntoView({ block: "nearest" });
  }, [conform]);

  async function pickRevisedCut(): Promise<void> {
    setConformError("");
    try {
      const inspection = await onPickRevisedCut();
      if (!inspection) return;
      setRevisedCut(inspection);
      // Se propone la misma pista sobre la que se transcribió; si el corte nuevo no la tiene,
      // se cae a la primera en vez de dejar seleccionada una que no existe.
      const tracks = inspection.audioTracks.map((track) => track.audioOrdinal);
      setConformTrack(tracks.includes(document.trackOrdinal) ? document.trackOrdinal : (tracks[0] ?? 0));
    } catch (caught) {
      setConformError(localizedErrorMessage(caught, language));
    }
  }

  async function runConform(): Promise<void> {
    if (!revisedCut) return;
    setBusy("conform");
    setConformError("");
    setConformProgress({ stage: "extrayendo-anterior", fraction: 0 });
    const stopListening = window.sincro?.onConformProgress(setConformProgress);
    try {
      await onConform(revisedCut.path, conformTrack, cues, charactersPerLine, maxLines, minGapMs);
      // No se cierra el panel ni se limpia nada más: el estudio se remonta con el corte nuevo y el
      // resumen llega por la prop `conform`, que sobrevive a ese remontaje.
      setConformOpen(false);
    } catch (caught) {
      setConformError(localizedErrorMessage(caught, language));
    } finally {
      stopListening?.();
      setConformProgress(null);
      setBusy(null);
    }
  }

  async function save(formats: DesktopStudioSaveFormat[]): Promise<void> {
    saveMenuRef.current?.removeAttribute("open");
    setBusy("save");
    setMessage("");
    try {
      const saved = await onSave(cues, charactersPerLine, maxLines, minGapMs, formats);
      setSavedResult(saved);
      setVersions(saved.versions);
      setProjectSaved(saved.projectPath !== null);
      setMessage(`${copy.saved} · ${saved.warningCount} ${counted(language, saved.warningCount, copy.issues)}`);
    } catch (caught) {
      setMessage(localizedErrorMessage(caught, language));
    } finally {
      setBusy(null);
    }
  }

  /**
   * Guarda el trabajo manual solo, un par de segundos después de la última edición.
   *
   * El retardo es lo que lo hace viable: sin él se escribiría el archivo en cada pulsación.
   *
   * Exportar sigue siendo una decisión del usuario. No perder lo hecho al cerrar no lo es.
   */
  useEffect(() => {
    // Abrir la revisión y no tocar nada no escribe nada: mientras `cues` siga siendo el array con el
    // que nació el estudio, no hay ninguna decisión del usuario que guardar.
    if (cues === untouchedCuesRef.current) return undefined;
    const timer = window.setTimeout(() => {
      void onPersist(cues, charactersPerLine, maxLines, minGapMs)
        .then((path) => setProjectSaved(path !== null))
        .catch(() => setProjectSaved(false));
    }, 2_000);
    return () => window.clearTimeout(timer);
  }, [charactersPerLine, cues, maxLines, minGapMs, onPersist]);

  useEffect(() => {
    if (document.transcriptChanged) {
      setMessage(copy.projectTranscriptChanged);
      return;
    }
    if (document.restoredEdits > 0) {
      setMessage(`${document.restoredEdits} ${counted(language, document.restoredEdits, copy.projectRestored)}`);
    }
  }, [copy, document.restoredEdits, document.transcriptChanged]);

  async function restoreVersion(savedAt: string): Promise<void> {
    setBusy("recompose");
    setMessage("");
    try {
      const restored = await onRestoreVersion(savedAt);
      undoRef.current = [...undoRef.current.slice(-99), cloneCues(cues)];
      redoRef.current = [];
      setCues(cloneCues(restored.cues));
      setCharactersPerLine(restored.charactersPerLine);
      setMaxLines(restored.maxLines);
      setMinGapMs(restored.minGapMs);
      setRevision((value) => value + 1);
      setSavedResult(null);
      setVersionsOpen(false);
    } catch (caught) {
      setMessage(localizedErrorMessage(caught, language));
    } finally {
      setBusy(null);
    }
  }

  useEffect(() => {
    const player = playerRef.current;
    if (!player) return;
    const onTime = () => {
      if (scrubbingRef.current) return;
      const relative = player.currentTime * 1_000 - document.sourceStartMs;
      if (relative >= document.durationMs) {
        player.pause();
        setPlaying(false);
        setCurrentMs(document.durationMs);
      } else {
        setCurrentMs(Math.max(0, relative));
      }
    };
    const onPlay = () => {
      setPlaying(true);
      consumeDirectPlayerInteraction("play");
    };
    const onPause = () => {
      setPlaying(false);
      consumeDirectPlayerInteraction("pause");
    };
    const onLoaded = () => {
      const target = pendingSeekRef.current ?? 0;
      player.currentTime = Math.min(
        absoluteStudioMediaSeconds(target, document.sourceStartMs, document.durationMs),
        Number.isFinite(player.duration) ? Math.max(0, player.duration - 0.001) : Number.POSITIVE_INFINITY
      );
      pendingSeekRef.current = null;
    };
    player.addEventListener("timeupdate", onTime);
    player.addEventListener("play", onPlay);
    player.addEventListener("pause", onPause);
    player.addEventListener("loadedmetadata", onLoaded);
    return () => {
      player.removeEventListener("timeupdate", onTime);
      player.removeEventListener("play", onPlay);
      player.removeEventListener("pause", onPause);
      player.removeEventListener("loadedmetadata", onLoaded);
    };
  }, [document.durationMs, document.sourceStartMs]);

  useEffect(() => () => {
    if (interactionTimeoutRef.current !== null) window.clearTimeout(interactionTimeoutRef.current);
    if (feedbackTimeoutRef.current !== null) window.clearTimeout(feedbackTimeoutRef.current);
  }, []);

  useLayoutEffect(() => {
    const anchor = timelineZoomAnchorRef.current;
    const scroller = timelineScrollRef.current;
    if (!anchor || !scroller) return;
    scroller.scrollLeft = studioScrollForZoomAnchor(
      anchor.ratio,
      anchor.pointerOffset,
      scroller.scrollWidth,
      scroller.clientWidth
    );
    timelineZoomAnchorRef.current = null;
  }, [timelineZoom]);

  useEffect(() => {
    const unsubscribe = window.sincro?.onWindowFullscreenChange((enabled) => setFullscreen(enabled));
    return () => {
      unsubscribe?.();
      void window.sincro?.setWindowFullscreen(false);
    };
  }, []);

  useEffect(() => {
    const container = cuesContainerRef.current;
    const cue = activeCueIndex >= 0 ? cueElementsRef.current.get(activeCueIndex) : null;
    if (!container || !cue) return;
    const containerBounds = container.getBoundingClientRect();
    const cueBounds = cue.getBoundingClientRect();
    if (cueBounds.top < containerBounds.top) {
      container.scrollTop -= containerBounds.top - cueBounds.top;
    } else if (cueBounds.bottom > containerBounds.bottom) {
      container.scrollTop += cueBounds.bottom - containerBounds.bottom;
    }
  }, [activeCueIndex]);

  useEffect(() => {
    if (!playing) return;
    if (window.performance.now() < timelineManualUntilRef.current) return;
    const scroller = timelineScrollRef.current;
    if (!scroller) return;
    const playhead = currentMs / document.durationMs * scroller.scrollWidth;
    const safeLeft = scroller.scrollLeft + 44;
    const safeRight = scroller.scrollLeft + scroller.clientWidth - 44;
    if (playhead < safeLeft || playhead > safeRight) {
      scroller.scrollLeft = Math.max(0, playhead - scroller.clientWidth * .34);
    }
  }, [currentMs, document.durationMs, playing, timelineZoom]);

  useEffect(() => {
    const body = window.document.body;
    const root = window.document.documentElement;
    const previousBodyOverflow = body.style.overflow;
    const previousRootOverflow = root.style.overflow;
    body.style.overflow = "hidden";
    root.style.overflow = "hidden";
    return () => {
      body.style.overflow = previousBodyOverflow;
      root.style.overflow = previousRootOverflow;
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const editing = target?.tagName === "INPUT" || target?.tagName === "TEXTAREA" || target?.tagName === "SELECT";
      if (event.code === "Space" && !editing) {
        event.preventDefault();
        const player = playerRef.current;
        markDirectPlayerInteraction();
        if (player?.paused) void player.play();
        else player?.pause();
      }
      if (event.key === "Escape" && !editing && fullscreen) {
        event.preventDefault();
        void toggleFullscreen();
      } else if (event.key === "Escape" && !editing && qcReportOpen) {
        setQcReportOpen(false);
      } else if (event.key === "Escape" && !editing && helpOpen) {
        setHelpOpen(false);
      } else if (event.key === "Escape" && !editing && openWarningCueId !== null) {
        setOpenWarningCueId(null);
      } else if (event.key === "Escape" && !editing && busy === null) {
        onClose();
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLocaleLowerCase() === "z" && !editing) {
        event.preventDefault();
        if (event.shiftKey) redo();
        else undo();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });

  return <div className="studio-shell" role="dialog" aria-modal="true" aria-labelledby="studio-title">
    <header className="studio-topbar">
      <div><span className="eyebrow">{copy.review}</span><h1 id="studio-title">{copy.title}</h1><p>{filename}</p></div>
      <div className="studio-history">
        <button type="button" onClick={undo} disabled={undoRef.current.length === 0 || busy !== null}><Icon name="undo"/> {copy.undo}</button>
        <button type="button" onClick={redo} disabled={redoRef.current.length === 0 || busy !== null}><Icon name="redo"/> {copy.redo}</button>
        <button type="button" className="studio-close" onClick={onClose} aria-label={copy.close}><Icon name="x"/></button>
      </div>
    </header>

    <div className="studio-workspace">
      <section className="studio-monitor">
        <div
          className={`studio-player ${fullscreen ? "fullscreen" : ""}`}
          ref={playerFrameRef}
          onClick={togglePlayerPlayback}
          role="button"
          tabIndex={0}
          aria-label={copy.playPause}
          onKeyDown={(event) => {
            if (event.key === "Enter") togglePlayerPlayback();
          }}
        >
          <video
            ref={playerRef}
            src={document.mediaUrl}
            preload="metadata"
            playsInline
          />
          {fullscreen && <button
            type="button"
            className="studio-fullscreen-exit"
            title={copy.fullscreen}
            aria-label={copy.fullscreen}
            onClick={(event) => {
              event.stopPropagation();
              void toggleFullscreen();
            }}
          ><Icon name="fullscreenExit"/></button>}
          {playerFeedback && <div
            className={`studio-player-feedback ${playerFeedback.kind}`}
            key={playerFeedback.id}
            role="status"
            aria-label={playerFeedback.kind === "play" ? copy.playingFeedback : copy.pausedFeedback}
          ><span><Icon name={playerFeedback.kind}/></span></div>}
          <div className="studio-caption-preview">{activeCueIndex >= 0 && cues[activeCueIndex]?.text}</div>
        </div>
        <div
          className="studio-progress"
          role="slider"
          tabIndex={0}
          aria-label={copy.playPause}
          aria-valuemin={0}
          aria-valuemax={document.durationMs}
          aria-valuenow={Math.round(currentMs)}
          onPointerDown={beginScrub}
          onPointerMove={moveScrub}
          onPointerUp={finishScrub}
          onPointerCancel={cancelScrub}
          onKeyDown={timelineKeyDown}
        >
          <strong>{formatStudioTime(currentMs)}</strong>
          <span className="studio-progress-track"><i style={{ width: `${currentMs / document.durationMs * 100}%` }}/><b style={{ left: `${currentMs / document.durationMs * 100}%` }}/></span>
          <strong>{formatStudioTime(document.durationMs)}</strong>
        </div>
      </section>

      <aside className="studio-tools">
        <div className="studio-tools-scroll">
          <div className="studio-player-controls">
            <button type="button" onClick={togglePlayerPlayback} title={copy.playPause} aria-label={copy.playPause}><Icon name={playing ? "pause" : "play"}/></button>
            <button type="button" onClick={toggleMuted} title={muted ? copy.unmute : copy.mute} aria-label={muted ? copy.unmute : copy.mute}><Icon name={muted ? "volumeOff" : "volume"}/></button>
            <button type="button" onClick={() => { void toggleFullscreen(); }} title={copy.fullscreen} aria-label={copy.fullscreen}><Icon name="fullscreen"/></button>
            <button
              type="button"
              className={`studio-snap-button ${magneticSnap ? "active" : ""}`}
              onClick={toggleMagneticSnap}
              title={copy.magneticSnap}
              data-tooltip={copy.magneticSnap}
              aria-label={copy.magneticSnap}
              aria-pressed={magneticSnap}
            ><Icon name="magnet"/></button>
            <div className={`studio-help ${helpOpen ? "open" : ""}`}>
              <button type="button" onClick={() => setHelpOpen((current) => !current)} aria-label={copy.editorHelp} aria-expanded={helpOpen}><Icon name="help"/></button>
              <div className="studio-help-popover" role="dialog" aria-label={copy.editorHelpTitle}>
                <strong>{copy.editorHelpTitle}</strong>
                <p>{copy.editorHelpBody}</p>
              </div>
            </div>
          </div>
          <div className="studio-search">
            <label><Icon name="search"/><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder={copy.searchPlaceholder}/><span>{matchCount}</span></label>
            <label><input value={replacement} onChange={(event) => setReplacement(event.target.value)} placeholder={copy.replacePlaceholder}/><button type="button" onClick={replaceAll} disabled={!search || busy !== null}>{copy.replaceAll}</button></label>
          </div>
          <div className="studio-layout-tools">
            <label><span>{copy.characters}</span><input type="number" min="1" max="80" value={charactersPerLine} onChange={(event) => setCharactersPerLine(Math.max(1, Math.min(80, Number(event.target.value) || 1)))}/></label>
            <label><span>{copy.lines}</span><select value={maxLines} onChange={(event) => setMaxLines(Number(event.target.value))}>{[1, 2, 3, 4].map((value) => <option value={value} key={value}>{value}</option>)}</select></label>
            <label><span>{copy.minGap}</span><input type="number" min={MIN_GAP_RANGE_MS.minimum} max={MIN_GAP_RANGE_MS.maximum} value={minGapMs} onChange={(event) => setMinGapMs(clampStudioMinGap(event.target.value, document.minGapMs))}/></label>
            <button type="button" onClick={() => { void recompose(); }} disabled={busy !== null}><Icon name="spark"/> {copy.recompose}</button>
          </div>
          <div className="studio-project">
            <div className="studio-project-state">
              {/* El estado del guardado automático. `null` es «todavía no ha hecho falta». */}
              <span className={projectSaved === false ? "studio-project-failed" : ""}>
                {projectSaved === false
                  ? copy.projectSaveFailed
                  : projectSaved === true ? copy.projectSaved : copy.projectIdle}
              </span>
              {versions.length > 0 ? (
                <button type="button" onClick={() => setVersionsOpen((current) => !current)} aria-expanded={versionsOpen}>
                  <Icon name="history"/> {copy.projectVersions}: {versions.length}
                </button>
              ) : null}
            </div>
            {versionsOpen ? (
              <ol className="studio-project-versions">
                {[...versions].reverse().map((version) => (
                  <li key={version.savedAt}>
                    <span>
                      <strong>{versionLabel(version.savedAt, language)}</strong>
                      <small>
                        {copy.projectCueCount}: {version.cueCount} · {copy.projectEditCount}: {version.editCount} · {version.charactersPerLine}/{version.maxLines}
                      </small>
                    </span>
                    <button
                      type="button"
                      onClick={() => { void restoreVersion(version.savedAt); }}
                      disabled={busy !== null}
                    >{copy.projectRestore}</button>
                  </li>
                ))}
              </ol>
            ) : null}
          </div>
          <div className="studio-shift">
            <label><span>{copy.shiftMs}</span><input type="number" step="10" value={shiftMs} onChange={(event) => setShiftMs(Number(event.target.value) || 0)}/></label>
            <button type="button" onClick={applyShift} disabled={shiftMs === 0 || busy !== null}>{copy.applyShift}</button>
          </div>
          {/* Los cortes de plano (P1-15). Van pegados al desplazamiento porque las dos cosas mueven
              tiempos, y encima del reconformado porque se deciden antes: el imán se usa mientras se
              arrastra un cue, no después. El mismo botón detecta y cancela, en la misma posición y
              con el mismo elemento, para que quien llegó con el teclado no pierda el foco al
              arrancar el análisis. */}
          <div className="studio-shots">
            {detectingShots
              ? <button type="button" className="studio-shots-action" onClick={cancelShotDetection}>
                <Icon name="stop"/> {shotsCopy.cancelDetection}
              </button>
              : <button
                type="button"
                className="studio-shots-action"
                onClick={() => { void runShotDetection(); }}
                disabled={!window.sincro || busy !== null}
              ><Icon name="spark"/> {shotsCopy.detectShots}</button>}
            {detectingShots ? <div className="studio-shots-progress" role="status">
              <span className="pulse"/>
              <strong>{shotsCopy.detecting}</strong>
              <i style={{ width: `${Math.round(shotProgress * 100)}%` }}/>
            </div> : null}
            {/* Lo que cuesta pulsar, dicho antes de pulsar: después ya no sirve de nada. */}
            {!detectingShots && shotResult === null
              ? <p className="studio-shots-cost">{shotsCopy.detectionCost}</p>
              : null}
            {!detectingShots && shotResult !== null ? <p
              className={`studio-shots-outcome ${shotResult.failure === "shots_analysis_failed" ? "error" : ""}`}
              role="status"
            >{shotSummary(shotResult, language)}</p> : null}
            {/* Que el video no se volvió a leer explica por qué esta vez fue instantáneo. */}
            {!detectingShots && shotResult?.cached === true && shots.length > 0
              ? <p className="studio-shots-note">{shotsCopy.fromCache}</p>
              : null}
            {shots.length > 0 ? <div className="studio-shots-snap">
              <button
                type="button"
                className={`studio-shots-magnet ${shotSnap ? "active" : ""}`}
                onClick={toggleShotSnap}
                aria-pressed={shotSnap}
              ><Icon name="magnet"/> {shotsCopy.snapToShots}</button>
              <label className="studio-shots-tolerance">
                <span>{shotsCopy.snapTolerance}</span>
                <input
                  type="number"
                  min={SHOT_SNAP_FRAME_RANGE.minimum}
                  max={SHOT_SNAP_FRAME_RANGE.maximum}
                  step="1"
                  value={shotSnapFrames}
                  onChange={(event) => setShotSnapFrames(clampShotSnapFrames(event.target.value))}
                />
                <b>{counted(language, shotSnapFrames, shotsCopy.toleranceFrames)}</b>
              </label>
              <small>{shotsCopy.toleranceHelp}</small>
              {/* Una tolerancia que en un material a 24 fps mide otra cosa de la que dice es peor
                  que no tenerla, así que cuando se asume la cadencia se dice. */}
              {!isUsableFrameRate(shotFrameRate) ? <small>{shotsCopy.assumedFrameRate}</small> : null}
            </div> : null}
          </div>
          <div className="studio-conform-launch">
            <button
              type="button"
              onClick={() => { setConformOpen(true); setConformError(""); }}
              disabled={busy !== null || cues.length === 0}
              data-tooltip={copy.conformExplanation}
            ><Icon name="merge"/> {copy.conform}</button>
          </div>
          <div className="studio-health">
            <span><strong>{cues.length}</strong> {counted(language, cues.length, copy.cues)}</span>
            <span><strong>{warningCount}</strong> {counted(language, warningCount, copy.issues)}</span>
            <span><strong>{manualCount}</strong> {counted(language, manualCount, copy.manualEdits)}</span>
          </div>
          <QcReportPanel
            language={language}
            profiles={qcProfiles}
            selectedProfileId={qcSelectedProfileId}
            cues={cues}
            mediaDurationMs={document.durationMs}
            frameRate={frameRate}
            documentName={filename}
            desktopAvailable={Boolean(window.sincro)}
            open={qcReportOpen}
            onOpenChange={setQcReportOpen}
            onSelectProfile={onSelectQcProfile}
            onEvaluate={onEvaluateQc}
            onExport={onExportQcReport}
            onSeekCue={(cueId) => {
              const target = cues.find((cue) => cue.id === cueId);
              if (target) seek(target.startMs);
            }}
          />

        {conform && <section className="studio-conform-summary" ref={conformSummaryRef} aria-label={copy.conformResultTitle}>
          <header>
            <div>
              <strong>{copy.conformResultTitle}</strong>
              <span>{copy.conformCoverage.replace("{percent}", String(Math.round(conform.targetCoverage * 100)))} · {counted(language, conform.cues.length, copy.conformMoved).replace("{count}", String(conform.cues.length))} · {counted(language, conform.runs, copy.conformRegions).replace("{count}", String(conform.runs))}</span>
            </div>
            <button type="button" onClick={onDismissConform} aria-label={copy.conformDismiss}><Icon name="x"/></button>
          </header>
          {conform.orphans.length === 0
            ? <p className="success">{copy.conformNoOrphans}</p>
            : <>
              <p>{counted(language, conform.orphans.length, copy.conformOrphansHeading)
                .replace("{count}", String(conform.orphans.length))}</p>
              <ul>
                {conform.orphans.map((orphan) => <li key={`${orphan.startMs}-${orphan.text.slice(0, 24)}`}>
                  <b>{formatStudioTime(orphan.startMs)}</b>
                  <span>{orphan.text}</span>
                  <small>{copy.conformOrphanReasons[orphan.reason]}</small>
                </li>)}
              </ul>
            </>}
        </section>}
        </div>
      </aside>

      <section className="studio-timeline-panel" aria-label={copy.timeline}>
        <div className="studio-timeline-heading">
          <span>{copy.timeline}</span>
          <b>{copy.zoomLevel} {timelineZoom.toFixed(1)}×</b>
        </div>
        <div className="studio-timeline-scroll" ref={timelineScrollRef} onWheel={timelineWheel}>
          <div
            className="studio-timeline-canvas"
            ref={timelineCanvasRef}
            style={{ width: `${timelineZoom * 100}%` }}
            role="slider"
            tabIndex={0}
            aria-label={copy.timeline}
            aria-valuemin={0}
            aria-valuemax={document.durationMs}
            aria-valuenow={Math.round(currentMs)}
            onPointerDown={(event) => {
              if ((event.target as Element).closest(".studio-timeline-cue")) return;
              beginScrub(event);
            }}
            onPointerMove={moveScrub}
            onPointerUp={finishScrub}
            onPointerCancel={cancelScrub}
            onKeyDown={timelineKeyDown}
          >
            {document.waveformDataUrl
              ? <img src={document.waveformDataUrl} alt="" draggable={false}/>
              : <p>{copy.waveformUnavailable}</p>}
            {/* Los cortes, sobre la forma de onda y por encima de ella, pero terminados justo antes
                de la banda de los cues: una marca encima de un bloque de cue taparía el texto del
                subtítulo, que es lo que hay que leer mientras se arrastra. Cuántos hay se dice con
                palabras en la columna de herramientas, así que aquí no aportan nada al lector de
                pantalla. */}
            {shots.length > 0
              ? <div className="studio-shot-marks" aria-hidden="true">{shotMarks}</div>
              : null}
            <div className="studio-timeline-cues">
              {cues.map((cue, index) => <div
                className={`studio-timeline-cue ${index === activeCueIndex ? "active" : ""} ${cue.manuallyEdited ? "edited" : ""}`}
                style={{
                  left: `${cue.startMs / document.durationMs * 100}%`,
                  width: `${Math.max(0.08, (cue.endMs - cue.startMs) / document.durationMs * 100)}%`
                }}
                key={`${revision}-${cue.id}`}
                title={`${cue.id}. ${cue.text}`}
                onPointerDown={(event) => beginTimelineCueEdit(event, index, "move")}
                onPointerMove={moveTimelineCueEdit}
                onPointerUp={finishTimelineCueEdit}
                onPointerCancel={cancelTimelineCueEdit}
              >
                <i
                  className="start"
                  onPointerDown={(event) => beginTimelineCueEdit(event, index, "start")}
                />
                <span>{cue.text}</span>
                <i
                  className="end"
                  onPointerDown={(event) => beginTimelineCueEdit(event, index, "end")}
                />
              </div>)}
            </div>
            <span className="studio-playhead" style={{ left: `${currentMs / document.durationMs * 100}%` }}/>
          </div>
        </div>
      </section>

      <section className="studio-cues" aria-label={copy.cues.other} ref={cuesContainerRef}>
        {cues.map((cue, index) => {
          const warnings = cueWarnings[index] ?? [];
          // La severidad entra en el texto del botón porque quien navega con lector de pantalla no
          // ve el icono, y es la misma palabra que el reporte —«Incumplimiento», «Consejo»—: se
          // compone aquí con la que acaba de decidir el perfil, no viene escrita en la traducción.
          const warningTitle = warnings
            .map((warning) =>
              `${warning.title} (${studioSeverityLabel(language, warning.severity)}): ${warning.measurement} ${warning.recommendation}`)
            .join("\n");
          const warningOpen = openWarningCueId === cue.id;
          const advisoryOnly = warnings.every((warning) => warning.severity === "advisory");
          return <article
          className={`${index === activeCueIndex ? "active" : ""} ${matchingCue(cue, search) ? "match" : ""}`}
          key={`${cue.id}-${index}`}
          ref={(element) => {
            if (element) cueElementsRef.current.set(index, element);
            else cueElementsRef.current.delete(index);
          }}
          onPointerDown={(event) => {
            if (event.button !== 0) return;
            const target = event.target as Element;
            if (target.closest(".studio-cue-actions")) return;
            seek(cue.startMs);
          }}
        >
          <span className="studio-cue-number">{cue.id}</span>
          <div className="studio-cue-editor" onClick={(event) => event.stopPropagation()}>
            <div className="studio-cue-times">
              <label><span>IN</span><input type="number" min="0" step=".001" value={(cue.startMs / 1_000).toFixed(3)} onChange={(event) => updateTime(index, "startMs", Number(event.target.value))}/></label>
              <label><span>OUT</span><input type="number" min="0" step=".001" value={(cue.endMs / 1_000).toFixed(3)} onChange={(event) => updateTime(index, "endMs", Number(event.target.value))}/></label>
              <small>{formatStudioTime(cue.endMs - cue.startMs)}</small>
            </div>
            <textarea value={cue.text} onChange={(event) => updateText(index, event.target.value)} rows={Math.max(2, Math.min(4, cue.lines.length))}/>
          </div>
          <div className="studio-cue-actions">
            {warnings.length > 0 && <div className={`studio-cue-warning ${warningOpen ? "open" : ""} ${advisoryOnly ? "advisory" : ""}`}>
              <button
                type="button"
                className="studio-warning-trigger"
                title={warningTitle}
                aria-label={warningTitle}
                aria-expanded={warningOpen}
                onClick={(event) => {
                  event.stopPropagation();
                  setOpenWarningCueId((current) => current === cue.id ? null : cue.id);
                }}
              ><Icon name={advisoryOnly ? "clock" : "warning"}/></button>
              <div className="studio-warning-popover" role="tooltip">
                <strong>{STUDIO_WARNING_COPY[language].heading}</strong>
                {/* La clave lleva el orden porque un cue con dos líneas largas produce dos veces el
                    mismo código, igual que en el reporte: es una incidencia por línea. */}
                {warnings.map((warning, position) => <div key={`${warning.code}-${position}`}>
                  <b>{warning.title}</b>
                  {/* Severidad con icono y palabra, nunca sólo con el color, y salida del perfil. */}
                  <i className={`studio-qc-severity ${warning.severity}`}>
                    <Icon name={warning.severity === "blocking" ? "warning" : "clock"}/>
                    {studioSeverityLabel(language, warning.severity)}
                  </i>
                  <span>{warning.measurement}</span>
                  <small>{warning.recommendation}</small>
                </div>)}
              </div>
            </div>}
            <button type="button" onClick={(event) => { event.stopPropagation(); toggleCuePlayback(index); }} aria-label={copy.replay} title={copy.replay}><Icon name={playing && index === activeCueIndex ? "pause" : "play"}/></button>
            <button type="button" onClick={(event) => { event.stopPropagation(); splitCue(index); }} aria-label={copy.split} title={copy.split}><Icon name="split"/></button>
            <button type="button" onClick={(event) => { event.stopPropagation(); mergePrevious(index); }} disabled={index === 0} aria-label={copy.mergePrevious} title={copy.mergePrevious}><Icon name="merge"/></button>
          </div>
        </article>;
        })}
      </section>
    </div>

    <footer className="studio-footer">
      <div>{message && <span className={message === copy.projectTranscriptChanged ? "warning" : savedResult ? "success" : "error"}>{message}</span>}{savedResult && <button type="button" onClick={onOpenFolder}><Icon name="folder"/> {(savedResult.srtPath ?? savedResult.textPath ?? savedResult.vttPath ?? savedResult.jsonPath ?? savedResult.qaPath).split(/[\\/]/u).at(-1)}</button>}</div>
      <details className="studio-save-menu" ref={saveMenuRef}>
        <summary className={busy !== null || cues.length === 0 ? "disabled" : ""}><Icon name="save"/> {busy === "save" ? copy.saving : copy.save}</summary>
        <div>
          <button type="button" onClick={() => { void save(["srt"]); }} disabled={busy !== null || cues.length === 0}>{copy.saveSrt}</button>
          <button type="button" onClick={() => { void save(["text"]); }} disabled={busy !== null || cues.length === 0}>{copy.saveText}</button>
          <button type="button" onClick={() => { void save(["srt", "text"]); }} disabled={busy !== null || cues.length === 0}>{copy.saveBoth}</button>
          <button type="button" onClick={() => { void save(["vtt"]); }} disabled={busy !== null || cues.length === 0}>{copy.saveVtt}</button>
          <button type="button" onClick={() => { void save(["json"]); }} disabled={busy !== null || cues.length === 0}>{copy.saveJson}</button>
          <button type="button" onClick={() => { void save(["srt", "text", "vtt", "json"]); }} disabled={busy !== null || cues.length === 0}>{copy.saveAll}</button>
        </div>
      </details>
    </footer>

    {conformOpen && <div className="studio-modal-backdrop">
      <section className="studio-conform-modal" ref={conformRef} role="dialog" aria-modal="true" aria-labelledby="studio-conform-title">
        <header>
          <span className="eyebrow">{copy.conform}</span>
          <h2 id="studio-conform-title">{copy.conformTitle}</h2>
          <p>{copy.conformExplanation}</p>
        </header>

        <div className="studio-conform-pick">
          <button type="button" onClick={() => { void pickRevisedCut(); }} disabled={busy !== null}>
            <Icon name="folder"/> {revisedCut ? copy.conformChangeFile : copy.conformPickFile}
          </button>
          {revisedCut && <div className="studio-conform-file">
            <strong>{revisedCut.filename}</strong>
            <span>{formatStudioTime(revisedCut.durationMs)}</span>
          </div>}
        </div>

        {revisedCut && revisedCut.audioTracks.length > 1 && <label className="studio-conform-track">
          <span>{copy.conformTrack}</span>
          <select
            value={conformTrack}
            onChange={(event) => setConformTrack(Number(event.target.value))}
            disabled={busy !== null}
          >
            {revisedCut.audioTracks.map((track) => <option key={track.audioOrdinal} value={track.audioOrdinal}>
              {track.audioOrdinal + 1} · {track.title || track.language || track.codec}
            </option>)}
          </select>
        </label>}

        {conformProgress && <div className="studio-conform-progress" role="status">
          <span className="pulse"/>
          <strong>{copy.conformStages[conformProgress.stage]}</strong>
          <i style={{ width: `${Math.round(conformProgress.fraction * 100)}%` }}/>
        </div>}

        {conformError && <p className="error">{conformError}</p>}

        <footer>
          <button type="button" onClick={() => setConformOpen(false)} disabled={busy === "conform"}>{copy.conformCancel}</button>
          <button
            type="button"
            className="primary-button"
            onClick={() => { void runConform(); }}
            disabled={!revisedCut || busy !== null || cues.length === 0}
          ><Icon name="spark"/> {busy === "conform" ? copy.conformRunning : copy.conformRun}</button>
        </footer>
      </section>
    </div>}

  </div>;
}
