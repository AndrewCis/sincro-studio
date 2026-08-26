import { createHash, randomBytes } from "node:crypto";
import { mkdir, readdir, readFile, rename, stat, unlink, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import type { ShotChange, ShotDetection } from "../../../packages/media-core/src/shots.js";
import type { StorageCategory } from "./retention.js";

/**
 * La caché de cortes de plano (P1-15).
 *
 * ## Por qué existe
 *
 * Detectar los cortes de un video de noventa minutos lo decodifica entero y tarda minutos. Es una
 * acción a petición del usuario, así que pedirla dos veces sobre el mismo material —abrir el estudio
 * otro día, volver del NLE, reabrir la aplicación— sería cobrarle otra vez esos minutos por un
 * resultado que no puede haber cambiado.
 *
 * ## Dónde vive, y por qué ahí
 *
 * En `studio-cache/shots-<huella>.json`, dentro de la categoría de almacenamiento que **ya** existe
 * y que Configuración › Disco ya sabe medir, caducar y limpiar. Una categoría nueva obligaría a tocar
 * `retention.ts`, la pantalla de Disco y los nueve idiomas para no ganar nada: esto es exactamente
 * lo mismo que las formas de onda que ya viven ahí —un derivado regenerable del medio— y merece el
 * mismo trato.
 *
 * ## El nombre del archivo es un hash, y eso no es decoración
 *
 * La invariante 8 prohíbe que una ruta con el nombre del usuario llegue al renderer, a un
 * diagnóstico o a un registro. Un nombre de archivo se enseña en la pantalla de Disco y se escribe
 * en los planes de limpieza: si llevara el nombre del medio, `C:\Users\<persona>\...` acabaría a la
 * vista por la puerta de atrás. Por el mismo motivo **la ruta tampoco se guarda dentro del JSON**;
 * lo que no se escribe no se puede filtrar después. El precio es que un archivo de caché no se puede
 * atribuir a su medio mirándolo, y se acepta: para lo único que sirve esa atribución es para
 * depurar, y para eso está la huella.
 *
 * ## Qué entra en la huella
 *
 * Ruta, tamaño, fecha de modificación y umbral. Los tres primeros porque reemplazar un archivo por
 * otro con el mismo nombre —vuelve a rendir el montaje, cambia el corte— tiene que dar una caché
 * distinta, y no una lista de cortes que ya no le corresponde a lo que se está viendo. El umbral
 * porque es lo que decide qué cuenta como corte: con otro umbral la respuesta es legítimamente otra,
 * y las dos pueden convivir sin pisarse.
 *
 * ## Leer nunca lanza
 *
 * Un archivo roto, un JSON inválido o un esquema del futuro devuelven `null`, y entonces se analiza
 * como si la caché no existiera. Perder la caché cuesta unos minutos de análisis; que el estudio no
 * abra por un JSON derivado que está corrupto cuesta la sesión entera. La cuenta no admite discusión.
 */

/** Versión del esquema del archivo de caché. Un archivo con una mayor no se toca. */
export const SHOT_CACHE_SCHEMA_VERSION = 1;

/**
 * La categoría de almacenamiento donde vive esto.
 *
 * Va tipada a propósito: si algún día `studio-cache` desapareciera de `retention.ts`, esto deja de
 * compilar en vez de dejar una carpeta huérfana que nadie mide, nadie caduca y nadie limpia.
 */
const SHOT_CACHE_CATEGORY: StorageCategory = "studio-cache";

/**
 * Prefijo del nombre, no subcarpeta, y la diferencia importa.
 *
 * Con los archivos sueltos en la raíz de la categoría, cada caché es su propia entrada para
 * `scanStorage`: caduca sola a los treinta días y se ve una por medio en Configuración › Disco,
 * exactamente igual que las formas de onda de al lado. Dentro de una subcarpeta no era así, porque
 * `scanCleanableCategory` sólo lista el primer nivel y `measureEntry` le pone a una carpeta la fecha
 * de su hijo **más nuevo**: analizar algo hoy habría mantenido vivas todas las cachés del año
 * pasado, y el día que caducaran se habrían ido todas juntas.
 *
 * El prefijo mantiene la separación que la subcarpeta buscaba —un vistazo distingue los cortes de
 * las formas de onda— sin comprarse ese comportamiento.
 */
const SHOT_CACHE_PREFIX = "shots-";

/**
 * Techo de tamaño del archivo.
 *
 * Con el umbral de fábrica una película entera deja unos pocos miles de cortes, o sea decenas de
 * kilobytes. Dieciséis megas no los alcanza ningún resultado legítimo: un archivo más grande está
 * roto o no lo escribimos nosotros, y volver a analizar es más barato que recorrerlo.
 */
const MAXIMUM_SHOT_CACHE_BYTES = 16 * 1024 * 1024;

/**
 * Techo de cortes al **leer**.
 *
 * No protege de nada que escribamos nosotros: el analizador se rinde antes, por el tope de texto de
 * `shots.ts`, que a unos 100–125 caracteres por corte cae del orden de los 65.000. Este techo existe
 * para lo que llega de fuera —un archivo de otra versión, de otra herramienta o de un disco que se
 * corrompió— y su trabajo es que un JSON con millones de entradas no se convierta en millones de
 * objetos antes de que a nadie se le ocurra dudar de él.
 */
const MAXIMUM_SHOTS = 200_000;

/** Lo que identifica una detección: el medio tal como estaba, y con qué umbral se lo miró. */
export interface ShotCacheIdentity {
  /** Ruta del medio. No se guarda en ningún sitio: sólo entra al hash. */
  mediaPath: string;
  sizeBytes: number;
  /** Fecha de modificación en milisegundos, ya redondeada. */
  modifiedMs: number;
  /** Umbral de `scdet`, de 0 a 100. */
  threshold: number;
}

/** La carpeta de la caché dentro de los datos de la aplicación. */
export function shotCacheDirectory(root: string): string {
  return join(resolve(root), SHOT_CACHE_CATEGORY);
}

/**
 * La huella, que es todo el nombre del archivo.
 *
 * La ruta se compara en minúsculas porque en Windows `D:\Cine\A.mp4` y `d:\cine\a.mp4` son el mismo
 * archivo, y dos huellas para un mismo medio significan analizarlo dos veces. Es el mismo criterio
 * que ya usa la caché de formas de onda en `main.ts`, y conviene que sigan coincidiendo.
 */
export function shotCacheFingerprint(identity: ShotCacheIdentity): string {
  return createHash("sha256").update(JSON.stringify({
    mediaPath: resolve(identity.mediaPath).toLocaleLowerCase("en-US"),
    size: Math.round(identity.sizeBytes),
    modified: Math.round(identity.modifiedMs),
    threshold: identity.threshold
  })).digest("hex");
}

/**
 * Dónde iría la caché de este medio con este umbral, o `null` si el medio no se puede consultar.
 *
 * Devuelve `null` en vez de lanzar porque sin tamaño ni fecha no hay identidad que valga: el medio
 * se borró, se desconectó el disco o la ruta apunta a una carpeta. Quien llama ya tiene que tratar
 * ese caso —va a analizar un archivo que no está— y no necesita además un `try`.
 */
export async function shotCachePath(
  root: string,
  mediaPath: string,
  threshold: number
): Promise<string | null> {
  const info = await stat(mediaPath).catch(() => null);
  if (!info || !info.isFile()) return null;
  const fingerprint = shotCacheFingerprint({
    mediaPath,
    sizeBytes: info.size,
    modifiedMs: Math.round(info.mtimeMs),
    threshold
  });
  return join(shotCacheDirectory(root), `${SHOT_CACHE_PREFIX}${fingerprint}.json`);
}

function finite(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/**
 * Un corte leído del disco.
 *
 * El fotograma ausente o negativo se convierte en `null`, que es el estado legítimo «no se conocía
 * la cadencia», y no en un cero que se leería como el primer fotograma del medio. La puntuación
 * ausente cae a 0 en vez de tumbar el corte: sólo sirve para explicar por qué se marcó, y perder la
 * explicación no es motivo para perder el corte.
 */
function readShotChange(value: unknown): ShotChange | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const item = value as Record<string, unknown>;
  const atMs = finite(item.atMs);
  if (atMs === null || atMs < 0) return null;
  const frame = finite(item.frame);
  const score = finite(item.score);
  return {
    atMs: Math.round(atMs),
    frame: frame === null || frame < 0 ? null : Math.round(frame),
    score: score ?? 0
  };
}

/**
 * Ordena y quita repetidos.
 *
 * Se aplica al escribir **y** al leer para que la ida y la vuelta den lo mismo, y porque el imán de
 * la línea de tiempo recorre esta lista por cada arrastre: dos cortes en el mismo milisegundo no
 * cambian a qué se imanta, sólo hacen el trabajo dos veces.
 */
function normalizeShots(shots: readonly ShotChange[]): ShotChange[] {
  const seen = new Set<number>();
  const result: ShotChange[] = [];
  for (const shot of [...shots].sort((left, right) => left.atMs - right.atMs)) {
    if (seen.has(shot.atMs)) continue;
    seen.add(shot.atMs);
    result.push(shot);
  }
  return result;
}

/**
 * Lee la caché, o `null` si no hay, no se puede leer o no se entiende.
 *
 * `null` no distingue «no existe» de «está rota» a propósito: quien llama hace lo mismo en los dos
 * casos —analizar— y una rama más sólo sería una rama más que probar.
 */
export async function readShotCache(path: string): Promise<ShotDetection | null> {
  // El tamaño se mira **antes** de leer. Comprobarlo sobre la cadena ya cargada dejaba el archivo
  // entero en memoria justo en el caso que el tope existe para no pagar, y además contaba unidades
  // UTF-16 en una constante que se llama «bytes».
  const info = await stat(resolve(path)).catch(() => null);
  if (!info || !info.isFile() || info.size > MAXIMUM_SHOT_CACHE_BYTES) return null;
  let raw: string;
  try {
    raw = await readFile(resolve(path), "utf8");
  } catch {
    return null;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const document = parsed as Record<string, unknown>;
  // Un esquema del futuro se rechaza entero. Leer a medias un archivo que una versión posterior
  // escribió daría una lista de cortes que parece completa y no lo es, y el imán llevaría el cue a
  // un sitio que no es el corte: un error silencioso, que es el peor que hay en este producto.
  const schemaVersion = finite(document.schemaVersion);
  if (schemaVersion === null || schemaVersion > SHOT_CACHE_SCHEMA_VERSION) return null;

  const threshold = finite(document.threshold);
  const durationMs = finite(document.durationMs);
  if (threshold === null || threshold < 0) return null;
  if (durationMs === null || durationMs < 0) return null;
  // Una lista que falta o que no es lista es un archivo roto. Una lista vacía **no**: un video de un
  // solo plano no tiene cortes, y ése es un resultado válido que hay que poder cachear; si no, se
  // volvería a analizar entero cada vez justo en el material más aburrido.
  if (!Array.isArray(document.shots) || document.shots.length > MAXIMUM_SHOTS) return null;
  const fps = finite(document.fps);

  return {
    shots: normalizeShots(
      document.shots
        .map(readShotChange)
        .filter((shot): shot is ShotChange => shot !== null)
    ),
    fps: fps === null || fps <= 0 ? null : fps,
    threshold,
    durationMs: Math.round(durationMs)
  };
}

/**
 * Guarda la caché sin dejar nunca un archivo a medias.
 *
 * Se escribe a un temporal y se renombra, que en el mismo volumen es atómico: quedarse sin batería a
 * mitad de un `writeFile` sobre el archivo bueno dejaría un JSON truncado que la próxima lectura
 * descartaría —tolerante, sí, pero habiendo perdido igual el análisis—. El temporal lleva bytes al
 * azar además del PID porque dos detecciones del mismo medio dentro del **mismo proceso** compartirían
 * el nombre y se pisarían entre ellas.
 *
 * Devuelve si quedó guardada. No lanza: llegado aquí el análisis ya está hecho y el usuario ya tiene
 * sus cortes; que el disco esté lleno le puede costar volver a analizar mañana, nunca el resultado
 * de hoy.
 */
export async function writeShotCache(path: string, detection: ShotDetection): Promise<boolean> {
  const target = resolve(path);
  const temporary = `${target}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`;
  const document = {
    schemaVersion: SHOT_CACHE_SCHEMA_VERSION,
    createdAt: new Date().toISOString(),
    threshold: detection.threshold,
    fps: detection.fps,
    durationMs: Math.round(detection.durationMs),
    shots: normalizeShots(detection.shots)
  };
  try {
    await mkdir(dirname(target), { recursive: true });
    await writeFile(temporary, `${JSON.stringify(document)}\n`, "utf8");
    await rename(temporary, target);
    return true;
  } catch {
    // El temporal no puede quedarse ahí: nadie lo va a leer nunca y la pantalla de Disco lo contaría
    // como espacio ocupado sin que el usuario pueda relacionarlo con nada.
    await unlink(temporary).catch(() => undefined);
    return false;
  }
}

/**
 * Barre los temporales que dejó una escritura que no llegó a terminar.
 *
 * El `catch` de `writeShotCache` cubre el error, no el corte: si el proceso muere entre escribir y
 * renombrar, el `.tmp` queda ahí y nadie lo mira nunca más —`readShotCache` sólo abre el nombre
 * final—. Son decenas de kilobytes por incidente, y sin esto la única forma de recuperarlos sería
 * vaciar la categoría entera a mano.
 *
 * Se llama al arrancar y **nunca lanza**: no poder barrer basura no puede impedir que la aplicación
 * abra. Sólo se tocan los temporales de esta caché, y sólo los que llevan más de un día, porque un
 * `.tmp` reciente puede ser el de una escritura viva en otra ventana de la misma instalación.
 */
export async function sweepShotCacheTemporaries(root: string, olderThanMs = 24 * 60 * 60 * 1_000): Promise<number> {
  const directory = shotCacheDirectory(root);
  const names = await readdir(directory).catch(() => null);
  if (!names) return 0;
  const cutoff = Date.now() - Math.max(0, olderThanMs);
  let removed = 0;
  for (const name of names) {
    if (!name.startsWith(SHOT_CACHE_PREFIX) || !name.endsWith(".tmp")) continue;
    const full = join(directory, name);
    const info = await stat(full).catch(() => null);
    if (!info || !info.isFile() || info.mtimeMs > cutoff) continue;
    if (await unlink(full).then(() => true).catch(() => false)) removed += 1;
  }
  return removed;
}
