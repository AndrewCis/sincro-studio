import { errorCodeFromWorker, sincroError } from "./errors.js";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { buildBenchmarkReport, wordsOutsideSpeech, writeBenchmarkReport } from "../../../packages/benchmark-core/src/index.js";
import {
  mergeTranscriptionBlocks,
  planTranscriptionBlocks,
  readCompletedBlock,
  transcriptionPrecisionUsage,
  writeCompletedBlock,
  type CompletedTranscriptionBlock
} from "../../../packages/job-core/src/index.js";
import { inspectMedia, prepareAudioClip, selectAudioChannel, selectAudioTrack, type MediaInspection } from "../../../packages/media-core/src/index.js";
import {
  findPythonExecutable,
  huggingFaceCacheDirectory,
  workerScriptPath
} from "../../../packages/platform-core/src/index.js";
import {
  DEFAULT_TRANSCRIPTION_PRECISION,
  QUANTIZED_FALLBACK_PRECISION,
  restoreSegmentPunctuation,
  transcriptToPlainText,
  type TranscriptionPrecision
} from "../../../packages/provider-contracts/src/index.js";
import {
  LocalAsrProvider,
  LocalWorkerError,
  type LocalProviderOptions
} from "../../../packages/providers/src/index.js";
import { composeSubtitles } from "../../../packages/subtitle-core/src/index.js";
import {
  applyGlossary,
  glossaryTranslationTerms
} from "../../../packages/subtitle-core/src/glossary.js";
import type {
  DesktopJobProgress,
  DesktopJobResult,
  DesktopMediaInspection,
  DesktopStage,
  RecoverableBlocks,
  StartLocalJobRequest
} from "./contracts.js";
import { JOB_LOG_EVENT_BY_CODE, NULL_JOB_LOG, type JobLogSink } from "./job-log.js";
import { writeTranscriptionQaReport } from "./qa-report.js";
import { subtitleConfigForJob } from "./subtitle-config.js";
import { runDesktopTranslations, translationProgressStep } from "./translation-job.js";
import { singularTranslationFields, translationTargetsOf } from "./translation-targets.js";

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

/**
 * De la elección guardada en el trabajo a los parámetros del motor.
 *
 * Vive fuera de `runLocalDesktopJob` por la misma razón que `qa-report.ts`: es el punto exacto donde
 * la elección del usuario se convierte en un parámetro del motor y era lo único de esta ruta que
 * ninguna prueba tocaba. Borrar `precision` de aquí —la aplicación transcribiendo siempre en
 * float16 aunque el usuario pidiera «que quepa»— dejaba la suite entera en verde, que es la lección
 * de P1-19 otra vez. Aislado se prueba sin GPU, sin modelos y sin FFmpeg, así que la mutación muere.
 *
 * Devuelve la precisión resuelta en el propio objeto y no aparte: el `.qa.json` y el resultado
 * declaran lo que el motor recibió, no una segunda copia que pueda separarse de él.
 */
export function localEngineOptionsForJob(
  request: Pick<StartLocalJobRequest, "precision" | "precisionFallback" | "launchedFrom">,
  pythonPath: string
): LocalProviderOptions & { precision: TranscriptionPrecision } {
  // La precisión y el permiso para bajarla son del trabajo, no del programa: dos elementos de la
  // misma cola pueden llevar decisiones distintas, y al reanudar uno viejo manda la que se guardó
  // con él y no la que el usuario tenga puesta hoy.
  const precision = request.precision ?? DEFAULT_TRANSCRIPTION_PRECISION;
  return {
    pythonPath,
    // Absoluta y desde los recursos del paquete: el valor por defecto del proveedor es relativo al
    // directorio de trabajo, que instalada la aplicación no apunta a ninguna parte útil.
    workerPath: workerScriptPath("local-asr"),
    precision,
    // Sólo con permiso explícito, y nunca hacia la precisión que ya se pidió: pedir nf4 con la
    // casilla marcada no autoriza nada porque no hay peldaño por debajo.
    ...(request.precisionFallback === true && precision !== QUANTIZED_FALLBACK_PRECISION
      ? { fallbackPrecision: QUANTIZED_FALLBACK_PRECISION }
      : {}),
    ...(request.launchedFrom ? { launchedFrom: request.launchedFrom } : {})
  };
}

