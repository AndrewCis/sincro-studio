import { access, mkdir, readFile, stat, unlink, writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import {
  commandFailureDetail,
  resolveMediaBinary,
  runCommand,
  sanitizeBaseName
} from "../../../packages/media-core/src/index.js";
import type {
  TranscriptionResult,
  VadInterval,
  WordTiming
} from "../../../packages/provider-contracts/src/index.js";
import {
  DEFAULT_SUBTITLE_CONFIG,
  serializeSrt,
  validateCues,
  wrapWords,
  type SubtitleConfig,
  type SubtitleCue,
  type SubtitleWarning
} from "../../../packages/subtitle-core/src/index.js";
import {
  reviewEditorially,
  type EditorialHint,
  type EditorialLane
} from "../../../packages/subtitle-core/src/editorial.js";
import {
  recomposeAroundEdits,
  type FrozenCue
} from "../../../packages/subtitle-core/src/recompose.js";
import type {
  DesktopStudioCue,
  DesktopStudioSaveFormat,
  DesktopStudioSaveResult
} from "./contracts.js";

/**
 * Lo que produce exportar desde el estudio: rutas y recuentos.
 *
 * Es el contrato de guardado **menos el proyecto**, que lo añade el proceso principal porque es
 * quien tiene la sesión y el historial. Sin esta distinción, este módulo tendría que devolver dos
 * campos que no puede conocer.
 */
type StudioOutputResult = Omit<DesktopStudioSaveResult, "projectPath" | "versions">;
import { transcriptionQaFacts, type TranscriptionQaTranscription } from "./qa-report.js";

const MAXIMUM_NORMALIZED_BYTES = 100 * 1024 * 1024;
const MAXIMUM_WORDS = 1_000_000;
const MAXIMUM_CUES = 250_000;
/**
 * Tope de intervalos de habla que se aceptan de un resultado normalizado.
 *
 * Es mucho más bajo que el de palabras porque comparar palabras contra intervalos cuesta el producto
 * de los dos: `wordsOutsideSpeech` recorre los intervalos por cada palabra, y esto se recalcula en
 * cada recomposición, o sea cada vez que alguien mueve el ancho de línea. Un VAD real de dos horas
 * deja unos pocos miles de intervalos; con cien mil ya no hay ninguna medición razonable detrás y sí
 * un proceso principal bloqueado. Si algún día el coste estorba, lo que hay que hacer es volver
 * lineal `wordsOutsideSpeech` en `benchmark-core`, **no** escribir aquí una segunda definición de
 * «fuera del habla».
 */
const MAXIMUM_SPEECH_INTERVALS = 100_000;

function finiteNumber(value: unknown, label: string, minimum = 0): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < minimum) {
    throw new TypeError(`${label} no es válido.`);
  }
  return value;
}

/**
 * Parámetros con los que el estudio recompone y valida.
 *
 * `minGapMs` es obligatorio a propósito, aunque tenga un valor por defecto en el compositor: cuando
 * no viajaba, el estudio recomponía en silencio con 80 ms y enseñaba —y exportaba— tiempos distintos
 * de los entregados. Que el compilador obligue a pasarlo es lo que impide que vuelva a perderse por
 * el camino en cuanto se añada otra ruta que abra el estudio.
 */
function studioConfig(
  charactersPerLine: number,
  maxLines: number,
  mediaDurationMs: number,
  minGapMs: number
): SubtitleConfig {
  return {
    ...DEFAULT_SUBTITLE_CONFIG,
    maxCharactersPerLine: charactersPerLine,
    maxLines,
    mediaDurationMs,
    minGapMs
  };
}

function warningMap(warnings: readonly SubtitleWarning[]): Map<number, string[]> {
  const byCue = new Map<number, string[]>();
  for (const warning of warnings) {
    const codes = byCue.get(warning.cueId) ?? [];
    codes.push(warning.code);
    byCue.set(warning.cueId, codes);
  }
  return byCue;
}

