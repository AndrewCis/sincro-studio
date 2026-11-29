import type {
  LocalTranslationProfile,
  TranslationLanguage
} from "../../../packages/translation-core/src/index.js";
import type {
  MinGapMode,
  QcFrameRate,
  QcProfile,
  QcReport
} from "../../../packages/subtitle-core/src/index.js";
import type { TranscriptionPrecision } from "../../../packages/provider-contracts/src/index.js";
import type { GlossaryEntry } from "../../../packages/subtitle-core/src/glossary.js";
import type {
  LocalEngineLauncher,
  LocalEngineMemoryReport
} from "../../../packages/providers/src/local.js";
import type { TranslationOutcome } from "./translation-targets.js";

export type { LocalEngineLauncher, LocalEngineMemoryReport, TranscriptionPrecision };

/**
 * Lo que salió de cada idioma viaja en el contrato, pero se declara en `translation-targets.ts`.
 *
 * Se reexporta aquí para que quien dibuje el resultado lo importe del mismo sitio que el resto del
 * contrato, y la dependencia va **en un solo sentido**: este archivo conoce el tipo, y el que lo
 * declara —junto a la única función que normaliza las dos formas— no conoce a éste. Si la flecha
 * fuera en los dos sentidos, la compatibilidad de la cola dependería de un ciclo de importaciones.
 */
export type { TranslationOutcome };

export type DesktopStage =
  | "analyzing"
  | "preparing"
  | "vad"
  | "transcribing"
  | "aligning"
  | "composing"
  | "translating"
  | "verifying"
  | "exporting"
  | "complete";

export interface DesktopAudioTrack {
  audioOrdinal: number;
  codec: string;
  channels: number | null;
  channelLayout: string;
  sampleRate: number | null;
  language: string;
  title: string;
  isDefault: boolean;
}

export interface DesktopMediaInspection {
  path: string;
  filename: string;
  sizeBytes: number;
  durationMs: number;
  formatName: string;
  audioTracks: DesktopAudioTrack[];
  sourceType: "file" | "url" | "recording";
  sourceUrl: string | null;
  /**
   * Cadencia del medio en fotogramas por segundo, o null cuando no la hay.
   *
   * Llega al renderer como un solo número —la fracción exacta se queda en media-core— porque la
   * interfaz sólo tiene que enseñarla y derivar de ella. Null significa «sólo audio o contenedor sin
   * cadencia», que no es un error, y obliga a la interfaz a decir que no la conoce. Un elemento de
   * la cola guardado antes de este cambio tampoco la trae y se lee como null.
   */
  frameRate: number | null;
}

export interface DesktopRecordingSession {
  id: string;
  mimeType: string;
}

export type OutputFormat = "srt" | "text" | "both";
export type ExportDestination = "sincro-folder" | "source-folder";

export interface ExportSettings {
  destination: ExportDestination;
  /** Standalone SRT file. Omitted by legacy clients and inferred from outputFormat. */
  exportSrt?: boolean;
  /** Plain TXT transcript. Omitted by legacy clients and inferred from outputFormat. */
  exportText?: boolean;
  embedSubtitles: boolean;
  /**
   * Formatos de entrega profesionales (P1-16). Ausente es «no», y ésa es la razón de que sean
   * opcionales uno a uno en vez de una lista: un trabajo encolado antes de que existieran no los pide,
   * y al reanudarlo tiene que entregar exactamente lo que entregaba.
   */
  exportTtml?: boolean;
  /** El perfil de Apple. Exige cadencia; ver `deliveryFrameRate`. */
  exportItt?: boolean;
  /** EBU-STL. Exige cadencia de 25 o 30, que es lo único que admite el formato. */
  exportStl?: boolean;
  exportAss?: boolean;
  /**
   * La pista de audio elegida, copiada sin recodificar (P1-06).
   *
   * No sale de la transcripción sino del medio, así que es el único entregable que no depende de que
   * el trabajo haya salido bien. Va aquí de todos modos porque el usuario lo pide en el mismo sitio
   * que el resto y lo recibe en la misma carpeta.
   */
  exportAudio?: boolean;
  /**
   * La cadencia con la que se escriben los formatos que van por fotogramas.
   *
   * **Es la misma que resolvió la separación entre cues** (`MinGapResolution.frameRate`), y viaja con
   * la petición por el mismo motivo que la precisión: un trabajo se reanuda con la cadencia con la que
   * se encoló, no con la que el usuario tenga puesta hoy. Null significa que no se conoce ninguna, y
   * entonces el TTML sale con tiempos de reloj y el iTT y el EBU-STL **no se pueden pedir**.
   */
  deliveryFrameRate?: number | null;
}