/**
 * Dónde deja su checkpoint un bloque. Una sola función para la reanudación y para el recuento de lo
 * guardado: si las dos rutas se escribieran por separado, la pantalla podría prometer bloques que la
 * reanudación no va a encontrar.
 */
export function localBlockCheckpointPath(workDirectory: string, blockIndex: number): string {
  return join(workDirectory, "local", `block-${String(blockIndex).padStart(4, "0")}`, "block.complete.json");
}

/**
 * Cuántos bloques de un trabajo local servirían al reanudarlo, **sin arrancarlo**.
 *
 * Es lo que permite que la cola diga «9 bloques guardados» junto a un trabajo en pausa, que es la
 * frase que vuelve creíble «puedes cerrar el programa». Usa la misma planificación y la misma
 * validación que la reanudación —`readCompletedBlock` con el idioma y la precisión del trabajo—, así
 * que un bloque hecho en otra precisión **no cuenta**: al reanudar tampoco se aprovecharía, y
 * contarlo sería prometer trabajo que se va a repetir.
 *
 * La duración sale de la petición, que es la que se inspeccionó al encolar, y no de volver a pasar
 * ffprobe por cada fila. Si alguna vez difiriera de la del medio, `readCompletedBlock` rechazaría los
 * bloques cuyo tramo no coincide: el recuento podría quedarse corto, nunca pasarse.
 */
