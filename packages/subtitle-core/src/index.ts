import type { WordTiming } from "../../provider-contracts/src/index.js";

export interface SubtitleConfig {
  maxCharactersPerLine: number;
  maxLines: number;
  minDurationMs: number;
  maxDurationMs: number;
  maxCharactersPerSecond: number;
  pauseBreakMs: number;
  /**
   * Separación mínima entre el final de un cue y el inicio del siguiente, en milisegundos.
   *
   * Por debajo de dos fotogramas el ojo lee los dos cues como un solo bloque —no ve el parpadeo que
   * le dice que el texto cambió— y las casas de subtitulado rechazan la entrega. Se respeta
   * **recortando el final del cue anterior**, nunca retrasando el inicio del siguiente: el inicio
   * está anclado al habla y moverlo desincroniza la lectura respecto a lo que se oye. Ver D-029.
   */
  minGapMs: number;
  mediaDurationMs?: number;
}

export const DEFAULT_SUBTITLE_CONFIG: SubtitleConfig = {
  maxCharactersPerLine: 42,
  maxLines: 2,
  minDurationMs: 1_000,
  maxDurationMs: 7_000,
  maxCharactersPerSecond: 17,
  pauseBreakMs: 650,
  // Dos fotogramas a 25 fps. Es el mínimo que piden las normas de entrega habituales.
  minGapMs: 80
};

/**
 * Rango admitido para `minGapMs`, compartido por la CLI, la interfaz y el proceso principal.
 *
 * Medio segundo ya no es separación sino un silencio deliberado, y forzarlo comería la duración de
 * casi cualquier cue con habla continua.
 */
export const MIN_GAP_RANGE_MS = { minimum: 0, maximum: 500 } as const;

/**
 * Fotogramas de separación que piden las normas de entrega habituales. Ver D-029 y D-030.
 *
 * Es una constante y no un parámetro porque «dos fotogramas» es la regla; lo que cambia entre
 * proyectos es cuánto dura un fotograma, y eso es la cadencia.
 */
export const SEPARATION_FRAMES = 2;

/**
 * Cadencias sobre las que este programa está dispuesto a derivar una separación.
 *
 * El techo no es un capricho: `r_frame_rate` de un Matroska con base de tiempos en milisegundos
 * reporta 1000, y eso no es una cadencia sino un artefacto de la base de tiempos. Aceptarlo daría
 * 2 ms de separación, que es peor que no saber nada. Por arriba, 480 cubre hasta la cámara lenta
 * extrema; por abajo, menos de 1 fps no es material de video.
 */
export const FRAME_RATE_RANGE = { minimum: 1, maximum: 480 } as const;

/** Cadencias que la interfaz ofrece como atajo. Se guardan exactas: 23,976 es 24000/1001. */
export const COMMON_FRAME_RATES: readonly number[] = [
  24_000 / 1_001,
  24,
  25,
  30_000 / 1_001,
  30,
  50,
  60_000 / 1_001,
  60
];

/** Si un número sirve como cadencia de proyecto. Lo dudoso se descarta, no se ajusta en silencio. */
export function isUsableFrameRate(value: unknown): value is number {
  return typeof value === "number"
    && Number.isFinite(value)
    && value >= FRAME_RATE_RANGE.minimum
    && value <= FRAME_RATE_RANGE.maximum;
}

/**
 * Separación equivalente a dos fotogramas de esa cadencia, en milisegundos enteros. Función pura.
 *
 * Es la razón de ser de todo esto: 80 ms son dos fotogramas a 25 fps, pero a 24 fps dos fotogramas
 * son 83,3 ms, así que entregar a 24 con 80 deja la separación por debajo del mínimo y la casa de
 * subtitulado devuelve el archivo por 3 ms. La tabla que sale de aquí: 24 → 83, 25 → 80, 30 → 67,
 * 23,976 → 83, 50 → 40, 60 → 33.
 *
 * Se redondea al milisegundo porque el SRT no admite más resolución. Redondear al alza sería más
 * seguro para pasar una verificación, pero también comería duración de cue sin que nadie lo pidiera;
 * el redondeo normal deja 23,976 y 24 en el mismo 83, que es lo que hace cualquier herramienta del
 * gremio. Por eso 24000/1001 no necesita convertirse a 24 para funcionar, y por eso se conserva
 * exacto: aquí coinciden, pero el valor exacto es el que se enseña al usuario y el que serviría a
 * una regla futura que sí distinga.
 */
export function minGapForFrameRate(fps: number): number {
  if (!isUsableFrameRate(fps)) {
    throw new RangeError(
      `La cadencia debe estar entre ${FRAME_RATE_RANGE.minimum} y ${FRAME_RATE_RANGE.maximum} fotogramas por segundo.`
    );
  }
  const exact = SEPARATION_FRAMES * 1_000 / fps;
  return Math.min(MIN_GAP_RANGE_MS.maximum, Math.max(MIN_GAP_RANGE_MS.minimum, Math.round(exact)));
}