export interface StartLocalJobRequest {
  provider: "local" | "azure";
  sourcePath: string;
  sourceUrl: string | null;
  trackOrdinal: number;
  channelIndex: number | null;
  locale: "es-EC" | "es-ES" | "es-MX" | "en-US" | "fr-FR" | "de-DE" | "it-IT" | "pt-BR" | "ja-JP" | "ko-KR" | "zh-CN";
  /** Optional source offset used by NLE plugins to start at the current playhead. */
  startSeconds?: number;
  durationSeconds: number;
  charactersPerLine: number;
  maxLines: number;
  /**
   * Separación mínima entre cues en milisegundos.
   *
   * Es opcional a propósito: los trabajos que quedaron en la cola de SQLite antes de P1-18 no la
   * llevan, y al reanudarlos deben componerse con el valor por defecto del compositor en vez de
   * fallar la validación. Ver `DEFAULT_SUBTITLE_CONFIG.minGapMs`.
   *
   * Sigue siendo la verdad de bajo nivel: los dos campos de abajo son una capa por encima que
   * decide qué milisegundos se usan, no la sustituyen.
   */
  minGapMs?: number;
  /**
   * Cómo se decide la separación. Ausente significa el comportamiento anterior a los modos:
   * mandan los milisegundos, y la cadencia del medio no se consulta. Ver `resolveMinGap`.
   */
  minGapMode?: MinGapMode;
  /** Cadencia del proyecto fijada por el usuario; sólo se usa en el modo `project-frame-rate`. */
  projectFrameRate?: number | null;
  outputFormat: OutputFormat;
  translationTarget: TranslationLanguage | null;
  /**
   * Los idiomas a los que traducir, en el orden que los pidió el usuario.
   *
   * Ausente significa «lo que diga `translationTarget`», que es lo que trae un trabajo encolado
   * antes de P1-05. Los dos campos conviven a propósito: ver `translationTargetsOf`.
   *
   * **Quien escriba la lista rellena también el singular con el primero.** No es adorno: una versión
   * anterior de la aplicación —o el plugin de un NLE que todavía no sepa de la lista— lee sólo el
   * singular, y sin él ese trabajo se reanudaría sin traducir nada en vez de traducir lo primero que
   * pidió el usuario.
   */
  translationTargets?: TranslationLanguage[];
  /** Local translation quality profile. Legacy clients omit it and use automatic selection. */
  translationProfile?: LocalTranslationProfile;
  /**
   * Con cuántos bits carga el motor local los pesos de transcripción.
   *
   * Ausente significa la de fábrica, que es la máxima: un trabajo encolado antes de que esto
   * existiera se reanuda como se encoló. No aplica a Azure, que no es un motor de este equipo.
   */
  precision?: TranscriptionPrecision;
  /**
   * Si el motor puede bajar la precisión cuando el acelerador se queda sin memoria.
   *
   * Ausente o `false` es «no»: el motor prefiere detenerse a entregar un texto hecho con menos bits
   * sin que nadie lo haya decidido. Cuando está activo, lo que se transcriba con la precisión
   * reducida queda anotado en el resultado y en el `.qa.json`.
   */
  precisionFallback?: boolean;
  /**
   * Desde dónde se lanzó el trabajo, para que el consejo ante la falta de memoria sea posible.
   *
   * Ausente es la aplicación de escritorio. Un trabajo lanzado desde un NLE no puede recibir la
   * instrucción de cerrar ese NLE: es desde donde se lanzó.
   */
  launchedFrom?: LocalEngineLauncher;
  /**
   * Glosario del proyecto aplicado a esta transcripción (P1-04).
   *
   * Viaja **dentro de la petición** y no se lee del ajuste al ejecutar, por el mismo motivo que la
   * precisión: un trabajo encolado se reanuda con el glosario con el que se encoló. Si se leyera al
   * ejecutar, cambiar un término dejaría media cola compuesta con un criterio y la otra media con
   * otro, sin que nada lo dijera.
   *
   * Ausente es «ninguno», y ninguno no cambia una sola letra (invariante 6).
   */
  glossary?: GlossaryEntry[];
  exportSettings: ExportSettings;
}

export interface DesktopJobProgress {
  jobId: string;
  stage: DesktopStage;
  fraction: number;
  detail: string;
  elapsedMs: number;
  /**
   * Los campos de abajo existen desde el rediseño de noviembre de 2026, que enseñaba bloque, tiempo
   * restante, velocidad y memoria como si el programa los supiera. No los sabía: viajaban como texto
   * dentro de `detail` o no existían. **Todos son opcionales y ausente quiere decir «no se sabe»**:
   * quien los pinta no rellena el hueco con un número, lo deja vacío (la regla de D-042).
   */
  /**
   * El trabajo por bloques de diez minutos, que sólo hace la ruta local: `index` es el bloque en
   * curso contando desde cero, `count` cuántos tiene el trabajo y `saved` cuántos tienen ya su
   * checkpoint escrito —los recuperados incluidos—. `saved` es lo que sobrevive si se cierra el
   * programa ahora, y por eso va aparte en vez de deducirse de `index`: al terminar el último bloque
   * y pasar a traducir, el bloque en curso deja de avanzar pero los guardados son todos.
   */
  block?: { index: number; count: number; saved: number };
  /**
   * Bloques que ya estaban hechos al empezar esta ejecución y se recuperaron de su checkpoint en vez
   * de volver a transcribirse (invariante 10).
   */
  recoveredBlocks?: number;
  /**
   * Tiempo restante y ritmo, medidos por `ProgressEstimator` sobre el avance reciente. Ausente hasta
   * que hay medida suficiente —veinte segundos y un 1 %— y cuando lo que proyecta no sirve.
   */
  estimate?: { remainingMs: number; speedFactor: number };
  /**
   * La memoria ocupada en la **tarjeta entera** ahora mismo —el motor y todo lo demás que la use,
   * Resolve incluido— y la que tiene (D-104). No es la del motor sola: en Windows esa no se puede
   * leer, y salía como 0 MiB. Sólo cuando la plataforma la puede medir: en memoria unificada no hay
   * cifra comparable y no se finge una. **No lleva el umbral del motor a propósito**: ese número es un
   * requisito de memoria libre antes de arrancar, no un tope de uso, y pintarlo sobre esta barra
   * mezclaría las dos cosas que la invariante 14 dice que no se confundan.
   */
  memory?: { usedMiB: number; totalMiB: number | null };
}

/**
 * Lo que sobrevive de un trabajo local en pausa: cuántos bloques tienen un checkpoint que la
 * reanudación aprovecharía, y cuántos tiene el trabajo. Ver `countRecoverableLocalBlocks`.
 */
export interface RecoverableBlocks {
  saved: number;
  count: number;
}

export interface DesktopJobResult {
  jobId: string;
  provider: "local" | "azure";
  artifactDirectory: string;
  outputDirectory: string;
  outputFormat: OutputFormat;
  srtPath: string | null;
  textPath: string | null;
  /**
   * Los formatos profesionales, cuando se pidieron (P1-16). Null es «no se pidió», no «falló»: si se
   * pide y no se puede escribir, la exportación falla entera y no entrega un juego incompleto.
   */
  ttmlPath?: string | null;
  ittPath?: string | null;
  stlPath?: string | null;
  assPath?: string | null;
  /** La pista de audio exportada (P1-06). Null es «no se pidió». */
  audioPath?: string | null;
  /**
   * Si ese archivo **conserva** el códec original o hubo que rehacerlo.
   *
   * Viaja hasta la interfaz porque es la diferencia entre «aquí tienes tu audio original» y «aquí
   * tienes un archivo nuevo que suena igual», y quien entrega a un estudio necesita saber cuál de las
   * dos cosas tiene. Sólo se recodifica al extraer **un canal suelto**, que es imposible copiando.
   */
  audioReencoded?: boolean;
  normalizedPath: string;
  translatedSrtPath: string | null;
  translatedTextPath: string | null;
  embeddedVideoPath: string | null;
  translationTarget: TranslationLanguage | null;
  translationElapsedMs: number;
  translationModel?: string | null;
  translationProfile?: LocalTranslationProfile | null;
  translationFallbackReason?: string | null;
  /**
   * Una entrada por idioma pedido, en el orden en que se pidieron.
   *
   * Los campos en singular de arriba —`translatedSrtPath`, `translationTarget`,
   * `translationElapsedMs`— **siguen existiendo y se rellenan con la primera traducción que salió
   * bien**, para que todo lo que hoy los lee siga funcionando sin enterarse. Un resultado guardado
   * antes de P1-05 no trae esta lista, y de él se deriva una de un solo elemento.
   *
   * Un idioma que falló se queda aquí con su `failure`: fallar un idioma no borra los demás, y su
   * motivo tiene que llegar hasta quien decide si reintentarlo.
   */
  translations?: TranslationOutcome[];
  durationSeconds: number;
  elapsedMs: number;
  peakVramMiB: number | null;
  wordCount: number;
  cueCount: number;
  warningCount: number;
  wordsOutsideSpeech: number | null;
  estimatedCostUsd: number;
  /**
   * La precisión con la que se **pidió** transcribir. Sólo la ruta local la declara.
   *
   * Va junto a la de abajo y no sola porque son dos cosas distintas: ésta es la decisión y la otra
   * es lo que de verdad ocurrió. Cuando no coinciden, hubo una bajada por falta de memoria y la
   * interfaz tiene que decirlo en vez de enseñar la que se pidió.
   */
  transcriptionPrecision?: TranscriptionPrecision | null;
  /** Las precisiones que de verdad produjeron el texto entregado, bloque a bloque. */
  transcriptionPrecisionsUsed?: TranscriptionPrecision[];
  /** Fragmentos recuperados de un checkpoint anterior a este campo, que no declaran su precisión. */
  transcriptionFragmentsWithoutPrecision?: number;
}

