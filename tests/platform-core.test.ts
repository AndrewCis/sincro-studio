import assert from "node:assert/strict";
import test from "node:test";
import { join } from "node:path";
import {
  huggingFaceCacheDirectory,
  meetsFreeMemoryRequirement,
  parseNvidiaComputeAppsMiB,
  parseNvidiaGpuMemory,
  selectComputeCapabilities,
  checkHostMemory,
  configureRuntimeLayout,
  pythonExecutableCandidates,
  pythonExecutableIn,
  pythonRuntimeCandidates,
  resolvePluginInstallArguments,
  resolvePluginInstallPlan,
  resolveRuntimeLayout,
  sidecarDirectory,
  virtualEnvironmentPython,
  ytDlpFallbackExecutable,
  type ComputeProbe
} from "../packages/platform-core/src/index.js";

function probe(overrides: Partial<ComputeProbe> = {}): ComputeProbe {
  return {
    platform: "win32",
    arch: "x64",
    cuda: null,
    metalAvailable: false,
    hostMemoryMiB: 32_768,
    ...overrides
  };
}

const RTX_3070 = { name: "NVIDIA GeForce RTX 3070", totalMiB: 8_192, usedMiB: 4_290, freeMiB: 3_728 };

test("interpreta la memoria disponible reportada por NVIDIA", () => {
  assert.deepEqual(parseNvidiaGpuMemory("NVIDIA GeForce RTX 3070, 8192, 4290, 3728\r\n"), RTX_3070);
  assert.equal(parseNvidiaGpuMemory("salida no compatible"), null);
  assert.equal(parseNvidiaComputeAppsMiB("1024\r\n2048\r\n"), 2_048);
  assert.equal(parseNvidiaComputeAppsMiB(""), 0);
});

test("elige CUDA cuando hay una GPU NVIDIA fuera de macOS", () => {
  const capabilities = selectComputeCapabilities(probe({ cuda: RTX_3070 }));
  assert.equal(capabilities.backend, "cuda");
  assert.equal(capabilities.reason, "cuda_device");
  assert.equal(capabilities.unifiedMemory, false);
  assert.deepEqual(capabilities.memory, { totalMiB: 8_192, freeMiB: 3_728 });
});

test("elige MPS en Apple Silicon y declara memoria unificada sin inventar memoria libre", () => {
  const capabilities = selectComputeCapabilities(
    probe({ platform: "darwin", arch: "arm64", metalAvailable: true, hostMemoryMiB: 16_384 })
  );
  assert.equal(capabilities.backend, "mps");
  assert.equal(capabilities.reason, "apple_metal");
  assert.equal(capabilities.unifiedMemory, true);
  assert.equal(capabilities.memory.totalMiB, 16_384);
  // Un número inventado de "VRAM libre" se compararía por error contra medidas de CUDA.
  assert.equal(capabilities.memory.freeMiB, null);
});

test("un Mac Intel cae a CPU porque queda fuera del primer port", () => {
  const capabilities = selectComputeCapabilities(probe({ platform: "darwin", arch: "x64" }));
  assert.equal(capabilities.backend, "cpu");
  assert.equal(capabilities.reason, "apple_metal_unsupported");
});

test("sin acelerador compatible el backend es CPU", () => {
  assert.equal(selectComputeCapabilities(probe()).backend, "cpu");
  assert.equal(selectComputeCapabilities(probe({ platform: "linux" })).reason, "no_accelerator");
});

test("nunca elige CUDA en macOS aunque se observe una GPU NVIDIA", () => {
  const capabilities = selectComputeCapabilities(
    probe({ platform: "darwin", arch: "arm64", metalAvailable: true, cuda: RTX_3070 })
  );
  assert.equal(capabilities.backend, "mps");
});

test("el umbral de memoria bloquea sólo cuando puede demostrarse que falta", () => {
  const cuda = selectComputeCapabilities(probe({ cuda: RTX_3070 }));
  const insufficient = meetsFreeMemoryRequirement(cuda, 4_800);
  assert.equal(insufficient.ok, false);
  assert.equal(insufficient.verified, true);
  assert.equal(insufficient.missingMiB, 1_072);

  const sufficient = meetsFreeMemoryRequirement(cuda, 3_000);
  assert.equal(sufficient.ok, true);
  assert.equal(sufficient.missingMiB, 0);
});

