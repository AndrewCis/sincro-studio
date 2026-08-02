/**
 * Huella de audio robusta a compresión con pérdida.
 *
 * La primera versión comparaba energía absoluta y tasa de cruces por cero sobre las muestras
 * exactas. Medido el 2 de agosto de 2026: exacta con audio idéntico —0 ms de error— e inservible
 * con AAC de por medio, 0 de 118 cues. Un códec con pérdida altera la forma de onda, y la tasa de
 * cruces por cero vive justo en los agudos, que es lo primero que se descarta al comprimir.
 *
 * Lo que **sí** sobrevive a un códec es la distribución de energía entre bandas y cómo cambia con
 * el tiempo. De ahí el diseño: cada bit responde a una pregunta relativa —«¿esta banda subió más
 * que la de al lado respecto al fotograma anterior?»— en lugar de guardar una magnitud. Una
 * diferencia de diferencias es indiferente a que el códec suba o baje el nivel general o recorte
 * agudos por igual.
 *
 * Como consecuencia, la comparación deja de ser igualdad exacta y pasa a ser distancia de Hamming
 * con tolerancia: con 32 bits, dos fragmentos sin relación distan unos 16 bits, y el mismo audio
 * recomprimido dista bastante menos.
 */

/** FFT radix-2 in situ. `real` e `imag` deben tener longitud potencia de dos. */
export function fastFourierTransform(real: Float64Array, imag: Float64Array): void {
  const n = real.length;
  if (n <= 1) return;
  if ((n & (n - 1)) !== 0) throw new Error("La FFT necesita una longitud potencia de dos.");

  // Reordenación por inversión de bits.
  for (let i = 1, j = 0; i < n; i += 1) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [real[i], real[j]] = [real[j]!, real[i]!];
      [imag[i], imag[j]] = [imag[j]!, imag[i]!];
    }
  }

  for (let length = 2; length <= n; length <<= 1) {
    const angle = (-2 * Math.PI) / length;
    const stepReal = Math.cos(angle);
    const stepImag = Math.sin(angle);
    for (let start = 0; start < n; start += length) {
      let wReal = 1;
      let wImag = 0;
      for (let offset = 0; offset < length / 2; offset += 1) {
        const a = start + offset;
        const b = a + length / 2;
        const treal = real[b]! * wReal - imag[b]! * wImag;
        const timag = real[b]! * wImag + imag[b]! * wReal;
        real[b] = real[a]! - treal;
        imag[b] = imag[a]! - timag;
        real[a] = real[a]! + treal;
        imag[a] = imag[a]! + timag;
        const nextReal = wReal * stepReal - wImag * stepImag;
        wImag = wReal * stepImag + wImag * stepReal;
        wReal = nextReal;
      }
    }
  }
}

export interface FingerprintOptions {
  sampleRate: number;
  /** Muestras por ventana de análisis. Potencia de dos. */
  frameSize: number;
  /** Avance entre ventanas. El solapamiento hace que un corte no destruya todos los fotogramas. */
  hopSize: number;
  /** Bandas de energía. Se emiten `bands - 1` bits por fotograma. */
  bands: number;
  /** Rango útil: por debajo domina el ruido y por encima el códec descarta contenido. */
  minHz: number;
  maxHz: number;
  /**
   * Potencia media mínima del fotograma, en escala de amplitud normalizada, para que pueda anclar.
   * 1e-5 equivale a unos -50 dBFS: por debajo hay sala, no contenido.
   */
  silenceFloor: number;
  /**
   * Suelo por banda, en proporción a la energía del propio fotograma.
   *
   * Sin él, una banda vacía guarda restos numéricos —del orden de 1e-8 frente a 1e4— cuyo signo
   * cambia entre fotogramas por puro azar. Medido: un tono puro dejaba 30 de sus 33 bandas
   * generando bits aleatorios. Y no es un caso de laboratorio: vaciar las bandas flojas es
   * exactamente lo que hace un códec con pérdida, así que esos bits eran ruido justo donde más
   * falta hace la señal. Al aplastarlos todos contra el mismo suelo, su diferencia es cero y el bit
   * sale estable.
   */
  relativeBandFloor: number;
}

