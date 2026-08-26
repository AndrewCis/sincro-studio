import { resolveMinGap, type MinGapMode } from "../../../packages/subtitle-core/src/index.js";
import type {
  DesktopJobProgress,
  DesktopJobResult,
  DesktopMediaInspection,
  StartLocalJobRequest
} from "../../desktop/src/contracts.js";

export type ExportQueueStatus = "pending" | "running" | "paused" | "completed" | "failed";

/** Los tres campos de una petición que deciden con qué separación se compone. */
export type MinGapRequestFields = Pick<StartLocalJobRequest, "minGapMs" | "minGapMode" | "projectFrameRate">;

/**
 * Separación con la que compone —o compuso— una petición concreta, en milisegundos.
 *
 * Es la misma resolución que hace el proceso principal, con los mismos datos: el modo y la cadencia
 * forzada de la petición, y la cadencia que quedó guardada al inspeccionar el medio. La interfaz la
 * necesita en dos sitios y en los dos por la misma razón: **enseñar el número del campo manual
 * cuando el trabajo no se compuso con él sería mentir**. Al abrir a revisar un trabajo entregado en
 * automático a 24 fps con 83 ms, pasar los 80 del campo manual movería los OUT ya entregados; en la
 * fila de la cola, enseñaría 80 para un trabajo que va a componer a 83.
 *
 * Una petición ausente o anterior a los modos cae en el valor por defecto del compositor, que es
 * exactamente con el que se compuso.
 */
export function resolveRequestMinGapMs(
  request: MinGapRequestFields | null | undefined,
  inspection: Pick<DesktopMediaInspection, "frameRate"> | null | undefined
): number {
  return resolveMinGap({
    mode: request?.minGapMode,
    projectFrameRate: request?.projectFrameRate,
    minGapMs: request?.minGapMs,
    mediaFrameRate: inspection?.frameRate ?? null
  }).minGapMs;
}

/**
 * Los campos de separación que la interfaz mete en una petición nueva.
 *
 * Los tres viajan juntos o no viaja ninguno: con sólo `minGapMs`, el proceso principal lee una
 * petición sin modo —que por compatibilidad significa «no consultes la cadencia»— y compone con los
 * milisegundos del control aunque el usuario haya elegido automático. Es decir: el selector de modo
 * quedaría pintado y sin efecto.
 */
export function minGapRequestFields(settings: {
  minGapMs: number;
  minGapMode: MinGapMode;
  projectFrameRate: number | null;
}): MinGapRequestFields {
  return {
    minGapMs: settings.minGapMs,
    minGapMode: settings.minGapMode,
    projectFrameRate: settings.projectFrameRate
  };
}

/**
 * Lo que cambia en una fila de la cola cuando el usuario escribe los milisegundos a mano.
 *
 * Fijar el modo es la mitad del cambio, no un detalle: si la fila estaba en automático, escribir
 * 120 sin declarar «manual» deja la petición con unos milisegundos que nadie va a mirar, porque la
 * cadencia del medio sigue mandando. El usuario mueve el control, ve el número y el archivo sale
 * con otro.
 */
export function manualMinGapPatch(minGapMs: number): Pick<StartLocalJobRequest, "minGapMs" | "minGapMode"> {
  return { minGapMs, minGapMode: "manual" };
}

export interface ExportQueueItem {
  id: string;
  inspection: DesktopMediaInspection;
  request: StartLocalJobRequest;
  status: ExportQueueStatus;
  progress: DesktopJobProgress | null;
  result: DesktopJobResult | null;
  error: string;
}

export function createExportQueueItem(
  id: string,
  inspection: DesktopMediaInspection,
  request: StartLocalJobRequest
): ExportQueueItem {
  return {
    id,
    inspection,
    request,
    status: "pending",
    progress: null,
    result: null,
    error: ""
  };
}

export function replaceExportQueueItemRequest(
  item: ExportQueueItem,
  request: StartLocalJobRequest
): ExportQueueItem {
  return {
    ...item,
    request: {
      ...request,
      exportSettings: { ...request.exportSettings }
    },
    status: "pending",
    progress: null,
    result: null,
    error: ""
  };
}

export function exportQueueCounts(items: readonly ExportQueueItem[]): Record<ExportQueueStatus, number> {
  return items.reduce<Record<ExportQueueStatus, number>>((counts, item) => {
    counts[item.status] += 1;
    return counts;
  }, { pending: 0, running: 0, paused: 0, completed: 0, failed: 0 });
}

export interface SequentialQueueHooks {
  shouldStop?(): boolean;
  onStart?(item: ExportQueueItem): void;
  onSuccess?(item: ExportQueueItem, result: DesktopJobResult): void;
  onFailure?(item: ExportQueueItem, error: unknown): void;
}

/**
 * Runs one export at a time. A failed item is reported and the next item may run,
 * while shouldStop allows the UI to halt before starting another model job.
 */
export async function runSequentialExportQueue(
  items: readonly ExportQueueItem[],
  execute: (item: ExportQueueItem) => Promise<DesktopJobResult>,
  hooks: SequentialQueueHooks = {}
): Promise<void> {
  for (const item of items) {
    if (hooks.shouldStop?.()) break;
    hooks.onStart?.(item);
    try {
      const result = await execute(item);
      hooks.onSuccess?.(item, result);
    } catch (error) {
      hooks.onFailure?.(item, error);
    }
  }
}
