import { readErrorCode, sincroError } from "./errors.js";
import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { rm, stat, unlink, writeFile } from "node:fs/promises";
import { basename, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { app, BrowserWindow, dialog, ipcMain, Menu, protocol, session, shell, Tray } from "electron";
import { commandFailureDetail, inspectMediaStreams, resolveMediaBinary, runCommand, sanitizeBaseName } from "../../../packages/media-core/src/index.js";
// Los cortes de plano viven en su propio archivo y `media-core/index.ts` no los reexporta, así que
// se importan de ahí directamente. Es lectura pura del video: no recodifica nada (D-002).
import {
  detectShotChanges,
  SHOT_DETECTION_THRESHOLD,
  type ShotChange
} from "../../../packages/media-core/src/shots.js";
import {
  checkDiskSpace,
  executeCleanupPlan,
  fetchModel,
  freeDiskBytes,
  HUGGING_FACE_SOURCE,
  inspectModelCatalog,
  looksLikeHuggingFaceSessionToken,
  looksLikeHuggingFaceToken,
  missingRequiredModels,
  planModelDownloads,
  planModelRemoval,
  planModelRepair,
  MODEL_CATALOG,
  type ModelDescriptor
} from "../../../packages/model-core/src/index.js";
import {
  checkHostMemory,
  configureRuntimeLayout,
  detectComputeCapabilities,
  huggingFaceCacheDirectory,
  probeNvidiaDriverVersion,
  pythonRuntimeCandidates,
  resolvePluginInstallArguments,
  resolvePluginInstallPlan,
  runtimeLayout,
  selectTorchVariants,
  sidecarDirectory
} from "../../../packages/platform-core/src/index.js";
import {
  inspectPythonRuntime,
  installPythonRuntime,
  installWorkerDependencies,
  verifyTorchInstallation
} from "../../../packages/python-runtime/src/index.js";
import {
  DEFAULT_TRANSCRIPTION_PRECISION,
  isTranscriptionPrecision
} from "../../../packages/provider-contracts/src/index.js";
import {
  localEngineMemoryReport,
  type LocalEngineMemoryReport
} from "../../../packages/providers/src/local.js";
import {
  translationMemoryFromCapabilities,
  translationModelChoices
} from "../../../packages/providers/src/translation.js";
import { transcriptionLocaleToTranslationLanguage } from "../../../packages/translation-core/src/index.js";
import {
  DEFAULT_SUBTITLE_CONFIG,
  evaluateQc,
  MIN_GAP_RANGE_MS,
  type QcReport
} from "../../../packages/subtitle-core/src/index.js";
import { qcReportToCsv, qcReportToJson } from "../../../packages/subtitle-core/src/qc-report.js";
import { runAzureDesktopJob } from "./azure-job.js";
import { AzureRuntime } from "./azure-runtime.js";
import type {
  AzureSettingsInput,
  DesktopCleanupPlan,
  DesktopComputeCapabilities,
  DesktopConformRequest,
  DesktopConformResult,
  DesktopHuggingFaceTokenStatus,
  DesktopJobLogDocument,
  DesktopJobLogSummary,
  DesktopModelProgress,
  DesktopModelsSnapshot,
  DesktopJobProgress,
  DesktopJobResult,
  DesktopQcExportResult,
  DesktopQcProfilesSnapshot,
  DesktopRetentionPolicy,
  DesktopShotProgress,
  DesktopShotResult,
  DesktopStage,
  DesktopStoragePlan,
  DesktopStorageUsage,
  DesktopStudioCue,
  DesktopStudioDocument,
  DesktopProjectVersion,
  DesktopStudioOpenRequest,
  DesktopStudioPersistRequest,
  DesktopStudioPersistResult,
  DesktopStudioRecomposeRequest,
  DesktopStudioRecomposeResult,
  DesktopStudioRestoreRequest,
  DesktopStudioSaveRequest,
  DesktopDiagnosticRequest,
  DesktopLocalEngineProgress,
  DesktopLocalEngineResult,
  DesktopLocalEngineStatus,
  DesktopNlePluginResult
} from "./contracts.js";
import { conformStudioSession } from "./conform-job.js";
import { createDiagnosticReport, validateDiagnosticRequest } from "./diagnostics.js";
import { finalizeDesktopExport } from "./export-job.js";
import { translationTargetsOf } from "./translation-targets.js";
import {
  JobLog,
  formatJobLogForExport,
  isJobLogId,
  listJobLogs,
  readJobLog
} from "./job-log.js";
import { countRecoverableLocalBlocks, inspectForDesktop, runLocalDesktopJob } from "./local-job.js";
import { createPreviewMediaResponse } from "./media-preview.js";
import {
  emptyProject,
  frozenFromEdits,
  projectEditsFrom,
  projectPathFor,
  projectReviewsFrom,
  readProject,
  transcriptDigest,
  withNewVersion,
  withReviewed,
  writeProject,
  type ProjectEdit,
  type ProjectLayout,
  type StudioProject
} from "./project-store.js";
import { SecretStore } from "./secret-store.js";
import { DesktopJobStore } from "./job-store.js";
import { NleBridge, type NleBridgeJobRequest } from "./nle-bridge.js";
import { renderQcReportPdf } from "./qc-pdf.js";
import { QcProfileStore } from "./qc-profile-store.js";
import { AudioRecordingStore } from "./recording-store.js";
import { RemoteMediaService } from "./remote-media.js";
import {
  activeWorkOf,
  ActiveWorkRegistry,
  buildQueueReferences,
  executeStorageCleanupPlan,
  isCleanableCategory,
  jobCheckpointName,
  mergeActiveWork,
  normalizeRetentionPolicy,
  planAutomaticRetention,
  planStorageCleanup,
  readRetentionPolicy,
  scanStorage,
  storagePlanPayload,
  storageUsagePayload,
  writeRetentionPolicy,
  type ActiveWork,
  type QueueReferences,
  type StorageLiveGuard,
  type StorageScan
} from "./retention.js";
import { readShotCache, shotCachePath, sweepShotCacheTemporaries, writeShotCache } from "./shot-cache.js";
import { ShotOverflowError } from "../../../packages/media-core/src/shots.js";
import { EstimateRestartPolicy, ProgressEstimator } from "../../../packages/job-core/src/estimate.js";
import {
  createWaveformDataUrl,
  editorialReviewFor,
  readStudioSource,
  recomposeStudioSource,
  saveEditedStudioOutputs,
  type StudioSourceDocument
} from "./studio.js";
import {
  validateQcEvaluateRequest,
  validateQcExportRequest,
  validateStartLocalJobRequest
} from "./validation.js";
import { describeNavigationTarget, isOwnInterface } from "./window-security.js";

protocol.registerSchemesAsPrivileged([{
  scheme: "sincro-media",
  privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true }
}]);

const controllers = new Map<string, AbortController>();
/**
 * Qué carpetas está usando el trabajo que corre ahora mismo (P1-11).
 *
 * La cola de SQLite no sirve para esto y no es un descuido suyo: la interfaz llama a `startLocalJob`
 * sin escribir ninguna fila, el puente NLE tampoco escribe ninguna, y aunque la hubiera, una fila
 * que no está `completed` tiene prohibido llevar resultado, que es de donde sale la carpeta de
 * `artifacts/`. Quien sabe qué está vivo es este proceso, así que es este proceso el que lo apunta.
 */
const activeWork = new ActiveWorkRegistry();
const approvedOutputs = new Set<string>();
const approvedMedia = new Set<string>();
const approvedStudioArtifacts = new Map<string, { outputDirectory: string; sourcePath: string }>();
const previewMedia = new Map<string, string>();
const studioSessions = new Map<string, {
  sourcePath: string;
  outputDirectory: string;
  sourceStartMs: number;
  durationMs: number;
  /**
   * Separación con la que se abrió la revisión, o sea la del trabajo.
   *
   * Se guarda en la sesión para que recomponer, reconformar o guardar sin enviarla no vuelva al
   * valor por defecto: el estudio enseñaría tiempos que no son los que se entregaron.
   */
  minGapMs: number;
  words: StudioSourceDocument["words"];
  /**
   * El habla que detectó el VAD, tal como venía en el resultado normalizado.
   *
   * Viaja en la sesión porque recomponer recalcula las pistas y necesita volver a preguntarse qué
   * palabras caen fuera del habla; sin esto, cambiar el ancho de línea convertiría un carril que
   * decía algo en un `not-measured` de mentira. `null` cuando el resultado no la trae —Azure no la
   * entrega—, que es el `not-measured` verdadero.
   */
  speechIntervals: Awaited<ReturnType<typeof readStudioSource>>["speechIntervals"];
  /**
   * Con qué se transcribió el texto que se está revisando, leído del resultado normalizado.
   *
   * Viaja en la sesión porque el `.qa.json` que se escribe al guardar es el único que acaba en la
   * carpeta del usuario, junto al SRT entregado. `null` cuando el archivo no lo declaraba.
   */
  transcription: Awaited<ReturnType<typeof readStudioSource>>["transcription"];
  /**
   * Dónde vive el proyecto de esta revisión y qué tenía dentro al abrirlo.
   *
   * Viaja en la sesión porque guardar tiene que **añadir** una versión a lo que ya había, no escribir
   * un archivo nuevo: el historial es del proyecto, no de la sesión que lo abrió.
   */
  projectPath: string;
  project: StudioProject;
}>();
/**
 * Detecciones de cortes de plano en marcha, una por revisión abierta (P1-15).
 *
 * Va por sesión y no una sola global porque `studio:shots:cancel` llega con el `sessionId`: con un
 * único controlador, cancelar en una revisión pararía el análisis de la de al lado. Y no comparte
 * el registro de `controllers`, que es el de los trabajos pesados: eso apagaría la cola entera
 * —`job:cancel` y la guarda de «ya hay un trabajo en curso» miran ahí— por analizar un video.
 */
const shotDetections = new Map<string, AbortController>();
const repositoryRoot = fileURLToPath(new URL("../../../../", import.meta.url));

app.setName("Sincro Studio");
/**
 * La carpeta de datos del usuario, **salvo que se pida otra por línea de órdenes**.
 *
 * Fijarla siempre garantiza que la cola y los ajustes vivan en el mismo sitio se llame como se
 * llame el ejecutable. Pero fijarla **incondicionalmente** pisaba `--user-data-dir`, y eso tenía
 * dos consecuencias que se descubrieron el 20 de agosto de 2026 persiguiendo un fallo de otra cosa:
 *
 * 1. La comprobación de equipo limpio arrancaba el paquete con `--user-data-dir=<temporal>` creyendo
 *    que lo aislaba, y en realidad lo estaba ejecutando **contra los datos reales del usuario**: su
 *    cola, sus ajustes, su caché. Una prueba de instalación limpia que escribe en la instalación de
 *    verdad no está probando lo que dice probar.
 * 2. Como el bloqueo de instancia única va por carpeta de datos, esa comprobación chocaba con la
 *    aplicación que el usuario tuviera abierta y se apuntaba como fallo del paquete.
 *
 * Con la excepción, quien pide explícitamente otra carpeta la recibe —que es justo lo que esa
 * comprobación necesita— y quien no pide nada sigue teniendo la de siempre.
 */
const carpetaDeDatosPedida = app.commandLine.getSwitchValue("user-data-dir");
if (!carpetaDeDatosPedida) {
  app.setPath("userData", join(app.getPath("appData"), "Sincro Studio"));
}

/**
 * Se fija antes de tocar nada del disco. Instalada, la aplicación vive en una carpeta de sólo
 * lectura, así que la caché de modelos y el entorno de Python no pueden quedarse a su lado.
 */
const layout = configureRuntimeLayout({
  packaged: app.isPackaged,
  resourcesPath: process.resourcesPath,
  userDataPath: app.getPath("userData"),
  developmentRoot: repositoryRoot
});

// media-core no puede importar platform-core sin crear un ciclo, así que la ubicación de los
// sidecars se le comunica por las variables que ya respeta.
if (layout.packaged) {
  const suffix = process.platform === "win32" ? ".exe" : "";
  process.env.SINCRO_FFMPEG ??= join(sidecarDirectory(layout), `ffmpeg${suffix}`);
  process.env.SINCRO_FFPROBE ??= join(sidecarDirectory(layout), `ffprobe${suffix}`);
}
// PowerShell no puede ejecutar un script desde dentro del asar, asi que estando instalada vive
// en resources junto a los sidecars.
const scriptsRoot = app.isPackaged ? join(process.resourcesPath, "scripts") : join(repositoryRoot, "scripts");
const azureRuntime = new AzureRuntime(
  join(app.getPath("userData"), "azure-settings.bin"),
  join(scriptsRoot, "windows-credential-store.ps1")
);
/**
 * El token de Hugging Face, que es lo que abre el modelo de transcripción.
 *
 * Va al mismo sitio que la clave de Azure —Credential Manager en Windows— y por la misma razón: es
 * una credencial de la persona, no una configuración del programa. El archivo de respaldo sólo se
 * usa fuera de Windows.
 */
const huggingFaceToken = new SecretStore({
  path: join(app.getPath("userData"), "hf-token.bin"),
  credentialScriptPath: join(scriptsRoot, "windows-credential-store.ps1"),
  windowsTarget: "SincroStudio.HuggingFace"
});
const remoteMedia = new RemoteMediaService(join(app.getPath("userData"), "link-cache"));
const recordingStore = new AudioRecordingStore(join(app.getPath("userData"), "recordings"));
/**
 * Perfiles de control de calidad del usuario (P1-14).
 *
 * Junto al resto de ajustes y no dentro de `artifacts`: sobreviven a un trabajo, a la limpieza de
 * disco y a que el usuario vacíe la cola. Un archivo ilegible aquí no puede impedir el arranque, y
 * por eso la lectura degrada a los perfiles de fábrica en vez de lanzar; ver `qc-profile-store.ts`.
 */
const qcProfileStore = new QcProfileStore(join(app.getPath("userData"), "qc-profiles.json"));
const fallbackOutputRoot = join(app.getPath("documents"), "Sincro Studio", "Subtítulos");
const jobStore = new DesktopJobStore(join(app.getPath("userData"), "sincro-studio.sqlite"), {
  artifactRoot: join(app.getPath("userData"), "artifacts"),
  fallbackOutputRoot
});
/**
 * Dónde vive el registro estructurado de cada trabajo (P1-12).
 *
 * Junto a la cola y no dentro de `artifacts\<jobId>`: los artefactos de un trabajo se pueden
 * limpiar, mover o quedarse en la carpeta del usuario, y el registro tiene que seguir estando
 * justo cuando el trabajo salió mal y no dejó artefactos.
 */
const jobLogRoot = join(app.getPath("userData"), "logs");
let nleBridge: NleBridge | null = null;

