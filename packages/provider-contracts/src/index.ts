export type ProviderId = "azure" | "local";

/** Technical identifiers shared by the runtime and the UI so displayed models cannot drift from the defaults in use. */
export const TRANSCRIPTION_MODEL_CATALOG = {
  local: {
    vad: "Silero VAD",
    transcription: "CohereLabs/cohere-transcribe-03-2026",
    alignment: "Qwen/Qwen3-ForcedAligner-0.6B-hf"
  },
  azure: {
    transcription: "Azure Speech base model",
    api: "Batch Transcription API",
    apiVersion: "2025-10-15"
  }
} as const;

/* ------------------------------------------------------------------------------------------------
 * Precisión del motor local (invariante 14: es un parámetro del motor, no una constante).
 *
 * Nada de aquí abajo nombra un modelo: describe con cuántos bits se cargan sus pesos. El catálogo
 * vive junto a `TRANSCRIPTION_MODEL_CATALOG` porque la interfaz también lo necesita —tiene que poder
 * decirle al usuario cuánto cuesta cada opción— y este módulo es puro: no importa nada de Node.
 * ---------------------------------------------------------------------------------------------- */

export type TranscriptionPrecision = "float16" | "int8" | "nf4";

/**
 * Las tres precisiones **ordenadas de más a menos fiel al texto de referencia**, que además es el
 * orden de más a menos memoria. No es una lista cualquiera: `transcriptionPrecisionFidelityRank` lee
 * de aquí la posición, así que reordenarla cambia qué checkpoints se pueden reutilizar.
 *
 * El orden sale de lo medido el 16 de agosto de 2026 sobre 1.481 palabras: float16 es la referencia
 * por convención, 8 bits no cambió ni un carácter (0,00 %) y nf4 cambió el 0,34 %. Que 8 bits saliera
 * idéntico en esa muestra no lo empata con float16: la muestra es locución limpia en dos idiomas y
 * nadie ha medido audio sucio, así que se queda por debajo.
 */
export const TRANSCRIPTION_PRECISION_IDS: readonly TranscriptionPrecision[] = ["float16", "int8", "nf4"];

/** Posición en el orden de fidelidad: 0 es la referencia y el número sube según se pierden bits. */
export function transcriptionPrecisionFidelityRank(precision: TranscriptionPrecision): number {
  return TRANSCRIPTION_PRECISION_IDS.indexOf(precision);
}

/**
 * Si un texto ya transcrito con `saved` sirve para un trabajo que pide `requested`.
 *
 * **La regla, en una frase: nunca se reutiliza texto hecho con menos bits de los que se piden; con
 * más, sí.** Reutilizar hacia abajo entrega en silencio una calidad que nadie pidió —pedir «calidad
 * máxima» sobre un trabajo reanudado devolvía un archivo con trozos de nf4— y reutilizar hacia
 * arriba no le quita nada a nadie: el que pidió nf4 recibe texto de float16, que es mejor que lo
 * que pidió, y se ahorra volver a ocupar la tarjeta.
 *
 * Es lo que hace que el peldaño de precisión de la escalera siga funcionando (invariante 10): cuando
 * el motor baja de float16 a nf4 por falta de memoria, lo ya confirmado en float16 se conserva
 * porque es MÁS fiel que lo que ese intento pide. Lo que se invalida es el caso contrario, que es el
 * que mezclaba sin decirlo.
 */
export function canReuseTranscribedPrecision(
  saved: TranscriptionPrecision,
  requested: TranscriptionPrecision
): boolean {
  return transcriptionPrecisionFidelityRank(saved) <= transcriptionPrecisionFidelityRank(requested);
}

