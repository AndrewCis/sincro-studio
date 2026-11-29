import { spawn } from "node:child_process";
import { freemem } from "node:os";
import { resolve } from "node:path";
import {
  detectComputeCapabilities,
  meetsFreeMemoryRequirement,
  sampleAcceleratorDeviceMemory,
  sampleAcceleratorMemoryMiB,
  type ComputeCapabilities
} from "../../platform-core/src/index.js";
import { workerEnvironment } from "./worker-environment.js";
import {
  DEFAULT_TRANSCRIPTION_PRECISION,
  LOCAL_ENGINE_OBSERVED_RUNNING_FLOOR_MIB,
  QUANTIZED_FALLBACK_PRECISION,
  TRANSCRIPTION_MODEL_CATALOG,
  TRANSCRIPTION_PRECISION_CATALOG,
  TRANSCRIPTION_PRECISION_IDS,
  transcriptionPrecisionMeasuredPeakMiB,
  transcriptionPrecisionRequirementMiB,
  type
  ProviderProgress,
  TranscriptionPrecision,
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
  /**
   * Con cuántos bits se cargan los pesos de transcripción.
   *
   * Es parámetro del motor —invariante 14— y de él depende el umbral de memoria: no es lo mismo
   * pedir 5.900 MiB para float16 que 2.900 para nf4. Sin valor, `DEFAULT_TRANSCRIPTION_PRECISION`.
   */
  precision?: TranscriptionPrecision;
  /**
   * A qué precisión se permite bajar si el acelerador se queda sin memoria.
   *
   * `undefined` es «a ninguna», y es lo de fábrica: el motor no cambia por su cuenta los bits con
   * los que se entrega un subtítulo. Cuando se activa, es un peldaño más de la escalera de P1-02
   * —el más barato, porque libera los pesos sin tocar la geometría de los fragmentos— y queda
   * anotado en el resultado, fragmento a fragmento.
   */
  fallbackPrecision?: TranscriptionPrecision | null;
  /**
   * Desde dónde se lanzó el trabajo. Cambia el consejo, no la política.
   *
   * Pedirle a alguien que cierre DaVinci Resolve cuando acaba de lanzar la transcripción **desde**
   * DaVinci Resolve es pedirle algo imposible, y era literalmente el mensaje que veía. Sin valor se
   * asume la aplicación de escritorio.
   */
  launchedFrom?: LocalEngineLauncher;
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
   * `alignment_memory_exhausted` (faltó VRAM al alinear, con la transcripción ya guardada),
   * `host_memory_exhausted` (faltó RAM del equipo), `local_memory_gate` (no se llegó a arrancar
   * porque la memoria libre está por debajo de donde se midió que el motor funciona),
   * `unsupported_precision` y `precision_unavailable` (la precisión pedida no existe o este equipo
   * no puede cumplirla).
   *
   * En un mensaje de tipo `progress` el código no es un fallo sino un aviso que merece registro:
   * `gpu_memory_retry`, `alignment_memory_retry` y `precision_reduced` —los tres peldaños de la
   * política de memoria— más `local_memory_below_requirement`, que es el trabajo que arrancó con
   * menos memoria de la que pide su precisión y por tanto va a ir más lento.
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
 * Memoria libre del acelerador que hace falta antes de empezar **con la precisión de fábrica**.
 *
 * **Medida, no estimada.** El valor anterior era 4.800 MiB, derivado de un corte de 10 minutos cuyo
 * pico fue 4.614. Al ejecutar 189 minutos de material real el 2 de agosto de 2026, el pico llegó a
 * **5.854 MiB**: un equipo con exactamente 4.800 libres habría pasado la comprobación y muerto por
 * falta de memoria a mitad del trabajo, que es el peor resultado posible. El pico depende del
 * material —la densidad del habla cambia el tamaño de los fragmentos— así que un umbral por debajo
 * del máximo observado no protege de nada.
 *
 * Ya no es *el* umbral, sino el de float16: con una precisión cuantizada el requisito baja, y quien
 * lo resuelve es `transcriptionPrecisionRequirementMiB`. Se conserva porque es la cifra que
 * describe la ruta de fábrica y la que enseña el catálogo de modelos.
 */
export const LOCAL_ENGINE_MINIMUM_FREE_MEMORY_MIB = transcriptionPrecisionRequirementMiB("float16");

/** Desde dónde se lanzó el trabajo. Sólo cambia el consejo del mensaje, nunca la decisión. */
export type LocalEngineLauncher = "app" | "davinci-resolve" | "adobe-premiere-pro";

/**
 * Qué se sabe de la memoria libre frente a lo que pide una precisión. Son tres estados y no un
 * booleano porque las tres situaciones piden respuestas distintas:
 *
 * - `sufficient`: hay lo que se pide, o la plataforma no reporta memoria libre y no se bloquea por
 *   un dato que no existe (Apple Silicon).
 * - `below-requirement`: falta para el requisito, pero **hay evidencia medida de que funciona**.
 *   No se bloquea: se avisa y, si hay alguien delante, se le pregunta. Es exactamente el caso que
 *   el usuario tenía —2.669 MiB libres— y por el que el motor se negaba a arrancar sin motivo.
 * - `below-evidence`: por debajo del punto más bajo en el que se vio funcionar. Ahí no hay
 *   evidencia de nada y el motor sí se detiene, diciendo qué le falta y qué alternativa hay.
 */
export type LocalEngineMemoryOutcome = "sufficient" | "below-requirement" | "below-evidence";

export interface LocalEnginePrecisionMemory {
  precision: TranscriptionPrecision;
  requiredMiB: number;
  outcome: LocalEngineMemoryOutcome;
  /** Cuánto falta para el requisito. Cero cuando sobra o cuando no se puede saber. */
  missingMiB: number;
}

export interface LocalEngineMemoryReport {
  deviceName: string;
  /** `null` cuando la plataforma no lo reporta; nunca se presenta como cero. */
  freeMiB: number | null;
  /** `false` cuando la memoria libre es desconocida: entonces nada de esto es una garantía. */
  verified: boolean;
  requested: LocalEnginePrecisionMemory;
  /** Todas las precisiones del motor con su propio veredicto, en el orden del catálogo. */
  precisions: LocalEnginePrecisionMemory[];
  /**
   * La que se ofrece cuando la pedida no cabe, o `null` si no hay nada mejor que ofrecer.
   *
   * Se ofrece por pedir **menos memoria**, no por caber: en el caso real del usuario ninguna de las
   * dos llegaba al requisito y aun así la reducida es la respuesta correcta, porque en la medición
   * fue la única que no se degradó bajo presión. Decidir por él cuál usar es justo lo que no se
   * hace: esto sólo dice qué alternativa hay.
   *
   * Lo que sí se comprueba es que la alternativa **arranque**: una oferta que el propio motor va a
   * rechazar con `local_memory_gate` es peor que no ofrecer nada, porque manda al usuario a repetir
   * el camino que acaba de fallar. Con un suelo de evidencia único para las tres precisiones eso
   * pasa siempre que la pedida cae en `below-evidence`, así que ahí no hay nada que ofrecer.
   */
  offered: LocalEnginePrecisionMemory | null;
}

function precisionMemory(
  capabilities: ComputeCapabilities,
  precision: TranscriptionPrecision
): LocalEnginePrecisionMemory {
  const requiredMiB = transcriptionPrecisionRequirementMiB(precision);
  // La aritmética del veredicto es la de `platform-core` y no una copia: si el día de mañana esa
  // regla cambia —por ejemplo para tratar la memoria unificada de otra forma—, esto cambia con ella.
  const verdict = meetsFreeMemoryRequirement(capabilities, requiredMiB);
  const freeMiB = capabilities.memory.freeMiB;
  if (verdict.ok || freeMiB === null) {
    return { precision, requiredMiB, outcome: "sufficient", missingMiB: 0 };
  }
  /**
   * El suelo por debajo del cual se bloquea es **el de esta precisión**, no uno global.
   *
   * Se detectó midiendo el caso real: con 2.669 MiB libres —una RTX 3070 con Resolve abierto— nf4
   * quedaba bloqueado por pedir 2.900, cuando su pico medido es 1.888 MiB sobre un fragmento y
   * 2.328 MiB sostenidos sobre 24 minutos. Era el **mismo falso negativo** que el umbral de 5.900
   * de float16, reproducido a menor escala: un requisito extrapolado a 189 minutos usado como
   * puerta de entrada para un trabajo que cabe de sobra.
   *
   * La regla honesta separa lo que se sabe de lo que se proyecta. Por debajo del pico **medido** se
   * bloquea, porque hay evidencia de que hace falta. Entre el pico medido y el requisito
   * extrapolado se deja arrancar y se avisa, porque lo único que se sabe es que sobre material muy
   * largo *podría* no bastar, y negarle al usuario un trabajo que va a funcionar es peor que
   * advertirle. El suelo global se conserva como red para la precisión cuyo requisito **sí** está
   * medido de punta a punta.
   */
  const evidenceFloorMiB = Math.min(
    LOCAL_ENGINE_OBSERVED_RUNNING_FLOOR_MIB,
    transcriptionPrecisionMeasuredPeakMiB(precision)
  );
  return {
    precision,
    requiredMiB,
    outcome: freeMiB >= evidenceFloorMiB ? "below-requirement" : "below-evidence",
    missingMiB: verdict.missingMiB
  };
}

/** Lo que se sabe de la memoria antes de empezar. Puro: recibe el hardware ya observado. */
/**
 * Cuánto se espera a que el acelerador suelte memoria antes de rendirse, y cada cuánto se mira.
 *
 * **Son parámetros del motor, no constantes de fe** (invariante 14), y salen de una medición: el
 * plugin de Resolve renderiza el audio y arranca el motor inmediatamente después, cuando Resolve
 * todavía no ha soltado la VRAM del render. El registro del usuario tiene dos fallos así —1276 MiB
 * libres a las 09:58, 1251 a las 00:31, con un suelo de 2328— y en los dos, reintentar a mano unos
 * segundos después funcionó. Eso no es falta de memoria: es una carrera.
 */
export const LOCAL_ENGINE_MEMORY_WAIT_MS = 30_000;
export const LOCAL_ENGINE_MEMORY_POLL_MS = 2_000;

/**
 * Espera a que haya memoria suficiente para la precisión pedida, y dice qué pasó.
 *
 * Recibe con qué volver a mirar y con qué dormir, así que la carrera se prueba entera sin hardware
 * y sin gastar treinta segundos de reloj real.
 *
 * Sólo espera mientras el veredicto sea `below-evidence`, que es el único que detiene. En cuanto hay
 * evidencia de que el motor arrancaría, se sigue: entre el pico medido y el requisito extrapolado se
 * transcribe igual, y eso ya estaba decidido (D-040).
 */
export async function waitForLocalEngineMemory(options: {
  precision: TranscriptionPrecision;
  observe: () => Promise<ComputeCapabilities | null>;
  sleep: (ms: number) => Promise<void>;
  now: () => number;
  onWait?: (info: { waitedMs: number; freeMiB: number | null; requiredMiB: number; deviceName: string }) => void;
  waitMs?: number;
  pollMs?: number;
}): Promise<{ report: LocalEngineMemoryReport | null; waitedMs: number; attempts: number }> {
  const limite = options.waitMs ?? LOCAL_ENGINE_MEMORY_WAIT_MS;
  const paso = options.pollMs ?? LOCAL_ENGINE_MEMORY_POLL_MS;
  const empezo = options.now();
  let capabilities = await options.observe();
  let attempts = 1;
  let report = capabilities ? localEngineMemoryReport(capabilities, options.precision) : null;

  while (report && report.requested.outcome === "below-evidence") {
    const esperado = options.now() - empezo;
    if (esperado >= limite) break;
    options.onWait?.({
      waitedMs: esperado,
      freeMiB: report.freeMiB,
      requiredMiB: report.requested.requiredMiB,
      deviceName: report.deviceName
    });
    await options.sleep(Math.min(paso, limite - esperado));
    capabilities = await options.observe();
    attempts += 1;
    report = capabilities ? localEngineMemoryReport(capabilities, options.precision) : null;
  }
  return { report, waitedMs: options.now() - empezo, attempts };
}

export function localEngineMemoryReport(
  capabilities: ComputeCapabilities,
  precision: TranscriptionPrecision = DEFAULT_TRANSCRIPTION_PRECISION
): LocalEngineMemoryReport {
  const precisions = TRANSCRIPTION_PRECISION_IDS.map((item) => precisionMemory(capabilities, item));
  const requested = precisions.find((item) => item.precision === precision)!;
  const fallback = precisions.find((item) => item.precision === QUANTIZED_FALLBACK_PRECISION)!;
  return {
    deviceName: capabilities.deviceName,
    freeMiB: capabilities.memory.freeMiB,
    verified: capabilities.memory.freeMiB !== null,
    requested,
    precisions,
    // Tres condiciones, y la tercera es la que faltaba: que haya algo que ofrecer, que pida menos
    // memoria y que además el motor la vaya a dejar arrancar.
    offered: requested.outcome !== "sufficient"
      && fallback.requiredMiB < requested.requiredMiB
      && fallback.outcome !== "below-evidence"
      ? fallback
      : null
  };
}

/**
 * Qué paneles pueden elegir la precisión sin salir del NLE.
 *
 * No es un detalle de redacción: mandar a alguien a un desplegable que su panel no tiene es la
 * misma instrucción imposible que este trabajo vino a eliminar, sólo que en el otro plugin. Hoy el
 * único panel con el control es el de Resolve; el día que Premiere lo tenga, se cambia aquí.
 */
const LAUNCHERS_WITH_PRECISION_CONTROL: readonly LocalEngineLauncher[] = ["davinci-resolve"];

function launcherAdvice(
  launcher: LocalEngineLauncher,
  offered: LocalEnginePrecisionMemory | null,
  /** Cuando sólo se avisa, el consejo es opcional: el trabajo ya está corriendo. */
  detiene = true
): string {
  if (launcher === "app") {
    return detiene
      ? "Cierra DaVinci Resolve u otras aplicaciones que usen la GPU y vuelve a iniciar la "
        + "transcripción; el trabajo seguirá guardado en la cola."
      : "Si quieres que vaya más rápido, cierra las aplicaciones que estén usando la GPU antes de "
        + "lanzarlo; no hace falta cancelar el que ya está en marcha.";
  }
  const application = launcher === "davinci-resolve" ? "DaVinci Resolve" : "Premiere Pro";
  // Cada programa tiene sus palancas y sus nombres: «páginas» es de Resolve y en Premiere no
  // significa nada. Un consejo que nombra algo que no existe en pantalla no es un consejo.
  const savings = launcher === "davinci-resolve"
    ? "cerrar las páginas que no estés usando, bajar la resolución de reproducción o vaciar la caché"
    : "cerrar las secuencias que no estés usando, bajar la calidad de reproducción o vaciar la caché de medios";
  // La salida por la precisión sólo se nombra si existe de verdad por los dos lados: que haya una
  // alternativa que arranque (`offered`) y que este panel pueda elegirla. Si falta cualquiera de las
  // dos, el consejo se queda en lo que sí está en su mano.
  const inPanel = offered && LAUNCHERS_WITH_PRECISION_CONTROL.includes(launcher)
    ? ` o elige la precisión ${offered.precision} en el panel`
    : "";
  const fromApp = offered && !LAUNCHERS_WITH_PRECISION_CONTROL.includes(launcher)
    ? ` El panel de ${application} no puede elegir la precisión: para transcribir con la precisión `
      + `${offered.precision} hay que lanzar el trabajo desde Sincro Studio.`
    : "";
  // El mensaje anterior le pedía cerrar el programa desde el que acababa de lanzar la
  // transcripción. No es un matiz de redacción: era una instrucción imposible de cumplir, y el
  // caso de uso entero del plugin es transcribir sin salir del montaje.
  const cierre = detiene
    ? "; el trabajo seguirá guardado en la cola."
    : ", y así irá más rápido. No hace falta cancelar el que ya está en marcha.";
  return `No hace falta que cierres ${application}: es desde donde lanzaste esta transcripción. `
    + `Libera memoria dentro de ${application} —${savings}—${inPanel}${cierre}${fromApp}`;
}

/**
 * Cuánto más rápido salió el TRABAJO ENTERO, que no es lo que mide el catálogo.
 *
 * `relativeGenerationTime` cronometra `generate()` sobre un fragmento de 120 s, y ahí nf4 va 2,6
 * veces más rápida. Sobre 24 minutos de material —con la carga del modelo, el VAD y el resto de la
 * ruta por medio— la misma medición del 16 de agosto de 2026 dio 15,0 s frente a 31,0 s de float16,
 * es decir 2,07. Enseñar el 2,6 como si describiera el trabajo es darle al usuario un número que
 * describe otra cosa, y un número así es falso aunque esté bien medido.
 *
 * Sólo aparece nf4 porque sólo de nf4 se midió el trabajo completo. El sitio natural de esta cifra
 * es el catálogo de precisión, junto a las demás; vive aquí mientras el catálogo no tenga un campo
 * para el tiempo de trabajo.
 */
const MEASURED_JOB_SPEEDUP: Partial<Record<TranscriptionPrecision, number>> = { nf4: 2.07 };

/**
 * Coma decimal, que es la del idioma en el que está escrito el mensaje.
 *
 * Existe porque las cifras venían de tres sitios con tres formatos: una pasaba por un `replace`
 * puntual, otra salía cruda del catálogo y la frase acababa diciendo «2,6 veces más rápida y cambió
 * 0.34 % de las palabras». Son las cifras medidas con las que el usuario decide: no pueden bailar
 * dentro de la misma frase.
 */
function spanishDecimal(value: number, fractionDigits?: number): string {
  const text = fractionDigits === undefined ? String(value) : value.toFixed(fractionDigits);
  return text.replace(".", ",");
}

/**
 * El mensaje que lee una persona cuando la memoria no llega.
 *
 * Puro y exportado a propósito: es el texto que decide si alguien entiende qué hacer, y tenía que
 * poder probarse sin GPU. Las cifras de coste que cita son las medidas el 16 de agosto de 2026 y
 * salen del catálogo, no de aquí: si un día se vuelven a medir, el mensaje cambia solo.
 */
export function localEngineMemoryMessage(
  report: LocalEngineMemoryReport,
  launcher: LocalEngineLauncher = "app"
): string {
  const free = report.freeMiB === null ? "desconocidos" : `${Math.round(report.freeMiB)}`;
  /**
   * El encabezado cambia según se **detenga** o sólo se **avise**, y no es un matiz de estilo.
   *
   * Con `below-requirement` el trabajo arranca, así que abrirlo con «no hay suficiente memoria» y
   * cerrarlo con «el trabajo seguirá guardado en la cola» describía un bloqueo que ya no ocurre. Un
   * aviso escrito como si fuera un fallo hace que el usuario cierre programas y reintente algo que
   * estaba funcionando, y de paso le enseña a no leer los avisos.
   */
  const detiene = report.requested.outcome === "below-evidence";
  const parts = [
    detiene
      ? "No hay suficiente memoria libre en el acelerador para iniciar el motor local con la precisión "
        + `${report.requested.precision}. ${report.deviceName} tiene ${free} MiB libres y el motor `
        + `necesita al menos ${report.requested.requiredMiB} MiB (faltan aproximadamente `
        + `${report.requested.missingMiB} MiB).`
      : `Hay menos memoria libre de la que pide la precisión ${report.requested.precision}: `
        + `${report.deviceName} tiene ${free} MiB y el requisito son ${report.requested.requiredMiB} MiB. `
        + "El trabajo va a arrancar igual —por debajo del requisito, pero por encima de lo que se "
        + `midió que funciona (${transcriptionPrecisionMeasuredPeakMiB(report.requested.precision)} MiB)— `
        + "y puede ir más lento, porque el controlador irá moviendo memoria a la del equipo. Sobre "
        + "material muy largo podría llegar a faltar."
  ];
  if (report.offered) {
    const profile = TRANSCRIPTION_PRECISION_CATALOG[report.offered.precision];
    // Lo que se cronometró fue `generate()`, así que eso es lo que dice la frase. El trabajo entero
    // mejora menos, y cuando hay medición de eso se dice aparte en vez de dejar que el usuario lea
    // el número del fragmento como si fuera el de su archivo.
    const speed = profile.relativeGenerationTime < 1
      ? `generó ${spanishDecimal(1 / profile.relativeGenerationTime, 1)} veces más rápido`
      : `generó ${spanishDecimal(profile.relativeGenerationTime, 2)} veces más lento`;
    const jobSpeedup = MEASURED_JOB_SPEEDUP[report.offered.precision];
    parts.push(
      `Con la precisión ${report.offered.precision} el motor necesita ${report.offered.requiredMiB} MiB: `
      + `en la medición del 16 de agosto de 2026 ${speed} sobre un fragmento de 120 s`
      + (jobSpeedup === undefined
        ? ""
        : ` —y sobre 24 minutos de material el trabajo entero tardó ${spanishDecimal(jobSpeedup, 2)} veces menos—`)
      + ` y cambió ${spanishDecimal(profile.divergenceFromFloat16Percent ?? 0)} % de las palabras `
      + `(${profile.divergenceSampleWords} medidas) frente a la precisión máxima.`
    );
  } else if (report.requested.outcome === "below-evidence") {
    // Sin esto, quien acaba de leer que hay una precisión más pequeña se pregunta por qué no se la
    // ofrecen. La respuesta honesta es que por debajo de este suelo nadie midió ninguna de las tres.
    parts.push(
      "Bajar la precisión tampoco arrancaría: por debajo de "
      + `${Math.min(...TRANSCRIPTION_PRECISION_IDS.map(transcriptionPrecisionMeasuredPeakMiB))} MiB libres `
      + "no hay ninguna medición que respalde que el motor funcione, con ninguna de sus precisiones."
    );
  }
  parts.push(launcherAdvice(launcher, report.offered, detiene));
  return parts.join(" ");
}

/**
 * Cuánta RAM libre le queda al sistema, en MiB. Inyectable para poder probarlo sin depender de la
 * máquina que corra la suite.
 */
export type FreeSystemMemoryReader = () => number;

/** La RAM libre del sistema en MiB. Una función para poder sustituirla en las pruebas. */
export function freeSystemMemoryMiB(): number {
  return Math.round(freemem() / (1024 * 1024));
}

export function localWorkerExitMessage(
  exitCode: number,
  stderr = "",
  freeSystemMiB: number | null = null
): string {
  const unsignedCode = exitCode >>> 0;
  const hexadecimalCode = `0x${unsignedCode.toString(16).toUpperCase().padStart(8, "0")}`;
  const detail = stderr.trim().slice(-2_000);
  if (unsignedCode === 0xC0000005) {
    /**
     * **Lo que el motor dijo antes de morirse va en el mensaje.**
     *
     * Esta rama calculaba `detail` y lo tiraba. El resultado: tres caídas seguidas en el equipo del
     * usuario —con la precisión ya en nf4, o sea con VRAM de sobra— y ni una pista de por qué. Un
     * fallo nativo no se diagnostica por su código: se diagnostica por lo último que imprimió el
     * proceso, que puede ser un error de CUDA, un modelo que no cargó o una excepción de Python.
     *
     * Se recorta al final —que es donde está la causa— y el redactado de rutas lo hace quien lo
     * escribe en el registro, igual que con cualquier otra salida de proceso.
     */
    const pistas = detail ? ` Lo último que dijo el motor: ${detail.slice(-600)}` : "";
    /**
     * **Si murió cargando los pesos, el consejo de la GPU es el consejo equivocado.**
     *
     * Diagnosticado el 19 de agosto de 2026 reproduciéndolo fuera de Resolve. El registro de
     * eventos de Windows dio las tres caídas idénticas: módulo `torch_cpu.dll`, **mismo
     * desplazamiento**, y la traza de Python apuntando a `torch/storage.py:__getitem__` dentro de
     * `_materialize_copy`: leyendo el archivo de pesos **mapeado en memoria**.
     *
     * El archivo está entero —2152 tensores, tamaño exacto, se lee de punta a punta sin error de
     * E/S— y el modelo carga sin despeinarse en float16 y en nf4 cuando el archivo ya está en la
     * caché del sistema. O sea: no es la tarjeta, no es la precisión y no es el archivo. Es que
     * mapear y leer 3,9 GB necesita RAM del sistema, y cuando no la hay el fallo de página no se
     * puede servir. Mandar al usuario a cerrar cosas de la GPU es mandarlo al sitio equivocado.
     */
    if (/Loading weights/iu.test(detail)) {
      /**
       * **Qué se sabe de esta caída, y qué NO.** Corregido el 19 de agosto de 2026 con el dato del
       * usuario en la mano: la primera versión de este mensaje culpaba a la RAM, y su captura
       * mostró **9995 MiB libres** al morir. Con diez gigas libres no falta memoria.
       *
       * Lo que sí está medido: el motor muere leyendo el archivo de pesos mapeado en memoria
       * (`torch/storage.py:__getitem__`, siempre el mismo desplazamiento de `torch_cpu.dll`); el
       * archivo está entero y se lee de punta a punta sin error; el modelo carga en float16 y en nf4
       * cuando entra; y **es intermitente**. En ese equipo, además, el registro de Windows lleva 36
       * reinicios del controlador SATA en una semana (storahci, evento 129), que es exactamente lo
       * que tumba una lectura en vuelo.
       *
       * Así que el mensaje dice lo que se sabe —la lectura de los pesos falló— y lo que hay que
       * hacer —reintentar, que suele entrar—, sin señalar a un culpable que puede no serlo.
       */
      const memoria = freeSystemMiB === null
        ? ""
        : ` Al morir quedaban ${Math.round(freeSystemMiB)} MiB de RAM libres`
          + `${freeSystemMiB > 4_096 ? ", así que no fue falta de memoria" : ", y eso es poco: cierra lo que ocupe RAM"}.`;
      return [
        "El motor local se cerró LEYENDO los pesos del modelo (0xC0000005).",
        "No es la tarjeta gráfica ni la precisión elegida: los 3,9 GB de pesos se leen mapeados en",
        "memoria, y esa lectura falló. Suele entrar al segundo intento, así que vuelve a darle.",
        "Si se repite a menudo, mira el estado del disco donde vive la caché de modelos: una lectura",
        "que se corta a mitad es la causa típica. El trabajo permanece en la cola y los bloques",
        "terminados se reutilizarán."
      ].join(" ") + memoria + pistas;
    }
    return [
      "El motor local se cerró por un fallo nativo de memoria (0xC0000005).",
      "Cierra aplicaciones que estén usando la GPU —por ejemplo DaVinci Resolve— y vuelve a intentarlo.",
      "El trabajo permanece en la cola y los bloques terminados se reutilizarán."
    ].join(" ") + pistas;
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
    const precision = this.#options.precision ?? DEFAULT_TRANSCRIPTION_PRECISION;
    const launcher = this.#options.launchedFrom ?? "app";
    if (capabilities) {
      /**
       * **Antes de rendirse por memoria, se espera a que la suelten.**
       *
       * El caso que lo motiva es el plugin de Resolve: renderiza el audio y arranca el motor acto
       * seguido, con la VRAM del render todavía retenida. Rendirse en ese instante le decía al
       * usuario que no cabía un trabajo que sí cabe —lo comprobó él reintentando a mano— y encima
       * después de haberle aceptado la pregunta de bajar la precisión, que es la peor manera de
       * fallar: pedirle una decisión y estrellarse igual.
       *
       * Sólo se espera si el veredicto detiene; con memoria suficiente esto no cuesta nada.
       */
      let report = localEngineMemoryReport(capabilities, precision);
      /**
       * Sólo se espera cuando **este proveedor** es quien mide.
       *
       * Con `computeCapabilities` inyectado manda quien llama: o ya midió, o está probando con un
       * hardware fijo. Volver a sondear ahí sería ignorar lo que nos dieron y, en las pruebas,
       * esperar treinta segundos de reloj real para leer siempre el mismo número.
       */
      const medimosNosotros = this.#options.computeCapabilities === undefined;
      if (medimosNosotros && report.requested.outcome === "below-evidence") {
        const espera = await waitForLocalEngineMemory({
          precision,
          observe: () => detectComputeCapabilities(),
          sleep: (ms) => new Promise<void>((listo) => { setTimeout(listo, ms); }),
          now: () => Date.now(),
          onWait: ({ waitedMs, freeMiB, requiredMiB, deviceName }) => {
            request.onProgress?.({
              provider: "local",
              stage: "vad",
              fraction: null,
              detail: `Esperando a que se libere memoria en ${deviceName}: hay ${Math.round(freeMiB ?? 0)} MiB `
                + `y hacen falta ${requiredMiB}. Suele pasar al transcribir desde un NLE, que acaba de `
                + `renderizar. Llevamos ${Math.round(waitedMs / 1_000)} s esperando.`,
              code: "local_memory_waiting"
            });
          }
        });
        if (espera.report) report = espera.report;
        if (espera.waitedMs > 0) {
          request.onProgress?.({
            provider: "local",
            stage: "vad",
            fraction: null,
            detail: report.requested.outcome === "below-evidence"
              ? `No se liberó memoria suficiente en ${Math.round(espera.waitedMs / 1_000)} s.`
              : `Memoria liberada tras ${Math.round(espera.waitedMs / 1_000)} s; se empieza.`,
            code: "local_memory_waited"
          });
        }
      }
      // Sólo se detiene por debajo del punto donde se vio funcionar. Entre ese punto y el requisito
      // el motor arranca: está medido que arranca —float16 transcribió con 2.559 MiB libres, más
      // apretado que los 2.669 con los que a este usuario se le denegó— y bloquear ahí era un falso
      // negativo que dejaba sin motor local el caso de uso principal.
      if (report.requested.outcome === "below-evidence") {
        throw new LocalWorkerError(
          localEngineMemoryMessage(report, launcher),
          "local_memory_gate",
          { precision, freeMiB: report.freeMiB, requiredMiB: report.requested.requiredMiB }
        );
      }
      if (report.requested.outcome === "below-requirement") {
        // Con código, para que quede en el registro del trabajo: cuando alguien reporte que una
        // transcripción tardó el doble, esta línea es la que lo explica sin pedirle que la repita.
        request.onProgress?.({
          provider: "local",
          stage: "vad",
          fraction: null,
          detail: `Quedan ${Math.round(report.freeMiB ?? 0)} MiB libres en ${report.deviceName} y la `
            + `precisión ${precision} pide ${report.requested.requiredMiB} MiB. Se transcribe igualmente: `
            + "en la medición del 16 de agosto de 2026 el motor funcionó con menos memoria que ésta, "
            + "aunque más lento.",
          code: "local_memory_below_requirement"
        });
      }
    }
    const workerPath = resolve(this.#options.workerPath ?? "workers/local-asr/worker.py");
    const started = performance.now();
    const child = spawn(this.#options.pythonPath, [workerPath], {
      windowsHide: true,
      stdio: ["pipe", "pipe", "pipe"],
      // Sin red y sin credenciales: los pesos ya están en disco y verificados (D-099).
      env: workerEnvironment()
    });
    let stderr = "";
    let buffer = "";
    let finalResult: TranscriptionResult | null = null;
    let workerError: string | null = null;
    let workerErrorCode: string | null = null;
    let workerErrorMetrics: Record<string, unknown> | null = null;
    let peakObserved = 0;
    /**
     * Lo que se enseña en vivo es la memoria de la **tarjeta entera** (D-104), no la del proceso:
     * en Windows la del proceso no existe —`[N/A]`— y salía como 0 MiB con el modelo cargado.
     * El pico sigue saliendo de la muestra por proceso, que es la que lo medía.
     */
    let deviceMemory: { usedMiB: number; totalMiB: number } | null = null;
    let sampling = false;
    let samplingDevice = false;
    let ticks = 0;
    // Only backends that expose a comparable metric are sampled; elsewhere the worker's own
    // figure is the single source of truth.
    const samplingBackend = capabilities?.backend ?? "cpu";
    const timer = setInterval(() => {
      if (sampling) return;
      sampling = true;
      void sampleAcceleratorMemoryMiB(samplingBackend)
        .then((value) => {
          if (value === null) return;
          peakObserved = Math.max(peakObserved, value);
        })
        .finally(() => { sampling = false; });
      // La de la tarjeta, una vez por segundo: es para la pantalla, no para el pico.
      ticks += 1;
      if (ticks % 4 === 1 && !samplingDevice) {
        samplingDevice = true;
        void sampleAcceleratorDeviceMemory(samplingBackend)
          .then((value) => { if (value) deviceMemory = value; })
          .finally(() => { samplingDevice = false; });
      }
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
            if (deviceMemory) progress.memory = { ...deviceMemory };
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
      // La precisión sí viaja siempre, al revés que los parámetros de abajo: es lo que decide con
      // qué se entrega el subtítulo, y el `.qa.json` tiene que poder decir con cuál se pidió aunque
      // coincida con la de fábrica. Un campo ausente ahí sería un «no se sabe».
      transcription_precision: precision,
      // La bajada de precisión, en cambio, sólo se envía si alguien la autorizó: sin ella el motor
      // no cambia por su cuenta los bits con los que se entrega un trabajo.
      ...(this.#options.fallbackPrecision
        ? { transcription_fallback_precision: this.#options.fallbackPrecision }
        : {}),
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
        workerError ?? localWorkerExitMessage(exitCode, stderr, freeSystemMemoryMiB()),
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
