import { sincroError } from "./errors.js";
import { constants } from "node:fs";
import { access, copyFile, mkdir, readFile, stat, unlink, writeFile } from "node:fs/promises";
import { basename, dirname, extname, join, resolve } from "node:path";
import {
  audioExportExtension,
  exportAudioTrack,
  inspectMedia,
  inspectMediaStreams,
  muxSoftSubtitles,
  sanitizeBaseName,
  selectAudioTrack,
  type AudioExportResult,
  type SoftSubtitleTrack
} from "../../../packages/media-core/src/index.js";
import { parseSrt, type SubtitleCue } from "../../../packages/subtitle-core/src/index.js";
import {
  ITT_FILE_EXTENSION,
  TTML_FILE_EXTENSION,
  serializeItt,
  serializeTtml
} from "../../../packages/subtitle-core/src/delivery-ttml.js";
import {
  STL_FILE_EXTENSION,
  serializeStl
} from "../../../packages/subtitle-core/src/delivery-stl.js";
import { ASS_FILE_EXTENSION, serializeAss } from "../../../packages/subtitle-core/src/delivery-ass.js";
export { deliveryFormatsForFrameRate } from "../../../packages/subtitle-core/src/delivery-formats.js";
import { deliveryFormatsForFrameRate } from "../../../packages/subtitle-core/src/delivery-formats.js";
import type {
  DesktopJobProgress,
  DesktopJobResult,
  StartLocalJobRequest
} from "./contracts.js";

const LANGUAGE_TAGS: Record<string, string> = {
  de: "deu",
  en: "eng",
  es: "spa",
  fr: "fra",
  it: "ita",
  ja: "jpn",
  ko: "kor",
  pt: "por",
  zh: "zho"
};

function languageTag(value: string): string {
  return LANGUAGE_TAGS[value.split("-")[0]!.toLowerCase()] ?? "und";
}

async function pathExists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

function muxExtension(sourcePath: string): string {
  const extension = extname(sourcePath).toLowerCase();
  if (extension === ".mp4" || extension === ".m4v") return ".mp4";
  if (extension === ".mov") return ".mov";
  if (extension === ".mkv") return ".mkv";
  return ".mkv";
}

export interface ExportPlanInput {
  directory: string;
  sourcePath: string;
  outputFormat: StartLocalJobRequest["outputFormat"];
  translationTarget: StartLocalJobRequest["translationTarget"];
  exportSrt?: boolean;
  exportText?: boolean;
  embedSubtitles: boolean;
  exportTtml?: boolean;
  exportItt?: boolean;
  exportStl?: boolean;
  exportAss?: boolean;
  /**
   * La extensión de la pista de audio, ya resuelta por quien llama.
   *
   * No se deduce aquí porque depende del **códec del medio**, y averiguarlo es preguntarle a ffprobe:
   * este planificador sólo mira nombres de archivo. Ausente significa que no se exporta audio.
   */
  audioExtension?: string;
}

export interface ExportPlan {
  directory: string;
  stem: string;
  srtPath: string | null;
  textPath: string | null;
  translatedSrtPath: string | null;
  translatedTextPath: string | null;
  embeddedVideoPath: string | null;
  ttmlPath: string | null;
  ittPath: string | null;
  stlPath: string | null;
  assPath: string | null;
  audioPath: string | null;
}

function candidatePlan(input: ExportPlanInput, stem: string): ExportPlan {
  const translatedStem = input.translationTarget ? `${stem}.${input.translationTarget}` : null;
  const exportSrt = input.exportSrt ?? input.outputFormat !== "text";
  const exportText = input.exportText ?? input.outputFormat !== "srt";
  const junto = (extension: string, pedido: boolean | undefined): string | null =>
    pedido === true ? join(input.directory, `${stem}${extension}`) : null;
  return {
    directory: resolve(input.directory),
    stem,
    srtPath: exportSrt ? join(input.directory, `${stem}.srt`) : null,
    textPath: exportText ? join(input.directory, `${stem}.txt`) : null,
    translatedSrtPath: exportSrt && translatedStem ? join(input.directory, `${translatedStem}.srt`) : null,
    translatedTextPath: exportText && translatedStem ? join(input.directory, `${translatedStem}.txt`) : null,
    embeddedVideoPath: input.embedSubtitles
      ? join(input.directory, `${stem} - subtitulado${muxExtension(input.sourcePath)}`)
      : null,
    ttmlPath: junto(TTML_FILE_EXTENSION, input.exportTtml),
    ittPath: junto(ITT_FILE_EXTENSION, input.exportItt),
    stlPath: junto(STL_FILE_EXTENSION, input.exportStl),
    assPath: junto(ASS_FILE_EXTENSION, input.exportAss),
    // Sufijo propio: sin él, exportar el audio de un .m4a junto al medio original chocaría con el
    // nombre del propio medio, y la exportación se negaría a pisarlo (invariante 7).
    audioPath: input.audioExtension
      ? join(input.directory, `${stem} - audio${input.audioExtension}`)
      : null
  };
}

