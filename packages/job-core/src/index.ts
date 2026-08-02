import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import type {
  ProviderId,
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

export async function readCompletedBlock(
  path: string,
  block: TranscriptionBlock,
  provider: ProviderId,
  locale: string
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
