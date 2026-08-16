import { randomBytes, randomUUID } from "node:crypto";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { rmSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { basename, dirname, extname, isAbsolute, join, resolve } from "node:path";
import {
  isTranscriptionPrecision,
  type TranscriptionPrecision
} from "../../../packages/provider-contracts/src/index.js";
import type { DesktopJobProgress, DesktopJobResult, StartLocalJobRequest } from "./contracts.js";
import { SUPPORTED_LOCALES } from "./validation.js";

export type NleHost = "davinci-resolve" | "adobe-premiere-pro";

export interface NleBridgeJobRequest {
  host: NleHost;
  audioPath: string;
  timelineName: string;
  provider: StartLocalJobRequest["provider"];
  locale: StartLocalJobRequest["locale"];
  placementOffsetMs: number;
  /**
   * El audio que llega **ya empieza** en `placementOffsetMs`, porque el NLE lo recortó al renderizar.
   *
   * Existe porque ese milisegundaje significa dos cosas a la vez: dónde colocar el SRT en la
   * timeline —que se aplica siempre— y por dónde empezar a escuchar el archivo, que sólo aplica
   * cuando el archivo trae la timeline entera. Con un rango In/Out marcado, saltar el offset dentro
   * de un archivo que ya viene recortado se come el principio del tramo.
   *
   * Ausente es «cliente anterior a las marcas»: se conserva el salto de siempre.
   */
  audioStartsAtPlacement?: boolean;
  /**
   * Con cuántos bits transcribe el motor local, elegido en el panel del NLE.
   *
   * Está aquí y no sólo en la aplicación porque es el caso que lo motiva: desde Resolve, cerrar el
   * programa que retiene la VRAM no es una opción, así que la única salida real tiene que poder
   * elegirse sin salir del panel. Ausente es la precisión de fábrica.
   */
  precision?: StartLocalJobRequest["precision"];
  /** Si el motor puede bajar la precisión cuando falte memoria. Ausente es «no». */
  precisionFallback?: boolean;
}

export interface NleBridgeJobSnapshot {
  id: string;
  state: "queued" | "running" | "complete" | "error";
  progress: DesktopJobProgress | null;
  result: {
    srtPath: string;
    outputDirectory: string;
    cueCount: number;
    warningCount: number;
    elapsedMs: number;
    placementOffsetMs: number;
    /**
     * Con qué se pidió transcribir, y con qué se transcribió de verdad.
     *
     * Vuelven las dos porque el plugin es el caso que motiva todo esto: desde el NLE la bajada
     * automática puede activarse y ahí no hay pantalla de resultado que la cuente, así que sin este
     * dato un montajista entrega un SRT hecho en parte con cuatro bits sin manera de saberlo. Como
     * en el resto del proyecto, ausencia no se rellena: Azure y los trabajos anteriores a este campo
     * salen con `null` y lista vacía en vez de con una precisión inventada.
     */
    transcriptionPrecision: TranscriptionPrecision | null;
    transcriptionPrecisionsUsed: TranscriptionPrecision[];
  } | null;
  error: string;
}

export interface NleBridgeOptions {
  discoveryPath: string;
  startJob: (
    request: NleBridgeJobRequest,
    onProgress: (progress: DesktopJobProgress) => void
  ) => Promise<DesktopJobResult>;
  status: () => Promise<{ azureReady: boolean; busy: boolean }> | { azureReady: boolean; busy: boolean };
}

function json(response: ServerResponse, statusCode: number, value: unknown): void {
  response.writeHead(statusCode, {
    "Access-Control-Allow-Headers": "Authorization, Content-Type",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Origin": "*",
    "Cache-Control": "no-store",
    "Content-Type": "application/json; charset=utf-8"
  });
  response.end(`${JSON.stringify(value)}\n`);
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function parseSrtTimestamp(value: string): number {
  const match = /^(\d{2,}):([0-5]\d):([0-5]\d),(\d{3})$/u.exec(value);
  if (!match) throw new Error("El SRT contiene un timestamp no válido.");
  return Number(match[1]) * 3_600_000 + Number(match[2]) * 60_000 + Number(match[3]) * 1_000 + Number(match[4]);
}

function formatSrtTimestamp(milliseconds: number): string {
  const value = Math.max(0, Math.round(milliseconds));
  const hours = Math.floor(value / 3_600_000);
  const minutes = Math.floor(value % 3_600_000 / 60_000);
  const seconds = Math.floor(value % 60_000 / 1_000);
  const millis = value % 1_000;
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")},${String(millis).padStart(3, "0")}`;
}

export function offsetSrtTimestamps(srt: string, offsetMs: number): string {
  if (!Number.isFinite(offsetMs) || offsetMs < 0) throw new RangeError("El offset del SRT no es válido.");
  if (offsetMs === 0) return srt;
  let replacements = 0;
  const shifted = srt.replace(
    /^(\d{2,}:[0-5]\d:[0-5]\d,\d{3}) --> (\d{2,}:[0-5]\d:[0-5]\d,\d{3})(.*)$/gmu,
    (_line, start: string, end: string, suffix: string) => {
      replacements += 1;
      return `${formatSrtTimestamp(parseSrtTimestamp(start) + offsetMs)} --> ${formatSrtTimestamp(parseSrtTimestamp(end) + offsetMs)}${suffix}`;
    }
  );
  if (replacements === 0) throw new Error("El SRT no contiene cues que se puedan alinear.");
  return shifted;
}

async function createAlignedSrt(sourcePath: string, offsetMs: number): Promise<string> {
  if (offsetMs === 0) return sourcePath;
  const extension = extname(sourcePath);
  const alignedPath = join(dirname(sourcePath), `${basename(sourcePath, extension)}.aligned${extension || ".srt"}`);
  const shifted = offsetSrtTimestamps(await readFile(sourcePath, "utf8"), offsetMs);
  await writeFile(alignedPath, shifted, "utf8");
  return alignedPath;
}

async function readJsonBody(request: IncomingMessage): Promise<unknown> {
  let body = "";
  for await (const chunk of request) {
    body += String(chunk);
    if (body.length > 65_536) throw new Error("La solicitud del plugin es demasiado grande.");
  }
  try {
    return JSON.parse(body);
  } catch {
    throw new Error("El plugin envió JSON inválido.");
  }
}

async function validateJobRequest(value: unknown): Promise<NleBridgeJobRequest> {
  if (!value || typeof value !== "object") throw new Error("Solicitud del plugin inválida.");
  const request = value as Partial<NleBridgeJobRequest>;
  if (request.host !== "davinci-resolve" && request.host !== "adobe-premiere-pro") {
    throw new Error("El NLE no es compatible.");
  }
  if (typeof request.audioPath !== "string" || !isAbsolute(request.audioPath)) {
    throw new Error("La ruta de audio del NLE no es válida.");
  }
  const file = await stat(resolve(request.audioPath)).catch(() => null);
  if (!file?.isFile() || file.size < 44) throw new Error("El audio temporal del NLE no existe o está vacío.");
  if (typeof request.timelineName !== "string" || request.timelineName.trim().length === 0 || request.timelineName.length > 200) {
    throw new Error("El nombre de la timeline no es válido.");
  }
  if (request.provider !== "local" && request.provider !== "azure") throw new Error("El motor no es válido.");
  if (!SUPPORTED_LOCALES.includes(request.locale as StartLocalJobRequest["locale"])) throw new Error("El idioma no es válido.");
  const placementOffsetMs = request.placementOffsetMs ?? 0;
  if (!Number.isFinite(placementOffsetMs) || placementOffsetMs < 0 || placementOffsetMs > 86_400_000) {
    throw new Error("La posición del cabezal no es válida.");
  }
  // Una precisión que el motor no conoce se rechaza aquí y no dentro del worker: llegar hasta allí
  // significa haber renderizado el audio de la timeline entera para morir después.
  if (request.precision !== undefined && !isTranscriptionPrecision(request.precision)) {
    throw new Error("La precisión del motor no es válida.");
  }
  return {
    ...(request as NleBridgeJobRequest),
    placementOffsetMs: Math.round(placementOffsetMs),
    // Sólo cierto explícito cuenta: cualquier otra cosa que llegue por el puente —ausente, cadena,
    // número— se trata como el comportamiento de siempre, que es el que no pierde audio.
    audioStartsAtPlacement: (request as NleBridgeJobRequest).audioStartsAtPlacement === true,
    // Misma regla para la bajada de precisión, y por el mismo motivo de fondo: lo que cambia el
    // texto entregado sólo se activa con un sí explícito.
    precisionFallback: (request as NleBridgeJobRequest).precisionFallback === true
  };
}

export class NleBridge {
  readonly #options: NleBridgeOptions;
  readonly #token = randomBytes(32).toString("base64url");
  readonly #jobs = new Map<string, NleBridgeJobSnapshot>();
  #server: Server | null = null;

  constructor(options: NleBridgeOptions) {
    this.#options = options;
  }

  async start(): Promise<{ endpoint: string; token: string }> {
    if (this.#server) throw new Error("El puente NLE ya está iniciado.");
    const server = createServer((request, response) => {
      void this.#handle(request, response).catch((error: unknown) => {
        json(response, 500, { error: errorMessage(error) });
      });
    });
    await new Promise<void>((resolvePromise, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", () => resolvePromise());
    });
    this.#server = server;
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("No se pudo asignar un puerto al puente NLE.");
    const endpoint = `http://127.0.0.1:${address.port}`;
    await mkdir(resolve(this.#options.discoveryPath, ".."), { recursive: true });
    await writeFile(this.#options.discoveryPath, `${JSON.stringify({
      version: 1,
      endpoint,
      token: this.#token,
      pid: process.pid,
      createdAt: new Date().toISOString()
    }, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
    return { endpoint, token: this.#token };
  }

  disposeSync(): void {
    this.#server?.close();
    this.#server = null;
    rmSync(this.#options.discoveryPath, { force: true });
  }

  async #handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    if (request.method === "OPTIONS") {
      json(response, 204, {});
      return;
    }
    if (request.headers.authorization !== `Bearer ${this.#token}`) {
      json(response, 401, { error: "Token de plugin inválido." });
      return;
    }
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    if (request.method === "GET" && url.pathname === "/v1/status") {
      json(response, 200, {
        name: "Sincro Studio",
        version: 1,
        ...(await this.#options.status())
      });
      return;
    }
    if (request.method === "POST" && url.pathname === "/v1/jobs") {
      const jobRequest = await validateJobRequest(await readJsonBody(request));
      const id = randomUUID();
      const snapshot: NleBridgeJobSnapshot = {
        id,
        state: "queued",
        progress: null,
        result: null,
        error: ""
      };
      this.#jobs.set(id, snapshot);
      void this.#runJob(snapshot, jobRequest);
      json(response, 202, { id });
      return;
    }
    const match = /^\/v1\/jobs\/([0-9a-f-]+)$/iu.exec(url.pathname);
    if (request.method === "GET" && match) {
      const snapshot = this.#jobs.get(match[1]!);
      if (!snapshot) {
        json(response, 404, { error: "Trabajo de plugin no encontrado." });
        return;
      }
      json(response, 200, snapshot);
      return;
    }
    json(response, 404, { error: "Ruta del puente NLE no encontrada." });
  }

  async #runJob(snapshot: NleBridgeJobSnapshot, request: NleBridgeJobRequest): Promise<void> {
    snapshot.state = "running";
    try {
      const result = await this.#options.startJob(request, (progress) => {
        snapshot.progress = progress;
      });
      if (!result.srtPath) throw new Error("Sincro Studio no produjo un SRT para el NLE.");
      const alignedSrtPath = await createAlignedSrt(result.srtPath, request.placementOffsetMs);
      snapshot.state = "complete";
      snapshot.result = {
        srtPath: alignedSrtPath,
        outputDirectory: result.outputDirectory,
        cueCount: result.cueCount,
        warningCount: result.warningCount,
        elapsedMs: result.elapsedMs,
        placementOffsetMs: request.placementOffsetMs,
        transcriptionPrecision: result.transcriptionPrecision ?? null,
        transcriptionPrecisionsUsed: result.transcriptionPrecisionsUsed ?? []
      };
    } catch (error) {
      snapshot.state = "error";
      snapshot.error = errorMessage(error);
    }
  }
}
