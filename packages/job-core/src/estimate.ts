/**
 * Tiempo restante y ritmo de un trabajo, medidos sobre el avance que se ha visto **en esta
 * ejecución**.
 *
 * ## Por qué existe
 *
 * Hasta noviembre de 2026 la interfaz sólo sabía cuánto tiempo **había pasado**. Las propuestas de
 * diseño enseñaban «termina en 14:37» y «8,4× tiempo real» como si fueran datos del programa, y no
 * lo eran: no los calculaba nadie. Esto es lo que los convierte en datos, con sus límites escritos.
 *
 * ## Las tres decisiones que no son gratuitas
 *
 * 1. **Se mide el ritmo reciente, no el acumulado.** Un trabajo cambia de velocidad por etapas
 *    —transcribir no va al paso de alinear, y traducir va a otro—, así que el ritmo desde el
 *    principio arrastra etapas que ya acabaron. Se toma el avance de los últimos dos minutos, más o
 *    menos: con eventos espaciados se usa el último anterior a la ventana, para no quedarse sin
 *    base en mitad de una etapa larga y silenciosa.
 *
 * 2. **Un salto sin trabajo reinicia la medida.** Un trabajo reanudado recupera sus bloques de un
 *    checkpoint y su fracción salta del 5 % al 50 % en un segundo. Medido así, el ritmo sería
 *    cientos de veces el real y la pantalla prometería terminar en segundos. Quien sabe que ha
 *    habido un salto es quien recuperó el bloque, y lo dice con `restart`.
 *
 * 3. **Sin medida suficiente no hay número.** Hacen falta veinte segundos de avance observado y al
 *    menos un 1 % de progreso. Antes, `observe` devuelve `null` y la interfaz no enseña nada: un
 *    número inventado al arrancar es peor que ninguno, porque quien lo lee decide con él si se va a
 *    comer o se queda esperando.
 *
 * La velocidad es la del **trabajo entero** contra la duración del medio: «a 8,4× tiempo real»
 * quiere decir que una hora de material sale en unos siete minutos, contando todas sus etapas. No es
 * la velocidad del modelo de transcripción a solas, que es la que miden los benchmarks.
 */

/**
 * Cuándo hay que empezar a medir de nuevo, visto desde los avisos del trabajo.
 *
 * Dos casos, y el segundo salió de una prueba con el motor real el 29 de noviembre de 2026 (D-104):
 *
 * - **Bloques recuperados** (D-100): la fracción salta sin trabajo detrás.
 * - **Al entrar en la traducción.** Traducir es otro modelo con otro ritmo, y la fracción que le
 *   toca es un tramo fijo del final. Medida con el ritmo de la transcripción, la pantalla dijo
 *   «quedan 0:02», luego «0:05», «0:30»… durante los diez minutos que tardó Hy-MT2 1.8B en traducir
 *   139 cues. Reiniciando ahí, calla los primeros veinte segundos y después da el ritmo de traducir.
 *
 * Es una función aparte, y no dos líneas sueltas en `main.ts`, para poder probarla sin Electron.
 */
export class EstimateRestartPolicy {
  #recovered = 0;
  #translating = false;

  shouldRestart(progress: { stage: string; recoveredBlocks?: number }): boolean {
    const recovered = progress.recoveredBlocks ?? 0;
    const blocksJumped = recovered > this.#recovered;
    this.#recovered = Math.max(this.#recovered, recovered);
    const entersTranslation = progress.stage === "translating" && !this.#translating;
    if (progress.stage === "translating") this.#translating = true;
    return blocksJumped || entersTranslation;
  }
}

export interface ProgressEstimate {
  /** Lo que falta, redondeado al segundo. */
  remainingMs: number;
  /** Duración del medio dividida por la duración proyectada del trabajo, a una décima. */
  speedFactor: number;
}

