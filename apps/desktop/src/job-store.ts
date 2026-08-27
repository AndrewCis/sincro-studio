import { mkdirSync } from "node:fs";
import { dirname, isAbsolute, relative, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  isLocalTranslationProfile,
  isTranslationLanguage
} from "../../../packages/translation-core/src/index.js";
import type {
  DesktopAudioTrack,
  DesktopJobResult,
  DesktopMediaInspection,
  DesktopQueueItemRecord,
  DesktopQueueStatus
} from "./contracts.js";
import {
  migrateJobStore,
  type JobStoreMigration,
  type JobStoreMigrationReport
} from "./job-store-migrations.js";
import {
  singularTranslationFields,
  translationOutcomesOf,
  type TranslationOutcome
} from "./translation-targets.js";
import { validateStartLocalJobRequest } from "./validation.js";

const MAXIMUM_QUEUE_ITEMS = 1_000;
const MAXIMUM_JSON_BYTES = 10 * 1024 * 1024;
const QUEUE_STATUSES = new Set<DesktopQueueStatus>(["pending", "running", "paused", "completed", "failed"]);

interface QueueRow {
  id: string;
  inspection_json: string;
  request_json: string;
  status: DesktopQueueStatus;
  result_json: string | null;
  error: string;
}

export interface DesktopJobStoreOptions {
  artifactRoot?: string;
  fallbackOutputRoot?: string;
  /**
   * Registro alternativo de migraciones. En producción no se pasa nunca: existe para
   * que una migración futura se pueda probar contra SQLite de verdad antes de que le
   * toque correr en la máquina del usuario, donde ya no hay marcha atrás.
   */
  migrations?: readonly JobStoreMigration[] | undefined;
  now?: (() => Date) | undefined;
}

function objectValue(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new TypeError(`${label} no es válido.`);
  return value as Record<string, unknown>;
}

function stringValue(value: unknown, label: string, maximum = 32_767): string {
  if (typeof value !== "string" || value.length === 0 || value.length > maximum) {
    throw new TypeError(`${label} no es válido.`);
  }
  return value;
}

function finiteNumber(value: unknown, label: string, minimum = 0): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < minimum) {
    throw new TypeError(`${label} no es válido.`);
  }
  return value;
}

function nullableFiniteNumber(value: unknown, label: string): number | null {
  return value === null ? null : finiteNumber(value, label);
}

function validateAudioTrack(value: unknown): DesktopAudioTrack {
  const track = objectValue(value, "La pista de audio");
  const audioOrdinal = finiteNumber(track.audioOrdinal, "El ordinal de audio");
  if (!Number.isInteger(audioOrdinal)) throw new TypeError("El ordinal de audio no es válido.");
  const channels = nullableFiniteNumber(track.channels, "Los canales");
  if (channels !== null && !Number.isInteger(channels)) throw new TypeError("Los canales no son válidos.");
  const sampleRate = nullableFiniteNumber(track.sampleRate, "La frecuencia de muestreo");
  return {
    audioOrdinal,
    codec: stringValue(track.codec, "El códec", 128),
    channels,
    channelLayout: typeof track.channelLayout === "string" ? track.channelLayout.slice(0, 128) : "",
    sampleRate,
    language: typeof track.language === "string" ? track.language.slice(0, 64) : "",
    title: typeof track.title === "string" ? track.title.slice(0, 512) : "",
    isDefault: track.isDefault === true
  };
}

