import { spawn } from "node:child_process";
import { resolve } from "node:path";
import {
  detectComputeCapabilities,
  sampleAcceleratorDeviceMemory,
  sampleAcceleratorMemoryMiB,
  type ComputeBackend,
  type ComputeCapabilities
} from "../../platform-core/src/index.js";
import { workerEnvironment } from "./worker-environment.js";
import type {
  LocalTranslationProfile,
  TranslationLanguage
} from "../../translation-core/src/index.js";

/**
 * Los dos traductores locales de Tencent. Hy-MT3 desde D-106: en la misma prueba —139 subtítulos
 * reales, de español a inglés— traduce el sentido mejor que Hy-MT2, y su 7B no desplaza subtítulos
 * como lo hacía el 7B de Hy-MT2 cuantizado.
 */
export const HY_MT_QUALITY_MODEL = "tencent/Hy-MT3-7B";
export const HY_MT_FAST_MODEL = "tencent/Hy-MT3-1.8B";
export const M2M100_COMPATIBILITY_MODEL = "facebook/m2m100_418M";

/**
 * El formato del pedido, no la generación del modelo: `hy-mt2` es el pedido por bloques con contexto
 * que se escribió para Hy-MT2 y que Hy-MT3 entiende igual (D-106). Se queda con ese nombre porque
 * viaja al worker y entra en la clave de los checkpoints.
 */
export type LocalTranslationBackend = "hy-mt2" | "m2m100";
export type LocalTranslationQuantization = "none" | "int4";

