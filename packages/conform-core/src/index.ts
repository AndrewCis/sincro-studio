/**
 * Reconformado de subtítulos a una nueva versión del corte.
 *
 * El problema: existe un SRT hecho sobre el corte v1 y el montador entrega un v2 con planos
 * eliminados, reordenados o recortados. Volver a transcribir cuesta tiempo y GPU, y además pierde
 * cualquier corrección editorial ya hecha sobre el v1.
 *
 * La observación que lo hace tratable: **el audio que sobrevive es idéntico, no parecido.** El
 * montador corta y reordena el mismo material, no lo regraba. Así que no hace falta un
 * reconocimiento perceptual robusto: basta con encontrar las regiones literalmente iguales entre
 * los dos audios y construir un mapa de tiempos a partir de ellas.
 *
 * Todo el razonamiento vive en funciones puras sobre secuencias de huellas, así que se prueba sin
 * medios reales y se mide sin GPU.
 */

export * from "./fingerprint.js";

import {
  buildFingerprint,
  hammingDistance,
  type Fingerprint
} from "./fingerprint.js";

export interface MatchedRun {
  sourceStartFrame: number;
  targetStartFrame: number;
  frames: number;
  /** Desplazamiento de la fase del origen en que se encontró. Ver `buildSourcePhases`. */
  sourceOffsetMs: number;
}

export interface MatchOptions {
  /** Duración mínima de una coincidencia para tomarse en serio. */
  minimumRunMs: number;
  /** Tope de posiciones candidatas por ancla, para acotar el coste en material repetitivo. */
  maximumCandidates: number;
  /**
   * Bits distintos que se toleran de media antes de dar por terminada una región.
   *
   * Con códigos de 32 bits, dos fragmentos sin relación distan unos 16 bits. El umbral marca dónde
   * se corta entre «el mismo audio recomprimido» y «otro audio»: subirlo une regiones que no van
   * juntas, bajarlo parte en trozos lo que sí es continuo.
   */
  maximumMeanBits: number;
  /** Ventana sobre la que se promedia. Corta reacciona antes; larga aguanta mejor un tropiezo. */
  toleranceWindow: number;
  /** Fotogramas que se comprueban antes de extender un candidato, para descartarlo barato. */
  verificationFrames: number;
  /**
   * Si además del código exacto se prueban sus variantes de un bit.
   *
   * Con audio idéntico sobra; con un códec de por medio es lo que evita quedarse sin anclas cuando
   * ningún fotograma coincide bit a bit.
   */
  probeSingleBitFlips: boolean;
}

export const DEFAULT_MATCH_OPTIONS: MatchOptions = {
  minimumRunMs: 1_000,
  maximumCandidates: 48,
  maximumMeanBits: 10,
  toleranceWindow: 24,
  verificationFrames: 16,
  probeSingleBitFlips: true
};

/** Media de bits distintos en los próximos `frames` fotogramas. Sirve para descartar barato. */
function meanDistance(
  source: Fingerprint,
  target: Fingerprint,
  sourceFrame: number,
  targetFrame: number,
  frames: number
): number {
  let total = 0;
  let counted = 0;
  for (let offset = 0; offset < frames; offset += 1) {
    const s = sourceFrame + offset;
    const t = targetFrame + offset;
    if (s >= source.codes.length || t >= target.codes.length) break;
    total += hammingDistance(source.codes[s]!, target.codes[t]!);
    counted += 1;
  }
  return counted === 0 ? 32 : total / counted;
}

/**
 * Extiende una coincidencia en un sentido mientras el audio siga pareciéndose.
 *
 * La decisión se toma sobre una ventana móvil y no fotograma a fotograma: un códec produce
 * tropiezos aislados, y cortar en el primero trocearía en decenas de regiones lo que en realidad es
 * un plano entero. Al terminar se retrocede hasta el último fotograma que por sí solo estaba bien,
 * porque la ventana reacciona con retraso y sin ese recorte la región se comería parte del corte
 * siguiente, colocando subtítulos sobre un plano que no les toca.
 */
function extend(
  source: Fingerprint,
  target: Fingerprint,
  sourceFrame: number,
  targetFrame: number,
  step: 1 | -1,
  options: MatchOptions
): number {
  const window: number[] = [];
  let windowTotal = 0;
  let length = 0;
  let lastGood = 0;

  for (;;) {
    const s = sourceFrame + step * length;
    const t = targetFrame + step * length;
    if (s < 0 || t < 0 || s >= source.codes.length || t >= target.codes.length) break;

    const distance = hammingDistance(source.codes[s]!, target.codes[t]!);
    window.push(distance);
    windowTotal += distance;
    if (window.length > options.toleranceWindow) windowTotal -= window.shift()!;
    if (windowTotal / window.length > options.maximumMeanBits) break;

    length += 1;
    if (distance <= options.maximumMeanBits) lastGood = length;
  }
  return lastGood;
}