export interface ProgressEstimatorOptions {
  /** Duración del tramo que se procesa, en milisegundos. */
  mediaDurationMs: number;
  /** Cuánto pasado se mira para medir el ritmo. Dos minutos por defecto. */
  windowMs?: number;
  /** Tiempo observado mínimo antes de dar un número. Veinte segundos por defecto. */
  minimumSpanMs?: number;
  /** Avance mínimo, en fracción del trabajo, antes de dar un número. Un 1 % por defecto. */
  minimumAdvance?: number;
}

interface Sample {
  elapsedMs: number;
  fraction: number;
}

/** Por encima de esto la estimación no sirve para decidir nada y se calla. */
const MAXIMUM_REMAINING_MS = 48 * 60 * 60 * 1_000;

export class ProgressEstimator {
  readonly #mediaDurationMs: number;
  readonly #windowMs: number;
  readonly #minimumSpanMs: number;
  readonly #minimumAdvance: number;
  #samples: Sample[] = [];

  constructor(options: ProgressEstimatorOptions) {
    this.#mediaDurationMs = Math.max(0, options.mediaDurationMs);
    this.#windowMs = options.windowMs ?? 120_000;
    this.#minimumSpanMs = options.minimumSpanMs ?? 20_000;
    this.#minimumAdvance = options.minimumAdvance ?? 0.01;
  }

  /**
   * Anota una observación y devuelve la estimación que permite, o `null` si todavía no hay medida.
   *
   * `restart` se pasa cuando el avance saltó sin trabajo detrás —un bloque recuperado de su
   * checkpoint—: a partir de ahí se mide de nuevo, desde este punto.
   */
  observe(fraction: number, elapsedMs: number, options: { restart?: boolean } = {}): ProgressEstimate | null {
    if (!Number.isFinite(fraction) || !Number.isFinite(elapsedMs)) return null;
    const sample: Sample = { elapsedMs, fraction: Math.max(0, Math.min(1, fraction)) };
    const last = this.#samples.at(-1);
    // Un avance que retrocede no es una medida monótona —un reintento con fragmentos más pequeños,
    // por ejemplo—: lo anterior deja de servir como base.
    const regressed = last !== undefined && sample.fraction < last.fraction - 0.001;
    if (options.restart === true || regressed || (last !== undefined && elapsedMs < last.elapsedMs)) {
      this.#samples = [];
    }
    this.#samples.push(sample);

    if (sample.fraction >= 1) return { remainingMs: 0, speedFactor: this.#speed(this.#rate(sample)) };

    // La base es la última observación anterior a la ventana; si no la hay, la primera. Así, con
    // eventos espaciados, la medida abarca algo más de la ventana en vez de quedarse sin base.
    const limit = elapsedMs - this.#windowMs;
    let baseIndex = 0;
    for (let index = 0; index < this.#samples.length; index += 1) {
      if (this.#samples[index]!.elapsedMs <= limit) baseIndex = index;
    }
    // Lo que queda detrás de la base ya no hará falta.
    if (baseIndex > 0) this.#samples = this.#samples.slice(baseIndex);
    const base = this.#samples[0]!;

    const span = sample.elapsedMs - base.elapsedMs;
    const advance = sample.fraction - base.fraction;
    if (span < this.#minimumSpanMs || advance < this.#minimumAdvance) return null;

    const rate = advance / span;
    const remainingMs = (1 - sample.fraction) / rate;
    if (!Number.isFinite(remainingMs) || remainingMs > MAXIMUM_REMAINING_MS) return null;
    return {
      remainingMs: Math.round(remainingMs / 1_000) * 1_000,
      speedFactor: this.#speed(rate)
    };
  }

  #rate(sample: Sample): number {
    const base = this.#samples[0]!;
    const span = sample.elapsedMs - base.elapsedMs;
    return span > 0 ? (sample.fraction - base.fraction) / span : 0;
  }

  /** Milisegundos de medio por milisegundo de trabajo, a una décima. */
  #speed(rate: number): number {
    return Math.round(this.#mediaDurationMs * rate * 10) / 10;
  }
}
