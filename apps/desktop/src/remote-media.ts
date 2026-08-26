import { sincroError } from "./errors.js";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { lookup } from "node:dns/promises";
import { rmSync } from "node:fs";
import { access, mkdir, readdir, rm, stat } from "node:fs/promises";
import { isIP } from "node:net";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import {
  findPythonExecutable,
  ytDlpFallbackExecutable
} from "../../../packages/platform-core/src/index.js";
import type { DesktopMediaInspection, RemoteMediaProgress } from "./contracts.js";
import { inspectForDesktop } from "./local-job.js";

const MAX_REMOTE_MEDIA_BYTES = 2 * 1024 * 1024 * 1024;

export function isPrivateNetworkAddress(value: string): boolean {
  const address = value.toLowerCase().replace(/^\[|\]$/g, "");
  if (address.startsWith("::ffff:")) return isPrivateNetworkAddress(address.slice(7));
  if (isIP(address) === 4) {
    const [a = 0, b = 0] = address.split(".").map(Number);
    return a === 0
      || a === 10
      || a === 127
      || (a === 100 && b >= 64 && b <= 127)
      || (a === 169 && b === 254)
      || (a === 172 && b >= 16 && b <= 31)
      || (a === 192 && b === 168)
      || (a === 198 && (b === 18 || b === 19))
      || a >= 224;
  }
  if (isIP(address) === 6) {
    return address === "::"
      || address === "::1"
      || address.startsWith("fc")
      || address.startsWith("fd")
      || /^fe[89ab]/u.test(address);
  }
  return false;
}

export function validateRemoteVideoUrl(value: unknown): URL {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw sincroError("link_not_https", "Pega un enlace HTTPS de un video.");
  }
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    throw new TypeError("El enlace del video no es valido.");
  }
  if (url.protocol !== "https:") throw new TypeError("El enlace debe usar HTTPS.");
  if (url.username || url.password) throw sincroError("link_has_credentials", "El enlace no puede incluir credenciales.");
  const hostname = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (!hostname || hostname === "localhost" || hostname.endsWith(".local") || isPrivateNetworkAddress(hostname)) {
    throw new TypeError("El enlace debe apuntar a un sitio publico.");
  }
  url.hash = "";
  return url;
}

export async function assertPublicRemoteVideoUrl(value: unknown): Promise<URL> {
  const url = validateRemoteVideoUrl(value);
  const hostname = url.hostname.replace(/^\[|\]$/g, "");
  if (isIP(hostname) === 0) {
    const addresses = await lookup(hostname, { all: true, verbatim: true }).catch(() => []);
    if (addresses.length === 0) throw sincroError("link_unresolvable", "No se pudo resolver el sitio del enlace.");
    if (addresses.some(({ address }) => isPrivateNetworkAddress(address))) {
      throw sincroError("link_private_network", "El enlace resuelve a una red privada y no se puede descargar.");
    }
  }
  return url;
}

export function buildYtDlpArgs(url: string, outputTemplate: string): string[] {
  const nodeRuntime = process.env.SINCRO_NODE ? `node:${process.env.SINCRO_NODE}` : "node";
  return [
    "--ignore-config",
    "--no-js-runtimes",
    "--js-runtimes", nodeRuntime,
    "--no-playlist",
    "--max-filesize", "2G",
    "--socket-timeout", "30",
    "--retries", "3",
    "--fragment-retries", "3",
    "--no-part",
    "--no-write-info-json",
    "--no-write-thumbnail",
    "--newline",
    "--progress-template", "download:SINCRO_PROGRESS:%(progress._percent_str)s|%(progress._speed_str)s|%(progress._eta_str)s",
    "--format", "bestaudio/best",
    "--output", outputTemplate,
    url
  ];
}

export function parseYtDlpProgress(line: string): number | null {
  const match = line.match(/SINCRO_PROGRESS:\s*([\d.,]+)%/u);
  if (!match?.[1]) return null;
  const percent = Number(match[1].replace(",", "."));
  return Number.isFinite(percent) ? Math.max(0, Math.min(1, percent / 100)) : null;
}

async function commandExists(executable: string): Promise<boolean> {
  try {
    await access(executable);
    return true;
  } catch {
    return false;
  }
}

interface ResolvedCommand {
  executable: string;
  prefix: string[];
}

async function resolveYtDlpCommand(): Promise<ResolvedCommand> {
  const explicit = process.env.SINCRO_YTDLP;
  if (explicit) return { executable: explicit, prefix: [] };

  /**
   * `yt-dlp` viaja dentro del motor local, así que se pregunta por el intérprete que existe de
   * verdad. Antes se deducía del directorio de trabajo (`resolvePythonExecutable(repositoryRoot)`),
   * que instalada la aplicación no apunta al proyecto: la pestaña de enlaces caía siempre al
   * `yt-dlp.exe` suelto del `PATH`, que en un equipo normal no está.
   */
  const python = await findPythonExecutable();
  if (python && await commandExists(python)) return { executable: python, prefix: ["-m", "yt_dlp"] };
  return { executable: ytDlpFallbackExecutable(), prefix: [] };
}