export async function createExportPlan(input: ExportPlanInput): Promise<ExportPlan> {
  const sourceStem = sanitizeBaseName(basename(input.sourcePath));
  for (let copyNumber = 1; copyNumber < 10_000; copyNumber += 1) {
    const stem = copyNumber === 1 ? sourceStem : `${sourceStem} (${copyNumber})`;
    const plan = candidatePlan(input, stem);
    const paths = [
      plan.srtPath,
      plan.textPath,
      plan.translatedSrtPath,
      plan.translatedTextPath,
      plan.embeddedVideoPath,
      // Los formatos profesionales entran en la búsqueda de nombre libre como todo lo demás: si el
      // `.ttml` existe pero el `.srt` no, el juego entero se desplaza a «(2)» y ninguna entrega
      // anterior se pisa.
      plan.ttmlPath,
      plan.ittPath,
      plan.stlPath,
      plan.assPath,
      plan.audioPath
    ].filter((path): path is string => Boolean(path));
    const collisions = await Promise.all(paths.map(pathExists));
    if (collisions.every((collision) => !collision)) return plan;
  }
  throw new Error("No se pudo encontrar un nombre de exportación disponible.");
}

async function exclusiveCopy(source: string | null, destination: string | null, created: string[]): Promise<void> {
  if (!source || !destination) return;
  await copyFile(resolve(source), resolve(destination), constants.COPYFILE_EXCL);
  created.push(resolve(destination));
}

async function exclusiveWrite(
  destination: string | null,
  contents: string | Uint8Array,
  created: string[]
): Promise<void> {
  if (!destination) return;
  // `wx` y no `w`: la misma exclusividad que `COPYFILE_EXCL` da a las copias. El plan ya eligió un
  // nombre libre, pero entre elegirlo y escribirlo cabe otra exportación, y pisar una entrega ajena
  // es lo único que esta función no puede permitirse (invariante 7).
  await writeFile(resolve(destination), contents, { flag: "wx" });
  created.push(resolve(destination));
}


/**
 * Los formatos profesionales se escriben **a partir del SRT que se acaba de entregar**.
 *
 * No de los cues en memoria ni del JSON normalizado, y es deliberado: así el SRT es la única fuente
 * de verdad y ningún formato puede separarse de él. Si el usuario abre el `.srt` y el `.ttml` del
 * mismo trabajo, llevan exactamente los mismos cues con los mismos cortes de línea, porque uno se
 * hizo del otro.
 */
