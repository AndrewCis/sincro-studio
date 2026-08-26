/**
 * Detección de cambios de plano con `scdet`, el detector propio de FFmpeg.
 *
 * **Esto no recodifica nada y no viola D-002 ni la invariante 2.** Es una lectura: el video se
 * decodifica para mirarlo y no se escribe ni un byte sobre el medio, ni se produce un archivo nuevo.
 * La única salida es texto por `stdout`. Conviene dejarlo escrito porque la orden `-c:v png` que hay
 * más abajo invita a pensar lo contrario.
 *
 * **Por qué la cadena termina en `select=0`.** El binario que se distribuye —`sidecars/ffmpeg/…`— se
 * compila sólo con los codificadores que el producto invoca de verdad, y de video lleva uno solo:
 * `png`. Por eso el remate natural de un análisis, `-f null -`, **falla** con «Default encoder for
 * format null (codec wrapped_avframe) is probably disabled»: ese formato quiere un codificador que
 * aquí no existe. `select=0` descarta todos los fotogramas, así que la cadena tiene una salida
 * válida sobre el papel y el codificador `png` nunca llega a codificar nada. Cuesta cero y no obliga
 * a meter un codificador más en el sidecar sólo para tirarlo a la basura.
 *
 * Separación pura/impura como en `index.ts`: `buildShotDetectionArgs` y `parseShotMetadata` no tocan
 * el disco y se prueban solas; `detectShotChanges` es la única que ejecuta un proceso.
 */

import { spawn } from "node:child_process";
import { resolve } from "node:path";
import { isUsableFrameRate } from "../../subtitle-core/src/index.js";
import { commandFailureDetail, inspectMediaStreams, resolveMediaBinary } from "./index.js";

/** Un corte de plano, anclado al fotograma en el que empieza el plano nuevo. */
export interface ShotChange {
  /** Milisegundo del corte, ya cuantizado a la rejilla de fotogramas cuando se conoce la cadencia. */
  atMs: number;
  /** Índice de fotograma desde el inicio del medio, o null si no se conoce la cadencia. */
  frame: number | null;
  /** Lo que puntuó `scdet`, de 0 a 100. Se conserva para poder explicar por qué se marcó. */
  score: number;
}

export interface ShotDetection {
  shots: ShotChange[];
  /** Cadencia con la que se cuantizó, o null si el medio no la declara. */
  fps: number | null;
  /** Umbral con el que se detectó. Forma parte de la identidad de la caché. */
  threshold: number;
  /** Duración analizada, en milisegundos. */
  durationMs: number;
}

/**
 * Umbral de fábrica de `scdet`, y el único que usa el producto hoy.
 *
 * Ojo con la escala: `scdet` puntúa de **0 a 100**, no de 0 a 1 como el viejo
 * `select='gt(scene,0.4)'` que aparece en casi todas las recetas de internet. Un 0,4 aquí marcaría
 * prácticamente cada fotograma.
 */
export const SHOT_DETECTION_THRESHOLD = 10;

/**
 * El video dio más cortes de los que cabe creerse.
 *
 * Es un tipo y no un mensaje con etiqueta porque **el paquete no conoce el protocolo de errores de
 * la aplicación**, y no debe: escribir aquí un `[sincro:…]` metería una convención de `apps/desktop`
 * dentro de `media-core` y dejaría el código fuera del alcance de la comprobación que los enumera.
 * El paquete dice qué pasó; quien lo usa decide cómo se llama eso de cara al usuario.
 *
 * Se distingue del resto porque merece otra respuesta: reintentar no puede funcionar, ya que el
 * mismo archivo con el mismo umbral vuelve a desbordar siempre.
 */
export class ShotOverflowError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ShotOverflowError";
  }
}

/** Rango que admite `scdet`. Fuera de él FFmpeg rechaza el filtro y el error no diría por qué. */
export const SHOT_DETECTION_THRESHOLD_RANGE = { minimum: 0, maximum: 100 } as const;