export interface TranscriptionPrecisionProfile {
  id: TranscriptionPrecision;
  /** `false` sólo en float16, que es la referencia contra la que se compara todo lo demás. */
  quantized: boolean;
  /** Memoria libre del acelerador que el preflight pide para arrancar con esta precisión. */
  minimumFreeMemoryMiB: number;
  /** De dónde sale la cifra de arriba. `extrapolated` NO es una medición: ver las notas de cada fila. */
  requirementBasis: "measured" | "extrapolated";
  /** Pico de `max_memory_reserved` realmente observado, y sobre cuánto material. */
  measuredPeakReservedMiB: number;
  measuredOverMinutes: number;
  /** Tiempo de `generate()` sobre el mismo fragmento de 120 s, relativo a float16 (1 = float16). */
  relativeGenerationTime: number;
  /** Divergencia de palabra frente a float16 en la muestra medida, en porcentaje. Null en float16. */
  divergenceFromFloat16Percent: number | null;
  /** Palabras de la muestra sobre la que se midió la divergencia. */
  divergenceSampleWords: number;
}

/**
 * El único equipo donde se vio funcionar el motor con la tarjeta apretada, escrito con nombre y
 * apellidos porque el número que sale de aquí decide si el motor se niega a arrancar.
 *
 * Existe como registro y no como comentario suelto para que la limitación viaje con el dato: quien
 * lea `LOCAL_ENGINE_OBSERVED_RUNNING_FLOOR_MIB` en otra pantalla o en otro módulo pueda saber que es
 * **una medición de una tarjeta con un controlador**, no una propiedad del motor.
 */
export interface LocalEngineRunningFloorEvidence {
  /** Memoria libre según `nvidia-smi` en el momento en que se comprobó que sí arranca. */
  freeMiB: number;
  gpu: string;
  gpuTotalMiB: number;
  /** Sistema y modelo de controlador. Es la mitad de la explicación: ver las notas de abajo. */
  platform: string;
  driverModel: string;
  measuredOn: string;
}

/**
 * De dónde sale el suelo de evidencia, con su límite escrito al lado.
 *
 * **Medición.** 16 de agosto de 2026, RTX 3070 de 8 GiB, Windows 11, controlador WDDM, con DaVinci
 * Resolve abierto y un proceso lastre externo reteniendo 2.200 MiB. Con `nvidia-smi` informando
 * **2.559 MiB libres**, float16 cargó y transcribió devolviendo texto idéntico al de la tarjeta
 * despejada, a costa de ser 1,93 veces más lento (5,57 s frente a 2,88 s por fragmento de 120 s);
 * nf4 no sufrió penalización alguna (1,09 s) y 8 bits se quedó entre 3,94 y 4,45 s.
 *
 * **No es el punto de rotura: es el punto más bajo medido.** Nadie bajó de ahí buscando dónde falla,
 * así que por debajo no hay evidencia de nada, y es exactamente ahí donde el motor se niega a
 * empezar. Entre esta cifra y `minimumFreeMemoryMiB` hay evidencia de que sí funciona —más lento—,
 * así que ahí el motor **no bloquea**: pregunta o avisa, según haya alguien a quien preguntar.
 *
 * **Su límite, que es grande: WDDM.** Lo que permitió que float16 sobreviviera con 2.559 MiB libres
 * es que el controlador de Windows va expulsando memoria de la tarjeta a la RAM del equipo cuando
 * hace falta; el precio de esa expulsión es justo el 1,93× de tiempo que se midió. Un controlador que
 * no expulse —Linux, o TCC en las tarjetas profesionales— no da esa red, y ahí 2.559 MiB libres no
 * significan lo mismo. Tampoco hay motivo para creer que el número se traslade a una tarjeta con
 * menos memoria total o con otra generación de asignador.
 *
 * **Qué pasa si el número no vale en otro equipo.** El error deja de ser el falso negativo que se
 * vino a corregir y pasa a ser un falso positivo: el trabajo arranca y muere a mitad. Lo que lo
 * acota es que el motor no se queda ahí —la escalera de memoria baja la precisión y después el
 * tamaño de fragmento— y que lo ya transcrito se conserva (invariante 10).
 *
 * **Debería ser un parámetro del motor (invariante 14), no una constante.** Quien lo convierte en
 * una decisión es `precisionMemory` en `packages/providers/src/local.ts` —el resto de usos sólo lo
 * enseñan—, y ahí lo lee de aquí directamente: el cambio es que `localEngineMemoryReport` acepte un
 * suelo del llamador con éste como valor por defecto, igual que el worker recibe el suelo de
 * fragmento y los reintentos en la solicitud. No se añade el resolutor en este archivo mientras no
 * haya quien lo llame: exportar API que nadie usa es repetir lo que acaba de pasar con
 * `LOCAL_ENGINE_MINIMUM_FREE_MEMORY_MIB`, que quedó exportado sin consumidores.
 */
