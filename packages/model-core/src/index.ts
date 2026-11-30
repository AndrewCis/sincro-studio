/**
 * Catálogo de modelos locales y estado de la caché.
 *
 * Todo lo que decide si un modelo sirve es puro y se prueba sin disco: la inspección del sistema
 * de archivos se limita a recoger nombres y tamaños, y `deriveModelStatus` decide a partir de eso.
 *
 * La detección se apoya en los pesos, no en el recuento de archivos. Motivo medido, no supuesto:
 * `transformers` descarga sólo lo que necesita, así que un modelo perfectamente sano aparece sin
 * `README.md`, `LICENSE.txt` ni `.gitattributes`; y las entradas de caché más antiguas ni siquiera
 * tienen manifiesto. Exigir el manifiesto completo marcaría como rotos modelos que funcionan.
 */

import { readFile, readdir, stat, statfs } from "node:fs/promises";
import { join } from "node:path";
import {
  LOCAL_ENGINE_ALIGNMENT_MINIMUM_FREE_MEMORY_MIB,
  TRANSCRIPTION_PRECISION_CATALOG
} from "../../provider-contracts/src/index.js";

export * from "./download.js";
export * from "./cleanup.js";

export type ModelPurpose = "transcription" | "alignment" | "translation";
export type ModelRequirement = "required" | "optional";
export type ModelStatus = "ready" | "incomplete" | "missing";

export interface ModelDescriptor {
  id: string;
  repository: string;
  purpose: ModelPurpose;
  /** Tamaño aproximado de descarga, para poder avisar del espacio antes de bajar nada. */
  approximateBytes: number;
  /** Qué deja de funcionar sin él. Se muestra al usuario, así que va en lenguaje llano. */
  neededFor: string;
  requirement: ModelRequirement;
  /** Memoria libre mínima del acelerador para ejecutarlo, cuando aplica. */
  minimumFreeMemoryMiB: number | null;
  license: string;
}

const GIB = 1024 ** 3;

/**
 * Modelos que la ruta local descarga. Silero VAD no está aquí a propósito: viaja dentro del
 * paquete `silero-vad` del entorno Python, no en la caché de Hugging Face.
 *
 * Los tamaños se midieron sobre una caché real el 2 de agosto de 2026.
 */
export const MODEL_CATALOG: readonly ModelDescriptor[] = [
  {
    id: "transcription-cohere",
    repository: "CohereLabs/cohere-transcribe-03-2026",
    purpose: "transcription",
    approximateBytes: Math.round(4.14 * GIB),
    neededFor: "Transcribir en este equipo. Sin él sólo queda la ruta de Azure.",
    requirement: "required",
    // La cifra del modelo depende de con cuántos bits se cargue, así que vive en el catálogo de
    // precisión y no aquí duplicada. Ésta es la de float16, la precisión de fábrica: pico real
    // medido sobre 189 minutos de material, 5.854 MiB. Con una precisión cuantizada el requisito
    // baja, y quien lo resuelve es `transcriptionPrecisionRequirementMiB`.
    minimumFreeMemoryMiB: TRANSCRIPTION_PRECISION_CATALOG.float16.minimumFreeMemoryMiB,
    license: "Apache-2.0"
  },
  {
    id: "alignment-qwen",
    repository: "Qwen/Qwen3-ForcedAligner-0.6B-hf",
    purpose: "alignment",
    approximateBytes: Math.round(1.85 * GIB),
    neededFor: "Calcular el tiempo exacto de cada palabra. Sin él no hay subtítulos sincronizados.",
    requirement: "required",
    // El alineador no se cuantiza y nadie lo ha medido cuantizado, así que su requisito no depende
    // de la precisión: es el suelo que la transcripción cuantizada no puede bajar.
    minimumFreeMemoryMiB: LOCAL_ENGINE_ALIGNMENT_MINIMUM_FREE_MEMORY_MIB,
    license: "Apache-2.0"
  },
  {
    id: "translation-fast",
    // Hy-MT3 desde D-106: con el mismo material traduce el sentido mejor que Hy-MT2 1.8B y tarda
    // la tercera parte. Los pesos, la configuración y el tokenizador suman 3,35 GiB.
    repository: "tencent/Hy-MT3-1.8B",
    purpose: "translation",
    approximateBytes: Math.round(3.35 * GIB),
    neededFor: "Traducir en el perfil rápido.",
    requirement: "optional",
    minimumFreeMemoryMiB: 3_500,
    license: "Apache-2.0"
  },
  {
    id: "translation-quality",
    // Hy-MT3 desde D-106: Hy-MT2 7B cuantizado desplazaba subtítulos —el texto de uno en el de al
    // lado— en la misma prueba en la que éste no. 13,99 GiB de pesos, configuración y tokenizador.
    repository: "tencent/Hy-MT3-7B",
    purpose: "translation",
    approximateBytes: Math.round(14.0 * GIB),
    neededFor: "Traducir con la mejor calidad local. Necesita bastante memoria de GPU.",
    requirement: "optional",
    minimumFreeMemoryMiB: 6_000,
    license: "Apache-2.0"
  },
  {
    id: "translation-compatibility",
    repository: "facebook/m2m100_418M",
    purpose: "translation",
    approximateBytes: Math.round(2.0 * GIB),
    neededFor: "Traducir los pares de idiomas para los que Sincro Studio todavía no usa Hy-MT3.",
    requirement: "optional",
    minimumFreeMemoryMiB: 1_500,
    license: "MIT"
  }
];

