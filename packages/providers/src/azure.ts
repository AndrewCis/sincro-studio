import { createHash } from "node:crypto";
import { readFile, rename, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  TRANSCRIPTION_MODEL_CATALOG,
  type
  TranscriptSegment,
  TranscriptionProvider,
  TranscriptionRequest,
  TranscriptionResult,
  WordTiming
} from "../../provider-contracts/src/index.js";

type FetchLike = typeof fetch;

export interface AzureBatchOptions {
  key?: string;
  authorizationHeader?: () => Promise<string>;
  region?: string;
  endpoint?: string;
  containerSasUrl?: string;
  contentUrl?: string;
  ratePerHourUsd: number;
  keepRemote?: boolean;
  pollInitialMs?: number;
  pollMaximumMs?: number;
  timeoutMs?: number;
  fetchImpl?: FetchLike;
  apiVersion?: string;
}

export interface AzureConnectionOptions {
  key?: string;
  authorizationHeader?: () => Promise<string>;
  region?: string;
  endpoint?: string;
  fetchImpl?: FetchLike;
  apiVersion?: string;
}

export const AZURE_SPEECH_API_VERSION = TRANSCRIPTION_MODEL_CATALOG.azure.apiVersion;

interface AzureWord {
  displayText?: string;
  word?: string;
  offsetInTicks?: number;
  durationInTicks?: number;
}

interface AzurePhrase {
  recognitionStatus?: string;
  offsetInTicks?: number;
  durationInTicks?: number;
  nBest?: Array<{
    confidence?: number;
    lexical?: string;
    display?: string;
    words?: AzureWord[];
    displayWords?: AzureWord[];
  }>;
}

interface AzureTranscriptionFile {
  recognizedPhrases?: AzurePhrase[];
  combinedRecognizedPhrases?: Array<{ display?: string; lexical?: string }>;
  durationMilliseconds?: number;
  source?: string;
  [key: string]: unknown;
}

interface AzureJob {
  self: string;
  status: string;
  links?: { files?: string };
  properties?: { error?: { message?: string } };
}

interface AzureRemoteCheckpoint {
  version: 1;
  jobPath: string;
  apiVersion: string;
  audioSha256: string;
  locale: string;
  durationMs: number;
  uploadedBlobPath: string | null;
  status: string;
  updatedAt: string;
}

function requestInit(init: RequestInit, signal?: AbortSignal): RequestInit {
  return signal ? { ...init, signal } : init;
}

async function responseJson<T>(response: Response, context: string): Promise<T> {
  const text = await response.text();
  if (!response.ok) {
    const safe = text.replace(/[?&](sig|se|sp|sv|spr|st)=[^&\s"]+/gi, "$1=REDACTED");
    throw new Error(`${context} (${response.status}): ${safe.slice(0, 1_000)}`);
  }
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new Error(`${context}: el servicio devolvió JSON inválido.`);
  }
}

function azureEndpoint(options: { endpoint?: string; region?: string }): string {
  return (options.endpoint ?? `https://${options.region}.api.cognitive.microsoft.com`).replace(/\/$/, "");
}

async function azureHeaders(options: { key?: string; authorizationHeader?: () => Promise<string> }, includeJson = true): Promise<Record<string, string>> {
  const headers: Record<string, string> = {};
  if (options.key) headers["Ocp-Apim-Subscription-Key"] = options.key;
  else if (options.authorizationHeader) headers.Authorization = await options.authorizationHeader();
  else throw new Error("Falta autenticación para Azure Speech.");
  if (includeJson) headers["Content-Type"] = "application/json";
  return headers;
}

export async function testAzureSpeechConnection(options: AzureConnectionOptions): Promise<void> {
  if (!options.endpoint && !options.region) throw new Error("Falta la región o el endpoint de Azure Speech.");
  const fetchImpl = options.fetchImpl ?? fetch;
  const endpoint = azureEndpoint(options);
  const apiVersion = options.apiVersion ?? AZURE_SPEECH_API_VERSION;
  const headers = await azureHeaders(options, false);
  const response = await fetchImpl(`${endpoint}/speechtotext/models/base?api-version=${encodeURIComponent(apiVersion)}&top=1`, {
    method: "GET",
    headers
  });
  await responseJson<unknown>(response, "No se pudo validar la conexión con Azure Speech");
}

function redactUrl(value: string): string {
  try {
    const url = new URL(value);
    url.search = "";
    url.hash = "";
    return url.toString();
  } catch {
    return "[URL redactada]";
  }
}

function sanitizeAzureValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sanitizeAzureValue);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, sanitizeAzureValue(item)]));
  }
  if (typeof value === "string" && /^https?:\/\//i.test(value)) return redactUrl(value);
  return value;
}

function ticksToMs(value: unknown): number {
  const ticks = Number(value);
  return Number.isFinite(ticks) ? Math.max(0, Math.round(ticks / 10_000)) : 0;
}

