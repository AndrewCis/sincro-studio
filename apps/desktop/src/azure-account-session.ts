import { sincroError } from "./errors.js";
import { DeviceCodeCredential, type AuthenticationRecord } from "@azure/identity";
import type { AzureDeviceCodePrompt } from "./contracts.js";
import type { StoredAzureSettings } from "./azure-config.js";

const COGNITIVE_SERVICES_SCOPE = "https://cognitiveservices.azure.com/.default";

export class AzureAccountSession {
  #credential: DeviceCodeCredential | null = null;
  #record: AuthenticationRecord | null = null;
  #configurationKey = "";

  get connected(): boolean {
    return Boolean(this.#credential && this.#record);
  }

  get username(): string {
    return this.#record?.username ?? "";
  }

  disconnect(): void {
    this.#credential = null;
    this.#record = null;
    this.#configurationKey = "";
  }

  async connect(settings: StoredAzureSettings, onPrompt: (prompt: AzureDeviceCodePrompt) => void): Promise<void> {
    const configurationKey = `${settings.tenantId}:${settings.clientId}`;
    const credential = new DeviceCodeCredential({
      tenantId: settings.tenantId,
      clientId: settings.clientId,
      userPromptCallback: (info) => onPrompt({
        message: info.message,
        userCode: info.userCode,
        verificationUri: info.verificationUri
      })
    });
    const record = await credential.authenticate(COGNITIVE_SERVICES_SCOPE);
    if (!record) throw new Error("No se pudo completar el inicio de sesión con Microsoft Entra.");
    this.#credential = credential;
    this.#record = record;
    this.#configurationKey = configurationKey;
  }

  async authorizationHeader(settings: StoredAzureSettings): Promise<string> {
    const configurationKey = `${settings.tenantId}:${settings.clientId}`;
    if (!this.#credential || !this.#record || this.#configurationKey !== configurationKey) {
      throw sincroError("azure_account_missing", "Conecta tu cuenta de Azure antes de usar este motor.");
    }
    const token = await this.#credential.getToken(COGNITIVE_SERVICES_SCOPE);
    if (!token?.token) throw new Error("Microsoft Entra no devolvió un token para Azure Speech.");
    return `Bearer ${token.token}`;
  }
}