/** Extensiones que contienen pesos. Su ausencia es lo que distingue una caché a medias. */
const WEIGHT_EXTENSIONS = [".safetensors", ".bin", ".pt", ".pth", ".onnx", ".gguf"];

export interface SnapshotFile {
  name: string;
  sizeBytes: number;
}

export interface CacheManifest {
  files: Record<string, { size: number }>;
}

export interface ModelState {
  descriptor: ModelDescriptor;
  status: ModelStatus;
  /** Bytes presentes ahora mismo en disco. */
  presentBytes: number;
  /** Revisión a la que está fijada la caché, cuando se conoce. */
  revision: string | null;
  /** Archivos de pesos cuyo tamaño no coincide con el manifiesto. */
  corruptedFiles: readonly string[];
  /** Explicación legible del estado, apta para mostrar tal cual. */
  detail: string;
}

export function isWeightFile(name: string): boolean {
  const lower = name.toLowerCase();
  return WEIGHT_EXTENSIONS.some((extension) => lower.endsWith(extension));
}

/** Lee un manifiesto `trees/<commit>.json` de Hugging Face. Devuelve null si no es utilizable. */
export function parseCacheManifest(raw: unknown): CacheManifest | null {
  if (typeof raw !== "object" || raw === null) return null;
  const files = (raw as { files?: unknown }).files;
  if (typeof files !== "object" || files === null) return null;
  const parsed: Record<string, { size: number }> = {};
  for (const [name, value] of Object.entries(files as Record<string, unknown>)) {
    const size = (value as { size?: unknown })?.size;
    if (typeof size === "number" && Number.isFinite(size)) parsed[name] = { size };
  }
  return Object.keys(parsed).length > 0 ? { files: parsed } : null;
}

export interface ModelInspection {
  snapshot: readonly SnapshotFile[] | null;
  manifest: CacheManifest | null;
  revision: string | null;
  /** Descargas a medias que Hugging Face deja en `blobs/`. */
  incompleteBlobs: number;
}

/**
 * Decide el estado de un modelo. Función pura: recibe lo observado, no toca el disco.
 *
 * Un modelo está listo cuando tiene al menos un archivo de pesos, ninguna descarga a medias y,
 * si hay manifiesto, ningún peso con tamaño distinto del esperado. La ausencia de documentación
 * no cuenta: `transformers` no la descarga.
 */
export function deriveModelStatus(
  descriptor: ModelDescriptor,
  inspection: ModelInspection
): ModelState {
  const base = { descriptor, revision: inspection.revision, corruptedFiles: [] as string[] };

  if (!inspection.snapshot) {
    return { ...base, status: "missing", presentBytes: 0, detail: "No está descargado." };
  }

  const presentBytes = inspection.snapshot.reduce((total, file) => total + file.sizeBytes, 0);
  const weights = inspection.snapshot.filter((file) => isWeightFile(file.name));

  if (inspection.incompleteBlobs > 0) {
    return {
      ...base,
      status: "incomplete",
      presentBytes,
      detail: `Hay ${inspection.incompleteBlobs} descarga(s) sin terminar. Se puede reanudar.`
    };
  }

  if (weights.length === 0) {
    return {
      ...base,
      status: "incomplete",
      presentBytes,
      detail: "Falta el archivo de pesos; sólo se descargaron la configuración y el vocabulario."
    };
  }

  if (inspection.manifest) {
    const corrupted = weights
      .filter((file) => {
        const expected = inspection.manifest?.files[file.name];
        return expected !== undefined && expected.size !== file.sizeBytes;
      })
      .map((file) => file.name);
    if (corrupted.length > 0) {
      return {
        ...base,
        status: "incomplete",
        presentBytes,
        corruptedFiles: corrupted,
        detail: `${corrupted.length} archivo(s) de pesos no coinciden con el tamaño esperado.`
      };
    }
  }

  return { ...base, status: "ready", presentBytes, detail: "Listo para usar." };
}

