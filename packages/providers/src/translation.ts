import { spawn } from "node:child_process";
import { resolve } from "node:path";
import {
  detectComputeCapabilities,
  huggingFaceCacheDirectory,
  sampleAcceleratorMemoryMiB,
  type ComputeBackend,
  type ComputeCapabilities
} from "../../platform-core/src/index.js";
import type {
  LocalTranslationProfile,
  TranslationLanguage
} from "../../translation-core/src/index.js";

export const HY_MT2_QUALITY_MODEL = "tencent/Hy-MT2-7B";
export const HY_MT2_FAST_MODEL = "tencent/Hy-MT2-1.8B";
export const M2M100_COMPATIBILITY_MODEL = "facebook/m2m100_418M";

export type LocalTranslationBackend = "hy-mt2" | "m2m100";
export type LocalTranslationQuantization = "none" | "int4";

export interface TranslationProgress {
  stage: "loading" | "translating";
  fraction: number | null;
  detail?: string;
}

export interface GpuMemoryInfo {
  totalMiB: number;
  freeMiB: number;
}

export interface LocalTranslationRuntime {
  backend: LocalTranslationBackend;
  model: string;
  quantization: LocalTranslationQuantization;
  profile: LocalTranslationProfile;
  selectionReason: string | null;
}

export interface LocalTranslationRequest {
  texts: string[];
  sourceLanguage: TranslationLanguage;
  targetLanguage: TranslationLanguage;
  artifactDirectory: string;
  /**
   * Términos que no se traducen: nombres propios, marcas, títulos. Salen del glosario del proyecto.
   *
   * El worker los sustituye por una marca antes de traducir y los devuelve después, porque ningún
   * traductor distingue un nombre propio de una palabra común. Ver D-087.
   */
  protectedTerms?: string[];
  profile?: LocalTranslationProfile;
  signal?: AbortSignal;
  onProgress?: (event: TranslationProgress) => void;
}

export interface LocalTranslationResult {
  translations: string[];
  elapsedMs: number;
  peakVramMiB: number | null;
  model: string;
  backend: LocalTranslationBackend;
  profile: LocalTranslationProfile;
  fallbackReason: string | null;
  resumedItems: number;
  /** Cuántos términos se mandaron proteger. */
  protectedTerms?: number;
  /** Cuántas marcas se pusieron en total. Cero con un glosario vacío. */
  protectedMarks?: number;
  /**
   * Cuántos cues hubo que traducir otra vez sin marcas porque el modelo perdió alguna.
   *
   * Es la medida de lo bien que está funcionando la protección, y por eso sube hasta la interfaz en
   * vez de quedarse en el worker: un número alto significa que ese par de idiomas o ese modelo no
   * respeta las marcas, y el usuario tiene derecho a saber que sus términos no se protegieron.
   */
  retriedCues?: number;
}

export interface LocalTranslationProviderOptions {
  pythonPath: string;
  workerPath?: string;
  /** Explicit model override, primarily for diagnostics and controlled tests. */
  model?: string;
  batchSize?: number;
  contextCueCount?: number;
  maxContextCharacters?: number;
  /** Deterministic override used by tests and hardware-specific launchers. */
  gpuMemory?: GpuMemoryInfo | null;
}

interface TranslationEnvelope {
  type: "progress" | "result" | "error";
  stage?: TranslationProgress["stage"];
  fraction?: number | null;
  detail?: string;
  result?: LocalTranslationResult;
  error?: string;
  code?: string;
}

const HY_MT2_LANGUAGES = new Set<TranslationLanguage>([
  "ar", "bn", "cs", "de", "en", "es", "fa", "fr", "gu", "he", "hi", "id",
  "it", "ja", "kk", "km", "ko", "mn", "mr", "ms", "my", "nl", "pl", "pt",
  "ru", "ta", "th", "tl", "tr", "uk", "ur", "vi", "zh"
]);

const AUTOMATIC_QUALITY_TOTAL_MIB = 7_500;
const AUTOMATIC_QUALITY_FREE_MIB = 6_000;
const AUTOMATIC_RETRY_CODES = new Set(["translation_oom", "quantization_unavailable"]);

class TranslationWorkerError extends Error {
  readonly code: string | null;