function approveJobOutputs(result: DesktopJobResult, sourcePath?: string): void {
  const outputDirectory = resolve(result.outputDirectory);
  const normalizedPath = resolve(result.normalizedPath);
  approvedOutputs.add(outputDirectory);
  approvedOutputs.add(normalizedPath);
  if (result.srtPath) approvedOutputs.add(resolve(result.srtPath));
  if (result.textPath) approvedOutputs.add(resolve(result.textPath));
  if (result.translatedSrtPath) approvedOutputs.add(resolve(result.translatedSrtPath));
  if (result.translatedTextPath) approvedOutputs.add(resolve(result.translatedTextPath));
  if (result.embeddedVideoPath) approvedOutputs.add(resolve(result.embeddedVideoPath));
  if (sourcePath) {
    const approvedSourcePath = resolve(sourcePath);
    approvedMedia.add(approvedSourcePath);
    approvedStudioArtifacts.set(normalizedPath, { outputDirectory, sourcePath: approvedSourcePath });
  }
}

function allowedExternalUrl(value: unknown): string {
  if (typeof value !== "string") throw new TypeError("URL externa inválida.");
  const url = new URL(value);
  if (url.protocol !== "https:") throw new TypeError("Solo se pueden abrir enlaces HTTPS.");
  const host = url.hostname.toLowerCase();
  if (host !== "microsoft.com" && !host.endsWith(".microsoft.com") && host !== "microsoftonline.com" && !host.endsWith(".microsoftonline.com")) {
    throw new TypeError("El enlace externo no pertenece a Microsoft.");
  }
  return url.toString();
}

/** Descargas de modelos en curso, para poder cancelarlas desde la interfaz. */
const modelDownloads = new Map<string, AbortController>();

function modelCacheRoot(): string {
  return process.env.HF_HOME ?? huggingFaceCacheDirectory();
}

function modelDescriptor(value: unknown): ModelDescriptor {
  const descriptor = MODEL_CATALOG.find((candidate) => candidate.id === value);
  if (!descriptor) throw new Error("El modelo solicitado no existe.");
  return descriptor;
}

function cleanupAction(value: unknown): "repair" | "remove" {
  if (value !== "repair" && value !== "remove") throw new Error("Acción de mantenimiento no válida.");
  return value;
}

async function modelCleanupPlan(descriptor: ModelDescriptor, action: "repair" | "remove") {
  const cacheRoot = modelCacheRoot();
  return action === "repair"
    ? planModelRepair(cacheRoot, descriptor)
    : planModelRemoval(cacheRoot, descriptor);
}

async function modelsSnapshot(): Promise<DesktopModelsSnapshot> {
  const cacheRoot = modelCacheRoot();
  const states = await inspectModelCatalog(cacheRoot);
  const pending = planModelDownloads(
    states,
    MODEL_CATALOG.filter((model) => model.requirement === "required").map((model) => model.id)
  );
  return {
    cacheRoot,
    freeBytes: await freeDiskBytes(cacheRoot).catch(() => null),
    missingRequired: missingRequiredModels(states).length,
    pendingRequiredBytes: pending.totalBytes,
    models: states.map((state) => ({
      id: state.descriptor.id,
      repository: state.descriptor.repository,
      purpose: state.descriptor.purpose,
      requirement: state.descriptor.requirement,
      status: state.status,
      approximateBytes: state.descriptor.approximateBytes,
      presentBytes: state.presentBytes,
      neededFor: state.descriptor.neededFor,
      detail: state.detail,
      license: state.descriptor.license
    }))
  };
}

/**
 * Mantenimiento de disco (P1-11).
 *
 * El recorrido no se cachea: entre dos aperturas de la pantalla el usuario puede haber terminado un
 * trabajo o vaciado la cola, y enseñar cifras viejas justo antes de un borrado es la peor manera de
 * equivocarse. El coste se acota en `scanStorage`, que cede el turno mientras mide.
 */
const retentionPolicyPath = join(app.getPath("userData"), "retention.json");

async function queueReferences(): Promise<QueueReferences> {
  // `listQueue` y no `loadQueue`: leer para medir no puede devolver a pendiente el trabajo en curso.
  return buildQueueReferences(jobStore.listQueue(), async (path) => {
    const info = await stat(path).catch(() => null);
    return info ? { sizeBytes: info.size, modifiedMs: info.mtimeMs } : null;
  });
}

/**
 * Lo que hay vivo ahora mismo, mirando donde de verdad se sabe.
 *
 * Además del trabajo en curso van la grabación que se está escribiendo y las descargas de enlace de
 * esta sesión: ninguna de las dos tiene fila en la cola hasta que el usuario decide usarlas, y
 * borrarlas mientras el micrófono graba o justo antes de encolar el video descargado es
 * exactamente la misma pérdida.
 */
function activeWorkNow(): ActiveWork {
  return mergeActiveWork(
    activeWork.snapshot(),
    activeWorkOf([...recordingStore.activePaths(), ...remoteMedia.activePaths()])
  );
}

async function storageLiveGuard(): Promise<StorageLiveGuard> {
  return { active: activeWorkNow(), queue: await queueReferences() };
}

async function storageScan(): Promise<{ scan: StorageScan; references: QueueReferences }> {
  const references = await queueReferences();
  return { scan: await scanStorage(app.getPath("userData"), references, activeWorkNow()), references };
}

/**
 * Barrido automático al arrancar.
 *
 * Sólo corre si el usuario encendió la política a propósito, nunca toca lo que la cola usa y se
 * lanza sin bloquear el arranque: medir el disco no puede retrasar la ventana.
 */
async function runAutomaticRetention(): Promise<void> {
  const policy = await readRetentionPolicy(retentionPolicyPath);
  if (!policy.enabled) return;
  const { scan } = await storageScan();
  const plan = planAutomaticRetention(scan, policy, Date.now());
  if (plan.items.length === 0) return;
  const result = await executeStorageCleanupPlan(app.getPath("userData"), plan, {
    confirmed: true,
    live: storageLiveGuard
  });
  console.log(`[retención] Caducadas ${result.removedItems} entradas (${result.freedBytes} bytes).`);
}

/**
 * Impide arrancar un trabajo local que no puede terminar.
 *
 * Se comprueba en main y no sólo en la interfaz: un trabajo puede iniciarse desde la cola o desde
 * el puente NLE, y fallar tres horas después por un modelo ausente es el peor momento posible.
 */
async function assertLocalEngineReady(): Promise<void> {
  // El motor primero: sin intérprete el trabajo moriría dentro del proveedor con un `spawn ENOENT`,
  // que no le dice nada a nadie. Con modelos descargados y Python ausente pasaba exactamente eso.
  await assertPythonRuntimeReady(", o usa Azure Speech");

  // La RAM del host, no sólo la del acelerador: un fallo real demostró que es el recurso que
  // primero se agota al cargar los pesos.
  const host = checkHostMemory();
  if (!host.ok) throw new Error(host.detail);

  const cacheRoot = modelCacheRoot();
  const states = await inspectModelCatalog(cacheRoot);
  const missing = missingRequiredModels(states);
  if (missing.length > 0) {
    const names = missing.map((state) => state.descriptor.repository).join(", ");
    // Con código desde D-099: hasta entonces este mensaje salía en español en las nueve interfaces.
    throw sincroError(
      "model_not_downloaded",
      `Faltan modelos para transcribir en este equipo (${names}). `
      + "Descárgalos desde Configuración → Modelos, o usa Azure Speech."
    );
  }
  const plan = planModelDownloads(states, []);
  const freeBytes = await freeDiskBytes(cacheRoot).catch(() => null);
  if (freeBytes !== null) {
    const verdict = checkDiskSpace(plan.totalBytes, freeBytes);
    if (!verdict.ok) {
      throw new Error(
        `No hay espacio suficiente para trabajar: faltan aproximadamente `
        + `${Math.ceil(verdict.shortfallBytes / 1024 ** 2)} MiB en el disco de la caché.`
      );
    }
  }
}

/**
 * El intérprete del motor local. Lo necesitan transcribir en local **y traducir**, que es local
 * aunque la transcripción venga de Azure.
 *
 * `alternativa` completa la frase con lo que cada llamante puede ofrecer en su lugar.
 */
async function assertPythonRuntimeReady(alternativa: string): Promise<void> {
  const runtimeDirectory = pythonRuntimeCandidates().at(-1)!;
  const runtime = await inspectPythonRuntime(runtimeDirectory);
  if (runtime.status !== "ready") {
    // Con código desde D-099, como el mismo fallo cuando lo encuentra `local-job.ts`.
    throw sincroError("engine_missing", `${runtime.detail} Instálalo desde Configuración → Modelos${alternativa}.`);
  }
}

/**
 * Los modelos de traducción que pide el trabajo, en disco **antes de empezar** (D-099).
 *
 * Hasta D-099 no hacía falta mirarlo: el worker se bajaba solo el modelo que faltara —hasta
 * 16 GB, sin barra y sin reanudación—. Sin red ya no puede, y enterarse al llegar a la traducción
 * sería enterarse después de horas de transcripción, o **después de pagarle a Azure** por ella.
 *
 * Qué modelo toca lo decide `translationModelChoices`, que pregunta al mismo selector que usará el
 * proveedor: con la memoria de ahora, que es la que habrá al traducir porque la transcripción suelta
 * la GPU antes. En automático vale cualquiera de los dos Hy-MT2 si el grande cabe, porque el
 * proveedor cae al pequeño cuando el grande falta.
 */
async function assertTranslationModelsReady(request: ReturnType<typeof validateStartLocalJobRequest>): Promise<void> {
  const targets = translationTargetsOf(request);
  if (targets.length === 0) return;
  const capabilities = await detectComputeCapabilities().catch(() => null);
  const choices = translationModelChoices(
    request.translationProfile ?? "auto",
    transcriptionLocaleToTranslationLanguage(request.locale),
    targets,
    translationMemoryFromCapabilities(capabilities)
  );
  const present = new Set(
    (await inspectModelCatalog(modelCacheRoot()))
      .filter((state) => state.status === "ready")
      .map((state) => state.descriptor.repository)
  );
  const missing = choices.filter((group) => !group.some((repository) => present.has(repository)));
  if (missing.length > 0) {
    const names = missing.map((group) => group.join(" o ")).join(", ");
    throw sincroError(
      "model_not_downloaded",
      `Para traducir este trabajo hace falta ${names}, y no está descargado en este equipo. `
      + "Descárgalo desde Configuración → Modelos, o quita la traducción de este trabajo."
    );
  }
}

/**
 * Todo lo que un trabajo necesita antes de empezar, **venga de donde venga**.
 *
 * Vive dentro de `executeDesktopJob` y no en el canal `job:start`, y eso es el arreglo. Hasta D-099
 * estaba en el canal, y el puente NLE llama a `executeDesktopJob` directamente: un trabajo lanzado
 * desde el panel de Resolve se saltaba la guarda que el comentario de `assertLocalEngineReady` decía
 * que lo protegía, y moría dentro del worker sin modelos.
 */
async function assertJobCanRun(request: ReturnType<typeof validateStartLocalJobRequest>): Promise<void> {
  if (request.provider === "local") {
    await assertLocalEngineReady();
  } else if (translationTargetsOf(request).length > 0) {
    // Azure con traducción: la transcripción es de pago y la traducción, local. Sin motor, el
    // trabajo pagaría una hora de nube para entregar la mitad de lo pedido.
    await assertPythonRuntimeReady(", o quita la traducción de este trabajo");
  }
  await assertTranslationModelsReady(request);
}

function timestamp(): string {
  return new Date().toISOString().replace(/[:.]/g, "-");
}

async function finalizeRecordedMedia(partialPath: string): Promise<string> {
  const extension = extname(partialPath);
  const partialSuffix = `.partial${extension}`;
  if (!partialPath.endsWith(partialSuffix)) throw new Error("La ruta temporal de la grabación no es válida.");
  const outputPath = `${partialPath.slice(0, -partialSuffix.length)}${extension}`;
  const ffmpeg = await resolveMediaBinary("ffmpeg");
  const result = await runCommand(ffmpeg, [
    "-hide_banner", "-loglevel", "error", "-y",
    "-fflags", "+genpts",
    "-i", partialPath,
    "-map", "0:a:0",
    "-vn", "-sn", "-dn",
    "-c:a", "copy",
    outputPath
  ]);
  if (result.exitCode !== 0) {
    await unlink(outputPath).catch(() => undefined);
    throw new Error(`No se pudo cerrar la grabación: ${commandFailureDetail(result.stderr)}`);
  }
  await unlink(partialPath).catch(() => undefined);
  return outputPath;
}

/**
 * Carpeta reanudable del trabajo.
 *
 * La huella la calcula `retention.ts`, que es también quien decide si un checkpoint sobra. Tenerla
 * escrita dos veces sería tener dos verdades: la limpieza dejaría de reconocer como referido el
 * checkpoint de un trabajo vivo en cuanto una de las dos copias cambiara.
 */
async function resumableWorkDirectory(request: ReturnType<typeof validateStartLocalJobRequest>): Promise<string> {
  const sourceStat = await stat(request.sourcePath);
  const fingerprint = jobCheckpointName(request, {
    sizeBytes: sourceStat.size,
    modifiedMs: sourceStat.mtimeMs
  });
  return join(app.getPath("userData"), "jobs", fingerprint);
}