function phraseWords(phrase: AzurePhrase): WordTiming[] {
  const best = phrase.nBest?.[0];
  if (!best) return [];
  const sourceWords = best.displayWords?.length ? best.displayWords : best.words;
  if (sourceWords?.length) {
    return sourceWords.flatMap((word) => {
      const text = String(word.displayText ?? word.word ?? "").trim();
      if (!text) return [];
      const startMs = ticksToMs(word.offsetInTicks);
      const durationMs = Math.max(1, ticksToMs(word.durationInTicks));
      const normalized: WordTiming = { text, startMs, endMs: startMs + durationMs };
      if (Number.isFinite(best.confidence)) normalized.confidence = Number(best.confidence);
      return [normalized];
    });
  }

  const tokens = String(best.display ?? best.lexical ?? "").trim().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return [];
  const startMs = ticksToMs(phrase.offsetInTicks);
  const durationMs = Math.max(tokens.length, ticksToMs(phrase.durationInTicks));
  return tokens.map((text, index) => {
    const tokenStart = startMs + Math.round(durationMs * index / tokens.length);
    const tokenEnd = startMs + Math.round(durationMs * (index + 1) / tokens.length);
    const word: WordTiming = { text, startMs: tokenStart, endMs: Math.max(tokenStart + 1, tokenEnd) };
    if (Number.isFinite(best.confidence)) word.confidence = Number(best.confidence);
    return word;
  });
}

export function normalizeAzureResult(document: AzureTranscriptionFile, locale: string, elapsedMs: number, estimatedCostUsd: number): TranscriptionResult {
  const segments: TranscriptSegment[] = [];
  for (const phrase of document.recognizedPhrases ?? []) {
    if (phrase.recognitionStatus && phrase.recognitionStatus !== "Success") continue;
    const words = phraseWords(phrase);
    if (words.length === 0) continue;
    const best = phrase.nBest?.[0];
    const startMs = words[0]?.startMs ?? ticksToMs(phrase.offsetInTicks);
    const endMs = words.at(-1)?.endMs ?? startMs + ticksToMs(phrase.durationInTicks);
    const segment: TranscriptSegment = {
      text: best?.display ?? words.map((word) => word.text).join(" "),
      startMs,
      endMs,
      words
    };
    if (Number.isFinite(best?.confidence)) segment.confidence = Number(best?.confidence);
    segments.push(segment);
  }
  const words = segments.flatMap((segment) => segment.words).sort((a, b) => a.startMs - b.startMs);
  const combined = document.combinedRecognizedPhrases?.map((phrase) => phrase.display ?? phrase.lexical ?? "").join(" ").trim();
  return {
    provider: "azure",
    language: locale,
    text: combined || words.map((word) => word.text).join(" "),
    words,
    segments,
    metrics: { elapsedMs, peakVramMiB: 0, estimatedCostUsd, stages: [{ stage: "azure_batch", elapsedMs }] },
    metadata: { apiVersion: AZURE_SPEECH_API_VERSION, durationMilliseconds: document.durationMilliseconds ?? null }
  };
}

function delay(milliseconds: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolvePromise, reject) => {
    const timer = setTimeout(resolvePromise, milliseconds);
    if (signal) {
      signal.addEventListener("abort", () => {
        clearTimeout(timer);
        reject(signal.reason ?? new Error("Operación cancelada."));
      }, { once: true });
    }
  });
}