export const LOCAL_ENGINE_RUNNING_FLOOR_EVIDENCE: LocalEngineRunningFloorEvidence = {
  freeMiB: 2_559,
  gpu: "NVIDIA GeForce RTX 3070",
  gpuTotalMiB: 8_192,
  platform: "win32",
  driverModel: "WDDM",
  measuredOn: "2026-08-16"
};

/**
 * Memoria libre por debajo de la cual el motor local **se vio funcionar** con cualquiera de las tres
 * precisiones. Sale de `LOCAL_ENGINE_RUNNING_FLOOR_EVIDENCE`, donde está escrito de qué equipo es y
 * hasta dónde vale; leer eso antes de mover el número no es opcional.
 *
 * Existe porque el bloqueo anterior era un falso negativo demostrado: el usuario fue rechazado con
 * 2.669 MiB libres, es decir, con MÁS memoria de la que bastó en la medición.
 */
export const LOCAL_ENGINE_OBSERVED_RUNNING_FLOOR_MIB = LOCAL_ENGINE_RUNNING_FLOOR_EVIDENCE.freeMiB;

/**
 * Suelo que impone el alineador, que **no** se cuantiza.
 *
 * La precisión de este catálogo describe sólo la transcripción; el alineador sigue cargándose en
 * float16 y nadie lo ha medido cuantizado. Como la invariante 3 impide tener los dos modelos
 * cargados a la vez, el requisito real del trabajo es el mayor de los dos, y con una precisión
 * cuantizada el alineador puede pasar a ser el que más pide. Tiene que coincidir con la fila
 * `alignment-qwen` de `MODEL_CATALOG`, y hay una prueba que lo ata.
 */
export const LOCAL_ENGINE_ALIGNMENT_MINIMUM_FREE_MEMORY_MIB = 2_000;

/**
 * Lo que cuesta cada precisión, con su método al lado.
 *
 * **Todas las cifras de `measuredPeakReservedMiB`, `relativeGenerationTime` y
 * `divergenceFromFloat16Percent` están medidas el 16 de agosto de 2026** en la RTX 3070 de 8 GiB de
 * este equipo, con DaVinci Resolve abierto todo el rato, un proceso por variante, la primera carga
 * descartada y mediana de tres repeticiones. La divergencia es distancia de edición de Levenshtein
 * por palabra contra la salida de float16 sobre 1.481 palabras en dos idiomas (dos clips reales del
 * usuario en español de Ecuador y tres fragmentos de 120 s de una charla en inglés), con float16
 * comprobado reproducible carácter a carácter entre procesos.
 *
 * **Divergencia no es WER.** No hay transcripción humana de referencia en este repositorio, así que
 * nadie ha medido cuánto se equivoca ninguna de las tres: sólo cuánto cambia el texto respecto a
 * float16. Si float16 se equivoca y la cuantizada acierta, aquí cuenta como divergencia igual. Y la
 * muestra es locución limpia de estudio: no se ha medido audio ruidoso, acentos marcados, voces
 * solapadas ni música de fondo, que es justo donde cabe esperar que la cuantización se note más.
 */