/**
 * Estados de un elemento de la cola.
 *
 * `paused` es distinto de `pending` en una cosa que importa: **tiene trabajo hecho detrás**. Los dos
 * se pueden ejecutar, pero sólo uno dice que hubo una pasada anterior que dejó bloques terminados en
 * el disco, y eso es lo que el usuario necesita ver al volver a abrir la aplicación.
 */
export type DesktopQueueStatus = "pending" | "running" | "paused" | "completed" | "failed";

export interface DesktopQueueItemRecord {
  id: string;
  inspection: DesktopMediaInspection;
  request: StartLocalJobRequest;
  status: DesktopQueueStatus;
  result: DesktopJobResult | null;
  error: string;
}

export interface DesktopStudioOpenRequest {
  sourcePath: string;
  normalizedPath: string;
  outputDirectory: string;
  trackOrdinal: number;
  channelIndex: number | null;
  startSeconds: number;
  durationSeconds: number;
  charactersPerLine: number;
  maxLines: number;
  /**
   * Separación mínima con la que se compuso el trabajo.
   *
   * Sin esto el estudio recomponía siempre con el valor por defecto y mostraba —y guardaba— tiempos
   * distintos de los entregados. Es opcional porque los trabajos que quedaron en la cola antes de
   * P1-18 no la llevan; en ese caso se usa el valor por defecto del compositor, que es con el que
   * también se compusieron ellos.
   */
  minGapMs?: number;
}

export interface DesktopStudioCue {
  id: number;
  startMs: number;
  endMs: number;
  text: string;
  lines: string[];
  warningCodes: string[];
  manuallyEdited: boolean;
  /** El usuario marcó este cue como revisado. Se guarda en el proyecto. Ver P1-03. */
  reviewed: boolean;
}

/**
 * Una sospecha sobre un cue, ya calculada, tal como cruza el puente (P1-03).
 *
 * **No tiene severidad, y no es un campo que falte.** Un `warningCode` de `warningCodes` es un hecho
 * medido contra una regla; esto es un indicio —unas palabras que caen fuera del habla que detectó el
 * VAD, una confianza baja del motor— y puede ser el detector equivocándose con una respiración. Lo
 * que no existe no se puede pintar con el vocabulario del fallo, así que la interfaz no tiene con
 * qué pintarlo aunque quiera. Ver `packages/subtitle-core/src/editorial.ts`. **No lo añadas.**
 *
 * `kind` es una cadena y no la unión de `EditorialHintKind` a propósito: lo que llega por IPC es JSON
 * de un proceso principal que puede ser más nuevo que la ventana que lo dibuja, y un tipo que no
 * conozca debe poder enseñarse en genérico en vez de romper la vista. El vocabulario cerrado vive en
 * el núcleo, que es quien lo produce.
 */
export interface DesktopEditorialHint {
  kind: string;
  words: number;
  worst: number;
  sample: string[];
}

/**
 * Qué se sabe de un carril entero.
 *
 * Los tres estados son tres respuestas distintas y ninguna se puede sustituir por otra:
 * `not-measured` es «esta señal no existe en este resultado» —el motor local no mide confianza y
 * Azure no entrega intervalos de habla, así que es el estado normal de un carril—, y decirlo `clean`
 * sería un parte de buena salud sobre algo que nadie comprobó. Un «todo bien» falso miente igual que
 * un error falso.
 */
export interface DesktopEditorialLane {
  kind: string;
  state: "clean" | "flagged" | "not-measured";
  cues: number;
  /**
   * Cues que quedaron fuera de la medición —los escritos a mano, cuyas palabras ya no respaldan su
   * texto—. Viaja hasta aquí porque la afirmación «se midió todo el archivo» la hace la interfaz, y
   * sin este número la haría sobre un archivo mirado a medias.
   */
  skipped: number;
  /** Palabras señaladas que no caen en ningún cue: se midieron y salieron, pero no hay dónde verlas. */
  unplaced: number;
}

/** Una versión guardada del proyecto, tal como la enseña la lista. Sin las ediciones dentro. */
export interface DesktopProjectVersion {
  /** ISO 8601. Lo formatea la interfaz, que es la que sabe en qué idioma habla el usuario. */
  savedAt: string;
  cueCount: number;
  editCount: number;
  charactersPerLine: number;
  maxLines: number;
  minGapMs: number;
}

export interface DesktopStudioDocument {
  sessionId: string;
  mediaUrl: string;
  waveformDataUrl: string | null;
  durationMs: number;
  sourceStartMs: number;
  /** Pista sobre la que se transcribió. El reconformado la propone por omisión. */
  trackOrdinal: number;
  charactersPerLine: number;
  maxLines: number;
  /** Separación con la que está compuesto lo que se muestra. El editor la usa como umbral y tope. */
  minGapMs: number;
  cues: DesktopStudioCue[];
  warningCount: number;
  /** Pistas editoriales por cue, en el mismo orden que `cues`. Ver P1-03. */
  hints: DesktopEditorialHint[][];
  /** Estado de cada carril. Siempre los dos, aunque no se hayan podido medir. */
  lanes: DesktopEditorialLane[];
  /** Cuántos cues se recuperaron del proyecto guardado. Cero cuando se abre por primera vez. */
  restoredEdits: number;
  /**
   * El material se volvió a transcribir después de hacer esas ediciones.
   *
   * Siguen valiendo —están ancladas a tiempos, no a números de cue— pero el estudio lo dice en vez
   * de aplicarlas en silencio sobre un texto que ya no es el que el usuario tenía delante.
   */
  transcriptChanged: boolean;
  versions: DesktopProjectVersion[];
}

