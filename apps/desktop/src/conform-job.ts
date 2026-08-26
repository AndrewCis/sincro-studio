/**
 * Reconformado de una sesión del estudio a otra versión del corte.
 *
 * El estudio trabaja sobre dos representaciones del mismo material: las **palabras** temporizadas,
 * de las que se recomponen los cues al cambiar caracteres por línea, y los **cues** actuales, que
 * pueden llevar ediciones manuales. Reconformar sólo los cues dejaría las palabras apuntando a
 * tiempos del corte anterior, y la primera recomposición posterior desharía el traslado sin avisar.
 * Por eso aquí se trasladan las dos cosas con el mismo mapa.
 *
 * La extracción no reutiliza `prepareAudioClip` porque aquélla está limitada a bloques de diez
 * minutos: la comparación necesita el corte entero para poder localizar un plano que se movió al
 * otro extremo de la película.
 */

import { sincroError } from "./errors.js";
import { mkdir, readFile, unlink } from "node:fs/promises";
import { join, resolve } from "node:path";
import {
  buildConformMapping,
  buildFingerprint,
  buildSourcePhases,
  conformCues,
  readPcmMono16,
  summariseConform,
  type ConformReport,
  type OrphanReason
} from "../../../packages/conform-core/src/index.js";
import { commandFailureDetail, resolveMediaBinary, runCommand } from "../../../packages/media-core/src/index.js";
import type { WordTiming } from "../../../packages/provider-contracts/src/index.js";

export type ConformStage = "extrayendo-anterior" | "extrayendo-nuevo" | "comparando" | "trasladando";

export interface ConformProgress {
  stage: ConformStage;
  fraction: number;
}

export interface ConformableCue {
  startMs: number;
  endMs: number;
  text: string;
}

export interface ConformOrphan<Cue> {
  cue: Cue;
  reason: OrphanReason;
}

export interface ConformOutcome<Cue extends ConformableCue> {
  cues: { cue: Cue; startMs: number; endMs: number }[];
  orphans: ConformOrphan<Cue>[];
  words: WordTiming[];
  report: ConformReport;
  revisedDurationMs: number;
}

export interface ConformOptions<Cue extends ConformableCue> {
  originalPath: string;
  revisedPath: string;
  workDirectory: string;
  /** Pista del corte anterior sobre la que se transcribió; se compara contra la misma del nuevo. */
  trackOrdinal: number;
  /** Tramo del corte anterior al que corresponden los cues, en milisegundos. */
  sourceStartMs: number;
  sourceDurationMs: number;
  cues: readonly Cue[];
  words: readonly WordTiming[];
  minimumRunMs?: number;
  onProgress?(progress: ConformProgress): void;
  signal?: AbortSignal;
}

/** Tope de material comparable. A 16 kHz mono son 12 horas, muy por encima de cualquier corte. */
const MAXIMUM_SAMPLES = 16_000 * 60 * 60 * 12;

async function extractMono16k(options: {
  ffmpeg: string;
  inputPath: string;
  outputPath: string;
  trackOrdinal: number;
  startMs?: number;
  durationMs?: number;
  signal?: AbortSignal;
}): Promise<Int16Array> {
  const args = ["-hide_banner", "-nostdin", "-loglevel", "error", "-y", "-i", resolve(options.inputPath)];
  if (options.startMs !== undefined) args.push("-ss", (options.startMs / 1_000).toFixed(3));
  if (options.durationMs !== undefined) args.push("-t", (options.durationMs / 1_000).toFixed(3));
  args.push(
    "-map", `0:a:${options.trackOrdinal}`, "-vn", "-sn", "-dn",
    "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", resolve(options.outputPath)
  );
  const result = await runCommand(options.ffmpeg, args, options.signal);
  if (result.exitCode !== 0) {
    // El caso frecuente es que el corte nuevo no tenga la misma pista que el anterior.
    throw new Error(`No se pudo leer el audio de esta versión del corte: ${commandFailureDetail(result.stderr)}`);
  }
  const samples = readPcmMono16(await readFile(resolve(options.outputPath)));
  if (samples.length === 0) throw new Error("La pista seleccionada de esta versión del corte está vacía.");
  if (samples.length > MAXIMUM_SAMPLES) throw sincroError("conform_too_long", "El corte es demasiado largo para compararlo.");
  return samples;
}

/**
 * Compara dos versiones del corte y traslada cues y palabras a la nueva.
 *
 * Los archivos PCM intermedios se borran siempre, incluso si la comparación falla: son del tamaño
 * del corte entero y dejarlos convertiría cada intento fallido en basura permanente en el disco.
 */
export async function conformStudioSession<Cue extends ConformableCue>(
  options: ConformOptions<Cue>
): Promise<ConformOutcome<Cue>> {
  const ffmpeg = await resolveMediaBinary("ffmpeg");
  await mkdir(resolve(options.workDirectory), { recursive: true });
  const originalWav = join(resolve(options.workDirectory), "conform-anterior.wav");
  const revisedWav = join(resolve(options.workDirectory), "conform-nuevo.wav");

  try {
    options.onProgress?.({ stage: "extrayendo-anterior", fraction: 0 });
    const original = await extractMono16k({
      ffmpeg,
      inputPath: options.originalPath,
      outputPath: originalWav,
      trackOrdinal: options.trackOrdinal,
      startMs: options.sourceStartMs,
      durationMs: options.sourceDurationMs,
      ...(options.signal ? { signal: options.signal } : {})
    });

    options.onProgress?.({ stage: "extrayendo-nuevo", fraction: 0.25 });
    const revised = await extractMono16k({
      ffmpeg,
      inputPath: options.revisedPath,
      outputPath: revisedWav,
      trackOrdinal: options.trackOrdinal,
      ...(options.signal ? { signal: options.signal } : {})
    });

    options.onProgress?.({ stage: "comparando", fraction: 0.5 });
    const mapping = buildConformMapping(
      buildSourcePhases(original),
      buildFingerprint(revised),
      options.minimumRunMs === undefined ? {} : { minimumRunMs: options.minimumRunMs }
    );

    options.onProgress?.({ stage: "trasladando", fraction: 0.9 });
    const conformed = conformCues(options.cues, mapping);
    // Las palabras siguen el mismo mapa para que una recomposición posterior siga siendo coherente.
    // Una palabra partida por un corte no tiene dónde ir, así que desaparece con su material.
    const conformedWords = conformCues(options.words, mapping);

    options.onProgress?.({ stage: "trasladando", fraction: 1 });
    return {
      cues: conformed.conformed.map((item) => ({
        cue: item.cue,
        startMs: item.startMs,
        endMs: item.endMs
      })),
      orphans: conformed.orphaned.map((item) => ({ cue: item.cue, reason: item.reason })),
      words: conformedWords.conformed
        .map((item) => ({ ...item.cue, startMs: item.startMs, endMs: item.endMs }))
        .sort((left, right) => left.startMs - right.startMs),
      report: summariseConform(mapping, conformed, options.cues.length),
      revisedDurationMs: Math.round((revised.length / 16_000) * 1_000)
    };
  } finally {
    await Promise.all([
      unlink(originalWav).catch(() => undefined),
      unlink(revisedWav).catch(() => undefined)
    ]);
  }
}
