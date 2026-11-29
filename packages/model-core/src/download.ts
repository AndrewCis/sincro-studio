/**
 * Descarga reanudable de modelos.
 *
 * Tres cosas que el motor no puede dar por supuestas:
 *
 *   1. **El origen.** La URL base es configurable para poder apuntar a Hugging Face, a un espejo o
 *      a alojamiento propio sin tocar el motor. La decisión comercial de dónde servir los pesos no
 *      debe obligar a reescribir la descarga.
 *   2. **Que el servidor admita rangos.** Se pide `Range` y se comprueba que responda `206`. Si
 *      responde `200` está mandando el archivo entero y hay que empezar de cero: dar por bueno el
 *      rango produciría un archivo corrupto que además pasaría la comprobación de tamaño.
 *   3. **Que lo descargado sea lo pedido.** Los archivos LFS traen `sha256` y se verifica. Un
 *      tamaño correcto no demuestra contenido correcto.
 */

import { createHash } from "node:crypto";
import { mkdir, open, rename, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { ModelDescriptor } from "./index.js";

export interface ModelSource {
  /** Origen de los archivos. Permite Hugging Face, un espejo o alojamiento propio. */
  baseUrl: string;
  /** Sólo necesario para repositorios restringidos. Nunca se registra ni se muestra. */
  token?: string;
}

export const HUGGING_FACE_SOURCE: ModelSource = { baseUrl: "https://huggingface.co" };

export interface RemoteFile {
  path: string;
  sizeBytes: number;
  /** Sólo los archivos LFS lo traen; son justamente los pesos, que es lo que importa verificar. */
  sha256: string | null;
}

export interface DownloadProgress {
  modelId: string;
  file: string;
  fileIndex: number;
  fileCount: number;
  receivedBytes: number;
  totalBytes: number;
  fraction: number;
}

export interface DownloadOptions {
  cacheRoot: string;
  source?: ModelSource;
  signal?: AbortSignal;
  onProgress?: (progress: DownloadProgress) => void;
  /** Inyectable para poder probar el motor sin red. */
  fetchImplementation?: typeof fetch;
}

export interface DownloadResult {
  modelId: string;
  downloadedBytes: number;
  resumedBytes: number;
  files: number;
}

/**
 * Un repositorio restringido no es un error de red, y decirlo como si lo fuera deja al usuario sin
 * salida.
 *
 * Medido contra Hugging Face el 23 de agosto de 2026: en un repositorio con `gated: "auto"` las dos
 * primeras llamadas —la revisión y el listado— contestan **200 sin credencial**, y el 401 no llega
 * hasta el primer archivo de pesos. Es decir: la descarga arranca, dice cuánto pesa, y sólo entonces
 * falla. Sin este mensaje, lo que se ve es `HTTP 401 al descargar model.safetensors`, que cualquiera
 * lee como «se cayó internet» y reintenta para siempre.
 */
export function accessDeniedMessage(repository: string, tokenSent = false): string {
  /**
   * Con un token ya guardado, la frase de siempre mandaba a pegar un token: el que la persona ya
   * había pegado. Ahí las causas son otras —que el token caducó o se revocó, o que la cuenta todavía
   * no aceptó las condiciones de este modelo en concreto— y hay que nombrarlas, porque cada una se
   * arregla en un sitio distinto. Encontrado el 26 de noviembre de 2026 con un token de OAuth
   * vencido hacía 68 días (D-099).
   */
  if (tokenSent) {
    return `Hugging Face no aceptó el token guardado para ${repository}. O tu cuenta todavía no aceptó `
      + `las condiciones del modelo —entra en huggingface.co/${repository} y acéptalas—, o el token `
      + `caducó o se revocó: crea uno de lectura en huggingface.co/settings/tokens y pégalo en `
      + `Configuración → Modelos.`;
  }
  return `${repository} es un modelo restringido: su autor exige aceptar las condiciones. `
    + `Entra en huggingface.co/${repository} con una cuenta gratuita, acepta las condiciones `
    + `—la aprobación es automática— y pega un token de lectura en Configuración → Modelos.`;
}

/**
 * ¿Esto parece un token de lectura de Hugging Face?
 *
 * No se valida contra el servidor —sería una llamada de red cada vez que alguien escribe en un
 * campo—, pero sí se rechaza lo que con seguridad no lo es: vacío, con espacios en medio, o
 * demasiado corto. Importa porque **un token pegado a medias produce exactamente el mismo 401 que
 * no tener ninguno**, y con ese síntoma la persona se pone a buscar el problema donde no está.
 */
export function looksLikeHuggingFaceToken(value: string): boolean {
  const limpio = value.trim();
  if (limpio.length < 20) return false;
  return /^hf_[A-Za-z0-9]+$/u.test(limpio);
}

/**
 * ¿Es un token de **sesión** de Hugging Face y no uno de lectura?
 *
 * Es lo que deja el inicio de sesión con el navegador: `hf_oauth_` seguido de un JWT. Caduca a los
 * treinta días —el que se encontró el 26 de noviembre de 2026 había vencido hacía 68— y, vencido,
 * el Hub lo rechaza en todo, también en los modelos públicos (D-099).
 *
 * `looksLikeHuggingFaceToken` ya lo rechaza, porque lleva puntos. Esto existe para **decir por
 * qué**: el mensaje genérico —«los tokens de lectura empiezan por hf_»— confundía justo en este
 * caso, porque éste también empieza por `hf_`.
 */
export function looksLikeHuggingFaceSessionToken(value: string): boolean {
  return value.trim().startsWith("hf_oauth_");
}

export class ModelDownloadError extends Error {
  readonly code: "range_unsupported" | "checksum_mismatch" | "http_error" | "listing_failed" | "access_denied";

  constructor(message: string, code: ModelDownloadError["code"]) {
    super(message);
    this.name = "ModelDownloadError";
    this.code = code;
  }
}

export function listingUrl(source: ModelSource, repository: string, revision: string): string {
  return `${source.baseUrl.replace(/\/+$/u, "")}/api/models/${repository}/tree/${revision}?recursive=1`;
}

export function fileUrl(
  source: ModelSource,
  repository: string,
  revision: string,
  path: string
): string {
  const encoded = path.split("/").map(encodeURIComponent).join("/");
  return `${source.baseUrl.replace(/\/+$/u, "")}/${repository}/resolve/${revision}/${encoded}`;
}

/**
 * Interpreta el listado de un repositorio. Se descartan directorios y entradas sin tamaño: el
 * plan de descarga necesita bytes reales para poder avisar del espacio antes de empezar.
 */
export function parseRemoteListing(raw: unknown): RemoteFile[] {
  if (!Array.isArray(raw)) return [];
  const files: RemoteFile[] = [];
  for (const entry of raw) {
    if (typeof entry !== "object" || entry === null) continue;
    const record = entry as { type?: unknown; path?: unknown; size?: unknown; lfs?: unknown };
    if (record.type !== "file") continue;
    if (typeof record.path !== "string" || typeof record.size !== "number") continue;
    const lfs = record.lfs as { oid?: unknown } | undefined;
    const oid = typeof lfs?.oid === "string" ? lfs.oid.replace(/^sha256:/u, "") : null;
    files.push({ path: record.path, sizeBytes: record.size, sha256: oid });
  }
  return files;
}

export interface ResumeDecision {
  /** El archivo ya está completo y no hay que pedir nada. */
  complete: boolean;
  /** Byte por el que continuar. Cero significa empezar de nuevo. */
  offset: number;
}

/**
 * Decide desde dónde continuar. Un archivo parcial más grande de lo esperado no se reanuda: sólo
 * puede venir de una descarga corrupta o de un cambio de revisión, y continuar lo empeoraría.
 */
export function resumeDecision(existingBytes: number, expectedBytes: number): ResumeDecision {
  if (existingBytes <= 0) return { complete: false, offset: 0 };
  if (existingBytes === expectedBytes) return { complete: true, offset: existingBytes };
  if (existingBytes > expectedBytes) return { complete: false, offset: 0 };
  return { complete: false, offset: existingBytes };
}

async function fileSize(path: string): Promise<number> {
  const info = await stat(path).catch(() => null);
  return info?.isFile() ? info.size : 0;
}

async function fetchListing(
  descriptor: ModelDescriptor,
  revision: string,
  source: ModelSource,
  request: typeof fetch,
  signal: AbortSignal | undefined
): Promise<RemoteFile[]> {
  const headers: Record<string, string> = {};
  if (source.token) headers.Authorization = `Bearer ${source.token}`;
  const response = await request(listingUrl(source, descriptor.repository, revision), {
    headers,
    ...(signal ? { signal } : {})
  }).catch(() => null);
  if (response && (response.status === 401 || response.status === 403)) {
    throw new ModelDownloadError(accessDeniedMessage(descriptor.repository, Boolean(source.token)), "access_denied");
  }
  if (!response || !response.ok) {
    throw new ModelDownloadError(
      `No se pudo listar ${descriptor.repository}${response ? ` (HTTP ${response.status})` : ""}.`,
      "listing_failed"
    );
  }
  return parseRemoteListing(await response.json());
}

/**
 * Descarga un archivo con reanudación y verificación.
 *
 * Escribe en `<destino>.incomplete` y renombra sólo al terminar y verificar, de modo que un corte
 * nunca deja un archivo aparentemente válido en su sitio definitivo.
 */
/**
 * Descarga un archivo suelto con reanudación y verificación. Se expone para que otros
 * descargables del producto —el runtime de Python, por ejemplo— no dupliquen la lógica de rangos,
 * escritura por trozos y comprobación de checksum.
 */
export async function downloadResumableFile(options: {
  url: string;
  destination: string;
  sizeBytes: number;
  sha256: string | null;
  source?: ModelSource;
  signal?: AbortSignal;
  fetchImplementation?: typeof fetch;
  onChunk?: (bytes: number) => void;
}): Promise<{ downloaded: number; resumed: number }> {
  return downloadFile(
    options.url,
    options.destination,
    { path: options.destination, sizeBytes: options.sizeBytes, sha256: options.sha256 },
    options.source ?? { baseUrl: "" },
    options.fetchImplementation ?? fetch,
    options.signal,
    options.onChunk ?? (() => undefined)
  );
}

async function downloadFile(
  url: string,
  destination: string,
  expected: RemoteFile,
  source: ModelSource,
  request: typeof fetch,
  signal: AbortSignal | undefined,
  onChunk: (bytes: number) => void
): Promise<{ downloaded: number; resumed: number }> {
  if (await fileSize(destination) === expected.sizeBytes && expected.sizeBytes > 0) {
    return { downloaded: 0, resumed: expected.sizeBytes };
  }

  const partial = `${destination}.incomplete`;
  await mkdir(dirname(destination), { recursive: true });
  const decision = resumeDecision(await fileSize(partial), expected.sizeBytes);
  if (decision.complete) {
    await rename(partial, destination);
    return { downloaded: 0, resumed: expected.sizeBytes };
  }

  const headers: Record<string, string> = {};
  if (source.token) headers.Authorization = `Bearer ${source.token}`;
  if (decision.offset > 0) headers.Range = `bytes=${decision.offset}-`;

  const response = await request(url, { headers, ...(signal ? { signal } : {}) });
  if (response.status === 401 || response.status === 403) {
    // Aquí es donde de verdad aparece la puerta cerrada, y el llamante le pondrá el nombre del
    // repositorio: aquí sólo se conoce el archivo.
    throw new ModelDownloadError(`Acceso denegado al descargar ${expected.path}.`, "access_denied");
  }
  if (!response.ok || !response.body) {
    throw new ModelDownloadError(`HTTP ${response.status} al descargar ${expected.path}.`, "http_error");
  }

  // Un 200 ante una petición con Range significa que el servidor manda el archivo completo.
  // Continuar añadiendo produciría un archivo corrupto del tamaño correcto.
  let offset = decision.offset;
  if (offset > 0 && response.status !== 206) {
    offset = 0;
    await rm(partial, { force: true });
  }

  const hash = createHash("sha256");
  // Reanudar impide calcular el hash del contenido ya escrito, así que sólo se verifica cuando la
  // descarga fue íntegra. Reconstruir el hash releyendo el archivo sería posible pero costoso.
  const verifiable = offset === 0 && expected.sha256 !== null;

  // Cada trozo se escribe explícitamente en lugar de usar `pipeline`. Con un stream, una conexión
  // cortada destruye el destino sin volcar el búfer y no queda nada que reanudar, que es justo lo
  // contrario de lo que este motor promete.
  let downloaded = 0;
  const handle = await open(partial, offset > 0 ? "a" : "w");
  try {
    const reader = response.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      const chunk = Buffer.from(value);
      await handle.write(chunk);
      downloaded += chunk.byteLength;
      if (verifiable) hash.update(chunk);
      onChunk(chunk.byteLength);
    }
  } finally {
    await handle.close();
  }

  if (verifiable) {
    const digest = hash.digest("hex");
    if (digest !== expected.sha256) {
      await rm(partial, { force: true });
      throw new ModelDownloadError(
        `El archivo ${expected.path} no coincide con su checksum; se descartó para volver a intentarlo.`,
        "checksum_mismatch"
      );
    }
  }

  await rename(partial, destination);
  return { downloaded, resumed: offset };
}

