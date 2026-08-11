export type ProviderId = "azure" | "local";

/** Technical identifiers shared by the runtime and the UI so displayed models cannot drift from the defaults in use. */
export const TRANSCRIPTION_MODEL_CATALOG = {
  local: {
    vad: "Silero VAD",
    transcription: "CohereLabs/cohere-transcribe-03-2026",
    alignment: "Qwen/Qwen3-ForcedAligner-0.6B-hf"
  },
  azure: {
    transcription: "Azure Speech base model",
    api: "Batch Transcription API",
    apiVersion: "2025-10-15"
  }
} as const;

export interface WordTiming {
  text: string;
  startMs: number;
  endMs: number;
  confidence?: number;
}

export interface TranscriptSegment {
  text: string;
  startMs: number;
  endMs: number;
  words: WordTiming[];
  confidence?: number;
}

export interface StageMetric {
  stage: string;
  elapsedMs: number;
  peakVramMiB?: number;
}

export interface VadInterval {
  startMs: number;
  endMs: number;
}

export interface ProviderMetrics {
  elapsedMs: number;
  peakVramMiB: number | null;
  estimatedCostUsd: number;
  stages: StageMetric[];
}

export interface TranscriptionResult {
  provider: ProviderId;
  language: string;
  text: string;
  words: WordTiming[];
  segments: TranscriptSegment[];
  speechIntervals?: VadInterval[];
  metrics: ProviderMetrics;
  metadata: Record<string, unknown>;
}

export interface TranscriptionRequest {
  audioPath: string;
  durationMs: number;
  locale: string;
  artifactDirectory: string;
  signal?: AbortSignal;
  onProgress?: (event: ProviderProgress) => void;
}

export interface ProviderProgress {
  provider: ProviderId;
  stage: string;
  fraction: number | null;
  detail?: string;
  /**
   * Código estable de un aviso que merece quedar registrado, hoy sólo los reintentos de la
   * política de memoria: `gpu_memory_retry` y `alignment_memory_retry`.
   *
   * Existe porque el registro por trabajo tiene que distinguir un reintento de una línea de
   * progreso cualquiera, y hacerlo buscando frases dentro de `detail` sería atarse a un texto en
   * español que existe para leerse, no para analizarse: cambiar una palabra del aviso dejaría el
   * registro mudo sin que nada fallara.
   */
  code?: string;
}

export interface TranscriptionProvider {
  readonly id: ProviderId;
  transcribe(request: TranscriptionRequest): Promise<TranscriptionResult>;
}

export function normalizeWord(word: WordTiming): WordTiming {
  const text = String(word.text ?? "").trim();
  const startMs = Math.max(0, Math.round(Number(word.startMs)));
  const endMs = Math.max(startMs + 1, Math.round(Number(word.endMs)));
  const normalized: WordTiming = { text, startMs, endMs };
  if (Number.isFinite(word.confidence)) normalized.confidence = Number(word.confidence);
  return normalized;
}

function lexicalToken(text: string): string {
  return text
    .normalize("NFKC")
    .toLocaleLowerCase("es")
    .replace(/[^\p{L}\p{N}]+/gu, "");
}

/**
 * Transfers punctuation from each provider segment to its word-timed tokens.
 * Forced aligners commonly return the same lexical tokens without punctuation.
 */
export function restoreSegmentPunctuation(result: TranscriptionResult): TranscriptionResult {
  let restoredSegments = 0;
  const segments = result.segments.map((segment) => {
    const sourceTokens = segment.text.trim().split(/\s+/).filter(Boolean);
    const canRestore = sourceTokens.length === segment.words.length
      && sourceTokens.every((token, index) => lexicalToken(token) === lexicalToken(segment.words[index]?.text ?? ""));
    if (!canRestore) return segment;
    restoredSegments += 1;
    return {
      ...segment,
      words: segment.words.map((word, index) => ({ ...word, text: sourceTokens[index]! }))
    };
  });
  const segmentWords = segments.flatMap((segment) => segment.words);
  const words = segmentWords.length === result.words.length ? segmentWords : result.words;
  return {
    ...result,
    words,
    segments,
    metadata: { ...result.metadata, punctuationRestoredSegments: restoredSegments }
  };
}

export function normalizeTranscript(result: TranscriptionResult): TranscriptionResult {
  const words = result.words
    .map(normalizeWord)
    .filter((word) => word.text.length > 0)
    .sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs);
  return { ...result, text: words.map((word) => word.text).join(" "), words };
}

/**
 * Produces a readable transcript without timestamps. Provider segment text is
 * preferred because it retains punctuation that may not exist on aligned words.
 */
export function transcriptToPlainText(result: TranscriptionResult): string {
  const segmented = result.segments
    .map((segment) => segment.text.trim())
    .filter(Boolean)
    .join(" ");
  const fallback = result.text.trim() || result.words.map((word) => word.text).join(" ");
  const text = (segmented || fallback)
    .replace(/\s+/gu, " ")
    .trim();
  return text ? `${text}\n` : "";
}
