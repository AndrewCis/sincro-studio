import { cpus, freemem, release, totalmem, type as osType } from "node:os";
import type { DesktopDiagnosticRequest } from "./contracts.js";

const SECRET_KEY = /(?:authorization|credential|password|secret|speechkey|token|sas|signature|api[-_]?key)/iu;
const URL_PATTERN = /https?:\/\/[^\s"'<>]+/giu;
const BEARER_PATTERN = /\bBearer\s+[A-Za-z0-9._~+/-]+=*/giu;
const INLINE_SECRET_PATTERN = /\b(api[-_ ]?key|token|secret|password|signature|sig|sas)\s*[:=]\s*[^\s,;]+/giu;

/**
 * El nombre del usuario dentro de una ruta.
 *
 * Lo que hay que tapar es **el nombre**, no la ruta: la unidad, las carpetas y el archivo son
 * justo lo que hace útil un mensaje de error, y quien lee un diagnóstico necesita saber si el
 * medio estaba en `Videos` o en una unidad de red. Por eso el prefijo se captura y se vuelve a
 * escribir tal cual, y sólo se sustituye el segmento del nombre.
 *
 * Cuatro formas, porque las cuatro llegan de verdad:
 *
 * ```text
 * C:\Users\juani\Videos\clip.mp4      Windows
 * C:/Users/juani/Videos/clip.mp4      barras normales; Node, FFmpeg y yt-dlp las devuelven así
 * \\NAS\Users\juani\clip.mp4          UNC, medios en una unidad de red
 * /Users/juani/Movies/clip.mov        macOS, cuando llegue MAC-2
 * ```
 *
 * `[\\/]{1,2}` acepta además la ruta con las barras dobladas, que es como queda dentro de una
 * cadena JSON ya serializada. Es red de seguridad, no la vía principal: se redacta sobre el valor
 * y no sobre el texto serializado, pero un log o un mensaje que ya venga escapado tampoco debería
 * escaparse por eso.
 *
 * **Dónde termina el nombre.** El patrón anterior cortaba en el primer espacio (`[^\\\s]+`), y
 * `C:\Users\Juan Cisneros\Videos\clip.mp4` dejaba escapar el apellido: media invariante 8 rota.
 * Pero un espacio también separa palabras de una frase, así que la regla no puede ser «hasta el
 * siguiente separador» a secas: «No se pudo abrir C:\Users\juani porque el disco está lleno» se
 * redactaría entero y el mensaje dejaría de decir nada. La regla es entonces:
 *
 * - una palabra suelta siempre, y
 * - varias palabras sólo si a la última la sigue un separador o una comilla, que es lo que
 *   convierte «Juan Cisneros» en un segmento de ruta y no en dos palabras de una frase.
 *
 * Los caracteres ilegales en un nombre de archivo de Windows (`: * ? " < > |`) quedan fuera del
 * segmento: son los que delatan que ya se está leyendo otra cosa, y gracias a eso
 * «copiar C:\Users\juani a D:\copia.mp4» sólo pierde el nombre.
 *
 * Residuo conocido y aceptado: un nombre con espacio que además termine el texto sin separador
 * ni comilla —`C:\Users\Juan Cisneros` y nada más— sólo pierde la primera palabra. Ahí no hay
 * forma de distinguir un apellido de la siguiente palabra de una frase, y equivocarse por el otro
 * lado destroza mensajes de error; en la práctica quien nombra una carpeta al final la entrecomilla
 * (`ENOENT ... mkdir 'C:\Users\Juan Cisneros'`), y eso sí se cubre.
 */
const USER_IN_PATH_PATTERN =
  /((?:[A-Za-z]:|\\{2}[^\\/\s]+)?[\\/]{1,2}Users[\\/]{1,2})(?:[^\\/:*?"'<>|\s]+(?:[ ][^\\/:*?"'<>|\s]+){1,4}(?=[\\/"'])|[^\\/:*?"'<>|\s]+)/giu;

function redactUrl(value: string): string {
  try {
    const url = new URL(value);
    url.username = "";
    url.password = "";
    url.search = "";
    url.hash = "";
    return url.toString();
  } catch {
    return "[URL redactada]";
  }
}

export function redactDiagnosticString(value: string): string {
  return value
    .replace(BEARER_PATTERN, "Bearer [REDACTADO]")
    .replace(URL_PATTERN, (url) => redactUrl(url))
    .replace(INLINE_SECRET_PATTERN, "$1=[REDACTADO]")
    // Se reescribe el prefijo capturado y se sustituye sólo el nombre: `C:\Users\[USUARIO]\…`
    // sigue siendo una ruta que el usuario reconoce y por la que puede navegar.
    .replace(USER_IN_PATH_PATTERN, (_match, prefix: string) => `${prefix}[USUARIO]`);
}

export function redactDiagnosticData(value: unknown, key = ""): unknown {
  if (SECRET_KEY.test(key)) return "[REDACTADO]";
  if (typeof value === "string") return redactDiagnosticString(value).slice(0, 4_000);
  if (Array.isArray(value)) return value.slice(0, 500).map((item) => redactDiagnosticData(item));
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>)
      .slice(0, 500)
      .map(([entryKey, entryValue]) => [entryKey, redactDiagnosticData(entryValue, entryKey)])
  );
}

export function validateDiagnosticRequest(value: unknown): DesktopDiagnosticRequest {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new TypeError("El contexto de diagnóstico no es válido.");
  }
  const serialized = JSON.stringify(value);
  if (serialized.length > 100_000) throw new RangeError("El contexto de diagnóstico es demasiado grande.");
  const input = value as Partial<DesktopDiagnosticRequest>;
  const safeString = (candidate: unknown): string => typeof candidate === "string" ? candidate.slice(0, 4_000) : "";
  const queue = input.queue && typeof input.queue === "object"
    ? Object.fromEntries(Object.entries(input.queue).map(([status, count]) => [
      status.slice(0, 50),
      typeof count === "number" && Number.isFinite(count) ? Math.max(0, Math.round(count)) : 0
    ]))
    : {};
  return {
    interfaceLanguage: safeString(input.interfaceLanguage),
    theme: safeString(input.theme),
    view: safeString(input.view),
    provider: safeString(input.provider),
    queue,
    lastError: safeString(input.lastError),
    azure: {
      configured: Boolean(input.azure?.configured),
      connected: Boolean(input.azure?.connected),
      authMode: input.azure?.authMode === "api-key" || input.azure?.authMode === "entra"
        ? input.azure.authMode
        : null
    }
  };
}

export function createDiagnosticReport(
  request: DesktopDiagnosticRequest,
  appVersion: string,
  runtimeVersions: Readonly<Record<string, string | undefined>> = process.versions,
  compute: Readonly<Record<string, unknown>> | null = null
): Record<string, unknown> {
  const cpuList = cpus();
  return {
    compute,
    formatVersion: 1,
    createdAt: new Date().toISOString(),
    application: {
      name: "Sincro Studio",
      version: appVersion
    },
    system: {
      platform: process.platform,
      architecture: process.arch,
      os: osType(),
      release: release(),
      cpuModel: cpuList[0]?.model.trim() ?? "unknown",
      logicalCpuCount: cpuList.length,
      totalMemoryMiB: Math.round(totalmem() / 1024 / 1024),
      freeMemoryMiB: Math.round(freemem() / 1024 / 1024)
    },
    runtime: redactDiagnosticData(runtimeVersions),
    applicationState: redactDiagnosticData(request),
    privacy: {
      secretsIncluded: false,
      pathsAndUrlCredentialsRedacted: true
    }
  };
}
