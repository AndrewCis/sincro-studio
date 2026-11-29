/**
 * Platform and compute capabilities shared by every runtime path.
 *
 * MAC-0 requires that nothing outside this package assumes CUDA, NVIDIA tooling or Windows
 * path conventions. Detection is split in two layers on purpose:
 *
 *   - `ComputeProbe` holds raw observations of the host;
 *   - `selectComputeCapabilities` is pure, so backend selection is testable without hardware.
 */

import { constants } from "node:fs";
import { access } from "node:fs/promises";
import { freemem, totalmem } from "node:os";
import { join, resolve } from "node:path";
import { runCommand } from "../../media-core/src/index.js";

/** Compute backends the local engine can target. */
export type ComputeBackend = "cuda" | "mps" | "cpu";

/** Machine readable explanation of a backend choice. Safe for diagnostics. */
export type ComputeSelectionReason =
  | "cuda_device"
  | "apple_metal"
  | "apple_metal_unsupported"
  | "no_accelerator";

export interface NvidiaDevice {
  name: string;
  totalMiB: number;
  usedMiB: number;
  freeMiB: number;
}

export interface ComputeMemory {
  /** Total memory addressable by the backend, or null when the platform does not report it. */
  totalMiB: number | null;
  /** Free memory, or null when the platform cannot report it reliably. */
  freeMiB: number | null;
}

export interface ComputeCapabilities {
  backend: ComputeBackend;
  deviceName: string;
  memory: ComputeMemory;
  /** True when device memory and host RAM are the same pool, as on Apple Silicon. */
  unifiedMemory: boolean;
  reason: ComputeSelectionReason;
}

/** Raw host observations. Kept separate so selection stays pure. */
export interface ComputeProbe {
  platform: string;
  arch: string;
  cuda: NvidiaDevice | null;
  /** Whether a Metal capable device is present. Apple Silicon always is. */
  metalAvailable: boolean;
  hostMemoryMiB: number | null;
}

const BYTES_PER_MIB = 1024 * 1024;

/** Parses one line of `nvidia-smi --query-gpu=name,memory.total,memory.used,memory.free`. */
export function parseNvidiaGpuMemory(output: string): NvidiaDevice | null {
  for (const line of output.split(/\r?\n/u)) {
    const fields = line.split(",").map((value) => value.trim());
    if (fields.length < 4) continue;
    const totalMiB = Number(fields.at(-3));
    const usedMiB = Number(fields.at(-2));
    const freeMiB = Number(fields.at(-1));
    if (![totalMiB, usedMiB, freeMiB].every(Number.isFinite)) continue;
    return { name: fields.slice(0, -3).join(","), totalMiB, usedMiB, freeMiB };
  }
  return null;
}

/**
 * Parses `nvidia-smi --query-compute-apps=used_memory` into the largest observed allocation.
 *
 * Sin ninguna línea no hay aplicaciones de cómputo, y eso sí es cero. Pero **con el controlador
 * WDDM de Windows cada línea dice `[N/A]`**: hay procesos y no se sabe cuánto ocupan. Hasta el
 * 29 de noviembre de 2026 eso salía como 0, y la pantalla del rediseño enseñó «Memoria del motor
 * 0 MiB» con Cohere cargado en la tarjeta (D-104). «No se sabe» se devuelve como `null`.
 */
export function parseNvidiaComputeAppsMiB(output: string): number | null {
  const lines = output.split(/\r?\n/u).map((line) => line.trim()).filter(Boolean);
  if (lines.length === 0) return 0;
  const values = lines.map(Number).filter(Number.isFinite);
  return values.length > 0 ? Math.max(...values) : null;
}

/**
 * Chooses a backend from raw observations.
 *
 * Apple Silicon reports `mps` because every arm64 Mac has Metal. Whether PyTorch's MPS backend
 * covers the operations a given model needs is a separate question answered by the worker, not here.
 * Intel Macs fall back to CPU: they are outside the first port.
 */
