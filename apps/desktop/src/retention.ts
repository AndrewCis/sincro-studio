/**
 * Uso de disco, limpieza por categoría y política de caducidad (P1-11).
 *
 * El producto se vende como «todo local» y hasta aquí acumulaba material del usuario
 * indefinidamente sin decírselo: la auditoría de seguridad (§6 de SECURITY_AND_RELEASE) lo dejó
 * anotado como lo que hay que cerrar antes de cobrar. Este módulo mide lo acumulado y prepara la
 * limpieza; no la ejecuta por su cuenta.
 *
 * Cuatro reglas gobiernan todo lo que hay debajo:
 *
 * 1. **Nada se borra sin plan y confirmación.** Es el mismo patrón de `model-core/cleanup.ts`: una
 *    función pura dice qué se eliminaría y cuánto libera, y otra lo ejecuta sólo si se confirma.
 * 2. **Un artefacto al que se refiera un trabajo de la cola no es basura.** Un checkpoint o un
 *    `normalized.json` de un trabajo que sigue en la cola es trabajo del usuario: perderlo convierte
 *    un trabajo reanudable en uno que hay que repetir entero. Se marca aparte en el plan y sólo
 *    entra si el usuario lo pide expresamente, nunca por la política automática.
 * 3. **La cola de SQLite no es la única fuente de verdad de lo que está en uso.** Un trabajo puede
 *    estar corriendo ahora mismo sin ninguna fila en la cola —la interfaz llama a `startLocalJob`
 *    directamente, y el puente NLE también—, y la fila de un trabajo en curso tiene prohibido
 *    llevar resultado, así que su carpeta de `artifacts/` no se puede reconocer desde la cola por
 *    mucho que se mire. Quien sabe qué está vivo es el proceso principal: por eso existe
 *    `ActiveWorkRegistry` y por eso la retención lo consulta **además** de la cola. Lo que un
 *    trabajo vivo usa no se ofrece ni con casilla: borrarlo no pierde trabajo pasado, mata el
 *    trabajo en marcha con un ENOENT a mitad de camino.
 * 4. **Ninguna ruta absoluta sale de aquí hacia el renderer** (invariante 8): las rutas de
 *    `%APPDATA%` llevan el nombre del usuario. Los planes viajan por IPC como números y códigos de
 *    categoría, y el proceso principal los vuelve a construir para ejecutarlos.
 *
 * El recorrido es asíncrono y cede el turno cada pocos elementos a propósito. `artifacts/` de un
 * usuario con meses de trabajo puede tener miles de archivos, y medirlo con las variantes `Sync`
 * congelaría la ventana entera mientras se hace.
 */