/**
 * Tope de texto que se acepta de FFmpeg antes de rendirse.
 *
 * Un corte cuesta **101 caracteres** de media —medido el 26 de agosto de 2026 sobre 902 cortes con
 * el sidecar que se distribuye— y hasta unos 125 al final de una película larga, donde el `pts` y el
 * `pts_time` llevan más dígitos. Así que este tope son del orden de **65.000 a 79.000 cortes**: muy
 * por encima de cualquier película, incluso de un tráiler picado a fotograma.
 *
 * Existe porque el texto se acumula entero en memoria para parsearlo al final, y un material
 * patológico —ruido de grano, un umbral bajísimo— podría marcar cada fotograma y comerse cientos de
 * megas sin que nadie lo notara hasta que la aplicación muere.
 *
 * La primera versión de este comentario decía 152 caracteres y 52.000 cortes. No estaba medido, y
 * las dos cifras derivadas de él estaban mal por el mismo factor. Queda escrito porque el número
 * redondo que suena razonable es exactamente el que nadie vuelve a comprobar.
 */
const MAXIMUM_METADATA_CHARACTERS = 8_000_000;

/**
 * Cuánto texto de error se conserva.
 *
 * FFmpeg escribe en `stderr` una línea por fotograma ilegible: sobre un H.264 dañado se midieron
 * unos 2,2 KB por segundo de video, que en noventa minutos son del orden de once megas. El motivo
 * real siempre está al final, así que se guarda la cola y se tira la cabecera.
 */
const MAXIMUM_STDERR_CHARACTERS = 16_000;

/** Cuánto tiene que avanzar la fracción para volver a avisar. Evita cientos de avisos por trozo. */
const PROGRESS_STEP = 0.01;

/**
 * Cabecera que escribe `metadata=print` antes de las claves de cada fotograma.
 *
 * **`frame:N` no es el fotograma del medio.** Es el contador del filtro, que ya viene detrás de
 * `metadata=select`, así que numera los cortes: sobre un video de tres planos salen `frame:0` y
 * `frame:1` para cortes que están en los fotogramas 50 y 100. Tomarlo por el índice real es el error
 * evidente aquí, y por eso el fotograma se deriva de `pts_time`, que sí es el tiempo del fotograma.
 */
const METADATA_HEADER = /^\s*frame:\s*(\d+)\s+pts:\s*(\S+)\s+pts_time:\s*(\S+)\s*$/u;

/** Claves que `scdet` cuelga del fotograma marcado. */
const METADATA_KEY = /^\s*lavfi\.scd\.(time|score|mafd)=(\S+)\s*$/u;

export interface ShotDetectionArgsOptions {
  inputPath: string;
  /** Umbral de `scdet`, de 0 a 100. De fábrica {@link SHOT_DETECTION_THRESHOLD}. */
  threshold?: number;
}

/**
 * Receta exacta de la detección. Función pura: no ejecuta nada, sólo arma los argumentos.
 *
 * `metadata=select:key=lavfi.scd.time` es lo que hace esto barato de leer: deja pasar sólo los
 * fotogramas que `scdet` marcó, así que `metadata=print` escribe una decena de líneas en vez de
 * cuatro por cada fotograma del medio. Sobre el video de prueba de tres planos son 8 líneas en lugar
 * de 452, y en una película de 90 minutos la diferencia es entre unos cientos de kilobytes y unas
 * decenas de megabytes de texto.
 */
export function buildShotDetectionArgs(options: ShotDetectionArgsOptions): string[] {
  const threshold = options.threshold ?? SHOT_DETECTION_THRESHOLD;
  if (
    !Number.isFinite(threshold)
    || threshold < SHOT_DETECTION_THRESHOLD_RANGE.minimum
    || threshold > SHOT_DETECTION_THRESHOLD_RANGE.maximum
  ) {
    throw new RangeError(
      `El umbral de detección debe estar entre ${SHOT_DETECTION_THRESHOLD_RANGE.minimum} y ${SHOT_DETECTION_THRESHOLD_RANGE.maximum}.`
    );
  }
  // La ruta se vuelve absoluta también para que un archivo que empieza por guión no se lea como una
  // opción de FFmpeg, que es como se cuela un argumento donde no debe.
  return [
    "-hide_banner", "-loglevel", "error", "-nostats",
    "-i", resolve(options.inputPath),
    "-map", "0:v:0",
    "-filter:v", `scdet=threshold=${threshold},metadata=select:key=lavfi.scd.time,metadata=print:file=-,select=0`,
    "-an", "-sn", "-dn",
    "-c:v", "png", "-f", "image2pipe", "-"
  ];
}

