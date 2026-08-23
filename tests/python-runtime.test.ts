import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import test from "node:test";
import {
  derivePythonRuntimeState,
  describePipLine,
  esEntornoReemplazable,
  installPythonRuntime,
  verifyTorchInstallation,
  MARCA_DEL_ENTORNO,
  installWorkerDependencies,
  readPipProgress,
  runCommandStreaming,
  PythonRuntimeError,
  PYTHON_RUNTIME_CATALOG,
  REQUIRED_WORKER_MODULES,
  resolveTarExecutable,
  selectPythonRuntime,
  type PythonRuntimeObservation
} from "../packages/python-runtime/src/index.js";

function observation(overrides: Partial<PythonRuntimeObservation> = {}): PythonRuntimeObservation {
  return {
    executableExists: true,
    pythonPath: "/entorno/bin/python",
    version: "3.12.13",
    presentModules: [...REQUIRED_WORKER_MODULES],
    ...overrides
  };
}

test("sin intérprete el motor local está ausente", () => {
  const state = derivePythonRuntimeState(observation({ executableExists: false }));
  assert.equal(state.status, "missing");
  assert.equal(state.pythonPath, null);
  assert.deepEqual([...state.missingModules], [...REQUIRED_WORKER_MODULES]);
});

test("un intérprete que no responde cuenta como incompleto, no como listo", () => {
  // Una descarga interrumpida deja exactamente esto. Darlo por bueno haría fallar el primer
  // trabajo en vez de durante la instalación.
  const state = derivePythonRuntimeState(observation({ presentModules: null, version: null }));
  assert.equal(state.status, "incomplete");
  assert.match(state.detail, /a medias/u);
});

test("señala exactamente qué componentes faltan", () => {
  const state = derivePythonRuntimeState(observation({ presentModules: ["numpy", "soundfile"] }));
  assert.equal(state.status, "incomplete");
  // `accelerate` se añadió el 23 de agosto de 2026: los dos modelos se cargan con `device_map` y
  // transformers lo exige para eso, así que sin él el motor se declaraba listo y reventaba al cargar.
  assert.deepEqual(
    [...state.missingModules],
    ["torch", "torchaudio", "transformers", "accelerate", "silero_vad"]
  );
  assert.match(state.detail, /torch/u);
});

test("con todo presente el motor está listo", () => {
  const state = derivePythonRuntimeState(observation());
  assert.equal(state.status, "ready");
  assert.equal(state.version, "3.12.13");
  assert.equal(state.missingModules.length, 0);
});

test("el catálogo fija versión, tamaño y checksum verificables", () => {
  for (const descriptor of PYTHON_RUNTIME_CATALOG) {
    assert.match(descriptor.version, /^3\.\d+\.\d+$/u);
    assert.ok(descriptor.sizeBytes > 1_000_000, `${descriptor.version} sin tamaño creíble`);
    // Un checksum sin fijar convertiría la verificación en teatro.
    assert.match(descriptor.sha256, /^[0-9a-f]{64}$/u, `${descriptor.version} sin checksum fijado`);
    assert.ok(descriptor.url.startsWith("https://"), "el runtime debe descargarse por HTTPS");
  }
  assert.equal(selectPythonRuntime("win32", "x64")?.version, "3.12.13");
  assert.equal(selectPythonRuntime("sunos", "sparc"), null);
});

test("una plataforma sin runtime preparado se explica en vez de fallar oscuramente", async () => {
  const target = await mkdtemp(join(tmpdir(), "sincro-python-"));
  try {
    await assert.rejects(
      installPythonRuntime({ targetDirectory: join(target, "python"), descriptor: null }),
      (error: unknown) => error instanceof PythonRuntimeError && error.code === "unsupported_platform"
    );
  } finally {
    await rm(target, { recursive: true, force: true });
  }
});

