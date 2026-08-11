import { randomUUID } from "node:crypto";
import { mkdir, open, readFile, rename, stat, unlink } from "node:fs/promises";
import { dirname } from "node:path";
import {
  cloneQcProfile,
  DEFAULT_QC_PROFILE_ID,
  FACTORY_QC_PROFILES,
  findQcProfile,
  normalizeUserQcProfile,
  type QcProfile
} from "../../../packages/subtitle-core/src/index.js";
import type { DesktopQcProfilesSnapshot } from "./contracts.js";
import { redactDiagnosticString } from "./diagnostics.js";

/**
 * Dónde viven los perfiles de QC del usuario (P1-14).
 *
 * No importa `electron` a propósito: la ruta entra por el constructor. Así esto se puede ejecutar en
 * la suite —`main.ts` no se puede cargar en una prueba— y además la CLI, que corre en Node pelado,
 * puede leer el mismo archivo con la misma lectura defensiva en vez de escribir la suya. Dos
 * lecturas distintas del mismo archivo darían dos veredictos distintos sobre el mismo perfil.
 *
 * **En el archivo sólo van los perfiles del usuario.** Los de fábrica son código y se añaden al
 * responder. Si se guardaran, un archivo editado a mano podría redefinir qué mide «Estricto» y el
 * perfil dejaría de significar lo mismo en todas las instalaciones, que es justo lo que lo hace
 * servir como referencia.
 */
export const QC_PROFILE_STORE_SCHEMA = "sincro-qc-profiles";
export const QC_PROFILE_STORE_VERSION = 1;

/**
 * Tope de perfiles del usuario. No es una limitación técnica: es que una lista de cien perfiles ya
 * no se puede elegir con la vista, y sin tope un bucle en la interfaz llenaría el archivo sin que
 * nadie lo notara hasta que el arranque tardara.
 */
export const MAXIMUM_USER_QC_PROFILES = 100;

/**
 * Tope de lectura. Un archivo de ajustes sano ocupa unos pocos kilobytes; leer y analizar cien
 * megabytes en el arranque congelaría la ventana antes de que se pueda enseñar nada, y esa es
 * exactamente la avería que la lectura defensiva existe para no tener.
 */
const MAXIMUM_STORE_BYTES = 1_048_576;

/**
 * En qué estado se encontró el archivo de perfiles.
 *
 * - `ok`: se leyó entero. Puede haber perfiles sueltos descartados; eso lo cuenta `discardedProfileCount`.
 * - `corrupt`: existe y **su contenido** no se pudo interpretar —JSON roto, versión futura,
 *   desmesurado—. Volverá a estar igual dentro de un minuto.
 * - `unavailable`: **ahora mismo no se pudo leer**, y el contenido puede estar perfecto: un
 *   antivirus, un agente de copia de seguridad u otro proceso lo tenía abierto.
 *
 * La diferencia no es cosmética. Un archivo corrupto se aparta con fecha y se reescribe; hacer eso
 * mismo detrás de un EBUSY cambiaría los perfiles buenos del usuario por el único que acaba de
 * guardar. Es la misma disciplina que el resto de este bloque: no dar por sabido lo que no se midió.
 */
export type QcProfileStoreStatus = "ok" | "corrupt" | "unavailable";

export interface QcProfileStoreContent {
  /** Sólo los del usuario, ya normalizados y en el orden del archivo. */
  profiles: QcProfile[];
  selectedProfileId: string;
  /** Perfiles del archivo que no se pudieron leer. Ver `DesktopQcProfilesSnapshot`. */
  discardedProfileCount: number;
  /**
   * Qué pasó al leer. En los dos estados que no son `ok` se degrada a los perfiles de fábrica y se
   * conserva el archivo tal cual; sólo si el contenido era ilegible **y** el usuario guarda algo se
   * aparta a un nombre con fecha, para que su contenido nunca se pierda por haber abierto el programa.
   */
  status: QcProfileStoreStatus;
}

const EMPTY_CONTENT: QcProfileStoreContent = {
  profiles: [],
  selectedProfileId: DEFAULT_QC_PROFILE_ID,
  discardedProfileCount: 0,
  status: "ok"
};