export function selectComputeCapabilities(probe: ComputeProbe): ComputeCapabilities {
  if (probe.platform !== "darwin" && probe.cuda) {
    return {
      backend: "cuda",
      deviceName: probe.cuda.name,
      memory: { totalMiB: probe.cuda.totalMiB, freeMiB: probe.cuda.freeMiB },
      unifiedMemory: false,
      reason: "cuda_device"
    };
  }
  if (probe.platform === "darwin") {
    const appleSilicon = probe.arch === "arm64" && probe.metalAvailable;
    return {
      backend: appleSilicon ? "mps" : "cpu",
      deviceName: appleSilicon ? "Apple Silicon GPU" : "CPU",
      // Unified memory has no meaningful "free VRAM"; total is the host pool.
      memory: { totalMiB: appleSilicon ? probe.hostMemoryMiB : null, freeMiB: null },
      unifiedMemory: appleSilicon,
      reason: appleSilicon ? "apple_metal" : "apple_metal_unsupported"
    };
  }
  return {
    backend: "cpu",
    deviceName: "CPU",
    memory: { totalMiB: null, freeMiB: null },
    unifiedMemory: false,
    reason: "no_accelerator"
  };
}

export interface FreeMemoryVerdict {
  /** False only when the platform reported enough information to prove the requirement fails. */
  ok: boolean;
  /** False when free memory is unknown, so the caller must not present the result as a guarantee. */
  verified: boolean;
  missingMiB: number;
}

/**
 * Decides whether a job may start. A platform that cannot report free memory never blocks the
 * job: refusing to run because a number is missing would make the engine unusable on Apple Silicon.
 */
export function meetsFreeMemoryRequirement(
  capabilities: ComputeCapabilities,
  requiredFreeMiB: number
): FreeMemoryVerdict {
  if (requiredFreeMiB <= 0) return { ok: true, verified: true, missingMiB: 0 };
  const free = capabilities.memory.freeMiB;
  if (free === null) return { ok: true, verified: false, missingMiB: 0 };
  const missingMiB = Math.max(0, Math.ceil(requiredFreeMiB - free));
  return { ok: missingMiB === 0, verified: true, missingMiB };
}

/**
 * Memoria del sistema, distinta de la del acelerador.
 *
 * Existe porque un fallo real lo exigió: una transcripción de 35 minutos murió en el tercer bloque
 * al no poder reservar **5 MiB de RAM**, con la VRAM a menos de un cuarto de su capacidad. El
 * preflight vigilaba VRAM y disco, es decir, los dos recursos que no eran el problema. Cargar los
 * pesos desde disco necesita memoria del host aunque el modelo acabe en la GPU.
 */
export interface HostMemory {
  totalMiB: number;
  freeMiB: number;
}

export function hostMemory(): HostMemory {
  return {
    totalMiB: Math.round(totalmem() / BYTES_PER_MIB),
    freeMiB: Math.round(freemem() / BYTES_PER_MIB)
  };
}

/**
 * RAM libre mínima para cargar los pesos sin que el proceso muera a mitad.
 *
 * El modelo de transcripción ocupa unos 4 GiB en disco y su carga necesita espacio equivalente en
 * el host antes de llegar a la GPU. El umbral es deliberadamente holgado: bloquear de más molesta,
 * pero morir en el bloque tres de cuatro con un mensaje sobre tensores cuesta mucho más.
 */
export const LOCAL_ENGINE_MINIMUM_FREE_HOST_MIB = 3_500;

export interface HostMemoryVerdict {
  ok: boolean;
  freeMiB: number;
  requiredMiB: number;
  detail: string;
}

export function checkHostMemory(
  requiredMiB: number = LOCAL_ENGINE_MINIMUM_FREE_HOST_MIB,
  memory: HostMemory = hostMemory()
): HostMemoryVerdict {
  const ok = memory.freeMiB >= requiredMiB;
  return {
    ok,
    freeMiB: memory.freeMiB,
    requiredMiB,
    detail: ok
      ? `${memory.freeMiB} MiB de RAM libres.`
      : `Sólo hay ${memory.freeMiB} MiB de RAM libres y el motor local necesita al menos `
        + `${requiredMiB} MiB para cargar los modelos. Cierra aplicaciones que consuman memoria `
        + "—máquinas virtuales, editores de vídeo o navegadores con muchas pestañas— y vuelve a intentarlo."
  };
}

/** Repository root as resolved by Electron, the CLI or the current working directory. */
export function repositoryRoot(): string {
  return resolve(process.env.SINCRO_REPO_ROOT ?? process.cwd());
}