test("una plataforma que no reporta memoria libre no impide iniciar, pero no lo presenta como garantía", () => {
  const mps = selectComputeCapabilities(
    probe({ platform: "darwin", arch: "arm64", metalAvailable: true })
  );
  const verdict = meetsFreeMemoryRequirement(mps, 4_800);
  assert.equal(verdict.ok, true);
  assert.equal(verdict.verified, false);
});

test("resuelve rutas de runtime según la plataforma y no según el host actual", () => {
  assert.match(virtualEnvironmentPython("/repo", "darwin"), /\.venv[\\/]bin[\\/]python$/u);
  assert.match(virtualEnvironmentPython("C:\\repo", "win32"), /\.venv[\\/]Scripts[\\/]python\.exe$/u);
  assert.equal(ytDlpFallbackExecutable("darwin"), "yt-dlp");
  assert.equal(ytDlpFallbackExecutable("win32"), "yt-dlp.exe");
  assert.match(huggingFaceCacheDirectory("/repo"), /workers[\\/]local-asr[\\/]\.cache[\\/]huggingface$/u);
});

test("en desarrollo todo vive en el repositorio", () => {
  const layout = resolveRuntimeLayout({ packaged: false, developmentRoot: "/repo" });
  assert.equal(layout.packaged, false);
  assert.equal(layout.resources, layout.userData);
  assert.match(layout.resources, /repo$/u);
});

test("instalada, lo escribible se separa de lo que es sólo lectura", () => {
  const layout = resolveRuntimeLayout({
    packaged: true,
    resourcesPath: "/Program Files/Sincro Studio/resources",
    userDataPath: "/Users/juan/AppData/Roaming/Sincro Studio"
  });
  assert.equal(layout.packaged, true);
  assert.notEqual(layout.resources, layout.userData);
  assert.match(layout.userData, /Sincro Studio$/u);
});

test("una aplicación empaquetada sin rutas del sistema no se deja construir a medias", () => {
  // Adivinar aquí terminaría escribiendo la caché en una carpeta de sólo lectura.
  assert.throws(() => resolveRuntimeLayout({ packaged: true, resourcesPath: "/x" }));
  assert.throws(() => resolveRuntimeLayout({ packaged: true, userDataPath: "/y" }));
});

test("la caché de modelos nunca cae en la carpeta de instalación", () => {
  try {
    configureRuntimeLayout({
      packaged: true,
      resourcesPath: "/Program Files/Sincro Studio/resources",
      userDataPath: "/Users/juan/AppData/Roaming/Sincro Studio"
    });
    const cache = huggingFaceCacheDirectory();
    assert.ok(!cache.includes("Program Files"), `la caché no puede vivir en ${cache}`);
    assert.match(cache, /Sincro Studio[\\/]models$/u);
    // Los sidecars sí viajan con la instalación, que es de sólo lectura y correcto para binarios.
    assert.match(sidecarDirectory(), /resources[\\/]sidecars[\\/]ffmpeg[\\/]/u);
  } finally {
    configureRuntimeLayout({ packaged: false, developmentRoot: process.cwd() });
  }
});

test("admite un Python incluido o descargado después de instalar", () => {
  try {
    configureRuntimeLayout({
      packaged: true,
      resourcesPath: "/app/resources",
      userDataPath: "/datos"
    });
    const candidates = pythonRuntimeCandidates();
    assert.equal(candidates.length, 2, "deben contemplarse el incluido y el descargado");
    assert.match(candidates[0]!, /resources[\\/]python$/u);
    assert.match(candidates[1]!, /datos[\\/]python$/u);
  } finally {
    configureRuntimeLayout({ packaged: false, developmentRoot: process.cwd() });
  }
  assert.equal(pythonRuntimeCandidates().length, 1);
});

test("el ejecutable de Python respeta la convención de cada plataforma", () => {
  assert.match(pythonExecutableIn("/entorno", "win32"), /Scripts[\\/]python\.exe$/u);
  assert.match(pythonExecutableIn("/entorno", "darwin"), /bin[\\/]python$/u);
});

