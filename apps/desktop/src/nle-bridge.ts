import { randomBytes, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import { rmSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { basename, dirname, extname, isAbsolute, join, resolve } from "node:path";
import {
  isTranscriptionPrecision,
  type TranscriptionPrecision
} from "../../../packages/provider-contracts/src/index.js";
import type { LocalEngineMemoryReport } from "../../../packages/providers/src/index.js";
import {
  isTranslationLanguage,
  TRANSLATION_LANGUAGES,
  type TranslationLanguage
} from "../../../packages/translation-core/src/index.js";
import type { DesktopJobProgress, DesktopJobResult, StartLocalJobRequest } from "./contracts.js";
import { readErrorCode } from "./errors.js";
import { MAXIMUM_TRANSLATION_TARGETS, translationOutcomesOf } from "./translation-targets.js";
import { SUPPORTED_LOCALES } from "./validation.js";

export type NleHost = "davinci-resolve" | "adobe-premiere-pro";

/**
 * Qué sabe hacer este puente, para que el plugin pueda comprobarlo **antes** de trabajar.
 *
 * Existe por un fallo real y caro. El plugin instalado estaba al día y la aplicación que arrancó era
 * una compilación de dos días antes: no mandaba `relativeSrtPath` ni `firstCueMs` y no tenía la ruta
 * `/srt`. Cada pieza degradaba con elegancia por separado —el plugin caía al SRT absoluto, daba el
 * primer cue por cero y pedía el desplazado— y el conjunto colocaba el subtítulo en el sitio
 * equivocado y luego no podía corregirlo. Lo que el usuario vio al final de una transcripción de un
 * minuto fue «Ruta del puente NLE no encontrada», que no le dice nada de lo que pasa.
 *
 * Degradar sin avisar sólo vale cuando el resultado sigue siendo correcto. Aquí no lo era, así que
 * la desigualdad se declara y se dice en una frase. **Subir este número cada vez que el plugin pase
 * a necesitar algo que un puente anterior no da.**
 *
 * 1 · primera versión.
 * 2 · `relativeSrtPath`, `firstCueMs` y `GET /v1/jobs/:id/srt?offsetMs=` para colocar en su sitio.
 * 3 · `GET /v1/preflight?precision=` para poder PREGUNTAR antes de bajar la precisión.
 * 4 · `charactersPerLine`, `maxLines` y `minGapMs` en el trabajo: la composición se elige desde el
 *     panel del NLE, sin salir a la aplicación.
 * 5 · Lo que pide el panel en tres estados (D-103): `translationTargets` en el trabajo y
 *     `translationLanguages` en el estado, `translations` en el resultado —un SRT por idioma, ya
 *     alineado, o el motivo de que no saliera— y `POST /v1/jobs/:id/cancel` para detenerlo.
 */
export const NLE_BRIDGE_CONTRACT = 5;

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
  /**
   * Cómo componer los subtítulos, elegido en el panel del NLE.
   *
   * Los tres son opcionales y **ausencia significa el valor de fábrica**, no cero: un plugin
   * anterior al contrato 4 no los manda y tiene que seguir componiendo como siempre. Van al MISMO
   * compositor que usa la aplicación (invariante 4); esto no es una segunda implementación, es la
   * misma con otros números.
   */
  charactersPerLine?: number;
  maxLines?: number;
  minGapMs?: number;
  /**
   * A qué idiomas traducir, en el orden en que los eligió el usuario (contrato 5).
   *
   * Ausente o vacía es «no traducir», que es lo que hacía el panel antes de este contrato. Es la
   * misma traducción que la de la aplicación —el mismo trabajo, el mismo modelo, el mismo tope de
   * ocho idiomas—: el panel elige, no implementa nada.
   */
  translationTargets?: TranslationLanguage[];
}

/** Lo que salió de traducir a un idioma, tal como lo necesita el panel del NLE. */
export interface NleBridgeTranslation {
  targetLanguage: TranslationLanguage;
  /** El SRT de ese idioma ya alineado a la timeline y con nombre propio, o `null` si no salió. */
  srtPath: string | null;
  /** El código de error de `errors.ts` si ese idioma falló; `null` si salió bien. */
  failure: string | null;
}

export interface NleBridgeJobSnapshot {
  id: string;
  state: "queued" | "running" | "complete" | "error";
  progress: DesktopJobProgress | null;
  result: {
    /**
     * El SRT **absoluto**, con los tiempos ya desplazados a la posición de la timeline.
     *
     * Es el que se le entrega al usuario y el que abre el botón del panel: fuera del NLE es el único
     * que sirve, porque lleva escrito dónde va cada cue dentro del programa montado.
     */
    srtPath: string;
    /**
     * Cómo se llamará el clip en el Media Pool, para que el panel diga **qué buscar**.
     *
     * Sin esto, el panel decía «arrástralo tú» sin decir qué: el clip se llamaba «local» —por
     * `local.srt`, el identificador del proveedor— y se perdía entre el material del usuario. Un
     * entregable que no se puede encontrar es indistinguible de uno que no existe.
     */
    mediaPoolClipName: string;
    /**
     * El mismo SRT **relativo**: los tiempos empiezan en cero, al principio del tramo renderizado.
     *
     * Existe porque colocar el absoluto dentro de Resolve produce un clip que dura desde el
     * fotograma cero hasta el último cue —más de tres horas, con tres horas de vacío delante— y
     * colocado en cualquier sitio que no sea el principio exacto sale catastróficamente desplazado.
     * El relativo dura lo que dura el tramo. **No sustituye a `srtPath`**: es sólo para colocar.
     *
     * Con `placementOffsetMs` en cero los dos son el mismo archivo, y eso es correcto: no hay nada
     * que desplazar.
     */
    relativeSrtPath: string;
    /**
     * Dónde empieza el primer cue dentro del SRT relativo.
     *
     * Sin este dato no se puede comprobar una colocación: lo que se lee de Resolve es dónde empezó el
     * primer cue, que es el punto de inserción **más** este hueco. Confundirlos hace fallar la
     * verificación por un margen que no es un error.
     */
    firstCueMs: number;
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
    /**
     * Una entrada por idioma pedido, en el orden en que se pidieron (contrato 5). Vacía si no se
     * pidió traducir. Fallar un idioma no tumba el trabajo ni los demás idiomas, igual que en la
     * aplicación, así que el panel tiene que poder decir cuál salió y cuál no.
     */
    translations: NleBridgeTranslation[];
  } | null;
  error: string;
  /** Verdadero si lo detuvo el usuario desde el panel: no es un fallo y no se cuenta como tal. */
  cancelled?: boolean;
}

export interface NleBridgeOptions {
  discoveryPath: string;
  /**
   * Arranca el trabajo. La señal se aborta cuando el panel pide detenerlo (contrato 5), y quien la
   * recibe la ata al controlador del trabajo de la aplicación: detener desde el panel es exactamente
   * lo mismo que cancelar desde la aplicación, con los bloques guardados intactos (invariante 10).
   */
  startJob: (
    request: NleBridgeJobRequest,
    onProgress: (progress: DesktopJobProgress) => void,
    signal: AbortSignal
  ) => Promise<DesktopJobResult>;
  status: () => Promise<{ azureReady: boolean; busy: boolean }> | { azureReady: boolean; busy: boolean };
  /**
   * Qué va a pasar con la memoria **antes** de empezar, para la precisión pedida.
   *
   * Existe para que el panel del NLE pueda preguntar en vez de decidir por su cuenta. Bajar la
   * precisión cambia el resultado que el usuario va a entregar, y hasta ahora se hacía en silencio
   * y se contaba al final: enterarse de que el SRT salió en nf4 cuando ya está entregado no es
   * información, es una disculpa.
   *
   * El cálculo es el mismo que usa la aplicación —`localEngineMemoryReport`— y no una copia: dos
   * reglas para la misma decisión acaban discrepando, y la que discrepe en silencio será ésta.
   */
  memoryReport: (precision: TranscriptionPrecision) => Promise<LocalEngineMemoryReport>;
}

/**
 * Un entero opcional dentro de un rango, o un error claro.
 *
 * Devuelve un objeto para poder esparcirlo: ausente no añade la clave, y así «no lo mandó» y «mandó
 * el valor de fábrica» siguen siendo cosas distintas aguas abajo.
 */
function enteroEnRango(
  request: Record<string, unknown>,
  clave: string,
  minimo: number,
  maximo: number
): Record<string, number> {
  const valor = request[clave];
  if (valor === undefined || valor === null) return {};
  const numero = Number(valor);
  if (!Number.isInteger(numero) || numero < minimo || numero > maximo) {
    throw new Error(`${clave} tiene que ser un entero entre ${minimo} y ${maximo}.`);
  }
  return { [clave]: numero };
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

/**
 * El texto del error, sin la etiqueta de código.
 *
 * El panel de Resolve enseña este texto tal cual: no traduce por código como la aplicación. Así que
 * la etiqueta `[sincro:…]`, que en la aplicación siempre quita `readErrorCode`, aquí llegaba a la
 * pantalla —una falta de memoria salía como «[sincro:gpu_memory_exhausted] …»—, y `errors.ts`
 * promete que nunca se ve. Encontrado el 26 de noviembre de 2026 al llevar la guarda de modelos a
 * `executeDesktopJob`, que es por donde entran los trabajos del panel (D-099).
 */
function errorMessage(error: unknown): string {
  return readErrorCode(error instanceof Error ? error.message : String(error)).message;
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

/**
 * Dónde empieza el primer cue. Cero si el SRT no trae ninguno reconocible.
 *
 * No lanza a propósito: es un dato de apoyo para colocar, y perder un trabajo entero porque un SRT
 * raro no deja leer su primer timestamp sería absurdo cuando lo único que se pierde es precisión en
 * la comprobación.
 */
export function firstCueStartMs(srt: string): number {
  const match = /^(\d{2,}:[0-5]\d:[0-5]\d,\d{3}) --> /mu.exec(srt);
  if (!match) return 0;
  try {
    return parseSrtTimestamp(match[1]!);
  } catch {
    return 0;
  }
}

/**
 * Un SRT desplazado a petición del plugin, para corregir una colocación que no cayó donde debía.
 *
 * Vive en el puente y no en el plugin **porque el desplazamiento ya está aquí y ya está probado**.
 * Duplicar `offsetSrtTimestamps` dentro de `plugins/resolve/main.js` sería duplicar la única parte
 * del camino que hoy no falla, y en un archivo que ninguna prueba puede cargar porque requiere
 * Electron.
 *
 * Se escribe en el temporal del sistema y no junto al SRT entregado: es un artefacto de colocación,
 * no un resultado. La carpeta de salida del usuario no tiene por qué llenarse de variantes.
 */
async function createShiftedSrt(sourcePath: string, offsetMs: number, jobId: string): Promise<string> {
  if (offsetMs === 0) return sourcePath;
  const directory = join(tmpdir(), "Sincro Studio", "nle");
  await mkdir(directory, { recursive: true });
  const shiftedPath = join(directory, `${jobId}.${offsetMs}ms.srt`);
  await writeFile(shiftedPath, offsetSrtTimestamps(await readFile(sourcePath, "utf8"), offsetMs), "utf8");
  return shiftedPath;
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
    precisionFallback: (request as NleBridgeJobRequest).precisionFallback === true,
    /**
     * Los rangos son los mismos que valida la aplicación para un trabajo suyo, y por la misma razón:
     * un cliente puede mandar cualquier cosa. Fuera de rango se **rechaza** en vez de recortarse en
     * silencio — recortar produciría subtítulos que no son los que el usuario pidió sin decírselo.
     */
    ...enteroEnRango(request, "charactersPerLine", 1, 80),
    ...enteroEnRango(request, "maxLines", 1, 4),
    ...enteroEnRango(request, "minGapMs", 0, 5_000),
    ...idiomasDeTraduccion(request)
  };
}

/**
 * Los idiomas de traducción de la petición, validados con las reglas de la aplicación.
 *
 * Se **rechaza** lo que no vale en vez de quitarlo en silencio, por lo mismo que la composición: un
 * idioma desconocido que se cayera de la lista daría un trabajo que traduce menos de lo que se
 * pidió sin decirlo. Los repetidos sí se quitan —son el mismo idioma— conservando el orden.
 */
function idiomasDeTraduccion(request: Record<string, unknown>): { translationTargets?: TranslationLanguage[] } {
  const valor = request.translationTargets;
  if (valor === undefined || valor === null) return {};
  if (!Array.isArray(valor)) throw new Error("Los idiomas de traducción no son válidos.");
  if (valor.length > MAXIMUM_TRANSLATION_TARGETS) {
    throw new Error(`Se puede traducir a ${MAXIMUM_TRANSLATION_TARGETS} idiomas como máximo.`);
  }
  const idiomas: TranslationLanguage[] = [];
  for (const idioma of valor) {
    if (!isTranslationLanguage(idioma)) throw new Error("El idioma de traducción no es válido.");
    if (!idiomas.includes(idioma)) idiomas.push(idioma);
  }
  return idiomas.length > 0 ? { translationTargets: idiomas } : {};
}

export class NleBridge {
  readonly #options: NleBridgeOptions;
  readonly #token = randomBytes(32).toString("base64url");
  readonly #jobs = new Map<string, NleBridgeJobSnapshot>();
  /** El controlador de cada trabajo del panel, para poder detenerlo (contrato 5). */
  readonly #controllers = new Map<string, AbortController>();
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
      contract: NLE_BRIDGE_CONTRACT,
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
        contract: NLE_BRIDGE_CONTRACT,
        // Los idiomas a los que se puede traducir y el tope, para que el panel no tenga una lista
        // propia que se quede atrás cuando la aplicación cambie la suya.
        translationLanguages: TRANSLATION_LANGUAGES.map((language) => language.code),
        maxTranslationTargets: MAXIMUM_TRANSLATION_TARGETS,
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
    if (request.method === "GET" && url.pathname === "/v1/preflight") {
      const pedida = url.searchParams.get("precision") ?? "";
      if (!isTranscriptionPrecision(pedida)) {
        json(response, 400, { error: "La precisión pedida para el preflight no es válida." });
        return;
      }
      json(response, 200, await this.#options.memoryReport(pedida));
      return;
    }
    /**
     * Detener el trabajo desde el panel (contrato 5).
     *
     * Es «detener» y no «pausar», y el panel lo dice así: los bloques guardados se conservan, pero
     * una pasada nueva desde Resolve renderiza otro archivo de audio y no los aprovecharía. Prometer
     * que sigue donde quedó sería falso.
     */
    const cancelMatch = /^\/v1\/jobs\/([0-9a-f-]+)\/cancel$/iu.exec(url.pathname);
    if (request.method === "POST" && cancelMatch) {
      const snapshot = this.#jobs.get(cancelMatch[1]!);
      const controller = this.#controllers.get(cancelMatch[1]!);
      if (!snapshot) {
        json(response, 404, { error: "Trabajo de plugin no encontrado." });
        return;
      }
      if (!controller || snapshot.state === "complete" || snapshot.state === "error") {
        json(response, 409, { error: "El trabajo ya terminó: no queda nada que detener." });
        return;
      }
      controller.abort(new Error("Detenido desde el panel."));
      json(response, 202, { cancelled: true });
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
    // El SRT del trabajo desplazado N milisegundos, para que el plugin pueda corregir una colocación
    // que Resolve no dejó caer donde se pidió. Siempre se parte del RELATIVO: encadenar
    // desplazamientos sobre un archivo ya desplazado sumaría el offset dos veces.
    const shiftMatch = /^\/v1\/jobs\/([0-9a-f-]+)\/srt$/iu.exec(url.pathname);
    if (request.method === "GET" && shiftMatch) {
      const id = shiftMatch[1]!;
      const snapshot = this.#jobs.get(id);
      if (!snapshot?.result) {
        json(response, 404, { error: "Trabajo de plugin no encontrado o todavía sin SRT." });
        return;
      }
      const offsetMs = Math.round(Number(url.searchParams.get("offsetMs") ?? "0"));
      if (!Number.isFinite(offsetMs) || offsetMs < 0 || offsetMs > 86_400_000) {
        json(response, 400, { error: "El desplazamiento pedido para el SRT no es válido." });
        return;
      }
      json(response, 200, { srtPath: await createShiftedSrt(snapshot.result.relativeSrtPath, offsetMs, id), offsetMs });
      return;
    }
    json(response, 404, { error: "Ruta del puente NLE no encontrada." });
  }

  async #runJob(snapshot: NleBridgeJobSnapshot, request: NleBridgeJobRequest): Promise<void> {
    snapshot.state = "running";
    const controller = new AbortController();
    this.#controllers.set(snapshot.id, controller);
    try {
      const result = await this.#options.startJob(request, (progress) => {
        snapshot.progress = progress;
      }, controller.signal);
      if (!result.srtPath) throw new Error("Sincro Studio no produjo un SRT para el NLE.");
      const alignedSrtPath = await createAlignedSrt(result.srtPath, request.placementOffsetMs);
      // **Todo lo que espere va ANTES de tocar el estado.** El plugin sondea este objeto en bucle, y
      // un `await` entre «complete» y la asignación del resultado le deja ver un trabajo terminado
      // con `result: null`. No es hipotético: la primera versión de este cambio metió la lectura del
      // primer cue dentro del literal y la prueba cazó justo esa ventana.
      const firstCueMs = firstCueStartMs(await readFile(result.srtPath, "utf8").catch(() => ""));
      // Los dos SRT se renombran con el nombre de la timeline antes de devolverlos.
      //
      // El motor los escribe como `local.srt` —el identificador del proveedor— y Resolve nombra el
      // clip del Media Pool por el archivo. El usuario acababa con un clip llamado **«local»** entre
      // su material, sin forma de saber cuál era: indistinguible de que el plugin no hubiera hecho
      // nada, que fue literalmente lo que reportó. El nombre del entregable es parte del entregable.
      const nombreDeSalida = nleSrtBaseName(request.timelineName);
      const srtFinal = await renameForNle(alignedSrtPath, nombreDeSalida);
      const relativoFinal = alignedSrtPath === result.srtPath
        ? srtFinal
        : await renameForNle(result.srtPath, `${nombreDeSalida} (sin alinear)`);
      const translations = await traduccionesParaElNle(result, request.placementOffsetMs, nombreDeSalida);

      snapshot.result = {
        srtPath: srtFinal,
        /** Cómo se va a llamar el clip en el Media Pool, para que el panel diga qué buscar. */
        mediaPoolClipName: nombreDeSalida,
        // El relativo es el que sale del motor, antes de alinear. Se conserva porque es el único que
        // se puede colocar dentro del NLE sin arrastrar horas de vacío por delante.
        relativeSrtPath: relativoFinal,
        firstCueMs,
        outputDirectory: result.outputDirectory,
        cueCount: result.cueCount,
        warningCount: result.warningCount,
        elapsedMs: result.elapsedMs,
        placementOffsetMs: request.placementOffsetMs,
        transcriptionPrecision: result.transcriptionPrecision ?? null,
        transcriptionPrecisionsUsed: result.transcriptionPrecisionsUsed ?? [],
        translations
      };
      snapshot.state = "complete";
    } catch (error) {
      snapshot.state = "error";
      snapshot.cancelled = controller.signal.aborted;
      snapshot.error = controller.signal.aborted ? "Detenido desde el panel." : errorMessage(error);
    } finally {
      this.#controllers.delete(snapshot.id);
    }
  }
}

