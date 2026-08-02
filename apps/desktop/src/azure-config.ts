import type { AzureAuthMode, AzureSettingsInput, AzureSettingsPublic } from "./contracts.js";

export interface StoredAzureSettings {
  version: 1;
  authMode: AzureAuthMode;
  region: string;
  endpoint: string;
  tenantId: string;
  clientId: string;
  key: string;
  containerSasUrl: string;
  ratePerHourUsd: number;
  lastTestedAt: string;
}

export const EMPTY_AZURE_SETTINGS: StoredAzureSettings = {
  version: 1,
  authMode: "api-key",
  region: "",
  endpoint: "",
  tenantId: "organizations",
  clientId: "",
  key: "",
  containerSasUrl: "",
  ratePerHourUsd: 1,
  lastTestedAt: ""
};

function clean(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function validateHttpsUrl(value: string, label: string, allowSecretQuery = false): string {
  if (!value) return "";
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new TypeError(`${label} no es una URL válida.`);
  }
  if (url.protocol !== "https:") throw new TypeError(`${label} debe usar HTTPS.`);
  if (url.username || url.password) throw new TypeError(`${label} no puede incluir usuario ni contraseña.`);
  if (!allowSecretQuery && (url.search || url.hash)) throw new TypeError(`${label} no puede incluir parámetros ni fragmentos.`);
  if (allowSecretQuery && !url.searchParams.has("sig")) throw new TypeError(`${label} no contiene una firma SAS.`);
  return url.toString();
}

export function validateAzureSettingsInput(value: unknown, previous: StoredAzureSettings = EMPTY_AZURE_SETTINGS): StoredAzureSettings {
  if (!value || typeof value !== "object") throw new TypeError("La configuración de Azure no es válida.");
  const input = value as Partial<AzureSettingsInput>;
  if (input.authMode !== "api-key" && input.authMode !== "entra") throw new TypeError("El método de acceso de Azure no es válido.");
  const region = clean(input.region).toLowerCase();
  if (region && !/^[a-z0-9-]+$/.test(region)) throw new TypeError("La región de Azure no es válida.");
  const endpoint = validateHttpsUrl(clean(input.endpoint), "El endpoint de Azure").replace(/\/$/, "");
  const tenantId = clean(input.tenantId) || "organizations";
  const clientId = clean(input.clientId);
  const suppliedKey = clean(input.key);
  const suppliedSas = clean(input.containerSasUrl);
  const key = suppliedKey || previous.key;
  const containerSasUrl = suppliedSas
    ? validateHttpsUrl(suppliedSas, "La URL SAS del contenedor", true)
    : previous.containerSasUrl;
  const ratePerHourUsd = Number(input.ratePerHourUsd);
  if (!Number.isFinite(ratePerHourUsd) || ratePerHourUsd < 0 || ratePerHourUsd > 1_000) {
    throw new RangeError("La tarifa estimada de Azure debe estar entre 0 y 1000 USD por hora.");
  }
  if (input.authMode === "api-key") {
    if (!region && !endpoint) throw new TypeError("Indica la región o el endpoint de Azure Speech.");
    if (!key) throw new TypeError("Falta la clave de Azure Speech.");
  } else {
    if (!endpoint) throw new TypeError("La conexión con cuenta requiere el endpoint personalizado del recurso.");
    if (!clientId) throw new TypeError("La conexión con cuenta requiere el Client ID de la aplicación de Microsoft Entra.");
  }
  if (!containerSasUrl) throw new TypeError("Falta la URL SAS del contenedor temporal de Azure Blob Storage.");
  return {
    version: 1,
    authMode: input.authMode,
    region,
    endpoint,
    tenantId,
    clientId,
    key,
    containerSasUrl,
    ratePerHourUsd,
    lastTestedAt: previous.lastTestedAt
  };
}

export function toPublicAzureSettings(
  value: StoredAzureSettings,
  session: { connected: boolean; accountUsername?: string } = { connected: false }
): AzureSettingsPublic {
  const baseConfigured = Boolean(value.containerSasUrl && (value.endpoint || value.region));
  const configured = value.authMode === "api-key"
    ? baseConfigured && Boolean(value.key)
    : baseConfigured && Boolean(value.clientId && value.endpoint);
  return {
    authMode: value.authMode,
    region: value.region,
    endpoint: value.endpoint,
    tenantId: value.tenantId,
    clientId: value.clientId,
    ratePerHourUsd: value.ratePerHourUsd,
    keyStored: Boolean(value.key),
    containerSasStored: Boolean(value.containerSasUrl),
    configured,
    connected: configured && session.connected,
    accountUsername: session.accountUsername ?? "",
    lastTestedAt: value.lastTestedAt
  };
}
