#!/usr/bin/env node
/**
 * Una transcripción de verdad, con la aplicación configurada **como si estuviera instalada**.
 *
 * `pnpm verify:package` mira qué viaja dentro del paquete y `pnpm verify:engine` instala el motor de
 * verdad. Ninguna de las dos responde la pregunta que importa: **si una instalación puede transcribir**.
 * Y esa pregunta tenía respuesta negativa hasta el 23 de agosto de 2026 sin que nadie lo supiera: el
 * intérprete y el script del worker se resolvían contra `process.cwd()`, que en desarrollo es el
 * repositorio —así que funcionaba siempre aquí— y en una instalación no apunta a ninguna parte útil.
 *
 * Esta comprobación arma exactamente la situación de una instalación y ejecuta el trabajo:
 *
 *   - la disposición de rutas empaquetada (`resources` = el paquete construido, `userData` aparte);
 *   - el intérprete **descargado**, no el `.venv` del repositorio;
 *   - el `worker.py` que viaja dentro del paquete, no el del árbol de fuentes.
 *
 * Lo único que se toma prestado del equipo de desarrollo son los pesos de los modelos, por la vía
 * que la propia aplicación respeta (`HF_HOME`): descargarlos otra vez son 6 GB y no es lo que se
 * está probando aquí.
 *
 *   pnpm verify:installed -- --media "G:\\ruta\\clip.wav" --seconds 30
 */

import { access, mkdir, mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { constants } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  configureRuntimeLayout,
  findPythonExecutable,
  huggingFaceCacheDirectory,
  pythonRuntimeCandidates,
  workerScriptPath
} from "../packages/platform-core/src/index.js";
import { runLocalDesktopJob } from "../apps/desktop/src/local-job.js";
import type { StartLocalJobRequest } from "../apps/desktop/src/contracts.js";

const RAIZ = resolve(import.meta.dirname, "..");

function argumento(nombre: string, porDefecto: string): string {
  const indice = process.argv.indexOf(nombre);
  return indice >= 0 ? process.argv[indice + 1] ?? porDefecto : porDefecto;
}

const paquete = resolve(argumento("--package", join(RAIZ, "dist-installer", "win-unpacked")));
const recursos = join(paquete, "resources");
const medio = resolve(argumento("--media", join(RAIZ, "artifacts", "kakao-10m", "selected-track-10m.wav")));
const segundos = Number(argumento("--seconds", "30"));
const motor = resolve(argumento("--engine", join(tmpdir(), "sincro-motor-comprobacion")));

async function existe(ruta: string): Promise<boolean> {
  return access(ruta, constants.F_OK).then(() => true).catch(() => false);
}

for (const [que, donde] of [["el paquete", recursos], ["el medio", medio], ["el motor", motor]] as const) {
  if (!await existe(donde)) {
    console.error(`No está ${que}: ${donde}`);
    console.error("Construye el paquete con «pnpm package» e instala el motor con «pnpm verify:engine».");
    process.exit(2);
  }
}

const datos = await mkdtemp(join(tmpdir(), "sincro-instalada-"));
const inicio = Date.now();