test("busca el interprete en las dos disposiciones posibles de Windows", () => {
  // Un entorno virtual pone python.exe en Scripts\; una compilacion autonoma de CPython, la que
  // se descarga en una instalacion limpia, lo pone en la raiz. Buscar solo en una hacia que el
  // motor local no se encontrara a si mismo. Verificado contra el runtime real.
  const windows = pythonExecutableCandidates("/entorno", "win32");
  assert.equal(windows.length, 2);
  assert.match(windows[0]!, /entorno[\\/]python\.exe$/u);
  assert.match(windows[1]!, /Scripts[\\/]python\.exe$/u);

  const posix = pythonExecutableCandidates("/entorno", "darwin");
  assert.match(posix[0]!, /bin[\\/]python3$/u);
  assert.match(posix[1]!, /bin[\\/]python$/u);
});

test("la RAM del host se vigila aparte de la del acelerador", () => {
  // Existe por un fallo real: una transcripcion de 35 minutos murio en el bloque 3 al no poder
  // reservar 5 MiB de RAM, con la VRAM a menos de un cuarto de su capacidad.
  const insuficiente = checkHostMemory(3_500, { totalMiB: 32_000, freeMiB: 900 });
  assert.equal(insuficiente.ok, false);
  assert.equal(insuficiente.freeMiB, 900);
  // El mensaje tiene que decir que cerrar, no hablar de tensores.
  assert.match(insuficiente.detail, /Cierra aplicaciones/u);
  assert.match(insuficiente.detail, /máquinas virtuales/u);

  const suficiente = checkHostMemory(3_500, { totalMiB: 32_000, freeMiB: 9_000 });
  assert.equal(suficiente.ok, true);
  assert.match(suficiente.detail, /9000 MiB/u);
});

test("el plugin de Resolve se instala desde donde esté la aplicación, y con el lanzador correcto", () => {
  /**
   * El plugin no viajaba en el instalador —ni sus módulos ni el script— así que toda la integración
   * con Resolve era inalcanzable para quien no tuviera el repositorio. Al meterlo, apareció una
   * trampa de rutas que sólo se ve instalado:
   *
   * el script escribe un `engine.json` diciéndole al plugin dónde está Sincro Studio para poder
   * arrancarlo solo, y da por hecho que el ejecutable está junto a la raíz de los archivos. Eso es
   * cierto en el repositorio y **falso** instalado: los recursos van a `<instalación>\\resources` y
   * el ejecutable se queda un nivel más arriba. Sin decírselo, una instalación real habría escrito
   * un `engine.json` apuntando a un ejecutable inexistente y el plugin habría pedido abrir Sincro
   * Studio a mano para siempre — un fallo silencioso, del tipo que ya costó días con el BOM.
   */
  const instalada = resolvePluginInstallPlan(
    { packaged: true, resources: "C:\\App\\resources", userData: "C:\\Datos" },
    "C:\\App\\Sincro Studio.exe"
  );
  assert.equal(instalada.script, join("C:\\App\\resources", "scripts", "install-resolve-plugin.ps1"));
  assert.equal(instalada.repositoryRoot, "C:\\App\\resources");
  assert.equal(instalada.launcher, "C:\\App\\Sincro Studio.exe", "instalada, el lanzador se dice");

  /**
   * En desarrollo se devuelve `null` a propósito: `process.execPath` es el `electron.exe` de
   * `node_modules`, que no sabe arrancar nada. Con `null`, el script cae a su comportamiento de
   * siempre y busca el «Sincro Studio.exe» del repositorio, que ahí sí es el bueno.
   */
  const enDesarrollo = resolvePluginInstallPlan(
    { packaged: false, resources: "G:\\repo", userData: "G:\\repo" },
    "G:\\repo\\node_modules\\electron\\dist\\electron.exe"
  );
  assert.equal(enDesarrollo.launcher, null, "en desarrollo NO se pasa electron.exe como lanzador");

  // Y los argumentos: el `-Launcher` sólo aparece cuando hay uno que decir.
  const conLanzador = resolvePluginInstallArguments(instalada);
  assert.ok(conLanzador.includes("-Launcher"));
  assert.equal(conLanzador[conLanzador.indexOf("-Launcher") + 1], "C:\\App\\Sincro Studio.exe");
  assert.ok(conLanzador.includes("-NonInteractive"), "nada de esto puede abrir una pregunta en consola");
  assert.ok(!resolvePluginInstallArguments(enDesarrollo).includes("-Launcher"));
});
