import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { buildBenchmarkReport, writeBenchmarkReport } from "../../../packages/benchmark-core/src/index.js";
import {
  mergeTranscriptionBlocks,
  planTranscriptionBlocks,
  readCompletedBlock,
  writeCompletedBlock,
  type CompletedTranscriptionBlock
} from "../../../packages/job-core/src/index.js";
import { inspectMedia, prepareAudioClip, selectAudioChannel, selectAudioTrack } from "../../../packages/media-core/src/index.js";
import { AzureBatchProvider, type AzureBatchOptions } from "../../../packages/providers/src/index.js";
import { transcriptToPlainText } from "../../../packages/provider-contracts/src/index.js";
import { composeSubtitles } from "../../../packages/subtitle-core/src/index.js";
import type { DesktopJobProgress, DesktopJobResult, DesktopStage, StartLocalJobRequest } from "./contracts.js";
import { subtitleConfigForJob } from "./subtitle-config.js";
import { runDesktopTranslation } from "./translation-job.js";

export async function runAzureDesktopJob(
  jobId: string,
  request: StartLocalJobRequest,
  outputDirectory: string,
  workDirectory: string,
  options: AzureBatchOptions,
  onProgress: (progress: DesktopJobProgress) => void,
  signal?: AbortSignal
): Promise<DesktopJobResult> {
  const started = performance.now();
  const report = (stage: DesktopStage, fraction: number, detail: string) => onProgress({
    jobId,
    stage,
    fraction: Math.max(0, Math.min(1, fraction)),
    detail,
    elapsedMs: performance.now() - started
  });

  report("analyzing", 0.02, "Leyendo el contenedor y sus pistas");
  const inspection = await inspectMedia(request.sourcePath, undefined, signal);
  const track = selectAudioTrack(inspection, request.trackOrdinal);
  const channelIndex = selectAudioChannel(track, request.channelIndex);
  const sourceStartSeconds = request.startSeconds ?? 0;
  const sourceStartMs = Math.round(sourceStartSeconds * 1_000);
  const availableDurationMs = inspection.durationMs - sourceStartMs;
  if (availableDurationMs < 1) throw new RangeError("El inicio está fuera de la duración del medio.");
  const requestedDurationMs = Math.round(request.durationSeconds * 1_000);
  const durationMs = Math.max(1, Math.min(requestedDurationMs, availableDurationMs));
  const durationSeconds = durationMs / 1_000;
  const blocks = planTranscriptionBlocks(durationMs);
  await Promise.all([mkdir(outputDirectory, { recursive: true }), mkdir(workDirectory, { recursive: true })]);
  const provider = new AzureBatchProvider(options);
  const completed: CompletedTranscriptionBlock[] = [];
  const preparedBlocks: unknown[] = [];
  for (const block of blocks) {
    const blockNumber = block.index + 1;
    const blockLabel = `Bloque ${blockNumber}/${blocks.length}`;
    const blockDirectory = join(workDirectory, "azure", `block-${String(block.index).padStart(4, "0")}`);
    const checkpointPath = join(blockDirectory, "block.complete.json");
    const cached = await readCompletedBlock(checkpointPath, block, "azure", request.locale);
    if (cached) {
      completed.push({ block, result: cached });
      report("transcribing", 0.06 + 0.84 * blockNumber / blocks.length, `${blockLabel} recuperado; no se vuelve a cobrar`);
      continue;
    }

    report("preparing", 0.06 + 0.84 * (block.index + 0.02) / blocks.length, `${blockLabel} · extrayendo audio`);
    const prepared = await prepareAudioClip({
      inputPath: inspection.path,
      outputPath: join(blockDirectory, "selected-track.wav"),
      audioOrdinal: track.audioOrdinal,
      startSeconds: sourceStartSeconds + block.startMs / 1_000,
      durationSeconds: block.durationMs / 1_000,
      ...(channelIndex === null ? {} : { channelIndex })
    }, undefined, signal);
    preparedBlocks.push({ block, prepared });
    report("preparing", 0.06 + 0.84 * (block.index + 0.12) / blocks.length, `${blockLabel} · PCM mono a 16 kHz verificado`);

    await mkdir(join(blockDirectory, "provider"), { recursive: true });
    const blockResult = await provider.transcribe({
      audioPath: prepared.path,
      durationMs: prepared.verification.durationMs,
      locale: request.locale,
      artifactDirectory: join(blockDirectory, "provider"),
      ...(signal ? { signal } : {}),
      onProgress: (event) => {
        const withinBlock = event.stage === "upload" ? 0.25 : event.stage === "complete" ? 1 : 0.45;
        const stage: DesktopStage = event.stage === "upload" ? "preparing" : "transcribing";
        report(
          stage,
          0.06 + 0.84 * (block.index + withinBlock) / blocks.length,
          `${blockLabel} · ${event.detail ? `Azure: ${event.detail}` : event.stage === "upload" ? "audio temporal enviado a Azure" : "Azure está procesando la transcripción"}`
        );
      }
    });
    await writeCompletedBlock(checkpointPath, block, blockResult);
    completed.push({ block, result: blockResult });
  }

  report("composing", 0.92, "Consolidando bloques y componiendo subtítulos con tiempos de Azure");
  const result = mergeTranscriptionBlocks(completed);
  // Invariante 4: el compositor y sus parámetros son los mismos para Azure y para la ruta local, así
  // que el armado del `config` es literalmente la misma función y la cadencia sale del mismo medio.
  const config = subtitleConfigForJob(request, inspection, durationMs);
  const composition = composeSubtitles(result.words, config);
  const srtPath = request.outputFormat === "text" && !request.exportSettings.embedSubtitles
    ? null
    : join(outputDirectory, "azure.srt");
  const textPath = request.outputFormat === "srt" ? null : join(outputDirectory, "azure.txt");
  const normalizedPath = join(outputDirectory, "azure.normalized.json");
  const outputWrites = [
    writeFile(normalizedPath, `${JSON.stringify(result, null, 2)}\n`, "utf8"),
    writeFile(join(outputDirectory, "azure.qa.json"), `${JSON.stringify({ cues: composition.cues.length, warnings: composition.warnings }, null, 2)}\n`, "utf8")
  ];
  if (srtPath) outputWrites.push(writeFile(srtPath, composition.srt, "utf8"));
  if (textPath) outputWrites.push(writeFile(textPath, transcriptToPlainText(result), "utf8"));
  await Promise.all(outputWrites);

  const translation = await runDesktopTranslation({
    providerName: "azure",
    locale: request.locale,
    targetLanguage: request.translationTarget,
    translationProfile: request.translationProfile ?? "auto",
    sourceComposition: composition,
    subtitleConfig: config,
    outputFormat: request.outputFormat,
    forceSrt: request.exportSettings.embedSubtitles,
    outputDirectory,
    workDirectory,
    ...(signal ? { signal } : {}),
    onProgress: (event) => report(
      "translating",
      event.stage === "loading" ? 0.94 : 0.94 + 0.035 * (event.fraction ?? 0),
      event.detail ?? "Traduciendo subtítulos localmente"
    )
  });

  report("verifying", 0.98, "Validando tiempos, líneas y solapamientos");
  const benchmark = buildBenchmarkReport({
    sourcePath: inspection.path,
    audioTrackOrdinal: track.audioOrdinal,
    audioChannelIndex: channelIndex,
    startSeconds: sourceStartSeconds,
    durationSeconds,
    locale: request.locale,
    subtitleConfig: config,
    entries: [{ result, composition }]
  });
  await writeBenchmarkReport(outputDirectory, benchmark);
  await writeFile(join(outputDirectory, "run.json"), `${JSON.stringify({
    inspection,
    selectedTrack: track,
    selectedChannelIndex: channelIndex,
    sourceStartSeconds,
    transcriptionBlocks: blocks,
    preparedBlocks,
    resumableWorkDirectory: workDirectory,
    providerNames: ["azure"],
    translation,
    outputFormat: request.outputFormat,
    interface: "desktop"
  }, null, 2)}\n`, "utf8");
  const metric = benchmark.providers[0]!;
  return {
    jobId,
    provider: "azure",
    artifactDirectory: outputDirectory,
    outputDirectory,
    outputFormat: request.outputFormat,
    srtPath,
    textPath,
    normalizedPath,
    translatedSrtPath: translation?.srtPath ?? null,
    translatedTextPath: translation?.textPath ?? null,
    embeddedVideoPath: null,
    translationTarget: translation?.targetLanguage ?? null,
    translationElapsedMs: translation?.elapsedMs ?? 0,
    translationModel: translation?.model ?? null,
    translationProfile: translation?.profile ?? null,
    translationFallbackReason: translation?.fallbackReason ?? null,
    durationSeconds,
    elapsedMs: performance.now() - started,
    peakVramMiB: translation
      ? Math.max(metric.peakVramMiB ?? 0, translation.peakVramMiB ?? 0)
      : metric.peakVramMiB,
    wordCount: result.words.length,
    cueCount: composition.cues.length,
    warningCount: composition.warnings.length + (translation?.warningCount ?? 0),
    wordsOutsideSpeech: null,
    estimatedCostUsd: result.metrics.estimatedCostUsd
  };
}