/**
 * Dónde vive cada cosa según la aplicación esté instalada o ejecutándose desde el repositorio.
 *
 * La distinción no es cosmética. Instalado, el directorio de la aplicación está en Archivos de
 * Programa y **no es escribible**: dejar ahí la caché de modelos haría fallar la primera descarga.
 * Y `process.cwd()` depende de desde dónde se lanzó el ejecutable, así que no sirve para localizar
 * nada. En desarrollo todo sigue donde está hoy, para no obligar a mover una caché de 25 GB.
 */
export interface RuntimeLayout {
  packaged: boolean;
  /** Recursos de sólo lectura que viajan con el instalador. */
  resources: string;
  /** Datos del usuario. Es el único sitio donde se puede escribir estando instalado. */
  userData: string;
}

export interface RuntimeLayoutInput {
  packaged: boolean;
  /** `process.resourcesPath` de Electron. */
  resourcesPath?: string | null;
  /** `app.getPath("userData")`. Obligatorio cuando la aplicación está instalada. */
  userDataPath?: string | null;
  /** Raíz del repositorio, usada sólo en desarrollo. */
  developmentRoot?: string;
}

export function resolveRuntimeLayout(input: RuntimeLayoutInput): RuntimeLayout {
  const development = resolve(input.developmentRoot ?? repositoryRoot());
  if (!input.packaged) return { packaged: false, resources: development, userData: development };
  if (!input.resourcesPath || !input.userDataPath) {
    throw new Error("Una aplicación empaquetada necesita resourcesPath y userDataPath.");
  }
  return {
    packaged: true,
    resources: resolve(input.resourcesPath),
    userData: resolve(input.userDataPath)
  };
}

let activeLayout: RuntimeLayout | null = null;

/** La configura el proceso main al arrancar. El resto del código sólo la consulta. */
export function configureRuntimeLayout(input: RuntimeLayoutInput): RuntimeLayout {
  activeLayout = resolveRuntimeLayout(input);
  return activeLayout;
}

/** Sin configurar se asume desarrollo, que es como se ejecutan la CLI y las pruebas. */
export function runtimeLayout(): RuntimeLayout {
  return activeLayout ?? resolveRuntimeLayout({ packaged: false });
}

/**
 * Carpeta del entorno Python.
 *
 * Se admiten los dos escenarios posibles sin rediseñar nada: un runtime incluido en el instalador
 * (recursos, sólo lectura) o descargado después de instalar (datos del usuario). Cuál de los dos
 * se usa es una decisión de empaquetado, no de código.
 */
export function pythonRuntimeCandidates(layout: RuntimeLayout = runtimeLayout()): string[] {
  return layout.packaged
    ? [join(layout.resources, "python"), join(layout.userData, "python")]
    : [join(layout.resources, ".venv")];
}

/**
 * Qué hay que ejecutar para instalar el plugin de DaVinci Resolve, y con qué argumentos.
 *
 * Vive aquí y no en el proceso main por la misma razón que el resto de la disposición: es una
 * decisión de rutas, se puede probar sin Electron, y equivocarse es silencioso.
 *
 * **El lanzador es el punto delicado.** El script escribe un `engine.json` que le dice al plugin
 * dónde está Sincro Studio para poder arrancarlo solo. Instalada, la aplicación vive en
 * `<instalación>\Sincro Studio.exe` y sus recursos en `<instalación>\resources`, así que la
 * suposición del script —el ejecutable junto a la raíz— es falsa y hay que decírselo.
 *
 * En desarrollo se devuelve `null` a propósito: `process.execPath` es el `electron.exe` de
 * `node_modules`, que no sabe arrancar nada. Con `null`, el script cae a su comportamiento de
 * siempre y busca el `Sincro Studio.exe` del repositorio, que es el correcto ahí.
 */
export interface ResolvePluginInstallPlan {
  script: string;
  repositoryRoot: string;
  /** `null` en desarrollo: el script encuentra solo el lanzador junto a la raíz. */
  launcher: string | null;
}

export function resolvePluginInstallPlan(
  layout: RuntimeLayout = runtimeLayout(),
  execPath: string = process.execPath
): ResolvePluginInstallPlan {
  return {
    script: join(layout.resources, "scripts", "install-resolve-plugin.ps1"),
    repositoryRoot: layout.resources,
    launcher: layout.packaged ? execPath : null
  };
}