/**
 * Un cue sin palabras detrás es uno que escribió una persona.
 *
 * No es una convención cómoda: el compositor no puede producir un cue vacío de palabras —construye
 * cada uno a partir de un grupo— y `recomposeAroundEdits` deja los congelados sin ninguna a
 * propósito, porque su texto ya no lo respalda ninguna. Así que la marca no hay que arrastrarla por
 * separado y no puede desincronizarse de la realidad.
 */
function toDesktopCues(cues: readonly SubtitleCue[], warnings: readonly SubtitleWarning[]): DesktopStudioCue[] {
  const warningsByCue = warningMap(warnings);
  return cues.map((cue) => ({
    id: cue.id,
    startMs: cue.startMs,
    endMs: cue.endMs,
    text: cue.text,
    lines: [...cue.lines],
    warningCodes: warningsByCue.get(cue.id) ?? [],
    manuallyEdited: cue.words.length === 0,
    /**
     * Recién compuesto, nadie lo ha mirado todavía.
     *
     * Las marcas guardadas se vuelven a poner encima con `withReviewed` en el proceso principal, que
     * es el único que sabe qué proyecto abrió esta revisión. Aquí sería imposible: este módulo
     * compone desde las palabras y no conoce el disco. Empezar en `false` es además lo honesto —
     * afirmar «revisado» por omisión es el parte de buena salud falso que P1-03 prohíbe.
     */
    reviewed: false
  }));
}

/**
 * Un intervalo de habla utilizable, o `null`.
 *
 * **Uno corrupto se descarta y no tumba la revisión**, al revés que una palabra inválida, que sí
 * lanza. La diferencia no es de rigor sino de qué está en juego: una palabra es el texto que se va a
 * entregar y componerlo mal se ve en el archivo del cliente; un intervalo sólo alimenta una
 * sospecha, y perder la revisión entera de alguien por un número mal escrito en un campo auxiliar
 * cuesta muchísimo más que quedarse sin esa sospecha.
 */
function validateSpeechInterval(value: unknown): VadInterval | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const interval = value as Record<string, unknown>;
  const { startMs, endMs } = interval;
  if (typeof startMs !== "number" || !Number.isFinite(startMs) || startMs < 0) return null;
  if (typeof endMs !== "number" || !Number.isFinite(endMs) || endMs <= startMs) return null;
  return { startMs: Math.round(startMs), endMs: Math.round(endMs) };
}

/**
 * Los intervalos de habla del resultado, o `null` cuando no hay ninguno que valga.
 *
 * `null` significa «esta señal no existe en este resultado» y deja el carril del silencio en
 * `not-measured`. Y aquí quedarse sin ningún intervalo utilizable —porque el campo no venía, porque
 * no era una lista, porque eran demasiados o porque ninguno pasó la validación— es exactamente eso:
 * no hay medición contra la que comparar. Es la misma regla que el núcleo aplica a la confianza, que
 * declara `not-measured` cuando ni una sola palabra la trae.
 *
 * Devolver una lista vacía sería decir «el VAD midió y no encontró habla en ninguna parte», y con
 * eso **todas** las palabras del archivo caerían fuera del habla: un documento entero cubierto de
 * sospechas nacidas de la ausencia del dato y no de nada que pase en el audio.
 */
function readSpeechIntervals(value: unknown): VadInterval[] | null {
  if (!Array.isArray(value) || value.length > MAXIMUM_SPEECH_INTERVALS) return null;
  const intervals = value.map(validateSpeechInterval);
  // **Si uno solo no se entiende, no se usa ninguno.** Descartarlo y medir con los que quedan deja un
  // mapa del habla con un agujero, y todas las palabras que caían en ese tramo salen «fuera del
  // habla»: sospechas inventadas por un archivo mal leído, que es peor que no medir. Media medición
  // no es media respuesta; es una respuesta equivocada con aspecto de buena.
  if (intervals.some((interval) => interval === null)) return null;
  const usable = intervals.filter((interval): interval is VadInterval => interval !== null);
  return usable.length > 0 ? usable : null;
}