export const DEFAULT_FINGERPRINT_OPTIONS: FingerprintOptions = {
  sampleRate: 16_000,
  frameSize: 2_048,
  hopSize: 512,
  // 33 bandas producen 32 bits, que caben exactos en un entero y hacen la distancia comparable.
  bands: 33,
  minHz: 300,
  maxHz: 5_300,
  silenceFloor: 1e-5,
  relativeBandFloor: 1e-6
};

export interface Fingerprint {
  /** 32 bits por fotograma. */
  codes: Uint32Array;
  /** Fotogramas con energía suficiente para anclar. */
  anchorable: Uint8Array;
  frameMs: number;
  /** Desplazamiento del primer fotograma respecto al inicio del audio. Ver `buildSourcePhases`. */
  offsetMs: number;
}

/**
 * Bordes de banda espaciados logarítmicamente.
 *
 * El oído y los códecs tratan las frecuencias de forma logarítmica: un códec conserva mucho mejor
 * la zona grave, así que repartir bandas por igual en Hz gastaría casi todas en la región que
 * primero se degrada.
 */
export function logBandEdges(options: FingerprintOptions): number[] {
  const edges: number[] = [];
  const ratio = Math.log(options.maxHz / options.minHz) / options.bands;
  for (let band = 0; band <= options.bands; band += 1) {
    edges.push(options.minHz * Math.exp(ratio * band));
  }
  return edges;
}

/** Ventana de Hann, para que el corte de la ventana no invente energía en bandas vecinas. */
function hannWindow(size: number): Float64Array {
  const window = new Float64Array(size);
  for (let index = 0; index < size; index += 1) {
    window[index] = 0.5 - 0.5 * Math.cos((2 * Math.PI * index) / (size - 1));
  }
  return window;
}

export interface SpectralFrames {
  /** Una fila por fotograma con la energía de cada banda. */
  energies: Float64Array[];
  /** Potencia media del fotograma en amplitud normalizada. Es lo que decide si puede anclar. */
  power: Float64Array;
  frameMs: number;
}

export function subBandEnergies(
  samples: Int16Array,
  overrides: Partial<FingerprintOptions> = {}
): SpectralFrames {
  const options = { ...DEFAULT_FINGERPRINT_OPTIONS, ...overrides };
  const window = hannWindow(options.frameSize);
  const edges = logBandEdges(options);
  const binWidth = options.sampleRate / options.frameSize;
  // Se traducen los bordes a índices de bin una sola vez.
  const binEdges = edges.map((hz) => Math.min(options.frameSize / 2, Math.max(0, Math.round(hz / binWidth))));

  const frames = Math.max(0, Math.floor((samples.length - options.frameSize) / options.hopSize) + 1);
  const energies: Float64Array[] = [];
  const power = new Float64Array(frames);
  const real = new Float64Array(options.frameSize);
  const imag = new Float64Array(options.frameSize);

  for (let frame = 0; frame < frames; frame += 1) {
    const start = frame * options.hopSize;
    let squared = 0;
    for (let index = 0; index < options.frameSize; index += 1) {
      const sample = (samples[start + index] ?? 0) / 32_768;
      squared += sample * sample;
      real[index] = sample * window[index]!;
      imag[index] = 0;
    }
    power[frame] = squared / options.frameSize;
    fastFourierTransform(real, imag);

    const row = new Float64Array(options.bands);
    for (let band = 0; band < options.bands; band += 1) {
      const from = binEdges[band]!;
      const to = Math.max(from + 1, binEdges[band + 1]!);
      let sum = 0;
      for (let bin = from; bin < to; bin += 1) {
        sum += real[bin]! * real[bin]! + imag[bin]! * imag[bin]!;
      }
      row[band] = sum;
    }
    energies.push(row);
  }
  return { energies, power, frameMs: (options.hopSize / options.sampleRate) * 1_000 };
}