export interface DesktopStudioRecomposeRequest {
  sessionId: string;
  charactersPerLine: number;
  maxLines: number;
  /**
   * Los cues tal como están ahora. Recomponer necesita saber cuáles fijó el usuario a mano para
   * dejarlos intactos y volver a componer sólo el resto.
   *
   * Es obligatorio por lo mismo que `minGapMs` lo es en el compositor del estudio: cuando un dato
   * así puede faltar, un día falta, y el silencio se traduce en trabajo manual borrado.
   */
  cues: DesktopStudioCue[];
  /** Ausente en clientes anteriores a P1-18: entonces manda la separación con la que se abrió. */
  minGapMs?: number;
}

export interface DesktopStudioSaveRequest extends DesktopStudioRecomposeRequest {
  cues: DesktopStudioCue[];
  formats: DesktopStudioSaveFormat[];
}

/**
 * Guardar el trabajo manual sin exportar nada ni crear una versión.
 *
 * Existe para que cerrar la aplicación a mitad de una revisión no cueste la sesión entera. Exportar
 * es una decisión del usuario; no perder lo hecho no debería serlo.
 *
 * **Las marcas de «revisado» viajan aquí dentro, en `cues`, y no en un canal propio (P1-03).** Un
 * canal aparte tendría dos estados que guardar por caminos distintos y momentos distintos, y bastaría
 * con que uno de los dos fallara para dejar en disco un proyecto que dice que se revisó un texto que
 * no es el que había. El cue lleva su texto y su marca juntos, se escriben en la misma pasada o no se
 * escribe ninguno de los dos, y el temporizador de guardado automático que ya existe sirve igual para
 * las dos cosas.
 */
export interface DesktopStudioPersistRequest {
  sessionId: string;
  cues: DesktopStudioCue[];
  charactersPerLine: number;
  maxLines: number;
  minGapMs?: number;
}

export interface DesktopStudioPersistResult {
  /** Dónde quedó el proyecto, o `null` si no se pudo escribir. La interfaz lo avisa. */
  projectPath: string | null;
  editCount: number;
  /** Cuántas marcas de «revisado» quedaron guardadas. El gemelo de `editCount`. */
  reviewCount: number;
}

/**
 * Lo que devuelve volver a componer: recomponer y restaurar una versión dan la misma forma.
 *
 * **Lleva las pistas dentro, y por eso no es sólo `cues`.** Recomponer mueve los bordes de los cues,
 * y con ellos qué palabras caen dentro de cada uno; las pistas del documento anterior describirían
 * un reparto que ya no existe, y una pista colgada del cue equivocado es exactamente el falso
 * hallazgo que P1-03 existe para no producir. Los carriles viajan con ellas porque resumen los cues:
 * devolver las pistas nuevas dejando el recuento viejo enseñaría «tres cues con pistas» sobre un
 * documento que ya tiene otros.
 */
export type DesktopStudioRecomposeResult = Pick<
  DesktopStudioDocument,
  "cues" | "warningCount" | "hints" | "lanes" | "charactersPerLine" | "maxLines" | "minGapMs"
>;

/** Volver a una versión guardada: se recompone con la configuración que tenía entonces. */
export interface DesktopStudioRestoreRequest {
  sessionId: string;
  savedAt: string;
}

export type DesktopStudioSaveFormat = "srt" | "text" | "vtt" | "json";

export interface DesktopConformRequest {
  sessionId: string;
  /** Medio de la versión nueva del corte. Debe venir de un archivo que el usuario haya elegido. */
  revisedPath: string;
  trackOrdinal: number;
  /** Los cues tal como están ahora en el estudio, con sus ediciones manuales. */
  cues: DesktopStudioCue[];
  charactersPerLine: number;
  maxLines: number;
  /** Ausente en clientes anteriores a P1-18: entonces manda la separación con la que se abrió. */
  minGapMs?: number;
}

/** Por qué un subtítulo no pudo trasladarse. Se muestra al usuario, no se resuelve por él. */
export type DesktopConformOrphanReason = "material-eliminado" | "cue-partido-por-un-corte";

export interface DesktopConformOrphan {
  startMs: number;
  endMs: number;
  text: string;
  reason: DesktopConformOrphanReason;
}

export interface DesktopConformProgress {
  stage: "extrayendo-anterior" | "extrayendo-nuevo" | "comparando" | "trasladando";
  fraction: number;
}

export interface DesktopConformResult {
  mediaUrl: string;
  waveformDataUrl: string | null;
  durationMs: number;
  cues: DesktopStudioCue[];
  /**
   * Las pistas recalculadas contra el corte nuevo, en el orden de `cues`.
   *
   * Viajan aunque el contrato de P1-03 no las pidiera aquí porque el reconformado renumera y mueve
   * todos los cues: quedarse con las del corte anterior colgaría cada pista de un cue que no es el
   * suyo, y una pista mal colgada afirma algo falso sobre el archivo con la misma cara que una bien
   * puesta. **El carril del silencio sale `not-measured`**, y es la verdad: el VAD corrió sobre el
   * corte viejo y sus intervalos ya no describen esta línea de tiempo.
   */
  hints: DesktopEditorialHint[][];
  lanes: DesktopEditorialLane[];
  orphans: DesktopConformOrphan[];
  warningCount: number;
  /** Proporción del corte nuevo explicada por material del anterior, de 0 a 1. */
  targetCoverage: number;
  /** Regiones conservadas que se localizaron. Una sola significa que sólo se recortaron extremos. */
  runs: number;
}

/**
 * Detectar los cortes de plano del medio que se está revisando (P1-15).
 *
 * **Viaja el `sessionId` y nunca una ruta.** El proceso principal ya sabe qué archivo abrió esta
 * sesión, así que mandársela desde el renderer sólo tendría dos efectos: que el renderer tenga una
 * ruta con el nombre del usuario dentro (invariante 8) y que este canal acepte analizar cualquier
 * archivo del disco. Es la misma forma que `DesktopStudioRecomposeRequest`.
 */