/**
 * Las pistas de un documento ya compuesto, cue por cue.
 *
 * **Los cues editados a mano quedan fuera del reparto, y no es un descuido.** Un cue congelado lleva
 * `words: []` porque lo escribió una persona (ver `toDesktopCues`), así que las palabras del motor
 * ya no respaldan su texto: decir «estas tres palabras vienen con poca confianza» sobre un texto que
 * alguien retecleó señalaría unas palabras que ahí ya no están. Ese cue no sale `clean` ni sale
 * `flagged` —no se le pudo mirar— y eso lo dice su lista de pistas vacía, sin ningún estado nuevo.
 *
 * Como sólo viajan al núcleo los tramos revisables, una palabra que caiga bajo un cue congelado no
 * encuentra cue y se descarta sola, sin inflar el recuento del carril. Los cues no se solapan, así
 * que no puede acabar contada en el de al lado.
 */
export function editorialReviewFor(
  cues: readonly DesktopStudioCue[],
  words: readonly WordTiming[],
  speechIntervals: readonly VadInterval[] | null
): { hints: EditorialHint[][]; lanes: EditorialLane[] } {
  const positions: number[] = [];
  const revisables: { startMs: number; endMs: number }[] = [];
  cues.forEach((cue, index) => {
    if (cue.manuallyEdited) return;
    positions.push(index);
    revisables.push({ startMs: cue.startMs, endMs: cue.endMs });
  });
  const review = reviewEditorially(revisables, words, speechIntervals);
  const hints: EditorialHint[][] = cues.map(() => []);
  review.perCue.forEach((cueHints, position) => {
    const target = positions[position];
    if (target !== undefined) hints[target] = cueHints;
  });
  /**
   * Cuántos cues quedaron fuera, y por qué el número viaja en vez de quedarse aquí.
   *
   * Sin ni uno que mirar, los dos carriles dicen `not-measured`: es cierto que no se encontró nada,
   * porque no había dónde buscar, y enseñar `clean` ahí sería el parte de buena salud falso que esta
   * tanda existe para no dar.
   *
   * Pero el caso **parcial** es el mismo defecto más pequeño, y es el que se coló: con un cue
   * revisable y quinientos escritos a mano, el núcleo devolvía `clean` y la interfaz lo enseñaba
   * como «se midió en todo el archivo y no salió nada». La primera mitad de esa frase es falsa. Por
   * eso el número de saltados viaja hasta la interfaz, que es quien hace la afirmación.
   */
  const skipped = cues.length - revisables.length;
  const lanes: EditorialLane[] = revisables.length === 0
    ? review.lanes.map((lane) => ({ kind: lane.kind, state: "not-measured" as const, cues: 0, skipped, unplaced: 0 }))
    : review.lanes.map((lane) => ({ ...lane, skipped }));
  return { hints, lanes };
}

function validateWord(value: unknown, mediaDurationMs: number): WordTiming {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new TypeError("El resultado contiene una palabra inválida.");
  }
  const word = value as Record<string, unknown>;
  if (typeof word.text !== "string" || word.text.trim().length === 0 || word.text.length > 1_024) {
    throw new TypeError("El resultado contiene texto de palabra inválido.");
  }
  const startMs = Math.round(finiteNumber(word.startMs, "El inicio de palabra"));
  const endMs = Math.round(finiteNumber(word.endMs, "El final de palabra"));
  if (endMs <= startMs || endMs > mediaDurationMs + 30_000) {
    throw new TypeError("El resultado contiene tiempos de palabra inválidos.");
  }
  const normalized: WordTiming = {
    text: word.text.trim(),
    startMs,
    endMs
  };
  if (typeof word.confidence === "number" && Number.isFinite(word.confidence)) {
    normalized.confidence = Math.max(0, Math.min(1, word.confidence));
  }
  return normalized;
}