export interface TranslationProgress {
  stage: "loading" | "translating";
  fraction: number | null;
  detail?: string;
  /**
   * A qué idioma se refiere este avance, cuando se sabe.
   *
   * Con un solo idioma sobra —de ahí que sea opcional y que un worker que no lo diga siga siendo
   * válido—, pero con varios es imprescindible: «cue 120/900» sin idioma no le dice nada a quien
   * pidió cuatro. Si el worker no lo etiqueta y el proceso sólo lleva un idioma, se rellena aquí.
   */
  targetLanguage?: TranslationLanguage;
  /**
   * La última muestra de memoria que ocupa el traductor y la que tiene el dispositivo, cuando la
   * plataforma la puede medir. Es la misma muestra que se toma para el pico.
   */
  memory?: { usedMiB: number; totalMiB: number | null };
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
  /**
   * Los idiomas a los que traducir, en el orden en que los eligió el usuario.
   *
   * Ausente significa «lo que diga `targetLanguage`», que es lo que trae cualquier llamada escrita
   * antes de que existiera la lista. Los dos campos conviven a propósito y **sólo
   * `requestedTargetLanguages` decide cuál manda**: si hubiera dos sitios decidiéndolo, un día
   * darían respuestas distintas.
   */
  targetLanguages?: TranslationLanguage[];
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

/**
 * Lo que salió —o no salió— de traducir a **un** idioma dentro de una llamada que pudo pedir varios.
 *
 * Existe para que fallar un idioma no borre los demás: el fallo vuelve aquí, atado a su idioma, en
 * vez de subir como excepción de la llamada entera.
 */
export interface LocalTranslationLanguageResult {
  targetLanguage: TranslationLanguage;
  /** La traducción de ese idioma, o `null` si ese idioma no salió. */
  result: LocalTranslationResult | null;
  /**
   * Por qué no salió, o `null` si salió.
   *
   * Es texto del worker, no un código de la aplicación: un paquete no conoce el protocolo de errores
   * de `apps/desktop`, así que aquí viajan el mensaje y el `code` tal cual llegaron y es la
   * aplicación la que decide cómo se llama eso de cara al usuario.
   */
  error: string | null;
  code: string | null;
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

/**
 * Un resultado tal como llega por el tubo: JSON sin verificar, no un `LocalTranslationResult`.
 *
 * El idioma se acepta en las dos grafías porque el worker responde en `camelCase` y pide en
 * `snake_case`; tolerar ambas cuesta un `??` y evita que una instalación con el worker de ayer y el
 * proveedor de hoy deje de entenderse justo en el campo que identifica el idioma.
 */
interface TranslationResultEnvelope extends Partial<LocalTranslationResult> {
  targetLanguage?: string;
  target_language?: string;
  error?: string;
  code?: string;
}

interface TranslationEnvelope {
  type: "progress" | "result" | "error";
  stage?: TranslationProgress["stage"];
  fraction?: number | null;
  detail?: string;
  /** En `progress` y en `error`: a qué idioma se refiere. Ausente en `error` significa «al proceso». */
  targetLanguage?: string;
  target_language?: string;
  /**
   * El resultado del worker.
   *
   * Trae **dentro** la lista por idioma en `results`, que es donde el worker la pone. Se leyó un
   * tiempo en la raíz del sobre y no coincidía nunca: con dos idiomas volvía sólo el primero, y si
   * el primero había fallado volvía con el texto de otro. Las tres pruebas dobles hablaban el
   * protocolo equivocado, así que la suite entera lo tapaba. Ver D-095.
   */
  result?: TranslationResultEnvelope & { results?: TranslationResultEnvelope[] };
  /**
   * La misma lista, en la raíz.
   *
   * Se sigue admitiendo porque no cuesta nada y porque el día que alguien mueva el sobre en el
   * worker, esto es lo que evita que vuelva a haber una versión que no se entienda con la otra.
   */
  results?: TranslationResultEnvelope[];
  error?: string;
  code?: string;
}

const HY_MT_LANGUAGES = new Set<TranslationLanguage>([
  "ar", "bn", "cs", "de", "en", "es", "fa", "fr", "gu", "he", "hi", "id",
  "it", "ja", "kk", "km", "ko", "mn", "mr", "ms", "my", "nl", "pl", "pt",
  "ru", "ta", "th", "tl", "tr", "uk", "ur", "vi", "zh"
]);

const AUTOMATIC_QUALITY_TOTAL_MIB = 7_500;
const AUTOMATIC_QUALITY_FREE_MIB = 6_000;
/**
 * Los fallos del 7B tras los que el perfil automático sigue con el 1.8B.
 *
 * `model_not_downloaded` entra con D-099. Antes no hacía falta porque el 7B que faltaba se bajaba
 * solo, a escondidas; con el worker sin red, quien tenga sólo el pequeño y una GPU grande vería el
 * automático elegir el 7B y fallar. Cuesta unos cinco segundos —el fallo llega al buscar el primer
 * archivo, antes de tocar la GPU— y deja al automático hacer lo que su nombre promete.
 */
const AUTOMATIC_RETRY_CODES = new Set(["translation_oom", "quantization_unavailable", "model_not_downloaded"]);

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

/**
 * Los idiomas que pide una solicitud, venga en singular o en plural. **Función pura y única.**
 *
 * Conserva el orden en que los eligió el usuario —si cancela a la mitad se lleva hechos los que más
 * le importaban— y quita los repetidos, porque el mismo idioma dos veces serían dos pasadas del
 * modelo sobre el mismo checkpoint y el mismo archivo de salida.
 *
 * Aquí **no** hay tope. Cuántos idiomas se admiten por trabajo es una decisión de producto y vive en
 * `apps/desktop`; un paquete no la conoce.
 */
export function requestedTargetLanguages(
  request: Pick<LocalTranslationRequest, "targetLanguage" | "targetLanguages">
): TranslationLanguage[] {
  const explicit = request.targetLanguages;
  // Una lista vacía es una decisión —«no traduzcas»— y ausente es «no me consta»; sólo lo segundo
  // cae al singular. Es el mismo criterio que `translationTargetsOf` en la aplicación, y tiene
  // que serlo: dos respuestas distintas a la misma pregunta acaban entregando cosas distintas.
  const requested = explicit ? explicit : [request.targetLanguage];
  const unique: TranslationLanguage[] = [];
  for (const language of requested) {
    if (!unique.includes(language)) unique.push(language);
  }
  return unique;
}

export function supportsHyMt(
  sourceLanguage: TranslationLanguage,
  targetLanguage: TranslationLanguage
): boolean {
  return HY_MT_LANGUAGES.has(sourceLanguage) && HY_MT_LANGUAGES.has(targetLanguage);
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
  if (profile === "compatibility" || !supportsHyMt(sourceLanguage, targetLanguage)) {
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
      model: HY_MT_FAST_MODEL,
      quantization: "none",
      profile,
      selectionReason: "fast_profile"
    };
  }
  if (profile === "quality") {
    return {
      backend: "hy-mt2",
      model: HY_MT_QUALITY_MODEL,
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
        model: HY_MT_QUALITY_MODEL,
        quantization: "int4",
        profile,
        selectionReason: "automatic_quality"
      }
    : {
        backend: "hy-mt2",
        model: HY_MT_FAST_MODEL,
        quantization: "none",
        profile,
        selectionReason: gpuMemory ? "automatic_low_memory" : "automatic_no_accelerator"
      };
}

/**
 * Qué modelos de traducción tiene que haber en disco para que una petición pueda salir (D-099).
 *
 * Existe para comprobarlo **antes de empezar**. Con el worker sin red, un modelo ausente ya no se
 * baja solo, y descubrirlo al llegar a la traducción es descubrirlo después de horas de
 * transcripción —o después de pagarle a Azure por ella—.
 *
 * Devuelve grupos de alternativas: de cada grupo basta con tener **uno**. No reimplementa la
 * elección: pregunta a `resolveLocalTranslationRuntime`, que es quien decide de verdad, y sólo
 * añade lo que hace el reintento de `#runGroup` —en automático, si toca el 7B y no está, se sigue
 * con el 1.8B—. Dos sitios que decidieran por separado qué modelo se usa acabarían contestando
 * distinto, y la guarda bloquearía un trabajo que habría salido, o dejaría pasar uno que no.
 *
 * Los grupos repetidos se quitan: diez idiomas con el mismo modelo son una sola comprobación.
 */
export function translationModelChoices(
  profile: LocalTranslationProfile,
  sourceLanguage: TranslationLanguage,
  targetLanguages: readonly TranslationLanguage[],
  gpuMemory: GpuMemoryInfo | null
): string[][] {
  const groups = new Map<string, string[]>();
  for (const target of targetLanguages) {
    const runtime = resolveLocalTranslationRuntime(profile, sourceLanguage, target, gpuMemory);
    const group = profile === "auto" && runtime.model === HY_MT_QUALITY_MODEL
      ? [HY_MT_QUALITY_MODEL, HY_MT_FAST_MODEL]
      : [runtime.model];
    groups.set(group.join("|"), group);
  }
  return [...groups.values()];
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

/** La etiqueta de idioma tal cual vino, sin juzgarla todavía: `undefined` es «no venía etiquetado». */
function rawLanguage(message: { targetLanguage?: string; target_language?: string }): string | undefined {
  return message.targetLanguage ?? message.target_language;
}

/**
 * El idioma que trae un mensaje del worker, **sólo si es uno de los que se pidieron**.
 *
 * Comparar contra lo pedido hace dos cosas de una: descarta un código inventado y confirma el tipo
 * sin ninguna aserción. Un idioma que nadie pidió no puede acabar en un archivo de salida.
 */
function taggedLanguage(
  message: { targetLanguage?: string; target_language?: string },
  requested: readonly TranslationLanguage[]
): TranslationLanguage | null {
  const raw = rawLanguage(message);
  if (raw === undefined) return null;
  for (const language of requested) {
    if (language === raw) return language;
  }
  return null;
}

/** Rellena lo que el worker no dijo con lo que se le pidió, sin inventarse traducciones. */
function resultFromEnvelope(
  envelope: TranslationResultEnvelope,
  runtime: LocalTranslationRuntime
): LocalTranslationResult | null {
  if (!Array.isArray(envelope.translations)) return null;
  const result: LocalTranslationResult = {
    translations: envelope.translations,
    elapsedMs: envelope.elapsedMs ?? 0,
    peakVramMiB: envelope.peakVramMiB ?? null,
    model: envelope.model ?? runtime.model,
    backend: envelope.backend ?? runtime.backend,
    profile: envelope.profile ?? runtime.profile,
    fallbackReason: envelope.fallbackReason ?? null,
    resumedItems: envelope.resumedItems ?? 0
  };
  if (envelope.protectedTerms !== undefined) result.protectedTerms = envelope.protectedTerms;
  if (envelope.protectedMarks !== undefined) result.protectedMarks = envelope.protectedMarks;
  if (envelope.retriedCues !== undefined) result.retriedCues = envelope.retriedCues;
  return result;
}

export class LocalTranslationProvider {
  readonly #options: LocalTranslationProviderOptions;

  constructor(options: LocalTranslationProviderOptions) {
    if (!options.pythonPath) throw new Error("Falta la ruta de Python para el traductor local.");
    this.#options = options;
  }

  /**
   * Un proceso del worker para **todos** los idiomas de este grupo, porque el modelo se carga una vez.
   *
   * Devuelve una entrada por idioma pedido, en el mismo orden. Un idioma que falló vuelve con
   * `result: null`; sólo lanza si no salió ninguno, que ya no es «falló un idioma» sino que el
   * proceso no funcionó —y eso tiene que subir para que el reintento con el modelo pequeño entre.
   */
  async #runWorker(
    request: LocalTranslationRequest,
    languages: readonly TranslationLanguage[],
    runtime: LocalTranslationRuntime,
    fallbackReason: string | null,
    backend: ComputeBackend,
    totalMiB: number | null = null
  ): Promise<LocalTranslationLanguageResult[]> {
    const workerPath = resolve(this.#options.workerPath ?? "workers/translator/worker.py");
    const started = performance.now();
    const primary = languages[0] ?? request.targetLanguage;
    const child = spawn(this.#options.pythonPath, [workerPath], {
      windowsHide: true,
      stdio: ["pipe", "pipe", "pipe"],
      // Sin red y sin credenciales (D-099): un modelo que falte ya no se baja aquí a escondidas.
      env: workerEnvironment()
    });
    let stderr = "";
    let buffer = "";
    const collected = new Map<TranslationLanguage, TranslationResultEnvelope>();
    const failures = new Map<TranslationLanguage, { error: string; code: string | null }>();
    // Un array y no un `let`: el flujo lo escribe una función de callback, y al leerlo después TypeScript
    // ya no sabe que se tocó. Con un array no hay que mentirle con una aserción.
    const runErrors: TranslationWorkerError[] = [];
    let peakObserved = 0;
    // En vivo se enseña la tarjeta entera, como en la transcripción (D-104); el pico, por proceso.
    let deviceMemory: { usedMiB: number; totalMiB: number } | null = null;
    let sampling = false;
    let samplingDevice = false;
    let ticks = 0;
    const timer = setInterval(() => {
      ticks += 1;
      if (ticks % 4 === 1 && !samplingDevice) {
        samplingDevice = true;
        void sampleAcceleratorDeviceMemory(backend)
          .then((value) => { if (value) deviceMemory = value; })
          .finally(() => { samplingDevice = false; });
      }
      if (sampling) return;
      sampling = true;
      void sampleAcceleratorMemoryMiB(backend)
        .then((value) => {
          if (value === null) return;
          peakObserved = Math.max(peakObserved, value);
        })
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
            // Sin etiqueta y con un solo idioma en el proceso no hay ambigüedad posible: se rellena.
            // Con varios sin etiquetar, o con una etiqueta que no es de los pedidos, se calla:
            // adivinar aquí sería colgarle a un idioma el avance de otro.
            const language = taggedLanguage(message, languages)
              ?? (rawLanguage(message) === undefined && languages.length === 1 ? primary : null);
            if (language) event.targetLanguage = language;
            if (deviceMemory) event.memory = { ...deviceMemory };
            request.onProgress?.(event);
          } else if (message.type === "result") {
            // Donde de verdad viaja la lista es dentro de `result`; la raíz se mira después por si
            // alguna versión la pone ahí. Antes se miraba **sólo** la raíz y por eso nunca entraba.
            const perLanguage = message.result?.results ?? message.results;
            if (Array.isArray(perLanguage)) {
              for (const entry of perLanguage) {
                const language = taggedLanguage(entry, languages);
                // Un idioma que nadie pidió se descarta: convertirlo en salida sería entregarle al
                // usuario un archivo en un idioma que no eligió.
                if (!language) continue;
                if (entry.error) {
                  failures.set(language, { error: entry.error, code: entry.code ?? null });
                  continue;
                }
                collected.set(language, entry);
              }
            } else if (message.result) {
              // La forma de siempre: un solo resultado, que es el del primer idioma pedido.
              collected.set(primary, message.result);
            }
          } else if (message.type === "error") {
            const language = taggedLanguage(message, languages);
            if (language) {
              // Un fallo con idioma es de ESE idioma: se guarda y el worker sigue con el siguiente.
              failures.set(language, {
                error: message.error ?? "El traductor local falló con este idioma.",
                code: message.code ?? null
              });
            } else {
              runErrors.push(new TranslationWorkerError(
                message.error ?? "El traductor local falló.",
                message.code ?? null
              ));
            }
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
      // El singular sigue saliendo por el tubo aunque haya lista: un worker anterior a los varios
      // idiomas hace `request["target_language"]` y sin él reventaría en vez de traducir el primero.
      target_language: primary,
      target_languages: [...languages],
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

    const runError = runErrors[0];
    const exitMessage = `El traductor local terminó con código ${exitCode}: ${stderr.trim().slice(-2_000)}`;
    const outcomes: LocalTranslationLanguageResult[] = languages.map((language) => {
      const failure = failures.get(language);
      const envelope = collected.get(language);
      const result = envelope ? resultFromEnvelope(envelope, runtime) : null;
      if (!result) {
        return {
          targetLanguage: language,
          result: null,
          // El último caso es un worker que terminó bien y sencillamente se saltó un idioma: decirlo
          // así vale más que enseñar «terminó con código 0», que suena a que todo fue bien.
          error: failure?.error
            ?? (envelope ? "El traductor local no devolvió traducciones para este idioma." : null)
            ?? runError?.message
            ?? (exitCode === 0 ? "El traductor local no devolvió este idioma." : exitMessage),
          code: failure?.code ?? runError?.code ?? null
        };
      }
      if (result.translations.length !== request.texts.length) {
        return {
          targetLanguage: language,
          result: null,
          error: "El traductor local devolvió una cantidad incorrecta de textos.",
          code: null
        };
      }
      // El reloj del proceso mide también el arranque de Python y la carga del modelo. Con un solo
      // idioma ese coste es suyo entero y se le carga, como siempre; con varios es compartido y
      // repartirlo sería inventarse números, así que cada idioma se queda con lo que midió el worker.
      if (languages.length === 1) result.elapsedMs = performance.now() - started;
      // El pico de VRAM es del proceso, no de un idioma: se le atribuye a todos porque todos lo vivieron.
      result.peakVramMiB = Math.max(result.peakVramMiB ?? 0, peakObserved);
      result.backend = runtime.backend;
      result.profile = runtime.profile;
      result.fallbackReason = fallbackReason;
      return { targetLanguage: language, result, error: null, code: null };
    });

    if (!outcomes.some((outcome) => outcome.result !== null)) {
      const first = outcomes[0];
      throw runError ?? new TranslationWorkerError(first?.error ?? exitMessage, first?.code ?? null);
    }
    /**
     * Un worker que emitió todo y luego murió con código distinto de cero.
     *
     * Antes de P1-05 esto lanzaba siempre: `exitCode !== 0` era condición de error. Al pasar a N
     * idiomas, el código de salida se quedó sólo para redactar el mensaje de los que faltaban, y
     * con todos presentes dejó de mirarse: un proceso que reventaba después de emitir pasaba por
     * éxito. Eso es tragarse un fallo.
     *
     * Sólo se lanza cuando **ningún idioma** trae ya un fallo que lo explique. Si alguno falló, ese
     * fallo es la noticia y los demás son buenos: tirarlos por el código de salida sería justo lo
     * contrario del criterio de aceptación de esta tanda.
     */
    if (exitCode !== 0 && outcomes.every((outcome) => outcome.result !== null)) {
      throw new TranslationWorkerError(exitMessage, runError?.code ?? null);
    }
    return outcomes;
  }

  /**
   * Un grupo de idiomas que comparten modelo, con el reintento automático al modelo pequeño.
   *
   * El reintento sigue siendo del grupo entero y no de un idioma: si Hy-MT3 7B no cabe en la GPU no
   * cabe para ninguno, y lo que ya estaba traducido lo recupera cada idioma de su checkpoint.
   */
  async #runGroup(
    request: LocalTranslationRequest,
    languages: readonly TranslationLanguage[],
    runtime: LocalTranslationRuntime,
    profile: LocalTranslationProfile,
    gpuMemory: GpuMemoryInfo | null,
    backend: ComputeBackend
  ): Promise<LocalTranslationLanguageResult[]> {
    try {
      return await this.#runWorker(
        request,
        languages,
        runtime,
        runtime.selectionReason === "unsupported_language"
          ? "Sincro Studio todavía no traduce este par de idiomas con Hy-MT3; se utilizó M2M100."
          : null,
        backend,
        gpuMemory?.totalMiB ?? null
      );
    } catch (error) {
      if (
        profile !== "auto"
        || runtime.model !== HY_MT_QUALITY_MODEL
        || !(error instanceof TranslationWorkerError)
        || !error.code
        || !AUTOMATIC_RETRY_CODES.has(error.code)
      ) {
        throw error;
      }
      // Dos causas, dos frases: «la GPU no pudo» ante un modelo que ni está descargado mandaría a la
      // persona a liberar memoria de una tarjeta que no tiene nada que ver.
      const missing = error.code === "model_not_downloaded";
      const notice: TranslationProgress = {
        stage: "loading",
        fraction: null,
        detail: missing
          ? "Hy-MT3 7B no está descargado en este equipo; continuando con Hy-MT3 1.8B."
          : "La GPU no pudo cargar Hy-MT3 7B; continuando con Hy-MT3 1.8B."
      };
      const only = languages.length === 1 ? languages[0] : undefined;
      if (only) notice.targetLanguage = only;
      request.onProgress?.(notice);
      const fallbackRuntime = resolveLocalTranslationRuntime(
        "fast",
        request.sourceLanguage,
        languages[0] ?? request.targetLanguage,
        gpuMemory
      );
      fallbackRuntime.profile = "auto";
      return this.#runWorker(
        request,
        languages,
        fallbackRuntime,
        missing
          ? "Hy-MT3 7B no está descargado; se utilizó Hy-MT3 1.8B."
          : "Hy-MT3 7B no pudo cargarse de forma segura; se utilizó Hy-MT3 1.8B.",
        backend,
        gpuMemory?.totalMiB ?? null
      );
    }
  }