function validateInspection(value: unknown): DesktopMediaInspection {
  const inspection = objectValue(value, "La inspección del medio");
  const path = stringValue(inspection.path, "La ruta del medio");
  if (!isAbsolute(path)) throw new TypeError("La ruta del medio debe ser absoluta.");
  const sourceType = inspection.sourceType;
  if (sourceType !== "file" && sourceType !== "url" && sourceType !== "recording") {
    throw new TypeError("El tipo de fuente no es válido.");
  }
  let sourceUrl: string | null = null;
  if (inspection.sourceUrl !== null) {
    const parsed = new URL(stringValue(inspection.sourceUrl, "El enlace del medio", 8_192));
    if (parsed.protocol !== "https:") throw new TypeError("El enlace del medio debe usar HTTPS.");
    sourceUrl = parsed.toString();
  }
  if (sourceType === "url" && sourceUrl === null) throw new TypeError("Falta el enlace de la fuente.");
  if (sourceType !== "url" && sourceUrl !== null) throw new TypeError("La fuente local no puede guardar un enlace.");
  if (!Array.isArray(inspection.audioTracks) || inspection.audioTracks.length === 0 || inspection.audioTracks.length > 128) {
    throw new TypeError("Las pistas de audio no son válidas.");
  }
  return {
    path: resolve(path),
    filename: stringValue(inspection.filename, "El nombre del medio", 1_024),
    sizeBytes: finiteNumber(inspection.sizeBytes, "El tamaño del medio"),
    durationMs: finiteNumber(inspection.durationMs, "La duración del medio", 1),
    formatName: stringValue(inspection.formatName, "El formato del medio", 512),
    audioTracks: inspection.audioTracks.map(validateAudioTrack),
    sourceType,
    sourceUrl,
    // Una fila guardada antes de esto no trae cadencia y se lee como null, igual que un archivo de
    // sólo audio: los dos significan «no se sabe» y los dos componen con la separación de siempre.
    // No se filtra por plausibilidad aquí; se guarda lo que dijo el contenedor y es `resolveMinGap`
    // quien decide si actúa sobre ese número.
    frameRate: inspection.frameRate === undefined || inspection.frameRate === null
      ? null
      : finiteNumber(inspection.frameRate, "La cadencia del medio")
  };
}

function samePath(left: string, right: string): boolean {
  const normalize = (path: string) => resolve(path).toLocaleLowerCase("en-US");
  return normalize(left) === normalize(right);
}

function pathWithin(directory: string, path: string): boolean {
  const child = relative(resolve(directory), resolve(path));
  return child === "" || (!child.startsWith("..") && !isAbsolute(child));
}

function validateOptionalOutputPath(value: unknown, directory: string, label: string): string | null {
  if (value === null) return null;
  const path = stringValue(value, label);
  if (!isAbsolute(path) || !pathWithin(directory, path)) throw new TypeError(`${label} no pertenece a su carpeta de salida.`);
  return resolve(path);
}

/** Una ruta que puede faltar y que, si está, tiene que pertenecer a la carpeta de salida. */
function withinOutput(path: string | null, directory: string): boolean {
  return path === null || (isAbsolute(path) && pathWithin(directory, path));
}

/**
 * La lista por idioma tal como se guardó, o `null` cuando esa fila no la trae (P1-05).
 *
 * **Se valida entrada a entrada y lo que no vale se descarta.** Lanzar aquí costaría el elemento
 * entero de la cola —`#readItems` se salta la fila que no valida—, y con él la carpeta reanudable de
 * un trabajo de una hora, por culpa de un idioma mal escrito en el JSON. La entrada que sobra se cae
 * sola y el resto del trabajo sobrevive.
 *
 * Lo demás —idiomas que este programa no conoce, números imposibles, perfiles inventados— ya lo
 * sanea `translationOutcomesOf`, que es la única función que sabe leer esta forma. Aquí sólo se
 * añade lo que ella no puede saber: **a qué carpeta pertenecen las rutas**. Una ruta fuera de la
 * salida del trabajo no se corrige, descarta su idioma: sería anunciarle al usuario como entrega un
 * archivo que está en cualquier otro sitio del disco.
 */
function storedTranslations(
  result: Record<string, unknown>,
  outputDirectory: string
): TranslationOutcome[] | null {
  if (!Array.isArray(result.translations)) return null;
  const outcomes: TranslationOutcome[] = [];
  for (const outcome of translationOutcomesOf({ translations: result.translations })) {
    if (!withinOutput(outcome.srtPath, outputDirectory)) continue;
    if (!withinOutput(outcome.textPath, outputDirectory)) continue;
    outcomes.push({
      ...outcome,
      srtPath: outcome.srtPath === null ? null : resolve(outcome.srtPath),
      textPath: outcome.textPath === null ? null : resolve(outcome.textPath),
      // Los textos de diagnóstico se recortan a lo que admiten sus campos en vez de invalidar la
      // entrada: un motivo de respaldo larguísimo en un archivo tocado a mano no es razón para que
      // el usuario pierda de la lista un idioma que sí tiene traducido en el disco.
      model: outcome.model === null ? null : outcome.model.slice(0, 512),
      fallbackReason: outcome.fallbackReason === null ? null : outcome.fallbackReason.slice(0, 2_000),
      failure: outcome.failure === null ? null : outcome.failure.slice(0, 128)
    });
  }
  return outcomes;
}