function degraded(status: Exclude<QcProfileStoreStatus, "ok">): QcProfileStoreContent {
  return { ...EMPTY_CONTENT, status };
}

/**
 * Lee el archivo de perfiles sin poder fallar.
 *
 * Un archivo de ajustes ilegible no puede impedir que la aplicación arranque: aquí no se lanza
 * nunca, se degrada a los perfiles de fábrica y se dice en el resultado. **Y no escribe nada**: si
 * leer arreglara el archivo por su cuenta, abrir una versión anterior del programa borraría lo que
 * escribió la siguiente.
 */
export async function readQcProfileStore(path: string): Promise<QcProfileStoreContent> {
  // `ENOENT` es el primer arranque: todavía no hay perfiles y eso no es un fallo. Cualquier otro
  // error deja el archivo sin mirar, y «no se pudo mirar» no es «no hay nada dentro»: dando por
  // buena la segunda lectura, el primer guardado reescribe encima de los perfiles que sí había.
  const info = await stat(path).catch((error: NodeJS.ErrnoException): null | "unavailable" =>
    error.code === "ENOENT" ? null : "unavailable");
  if (info === "unavailable") return degraded("unavailable");
  if (!info) return { ...EMPTY_CONTENT };
  if (!info.isFile() || info.size > MAXIMUM_STORE_BYTES) return degraded("corrupt");
  // Después de un `stat` que funcionó, que la lectura falle es del sistema y no del contenido:
  // el archivo está abierto por otro, o el disco contestó mal. Reintentar puede arreglarlo.
  const raw = await readFile(path, "utf8").catch(() => null);
  if (raw === null) return degraded("unavailable");
  let document: unknown;
  try {
    document = JSON.parse(raw);
  } catch {
    return degraded("corrupt");
  }
  if (!document || typeof document !== "object" || Array.isArray(document)) return degraded("corrupt");
  const source = document as { schema?: unknown; version?: unknown; profiles?: unknown; selectedProfileId?: unknown };
  if (source.schema !== undefined && source.schema !== QC_PROFILE_STORE_SCHEMA) return degraded("corrupt");
  // Una versión futura no se interpreta ni «a ver qué se salva»: el archivo puede significar otra
  // cosa y adivinarlo daría perfiles que miden lo que nadie configuró.
  if (typeof source.version !== "number" || !Number.isInteger(source.version) || source.version > QC_PROFILE_STORE_VERSION) {
    return degraded("corrupt");
  }
  if (!Array.isArray(source.profiles)) return degraded("corrupt");

  const profiles: QcProfile[] = [];
  const seen = new Set<string>();
  let discardedProfileCount = 0;
  for (const candidate of source.profiles) {
    // `normalizeUserQcProfile` es quien decide si un perfil sirve: invalida el perfil entero cuando
    // un límite no se puede leer y rechaza los identificadores de fábrica, así que un archivo
    // editado a mano no puede colar un «factory-strict» con otros números.
    const profile = normalizeUserQcProfile(candidate);
    if (!profile || seen.has(profile.id) || profiles.length >= MAXIMUM_USER_QC_PROFILES) {
      discardedProfileCount += 1;
      continue;
    }
    seen.add(profile.id);
    profiles.push(profile);
  }
  const selected = typeof source.selectedProfileId === "string" ? source.selectedProfileId : "";
  return {
    profiles,
    // Una selección que ya no existe vuelve al predeterminado en vez de quedarse colgando: medir con
    // un perfil que no está en la lista sería medir con algo que el usuario no puede ver ni cambiar.
    selectedProfileId: findQcProfile(selected, profiles) ? selected : DEFAULT_QC_PROFILE_ID,
    discardedProfileCount,
    status: "ok"
  };
}

function storeDocument(content: Pick<QcProfileStoreContent, "profiles" | "selectedProfileId">): string {
  return `${JSON.stringify({
    schema: QC_PROFILE_STORE_SCHEMA,
    version: QC_PROFILE_STORE_VERSION,
    selectedProfileId: content.selectedProfileId,
    profiles: content.profiles
  }, null, 2)}\n`;
}

