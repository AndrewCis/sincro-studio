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

export interface FingerprintOptions {
  sampleRate: number;
  /** Duración de cada fotograma de huella. Más corto afina el corte y encarece la comparación. */
  frameMs: number;
  /** Por debajo de esta energía un fotograma no sirve como ancla: el silencio se parece a todo. */
  silenceFloor: number;
}

export const DEFAULT_FINGERPRINT_OPTIONS: FingerprintOptions = {
  sampleRate: 16_000,
  frameMs: 100,
  silenceFloor: 0.004
};

export interface Fingerprint {
  /** Un código por fotograma. */
  codes: Uint16Array;
  /** Fotogramas con energía suficiente para servir de ancla. */
  anchorable: Uint8Array;
  frameMs: number;
}

/**
 * Reduce el audio a un código por fotograma.
 *
 * El código combina energía y tasa de cruces por cero. Ninguna de las dos discrimina bien por sí
 * sola —hay mucho audio con la misma energía— pero juntas separan lo suficiente para anclar, y
 * ambas son deterministas sobre muestras idénticas, que es lo único que hace falta aquí.
 */
export function buildFingerprint(
  samples: Int16Array,
  overrides: Partial<FingerprintOptions> = {}
): Fingerprint {
  const options = { ...DEFAULT_FINGERPRINT_OPTIONS, ...overrides };
  const frameSize = Math.max(1, Math.round(options.sampleRate * options.frameMs / 1_000));
  const frames = Math.floor(samples.length / frameSize);
  const codes = new Uint16Array(frames);
  const anchorable = new Uint8Array(frames);

  for (let frame = 0; frame < frames; frame += 1) {
    const start = frame * frameSize;
    let energy = 0;
    let crossings = 0;
    let previous = samples[start] ?? 0;
    for (let index = 0; index < frameSize; index += 1) {
      const value = samples[start + index] ?? 0;
      const normalized = value / 32_768;
      energy += normalized * normalized;
      if ((value >= 0) !== (previous >= 0)) crossings += 1;
      previous = value;
    }
    const rms = Math.sqrt(energy / frameSize);
    // Escala logarítmica: la percepción y las diferencias de codificación se comportan mejor así.
    const level = rms <= 0 ? 0 : Math.min(255, Math.round((Math.log10(rms) + 4) * 48));
    const zcr = Math.min(255, Math.round(crossings / frameSize * 512));
    codes[frame] = ((level & 0xff) << 8) | (zcr & 0xff);
    anchorable[frame] = rms >= options.silenceFloor ? 1 : 0;
  }
  return { codes, anchorable, frameMs: options.frameMs };
}

export interface MatchedRun {
  sourceStartFrame: number;
  targetStartFrame: number;
  frames: number;
}

export interface MatchOptions {
  /** Duración mínima de una coincidencia para tomarse en serio. */
  minimumRunMs: number;
  /** Tope de posiciones candidatas por ancla, para acotar el coste en material repetitivo. */
  maximumCandidates: number;
}

export const DEFAULT_MATCH_OPTIONS: MatchOptions = {
  minimumRunMs: 1_000,
  maximumCandidates: 48
};

/**
 * Encuentra las regiones que el corte nuevo conserva del anterior.
 *
 * Se ancla sólo en fotogramas con energía: el silencio coincide con cualquier otro silencio y
 * produciría correspondencias falsas larguísimas. Una vez anclado, la coincidencia se extiende en
 * ambos sentidos atravesando también el silencio, que es lo que permite arrastrar la pausa que
 * rodea a una frase.
 */
export function matchFingerprints(
  source: Fingerprint,
  target: Fingerprint,
  overrides: Partial<MatchOptions> = {}
): MatchedRun[] {
  const options = { ...DEFAULT_MATCH_OPTIONS, ...overrides };
  const minimumFrames = Math.max(1, Math.round(options.minimumRunMs / target.frameMs));

  const index = new Map<number, number[]>();
  for (let frame = 0; frame < source.codes.length; frame += 1) {
    if (!source.anchorable[frame]) continue;
    const code = source.codes[frame]!;
    const positions = index.get(code);
    if (positions) {
      if (positions.length < options.maximumCandidates) positions.push(frame);
    } else {
      index.set(code, [frame]);
    }
  }

  const runs: MatchedRun[] = [];
  let targetFrame = 0;
  while (targetFrame < target.codes.length) {
    if (!target.anchorable[targetFrame]) {
      targetFrame += 1;
      continue;
    }
    const candidates = index.get(target.codes[targetFrame]!) ?? [];
    let best: MatchedRun | null = null;
    for (const candidate of candidates) {
      // Hacia atrás: el ancla puede caer en mitad de una región conservada.
      let back = 0;
      while (
        candidate - back - 1 >= 0
        && targetFrame - back - 1 >= 0
        && source.codes[candidate - back - 1] === target.codes[targetFrame - back - 1]
      ) back += 1;

      let forward = 0;
      while (
        candidate + forward < source.codes.length
        && targetFrame + forward < target.codes.length
        && source.codes[candidate + forward] === target.codes[targetFrame + forward]
      ) forward += 1;

      const frames = back + forward;
      if (!best || frames > best.frames) {
        best = {
          sourceStartFrame: candidate - back,
          targetStartFrame: targetFrame - back,
          frames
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
  source: Fingerprint,
  target: Fingerprint,
  overrides: Partial<MatchOptions> = {}
): ConformMapping {
  return {
    frameMs: target.frameMs,
    runs: matchFingerprints(source, target, overrides),
    sourceDurationMs: source.codes.length * source.frameMs,
    targetDurationMs: target.codes.length * target.frameMs
  };
}

/** Índice de la región que contiene ese instante del corte anterior, o -1 si desapareció. */
export function runContaining(mapping: ConformMapping, sourceMs: number): number {
  for (let index = 0; index < mapping.runs.length; index += 1) {
    const run = mapping.runs[index]!;
    const start = run.sourceStartFrame * mapping.frameMs;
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
  const offset = sourceMs - run.sourceStartFrame * mapping.frameMs;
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