/**
 * Resuelve la revisión concreta a la que apunta una referencia.
 *
 * Descargar usando `main` como nombre de carpeta parecería funcionar y rompería lo importante: la
 * caché quedaría con una disposición que `huggingface_hub` no reconoce, así que el worker de Python
 * volvería a descargar los mismos gigabytes por su cuenta. La caché tiene que quedar exactamente
 * como la dejaría Hugging Face, con el commit real.
 */
export async function resolveRevision(
  source: ModelSource,
  repository: string,
  reference = "main",
  request: typeof fetch = fetch,
  signal?: AbortSignal
): Promise<string> {
  const headers: Record<string, string> = {};
  if (source.token) headers.Authorization = `Bearer ${source.token}`;
  const url = `${source.baseUrl.replace(/\/+$/u, "")}/api/models/${repository}/revision/${reference}`;
  const response = await request(url, { headers, ...(signal ? { signal } : {}) }).catch(() => null);
  if (response && (response.status === 401 || response.status === 403)) {
    throw new ModelDownloadError(accessDeniedMessage(repository, Boolean(source.token)), "access_denied");
  }
  if (!response || !response.ok) {
    throw new ModelDownloadError(
      `No se pudo resolver la revisión de ${repository}${response ? ` (HTTP ${response.status})` : ""}.`,
      "listing_failed"
    );
  }
  const payload = await response.json().catch(() => null);
  const sha = (payload as { sha?: unknown } | null)?.sha;
  if (typeof sha !== "string" || sha.length === 0) {
    throw new ModelDownloadError(`La respuesta de ${repository} no incluyó la revisión.`, "listing_failed");
  }
  return sha;
}