async function writeJsonAtomic(path: string, value: unknown): Promise<void> {
  const temporary = `${path}.${process.pid}.tmp`;
  await writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`, "utf8");
  await rename(temporary, path);
}

function validRemoteJobPath(path: string): boolean {
  return /^\/speechtotext\/transcriptions\/[^/?#]+$/u.test(path);
}

function remoteJobPath(self: string, endpoint: string): string {
  const remote = new URL(self);
  const trusted = new URL(endpoint);
  if (remote.origin !== trusted.origin || !validRemoteJobPath(remote.pathname)) {
    throw new Error("Azure devolvió un identificador de trabajo fuera del recurso configurado.");
  }
  return remote.pathname;
}

function remoteJobUrl(checkpoint: AzureRemoteCheckpoint, endpoint: string): string {
  const url = new URL(endpoint);
  url.pathname = checkpoint.jobPath;
  url.search = "";
  url.searchParams.set("api-version", checkpoint.apiVersion);
  return url.toString();
}

async function readRemoteCheckpoint(
  path: string,
  expected: Pick<AzureRemoteCheckpoint, "apiVersion" | "audioSha256" | "locale" | "durationMs">
): Promise<AzureRemoteCheckpoint | null> {
  try {
    const value = JSON.parse(await readFile(path, "utf8")) as Partial<AzureRemoteCheckpoint>;
    if (
      value.version !== 1
      || typeof value.jobPath !== "string"
      || !validRemoteJobPath(value.jobPath)
      || value.apiVersion !== expected.apiVersion
      || value.audioSha256 !== expected.audioSha256
      || value.locale !== expected.locale
      || value.durationMs !== expected.durationMs
      || (value.uploadedBlobPath !== null && (typeof value.uploadedBlobPath !== "string" || !value.uploadedBlobPath.startsWith("/")))
      || typeof value.status !== "string"
      || typeof value.updatedAt !== "string"
    ) {
      return null;
    }
    return value as AzureRemoteCheckpoint;
  } catch {
    return null;
  }
}

export class AzureBatchProvider implements TranscriptionProvider {
  readonly id = "azure" as const;
  readonly #options: AzureBatchOptions;
  readonly #fetch: FetchLike;

  constructor(options: AzureBatchOptions) {
    if (!options.key && !options.authorizationHeader) throw new Error("Falta autenticación para Azure Speech.");
    if (!options.endpoint && !options.region) throw new Error("Falta AZURE_SPEECH_REGION o AZURE_SPEECH_ENDPOINT.");
    if (!options.contentUrl && !options.containerSasUrl) {
      throw new Error("Falta AZURE_SPEECH_CONTAINER_SAS_URL o AZURE_SPEECH_CONTENT_URL.");
    }
    if (!Number.isFinite(options.ratePerHourUsd) || options.ratePerHourUsd < 0) throw new Error("La tarifa de Azure no es válida.");
    this.#options = options;
    this.#fetch = options.fetchImpl ?? fetch;
  }

  async #upload(bytes: Buffer, signal?: AbortSignal): Promise<{ contentUrl: string; uploadedBlobPath: string | null }> {
    if (this.#options.contentUrl) return { contentUrl: this.#options.contentUrl, uploadedBlobPath: null };
    const container = new URL(this.#options.containerSasUrl!);
    container.pathname = `${container.pathname.replace(/\/$/, "")}/sincro-${crypto.randomUUID()}.wav`;
    const response = await this.#fetch(container, requestInit({
      method: "PUT",
      headers: {
        "x-ms-blob-type": "BlockBlob",
        "x-ms-version": "2023-11-03",
        "Content-Type": "audio/wav"
      },
      body: Uint8Array.from(bytes).buffer
    }, signal));
    if (!response.ok) throw new Error(`No se pudo subir el audio temporal a Azure Blob (${response.status}).`);
    return { contentUrl: container.toString(), uploadedBlobPath: container.pathname };
  }

  async #deleteBlob(url: string): Promise<void> {
    await this.#fetch(url, { method: "DELETE", headers: { "x-ms-version": "2023-11-03" } }).catch(() => null);
  }

  #uploadedBlobUrl(path: string | null): string | null {
    if (!path || !this.#options.containerSasUrl) return null;
    const container = new URL(this.#options.containerSasUrl);
    const containerPath = container.pathname.replace(/\/$/, "");
    if (path !== containerPath && !path.startsWith(`${containerPath}/`)) return null;
    container.pathname = path;
    return container.toString();
  }

  async transcribe(request: TranscriptionRequest): Promise<TranscriptionResult> {
    const started = performance.now();
    const endpoint = azureEndpoint(this.#options);
    const apiVersion = this.#options.apiVersion ?? AZURE_SPEECH_API_VERSION;
    const checkpointPath = join(request.artifactDirectory, "azure-checkpoint.json");
    const rawPath = join(request.artifactDirectory, "azure-raw.sanitized.json");
    const audioBytes = await readFile(request.audioPath);
    const audioSha256 = createHash("sha256").update(audioBytes).digest("hex");
    const checkpointIdentity = {
      apiVersion,
      audioSha256,
      locale: request.locale,
      durationMs: request.durationMs
    };
    const checkpoint = await readRemoteCheckpoint(checkpointPath, checkpointIdentity);
    let uploadedBlobPath: string | null = checkpoint?.uploadedBlobPath ?? null;
    let job: AzureJob | null = null;
    let cleanupRemote = false;
    try {
      if (checkpoint) {
        job = {
          self: remoteJobUrl(checkpoint, endpoint),
          status: checkpoint.status
        };
        request.onProgress?.({
          provider: "azure",
          stage: "transcribe",
          fraction: null,
          detail: "Reanudando el trabajo remoto existente"
        });
      } else {
        const uploaded = await this.#upload(audioBytes, request.signal);
        uploadedBlobPath = uploaded.uploadedBlobPath;
        request.onProgress?.({ provider: "azure", stage: "upload", fraction: 1 });
        const submitResponse = await this.#fetch(`${endpoint}/speechtotext/transcriptions:submit?api-version=${encodeURIComponent(apiVersion)}`, requestInit({
          method: "POST",
          headers: await azureHeaders(this.#options),
          body: JSON.stringify({
            contentUrls: [uploaded.contentUrl],
            locale: request.locale,
            displayName: `Sincro Studio ${new Date().toISOString()}`,
            properties: {
              wordLevelTimestampsEnabled: true,
              displayFormWordLevelTimestampsEnabled: true,
              diarizationEnabled: false,
              punctuationMode: "DictatedAndAutomatic",
              profanityFilterMode: "Raw",
              timeToLiveHours: 6
            }
          })
        }, request.signal));
        job = await responseJson<AzureJob>(submitResponse, "Azure no aceptó el trabajo Batch");
        await writeJsonAtomic(checkpointPath, {
          version: 1,
          jobPath: remoteJobPath(job.self, endpoint),
          ...checkpointIdentity,
          uploadedBlobPath,
          status: job.status,
          updatedAt: new Date().toISOString()
        } satisfies AzureRemoteCheckpoint);
      }

      let waitMs = this.#options.pollInitialMs ?? 2_000;
      const timeoutMs = this.#options.timeoutMs ?? 2 * 60 * 60 * 1_000;
      let pollImmediately = Boolean(checkpoint);
      while (!(["Succeeded", "Failed"].includes(job.status))) {
        if (performance.now() - started > timeoutMs) throw new Error("Azure Batch excedió el tiempo máximo configurado.");
        request.onProgress?.({ provider: "azure", stage: "transcribe", fraction: null, detail: job.status });
        if (!pollImmediately) await delay(waitMs, request.signal);
        pollImmediately = false;
        const pollResponse: Response = await this.#fetch(job.self, requestInit({ method: "GET", headers: await azureHeaders(this.#options, false) }, request.signal));
        job = await responseJson<AzureJob>(pollResponse, "No se pudo consultar Azure Batch");
        await writeJsonAtomic(checkpointPath, {
          version: 1,
          jobPath: remoteJobPath(job.self, endpoint),
          ...checkpointIdentity,
          uploadedBlobPath,
          status: job.status,
          updatedAt: new Date().toISOString()
        } satisfies AzureRemoteCheckpoint);
        waitMs = Math.min(Math.round(waitMs * 1.6), this.#options.pollMaximumMs ?? 30_000);
      }
      if (job.status === "Failed") {
        cleanupRemote = true;
        throw new Error(`Azure Batch falló: ${job.properties?.error?.message ?? "sin detalle"}`);
      }
      if (!job.links?.files) {
        const completedResponse = await this.#fetch(job.self, requestInit({ method: "GET", headers: await azureHeaders(this.#options, false) }, request.signal));
        job = await responseJson<AzureJob>(completedResponse, "No se pudo recuperar el trabajo Azure Batch completado");
      }
      if (!job.links?.files) throw new Error("Azure Batch no devolvió la lista de archivos.");

      const filesResponse = await this.#fetch(job.links.files, requestInit({ method: "GET", headers: await azureHeaders(this.#options, false) }, request.signal));
      const files = await responseJson<{ values?: Array<{ kind?: string; links?: { contentUrl?: string } }> }>(filesResponse, "No se pudieron listar los resultados de Azure");
      const resultUrl = files.values?.find((file) => file.kind === "Transcription")?.links?.contentUrl;
      if (!resultUrl) throw new Error("Azure Batch no produjo un archivo de transcripción.");
      const resultResponse = await this.#fetch(resultUrl, requestInit({ method: "GET" }, request.signal));
      const raw = await responseJson<AzureTranscriptionFile>(resultResponse, "No se pudo descargar la transcripción de Azure");
      await writeJsonAtomic(rawPath, sanitizeAzureValue(raw));
      const elapsedMs = performance.now() - started;
      const estimatedCostUsd = request.durationMs / 3_600_000 * this.#options.ratePerHourUsd;
      const result = normalizeAzureResult(raw, request.locale, elapsedMs, estimatedCostUsd);
      result.metadata.apiVersion = apiVersion;
      result.metadata.remoteJob = redactUrl(job.self);
      request.onProgress?.({ provider: "azure", stage: "complete", fraction: 1 });
      cleanupRemote = true;
      return result;
    } finally {
      if (cleanupRemote && job && !this.#options.keepRemote) {
        const deleteHeaders = await azureHeaders(this.#options, false).catch(() => ({}));
        await this.#fetch(job.self, { method: "DELETE", headers: deleteHeaders }).catch(() => null);
      }
      const uploadedBlobUrl = this.#uploadedBlobUrl(uploadedBlobPath);
      if (cleanupRemote && uploadedBlobUrl && !this.#options.keepRemote) await this.#deleteBlob(uploadedBlobUrl);
      if (cleanupRemote && !this.#options.keepRemote) await unlink(checkpointPath).catch(() => null);
    }
  }
}