import { createHash } from "node:crypto";
import { readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { basename, isAbsolute, join, relative, resolve } from "node:path";
import { setImmediate as yieldToEventLoop } from "node:timers/promises";
import type {
  DesktopQueueItemRecord,
  DesktopStoragePlan,
  DesktopStorageUsage,
  StartLocalJobRequest
} from "./contracts.js";

/** Categorías de almacenamiento que la pantalla de mantenimiento sabe medir. */
export const STORAGE_CATEGORIES = [
  "jobs",
  "artifacts",
  "recordings",
  "link-cache",
  "studio-cache",
  "queue"
] as const;

export type StorageCategory = (typeof STORAGE_CATEGORIES)[number];

/**
 * Categorías que se pueden limpiar desde esta pantalla.
 *
 * `queue` se mide pero no se limpia aquí: la cola se vacía desde la propia cola, donde el usuario ve
 * qué trabajos está tirando. Un botón que borrase el `.sqlite` desde Configuración destruiría esa
 * lista sin enseñarla.
 */
export const CLEANABLE_CATEGORIES = [
  "jobs",
  "artifacts",
  "recordings",
  "link-cache",
  "studio-cache"
] as const;

export type CleanableCategory = (typeof CLEANABLE_CATEGORIES)[number];

export function isStorageCategory(value: unknown): value is StorageCategory {
  return typeof value === "string" && (STORAGE_CATEGORIES as readonly string[]).includes(value);
}

export function isCleanableCategory(value: unknown): value is CleanableCategory {
  return typeof value === "string" && (CLEANABLE_CATEGORIES as readonly string[]).includes(value);
}

/** Carpeta de `%APPDATA%\Sincro Studio` donde vive cada categoría. */
const CATEGORY_DIRECTORY: Record<CleanableCategory, string> = {
  jobs: "jobs",
  artifacts: "artifacts",
  recordings: "recordings",
  "link-cache": "link-cache",
  "studio-cache": "studio-cache"
};

/**
 * Archivos de la cola. WAL y SHM acompañan al `.sqlite` desde que el almacén abre en modo WAL, y el
 * `-wal` puede ser el grande de los tres, así que enseñar sólo el `.sqlite` mentiría sobre el uso.
 */
const QUEUE_FILES = ["sincro-studio.sqlite", "sincro-studio.sqlite-wal", "sincro-studio.sqlite-shm"];

export function categoryDirectory(root: string, category: CleanableCategory): string {
  return join(resolve(root), CATEGORY_DIRECTORY[category]);
}

export interface StorageEntry {
  category: StorageCategory;
  /** Nombre de la entrada de primer nivel: la huella del trabajo, el identificador del artefacto… */
  name: string;
  /** Ruta absoluta. Se queda en el proceso principal; nunca cruza el IPC. */
  path: string;
  bytes: number;
  fileCount: number;
  /**
   * Lo más reciente entre la propia entrada y todo lo que hay dentro, en milisegundos epoch.
   *
   * Se toma el máximo y no la fecha de la carpeta a secas porque la caducidad se mide contra la
   * última vez que ese material cambió. Quedarse con el máximo es además el lado seguro del error:
   * ante la duda, la entrada parece más nueva y sobrevive.
   */
  modifiedMs: number;
  /** Cierto cuando un trabajo de la cola depende de esta entrada. */
  referenced: boolean;
  /**
   * Cierto cuando un trabajo **en marcha** la está usando ahora mismo.
   *
   * Es distinto de `referenced` y por eso no comparte campo: lo referido por la cola es trabajo
   * pasado que el usuario puede decidir tirar, y lo que está en uso no se puede ofrecer de ninguna
   * manera —ni con casilla— porque borrarlo revienta el trabajo en curso con un ENOENT.
   */
  inUse: boolean;
}

export interface StorageCategoryUsage {
  category: StorageCategory;
  bytes: number;
  entries: number;
  referencedEntries: number;
  referencedBytes: number;
  /** Modificación más antigua de la categoría; sirve para explicar qué caducaría. */
  oldestModifiedMs: number | null;
  /** Cierto cuando el recorrido se detuvo en el tope: los bytes son un mínimo, no el total. */
  partial: boolean;
}

export interface StorageScan {
  entriesByCategory: Record<StorageCategory, StorageEntry[]>;
  usage: StorageCategoryUsage[];
  totalBytes: number;
  partial: boolean;
}

export interface StorageScanOptions {
  /**
   * Tope de entradas de primer nivel por categoría. No es una optimización: es el freno que impide
   * que una carpeta descontrolada convierta «abrir Configuración» en varios minutos de disco.
   */
  maximumEntries?: number;
  /** Cada cuántos archivos se devuelve el turno al bucle de eventos. */
  yieldEvery?: number;
  signal?: AbortSignal | undefined;
}

const DEFAULT_MAXIMUM_ENTRIES = 5_000;
const DEFAULT_YIELD_EVERY = 256;

/**
 * Huella de la carpeta reanudable de un trabajo.
 *
 * Vive aquí y no en `main.ts` porque los dos lados tienen que coincidir exactamente: quien crea el
 * checkpoint y quien decide si sobra. Si divergen, la limpieza no reconoce como referido el
 * checkpoint de un trabajo vivo y lo ofrece como basura — el fallo exacto que este item existe para
 * evitar, y que no se vería hasta que alguien perdiera tres horas de transcripción.
 */
export function jobCheckpointName(
  request: Pick<
    StartLocalJobRequest,
    "sourcePath" | "sourceUrl" | "provider" | "trackOrdinal" | "channelIndex" | "locale" | "startSeconds"
  >,
  source: { sizeBytes: number; modifiedMs: number }
): string {
  const sourceIdentity = request.sourceUrl ?? resolve(request.sourcePath).toLocaleLowerCase("en-US");
  return createHash("sha256").update(JSON.stringify({
    sourceIdentity,
    sizeBytes: source.sizeBytes,
    modifiedMs: request.sourceUrl ? null : Math.round(source.modifiedMs),
    provider: request.provider,
    trackOrdinal: request.trackOrdinal,
    channelIndex: request.channelIndex,
    locale: request.locale,
    startSeconds: request.startSeconds ?? 0
  })).digest("hex");
}

export interface QueueReferences {
  /** Carpetas de `jobs/` que pertenecen a un trabajo de la cola. */
  jobDirectories: ReadonlySet<string>;
  /**
   * Falso cuando algún trabajo **sin terminar** de la cola no se pudo situar, normalmente porque su
   * medio ya no está donde estaba. En ese estado no se puede afirmar que ninguna carpeta de `jobs/`
   * sobre, así que todas se tratan como referidas.
   */
  jobDirectoriesComplete: boolean;
  /** Carpetas de `artifacts/` de trabajos que siguen en la cola. */
  artifactDirectories: ReadonlySet<string>;
  /**
   * Medios en uso por la cola: grabaciones finalizadas y descargas de enlaces. Se comparan en
   * minúsculas porque Windows no distingue mayúsculas en las rutas.
   */
  mediaPaths: ReadonlySet<string>;
  /** Cuántos trabajos sin terminar no se pudieron situar; la interfaz lo dice en vez de callarlo. */
  unresolvedJobs: number;
}

export const EMPTY_QUEUE_REFERENCES: QueueReferences = {
  jobDirectories: new Set(),
  jobDirectoriesComplete: true,
  artifactDirectories: new Set(),
  mediaPaths: new Set(),
  unresolvedJobs: 0
};

/**
 * Forma comparable de una ruta: absoluta, con separadores uniformes y en minúsculas.
 *
 * Windows no distingue mayúsculas y mezcla los dos separadores, así que comparar el texto crudo deja
 * pasar como «no referida» una grabación que la cola sí usa.
 */
function comparablePath(path: string): string {
  return resolve(path).replace(/\\/gu, "/").toLocaleLowerCase("en-US");
}

/**
 * Lo que un trabajo **vivo** está usando ahora mismo, según el proceso principal.
 *
 * No sale de la cola: sale de quien arranca los trabajos. Es lo único que sabe que existe un
 * `artifacts/<jobId>` recién creado para un trabajo que todavía no tiene resultado, o que hay un
 * `jobs/<huella>` reanudándose para un trabajo que nunca llegó a escribirse en SQLite.
 */
export interface ActiveWork {
  /** Rutas absolutas en forma comparable. */
  paths: ReadonlySet<string>;
  /**
   * Falso cuando hay un trabajo vivo cuyas rutas todavía no se conocen.
   *
   * Entre «este trabajo arrancó» y «estas son sus carpetas» hay un `stat` del medio de por medio, y
   * en ese hueco el checkpoint que está a punto de reanudar ya existe en disco. Declarar la duda es
   * lo que permite proteger sin saber qué proteger, igual que hace `jobDirectoriesComplete`.
   */
  complete: boolean;
}

export const NO_ACTIVE_WORK: ActiveWork = { paths: new Set(), complete: true };

/** Empaqueta rutas sueltas —una grabación abierta, una descarga en curso— como trabajo vivo. */
export function activeWorkOf(paths: Iterable<string>): ActiveWork {
  return { paths: new Set([...paths].map(comparablePath)), complete: true };
}

export function mergeActiveWork(...works: readonly ActiveWork[]): ActiveWork {
  const paths = new Set<string>();
  let complete = true;
  for (const work of works) {
    for (const path of work.paths) paths.add(path);
    complete &&= work.complete;
  }
  return { paths, complete };
}

/** Permiso de uso de un trabajo concreto. Se suelta una vez y da igual cuántas veces se pida. */
export interface ActiveWorkLease {
  /** Declara rutas que este trabajo está usando. Se puede llamar varias veces. */
  use(...paths: readonly string[]): void;
  /** Suelta el permiso. Idempotente: el `finally` que lo llama puede correr dos veces. */
  release(): void;
}

/**
 * Registro en memoria de los trabajos vivos y sus rutas.
 *
 * Dos decisiones que parecen detalles y no lo son:
 *
 * - **`begin` devuelve el permiso en vez de aceptar rutas.** Así no hay forma de declarar una ruta
 *   sin haber abierto antes el permiso que alguien va a soltar, que es como se fabrica una entrada
 *   inmortal: una ruta protegida para siempre es basura que el usuario no puede limpiar nunca.
 * - **Vive en memoria y muere con el proceso.** Un registro persistido sobreviviría a un cierre
 *   inesperado y dejaría marcada como «en uso» la carpeta de un trabajo que ya no existe. Al
 *   arrancar, lo vivo es exactamente lo que este proceso arranque.
 */
export class ActiveWorkRegistry {
  readonly #leases = new Map<string, Set<string>>();

  begin(id: string): ActiveWorkLease {
    if (!this.#leases.has(id)) this.#leases.set(id, new Set());
    return {
      use: (...paths: readonly string[]) => {
        // Sólo se añade a un permiso abierto: una llamada tardía, después de soltarlo, dejaría
        // protegida para siempre la carpeta de un trabajo que ya terminó.
        const lease = this.#leases.get(id);
        if (!lease) return;
        for (const path of paths) lease.add(comparablePath(path));
      },
      release: () => {
        this.#leases.delete(id);
      }
    };
  }

  /** Cuántos trabajos vivos hay. Sirve para comprobar en pruebas que nada se queda colgado. */
  get size(): number {
    return this.#leases.size;
  }

  snapshot(): ActiveWork {
    const paths = new Set<string>();
    let complete = true;
    for (const lease of this.#leases.values()) {
      if (lease.size === 0) complete = false;
      for (const path of lease) paths.add(path);
    }
    return { paths, complete };
  }
}

/**
 * Cierto cuando la entrada la está usando un trabajo vivo.
 *
 * Protege en las dos direcciones —la ruta viva dentro de la entrada y la entrada dentro de la ruta
 * viva— porque `jobs/<huella>` y `artifacts/<jobId>` se registran como carpetas enteras, mientras
 * que el medio de un trabajo por enlace vive una carpeta más adentro de `link-cache/<uuid>`.
 */
export function entryIsInUse(entryPath: string, active: ActiveWork): boolean {
  // La duda protege: si hay un trabajo vivo del que no se sabe qué usa, no se puede afirmar de
  // ninguna entrada que sobre.
  if (!active.complete) return true;
  const target = comparablePath(entryPath);
  for (const path of active.paths) {
    if (path === target || path.startsWith(`${target}/`) || target.startsWith(`${path}/`)) return true;
  }
  return false;
}

/**
 * Traduce la cola de SQLite a las entradas de disco de las que depende.
 *
 * Un trabajo ya terminado cuyo medio desapareció es normal —el usuario movió el archivo después de
 * entregar— y no debe bloquear la categoría entera. Uno pendiente, en curso o fallido sí: ése es el
 * que todavía puede reanudarse y el que perdería trabajo real.
 */
export async function buildQueueReferences(
  items: readonly DesktopQueueItemRecord[],
  statSource: (path: string) => Promise<{ sizeBytes: number; modifiedMs: number } | null>
): Promise<QueueReferences> {
  const jobDirectories = new Set<string>();
  const artifactDirectories = new Set<string>();
  const mediaPaths = new Set<string>();
  let unresolvedJobs = 0;

  for (const item of items) {
    if (item.result) artifactDirectories.add(basename(resolve(item.result.artifactDirectory)));
    if (item.inspection.sourceType !== "file") mediaPaths.add(comparablePath(item.inspection.path));
    const source = await statSource(item.request.sourcePath).catch(() => null);
    if (source) jobDirectories.add(jobCheckpointName(item.request, source));
    else if (item.status !== "completed") unresolvedJobs += 1;
  }

  return {
    jobDirectories,
    jobDirectoriesComplete: unresolvedJobs === 0,
    artifactDirectories,
    mediaPaths,
    unresolvedJobs
  };
}

/** Cierto cuando la entrada, o algo dentro de ella, lo usa un trabajo de la cola. */
function entryIsReferenced(
  category: CleanableCategory,
  entryPath: string,
  entryName: string,
  references: QueueReferences
): boolean {
  if (category === "jobs") {
    return !references.jobDirectoriesComplete || references.jobDirectories.has(entryName);
  }
  if (category === "artifacts") return references.artifactDirectories.has(entryName);
  // Grabaciones y descargas: la cola guarda la ruta del archivo, que en `link-cache/` está una
  // carpeta más adentro. Basta con que el medio caiga dentro de la entrada para protegerla entera.
  const target = comparablePath(entryPath);
  for (const media of references.mediaPaths) {
    if (media === target || media.startsWith(`${target}/`)) return true;
  }
  return false;
}

interface DirectoryTotals {
  bytes: number;
  fileCount: number;
  modifiedMs: number;
}

/**
 * Suma tamaños dentro de una entrada sin construir antes la lista completa de archivos.
 *
 * `readdir(..., { recursive: true })` materializa el árbol entero en memoria; con `artifacts/` de
 * meses eso es una asignación grande y una pausa larga antes del primer byte contado. Recorriendo
 * carpeta a carpeta el coste se reparte y se puede ceder el turno por el camino.
 */
async function measureEntry(
  entryPath: string,
  counter: { files: number },
  options: Required<Pick<StorageScanOptions, "yieldEvery">> & { signal?: AbortSignal | undefined }
): Promise<DirectoryTotals> {
  const info = await stat(entryPath).catch(() => null);
  if (!info) return { bytes: 0, fileCount: 0, modifiedMs: 0 };
  if (!info.isDirectory()) return { bytes: info.size, fileCount: 1, modifiedMs: info.mtimeMs };

  const totals: DirectoryTotals = { bytes: 0, fileCount: 0, modifiedMs: info.mtimeMs };
  const pending = [entryPath];
  while (pending.length > 0) {
    options.signal?.throwIfAborted();
    const current = pending.pop()!;
    const children = await readdir(current, { withFileTypes: true }).catch(() => []);
    for (const child of children) {
      const childPath = join(current, child.name);
      if (child.isDirectory()) {
        pending.push(childPath);
        continue;
      }
      const childInfo = await stat(childPath).catch(() => null);
      if (!childInfo) continue;
      totals.bytes += childInfo.size;
      totals.fileCount += 1;
      if (childInfo.mtimeMs > totals.modifiedMs) totals.modifiedMs = childInfo.mtimeMs;
      counter.files += 1;
      if (counter.files % options.yieldEvery === 0) await yieldToEventLoop();
    }
  }
  return totals;
}

async function scanCleanableCategory(
  root: string,
  category: CleanableCategory,
  references: QueueReferences,
  active: ActiveWork,
  options: StorageScanOptions,
  counter: { files: number }
): Promise<{ entries: StorageEntry[]; partial: boolean }> {
  const directory = categoryDirectory(root, category);
  const maximumEntries = options.maximumEntries ?? DEFAULT_MAXIMUM_ENTRIES;
  // Nunca cero: `contador % 0` es NaN y dejaría de ceder el turno justo en la carpeta grande.
  const yieldEvery = Math.max(1, options.yieldEvery ?? DEFAULT_YIELD_EVERY);
  const names = await readdir(directory).catch(() => null);
  if (!names) return { entries: [], partial: false };
  const considered = names.slice(0, maximumEntries);
  const entries: StorageEntry[] = [];
  for (const name of considered) {
    options.signal?.throwIfAborted();
    const entryPath = join(directory, name);
    const totals = await measureEntry(entryPath, counter, { yieldEvery, signal: options.signal });
    entries.push({
      category,
      name,
      path: entryPath,
      bytes: totals.bytes,
      fileCount: totals.fileCount,
      modifiedMs: totals.modifiedMs,
      referenced: entryIsReferenced(category, entryPath, name, references),
      inUse: entryIsInUse(entryPath, active)
    });
  }
  return { entries, partial: names.length > considered.length };
}

async function scanQueueFiles(root: string): Promise<StorageEntry[]> {
  const entries: StorageEntry[] = [];
  for (const name of QUEUE_FILES) {
    const path = join(resolve(root), name);
    const info = await stat(path).catch(() => null);
    if (!info) continue;
    entries.push({
      category: "queue",
      name,
      path,
      bytes: info.size,
      fileCount: 1,
      modifiedMs: info.mtimeMs,
      // La cola es, por definición, lo que la cola usa. Marcarla como referida evita que ningún
      // camino futuro la trate como candidata a borrado silencioso.
      referenced: true,
      inUse: true
    });
  }
  return entries;
}

function summariseCategory(category: StorageCategory, entries: readonly StorageEntry[], partial: boolean): StorageCategoryUsage {
  let bytes = 0;
  let referencedEntries = 0;
  let referencedBytes = 0;
  let oldestModifiedMs: number | null = null;
  for (const entry of entries) {
    bytes += entry.bytes;
    // Lo que un trabajo vivo usa se cuenta junto con lo referido por la cola: la pantalla dice
    // «{n} en uso», y para el usuario que mira cuánto espacio puede recuperar las dos cosas son lo
    // mismo. Enseñar cero mientras la limpieza se niega a tocarlo sería contarle otra historia.
    if (entry.referenced || entry.inUse) {
      referencedEntries += 1;
      referencedBytes += entry.bytes;
    }
    if (entry.modifiedMs > 0 && (oldestModifiedMs === null || entry.modifiedMs < oldestModifiedMs)) {
      oldestModifiedMs = entry.modifiedMs;
    }
  }
  return {
    category,
    bytes,
    entries: entries.length,
    referencedEntries,
    referencedBytes,
    oldestModifiedMs,
    partial
  };
}

/**
 * Recorre las carpetas de datos y devuelve bytes por categoría, con lo referido marcado aparte.
 *
 * Ni `references` ni `active` tienen valor por omisión, y es a propósito. Un `EMPTY_QUEUE_REFERENCES`
 * o un `NO_ACTIVE_WORK` implícitos dirían que no hay nada en uso, y quien olvidara pasarlos
 * obtendría un plan que ofrece borrar el trabajo del usuario sin que nada lo advirtiera. Pasarlos
 * vacíos tiene que ser una decisión escrita.
 */
export async function scanStorage(
  root: string,
  references: QueueReferences,
  active: ActiveWork,
  options: StorageScanOptions = {}
): Promise<StorageScan> {
  const counter = { files: 0 };
  const entriesByCategory = {} as Record<StorageCategory, StorageEntry[]>;
  const usage: StorageCategoryUsage[] = [];
  let partial = false;
  for (const category of CLEANABLE_CATEGORIES) {
    const scanned = await scanCleanableCategory(root, category, references, active, options, counter);
    entriesByCategory[category] = scanned.entries;
    partial ||= scanned.partial;
    usage.push(summariseCategory(category, scanned.entries, scanned.partial));
  }
  const queueEntries = await scanQueueFiles(root);
  entriesByCategory.queue = queueEntries;
  usage.push(summariseCategory("queue", queueEntries, false));
  return {
    entriesByCategory,
    usage,
    totalBytes: usage.reduce((total, item) => total + item.bytes, 0),
    partial
  };
}

export interface StorageCleanupPlan {
  mode: "manual" | "automatic";
  categories: readonly CleanableCategory[];
  /** Lo que se eliminaría. */
  items: readonly StorageEntry[];
  /** Lo que se deja en paz por pertenecer a un trabajo de la cola. */
  keptReferenced: readonly StorageEntry[];
  freedBytes: number;
  keptReferencedBytes: number;
  /** Cierto sólo cuando el usuario pidió expresamente incluir lo que la cola usa. */
  includesReferenced: boolean;
}

export class RetentionRefusedError extends Error {
  readonly code: "not_confirmed" | "outside_data_root" | "referenced_by_queue" | "in_use";

  constructor(message: string, code: RetentionRefusedError["code"]) {
    super(message);
    this.name = "RetentionRefusedError";
    this.code = code;
  }
}

function emptyPlan(mode: "manual" | "automatic", categories: readonly CleanableCategory[]): StorageCleanupPlan {
  return {
    mode,
    categories,
    items: [],
    keptReferenced: [],
    freedBytes: 0,
    keptReferencedBytes: 0,
    includesReferenced: false
  };
}

function buildPlan(
  mode: "manual" | "automatic",
  categories: readonly CleanableCategory[],
  candidates: readonly StorageEntry[],
  includeReferenced: boolean
): StorageCleanupPlan {
  const items: StorageEntry[] = [];
  const keptReferenced: StorageEntry[] = [];
  for (const entry of candidates) {
    // `inUse` va primero y no mira la casilla: incluir lo referido es una decisión sobre trabajo
    // pasado que el usuario puede querer tirar, y esto es la carpeta que el trabajo de ahora mismo
    // tiene abierta. No hay forma honesta de ofrecerla.
    if (entry.inUse) keptReferenced.push(entry);
    else if (entry.referenced && !includeReferenced) keptReferenced.push(entry);
    else items.push(entry);
  }
  return {
    mode,
    categories,
    items,
    keptReferenced,
    freedBytes: items.reduce((total, entry) => total + entry.bytes, 0),
    keptReferencedBytes: keptReferenced.reduce((total, entry) => total + entry.bytes, 0),
    includesReferenced: includeReferenced && items.some((entry) => entry.referenced)
  };
}

/**
 * Plan de limpieza de una categoría.
 *
 * Por omisión lo referido por la cola no entra: se aparta en `keptReferenced` para que la interfaz
 * lo enseñe como lo que es, trabajo del usuario, y no como espacio recuperable. Incluirlo exige que
 * quien llama lo pida a propósito, y aun así el borrado vuelve a comprobarlo.
 */
export function planStorageCleanup(
  scan: StorageScan,
  category: CleanableCategory,
  options: { includeReferenced?: boolean } = {}
): StorageCleanupPlan {
  const entries = scan.entriesByCategory[category] ?? [];
  return buildPlan("manual", [category], entries, options.includeReferenced === true);
}

export type AutomaticCategory = CleanableCategory;

export interface RetentionPolicy {
  /** Apagada por defecto: nadie descubre que el programa borró algo suyo por su cuenta. */
  enabled: boolean;
  /** Días de vida por categoría. Cero significa «no caduca nunca». */
  days: Record<AutomaticCategory, number>;
}

export const RETENTION_DAYS_RANGE = { minimum: 1, maximum: 365 } as const;

/**
 * Valores de fábrica.
 *
 * `link-cache` y `studio-cache` traen días porque son derivados regenerables: la descarga se vuelve
 * a bajar y la forma de onda se vuelve a calcular. `jobs`, `artifacts` y `recordings` vienen en cero
 * porque son trabajo del usuario; caducarlos tiene que ser una decisión suya y explícita.
 */
export const DEFAULT_RETENTION_POLICY: RetentionPolicy = {
  enabled: false,
  days: {
    jobs: 0,
    artifacts: 0,
    recordings: 0,
    "link-cache": 7,
    "studio-cache": 30
  }
};

function normalizeDays(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return 0;
  const rounded = Math.round(value);
  if (rounded <= 0) return 0;
  return Math.min(RETENTION_DAYS_RANGE.maximum, Math.max(RETENTION_DAYS_RANGE.minimum, rounded));
}

/** Acepta lo que venga del disco o del IPC y devuelve siempre una política válida. */
export function normalizeRetentionPolicy(value: unknown): RetentionPolicy {
  const input = value && typeof value === "object" && !Array.isArray(value)
    ? value as { enabled?: unknown; days?: unknown }
    : {};
  const days = input.days && typeof input.days === "object" && !Array.isArray(input.days)
    ? input.days as Record<string, unknown>
    : {};
  return {
    enabled: input.enabled === true,
    days: {
      jobs: normalizeDays(days.jobs),
      artifacts: normalizeDays(days.artifacts),
      recordings: normalizeDays(days.recordings),
      "link-cache": normalizeDays(days["link-cache"]),
      "studio-cache": normalizeDays(days["studio-cache"])
    }
  };
}

const DAY_MS = 24 * 60 * 60 * 1_000;

/**
 * Plan de la política automática.
 *
 * Aquí lo referido por la cola no se puede incluir de ninguna manera. No hay un usuario delante para
 * confirmar, así que la única respuesta honesta ante una entrada que la cola usa es dejarla.
 */
export function planAutomaticRetention(
  scan: StorageScan,
  policy: RetentionPolicy,
  nowMs: number
): StorageCleanupPlan {
  if (!policy.enabled) return emptyPlan("automatic", []);
  const categories: CleanableCategory[] = [];
  const candidates: StorageEntry[] = [];
  for (const category of CLEANABLE_CATEGORIES) {
    const days = policy.days[category];
    if (days <= 0) continue;
    const limitMs = days * DAY_MS;
    const expired = (scan.entriesByCategory[category] ?? []).filter((entry) =>
      !entry.referenced && !entry.inUse && entry.modifiedMs > 0 && nowMs - entry.modifiedMs >= limitMs
    );
    if (expired.length === 0) continue;
    categories.push(category);
    candidates.push(...expired);
  }
  return buildPlan("automatic", categories, candidates, false);
}

/** Comprueba que la ruta cae dentro de la carpeta de su categoría, resolviendo antes los `..`. */
export function isInsideCategory(root: string, entry: Pick<StorageEntry, "category" | "path">): boolean {
  const base = entry.category === "queue"
    ? resolve(root)
    : categoryDirectory(root, entry.category as CleanableCategory);
  const difference = relative(base, resolve(entry.path));
  return difference.length > 0 && !difference.startsWith("..") && !isAbsolute(difference);
}

export interface StorageCleanupResult {
  removedItems: number;
  freedBytes: number;
}

/** Lo que está en uso **ahora**, releído justo antes de borrar. */
export interface StorageLiveGuard {
  active: ActiveWork;
  queue: QueueReferences;
}

export interface StorageCleanupExecution {
  confirmed: boolean;
  /**
   * Se invoca dentro del borrado, después de la confirmación y antes de tocar el disco.
   *
   * Es una función y no un valor por un motivo concreto: las banderas que trae el plan se
   * congelaron cuando se midió el disco, y entre esa medición y el borrado hay una confirmación del
   * usuario. Comprobar `item.referenced` es comprobar lo que el propio plan dijo —nunca puede
   * fallar—, así que la única comprobación que protege de verdad es volver a preguntar a la fuente
   * de verdad en el último momento. En ese hueco puede haber arrancado un trabajo que ahora usa
   * justo esa carpeta.
   *
   * No tiene valor por omisión: quien no pueda releer tiene que escribirlo, no olvidarlo.
   */
  live: () => StorageLiveGuard | Promise<StorageLiveGuard>;
}

/**
 * Aplica un plan.
 *
 * Vuelve a comprobar todo lo que el plan afirma, y no porque el plan sea sospechoso: es el sitio
 * donde el criterio de aceptación se hace cumplir de verdad, sea cual sea el camino que trajo el
 * plan hasta aquí. Las comprobaciones congeladas atrapan un plan manipulado; la relectura de `live`
 * atrapa el mundo cambiando bajo los pies.
 */
export async function executeStorageCleanupPlan(
  root: string,
  plan: StorageCleanupPlan,
  options: StorageCleanupExecution
): Promise<StorageCleanupResult> {
  if (!options.confirmed) {
    throw new RetentionRefusedError(
      "La limpieza necesita confirmación explícita; no se eliminó nada.",
      "not_confirmed"
    );
  }
  if (plan.mode === "automatic" && plan.includesReferenced) {
    throw new RetentionRefusedError(
      "La política automática no puede tocar lo que la cola usa.",
      "referenced_by_queue"
    );
  }
  const live = await options.live();
  for (const item of plan.items) {
    if (item.category === "queue") {
      throw new RetentionRefusedError(
        "La cola de trabajos no se vacía desde el mantenimiento de disco.",
        "outside_data_root"
      );
    }
    if (!isInsideCategory(root, item)) {
      throw new RetentionRefusedError(
        `El plan incluye una ruta fuera de la carpeta de datos y se descartó entero: ${item.name}`,
        "outside_data_root"
      );
    }
    if (item.referenced && !(plan.mode === "manual" && plan.includesReferenced)) {
      throw new RetentionRefusedError(
        `El plan incluye algo que un trabajo de la cola necesita y se descartó entero: ${item.name}`,
        "referenced_by_queue"
      );
    }
    // Lo que un trabajo vivo usa se rechaza siempre, venga marcado del plan o lo diga la relectura,
    // y sin importar la casilla: no es trabajo pasado que el usuario elija tirar, es la carpeta que
    // el trabajo en marcha tiene abierta.
    if (item.inUse || entryIsInUse(item.path, live.active)) {
      throw new RetentionRefusedError(
        `El plan incluye algo que un trabajo en marcha está usando y se descartó entero: ${item.name}`,
        "in_use"
      );
    }
    if (
      entryIsReferenced(item.category, item.path, item.name, live.queue)
      && !(plan.mode === "manual" && plan.includesReferenced)
    ) {
      throw new RetentionRefusedError(
        `Un trabajo de la cola pasó a necesitar esto mientras se confirmaba y el plan se descartó entero: ${item.name}`,
        "referenced_by_queue"
      );
    }
  }

  let removedItems = 0;
  let freedBytes = 0;
  for (const item of plan.items) {
    await rm(item.path, { recursive: true, force: true });
    removedItems += 1;
    freedBytes += item.bytes;
  }
  return { removedItems, freedBytes };
}

/**
 * Convierte la medición en lo que puede cruzar el IPC.
 *
 * Existe como función aparte, y no como un objeto literal dentro del manejador, para que se pueda
 * probar que no se cuela ninguna ruta. `%APPDATA%\Users\<nombre>` identifica al usuario y no puede
 * llegar al renderer (invariante 8); el día que alguien añada `path` al payload «para depurar», la
 * prueba lo dice.
 */
export function storageUsagePayload(
  scan: StorageScan,
  references: QueueReferences,
  nowMs: number
): DesktopStorageUsage {
  return {
    categories: scan.usage.map((usage) => ({
      category: usage.category,
      bytes: usage.bytes,
      entries: usage.entries,
      referencedEntries: usage.referencedEntries,
      referencedBytes: usage.referencedBytes,
      oldestModifiedMs: usage.oldestModifiedMs,
      partial: usage.partial,
      cleanable: isCleanableCategory(usage.category)
    })),
    totalBytes: scan.totalBytes,
    unresolvedQueueJobs: references.unresolvedJobs,
    measuredAtMs: nowMs
  };
}

/** Resumen del plan para la interfaz: cuántos y cuánto, nunca dónde. */
export function storagePlanPayload(category: CleanableCategory, plan: StorageCleanupPlan): DesktopStoragePlan {
  return {
    category,
    items: plan.items.length,
    freedBytes: plan.freedBytes,
    keptReferencedItems: plan.keptReferenced.length,
    keptReferencedBytes: plan.keptReferencedBytes,
    includesReferenced: plan.includesReferenced
  };
}

/** Lee la política del disco. Un archivo ausente o roto devuelve la de fábrica, nunca un error. */
export async function readRetentionPolicy(path: string): Promise<RetentionPolicy> {
  const raw = await readFile(path, "utf8").catch(() => null);
  if (raw === null) return DEFAULT_RETENTION_POLICY;
  try {
    return normalizeRetentionPolicy(JSON.parse(raw));
  } catch {
    return DEFAULT_RETENTION_POLICY;
  }
}

export async function writeRetentionPolicy(path: string, policy: RetentionPolicy): Promise<RetentionPolicy> {
  const normalized = normalizeRetentionPolicy(policy);
  await writeFile(path, `${JSON.stringify(normalized, null, 2)}\n`, "utf8");
  return normalized;
}