/** Los argumentos de PowerShell, en orden. Separado para que la prueba no tenga que ejecutar nada. */
export function resolvePluginInstallArguments(plan: ResolvePluginInstallPlan): string[] {
  const argumentos = [
    "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass",
    "-File", plan.script,
    "-RepositoryRoot", plan.repositoryRoot
  ];
  if (plan.launcher) argumentos.push("-Launcher", plan.launcher);
  return argumentos;
}

/** Sidecars multimedia que viajan con el instalador. */
export function sidecarDirectory(layout: RuntimeLayout = runtimeLayout()): string {
  return join(layout.resources, "sidecars", "ffmpeg", `${process.platform}-${process.arch}`);
}

/** Interpreter path inside the bundled virtual environment for a given platform. */
export function virtualEnvironmentPython(root: string, platform: string = process.platform): string {
  return platform === "win32"
    ? join(root, ".venv", "Scripts", "python.exe")
    : join(root, ".venv", "bin", "python");
}

/** Ejecutable de Python dentro de un entorno virtual. */
export function pythonExecutableIn(directory: string, platform: string = process.platform): string {
  return platform === "win32"
    ? join(directory, "Scripts", "python.exe")
    : join(directory, "bin", "python");
}

/**
 * Sitios donde puede estar el intérprete dentro de una carpeta de entorno.
 *
 * No es redundancia defensiva: en Windows un entorno virtual pone `python.exe` en `Scripts\`,
 * mientras que una compilación autónoma de CPython —la que se descarga en una instalación limpia—
 * lo pone en la raíz. Buscar sólo en uno hace que el motor local no se encuentre a sí mismo.
 */
export function pythonExecutableCandidates(
  directory: string,
  platform: string = process.platform
): string[] {
  return platform === "win32"
    ? [join(directory, "python.exe"), join(directory, "Scripts", "python.exe")]
    : [join(directory, "bin", "python3"), join(directory, "bin", "python")];
}

/** Single resolution order for the Python worker: explicit override, then the bundled environment. */
export function resolvePythonExecutable(root?: string): string {
  if (process.env.SINCRO_PYTHON) return process.env.SINCRO_PYTHON;
  if (root !== undefined) return virtualEnvironmentPython(root);
  const [first] = pythonRuntimeCandidates();
  return pythonExecutableIn(first ?? repositoryRoot());
}

/**
 * Primer entorno de Python que exista de verdad.
 *
 * Estando instalado hay dos sitios posibles —incluido en el paquete o descargado después— y sólo
 * comprobando el disco se sabe cuál. Devuelve null cuando no hay ninguno, para que quien llame
 * pueda explicarlo en lugar de fallar al ejecutar un binario inexistente.
 */
export async function findPythonExecutable(): Promise<string | null> {
  if (process.env.SINCRO_PYTHON) return process.env.SINCRO_PYTHON;
  for (const directory of pythonRuntimeCandidates()) {
    for (const candidate of pythonExecutableCandidates(directory)) {
      try {
        await access(candidate, constants.X_OK);
        return candidate;
      } catch {
        continue;
      }
    }
  }
  return null;
}

/** Executable name used when yt-dlp is not reachable through Python. */
export function ytDlpFallbackExecutable(platform: string = process.platform): string {
  return platform === "win32" ? "yt-dlp.exe" : "yt-dlp";
}

/**
 * Caché compartida de modelos. Un solo lugar para que ambos workers coincidan.
 *
 * Instalada, va a los datos del usuario: el directorio de la aplicación no es escribible y la
 * primera descarga fallaría. En desarrollo se queda donde ya está, para no obligar a mover
 * decenas de gigabytes al cambiar de versión.
 */
export function huggingFaceCacheDirectory(root?: string): string {
  if (root !== undefined) return join(root, "workers", "local-asr", ".cache", "huggingface");
  const layout = runtimeLayout();
  return layout.packaged
    ? join(layout.userData, "models")
    : join(layout.resources, "workers", "local-asr", ".cache", "huggingface");
}