try {
  /**
   * **La disposición de una instalación, no la de desarrollo.** Con esto, `workerScriptPath` apunta
   * al `worker.py` de dentro del paquete y `pythonRuntimeCandidates` deja de mirar al `.venv`.
   */
  configureRuntimeLayout({ packaged: true, resourcesPath: recursos, userDataPath: datos });

  /**
   * El motor donde lo dejaría el botón de la aplicación: `<datos>\python`. Se enlaza en vez de
   * copiarse —son 3,8 GB— con una unión de directorio, que para `access()` y para `spawn` es
   * indistinguible de una carpeta.
   */
  const destinoDelMotor = pythonRuntimeCandidates().at(-1)!;
  await mkdir(datos, { recursive: true });
  execFileSync("cmd", ["/c", "mklink", "/J", destinoDelMotor, motor], { stdio: "ignore" });

  const interprete = await findPythonExecutable();
  const script = workerScriptPath("local-asr");
  console.log(`Paquete:    ${recursos}`);
  console.log(`Datos:      ${datos}`);
  console.log(`Intérprete: ${interprete ?? "NO SE ENCONTRÓ"}`);
  console.log(`worker.py:  ${script} (${await existe(script) ? "existe" : "NO EXISTE"})`);

  if (!interprete || !await existe(script)) {
    console.error("Con esto no se puede transcribir; es justo el fallo que esta comprobación busca.");
    process.exit(1);
  }
  if (interprete.includes(`${RAIZ}`)) {
    console.error(`El intérprete salió del repositorio (${interprete}): la prueba no valdría nada.`);
    process.exit(1);
  }

  /**
   * Los pesos, prestados del equipo de desarrollo por la vía que la aplicación respeta. Es la única
   * concesión: bajarlos otra vez son 6 GB y lo que se prueba aquí es el motor, no la descarga.
   */
  process.env.HF_HOME = huggingFaceCacheDirectory(RAIZ);
  console.log(`Modelos:    ${process.env.HF_HOME}`);

  /**
   * **Los pesos sí; la credencial, no.** La caché de desarrollo lleva dentro el archivo `token` que
   * deja `hf-login.ps1`, y una instalación no lo tiene. Tomándola prestada entera, esta comprobación
   * pasó el 23 de agosto de 2026 con el token del desarrollador, y escondió que una instalación de
   * verdad **no podía transcribir**: sin token, Hugging Face contestaba «gated repo» al cargar Cohere
   * aunque los pesos estuvieran en disco. Lo destapó D-099, el 26 de noviembre.
   *
   * Desde D-099 los workers no salen a la red y esto ya no muerde, pero la comprobación tiene que
   * parecerse a una instalación por sí misma, no por suerte: sin variable y sin archivo de token.
   */
  delete process.env.HF_TOKEN;
  delete process.env.HUGGING_FACE_HUB_TOKEN;
  process.env.HF_TOKEN_PATH = join(datos, "sin-token-como-una-instalacion");
  process.env.HF_HUB_DISABLE_IMPLICIT_TOKEN = "1";
  console.log("Token:      ninguno, como en una instalación");

  const salida = join(datos, "salida");
  const trabajo = join(datos, "trabajo");
  const peticion: StartLocalJobRequest = {
    provider: "local",
    sourcePath: medio,
    sourceUrl: null,
    trackOrdinal: 0,
    channelIndex: null,
    locale: "es-EC",
    durationSeconds: segundos,
    charactersPerLine: 42,
    maxLines: 2,
    outputFormat: "srt",
    translationTarget: null,
    exportSettings: { destination: "sincro-folder", embedSubtitles: false }
  };

  let ultimaEtapa = "";
  const resultado = await runLocalDesktopJob(
    "comprobacion-instalada",
    peticion,
    salida,
    trabajo,
    (progreso) => {
      if (progreso.stage === ultimaEtapa) return;
      ultimaEtapa = progreso.stage;
      console.log(`[${Math.round((Date.now() - inicio) / 1000)} s] ${progreso.stage}: ${progreso.detail}`);
    }
  );

  console.log(`\nTerminó en ${Math.round((Date.now() - inicio) / 1000)} s.`);
  for (const archivo of await readdir(salida).catch(() => [])) console.log(`  salida: ${archivo}`);

  const srt = (await readdir(salida)).find((nombre) => nombre.endsWith(".srt"));
  if (!srt) {
    console.error("No se escribió ningún .srt: el trabajo dijo que terminó y no dejó subtítulos.");
    process.exit(1);
  }
  const contenido = await readFile(join(salida, srt), "utf8");
  const cues = contenido.split(/\r?\n\r?\n/u).filter((bloque) => bloque.trim().length > 0).length;
  console.log(`\n${srt}: ${cues} cue(s).`);
  console.log(contenido.split(/\r?\n/u).slice(0, 12).join("\n"));

  if (cues === 0) {
    console.error("El archivo salió vacío: hubo transcripción pero no hay nada que leer.");
    process.exit(1);
  }
  console.log(`\nCorrecto: una instalación puede transcribir. Duración del medio usada: ${resultado.durationSeconds ?? segundos} s.`);
} finally {
  // La unión se borra sin tocar el motor al que apunta: `rm` sobre una unión de directorio elimina
  // el enlace, no su destino.
  await rm(datos, { recursive: true, force: true }).catch(() => undefined);
}
