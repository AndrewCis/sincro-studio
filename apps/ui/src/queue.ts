import type {
  DesktopJobProgress,
  DesktopJobResult,
  DesktopMediaInspection,
  StartLocalJobRequest
} from "../../desktop/src/contracts.js";

export type ExportQueueStatus = "pending" | "running" | "completed" | "failed";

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
  }, { pending: 0, running: 0, completed: 0, failed: 0 });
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
