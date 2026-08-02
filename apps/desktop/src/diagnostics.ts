import { cpus, freemem, release, totalmem, type as osType } from "node:os";
import type { DesktopDiagnosticRequest } from "./contracts.js";

const SECRET_KEY = /(?:authorization|credential|password|secret|speechkey|token|sas|signature|api[-_]?key)/iu;
const URL_PATTERN = /https?:\/\/[^\s"'<>]+/giu;
const BEARER_PATTERN = /\bBearer\s+[A-Za-z0-9._~+/-]+=*/giu;
const WINDOWS_USER_PATTERN = /\b[A-Za-z]:\\Users\\[^\\\s]+/giu;
const INLINE_SECRET_PATTERN = /\b(api[-_ ]?key|token|secret|password|signature|sig|sas)\s*[:=]\s*[^\s,;]+/giu;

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
    .replace(WINDOWS_USER_PATTERN, (prefix) => `${prefix.slice(0, 3)}[USUARIO]`);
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
