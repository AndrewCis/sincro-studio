#!/usr/bin/env node
/**
 * La instalación real del motor local, contra una carpeta desechable.
 *
 * `installPythonRuntime` e `installWorkerDependencies` están probadas con dobles: el reintento entre
 * variantes de CUDA, el progreso de pip, la guarda del borrado. Lo que ningún doble puede decir es
 * si **la red, el índice de PyTorch y el equipo de quien instala** se comportan como se supone: si
 * el checksum fijado sigue siendo el del archivo publicado, si el `tar` del sistema extrae esa
 * compilación concreta, si el intérprete descargado aparece donde el código lo busca, y si la
 * variante de CUDA que se elige por versión de controlador existe de verdad para `torch 2.10.0`.
 *
 * Eso son unos 3 GB por la red y entre diez y treinta minutos, así que no puede vivir en `pnpm test`.
 * Vive aquí, se lanza a mano, y **nunca toca el entorno de trabajo**: instala en una carpeta
 * temporal y se niega a apuntar a cualquier sitio dentro del repositorio.
 *
 *   pnpm verify:engine
 *   pnpm verify:engine -- --target "D:\\ruta\\propia"
 *   pnpm verify:engine -- --solo-runtime     (los 46 MB del intérprete, sin los 2,7 GB de PyTorch)
 */

