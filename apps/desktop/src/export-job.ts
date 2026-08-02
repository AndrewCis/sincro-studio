import { constants } from "node:fs";
import { access, copyFile, mkdir, stat, unlink } from "node:fs/promises";
import { basename, dirname, extname, join, resolve } from "node:path";
import {
  inspectMediaStreams,
  muxSoftSubtitles,
  sanitizeBaseName,
  type SoftSubtitleTrack
} from "../../../packages/media-core/src/index.js";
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
}

export interface ExportPlan {
  directory: string;
  stem: string;
  srtPath: string | null;
  textPath: string | null;
  translatedSrtPath: string | null;
  translatedTextPath: string | null;
  embeddedVideoPath: string | null;
}

function candidatePlan(input: ExportPlanInput, stem: string): ExportPlan {
  const translatedStem = input.translationTarget ? `${stem}.${input.translationTarget}` : null;
  const exportSrt = input.exportSrt ?? input.outputFormat !== "text";
  const exportText = input.exportText ?? input.outputFormat !== "srt";
  return {
    directory: resolve(input.directory),
    stem,
    srtPath: exportSrt ? join(input.directory, `${stem}.srt`) : null,
    textPath: exportText ? join(input.directory, `${stem}.txt`) : null,
    translatedSrtPath: exportSrt && translatedStem ? join(input.directory, `${translatedStem}.srt`) : null,
    translatedTextPath: exportText && translatedStem ? join(input.directory, `${translatedStem}.txt`) : null,
    embeddedVideoPath: input.embedSubtitles
      ? join(input.directory, `${stem} - subtitulado${muxExtension(input.sourcePath)}`)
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
      plan.embeddedVideoPath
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
  const plan = await createExportPlan({
    directory: exportDirectory,
    sourcePath: request.sourcePath,
    outputFormat: request.outputFormat,
    translationTarget: result.translationTarget,
    ...(request.exportSettings.exportSrt === undefined ? {} : { exportSrt: request.exportSettings.exportSrt }),
    ...(request.exportSettings.exportText === undefined ? {} : { exportText: request.exportSettings.exportText }),
    embedSubtitles: canEmbed
  });
  const created: string[] = [];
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
      throw new Error("El medio original cambió durante la exportación.");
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
    elapsedMs
  };
}
