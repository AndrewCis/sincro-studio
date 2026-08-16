#!/usr/bin/env node
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import {
  buildBenchmarkReport,
  writeBenchmarkReport,
  type BenchmarkReport
} from "../../../packages/benchmark-core/src/index.js";
import {
  mergeTranscriptionBlocks,
  planTranscriptionBlocks,
  readCompletedBlock,
  writeCompletedBlock,
  type CompletedTranscriptionBlock
} from "../../../packages/job-core/src/index.js";
import {
  checkDiskSpace,
  executeCleanupPlan,
  freeDiskBytes,
  inspectModelCatalog,
  missingRequiredModels,
  planModelDownloads,
  planModelRemoval,
  planModelRepair,
  MODEL_CATALOG
} from "../../../packages/model-core/src/index.js";
import {
  checkHostMemory,
  detectComputeCapabilities,
  hostMemory,
  huggingFaceCacheDirectory,
  pythonRuntimeCandidates
} from "../../../packages/platform-core/src/index.js";
import { inspectPythonRuntime, selectPythonRuntime } from "../../../packages/python-runtime/src/index.js";
import {
  buildConformMapping,
  buildFingerprint,
  buildSourcePhases,
  conformCues,
  readPcmMono16,
  summariseConform
} from "../../../packages/conform-core/src/index.js";
import {
  inspectMedia,
  inspectMediaBinaryBuild,
  prepareAudioClip,
  resolveMediaBinary,
  runCommand,
  sanitizeBaseName,
  selectAudioTrack
} from "../../../packages/media-core/src/index.js";
import {
  isTranscriptionPrecision,
  restoreSegmentPunctuation,
  DEFAULT_TRANSCRIPTION_PRECISION,
  TRANSCRIPTION_PRECISION_IDS,
  type TranscriptionPrecision,
  type TranscriptionProvider,
  type TranscriptionResult
} from "../../../packages/provider-contracts/src/index.js";
import { AzureBatchProvider, LocalAsrProvider } from "../../../packages/providers/src/index.js";
import {
  composeSubtitles,
  DEFAULT_QC_PROFILE_ID,
  DEFAULT_SUBTITLE_CONFIG,
  evaluateQc,
  FACTORY_QC_PROFILES,
  findQcProfile,
  FRAME_RATE_RANGE,
  isUsableFrameRate,
  parseSrt,
  resolveMinGap,
  serializeSrt,
  type QcFrameRate,
  type QcMeasurableCue,
  type QcProfile,
  type SubtitleConfig
} from "../../../packages/subtitle-core/src/index.js";
import { qcReportToCsv, qcReportToJson } from "../../../packages/subtitle-core/src/qc-report.js";
// El almacén de perfiles vive en `apps/desktop` pero no importa `electron`: la ruta entra por
// parámetro justo para esto. Se importa en vez de releer el archivo aquí porque dos lecturas
// distintas del mismo archivo darían dos veredictos distintos sobre el mismo perfil, y entonces la
// CLI podría medir con algo que la aplicación descarta —o al revés—.
import { readQcProfileStore } from "../../desktop/src/qc-profile-store.js";
// Mismo caso que el almacén de perfiles: `qa-report.ts` vive en `apps/desktop` y no importa
// `electron`. Se importa en vez de repetir el bloque aquí porque un `.qa.json` escrito por dos sitios
// distintos acaba diciendo dos cosas distintas sobre el mismo archivo entregado.
import { writeTranscriptionQaReport } from "../../desktop/src/qa-report.js";

interface ParsedArguments {
  command: string;
  positionals: string[];
  flags: Map<string, string | boolean>;
}

export function parseArguments(argv: string[]): ParsedArguments {
  const [command = "help", ...rest] = argv;
  const positionals: string[] = [];
  const flags = new Map<string, string | boolean>();
  for (let index = 0; index < rest.length; index += 1) {
    const item = rest[index]!;
    if (item === "--") continue;
    if (!item.startsWith("--")) {
      positionals.push(item);
      continue;
    }
    const equals = item.indexOf("=");
    if (equals > 2) {
      flags.set(item.slice(2, equals), item.slice(equals + 1));
      continue;
    }
    const next = rest[index + 1];
    if (next && !next.startsWith("--")) {
      flags.set(item.slice(2), next);
      index += 1;
    } else {
      flags.set(item.slice(2), true);
    }
  }
  return { command, positionals, flags };
}

function stringFlag(args: ParsedArguments, name: string, fallback?: string): string | undefined {
  const value = args.flags.get(name);
  return typeof value === "string" ? value : fallback;
}

function numberFlag(args: ParsedArguments, name: string, fallback: number): number {
  const raw = stringFlag(args, name);
  const value = raw === undefined ? fallback : Number(raw);
  if (!Number.isFinite(value)) throw new Error(`--${name} debe ser numérico.`);
  return value;
}

function hasFlag(args: ParsedArguments, name: string): boolean {
  return args.flags.has(name);
}

