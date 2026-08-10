import { spawn } from "node:child_process";
import { access, mkdir, stat, unlink } from "node:fs/promises";
import { constants } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";

export interface AudioTrack {
  audioOrdinal: number;
  streamIndex: number;
  codec: string;
  codecLongName: string;
  channels: number | null;
  channelLayout: string;
  sampleRate: number | null;
  bitrate: number | null;
  durationMs: number | null;
  language: string;
  title: string;
  isDefault: boolean;
}

/**
 * Cadencia declarada por el contenedor: la fracción tal cual y su valor en fotogramas por segundo.
 *
 * Se guarda la fracción además del decimal porque 24000/1001 son 23,976023976… y ningún decimal la
 * representa exacta. Redondearla a 24 al guardarla sería mentir sobre el material, y la cadencia es
 * justo el dato con el que una casa de subtitulado verifica una entrega.
 */
export interface MediaFrameRate {
  numerator: number;
  denominator: number;
  /** La división ya hecha. Para 24000/1001 son 23,976023976…, nunca 24. */
  fps: number;
  /** Campo de ffprobe del que salió, para poder explicar de dónde vino el número. */
  field: "avg_frame_rate" | "r_frame_rate";
}

export interface MediaInspection {
  path: string;
  filename: string;
  sizeBytes: number;
  formatName: string;
  durationMs: number;
  audioTracks: AudioTrack[];
  /**
   * Cadencia del medio, o null cuando no la hay.
   *
   * Null **no es un error**: un WAV o un MP3 no tienen cadencia y son entradas legítimas y
   * frecuentes de un trabajo de subtitulado. Quien la necesite debe tratar el null como «no se
   * sabe» y decirlo, no inventar un valor.
   */
  frameRate: MediaFrameRate | null;
}

interface FfprobeStream {
  index?: number;
  codec_type?: string;
  codec_name?: string;
  codec_long_name?: string;
  channels?: number;
  channel_layout?: string;
  sample_rate?: string;
  bit_rate?: string;
  duration?: string;
  avg_frame_rate?: string;
  r_frame_rate?: string;
  disposition?: { default?: number; attached_pic?: number };
  tags?: Record<string, string>;
}

interface FfprobeDocument {
  format?: { format_name?: string; duration?: string };
  streams?: FfprobeStream[];
}

export interface CommandResult {
  stdout: string;
  stderr: string;
  exitCode: number;
}

export function sanitizeBaseName(filename: string): string {
  const withoutExtension = String(filename || "archivo").replace(/\.[^.]+$/, "");
  const cleaned = withoutExtension
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, "-")
    .replace(/\s+/g, " ")
    .replace(/[ .]+$/g, "")
    .trim();
  return (cleaned || "archivo").slice(0, 120);
}

/**
 * Recorta la salida de error de un proceso antes de meterla en un mensaje.
 *
 * FFmpeg puede escribir megabytes en `stderr` con un archivo roto, y ese texto acaba en la interfaz,
 * en el informe de diagnóstico y en el registro. Se conserva el final, que es donde está el motivo
 * real: las primeras líneas son la cabecera de la compilación y la lista de streams.
 */
export function commandFailureDetail(stderr: string, maximum = 800): string {
  const trimmed = stderr.trim();
  if (trimmed.length <= maximum) return trimmed;
  return `…${trimmed.slice(-maximum)}`;
}

export async function runCommand(executable: string, args: string[], signal?: AbortSignal): Promise<CommandResult> {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(executable, args, { windowsHide: true, stdio: ["ignore", "pipe", "pipe"], signal });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => { stdout += chunk; });
    child.stderr.on("data", (chunk: string) => { stderr += chunk; });
    child.once("error", reject);
    child.once("close", (code) => resolvePromise({ stdout, stderr, exitCode: code ?? -1 }));
  });
}

