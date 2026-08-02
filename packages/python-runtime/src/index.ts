/**
 * Arranque del entorno de Python en una instalación limpia.
 *
 * El instalador pesa 113 MB porque el runtime **no viaja dentro**: con `torch` serían 3,5 GB. Se
 * descarga después de instalar, igual que los modelos, para que la aplicación abra en segundos y
 * funcione por Azure de inmediato.
 *
 * Se usa una compilación autónoma de CPython y no el paquete «embeddable» de python.org: el
 * embeddable viene sin `pip`, sin `venv` y con el sistema de importación recortado, así que habría
 * que repararlo a mano antes de poder instalar nada.
 *
 * El estado se decide con funciones puras sobre lo observado, para poder probarlo sin descargar
 * gigabytes.
 */

import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { access, mkdir, readdir, rename, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { runCommand } from "../../media-core/src/index.js";
import { downloadResumableFile } from "../../model-core/src/index.js";
import { pythonExecutableCandidates } from "../../platform-core/src/index.js";

export interface PythonRuntimeDescriptor {
  version: string;
  platform: string;
  arch: string;
  url: string;
  sizeBytes: number;
  /** Fijado tras verificarlo: el proyecto que publica el archivo no distribuye checksum propio. */
  sha256: string;
  /** Carpeta raíz dentro del archivo comprimido. */
  archiveRoot: string;
}

/**
 * Runtimes fijados por plataforma. Una versión fija hace la instalación reproducible: dos usuarios
 * que instalen el mismo día obtienen exactamente el mismo Python.
 */
export const PYTHON_RUNTIME_CATALOG: readonly PythonRuntimeDescriptor[] = [
  {
    version: "3.12.13",
    platform: "win32",
    arch: "x64",
    url: "https://github.com/astral-sh/python-build-standalone/releases/download/20260728/cpython-3.12.13%2B20260728-x86_64-pc-windows-msvc-install_only.tar.gz",
    sizeBytes: 46_148_055,
    // Verificado descargando el archivo el 2 de agosto de 2026; el proyecto no publica checksum.
    sha256: "8a0e1ded37e11f4c72b9671bf134bb478b1b2d55efe53a3d6e589b166f1bf2e1",
    archiveRoot: "python"
  }
];

export function selectPythonRuntime(
  platform: string = process.platform,
  arch: string = process.arch
): PythonRuntimeDescriptor | null {
  return PYTHON_RUNTIME_CATALOG.find(
    (candidate) => candidate.platform === platform && candidate.arch === arch
  ) ?? null;
}

/** Paquetes sin los que el worker no arranca. Se comprueban por nombre de importación. */
export const REQUIRED_WORKER_MODULES = [
  "torch",
  "torchaudio",
  "transformers",
  "silero_vad",
  "soundfile",
  "numpy"
] as const;

export type PythonRuntimeStatus = "ready" | "incomplete" | "missing";

export interface PythonRuntimeState {
  status: PythonRuntimeStatus;
  pythonPath: string | null;
  version: string | null;
  /** Módulos que faltan por instalar. Vacío no implica que el runtime exista. */
  missingModules: readonly string[];
  detail: string;
}

export interface PythonRuntimeObservation {
  executableExists: boolean;
  pythonPath: string | null;
  version: string | null;
  /** Null cuando no se pudo preguntar, que no es lo mismo que «no falta ninguno». */
  presentModules: readonly string[] | null;
}

/**
 * Decide el estado del entorno. Función pura.
 *
 * Un intérprete que existe pero no responde cuenta como incompleto y no como listo: una descarga
 * interrumpida deja exactamente eso, y darlo por bueno haría fallar el primer trabajo en vez de
 * durante la instalación.
 */
export function derivePythonRuntimeState(
  observation: PythonRuntimeObservation
): PythonRuntimeState {
  if (!observation.executableExists) {
    return {
      status: "missing",
      pythonPath: null,
      version: null,
      missingModules: REQUIRED_WORKER_MODULES,
      detail: "El motor local todavía no está instalado en este equipo."
    };
  }
  if (observation.presentModules === null || observation.version === null) {
    return {
      status: "incomplete",
      pythonPath: observation.pythonPath,
      version: observation.version,
      missingModules: REQUIRED_WORKER_MODULES,
      detail: "El intérprete existe pero no responde; la instalación quedó a medias."
    };
  }
  const present = new Set(observation.presentModules);
  const missing = REQUIRED_WORKER_MODULES.filter((name) => !present.has(name));
  if (missing.length > 0) {
    return {
      status: "incomplete",
      pythonPath: observation.pythonPath,
      version: observation.version,
      missingModules: missing,
      detail: `Faltan ${missing.length} componente(s) del motor local: ${missing.join(", ")}.`
    };
  }
  return {
    status: "ready",
    pythonPath: observation.pythonPath,
    version: observation.version,
    missingModules: [],
    detail: "El motor local está listo."
  };
}

/** Pregunta al intérprete qué versión tiene y qué módulos puede importar. */
export async function observePythonRuntime(directory: string): Promise<PythonRuntimeObservation> {
  let pythonPath: string | null = null;
  for (const candidate of pythonExecutableCandidates(directory)) {
    try {
      await access(candidate, constants.X_OK);
      pythonPath = candidate;
      break;
    } catch {
      continue;
    }
  }
  if (!pythonPath) {
    return { executableExists: false, pythonPath: null, version: null, presentModules: null };
  }
  const probe = [
    "import importlib.util as u, json, sys;",
    `names=${JSON.stringify([...REQUIRED_WORKER_MODULES])};`,
    "print(json.dumps({",
    "'version': '.'.join(map(str, sys.version_info[:3])),",
    "'present': [n for n in names if u.find_spec(n) is not None]",
    "}))"
  ].join("");
  const result = await runCommand(pythonPath, ["-c", probe]).catch(() => null);
  if (!result || result.exitCode !== 0) {
    return { executableExists: true, pythonPath, version: null, presentModules: null };
  }
  try {
    const parsed = JSON.parse(result.stdout) as { version?: unknown; present?: unknown };
    return {
      executableExists: true,
      pythonPath,
      version: typeof parsed.version === "string" ? parsed.version : null,
      presentModules: Array.isArray(parsed.present) ? parsed.present.map(String) : null
    };
  } catch {
    return { executableExists: true, pythonPath, version: null, presentModules: null };
  }
}

export async function inspectPythonRuntime(directory: string): Promise<PythonRuntimeState> {
  return derivePythonRuntimeState(await observePythonRuntime(directory));
}

export interface PythonInstallProgress {
  stage: "download" | "extract" | "dependencies";
  fraction: number | null;
  detail: string;
}

export interface InstallPythonRuntimeOptions {
  /** Carpeta destino del entorno; queda dentro de los datos del usuario. */
  targetDirectory: string;
  /**
   * Omitirlo usa el runtime de esta plataforma; pasar `null` significa «no hay ninguno».
   * La distinción importa: con `??` un `null` explícito caería al de por defecto y empezaría a
   * descargar 46 MB cuando lo correcto era fallar.
   */
  descriptor?: PythonRuntimeDescriptor | null;
  signal?: AbortSignal;
  onProgress?: (progress: PythonInstallProgress) => void;
  fetchImplementation?: typeof fetch;
  /** Se salta la comprobación de checksum. Sólo para fijar uno nuevo, nunca en producción. */
  allowUnverified?: boolean;
}

export class PythonRuntimeError extends Error {
  readonly code: "unsupported_platform" | "checksum_mismatch" | "extract_failed" | "dependencies_failed";

  constructor(message: string, code: PythonRuntimeError["code"]) {
    super(message);
    this.name = "PythonRuntimeError";
    this.code = code;
  }
}

/**
 * Ejecutable de `tar` a usar.
 *
 * En Windows se prefiere el de System32, que es bsdtar. No es una preferencia estética: si el
 * usuario tiene Git Bash o MSYS antes en el `PATH`, `tar` resuelve a GNU tar, que interpreta la
 * `C:` de una ruta absoluta como un host remoto y falla con «Cannot connect to C: resolve failed».
 * Confiar en el `PATH` haría que la instalación funcionara o no según qué más tenga instalado
 * quien la ejecuta.
 */
export async function resolveTarExecutable(platform: string = process.platform): Promise<string> {
  if (platform !== "win32") return "tar";
  const system32 = join(process.env.SystemRoot ?? "C:\Windows", "System32", "tar.exe");
  try {
    await access(system32, constants.X_OK);
    return system32;
  } catch {
    return "tar";
  }
}

/**
 * Descarga y extrae el intérprete.
 *
 * La extracción usa el `tar` del sistema, presente en Windows 10 1803 o posterior y en cualquier
 * Unix. Escribir un extractor propio para un archivo que ya viene verificado por checksum añadiría
 * superficie de error sin ganar nada.
 */
export async function installPythonRuntime(
  options: InstallPythonRuntimeOptions
): Promise<PythonRuntimeState> {
  const descriptor = options.descriptor === undefined ? selectPythonRuntime() : options.descriptor;
  if (!descriptor) {
    throw new PythonRuntimeError(
      `No hay un runtime de Python preparado para ${process.platform}/${process.arch}.`,
      "unsupported_platform"
    );
  }

  const staging = `${options.targetDirectory}.descarga`;
  await mkdir(staging, { recursive: true });
  const archive = join(staging, "python-runtime.tar.gz");

  let received = 0;
  options.onProgress?.({ stage: "download", fraction: 0, detail: "Descargando el motor local" });
  await downloadResumableFile({
    url: descriptor.url,
    destination: archive,
    sizeBytes: descriptor.sizeBytes,
    sha256: options.allowUnverified ? null : descriptor.sha256,
    ...(options.signal ? { signal: options.signal } : {}),
    ...(options.fetchImplementation ? { fetchImplementation: options.fetchImplementation } : {}),
    onChunk: (bytes) => {
      received += bytes;
      options.onProgress?.({
        stage: "download",
        fraction: Math.min(1, received / descriptor.sizeBytes),
        detail: "Descargando el motor local"
      });
    }
  });

  options.onProgress?.({ stage: "extract", fraction: null, detail: "Extrayendo el motor local" });
  const extracted = join(staging, "extraido");
  await rm(extracted, { recursive: true, force: true });
  await mkdir(extracted, { recursive: true });
  const tar = await resolveTarExecutable();
  const untar = await runCommand(tar, ["-xzf", archive, "-C", extracted]).catch(() => null);
  if (!untar || untar.exitCode !== 0) {
    throw new PythonRuntimeError(
      `No se pudo extraer el motor local: ${untar?.stderr.trim() || "tar no está disponible"}.`,
      "extract_failed"
    );
  }

  // El archivo trae una carpeta raíz; se mueve su contenido al destino definitivo de una vez, para
  // que una interrupción no deje medio entorno en el sitio final.
  const entries = await readdir(extracted, { withFileTypes: true });
  const root = entries.find((entry) => entry.isDirectory() && entry.name === descriptor.archiveRoot)
    ?? entries.find((entry) => entry.isDirectory());
  if (!root) throw new PythonRuntimeError("El archivo descargado no contenía un entorno.", "extract_failed");

  await rm(options.targetDirectory, { recursive: true, force: true });
  await mkdir(dirname(options.targetDirectory), { recursive: true }).catch(() => undefined);
  await rename(join(extracted, root.name), options.targetDirectory);
  await rm(staging, { recursive: true, force: true });

  return inspectPythonRuntime(options.targetDirectory);
}

export interface InstallDependenciesOptions {
  pythonPath: string;
  requirementsPath: string;
  /** Índice de PyTorch con la variante de CUDA correspondiente. */
  torchIndexUrl?: string;
  signal?: AbortSignal;
  onProgress?: (progress: PythonInstallProgress) => void;
}

/**
 * Instala las dependencias del worker.
 *
 * `torch` se reinstala desde el índice de PyTorch porque el paquete de PyPI trae la variante de CPU:
 * instalar sólo desde PyPI dejaría un motor «local» que no usa la GPU y tardaría horas sin avisar.
 */
export async function installWorkerDependencies(
  options: InstallDependenciesOptions
): Promise<void> {
  const report = (detail: string) =>
    options.onProgress?.({ stage: "dependencies", fraction: null, detail });

  report("Actualizando pip");
  const upgrade = await runCommand(options.pythonPath, ["-m", "pip", "install", "--upgrade", "pip"], options.signal);
  if (upgrade.exitCode !== 0) {
    throw new PythonRuntimeError(`No se pudo preparar pip: ${upgrade.stderr.trim().slice(-500)}`, "dependencies_failed");
  }

  report("Instalando componentes del motor local");
  const requirements = await runCommand(
    options.pythonPath,
    ["-m", "pip", "install", "--requirement", options.requirementsPath],
    options.signal
  );
  if (requirements.exitCode !== 0) {
    throw new PythonRuntimeError(
      `No se pudieron instalar los componentes: ${requirements.stderr.trim().slice(-500)}`,
      "dependencies_failed"
    );
  }

  if (options.torchIndexUrl) {
    report("Instalando la variante de GPU de PyTorch");
    const torch = await runCommand(
      options.pythonPath,
      [
        "-m", "pip", "install", "--force-reinstall", "--no-deps",
        "torch==2.10.0", "torchaudio==2.10.0",
        "--index-url", options.torchIndexUrl
      ],
      options.signal
    );
    if (torch.exitCode !== 0) {
      throw new PythonRuntimeError(
        `No se pudo instalar PyTorch con soporte de GPU: ${torch.stderr.trim().slice(-500)}`,
        "dependencies_failed"
      );
    }
  }
}

/** Calcula el `sha256` de un archivo. Se usa para fijar el checksum del catálogo. */
export async function fileChecksum(path: string): Promise<string> {
  const { createReadStream } = await import("node:fs");
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer);
  return hash.digest("hex");
}
