import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { canReuseTranscribedPrecision, isTranscriptionPrecision } from "../../provider-contracts/src/index.js";
import type {
  ProviderId,
  TranscriptionPrecision,
  TranscriptSegment,
  TranscriptionResult,
  VadInterval,
  WordTiming
} from "../../provider-contracts/src/index.js";

export const DEFAULT_TRANSCRIPTION_BLOCK_MS = 10 * 60 * 1_000;
const CHECKPOINT_SCHEMA_VERSION = 1;

export interface TranscriptionBlock {
  index: number;
  startMs: number;
  durationMs: number;
}

export interface CompletedTranscriptionBlock {
  block: TranscriptionBlock;
  result: TranscriptionResult;
}

interface BlockCheckpoint {
  schemaVersion: number;
  completedAt: string;
  block: TranscriptionBlock;
  provider: ProviderId;
  locale: string;
  result: TranscriptionResult;
}

export function planTranscriptionBlocks(
  durationMs: number,
  maximumBlockMs = DEFAULT_TRANSCRIPTION_BLOCK_MS
): TranscriptionBlock[] {
  if (!Number.isFinite(durationMs) || durationMs <= 0) {
    throw new RangeError("La duración total debe ser mayor que cero.");
  }
  if (!Number.isFinite(maximumBlockMs) || maximumBlockMs <= 0) {
    throw new RangeError("La duración máxima del bloque debe ser mayor que cero.");
  }
  const total = Math.ceil(durationMs);
  const maximum = Math.floor(maximumBlockMs);
  const blocks: TranscriptionBlock[] = [];
  for (let startMs = 0, index = 0; startMs < total; startMs += maximum, index += 1) {
    blocks.push({
      index,
      startMs,
      durationMs: Math.min(maximum, total - startMs)
    });
  }
  return blocks;
}

function offsetWord(word: WordTiming, offsetMs: number): WordTiming {
  return {
    ...word,
    startMs: word.startMs + offsetMs,
    endMs: word.endMs + offsetMs
  };
}

function offsetSegment(segment: TranscriptSegment, offsetMs: number): TranscriptSegment {
  return {
    ...segment,
    startMs: segment.startMs + offsetMs,
    endMs: segment.endMs + offsetMs,
    words: segment.words.map((word) => offsetWord(word, offsetMs))
  };
}

function offsetInterval(interval: VadInterval, offsetMs: number): VadInterval {
  return {
    startMs: interval.startMs + offsetMs,
    endMs: interval.endMs + offsetMs
  };
}

export function offsetTranscriptionResult(result: TranscriptionResult, offsetMs: number): TranscriptionResult {
  if (!Number.isFinite(offsetMs) || offsetMs < 0) throw new RangeError("El offset del bloque no es válido.");
  return {
    ...result,
    words: result.words.map((word) => offsetWord(word, offsetMs)),
    segments: result.segments.map((segment) => offsetSegment(segment, offsetMs)),
    ...(result.speechIntervals
      ? { speechIntervals: result.speechIntervals.map((interval) => offsetInterval(interval, offsetMs)) }
      : {})
  };
}

export function mergeTranscriptionBlocks(completed: CompletedTranscriptionBlock[]): TranscriptionResult {
  if (completed.length === 0) throw new Error("No hay bloques de transcripción para consolidar.");
  const ordered = [...completed].sort((left, right) => left.block.index - right.block.index);
  const first = ordered[0]!.result;
  if (ordered.some(({ result }) => result.provider !== first.provider || result.language !== first.language)) {
    throw new Error("No se pueden consolidar bloques de proveedores o idiomas diferentes.");
  }
  const offsetResults = ordered.map(({ block, result }) => offsetTranscriptionResult(result, block.startMs));
  const peakValues = offsetResults
    .map((result) => result.metrics.peakVramMiB)
    .filter((value): value is number => value !== null);
  const hasSpeechIntervals = offsetResults.some((result) => result.speechIntervals !== undefined);
  return {
    provider: first.provider,
    language: first.language,
    text: offsetResults.map((result) => result.text.trim()).filter(Boolean).join(" "),
    words: offsetResults.flatMap((result) => result.words).sort((left, right) => left.startMs - right.startMs),
    segments: offsetResults.flatMap((result) => result.segments).sort((left, right) => left.startMs - right.startMs),
    ...(hasSpeechIntervals
      ? { speechIntervals: offsetResults.flatMap((result) => result.speechIntervals ?? []) }
      : {}),
    metrics: {
      elapsedMs: offsetResults.reduce((sum, result) => sum + result.metrics.elapsedMs, 0),
      peakVramMiB: peakValues.length > 0 ? Math.max(...peakValues) : null,
      estimatedCostUsd: offsetResults.reduce((sum, result) => sum + result.metrics.estimatedCostUsd, 0),
      stages: offsetResults.flatMap((result, blockIndex) => result.metrics.stages.map((stage) => ({
        ...stage,
        stage: `block_${String(blockIndex + 1).padStart(4, "0")}:${stage.stage}`
      })))
    },
    metadata: {
      longForm: {
        blockDurationMs: DEFAULT_TRANSCRIPTION_BLOCK_MS,
        blockCount: ordered.length,
        blocks: ordered.map(({ block, result }) => ({
          index: block.index,
          startMs: block.startMs,
          durationMs: block.durationMs,
          wordCount: result.words.length,
          metadata: result.metadata
        }))
      }
    }
  };
}

