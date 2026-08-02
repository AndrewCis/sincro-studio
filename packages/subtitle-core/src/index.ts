import type { WordTiming } from "../../provider-contracts/src/index.js";

export interface SubtitleConfig {
  maxCharactersPerLine: number;
  maxLines: number;
  minDurationMs: number;
  maxDurationMs: number;
  maxCharactersPerSecond: number;
  pauseBreakMs: number;
  mediaDurationMs?: number;
}

export const DEFAULT_SUBTITLE_CONFIG: SubtitleConfig = {
  maxCharactersPerLine: 42,
  maxLines: 2,
  minDurationMs: 1_000,
  maxDurationMs: 7_000,
  maxCharactersPerSecond: 17,
  pauseBreakMs: 650
};

/** Avoids flagging harmless rounding-level deviations above the editorial target. */
export const READING_SPEED_WARNING_MARGIN = 1;

export interface SubtitleWarning {
  code: "line_too_long" | "reading_speed" | "duration" | "overlap" | "empty" | "past_media";
  cueId: number;
  message: string;
}

export interface SubtitleCue {
  id: number;
  startMs: number;
  endMs: number;
  lines: string[];
  text: string;
  words: WordTiming[];
}

export interface CompositionResult {
  cues: SubtitleCue[];
  warnings: SubtitleWarning[];
  srt: string;
}

export function readingCharacterCount(text: string): number {
  return [...text].filter((character) => /[\p{L}\p{N}]/u.test(character)).length;
}

export function subtitleReadingSpeed(text: string, durationMs: number): number {
  if (!Number.isFinite(durationMs) || durationMs <= 0) return Number.POSITIVE_INFINITY;
  return readingCharacterCount(text) / (durationMs / 1_000);
}