test("descarga, verifica y extrae un entorno completo", async (context) => {
  // Se construye un tar.gz real con la misma forma que el archivo oficial: una carpeta raíz que
  // contiene el entorno. Si `tar` no existe, la prueba se salta en vez de fingir que pasó.
  try {
    execFileSync(await resolveTarExecutable(), ["--version"], { stdio: "ignore" });
  } catch {
    context.skip("tar no está disponible en este equipo.");
    return;
  }

  const workspace = await mkdtemp(join(tmpdir(), "sincro-python-"));
  try {
    const source = join(workspace, "origen", "python", "Scripts");
    await mkdir(source, { recursive: true });
    await writeFile(join(source, "python.exe"), "binario de prueba");
    const archive = join(workspace, "runtime.tar.gz");
    execFileSync(await resolveTarExecutable(), ["-czf", archive, "-C", join(workspace, "origen"), "python"]);

    const bytes = await stat(archive);
    const { readFile } = await import("node:fs/promises");
    const sha256 = createHash("sha256").update(await readFile(archive)).digest("hex");

    const server = createServer(async (_request, response) => {
      const body = await readFile(archive);
      response.writeHead(200, { "content-length": String(body.byteLength) });
      response.end(body);
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as AddressInfo;

    const target = join(workspace, "instalado");
    try {
      await installPythonRuntime({
        targetDirectory: target,
        descriptor: {
          version: "3.12.13",
          platform: process.platform,
          arch: process.arch,
          url: `http://127.0.0.1:${port}/runtime.tar.gz`,
          sizeBytes: bytes.size,
          sha256,
          archiveRoot: "python"
        }
      });
    } finally {
      server.close();
    }

    // El contenido de la carpeta raíz del archivo queda directamente en el destino.
    assert.ok((await stat(join(target, "Scripts", "python.exe"))).size > 0);
    // El material temporal no sobrevive a una instalación correcta.
    await assert.rejects(stat(`${target}.descarga`));
  } finally {
    await rm(workspace, { recursive: true, force: true });
  }
});

test("un archivo con checksum distinto no llega a extraerse", async (context) => {
  try {
    execFileSync(await resolveTarExecutable(), ["--version"], { stdio: "ignore" });
  } catch {
    context.skip("tar no está disponible en este equipo.");
    return;
  }

  const workspace = await mkdtemp(join(tmpdir(), "sincro-python-"));
  try {
    const payload = Buffer.from("contenido que no coincide con el checksum anunciado");
    const server = createServer((_request, response) => {
      response.writeHead(200, { "content-length": String(payload.byteLength) });
      response.end(payload);
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as AddressInfo;
    const target = join(workspace, "instalado");
    try {
      await assert.rejects(installPythonRuntime({
        targetDirectory: target,
        descriptor: {
          version: "3.12.13",
          platform: process.platform,
          arch: process.arch,
          url: `http://127.0.0.1:${port}/runtime.tar.gz`,
          sizeBytes: payload.byteLength,
          sha256: "0".repeat(64),
          archiveRoot: "python"
        }
      }));
    } finally {
      server.close();
    }
    // Nada debe haber llegado al destino definitivo.
    await assert.rejects(stat(target));
  } finally {
    await rm(workspace, { recursive: true, force: true });
  }
});

test("el progreso de pip se lee, y una descarga de 2,7 GB deja de ser una pantalla congelada", () => {
  /**
   * Instalar el motor local son entre diez y treinta minutos y unos 2,7 GB, y hasta ahora la única
   * señal era un texto inmóvil: `runCommand` no devuelve nada hasta que el proceso termina. Este
   * proyecto ya sabe cómo acaba eso —el usuario lo describió como «se congela ahí»—, y un progreso
   * parado es peor que ninguno, porque invita a esperar algo que ya no va a pasar.
   */
  assert.deepEqual(readPipProgress("Progress 1024 of 2048"), { downloaded: 1024, total: 2048 });
  assert.deepEqual(readPipProgress("  Progress 0 of 2700000000  "), { downloaded: 0, total: 2700000000 });

  /**
   * Un total de cero llegaría como `Infinity` al dividir, y una fracción infinita pinta una barra
   * llena mintiendo justo al principio, que es cuando el usuario más necesita creerse lo que ve.
   */
  assert.equal(readPipProgress("Progress 5 of 0"), null, "un total de cero no es progreso");
  assert.equal(readPipProgress("Downloading torch-2.10.0-cp312-win_amd64.whl (2.7 GB)"), null);
  assert.equal(readPipProgress(""), null);
});

test("lo que pip dice se traduce a una frase, y el ruido se calla", () => {
  /**
   * Se dice **qué** se está bajando: «Instalando…» durante media hora no distingue un trabajo que
   * avanza de uno atascado. Y se traduce, porque no hay que saber inglés para saber si tu descarga
   * sigue viva.
   */
  assert.equal(describePipLine("Downloading torch-2.10.0-cp312-cp312-win_amd64.whl (2.7 GB)"), "Descargando torch");
  assert.equal(describePipLine("Collecting torchaudio==2.10.0"), "Resolviendo torchaudio==2.10.0");
  // El aviso de que tarda no es adorno: son 2 min 6 s medidos sin una sola línea de pip por medio.
  assert.equal(
    describePipLine("Installing collected packages: numpy, torch, torchaudio"),
    "Instalando 3 componentes: descomprimiendo, tarda varios minutos sin dar señales"
  );
  assert.equal(
    describePipLine("Installing collected packages: torch"),
    "Instalando 1 componente: descomprimiendo, tarda varios minutos sin dar señales"
  );
  assert.equal(describePipLine("Successfully installed torch-2.10.0"), "Componentes instalados");
  // El ruido no llega a la interfaz: cada línea que sí llega tiene que significar algo.
  assert.equal(describePipLine("  WARNING: You are using pip version 24.0"), null);
  assert.equal(describePipLine("Progress 12 of 34"), null);
});

test("la ejecución en streaming reparte por líneas, aunque lleguen partidas", async () => {
  /**
   * Los trozos de una tubería no respetan los saltos de línea: una línea puede llegar en dos pedazos
   * y dos líneas en uno. Sin juntar los restos, el progreso saldría troceado y `readPipProgress` no
   * reconocería casi nada — y el usuario vería una barra que salta.
   */
  const lineas: string[] = [];
  const salida = await runCommandStreaming(
    process.execPath,
    ["-e", "process.stdout.write('Progress 1 of 10\\nProgr'); process.stdout.write('ess 5 of 10\\nProgress 10 of 10')"],
    (linea) => lineas.push(linea)
  );
  assert.equal(salida.exitCode, 0);
  assert.deepEqual(
    lineas.map(readPipProgress).filter(Boolean),
    [{ downloaded: 1, total: 10 }, { downloaded: 5, total: 10 }, { downloaded: 10, total: 10 }],
    "la línea partida en dos trozos se recompone, y la última sin salto también llega"
  );
});

/** Un pip de mentira: contesta lo que se le diga según los argumentos que reciba. */
function pipDeMentira(falla: (args: string[]) => string | null) {
  const llamadas: string[][] = [];
  const run = async (_exe: string, args: string[], onLine: (line: string) => void) => {
    llamadas.push(args);
    onLine("Progress 512 of 1024");
    const motivo = falla(args);
    if (motivo) {
      onLine(motivo);
      return { exitCode: 1, stderrTail: motivo };
    }
    onLine("Successfully installed torch-2.10.0");
    return { exitCode: 0, stderrTail: "" };
  };
  return { run, llamadas };
}

const VARIANTES = [
  { id: "cu129", indexUrl: "https://download.pytorch.org/whl/cu129", label: "CUDA 12.9" },
  { id: "cu126", indexUrl: "https://download.pytorch.org/whl/cu126", label: "CUDA 12.6" }
];

test("si la variante más nueva de PyTorch no existe, se prueba la siguiente", async () => {
  /**
   * Los mínimos de controlador son conocimiento que envejece, y el índice de PyTorch puede no
   * publicar una variante para una versión concreta de `torch`. Sin reintento, un dato desfasado en
   * una tabla se convierte en una instalación de 2,7 GB que falla y deja al usuario sin motor.
   */
  const pip = pipDeMentira((args) => args.includes("https://download.pytorch.org/whl/cu129")
    ? "ERROR: No matching distribution found for torch==2.10.0"
    : null);
  const salida = await installWorkerDependencies({
    pythonPath: "python",
    requirementsPath: "requirements.txt",
    torchVariants: VARIANTES,
    run: pip.run as never
  });
  assert.equal(salida.torchVariant?.id, "cu126", "queda instalada la que sí existe");
  assert.deepEqual(salida.discarded.map((x) => x.id), ["cu129"], "y se dice cuál se descartó");
});

test("si NINGUNA variante de GPU entra, se falla en vez de dejar la de CPU en silencio", async () => {
  /**
   * Éste es el fallo que la función existe para evitar: un «motor local» con la variante de CPU
   * funciona, tarda horas y no dice por qué. Callarlo sería peor que no instalar nada, porque el
   * usuario creería que ya está listo.
   */
  const pip = pipDeMentira((args) => args.includes("--index-url") ? "ERROR: 404" : null);
  await assert.rejects(
    installWorkerDependencies({
      pythonPath: "python",
      requirementsPath: "requirements.txt",
      torchVariants: VARIANTES,
      run: pip.run as never
    }),
    /Ninguna variante de PyTorch para GPU/u
  );
});

test("sin tarjeta NVIDIA se queda en CPU, y se DICE, no se supone", async () => {
  const pip = pipDeMentira(() => null);
  const avisos: string[] = [];
  const salida = await installWorkerDependencies({
    pythonPath: "python",
    requirementsPath: "requirements.txt",
    torchVariants: [],
    run: pip.run as never,
    onProgress: (progreso) => avisos.push(progreso.detail)
  });
  assert.equal(salida.torchVariant, null);
  assert.ok(avisos.some((aviso) => aviso.includes("modo CPU")), "se dice en qué modo quedó");
  // Y no se pierde el tiempo pidiendo un índice de CUDA que no se va a poder usar.
  assert.ok(!pip.llamadas.some((args) => args.includes("--index-url")));
});

test("el progreso llega con fracción, que es lo que separa una barra de un texto inmóvil", async () => {
  const pip = pipDeMentira(() => null);
  const conFraccion: number[] = [];
  await installWorkerDependencies({
    pythonPath: "python",
    requirementsPath: "requirements.txt",
    torchVariants: VARIANTES,
    run: pip.run as never,
    onProgress: (progreso) => { if (progreso.fraction !== null) conFraccion.push(progreso.fraction); }
  });
  assert.ok(conFraccion.length > 0, "alguna medida con fracción tiene que llegar");
  assert.ok(conFraccion.every((f) => f >= 0 && f <= 1), `fracciones fuera de rango: ${conFraccion}`);
});

test("instalar el motor NUNCA borra una carpeta que no instalamos nosotros", async () => {
  /**
   * El incidente del 20 de agosto de 2026, que no llegó a pasar de milagro.
   *
   * Al conectar el botón «Instalar el motor local», el destino en desarrollo resultó ser el `.venv`
   * del repositorio —el entorno de trabajo del usuario, con su PyTorch y varios gigas dentro— y
   * `installPythonRuntime` **borra el destino** antes de mover el entorno nuevo. Un clic habría
   * destruido horas de instalación.
   *
   * La marca convierte «borro lo que haya» en «sólo reemplazo lo que yo puse», y eso protege a
   * cualquiera que apunte sin querer a una carpeta suya, no sólo al caso de desarrollo.
   *
   * **Y se comprueba ANTES de descargar**: si al final habría que borrar algo ajeno, da igual lo
   * bien que fuera todo lo demás. Por eso la prueba no le pasa red: si llegara a descargar, ya
   * habría fallado.
   */
  const ajena = await mkdtemp(join(tmpdir(), "sincro-ajena-"));
  await writeFile(join(ajena, "lo-del-usuario.txt"), "varios gigas de trabajo", "utf8");

  assert.equal(await esEntornoReemplazable(ajena), false, "una carpeta sin marca no es nuestra");
  await assert.rejects(
    installPythonRuntime({ targetDirectory: ajena }),
    /ya hay un entorno que no instaló Sincro Studio/u
  );
  // Y lo de dentro sigue ahí, que es lo único que importa de verdad.
  assert.equal(await readFile(join(ajena, "lo-del-usuario.txt"), "utf8"), "varios gigas de trabajo");

  // Una carpeta que no existe sí se puede usar: no hay nada que perder.
  assert.equal(await esEntornoReemplazable(join(ajena, "que-no-existe")), true);

  // Y una con nuestra marca también: es una reinstalación, no una destrucción.
  await writeFile(join(ajena, MARCA_DEL_ENTORNO), "{}", "utf8");
  assert.equal(await esEntornoReemplazable(ajena), true, "con la marca, es nuestra y se reemplaza");

  await rm(ajena, { recursive: true, force: true });
});

test("antes de decir «listo», el motor se ejecuta: importar no es lo mismo que existir", async () => {
  /**
   * El riesgo mayor que encontró la auditoría del 23 de agosto de 2026: el estado del motor se
   * calcula con `find_spec`, que localiza carpetas **sin cargar una sola DLL**. Tres fallos
   * completamente distintos pasaban esa comprobación y llegaban al usuario con la misma cara —un
   * traceback al final del primer trabajo, con 10 GB y un par de horas ya invertidos—.
   *
   * Se prueba con un ejecutor inyectado porque la alternativa es tener PyTorch roto a mano.
   */
  const responde = (stdout: string, exitCode = 0, stderr = "") =>
    async () => ({ exitCode, stdout, stderr });

  /**
   * El caso de Windows que nadie adivina por su mensaje. `DLL load failed` suena a PyTorch roto y
   * es una pieza que le falta al sistema operativo: el redistribuible de Visual C++, que **no viene
   * con Windows** y que en un equipo de desarrollo lleva años instalado por cualquier otra cosa.
   * Por eso este fallo es invisible para quien construye el programa y seguro para quien lo estrena.
   */
  const sinDll = await verifyTorchInstallation("python", responde(
    JSON.stringify({ ok: false, error: "DLL load failed while importing _C: no se encontró el módulo." })
  ));
  assert.equal(sinDll.imports, false);
  assert.match(sinDll.detail, /Visual C\+\+/u, "tiene que nombrar lo que falta de verdad");
  assert.match(sinDll.detail, /vc_redist/u, "y decir de dónde se saca");

  // pip a medias: se importa mal por cualquier otro motivo y se dice cuál, sin inventar la causa.
  const roto = await verifyTorchInstallation("python", responde(
    JSON.stringify({ ok: false, error: "No module named 'torch._C'" })
  ));
  assert.equal(roto.imports, false);
  assert.match(roto.detail, /torch\._C/u);
  assert.ok(!/Visual C\+\+/u.test(roto.detail), "no se culpa al redistribuible sin motivo");

  // Importa pero no ve la tarjeta: el trabajo iría por CPU y tardaría horas. No es un éxito.
  const sinTarjeta = await verifyTorchInstallation("python", responde(
    JSON.stringify({ ok: true, version: "2.10.0+cu130", cuda: false })
  ));
  assert.equal(sinTarjeta.imports, true);
  assert.equal(sinTarjeta.cudaAvailable, false);
  assert.match(sinTarjeta.detail, /horas/u);

  // Y el caso bueno, que es el único que puede llamarse «listo».
  const bien = await verifyTorchInstallation("python", responde(
    JSON.stringify({ ok: true, version: "2.10.0+cu130", cuda: true })
  ));
  assert.deepEqual(
    { imports: bien.imports, version: bien.version, cudaAvailable: bien.cudaAvailable },
    { imports: true, version: "2.10.0+cu130", cudaAvailable: true }
  );

  // Si ni siquiera arranca el intérprete, se dice eso y no se finge una respuesta.
  const mudo = await verifyTorchInstallation("python", responde("", 1, "no such file"));
  assert.equal(mudo.imports, false);
  assert.match(mudo.detail, /no such file/u);
});