async function findDownloadedMedia(directory: string): Promise<string> {
  const entries = await readdir(directory, { withFileTypes: true });
  const candidates = await Promise.all(entries
    .filter((entry) => entry.isFile() && !/\.(?:part|ytdl|json)$/iu.test(entry.name))
    .map(async (entry) => {
      const path = join(directory, entry.name);
      return { path, fileStat: await stat(path) };
    }));
  candidates.sort((left, right) => right.fileStat.size - left.fileStat.size);
  const selected = candidates[0];
  if (!selected || selected.fileStat.size === 0) throw sincroError("link_no_media", "El enlace no produjo un archivo multimedia.");
  if (selected.fileStat.size > MAX_REMOTE_MEDIA_BYTES) throw new Error("El video supera el limite de 2 GB.");
  return selected.path;
}

function ownedChild(root: string, candidate: string): boolean {
  const relation = relative(resolve(root), resolve(candidate));
  return relation.length > 0 && relation !== ".." && !relation.startsWith(`..${sep}`) && !relation.includes(`${sep}..${sep}`);
}

export class RemoteMediaService {
  readonly #cacheRoot: string;
  readonly #ownedDirectories = new Set<string>();

  constructor(cacheRoot: string) {
    this.#cacheRoot = resolve(cacheRoot);
  }

  async downloadAndInspect(
    value: unknown,
    onProgress: (progress: RemoteMediaProgress) => void,
    signal?: AbortSignal
  ): Promise<DesktopMediaInspection> {
    onProgress({ stage: "validating", fraction: null, detail: "Validando el enlace" });
    const url = await assertPublicRemoteVideoUrl(value);
    const jobDirectory = join(this.#cacheRoot, randomUUID());
    if (!ownedChild(this.#cacheRoot, jobDirectory)) throw new Error("La carpeta temporal no es segura.");
    await mkdir(jobDirectory, { recursive: true });
    this.#ownedDirectories.add(jobDirectory);

    try {
      const command = await resolveYtDlpCommand();
      const outputTemplate = join(jobDirectory, "%(title).120B [%(id)s].%(ext)s");
      const args = [...command.prefix, ...buildYtDlpArgs(url.toString(), outputTemplate)];
      onProgress({ stage: "downloading", fraction: 0, detail: "Descargando solamente el audio necesario" });
      await new Promise<void>((resolvePromise, reject) => {
        const child = spawn(command.executable, args, {
          windowsHide: true,
          stdio: ["ignore", "pipe", "pipe"],
          signal
        });
        let stderr = "";
        let pending = "";
        const consume = (chunk: string) => {
          pending += chunk;
          const lines = pending.split(/\r?\n/u);
          pending = lines.pop() ?? "";
          for (const line of lines) {
            const fraction = parseYtDlpProgress(line);
            if (fraction !== null) {
              onProgress({ stage: "downloading", fraction, detail: `Descargando audio (${Math.round(fraction * 100)}%)` });
            }
          }
        };
        child.stdout.setEncoding("utf8");
        child.stderr.setEncoding("utf8");
        child.stdout.on("data", consume);
        child.stderr.on("data", (chunk: string) => {
          stderr += chunk;
          consume(chunk);
        });
        child.once("error", reject);
        child.once("close", (code) => {
          if (code === 0) resolvePromise();
          else reject(new Error(`No se pudo descargar el video. ${stderr.trim().slice(-800) || "Comprueba el enlace y vuelve a intentarlo."}`));
        });
      });
      const path = await findDownloadedMedia(jobDirectory);
      onProgress({ stage: "inspecting", fraction: 1, detail: "Analizando la pista descargada" });
      const inspection = await inspectForDesktop(path, signal);
      return {
        ...inspection,
        filename: basename(path),
        sourceType: "url",
        sourceUrl: url.toString()
      };
    } catch (error) {
      await this.#removeOwnedDirectory(jobDirectory);
      throw error;
    }
  }

  /**
   * Carpetas de `link-cache/` que esta sesión creó y todavía no ha soltado.
   *
   * Una descarga recién hecha no tiene fila en la cola hasta que el usuario la encola, así que para
   * el mantenimiento de disco (P1-11) sería una carpeta suelta y caducable. Se sueltan en `dispose`,
   * al cerrar: mientras la aplicación esté abierta, ese video sigue estando a un clic de usarse.
   */
  activePaths(): string[] {
    return [...this.#ownedDirectories];
  }

  async dispose(): Promise<void> {
    await Promise.all([...this.#ownedDirectories].map((directory) => this.#removeOwnedDirectory(directory)));
  }

  disposeSync(): void {
    for (const directory of this.#ownedDirectories) {
      if (!ownedChild(this.#cacheRoot, directory) || dirname(resolve(directory)) !== this.#cacheRoot) continue;
      rmSync(directory, { recursive: true, force: true });
    }
    this.#ownedDirectories.clear();
  }

  async #removeOwnedDirectory(directory: string): Promise<void> {
    if (!ownedChild(this.#cacheRoot, directory) || dirname(resolve(directory)) !== this.#cacheRoot) return;
    this.#ownedDirectories.delete(directory);
    await rm(directory, { recursive: true, force: true });
  }
}