/** Cómo se decide la separación. El usuario elige uno; `minGapMs` sigue siendo la verdad de bajo nivel. */
export type MinGapMode = "automatic" | "project-frame-rate" | "manual";

/** De dónde salió de verdad el valor. La interfaz lo necesita para no fingir que sabe la cadencia. */
export type MinGapSource = "media-frame-rate" | "project-frame-rate" | "manual" | "default";

export interface MinGapInput {
  /** Modo elegido. Ausente significa «cliente o trabajo anterior a los modos»; ver `resolveMinGap`. */
  mode?: MinGapMode | undefined;
  /** Cadencia que el usuario fija para el proyecto, independiente de lo que traiga el medio. */
  projectFrameRate?: number | null | undefined;
  /** Milisegundos a mano. Es lo que ya existía y sigue mandando cuando se elige. */
  minGapMs?: number | null | undefined;
  /** Cadencia leída del medio; null cuando es sólo audio o el contenedor no la declara. */
  mediaFrameRate?: number | null | undefined;
}

export interface MinGapResolution {
  minGapMs: number;
  /** Modo efectivo, ya resuelto el caso de la petición que no declara ninguno. */
  mode: MinGapMode;
  source: MinGapSource;
  /** Cadencia que produjo el valor; null cuando no intervino ninguna. */
  frameRate: number | null;
}

function usableMinGapMs(value: unknown): number | null {
  // Se exige entero dentro de rango porque es lo que acepta el compositor. Un valor fuera de rango
  // se trata como ausente y no se recorta: quien valida la petición ya lo rechaza con un mensaje
  // claro, y ajustarlo aquí en silencio escondería el error justo donde importa.
  if (typeof value !== "number" || !Number.isInteger(value)) return null;
  return value >= MIN_GAP_RANGE_MS.minimum && value <= MIN_GAP_RANGE_MS.maximum ? value : null;
}

/**
 * Resuelve la separación a partir de los tres modos. Función pura: no toca archivos ni ffprobe.
 *
 * Precedencia declarada, de más fuerte a más débil: **milisegundos a mano**, **cadencia de proyecto
 * forzada** y, de base, **cadencia del medio**. El modo lo elige el usuario y manda; la precedencia
 * decide cuando la petición no declara modo.
 *
 * Y ahí está la única excepción, que es el punto entero de la compatibilidad: **sin modo declarado
 * la cadencia del medio no se consulta jamás.** Un trabajo que quedó en la cola antes de esto lleva
 * `minGapMs` y nada más, y tiene que volver a componerse con esos milisegundos; uno anterior incluso
 * a P1-18 no lleva nada y tiene que componerse con los 80 ms del compositor. Si el modo ausente
 * significara «automático», abrir la cola después de actualizar recompondría a 83 ms un trabajo
 * entregado a 80 sin que nadie lo hubiera pedido. Automático es el valor por defecto de la interfaz
 * para un proyecto nuevo, no el de un contrato que llega sin el campo.
 *
 * Cuando el modo pedido no puede cumplirse —automático sin cadencia legible, cadencia de proyecto
 * sin cadencia válida— se degrada al siguiente que sí puede y lo declara en `source`. `source:
 * "default"` significa literalmente «no se conoce la cadencia, esto son los 80 ms de siempre», y
 * quien lo reciba debe decirlo: fingir que se conoce la cadencia es peor que admitir que no.
 */
export function resolveMinGap(input: MinGapInput = {}): MinGapResolution {
  const manualMs = usableMinGapMs(input.minGapMs);
  const projectFrameRate = isUsableFrameRate(input.projectFrameRate) ? input.projectFrameRate : null;
  const mediaFrameRate = isUsableFrameRate(input.mediaFrameRate) ? input.mediaFrameRate : null;
  // Sin modo declarado se aplica la precedencia: primero los milisegundos, luego la cadencia
  // forzada. Y el caso en que no hay ninguno de los dos también cae en "manual", no en automático:
  // es la petición de un cliente viejo y tiene que componer con el valor por defecto de siempre.
  const mode: MinGapMode = input.mode
    ?? (manualMs !== null ? "manual" : projectFrameRate !== null ? "project-frame-rate" : "manual");

  if (mode === "manual") {
    return manualMs === null
      ? { minGapMs: DEFAULT_SUBTITLE_CONFIG.minGapMs, mode, source: "default", frameRate: null }
      : { minGapMs: manualMs, mode, source: "manual", frameRate: null };
  }
  if (mode === "project-frame-rate" && projectFrameRate !== null) {
    return {
      minGapMs: minGapForFrameRate(projectFrameRate),
      mode,
      source: "project-frame-rate",
      frameRate: projectFrameRate
    };
  }
  if (mediaFrameRate !== null) {
    return {
      minGapMs: minGapForFrameRate(mediaFrameRate),
      mode,
      source: "media-frame-rate",
      frameRate: mediaFrameRate
    };
  }
  return { minGapMs: DEFAULT_SUBTITLE_CONFIG.minGapMs, mode, source: "default", frameRate: null };
}