/**
 * Cada traducción, alineada a la timeline y con un nombre que diga su idioma.
 *
 * Se tratan igual que el SRT principal —mismo desplazamiento, mismo renombrado que nunca pisa nada
 * (invariante 7)— porque fuera del NLE son entregables igual de válidos. Un idioma que falló viaja
 * con su código y sin ruta: fallar uno no borra los demás.
 */
async function traduccionesParaElNle(
  result: DesktopJobResult,
  offsetMs: number,
  nombreDeSalida: string
): Promise<NleBridgeTranslation[]> {
  const traducciones: NleBridgeTranslation[] = [];
  for (const outcome of translationOutcomesOf(result)) {
    if (!outcome.srtPath || outcome.failure) {
      traducciones.push({ targetLanguage: outcome.targetLanguage, srtPath: null, failure: outcome.failure ?? "translation_failed" });
      continue;
    }
    const alineado = await createAlignedSrt(outcome.srtPath, offsetMs);
    traducciones.push({
      targetLanguage: outcome.targetLanguage,
      srtPath: await renameForNle(alineado, `${nombreDeSalida}.${outcome.targetLanguage}`),
      failure: null
    });
  }
  return traducciones;
}

/**
 * El nombre con el que aparecerá el clip en el Media Pool del NLE.
 *
 * Resolve nombra el clip por el archivo, y el motor escribe `local.srt` —el identificador del
 * proveedor—, así que el usuario acababa con un clip llamado **«local»** entre su material. Sin
 * forma de reconocerlo, eso es indistinguible de que el plugin no hubiera hecho nada, que es
 * literalmente lo que reportó.
 *
 * Se sanea con el mismo criterio que el resto del proyecto: fuera lo que Windows no admite en un
 * nombre de archivo, y un tope para no chocar con el límite de ruta. Si no queda nada utilizable se
 * usa un nombre genérico antes que uno vacío.
 */