export interface DownloadPlan {
  models: readonly ModelState[];
  /** Bytes que faltan por descargar, según el tamaño aproximado del catálogo. */
  totalBytes: number;
}

/**
 * Qué hay que descargar de una selección. Un modelo a medias cuenta entero: reanudar puede ahorrar
 * tiempo, pero prometer menos espacio del necesario y quedarse sin disco a mitad es peor.
 */
export function planModelDownloads(
  states: readonly ModelState[],
  selectedIds: readonly string[]
): DownloadPlan {
  const selection = new Set(selectedIds);
  const models = states.filter((state) => selection.has(state.descriptor.id) && state.status !== "ready");
  return {
    models,
    totalBytes: models.reduce((total, state) => total + state.descriptor.approximateBytes, 0)
  };
}

export interface DiskVerdict {
  ok: boolean;
  requiredBytes: number;
  freeBytes: number;
  shortfallBytes: number;
}

/** Margen sobre lo estrictamente necesario: descomprimir y escribir temporales también ocupa. */
export const DISK_SAFETY_MARGIN_BYTES = 2 * GIB;

export function checkDiskSpace(
  requiredBytes: number,
  freeBytes: number,
  marginBytes = DISK_SAFETY_MARGIN_BYTES
): DiskVerdict {
  const total = requiredBytes + marginBytes;
  const shortfallBytes = Math.max(0, total - freeBytes);
  return { ok: shortfallBytes === 0, requiredBytes: total, freeBytes, shortfallBytes };
}

/** Modelos sin los que la ruta local no puede funcionar. */
export function missingRequiredModels(states: readonly ModelState[]): readonly ModelState[] {
  return states.filter((state) => state.descriptor.requirement === "required" && state.status !== "ready");
}

/**
 * Espacio libre en el volumen que contiene la ruta indicada.
 *
 * Devuelve null cuando el sistema no lo reporta. El llamador debe tratar null como "desconocido",
 * nunca como cero: bloquear una descarga porque falta un dato es tan malo como no comprobarlo.
 */
export async function freeDiskBytes(path: string): Promise<number | null> {
  const info = await statfs(path).catch(() => null);
  if (!info) return null;
  const free = Number(info.bavail) * Number(info.bsize);
  return Number.isFinite(free) ? free : null;
}

export function repositoryCacheDirectory(cacheRoot: string, repository: string): string {
  return join(cacheRoot, "hub", `models--${repository.replace(/\//gu, "--")}`);
}

async function readSnapshot(directory: string): Promise<SnapshotFile[] | null> {
  const entries = await readdir(directory, { withFileTypes: true, recursive: true }).catch(() => null);
  if (!entries) return null;
  const files: SnapshotFile[] = [];
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const parent = (entry as { parentPath?: string; path?: string }).parentPath
      ?? (entry as { path?: string }).path
      ?? directory;
    const info = await stat(join(parent, entry.name)).catch(() => null);
    if (info) files.push({ name: entry.name, sizeBytes: info.size });
  }
  return files;
}

/** Observa el disco y delega la decisión en `deriveModelStatus`. */
export async function inspectModel(cacheRoot: string, descriptor: ModelDescriptor): Promise<ModelState> {
  const root = repositoryCacheDirectory(cacheRoot, descriptor.repository);
  const revision = (await readFile(join(root, "refs", "main"), "utf8").catch(() => null))?.trim() || null;
  const snapshot = revision ? await readSnapshot(join(root, "snapshots", revision)) : null;
  const manifestRaw = revision
    ? await readFile(join(root, "trees", `${revision}.json`), "utf8").catch(() => null)
    : null;
  let manifest: CacheManifest | null = null;
  if (manifestRaw) {
    try {
      manifest = parseCacheManifest(JSON.parse(manifestRaw));
    } catch {
      manifest = null;
    }
  }
  const blobs = await readdir(join(root, "blobs")).catch(() => [] as string[]);
  const incompleteBlobs = blobs.filter((name) => name.endsWith(".incomplete")).length;
  return deriveModelStatus(descriptor, { snapshot, manifest, revision, incompleteBlobs });
}

export async function inspectModelCatalog(
  cacheRoot: string,
  catalog: readonly ModelDescriptor[] = MODEL_CATALOG
): Promise<ModelState[]> {
  return Promise.all(catalog.map((descriptor) => inspectModel(cacheRoot, descriptor)));
}
