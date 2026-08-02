import { spawn } from "node:child_process";
import { resolve } from "node:path";
import { runCommand } from "../../media-core/src/index.js";
import {
  TRANSCRIPTION_MODEL_CATALOG,
  type
  ProviderProgress,
  TranscriptionProvider,
  TranscriptionRequest,
  TranscriptionResult
} from "../../provider-contracts/src/index.js";

export interface LocalProviderOptions {
  pythonPath: string;
  workerPath?: string;
  vadProfile?: "conservative" | "balanced" | "strict";
  cohereModel?: string;
  qwenModel?: string;
  chunkTargetSeconds?: number;
  chunkMaximumSeconds?: number;
  minimumFreeVramMiB?: number;
}

interface WorkerEnvelope {
  type: "progress" | "result" | "error";
  stage?: string;
  fraction?: number | null;
  detail?: string;
  result?: TranscriptionResult;
  error?: string;
}

export interface LocalGpuMemory {
  name: string;
  totalMiB: number;
  usedMiB: number;
  freeMiB: number;
}

export const DESKTOP_LOCAL_MINIMUM_FREE_VRAM_MIB = 4_800;

export function parseNvidiaGpuMemory(output: string): LocalGpuMemory | null {
  for (const line of output.split(/\r?\n/u)) {
    const fields = line.split(",").map((value) => value.trim());
    if (fields.length < 4) continue;
    const totalMiB = Number(fields.at(-3));
    const usedMiB = Number(fields.at(-2));
    const freeMiB = Number(fields.at(-1));
    if (![totalMiB, usedMiB, freeMiB].every(Number.isFinite)) continue;
    return {
      name: fields.slice(0, -3).join(","),
      totalMiB,
      usedMiB,
      freeMiB
    };
  }
  return null;
}

export async function inspectLocalGpuMemory(): Promise<LocalGpuMemory | null> {
  const result = await runCommand("nvidia-smi", [
    "--query-gpu=name,memory.total,memory.used,memory.free",
    "--format=csv,noheader,nounits"
  ]).catch(() => null);
  if (!result || result.exitCode !== 0) return null;
  return parseNvidiaGpuMemory(result.stdout);
}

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

async function sampleVram(): Promise<number | null> {
  const result = await runCommand("nvidia-smi", ["--query-compute-apps=used_memory", "--format=csv,noheader,nounits"]).catch(() => null);
  if (!result || result.exitCode !== 0) return null;
  const values = result.stdout.split(/\r?\n/).map(Number).filter(Number.isFinite);
  return values.length > 0 ? Math.max(...values) : 0;
}

export class LocalAsrProvider implements TranscriptionProvider {
  readonly id = "local" as const;
  readonly #options: LocalProviderOptions;

  constructor(options: LocalProviderOptions) {
    if (!options.pythonPath) throw new Error("Falta la ruta de Python para el worker local.");
    this.#options = options;
  }

  async transcribe(request: TranscriptionRequest): Promise<TranscriptionResult> {
    const minimumFreeVramMiB = this.#options.minimumFreeVramMiB ?? 0;
    if (minimumFreeVramMiB > 0) {
      const gpu = await inspectLocalGpuMemory();
      if (gpu && gpu.freeMiB < minimumFreeVramMiB) {
        const missingMiB = Math.ceil(minimumFreeVramMiB - gpu.freeMiB);
        throw new Error(
          `No hay suficiente VRAM libre para iniciar Cohere. `
          + `${gpu.name} tiene ${Math.round(gpu.freeMiB)} MiB libres y el motor necesita al menos `
          + `${minimumFreeVramMiB} MiB (faltan aproximadamente ${missingMiB} MiB). `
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
        HF_HOME: process.env.HF_HOME ?? resolve("workers/local-asr/.cache/huggingface")
      }
    });
    let stderr = "";
    let buffer = "";
    let finalResult: TranscriptionResult | null = null;
    let workerError: string | null = null;
    let peakObserved = 0;
    let sampling = false;
    const timer = setInterval(() => {
      if (sampling) return;
      sampling = true;
      void sampleVram().then((value) => { if (value !== null) peakObserved = Math.max(peakObserved, value); }).finally(() => { sampling = false; });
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
            request.onProgress?.(progress);
          } else if (message.type === "result" && message.result) {
            finalResult = message.result;
          } else if (message.type === "error") {
            workerError = message.error ?? "El worker local falló.";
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
      cohere_model: this.#options.cohereModel ?? TRANSCRIPTION_MODEL_CATALOG.local.transcription,
      qwen_model: this.#options.qwenModel ?? TRANSCRIPTION_MODEL_CATALOG.local.alignment,
      chunk_target_seconds: this.#options.chunkTargetSeconds ?? 90,
      chunk_maximum_seconds: this.#options.chunkMaximumSeconds ?? 120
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
      throw new Error(workerError ?? localWorkerExitMessage(exitCode, stderr));
    }
    const result = finalResult as TranscriptionResult;
    result.metrics.elapsedMs = performance.now() - started;
    result.metrics.peakVramMiB = Math.max(result.metrics.peakVramMiB ?? 0, peakObserved);
    result.metadata.externalGpuSamplerPeakMiB = peakObserved;
    return result;
  }
}