/**
 * Separación que va a usar este comando, y por qué.
 *
 * `--gap` y `--fps` conviven con una precedencia explícita: **`--gap` gana siempre**, porque es el
 * valor de bajo nivel y quien lo escribe está pidiendo un número exacto. Sin `--gap`, `--fps` fija
 * la cadencia del proyecto; sin ninguno de los dos manda la cadencia del medio, y si el medio no la
 * declara —o no hay medio, como en `demo` y `recompose`— quedan los 80 ms de siempre.
 *
 * `--gap` no pasa por el filtro de `resolveMinGap` a propósito: un valor fuera de rango tiene que
 * seguir reventando en `validateConfig` con su mensaje, no convertirse en silencio en 80.
 */
export function resolveCliMinGap(args: ParsedArguments, mediaFrameRate: number | null): { minGapMs: number; explanation: string } {
  const rawGap = stringFlag(args, "gap");
  if (rawGap !== undefined) {
    // `--gap 1` reproduce la salida anterior a P1-18 sin tener que volver a transcribir.
    const minGapMs = numberFlag(args, "gap", DEFAULT_SUBTITLE_CONFIG.minGapMs);
    return { minGapMs, explanation: `${minGapMs} ms fijados a mano con --gap` };
  }
  const rawFps = stringFlag(args, "fps");
  if (rawFps !== undefined) {
    const projectFrameRate = numberFlag(args, "fps", 0);
    if (!isUsableFrameRate(projectFrameRate)) {
      throw new Error(`--fps debe estar entre ${FRAME_RATE_RANGE.minimum} y ${FRAME_RATE_RANGE.maximum}.`);
    }
    const resolution = resolveMinGap({ mode: "project-frame-rate", projectFrameRate, mediaFrameRate });
    return { minGapMs: resolution.minGapMs, explanation: `${resolution.minGapMs} ms, dos fotogramas a ${projectFrameRate} fps (--fps)` };
  }
  const resolution = resolveMinGap({ mode: "automatic", mediaFrameRate });
  return {
    minGapMs: resolution.minGapMs,
    explanation: resolution.source === "media-frame-rate"
      ? `${resolution.minGapMs} ms, dos fotogramas a ${resolution.frameRate?.toFixed(3)} fps del medio`
      : `${resolution.minGapMs} ms; el medio no declara cadencia legible, así que es el valor por defecto`
  };
}

function subtitleConfig(args: ParsedArguments, durationMs: number, mediaFrameRate: number | null = null): SubtitleConfig {
  return {
    ...DEFAULT_SUBTITLE_CONFIG,
    maxCharactersPerLine: numberFlag(args, "chars", 42),
    maxLines: numberFlag(args, "lines", 2),
    minGapMs: resolveCliMinGap(args, mediaFrameRate).minGapMs,
    mediaDurationMs: durationMs
  };
}

function timestampName(): string {
  return new Date().toISOString().replace(/[:.]/g, "-");
}

function progress(result: { provider: string; stage: string; fraction: number | null; detail?: string }): void {
  const percent = result.fraction === null ? "" : ` ${(result.fraction * 100).toFixed(0)}%`;
  const detail = result.detail ? ` · ${result.detail}` : "";
  process.stderr.write(`[${result.provider}] ${result.stage}${percent}${detail}\n`);
}

async function writeProviderArtifacts(directory: string, result: TranscriptionResult, config: SubtitleConfig) {
  const restored = restoreSegmentPunctuation(result);
  const composition = composeSubtitles(restored.words, config);
  await Promise.all([
    writeFile(join(directory, `${restored.provider}.normalized.json`), `${JSON.stringify(restored, null, 2)}\n`, "utf8"),
    writeFile(join(directory, `${restored.provider}.srt`), composition.srt, "utf8"),
    // El mismo escritor que la aplicación y no una copia del bloque: el archivo que acompaña una
    // entrega tiene que decir con qué se hizo, salga de la interfaz o de aquí, y un tercer
    // `JSON.stringify` a mano era justo por donde se colaba un `.qa.json` sin la precisión —además
    // de escribir `precisionRequested: null` donde el escritor central omite la clave—.
    // La petición no llega hasta este punto, así que la precisión pedida se recupera de los bloques,
    // que es donde el worker la dejó escrita.
    writeTranscriptionQaReport({
      path: join(directory, `${restored.provider}.qa.json`),
      provider: restored.provider,
      result: restored,
      composition
    })
  ]);
  return { result: restored, composition };
}

async function commandInspect(args: ParsedArguments): Promise<void> {
  const input = args.positionals[0];
  if (!input) throw new Error("Uso: inspect <archivo> [--ffprobe ruta]");
  const inspection = await inspectMedia(input, stringFlag(args, "ffprobe"));
  console.log(JSON.stringify(inspection, null, 2));
}