/**
 * Lleva un milisegundo a la rejilla de fotogramas y devuelve las dos vistas del mismo cálculo.
 *
 * Sin cadencia no hay rejilla: se redondea al milisegundo y el fotograma queda en null, que es
 * «no lo sé» y no «fotograma cero». Un WAV o un MP3 no tienen cadencia y son entrada legítima.
 *
 * Los negativos se pegan a cero porque antes del primer fotograma no hay medio; devolver un tiempo
 * negativo sólo serviría para que alguien lo arrastrara hasta la interfaz.
 */
function quantize(ms: number, fps: number | null): { atMs: number; frame: number | null } {
  if (!isUsableFrameRate(fps)) return { atMs: Math.max(0, Math.round(ms)), frame: null };
  const frame = Math.max(0, Math.round((ms * fps) / 1_000));
  return { atMs: Math.round((frame * 1_000) / fps), frame };
}

/**
 * Cuantiza un milisegundo a la rejilla de fotogramas de esa cadencia. Función pura.
 *
 * A 25 fps un fotograma dura 40 ms exactos y esto es casi decorativo, pero a 23,976 dura 41,708…, y
 * ahí un corte «en el fotograma 48» son 2002 ms y no 2000. Quien subtitula compara contra el
 * fotograma del NLE, así que un milisegundo que no está en la rejilla se ve como un corte movido.
 */
export function quantizeToFrame(ms: number, fps: number | null): number {
  return quantize(ms, fps).atMs;
}

/** Índice de fotograma de ese milisegundo, o null si no se conoce la cadencia. Función pura. */
export function frameIndexForMs(ms: number, fps: number | null): number | null {
  return quantize(ms, fps).frame;
}

interface PendingRecord {
  /** Segundos leídos de `pts_time`, o null si la cabecera no traía un número utilizable. */
  seconds: number | null;
  /** True cuando apareció `lavfi.scd.time`, que es la clave por la que se filtró. */
  marked: boolean;
  score: number;
}