/**
 * Escritura atómica: temporal en la misma carpeta, volcado a disco y `rename` encima.
 *
 * `rename` sobre el mismo volumen es una sola operación para el sistema de archivos, así que un
 * corte de luz deja el archivo entero anterior o el entero nuevo, nunca medio. Escribir directamente
 * sobre el destino sí dejaría al usuario sin sus perfiles: el archivo se trunca antes de recibir el
 * contenido nuevo.
 *
 * El `sync` no es adorno. Sin él, `rename` puede completarse mientras el contenido del temporal
 * sigue en la caché del sistema, y un corte justo ahí deja un archivo con el nombre bueno y ceros
 * dentro: exactamente el caso que esto existe para evitar.
 */
export async function writeQcProfileStoreAtomically(path: string, payload: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  // Hermano del destino y con nombre único: en la misma carpeta para que el `rename` no cruce de
  // volumen —cruzarlo lo convertiría en copiar y borrar, que ya no es atómico— y único para que dos
  // escrituras simultáneas no se pisen el temporal.
  const temporaryPath = `${path}.${randomUUID()}.tmp`;
  let orphan = false;
  try {
    const handle = await open(temporaryPath, "wx");
    // El archivo ya existe en el disco: desde aquí el `finally` tiene que borrarlo pase lo que pase.
    // Marcarlo después del `sync` sólo cubría el fallo del `rename` y dejaba el temporal para siempre
    // cuando lo que fallaba era el volcado —disco lleno, antivirus, error de E/S—, que es justo
    // cuando el usuario menos necesita basura acumulándose en su carpeta de ajustes.
    orphan = true;
    try {
      await handle.writeFile(payload, "utf8");
      await handle.sync();
    } finally {
      await handle.close();
    }
    await rename(temporaryPath, path);
    orphan = false;
  } finally {
    // Si el `rename` no llegó a hacerse, el destino conserva el contenido anterior y el temporal
    // sobra. Dejarlo ahí iría llenando la carpeta de basura tras cada fallo.
    if (orphan) await unlink(temporaryPath).catch(() => undefined);
  }
}

/**
 * Aparta el archivo anterior en vez de sobrescribirlo, cuando algo de él no se pudo leer.
 *
 * Lo que hay dentro es trabajo del usuario aunque este programa no sepa interpretarlo —puede venir
 * de una versión siguiente, o ser un solo perfil con un número mal escrito—, así que se conserva con
 * fecha y el programa sigue con lo que sí entendió. Sin esto, guardar un perfil nuevo borraba para
 * siempre los que se descartaron al leer, y el usuario podía no haber visto nunca el aviso.
 *
 * Devuelve el nombre del archivo apartado **sin su ruta**: la ruta lleva el nombre del usuario y no
 * puede acabar en un registro (invariante 8).
 */
export async function quarantineQcProfileStore(path: string): Promise<string | null> {
  const marker = new Date().toISOString().replace(/[:.]/gu, "-");
  const quarantinePath = `${path.replace(/\.json$/iu, "")}.ilegible-${marker}.json`;
  const moved = await rename(path, quarantinePath).then(() => true).catch(() => false);
  return moved ? (quarantinePath.split(/[\\/]/u).at(-1) ?? null) : null;
}

/**
 * El aviso que se escribe al apartar el archivo anterior. `kept` es null cuando no se pudo apartar.
 *
 * Es una función aparte para que la frase se pueda probar: decir «se conservó una copia con fecha»
 * cuando el `rename` falló es mentir en el único registro que alguien va a leer el día que le falten
 * sus perfiles, y una mentira dentro de un `console.warn` no la ve ninguna prueba de comportamiento.
 */
export function quarantineNotice(reason: string, kept: string | null): string {
  return kept === null
    ? `${reason}; NO se pudo conservar una copia del archivo anterior.`
    : `${reason}; el archivo anterior se conservó como ${kept}.`;
}