export function nleSrtBaseName(timelineName: string): string {
  const limpio = String(timelineName ?? "")
    .replace(/[<>:"/\\|?*\u0000-\u001f]/gu, "-")
    .replace(/\s+/gu, " ")
    .replace(/^[ .]+|[ .]+$/gu, "")
    .slice(0, 80)
    .trim();
  return limpio.length > 0 ? `${limpio} - subtitulos` : "Subtitulos de Sincro Studio";
}

/**
 * Deja el SRT con su nombre definitivo, y **nunca pisa un archivo que ya exista**.
 *
 * Dos transcripciones de la misma timeline producirían el mismo nombre, y sobrescribir la anterior
 * sería destruir un entregable ya hecho (invariante 7). Se numera en vez de reemplazar.
 *
 * Si el renombrado falla se devuelve la ruta original: un nombre feo es un problema mucho menor que
 * perder el SRT que se acaba de transcribir.
 */
async function renameForNle(sourcePath: string, baseName: string): Promise<string> {
  const directorio = dirname(sourcePath);
  const extension = extname(sourcePath) || ".srt";
  for (let intento = 0; intento < 100; intento += 1) {
    const candidato = join(directorio, `${baseName}${intento === 0 ? "" : ` (${intento + 1})`}${extension}`);
    if (candidato === sourcePath) return sourcePath;
    if (await stat(candidato).then(() => true).catch(() => false)) continue;
    try {
      await rename(sourcePath, candidato);
      return candidato;
    } catch {
      return sourcePath;
    }
  }
  return sourcePath;
}
