import { sincroError } from "./errors.js";
import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { spawn } from "node:child_process";
import { dirname } from "node:path";
import { safeStorage } from "electron";
import { EMPTY_AZURE_SETTINGS, type StoredAzureSettings } from "./azure-config.js";

export class AzureSettingsStore {
  readonly #path: string;
  readonly #credentialScriptPath: string;
  static readonly WINDOWS_TARGET = "SincroStudio.AzureSpeech";

  constructor(path: string, credentialScriptPath: string) {
    this.#path = path;
    this.#credentialScriptPath = credentialScriptPath;
  }

  async #windowsCredential(operation: "read" | "write" | "delete", input = ""): Promise<string> {
    return new Promise((resolvePromise, reject) => {
      const child = spawn("powershell.exe", [
        "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass",
        "-File", this.#credentialScriptPath,
        "-Operation", operation,
        "-Target", AzureSettingsStore.WINDOWS_TARGET
      ], { windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
      let stdout = "";
      let stderr = "";
      child.stdout.setEncoding("utf8");
      child.stderr.setEncoding("utf8");
      child.stdout.on("data", (chunk: string) => { stdout += chunk; });
      child.stderr.on("data", (chunk: string) => { stderr += chunk; });
      child.once("error", reject);
      child.once("close", (code) => code === 0
        ? resolvePromise(stdout.trim())
        : reject(new Error(`Windows Credential Manager falló (${code ?? -1}): ${stderr.trim().slice(0, 500)}`)));
      child.stdin.end(input, "utf8");
    });
  }

  async load(): Promise<StoredAzureSettings> {
    if (process.platform === "win32") {
      const encoded = await this.#windowsCredential("read");
      if (!encoded) return { ...EMPTY_AZURE_SETTINGS };
      try {
        return { ...EMPTY_AZURE_SETTINGS, ...JSON.parse(Buffer.from(encoded, "base64").toString("utf8")), version: 1 };
      } catch {
        throw new Error("No se pudo leer la configuración de Azure desde Windows Credential Manager.");
      }
    }
    const encrypted = await readFile(this.#path).catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return null;
      throw error;
    });
    if (!encrypted) return { ...EMPTY_AZURE_SETTINGS };
    if (!safeStorage.isEncryptionAvailable()) throw sincroError("secure_storage_unavailable", "El almacenamiento seguro del sistema no está disponible.");
    try {
      const parsed = JSON.parse(safeStorage.decryptString(encrypted)) as Partial<StoredAzureSettings>;
      return { ...EMPTY_AZURE_SETTINGS, ...parsed, version: 1 };
    } catch {
      throw new Error("No se pudo descifrar la configuración de Azure para este usuario.");
    }
  }

  async save(value: StoredAzureSettings): Promise<void> {
    if (process.platform === "win32") {
      await this.#windowsCredential("write", JSON.stringify(value));
      return;
    }
    if (!safeStorage.isEncryptionAvailable()) throw sincroError("secure_storage_unavailable", "El almacenamiento seguro del sistema no está disponible.");
    await mkdir(dirname(this.#path), { recursive: true });
    const encrypted = safeStorage.encryptString(JSON.stringify(value));
    const temporary = `${this.#path}.${process.pid}.tmp`;
    await writeFile(temporary, encrypted, { mode: 0o600 });
    await rename(temporary, this.#path);
  }

  async clear(): Promise<void> {
    if (process.platform === "win32") await this.#windowsCredential("delete");
    await unlink(this.#path).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT") throw error;
    });
  }
}