export const TRANSCRIPTION_PRECISION_CATALOG: Record<TranscriptionPrecision, TranscriptionPrecisionProfile> = {
  /**
   * La referencia. Su requisito es el único **medido sobre un trabajo largo**: 5.854 MiB de pico
   * reservado sobre 189 minutos de material el 2 de agosto de 2026. La medición del 16 de agosto,
   * mucho más corta, dio 4.400 MiB sobre un fragmento de 120 s y 4.840 MiB estabilizados sobre 24
   * minutos; no refuta la cifra larga porque no llegó a esa duración, y por eso el umbral se queda
   * donde estaba.
   */
  float16: {
    id: "float16",
    quantized: false,
    minimumFreeMemoryMiB: 5_900,
    requirementBasis: "measured",
    measuredPeakReservedMiB: 5_854,
    measuredOverMinutes: 189,
    relativeGenerationTime: 1,
    divergenceFromFloat16Percent: null,
    divergenceSampleWords: 1_481
  },
  /**
   * LLM.int8 de bitsandbytes. **No cambió ni un carácter** en las 1.481 palabras de la muestra, ni
   * la puntuación ni las mayúsculas, y es la única de las tres de la que puede decirse eso. A cambio
   * es la más lenta: 3,80 s frente a 2,88 s de float16 sobre el mismo fragmento de 120 s.
   *
   * **El umbral está extrapolado, no medido.** Lo único medido es 2.758 MiB reservados sobre un
   * fragmento de 120 s. Se le aplican dos factores tomados de float16, que es de quien hay dos
   * puntos: 4.840/4.400 = 1,10 por pasar de un fragmento a 24 minutos, y 5.854/4.840 = 1,21 por
   * pasar de 24 minutos a 189. Sale 3.671 MiB y se redondea hacia arriba. Nadie ha corrido 8 bits
   * durante horas.
   */
  int8: {
    id: "int8",
    quantized: true,
    minimumFreeMemoryMiB: 3_700,
    requirementBasis: "extrapolated",
    measuredPeakReservedMiB: 2_758,
    measuredOverMinutes: 2,
    relativeGenerationTime: 1.32,
    divergenceFromFloat16Percent: 0,
    divergenceSampleWords: 1_481
  },
  /**
   * 4 bits nf4 con doble cuantización y cómputo en float16. Es la que hace que el trabajo quepa, y
   * llamarla «degradada» sería inexacto: además de ahorrar 2.536 MiB de pico, **generó 2,6 veces más
   * rápido** que float16 con la tarjeta despejada y 5,1 veces más rápido con la tarjeta apretada,
   * que es el escenario del plugin de Resolve. El precio es 0,34 % de palabras distintas: cinco
   * eventos en 1.481 palabras, de los cuales dos son un nombre propio que float16 también escribe
   * mal en otro clip del mismo trabajo. Cinco eventos son un intervalo de confianza ancho: la cifra
   * dice «del orden de unas pocas palabras por millar», no «0,34 exacto».
   *
   * **El umbral está extrapolado, no medido.** Medido: 2.328 MiB reservados estabilizados sobre 24
   * minutos. Se le aplica el 1,21 de float16 (5.854/4.840, de 24 a 189 minutos), salen 2.817 MiB y
   * se redondea hacia arriba. Nadie ha corrido nf4 durante horas.
   */
  nf4: {
    id: "nf4",
    quantized: true,
    minimumFreeMemoryMiB: 2_900,
    requirementBasis: "extrapolated",
    measuredPeakReservedMiB: 2_328,
    measuredOverMinutes: 24,
    relativeGenerationTime: 0.38,
    divergenceFromFloat16Percent: 0.34,
    divergenceSampleWords: 1_481
  }
};

/**
 * La precisión con la que se transcribe salvo que alguien pida otra cosa.
 *
 * float16 y no nf4, y el motivo no es la memoria: el 0,34 % de nf4 se midió sobre locución limpia en
 * dos idiomas y nadie lo ha comprobado contra el corpus real que sigue pendiente en el backlog, con
 * audio sucio. Mientras eso no exista, prometerle a un cliente que su entrega no cambia sólo se
 * puede hacer con la referencia. Cuando la memoria escasea la alternativa deja de ser float16 y pasa
 * a ser que el trabajo no corra: ahí sí se ofrece nf4, y queda escrito con qué se hizo.
 */
