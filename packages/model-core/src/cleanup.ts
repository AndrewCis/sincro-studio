/**
 * Reparación y limpieza de la caché de modelos.
 *
 * Nada borra directamente. Se construye un plan que dice exactamente qué se eliminaría y cuánto
 * espacio libera, y ejecutarlo exige una confirmación explícita. El motivo está escrito en el
 * runbook: la caché puede ocupar decenas de gigabytes y tardar horas en recuperarse, así que un
 * borrado accidental cuesta caro. Es la misma forma que ya tienen las exportaciones (D-014).
 *
 * Además, ninguna ruta se elimina sin comprobar antes que está dentro de la caché. Una entrada
 * inesperada en un manifiesto no puede convertirse en un borrado fuera de su carpeta.
 */

import { readdir, rm, stat } from "node:fs/promises";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import {
  inspectModel,
  isWeightFile,
  repositoryCacheDirectory,
  type ModelDescriptor,
  type ModelState
} from "./index.js";

export type RemovalReason = "incomplete-download" | "corrupted-weight" | "full-removal";

export interface RemovalItem {
  path: string;
  sizeBytes: number;
  reason: RemovalReason;
}

export interface CleanupPlan {
  modelId: string;
  repository: string;
  items: readonly RemovalItem[];
  freedBytes: number;
  /** Cierto cuando aplicar el plan deja la ruta local inutilizable hasta volver a descargar. */
  removesRequiredModel: boolean;
  detail: string;
}

export class CleanupRefusedError extends Error {
  readonly code: "not_confirmed" | "outside_cache";

  constructor(message: string, code: CleanupRefusedError["code"]) {
    super(message);
    this.name = "CleanupRefusedError";
    this.code = code;
  }
}

/**
 * Comprueba que una ruta está dentro de la caché. Se resuelve antes de comparar para que `..` y
 * los enlaces relativos no puedan escaparse.
 */
export function isInsideCache(cacheRoot: string, candidate: string): boolean {
  const root = resolve(cacheRoot);
  const target = resolve(candidate);
  if (root === target) return false;
  const difference = relative(root, target);
  return difference.length > 0 && !difference.startsWith("..") && !isAbsolute(difference);
}

export function summarisePlan(items: readonly RemovalItem[]): { freedBytes: number; detail: string } {
  const freedBytes = items.reduce((total, item) => total + item.sizeBytes, 0);
  if (items.length === 0) return { freedBytes: 0, detail: "No hay nada que eliminar." };
  const incomplete = items.filter((item) => item.reason === "incomplete-download").length;
  const corrupted = items.filter((item) => item.reason === "corrupted-weight").length;
  const parts: string[] = [];
  if (incomplete > 0) parts.push(`${incomplete} descarga(s) sin terminar`);
  if (corrupted > 0) parts.push(`${corrupted} archivo(s) de pesos dañados`);
  if (parts.length === 0) parts.push(`${items.length} archivo(s)`);
  return { freedBytes, detail: `Se eliminarán ${parts.join(" y ")}.` };
}

async function collectFiles(directory: string): Promise<{ path: string; sizeBytes: number }[]> {
  const entries = await readdir(directory, { withFileTypes: true, recursive: true }).catch(() => null);
  if (!entries) return [];
  const files: { path: string; sizeBytes: number }[] = [];
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const parent = (entry as { parentPath?: string; path?: string }).parentPath
      ?? (entry as { path?: string }).path
      ?? directory;
    const full = join(parent, entry.name);
    const info = await stat(full).catch(() => null);
    if (info) files.push({ path: full, sizeBytes: info.size });
  }
  return files;
}

/**
 * Plan de reparación: elimina sólo lo que impide que una descarga se complete.
 *
 * Los archivos sanos se conservan a propósito. El motor de descarga los reconoce y no vuelve a
 * pedirlos, así que reparar un modelo de 15 GB al que le falta un archivo cuesta ese archivo y no
 * los 15 GB.
 */