/**
 * El script de un worker de Python, en ruta absoluta.
 *
 * **Existe porque la alternativa era una ruta relativa, y una ruta relativa se resuelve contra
 * `process.cwd()`.** En desarrollo el directorio de trabajo es el repositorio y todo cuadra por
 * casualidad; instalada, la aplicación arranca desde donde la lance el acceso directo y
 * `workers/local-asr/worker.py` no existe ahí. El resultado era un motor local que nunca podía
 * ejecutarse en una instalación real, y que en la máquina de quien lo escribió funcionaba siempre.
 *
 * Vive aquí, junto al resto de la disposición, por la misma razón que `pythonRuntimeCandidates`:
 * es una decisión de rutas, se puede probar sin Electron, y equivocarse es silencioso.
 */
export function workerScriptPath(
  worker: "local-asr" | "translator",
  layout: RuntimeLayout = runtimeLayout()
): string {
  return join(layout.resources, "workers", worker, "worker.py");
}

/* ------------------------------------------------------------------------------------------------
 * Qué variante de PyTorch instalar.
 *
 * **El problema que esto resuelve, y no es pequeño.** El `torch` de PyPI trae la variante de CPU.
 * Instalarlo sin más deja un «motor local» que no toca la tarjeta: funciona, tarda horas y no
 * avisa de por qué. Para la de GPU hay que pedir el índice propio de PyTorch, y **hay uno por
 * versión de CUDA** — así que hay que elegir, y elegir mal es un fallo de instalación de 2,7 GB.
 *
 * **Cómo se elige, y por qué así.** Cada variante de CUDA exige una versión mínima del controlador
 * de NVIDIA; los números de abajo son los de la tabla de compatibilidad de NVIDIA para Windows. Se
 * ordenan de más nueva a más vieja y se prueban en ese orden.
 *
 * **Y hay una red, a propósito.** Esos mínimos son conocimiento que puede envejecer, y el índice de
 * PyTorch puede no publicar una variante para una versión concreta de `torch`. Por eso no se
 * devuelve *una* variante sino la **lista de candidatas**: si la primera falla, se prueba la
 * siguiente. Un dato de la tabla que quede desfasado cuesta un intento, no la instalación.
 * ---------------------------------------------------------------------------------------------- */

export interface TorchVariant {
  /** Cómo lo llama PyTorch en la ruta de su índice: `cu129`, `cu126`… */
  id: string;
  indexUrl: string;
  /** Versión mínima del controlador de NVIDIA en Windows. */
  minimumDriver: number;
  label: string;
}

/**
 * **Comprobadas contra el índice real el 20 de agosto de 2026, antes de descargar nada.**
 *
 * La primera versión de esta lista ponía `cu129` la primera, y **`cu129` no publica el `torch
 * 2.10.0` que pide `requirements.txt`**: su última para cp312/Windows es 2.9.0. La instalación
 * habría fallado con esa variante y habría caído a la siguiente, gastando el primer intento —una
 * descarga— en algo que se podía saber leyendo seis kilobytes del índice.
 *
 * También faltaba `cu130`, que es justo la que tiene instalada la máquina donde esto funciona hoy
 * (`torch 2.10.0+cu130`). Adivinar la tabla en vez de consultarla habría dejado fuera la buena.
 *
 * Lo medido, pidiendo `https://download.pytorch.org/whl/<variante>/torch/` y buscando la rueda de
 * `cp312-cp312-win_amd64`:
 *
 * ```text
 * cu131  HTTP 403 — no existe
 * cu130  publica 2.10.0   ← la que usa la instalación que funciona
 * cu129  NO publica 2.10.0 (se queda en 2.9.0)
 * cu128  publica 2.10.0
 * cu126  publica 2.10.0
 * ```
 *
 * **Esta lista caduca en cuanto suba la versión de `torch` en `requirements.txt`.** Quien la suba
 * tiene que volver a consultar el índice; la cadena de reintentos amortigua el error, pero no lo
 * sustituye.
 */