  /**
   * Traduce a todos los idiomas pedidos y devuelve **una entrada por idioma, en el orden pedido**.
   *
   * No lanza porque un idioma falle: ése vuelve con `result: null` y su motivo. Sólo suben las
   * excepciones que no son de un idioma —una cancelación, sobre todo—, porque ahí no hay nada que
   * entregar.
   */
  async translateAll(request: LocalTranslationRequest): Promise<LocalTranslationLanguageResult[]> {
    const languages = requestedTargetLanguages(request);
    const profile = request.profile ?? "auto";
    const capabilities = this.#options.gpuMemory === undefined ? await detectComputeCapabilities() : null;
    const backend: ComputeBackend = capabilities?.backend ?? "cpu";
    const gpuMemory = this.#options.gpuMemory === undefined
      ? translationMemoryFromCapabilities(capabilities)
      : this.#options.gpuMemory;

    const outcomes = new Map<TranslationLanguage, LocalTranslationLanguageResult>();
    /**
     * Los idiomas se agrupan por modelo, no se manda uno por proceso.
     *
     * El modelo no depende del idioma de destino —M2M100 lo elige con un token y Hy-MT3 con el
     * prompt—, así que una carga sirve para todos los que compartan modelo y el worker hace el bucle
     * dentro. Grupos hay dos como mucho: el de Hy-MT3 y el de los idiomas que no se le mandan, que
     * caen a M2M100. Traducir en paralelo no se hace a propósito: un solo trabajo pesado de
     * acelerador a la vez (invariante 9).
     */
    const groups = new Map<string, { runtime: LocalTranslationRuntime; languages: TranslationLanguage[] }>();
    for (const language of languages) {
      const runtime = resolveLocalTranslationRuntime(
        profile,
        request.sourceLanguage,
        language,
        gpuMemory,
        this.#options.model
      );
      if (request.sourceLanguage === language || request.texts.length === 0) {
        const passthrough = request.sourceLanguage === language;
        outcomes.set(language, {
          targetLanguage: language,
          result: {
            translations: passthrough ? [...request.texts] : [],
            elapsedMs: 0,
            peakVramMiB: 0,
            model: runtime.model,
            backend: runtime.backend,
            profile,
            fallbackReason: null,
            resumedItems: passthrough ? request.texts.length : 0
          },
          error: null,
          code: null
        });
        continue;
      }
      const key = `${runtime.backend}|${runtime.model}|${runtime.quantization}`;
      const group = groups.get(key);
      if (group) group.languages.push(language);
      else groups.set(key, { runtime, languages: [language] });
    }

    // Idiomas ya resueltos antes de arrancar cada grupo: los que se contestaron sin worker
    // —el idioma de origen, o una petición sin texto— más los de los grupos anteriores.
    let resolvedBefore = outcomes.size;
    const totalLanguages = Math.max(1, languages.length);
    for (const group of groups.values()) {
      const groupStart = resolvedBefore;
      /**
       * La fracción del worker es global **dentro de su grupo**; aquí se lleva a la escala del
       * trabajo entero. Sin esto la barra se dividía dos veces y con cuatro idiomas se quedaba en el
       * 25 % teniéndolo todo hecho.
       *
       * Puede retroceder cuando el segundo grupo empieza, y es preferible a mentir: los idiomas se
       * agrupan por modelo, así que el orden de ejecución no es el de la lista.
       */
      const groupRequest: LocalTranslationRequest = {
        ...request,
        ...(request.onProgress ? {
          onProgress: (event: TranslationProgress) => {
            const dentro = typeof event.fraction === "number" && Number.isFinite(event.fraction)
              ? Math.max(0, Math.min(1, event.fraction))
              : null;
            request.onProgress?.({
              ...event,
              fraction: dentro === null
                ? null
                : Math.min(1, (groupStart + dentro * group.languages.length) / totalLanguages)
            });
          }
        } : {})
      };
      try {
        const results = await this.#runGroup(
          groupRequest,
          group.languages,
          group.runtime,
          profile,
          gpuMemory,
          backend
        );
        resolvedBefore = groupStart + group.languages.length;
        for (const result of results) outcomes.set(result.targetLanguage, result);
      } catch (error) {
        // Cancelar no es «falló un idioma»: el usuario paró el trabajo y eso sube tal cual.
        if (request.signal?.aborted) throw error;
        // Que un grupo no arranque no puede llevarse por delante al otro, ni a lo ya traducido: el
        // fallo se reparte entre los idiomas de ese grupo y la llamada sigue devolviendo el resto.
        const message = error instanceof Error ? error.message : String(error);
        const code = error instanceof TranslationWorkerError ? error.code : null;
        for (const language of group.languages) {
          outcomes.set(language, { targetLanguage: language, result: null, error: message, code });
        }
      }
    }

    return languages.map((language) => outcomes.get(language) ?? {
      targetLanguage: language,
      result: null,
      error: "El traductor local no devolvió este idioma.",
      code: null
    });
  }

  /**
   * Traduce a **un** idioma: el de `targetLanguage`, y lanza si no sale.
   *
   * Es la puerta de siempre y se queda tal cual porque hay código y pruebas que la usan. Ignora a
   * propósito `targetLanguages`: para varios idiomas está `translateAll`, que en vez de lanzar
   * devuelve el fallo atado a su idioma.
   */
  async translate(request: LocalTranslationRequest): Promise<LocalTranslationResult> {
    const outcomes = await this.translateAll({
      ...request,
      targetLanguages: [request.targetLanguage]
    });
    const outcome = outcomes[0];
    if (!outcome || !outcome.result) {
      throw new TranslationWorkerError(
        outcome?.error ?? "El traductor local falló.",
        outcome?.code ?? null
      );
    }
    return outcome.result;
  }
}
