import { createHash } from "node:crypto";
import { readFile, rename, writeFile } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import { sanitizeBaseName } from "../../../packages/media-core/src/index.js";
import type { WordTiming } from "../../../packages/provider-contracts/src/index.js";
import type { FrozenCue } from "../../../packages/subtitle-core/src/recompose.js";

/**
 * El proyecto de revisión: lo que el usuario decidió a mano, guardado para la próxima vez (P1-04).
 *
 * ## Dónde vive, y por qué ahí
 *
 * **Junto a los subtítulos que describe**, en la carpeta de salida del trabajo, no en `%APPDATA%`.
 * Esa carpeta es la unidad que la gente mueve, respalda, comparte y le manda a un cliente; un
 * proyecto que se quedara en los datos de la aplicación desaparecería en cuanto alguien copiara su
 * trabajo a otro disco, y el usuario no tendría ni forma de saber que existía. Además `retention.json`
 * puede caducar cachés y artefactos: la carpeta de entrega no la toca, y el trabajo manual de una
 * persona no puede depender de una política de limpieza.
 *
 * ## Qué se guarda: las decisiones, no el resultado
 *
 * No se guarda la lista de cues, sino **qué cues fijó el usuario a mano**. La diferencia es lo que
 * hace posible cambiar caracteres por línea sin perder nada: con la lista completa habría que elegir
 * entre respetar los parámetros nuevos o respetar las ediciones, y con las decisiones se pueden las
 * dos cosas —ver `recomposeAroundEdits`—. El resto se vuelve a componer desde las palabras, que
 * siguen en el resultado normalizado.
 *
 * ## Versiones
 *
 * Cada guardado deja una versión con su fecha, su configuración y sus ediciones. Volver a una es
 * volver a esas decisiones, y como la configuración viaja dentro, una versión antigua se reconstruye
 * con el ancho que tenía entonces y no con el de ahora.
 *
 * Se guardan las últimas {@link MAXIMUM_PROJECT_VERSIONS}. Un historial sin tope crece con cada
 * pulsación de guardar sobre un archivo que el usuario nunca va a poder leer entero.
 *
 * ## Nada se aplica a ciegas
 *
 * El proyecto anota la huella de la transcripción. Si se vuelve a transcribir el mismo material —otro
 * motor, otra precisión— las palabras cambian y las ediciones siguen valiendo, porque están ancladas
 * a tiempos y no a números de cue; pero el estudio lo dice en vez de aplicarlas en silencio.
 */

export const PROJECT_SCHEMA_VERSION = 1;

/** Sufijo del archivo. Lleva el nombre del programa porque acaba en la carpeta del cliente. */
export const PROJECT_FILE_SUFFIX = ".sincro-proyecto.json";

/** Cuántas versiones se conservan. Las más viejas se van por abajo. */
export const MAXIMUM_PROJECT_VERSIONS = 20;

const MAXIMUM_PROJECT_BYTES = 32 * 1024 * 1024;
const MAXIMUM_EDITS = 250_000;

/** Un cue que el usuario fijó a mano: su tramo de tiempo y lo que dice. */
export interface ProjectEdit {
  startMs: number;
  endMs: number;
  text: string;
  lines: string[];
}

/** Los parámetros con los que se compuso lo que no está editado a mano. */
export interface ProjectLayout {
  charactersPerLine: number;
  maxLines: number;
  minGapMs: number;
}

export interface ProjectVersion {
  /** ISO 8601. Lo formatea la interfaz, que es la que sabe en qué idioma habla el usuario. */
  savedAt: string;
  layout: ProjectLayout;
  cueCount: number;
  edits: ProjectEdit[];
}

export interface StudioProject {
  schemaVersion: number;
  updatedAt: string;
  layout: ProjectLayout;
  /** Huella de las palabras con las que se hicieron estas ediciones. */
  transcriptDigest: string;
  edits: ProjectEdit[];
  versions: ProjectVersion[];
}