async function commandPreflight(args: ParsedArguments): Promise<void> {
  const checks: Record<string, unknown> = {};
  for (const kind of ["ffmpeg", "ffprobe"] as const) {
    try {
      const path = await resolveMediaBinary(kind, stringFlag(args, kind));
      const build = await inspectMediaBinaryBuild(path);
      checks[kind] = {
        ok: true,
        path,
        version: build.version,
        // A GPL build works fine here; it simply cannot ship inside the product (D-025).
        redistributable: build.redistributable,
        detail: build.redistributable
          ? "Compilación apta para distribuir junto al producto."
          : `No distribuible con el producto: ${build.restrictedFlags.join(" ") || "no se pudo leer la configuración"}. Sustituir por una compilación LGPL antes de empaquetar (P0-09).`
      };
    } catch (error) {
      checks[kind] = { ok: false, detail: error instanceof Error ? error.message : String(error) };
    }
  }
  const python = stringFlag(args, "python", process.env.SINCRO_PYTHON ?? "python")!;
  const dependencyProbe = [
    "import importlib.util as u, json;",
    "names=['torch','torchaudio','transformers','silero_vad','soundfile'];",
    "print(json.dumps({n: bool(u.find_spec(n)) for n in names}))"
  ].join("");
  const pythonResult = await runCommand(python, ["-c", dependencyProbe]).catch(() => null);
  checks.python = pythonResult?.exitCode === 0
    ? { ok: true, path: python, dependencies: JSON.parse(pythonResult.stdout) as unknown }
    : { ok: false, path: python, detail: pythonResult?.stderr.trim() || "Python no disponible" };
  const compute = await detectComputeCapabilities();
  checks.compute = {
    ok: compute.backend !== "cpu",
    backend: compute.backend,
    device: compute.deviceName,
    unifiedMemory: compute.unifiedMemory,
    totalMiB: compute.memory.totalMiB,
    freeMiB: compute.memory.freeMiB,
    reason: compute.reason,
    detail: compute.backend === "cpu"
      ? "No se detectó un acelerador compatible; el motor local no puede ejecutarse."
      : `${compute.deviceName} disponible mediante ${compute.backend}.`
  };
  const memory = hostMemory();
  const memoryVerdict = checkHostMemory(undefined, memory);
  checks.hostMemory = {
    ok: memoryVerdict.ok,
    totalMiB: memory.totalMiB,
    freeMiB: memory.freeMiB,
    requiredMiB: memoryVerdict.requiredMiB,
    detail: memoryVerdict.detail
  };
  // El estado del motor local: qué intérprete hay y qué componentes le faltan.
  const runtimeDirectory = pythonRuntimeCandidates()[0]!;
  const runtimeState = await inspectPythonRuntime(runtimeDirectory);
  const runtimeDescriptor = selectPythonRuntime();
  checks.localEngine = {
    ok: runtimeState.status === "ready",
    status: runtimeState.status,
    directory: runtimeDirectory,
    interpreter: runtimeState.pythonPath,
    version: runtimeState.version,
    missingModules: runtimeState.missingModules,
    detail: runtimeState.detail,
    downloadSizeMiB: runtimeDescriptor ? Math.round(runtimeDescriptor.sizeBytes / 1024 / 1024) : null
  };

  const cacheRoot = process.env.HF_HOME ?? huggingFaceCacheDirectory();
  const modelStates = await inspectModelCatalog(cacheRoot);
  const pendingRequired = missingRequiredModels(modelStates);
  const pendingPlan = planModelDownloads(
    modelStates,
    MODEL_CATALOG.filter((model) => model.requirement === "required").map((model) => model.id)
  );
  const freeBytes = await freeDiskBytes(cacheRoot).catch(() => null);
  checks.models = {
    cacheRoot,
    ok: pendingRequired.length === 0,
    // El espacio desconocido no bloquea, pero tampoco se presenta como comprobado.
    diskSpace: freeBytes === null
      ? { verified: false, detail: "El sistema no reporta el espacio libre de este volumen." }
      : { verified: true, ...checkDiskSpace(pendingPlan.totalBytes, freeBytes) },
    entries: modelStates.map((state) => ({
      id: state.descriptor.id,
      repository: state.descriptor.repository,
      requirement: state.descriptor.requirement,
      status: state.status,
      approximateMiB: Math.round(state.descriptor.approximateBytes / 1024 / 1024),
      presentMiB: Math.round(state.presentBytes / 1024 / 1024),
      detail: state.status === "ready" ? state.detail : `${state.detail} ${state.descriptor.neededFor}`
    }))
  };
  checks.azure = {
    keyConfigured: Boolean(process.env.AZURE_SPEECH_KEY),
    regionOrEndpointConfigured: Boolean(process.env.AZURE_SPEECH_REGION || process.env.AZURE_SPEECH_ENDPOINT),
    audioAccessConfigured: Boolean(process.env.AZURE_SPEECH_CONTAINER_SAS_URL || process.env.AZURE_SPEECH_CONTENT_URL)
  };
  checks.huggingFace = { tokenConfigured: Boolean(process.env.HF_TOKEN) };
  console.log(JSON.stringify(checks, null, 2));
}