async function executeDesktopJob(
  value: unknown,
  onProgress: (progress: DesktopJobProgress) => void,
  /**
   * Una señal de fuera que también lo detiene: la del panel del NLE (contrato 5). Se ata al
   * controlador del propio trabajo, así que detener desde el panel sigue exactamente el camino de
   * cancelar desde la aplicación, bloques guardados incluidos (invariante 10).
   */
  externalSignal?: AbortSignal
) {
  if (controllers.size > 0) throw sincroError("job_already_running", "Ya hay un trabajo en curso.");
  const request = validateStartLocalJobRequest(value);
  await assertJobCanRun(request);
  // Se vuelve a mirar después de esperar: mientras se comprobaban motor y modelos pudo arrancar otro
  // trabajo, y con una sola mirada al principio los dos la habrían pasado (invariante 9).
  if (controllers.size > 0) throw sincroError("job_already_running", "Ya hay un trabajo en curso.");
  const jobId = randomUUID();
  const controller = new AbortController();
  controllers.set(jobId, controller);
  if (externalSignal) {
    if (externalSignal.aborted) controller.abort(externalSignal.reason);
    else externalSignal.addEventListener("abort", () => controller.abort(externalSignal.reason), { once: true });
  }
  // El permiso se abre antes de saber las rutas y a propósito: resolver la carpeta reanudable pide
  // un `stat` del medio, y en ese hueco el checkpoint que este trabajo va a reanudar ya está en
  // disco. Un permiso sin rutas declara la duda, y con la duda la retención no ofrece nada.
  const lease = activeWork.begin(jobId);
  const folder = `${sanitizeBaseName(basename(request.sourcePath))}-${timestamp()}`;
  const fallbackExportDirectory = join(fallbackOutputRoot, folder);
  const log = new JobLog(jobLogRoot, jobId);
  const startedAt = performance.now();
  // Cada cambio de etapa deja una línea; el progreso dentro de una etapa, ninguna. Envolver aquí
  // el `onProgress` cubre de una vez las dos rutas de trabajo y la exportación, sin que ninguna
  // tenga que acordarse de registrar sus propias transiciones.
  let loggedStage: DesktopStage | null = null;
  /**
   * Tiempo restante y velocidad, medidos aquí y no en cada pantalla: por este punto pasan los
   * avisos de las dos rutas y los de los trabajos que lanza el panel de Resolve, así que la ventana y
   * el panel enseñan el mismo número. Cuando sube `recoveredBlocks`, la fracción acaba de saltar por
   * un bloque recuperado sin trabajo detrás, y la medida empieza de nuevo (ver `ProgressEstimator`).
   */
  const estimator = new ProgressEstimator({ mediaDurationMs: Math.round(request.durationSeconds * 1_000) });
  const restartPolicy = new EstimateRestartPolicy();
  const observedProgress = (progress: DesktopJobProgress): void => {
    if (progress.stage !== loggedStage) {
      loggedStage = progress.stage;
      log.record({
        stage: progress.stage,
        event: "stage_changed",
        detail: progress.detail,
        data: { elapsedMs: Math.round(progress.elapsedMs) }
      });
    }
    // Bloques recuperados o entrada en la traducción: ver `EstimateRestartPolicy` (D-104).
    const restart = restartPolicy.shouldRestart(progress);
    const estimate = estimator.observe(progress.fraction, progress.elapsedMs, { restart });
    onProgress(estimate ? { ...progress, estimate } : progress);
  };
  log.record({
    stage: "starting",
    event: "job_started",
    // El nombre del archivo sí, la ruta no: es lo que permite reconocer el trabajo en el visor sin
    // publicar la carpeta del usuario (invariante 8, que además la redacción vuelve a aplicar).
    detail: basename(request.sourcePath),
    data: {
      provider: request.provider,
      sourceName: basename(request.sourcePath),
      sourceType: request.sourceUrl ? "url" : "file",
      locale: request.locale,
      durationSeconds: request.durationSeconds,
      trackOrdinal: request.trackOrdinal,
      channelIndex: request.channelIndex,
      outputFormat: request.outputFormat,
      translationTarget: request.translationTarget
    }
  });
  try {
    const workDirectory = await resumableWorkDirectory(request);
    const artifactDirectory = join(app.getPath("userData"), "artifacts", jobId);
    // Las tres que el trabajo necesita para seguir vivo: los checkpoints reanudables —donde Azure
    // deja además el `azure-checkpoint.json` que identifica un trabajo remoto ya pagado—, los
    // artefactos de esta ejecución y el medio de origen, que con un enlace o una grabación vive
    // dentro de las mismas carpetas que esta pantalla ofrece limpiar.
    lease.use(workDirectory, artifactDirectory, request.sourcePath);
    const artifacts = request.provider === "azure"
      ? await runAzureDesktopJob(jobId, request, artifactDirectory, workDirectory, await azureRuntime.batchOptions(), observedProgress, controller.signal, log)
      : await runLocalDesktopJob(jobId, request, artifactDirectory, workDirectory, observedProgress, controller.signal, log);
    const result = await finalizeDesktopExport({
      request,
      result: artifacts,
      fallbackExportDirectory,
      onProgress: observedProgress,
      signal: controller.signal
    });
    approveJobOutputs(result, request.sourcePath);
    log.record({
      stage: "complete",
      event: "job_finished",
      data: {
        elapsedMs: Math.round(performance.now() - startedAt),
        cueCount: result.cueCount,
        wordCount: result.wordCount,
        warningCount: result.warningCount,
        peakVramMiB: result.peakVramMiB,
        estimatedCostUsd: result.estimatedCostUsd
      }
    });
    return result;
  } catch (error: unknown) {
    // La cancelación no es un fallo y se distingue: en un reporte de soporte, «el usuario paró» y
    // «se murió solo» llevan a sitios distintos y confundirlos cuesta la primera hora.
    log.record({
      stage: "failed",
      event: controller.signal.aborted ? "job_canceled" : "job_failed",
      detail: error instanceof Error ? `${error.name}: ${error.message}` : String(error),
      data: {
        elapsedMs: Math.round(performance.now() - startedAt),
        ...(error instanceof Error && error.cause instanceof Error ? { cause: error.cause.message } : {})
      }
    });
    throw error;
  } finally {
    // Termine bien, falle o lo cancelen: el permiso se suelta en el mismo sitio que el controlador.
    // Uno que no se suelta deja esas carpetas marcadas como «en uso» hasta que se cierre la
    // aplicación, y el usuario no tendría manera de limpiarlas.
    controllers.delete(jobId);
    lease.release();
  }
}

async function executeNleJob(
  request: NleBridgeJobRequest,
  onProgress: (progress: DesktopJobProgress) => void,
  signal: AbortSignal
) {
  const inspection = await inspectForDesktop(request.audioPath);
  /**
   * `placementOffsetMs` sirve para **dos cosas distintas** y sólo una de ellas depende de esto.
   *
   * Siempre dice dónde va el SRT en la timeline, y eso lo aplica `nle-bridge` al desplazar los
   * tiempos. Lo que aquí se decide es otra cosa: por dónde **empezar a escuchar el archivo**.
   *
   * Con marcas In/Out, Resolve ya entrega el audio recortado desde la marca de entrada, así que
   * saltar otra vez ese mismo offset dentro del archivo se lo comería por delante: un tramo marcado
   * en el minuto 10 empezaría a transcribirse en el minuto 20 del material y saldría vacío o
   * desplazado. Con el cabezal, en cambio, el render trae la timeline entera y hay que saltar.
   *
   * Ausente significa «cliente anterior a las marcas», y ahí se conserva el salto de siempre.
   */
  const startSeconds = request.audioStartsAtPlacement === true ? 0 : request.placementOffsetMs / 1_000;
  const availableSeconds = Math.max(0, inspection.durationMs / 1_000 - startSeconds);
  if (availableSeconds < 1) throw new Error("El cabezal está demasiado cerca del final de la timeline.");
  return executeDesktopJob({
    provider: request.provider,
    sourcePath: request.audioPath,
    sourceUrl: null,
    trackOrdinal: 0,
    channelIndex: null,
    locale: request.locale,
    startSeconds,
    durationSeconds: Math.max(1, Math.ceil(availableSeconds)),
    /**
     * La composición sale del panel del NLE cuando la manda (contrato 4); si no, los valores de
     * fábrica de siempre. **Nunca se inventa un número intermedio**: o lo eligió el usuario o es el
     * valor por defecto, y las dos cosas se distinguen leyendo esta línea.
     */
    charactersPerLine: request.charactersPerLine ?? 42,
    maxLines: request.maxLines ?? 2,
    ...(request.minGapMs === undefined ? {} : { minGapMs: request.minGapMs }),
    outputFormat: "srt",
    // La traducción del panel (contrato 5): la lista entera y, por compatibilidad, el primero en el
    // singular, que es lo que leen las piezas anteriores a P1-05 (ver `translationTargetsOf`).
    translationTarget: request.translationTargets?.[0] ?? null,
    ...(request.translationTargets && request.translationTargets.length > 0
      ? { translationTargets: request.translationTargets }
      : {}),
    // La precisión la elige el panel del NLE, que es donde está la persona. Ausente significa la de
    // fábrica, igual que en la aplicación.
    ...(request.precision ? { precision: request.precision } : {}),
    ...(request.precisionFallback === true ? { precisionFallback: true } : {}),
    // Y de dónde vino, que es lo que impide que el mensaje de falta de memoria le pida cerrar el
    // programa desde el que acaba de lanzar la transcripción.
    launchedFrom: request.host,
    exportSettings: {
      destination: "sincro-folder",
      embedSubtitles: false
    }
  }, onProgress, signal);
}

/**
 * Parámetros de composición que llegan del renderer.
 *
 * `minGapMs` puede faltar: un cliente anterior a P1-18 no lo envía y el trabajo tampoco lo tenía
 * guardado. Se devuelve sin resolver para que cada manejador decida el respaldo —la sesión abierta
 * o el valor por defecto— en vez de inventar aquí un 80 que taparía la separación real del trabajo.
 */
function studioLayout(value: unknown): { charactersPerLine: number; maxLines: number; minGapMs?: number } {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new TypeError("La configuración del estudio no es válida.");
  }
  const request = value as Partial<DesktopStudioRecomposeRequest>;
  if (!Number.isInteger(request.charactersPerLine) || Number(request.charactersPerLine) < 1 || Number(request.charactersPerLine) > 80) {
    throw new RangeError("Los caracteres por línea deben estar entre 1 y 80.");
  }
  if (!Number.isInteger(request.maxLines) || Number(request.maxLines) < 1 || Number(request.maxLines) > 4) {
    throw new RangeError("Las líneas por subtítulo deben estar entre 1 y 4.");
  }
  if (
    request.minGapMs !== undefined
    && (
      !Number.isInteger(request.minGapMs)
      || Number(request.minGapMs) < MIN_GAP_RANGE_MS.minimum
      || Number(request.minGapMs) > MIN_GAP_RANGE_MS.maximum
    )
  ) {
    throw new RangeError(
      `La separación entre cues debe estar entre ${MIN_GAP_RANGE_MS.minimum} y ${MIN_GAP_RANGE_MS.maximum} milisegundos.`
    );
  }
  return {
    charactersPerLine: Number(request.charactersPerLine),
    maxLines: Number(request.maxLines),
    ...(request.minGapMs === undefined ? {} : { minGapMs: Number(request.minGapMs) })
  };
}

function studioSession(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new TypeError("La solicitud del estudio no es válida.");
  }
  const id = (value as { sessionId?: unknown }).sessionId;
  if (typeof id !== "string" || !studioSessions.has(id)) {
    throw new Error("La sesión de revisión ya no está disponible.");
  }
  return { id, session: studioSessions.get(id)! };
}

/**
 * Forma de onda del tramo indicado, cacheada por contenido.
 *
 * La huella del nombre incluye tamaño y fecha del archivo, así que reemplazar el medio por otro con
 * el mismo nombre no reutiliza una imagen que ya no le corresponde. Si falla, devuelve null: la
 * revisión funciona sin forma de onda y perderla no justifica cancelar la apertura del estudio.
 */
async function studioWaveform(
  sourcePath: string,
  trackOrdinal: number,
  startSeconds: number,
  durationSeconds: number,
  channelIndex: number | null = null
): Promise<string | null> {
  try {
    const sourceStat = await stat(sourcePath);
    const fingerprint = createHash("sha256").update(JSON.stringify({
      sourcePath: sourcePath.toLocaleLowerCase("en-US"),
      size: sourceStat.size,
      modified: Math.round(sourceStat.mtimeMs),
      trackOrdinal,
      channelIndex,
      startSeconds,
      durationSeconds
    })).digest("hex");
    return await createWaveformDataUrl({
      sourcePath,
      outputPath: join(app.getPath("userData"), "studio-cache", `${fingerprint}.png`),
      trackOrdinal,
      channelIndex,
      startSeconds,
      durationSeconds
    });
  } catch (error: unknown) {
    console.error("[studio] No se pudo generar la forma de onda:", error);
    return null;
  }
}

/**
 * Los cues llegan del renderer, así que se comprueban antes de tocar nada.
 *
 * No se validan aquí solapamientos ni límites de duración: eso lo hace `saveEditedStudioOutputs` al
 * guardar, y aplicar esas reglas ahora rechazaría un traslado perfectamente válido por un defecto
 * que el usuario todavía puede corregir en el estudio.
 */
function validateConformCues(value: readonly unknown[]): DesktopStudioCue[] {
  if (value.length > 250_000) throw new RangeError("Hay demasiados subtítulos para reconformar.");
  return value.map((candidate, index) => {
    if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) {
      throw new TypeError("Uno de los subtítulos no es válido.");
    }
    const cue = candidate as Partial<DesktopStudioCue>;
    const startMs = Number(cue.startMs);
    const endMs = Number(cue.endMs);
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || startMs < 0 || endMs <= startMs) {
      throw new TypeError(`Los tiempos del subtítulo ${index + 1} no son válidos.`);
    }
    if (typeof cue.text !== "string" || cue.text.length > 20_000) {
      throw new TypeError(`El texto del subtítulo ${index + 1} no es válido.`);
    }
    return {
      id: index + 1,
      startMs: Math.round(startMs),
      endMs: Math.round(endMs),
      text: cue.text,
      lines: Array.isArray(cue.lines) ? cue.lines.filter((line): line is string => typeof line === "string") : [],
      warningCodes: [],
      manuallyEdited: cue.manuallyEdited === true,
      /**
       * La marca de revisado viaja con el cue al corte nuevo.
       *
       * No la borra la regla del «tramo idéntico», que es de recomponer: allí un cue cambia de
       * bordes porque el texto se repartió de otra forma, y el resultado es un cue que nadie leyó.
       * Aquí el cue es literalmente el mismo —mismo texto, mismas líneas— y sólo se le traslada a
       * donde quedó su material en el montaje nuevo, así que lo que esa persona aprobó sigue en pie.
       * Lo que cambia es el sitio, no lo revisado.
       */
      reviewed: cue.reviewed === true
    };
  });
}

function previewUrlFor(path: string): string {
  const normalized = resolve(path);
  if (!approvedMedia.has(normalized)) throw new Error("El medio no está aprobado para vista previa.");
  const token = randomUUID();
  previewMedia.set(token, normalized);
  return `sincro-media://preview/${token}`;
}

/** La configuración con la que se compuso, tal como la guarda el proyecto. */
function projectLayoutFrom(charactersPerLine: number, maxLines: number, minGapMs: number): ProjectLayout {
  return { charactersPerLine, maxLines, minGapMs };
}

/** Lo que la interfaz enseña de una versión: su ficha, nunca las ediciones enteras. */
function versionSummaries(project: StudioProject): DesktopProjectVersion[] {
  return project.versions.map((version) => ({
    savedAt: version.savedAt,
    cueCount: version.cueCount,
    editCount: version.edits.length,
    charactersPerLine: version.layout.charactersPerLine,
    maxLines: version.layout.maxLines,
    minGapMs: version.layout.minGapMs
  }));
}

