import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { buildBenchmarkReport, wordsOutsideSpeech, writeBenchmarkReport } from "../../../packages/benchmark-core/src/index.js";
import {
  mergeTranscriptionBlocks,
  planTranscriptionBlocks,
  readCompletedBlock,
  writeCompletedBlock,
  type CompletedTranscriptionBlock
} from "../../../packages/job-core/src/index.js";
import { inspectMedia, prepareAudioClip, selectAudioChannel, selectAudioTrack, type MediaInspection } from "../../../packages/media-core/src/index.js";
import {
  huggingFaceCacheDirectory,
  repositoryRoot,
  resolvePythonExecutable
} from "../../../packages/platform-core/src/index.js";
import { restoreSegmentPunctuation, transcriptToPlainText } from "../../../packages/provider-contracts/src/index.js";
import {
  LOCAL_ENGINE_MINIMUM_FREE_MEMORY_MIB,
  LocalAsrProvider,
  LocalWorkerError
} from "../../../packages/providers/src/index.js";
import { composeSubtitles } from "../../../packages/subtitle-core/src/index.js";
import type {
  DesktopJobProgress,
  DesktopJobResult,
  DesktopMediaInspection,
  DesktopStage,
  StartLocalJobRequest
} from "./contracts.js";
import { NULL_JOB_LOG, type JobLogSink } from "./job-log.js";
import { subtitleConfigForJob } from "./subtitle-config.js";
import { runDesktopTranslation } from "./translation-job.js";

export function toDesktopInspection(inspection: MediaInspection): DesktopMediaInspection {
  return {
    path: inspection.path,
    filename: inspection.filename,
    sizeBytes: inspection.sizeBytes,
    durationMs: inspection.durationMs,
    formatName: inspection.formatName,
    audioTracks: inspection.audioTracks.map((track) => ({
      audioOrdinal: track.audioOrdinal,
      codec: track.codec,
      channels: track.channels,
      channelLayout: track.channelLayout,
      sampleRate: track.sampleRate,
      language: track.language,
      title: track.title,
      isDefault: track.isDefault
    })),
    sourceType: "file",
    sourceUrl: null,
    // La fracción exacta se queda en media-core; el renderer sólo necesita el número para enseñarlo.
    frameRate: inspection.frameRate?.fps ?? null
  };
}

export async function inspectForDesktop(path: string, signal?: AbortSignal): Promise<DesktopMediaInspection> {
  return toDesktopInspection(await inspectMedia(path, undefined, signal));
}

function mapProviderStage(stage: string): { stage: DesktopStage; start: number; span: number } {
  if (stage === "vad") return { stage: "vad", start: 0.12, span: 0.16 };
  if (stage === "transcription") return { stage: "transcribing", start: 0.28, span: 0.40 };
  return { stage: "aligning", start: 0.68, span: 0.32 };
}