/**
 * Huella de la transcripción.
 *
 * Entran texto y tiempos porque son lo que las ediciones referencian: dos transcripciones con las
 * mismas palabras en los mismos milisegundos son la misma para este propósito, aunque difieran en
 * confianzas o en metadatos del motor.
 */
export function transcriptDigest(words: readonly WordTiming[]): string {
  const hash = createHash("sha256");
  for (const word of words) {
    hash.update(`${Math.round(word.startMs)}:${Math.round(word.endMs)}:${word.text}\n`);
  }
  return hash.digest("hex");
}

/** Dónde va el proyecto de este trabajo. Un archivo por medio y carpeta de salida. */
export function projectPathFor(outputDirectory: string, sourcePath: string): string {
  return join(resolve(outputDirectory), `${sanitizeBaseName(basename(sourcePath))}${PROJECT_FILE_SUFFIX}`);
}

function finite(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function readEdit(value: unknown): ProjectEdit | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const item = value as Record<string, unknown>;
  const startMs = finite(item.startMs);
  const endMs = finite(item.endMs);
  if (startMs === null || endMs === null || endMs <= startMs || startMs < 0) return null;
  if (typeof item.text !== "string" || item.text.trim().length === 0 || item.text.length > 20_000) return null;
  const lines = Array.isArray(item.lines)
    ? item.lines.filter((line): line is string => typeof line === "string" && line.length <= 20_000)
    : [];
  return {
    startMs: Math.round(startMs),
    endMs: Math.round(endMs),
    text: item.text,
    // Sin líneas guardadas se usa el texto entero: una línea larga se ve mal, pero inventar un
    // reparto sería cambiar lo que el usuario escribió.
    lines: lines.length > 0 ? lines : [item.text]
  };
}

function readLayout(value: unknown): ProjectLayout | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const item = value as Record<string, unknown>;
  const charactersPerLine = finite(item.charactersPerLine);
  const maxLines = finite(item.maxLines);
  const minGapMs = finite(item.minGapMs);
  if (charactersPerLine === null || maxLines === null || minGapMs === null) return null;
  if (charactersPerLine < 1 || maxLines < 1 || minGapMs < 0) return null;
  return {
    charactersPerLine: Math.round(charactersPerLine),
    maxLines: Math.round(maxLines),
    minGapMs: Math.round(minGapMs)
  };
}

function readEdits(value: unknown): ProjectEdit[] {
  if (!Array.isArray(value) || value.length > MAXIMUM_EDITS) return [];
  return value
    .map(readEdit)
    .filter((edit): edit is ProjectEdit => edit !== null)
    .sort((left, right) => left.startMs - right.startMs);
}

/**
 * Lee el proyecto, o `null` si no hay ninguno o no se puede leer.
 *
 * **Un archivo ilegible no interrumpe la revisión.** Abrir el estudio y encontrarse un error porque
 * un JSON de al lado está roto sería cambiar una pérdida pequeña —las ediciones de la última
 * sesión— por una grande: no poder trabajar. Se devuelve `null` y se sigue desde la transcripción,
 * que es de donde se empezaba antes de que esto existiera.
 */