export const DEFAULT_TRANSCRIPTION_PRECISION: TranscriptionPrecision = "float16";

/**
 * La precisión que se ofrece cuando float16 no cabe.
 *
 * nf4 y no 8 bits. 8 bits ahorra 1.705 MiB y no cambió ni un carácter en la muestra, pero es la más
 * lenta de las tres (+32 %) y su ahorro es menor: como peldaño de emergencia, nf4 ahorra 2.536 MiB y
 * encima va más rápido. 8 bits sigue existiendo en el motor porque es la respuesta correcta a otra
 * pregunta —«esto no puede cambiar ni una coma»—, y se pide explícitamente.
 */
export const QUANTIZED_FALLBACK_PRECISION: TranscriptionPrecision = "nf4";

export function isTranscriptionPrecision(value: unknown): value is TranscriptionPrecision {
  return typeof value === "string" && TRANSCRIPTION_PRECISION_IDS.includes(value as TranscriptionPrecision);
}

/**
 * Memoria libre que hace falta para un trabajo completo con esta precisión.
 *
 * No es el número del catálogo a secas: el trabajo carga dos modelos, uno detrás de otro, y el
 * requisito es el mayor de los dos. Con float16 manda la transcripción; con nf4 la transcripción
 * baja tanto que el alineador —que no se cuantiza— puede pasar a ser el que decide.
 */
export function transcriptionPrecisionRequirementMiB(precision: TranscriptionPrecision): number {
  return Math.max(
    TRANSCRIPTION_PRECISION_CATALOG[precision].minimumFreeMemoryMiB,
    LOCAL_ENGINE_ALIGNMENT_MINIMUM_FREE_MEMORY_MIB
  );
}

/**
 * Lo que esta precisión **se vio consumir**, frente a lo que se le exige por si acaso.
 *
 * Son dos números distintos y confundirlos costó dos falsos negativos: `minimumFreeMemoryMiB` es el
 * requisito, extrapolado a material muy largo para las precisiones que no se midieron enteras, y
 * esto es el pico que de verdad se observó. Usar el requisito como puerta de entrada bloqueaba
 * trabajos que caben —float16 con 5.900 y después nf4 con 2.900— así que quien decide si se **puede
 * arrancar** mira esto, y quien decide si hay que **avisar** mira el otro.
 *
 * El alineador entra en el máximo porque corre después en la misma tarjeta: un hueco que da para
 * transcribir y no para alinear deja el trabajo a medias, que es peor que no empezarlo.
 */
export function transcriptionPrecisionMeasuredPeakMiB(precision: TranscriptionPrecision): number {
  return Math.max(
    TRANSCRIPTION_PRECISION_CATALOG[precision].measuredPeakReservedMiB,
    LOCAL_ENGINE_ALIGNMENT_MINIMUM_FREE_MEMORY_MIB
  );
}

export interface WordTiming {
  text: string;
  startMs: number;
  endMs: number;
  confidence?: number;
}

export interface TranscriptSegment {
  text: string;
  startMs: number;
  endMs: number;
  words: WordTiming[];
  confidence?: number;
}

export interface StageMetric {
  stage: string;
  elapsedMs: number;
  peakVramMiB?: number;
}

export interface VadInterval {
  startMs: number;
  endMs: number;
}

export interface ProviderMetrics {
  elapsedMs: number;
  peakVramMiB: number | null;
  estimatedCostUsd: number;
  stages: StageMetric[];
}

export interface TranscriptionResult {
  provider: ProviderId;
  language: string;
  text: string;
  words: WordTiming[];
  segments: TranscriptSegment[];
  speechIntervals?: VadInterval[];
  metrics: ProviderMetrics;
  metadata: Record<string, unknown>;
}

export interface TranscriptionRequest {
  audioPath: string;
  durationMs: number;
  locale: string;
  artifactDirectory: string;
  signal?: AbortSignal;
  onProgress?: (event: ProviderProgress) => void;
}

