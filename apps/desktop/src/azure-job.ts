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
import {
  applyGlossary,
  glossaryTranslationTerms
} from "../../../packages/subtitle-core/src/glossary.js";
import { composeSubtitles } from "../../../packages/subtitle-core/src/index.js";
import type { DesktopJobProgress, DesktopJobResult, DesktopStage, StartLocalJobRequest } from "./contracts.js";
import { NULL_JOB_LOG, type JobLogSink } from "./job-log.js";
import { writeTranscriptionQaReport } from "./qa-report.js";
import { subtitleConfigForJob } from "./subtitle-config.js";
import { runDesktopTranslations, translationProgressStep } from "./translation-job.js";
import { singularTranslationFields, translationTargetsOf } from "./translation-targets.js";

export async function runAzureDesktopJob(
  jobId: string,
  request: StartLocalJobRequest,
  outputDirectory: string,
  workDirectory: string,
  options: AzureBatchOptions,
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
  const provider = new AzureBatchProvider(options);
  const completed: CompletedTranscriptionBlock[] = [];
  const preparedBlocks: unknown[] = [];
  log.record({
    stage: "preparing",
    event: "blocks_planned",
    detail: `${blocks.length} bloque(s) de hasta ${Math.round(blocks[0]!.durationMs / 1_000)} s`,
    data: { blockCount: blocks.length, durationMs, provider: "azure", locale: request.locale }
  });
  for (const block of blocks) {
    const blockNumber = block.index + 1;
    const blockLabel = `Bloque ${blockNumber}/${blocks.length}`;
    const blockStarted = performance.now();
    const blockDirectory = join(workDirectory, "azure", `block-${String(block.index).padStart(4, "0")}`);
    const checkpointPath = join(blockDirectory, "block.complete.json");
    // `null` porque Azure no es un motor de este equipo: no hay bits que comparar. Se escribe en
    // vez de omitirse para que el guardián no se pueda saltar por descuido.
    const cached = await readCompletedBlock(checkpointPath, block, "azure", request.locale, null);
    if (cached) {
      completed.push({ block, result: cached });
      report("transcribing", 0.06 + 0.84 * blockNumber / blocks.length, `${blockLabel} recuperado; no se vuelve a cobrar`);
      // En Azure un bloque recuperado además significa dinero que no se volvió a gastar.
      log.record({
        stage: "transcribing",
        event: "block_restored",
        detail: `${blockLabel} recuperado de su checkpoint; no se vuelve a cobrar`,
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

    await mkdir(join(blockDirectory, "provider"), { recursive: true });
    let blockResult;
    try {
      blockResult = await provider.transcribe({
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
    } catch (error: unknown) {
      // El mensaje de Azure puede traer la URL del contenedor con su SAS dentro. Se registra
      // igualmente porque sin él no hay diagnóstico posible, y es la redacción del escritor —no
      // quien llama— la que garantiza que la firma no llegue al archivo (invariante 8).
      log.record({
        stage: "transcribing",
        event: "block_failed",
        detail: `${blockLabel} · ${error instanceof Error ? error.message : String(error)}`,
        data: { blockIndex: block.index }
      });
      throw error;
    }
    await writeCompletedBlock(checkpointPath, block, blockResult);
    log.record({
      stage: "transcribing",
      event: "checkpoint_written",
      detail: `${blockLabel} guardado; un reintento ya no lo vuelve a cobrar`,
      data: { blockIndex: block.index, words: blockResult.words.length }
    });
    completed.push({ block, result: blockResult });
    log.record({
      stage: "transcribing",
      event: "block_completed",
      data: {
        blockIndex: block.index,
        elapsedMs: Math.round(performance.now() - blockStarted),
        estimatedCostUsd: blockResult.metrics.estimatedCostUsd
      }
    });
  }

  report("composing", 0.92, "Consolidando bloques y componiendo subtítulos con tiempos de Azure");
  const result = mergeTranscriptionBlocks(completed);
  // Invariante 4: el compositor y sus parámetros son los mismos para Azure y para la ruta local, así
  // que el armado del `config` es literalmente la misma función y la cadencia sale del mismo medio.
  const config = subtitleConfigForJob(request, inspection, durationMs);
  // El glosario es del proyecto, no del motor: si se aplicara sólo en la ruta local, el mismo
  // material daría términos distintos según qué motor se eligió aquella tarde. Se aplica igual y se
  // registra igual que en `local-job.ts`.
  const glosario = applyGlossary(result.words, request.glossary ?? []);
  for (const cambio of glosario.changes) {
    log.record({
      stage: "composing",
      event: "glossary_applied",
      detail: `«${cambio.from}» → «${cambio.to}» ${cambio.count} ${cambio.count === 1 ? "vez" : "veces"}`,
      data: { from: cambio.from, to: cambio.to, count: cambio.count }
    });
  }
  const composition = composeSubtitles(glosario.words, config);
  const srtPath = request.outputFormat === "text" && !request.exportSettings.embedSubtitles
    ? null
    : join(outputDirectory, "azure.srt");
  const textPath = request.outputFormat === "srt" ? null : join(outputDirectory, "azure.txt");
  const normalizedPath = join(outputDirectory, "azure.normalized.json");
  const outputWrites = [
    writeFile(normalizedPath, `${JSON.stringify(result, null, 2)}\n`, "utf8"),
    // El mismo escritor que la ruta local, para que un archivo entregado diga siempre con qué motor
    // se hizo y con el mismo formato. Azure no declara precisión porque no es un motor de este
    // equipo: inventarle una sería peor que callarla.
    writeTranscriptionQaReport({
      path: join(outputDirectory, "azure.qa.json"),
      provider: "azure",
      result,
      composition
    })
  ];
  if (srtPath) outputWrites.push(writeFile(srtPath, composition.srt, "utf8"));
  if (textPath) outputWrites.push(writeFile(textPath, transcriptToPlainText(result), "utf8"));
  await Promise.all(outputWrites);

  const protectedTerms = glossaryTranslationTerms(request.glossary ?? []);
  /**
   * **Azure admite tantos idiomas como la ruta local, y por una razón concreta: la traducción no es
   * de Azure.** Lo único que se hace en la nube es transcribir; traducir lo hace el mismo motor local
   * y el mismo `runDesktopTranslations` que en `local-job.ts` —de ahí el «localmente» del texto de
   * avance—, así que no hay ni un límite ni un coste extra que justifiquen quedarse en un idioma.
   * Limitarlo aquí sería una diferencia entre motores que nada en el código sostiene, y de esas nace
   * que el mismo material entregue cosas distintas según qué motor se eligió aquella tarde.
   */
  const targetLanguages = translationTargetsOf(request);
  const traducciones = await runDesktopTranslations({
    providerName: "azure",
    locale: request.locale,
    targetLanguages,
    translationProfile: request.translationProfile ?? "auto",
    sourceComposition: composition,
    subtitleConfig: config,
    ...(protectedTerms.length > 0 ? { protectedTerms } : {}),
    outputFormat: request.outputFormat,
    forceSrt: request.exportSettings.embedSubtitles,
    outputDirectory,
    workDirectory,
    ...(signal ? { signal } : {}),
    onProgress: (event) => {
      const paso = translationProgressStep(targetLanguages, event);
      report("translating", 0.94 + 0.035 * paso.fraction, paso.detail);
    }
  });
  /**
   * Y aquí **no se lanza aunque un idioma haya fallado**, igual que en la ruta local. En Azure pesa
   * todavía más: la transcripción ya está pagada, así que perderla porque el traductor local no pudo
   * con un idioma sería cobrarle al usuario una hora de nube para no darle nada.
   */
  const entregas = traducciones.map((traducida) => traducida.translation);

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
    // En plural y con los fallos dentro, igual que en la ruta local: sin esto, el archivo que
    // acompaña la entrega no podría decir por qué faltan dos de los cuatro idiomas pedidos.
    translations: traducciones,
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
    // Los rellena `singularTranslationFields` y sólo él, con la primera traducción que salió bien:
    // la misma función que en la ruta local, para que las dos cuenten lo mismo.
    ...singularTranslationFields(entregas),
    embeddedVideoPath: null,
    translations: entregas,
    durationSeconds,
    elapsedMs: performance.now() - started,
    peakVramMiB: traducciones.length > 0
      ? Math.max(metric.peakVramMiB ?? 0, ...traducciones.map((traducida) => traducida.peakVramMiB ?? 0))
      : metric.peakVramMiB,
    wordCount: result.words.length,
    cueCount: composition.cues.length,
    warningCount: composition.warnings.length
      + traducciones.reduce((total, traducida) => total + traducida.warningCount, 0),
    wordsOutsideSpeech: null,
    estimatedCostUsd: result.metrics.estimatedCostUsd
  };
}