export async function countRecoverableLocalBlocks(
  request: Pick<StartLocalJobRequest, "durationSeconds" | "locale" | "precision">,
  workDirectory: string
): Promise<RecoverableBlocks> {
  const blocks = planTranscriptionBlocks(Math.max(1, Math.round(request.durationSeconds * 1_000)));
  const precision = request.precision ?? DEFAULT_TRANSCRIPTION_PRECISION;
  let saved = 0;
  for (const block of blocks) {
    const cached = await readCompletedBlock(localBlockCheckpointPath(workDirectory, block.index), block, "local", request.locale, precision);
    if (cached) saved += 1;
  }
  return { saved, count: blocks.length };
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
  /**
   * Lo que se sabe del trabajo por bloques y de la memoria. Vive aquí y no en cada llamada para que
   * **todos** los avisos lo lleven, también los de componer y traducir: un aviso sin bloque haría que
   * la pantalla dejara de decir cuántos hay guardados justo cuando alguien se plantea cerrar.
   */
  let blockState: { index: number; count: number; saved: number } | null = null;
  let recoveredBlocks = 0;
  let memory: { usedMiB: number; totalMiB: number | null } | null = null;
  const report = (stage: DesktopStage, fraction: number, detail: string) => onProgress({
    jobId,
    stage,
    fraction: Math.max(0, Math.min(1, fraction)),
    detail,
    elapsedMs: performance.now() - started,
    ...(blockState ? { block: { ...blockState } } : {}),
    ...(recoveredBlocks > 0 ? { recoveredBlocks } : {}),
    ...(memory ? { memory: { ...memory } } : {})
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

  /**
   * **El intérprete se busca en el disco, no se deduce del directorio de trabajo.**
   *
   * Aquí ponía `resolvePythonExecutable(repositoryRoot())`, y `repositoryRoot()` es `process.cwd()`:
   * en desarrollo eso es el repositorio y el `.venv` está donde se espera, así que funcionaba
   * siempre. Instalada, la aplicación arranca desde donde la lance el acceso directo, y ahí no hay
   * ningún `.venv` —la comprobación del paquete verifica precisamente que no viaje—, así que el
   * motor local **nunca** podía ejecutarse en una instalación real. El propio comentario de
   * `repositoryRoot` ya lo avisaba: `process.cwd()` no sirve para localizar nada.
   *
   * `findPythonExecutable` mira los sitios donde el intérprete puede estar de verdad y contesta
   * `null` cuando no hay ninguno, que es una respuesta y no un binario inexistente.
   */
  const pythonPath = await findPythonExecutable();
  if (!pythonPath) {
    throw sincroError("engine_missing", "No se encontró el motor local en este equipo. Instálalo desde Configuración → Modelos."
    );
  }
  process.env.HF_HOME ??= huggingFaceCacheDirectory();
  const engineOptions = localEngineOptionsForJob(request, pythonPath);
  // La misma que recibió el motor, para que lo que se escriba después no pueda separarse de ella.
  const precision = engineOptions.precision;
  const provider = new LocalAsrProvider(engineOptions);
  const completed: CompletedTranscriptionBlock[] = [];
  const preparedBlocks: unknown[] = [];
  log.record({
    stage: "preparing",
    event: "blocks_planned",
    detail: `${blocks.length} bloque(s) de hasta ${Math.round(blocks[0]!.durationMs / 1_000)} s`,
    data: { blockCount: blocks.length, durationMs, provider: "local", locale: request.locale }
  });
  for (const block of blocks) {
    blockState = { index: block.index, count: blocks.length, saved: completed.length };
    const blockNumber = block.index + 1;
    const blockLabel = `Bloque ${blockNumber}/${blocks.length}`;
    const blockStarted = performance.now();
    const checkpointPath = localBlockCheckpointPath(workDirectory, block.index);
    const blockDirectory = dirname(checkpointPath);
    // Con la precisión de este trabajo: un bloque terminado en nf4 no puede servir a quien acaba de
    // pedir calidad máxima para entregárselo a un cliente. El checkpoint no se borra —sigue siendo
    // válido para el trabajo que lo escribió, invariante 10—, sencillamente este no se sirve de él.
    const cached = await readCompletedBlock(checkpointPath, block, "local", request.locale, precision);
    if (cached) {
      completed.push({ block, result: cached });
      // Se cuenta antes de avisar: el aviso de un bloque recuperado es justo el que le dice al
      // estimador que la fracción saltó sin trabajo detrás.
      recoveredBlocks += 1;
      blockState = { index: block.index, count: blocks.length, saved: completed.length };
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
          if (event.memory) memory = event.memory;
          const mapped = mapProviderStage(event.stage);
          const withinBlock = mapped.start + mapped.span * (event.fraction ?? 0);
          report(
            mapped.stage,
            0.06 + 0.84 * (block.index + withinBlock) / blocks.length,
            `${blockLabel} · ${event.detail ?? event.stage}`
          );
          // Sólo los avisos con código llegan al registro. El progreso corriente son miles de
          // líneas que dirían «va por el 43 %» y enterrarían justo lo que se viene a buscar.
          //
          // El nombre del evento sale del código y no es siempre «memory_retry»: bajar la precisión
          // cambia el texto que se entrega y arrancar con poca memoria libre no es un reintento
          // sino la explicación de por qué el trabajo tardó el doble. Meterlos a los tres en el
          // mismo cajón obligaría a leer el `code` para saber qué pasó, que es justo lo que el
          // nombre del evento existe para evitar.
          if (event.code) {
            log.record({
              stage: mapped.stage,
              // El ternario nombraba dos códigos y mandaba **todo lo demás** a `memory_retry`, así
              // que «tiré trabajo ya hecho porque se transcribió con menos bits» se registraba como
              // un reintento por memoria. Un mapa explícito hace que un código nuevo salga con su
              // nombre o se quede sin traducir a la vista, en vez de disfrazarse del más parecido.
              event: JOB_LOG_EVENT_BY_CODE[event.code] ?? "memory_retry",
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
      /**
       * El worker ya nombró su fallo —`gpu_memory_exhausted` y compañía— para decidir la política
       * de reintento (D-027). Ese mismo nombre viaja ahora hasta la interfaz para que el aviso salga
       * en el idioma del usuario: son tres consejos distintos y sólo uno de ellos es «reintenta».
       */
      const codigo = error instanceof LocalWorkerError ? errorCodeFromWorker(error.code) : null;
      if (codigo) throw sincroError(codigo, error instanceof Error ? error.message : String(error));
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
    blockState = { index: block.index, count: blocks.length, saved: completed.length };
    log.record({
      stage: "transcribing",
      event: "block_completed",
      data: {
        blockIndex: block.index,
        elapsedMs: Math.round(performance.now() - blockStarted),
        peakVramMiB: blockResult.metrics.peakVramMiB,
        // Bloque a bloque, porque bloque a bloque puede cambiar: el registro tiene que poder decir
        // cuál salió con menos bits sin tener que abrir el `.qa.json` del trabajo entero.
        transcriptionPrecisions: transcriptionPrecisionUsage(blockResult).used
      }
    });
  }

  // Todos guardados: lo que se componga o traduzca a partir de aquí ya no pone en riesgo ninguno.
  blockState = { index: blocks.length - 1, count: blocks.length, saved: completed.length };
  report("composing", 0.92, "Consolidando bloques y componiendo subtítulos");
  const result = mergeTranscriptionBlocks(completed);
  // La cadencia sale de la inspección que ya se hizo arriba, no de un dato guardado: el medio es la
  // fuente. Un trabajo encolado antes de los modos no declara `minGapMode` y se resuelve como
  // siempre, con sus milisegundos o con los del compositor. El armado vive en `subtitleConfigForJob`
  // para que este punto —el número que de verdad compone el archivo— esté cubierto por una prueba.
  const config = subtitleConfigForJob(request, inspection, durationMs);
  /**
   * **El glosario, antes de componer y nunca después** (P1-04).
   *
   * Se aplica sobre las palabras temporizadas para que sobreviva a recomponer: si se aplicara al
   * texto ya compuesto, el estudio o un cambio de caracteres por línea lo desharían, porque los dos
   * vuelven a componer desde las palabras.
   *
   * Y se registra lo que cambió. La invariante 6 prohíbe reescrituras automáticas; un glosario es lo
   * contrario —una lista del usuario aplicada de forma determinista— pero sólo si se puede ver qué
   * hizo. Un reemplazo silencioso es indistinguible de un modelo opinando por su cuenta.
   */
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
    : join(outputDirectory, "local.srt");
  const textPath = request.outputFormat === "srt" ? null : join(outputDirectory, "local.txt");
  const normalizedPath = join(outputDirectory, "local.normalized.json");
  // Con qué se hizo, no con qué se pidió que se hiciera. Va al archivo que acompaña la entrega
  // porque un subtítulo que sale de esta casa tiene que poder responder esa pregunta meses después,
  // cuando ya nadie recuerda si aquella tarde la GPU estaba llena.
  const precisionUsage = transcriptionPrecisionUsage(result);
  const outputWrites = [
    writeFile(normalizedPath, `${JSON.stringify(result, null, 2)}\n`, "utf8"),
    writeTranscriptionQaReport({
      path: join(outputDirectory, "local.qa.json"),
      provider: "local",
      requestedPrecision: precision,
      result,
      composition
    })
  ];
  if (srtPath) outputWrites.push(writeFile(srtPath, composition.srt, "utf8"));
  if (textPath) outputWrites.push(writeFile(textPath, transcriptToPlainText(result), "utf8"));
  await Promise.all(outputWrites);

  /**
   * El mismo glosario, con el otro significado.
   *
   * En la transcripción un término es un reemplazo; al traducir es «no traduzcas esto». Sin él,
   * «Casa Grande» sale como «Maison Grande»: medido, no supuesto —ver D-087—. Viaja el lado derecho
   * de cada entrada, que es la grafía que el usuario eligió y la que aparece en el texto compuesto.
   */
  const protectedTerms = glossaryTranslationTerms(request.glossary ?? []);
  /**
   * Los idiomas salen de **una sola función** (P1-05), que es la que sabe leer la forma nueva y la
   * vieja: un trabajo encolado antes de la lista trae sólo `translationTarget` y tiene que seguir
   * traduciendo lo mismo que el día que se encoló.
   */
  const targetLanguages = translationTargetsOf(request);
  const traducciones = await runDesktopTranslations({
    providerName: "local",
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
      if (event.memory) memory = event.memory;
      const paso = translationProgressStep(targetLanguages, event);
      report("translating", 0.94 + 0.035 * paso.fraction, paso.detail);
    }
  });
  /**
   * Lo que va al resultado, y **no lanza aunque un idioma haya fallado**.
   *
   * Es el criterio de aceptación de P1-05: el fallo de un idioma viaja dentro de su entrada, no como
   * excepción del trabajo. Propagarlo aquí —que es lo que pide el instinto— borraría la
   * transcripción y los idiomas que sí salieron por culpa del que no.
   */
  const entregas = traducciones.map((traducida) => traducida.translation);

  /**
   * Y se dice qué pasó con los términos al traducir, por la misma razón que se dice qué cambió al
   * transcribir: un reemplazo que nadie ve no se distingue de un modelo decidiendo por su cuenta.
   *
   * El número que de verdad importa es el de reintentos. Cero significa que todos los términos
   * volvieron marcados; un número alto, que ese modelo o ese par de idiomas no respeta las marcas y
   * que lo entregado es lo que habría salido sin proteger nada.
   *
   * Una línea por idioma: el mismo glosario puede respetarse en francés y perderse en japonés, y un
   * solo recuento sumado escondería cuál de los dos archivos entregados no lleva los términos.
   */
  for (const traducida of traducciones) {
    if (traducida.protectedTerms === 0) continue;
    log.record({
      stage: "translating",
      event: "glossary_protected",
      detail: traducida.retriedCues === 0
        ? `${traducida.protectedTerms} términos protegidos sin incidencias`
        : `${traducida.protectedTerms} términos protegidos; ${traducida.retriedCues} cues traducidos otra vez sin marcas`,
      data: {
        terms: traducida.protectedTerms,
        retriedCues: traducida.retriedCues,
        target: traducida.translation.targetLanguage
      }
    });
  }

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
    // En plural y con los fallos dentro: el archivo que acompaña la entrega tiene que poder decir
    // meses después por qué faltan dos de los cuatro idiomas que se pidieron. `failureDetail` es lo
    // que contestó el motor, y sólo vive aquí: al renderer va el código, que sí está traducido.
    translations: traducciones,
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
    // Los campos en singular los rellena `singularTranslationFields` y sólo él, con la primera
    // traducción que salió bien: si se decidiera también aquí, un día darían respuestas distintas y
    // la interfaz vieja enseñaría un idioma y la nueva otro.
    ...singularTranslationFields(entregas),
    embeddedVideoPath: null,
    translations: entregas,
    durationSeconds,
    elapsedMs: performance.now() - started,
    // El pico es el del trabajo entero, así que entra el de cada idioma: con cuatro traducciones el
    // número que interesa es el más alto de todos, no el del último.
    peakVramMiB: traducciones.length > 0
      ? Math.max(metric.peakVramMiB ?? 0, ...traducciones.map((traducida) => traducida.peakVramMiB ?? 0))
      : metric.peakVramMiB,
    wordCount: result.words.length,
    cueCount: composition.cues.length,
    warningCount: composition.warnings.length
      + traducciones.reduce((total, traducida) => total + traducida.warningCount, 0),
    wordsOutsideSpeech: outsideSpeech,
    estimatedCostUsd: 0,
    transcriptionPrecision: precision,
    transcriptionPrecisionsUsed: precisionUsage.used,
    transcriptionFragmentsWithoutPrecision: precisionUsage.fragmentsWithoutPrecision
  };
}