export interface ProviderProgress {
  provider: ProviderId;
  stage: string;
  fraction: number | null;
  detail?: string;
  /**
   * La memoria ocupada en el dispositivo entero, en MiB, y la que tiene, cuando la plataforma la
   * puede medir (D-104). No es la del motor sola —en Windows esa no se puede leer— ni la muestra
   * del pico, que sigue siendo por proceso. El total es `null` cuando la plataforma no lo da.
   */
  memory?: { usedMiB: number; totalMiB: number | null };
  /**
   * Código estable de un aviso que merece quedar registrado: los peldaños de la política de memoria
   * —`gpu_memory_retry`, `alignment_memory_retry` y `precision_reduced`—,
   * `local_memory_below_requirement`, el trabajo que arrancó con menos memoria libre de la que su
   * precisión pide y que por tanto va a tardar más, y `precision_checkpoint_discarded`, el trabajo
   * reanudado que tira fragmentos guardados porque se hicieron con menos bits de los que ahora se
   * piden y va a volver a transcribirlos.
   *
   * Existe porque el registro por trabajo tiene que distinguir un reintento de una línea de
   * progreso cualquiera, y hacerlo buscando frases dentro de `detail` sería atarse a un texto en
   * español que existe para leerse, no para analizarse: cambiar una palabra del aviso dejaría el
   * registro mudo sin que nada fallara.
   */
  code?: string;
}

export interface TranscriptionProvider {
  readonly id: ProviderId;
  transcribe(request: TranscriptionRequest): Promise<TranscriptionResult>;
}

export function normalizeWord(word: WordTiming): WordTiming {
  const text = String(word.text ?? "").trim();
  const startMs = Math.max(0, Math.round(Number(word.startMs)));
  const endMs = Math.max(startMs + 1, Math.round(Number(word.endMs)));
  const normalized: WordTiming = { text, startMs, endMs };
  if (Number.isFinite(word.confidence)) normalized.confidence = Number(word.confidence);
  return normalized;
}

function lexicalToken(text: string): string {
  return text
    .normalize("NFKC")
    .toLocaleLowerCase("es")
    .replace(/[^\p{L}\p{N}]+/gu, "");
}

/**
 * Transfers punctuation from each provider segment to its word-timed tokens.
 * Forced aligners commonly return the same lexical tokens without punctuation.
 */
export function restoreSegmentPunctuation(result: TranscriptionResult): TranscriptionResult {
  let restoredSegments = 0;
  const segments = result.segments.map((segment) => {
    const sourceTokens = segment.text.trim().split(/\s+/).filter(Boolean);
    const canRestore = sourceTokens.length === segment.words.length
      && sourceTokens.every((token, index) => lexicalToken(token) === lexicalToken(segment.words[index]?.text ?? ""));
    if (!canRestore) return segment;
    restoredSegments += 1;
    return {
      ...segment,
      words: segment.words.map((word, index) => ({ ...word, text: sourceTokens[index]! }))
    };
  });
  const segmentWords = segments.flatMap((segment) => segment.words);
  const words = segmentWords.length === result.words.length ? segmentWords : result.words;
  return {
    ...result,
    words,
    segments,
    metadata: { ...result.metadata, punctuationRestoredSegments: restoredSegments }
  };
}

export function normalizeTranscript(result: TranscriptionResult): TranscriptionResult {
  const words = result.words
    .map(normalizeWord)
    .filter((word) => word.text.length > 0)
    .sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs);
  return { ...result, text: words.map((word) => word.text).join(" "), words };
}

/**
 * Produces a readable transcript without timestamps. Provider segment text is
 * preferred because it retains punctuation that may not exist on aligned words.
 */
export function transcriptToPlainText(result: TranscriptionResult): string {
  const segmented = result.segments
    .map((segment) => segment.text.trim())
    .filter(Boolean)
    .join(" ");
  const fallback = result.text.trim() || result.words.map((word) => word.text).join(" ");
  const text = (segmented || fallback)
    .replace(/\s+/gu, " ")
    .trim();
  return text ? `${text}\n` : "";
}