  constructor(message: string, code: string | null = null) {
    super(message);
    this.name = "TranslationWorkerError";
    this.code = code;
  }
}

function backendForModel(model: string): LocalTranslationBackend {
  return model.toLocaleLowerCase("en-US").includes("m2m100") ? "m2m100" : "hy-mt2";
}

export function supportsHyMt2(
  sourceLanguage: TranslationLanguage,
  targetLanguage: TranslationLanguage
): boolean {
  return HY_MT2_LANGUAGES.has(sourceLanguage) && HY_MT2_LANGUAGES.has(targetLanguage);
}

export function resolveLocalTranslationRuntime(
  profile: LocalTranslationProfile,
  sourceLanguage: TranslationLanguage,
  targetLanguage: TranslationLanguage,
  gpuMemory: GpuMemoryInfo | null,
  modelOverride?: string
): LocalTranslationRuntime {
  if (modelOverride) {
    const backend = backendForModel(modelOverride);
    return {
      backend,
      model: modelOverride,
      quantization: backend === "hy-mt2" && modelOverride.includes("7B") ? "int4" : "none",
      profile,
      selectionReason: "model_override"
    };
  }
  if (profile === "compatibility" || !supportsHyMt2(sourceLanguage, targetLanguage)) {
    return {
      backend: "m2m100",
      model: M2M100_COMPATIBILITY_MODEL,
      quantization: "none",
      profile,
      selectionReason: profile === "compatibility" ? "compatibility_profile" : "unsupported_language"
    };
  }
  if (profile === "fast") {
    return {
      backend: "hy-mt2",
      model: HY_MT2_FAST_MODEL,
      quantization: "none",
      profile,
      selectionReason: "fast_profile"
    };
  }
  if (profile === "quality") {
    return {
      backend: "hy-mt2",
      model: HY_MT2_QUALITY_MODEL,
      quantization: "int4",
      profile,
      selectionReason: "quality_profile"
    };
  }
  const qualityFits = gpuMemory !== null
    && gpuMemory.totalMiB >= AUTOMATIC_QUALITY_TOTAL_MIB
    && gpuMemory.freeMiB >= AUTOMATIC_QUALITY_FREE_MIB;
  return qualityFits
    ? {
        backend: "hy-mt2",
        model: HY_MT2_QUALITY_MODEL,
        quantization: "int4",
        profile,
        selectionReason: "automatic_quality"
      }
    : {
        backend: "hy-mt2",
        model: HY_MT2_FAST_MODEL,
        quantization: "none",
        profile,
        selectionReason: gpuMemory ? "automatic_low_memory" : "automatic_no_accelerator"
      };
}

/**
 * Model selection needs both figures. A backend that cannot report them yields null, which the
 * selector reads as "no measured headroom" and answers with the smaller model.
 */
export function translationMemoryFromCapabilities(
  capabilities: ComputeCapabilities | null
): GpuMemoryInfo | null {
  if (!capabilities) return null;
  const { totalMiB, freeMiB } = capabilities.memory;
  if (totalMiB === null || freeMiB === null) return null;
  return { totalMiB, freeMiB };
}

export class LocalTranslationProvider {
  readonly #options: LocalTranslationProviderOptions;

  constructor(options: LocalTranslationProviderOptions) {
    if (!options.pythonPath) throw new Error("Falta la ruta de Python para el traductor local.");
    this.#options = options;
  }

