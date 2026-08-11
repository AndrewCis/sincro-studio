import type { DesktopRetentionPolicy, DesktopStorageCategory } from "../../desktop/src/contracts.js";
import type { StorageCopy } from "./storage-i18n.js";

/**
 * Orden en que se enseñan las categorías de disco.
 *
 * Primero lo que es trabajo del usuario y luego lo regenerable, para que quien busque espacio
 * encuentre antes lo que puede tirar sin perder nada. `queue` va al final porque no se limpia desde
 * aquí y sólo está para que la suma cuadre.
 */
export const STORAGE_CATEGORY_ORDER: readonly DesktopStorageCategory[] = [
  "jobs",
  "artifacts",
  "recordings",
  "link-cache",
  "studio-cache",
  "queue"
];

/** Categorías a las que se les puede poner una edad de caducidad. */
export const RETENTION_CATEGORY_ORDER: readonly Exclude<DesktopStorageCategory, "queue">[] = [
  "link-cache",
  "studio-cache",
  "recordings",
  "artifacts",
  "jobs"
];

/**
 * Categorías cuya caducidad automática destruye trabajo del usuario y no un derivado.
 *
 * Se marcan en la interfaz para que activarlas sea una decisión consciente: perder un checkpoint
 * convierte un trabajo reanudable en uno que hay que repetir entero.
 */
export const PROTECTED_RETENTION_CATEGORIES: readonly Exclude<DesktopStorageCategory, "queue">[] = [
  "jobs",
  "artifacts",
  "recordings"
];

export function storageCategoryLabel(copy: StorageCopy, category: DesktopStorageCategory): string {
  switch (category) {
    case "jobs": return copy.categoryJobs;
    case "artifacts": return copy.categoryArtifacts;
    case "recordings": return copy.categoryRecordings;
    case "link-cache": return copy.categoryLinkCache;
    case "studio-cache": return copy.categoryStudioCache;
    case "queue": return copy.categoryQueue;
  }
}

export function storageCategoryHint(copy: StorageCopy, category: DesktopStorageCategory): string {
  switch (category) {
    case "jobs": return copy.categoryJobsHint;
    case "artifacts": return copy.categoryArtifactsHint;
    case "recordings": return copy.categoryRecordingsHint;
    case "link-cache": return copy.categoryLinkCacheHint;
    case "studio-cache": return copy.categoryStudioCacheHint;
    case "queue": return copy.categoryQueueHint;
  }
}

/**
 * Rellena los marcadores `{n}` y `{size}` de una frase traducida.
 *
 * Las frases llevan marcadores en vez de concatenarse porque el orden de las palabras cambia con el
 * idioma: en japonés el tamaño va detrás del recuento y en español delante.
 */
export function fillStorageSentence(
  template: string,
  values: { n?: number; size?: string; days?: number }
): string {
  return template
    .replace("{n}", values.n === undefined ? "" : String(values.n))
    .replace("{size}", values.size ?? "")
    .replace("{days}", values.days === undefined ? "" : String(values.days));
}

/** Cambia los días de una categoría sin dejar que un campo vacío se convierta en cero por accidente. */
export function withRetentionDays(
  policy: DesktopRetentionPolicy,
  category: Exclude<DesktopStorageCategory, "queue">,
  days: number
): DesktopRetentionPolicy {
  return {
    ...policy,
    days: { ...policy.days, [category]: Math.max(0, Math.min(365, Math.round(days))) }
  };
}