export interface StudioSourceDocument {
  words: WordTiming[];
  cues: DesktopStudioCue[];
  warningCount: number;
  /** Las sospechas de cada cue, en el mismo orden. Vacía la de un cue sin ninguna (P1-03). */
  hints: EditorialHint[][];
  /** Los dos carriles con su estado. Siempre los dos, aunque no se hayan podido medir. */
  lanes: EditorialLane[];
  /** Cuántos cues venían del proyecto y salieron intactos. Cero cuando no había proyecto. */
  preserved: number;
}

/**
 * Con qué se transcribió el texto que se está revisando.
 *
 * Se lee del resultado normalizado y no de la pantalla porque el archivo es lo único que sigue ahí
 * meses después, y se arma con `transcriptionQaFacts` —el mismo constructor que usa el `.qa.json`
 * del trabajo— para que no existan dos maneras de describir el mismo texto.
 *
 * `null` cuando el resultado no declara un motor conocido, que es lo que pasa con un archivo de una
 * versión anterior: el `.qa.json` editado prefiere callar a afirmar una precisión que nadie escribió.
 */
function studioTranscriptionFacts(parsed: { provider?: unknown }): TranscriptionQaTranscription | null {
  if (parsed.provider !== "local" && parsed.provider !== "azure") return null;
  return transcriptionQaFacts(parsed.provider, undefined, parsed as unknown as TranscriptionResult);
}

export async function readStudioSource(
  normalizedPath: string,
  charactersPerLine: number,
  maxLines: number,
  mediaDurationMs: number,
  minGapMs: number,
  frozen: readonly FrozenCue[] = []
): Promise<StudioSourceDocument & {
  transcription: TranscriptionQaTranscription | null;
  /**
   * El habla que detectó el VAD, o `null` si este resultado no la trae.
   *
   * Sale de aquí para que el proceso principal la guarde en la sesión: recomponer vuelve a repartir
   * las palabras entre cues nuevos y tiene que recalcular las pistas, y sin este dato el carril del
   * silencio pasaría de decir algo a decir `not-measured` en cuanto alguien tocara el ancho de línea.
   */
  speechIntervals: VadInterval[] | null;
}> {
  const file = await stat(resolve(normalizedPath));
  if (!file.isFile() || file.size > MAXIMUM_NORMALIZED_BYTES) {
    throw new Error("El resultado normalizado no es válido para revisión.");
  }
  const parsed = JSON.parse(await readFile(resolve(normalizedPath), "utf8")) as {
    words?: unknown;
    provider?: unknown;
    speechIntervals?: unknown;
  };
  if (!Array.isArray(parsed.words) || parsed.words.length > MAXIMUM_WORDS) {
    throw new Error("El resultado normalizado no contiene palabras válidas.");
  }
  const words = parsed.words.map((word) => validateWord(word, mediaDurationMs));
  // El normalizado es `JSON.stringify(result)` entero, así que el habla detectada ya está en disco y
  // no hay que pedirle nada al worker: basta leerla de donde el motor local la dejó.
  const speechIntervals = readSpeechIntervals(parsed.speechIntervals);
  return {
    ...recomposeStudioSource(words, charactersPerLine, maxLines, mediaDurationMs, minGapMs, frozen, speechIntervals),
    transcription: studioTranscriptionFacts(parsed),
    speechIntervals
  };
}

/**
 * Recompone **alrededor** de lo que el usuario fijó a mano.
 *
 * Sin `frozen` es exactamente lo de antes: componer desde las palabras. Con él, los tramos editados
 * quedan intactos y sólo se vuelve a componer el resto, que es lo que permite cambiar caracteres por
 * línea a mitad de una revisión sin elegir entre los parámetros nuevos y el trabajo ya hecho.
 *
 * **Las pistas se recalculan aquí, con los cues recién compuestos.** Recomponer mueve los bordes, y
 * los bordes son los que deciden qué palabras caen dentro de cada cue: reutilizar las de antes
 * colgaría cada sospecha de un cue que no es el suyo.
 *
 * `speechIntervals` es opcional y su ausencia vale `null`, o sea `not-measured`. Es al revés que
 * `minGapMs`, que es obligatorio: allí el valor por defecto producía tiempos falsos y por eso el
 * compilador obliga a pasarlo; aquí lo peor que hace olvidarlo es no afirmar nada, que es la
 * respuesta segura. Un `[]` por defecto sí sería grave —diría «el VAD no encontró habla» y señalaría
 * el documento entero—, y por eso no lo es.
 */