/** Códigos a un bit de distancia del dado. Amplía las anclas sin recorrer el índice entero. */
function singleBitNeighbours(code: number): number[] {
  const neighbours: number[] = [];
  for (let bit = 0; bit < 32; bit += 1) neighbours.push((code ^ (1 << bit)) >>> 0);
  return neighbours;
}

/**
 * Encuentra las regiones que el corte nuevo conserva del anterior.
 *
 * Se ancla sólo en fotogramas con energía: el silencio se parece a cualquier otro silencio y
 * produciría correspondencias falsas larguísimas. Una vez anclado, la coincidencia se extiende en
 * ambos sentidos atravesando también el silencio, que es lo que permite arrastrar la pausa que
 * rodea a una frase.
 *
 * Los candidatos se agrupan por diagonal —la diferencia entre posición de origen y de destino—
 * porque todas las anclas de una misma región conservada comparten desplazamiento; sin eso, una
 * región larga se exploraría entera una vez por cada uno de sus fotogramas.
 */
export function matchFingerprints(
  source: Fingerprint | readonly Fingerprint[],
  target: Fingerprint,
  overrides: Partial<MatchOptions> = {}
): MatchedRun[] {
  const options = { ...DEFAULT_MATCH_OPTIONS, ...overrides };
  const phases = Array.isArray(source) ? source : [source as Fingerprint];
  const minimumFrames = Math.max(1, Math.round(options.minimumRunMs / target.frameMs));

  // Un solo índice para todas las fases: la fase viaja junto a la posición.
  const index = new Map<number, { phase: number; frame: number }[]>();
  for (const [phase, fingerprint] of phases.entries()) {
    for (let frame = 0; frame < fingerprint.codes.length; frame += 1) {
      if (!fingerprint.anchorable[frame]) continue;
      const code = fingerprint.codes[frame]!;
      const positions = index.get(code);
      if (positions) {
        if (positions.length < options.maximumCandidates * phases.length) {
          positions.push({ phase, frame });
        }
      } else {
        index.set(code, [{ phase, frame }]);
      }
    }
  }

  const runs: MatchedRun[] = [];
  let targetFrame = 0;
  while (targetFrame < target.codes.length) {
    if (!target.anchorable[targetFrame]) {
      targetFrame += 1;
      continue;
    }

    const code = target.codes[targetFrame]!;
    const probes = options.probeSingleBitFlips ? [code, ...singleBitNeighbours(code)] : [code];
    const seenDiagonals = new Set<string>();
    const candidates: { phase: number; frame: number }[] = [];
    for (const probe of probes) {
      for (const position of index.get(probe) ?? []) {
        const diagonal = `${position.phase}:${position.frame - targetFrame}`;
        if (seenDiagonals.has(diagonal)) continue;
        seenDiagonals.add(diagonal);
        candidates.push(position);
        if (candidates.length >= options.maximumCandidates) break;
      }
      if (candidates.length >= options.maximumCandidates) break;
    }

    let best: MatchedRun | null = null;
    for (const { phase, frame } of candidates) {
      const fingerprint = phases[phase]!;
      // Comprobación barata: si los próximos fotogramas ya no se parecen, no vale extender nada.
      if (
        meanDistance(fingerprint, target, frame, targetFrame, options.verificationFrames)
        > options.maximumMeanBits
      ) continue;

      // Hacia atrás desde el fotograma anterior: el ancla puede caer en mitad de la región.
      const back = frame > 0 && targetFrame > 0
        ? extend(fingerprint, target, frame - 1, targetFrame - 1, -1, options)
        : 0;
      const forward = extend(fingerprint, target, frame, targetFrame, 1, options);

      const frames = back + forward;
      if (!best || frames > best.frames) {
        best = {
          sourceStartFrame: frame - back,
          targetStartFrame: targetFrame - back,
          frames,
          sourceOffsetMs: fingerprint.offsetMs
        };
      }
    }

    if (best && best.frames >= minimumFrames) {
      runs.push(best);
      targetFrame = best.targetStartFrame + best.frames;
    } else {
      targetFrame += 1;
    }
  }
  return runs;
}

export interface ConformMapping {
  frameMs: number;
  runs: readonly MatchedRun[];
  sourceDurationMs: number;
  targetDurationMs: number;
}

export function buildConformMapping(
  source: Fingerprint | readonly Fingerprint[],
  target: Fingerprint,
  overrides: Partial<MatchOptions> = {}
): ConformMapping {
  const first = Array.isArray(source) ? source[0]! : (source as Fingerprint);
  return {
    frameMs: target.frameMs,
    runs: matchFingerprints(source, target, overrides),
    sourceDurationMs: first.codes.length * first.frameMs,
    targetDurationMs: target.codes.length * target.frameMs
  };
}

/** Instante del corte anterior en que empieza una región, ya con la fase de análisis aplicada. */
function runStartMs(run: MatchedRun, frameMs: number): number {
  return run.sourceStartFrame * frameMs + run.sourceOffsetMs;
}