/**
 * Guarda el proyecto y devuelve dónde quedó, o `null` si no se pudo escribir.
 *
 * No se propaga el error a propósito. El usuario acaba de exportar su SRT y ese archivo ya está
 * en disco: convertir «no pude guardar el proyecto» en un fallo de la exportación cambiaría una
 * pérdida pequeña por una grande. Lo que sí se hace es **decirlo**, devolviendo `null` para que la
 * interfaz avise en vez de dar por hecho que quedó guardado.
 */
async function persistProject(path: string, project: StudioProject): Promise<string | null> {
  try {
    await writeProject(path, project);
    return path;
  } catch {
    return null;
  }
}

async function openStudio(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new TypeError("La solicitud del estudio no es válida.");
  }
  const request = value as Partial<DesktopStudioOpenRequest>;
  const layout = studioLayout(value);
  if (
    typeof request.sourcePath !== "string"
    || typeof request.normalizedPath !== "string"
    || typeof request.outputDirectory !== "string"
  ) {
    throw new TypeError("Faltan rutas para abrir el estudio.");
  }
  const sourcePath = resolve(request.sourcePath);
  const normalizedPath = resolve(request.normalizedPath);
  const outputDirectory = resolve(request.outputDirectory);
  const approved = approvedStudioArtifacts.get(normalizedPath);
  if (
    !approved
    || approved.sourcePath !== sourcePath
    || approved.outputDirectory !== outputDirectory
    || !approvedMedia.has(sourcePath)
    || !approvedOutputs.has(normalizedPath)
    || !approvedOutputs.has(outputDirectory)
  ) {
    throw new Error("Los artefactos no pertenecen a un trabajo aprobado.");
  }
  if (!Number.isInteger(request.trackOrdinal) || Number(request.trackOrdinal) < 0 || Number(request.trackOrdinal) > 127) {
    throw new RangeError("La pista del estudio no es válida.");
  }
  if (request.channelIndex !== null && (!Number.isInteger(request.channelIndex) || Number(request.channelIndex) < 0 || Number(request.channelIndex) > 63)) {
    throw new RangeError("El canal del estudio no es válido.");
  }
  if (
    typeof request.startSeconds !== "number"
    || !Number.isFinite(request.startSeconds)
    || request.startSeconds < 0
    || typeof request.durationSeconds !== "number"
    || !Number.isFinite(request.durationSeconds)
    || request.durationSeconds <= 0
    || request.durationSeconds > 86_400
  ) {
    throw new RangeError("El intervalo del estudio no es válido.");
  }
  const durationMs = Math.round(request.durationSeconds * 1_000);
  // Un trabajo anterior a P1-18 no guardó separación: se compuso con la del compositor, así que ésa
  // es la que reproduce sus tiempos.
  const minGapMs = layout.minGapMs ?? DEFAULT_SUBTITLE_CONFIG.minGapMs;
  /**
   * El proyecto de esta carpeta, si lo hay.
   *
   * Se lee **antes** de componer porque sus ediciones cambian lo que se compone: los tramos que el
   * usuario fijó a mano se quedan como estaban y sólo se recompone el resto. Abrir el estudio y
   * ver lo que uno dejó ayer es la mitad de P1-04; la otra mitad es que eso siga siendo verdad
   * después de tocar los parámetros.
   */
  const projectPath = projectPathFor(outputDirectory, sourcePath);
  const stored = await readProject(projectPath);
  const source = await readStudioSource(
    normalizedPath,
    layout.charactersPerLine,
    layout.maxLines,
    durationMs,
    minGapMs,
    frozenFromEdits(stored?.edits ?? [])
  );
  const digest = transcriptDigest(source.words);
  const project = stored ?? emptyProject(
    projectLayoutFrom(layout.charactersPerLine, layout.maxLines, minGapMs),
    digest,
    new Date().toISOString()
  );
  // Una huella distinta significa que el material se volvió a transcribir después de estas
  // ediciones. Se aplican igual —están ancladas a tiempos— pero el estudio lo dice.
  const transcriptChanged = stored !== null
    && stored.transcriptDigest !== ""
    && stored.transcriptDigest !== digest;
  const channelIndex = request.channelIndex === null ? null : Number(request.channelIndex);
  const waveformDataUrl = await studioWaveform(
    sourcePath,
    Number(request.trackOrdinal),
    request.startSeconds,
    request.durationSeconds,
    channelIndex
  );
  const id = randomUUID();
  studioSessions.set(id, {
    sourcePath,
    outputDirectory,
    sourceStartMs: Math.round(request.startSeconds * 1_000),
    durationMs,
    minGapMs,
    words: source.words,
    speechIntervals: source.speechIntervals,
    transcription: source.transcription,
    projectPath,
    project
  });
  while (studioSessions.size > 20) studioSessions.delete(studioSessions.keys().next().value!);
  return {
    sessionId: id,
    mediaUrl: previewUrlFor(sourcePath),
    waveformDataUrl,
    durationMs,
    sourceStartMs: Math.round(request.startSeconds * 1_000),
    trackOrdinal: Number(request.trackOrdinal),
    charactersPerLine: layout.charactersPerLine,
    maxLines: layout.maxLines,
    minGapMs,
    // Las marcas guardadas se vuelven a poner sobre los cues recién compuestos, y sobreviven sólo
    // las que caen en un tramo idéntico: un cue cuyos bordes cambiaron ya no es el que se revisó.
    cues: withReviewed(source.cues, project.reviews),
    warningCount: source.warningCount,
    hints: source.hints,
    lanes: source.lanes,
    restoredEdits: source.preserved,
    transcriptChanged,
    versions: versionSummaries(project)
    // `satisfies` y no un tipo de retorno declarado: así el objeto se comprueba contra el contrato
    // —olvidar un campo nuevo deja de compilar— sin que el tipo inferido se estreche y sin obligar a
    // los `Pick` de recomponer a repetir la lista. Hasta P1-03 esto no se comprobaba en ninguna
    // parte: el documento se armaba a mano y quitarle un campo pasaba en silencio.
  } satisfies DesktopStudioDocument;
}

/**
 * De los cortes del archivo a los de la línea de tiempo.
 *
 * El estudio no revisa siempre el medio entero: puede haberse abierto sobre un tramo que empieza en
 * `sourceStartMs`, y los cues se miden desde el principio de ese tramo. Un corte viene en tiempo del
 * archivo, así que hay que restarle el arranque; si no, el imán llevaría los cues a un sitio
 * desplazado justo la duración de lo que se recortó por delante.
 *
 * Los que caen fuera del tramo se descartan en vez de pegarse a los extremos. Un imán en el borde
 * que no corresponde a ningún corte visible movería el cue a un sitio que el usuario no puede ver ni
 * verificar, y eso es peor que no tener imán ahí.
 *
 * El orden y la ausencia de repetidos se conservan solos: restar la misma constante a una lista
 * ordenada la deja ordenada.
 */
function studioShotMilliseconds(
  session: { sourceStartMs: number; durationMs: number },
  shots: readonly ShotChange[]
): number[] {
  const relative: number[] = [];
  for (const shot of shots) {
    const atMs = shot.atMs - session.sourceStartMs;
    if (atMs < 0 || atMs > session.durationMs) continue;
    relative.push(atMs);
  }
  return relative;
}

/**
 * Sin cortes, y con el motivo puesto.
 *
 * Recibe el motivo **armado con `sincroError`**, igual que cualquier otro fallo que cruza el puente,
 * y lo parte en dos: el **código** viaja en `failure`, que es lo único que la interfaz necesita para
 * elegir la frase en el idioma de quien mira, y el **texto en español** se queda en el registro, que
 * es lo que va a leer quien dé soporte. Un `shots_analysis_failed` a secas en el registro no le
 * explicaría nada a nadie.
 *
 * El motivo se escribe sin nombrar el archivo: esta línea acaba en el registro y una ruta con el
 * nombre del usuario dentro no puede llegar ahí (invariante 8).
 *
 * La cadencia vuelve en `null` a propósito: sin cortes no hay nada que imantar, así que el número no
 * serviría para nada, y la interfaz ya tiene una cadencia de respaldo para traducir su tolerancia de
 * fotogramas a milisegundos.
 */
function shotFailure(reason: Error): DesktopShotResult {
  console.log(`[planos] ${reason.message}`);
  const { code } = readErrorCode(reason.message);
  // Sin código, `failure` sería `null` y el puente estaría diciendo «no hay cortes y todo fue bien»,
  // que es mentira. Sólo puede pasar si alguien arma el motivo sin `sincroError`, así que se lanza:
  // un fallo ruidoso ahora vale más que una respuesta callada y falsa delante del usuario.
  if (!code) throw reason;
  return { shots: [], fps: null, cached: false, failure: code };
}

/**
 * Los cortes de plano de la revisión, de la caché o analizando el video (P1-15).
 *
 * **La ruta la pone esta función, nunca el renderer.** Llega un `sessionId` y de él sale el medio,
 * igual que en `studio:recompose`. Con una ruta en la petición este canal sería un lector de
 * cualquier archivo del disco a petición de la interfaz, y además obligaría al renderer a tener una
 * ruta con el nombre del usuario dentro (invariante 8).
 *
 * **La caché primero, y por eso hay caché.** Analizar noventa minutos decodifica el video entero y
 * tarda minutos; volver a abrir el estudio mañana sobre el mismo archivo no puede costar lo mismo
 * que la primera vez. La huella lleva tamaño y fecha del medio, así que un montaje re-renderizado
 * con el mismo nombre no reutiliza los cortes del anterior.
 *
 * **Los tres finales sin cortes no lanzan, vuelven en `failure`.** Sólo audio, FFmpeg que no puede,
 * y el usuario que cancela son las tres maneras normales de terminar sin cortes; convertirlas en
 * excepciones obligaría a la interfaz a distinguir en un `catch` entre «no hay cortes» y «se rompió
 * algo», que es exactamente lo que `failure` ya dice. Lo que sí lanza es lo que sólo puede ser un
 * defecto —una sesión que no existe— y ésos van sin código, como el resto de validaciones del
 * puente. **Dos análisis a la vez sí lleva código**, porque no es un defecto: reconformar mientras
 * se analiza remonta el estudio con el botón otra vez habilitado, y ese camino son dos clics
 * normales. Un error que un usuario puede provocar tiene que hablar su idioma.
 *
 * **No pasa por la guarda de «ya hay un trabajo en curso».** Esa guarda y la invariante 9 son del
 * acelerador, y esto es decodificación por CPU: bloquearla mientras la cola trabaja dejaría el botón
 * apagado durante horas en el único momento en que el usuario está revisando.
 */
async function detectStudioShots(sender: Electron.WebContents, value: unknown): Promise<DesktopShotResult> {
  const { id, session } = studioSession(value);
  if (shotDetections.has(id)) {
    throw sincroError("shots_already_running", "Ya se están analizando los cortes de esta revisión.");
  }
  /**
   * El controlador se apunta **antes del primer `await`**, y ahí está el detalle.
   *
   * Comprobar y apuntar tienen que pasar sin ceder el turno: si se apuntara después de leer la
   * caché, dos clics seguidos pasarían los dos la comprobación —la segunda llamada entra mientras la
   * primera espera al disco— y acabarían decodificando el mismo video dos veces, con un solo
   * controlador anotado, así que cancelar pararía uno y el otro seguiría hasta el final.
   */
  const controller = new AbortController();
  shotDetections.set(id, controller);
  try {
    // El umbral es el de fábrica de `scdet` y se queda ahí: forma parte de la identidad de la caché,
    // así que dejarlo elegir desde la interfaz multiplicaría los archivos por cada valor probado.
    const threshold = SHOT_DETECTION_THRESHOLD;
    const cachePath = await shotCachePath(app.getPath("userData"), session.sourcePath, threshold);
    if (cachePath) {
      const cached = await readShotCache(cachePath);
      if (cached) {
        return {
          shots: studioShotMilliseconds(session, cached.shots),
          fps: cached.fps,
          cached: true,
          failure: null
        };
      }
    }
    /**
     * Se le pregunta a ffprobe antes de decodificar nada: cuesta milisegundos y evita arrancar
     * FFmpeg para que muera mapeando `0:v:0`, que es lo que hace un archivo de sólo audio.
     *
     * **Queda un rincón sin cubrir, y está medido.** La carátula incrustada de un MP3 viaja como
     * stream de video, así que `videoCodecs` devuelve `["png"]` y este archivo pasa la guarda; el
     * análisis termina bien y sin cortes, en vez de decir que no hay pista de video. No es un fallo
     * —no se enseña ningún imán inventado— pero sí un mensaje peor del que le tocaba. Cerrarlo bien
     * pide que `MediaInspection` diga si hay un stream de video que no sea `attached_pic`, que es un
     * dato que `parseFfprobe` ya calcula y tira; adivinarlo desde aquí por «cadencia ausente»
     * castigaría a un video legítimo que no la declare, y ése sí se quedaría sin función.
     */
    const manifest = await inspectMediaStreams(session.sourcePath, undefined, controller.signal);
    if (manifest.videoCodecs.length === 0) {
      const sinVideo = "El medio de esta revisión no tiene pista de video, así que no tiene cortes de plano.";
      return shotFailure(sincroError("shots_no_video", sinVideo));
    }
    /**
     * La cadencia se pide aparte, y que no venga no para el análisis.
     *
     * `inspectMedia` **rechaza los archivos sin pista de audio** —tiene sentido en su sitio, que es
     * preparar una transcripción— y un video mudo sí tiene cortes de plano. Medido: sobre un MP4 sin
     * audio lanza «El archivo no contiene pistas de audio». Sin cadencia los cortes salen sin
     * cuantizar a la rejilla de fotogramas, que es exactamente lo que el contrato llama `fps: null`,
     * y eso rinde más que negarle los cortes a quien revisa material mudo.
     */
    const inspection = await inspectForDesktop(session.sourcePath, controller.signal).catch(() => null);

    const detection = await detectShotChanges({
      inputPath: session.sourcePath,
      threshold,
      fps: inspection?.frameRate ?? null,
      // La duración del archivo entero, no la del tramo revisado: se analiza el archivo entero.
      durationMs: manifest.durationMs,
      signal: controller.signal,
      onProgress: (fraction) => {
        if (sender.isDestroyed()) return;
        sender.send("studio:shots-progress", { sessionId: id, fraction } satisfies DesktopShotProgress);
      }
    });
    // Guardar puede fallar —disco lleno, carpeta recién limpiada— y no se propaga: el usuario ya
    // tiene sus cortes y no perderlos hoy vale más que ahorrarse el análisis de mañana.
    if (cachePath) await writeShotCache(cachePath, detection);
    return {
      shots: studioShotMilliseconds(session, detection.shots),
      fps: detection.fps,
      cached: false,
      failure: null
    };
  } catch (error: unknown) {
    // Se mira el controlador y no el error: al abortar, según quién gane la carrera, lo que llega es
    // el motivo que pusimos nosotros o el `AbortError` de Node, y aquí los dos significan lo mismo.
    if (controller.signal.aborted) {
      return shotFailure(sincroError("shots_cancelled", "El usuario paró la detección de cortes de plano."));
    }
    // El desbordamiento tiene respuesta propia. Taparlo con el genérico le diría al usuario «vuelve
    // a intentarlo» sobre algo que va a fallar idéntico las veces que lo pruebe: el mismo archivo con
    // el mismo umbral desborda siempre.
    if (error instanceof ShotOverflowError) {
      const demasiados = "El análisis produjo más cortes de los que puede haber en un video real.";
      return shotFailure(sincroError("shots_too_many", demasiados));
    }
    // El error crudo va aparte porque trae el detalle de FFmpeg, que es lo único con lo que se puede
    // diagnosticar esto, y recibe el mismo trato que el de la forma de onda unas líneas más arriba.
    console.error("[planos] No se pudieron detectar los cortes de plano:", error);
    return shotFailure(sincroError("shots_analysis_failed", "FFmpeg no pudo analizar los cambios de plano del video."));
  } finally {
    shotDetections.delete(id);
  }
}