function snapshotOf(content: QcProfileStoreContent): DesktopQcProfilesSnapshot {
  return {
    // Copias, no las constantes: lo que sale de aquí cruza el puente y lo puede tocar cualquiera, y
    // una mutación sobre el perfil de fábrica cambiaría con qué mide el resto de la sesión.
    profiles: [...FACTORY_QC_PROFILES, ...content.profiles].map(cloneQcProfile),
    selectedProfileId: content.selectedProfileId,
    discardedProfileCount: content.discardedProfileCount,
    // Los tres estados se distinguen aquí dentro desde que `readQcProfileStore` separó «roto» de «no
    // se pudo abrir», pero se perdían al cruzar el puente: la interfaz recibía la misma lista corta
    // en los dos casos y sólo quedaba un `console.warn` que en una aplicación empaquetada no lee
    // nadie. Con `unavailable` los perfiles del usuario **siguen existiendo** y hay que decirlo, o
    // los rehará encima de los que ya tiene. Ver `QcProfileStoreStatus`.
    storeStatus: content.status
  };
}

function requestedProfileId(value: unknown): string {
  if (typeof value !== "string" || value.length === 0) throw new TypeError("El identificador de perfil no es válido.");
  return value;
}

function isFactoryProfileId(id: string): boolean {
  return FACTORY_QC_PROFILES.some((profile) => profile.id === id);
}

/**
 * Los perfiles de QC del usuario y cuál está elegido, persistidos entre sesiones.
 *
 * Cada operación es leer, modificar y escribir, y las tres van encadenadas: dos ventanas guardando a
 * la vez leerían el mismo estado y la segunda escribiría encima de la primera sin haberla visto.
 */
export class QcProfileStore {
  #queue: Promise<unknown> = Promise.resolve();

  constructor(readonly path: string) {}

  async snapshot(): Promise<DesktopQcProfilesSnapshot> {
    return this.#serialize(async () => snapshotOf(await this.#read()));
  }