  async #runWorker(
    request: LocalTranslationRequest,
    runtime: LocalTranslationRuntime,
    fallbackReason: string | null,
    backend: ComputeBackend
  ): Promise<LocalTranslationResult> {
    const workerPath = resolve(this.#options.workerPath ?? "workers/translator/worker.py");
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
    let finalResult: LocalTranslationResult | null = null;
    let workerError: TranslationWorkerError | null = null;
    let peakObserved = 0;
    let sampling = false;
    const timer = setInterval(() => {
      if (sampling) return;
      sampling = true;
      void sampleAcceleratorMemoryMiB(backend)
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
      const lines = buffer.split(/\r?\n/u);
      buffer = lines.pop() ?? "";
      for (const line of lines) {
        if (!line.trim()) continue;
        try {
          const message = JSON.parse(line) as TranslationEnvelope;
          if (message.type === "progress" && message.stage) {
            const event: TranslationProgress = {
              stage: message.stage,
              fraction: message.fraction ?? null
            };
            if (message.detail) event.detail = message.detail;
            request.onProgress?.(event);
          } else if (message.type === "result" && message.result) {
            finalResult = message.result;
          } else if (message.type === "error") {
            workerError = new TranslationWorkerError(
              message.error ?? "El traductor local falló.",
              message.code ?? null
            );
          }
        } catch {
          stderr += `\nSalida JSONL inválida: ${line.slice(0, 300)}`;
        }
      }
    });

    child.stdin.end(`${JSON.stringify({
      type: "translate",
      texts: request.texts,
      protected_terms: request.protectedTerms ?? [],
      source_language: request.sourceLanguage,
      target_language: request.targetLanguage,
      output_dir: resolve(request.artifactDirectory),
      model: runtime.model,
      backend: runtime.backend,
      compute_backend: backend,
      quantization: runtime.quantization,
      profile: runtime.profile,
      batch_size: this.#options.batchSize ?? 4,
      context_cue_count: this.#options.contextCueCount ?? 8,
      max_context_characters: this.#options.maxContextCharacters ?? 6_000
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
      throw workerError ?? new TranslationWorkerError(
        `El traductor local terminó con código ${exitCode}: ${stderr.trim().slice(-2_000)}`
      );
    }
    const result = finalResult as LocalTranslationResult;
    if (result.translations.length !== request.texts.length) {
      throw new Error("El traductor local devolvió una cantidad incorrecta de textos.");
    }
    result.elapsedMs = performance.now() - started;
    result.peakVramMiB = Math.max(result.peakVramMiB ?? 0, peakObserved);
    result.backend = runtime.backend;
    result.profile = runtime.profile;
    result.fallbackReason = fallbackReason;
    return result;
  }

  async translate(request: LocalTranslationRequest): Promise<LocalTranslationResult> {
    const profile = request.profile ?? "auto";
    const capabilities = this.#options.gpuMemory === undefined ? await detectComputeCapabilities() : null;
    const backend: ComputeBackend = capabilities?.backend ?? "cpu";
    const gpuMemory = this.#options.gpuMemory === undefined
      ? translationMemoryFromCapabilities(capabilities)
      : this.#options.gpuMemory;
    const runtime = resolveLocalTranslationRuntime(
      profile,
      request.sourceLanguage,
      request.targetLanguage,
      gpuMemory,
      this.#options.model
    );

    if (request.sourceLanguage === request.targetLanguage || request.texts.length === 0) {
      return {
        translations: request.sourceLanguage === request.targetLanguage ? [...request.texts] : [],
        elapsedMs: 0,
        peakVramMiB: 0,
        model: runtime.model,
        backend: runtime.backend,
        profile,
        fallbackReason: null,
        resumedItems: request.sourceLanguage === request.targetLanguage ? request.texts.length : 0
      };
    }

    try {
      return await this.#runWorker(
        request,
        runtime,
        runtime.selectionReason === "unsupported_language"
          ? "Hy-MT2 no admite este par de idiomas; se utilizó M2M100."
          : null,
        backend
      );
    } catch (error) {
      if (
        profile !== "auto"
        || runtime.model !== HY_MT2_QUALITY_MODEL
        || !(error instanceof TranslationWorkerError)
        || !error.code
        || !AUTOMATIC_RETRY_CODES.has(error.code)
      ) {
        throw error;
      }
      request.onProgress?.({
        stage: "loading",
        fraction: null,
        detail: "La GPU no pudo cargar Hy-MT2 7B; continuando con Hy-MT2 1.8B."
      });
      const fallbackRuntime = resolveLocalTranslationRuntime(
        "fast",
        request.sourceLanguage,
        request.targetLanguage,
        gpuMemory
      );
      fallbackRuntime.profile = "auto";
      return this.#runWorker(
        request,
        fallbackRuntime,
        "Hy-MT2 7B no pudo cargarse de forma segura; se utilizó Hy-MT2 1.8B.",
        backend
      );
    }
  }
}