export function recomposeStudioSource(
  words: readonly WordTiming[],
  charactersPerLine: number,
  maxLines: number,
  mediaDurationMs: number,
  minGapMs: number,
  frozen: readonly FrozenCue[] = [],
  speechIntervals: readonly VadInterval[] | null = null
): StudioSourceDocument {
  const composition = recomposeAroundEdits(
    words,
    frozen,
    studioConfig(charactersPerLine, maxLines, mediaDurationMs, minGapMs)
  );
  const cues = toDesktopCues(composition.cues, composition.warnings);
  return {
    words: [...words],
    cues,
    warningCount: composition.warnings.length,
    ...editorialReviewFor(cues, words, speechIntervals),
    preserved: composition.preserved
  };
}

function validateEditedCues(
  value: unknown,
  charactersPerLine: number,
  maxLines: number,
  mediaDurationMs: number,
  minGapMs: number
): { cues: SubtitleCue[]; warnings: SubtitleWarning[] } {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAXIMUM_CUES) {
    throw new TypeError("La lista de subtítulos editados no es válida.");
  }
  const cues: SubtitleCue[] = value.map((candidate, index) => {
    if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) {
      throw new TypeError("Uno de los subtítulos editados no es válido.");
    }
    const item = candidate as Record<string, unknown>;
    const text = typeof item.text === "string" ? item.text.replace(/\r\n?/gu, "\n").trim() : "";
    if (!text || text.length > 20_000) throw new TypeError("El texto de un subtítulo no es válido.");
    const startMs = Math.round(finiteNumber(item.startMs, "El inicio del subtítulo"));
    const endMs = Math.round(finiteNumber(item.endMs, "El final del subtítulo"));
    if (endMs <= startMs || endMs > mediaDurationMs) {
      throw new TypeError("Los tiempos de un subtítulo no son válidos.");
    }
    const explicitLines = text.split("\n").map((line) => line.trim()).filter(Boolean);
    const flattened = explicitLines.join(" ");
    const lines = explicitLines.length > 1 && explicitLines.length <= maxLines
      ? explicitLines
      : wrapWords(flattened.split(/\s+/u), charactersPerLine, maxLines) ?? [flattened];
    return {
      id: index + 1,
      startMs,
      endMs,
      text: flattened,
      lines,
      words: []
    };
  });
  for (let index = 1; index < cues.length; index += 1) {
    if (cues[index]!.startMs <= cues[index - 1]!.endMs) {
      throw new Error(`El subtítulo ${index + 1} se solapa con el anterior.`);
    }
  }
  return {
    cues,
    warnings: validateCues(cues, studioConfig(charactersPerLine, maxLines, mediaDurationMs, minGapMs))
  };
}

interface EditedStudioPaths {
  srtPath: string;
  textPath: string;
  vttPath: string;
  jsonPath: string;
  qaPath: string;
}

async function availableEditedPath(outputDirectory: string, sourcePath: string): Promise<EditedStudioPaths> {
  const directory = resolve(outputDirectory);
  const stem = sanitizeBaseName(basename(sourcePath));
  for (let copy = 1; copy < 10_000; copy += 1) {
    const suffix = copy === 1 ? " - editado" : ` - editado (${copy})`;
    const srtPath = join(directory, `${stem}${suffix}.srt`);
    const textPath = join(directory, `${stem}${suffix}.txt`);
    const vttPath = join(directory, `${stem}${suffix}.vtt`);
    const jsonPath = join(directory, `${stem}${suffix}.json`);
    const qaPath = join(directory, `${stem}${suffix}.qa.json`);
    const occupied = await Promise.all(
      [srtPath, textPath, vttPath, jsonPath, qaPath].map((path) => access(path).then(() => true).catch(() => false))
    );
    if (!occupied.some(Boolean)) return { srtPath, textPath, vttPath, jsonPath, qaPath };
  }
  throw new Error("No se pudo encontrar un nombre disponible para la exportación editada.");
}