async function commandRun(args: ParsedArguments): Promise<void> {
  const input = args.positionals[0];
  if (!input) throw new Error("Uso: run <archivo> [--track 0] [--chars 42] [--gap 80]");
  const startSeconds = numberFlag(args, "start", 0);
  const locale = stringFlag(args, "locale", "es-EC")!;
  const inspection = await inspectMedia(input, stringFlag(args, "ffprobe"));
  const requestedTrack = stringFlag(args, "track");
  const track = selectAudioTrack(inspection, requestedTrack === undefined ? undefined : Number(requestedTrack));
  const availableSeconds = Math.max(0, inspection.durationMs / 1_000 - startSeconds);
  const requestedDuration = stringFlag(args, "duration") === undefined
    ? availableSeconds
    : numberFlag(args, "duration", availableSeconds);
  if (requestedDuration <= 0 || requestedDuration > 86_400) throw new Error("--duration debe estar entre 1 segundo y 24 horas.");
  const actualDurationSeconds = Math.min(requestedDuration, availableSeconds);
  if (actualDurationSeconds <= 0) throw new Error("El corte solicitado empieza después del final del medio.");
  const output = resolve(stringFlag(args, "output", join("artifacts", `${sanitizeBaseName(basename(input))}-${timestampName()}`))!);
  await mkdir(output, { recursive: true });
  const blocks = planTranscriptionBlocks(Math.round(actualDurationSeconds * 1_000));
  process.stderr.write(`Pista ${track.audioOrdinal}: ${track.codec}, ${track.language || "idioma no declarado"}. ${blocks.length} bloque(s) reanudables para ${actualDurationSeconds}s.\n`);

  const providerNames = stringFlag(args, "providers", "local")!.split(",").map((value) => value.trim()).filter(Boolean);
  const providers: TranscriptionProvider[] = [];
  if (providerNames.includes("azure")) {
    const azureRate = numberFlag(args, "azure-rate", 1);
    process.stderr.write(`Coste Azure estimado: $${(actualDurationSeconds / 3_600 * azureRate).toFixed(4)} (tarifa $${azureRate.toFixed(4)}/h).\n`);
    const azureOptions = {
      key: process.env.AZURE_SPEECH_KEY ?? "",
      ratePerHourUsd: azureRate,
      keepRemote: hasFlag(args, "keep-remote"),
      ...(process.env.AZURE_SPEECH_REGION ? { region: process.env.AZURE_SPEECH_REGION } : {}),
      ...(process.env.AZURE_SPEECH_ENDPOINT ? { endpoint: process.env.AZURE_SPEECH_ENDPOINT } : {}),
      ...(process.env.AZURE_SPEECH_CONTAINER_SAS_URL ? { containerSasUrl: process.env.AZURE_SPEECH_CONTAINER_SAS_URL } : {}),
      ...(process.env.AZURE_SPEECH_CONTENT_URL ? { contentUrl: process.env.AZURE_SPEECH_CONTENT_URL } : {})
    };
    providers.push(new AzureBatchProvider(azureOptions));
  }
  // Se resuelve FUERA del bloque del proveedor porque la lectura de checkpoints también la
  // necesita: dentro, quedaba fuera de alcance y era la vía por la que la CLI reutilizaba bloques
  // sin mirar con cuántos bits se hicieron.
  const rawPrecision = stringFlag(args, "precision");
  if (rawPrecision !== undefined && !isTranscriptionPrecision(rawPrecision)) {
    throw new Error(`--precision debe ser una de: ${TRANSCRIPTION_PRECISION_IDS.join(", ")}.`);
  }
  if (providerNames.includes("local")) {
    // `--precision` es la única vía por la que se puede pedir 8 bits: la interfaz ofrece las dos
    // precisiones que corresponden a una decisión de producto —máxima y la que cabe— y 8 bits
    // responde a otra pregunta, la de «esto no puede cambiar ni una coma», que hoy sólo se hace
    // desde aquí y desde el banco de pruebas.
    providers.push(new LocalAsrProvider({
      pythonPath: stringFlag(args, "python", process.env.SINCRO_PYTHON ?? "python")!,
      vadProfile: (stringFlag(args, "vad", "conservative") as "conservative" | "balanced" | "strict"),
      chunkTargetSeconds: numberFlag(args, "chunk-target", 90),
      chunkMaximumSeconds: numberFlag(args, "chunk-max", 120),
      ...(rawPrecision === undefined ? {} : { precision: rawPrecision as TranscriptionPrecision })
    }));
  }
  if (providers.length === 0) throw new Error("--providers debe incluir azure o local.");
  // `run` es el único comando con medio delante, así que es el único que puede derivar la
  // separación de la cadencia. Se anuncia siempre: el usuario tiene que poder ver de dónde salió.
  const mediaFrameRate = inspection.frameRate?.fps ?? null;
  process.stderr.write(`Separación entre cues: ${resolveCliMinGap(args, mediaFrameRate).explanation}.\n`);
  const config = subtitleConfig(args, Math.round(actualDurationSeconds * 1_000), mediaFrameRate);
  const entries = [];
  const preparedBlocks: unknown[] = [];
  for (const provider of providers) {
    const completed: CompletedTranscriptionBlock[] = [];
    for (const block of blocks) {
      const blockDirectory = join(output, "blocks", provider.id, `block-${String(block.index).padStart(4, "0")}`);
      const checkpointPath = join(blockDirectory, "block.complete.json");
      // La precisión sólo existe en la ruta local; Azure no es un motor de este equipo y su
      // checkpoint no tiene bits que comparar.
      const cached = await readCompletedBlock(
        checkpointPath,
        block,
        provider.id,
        locale,
        provider.id === "local" ? (rawPrecision as TranscriptionPrecision | undefined) ?? DEFAULT_TRANSCRIPTION_PRECISION : null
      );
      if (cached) {
        process.stderr.write(`[${provider.id}] bloque ${block.index + 1}/${blocks.length} recuperado.\n`);
        completed.push({ block, result: cached });
        continue;
      }
      const audioPath = join(output, "blocks", "audio", `block-${String(block.index).padStart(4, "0")}.wav`);
      const prepared = await prepareAudioClip({
        inputPath: inspection.path,
        outputPath: audioPath,
        audioOrdinal: track.audioOrdinal,
        startSeconds: startSeconds + block.startMs / 1_000,
        durationSeconds: block.durationMs / 1_000
      }, stringFlag(args, "ffmpeg"), undefined, stringFlag(args, "ffprobe"));
      preparedBlocks.push({ block, prepared });
      await mkdir(join(blockDirectory, "provider"), { recursive: true });
      const rawResult = await provider.transcribe({
        audioPath: prepared.path,
        durationMs: prepared.verification.durationMs,
        locale,
        artifactDirectory: join(blockDirectory, "provider"),
        onProgress: (event) => progress({
          ...event,
          detail: `bloque ${block.index + 1}/${blocks.length}${event.detail ? ` · ${event.detail}` : ""}`
        })
      });
      const blockResult = restoreSegmentPunctuation(rawResult);
      await writeCompletedBlock(checkpointPath, block, blockResult);
      completed.push({ block, result: blockResult });
    }
    entries.push(await writeProviderArtifacts(output, mergeTranscriptionBlocks(completed), config));
  }
  const referencePath = stringFlag(args, "reference");
  const referenceText = referencePath ? await readFile(resolve(referencePath), "utf8") : undefined;
  const report = buildBenchmarkReport({
    sourcePath: inspection.path,
    audioTrackOrdinal: track.audioOrdinal,
    startSeconds,
    durationSeconds: actualDurationSeconds,
    locale,
    subtitleConfig: config,
    ...(referenceText === undefined ? {} : { referenceText }),
    entries
  });
  await writeBenchmarkReport(output, report);
  await writeFile(join(output, "run.json"), `${JSON.stringify({ inspection, selectedTrack: track, transcriptionBlocks: blocks, preparedBlocks, providerNames }, null, 2)}\n`, "utf8");
  console.log(`Benchmark terminado: ${output}`);
}

