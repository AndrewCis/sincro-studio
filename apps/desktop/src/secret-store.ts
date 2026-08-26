import { sincroError } from "./errors.js";
import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { spawn } from "node:child_process";
import { dirname } from "node:path";
import { safeStorage } from "electron";

/**
 * Un secreto suelto, guardado donde el sistema guarda secretos.
 *
 * Nace del token de Hugging Face (D-080), pero no es una pieza para él: es el mecanismo que ya usaba
 * `AzureSettingsStore` —Credential Manager en Windows, `safeStorage` en el resto— separado de lo que
 * guardaba, para que el segundo secreto del producto no obligue a copiar cuarenta líneas de
 * interoperación con `advapi32`. `windows-credential-store.ps1` ya aceptaba cualquier `-Target`;
 * lo único que faltaba era llamarlo desde otro sitio.
 *
 * **Nunca devuelve el secreto al renderer.** La interfaz pregunta si hay uno guardado y lo escribe;
 * leerlo es cosa del proceso principal, que es quien lo usa (invariante 8).
 *
 * `AzureSettingsStore` sigue con su propia copia: migrarlo es un refactor de una ruta que funciona y
 * toca credenciales de verdad, y no se hace de paso mientras se arregla otra cosa.
 */
export class SecretStore {
  readonly #path: string;
  readonly #credentialScriptPath: string;
  readonly #windowsTarget: string;

  constructor(options: { path: string; credentialScriptPath: string; windowsTarget: string }) {
    this.#path = options.path;
    this.#credentialScriptPath = options.credentialScriptPath;
    this.#windowsTarget = options.windowsTarget;
  }

  async #windowsCredential(operation: "read" | "write" | "delete", input = ""): Promise<string> {
    return new Promise((entregar, rechazar) => {
      const child = spawn("powershell.exe", [
        "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass",
        "-File", this.#credentialScriptPath,
        "-Operation", operation,
        "-Target", this.#windowsTarget
      ], { windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
      let stdout = "";
      let stderr = "";
      child.stdout.setEncoding("utf8");
      child.stderr.setEncoding("utf8");
      child.stdout.on("data", (chunk: string) => { stdout += chunk; });
      child.stderr.on("data", (chunk: string) => { stderr += chunk; });
      child.once("error", rechazar);
      child.once("close", (code) => code === 0
        ? entregar(stdout.trim())
        : rechazar(new Error(`Windows Credential Manager falló (${code ?? -1}): ${stderr.trim().slice(0, 500)}`)));
      child.stdin.end(input, "utf8");
    });
  }

  /** El secreto guardado, o cadena vacía si no hay ninguno. Nunca lanza por «no hay». */
  async read(): Promise<string> {
    if (process.platform === "win32") {
      const encoded = await this.#windowsCredential("read");
      return encoded ? Buffer.from(encoded, "base64").toString("utf8") : "";
    }
    const encrypted = await readFile(this.#path).catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return null;
      throw error;
    });
    if (!encrypted) return "";
    if (!safeStorage.isEncryptionAvailable()) {
      throw sincroError("secure_storage_unavailable", "El almacenamiento seguro del sistema no está disponible.");
    }
    return safeStorage.decryptString(encrypted);
  }

  async write(value: string): Promise<void> {
    if (process.platform === "win32") {
      await this.#windowsCredential("write", value);
      return;
    }
    if (!safeStorage.isEncryptionAvailable()) {
      throw sincroError("secure_storage_unavailable", "El almacenamiento seguro del sistema no está disponible.");
    }
    await mkdir(dirname(this.#path), { recursive: true });
    const encrypted = safeStorage.encryptString(value);
    // Se escribe aparte y se renombra: un corte a media escritura no puede dejar un secreto a medias
    // en el sitio bueno, que se leería como un token corrupto y daría un 401 imposible de entender.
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