async function writeDeliveryFormats(
  plan: ExportPlan,
  srtPath: string | null,
  settings: StartLocalJobRequest["exportSettings"],
  language: string,
  created: string[]
): Promise<void> {
  const pedidos = [plan.ttmlPath, plan.ittPath, plan.stlPath, plan.assPath].some(Boolean);
  if (!pedidos) return;
  if (!srtPath) {
    throw sincroError("professional_without_srt", "Los formatos profesionales se escriben a partir del SRT, y este trabajo no lo entrega.");
  }
  const cues: SubtitleCue[] = parseSrt(await readFile(resolve(srtPath), "utf8"));
  const frameRate = settings.deliveryFrameRate ?? null;
  const admitidos = deliveryFormatsForFrameRate(frameRate);

  await exclusiveWrite(
    plan.ttmlPath,
    plan.ttmlPath
      ? serializeTtml(cues, { language, ...(frameRate === null ? {} : { frameRate: { fps: frameRate } }) })
      : "",
    created
  );

  if (plan.ittPath) {
    // Se falla en vez de entregar un iTT con tiempos de reloj: Apple lo rechaza, y entregar un
    // archivo que el destino no acepta es peor que no entregarlo.
    if (!admitidos.itt || frameRate === null) {
      throw new Error(
        `El iTT necesita una cadencia que se pueda escribir como código de tiempo, y la de este trabajo es ${frameRate === null ? "desconocida" : String(frameRate)}.`
      );
    }
    await exclusiveWrite(plan.ittPath, serializeItt(cues, { language, frameRate: { fps: frameRate } }), created);
  }

  if (plan.stlPath) {
    if (!admitidos.stl || frameRate === null) {
      throw new Error(
        `EBU-STL sólo admite 25 o 30 fotogramas por segundo, y la cadencia de este trabajo es ${frameRate === null ? "desconocida" : String(frameRate)}.`
      );
    }
    await exclusiveWrite(plan.stlPath, serializeStl(cues, { frameRate }), created);
  }

  await exclusiveWrite(plan.assPath, plan.assPath ? serializeAss(cues) : "", created);
}

export interface FinalizeDesktopExportOptions {
  request: StartLocalJobRequest;
  result: DesktopJobResult;
  fallbackExportDirectory: string;
  onProgress: (progress: DesktopJobProgress) => void;
  signal?: AbortSignal;
}