/** Valida el modo que llega por un contrato, sin confiar en que el emisor lo haya escrito bien. */
export function isMinGapMode(value: unknown): value is MinGapMode {
  return value === "automatic" || value === "project-frame-rate" || value === "manual";
}

/** Avoids flagging harmless rounding-level deviations above the editorial target. */
export const READING_SPEED_WARNING_MARGIN = 1;

export type SubtitleWarningCode =
  | "line_too_long"
  | "reading_speed"
  | "duration"
  | "overlap"
  | "empty"
  | "past_media"
  | "short_gap";

export interface SubtitleWarning {
  code: SubtitleWarningCode;
  cueId: number;
  message: string;
}

/**
 * Códigos que invalidan una entrega de SRT.
 *
 * Vive aquí y no en cada consumidor porque D-029 pide que «cualquier consumidor que enumere códigos»
 * contemple los nuevos: con la lista repartida a mano, añadir un código dejaba el QA propio ciego
 * justo a la regla recién añadida. `reading_speed` y `duration` quedan fuera a propósito: son
 * criterio editorial —un cue rápido o corto se entrega y se discute—, mientras que un solape, un
 * cue vacío, una línea partida de más, un cue fuera del medio o dos cues pegados hacen que la casa
 * de subtitulado devuelva el archivo.
 */
export const DELIVERY_BLOCKING_WARNING_CODES: readonly SubtitleWarningCode[] = [
  "overlap",
  "empty",
  "past_media",
  "line_too_long",
  "short_gap"
];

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
  if (
    !Number.isInteger(config.minGapMs)
    || config.minGapMs < MIN_GAP_RANGE_MS.minimum
    || config.minGapMs > MIN_GAP_RANGE_MS.maximum
  ) {
    throw new RangeError(
      `La separación mínima entre cues debe ser un entero entre ${MIN_GAP_RANGE_MS.minimum} y ${MIN_GAP_RANGE_MS.maximum} milisegundos.`
    );
  }
}

/**
 * Separación que el compositor abre de verdad entre dos cues.
 *
 * El suelo estructural es 1 ms porque dos cues que comparten un milisegundo se solapan para
 * cualquier reproductor y para `validateCues`. Por eso `minGapMs: 0` no significa «pegados» sino
 * «sin exigencia editorial», y reproduce exactamente la salida anterior a P1-18, igual que 1.
 */
function requiredGapMs(config: SubtitleConfig): number {
  return Math.max(1, config.minGapMs);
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

/**
 * Coloca cada grupo en el tiempo.
 *
 * El inicio sale del habla y no se toca. Todo el ajuste ocurre en el final: es el único extremo que
 * se puede mover sin desincronizar la lectura, porque un cue puede desaparecer antes de que acabe la
 * frase sin que el ojo lo note, mientras que aparecer tarde sí se nota.
 */
function buildCues(groups: WordTiming[][], config: SubtitleConfig): SubtitleCue[] {
  const cues: SubtitleCue[] = [];
  const gap = requiredGapMs(config);
  for (let index = 0; index < groups.length; index += 1) {
    const words = groups[index] ?? [];
    const first = words[0];
    const last = words.at(-1);
    if (!first || !last) continue;
    const nextFirst = groups[index + 1]?.[0];
    const previous = cues.at(-1);
    const startMs = Math.max(first.startMs, previous ? previous.endMs + 1 : 0);
    // Techo estructural: no solapar el cue siguiente y no pasarse del medio ni de la duración máxima.
    const structuralEnd = Math.min(
      startMs + config.maxDurationMs,
      nextFirst ? nextFirst.startMs - 1 : (config.mediaDurationMs ?? Number.POSITIVE_INFINITY)
    );
    // Techo editorial: el recorte que abre la separación pedida con el cue siguiente.
    const separatedEnd = Math.min(
      structuralEnd,
      nextFirst ? nextFirst.startMs - gap : Number.POSITIVE_INFINITY
    );
    // Recortar por debajo de la duración legible sería peor que la separación corta: el usuario
    // acabaría con un cue que no da tiempo a leer. Cuando no caben las dos cosas se conserva la
    // duración mínima y `validateCues` reporta `short_gap` para que la decisión quede a la vista.
    const readableEnd = Math.min(structuralEnd, startMs + config.minDurationMs);
    const maximumEnd = Math.max(separatedEnd, readableEnd);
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
    const gapMs = previous ? cue.startMs - previous.endMs : Number.POSITIVE_INFINITY;
    if (previous && gapMs <= 0) {
      warnings.push({ code: "overlap", cueId: cue.id, message: "El cue se solapa con el anterior." });
    } else if (previous && gapMs < config.minGapMs) {
      // Se avisa en el cue de la derecha, igual que el solape, porque es el par lo que falla. La
      // corrección siempre es recortar el OUT del anterior: mover este IN desincronizaría la lectura.
      warnings.push({
        code: "short_gap",
        cueId: cue.id,
        message: `Sólo hay ${gapMs} ms de separación con el cue anterior; el mínimo es ${config.minGapMs} ms.`
      });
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