function validateResult(value: unknown): DesktopJobResult | null {
  if (value === null) return null;
  const result = objectValue(value, "El resultado del trabajo");
  const outputDirectory = stringValue(result.outputDirectory, "La carpeta de salida");
  const artifactDirectory = stringValue(result.artifactDirectory, "La carpeta de artefactos");
  const normalizedPath = stringValue(result.normalizedPath, "La ruta normalizada");
  if (!isAbsolute(outputDirectory) || !isAbsolute(artifactDirectory) || !isAbsolute(normalizedPath)) {
    throw new TypeError("Las rutas del resultado deben ser absolutas.");
  }
  if (!pathWithin(artifactDirectory, normalizedPath) && !pathWithin(outputDirectory, normalizedPath)) {
    throw new TypeError("La ruta normalizada no pertenece al trabajo.");
  }
  const provider = result.provider;
  if (provider !== "local" && provider !== "azure") throw new TypeError("El proveedor del resultado no es válido.");
  const outputFormat = result.outputFormat;
  if (outputFormat !== "srt" && outputFormat !== "text" && outputFormat !== "both") {
    throw new TypeError("El formato del resultado no es válido.");
  }
  /**
   * La traducción, en la forma que traiga guardada (P1-05).
   *
   * Con la lista presente, **los campos en singular se derivan de ella** y no se leen: son la misma
   * verdad contada dos veces, y quién los ocupa lo decide `singularTranslationFields` y sólo él. Si
   * se aceptaran tal cual, una fila podría decir en singular «traducido al inglés» encima de una
   * lista donde el inglés falló, y ninguna de las dos cosas sería comprobable desde la otra.
   *
   * Sin lista —un resultado guardado antes de P1-05— se leen los campos de siempre tal y como se
   * leían, y **no se inventa una lista para ellos**: derivarla es cosa de quien lee el resultado, con
   * `translationOutcomesOf`, no del almacén. Guardarla aquí sería escribir en la base de datos del
   * usuario un dato que él nunca produjo.
   */
  const translations = storedTranslations(result, outputDirectory);
  const translationFields = translations === null
    ? {
        translatedSrtPath: validateOptionalOutputPath(result.translatedSrtPath, outputDirectory, "La ruta SRT traducida"),
        translatedTextPath: validateOptionalOutputPath(result.translatedTextPath, outputDirectory, "La ruta TXT traducida"),
        translationTarget: result.translationTarget === null
          ? null
          : isTranslationLanguage(result.translationTarget)
            ? result.translationTarget
            : (() => { throw new TypeError("El idioma del resultado no es válido."); })(),
        translationElapsedMs: finiteNumber(result.translationElapsedMs, "El tiempo de traducción"),
        translationModel: result.translationModel === undefined || result.translationModel === null
          ? null
          : stringValue(result.translationModel, "El modelo de traducción", 512),
        translationProfile: result.translationProfile === undefined || result.translationProfile === null
          ? null
          : isLocalTranslationProfile(result.translationProfile)
            ? result.translationProfile
            : (() => { throw new TypeError("El perfil del resultado no es válido."); })(),
        translationFallbackReason: result.translationFallbackReason === undefined || result.translationFallbackReason === null
          ? null
          : stringValue(result.translationFallbackReason, "El motivo de respaldo", 2_000)
      }
    : { translations, ...singularTranslationFields(translations) };
  return {
    jobId: stringValue(result.jobId, "El identificador del resultado", 256),
    provider,
    artifactDirectory: resolve(artifactDirectory),
    outputDirectory: resolve(outputDirectory),
    outputFormat,
    srtPath: validateOptionalOutputPath(result.srtPath, outputDirectory, "La ruta SRT"),
    textPath: validateOptionalOutputPath(result.textPath, outputDirectory, "La ruta TXT"),
    normalizedPath: resolve(normalizedPath),
    ...translationFields,
    embeddedVideoPath: validateOptionalOutputPath(result.embeddedVideoPath, outputDirectory, "La ruta del video subtitulado"),
    durationSeconds: finiteNumber(result.durationSeconds, "La duración procesada"),
    elapsedMs: finiteNumber(result.elapsedMs, "El tiempo transcurrido"),
    peakVramMiB: nullableFiniteNumber(result.peakVramMiB, "El pico de VRAM"),
    wordCount: finiteNumber(result.wordCount, "La cantidad de palabras"),
    cueCount: finiteNumber(result.cueCount, "La cantidad de cues"),
    warningCount: finiteNumber(result.warningCount, "La cantidad de avisos"),
    wordsOutsideSpeech: nullableFiniteNumber(result.wordsOutsideSpeech, "Las palabras fuera de voz"),
    estimatedCostUsd: finiteNumber(result.estimatedCostUsd, "El coste estimado")
  };
}