async function commandDemo(args: ParsedArguments): Promise<void> {
  const output = resolve(stringFlag(args, "output", join("artifacts", `demo-${timestampName()}`))!);
  await mkdir(output, { recursive: true });
  const config = subtitleConfig(args, 10_000);
  const entries = [];
  for (const provider of ["azure", "local"]) {
    const raw = await readFile(resolve("tests", "fixtures", `${provider}.normalized.json`), "utf8");
    const result = JSON.parse(raw) as TranscriptionResult;
    entries.push(await writeProviderArtifacts(output, result, config));
  }
  const referenceText = await readFile(resolve("tests", "fixtures", "reference.txt"), "utf8");
  const report = buildBenchmarkReport({
    sourcePath: "fixture://authorized-demo",
    audioTrackOrdinal: 0,
    startSeconds: 0,
    durationSeconds: 10,
    locale: "es-EC",
    subtitleConfig: config,
    referenceText,
    entries
  });
  await writeBenchmarkReport(output, report);
  console.log(`Demo determinista terminado: ${output}`);
}

async function commandRecompose(args: ParsedArguments): Promise<void> {
  const input = args.positionals[0];
  if (!input) throw new Error("Uso: recompose <resultado.normalized.json> [--chars 42] [--gap 80] [--output carpeta]");
  const inputPath = resolve(input);
  const result = JSON.parse(await readFile(inputPath, "utf8")) as TranscriptionResult;
  const output = resolve(stringFlag(args, "output", dirname(inputPath))!);
  const inferredDuration = Math.max(1, ...result.words.map((word) => word.endMs));
  const config = subtitleConfig(args, numberFlag(args, "duration-ms", inferredDuration));
  const entry = await writeProviderArtifacts(output, result, config);

  try {
    const benchmarkPath = join(output, "benchmark.json");
    const report = JSON.parse(await readFile(benchmarkPath, "utf8")) as BenchmarkReport;
    const provider = report.providers.find((item) => item.provider === entry.result.provider);
    if (provider) {
      provider.wordCount = entry.result.words.length;
      provider.cueCount = entry.composition.cues.length;
      provider.qaWarningCount = entry.composition.warnings.length;
      await writeBenchmarkReport(output, report);
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }

  console.log(`SRT recompuesto sin transcribir: ${join(output, `${result.provider}.srt`)}`);
}

function help(): void {
  console.log(`Sincro Studio · núcleo de transcripción

  preflight [--python ruta] [--ffmpeg ruta] [--ffprobe ruta]
  inspect <medio> [--ffprobe ruta]
  run <medio> [--track 0] [--start 0] [--duration segundos] [--chars 42] [--lines 2] [--gap 80] [--fps 24]
  recompose <resultado.normalized.json> [--chars 42] [--lines 2] [--gap 80] [--fps 24] [--duration-ms 600000]
  demo [--chars 42] [--lines 2] [--gap 80] [--fps 24] [--output carpeta]
  qc <archivo.srt | resultado.normalized.json> [--profile factory-default] [--profiles archivo.json]
     [--format csv|json|both] [--output ruta-sin-extensión] [--media medio] [--fps 25]
     [--duration-ms 600000] [--chars 42] [--lines 2] [--gap 80] [--fail-on-blocking]
  qc --list-profiles [--profiles archivo.json]

  --gap es la separación mínima entre cues en milisegundos (80 = dos fotogramas a 25 fps).
  Se abre recortando el final del cue anterior; ningún inicio se mueve. --gap 1 reproduce la
  salida anterior a P1-18.

  --fps fija la cadencia del proyecto y deriva la separación: dos fotogramas de esa cadencia
  redondeados al milisegundo (24 -> 83, 25 -> 80, 30 -> 67, 23.976 -> 83). Sin --gap ni --fps,
  'run' usa la cadencia que declare el medio y lo anuncia; si no la declara, o si el comando no
  tiene medio delante, quedan los 80 ms por defecto. --gap gana sobre --fps.

  'qc' mide un documento contra un perfil de control de calidad y escribe el informe. NO puede
  escribir el PDF: generarlo necesita el motor de Chromium por las fuentes CJK, que sólo existe
  dentro de la aplicación de escritorio. Aquí quedan CSV y JSON, que llevan exactamente los mismos
  datos; el PDF se exporta desde la aplicación.

  'qc' no modifica nada: mide los cues tal y como están. Un .normalized.json no lleva cues, así
  que hay que componerlos antes con --chars/--lines/--gap, y entonces lo medido es esa
  composición y no un archivo entregado; el comando lo advierte. Con --media toma del medio la
  duración y la cadencia, y así puede comprobar si algún cue termina después del final.
  Los perfiles del usuario viven en %APPDATA%\\Sincro Studio\\qc-profiles.json; pásalo con
  --profiles para poder elegirlos por su identificador. Sin --profiles sólo hay perfiles de
  fábrica. Con --fail-on-blocking el comando termina con código 2 si hay incumplimientos.
`);
}

/**
 * Control de calidad de un documento ya escrito (P1-14).
 *
 * Existe para poder medir sin abrir la aplicación —un lote nocturno, una comprobación antes de
 * entregar— y para que el informe se pueda generar donde no hay ventana. Es la misma evaluación que
 * usa el escritorio: `evaluateQc` sobre los mismos perfiles y los mismos serializadores, de modo que
 * el archivo que sale de aquí y el que sale de la aplicación no pueden discrepar sobre el mismo SRT.
 */
async function commandQc(args: ParsedArguments): Promise<void> {
  const storePath = stringFlag(args, "profiles");
  // La misma lectura defensiva que en la aplicación: un archivo de perfiles ilegible degrada a los
  // de fábrica y se dice, en vez de impedir la medida.
  const store = storePath ? await readQcProfileStore(resolve(storePath)) : null;
  const userProfiles: QcProfile[] = store?.profiles ?? [];
  if (store?.status === "corrupt") {
    process.stderr.write("El archivo de perfiles no se pudo interpretar; se usan sólo los de fábrica.\n");
  } else if (store?.status === "unavailable") {
    // Se dice distinto de «corrupto» porque la respuesta es distinta: el archivo puede estar
    // perfecto y en uso por otro programa, así que aquí lo que toca es volver a intentarlo. Medir
    // con los de fábrica creyendo que son los del cliente daría un informe con otros límites.
    process.stderr.write("El archivo de perfiles no se pudo abrir ahora mismo; se usan sólo los de fábrica.\n");
  } else if (store && store.discardedProfileCount > 0) {
    process.stderr.write(`Se descartaron ${store.discardedProfileCount} perfil(es) ilegible(s) del archivo.\n`);
  }

  if (hasFlag(args, "list-profiles")) {
    for (const profile of [...FACTORY_QC_PROFILES, ...userProfiles]) {
      const limits = profile.limits;
      console.log(`${profile.id}  [${profile.origin}]  ${profile.name}`);
      console.log(`  ${limits.maxCharactersPerLine} caracteres · ${limits.maxCharactersPerSecond} cps `
        + `· ${limits.minDurationMs}-${limits.maxDurationMs} ms · separación ${limits.minGapMs} ms`);
    }
    return;
  }

  const input = args.positionals[0];
  if (!input) throw new Error("Uso: qc <archivo.srt | resultado.normalized.json> [--profile id] [--format csv|json|both]");
  const inputPath = resolve(input);
  const profileId = stringFlag(args, "profile", DEFAULT_QC_PROFILE_ID)!;
  const profile = findQcProfile(profileId, userProfiles);
  if (!profile) {
    throw new Error(`No existe el perfil '${profileId}'. Ejecuta 'qc --list-profiles' para verlos.`);
  }
  const format = stringFlag(args, "format", "both")!;
  if (format !== "csv" && format !== "json" && format !== "both") {
    throw new Error("--format debe ser csv, json o both. El PDF sólo se exporta desde la aplicación.");
  }

  // El medio, si lo hay: de él salen la duración con la que se comprueba `past_media` y la cadencia
  // exacta —24000/1001, no 24— con la que se emiten los códigos de tiempo.
  const mediaPath = stringFlag(args, "media");
  const inspection = mediaPath ? await inspectMedia(mediaPath, stringFlag(args, "ffprobe")) : null;
  const declaredDuration = stringFlag(args, "duration-ms") === undefined
    ? undefined
    : numberFlag(args, "duration-ms", 0);
  const mediaDurationMs = declaredDuration ?? inspection?.durationMs;
  const requestedFps = stringFlag(args, "fps") === undefined ? null : numberFlag(args, "fps", 0);
  if (requestedFps !== null && !isUsableFrameRate(requestedFps)) {
    throw new Error(`--fps debe estar entre ${FRAME_RATE_RANGE.minimum} y ${FRAME_RATE_RANGE.maximum}.`);
  }
  // `--fps` gana sobre la del medio porque quien la escribe está declarando la cadencia del proyecto
  // de entrega, que es contra la que el cliente coteja; la del medio es sólo la del archivo que hay.
  const frameRate: QcFrameRate | null = requestedFps !== null
    ? { fps: requestedFps }
    : inspection?.frameRate
      ? {
        fps: inspection.frameRate.fps,
        numerator: inspection.frameRate.numerator,
        denominator: inspection.frameRate.denominator
      }
      : null;

  const isSrt = /\.srt$/iu.test(inputPath);
  const composing = ["chars", "lines", "gap"].filter((flag) => args.flags.has(flag));
  if (isSrt && composing.length > 0) {
    process.stderr.write(`Se ignora ${composing.map((flag) => `--${flag}`).join(", ")}: un SRT ya trae sus cues y medir no recompone.\n`);
  }
  let cues: QcMeasurableCue[];
  if (isSrt) {
    cues = parseSrt(await readFile(inputPath, "utf8"));
  } else {
    const result = JSON.parse(await readFile(inputPath, "utf8")) as TranscriptionResult;
    const inferredDuration = Math.max(1, ...result.words.map((word) => word.endMs));
    const config = subtitleConfig(args, mediaDurationMs ?? inferredDuration, inspection?.frameRate?.fps ?? null);
    // Un normalizado no lleva cues: hay que componerlos para poder medirlos. Se dice en voz alta
    // porque lo que se mide entonces es esta composición, hecha aquí y ahora con estos límites, y no
    // el archivo que el usuario entregó, que pudo componerse con otros.
    process.stderr.write(
      `Un .normalized.json no lleva cues: se componen con ${config.maxCharactersPerLine} caracteres, `
      + `${config.maxLines} líneas y ${config.minGapMs} ms de separación antes de medir. `
      + "Lo que se mide es esa composición, no un archivo ya entregado.\n"
    );
    cues = composeSubtitles(result.words, config).cues;
  }

  const report = evaluateQc({
    cues,
    profile,
    documentName: basename(inputPath),
    generatedAt: new Date().toISOString(),
    mediaDurationMs,
    frameRate
  });

  const base = stringFlag(args, "output") ?? inputPath.replace(/\.[^.\\/]+$/u, "");
  const written: string[] = [];
  if (format !== "json") {
    const path = `${base}.qc.csv`;
    await writeFile(path, qcReportToCsv(report), "utf8");
    written.push(path);
  }
  if (format !== "csv") {
    const path = `${base}.qc.json`;
    await writeFile(path, qcReportToJson(report), "utf8");
    written.push(path);
  }

  console.log(`Perfil: ${report.profile.name} [${report.profile.id}]`);
  console.log(`Subtítulos examinados: ${report.cueCount}`);
  console.log(`Incumplimientos: ${report.counts.blocking} · Consejos: ${report.counts.advisory}`);
  if (report.uncheckedCodes.length > 0) console.log(`No comprobado: ${report.uncheckedCodes.join(", ")}`);
  if (report.unverifiableCodes.length > 0) console.log(`No se pudo comprobar: ${report.unverifiableCodes.join(", ")}`);
  for (const path of written) console.log(`Informe: ${path}`);
  console.log("El PDF no se genera aquí: se exporta desde la aplicación de escritorio.");
  if (hasFlag(args, "fail-on-blocking") && report.counts.blocking > 0) process.exitCode = 2;
}

/**
 * Estado de los modelos y mantenimiento de la caché.
 *
 * Nada se elimina sin `--confirm`. Sin esa bandera el comando enseña el plan y termina, que es la
 * misma forma que tienen las exportaciones: primero se ve qué va a pasar, después se autoriza.
 */
async function commandModels(args: ParsedArguments): Promise<void> {
  const cacheRoot = stringFlag(args, "cache") ?? process.env.HF_HOME ?? huggingFaceCacheDirectory();
  const states = await inspectModelCatalog(cacheRoot);
  const repairId = stringFlag(args, "repair");
  const removeId = stringFlag(args, "remove");
  const confirmed = hasFlag(args, "confirm");

  if (!repairId && !removeId) {
    const freeBytes = await freeDiskBytes(cacheRoot).catch(() => null);
    console.log(`Caché: ${cacheRoot}`);
    console.log(freeBytes === null
      ? "Espacio libre: no reportado por el sistema."
      : `Espacio libre: ${(freeBytes / 1024 ** 3).toFixed(1)} GB`);
    for (const state of states) {
      const size = (state.descriptor.approximateBytes / 1024 ** 3).toFixed(1);
      console.log(`\n${state.descriptor.id}  [${state.status}]  ~${size} GB  ${state.descriptor.requirement}`);
      console.log(`  ${state.descriptor.repository} · ${state.descriptor.license}`);
      console.log(`  ${state.detail}`);
      if (state.status !== "ready") console.log(`  ${state.descriptor.neededFor}`);
    }
    const pending = missingRequiredModels(states);
    console.log(pending.length === 0
      ? "\nLa ruta local tiene todo lo que necesita."
      : `\nFaltan ${pending.length} modelo(s) obligatorio(s) para poder transcribir en este equipo.`);
    return;
  }

  const targetId = repairId ?? removeId;
  const state = states.find((candidate) => candidate.descriptor.id === targetId);
  if (!state) throw new Error(`No existe el modelo '${targetId}'. Ejecuta el comando sin argumentos para verlos.`);

  const plan = repairId
    ? await planModelRepair(cacheRoot, state.descriptor, state)
    : await planModelRemoval(cacheRoot, state.descriptor);

  console.log(`${repairId ? "Reparar" : "Eliminar"} ${plan.modelId} (${plan.repository})`);
  console.log(`  ${plan.detail}`);
  console.log(`  Archivos afectados: ${plan.items.length}`);
  console.log(`  Espacio que se libera: ${(plan.freedBytes / 1024 ** 2).toFixed(0)} MiB`);
  if (plan.removesRequiredModel) console.log("  AVISO: es un modelo obligatorio para la ruta local.");

  if (!confirmed) {
    console.log("\nNo se eliminó nada. Añade --confirm para aplicar este plan.");
    return;
  }
  const result = await executeCleanupPlan(cacheRoot, plan, { confirmed: true });
  console.log(`\nEliminados ${result.removedItems} archivo(s); ${(result.freedBytes / 1024 ** 2).toFixed(0)} MiB libres.`);
}

/**
 * Reconforma un SRT a una nueva versión del corte.
 *
 * Prototipo medible antes de tocar la interfaz: informa cobertura, cuántos cues sobrevivieron y
 * cuántos quedaron para revisar, que es lo que permite saber si la función sirve de verdad.
 */
async function commandConform(args: ParsedArguments): Promise<void> {
  const original = stringFlag(args, "original");
  const revised = stringFlag(args, "revised");
  const subtitles = stringFlag(args, "subtitles");
  if (!original || !revised || !subtitles) {
    throw new Error("Uso: conform --original <corte anterior> --revised <corte nuevo> --subtitles <srt> [--output <srt>]");
  }
  const ffmpeg = await resolveMediaBinary("ffmpeg", stringFlag(args, "ffmpeg"));
  const workDirectory = await mkdir(join(dirname(resolve(subtitles)), ".sincro-conform"), { recursive: true })
    .then(() => join(dirname(resolve(subtitles)), ".sincro-conform"));

  const extract = async (input: string, name: string): Promise<Int16Array> => {
    const output = join(workDirectory, name);
    const result = await runCommand(ffmpeg, [
      "-hide_banner", "-loglevel", "error", "-y",
      "-i", resolve(input),
      "-map", `0:a:${numberFlag(args, "track", 0)}`, "-vn", "-sn", "-dn",
      "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", output
    ]);
    if (result.exitCode !== 0) throw new Error(`No se pudo extraer el audio de ${input}: ${result.stderr.trim()}`);
    return readPcmMono16(await readFile(output));
  };

  process.stderr.write("Extrayendo audio de ambos cortes\n");
  const [before, after] = await Promise.all([extract(original, "anterior.wav"), extract(revised, "nuevo.wav")]);

  process.stderr.write("Comparando y construyendo el mapa de tiempos\n");
  // El corte anterior se analiza en varias fases: el montador no corta en múltiplos del salto de
  // análisis, y sin eso las ventanas de los dos cortes miden el mismo audio en instantes distintos.
  const mapping = buildConformMapping(
    buildSourcePhases(before),
    buildFingerprint(after),
    { minimumRunMs: numberFlag(args, "min-run", 1_000) }
  );

  const cues = parseSrt(await readFile(resolve(subtitles), "utf8"));
  const result = conformCues(cues, mapping);
  const report = summariseConform(mapping, result, cues.length);

  const output = stringFlag(args, "output") ?? resolve(subtitles).replace(/\.srt$/iu, "") + ".reconformado.srt";
  await writeFile(output, serializeSrt(result.conformed.map((item, index) => ({
    ...item.cue,
    id: index + 1,
    startMs: item.startMs,
    endMs: item.endMs
  }))), "utf8");

  const seconds = (value: number) => (value / 1_000).toFixed(1);
  console.log(JSON.stringify({
    ...report,
    sourceDurationSeconds: Number(seconds(report.sourceDurationMs)),
    targetDurationSeconds: Number(seconds(report.targetDurationMs)),
    matchedSourceSeconds: Number(seconds(report.matchedSourceMs)),
    targetCoveragePercent: Math.round(report.targetCoverage * 100),
    output,
    // Los huérfanos son lo que hay que revisar a mano; enumerarlos es el entregable útil.
    needsReview: result.orphaned.map((item) => ({
      startMs: item.cue.startMs,
      text: "text" in item.cue ? String((item.cue as { text: unknown }).text).slice(0, 60) : "",
      reason: item.reason
    }))
  }, null, 2));
}

async function main(): Promise<void> {
  const args = parseArguments(process.argv.slice(2));
  if (args.command === "inspect") await commandInspect(args);
  else if (args.command === "qc") await commandQc(args);
  else if (args.command === "models") await commandModels(args);
  else if (args.command === "conform") await commandConform(args);
  else if (args.command === "preflight") await commandPreflight(args);
  else if (args.command === "run") await commandRun(args);
  else if (args.command === "recompose") await commandRecompose(args);
  else if (args.command === "demo") await commandDemo(args);
  else help();
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((error: unknown) => {
    process.stderr.write(`Error: ${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  });
}