/** Índice de la región que contiene ese instante del corte anterior, o -1 si desapareció. */
export function runContaining(mapping: ConformMapping, sourceMs: number): number {
  for (let index = 0; index < mapping.runs.length; index += 1) {
    const run = mapping.runs[index]!;
    const start = runStartMs(run, mapping.frameMs);
    const end = start + run.frames * mapping.frameMs;
    if (sourceMs >= start && sourceMs < end) return index;
  }
  return -1;
}

/** Traslada un instante al corte nuevo. Devuelve null cuando ese material ya no existe. */
export function remapMs(mapping: ConformMapping, sourceMs: number): number | null {
  const index = runContaining(mapping, sourceMs);
  if (index < 0) return null;
  const run = mapping.runs[index]!;
  const offset = sourceMs - runStartMs(run, mapping.frameMs);
  return run.targetStartFrame * mapping.frameMs + offset;
}

export type OrphanReason = "material-eliminado" | "cue-partido-por-un-corte";

export interface ConformedCue<Cue> {
  cue: Cue;
  startMs: number;
  endMs: number;
}

export interface OrphanedCue<Cue> {
  cue: Cue;
  reason: OrphanReason;
}

export interface ConformResult<Cue> {
  conformed: ConformedCue<Cue>[];
  orphaned: OrphanedCue<Cue>[];
}

/**
 * Traslada los cues al corte nuevo.
 *
 * Un cue cuyos extremos caen en regiones distintas quedó partido por un corte: colocarlo a la
 * fuerza produciría un subtítulo que aparece sobre un plano que no le corresponde. Se marca para
 * revisión en vez de inventar una posición, que es la diferencia entre una herramienta útil y una
 * que hay que revisar entera de todos modos.
 */
export function conformCues<Cue extends { startMs: number; endMs: number }>(
  cues: readonly Cue[],
  mapping: ConformMapping
): ConformResult<Cue> {
  const conformed: ConformedCue<Cue>[] = [];
  const orphaned: OrphanedCue<Cue>[] = [];

  for (const cue of cues) {
    const startRun = runContaining(mapping, cue.startMs);
    // Se consulta el último instante que todavía pertenece al cue, no el borde exclusivo.
    const endRun = runContaining(mapping, Math.max(cue.startMs, cue.endMs - 1));
    if (startRun < 0 && endRun < 0) {
      orphaned.push({ cue, reason: "material-eliminado" });
      continue;
    }
    if (startRun !== endRun) {
      orphaned.push({ cue, reason: "cue-partido-por-un-corte" });
      continue;
    }
    const startMs = remapMs(mapping, cue.startMs);
    const endMs = remapMs(mapping, Math.max(cue.startMs, cue.endMs - 1));
    if (startMs === null || endMs === null) {
      orphaned.push({ cue, reason: "material-eliminado" });
      continue;
    }
    conformed.push({ cue, startMs, endMs: endMs + 1 });
  }

  conformed.sort((left, right) => left.startMs - right.startMs);
  return { conformed, orphaned };
}

export interface ConformReport {
  sourceDurationMs: number;
  targetDurationMs: number;
  /** Milisegundos del corte anterior localizados en el nuevo. */
  matchedSourceMs: number;
  /** Proporción del corte nuevo explicada por material del anterior. */
  targetCoverage: number;
  runs: number;
  cues: number;
  conformed: number;
  orphaned: number;
}

export function summariseConform<Cue extends { startMs: number; endMs: number }>(
  mapping: ConformMapping,
  result: ConformResult<Cue>,
  cueCount: number
): ConformReport {
  const matchedFrames = mapping.runs.reduce((total, run) => total + run.frames, 0);
  const matchedSourceMs = matchedFrames * mapping.frameMs;
  return {
    sourceDurationMs: mapping.sourceDurationMs,
    targetDurationMs: mapping.targetDurationMs,
    matchedSourceMs,
    targetCoverage: mapping.targetDurationMs > 0
      ? Math.min(1, matchedSourceMs / mapping.targetDurationMs)
      : 0,
    runs: mapping.runs.length,
    cues: cueCount,
    conformed: result.conformed.length,
    orphaned: result.orphaned.length
  };
}

/** Lee un WAV PCM s16le mono, que es lo que produce `prepareAudioClip`. */
export function readPcmMono16(buffer: Buffer): Int16Array {
  // Se busca la cabecera `data` en vez de asumir 44 bytes: FFmpeg intercala bloques opcionales.
  let offset = 12;
  while (offset + 8 <= buffer.length) {
    const id = buffer.toString("ascii", offset, offset + 4);
    const size = buffer.readUInt32LE(offset + 4);
    if (id === "data") {
      const start = offset + 8;
      const length = Math.min(size, buffer.length - start);
      const samples = new Int16Array(Math.floor(length / 2));
      for (let index = 0; index < samples.length; index += 1) {
        samples[index] = buffer.readInt16LE(start + index * 2);
      }
      return samples;
    }
    offset += 8 + size + (size % 2);
  }
  throw new Error("El archivo no contiene un bloque de datos PCM.");
}
