import { sincroError } from "./errors.js";
import type { AzureBatchOptions } from "../../../packages/providers/src/azure.js";
import { testAzureSpeechConnection } from "../../../packages/providers/src/azure.js";
import { AzureAccountSession } from "./azure-account-session.js";
import { toPublicAzureSettings, validateAzureSettingsInput, type StoredAzureSettings } from "./azure-config.js";
import { AzureSettingsStore } from "./azure-settings-store.js";
import type {
  AzureConnectionResult,
  AzureDeviceCodePrompt,
  AzureSettingsInput,
  AzureSettingsPublic
} from "./contracts.js";

export class AzureRuntime {
  readonly #store: AzureSettingsStore;
  readonly #account = new AzureAccountSession();

  constructor(path: string, credentialScriptPath: string) {
    this.#store = new AzureSettingsStore(path, credentialScriptPath);
  }

  async #load(): Promise<StoredAzureSettings> {
    return this.#store.load();
  }

  #sessionState(settings: StoredAzureSettings): { connected: boolean; accountUsername: string } {
    return {
      connected: settings.authMode === "api-key" ? Boolean(settings.lastTestedAt) : this.#account.connected,
      accountUsername: this.#account.username
    };
  }

  async status(): Promise<AzureSettingsPublic> {
    const settings = await this.#load();
    return toPublicAzureSettings(settings, this.#sessionState(settings));
  }

  async save(input: AzureSettingsInput): Promise<AzureSettingsPublic> {
    const previous = await this.#load();
    const next = validateAzureSettingsInput(input, previous);
    next.lastTestedAt = "";
    this.#account.disconnect();
    await this.#store.save(next);
    return toPublicAzureSettings(next, this.#sessionState(next));
  }

  async clear(): Promise<AzureSettingsPublic> {
    this.#account.disconnect();
    await this.#store.clear();
    return this.status();
  }

  async #authOptions(settings: StoredAzureSettings): Promise<Pick<AzureBatchOptions, "key" | "authorizationHeader">> {
    if (settings.authMode === "api-key") return { key: settings.key };
    return { authorizationHeader: () => this.#account.authorizationHeader(settings) };
  }

  async test(): Promise<AzureConnectionResult> {
    const settings = await this.#load();
    const auth = await this.#authOptions(settings);
    await testAzureSpeechConnection({
      ...auth,
      ...(settings.region ? { region: settings.region } : {}),
      ...(settings.endpoint ? { endpoint: settings.endpoint } : {})
    });
    settings.lastTestedAt = new Date().toISOString();
    await this.#store.save(settings);
    const publicSettings = toPublicAzureSettings(settings, this.#sessionState(settings));
    return { ok: true, message: "Conexión con Azure Speech verificada.", testedAt: settings.lastTestedAt, settings: publicSettings };
  }

  async connect(onPrompt: (prompt: AzureDeviceCodePrompt) => void): Promise<AzureConnectionResult> {
    const settings = await this.#load();
    if (settings.authMode !== "entra") throw new Error("Selecciona Cuenta Microsoft para iniciar sesión.");
    validateAzureSettingsInput({
      authMode: settings.authMode,
      region: settings.region,
      endpoint: settings.endpoint,
      tenantId: settings.tenantId,
      clientId: settings.clientId,
      ratePerHourUsd: settings.ratePerHourUsd
    }, settings);
    await this.#account.connect(settings, onPrompt);
    return this.test();
  }

  async batchOptions(): Promise<AzureBatchOptions> {
    const settings = await this.#load();
    const publicSettings = toPublicAzureSettings(settings, this.#sessionState(settings));
    if (!publicSettings.connected) throw sincroError("azure_not_configured", "Configura y prueba la conexión con Azure antes de procesar.");
    const auth = await this.#authOptions(settings);
    return {
      ...auth,
      ...(settings.region ? { region: settings.region } : {}),
      ...(settings.endpoint ? { endpoint: settings.endpoint } : {}),
      containerSasUrl: settings.containerSasUrl,
      ratePerHourUsd: settings.ratePerHourUsd
    };
  }
}