async function exists(path: string): Promise<boolean> {
  try {
    await access(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/** Flags that make an FFmpeg build non-redistributable inside a proprietary product (D-025). */
const RESTRICTED_BUILD_FLAGS = ["--enable-gpl", "--enable-version3", "--enable-nonfree"] as const;

export interface FfmpegBuildInfo {
  version: string;
  configuration: readonly string[];
  /** Flags found that prevent shipping this binary with a proprietary application. */
  restrictedFlags: readonly string[];
  /**
   * True when the build can be distributed alongside a closed-source product.
   * A build we cannot parse is reported as not redistributable: silence must not read as approval.
   */
  redistributable: boolean;
}

/**
 * Reads the `configuration:` line of `ffmpeg -version` / `ffprobe -version`.
 *
 * The licence of an FFmpeg binary is decided at compile time, not by the package that ships it,
 * so the binary itself is the only trustworthy source.
 */
export function parseFfmpegBuild(versionOutput: string): FfmpegBuildInfo {
  const versionMatch = /^(?:ffmpeg|ffprobe) version (\S+)/mu.exec(versionOutput);
  const configurationMatch = /^\s*configuration:\s*(.*)$/mu.exec(versionOutput);
  const configuration = configurationMatch?.[1]?.trim().split(/\s+/u).filter(Boolean) ?? [];
  const restrictedFlags = RESTRICTED_BUILD_FLAGS.filter((flag) => configuration.includes(flag));
  return {
    version: versionMatch?.[1] ?? "desconocida",
    configuration,
    restrictedFlags,
    redistributable: configuration.length > 0 && restrictedFlags.length === 0
  };
}

/** Runs the binary and reports whether its build may ship with the product. */
export async function inspectMediaBinaryBuild(binaryPath: string): Promise<FfmpegBuildInfo> {
  const result = await runCommand(binaryPath, ["-version"]).catch(() => null);
  if (!result || result.exitCode !== 0) {
    return { version: "desconocida", configuration: [], restrictedFlags: [], redistributable: false };
  }
  return parseFfmpegBuild(result.stdout);
}

// media-core is the lowest layer, so it resolves the root itself instead of importing platform-core,
// which would create a cycle. Keep this expression in sync with `platform-core.repositoryRoot`.
function repositoryRootForSidecars(): string {
  return resolve(process.env.SINCRO_REPO_ROOT ?? process.cwd());
}

/** Sidecar layout the installer is expected to ship: `sidecars/ffmpeg/<platform>-<arch>/`. */
export function sidecarBinaryPath(kind: "ffmpeg" | "ffprobe", root = repositoryRootForSidecars()): string {
  const executable = process.platform === "win32" ? `${kind}.exe` : kind;
  return join(root, "sidecars", "ffmpeg", `${process.platform}-${process.arch}`, executable);
}

export async function resolveMediaBinary(kind: "ffmpeg" | "ffprobe", explicit?: string): Promise<string> {
  if (explicit) {
    const absolute = resolve(explicit);
    if (!(await exists(absolute))) throw new Error(`No se encontró ${kind} en ${absolute}.`);
    return absolute;
  }
  const environmentValue = process.env[kind === "ffmpeg" ? "SINCRO_FFMPEG" : "SINCRO_FFPROBE"];
  if (environmentValue && await exists(environmentValue)) return environmentValue;

  // The shipped sidecar wins over the development packages: what the installer carries must be
  // what runs, and `ffmpeg-static` is a GPL build that cannot be distributed (D-025).
  const sidecar = sidecarBinaryPath(kind);
  if (await exists(sidecar)) return sidecar;

  const executable = process.platform === "win32" ? `${kind}.exe` : kind;
  const localCandidates = kind === "ffmpeg"
    ? [join(process.cwd(), "node_modules", "ffmpeg-static", executable)]
    : [
        join(process.cwd(), "node_modules", "ffprobe-static", "bin", process.platform === "win32" ? "win32" : process.platform, process.arch === "x64" ? "x64" : process.arch, executable),
        join(process.cwd(), "node_modules", "ffprobe-static", executable)
      ];
  for (const candidate of localCandidates) if (await exists(candidate)) return candidate;

  const probe = await runCommand(kind, ["-version"]).catch(() => null);
  if (probe?.exitCode === 0) return kind;
  throw new Error(`No se encontró ${kind}. Instálalo, usa --${kind} o define SINCRO_${kind.toUpperCase()}.`);
}

function toFiniteNumber(value: unknown): number | null {
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

/**
 * Lee una cadencia escrita como fracción, que es como la entrega ffprobe ("24000/1001", "25/1").
 *
 * Devuelve null para todo lo que no sea una fracción utilizable. El caso importante es `"0/0"`: es
 * lo que escriben varios contenedores cuando no llevan número de fotogramas o duración, y significa
 * «no lo sé», no «cero fotogramas por segundo». Lo mismo vale para `0/N` y `N/0`. Confundir esos
 * tres con un dato real es exactamente cómo se acaba derivando una separación absurda.
 */
export function parseFrameRateFraction(value: unknown): { numerator: number; denominator: number; fps: number } | null {
  if (typeof value !== "string") return null;
  const match = /^\s*(\d+)\s*\/\s*(\d+)\s*$/u.exec(value);
  if (!match) return null;
  const numerator = Number(match[1]);
  const denominator = Number(match[2]);
  if (!Number.isFinite(numerator) || !Number.isFinite(denominator) || numerator <= 0 || denominator <= 0) return null;
  return { numerator, denominator, fps: numerator / denominator };
}

/**
 * Elige la cadencia de un stream de video entre los dos campos que publica ffprobe.
 *
 * **Se prefiere `avg_frame_rate` y `r_frame_rate` es sólo el respaldo.** El motivo:
 *
 * - `avg_frame_rate` son fotogramas partido por duración, o sea la cadencia real del material. En
 *   un archivo de cadencia constante sale exacta —24000/1001 para 23,976— y es la que el cliente
 *   nombra cuando pide la entrega.
 * - `r_frame_rate` es la cadencia base que ffprobe deduce de la base de tiempos, y en dos casos
 *   habituales miente hacia arriba: con material entrelazado codificado por campos reporta la
 *   frecuencia de campo (50 en PAL, donde se entrega a 25) y con contenedores de base de tiempos
 *   fina —Matroska en milisegundos— puede reportar 1000. Derivar de ahí daría 40 ms o 2 ms, que es
 *   justo el defecto que este trabajo existe para evitar.
 *
 * El respaldo existe porque `avg_frame_rate` sí viene "0/0" en contenedores que no llevan el conteo
 * de fotogramas, y ahí un número discutible que el consumidor puede descartar rinde más que ninguno.
 * La plausibilidad no se decide aquí: media-core reporta lo que dice el archivo, y es
 * `isUsableFrameRate` de subtitle-core quien decide si se actúa sobre ese número.
 */
export function selectStreamFrameRate(stream: { avg_frame_rate?: unknown; r_frame_rate?: unknown }): MediaFrameRate | null {
  const average = parseFrameRateFraction(stream.avg_frame_rate);
  if (average) return { ...average, field: "avg_frame_rate" };
  const base = parseFrameRateFraction(stream.r_frame_rate);
  if (base) return { ...base, field: "r_frame_rate" };
  return null;
}

export function parseFfprobe(document: FfprobeDocument, path: string, sizeBytes: number): MediaInspection {
  const audioStreams = (document.streams ?? []).filter((stream) => stream.codec_type === "audio");
  const audioTracks: AudioTrack[] = audioStreams.map((stream, audioOrdinal) => {
    const duration = toFiniteNumber(stream.duration);
    return {
      audioOrdinal,
      streamIndex: Number(stream.index ?? audioOrdinal),
      codec: stream.codec_name ?? "unknown",
      codecLongName: stream.codec_long_name ?? stream.codec_name ?? "unknown",
      channels: toFiniteNumber(stream.channels),
      channelLayout: stream.channel_layout ?? "",
      sampleRate: toFiniteNumber(stream.sample_rate),
      bitrate: toFiniteNumber(stream.bit_rate),
      durationMs: duration === null ? null : Math.round(duration * 1_000),
      language: stream.tags?.language ?? "",
      title: stream.tags?.title ?? "",
      isDefault: stream.disposition?.default === 1
    };
  });
  const formatDuration = toFiniteNumber(document.format?.duration);
  const durationMs = formatDuration === null
    ? Math.max(0, ...audioTracks.map((track) => track.durationMs ?? 0))
    : Math.round(formatDuration * 1_000);
  // Sólo un stream de video tiene cadencia. Se descarta el `attached_pic` a propósito: la carátula
  // incrustada de un MP3 viaja como stream de video y ffprobe le pone cadencias inventadas —90000/1
  // es la habitual—, así que sin este filtro un archivo de sólo audio con portada acabaría
  // declarando una cadencia que no existe.
  const videoStream = (document.streams ?? []).find(
    (stream) => stream.codec_type === "video" && stream.disposition?.attached_pic !== 1
  );
  return {
    path,
    filename: basename(path),
    sizeBytes,
    formatName: document.format?.format_name ?? "unknown",
    durationMs,
    audioTracks,
    frameRate: videoStream ? selectStreamFrameRate(videoStream) : null
  };
}

export async function inspectMedia(path: string, ffprobePath?: string, signal?: AbortSignal): Promise<MediaInspection> {
  const absolute = resolve(path);
  const fileStat = await stat(absolute).catch(() => null);
  if (!fileStat?.isFile()) throw new Error(`No existe el archivo multimedia: ${absolute}`);
  const ffprobe = await resolveMediaBinary("ffprobe", ffprobePath);
  const result = await runCommand(ffprobe, ["-v", "error", "-show_format", "-show_streams", "-of", "json", absolute], signal);
  if (result.exitCode !== 0) throw new Error(`ffprobe no pudo inspeccionar el archivo: ${result.stderr.trim()}`);
  let document: FfprobeDocument;
  try {
    document = JSON.parse(result.stdout) as FfprobeDocument;
  } catch {
    throw new Error("ffprobe devolvió JSON inválido.");
  }
  const inspection = parseFfprobe(document, absolute, fileStat.size);
  if (inspection.audioTracks.length === 0) throw new Error("El archivo no contiene pistas de audio.");
  return inspection;
}

export function selectAudioTrack(inspection: MediaInspection, audioOrdinal?: number): AudioTrack {
  if (audioOrdinal !== undefined) {
    const selected = inspection.audioTracks.find((track) => track.audioOrdinal === audioOrdinal);
    if (!selected) throw new RangeError(`La pista de audio ${audioOrdinal} no existe.`);
    return selected;
  }
  return inspection.audioTracks.find((track) => track.isDefault) ?? inspection.audioTracks[0]!;
}

export interface PrepareAudioOptions {
  inputPath: string;
  outputPath: string;
  audioOrdinal: number;
  channelIndex?: number;
  startSeconds?: number;
  durationSeconds?: number;
}

export function buildPrepareAudioArgs(options: PrepareAudioOptions): string[] {
  const startSeconds = options.startSeconds ?? 0;
  const durationSeconds = options.durationSeconds ?? 600;
  if (!Number.isInteger(options.audioOrdinal) || options.audioOrdinal < 0) throw new RangeError("El ordinal de pista no es válido.");
  if (options.channelIndex !== undefined && (!Number.isInteger(options.channelIndex) || options.channelIndex < 0 || options.channelIndex > 63)) {
    throw new RangeError("El canal de audio no es válido.");
  }
  if (!Number.isFinite(startSeconds) || startSeconds < 0) throw new RangeError("El inicio debe ser positivo.");
  if (!Number.isFinite(durationSeconds) || durationSeconds <= 0 || durationSeconds > 600) {
    throw new RangeError("La duración de cada bloque debe estar entre 0 y 600 segundos.");
  }
  const channelFilter = options.channelIndex === undefined
    ? []
    : ["-af", `pan=mono|c0=c${options.channelIndex}`];
  return [
    "-hide_banner", "-nostdin", "-y", "-i", resolve(options.inputPath),
    "-ss", String(startSeconds), "-t", String(durationSeconds),
    "-map", `0:a:${options.audioOrdinal}`, "-vn", "-sn", "-dn",
    ...channelFilter,
    "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", resolve(options.outputPath)
  ];
}

export function selectAudioChannel(track: AudioTrack, channelIndex: number | null | undefined): number | null {
  if (channelIndex === null || channelIndex === undefined) return null;
  if (!Number.isInteger(channelIndex) || channelIndex < 0) throw new RangeError("El canal de audio no es válido.");
  if (track.channels === null || channelIndex >= track.channels) {
    throw new RangeError(`El canal ${channelIndex + 1} no existe en la pista seleccionada.`);
  }
  return channelIndex;
}

export async function prepareAudioClip(
  options: PrepareAudioOptions,
  ffmpegPath?: string,
  signal?: AbortSignal,
  ffprobePath?: string
): Promise<{ path: string; elapsedMs: number; verification: PreparedAudioVerification }> {
  await mkdir(dirname(resolve(options.outputPath)), { recursive: true });
  const ffmpeg = await resolveMediaBinary("ffmpeg", ffmpegPath);
  const started = performance.now();
  const result = await runCommand(ffmpeg, buildPrepareAudioArgs(options), signal);
  if (result.exitCode !== 0) throw new Error(`FFmpeg no pudo preparar la pista: ${result.stderr.trim()}`);
  const outputStat = await stat(resolve(options.outputPath)).catch(() => null);
  if (!outputStat?.isFile() || outputStat.size < 44) throw new Error("FFmpeg no produjo un WAV utilizable.");
  const verification = await verifyPreparedAudio(resolve(options.outputPath), options.durationSeconds ?? 600, ffprobePath, signal);
  return { path: resolve(options.outputPath), elapsedMs: performance.now() - started, verification };
}

export interface PreparedAudioVerification {
  codec: string;
  sampleRate: number;
  channels: number;
  durationMs: number;
  videoStreamCount: number;
}

export async function verifyPreparedAudio(
  path: string,
  maximumDurationSeconds: number,
  ffprobePath?: string,
  signal?: AbortSignal
): Promise<PreparedAudioVerification> {
  const ffprobe = await resolveMediaBinary("ffprobe", ffprobePath);
  const result = await runCommand(ffprobe, ["-v", "error", "-show_format", "-show_streams", "-of", "json", resolve(path)], signal);
  if (result.exitCode !== 0) throw new Error(`No se pudo verificar el WAV preparado: ${result.stderr.trim()}`);
  const document = JSON.parse(result.stdout) as FfprobeDocument;
  const streams = document.streams ?? [];
  const audioStreams = streams.filter((stream) => stream.codec_type === "audio");
  const videoStreamCount = streams.filter((stream) => stream.codec_type === "video").length;
  if (audioStreams.length !== 1 || videoStreamCount !== 0) {
    throw new Error("El corte preparado no contiene exactamente una pista de audio y cero pistas de video.");
  }
  const audio = audioStreams[0]!;
  const codec = audio.codec_name ?? "unknown";
  const sampleRate = Number(audio.sample_rate ?? 0);
  const channels = Number(audio.channels ?? 0);
  const durationMs = Math.round(Number(document.format?.duration ?? audio.duration ?? 0) * 1_000);
  if (codec !== "pcm_s16le" || sampleRate !== 16_000 || channels !== 1) {
    throw new Error(`El WAV no es PCM s16le mono/16 kHz (${codec}, ${channels} ch, ${sampleRate} Hz).`);
  }
  if (durationMs > maximumDurationSeconds * 1_000 + 100) throw new Error("El WAV preparado supera el límite temporal solicitado.");
  return { codec, sampleRate, channels, durationMs, videoStreamCount };
}

export interface MediaStreamManifest {
  videoCodecs: string[];
  audioCodecs: string[];
  subtitleCodecs: string[];
  durationMs: number;
}

export async function inspectMediaStreams(
  path: string,
  ffprobePath?: string,
  signal?: AbortSignal
): Promise<MediaStreamManifest> {
  const absolute = resolve(path);
  const ffprobe = await resolveMediaBinary("ffprobe", ffprobePath);
  const result = await runCommand(
    ffprobe,
    ["-v", "error", "-show_format", "-show_streams", "-of", "json", absolute],
    signal
  );
  if (result.exitCode !== 0) throw new Error(`No se pudo verificar el contenedor: ${result.stderr.trim()}`);
  const document = JSON.parse(result.stdout) as FfprobeDocument;
  const streams = document.streams ?? [];
  const codecs = (type: string) => streams
    .filter((stream) => stream.codec_type === type)
    .map((stream) => stream.codec_name ?? "unknown");
  return {
    videoCodecs: codecs("video"),
    audioCodecs: codecs("audio"),
    subtitleCodecs: codecs("subtitle"),
    durationMs: Math.max(0, Math.round(Number(document.format?.duration ?? 0) * 1_000))
  };
}

export interface SoftSubtitleTrack {
  path: string;
  language: string;
  title: string;
}

export interface MuxSoftSubtitlesOptions {
  inputPath: string;
  outputPath: string;
  subtitles: SoftSubtitleTrack[];
  inputSubtitleCount: number;
}

function isMovContainer(path: string): boolean {
  return /\.(?:mp4|m4v|mov)$/iu.test(path);
}

export function buildMuxSoftSubtitlesArgs(options: MuxSoftSubtitlesOptions): string[] {
  if (options.subtitles.length === 0) throw new RangeError("Se necesita al menos una pista de subtítulos.");
  if (!Number.isInteger(options.inputSubtitleCount) || options.inputSubtitleCount < 0) {
    throw new RangeError("La cantidad de subtítulos existentes no es válida.");
  }
  const args = ["-hide_banner", "-nostdin", "-n", "-i", resolve(options.inputPath)];
  for (const subtitle of options.subtitles) args.push("-i", resolve(subtitle.path));
  args.push("-map", "0");
  for (let index = 0; index < options.subtitles.length; index += 1) {
    args.push("-map", `${index + 1}:0`);
  }
  args.push("-map_metadata", "0", "-map_chapters", "0", "-c", "copy");
  for (let index = 0; index < options.subtitles.length; index += 1) {
    const outputSubtitleIndex = options.inputSubtitleCount + index;
    const subtitle = options.subtitles[index]!;
    if (isMovContainer(options.outputPath)) {
      args.push(`-c:s:${outputSubtitleIndex}`, "mov_text");
    }
    args.push(
      `-metadata:s:s:${outputSubtitleIndex}`,
      `language=${subtitle.language}`,
      `-metadata:s:s:${outputSubtitleIndex}`,
      `title=${subtitle.title}`,
      `-disposition:s:${outputSubtitleIndex}`,
      "0"
    );
  }
  args.push(resolve(options.outputPath));
  return args;
}

export interface MuxVerification extends MediaStreamManifest {
  outputPath: string;
  newSubtitleCodecs: string[];
  elapsedMs: number;
}

export async function muxSoftSubtitles(
  options: Omit<MuxSoftSubtitlesOptions, "inputSubtitleCount">,
  ffmpegPath?: string,
  ffprobePath?: string,
  signal?: AbortSignal
): Promise<MuxVerification> {
  const inputPath = resolve(options.inputPath);
  const outputPath = resolve(options.outputPath);
  if (inputPath === outputPath) throw new Error("La salida no puede reemplazar el medio original.");
  const before = await inspectMediaStreams(inputPath, ffprobePath, signal);
  if (before.videoCodecs.length === 0) throw new Error("El medio no contiene una pista de video para integrar subtítulos.");
  await mkdir(dirname(outputPath), { recursive: true });
  const ffmpeg = await resolveMediaBinary("ffmpeg", ffmpegPath);
  const started = performance.now();
  const result = await runCommand(ffmpeg, buildMuxSoftSubtitlesArgs({
    ...options,
    inputPath,
    outputPath,
    inputSubtitleCount: before.subtitleCodecs.length
  }), signal);
  if (result.exitCode !== 0) {
    await unlink(outputPath).catch(() => undefined);
    throw new Error(`FFmpeg no pudo integrar los subtítulos: ${result.stderr.trim()}`);
  }
  const outputStat = await stat(outputPath).catch(() => null);
  if (!outputStat?.isFile() || outputStat.size === 0) {
    await unlink(outputPath).catch(() => undefined);
    throw new Error("FFmpeg no produjo un video subtitulado utilizable.");
  }
  const after = await inspectMediaStreams(outputPath, ffprobePath, signal);
  const expectedSubtitleCount = before.subtitleCodecs.length + options.subtitles.length;
  const sameCodecs = (left: string[], right: string[]) =>
    left.length === right.length && left.every((codec, index) => codec === right[index]);
  const newSubtitleCodecs = after.subtitleCodecs.slice(before.subtitleCodecs.length);
  const expectedNewCodec = isMovContainer(outputPath) ? "mov_text" : "subrip";
  const durationToleranceMs = 1_000;
  if (
    !sameCodecs(before.videoCodecs, after.videoCodecs)
    || !sameCodecs(before.audioCodecs, after.audioCodecs)
    || after.subtitleCodecs.length !== expectedSubtitleCount
    || newSubtitleCodecs.some((codec) => codec !== expectedNewCodec)
    || Math.abs(before.durationMs - after.durationMs) > durationToleranceMs
  ) {
    await unlink(outputPath).catch(() => undefined);
    throw new Error("La verificación detectó cambios inesperados en las pistas del video.");
  }
  return {
    ...after,
    outputPath,
    newSubtitleCodecs,
    elapsedMs: performance.now() - started
  };
}