import { constants } from "node:fs";
import { access, readdir, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { isAbsolute, join, relative, resolve } from "node:path";
import { runCommand } from "../packages/media-core/src/index.js";
import {
  probeNvidiaDriverVersion,
  pythonExecutableCandidates,
  resolvePythonExecutable,
  selectTorchVariants
} from "../packages/platform-core/src/index.js";
import {
  MARCA_DEL_ENTORNO,
  installPythonRuntime,
  installWorkerDependencies,
  inspectPythonRuntime,
  type PythonInstallProgress
} from "../packages/python-runtime/src/index.js";

const RAIZ = resolve(import.meta.dirname, "..");

function argumento(nombre: string): string | null {
  const indice = process.argv.indexOf(nombre);
  return indice >= 0 ? process.argv[indice + 1] ?? null : null;
}

const objetivo = resolve(argumento("--target") ?? join(tmpdir(), "sincro-motor-comprobacion"));
const soloRuntime = process.argv.includes("--solo-runtime");

/**
 * **La carpeta no puede estar dentro del repositorio.**
 *
 * `installPythonRuntime` borra el destino antes de poner el entorno nuevo. En desarrollo el destino
 * natural sería `.venv`, que es el entorno de trabajo con PyTorch dentro; el 20 de agosto de 2026
 * eso estuvo a un clic de pasar. La guarda de la marca ya lo impide, pero un script que se lanza a
 * mano con una ruta escrita a mano merece la suya propia: aquí se para antes de mirar siquiera.
 *
 * Se comprueba también `isAbsolute`, y no es adorno: en Windows, `relative()` entre **unidades
 * distintas** no puede expresar el camino con `..` y devuelve la ruta absoluta entera. Sin esa
 * mitad, `C:\…\Temp` parecía estar dentro de `G:\Claude\SincroStudio` y esta comprobación se
 * rechazaba a sí misma. Falló hacia el lado bueno —negarse—, que es como tiene que fallar.
 */
const camino = relative(RAIZ, objetivo);
const dentroDelRepo = camino === "" || (!camino.startsWith("..") && !isAbsolute(camino));
if (dentroDelRepo) {
  console.error(`No se instala dentro del repositorio: ${objetivo}`);
  console.error("Esta comprobación borra su carpeta destino. Elige una fuera del proyecto.");
  process.exit(2);
}

const controlador = new AbortController();
process.once("SIGINT", () => {
  console.log("\nCancelando: se conserva lo descargado para poder reanudar.");
  controlador.abort();
});

function reloj(desde: number): string {
  const segundos = Math.round((Date.now() - desde) / 1000);
  return segundos < 60 ? `${segundos} s` : `${Math.floor(segundos / 60)} min ${segundos % 60} s`;
}

async function tamano(directorio: string): Promise<number> {
  let total = 0;
  for (const entrada of await readdir(directorio, { withFileTypes: true, recursive: true })) {
    if (!entrada.isFile()) continue;
    total += (await stat(join(entrada.parentPath, entrada.name)).catch(() => null))?.size ?? 0;
  }
  return total;
}

const gigas = (bytes: number) => `${(bytes / 1_000_000_000).toFixed(2)} GB`;

/**
 * El progreso, resumido para un registro.
 *
 * La aplicación repinta una barra; aquí se escriben líneas a un archivo, así que se emite sólo
 * cuando cambia el texto o cuando el porcentaje avanza cinco puntos. Sin esa criba, media hora de
 * `Progress N of M` son cientos de miles de líneas y el registro deja de poder leerse.
 */
function seguidor(): (progreso: PythonInstallProgress) => void {
  let ultimoTexto = "";
  let ultimoTramo = -1;
  const inicio = Date.now();
  return (progreso) => {
    const tramo = progreso.fraction === null ? -1 : Math.floor(progreso.fraction * 20);
    if (progreso.detail === ultimoTexto && tramo === ultimoTramo) return;
    ultimoTexto = progreso.detail;
    ultimoTramo = tramo;
    const porcentaje = progreso.fraction === null ? "" : ` ${Math.round(progreso.fraction * 100)} %`;
    console.log(`[${reloj(inicio)}] ${progreso.stage}: ${progreso.detail}${porcentaje}`);
  };
}

async function existe(ruta: string): Promise<boolean> {
  return access(ruta, constants.F_OK).then(() => true).catch(() => false);
}

const arranque = Date.now();
console.log(`Destino: ${objetivo}`);
console.log(`Repositorio: ${RAIZ}`);

const driver = await probeNvidiaDriverVersion();
const variantes = selectTorchVariants(driver);
console.log(`Controlador NVIDIA: ${driver ?? "no hay tarjeta o no contesta"}`);
console.log(`Variantes a probar: ${variantes.map((v) => v.id).join(" → ") || "ninguna (modo CPU)"}`);

// ── 1 · El intérprete ────────────────────────────────────────────────────────────────────────────
const inicioRuntime = Date.now();
const estado = await installPythonRuntime({
  targetDirectory: objetivo,
  signal: controlador.signal,
  onProgress: seguidor()
});
console.log(`Intérprete instalado en ${reloj(inicioRuntime)}: ${estado.status} ${estado.version ?? ""}`);
console.log(`Marca del entorno: ${await existe(join(objetivo, MARCA_DEL_ENTORNO)) ? "puesta" : "FALTA"}`);

/**
 * **Dónde quedó el intérprete, y dónde lo buscaba el proceso principal.**
 *
 * No es curiosidad: `main.ts` pedía la ruta con `resolvePythonExecutable(directorio)`, que devuelve
 * `<directorio>\.venv\Scripts\python.exe` —la disposición de un entorno virtual— mientras que la
 * compilación autónoma que se descarga aquí deja `python.exe` en la raíz. Se imprimen las dos para
 * que la respuesta salga del disco y no de leer el código.
 */
const candidatos = pythonExecutableCandidates(objetivo);
const encontrado = estado.pythonPath;
console.log(`Candidatos: ${candidatos.join(" | ")}`);
console.log(`El intérprete está en: ${encontrado ?? "NINGUNO"}`);
const alaVieja = resolvePythonExecutable(objetivo);
console.log(`resolvePythonExecutable() apuntaba a: ${alaVieja} (${await existe(alaVieja) ? "existe" : "NO EXISTE"})`);

if (!encontrado) {
  console.error("Sin intérprete no se sigue.");
  process.exit(1);
}
if (soloRuntime) {
  console.log(`Sólo runtime, como se pidió. Total ${reloj(arranque)}, ${gigas(await tamano(objetivo))}.`);
  process.exit(0);
}

// ── 2 · Las dependencias, que son los gigas ──────────────────────────────────────────────────────
const inicioDeps = Date.now();
const resultado = await installWorkerDependencies({
  pythonPath: encontrado,
  requirementsPath: join(RAIZ, "workers", "local-asr", "requirements.txt"),
  torchVariants: variantes,
  signal: controlador.signal,
  onProgress: seguidor()
});
console.log(`Dependencias en ${reloj(inicioDeps)}.`);
console.log(`Variante instalada: ${resultado.torchVariant?.id ?? "CPU"}`);
for (const descartada of resultado.discarded) {
  console.log(`Descartada ${descartada.id}: ${descartada.reason.slice(0, 200)}`);
}

// ── 3 · Y que el motor sea de verdad el que se pidió ─────────────────────────────────────────────
const final = await inspectPythonRuntime(objetivo);
console.log(`Estado final: ${final.status} — ${final.detail}`);

/**
 * La pregunta que de verdad importa: **¿la tarjeta se usa?** Un motor local que instaló la variante
 * de CPU sin decirlo tarda horas y parece que funciona, que es el fallo más caro de todos.
 */
const torch = await runCommand(encontrado, [
  "-c",
  "import torch;print(torch.__version__, torch.version.cuda, torch.cuda.is_available())"
]).catch(() => null);
console.log(`torch: ${torch?.exitCode === 0 ? torch.stdout.trim() : `NO RESPONDE (${torch?.stderr.trim().slice(-300) ?? "no se pudo ejecutar"})`}`);

console.log(`Total ${reloj(arranque)}, ${gigas(await tamano(objetivo))} en disco.`);
console.log(`Para borrarlo: Remove-Item -Recurse -Force "${objetivo}"`);