export interface DesktopShotDetectRequest {
  sessionId: string;
}

/**
 * Cómo va el análisis. Llega por `studio:shots-progress` mientras dura.
 *
 * **La fracción salta a trompicones y eso no se puede disimular.** FFmpeg vacía el texto del que se
 * deduce el avance a bloques de 32 KiB —medido el 26 de agosto de 2026—, así que sobre material con
 * pocos cortes no llega ni un aviso hasta el final. Quien lo pinte tiene que contar con eso; una
 * barra que se queda quieta en el 0 % y salta al 100 % miente menos que una animada a mano, pero
 * conviene decir que se está trabajando por otro medio.
 */
export interface DesktopShotProgress {
  sessionId: string;
  /** De 0 a 1. */
  fraction: number;
}

/**
 * Los cortes de la revisión, listos para la línea de tiempo.
 *
 * **Los milisegundos son los de la línea de tiempo, no los del archivo.** El estudio revisa un tramo
 * del medio y sus cues se miden desde el principio de ese tramo, así que los cortes llegan ya
 * trasladados a esa misma referencia y los que caen fuera del tramo no llegan. Así la lista se puede
 * pasar a `nearestSnap` tal cual, junto a los cues, sin convertir nada por el camino.
 *
 * **`shots` vacío no significa que algo fallara**: un plano secuencia no tiene cortes y ése es un
 * resultado legítimo. Lo que distingue los dos casos es `failure`.
 */
export interface DesktopShotResult {
  /** Milisegundos de cada corte, ya cuantizados. Ordenados y sin repetidos. */
  shots: number[];
  fps: number | null;
  /** `true` cuando la respuesta salió de la caché y no se volvió a analizar el video. */
  cached: boolean;
  /** Motivo por el que no hay cortes, o null si el análisis fue bien. Códigos de `errors.ts`. */
  failure: string | null;
}

export interface DesktopStudioSaveResult {
  srtPath: string | null;
  textPath: string | null;
  vttPath: string | null;
  jsonPath: string | null;
  qaPath: string;
  cueCount: number;
  warningCount: number;
  /** Dónde quedó el proyecto, o `null` si no se pudo escribir. */
  projectPath: string | null;
  versions: DesktopProjectVersion[];
}

export interface DesktopDiagnosticRequest {
  interfaceLanguage: string;
  theme: string;
  view: string;
  provider: string;
  queue: Record<string, number>;
  lastError: string;
  azure: {
    configured: boolean;
    connected: boolean;
    authMode: AzureAuthMode | null;
  };
}

/**
 * Estado del motor local: si está, qué le falta, y con qué variante de GPU se instalaría.
 *
 * Existe porque hasta el 20 de agosto de 2026 **la aplicación no podía instalarlo**. Las funciones
 * estaban escritas y probadas, y no las llamaba nadie; el mensaje de error mandaba al usuario a
 * «Configuración → Modelos», donde no había nada que lo instalara. Un callejón sin salida.
 */
export interface DesktopLocalEngineStatus {
  status: "ready" | "incomplete" | "missing";
  detail: string;
  /** Dónde vive, o vivirá. Se enseña porque son varios gigas y el usuario tiene derecho a saber dónde. */
  directory: string;
  /** La variante de CUDA que se usaría, o `null` si no hay tarjeta NVIDIA y quedaría en CPU. */
  gpuVariant: string | null;
  driverVersion: number | null;
}

/** Cómo va la instalación del motor. Llega por `engine:progress` mientras dura. */
export interface DesktopLocalEngineProgress {
  stage: "download" | "extract" | "dependencies";
  /** `null` cuando no se puede medir: una barra inventada miente peor que no tenerla. */
  fraction: number | null;
  detail: string;
}

export interface DesktopLocalEngineResult {
  ok: boolean;
  message: string;
  /** Con qué variante quedó, o `null` si en CPU. */
  gpuVariant: string | null;
}

/** Cómo fue el intento de instalar el plugin de un NLE. */
export interface DesktopNlePluginResult {
  ok: boolean;
  /** Una frase para el usuario. Si `ok` es falso, dice qué le falta y cómo se arregla. */
  message: string;
  /** Dónde quedó instalado, cuando se pudo. Vacío si no. */
  path: string;
}

export interface DesktopDiagnosticResult {
  path: string;
}

/**
 * Una línea del registro estructurado de un trabajo (P1-12).
 *
 * Llega al renderer ya redactada porque se escribió redactada: el visor no puede enseñar nada que
 * no esté también en el archivo del disco, y así no hay dos versiones del mismo registro.
 */
export interface DesktopJobLogEntry {
  seq: number;
  ts: string;
  stage: string;
  event: string;
  detail?: string;
  data?: Record<string, unknown>;
}

export interface DesktopJobLogSummary {
  jobId: string;
  startedAt: string;
  updatedAt: string;
  /** Nombre del medio sin su ruta. Sirve para reconocer el trabajo en la lista. */
  sourceName: string;
  provider: string;
  outcome: "running" | "completed" | "failed" | "canceled";
  entryCount: number;
  sizeBytes: number;
}

export interface DesktopJobLogDocument extends DesktopJobLogSummary {
  entries: DesktopJobLogEntry[];
  /** Líneas que no se pudieron interpretar, típicamente una última escrita a medias. */
  unreadableLines: number;
  /** `true` cuando el registro alcanzó su tope y perdió la historia más antigua. */
  rotated: boolean;
}

export interface RemoteMediaProgress {
  stage: "validating" | "downloading" | "inspecting";
  fraction: number | null;
  detail: string;
}

export type AzureAuthMode = "api-key" | "entra";

export interface AzureSettingsInput {
  authMode: AzureAuthMode;
  region: string;
  endpoint: string;
  tenantId: string;
  clientId: string;
  key?: string;
  containerSasUrl?: string;
  ratePerHourUsd: number;
}

export interface AzureSettingsPublic {
  authMode: AzureAuthMode;
  region: string;
  endpoint: string;
  tenantId: string;
  clientId: string;
  ratePerHourUsd: number;
  keyStored: boolean;
  containerSasStored: boolean;
  configured: boolean;
  connected: boolean;
  accountUsername: string;
  lastTestedAt: string;
}

export interface AzureConnectionResult {
  ok: boolean;
  message: string;
  testedAt: string;
  settings: AzureSettingsPublic;
}

export interface AzureDeviceCodePrompt {
  message: string;
  userCode: string;
  verificationUri: string;
}