function registerIpc(): void {
  ipcMain.handle("dialog:pick-media", async () => {
    const selection = await dialog.showOpenDialog({
      title: "Elegir video o audio",
      properties: ["openFile"],
      filters: [
        { name: "Multimedia", extensions: ["mp4", "mov", "mkv", "m4v", "avi", "webm", "mp3", "wav", "m4a", "aac", "flac"] },
        { name: "Todos los archivos", extensions: ["*"] }
      ]
    });
    return selection.canceled ? null : (selection.filePaths[0] ?? null);
  });
  ipcMain.handle("dialog:pick-media-files", async () => {
    const selection = await dialog.showOpenDialog({
      title: "Elegir videos o audios",
      properties: ["openFile", "multiSelections"],
      filters: [
        { name: "Multimedia", extensions: ["mp4", "mov", "mkv", "m4v", "avi", "webm", "mp3", "wav", "m4a", "aac", "flac"] },
        { name: "Todos los archivos", extensions: ["*"] }
      ]
    });
    return selection.canceled ? [] : selection.filePaths;
  });
  ipcMain.handle("media:inspect", async (_event, path: unknown) => {
    if (typeof path !== "string" || path.length === 0) throw new TypeError("Ruta de medio inválida.");
    const inspection = await inspectForDesktop(path);
    approvedMedia.add(resolve(inspection.path));
    return inspection;
  });
  ipcMain.handle("media:inspect-remote", async (event, value: unknown) => {
    const inspection = await remoteMedia.downloadAndInspect(value, (progress) => {
      event.sender.send("media:remote-progress", progress);
    });
    approvedMedia.add(resolve(inspection.path));
    return inspection;
  });
  ipcMain.handle("recording:start", (event, mimeType: unknown) => {
    return recordingStore.start(event.sender.id, mimeType);
  });
  ipcMain.handle("recording:append", (event, id: unknown, chunk: unknown) => {
    return recordingStore.append(event.sender.id, id, chunk);
  });
  ipcMain.handle("recording:finish", async (event, id: unknown) => {
    const partialPath = await recordingStore.finish(event.sender.id, id);
    let path = partialPath;
    try {
      path = await finalizeRecordedMedia(partialPath);
      const inspection = { ...await inspectForDesktop(path), sourceType: "recording" as const };
      approvedMedia.add(resolve(inspection.path));
      return inspection;
    } catch (error) {
      await unlink(path).catch(() => undefined);
      if (partialPath !== path) await unlink(partialPath).catch(() => undefined);
      throw new Error(`No se pudo leer la grabación: ${error instanceof Error ? error.message : String(error)}`);
    }
  });
  ipcMain.handle("recording:cancel", (event, id: unknown) => {
    return recordingStore.cancel(event.sender.id, id);
  });
  ipcMain.handle("queue:load", () => {
    const items = jobStore.loadQueue();
    for (const item of items) {
      approvedMedia.add(resolve(item.inspection.path));
      if (item.result) approveJobOutputs(item.result, item.inspection.path);
    }
    return items;
  });
  ipcMain.handle("queue:save", (_event, value: unknown) => {
    jobStore.saveQueue(value);
  });
  ipcMain.handle("studio:open", (_event, value: unknown) => openStudio(value));
  ipcMain.handle("studio:recompose", (_event, value: unknown) => {
    const { id, session } = studioSession(value);
    const layout = studioLayout(value);
    const minGapMs = layout.minGapMs ?? session.minGapMs;
    /**
     * Los cues editados a mano vienen en la petición y se quedan intactos.
     *
     * Antes esto recomponía desde las palabras y se llevaba por delante el trabajo manual; la
     * interfaz lo avisaba con una pregunta, que no es lo mismo que resolverlo. Ver D-088.
     */
    const cues = (value as Partial<DesktopStudioRecomposeRequest>).cues;
    const recomposed = recomposeStudioSource(
      session.words,
      layout.charactersPerLine,
      layout.maxLines,
      session.durationMs,
      minGapMs,
      frozenFromEdits(projectEditsFrom(cues)),
      session.speechIntervals
    );
    // La sesión se queda con la separación recién elegida: guardar después sin repetirla debe
    // exportar lo que el usuario está viendo, no lo que traía el trabajo.
    studioSessions.set(id, { ...session, minGapMs });
    return {
      /**
       * Las marcas salen de los cues que manda la interfaz, no del proyecto en disco.
       *
       * Es lo mismo que se hace unas líneas más arriba con las ediciones manuales, y por lo mismo:
       * el usuario pudo marcar tres cues y cambiar el ancho antes de que corriera el guardado
       * automático. Leer el proyecto aquí perdería esas tres marcas sin decírselo a nadie.
       */
      cues: withReviewed(recomposed.cues, projectReviewsFrom(cues)),
      warningCount: recomposed.warningCount,
      hints: recomposed.hints,
      lanes: recomposed.lanes,
      charactersPerLine: layout.charactersPerLine,
      maxLines: layout.maxLines,
      minGapMs
    } satisfies DesktopStudioRecomposeResult;
  });
  ipcMain.handle("studio:conform", async (event, value: unknown) => {
    const { id, session } = studioSession(value);
    const request = value as Partial<DesktopConformRequest>;
    const layout = studioLayout(value);
    if (typeof request.revisedPath !== "string") throw new TypeError("Falta la versión nueva del corte.");
    const revisedPath = resolve(request.revisedPath);
    // Sólo se compara contra un archivo que el usuario haya elegido e inspeccionado en esta sesión.
    if (!approvedMedia.has(revisedPath)) throw new Error("La versión nueva del corte no está aprobada.");
    if (revisedPath === session.sourcePath) {
      throw sincroError("conform_same_file", "La versión nueva es el mismo archivo que se está revisando.");
    }
    if (!Number.isInteger(request.trackOrdinal) || Number(request.trackOrdinal) < 0 || Number(request.trackOrdinal) > 127) {
      throw new RangeError("La pista del reconformado no es válida.");
    }
    if (!Array.isArray(request.cues) || request.cues.length === 0) {
      throw sincroError("conform_no_cues", "No hay subtítulos que trasladar.");
    }

    const outcome = await conformStudioSession({
      originalPath: session.sourcePath,
      revisedPath,
      workDirectory: join(app.getPath("userData"), "studio-cache"),
      trackOrdinal: Number(request.trackOrdinal),
      sourceStartMs: session.sourceStartMs,
      sourceDurationMs: session.durationMs,
      cues: validateConformCues(request.cues),
      words: session.words,
      onProgress: (progress) => event.sender.send("studio:conform-progress", progress)
    });

    // La sesión pasa a ser la del corte nuevo: guardar o recomponer después debe hacerlo contra él.
    // El tramo vuelve a cero porque el usuario elige el archivo entero, no un fragmento.
    const minGapMs = layout.minGapMs ?? session.minGapMs;
    studioSessions.set(id, {
      ...session,
      sourcePath: revisedPath,
      sourceStartMs: 0,
      durationMs: outcome.revisedDurationMs,
      minGapMs,
      words: outcome.words,
      /**
       * El habla detectada se queda en el corte anterior.
       *
       * El VAD corrió sobre aquel archivo y sus intervalos están en aquella línea de tiempo; en la
       * nueva señalan sitios que no existen. Arrastrarlos daría pistas verosímiles y falsas —lo peor
       * de las dos cosas—, así que el carril del silencio pasa a `not-measured`, que es la verdad:
       * en este corte nadie ha medido dónde hay voz.
       */
      speechIntervals: null
    });

    const recomposed = recomposeStudioSource(
      outcome.words,
      layout.charactersPerLine,
      layout.maxLines,
      outcome.revisedDurationMs,
      minGapMs
    );
    // Los cues que se devuelven son los trasladados, no los recompuestos: recomponer descartaría
    // las ediciones manuales, que es justo lo que el reconformado existe para no perder. La
    // recomposición sólo sirve aquí para contar los avisos del texto ya colocado.
    const warningsById = new Map(recomposed.cues.map((cue) => [cue.id, cue.warningCodes]));
    const trasladados = outcome.cues.map((item, index) => ({
      ...item.cue,
      id: index + 1,
      startMs: item.startMs,
      endMs: item.endMs,
      warningCodes: warningsById.get(index + 1) ?? [],
      manuallyEdited: item.cue.manuallyEdited
    }));
    /**
     * Las pistas se calculan sobre los cues trasladados, no sobre los recompuestos.
     *
     * Son los trasladados los que se devuelven y los que el usuario va a ver, y están en otros
     * sitios: una pista sacada de la recomposición señalaría un cue que la interfaz no enseña. Las
     * palabras son las del corte nuevo, y sin intervalos de habla el carril del silencio queda en
     * `not-measured` —ver arriba— en vez de dar por bueno lo que nadie ha medido.
     */
    const editorial = editorialReviewFor(trasladados, outcome.words, null);

    return {
      mediaUrl: previewUrlFor(revisedPath),
      waveformDataUrl: await studioWaveform(revisedPath, Number(request.trackOrdinal), 0, outcome.revisedDurationMs / 1_000),
      durationMs: outcome.revisedDurationMs,
      cues: trasladados,
      hints: editorial.hints,
      lanes: editorial.lanes,
      orphans: outcome.orphans.map((item) => ({
        startMs: item.cue.startMs,
        endMs: item.cue.endMs,
        text: item.cue.text,
        reason: item.reason
      })),
      warningCount: recomposed.warningCount,
      targetCoverage: outcome.report.targetCoverage,
      runs: outcome.report.runs
    } satisfies DesktopConformResult;
  });
  ipcMain.handle("studio:shots:detect", async (event, value: unknown): Promise<DesktopShotResult> => {
    return detectStudioShots(event.sender, value);
  });
  ipcMain.handle("studio:shots:cancel", (_event, value: unknown): boolean => {
    /**
     * No pasa por `studioSession` a propósito.
     *
     * Esa función exige que la sesión siga viva, y sólo se guardan las veinte últimas: con
     * veintiuna revisiones abiertas la más vieja desaparece del mapa mientras su análisis sigue
     * corriendo, y ahí el botón de cancelar tiene que seguir parando el proceso en vez de contestar
     * con una excepción. Lo que sí se comprueba es la forma de lo que llega, que viene del renderer.
     */
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      throw new TypeError("La solicitud del estudio no es válida.");
    }
    const sessionId = (value as { sessionId?: unknown }).sessionId;
    if (typeof sessionId !== "string") throw new TypeError("La solicitud del estudio no es válida.");
    const controller = shotDetections.get(sessionId);
    if (!controller) return false;
    // Con motivo propio: `detectShotChanges` lo propaga tal cual, y en el registro se lee «lo paró
    // el usuario» en vez del `AbortError` genérico de Node, que no dice quién abortó ni por qué.
    controller.abort(new Error("Se canceló la detección de cortes de plano."));
    return true;
  });
  /**
   * Guardar el trabajo manual sin exportar nada.
   *
   * La interfaz lo llama sola, un rato después de la última edición. Exportar es una decisión del
   * usuario; no perder lo hecho al cerrar la aplicación no debería serlo. No crea versión: el
   * historial lo escriben los guardados de verdad, y una versión por cada pausa al teclear lo
   * dejaría inservible.
   */
  ipcMain.handle("studio:persist", async (_event, value: unknown): Promise<DesktopStudioPersistResult> => {
    const { id, session } = studioSession(value);
    const layout = studioLayout(value);
    const cues = (value as Partial<DesktopStudioPersistRequest>).cues;
    const edits = projectEditsFrom(cues);
    /**
     * Las marcas de «revisado» salen de los mismos cues que las ediciones (P1-03).
     *
     * No hay canal nuevo ni campo nuevo en la petición: `DesktopStudioPersistRequest` ya trae los
     * cues y cada uno lleva su `reviewed` dentro. Inventar un canal aparte habría partido en dos un
     * estado que es uno solo —este texto, y que alguien lo dio por bueno— y abierto la ventana en la
     * que uno de los dos guardados falla y el proyecto afirma que se revisó algo distinto de lo que
     * hay escrito. Aquí o se escriben los dos o no se escribe ninguno.
     */
    const reviews = projectReviewsFrom(cues);
    const project: StudioProject = {
      ...session.project,
      updatedAt: new Date().toISOString(),
      layout: projectLayoutFrom(
        layout.charactersPerLine,
        layout.maxLines,
        layout.minGapMs ?? session.minGapMs
      ),
      transcriptDigest: transcriptDigest(session.words),
      edits,
      reviews
    };
    studioSessions.set(id, { ...session, project });
    return {
      projectPath: await persistProject(session.projectPath, project),
      editCount: edits.length,
      reviewCount: reviews.length
    };
  });
  /**
   * Volver a una versión guardada.
   *
   * Se recompone con **la configuración que tenía esa versión**, no con la de ahora: volver a las
   * decisiones de hace dos semanas y aplicarles el ancho de línea de hoy daría un resultado que
   * nunca existió.
   */
  ipcMain.handle("studio:restore-version", (_event, value: unknown) => {
    const { session } = studioSession(value);
    const savedAt = (value as Partial<DesktopStudioRestoreRequest>).savedAt;
    const version = session.project.versions.find((item) => item.savedAt === savedAt);
    if (!version) throw new Error("Esa versión del proyecto ya no está disponible.");
    const recomposed = recomposeStudioSource(
      session.words,
      version.layout.charactersPerLine,
      version.layout.maxLines,
      session.durationMs,
      version.layout.minGapMs,
      frozenFromEdits(version.edits),
      session.speechIntervals
    );
    return {
      /**
       * Las marcas son las de ahora, no las de aquel día: una versión guarda con qué se compuso lo
       * que se entregó —ancho, líneas, separación— y «ya lo miré» no es un parámetro de composición.
       * Se reconcilian solas contra los cues que salgan, y sobreviven las que caen en un tramo
       * idéntico; volver a una configuración distinta se lleva por delante casi todas, que es lo
       * correcto: ese texto partido de otra manera no es el que nadie aprobó.
       */
      cues: withReviewed(recomposed.cues, session.project.reviews),
      warningCount: recomposed.warningCount,
      hints: recomposed.hints,
      lanes: recomposed.lanes,
      charactersPerLine: version.layout.charactersPerLine,
      maxLines: version.layout.maxLines,
      minGapMs: version.layout.minGapMs
    } satisfies DesktopStudioRecomposeResult;
  });
  ipcMain.handle("studio:save", async (_event, value: unknown) => {
    const { id, session } = studioSession(value);
    const layout = studioLayout(value);
    const formats = (value as Partial<DesktopStudioSaveRequest>).formats;
    const result = await saveEditedStudioOutputs({
      outputDirectory: session.outputDirectory,
      sourcePath: session.sourcePath,
      cues: (value as Partial<DesktopStudioSaveRequest>).cues,
      charactersPerLine: layout.charactersPerLine,
      maxLines: layout.maxLines,
      mediaDurationMs: session.durationMs,
      minGapMs: layout.minGapMs ?? session.minGapMs,
      words: session.words,
      // Con qué se transcribió lo que se está entregando. Es el único `.qa.json` que viaja con el
      // archivo, así que si esto no viaja el dato no sale de la aplicación.
      ...(session.transcription ? { transcription: session.transcription } : {}),
      ...(formats ? { formats } : {})
    });
    if (result.srtPath) approvedOutputs.add(resolve(result.srtPath));
    if (result.textPath) approvedOutputs.add(resolve(result.textPath));
    if (result.vttPath) approvedOutputs.add(resolve(result.vttPath));
    if (result.jsonPath) approvedOutputs.add(resolve(result.jsonPath));
    approvedOutputs.add(resolve(result.qaPath));
    /**
     * Cada guardado deja una versión, con su configuración dentro.
     *
     * Se hace después de exportar y no antes: si el proyecto no se puede escribir, el SRT que el
     * usuario pidió ya está en su carpeta. Lo que no se hace es callarlo — `projectPath` viene a
     * `null` y la interfaz lo dice.
     */
    const savedAt = new Date().toISOString();
    const project = withNewVersion(
      {
        ...session.project,
        transcriptDigest: transcriptDigest(session.words),
        // Guardar también deja las marcas al día. Si sólo las escribiera el guardado automático,
        // marcar un cue y exportar en seguida dejaría en disco un proyecto que no las tiene.
        reviews: projectReviewsFrom((value as Partial<DesktopStudioSaveRequest>).cues)
      },
      {
        savedAt,
        layout: projectLayoutFrom(
          layout.charactersPerLine,
          layout.maxLines,
          layout.minGapMs ?? session.minGapMs
        ),
        cueCount: result.cueCount,
        edits: projectEditsFrom((value as Partial<DesktopStudioSaveRequest>).cues)
      }
    );
    studioSessions.set(id, { ...session, project });
    return {
      ...result,
      projectPath: await persistProject(session.projectPath, project),
      versions: versionSummaries(project)
    };
  });
  // Control de calidad (P1-14). Los cinco primeros canales no tocan el medio ni el trabajo: leen y
  // escriben ajustes, o miden en memoria lo que el renderer ya tiene delante.
  ipcMain.handle("qc:profiles:list", (): Promise<DesktopQcProfilesSnapshot> => qcProfileStore.snapshot());
  ipcMain.handle("qc:profiles:save", (_event, value: unknown): Promise<DesktopQcProfilesSnapshot> =>
    qcProfileStore.save(value));
  ipcMain.handle("qc:profiles:delete", (_event, value: unknown): Promise<DesktopQcProfilesSnapshot> =>
    qcProfileStore.remove(value));
  ipcMain.handle("qc:profiles:select", (_event, value: unknown): Promise<DesktopQcProfilesSnapshot> =>
    qcProfileStore.select(value));
  ipcMain.handle("qc:evaluate", async (_event, value: unknown): Promise<QcReport> => {
    const request = validateQcEvaluateRequest(value);
    // El perfil se resuelve aquí y no viaja desde el renderer: medir con lo que llegue por el puente
    // permitiría enseñar un informe con unos límites y guardarlo con otros.
    const profile = await qcProfileStore.profile(request.profileId);
    return evaluateQc({
      cues: request.cues,
      profile,
      // El reloj se lee aquí porque `evaluateQc` es pura a propósito: quien mide no puede depender
      // del momento en que se le llama.
      generatedAt: new Date().toISOString(),
      ...(request.mediaDurationMs === undefined ? {} : { mediaDurationMs: request.mediaDurationMs }),
      ...(request.frameRate === undefined ? {} : { frameRate: request.frameRate }),
      ...(request.documentName === undefined ? {} : { documentName: request.documentName })
    });
  });
  ipcMain.handle("qc:export", async (event, value: unknown): Promise<DesktopQcExportResult | null> => {
    const request = validateQcExportRequest(value);
    const target = BrowserWindow.fromWebContents(event.sender);
    // El nombre ya viene saneado de `validateQcExportRequest`, que le quita separadores y caracteres
    // ilegales; llega ausente cuando no quedaba nada utilizable.
    const base = request.suggestedName ?? `Sincro Studio control de calidad ${timestamp()}`;
    const options: Electron.SaveDialogOptions = {
      title: "Exportar informe de control de calidad",
      defaultPath: join(app.getPath("documents"), `${base}.${request.format}`),
      filters: [{
        name: request.format === "csv" ? "Informe CSV" : request.format === "pdf" ? "Informe PDF" : "Informe JSON",
        extensions: [request.format]
      }]
    };
    const selection = target
      ? await dialog.showSaveDialog(target, options)
      : await dialog.showSaveDialog(options);
    if (selection.canceled || !selection.filePath) return null;
    if (request.format === "pdf") {
      const pdf = await renderQcReportPdf({
        report: request.report,
        language: request.interfaceLanguage,
        temporaryDirectory: join(app.getPath("userData"), "qc-reports")
      });
      await writeFile(selection.filePath, pdf, { flag: "w" });
    } else {
      const document = request.format === "csv" ? qcReportToCsv(request.report) : qcReportToJson(request.report);
      await writeFile(selection.filePath, document, { encoding: "utf8", flag: "w" });
    }
    approvedOutputs.add(resolve(selection.filePath));
    return { path: selection.filePath, format: request.format };
  });
  ipcMain.handle("window:fullscreen:set", (event, value: unknown) => {
    if (typeof value !== "boolean") throw new TypeError("El estado de pantalla completa no es válido.");
    const target = BrowserWindow.fromWebContents(event.sender);
    if (!target) throw new Error("La ventana ya no está disponible.");
    target.setFullScreen(value);
    return value;
  });
  ipcMain.handle("models:list", async (): Promise<DesktopModelsSnapshot> => modelsSnapshot());

  ipcMain.handle("models:download", async (event, value: unknown): Promise<DesktopModelsSnapshot> => {
    const descriptor = modelDescriptor(value);
    if (modelDownloads.has(descriptor.id)) throw new Error("Ese modelo ya se está descargando.");
    const controller = new AbortController();
    modelDownloads.set(descriptor.id, controller);
    const sender = event.sender;
    /**
     * **El token viaja aquí y no antes.** Se lee del almacén del sistema en el momento de descargar,
     * para que no viva en memoria ni pase nunca por el renderer (invariante 8). Sin token guardado
     * se descarga como siempre —la mayoría de modelos del catálogo son abiertos— y el que esté
     * restringido dirá que lo está con un mensaje que explica qué hacer.
     */
    const token = await huggingFaceToken.read().catch(() => "");

    try {
      await fetchModel(descriptor, {
        cacheRoot: modelCacheRoot(),
        source: { baseUrl: HUGGING_FACE_SOURCE.baseUrl, ...(token ? { token } : {}) },
        signal: controller.signal,
        onProgress: (progress) => {
          if (sender.isDestroyed()) return;
          sender.send("models:progress", {
            modelId: progress.modelId,
            file: progress.file,
            fraction: progress.fraction,
            receivedBytes: progress.receivedBytes,
            totalBytes: progress.totalBytes
          } satisfies DesktopModelProgress);
        }
      });
    } finally {
      modelDownloads.delete(descriptor.id);
    }
    return modelsSnapshot();
  });

  /**
   * Los tres canales del token. **Ninguno devuelve el token**: la interfaz sólo necesita saber si
   * hay uno guardado para dibujar «Conectado» o el campo vacío, y devolverlo al renderer rompería la
   * invariante 8 sin ganar nada.
   */
  ipcMain.handle("models:token-status", async (): Promise<DesktopHuggingFaceTokenStatus> => {
    const token = await huggingFaceToken.read().catch(() => "");
    return { present: token.length > 0 };
  });

  ipcMain.handle("models:set-token", async (_event, value: unknown): Promise<DesktopHuggingFaceTokenStatus> => {
    const token = typeof value === "string" ? value.trim() : "";
    if (looksLikeHuggingFaceSessionToken(token)) {
      throw new Error(
        "Ése es un token de sesión de Hugging Face: caduca a los 30 días y, vencido, deja de "
        + "funcionar hasta con los modelos públicos. Crea uno de lectura en "
        + "huggingface.co/settings/tokens y pégalo aquí."
      );
    }
    if (!looksLikeHuggingFaceToken(token)) {
      throw new Error(
        "Eso no parece un token de Hugging Face. Los tokens de lectura empiezan por «hf_» y se crean "
        + "en huggingface.co/settings/tokens."
      );
    }
    await huggingFaceToken.write(token);
    return { present: true };
  });

  ipcMain.handle("models:clear-token", async (): Promise<DesktopHuggingFaceTokenStatus> => {
    await huggingFaceToken.clear();
    return { present: false };
  });

  ipcMain.handle("models:cancel", async (_event, value: unknown): Promise<boolean> => {
    const controller = modelDownloads.get(modelDescriptor(value).id);
    if (!controller) return false;
    controller.abort();
    return true;
  });

  ipcMain.handle("models:plan", async (_event, value: unknown, action: unknown): Promise<DesktopCleanupPlan> => {
    const plan = await modelCleanupPlan(modelDescriptor(value), cleanupAction(action));
    return {
      modelId: plan.modelId,
      items: plan.items.length,
      freedBytes: plan.freedBytes,
      removesRequiredModel: plan.removesRequiredModel,
      detail: plan.detail
    };
  });

  ipcMain.handle("models:apply", async (_event, value: unknown, action: unknown): Promise<DesktopModelsSnapshot> => {
    const descriptor = modelDescriptor(value);
    const plan = await modelCleanupPlan(descriptor, cleanupAction(action));
    // La confirmación la da el usuario en la interfaz; este canal es el punto donde se materializa.
    await executeCleanupPlan(modelCacheRoot(), plan, { confirmed: true });
    return modelsSnapshot();
  });

  ipcMain.handle("storage:usage", async (): Promise<DesktopStorageUsage> => {
    const { scan, references } = await storageScan();
    return storageUsagePayload(scan, references, Date.now());
  });

  ipcMain.handle("storage:plan", async (_event, category: unknown, includeReferenced: unknown): Promise<DesktopStoragePlan> => {
    if (!isCleanableCategory(category)) throw new Error("Esa categoría no se puede limpiar desde aquí.");
    const { scan } = await storageScan();
    return storagePlanPayload(category, planStorageCleanup(scan, category, {
      includeReferenced: includeReferenced === true
    }));
  });

  ipcMain.handle("storage:apply", async (_event, category: unknown, includeReferenced: unknown): Promise<DesktopStorageUsage> => {
    if (!isCleanableCategory(category)) throw new Error("Esa categoría no se puede limpiar desde aquí.");
    // El plan se recalcula contra la cola de ahora mismo, no contra la de cuando se enseñó: entre
    // una cosa y la otra el usuario pudo encolar un trabajo que use justo lo que iba a borrarse.
    const before = await storageScan();
    const plan = planStorageCleanup(before.scan, category, { includeReferenced: includeReferenced === true });
    await executeStorageCleanupPlan(app.getPath("userData"), plan, { confirmed: true, live: storageLiveGuard });
    const after = await storageScan();
    return storageUsagePayload(after.scan, after.references, Date.now());
  });

  ipcMain.handle("storage:policy:get", async (): Promise<DesktopRetentionPolicy> =>
    readRetentionPolicy(retentionPolicyPath));

  ipcMain.handle("storage:policy:save", async (_event, value: unknown): Promise<DesktopRetentionPolicy> =>
    writeRetentionPolicy(retentionPolicyPath, normalizeRetentionPolicy(value)));

  /**
   * Lo que hay de memoria libre ahora mismo, frente a lo que pide cada precisión.
   *
   * No decide nada: devuelve el informe para que la interfaz pueda ofrecer. El motor sigue teniendo
   * su propia puerta —un trabajo puede empezar desde la cola o desde el puente NLE, sin nadie a
   * quien preguntar—, pero esa puerta ya sólo se cierra por debajo de donde hay evidencia.
   */
  ipcMain.handle("compute:memory", async (_event, value: unknown): Promise<LocalEngineMemoryReport> => {
    const precision = isTranscriptionPrecision(value) ? value : DEFAULT_TRANSCRIPTION_PRECISION;
    return localEngineMemoryReport(await detectComputeCapabilities(), precision);
  });
  ipcMain.handle("compute:capabilities", async (): Promise<DesktopComputeCapabilities> => {
    const capabilities = await detectComputeCapabilities();
    return {
      backend: capabilities.backend,
      deviceName: capabilities.deviceName,
      unifiedMemory: capabilities.unifiedMemory,
      // CPU is never offered as the local engine: it would turn minutes into hours silently.
      localEngineSupported: capabilities.backend !== "cpu"
    };
  });
  /**
   * La versión de la aplicación.
   *
   * `app.getVersion()` sólo existe en el proceso principal, así que sin este canal el renderer no
   * tiene de dónde sacarla: el `package.json` no viaja al paquete de la interfaz y el número
   * quedaría escrito a mano en dos sitios, condenado a divergir en la primera publicación.
   *
   * No recibe nada y no toca nada. Es el único dato que sale por aquí sin validar la entrada,
   * porque no hay entrada.
   */
  ipcMain.handle("app:version", () => app.getVersion());
  // Cuántos bloques guardados tiene un trabajo en pausa. Valida la petición como cualquier trabajo:
  // de ella sale una ruta que se lee. Cualquier fallo —el medio movido, una carpeta ilegible— vuelve
  // como `null`, que la cola pinta como silencio y no como «0 guardados».
  ipcMain.handle("job:recoverable", async (_event, value: unknown) => {
    const request = validateStartLocalJobRequest(value);
    if (request.provider !== "local") return null;
    try {
      return await countRecoverableLocalBlocks(request, await resumableWorkDirectory(request));
    } catch {
      return null;
    }
  });
  ipcMain.handle("diagnostics:export", async (event, value: unknown) => {
    const request = validateDiagnosticRequest(value);
    const target = BrowserWindow.fromWebContents(event.sender);
    const options: Electron.SaveDialogOptions = {
      title: "Exportar diagnóstico de Sincro Studio",
      defaultPath: join(app.getPath("documents"), `Sincro Studio diagnóstico ${timestamp()}.json`),
      filters: [{ name: "Diagnóstico JSON", extensions: ["json"] }]
    };
    const selection = target
      ? await dialog.showSaveDialog(target, options)
      : await dialog.showSaveDialog(options);
    if (selection.canceled || !selection.filePath) return null;
    const capabilities = await detectComputeCapabilities().catch(() => null);
    const report = createDiagnosticReport(
      request,
      app.getVersion(),
      process.versions,
      capabilities === null ? null : { ...capabilities, memory: { ...capabilities.memory } }
    );
    await writeFile(selection.filePath, `${JSON.stringify(report, null, 2)}\n`, { encoding: "utf8", flag: "w" });
    approvedOutputs.add(resolve(selection.filePath));
    return { path: selection.filePath };
  });
  ipcMain.handle("job-log:list", (): DesktopJobLogSummary[] => listJobLogs(jobLogRoot));
  ipcMain.handle("job-log:read", (_event, value: unknown): DesktopJobLogDocument => {
    // El identificador viene del renderer: sin esta comprobación, `..\\..\\` convertiría el visor
    // del registro en un lector de archivos arbitrarios del equipo.
    if (!isJobLogId(value)) throw new TypeError("El identificador del registro no es válido.");
    return readJobLog(jobLogRoot, value);
  });
  ipcMain.handle("job-log:export", async (event, value: unknown) => {
    if (!isJobLogId(value)) throw new TypeError("El identificador del registro no es válido.");
    const document = readJobLog(jobLogRoot, value);
    if (document.entryCount === 0) throw new Error("Ese trabajo no tiene registro guardado.");
    const target = BrowserWindow.fromWebContents(event.sender);
    const options: Electron.SaveDialogOptions = {
      title: "Exportar registro del trabajo",
      defaultPath: join(app.getPath("documents"), `Sincro Studio registro ${timestamp()}.jsonl`),
      filters: [{ name: "Registro JSONL", extensions: ["jsonl"] }]
    };
    const selection = target
      ? await dialog.showSaveDialog(target, options)
      : await dialog.showSaveDialog(options);
    if (selection.canceled || !selection.filePath) return null;
    await writeFile(
      selection.filePath,
      // La versión va en la cabecera del archivo, no sólo en la pantalla: el `.jsonl` viaja solo
      // en un correo, y quien lo lea al otro lado no tiene la pantalla delante.
      formatJobLogForExport(document, app.getVersion()),
      { encoding: "utf8", flag: "w" }
    );
    approvedOutputs.add(resolve(selection.filePath));
    return { path: selection.filePath };
  });
  ipcMain.handle("azure:settings:get", () => azureRuntime.status());
  ipcMain.handle("azure:settings:save", (_event, value: unknown) => azureRuntime.save(value as AzureSettingsInput));
  ipcMain.handle("azure:connection:test", () => azureRuntime.test());
  ipcMain.handle("azure:account:connect", async (event) => azureRuntime.connect((prompt) => {
    event.sender.send("azure:device-code", prompt);
    void shell.openExternal(allowedExternalUrl(prompt.verificationUri));
  }));
  ipcMain.handle("azure:disconnect", () => azureRuntime.clear());
  /**
   * Instalar el plugin de DaVinci Resolve, desde la aplicación.
   *
   * Sin esto, la integración con Resolve era inalcanzable para quien no tuviera el repositorio: ni
   * los módulos del plugin ni su instalador viajaban en el paquete, y el script sólo se podía
   * ejecutar a mano desde el código fuente.
   *
   * **No se hace durante la instalación de Sincro Studio, y es a propósito.** El script necesita el
   * `WorkflowIntegration.node` del SDK de Resolve; en un equipo sin Resolve fallaría, y un
   * instalador que falla por algo que no le incumbe es un instalador roto. Aquí es una acción del
   * usuario, repetible, y que puede explicar qué falta.
   *
   * **Nunca lanza.** Los tres motivos de fallo —no hay Resolve, falta el SDK, no hay permiso sobre
   * `ProgramData`— son situaciones normales con tres arreglos distintos, y una excepción no
   * distingue entre ellas. Se devuelve el mensaje del propio script, que sí sabe cuál fue.
   */
  ipcMain.handle("nle:install-resolve-plugin", async (): Promise<DesktopNlePluginResult> => {
    if (process.platform !== "win32") {
      return { ok: false, message: "El plugin de DaVinci Resolve sólo existe para Windows.", path: "" };
    }
    const plan = resolvePluginInstallPlan();
    return new Promise((entregar) => {
      const proceso = spawn("powershell.exe", resolvePluginInstallArguments(plan), {
        windowsHide: true,
        stdio: ["ignore", "pipe", "pipe"]
      });
      let salida = "";
      let error = "";
      proceso.stdout.setEncoding("utf8");
      proceso.stderr.setEncoding("utf8");
      proceso.stdout.on("data", (trozo: string) => { salida += trozo; });
      proceso.stderr.on("data", (trozo: string) => { error += trozo; });
      proceso.once("error", (fallo: Error) => entregar({
        ok: false,
        message: `No se pudo ejecutar el instalador del plugin: ${fallo.message}`,
        path: ""
      }));
      proceso.once("close", (codigo: number | null) => {
        if (codigo === 0) {
          // La penúltima línea del script es la ruta donde quedó instalado.
          const lineas = salida.trim().split(/\r?\n/u).filter((linea) => linea.trim() !== "");
          entregar({
            ok: true,
            message: "Plugin instalado. Reinicia DaVinci Resolve y ábrelo en Workspace > Workflow Integrations.",
            path: lineas.at(-2)?.trim() ?? ""
          });
          return;
        }
        /**
         * El mensaje del script, recortado. Sale de `throw` con texto en español —«No se encontró
         * WorkflowIntegration.node del SDK oficial de Resolve»— y eso es más útil que cualquier
         * frase nuestra: dice exactamente cuál de los tres motivos fue.
         */
        const motivo = (error.trim() || salida.trim()).split(/\r?\n/u)[0]?.trim() ?? "";
        entregar({
          ok: false,
          message: motivo
            ? `No se pudo instalar el plugin: ${motivo.slice(0, 300)}`
            : "No se pudo instalar el plugin. Comprueba que DaVinci Resolve Studio está instalado.",
          path: ""
        });
      });
    });
  });
  /**
   * **Instalar el motor local: descargar Python, sus componentes y la variante de GPU de PyTorch.**
   *
   * Puesto el 20 de agosto de 2026, y cierra un callejón sin salida que llevaba abierto desde el 2:
   * `installPythonRuntime` e `installWorkerDependencies` estaban escritas y probadas, **y no las
   * llamaba nadie**. El mensaje que ve el usuario cuando falta el motor —«Instálalo desde
   * Configuración → Modelos»— apuntaba a un sitio donde no había nada que lo instalara.
   *
   * Son unos 2,7 GB y entre diez y treinta minutos, así que hay tres cosas que no son opcionales:
   * progreso real, poder cancelar, y **no dejar que se instale dos veces a la vez**.
   */
  let instalacionDelMotor: AbortController | null = null;

  ipcMain.handle("engine:status", async (): Promise<DesktopLocalEngineStatus> => {
    const directory = pythonRuntimeCandidates().at(-1)!;
    const runtime = await inspectPythonRuntime(directory);
    const driverVersion = await probeNvidiaDriverVersion();
    return {
      status: runtime.status,
      detail: runtime.detail,
      directory,
      // Cuál se usaría, dicho ANTES de descargar nada: son 2,7 GB y el usuario decide sabiendo.
      gpuVariant: selectTorchVariants(driverVersion)[0]?.label ?? null,
      driverVersion
    };
  });

  ipcMain.handle("engine:cancel", (): boolean => {
    if (!instalacionDelMotor) return false;
    instalacionDelMotor.abort();
    return true;
  });

  ipcMain.handle("engine:install", async (event): Promise<DesktopLocalEngineResult> => {
    if (instalacionDelMotor) {
      return { ok: false, message: "Ya hay una instalación del motor en marcha.", gpuVariant: null };
    }
    /**
     * **En desarrollo no se instala, y no es pereza: es que el destino sería el `.venv` del
     * repositorio.**
     *
     * `pythonRuntimeCandidates()` devuelve una sola ruta cuando no está empaquetada, y esa ruta es
     * el entorno de trabajo de quien desarrolla —con su PyTorch y varios gigas dentro—. La guarda de
     * `installPythonRuntime` ya impide destruirlo, pero su mensaje dice «bórralo tú si de verdad
     * quieres reinstalar», y ése es un consejo pésimo apuntando al `.venv` de alguien.
     *
     * Aquí se sabe cuál es el caso, así que aquí se dice lo correcto: en desarrollo el entorno se
     * prepara con `setup-local-worker.ps1`, que es lo que hace la documentación del proyecto.
     */
    if (!runtimeLayout().packaged) {
      return {
        ok: false,
        message: "En desarrollo el motor local se prepara con ./scripts/setup-local-worker.ps1, no desde "
          + "aquí: el destino sería el .venv del repositorio y reinstalarlo borraría el entorno de trabajo.",
        gpuVariant: null
      };
    }

    const controller = new AbortController();
    instalacionDelMotor = controller;
    const avisar = (progress: DesktopLocalEngineProgress) => event.sender.send("engine:progress", progress);
    try {
      const directory = pythonRuntimeCandidates().at(-1)!;
      const driverVersion = await probeNvidiaDriverVersion();
      const variantes = selectTorchVariants(driverVersion);

      const entorno = await installPythonRuntime({
        targetDirectory: directory,
        signal: controller.signal,
        onProgress: avisar
      });

      /**
       * **La ruta del intérprete la dice quien acaba de instalarlo, no una regla de nombres.**
       *
       * Aquí se pedía con `resolvePythonExecutable(directory)`, que devuelve
       * `<directory>\.venv\Scripts\python.exe` —la disposición de un entorno virtual— mientras que
       * la compilación autónoma que se descarga deja `python.exe` en la raíz. Medido el 21 de agosto
       * de 2026 instalando de verdad: el intérprete quedaba en la raíz y esa ruta no existía, así
       * que el botón habría descargado y extraído bien para morir en la primera llamada a pip con un
       * «No se pudo preparar pip» sin motivo visible. Y como esa función consulta `SINCRO_PYTHON`
       * antes que nada, en un equipo con la variable puesta habría instalado 2,7 GB dentro del
       * intérprete de otro.
       *
       * `installPythonRuntime` ya busca el ejecutable en los dos sitios posibles y devuelve el que
       * encontró: usar su respuesta elimina las dos trampas de una vez.
       */
      if (!entorno.pythonPath) {
        return {
          ok: false,
          message: `El motor se descargó en ${directory} pero no apareció el intérprete dentro. ${entorno.detail}`,
          gpuVariant: null
        };
      }

      const resultado = await installWorkerDependencies({
        pythonPath: entorno.pythonPath,
        requirementsPath: join(runtimeLayout().resources, "workers", "local-asr", "requirements.txt"),
        torchVariants: variantes,
        signal: controller.signal,
        onProgress: avisar
      });

      /**
       * **Antes de decir «listo», se ejecuta.** El estado del motor se calcula con `find_spec`, que
       * encuentra carpetas sin cargar una sola DLL: un PyTorch que no puede importarse —porque a
       * este Windows le falta el redistribuible de Visual C++, o porque pip quedó a medias— pasaría
       * esa comprobación y reventaría al final del primer trabajo, horas después. Importarlo aquí
       * cuesta segundos al final de una instalación de media hora.
       */
      avisar({ stage: "dependencies", fraction: null, detail: "Comprobando que el motor arranca" });
      const comprobacion = await verifyTorchInstallation(entorno.pythonPath);
      if (!comprobacion.imports) {
        return { ok: false, message: comprobacion.detail, gpuVariant: null };
      }
      if (resultado.torchVariant && !comprobacion.cudaAvailable) {
        // Se instaló la variante de GPU y la tarjeta no aparece. Decirlo ahora y no dejar que el
        // usuario descubra por su cuenta que su equipo tarda diez veces más de lo prometido.
        return {
          ok: false,
          message: `Se instaló PyTorch para ${resultado.torchVariant.label}, pero no ve la tarjeta. `
            + "Suele ser el controlador de NVIDIA: actualízalo y vuelve a intentarlo.",
          gpuVariant: null
        };
      }

      return {
        ok: true,
        message: resultado.torchVariant
          ? `Motor local instalado con PyTorch para ${resultado.torchVariant.label}, y comprobado: `
            + comprobacion.detail
          : "Motor local instalado en modo CPU: no se encontró una tarjeta NVIDIA compatible.",
        gpuVariant: resultado.torchVariant?.label ?? null
      };
    } catch (error) {
      /**
       * Cancelar no es fallar, y decirlo como fallo es mentirle al usuario sobre lo que acaba de
       * hacer él mismo. Lo que queda a medias se completa al reintentar: pip y el descomprimido son
       * idempotentes, así que no hay que limpiar nada.
       */
      if (controller.signal.aborted) {
        return { ok: false, message: "Instalación cancelada. Lo descargado se conserva y se retoma al reintentar.", gpuVariant: null };
      }
      return { ok: false, message: error instanceof Error ? error.message : String(error), gpuVariant: null };
    } finally {
      instalacionDelMotor = null;
    }
  });
  ipcMain.handle("external:open", async (_event, value: unknown) => {
    await shell.openExternal(allowedExternalUrl(value));
  });
  ipcMain.handle("job:start", async (event, value: unknown) => {
    // La guarda vive dentro de `executeDesktopJob`, que es por donde pasa también el puente NLE.
    return executeDesktopJob(value, (update) => event.sender.send("job:progress", update));
  });
  ipcMain.handle("job:cancel", (_event, jobId: unknown) => {
    if (typeof jobId !== "string") return false;
    const controller = controllers.get(jobId);
    controller?.abort(new Error("Trabajo cancelado por el usuario."));
    return Boolean(controller);
  });
  ipcMain.handle("artifact:open", async (_event, path: unknown) => {
    if (typeof path !== "string" || !approvedOutputs.has(path)) throw new Error("La ruta no pertenece a este trabajo.");
    const error = await shell.openPath(path);
    if (error) throw new Error(error);
  });
}