export async function planModelRepair(
  cacheRoot: string,
  descriptor: ModelDescriptor,
  state?: ModelState
): Promise<CleanupPlan> {
  const current = state ?? await inspectModel(cacheRoot, descriptor);
  const root = repositoryCacheDirectory(cacheRoot, descriptor.repository);
  const items: RemovalItem[] = [];

  for (const file of await collectFiles(join(root, "blobs"))) {
    if (file.path.endsWith(".incomplete") && isInsideCache(cacheRoot, file.path)) {
      items.push({ ...file, reason: "incomplete-download" });
    }
  }

  if (current.revision) {
    const snapshot = join(root, "snapshots", current.revision);
    for (const file of await collectFiles(snapshot)) {
      const name = file.path.slice(snapshot.length + 1).split(sep).join("/");
      const isCorrupted = current.corruptedFiles.includes(name)
        || current.corruptedFiles.some((corrupted) => name.endsWith(corrupted));
      if (file.path.endsWith(".incomplete") && isInsideCache(cacheRoot, file.path)) {
        items.push({ ...file, reason: "incomplete-download" });
      } else if (isCorrupted && isWeightFile(name) && isInsideCache(cacheRoot, file.path)) {
        items.push({ ...file, reason: "corrupted-weight" });
      }
    }
  }

  const summary = summarisePlan(items);
  return {
    modelId: descriptor.id,
    repository: descriptor.repository,
    items,
    freedBytes: summary.freedBytes,
    // Reparar nunca deja el modelo peor: lo que se borra es lo que ya estaba inservible.
    removesRequiredModel: false,
    detail: items.length === 0
      ? "No hay restos que limpiar; vuelve a ejecutar la descarga para completar lo que falte."
      : `${summary.detail} Después habrá que descargar sólo esa parte.`
  };
}

/** Plan de eliminación completa de un modelo. */
export async function planModelRemoval(
  cacheRoot: string,
  descriptor: ModelDescriptor
): Promise<CleanupPlan> {
  const root = repositoryCacheDirectory(cacheRoot, descriptor.repository);
  const items: RemovalItem[] = (await collectFiles(root))
    .filter((file) => isInsideCache(cacheRoot, file.path))
    .map((file) => ({ ...file, reason: "full-removal" as const }));
  const freedBytes = items.reduce((total, item) => total + item.sizeBytes, 0);
  const required = descriptor.requirement === "required";
  return {
    modelId: descriptor.id,
    repository: descriptor.repository,
    items,
    freedBytes,
    removesRequiredModel: required && items.length > 0,
    detail: items.length === 0
      ? "Este modelo no está descargado."
      : required
        ? `Se eliminará por completo. ${descriptor.neededFor} Habrá que volver a descargarlo para usar la ruta local.`
        : `Se eliminará por completo. ${descriptor.neededFor}`
  };
}

export interface CleanupResult {
  removedItems: number;
  freedBytes: number;
}

/**
 * Aplica un plan. Exige confirmación explícita y vuelve a comprobar cada ruta contra la caché:
 * un plan podría haberse construido con otra raíz o haber viajado por IPC.
 */
export async function executeCleanupPlan(
  cacheRoot: string,
  plan: CleanupPlan,
  options: { confirmed: boolean }
): Promise<CleanupResult> {
  if (!options.confirmed) {
    throw new CleanupRefusedError(
      "La limpieza necesita confirmación explícita; no se eliminó nada.",
      "not_confirmed"
    );
  }
  for (const item of plan.items) {
    if (!isInsideCache(cacheRoot, item.path)) {
      throw new CleanupRefusedError(
        `El plan incluye una ruta fuera de la caché y se descartó entero: ${item.path}`,
        "outside_cache"
      );
    }
  }

  let removedItems = 0;
  let freedBytes = 0;
  for (const item of plan.items) {
    await rm(item.path, { force: true });
    removedItems += 1;
    freedBytes += item.sizeBytes;
  }

  // Las carpetas vacías que quedan de una eliminación completa no estorban, pero tampoco aportan.
  if (plan.items.some((item) => item.reason === "full-removal")) {
    const root = join(cacheRoot, "hub", `models--${plan.repository.replace(/\//gu, "--")}`);
    if (isInsideCache(cacheRoot, root)) await rm(root, { recursive: true, force: true });
  }

  return { removedItems, freedBytes };
}