function normalizedStudioFormats(value: readonly DesktopStudioSaveFormat[] | undefined): DesktopStudioSaveFormat[] {
  const formats = [...new Set(value ?? ["srt"])]
    .filter((format): format is DesktopStudioSaveFormat =>
      format === "srt" || format === "text" || format === "vtt" || format === "json"
    );
  if (formats.length === 0) throw new TypeError("Selecciona al menos un formato para guardar.");
  return formats;
}

function serializeStudioText(cues: readonly SubtitleCue[]): string {
  return `${cues.map((cue) => cue.text.trim()).filter(Boolean).join("\n\n")}\n`;
}

function formatVttTime(milliseconds: number): string {
  const safe = Math.max(0, Math.round(milliseconds));
  const hours = Math.floor(safe / 3_600_000);
  const minutes = Math.floor((safe % 3_600_000) / 60_000);
  const seconds = Math.floor((safe % 60_000) / 1_000);
  const millis = safe % 1_000;
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}.${String(millis).padStart(3, "0")}`;
}

export function serializeStudioVtt(cues: readonly SubtitleCue[]): string {
  const body = cues.map((cue) => [
    String(cue.id),
    `${formatVttTime(cue.startMs)} --> ${formatVttTime(cue.endMs)}`,
    ...cue.lines,
    ""
  ].join("\r\n")).join("\r\n");
  return `WEBVTT\r\n\r\n${body}`;
}

export async function saveEditedStudioOutputs(options: {
  outputDirectory: string;
  sourcePath: string;
  cues: unknown;
  charactersPerLine: number;
  maxLines: number;
  mediaDurationMs: number;
  /** La misma con la que se compuso lo que se está revisando; ver `studioConfig`. */
  minGapMs: number;
  formats?: readonly DesktopStudioSaveFormat[];
  words?: readonly WordTiming[];
  /**
   * Con qué se transcribió lo que se está entregando, tal como lo declaró el trabajo.
   *
   * Este `.qa.json` es el ÚNICO que acaba junto al archivo entregado —el del trabajo se queda en
   * `artifacts`, dentro de la aplicación, y encima caduca con la política de retención—, así que era
   * justo el que callaba el dato. Sin esto, el argumento para dejar encendida la bajada automática
   * («lo que salga con la precisión reducida queda anotado en el archivo entregado») era falso.
   */
  transcription?: TranscriptionQaTranscription;
}): Promise<StudioOutputResult> {
  const { cues, warnings } = validateEditedCues(
    options.cues,
    options.charactersPerLine,
    options.maxLines,
    options.mediaDurationMs,
    options.minGapMs
  );
  const formats = normalizedStudioFormats(options.formats);
  await mkdir(resolve(options.outputDirectory), { recursive: true });
  const paths = await availableEditedPath(options.outputDirectory, options.sourcePath);
  const createdPaths: string[] = [];
  try {
    if (formats.includes("srt")) {
      await writeFile(paths.srtPath, serializeSrt(cues), { encoding: "utf8", flag: "wx" });
      createdPaths.push(paths.srtPath);
    }
    if (formats.includes("text")) {
      await writeFile(paths.textPath, serializeStudioText(cues), { encoding: "utf8", flag: "wx" });
      createdPaths.push(paths.textPath);
    }
    if (formats.includes("vtt")) {
      await writeFile(paths.vttPath, serializeStudioVtt(cues), { encoding: "utf8", flag: "wx" });
      createdPaths.push(paths.vttPath);
    }
    if (formats.includes("json")) {
      await writeFile(paths.jsonPath, `${JSON.stringify({
        formatVersion: 1,
        editedAt: new Date().toISOString(),
        durationMs: options.mediaDurationMs,
        layout: {
          charactersPerLine: options.charactersPerLine,
          maxLines: options.maxLines,
          minGapMs: options.minGapMs
        },
        cues: cues.map((cue) => ({
          id: cue.id,
          startMs: cue.startMs,
          endMs: cue.endMs,
          text: cue.text,
          lines: cue.lines
        })),
        words: (options.words ?? []).map((word) => ({
          text: word.text,
          startMs: word.startMs,
          endMs: word.endMs,
          ...(typeof word.confidence === "number" ? { confidence: word.confidence } : {})
        })),
        warnings
      }, null, 2)}\n`, { encoding: "utf8", flag: "wx" });
      createdPaths.push(paths.jsonPath);
    }
    await writeFile(paths.qaPath, `${JSON.stringify({
      editedAt: new Date().toISOString(),
      formats,
      charactersPerLine: options.charactersPerLine,
      maxLines: options.maxLines,
      // Contra qué separación se comprobaron estos avisos: sin el dato, el QA no describe el archivo.
      minGapMs: options.minGapMs,
      cueCount: cues.length,
      warnings,
      // Ausente cuando el resultado revisado no lo declaraba. Escribir aquí «float16» por defecto
      // sería inventar en el archivo entregado justo el dato que este bloque existe para no inventar.
      ...(options.transcription ? { transcription: options.transcription } : {})
    }, null, 2)}\n`, { encoding: "utf8", flag: "wx" });
    createdPaths.push(paths.qaPath);
  } catch (error) {
    await Promise.all(createdPaths.map((path) => unlink(path).catch(() => undefined)));
    throw error;
  }
  return {
    srtPath: formats.includes("srt") ? paths.srtPath : null,
    textPath: formats.includes("text") ? paths.textPath : null,
    vttPath: formats.includes("vtt") ? paths.vttPath : null,
    jsonPath: formats.includes("json") ? paths.jsonPath : null,
    qaPath: paths.qaPath,
    cueCount: cues.length,
    warningCount: warnings.length
  };
}

export async function saveEditedStudioSrt(
  options: Omit<Parameters<typeof saveEditedStudioOutputs>[0], "formats">
): Promise<StudioOutputResult & { srtPath: string }> {
  const result = await saveEditedStudioOutputs({ ...options, formats: ["srt"] });
  if (!result.srtPath) throw new Error("No se generó el SRT editado.");
  return { ...result, srtPath: result.srtPath };
}

export async function createWaveformDataUrl(options: {
  sourcePath: string;
  outputPath: string;
  trackOrdinal: number;
  channelIndex: number | null;
  startSeconds: number;
  durationSeconds: number;
}): Promise<string> {
  const outputPath = resolve(options.outputPath);
  await mkdir(dirname(outputPath), { recursive: true });
  try {
    await access(outputPath);
  } catch {
    const ffmpeg = await resolveMediaBinary("ffmpeg");
    const channelFilter = options.channelIndex === null
      ? "aformat=channel_layouts=mono"
      : `pan=mono|c0=c${options.channelIndex}`;
    const filter = `[0:a:${options.trackOrdinal}]${channelFilter},showwavespic=s=2200x180:split_channels=0:colors=0x78B08B[wave]`;
    const command = await runCommand(ffmpeg, [
      "-hide_banner", "-loglevel", "error", "-y",
      "-ss", String(options.startSeconds),
      "-t", String(options.durationSeconds),
      "-i", resolve(options.sourcePath),
      "-filter_complex", filter,
      "-map", "[wave]",
      "-frames:v", "1",
      outputPath
    ]);
    if (command.exitCode !== 0) {
      throw new Error(`No se pudo generar la forma de onda: ${commandFailureDetail(command.stderr)}`);
    }
  }
  return `data:image/png;base64,${(await readFile(outputPath)).toString("base64")}`;
}