const bundledIndexPath = join(repositoryRoot, "apps", "ui", "dist", "index.html");

function ownInterface(url: string): boolean {
  return isOwnInterface(url, {
    developmentUrl: process.env.SINCRO_UI_URL,
    bundledIndexPath
  });
}

/**
 * Ninguna navegación sale de la interfaz propia, y ninguna ventana nueva se abre desde el renderer.
 *
 * La política y su porqué están en `window-security.ts`, que sí se puede probar. Los enlaces
 * legítimos hacia fuera ya tienen su propio camino, `external:open`, que sólo admite dominios de
 * Microsoft para el inicio de sesión de Azure.
 *
 * Se registra sobre `web-contents-created` y no dentro de `createWindow` para que cubra también
 * cualquier `webContents` que aparezca más adelante.
 */
function hardenWebContents(contents: Electron.WebContents): void {
  const block = (event: Electron.Event, url: string, what: string): void => {
    event.preventDefault();
    console.warn(`[seguridad] ${what} bloqueada hacia ${describeNavigationTarget(url)}`);
  };
  contents.on("will-navigate", (event, url) => {
    if (!ownInterface(url)) block(event, url, "Navegación");
  });
  contents.on("will-frame-navigate", (event) => {
    if (!ownInterface(event.url)) block(event, event.url, "Navegación de marco");
  });
  contents.on("will-attach-webview", (event) => {
    event.preventDefault();
    console.warn("[seguridad] Se impidió adjuntar un webview.");
  });
  contents.setWindowOpenHandler(({ url }) => {
    console.warn(`[seguridad] Ventana nueva bloqueada hacia ${describeNavigationTarget(url)}`);
    return { action: "deny" };
  });
}