function json(value: unknown, label: string): string {
  const serialized = JSON.stringify(value);
  if (Buffer.byteLength(serialized, "utf8") > MAXIMUM_JSON_BYTES) throw new RangeError(`${label} es demasiado grande.`);
  return serialized;
}

export function validateQueueItemRecord(value: unknown): DesktopQueueItemRecord {
  const item = objectValue(value, "El elemento de la cola");
  const id = stringValue(item.id, "El identificador de la cola", 128);
  if (!/^[a-zA-Z0-9_-]+$/u.test(id)) throw new TypeError("El identificador de la cola no es válido.");
  const inspection = validateInspection(item.inspection);
  const request = validateStartLocalJobRequest(item.request);
  if (!samePath(request.sourcePath, inspection.path) || request.sourceUrl !== inspection.sourceUrl) {
    throw new TypeError("La solicitud no corresponde al medio inspeccionado.");
  }
  if (!QUEUE_STATUSES.has(item.status as DesktopQueueStatus)) throw new TypeError("El estado de la cola no es válido.");
  const result = validateResult(item.result);
  if (item.status === "completed" && result === null) throw new TypeError("El trabajo completado no tiene resultado.");
  if (item.status !== "completed" && result !== null) throw new TypeError("Solo un trabajo completado puede tener resultado.");
  const error = typeof item.error === "string" ? item.error.slice(0, 5_000) : "";
  return {
    id,
    inspection,
    request,
    status: item.status as DesktopQueueStatus,
    result,
    error
  };
}

/**
 * Abre y migra fuera del constructor para poder cerrar el archivo si algo falla. Si el
 * handle se quedara abierto, Windows mantendría bloqueado el `.sqlite` y ni el usuario
 * ni una recuperación posterior podrían tocarlo justo cuando más falta hace.
 */
function openMigratedDatabase(
  path: string,
  options: DesktopJobStoreOptions
): { database: DatabaseSync; migration: JobStoreMigrationReport } {
  const database = new DatabaseSync(path);
  try {
    database.exec("PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = ON;");
    return {
      database,
      migration: migrateJobStore(database, { migrations: options.migrations, now: options.now })
    };
  } catch (error) {
    database.close();
    throw error;
  }
}

export class DesktopJobStore {
  readonly #database: DatabaseSync;
  readonly #artifactRoot: string | null;
  readonly #fallbackOutputRoot: string | null;
  /** Qué hizo la apertura con el esquema; sirve para el log estructurado de P1-12. */
  readonly migration: JobStoreMigrationReport;
  #closed = false;

  constructor(path: string, options: DesktopJobStoreOptions = {}) {
    if (path !== ":memory:") mkdirSync(dirname(resolve(path)), { recursive: true });
    this.#artifactRoot = options.artifactRoot ? resolve(options.artifactRoot) : null;
    this.#fallbackOutputRoot = options.fallbackOutputRoot ? resolve(options.fallbackOutputRoot) : null;
    const opened = openMigratedDatabase(path, options);
    this.#database = opened.database;
    this.migration = opened.migration;
  }

