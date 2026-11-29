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

export interface ExportQueueGroups {
  /** Pendientes y en pausa, en el orden de la cola: es el orden en que van a correr. */
  waiting: ExportQueueItem[];
  /** Los que fallaron. Van aparte de los terminados porque no salió el archivo. */
  failed: ExportQueueItem[];
  /** Completados, con y sin traducciones caídas: el archivo del original salió en los dos casos. */
  finished: ExportQueueItem[];
}

/**
 * Los grupos del Inicio (D-101): lo que espera, lo que no terminó y lo que terminó.
 *
 * **El que se está enseñando en «Ahora mismo» no entra en ninguno**: repetirlo como una fila más
 * pondría el mismo trabajo dos veces en la pantalla, con dos barras que nunca coincidirían del todo.
 *
 * Y sólo ése: `shownRunningId` es el que de verdad está arriba. Una fila que diga «corriendo» sin
 * estarlo va a «Esperando» en vez de desaparecer. En la aplicación no debería existir —el almacén la
 * devuelve a pendiente al cargar (`job-store.ts`)—, pero si alguna vez existe, esconderla haría que
 * la cabecera contara un archivo que no aparece en ninguna parte. Se vio en la previsualización.
 */
export function exportQueueGroups(items: readonly ExportQueueItem[], shownRunningId: string | null = null): ExportQueueGroups {
  const groups: ExportQueueGroups = { waiting: [], failed: [], finished: [] };
  for (const item of items) {
    if (item.status === "running" && item.id === shownRunningId) continue;
    if (item.status === "pending" || item.status === "paused" || item.status === "running") groups.waiting.push(item);
    else if (item.status === "failed") groups.failed.push(item);
    else if (item.status === "completed") groups.finished.push(item);
  }
  return groups;
}

/**
 * Un trabajo que terminó pero se dejó traducciones por el camino.
 *
 * ## Por qué esto existe y no un estado nuevo de la cola
 *
 * Cuando la transcripción sale y **todas** las traducciones fallan, el trabajo está completo: el
 * SRT del original se escribió y se puede abrir y revisar. Hacerlo fallar habría sido peor de lo
 * que parece —la exportación corre **después** del trabajo, así que un fallo deja la carpeta
 * vacía— y le quitaría al usuario el archivo por el que esperó una hora.
 *
 * Pero enseñar el mismo check verde que un trabajo sin incidencias esconde la noticia, y sobre todo
 * la deja al alcance de «Quitar completados», que barrería la fila junto con las buenas.
 *
 * Un sexto valor en `DesktopQueueStatus` lo resolvería y costaría más de lo que da: nueve archivos
 * comparan el estado —muchos con `!== "completed"`, que pasaría a significar otra cosa en cada
 * sitio—, dos invariantes de `job-store` dicen que sólo un trabajo completado puede tener resultado,
 * y el estado se guarda como texto validado contra un conjunto de cinco: una fila escrita con el
 * valor nuevo y leída por una versión anterior **desaparecería en silencio** de la cola.
 *
 * Así que la distinción se **deriva** del resultado, que ya está en la fila, en vez de guardarse.
 */
export function hasFailedTranslations(result: DesktopJobResult | null): boolean {
  return (result?.translations ?? []).some((outcome) => outcome.failure !== null);
}

/** Las filas completadas que se dejaron alguna traducción. En el orden de la cola. */
export function queueItemsWithFailedTranslations(items: readonly ExportQueueItem[]): ExportQueueItem[] {
  return items.filter((item) => item.status === "completed" && hasFailedTranslations(item.result));
}

/**
 * Deja listas para volver a correr las filas que se dejaron traducciones.
 *
 * Es lo que de verdad le sirve al usuario: cuando el traductor estaba mal configurado, el problema
 * era **uno** y las filas afectadas son veinte. Sin esto habría que tocarlas una por una, porque
 * `runQueue` sólo corre lo pendiente y lo pausado, y ni siquiera una fila fallida se relanza en
 * bloque.
 *
 * **El resultado se pone en `null` a propósito**, y no es una pérdida: el almacén exige que sólo un
 * trabajo completado tenga resultado, y volver a encolar es precisamente dejar de tenerlo. Los
 * archivos siguen en el disco; lo que se pierde hasta que vuelva a correr son los atajos de «abrir
 * carpeta» y «Revisar» de esa fila.
 *
 * La transcripción no se repite: sus bloques están checkpointeados, y en Azure eso además
 * significa que no se vuelve a cobrar.
 */
export function requeueFailedTranslations(items: readonly ExportQueueItem[]): ExportQueueItem[] {
  return items.map((item) => (
    item.status === "completed" && hasFailedTranslations(item.result)
      ? { ...item, status: "pending" as const, progress: null, result: null, error: "" }
      : item
  ));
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