/**
 * Construye la huella a partir de las energías por banda.
 *
 * El bit de la banda `m` en el fotograma `n` responde a:
 *
 *   (E[n][m] - E[n][m+1]) - (E[n-1][m] - E[n-1][m+1]) > 0
 *
 * Es una diferencia entre bandas y además entre fotogramas. Por eso no le afecta que el códec
 * cambie el nivel general (se cancela en la diferencia entre bandas) ni que atenúe una zona entera
 * de forma parecida en fotogramas contiguos (se cancela en la diferencia temporal).
 */
export function buildFingerprint(
  samples: Int16Array,
  overrides: Partial<FingerprintOptions> = {}
): Fingerprint {
  const options = { ...DEFAULT_FINGERPRINT_OPTIONS, ...overrides };
  const { energies, power, frameMs } = subBandEnergies(samples, options);
  const frames = Math.max(0, energies.length - 1);
  const codes = new Uint32Array(frames);
  const anchorable = new Uint8Array(frames);
  const bits = Math.min(32, options.bands - 1);

  /** Logaritmos de un fotograma, con las bandas sin contenido aplastadas contra un suelo común. */
  const logs = (row: Float64Array): Float64Array => {
    let total = 0;
    for (let band = 0; band < row.length; band += 1) total += row[band]!;
    const floor = total * options.relativeBandFloor + Number.MIN_VALUE;
    const result = new Float64Array(row.length);
    for (let band = 0; band < row.length; band += 1) {
      result[band] = Math.log(Math.max(row[band]!, floor));
    }
    return result;
  };

  let previous = logs(energies[0]!);
  for (let frame = 0; frame < frames; frame += 1) {
    const current = logs(energies[frame + 1]!);
    let code = 0;
    for (let band = 0; band < bits; band += 1) {
      const now = current[band]! - current[band + 1]!;
      const before = previous[band]! - previous[band + 1]!;
      if (now - before > 0) code |= 1 << band;
    }
    codes[frame] = code >>> 0;
    anchorable[frame] = power[frame + 1]! >= options.silenceFloor ? 1 : 0;
    previous = current;
  }
  return { codes, anchorable, frameMs, offsetMs: 0 };
}

/** Fases en que se analiza el corte anterior. Ver `buildSourcePhases` para el porqué. */
export const DEFAULT_SOURCE_PHASES = 4;

/**
 * Analiza el corte anterior varias veces, empezando cada una un poco más tarde.
 *
 * El montador corta donde quiere, no en múltiplos del salto de análisis. Si el corte cae a mitad de
 * salto, las ventanas del corte nuevo quedan desfasadas respecto a las del anterior y miden el
 * mismo audio en instantes distintos. Medido sobre el material de prueba: alineado exacto la
 * distancia es de 0,00 bits, y a medio salto sube a 8,6 —casi todo el presupuesto de tolerancia
 * gastado antes de que el códec haya hecho nada—.
 *
 * Analizando el origen en cuatro fases, el desajuste que queda es de un octavo de salto y cuesta
 * unos 2 bits. El coste es cuatro veces el índice del corte anterior, que es la parte barata.
 */
export function buildSourcePhases(
  samples: Int16Array,
  phases = DEFAULT_SOURCE_PHASES,
  overrides: Partial<FingerprintOptions> = {}
): Fingerprint[] {
  const options = { ...DEFAULT_FINGERPRINT_OPTIONS, ...overrides };
  const result: Fingerprint[] = [];
  for (let phase = 0; phase < phases; phase += 1) {
    const shift = Math.round((phase * options.hopSize) / phases);
    const fingerprint = buildFingerprint(samples.subarray(shift), options);
    result.push({ ...fingerprint, offsetMs: (shift / options.sampleRate) * 1_000 });
  }
  return result;
}

/** Bits distintos entre dos códigos. */
export function hammingDistance(left: number, right: number): number {
  let value = (left ^ right) >>> 0;
  value = value - ((value >>> 1) & 0x55555555);
  value = (value & 0x33333333) + ((value >>> 2) & 0x33333333);
  return (((value + (value >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
}