  /** El perfil con el que medir. Lanza si el identificador ya no corresponde a ninguno. */
  async profile(value: unknown): Promise<QcProfile> {
    const id = requestedProfileId(value);
    return this.#serialize(async () => {
      const content = await this.#read();
      const profile = findQcProfile(id, content.profiles);
      if (profile) return cloneQcProfile(profile);
      // «Ya no existe» sería falso cuando lo que pasa es que el archivo no se pudo abrir: el perfil
      // puede seguir ahí. Medir es lo siguiente que va a pasar, y un informe que dice haberse medido
      // con un perfil que no se pudo leer es el aval falso que este bloque entero existe para evitar.
      throw new Error(content.status === "unavailable"
        ? "Los perfiles guardados no se pudieron leer ahora mismo. Vuelve a intentarlo."
        : "Ese perfil de control de calidad ya no existe.");
    });
  }

  /**
   * Crea o reemplaza un perfil del usuario.
   *
   * Lo que llega del renderer es `unknown` y pasa por `normalizeUserQcProfile` antes de tocar el
   * disco: es lo único que separa un archivo de ajustes de un perfil en el que se pueda confiar para
   * medir. De paso, es quien impide que un perfil del usuario se quede con el identificador de uno
   * de fábrica.
   */
  async save(value: unknown): Promise<DesktopQcProfilesSnapshot> {
    const profile = normalizeUserQcProfile(value);
    if (!profile) throw new TypeError("El perfil de control de calidad no es válido.");
    return this.#serialize(async () => {
      const content = await this.#read();
      const existing = content.profiles.findIndex((candidate) => candidate.id === profile.id);
      const profiles = [...content.profiles];
      if (existing >= 0) profiles[existing] = profile;
      else profiles.push(profile);
      if (profiles.length > MAXIMUM_USER_QC_PROFILES) {
        throw new RangeError(`No se pueden guardar más de ${MAXIMUM_USER_QC_PROFILES} perfiles.`);
      }
      // Guardar no cambia la selección: elegir es otra acción y tiene su propio canal. Un guardado
      // que además seleccionara haría que editar un perfil cambiara con qué se está midiendo.
      return this.#commit(content, { profiles, selectedProfileId: content.selectedProfileId });
    });
  }

  async remove(value: unknown): Promise<DesktopQcProfilesSnapshot> {
    const id = requestedProfileId(value);
    if (isFactoryProfileId(id)) throw new Error("Un perfil de fábrica no se puede borrar.");
    return this.#serialize(async () => {
      const content = await this.#read();
      const profiles = content.profiles.filter((profile) => profile.id !== id);
      if (profiles.length === content.profiles.length) throw new Error("Ese perfil de control de calidad ya no existe.");
      return this.#commit(content, {
        profiles,
        // Borrar el perfil elegido devuelve la selección al predeterminado: dejarla apuntando a lo
        // que ya no existe haría que la siguiente medida fallara sin que el usuario tocara nada.
        selectedProfileId: content.selectedProfileId === id ? DEFAULT_QC_PROFILE_ID : content.selectedProfileId
      });
    });
  }

  async select(value: unknown): Promise<DesktopQcProfilesSnapshot> {
    const id = requestedProfileId(value);
    return this.#serialize(async () => {
      const content = await this.#read();
      if (!findQcProfile(id, content.profiles)) throw new Error("Ese perfil de control de calidad ya no existe.");
      return this.#commit(content, { profiles: content.profiles, selectedProfileId: id });
    });
  }

  async #read(): Promise<QcProfileStoreContent> {
    return readQcProfileStore(this.path);
  }

  /** Escribe y devuelve el estado resultante, conservando antes lo que no se pudo leer. */
  async #commit(
    previous: QcProfileStoreContent,
    next: Pick<QcProfileStoreContent, "profiles" | "selectedProfileId">
  ): Promise<DesktopQcProfilesSnapshot> {
    // Sobre lo que no se pudo leer no se escribe. Detrás de un EBUSY o un EACCES lo más probable es
    // un archivo sano que otro proceso tenía abierto un instante; apartarlo y reescribirlo dejaría
    // al usuario con un único perfil donde tenía todos los suyos. Falla y se vuelve a intentar, que
    // es lo que iba a hacer de todos modos.
    if (previous.status === "unavailable") {
      throw new Error("Los perfiles guardados no se pudieron leer, así que no se escribió nada. Vuelve a intentarlo.");
    }
    // Se aparta también cuando sólo se descartaron perfiles sueltos: lo que se va a escribir ya no
    // los lleva, así que sin esta copia guardar un perfil nuevo los borraría para siempre.
    if (previous.status === "corrupt" || previous.discardedProfileCount > 0) {
      const kept = await quarantineQcProfileStore(this.path);
      const reason = previous.status === "corrupt"
        ? "El archivo de perfiles no se pudo interpretar"
        : `Se descartaron ${previous.discardedProfileCount} perfil(es) ilegible(s)`;
      console.warn(`[qc] ${quarantineNotice(reason, kept)}`);
    }
    try {
      await writeQcProfileStoreAtomically(this.path, storeDocument(next));
    } catch (error: unknown) {
      // Un fallo del sistema de archivos trae la ruta entera dentro del mensaje —«EPERM: … rename
      // 'C:\Users\…'»— y este mensaje cruza el puente hasta la interfaz. Se cuenta qué pasó con el
      // nombre del usuario tapado, igual que `describeJobStoreFailure` (invariante 8).
      const detail = error instanceof Error ? error.message : String(error);
      throw new Error(`No se pudieron guardar los perfiles: ${redactDiagnosticString(detail)}`);
    }
    // `status: "ok"` no es optimismo: el archivo entero se acaba de reescribir con esto dentro, así
    // que el estado que sale por el puente describe lo que hay en el disco ahora y no lo que había al
    // leer. `discardedProfileCount` sí es el de antes: es lo que se apartó y el usuario debe verlo.
    return snapshotOf({ ...next, discardedProfileCount: previous.discardedProfileCount, status: "ok" });
  }

  async #serialize<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.#queue.then(operation, operation);
    // La cola no puede quedarse en rechazada: si una operación falla, la siguiente tiene que correr.
    this.#queue = result.catch(() => undefined);
    return result;
  }
}