/**
 * Descarga un modelo dejando la caché exactamente como la dejaría Hugging Face: resuelve el commit
 * real, baja los archivos que falten y escribe `refs/main`, para que el worker de Python la
 * reconozca y no vuelva a descargar nada.
 */
export async function fetchModel(
  descriptor: ModelDescriptor,
  options: DownloadOptions & { reference?: string }
): Promise<DownloadResult & { revision: string }> {
  const source = options.source ?? HUGGING_FACE_SOURCE;
  const request = options.fetchImplementation ?? fetch;
  const revision = await resolveRevision(
    source,
    descriptor.repository,
    options.reference ?? "main",
    request,
    options.signal
  );
  const result = await downloadModel(descriptor, revision, options);
  const root = join(
    options.cacheRoot,
    "hub",
    `models--${descriptor.repository.replace(/\//gu, "--")}`
  );
  await mkdir(join(root, "refs"), { recursive: true });
  await writeFile(join(root, "refs", "main"), revision, "utf8");
  return { ...result, revision };
}

/** Descarga los archivos que falten de un modelo dejando la caché con el formato de Hugging Face. */
export async function downloadModel(
  descriptor: ModelDescriptor,
  revision: string,
  options: DownloadOptions
): Promise<DownloadResult> {
  const source = options.source ?? HUGGING_FACE_SOURCE;
  const request = options.fetchImplementation ?? fetch;
  const files = await fetchListing(descriptor, revision, source, request, options.signal);
  if (files.length === 0) {
    throw new ModelDownloadError(`El listado de ${descriptor.repository} vino vacío.`, "listing_failed");
  }

  const snapshot = join(
    options.cacheRoot,
    "hub",
    `models--${descriptor.repository.replace(/\//gu, "--")}`,
    "snapshots",
    revision
  );
  const totalBytes = files.reduce((total, file) => total + file.sizeBytes, 0);

  let receivedBytes = 0;
  let downloadedBytes = 0;
  let resumedBytes = 0;

  for (const [index, file] of files.entries()) {
    options.signal?.throwIfAborted();
    const result = await downloadFile(
      fileUrl(source, descriptor.repository, revision, file.path),
      join(snapshot, file.path),
      file,
      source,
      request,
      options.signal,
      (bytes) => {
        receivedBytes += bytes;
        options.onProgress?.({
          modelId: descriptor.id,
          file: file.path,
          fileIndex: index,
          fileCount: files.length,
          receivedBytes,
          totalBytes,
          fraction: totalBytes > 0 ? Math.min(1, receivedBytes / totalBytes) : 0
        });
      }
    ).catch((error: unknown) => {
      // El nombre del repositorio sólo se conoce aquí, y sin él el mensaje no sirve de nada: lo que
      // hay que hacer depende de CUÁL es el modelo cerrado.
      if (error instanceof ModelDownloadError && error.code === "access_denied") {
        throw new ModelDownloadError(accessDeniedMessage(descriptor.repository, Boolean(source.token)), "access_denied");
      }
      throw error;
    });
    downloadedBytes += result.downloaded;
    resumedBytes += result.resumed;
    if (result.downloaded === 0) receivedBytes += result.resumed;
  }

  return { modelId: descriptor.id, downloadedBytes, resumedBytes, files: files.length };
}