/**
 * What the renderer is allowed to know about the local accelerator. Deliberately a summary:
 * the UI needs to decide whether to offer the local engine, not to reason about devices.
 */
export interface DesktopComputeCapabilities {
  backend: "cuda" | "mps" | "cpu";
  deviceName: string;
  unifiedMemory: boolean;
  /** True when the local engine can run at a usable speed on this machine. */
  localEngineSupported: boolean;
}

export interface DesktopModelState {
  id: string;
  repository: string;
  purpose: "transcription" | "alignment" | "translation";
  requirement: "required" | "optional";
  status: "ready" | "incomplete" | "missing";
  approximateBytes: number;
  presentBytes: number;
  /** Qué deja de funcionar sin él, en lenguaje llano. */
  neededFor: string;
  detail: string;
  license: string;
}

export interface DesktopModelsSnapshot {
  cacheRoot: string;
  /** Null cuando el sistema no lo reporta; nunca se presenta como cero. */
  freeBytes: number | null;
  models: DesktopModelState[];
  /** Cuántos modelos obligatorios impiden usar la ruta local. */
  missingRequired: number;
  /** Bytes que faltan por descargar para dejar la ruta local operativa. */
  pendingRequiredBytes: number;
}

export interface DesktopModelProgress {
  modelId: string;
  file: string;
  fraction: number;
  receivedBytes: number;
  totalBytes: number;
}

/**
 * Si hay un token de Hugging Face guardado. **Sólo eso.**
 *
 * El token no cruza el puente: la interfaz necesita saber si dibujar «Conectado» o un campo vacío, y
 * para eso basta un booleano. Devolver el valor sería exponer una credencial al renderer a cambio de
 * nada (invariante 8).
 */
export interface DesktopHuggingFaceTokenStatus {
  present: boolean;
}

/** Resultado de una acción de mantenimiento que aún no se ha confirmado. */
export interface DesktopCleanupPlan {
  modelId: string;
  items: number;
  freedBytes: number;
  removesRequiredModel: boolean;
  detail: string;
}

export type DesktopStorageCategory =
  | "jobs"
  | "artifacts"
  | "recordings"
  | "link-cache"
  | "studio-cache"
  | "queue";

/**
 * Uso de una categoría de disco.
 *
 * Sin una sola ruta: las de `%APPDATA%` llevan el nombre del usuario y no pueden cruzar al renderer
 * (invariante 8). La interfaz enseña la categoría y los tamaños, que es lo que hace falta para
 * decidir, y traduce el nombre a los nueve idiomas por su cuenta.
 */
export interface DesktopStorageCategoryUsage {
  category: DesktopStorageCategory;
  bytes: number;
  entries: number;
  /** Entradas que un trabajo de la cola necesita; nunca entran en una limpieza sin pedirlo. */
  referencedEntries: number;
  referencedBytes: number;
  oldestModifiedMs: number | null;
  /** Cierto cuando el recorrido se detuvo en su tope: los bytes son un mínimo. */
  partial: boolean;
  cleanable: boolean;
}

export interface DesktopStorageUsage {
  categories: DesktopStorageCategoryUsage[];
  totalBytes: number;
  /** Trabajos sin terminar cuya carpeta reanudable no se pudo situar; se dice, no se calla. */
  unresolvedQueueJobs: number;
  measuredAtMs: number;
}

/** Lo que se eliminaría en una categoría, antes de confirmar. */
export interface DesktopStoragePlan {
  category: DesktopStorageCategory;
  items: number;
  freedBytes: number;
  keptReferencedItems: number;
  keptReferencedBytes: number;
  includesReferenced: boolean;
}

export interface DesktopRetentionPolicy {
  enabled: boolean;
  /** Días de vida por categoría; cero significa que no caduca nunca. */
  days: Record<Exclude<DesktopStorageCategory, "queue">, number>;
}

/**
 * Estado completo de los perfiles de QC (P1-14).
 *
 * Va entero en cada respuesta —fábrica, usuario y seleccionado— porque la lista y la selección son
 * un solo estado: devolver sólo lo que cambió obligaría al renderer a recomponerlo, y ahí es donde
 * aparecen las listas que muestran un perfil que ya se borró.
 */
export interface DesktopQcProfilesSnapshot {
  /** Los de fábrica primero y los del usuario después, en orden estable. */
  profiles: QcProfile[];
  /**
   * El perfil elegido, que persiste entre sesiones.
   *
   * Siempre apunta a un perfil de la lista: si el guardado ya no existe —lo borró el usuario, o
   * venía de una versión anterior—, el proceso principal vuelve al predeterminado al leerlo, en vez
   * de dejar una selección colgando que mediría con otra cosa.
   */
  selectedProfileId: string;
  /**
   * Cuántos perfiles del usuario se descartaron por ilegibles al leer el archivo de ajustes.
   *
   * Existe porque `normalizeUserQcProfile` invalida el perfil entero cuando un límite no se puede
   * leer —sustituirlo daría un reporte que mide otra cosa y no lo dice—, y sin este campo el perfil
   * que alguien guardó desaparecería de la lista sin explicación: pérdida silenciosa de datos del
   * usuario. La interfaz tiene que poder decir «se descartaron N perfiles ilegibles». Es el mismo
   * criterio de `MinGapSource`: declarar lo que no se sabe en vez de fingir que no pasó nada.
   *
   * Va el recuento y no los identificadores porque un perfil ilegible puede tener el identificador
   * ilegible también, y porque el nombre lo escribe el usuario (invariante 8).
   */
  discardedProfileCount: number;
  /**
   * En qué estado se leyó el archivo de perfiles.
   *
   * Son tres cosas distintas y por eso no es un booleano. `corrupt` es «el archivo está roto y no
   * va a arreglarse solo»: la aplicación sigue con los de fábrica y el del usuario se aparta.
   * `unavailable` es «ahora mismo no se puede leer» —el antivirus lo tiene abierto, el agente de
   * copia de seguridad lo bloqueó— y ahí los perfiles del usuario **siguen existiendo**: enseñar la
   * lista corta como si los hubiera perdido le haría rehacerlos encima de los que ya tiene.
   * El almacén ya distinguía los tres estados; sin este campo se perdían al cruzar el puente.
   */
  storeStatus: "ok" | "corrupt" | "unavailable";
}

/**
 * Evaluar un documento contra un perfil.
 *
 * **Evaluar no recompone.** Se miden los cues tal y como están, incluidas las ediciones a mano del
 * estudio, y la respuesta no trae cues: cambiar de perfil vuelve a medir y no reescribe el archivo
 * que el usuario ya entregó. Recomponer hacia un perfil es otra acción, explícita, y no vive aquí.
 */