export const TORCH_CUDA_VARIANTS: readonly TorchVariant[] = [
  { id: "cu130", indexUrl: "https://download.pytorch.org/whl/cu130", minimumDriver: 580, label: "CUDA 13.0" },
  { id: "cu128", indexUrl: "https://download.pytorch.org/whl/cu128", minimumDriver: 528, label: "CUDA 12.8" },
  { id: "cu126", indexUrl: "https://download.pytorch.org/whl/cu126", minimumDriver: 528, label: "CUDA 12.6" },
  { id: "cu118", indexUrl: "https://download.pytorch.org/whl/cu118", minimumDriver: 452, label: "CUDA 11.8" }
];

/** `561.09` → `561.09`. `null` cuando nvidia-smi no contestó o contestó algo que no es un número. */
export function parseNvidiaDriverVersion(raw: string | null | undefined): number | null {
  const match = /(\d+)(?:\.(\d+))?/u.exec(String(raw ?? "").trim());
  if (!match) return null;
  const version = Number(`${match[1]}.${match[2] ?? "0"}`);
  return Number.isFinite(version) ? version : null;
}

/**
 * Las variantes que este controlador admite, de más nueva a más vieja.
 *
 * Sin controlador —sin tarjeta NVIDIA, o `nvidia-smi` ausente— se devuelve la lista **vacía**, que
 * no es lo mismo que «prueba con la más vieja»: sin GPU no hay que descargar 2,7 GB de una variante
 * de CUDA que no se va a poder usar. Ese caso es el de CPU, y el llamante tiene que decirlo.
 */
export function selectTorchVariants(driverVersion: number | null): TorchVariant[] {
  if (driverVersion === null) return [];
  return TORCH_CUDA_VARIANTS.filter((variante) => driverVersion >= variante.minimumDriver);
}

/** La versión del controlador de NVIDIA instalado, o `null` si no hay tarjeta o no contesta. */
export async function probeNvidiaDriverVersion(): Promise<number | null> {
  const result = await runCommand("nvidia-smi", [
    "--query-gpu=driver_version",
    "--format=csv,noheader,nounits"
  ]).catch(() => null);
  if (!result || result.exitCode !== 0) return null;
  return parseNvidiaDriverVersion(result.stdout.split(/\r?\n/u)[0]);
}

async function probeNvidiaDevice(): Promise<NvidiaDevice | null> {
  const result = await runCommand("nvidia-smi", [
    "--query-gpu=name,memory.total,memory.used,memory.free",
    "--format=csv,noheader,nounits"
  ]).catch(() => null);
  if (!result || result.exitCode !== 0) return null;
  return parseNvidiaGpuMemory(result.stdout);
}

/**
 * Samples memory currently held by compute processes. Returns null when the platform offers no
 * comparable metric, which is the case on unified memory; callers must treat null as "unknown",
 * never as zero.
 */
export async function sampleAcceleratorMemoryMiB(backend: ComputeBackend): Promise<number | null> {
  if (backend !== "cuda") return null;
  const result = await runCommand("nvidia-smi", [
    "--query-compute-apps=used_memory",
    "--format=csv,noheader,nounits"
  ]).catch(() => null);
  if (!result || result.exitCode !== 0) return null;
  return parseNvidiaComputeAppsMiB(result.stdout);
}

/**
 * La memoria ocupada en la **tarjeta entera** y la que tiene, para enseñarla en vivo (D-104).
 *
 * No es la del motor: incluye todo lo demás que use la tarjeta —Resolve, el escritorio—. Es la que
 * Windows sí deja leer, y es la que decide si un trabajo cabe. `null` donde no hay una cifra
 * comparable (memoria unificada, sin NVIDIA): nunca un cero inventado.
 */
export async function sampleAcceleratorDeviceMemory(
  backend: ComputeBackend
): Promise<{ usedMiB: number; totalMiB: number } | null> {
  if (backend !== "cuda") return null;
  const device = await probeNvidiaDevice();
  return device ? { usedMiB: device.usedMiB, totalMiB: device.totalMiB } : null;
}

/** Observes the host and returns the resulting capabilities. */
export async function detectComputeCapabilities(): Promise<ComputeCapabilities> {
  const platform = process.platform;
  const cuda = platform === "darwin" ? null : await probeNvidiaDevice();
  return selectComputeCapabilities({
    platform,
    arch: process.arch,
    cuda,
    metalAvailable: platform === "darwin" && process.arch === "arm64",
    hostMemoryMiB: Math.round(totalmem() / BYTES_PER_MIB)
  });
}