function isSentenceEnd(text: string): boolean {
  return /[.!?…][”’"')\]]?$/.test(text);
}

function lineLength(tokens: string[]): number {
  return tokens.join(" ").length;
}

/** Deterministic line breaking: minimize raggedness and prefer punctuation at a line end. */
export function wrapWords(tokens: string[], maxCharacters: number, maxLines = 2): string[] | null {
  if (tokens.length === 0) return [];
  const memo = new Map<string, { lines: string[]; score: number } | null>();

  function visit(index: number, remainingLines: number): { lines: string[]; score: number } | null {
    const key = `${index}:${remainingLines}`;
    if (memo.has(key)) return memo.get(key) ?? null;
    if (index === tokens.length) return { lines: [], score: 0 };
    if (remainingLines === 0) return null;

    let best: { lines: string[]; score: number } | null = null;
    for (let end = index + 1; end <= tokens.length; end += 1) {
      const slice = tokens.slice(index, end);
      const length = lineLength(slice);
      const indivisible = slice.length === 1 && length > maxCharacters;
      if (length > maxCharacters && !indivisible) break;
      const tail = visit(end, remainingLines - 1);
      if (!tail) continue;
      const unused = Math.max(0, maxCharacters - Math.min(length, maxCharacters));
      const punctuationBonus = isSentenceEnd(slice.at(-1) ?? "") ? -Math.floor(maxCharacters * 0.35) : 0;
      const score = unused * unused + punctuationBonus + tail.score;
      if (!best || score < best.score) best = { lines: [slice.join(" "), ...tail.lines], score };
    }
    memo.set(key, best);
    return best;
  }

  return visit(0, maxLines)?.lines ?? null;
}

function validateConfig(config: SubtitleConfig): void {
  if (!Number.isInteger(config.maxCharactersPerLine) || config.maxCharactersPerLine < 1 || config.maxCharactersPerLine > 80) {
    throw new RangeError("Los caracteres por línea deben ser un entero entre 1 y 80.");
  }
  if (!Number.isInteger(config.maxLines) || config.maxLines < 1 || config.maxLines > 4) {
    throw new RangeError("El máximo de líneas debe ser un entero entre 1 y 4.");
  }
  if (config.minDurationMs < 1 || config.maxDurationMs < config.minDurationMs) {
    throw new RangeError("El intervalo de duración de cues no es válido.");
  }
}

function shouldBreakBefore(current: WordTiming[], next: WordTiming, config: SubtitleConfig): boolean {
  if (current.length === 0) return false;
  const first = current[0];
  const previous = current.at(-1);
  if (!first || !previous) return false;
  const candidate = [...current, next];
  if (!wrapWords(candidate.map((word) => word.text), config.maxCharactersPerLine, config.maxLines)) return true;
  if (next.endMs - first.startMs > config.maxDurationMs) return true;
  const currentDuration = previous.endMs - first.startMs;
  const pause = next.startMs - previous.endMs;
  if (pause >= config.pauseBreakMs && currentDuration >= config.minDurationMs) return true;
  const used = current.map((word) => word.text).join(" ").length;
  const capacity = config.maxCharactersPerLine * config.maxLines;
  return isSentenceEnd(previous.text) && currentDuration >= config.minDurationMs && (pause >= 250 || used >= capacity * 0.58);
}

function toRawGroups(words: WordTiming[], config: SubtitleConfig): WordTiming[][] {
  const groups: WordTiming[][] = [];
  let current: WordTiming[] = [];
  for (const word of words) {
    if (shouldBreakBefore(current, word, config)) {
      groups.push(current);
      current = [];
    }
    current.push(word);
  }
  if (current.length > 0) groups.push(current);
  return groups;
}

function buildCues(groups: WordTiming[][], config: SubtitleConfig): SubtitleCue[] {
  const cues: SubtitleCue[] = [];
  for (let index = 0; index < groups.length; index += 1) {
    const words = groups[index] ?? [];
    const first = words[0];
    const last = words.at(-1);
    if (!first || !last) continue;
    const nextFirst = groups[index + 1]?.[0];
    const previous = cues.at(-1);
    const startMs = Math.max(first.startMs, previous ? previous.endMs + 1 : 0);
    const maximumEnd = Math.min(
      startMs + config.maxDurationMs,
      nextFirst ? nextFirst.startMs - 1 : (config.mediaDurationMs ?? Number.POSITIVE_INFINITY)
    );
    const desiredEnd = Math.max(last.endMs, startMs + config.minDurationMs);
    const endMs = Math.max(startMs + 1, Math.min(desiredEnd, maximumEnd));
    const tokens = words.map((word) => word.text);
    const lines = wrapWords(tokens, config.maxCharactersPerLine, config.maxLines) ?? [tokens.join(" ")];
    cues.push({ id: cues.length + 1, startMs, endMs, lines, text: tokens.join(" "), words });
  }
  return cues;
}

export function validateCues(cues: SubtitleCue[], config: SubtitleConfig): SubtitleWarning[] {
  const warnings: SubtitleWarning[] = [];
  for (let index = 0; index < cues.length; index += 1) {
    const cue = cues[index];
    if (!cue) continue;
    if (!cue.text.trim()) warnings.push({ code: "empty", cueId: cue.id, message: "El cue está vacío." });
    if (
      cue.endMs <= cue.startMs
      || cue.endMs - cue.startMs < config.minDurationMs
      || cue.endMs - cue.startMs > config.maxDurationMs
    ) {
      warnings.push({ code: "duration", cueId: cue.id, message: "La duración del cue está fuera del intervalo permitido." });
    }
    const previous = cues[index - 1];
    if (previous && cue.startMs <= previous.endMs) {
      warnings.push({ code: "overlap", cueId: cue.id, message: "El cue se solapa con el anterior." });
    }
    for (const line of cue.lines) {
      const indivisible = !line.includes(" ");
      if (line.length > config.maxCharactersPerLine && !indivisible) {
        warnings.push({ code: "line_too_long", cueId: cue.id, message: `Una línea supera ${config.maxCharactersPerLine} caracteres.` });
      }
    }
    const cps = subtitleReadingSpeed(cue.text, cue.endMs - cue.startMs);
    if (cps > config.maxCharactersPerSecond + READING_SPEED_WARNING_MARGIN) {
      warnings.push({ code: "reading_speed", cueId: cue.id, message: `Velocidad de lectura ${cps.toFixed(1)} cps.` });
    }
    if (config.mediaDurationMs !== undefined && cue.endMs > config.mediaDurationMs) {
      warnings.push({ code: "past_media", cueId: cue.id, message: "El cue termina después del medio." });
    }
  }
  return warnings;
}

function pad(value: number, width: number): string {
  return Math.trunc(value).toString().padStart(width, "0");
}

export function formatSrtTimestamp(milliseconds: number): string {
  const safe = Math.max(0, Math.round(milliseconds));
  const hours = Math.floor(safe / 3_600_000);
  const minutes = Math.floor((safe % 3_600_000) / 60_000);
  const seconds = Math.floor((safe % 60_000) / 1_000);
  const millis = safe % 1_000;
  return `${pad(hours, 2)}:${pad(minutes, 2)}:${pad(seconds, 2)},${pad(millis, 3)}`;
}

/**
 * Lee un SRT ya escrito.
 *
 * Tolera lo que el formato admite en la práctica: BOM, saltos CRLF o LF, numeración ausente o
 * desordenada y líneas en blanco de más. No corrige tiempos ni reordena: si un archivo viene mal,
 * conviene que se note al usarlo y no que se arregle en silencio.
 */
export function parseSrt(content: string): SubtitleCue[] {
  const normalized = content.replace(/^﻿/u, "").replace(/\r\n?/gu, "\n");
  const cues: SubtitleCue[] = [];
  for (const block of normalized.split(/\n{2,}/u)) {
    const lines = block.split("\n").filter((line) => line.trim().length > 0);
    if (lines.length === 0) continue;
    // La numeración es opcional: hay exportadores que la omiten.
    const timingIndex = lines.findIndex((line) => line.includes("-->"));
    if (timingIndex < 0) continue;
    const match = /(\d+):(\d{2}):(\d{2})[,.](\d{1,3})\s*-->\s*(\d+):(\d{2}):(\d{2})[,.](\d{1,3})/u
      .exec(lines[timingIndex]!);
    if (!match) continue;
    const toMs = (h: string, m: string, s: string, ms: string): number =>
      Number(h) * 3_600_000 + Number(m) * 60_000 + Number(s) * 1_000 + Number(ms.padEnd(3, "0"));
    const startMs = toMs(match[1]!, match[2]!, match[3]!, match[4]!);
    const endMs = toMs(match[5]!, match[6]!, match[7]!, match[8]!);
    const textLines = lines.slice(timingIndex + 1).map((line) => line.trim()).filter(Boolean);
    if (textLines.length === 0) continue;
    cues.push({
      id: cues.length + 1,
      startMs,
      endMs,
      lines: textLines,
      text: textLines.join(" "),
      // Un SRT no lleva marcas por palabra; recuperarlas exige el normalizado del trabajo.
      words: []
    });
  }
  return cues;
}

export function serializeSrt(cues: SubtitleCue[]): string {
  const blocks = cues.map((cue) => [
    String(cue.id),
    `${formatSrtTimestamp(cue.startMs)} --> ${formatSrtTimestamp(cue.endMs)}`,
    ...cue.lines
  ].join("\r\n"));
  return `${blocks.join("\r\n\r\n")}\r\n`;
}

export function composeSubtitles(words: WordTiming[], overrides: Partial<SubtitleConfig> = {}): CompositionResult {
  const config: SubtitleConfig = { ...DEFAULT_SUBTITLE_CONFIG, ...overrides };
  validateConfig(config);
  const normalized = words
    .map((word) => ({ ...word, text: word.text.trim(), startMs: Math.max(0, Math.round(word.startMs)), endMs: Math.round(word.endMs) }))
    .filter((word) => word.text.length > 0 && word.endMs > word.startMs)
    .sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs);
  const cues = buildCues(toRawGroups(normalized, config), config);
  const warnings = validateCues(cues, config);
  return { cues, warnings, srt: serializeSrt(cues) };
}