export async function runLocalDesktopJob(
  jobId: string,
  request: StartLocalJobRequest,
  outputDirectory: string,
  workDirectory: string,
  onProgress: (progress: DesktopJobProgress) => void,
  signal?: AbortSignal,
  log: JobLogSink = NULL_JOB_LOG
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

  const repoRoot = repositoryRoot();
  const pythonPath = resolvePythonExecutable(repoRoot);
  process.env.HF_HOME ??= huggingFaceCacheDirectory();
  const provider = new LocalAsrProvider({
    pythonPath,
    minimumFreeMemoryMiB: LOCAL_ENGINE_MINIMUM_FREE_MEMORY_MIB
  });
  const completed: CompletedTranscriptionBlock[] = [];
  const preparedBlocks: unknown[] = [];
  log.record({
    stage: "preparing",
    event: "blocks_planned",
    detail: `${blocks.length} bloque(s) de hasta ${Math.round(blocks[0]!.durationMs / 1_000)} s`,
    data: { blockCount: blocks.length, durationMs, provider: "local", locale: request.locale }
  });
  for (const block of blocks) {
    const blockNumber = block.index + 1;
    const blockLabel = `Bloque ${blockNumber}/${blocks.length}`;
    const blockStarted = performance.now();
    const blockDirectory = join(workDirectory, "local", `block-${String(block.index).padStart(4, "0")}`);
    const checkpointPath = join(blockDirectory, "block.complete.json");
    const cached = await readCompletedBlock(checkpointPath, block, "local", request.locale);
    if (cached) {
      completed.push({ block, result: cached });
      report("transcribing", 0.06 + 0.84 * blockNumber / blocks.length, `${blockLabel} recuperado; no se vuelve a transcribir`);
      // Un bloque recuperado es la invariante 10 funcionando: queda registrado porque, ante un
      // fallo reportado, saber cuánto se reaprovechó explica el tiempo que el usuario vio.
      log.record({
        stage: "transcribing",
        event: "block_restored",
        detail: `${blockLabel} recuperado de su checkpoint`,
        data: { blockIndex: block.index, startMs: block.startMs, words: cached.words.length }
      });
      continue;
    }

    log.record({
      stage: "preparing",
      event: "block_started",
      data: { blockIndex: block.index, startMs: block.startMs, durationMs: block.durationMs }
    });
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

    let rawResult;
    try {
      rawResult = await provider.transcribe({
        audioPath: prepared.path,
        durationMs: prepared.verification.durationMs,
        locale: request.locale,
        artifactDirectory: join(blockDirectory, "provider"),
        ...(signal ? { signal } : {}),
        onProgress: (event) => {
          const mapped = mapProviderStage(event.stage);
          const withinBlock = mapped.start + mapped.span * (event.fraction ?? 0);
          report(
            mapped.stage,
            0.06 + 0.84 * (block.index + withinBlock) / blocks.length,
            `${blockLabel} · ${event.detail ?? event.stage}`
          );
          // Sólo los avisos con código llegan al registro. El progreso corriente son miles de
          // líneas que dirían «va por el 43 %» y enterrarían justo lo que se viene a buscar.
          if (event.code) {
            log.record({
              stage: mapped.stage,
              event: "memory_retry",
              detail: `${blockLabel} · ${event.detail ?? event.code}`,
              data: { code: event.code, blockIndex: block.index }
            });
          }
        }
      });
    } catch (error: unknown) {
      // El código y las métricas de la política de memoria (P1-02) son lo único que distingue
      // «se agotó la escalera de fragmentos» de «se quedó sin RAM el equipo», y son el dato que
      // convierte un reporte de fallo en un diagnóstico sin pedirle al usuario que repita la hora.
      log.record({
        stage: "transcribing",
        event: error instanceof LocalWorkerError ? "memory_policy_failed" : "block_failed",
        detail: `${blockLabel} · ${error instanceof Error ? error.message : String(error)}`,
        data: {
          blockIndex: block.index,
          ...(error instanceof LocalWorkerError
            ? { code: error.code, metrics: error.workerMetrics }
            : {})
        }
      });
      throw error;
    }
    const blockResult = restoreSegmentPunctuation(rawResult);
    await writeCompletedBlock(checkpointPath, block, blockResult);
    log.record({
      stage: "transcribing",
      event: "checkpoint_written",
      detail: `${blockLabel} guardado; un reintento ya no lo repite`,
      data: { blockIndex: block.index, words: blockResult.words.length }
    });
    completed.push({ block, result: blockResult });
    log.record({
      stage: "transcribing",
      event: "block_completed",
      data: {
        blockIndex: block.index,
        elapsedMs: Math.round(performance.now() - blockStarted),
        peakVramMiB: blockResult.metrics.peakVramMiB
      }
    });
  }

  report("composing", 0.92, "Consolidando bloques y componiendo subtítulos");
  const result = mergeTranscriptionBlocks(completed);
  // La cadencia sale de la inspección que ya se hizo arriba, no de un dato guardado: el medio es la
  // fuente. Un trabajo encolado antes de los modos no declara `minGapMode` y se resuelve como
  // siempre, con sus milisegundos o con los del compositor. El armado vive en `subtitleConfigForJob`
  // para que este punto —el número que de verdad compone el archivo— esté cubierto por una prueba.
  const config = subtitleConfigForJob(request, inspection, durationMs);
  const composition = composeSubtitles(result.words, config);
  const srtPath = request.outputFormat === "text" && !request.exportSettings.embedSubtitles
    ? null
    : join(outputDirectory, "local.srt");
  const textPath = request.outputFormat === "srt" ? null : join(outputDirectory, "local.txt");
  const normalizedPath = join(outputDirectory, "local.normalized.json");
  const outputWrites = [
    writeFile(normalizedPath, `${JSON.stringify(result, null, 2)}\n`, "utf8"),
    writeFile(join(outputDirectory, "local.qa.json"), `${JSON.stringify({
      cues: composition.cues.length,
      warnings: composition.warnings
    }, null, 2)}\n`, "utf8")
  ];
  if (srtPath) outputWrites.push(writeFile(srtPath, composition.srt, "utf8"));
  if (textPath) outputWrites.push(writeFile(textPath, transcriptToPlainText(result), "utf8"));
  await Promise.all(outputWrites);

  const translation = await runDesktopTranslation({
    providerName: "local",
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
    providerNames: ["local"],
    translation,
    outputFormat: request.outputFormat,
    interface: "desktop"
  }, null, 2)}\n`, "utf8");
  const metric = benchmark.providers[0]!;
  const outsideSpeech = result.speechIntervals
    ? wordsOutsideSpeech(result.words, result.speechIntervals).length
    : null;
  return {
    jobId,
    provider: "local",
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
    wordsOutsideSpeech: outsideSpeech,
    estimatedCostUsd: 0
  };
}