function sameBlock(left: TranscriptionBlock, right: TranscriptionBlock): boolean {
  return left.index === right.index && left.startMs === right.startMs && left.durationMs === right.durationMs;
}

function looksLikeResult(value: unknown): value is TranscriptionResult {
  if (!value || typeof value !== "object") return false;
  const result = value as Partial<TranscriptionResult>;
  return (result.provider === "local" || result.provider === "azure")
    && typeof result.language === "string"
    && typeof result.text === "string"
    && Array.isArray(result.words)
    && Array.isArray(result.segments)
    && Boolean(result.metrics && typeof result.metrics === "object");
}

/**
 * Si un bloque ya terminado sirve para un trabajo que pide `requested`.
 *
 * Un bloque guardado con menos bits de los que ahora se piden **no es el mismo trabajo**: devolverlo
 * entrega una calidad que nadie pidió y, peor, la entrega mezclada con la de los bloques que sí se
 * transcriban ahora. Al revés no hay problema: un bloque hecho en float16 vale para quien pide nf4,
 * y volver a transcribirlo sólo gastaría tarjeta para empeorarlo.
 *
 * Los fragmentos que no declaran precisión —checkpoints anteriores a ese campo— se aceptan: cuando
 * se escribieron el motor sólo sabía cargar float16, así que no pueden ser menos fieles de lo que
 * hoy se pide. Lo que sí queda es el recuento, que llega al archivo entregado.
 */
export function blockPrecisionIsReusable(
  result: TranscriptionResult,
  requested: TranscriptionPrecision
): boolean {
  return transcriptionPrecisionUsage(result).used.every((used) => canReuseTranscribedPrecision(used, requested));
}

/**
 * Lee un bloque terminado, o `null` si no sirve para este trabajo.
 *
 * `requestedPrecision` es la precisión con la que este trabajo va a transcribir lo que le falte.
 * **La ruta local tiene que pasarla siempre**: sin ella, un trabajo relanzado en «calidad máxima»
 * reutiliza los bloques que otra ejecución dejó en nf4 y entrega un archivo mezclado sin que nada
 * lo delate. Se deja opcional porque Azure no tiene precisión que comparar y porque un bloque de
 * antes de este campo no declara ninguna, no porque omitirla sea inocuo.
 */
export async function readCompletedBlock(
  path: string,
  block: TranscriptionBlock,
  provider: ProviderId,
  locale: string,
  /**
   * Con cuántos bits se está pidiendo transcribir, para no reutilizar un bloque hecho con menos.
   *
   * **Sin valor por defecto a propósito.** Lo tenía —`= null`, es decir «no compruebes»— y así fue
   * como la CLI se quedó sin la comprobación: quien añadió el guardián lo cableó en la ruta de
   * escritorio y el valor por defecto dejó el otro camino intacto y en verde. Un guardián que se
   * puede omitir olvidándose de un argumento no es un guardián. `null` sigue siendo legítimo —un
   * proveedor sin precisión, como Azure— pero hay que escribirlo.
   */
  requestedPrecision: TranscriptionPrecision | null
): Promise<TranscriptionResult | null> {
  try {
    const checkpoint = JSON.parse(await readFile(path, "utf8")) as Partial<BlockCheckpoint>;
    if (
      checkpoint.schemaVersion !== CHECKPOINT_SCHEMA_VERSION
      || checkpoint.provider !== provider
      || checkpoint.locale !== locale
      || !checkpoint.block
      || !sameBlock(checkpoint.block, block)
      || !looksLikeResult(checkpoint.result)
      || checkpoint.result.provider !== provider
      || checkpoint.result.language !== locale
    ) return null;
    // El archivo NO se borra, y aquí conviene ser exacto sobre qué protege eso y qué no.
    //
    // No borrarlo es lo correcto en esta función: decidir que un bloque no sirve para ESTE trabajo
    // no autoriza a destruir el trabajo de otro (invariante 10). Pero **no es una garantía de que
    // sobreviva**: la carpeta reanudable se nombra con una huella que no incluye la precisión, así
    // que el trabajo que ahora rechaza este bloque va a escribir el suyo encima en cuanto lo
    // termine. Quien lea esto buscando esa garantía tiene que saber que no está aquí.
    //
    // Se deja así a propósito en vez de meter la precisión en la huella: duplicaría la carpeta de
    // checkpoints por cada precisión, y el caso que importa —bajar a nf4 por falta de memoria y
    // volver a subir— reutiliza lo de float16 sin problema porque es más fiel que lo que se pide.
    if (requestedPrecision && !blockPrecisionIsReusable(checkpoint.result, requestedPrecision)) return null;
    return checkpoint.result;
  } catch {
    return null;
  }
}