function readNumber(value: string | undefined): number | null {
  if (value === undefined || value === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

/** Segundos de una línea de cabecera, o null si esa línea no es una cabecera utilizable. */
function readHeaderSeconds(line: string): number | null {
  const match = METADATA_HEADER.exec(line);
  if (!match) return null;
  const seconds = readNumber(match[3]);
  return seconds === null || seconds < 0 ? null : seconds;
}

/**
 * Convierte la salida de `metadata=print` en cortes ya cuantizados. Función pura.
 *
 * El bloque de cada corte llega así:
 *
 * ```
 * frame:0    pts:25600   pts_time:2
 * lavfi.scd.mafd=85.547
 * lavfi.scd.score=85.547
 * lavfi.scd.time=2
 * ```
 *
 * Reglas, y el porqué de cada una:
 *
 * - **El tiempo sale de `pts_time`**, no de `frame:N` —ver {@link METADATA_HEADER}— ni de
 *   `lavfi.scd.time`. Los dos tiempos coinciden, pero `pts_time` es el que publica el filtro para
 *   cada fotograma y el que se puede comparar con la duración del medio.
 * - **`lavfi.scd.time` decide si el bloque cuenta.** Es la clave por la que filtró
 *   `metadata=select`, así que un bloque sin ella no es un corte: es texto suelto o una salida
 *   cortada a la mitad, y colarlo pondría un imán donde no hay nada.
 * - **Lo que no encaja se descarta en silencio.** Un `pts_time` que no es un número no se arregla
 *   adivinando: se tira ese bloque y se conservan los demás, que es preferible a fallar el análisis
 *   entero por una línea rota.
 * - **Se ordena y se quitan repetidos.** Dos cortes que caen en el mismo fotograma son un corte, y
 *   gana el de mayor puntuación para que la explicación que se enseñe sea la más fuerte.
 *
 * `scdet` marca el **primer fotograma del plano nuevo**, así que el corte está *en* ese fotograma y
 * no en el anterior: por eso se redondea y no se trunca.
 */
export function parseShotMetadata(stdout: string, fps: number | null): ShotChange[] {
  const usableFps = isUsableFrameRate(fps) ? fps : null;
  const collected = new Map<number, ShotChange>();
  let pending: PendingRecord | null = null;

  const flush = (): void => {
    if (pending === null) return;
    const record = pending;
    pending = null;
    if (record.seconds === null || !record.marked) return;
    const { atMs, frame } = quantize(record.seconds * 1_000, usableFps);
    const previous = collected.get(atMs);
    if (previous === undefined || record.score > previous.score) {
      collected.set(atMs, { atMs, frame, score: record.score });
    }
  };

  for (const line of stdout.split(/\r?\n/u)) {
    const header = METADATA_HEADER.exec(line);
    if (header) {
      // Una cabecera cierra el bloque anterior aunque el suyo sea inservible: si no, las claves que
      // vengan detrás se pegarían al corte anterior y le cambiarían la puntuación.
      flush();
      const seconds = readNumber(header[3]);
      pending = { seconds: seconds === null || seconds < 0 ? null : seconds, marked: false, score: 0 };
      continue;
    }
    const key = METADATA_KEY.exec(line);
    if (!key || pending === null) continue;
    if (key[1] === "time") {
      // Sólo cuenta si el valor es un número: `lavfi.scd.time=N/A` no marca nada.
      pending.marked = readNumber(key[2]) !== null;
      continue;
    }
    if (key[1] === "score") {
      // Una puntuación rota no invalida el corte: el corte es el dato y la puntuación es la
      // explicación. Se queda en 0, que se lee como «scdet no lo dijo».
      pending.score = readNumber(key[2]) ?? 0;
    }
  }
  flush();

  return [...collected.values()].sort((left, right) => left.atMs - right.atMs);
}

export interface ShotDetectionOptions extends ShotDetectionArgsOptions {
  /**
   * Cadencia del medio, tal como la trae `MediaInspection.frameRate`.
   *
   * Se pasa desde fuera en vez de volver a preguntarla porque quien llama ya inspeccionó el medio.
   * Sin ella los cortes salen con `frame` en null y el milisegundo sin cuantizar, que es la verdad:
   * es preferible a inventar 25 fps y correr todos los cortes unos milisegundos.
   */
  fps?: number | null;
  /**
   * Duración del medio en milisegundos. Si no se pasa, se pregunta con ffprobe.
   *
   * Hace falta para dos cosas: llenar `ShotDetection.durationMs`, que no puede ser una cifra
   * inventada, y calcular la fracción de avance.
   */
  durationMs?: number;
  ffmpegPath?: string;
  ffprobePath?: string;
  signal?: AbortSignal;
  /** Avance de 0 a 1. Lee {@link detectShotChanges} antes de confiar en su granularidad. */
  onProgress?(fraction: number): void;
}

/**
 * Analiza el video y devuelve sus cortes de plano. Única función impura del módulo.
 *
 * **Por qué no usa `runCommand`, y por qué el avance es tan grueso.** Se midió el 26 de agosto de
 * 2026 contra el sidecar, sobre un video de 6 s leído a tiempo real con `-re`:
 *
 * - `-progress pipe:2` **no sirve aquí**. Todo lo que FFmpeg publica en `-progress` se deriva de la
 *   salida, y `select=0` deja la salida vacía: llegó **un solo bloque, al final**, con `frame=0`,
 *   `out_time=N/A` y `speed=N/A`. Con `-stats` pasa lo mismo. No es que informe poco: no informa.
 * - El `stdout` de `metadata=print` sí llega durante la ejecución, pero **a bloques de 32 KiB**
 *   (medido: trozos de 32768 caracteres a los 431, 790 y 1139 ms). Como cada corte cuesta unos 152
 *   caracteres, eso es un aviso cada ~215 cortes.
 *
 * Así que el avance existe y es real, pero en material con pocos cortes se queda quieto hasta el
 * final. Quien pinte esto en la interfaz debe contar con eso y no con una barra que sube suave.
 * Se eligió el `spawn` propio de todas formas porque es lo único que da alguna señal, y de paso
 * permite cortar la lectura si el texto se dispara.
 *
 * Un archivo sin pista de video hace fallar a `-map 0:v:0` con «Stream map '' matches no streams»
 * y salida 127. Se deja que falle en vez de comprobarlo antes: la comprobación previa costaría otro
 * ffprobe en el camino bueno para adelantar un error que ya llega con su motivo puesto.
 */
export async function detectShotChanges(options: ShotDetectionOptions): Promise<ShotDetection> {
  const threshold = options.threshold ?? SHOT_DETECTION_THRESHOLD;
  // Antes de nada: valida el umbral y deja lista la receta. Si el umbral no vale, se sabe aquí y no
  // después de haber decodificado media película.
  const args = buildShotDetectionArgs(options);
  const fps = isUsableFrameRate(options.fps) ? options.fps : null;
  if (options.signal?.aborted) throw options.signal.reason ?? new Error("Operación cancelada.");

  const ffmpeg = await resolveMediaBinary("ffmpeg", options.ffmpegPath);
  const durationMs = options.durationMs
    ?? (await inspectMediaStreams(options.inputPath, options.ffprobePath, options.signal)).durationMs;
  if (!Number.isFinite(durationMs) || durationMs < 0) {
    throw new RangeError("La duración del medio no es válida para analizar sus planos.");
  }

  const stdout = await new Promise<string>((resolvePromise, reject) => {
    const child = spawn(ffmpeg, args, { windowsHide: true, stdio: ["ignore", "pipe", "pipe"], signal: options.signal });
    let collected = "";
    let stderr = "";
    let carry = "";
    let reported = 0;
    let overflowed = false;
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      collected += chunk;
      if (collected.length > MAXIMUM_METADATA_CHARACTERS) {
        overflowed = true;
        child.kill();
        return;
      }
      if (durationMs <= 0 || options.onProgress === undefined) return;
      // La última línea del trozo casi siempre viene partida, así que se guarda para el siguiente.
      carry += chunk;
      const lines = carry.split("\n");
      carry = lines.pop() ?? "";
      for (const line of lines) {
        const seconds = readHeaderSeconds(line);
        if (seconds === null) continue;
        const fraction = Math.min(1, Math.max(0, (seconds * 1_000) / durationMs));
        if (fraction < reported + PROGRESS_STEP) continue;
        reported = fraction;
        options.onProgress(fraction);
      }
    });
    // Sólo se guarda el final, que es donde está el motivo: con un archivo dañado FFmpeg escribe
    // del orden de dos kilobytes por segundo de video, y acumularlo entero costaría más memoria que
    // el propio resultado. Es el mismo criterio que `commandFailureDetail`, aplicado al recibir en
    // vez de al informar, porque aquí el texto puede no caber.
    child.stderr.on("data", (chunk: string) => {
      stderr = (stderr + chunk).slice(-MAXIMUM_STDERR_CHARACTERS);
    });
    // Al abortar, Node mata el proceso y emite «error» con su propio AbortError, pero el cierre
    // puede ganarle la carrera. Los dos caminos se responden igual —y con el motivo que puso quien
    // canceló, no con el genérico de Node— para que arriba no haya que distinguir dos cancelaciones.
    child.once("error", (error: Error) => {
      reject(options.signal?.aborted === true ? options.signal.reason ?? error : error);
    });
    child.once("close", (code) => {
      if (options.signal?.aborted) {
        reject(options.signal.reason ?? new Error("Operación cancelada."));
        return;
      }
      if (overflowed) {
        // No se aconseja reintentar: con el mismo archivo y el mismo umbral el resultado es
        // idéntico, y el texto genérico de `shots_analysis_failed` sí lo aconseja. Este motivo
        // viaja con su propio código para que la interfaz diga lo que de verdad pasó.
        reject(new ShotOverflowError(
          "El análisis de planos produjo más cortes de los que puede haber en un video real."
        ));
        return;
      }
      if (code !== 0) {
        reject(new Error(`FFmpeg no pudo analizar los cambios de plano: ${commandFailureDetail(stderr)}`));
        return;
      }
      resolvePromise(collected);
    });
  });

  const shots = parseShotMetadata(stdout, fps);
  options.onProgress?.(1);
  return { shots, fps, threshold, durationMs };
}