  #validateItem(value: unknown): DesktopQueueItemRecord {
    const item = validateQueueItemRecord(value);
    if (!item.result) return item;
    const expectedSourceDirectory = dirname(resolve(item.inspection.path));
    const usesSourceDirectory =
      item.request.exportSettings.destination === "source-folder"
      && item.request.sourceUrl === null;
    const outputIsTrusted = usesSourceDirectory
      ? samePath(item.result.outputDirectory, expectedSourceDirectory)
      : this.#fallbackOutputRoot === null || pathWithin(this.#fallbackOutputRoot, item.result.outputDirectory);
    if (!outputIsTrusted) throw new TypeError("La carpeta de salida guardada no pertenece al trabajo.");
    if (this.#artifactRoot !== null && !pathWithin(this.#artifactRoot, item.result.artifactDirectory)) {
      throw new TypeError("La carpeta de artefactos guardada no pertenece a Sincro Studio.");
    }
    return item;
  }

  #readItems(): DesktopQueueItemRecord[] {
    const rows = this.#database.prepare(`
      SELECT id, inspection_json, request_json, status, result_json, error
      FROM queue_items
      ORDER BY position ASC
    `).all() as unknown as QueueRow[];
    const items: DesktopQueueItemRecord[] = [];
    for (const row of rows) {
      try {
        items.push(this.#validateItem({
          id: row.id,
          inspection: JSON.parse(row.inspection_json),
          request: JSON.parse(row.request_json),
          status: row.status,
          result: row.result_json ? JSON.parse(row.result_json) : null,
          error: row.error
        }));
      } catch {
        // A corrupt row must not prevent the rest of the user's queue from loading.
      }
    }
    return items;
  }

  loadQueue(): DesktopQueueItemRecord[] {
    this.#database.prepare("UPDATE queue_items SET status = 'pending', error = '', updated_at = ? WHERE status = 'running'")
      .run(new Date().toISOString());
    return this.#readItems();
  }

  /**
   * Lee la cola sin tocarla.
   *
   * `loadQueue` devuelve a pendiente lo que estaba en curso, que es lo correcto al arrancar pero un
   * efecto secundario inaceptable para quien sólo quiere saber qué artefactos están en uso: el
   * mantenimiento de disco (P1-11) consulta la cola cada vez que se abre su pantalla, y con
   * `loadQueue` cancelaría de hecho el trabajo que se está ejecutando en ese momento.
   */
  listQueue(): DesktopQueueItemRecord[] {
    return this.#readItems();
  }

  saveQueue(value: unknown): void {
    if (!Array.isArray(value) || value.length > MAXIMUM_QUEUE_ITEMS) throw new RangeError("La cola no es válida.");
    const items = value.map((item) => this.#validateItem(item));
    if (new Set(items.map((item) => item.id)).size !== items.length) {
      throw new TypeError("La cola contiene identificadores repetidos.");
    }
    const now = new Date().toISOString();
    const existingCreatedAt = new Map(
      (this.#database.prepare("SELECT id, created_at FROM queue_items").all() as Array<Record<string, unknown>>)
        .map((row) => [String(row.id), String(row.created_at)])
    );
    const insert = this.#database.prepare(`
      INSERT INTO queue_items (
        id, position, inspection_json, request_json, status, result_json, error, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    this.#database.exec("BEGIN IMMEDIATE");
    try {
      this.#database.exec("DELETE FROM queue_items");
      items.forEach((item, position) => {
        insert.run(
          item.id,
          position,
          json(item.inspection, "La inspección"),
          json(item.request, "La solicitud"),
          item.status,
          item.result ? json(item.result, "El resultado") : null,
          item.error,
          existingCreatedAt.get(item.id) ?? now,
          now
        );
      });
      this.#database.exec("COMMIT");
    } catch (error) {
      this.#database.exec("ROLLBACK");
      throw error;
    }
  }

  close(): void {
    if (this.#closed) return;
    this.#database.close();
    this.#closed = true;
  }
}