export async function readProject(path: string): Promise<StudioProject | null> {
  let raw: string;
  try {
    raw = await readFile(resolve(path), "utf8");
  } catch {
    return null;
  }
  if (raw.length > MAXIMUM_PROJECT_BYTES) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const document = parsed as Record<string, unknown>;
  const layout = readLayout(document.layout);
  if (layout === null) return null;
  // Una versión de esquema del futuro se rechaza: leerla a medias produciría un proyecto que parece
  // completo y no lo es, y al guardar se llevaría por delante lo que no supimos leer.
  if (typeof document.schemaVersion !== "number" || document.schemaVersion > PROJECT_SCHEMA_VERSION) {
    return null;
  }
  const versions = Array.isArray(document.versions)
    ? document.versions
        .map((value): ProjectVersion | null => {
          if (!value || typeof value !== "object" || Array.isArray(value)) return null;
          const item = value as Record<string, unknown>;
          const versionLayout = readLayout(item.layout) ?? layout;
          if (typeof item.savedAt !== "string") return null;
          const edits = readEdits(item.edits);
          return {
            savedAt: item.savedAt,
            layout: versionLayout,
            cueCount: finite(item.cueCount) ?? 0,
            edits
          };
        })
        .filter((version): version is ProjectVersion => version !== null)
        .slice(-MAXIMUM_PROJECT_VERSIONS)
    : [];

  return {
    schemaVersion: PROJECT_SCHEMA_VERSION,
    updatedAt: typeof document.updatedAt === "string" ? document.updatedAt : "",
    layout,
    transcriptDigest: typeof document.transcriptDigest === "string" ? document.transcriptDigest : "",
    edits: readEdits(document.edits),
    versions
  };
}

/**
 * Escribe el proyecto sin dejar un archivo a medias.
 *
 * Se escribe a un temporal y se renombra, que en el mismo volumen es atómico. Guardar encima del
 * archivo bueno y quedarse sin batería a mitad dejaría un JSON truncado, y ese archivo es la única
 * copia del trabajo manual de la sesión.
 */
export async function writeProject(path: string, project: StudioProject): Promise<void> {
  const target = resolve(path);
  const temporary = `${target}.${process.pid}.tmp`;
  await writeFile(temporary, `${JSON.stringify(project, null, 2)}\n`, "utf8");
  await rename(temporary, target);
}

/**
 * Las ediciones que hay dentro de una lista de cues del estudio.
 *
 * Vive aquí y no en el proceso principal porque validar es parte de conocer el formato: lo que llega
 * del renderer por el puente se comprueba con exactamente las mismas reglas con las que se lee del
 * disco. Un cue que no pase se descarta —no se corrige, no se aproxima— porque adivinar los tiempos
 * de un subtítulo es peor que perderlo: el descarte se nota al mirar, y una hora mal puesta no.
 */
export function projectEditsFrom(value: unknown): ProjectEdit[] {
  if (!Array.isArray(value) || value.length > MAXIMUM_EDITS) return [];
  return value
    .filter((cue) => (cue as { manuallyEdited?: unknown } | null)?.manuallyEdited === true)
    .map(readEdit)
    .filter((edit): edit is ProjectEdit => edit !== null)
    .sort((left, right) => left.startMs - right.startMs);
}

/** Las ediciones tal como las quiere `recomposeAroundEdits`. */
export function frozenFromEdits(edits: readonly ProjectEdit[]): FrozenCue[] {
  return edits.map((edit) => ({
    startMs: edit.startMs,
    endMs: edit.endMs,
    text: edit.text,
    lines: [...edit.lines]
  }));
}

/**
 * Añade una versión y recorta el historial.
 *
 * La versión guarda **su propia configuración**: volver a una de hace dos semanas tiene que
 * reconstruirla con el ancho de línea que tenía entonces, no con el de hoy. Sin eso, «volver» daría
 * un resultado que nunca existió.
 */
export function withNewVersion(
  project: StudioProject,
  version: ProjectVersion
): StudioProject {
  return {
    ...project,
    updatedAt: version.savedAt,
    layout: version.layout,
    edits: version.edits,
    versions: [...project.versions, version].slice(-MAXIMUM_PROJECT_VERSIONS)
  };
}

/** Un proyecto recién estrenado, sin ediciones ni historial. */
export function emptyProject(layout: ProjectLayout, digest: string, now: string): StudioProject {
  return {
    schemaVersion: PROJECT_SCHEMA_VERSION,
    updatedAt: now,
    layout,
    transcriptDigest: digest,
    edits: [],
    versions: []
  };
}