export async function finalizeDesktopExport(options: FinalizeDesktopExportOptions): Promise<DesktopJobResult> {
  const started = performance.now();
  const { request, result } = options;
  const requestedSourceDirectory = request.exportSettings.destination === "source-folder" && request.sourceUrl === null;
  const exportDirectory = requestedSourceDirectory
    ? dirname(resolve(request.sourcePath))
    : resolve(options.fallbackExportDirectory);
  await mkdir(exportDirectory, { recursive: true });

  let canEmbed = false;
  if (request.exportSettings.embedSubtitles && request.sourceUrl === null) {
    const streams = await inspectMediaStreams(request.sourcePath, undefined, options.signal);
    canEmbed = streams.videoCodecs.length > 0;
  }

  /**
   * La extensión del audio sale del **códec del medio**, así que hay que preguntarle a ffprobe antes
   * de planificar los nombres. Y sale de `audioExportExtension` y no de `containerExtensionForAudioCodec`
   * a secas porque no es lo mismo copiar la pista que extraer un canal: extraer obliga a rehacer el
   * audio en PCM, y un PCM dentro de un `.m4a` hace que FFmpeg muera con «Could not find tag for
   * codec pcm_s16le».
   */
  let audioExtension: string | null = null;
  if (request.exportSettings.exportAudio) {
    const inspeccion = await inspectMedia(request.sourcePath, undefined, options.signal);
    const pista = selectAudioTrack(inspeccion, request.trackOrdinal);
    audioExtension = audioExportExtension(pista.codec, request.channelIndex);
  }
  const plan = await createExportPlan({
    directory: exportDirectory,
    sourcePath: request.sourcePath,
    outputFormat: request.outputFormat,
    translationTarget: result.translationTarget,
    ...(request.exportSettings.exportSrt === undefined ? {} : { exportSrt: request.exportSettings.exportSrt }),
    ...(request.exportSettings.exportText === undefined ? {} : { exportText: request.exportSettings.exportText }),
    embedSubtitles: canEmbed,
    ...(request.exportSettings.exportTtml === undefined ? {} : { exportTtml: request.exportSettings.exportTtml }),
    ...(request.exportSettings.exportItt === undefined ? {} : { exportItt: request.exportSettings.exportItt }),
    ...(request.exportSettings.exportStl === undefined ? {} : { exportStl: request.exportSettings.exportStl }),
    ...(request.exportSettings.exportAss === undefined ? {} : { exportAss: request.exportSettings.exportAss }),
    ...(audioExtension === null ? {} : { audioExtension })
  });
  const created: string[] = [];
  let audioExport: AudioExportResult | null = null;
  const originalBefore = await stat(request.sourcePath);
  options.onProgress({
    jobId: result.jobId,
    stage: "exporting",
    fraction: 0.985,
    detail: requestedSourceDirectory
      ? "Guardando junto al medio original"
      : "Guardando los archivos finales",
    elapsedMs: result.elapsedMs
  });

  try {
    await exclusiveCopy(result.srtPath, plan.srtPath, created);
    await exclusiveCopy(result.textPath, plan.textPath, created);
    await exclusiveCopy(result.translatedSrtPath, plan.translatedSrtPath, created);
    await exclusiveCopy(result.translatedTextPath, plan.translatedTextPath, created);

    /**
     * Los formatos profesionales, del SRT ya copiado. Van dentro del mismo `try` que todo lo demás, y
     * eso es lo que hace que un iTT imposible no deje media entrega en el disco: el `catch` borra lo
     * creado. Un juego incompleto de entregables es peor que ninguno, porque parece completo.
     */
    await writeDeliveryFormats(plan, plan.srtPath, request.exportSettings, languageTag(request.locale), created);

    /**
     * La pista de audio original (P1-06). Va aquí dentro, con el resto, por dos motivos: si falla se
     * borra todo lo creado —la entrega es entera o no es—, y porque su archivo ya entró en la
     * búsqueda de nombre libre y tiene que escribirse antes de que nadie más lo ocupe.
     *
     * `exportAudioTrack` verifica con ffprobe que la copia conservó el códec y borra su salida si no,
     * así que aquí no hace falta comprobarlo otra vez: lo que llegue, llegó bien.
     */
    if (plan.audioPath) {
      audioExport = await exportAudioTrack({
        inputPath: request.sourcePath,
        outputPath: plan.audioPath,
        audioOrdinal: request.trackOrdinal,
        ...(request.channelIndex === null ? {} : { channelIndex: request.channelIndex })
      }, undefined, undefined, options.signal);
      created.push(resolve(plan.audioPath));
    }

    if (plan.embeddedVideoPath) {
      const subtitles: SoftSubtitleTrack[] = [];
      if (result.srtPath) {
        subtitles.push({
          path: result.srtPath,
          language: languageTag(request.locale),
          title: `Sincro Studio · Original (${request.locale})`
        });
      }
      if (result.translatedSrtPath && result.translationTarget) {
        subtitles.push({
          path: result.translatedSrtPath,
          language: languageTag(result.translationTarget),
          title: `Sincro Studio · ${result.translationTarget.toUpperCase()}`
        });
      }
      if (subtitles.length > 0) {
        await muxSoftSubtitles({
          inputPath: request.sourcePath,
          outputPath: plan.embeddedVideoPath,
          subtitles
        }, undefined, undefined, options.signal);
        created.push(resolve(plan.embeddedVideoPath));
      }
    }

    const originalAfter = await stat(request.sourcePath);
    if (originalBefore.size !== originalAfter.size || originalBefore.mtimeMs !== originalAfter.mtimeMs) {
      throw sincroError("source_changed_during_export", "El medio original cambió durante la exportación.");
    }
  } catch (error) {
    await Promise.all(created.map((path) => unlink(path).catch(() => undefined)));
    throw error;
  }

  const elapsedMs = result.elapsedMs + performance.now() - started;
  options.onProgress({
    jobId: result.jobId,
    stage: "complete",
    fraction: 1,
    detail: plan.embeddedVideoPath
      ? "Archivos y video subtitulado listos"
      : "Archivos finales listos",
    elapsedMs
  });
  return {
    ...result,
    artifactDirectory: result.outputDirectory,
    outputDirectory: plan.directory,
    srtPath: plan.srtPath,
    textPath: plan.textPath,
    translatedSrtPath: plan.translatedSrtPath,
    translatedTextPath: plan.translatedTextPath,
    embeddedVideoPath: plan.embeddedVideoPath,
    ttmlPath: plan.ttmlPath,
    ittPath: plan.ittPath,
    stlPath: plan.stlPath,
    assPath: plan.assPath,
    audioPath: plan.audioPath,
    // Se declara sólo cuando hay archivo: ausente si no se exportó audio, y el booleano de verdad
    // cuando sí, para que la interfaz distinga «no se pidió» de «se pidió y conserva el original».
    ...(audioExport ? { audioReencoded: audioExport.reencoded } : {}),
    elapsedMs
  };
}