app.on("web-contents-created", (_event, contents) => hardenWebContents(contents));

/**
 * Modo motor: Sincro Studio corriendo **sin ninguna ventana**, sólo para servir al plugin del NLE.
 *
 * El plugin de Resolve arranca la aplicación para poder transcribir, y hasta ahora eso abría la
 * ventana completa encima del montaje: el usuario tenía que apartarla cada vez. Con `--nle-engine`
 * se levanta lo mismo de siempre —puente, cola, IPC— y no se crea ninguna `BrowserWindow`.
 *
 * **Cero ventanas, garantizado**, que es lo que pidió el usuario. Electron no crea ninguna por su
 * cuenta: una ventana existe si alguien la construye, y en este modo nadie lo hace. Lo único visible
 * es el icono de la bandeja, y está porque un proceso sin ninguna forma de cerrarse a mano es peor
 * que una ventana de más.
 */
const MODO_MOTOR = process.argv.includes("--nle-engine");
let bandeja: Tray | null = null;

/**
 * Cada cuánto se mira si DaVinci Resolve sigue vivo, en el modo motor.
 *
 * El usuario lo pidió explícito: al cerrar Resolve, el motor muere. Sondear es lo único que se
 * puede hacer —no hay notificación de cierre entre procesos ajenos— y cinco segundos es barato:
 * es un listado de procesos, no trabajo real.
 */
