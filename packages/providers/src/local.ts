import { spawn } from "node:child_process";
import { resolve } from "node:path";
import {
  detectComputeCapabilities,
  huggingFaceCacheDirectory,
  meetsFreeMemoryRequirement,
  sampleAcceleratorMemoryMiB,
  type ComputeCapabilities
} from "../../platform-core/src/index.js";
import {
  TRANSCRIPTION_MODEL_CATALOG,
  type
  ProviderProgress,
  TranscriptionProvider,
  TranscriptionRequest,
  TranscriptionResult
} from "../../provider-contracts/src/index.js";

export { parseNvidiaGpuMemory } from "../../platform-core/src/index.js";

export interface LocalProviderOptions {
  pythonPath: string;
  workerPath?: string;
  vadProfile?: "conservative" | "balanced" | "strict";
  /** Model identifiers stay generic: the engine must not be renamed when a model is replaced. */
  transcriptionModel?: string;
  alignmentModel?: string;
  chunkTargetSeconds?: number;
  chunkMaximumSeconds?: number;
  /**
   * Suelo de la escalera de reducción ante falta de memoria del acelerador.
   *
   * Es parámetro del motor, no constante: por debajo de cierto tamaño el fragmento pierde el
   * contexto que el modelo necesita para puntuar, así que reducir más cambia un fallo por una
   * transcripción peor. Sin valor, decide el worker.
   */
  chunkMinimumSeconds?: number;
  /** Reducciones permitidas antes de rendirse. Acota la política para que no pueda hacer bucle. */
  oomMaxRetries?: number;
  /** Free accelerator memory the engine needs before starting. Tuned per model, not a constant. */
  minimumFreeMemoryMiB?: number;
  /** Deterministic override used by tests and by hosts that already detected the device. */
  computeCapabilities?: ComputeCapabilities | null;
}

interface WorkerEnvelope {
  type: "progress" | "result" | "error";
  stage?: string;
  fraction?: number | null;
  detail?: string;
  result?: TranscriptionResult;
  error?: string;
  /**
   * Código estable del fallo. Hoy: `gpu_memory_exhausted` (se agotó la escalera de tamaños),
   * `alignment_memory_exhausted` (faltó VRAM al alinear, con la transcripción ya guardada) y
   * `host_memory_exhausted` (faltó RAM del equipo).
   *
   * En un mensaje de tipo `progress` el código no es un fallo sino un aviso que merece registro:
   * `gpu_memory_retry` y `alignment_memory_retry`, los dos reintentos de la política de memoria.
   */
  code?: string;
  /** Métricas del fallback de memoria: qué tamaños de fragmento se probaron y cuáles fallaron. */
  metrics?: Record<string, unknown>;
}

/**
 * Fallo del worker local con el código y las métricas que lo acompañan.
 *
 * Sigue siendo un `Error` corriente para quien sólo lea el mensaje. El código existe para que la
 * aplicación pueda distinguir «se agotó la VRAM tras probar varios tamaños de fragmento» de «se
 * agotó la RAM del equipo» sin analizar texto en español: son dos consejos distintos al usuario y
 * sólo el primero tiene sentido reintentarlo reduciendo el fragmento.
 */
export class LocalWorkerError extends Error {
  readonly code: string | null;
  readonly workerMetrics: Record<string, unknown> | null;

  constructor(message: string, code: string | null = null, metrics: Record<string, unknown> | null = null) {
    super(message);
    this.name = "LocalWorkerError";
    this.code = code;
    this.workerMetrics = metrics;
  }
}

/**
 * Memoria libre del acelerador que hace falta antes de empezar.
 *
 * La cifra pertenece al modelo en uso, así que se mueve con `TRANSCRIPTION_MODEL_CATALOG`.
 *
 * **Medida, no estimada.** El valor anterior era 4.800 MiB, derivado de un corte de 10 minutos cuyo
 * pico fue 4.614. Al ejecutar 189 minutos de material real el 2 de agosto de 2026, el pico llegó a
 * **5.854 MiB**: un equipo con exactamente 4.800 libres habría pasado la comprobación y muerto por
 * falta de memoria a mitad del trabajo, que es el peor resultado posible. El pico depende del
 * material —la densidad del habla cambia el tamaño de los fragmentos— así que un umbral por debajo
 * del máximo observado no protege de nada.
 */
export const LOCAL_ENGINE_MINIMUM_FREE_MEMORY_MIB = 5_900;

export function localWorkerExitMessage(exitCode: number, stderr = ""): string {
  const unsignedCode = exitCode >>> 0;
  const hexadecimalCode = `0x${unsignedCode.toString(16).toUpperCase().padStart(8, "0")}`;
  const detail = stderr.trim().slice(-2_000);
  if (unsignedCode === 0xC0000005) {
    return [
      "El motor local se cerró por un fallo nativo de memoria (0xC0000005).",
      "Cierra aplicaciones que estén usando la GPU —por ejemplo DaVinci Resolve— y vuelve a intentarlo.",
      "El trabajo permanece en la cola y los bloques terminados se reutilizarán."
    ].join(" ");
  }
  return `El worker local terminó con código ${exitCode} (${hexadecimalCode})${detail ? `: ${detail}` : "."}`;
}

export class LocalAsrProvider implements TranscriptionProvider {
  readonly id = "local" as const;
  readonly #options: LocalProviderOptions;

  constructor(options: LocalProviderOptions) {
    if (!options.pythonPath) throw new Error("Falta la ruta de Python para el worker local.");
    this.#options = options;
  }