export interface DesktopQcEvaluateRequest {
  profileId: string;
  cues: DesktopStudioCue[];
  /**
   * Duración del medio. Ausente significa que no se conoce, y entonces el reporte declara que no
   * pudo comprobar si algún cue termina después del medio, en vez de darlo por bueno.
   */
  mediaDurationMs?: number;
  /**
   * Cadencia para los códigos de tiempo. Ausente o null: el reporte va en milisegundos y lo dice.
   * El renderer sólo conoce el decimal (`DesktopMediaInspection.frameRate`) y manda `{ fps }`; el
   * proceso principal, que sí tiene la inspección, puede completar la fracción exacta.
   */
  frameRate?: QcFrameRate | null;
  /** Nombre del documento medido, **sin ruta** (invariante 8). */
  documentName?: string;
}

/**
 * `pdf` se queda declarado aunque su generador todavía no exista: es el documento legible que se
 * entrega al cliente y quitarlo obligaría a tocar este contrato otra vez. Mientras no exista, el
 * proceso principal debe **rechazarlo con un motivo**, nunca escribir un archivo a medias.
 */
export type DesktopQcExportFormat = "csv" | "pdf" | "json";

export interface DesktopQcExportRequest {
  /**
   * El reporte tal y como se le enseñó al usuario.
   *
   * **No se vuelve a medir ni un cue** en el proceso principal: reevaluar abriría la puerta a que el
   * archivo entregado dijera algo distinto de la pantalla desde la que se pidió. Lo que sí hace
   * `validateQcReport` es dejar el documento coherente consigo mismo —la severidad de cada
   * incidencia sale del perfil que el propio informe lleva dentro, las de códigos apagados se caen y
   * los dos recuentos se rehacen sumando las que quedan—, porque un archivo cuya cabecera dice «0
   * incumplimientos» encima de una tabla que lista tres es peor que no exportarlo. Para un informe
   * salido de `evaluateQc` esas derivaciones devuelven exactamente lo que ya traía.
   */
  report: QcReport;
  format: DesktopQcExportFormat;
  /**
   * Idioma de la interfaz, con el mismo tipo y semántica que en `DesktopDiagnosticRequest`.
   *
   * Viaja aquí porque **el PDF es el documento legible y traducido** y se genera en el proceso
   * principal, que no tiene forma de saber en qué idioma está la interfaz. El CSV y el JSON no lo
   * usan: sus cabeceras, códigos y unidades son estables en inglés a propósito, para que el idioma
   * del programa no se convierta en parte del contrato del archivo. Ver `QC_CSV_COLUMNS`.
   */
  interfaceLanguage: string;
  /** Nombre sugerido, sin ruta ni extensión. El proceso principal lo sanea y añade la extensión. */
  suggestedName?: string;
}

export interface DesktopQcExportResult {
  path: string;
  format: DesktopQcExportFormat;
}