const VIGILANCIA_DE_RESOLVE_MS = 5_000;

/** Nombres del ejecutable de Resolve por plataforma. Windows es el caso implementado y medido. */
const PROCESO_DE_RESOLVE = process.platform === "win32" ? "Resolve.exe" : "Resolve";

async function resolveSigueVivo(): Promise<boolean> {
  try {
    if (process.platform === "win32") {
      const salida = await runCommand("tasklist", ["/FI", `IMAGENAME eq ${PROCESO_DE_RESOLVE}`, "/NH"]);
      return salida.stdout.includes(PROCESO_DE_RESOLVE);
    }
    const salida = await runCommand("pgrep", ["-x", PROCESO_DE_RESOLVE]);
    return salida.stdout.trim().length > 0;
  } catch {
    /**
     * Si no se puede mirar, se asume que **sigue vivo**.
     *
     * El error tiene una sola dirección segura: dar por muerto a Resolve por un fallo de `tasklist`
     * mataría el motor en mitad de una transcripción del usuario. Quedarse de más sólo cuesta un
     * proceso en la bandeja que él puede cerrar.
     */
    return true;
  }
}

/**
 * Vigila Resolve y apaga el motor cuando desaparece, **sin tirar el trabajo en curso**.
 *
 * Si hay una transcripción corriendo se espera a que termine antes de salir: el invariante 10 exige
 * conservar checkpoints válidos, y matar el proceso a mitad para cumplir «muere con Resolve» sería
 * cambiar una molestia por una pérdida de trabajo. El usuario cerró Resolve; no pidió tirar la
 * transcripción que acababa de lanzar.
 */
function vigilarResolve(): void {
  const reloj = setInterval(() => {
    void (async () => {
      if (await resolveSigueVivo()) return;
      if (controllers.size > 0) {
        console.info("[motor] Resolve se cerró, pero hay trabajo en curso: se espera a que termine.");
        return;
      }
      console.info("[motor] Resolve se cerró y no queda trabajo: el motor se apaga.");
      clearInterval(reloj);
      app.quit();
    })();
  }, VIGILANCIA_DE_RESOLVE_MS);
  reloj.unref?.();
}

/** El icono de la bandeja: lo único visible del modo motor, y la forma de cerrarlo a mano. */
function crearBandeja(): void {
  try {
    /**
     * El icono, por su nombre REAL y con la variante de Windows delante.
     *
     * La primera versión pedía `assets/icon.png`, que no existe: el archivo se llama
     * `sincro-studio-icon.png`. `new Tray` con una ruta inexistente lanza, el `catch` se lo tragaba
     * y el motor quedaba corriendo **sin ninguna forma de cerrarlo a mano** — sin ventana y sin
     * icono. Lo cazó arrancarlo de verdad, no leerlo.
     */
    const candidatos = process.platform === "win32"
      ? ["sincro-studio.ico", "sincro-studio-icon.png"]
      : ["sincro-studio-icon.png", "sincro-studio.ico"];
    const icono = candidatos
      .map((nombre) => join(app.getAppPath(), "assets", nombre))
      .find((ruta) => existsSync(ruta));
    if (!icono) throw new Error("no hay icono para la bandeja");
    bandeja = new Tray(icono);
  } catch {
    // Sin icono no se monta la bandeja, pero el motor sigue sirviendo: es un adorno útil, no una
    // pieza del funcionamiento. Y se dice, para que «no aparece el icono» no sea un misterio.
    console.warn("[motor] No se pudo crear el icono de la bandeja; el motor sigue corriendo.");
    return;
  }
  bandeja.setToolTip("Sincro Studio · motor para DaVinci Resolve");
  bandeja.setContextMenu(Menu.buildFromTemplate([
    { label: "Abrir Sincro Studio", click: () => { mostrarVentanaPrincipal(); } },
    { type: "separator" },
    { label: "Salir", click: () => { app.quit(); } }
  ]));
  bandeja.on("double-click", () => { mostrarVentanaPrincipal(); });
}

/**
 * Trae al frente la ventana principal, creándola si en este modo todavía no existe.
 *
 * Es lo que hace que «una sola instancia» sea cierto: con el motor ya corriendo, abrir la aplicación
 * completa no arranca un segundo proceso —que pelearía por el puerto del puente y por la cola— sino
 * que le enseña al usuario la ventana de este mismo.
 */
function mostrarVentanaPrincipal(): void {
  const abiertas = BrowserWindow.getAllWindows();
  if (abiertas.length === 0) {
    createWindow();
    return;
  }
  const ventana = abiertas[0]!;
  if (ventana.isMinimized()) ventana.restore();
  ventana.show();
  ventana.focus();
}

function createWindow(): void {
  const preload = fileURLToPath(new URL("./preload.cjs", import.meta.url));
  const window = new BrowserWindow({
    width: 1280,
    height: 840,
    minWidth: 980,
    minHeight: 700,
    icon: join(repositoryRoot, "assets", "sincro-studio.ico"),
    backgroundColor: "#f3f0e9",
    show: false,
    title: "Sincro Studio",
    webPreferences: {
      preload,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });
  window.webContents.on("did-fail-load", (_event, code, description, url) => {
    console.error(`[renderer] No se pudo cargar ${url}: ${code} ${description}`);
  });
  window.webContents.on("render-process-gone", (_event, details) => {
    console.error(`[renderer] Proceso terminado: ${details.reason} (${details.exitCode})`);
  });
  window.on("enter-full-screen", () => window.webContents.send("window:fullscreen-changed", true));
  window.on("leave-full-screen", () => window.webContents.send("window:fullscreen-changed", false));
  const recordingOwnerId = window.webContents.id;
  window.webContents.on("destroyed", () => {
    void recordingStore.cancelOwner(recordingOwnerId);
  });
  window.webContents.once("did-finish-load", () => {
    void window.webContents.executeJavaScript("Boolean(window.sincro && document.querySelector('#root')?.childElementCount)")
      .then((ready: boolean) => console.log(`[renderer] Interfaz e IPC listos: ${ready}`))
      .catch((error: unknown) => console.error("[renderer] No se pudo verificar la interfaz:", error));
  });
  window.once("ready-to-show", () => window.show());
  const developmentUrl = process.env.SINCRO_UI_URL;
  const loading = developmentUrl
    ? window.loadURL(developmentUrl)
    : window.loadFile(bundledIndexPath);
  void loading.catch((error: unknown) => console.error("[renderer] Error de carga:", error));
}

/**
 * Una sola instancia, y la segunda enseña la ventana de la primera.
 *
 * Sin esto, con el motor corriendo el usuario abriría un SEGUNDO proceso que pelearía por el puerto
 * del puente y por la misma base de datos de la cola. Decisión confirmada por el usuario: abrir la
 * aplicación completa con el motor vivo tiene que mostrar la ventana de ese mismo motor.
 */
if (!app.requestSingleInstanceLock()) {
  /**
   * Salir en silencio es lo que escondió el fallo del BOM durante días (D-052), así que aquí queda
   * dicho: este proceso se retira porque ya hay otro sirviendo, y el que manda es aquél.
   */
  console.info("[instancia] Ya hay una Sincro Studio corriendo; este proceso se cierra y muestra la suya.");
  app.quit();
} else {
  app.on("second-instance", () => { mostrarVentanaPrincipal(); });
}

void app.whenReady().then(async () => {
  process.env.SINCRO_REPO_ROOT ??= repositoryRoot;
  protocol.handle("sincro-media", async (request) => {
    const url = new URL(request.url);
    const token = url.pathname.replace(/^\/+/u, "");
    const path = url.hostname === "preview" ? previewMedia.get(token) : null;
    if (!path || (request.method !== "GET" && request.method !== "HEAD")) {
      return new Response("Vista previa no disponible.", { status: path ? 405 : 404 });
    }
    return createPreviewMediaResponse(path, request.method, request.headers.get("range"));
  });
  const trustedRenderer = (value: string): boolean => {
    try {
      const url = new URL(value);
      return url.protocol === "file:"
        || (url.protocol === "http:" && (url.hostname === "127.0.0.1" || url.hostname === "localhost"));
    } catch {
      return false;
    }
  };
  session.defaultSession.setPermissionCheckHandler((_webContents, permission, requestingOrigin, details) => {
    return permission === "media"
      && details.mediaType === "audio"
      && trustedRenderer(details.requestingUrl ?? requestingOrigin);
  });
  session.defaultSession.setPermissionRequestHandler((_webContents, permission, callback, details) => {
    const mediaTypes = "mediaTypes" in details ? details.mediaTypes ?? [] : [];
    const origin = "securityOrigin" in details ? details.securityOrigin ?? "" : "";
    callback(
      permission === "media"
      && mediaTypes.includes("audio")
      && !mediaTypes.includes("video")
      && trustedRenderer(origin)
    );
  });
  // Los temporales que dejó una escritura de caché interrumpida por un cierre forzado. No se espera
  // ni se mira el resultado: barrer basura no puede retrasar el arranque, y no poder barrerla no
  // puede impedirlo.
  void sweepShotCacheTemporaries(app.getPath("userData")).catch(() => undefined);
  registerIpc();
  nleBridge = new NleBridge({
    discoveryPath: join(app.getPath("userData"), "nle-bridge.json"),
    startJob: executeNleJob,
    status: async () => ({
      azureReady: (await azureRuntime.status()).connected,
      busy: controllers.size > 0
    }),
    // El mismo cálculo que ve la aplicación, servido al panel del NLE para que pueda PREGUNTAR
    // antes de bajar la precisión en vez de contarlo cuando el SRT ya está entregado.
    memoryReport: async (precision) => localEngineMemoryReport(await detectComputeCapabilities(), precision)
  });
  await nleBridge.start().catch((error: unknown) => {
    console.error("[nle] No se pudo iniciar el puente local:", error);
  });
  /**
   * En modo motor no se crea ninguna ventana: sólo la bandeja y la vigilancia de Resolve.
   *
   * El puente ya está levantado unas líneas más arriba, que es lo único que el plugin necesita.
   */
  if (MODO_MOTOR) {
    crearBandeja();
    vigilarResolve();
    console.info("[motor] Sincro Studio corriendo en modo motor, sin ventana.");
  } else {
    createWindow();
  }
  // Si la aplicación se cerró de golpe mientras imprimía un informe, el HTML temporal se quedó en el
  // disco con los subtítulos del usuario dentro. Se limpia al arrancar, que es el único momento en
  // el que se sabe que no hay ninguno imprimiéndose. El error no se enseña con su ruta: lleva el
  // nombre del usuario (invariante 8).
  void rm(join(app.getPath("userData"), "qc-reports"), { recursive: true, force: true })
    .catch(() => console.warn("[qc] No se pudo limpiar la carpeta temporal de informes."));
  // Después de la ventana y sin esperarlo: la política es opcional y no puede retrasar el arranque.
  void runAutomaticRetention().catch((error: unknown) => {
    console.error("[retención] No se pudo aplicar la política automática:", error);
  });
  app.on("activate", () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});

app.on("window-all-closed", () => {
  /**
   * En modo motor, cerrar la ventana **no** apaga nada.
   *
   * El usuario puede abrir la aplicación completa desde la bandeja, mirar la cola y volver a
   * cerrarla; el motor tiene que seguir sirviéndole al plugin. Quien decide cuándo muere es Resolve
   * —o el propio usuario desde la bandeja—, no una ventana que abrió de paso.
   */
  if (MODO_MOTOR) return;
  if (process.platform !== "darwin") app.quit();
});

app.on("before-quit", () => {
  nleBridge?.disposeSync();
  remoteMedia.disposeSync();
  jobStore.close();
});