export async function writeCompletedBlock(
  path: string,
  block: TranscriptionBlock,
  result: TranscriptionResult
): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const checkpoint: BlockCheckpoint = {
    schemaVersion: CHECKPOINT_SCHEMA_VERSION,
    completedAt: new Date().toISOString(),
    block,
    provider: result.provider,
    locale: result.language,
    result
  };
  const temporary = `${path}.${process.pid}.tmp`;
  await writeFile(temporary, `${JSON.stringify(checkpoint, null, 2)}\n`, "utf8");
  await rename(temporary, path);
}

export interface TranscriptionPrecisionUsage {
  /** Precisiones que de verdad produjeron texto, en el orden en que aparecieron. */
  used: TranscriptionPrecision[];
  /**
   * Las que se pidieron. Es una lista y no un valor porque el dato vive en cada bloque y consolidar
   * no puede decidir cuál de dos es la verdadera: si aparecieran dos, el archivo debe decir dos.
   */
  requested: TranscriptionPrecision[];
  /**
   * Fragmentos que no declaran con cuál se hicieron: checkpoints anteriores a este campo, y también
   * los que declaran algo que este motor no sabe cargar.
   */
  fragmentsWithoutPrecision: number;
}

function readPrecisionUsage(
  metadata: Record<string, unknown> | undefined,
  usage: TranscriptionPrecisionUsage
): void {
  if (!metadata) return;
  const declared = metadata.transcriptionPrecisions;
  if (Array.isArray(declared)) {
    for (const value of declared) {
      if (isTranscriptionPrecision(value)) {
        if (!usage.used.includes(value)) usage.used.push(value);
        continue;
      }
      // Una precisión que no se reconoce —un checkpoint corrupto o escrito por otra versión— se
      // CUENTA, no se descarta. Filtrarla en silencio dejaba un archivo entregado afirmando que todo
      // salió con las precisiones que sí se reconocieron, que es exactamente la invención que este
      // bloque existe para evitar.
      usage.fragmentsWithoutPrecision += 1;
    }
  }
  const requested = metadata.transcriptionPrecisionRequested;
  if (isTranscriptionPrecision(requested) && !usage.requested.includes(requested)) {
    usage.requested.push(requested);
  }
  const unknown = metadata.transcriptionFragmentsWithoutPrecision;
  if (typeof unknown === "number" && Number.isFinite(unknown) && unknown > 0) {
    usage.fragmentsWithoutPrecision += Math.round(unknown);
  }
}

/**
 * Con qué precisión se transcribió de verdad un resultado, bloque a bloque.
 *
 * Sirve para lo único que importa aquí: que el archivo entregado pueda decir con qué se hizo. Un
 * trabajo largo son varios bloques y cada uno pudo acabar con una precisión distinta —basta con que
 * la GPU se llenara a mitad y la escalera bajara los bits en uno solo—, así que quedarse con la del
 * último bloque afirmaría sobre el archivo entero algo que sólo vale para su final.
 *
 * Lee de `longForm.blocks[].metadata` cuando el resultado está consolidado y de la metadata suelta
 * cuando es de un bloque único, para que sirva igual en la ruta de escritorio y en la CLI.
 */
export function transcriptionPrecisionUsage(result: TranscriptionResult): TranscriptionPrecisionUsage {
  const usage: TranscriptionPrecisionUsage = { used: [], requested: [], fragmentsWithoutPrecision: 0 };
  const longForm = result.metadata?.longForm as { blocks?: unknown } | undefined;
  const blocks = Array.isArray(longForm?.blocks) ? longForm.blocks : null;
  if (blocks) {
    for (const block of blocks) {
      readPrecisionUsage((block as { metadata?: Record<string, unknown> })?.metadata, usage);
    }
    return usage;
  }
  readPrecisionUsage(result.metadata as Record<string, unknown> | undefined, usage);
  return usage;
}