export interface SincroDesktopApi {
  getComputeCapabilities(): Promise<DesktopComputeCapabilities>;
  /**
   * Qué memoria libre hay ahora mismo frente a lo que pide cada precisión.
   *
   * Existe para que la interfaz pueda **ofrecer** en vez de que el motor decida. Se consulta justo
   * antes de arrancar y no al abrir la aplicación: lo que importa es la memoria que hay cuando el
   * usuario pulsa, no la que había cuando abrió el programa con Resolve todavía cerrado.
   */
  checkLocalEngineMemory(precision: TranscriptionPrecision): Promise<LocalEngineMemoryReport>;
  getModels(): Promise<DesktopModelsSnapshot>;
  downloadModel(id: string): Promise<DesktopModelsSnapshot>;
  cancelModelDownload(id: string): Promise<boolean>;
  /** Si hay token guardado. Nunca devuelve el token: ver `DesktopHuggingFaceTokenStatus`. */
  getHuggingFaceTokenStatus(): Promise<DesktopHuggingFaceTokenStatus>;
  setHuggingFaceToken(token: string): Promise<DesktopHuggingFaceTokenStatus>;
  clearHuggingFaceToken(): Promise<DesktopHuggingFaceTokenStatus>;
  planModelCleanup(id: string, action: "repair" | "remove"): Promise<DesktopCleanupPlan>;
  applyModelCleanup(id: string, action: "repair" | "remove"): Promise<DesktopModelsSnapshot>;
  onModelProgress(listener: (progress: DesktopModelProgress) => void): () => void;
  getStorageUsage(): Promise<DesktopStorageUsage>;
  planStorageCleanup(category: DesktopStorageCategory, includeReferenced: boolean): Promise<DesktopStoragePlan>;
  applyStorageCleanup(category: DesktopStorageCategory, includeReferenced: boolean): Promise<DesktopStorageUsage>;
  getRetentionPolicy(): Promise<DesktopRetentionPolicy>;
  saveRetentionPolicy(policy: DesktopRetentionPolicy): Promise<DesktopRetentionPolicy>;
  pickMedia(): Promise<string | null>;
  pickMediaFiles(): Promise<string[]>;
  getPathForFile(file: File): string;
  inspectMedia(path: string): Promise<DesktopMediaInspection>;
  inspectRemoteMedia(url: string): Promise<DesktopMediaInspection>;
  startAudioRecording(mimeType: string): Promise<DesktopRecordingSession>;
  appendAudioRecording(id: string, chunk: Uint8Array): Promise<void>;
  finishAudioRecording(id: string): Promise<DesktopMediaInspection>;
  cancelAudioRecording(id: string): Promise<void>;
  loadExportQueue(): Promise<DesktopQueueItemRecord[]>;
  saveExportQueue(items: DesktopQueueItemRecord[]): Promise<void>;
  openStudio(request: DesktopStudioOpenRequest): Promise<DesktopStudioDocument>;
  recomposeStudio(request: DesktopStudioRecomposeRequest): Promise<DesktopStudioRecomposeResult>;
  persistStudioProject(request: DesktopStudioPersistRequest): Promise<DesktopStudioPersistResult>;
  restoreStudioVersion(request: DesktopStudioRestoreRequest): Promise<DesktopStudioRecomposeResult>;
  saveStudio(request: DesktopStudioSaveRequest): Promise<DesktopStudioSaveResult>;
  conformStudio(request: DesktopConformRequest): Promise<DesktopConformResult>;
  onConformProgress(listener: (progress: DesktopConformProgress) => void): () => void;
  /**
   * Los cortes de plano del medio de esta revisión (P1-15).
   *
   * **Nunca lanza por los motivos previsibles.** Que el medio sea sólo audio, que FFmpeg no pueda
   * leerlo o que el usuario cancele son las tres formas normales de no tener cortes, y las tres
   * llegan en `failure` con su código. Una excepción obligaría a la interfaz a distinguir en un
   * `catch` entre «no hay cortes» y «se rompió algo», que es justo lo que `failure` ya dice.
   *
   * Analizar una película entera tarda minutos, así que la respuesta de la caché es lo normal a
   * partir de la segunda vez sobre el mismo material: `cached` lo declara para que la interfaz no
   * enseñe una barra de progreso que va a durar cero.
   */
  detectShots(request: DesktopShotDetectRequest): Promise<DesktopShotResult>;
  /** Corta el análisis de esa revisión. `false` si no había ninguno en marcha. */
  cancelShots(request: DesktopShotDetectRequest): Promise<boolean>;
  onShotProgress(listener: (progress: DesktopShotProgress) => void): () => void;
  listQcProfiles(): Promise<DesktopQcProfilesSnapshot>;
  /**
   * Crea o actualiza un perfil del usuario. **Rechaza el identificador de uno de fábrica y fuerza el
   * origen a `user`**: los de fábrica son la referencia con la que se compara y tienen que seguir
   * significando lo mismo en todas las instalaciones. Son dos respuestas distintas a propósito y así
   * lo implementa `normalizeUserQcProfile`: el identificador es lo que decide con qué perfil se
   * midió —suplantarlo sí cambiaría un veredicto— mientras que el origen es sólo de dónde salió, y
   * corregirlo no le quita al usuario el perfil que quiso guardar.
   *
   * El objeto cruza el puente sin validar —en `preload` es `unknown` y no hay dónde comprobarlo—,
   * así que **el manejador del proceso principal tiene que pasarlo por `normalizeUserQcProfile`
   * antes de persistir nada**: es lo único que separa un archivo de ajustes de un perfil en el que
   * se pueda confiar para medir.
   */
  saveQcProfile(profile: QcProfile): Promise<DesktopQcProfilesSnapshot>;
  /** Borra un perfil del usuario. Si era el seleccionado, la selección vuelve al predeterminado. */
  deleteQcProfile(id: string): Promise<DesktopQcProfilesSnapshot>;
  /** Fija el perfil que persiste entre sesiones. No revalida nada por su cuenta. */
  selectQcProfile(id: string): Promise<DesktopQcProfilesSnapshot>;
  evaluateQcDocument(request: DesktopQcEvaluateRequest): Promise<QcReport>;
  /** `null` cuando el usuario cierra el diálogo de guardado, igual que `exportDiagnostics`. */
  exportQcReport(request: DesktopQcExportRequest): Promise<DesktopQcExportResult | null>;
  exportDiagnostics(request: DesktopDiagnosticRequest): Promise<DesktopDiagnosticResult | null>;
  /**
   * La versión de la aplicación, para poder enseñarla.
   *
   * Vive junto a los dos canales de soporte porque es de lo mismo: quien prueba la aplicación y
   * reporta un fallo tiene que poder decir **con qué compilación** le pasó, y el renderer no lo
   * sabe por su cuenta —el `package.json` no viaja al paquete de la interfaz—.
   *
   * Lo encontró la auditoría del primer arranque del 23 de agosto de 2026: la versión no aparecía
   * en ninguna pantalla ni en el registro exportado, así que un informe de fallo no se podía atar
   * a la compilación con la que se produjo.
   */
  getAppVersion(): Promise<string>;
  /**
   * Cuántos bloques guardados tiene un trabajo local, sin arrancarlo. `null` cuando no se puede
   * saber —Azure, que no trabaja por bloques, o un medio que ya no está—: la cola entonces no dice
   * nada, en vez de decir «0 guardados».
   */
  recoverableBlocks(request: StartLocalJobRequest): Promise<RecoverableBlocks | null>;
  listJobLogs(): Promise<DesktopJobLogSummary[]>;
  readJobLog(jobId: string): Promise<DesktopJobLogDocument>;
  exportJobLog(jobId: string): Promise<DesktopDiagnosticResult | null>;
  setWindowFullscreen(enabled: boolean): Promise<boolean>;
  startLocalJob(request: StartLocalJobRequest): Promise<DesktopJobResult>;
  getAzureSettings(): Promise<AzureSettingsPublic>;
  saveAzureSettings(settings: AzureSettingsInput): Promise<AzureSettingsPublic>;
  testAzureConnection(): Promise<AzureConnectionResult>;
  connectAzureAccount(): Promise<AzureConnectionResult>;
  disconnectAzure(): Promise<AzureSettingsPublic>;
  /**
   * Instala el plugin de DaVinci Resolve en `ProgramData`, o explica por qué no se pudo.
   *
   * **Nunca lanza**: los tres motivos por los que falla —Resolve no instalado, falta el SDK de
   * Workflow Integrations, o el usuario no tiene permiso sobre `ProgramData`— son situaciones
   * normales y esperables, no errores del programa. Un diálogo de excepción no le dice al usuario
   * cuál de las tres le pasó, y son tres arreglos distintos.
   */
  installResolvePlugin(): Promise<DesktopNlePluginResult>;
  localEngineStatus(): Promise<DesktopLocalEngineStatus>;
  /**
   * Descarga e instala el motor local. Son unos 2,7 GB y entre diez y treinta minutos.
   *
   * **Nunca lanza**: quedarse sin disco, sin red o con un índice de PyTorch que no publica la
   * variante son situaciones normales con arreglos distintos, y una excepción no distingue entre
   * ellas. El progreso llega por `onLocalEngineProgress`.
   */
  installLocalEngine(): Promise<DesktopLocalEngineResult>;
  cancelLocalEngineInstall(): Promise<boolean>;
  onLocalEngineProgress(listener: (progress: DesktopLocalEngineProgress) => void): () => void;
  openExternal(url: string): Promise<void>;
  cancelJob(jobId: string): Promise<boolean>;
  openOutput(path: string): Promise<void>;
  onJobProgress(listener: (progress: DesktopJobProgress) => void): () => void;
  onRemoteMediaProgress(listener: (progress: RemoteMediaProgress) => void): () => void;
  onAzureDeviceCode(listener: (prompt: AzureDeviceCodePrompt) => void): () => void;
  onWindowFullscreenChange(listener: (enabled: boolean) => void): () => void;
}