  async transcribe(request: TranscriptionRequest): Promise<TranscriptionResult> {
    const capabilities = this.#options.computeCapabilities === undefined
      ? await detectComputeCapabilities()
      : this.#options.computeCapabilities;
    const minimumFreeMemoryMiB = this.#options.minimumFreeMemoryMiB ?? 0;
    if (capabilities && minimumFreeMemoryMiB > 0) {
      const verdict = meetsFreeMemoryRequirement(capabilities, minimumFreeMemoryMiB);
      if (!verdict.ok) {
        const freeMiB = Math.round(capabilities.memory.freeMiB ?? 0);
        throw new Error(
          "No hay suficiente memoria libre en el acelerador para iniciar el motor local. "
          + `${capabilities.deviceName} tiene ${freeMiB} MiB libres y el motor necesita al menos `
          + `${minimumFreeMemoryMiB} MiB (faltan aproximadamente ${verdict.missingMiB} MiB). `
          + "Cierra DaVinci Resolve u otras aplicaciones que usen la GPU y vuelve a iniciar la transcripción; "
          + "el trabajo seguirá guardado en la cola."
        );
      }
    }
    const workerPath = resolve(this.#options.workerPath ?? "workers/local-asr/worker.py");
    const started = performance.now();
    const child = spawn(this.#options.pythonPath, [workerPath], {
      windowsHide: true,
      stdio: ["pipe", "pipe", "pipe"],
      env: {
        ...process.env,
        PYTHONUNBUFFERED: "1",
        PYTHONIOENCODING: "utf-8",
        PYTHONUTF8: "1",
        HF_HOME: process.env.HF_HOME ?? huggingFaceCacheDirectory()
      }
    });
    let stderr = "";
    let buffer = "";
    let finalResult: TranscriptionResult | null = null;
    let workerError: string | null = null;
    let workerErrorCode: string | null = null;
    let workerErrorMetrics: Record<string, unknown> | null = null;
    let peakObserved = 0;
    let sampling = false;
    // Only backends that expose a comparable metric are sampled; elsewhere the worker's own
    // figure is the single source of truth.
    const samplingBackend = capabilities?.backend ?? "cpu";
    const timer = setInterval(() => {
      if (sampling) return;
      sampling = true;
      void sampleAcceleratorMemoryMiB(samplingBackend)
        .then((value) => { if (value !== null) peakObserved = Math.max(peakObserved, value); })
        .finally(() => { sampling = false; });
    }, 250);

    const abort = () => child.kill();
    request.signal?.addEventListener("abort", abort, { once: true });
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk: string) => { stderr += chunk; });
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      buffer += chunk;
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? "";
      for (const line of lines) {
        if (!line.trim()) continue;
        try {
          const message = JSON.parse(line) as WorkerEnvelope;
          if (message.type === "progress") {
            const progress: ProviderProgress = {
              provider: "local",
              stage: message.stage ?? "worker",
              fraction: message.fraction ?? null
            };
            if (message.detail) progress.detail = message.detail;
            // Un aviso con código deja rastro en el registro del trabajo; el progreso a secas no.
            if (message.code) progress.code = message.code;
            request.onProgress?.(progress);
          } else if (message.type === "result" && message.result) {
            finalResult = message.result;
          } else if (message.type === "error") {
            workerError = message.error ?? "El worker local falló.";
            workerErrorCode = message.code ?? null;
            workerErrorMetrics = message.metrics ?? null;
          }
        } catch {
          stderr += `\nSalida JSONL inválida: ${line.slice(0, 300)}`;
        }
      }
    });

    child.stdin.end(`${JSON.stringify({
      type: "transcribe",
      audio_path: resolve(request.audioPath),
      output_dir: resolve(request.artifactDirectory),
      locale: request.locale,
      vad_profile: this.#options.vadProfile ?? "conservative",
      compute_backend: capabilities?.backend ?? "cpu",
      transcription_model: this.#options.transcriptionModel ?? TRANSCRIPTION_MODEL_CATALOG.local.transcription,
      alignment_model: this.#options.alignmentModel ?? TRANSCRIPTION_MODEL_CATALOG.local.alignment,
      chunk_target_seconds: this.#options.chunkTargetSeconds ?? 90,
      chunk_maximum_seconds: this.#options.chunkMaximumSeconds ?? 120,
      // Se envían sólo si el llamador los fijó: el worker conoce sus propios valores de fábrica y
      // duplicarlos aquí crearía dos fuentes de verdad para el mismo parámetro del motor.
      ...(this.#options.chunkMinimumSeconds === undefined
        ? {}
        : { chunk_minimum_seconds: this.#options.chunkMinimumSeconds }),
      ...(this.#options.oomMaxRetries === undefined
        ? {}
        : { oom_max_retries: this.#options.oomMaxRetries })
    })}\n`);

    const exitCode = await new Promise<number>((resolvePromise, reject) => {
      child.once("error", reject);
      child.once("close", (code) => resolvePromise(code ?? -1));
    }).finally(() => {
      clearInterval(timer);
      request.signal?.removeEventListener("abort", abort);
    });
    if (request.signal?.aborted) throw request.signal.reason ?? new Error("Operación cancelada.");
    if (exitCode !== 0 || workerError || !finalResult) {
      throw new LocalWorkerError(
        workerError ?? localWorkerExitMessage(exitCode, stderr),
        workerErrorCode,
        workerErrorMetrics
      );
    }
    const result = finalResult as TranscriptionResult;
    result.metrics.elapsedMs = performance.now() - started;
    result.metrics.peakVramMiB = Math.max(result.metrics.peakVramMiB ?? 0, peakObserved);
    result.metadata.externalGpuSamplerPeakMiB = peakObserved;
    return result;
  }
}
