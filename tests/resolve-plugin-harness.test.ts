import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";

/**
 * Banco del plugin de DaVinci Resolve.
 *
 * **Por qué existe.** Un plugin de Workflow Integration sólo se puede abrir desde el menú de
 * Resolve Studio, así que hasta ahora nada lo ejercía: las pruebas miraban el texto del archivo, y
 * un panel que se queda en blanco, un preload que no carga o un módulo nativo que falla pasaban con
 * la suite en verde. Fue exactamente lo que ocurrió: el plugin llevaba un `mockContext` que fingía
 * transcribir, y ninguna prueba lo notó porque el texto del archivo era impecable.
 *
 * Aquí se arranca `main.js` de verdad, con Electron, sustituyendo **sólo** `WorkflowIntegration.node`
 * —el único trozo que exige Resolve— por un doble. Todo lo demás es el plugin real: su ventana, su
 * preload, su panel y su puente IPC.
 *
 * Se salta si no hay Electron descargado, que es lo que pasa en una máquina limpia antes de
 * `pnpm desktop:prepare`. Saltarse una prueba diciéndolo es honesto; fingir que pasó, no.
 */

const repositoryRoot = resolve(import.meta.dirname, "..");
const electronBinary = join(repositoryRoot, "node_modules", "electron", "dist", "electron.exe");

interface HarnessReport {
  ventanas: number;
  visible: boolean;
  urlCargada: string;
  puenteExpuesto: string;
  textoDelPanel: string;
  mensaje: string;
  botonDesactivado: boolean;
  registro: string[];
  /** Dónde acabó escribiendo el plugin. Se comprueba que sea el temporal y no los datos del usuario. */
  carpetaDeDatos: string;
}

/** El descubrimiento real del usuario. El banco no puede tocarlo: ver el comentario de `env`. */
const realDiscoveryPath = join(process.env.APPDATA ?? "", "Sincro Studio", "nle-bridge.json");

async function runHarness(options: { conPuente: boolean; contrato?: number }): Promise<HarnessReport> {
  const directory = await mkdtemp(join(tmpdir(), "sincro-resolve-"));
  const reportPath = join(directory, "informe.json");
  const logDirectory = join(directory, "logs");
  const appDataDirectory = join(directory, "appdata");
  const harnessPath = join(directory, "harness.cjs");
  await writeFile(
    harnessPath,
    harnessSource(options.conPuente, options.contrato ?? 5, reportPath, logDirectory, appDataDirectory),
    "utf8"
  );

  try {
    await new Promise<void>((resolveRun, rejectRun) => {
      const child = spawn(electronBinary, [harnessPath], {
        cwd: repositoryRoot,
        // APPDATA aislado, y no es un detalle de higiene: el plugin resuelve el archivo de
        // descubrimiento con `app.getPath("appData")`, que en Windows ES `%APPDATA%`. Sin aislarlo,
        // el banco escribía un descubrimiento FALSO —pid 999999, puerto 1— dentro de los datos
        // reales del usuario, y el plugin instalado lo leía después y anunciaba un «cierre
        // inesperado» que nunca ocurrió. Una prueba que ensucia el equipo que prueba miente dos
        // veces: aquí y la próxima vez que alguien mire.
        env: { ...process.env, APPDATA: appDataDirectory, LOCALAPPDATA: appDataDirectory },
        // Un fallo del banco no puede quedarse colgado ocupando la suite para siempre.
        timeout: 60_000,
        stdio: ["ignore", "pipe", "pipe"]
      });
      let salida = "";
      child.stdout.on("data", (chunk) => { salida += String(chunk); });
      child.stderr.on("data", (chunk) => { salida += String(chunk); });
      child.on("error", rejectRun);
      child.on("exit", (code) => {
        if (code === 0) resolveRun();
        else rejectRun(new Error(`el banco terminó con código ${code}:\n${salida.slice(-2_000)}`));
      });
    });
    return JSON.parse(await readFile(reportPath, "utf8")) as HarnessReport;
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

/** El guion del banco. Vive como cadena porque tiene que ejecutarse dentro de Electron, no aquí. */
function harnessSource(
  conPuente: boolean,
  contrato: number,
  reportPath: string,
  logDirectory: string,
  appDataDirectory: string
): string {
  const pluginDirectory = join(repositoryRoot, "plugins", "resolve").replace(/\\/gu, "\\\\");
  const sharedDirectory = join(repositoryRoot, "plugins", "shared").replace(/\\/gu, "\\\\");
  return `"use strict";
const Module = require("module");
const fs = require("fs");
const path = require("path");
const { app, BrowserWindow } = require("electron");

const pluginDirectory = "${pluginDirectory}";
const sharedDirectory = "${sharedDirectory}";
const registro = [];

// APPDATA aislado. Tiene que hacerse con app.setPath y ANTES de cargar el plugin: en Windows,
// app.getPath("appData") no lee la variable de entorno sino la API de carpetas conocidas, asi que
// pasar APPDATA en el entorno del proceso NO lo cambia --comprobado, seguia devolviendo el Roaming
// real--. Y tiene que ser antes de requerir main.js porque el plugin resuelve DISCOVERY_PATH al
// cargarse, no al usarlo.
app.setPath("appData", ${JSON.stringify(appDataDirectory)});

// El doble del modulo nativo: lo unico que exige Resolve de verdad.
const timeline = {
  GetStartTimecode: async () => "01:00:00:00",
  GetCurrentTimecode: async () => "01:00:12:10",
  GetSetting: async () => "25.0",
  GetName: async () => "Secuencia de prueba",
  GetTrackCount: async () => 3,
  // Marcas In/Out reales: 48 a 240 fotogramas a 25 fps son 7,72 s de tramo.
  GetMarkInOut: async () => ({ video: { in: 48, out: 240 }, audio: { in: 48, out: 240 } }),
  GetItemListInTrack: async () => [{}, {}],
  GetTrackName: async (_t, i) => ["Dialogo VO", "Musica", "Boom"][i - 1],
  GetTrackSubType: async () => "",
  GetIsTrackEnabled: async () => true,
  GetIsTrackLocked: async () => false
};
const doble = {
  Initialize: async () => true,
  GetResolve: async () => ({
    GetProjectManager: async () => ({ GetCurrentProject: async () => ({
      GetName: async () => "Proyecto de prueba",
      GetCurrentTimeline: async () => timeline
    }) })
  }),
  CleanUp: () => true
};

// El plugin vive en el repositorio; se le sirve el doble y se le redirige el registro al temporal
// para no escribir en los datos reales del usuario durante una prueba.
const cargaOriginal = Module._load;
Module._load = function (peticion, padre, esPrincipal) {
  const texto = String(peticion);
  if (texto.endsWith("WorkflowIntegration.node")) return doble;
  if (texto.endsWith("shared/nle-log.cjs")) {
    const real = cargaOriginal.call(this, path.join(sharedDirectory, "nle-log.cjs"), padre, esPrincipal);
    return {
      ...real,
      createPluginLog: (nombre) => real.createPluginLog(nombre, { directory: ${JSON.stringify(logDirectory)} })
    };
  }
  if (texto.startsWith("./shared/")) {
    return cargaOriginal.call(this, path.join(sharedDirectory, texto.slice("./shared/".length)), padre, esPrincipal);
  }
  return cargaOriginal.apply(this, arguments);
};

${conPuente
  ? `// Con puente: se responde al estado como lo haria Sincro Studio abierto. El "contract" es lo que
// permite simular una aplicacion mas antigua que el plugin, que es un caso REAL y no hipotetico.
const http = require("http");
const servidor = http.createServer((peticion, respuesta) => {
  respuesta.writeHead(200, { "Content-Type": "application/json" });
  respuesta.end(JSON.stringify({ azureReady: false, busy: false, contract: ${contrato} }));
});
servidor.listen(0, "127.0.0.1", () => {
  const puerto = servidor.address().port;
  const carpeta = path.join(app.getPath("appData"), "Sincro Studio");
  fs.mkdirSync(carpeta, { recursive: true });
  fs.writeFileSync(path.join(carpeta, "nle-bridge.json"), JSON.stringify({
    version: 1, endpoint: "http://127.0.0.1:" + puerto, token: "prueba", pid: process.pid
  }), "utf8");
  arranca();
});`
  : `// Sin puente: un descubrimiento OBSOLETO, que es el caso real tras un cierre forzado. El pid
// apunta a un proceso que ya no existe.
const carpeta = path.join(app.getPath("appData"), "Sincro Studio");
fs.mkdirSync(carpeta, { recursive: true });
fs.writeFileSync(path.join(carpeta, "nle-bridge.json"), JSON.stringify({
  version: 1, endpoint: "http://127.0.0.1:1", token: "prueba", pid: 999999
}), "utf8");
arranca();`}

function arranca() {
  process.on("uncaughtException", (e) => registro.push("EXCEPCION: " + (e && e.stack || e)));
  process.on("unhandledRejection", (e) => registro.push("RECHAZO: " + (e && e.stack || e)));
  require(path.join(pluginDirectory, "main.js"));
  app.whenReady().then(() => setTimeout(informa, 6000));
}

async function informa() {
  const ventanas = BrowserWindow.getAllWindows();
  const v = ventanas[0];
  const lee = async (expresion, porDefecto) => {
    try { return await v.webContents.executeJavaScript(expresion); } catch (e) { return porDefecto; }
  };
  const informe = {
    ventanas: ventanas.length,
    visible: v ? v.isVisible() : false,
    urlCargada: v ? v.webContents.getURL() : "",
    puenteExpuesto: v ? await lee("typeof window.sincroResolve", "?") : "sin ventana",
    textoDelPanel: v ? await lee("document.body.innerText.replace(/\\\\s+/g,' ').slice(0,400)", "") : "",
    mensaje: v ? await lee("document.querySelector('#message').textContent", "") : "",
    botonDesactivado: v ? await lee("document.querySelector('#transcribe').disabled", false) : false,
    registro,
    carpetaDeDatos: app.getPath("appData")
  };
  fs.writeFileSync(${JSON.stringify(reportPath)}, JSON.stringify(informe), "utf8");
  app.exit(0);
}
`;
}

const hayElectron = existsSync(electronBinary);

test("el plugin de Resolve abre su panel con datos reales cuando el puente responde", { skip: hayElectron ? false : "Electron no está descargado en esta máquina" }, async () => {
  const informe = await runHarness({ conPuente: true });

  assert.equal(informe.ventanas, 1, "el plugin tiene que abrir exactamente una ventana");
  assert.equal(informe.visible, true, "una ventana invisible es indistinguible de «no funciona»");
  assert.match(informe.urlCargada, /index\.html$/u);
  assert.equal(informe.puenteExpuesto, "object", "sin el preload el panel no puede hablar con Resolve");
  assert.deepEqual(informe.registro, [], "ninguna excepción durante el arranque");

  // Los datos que enseña salen del doble, así que si aparecieran los del mock viejo sería porque el
  // panel volvió a inventárselos.
  assert.match(informe.textoDelPanel, /Secuencia de prueba/u);
  assert.match(informe.textoDelPanel, /Dialogo VO/u);
  assert.doesNotMatch(informe.textoDelPanel, /Kakao|Revolución del Cacao/u);
  assert.equal(informe.botonDesactivado, false, "con contexto y puente, se puede transcribir");
});

test("con una Sincro Studio anterior al plugin, el panel lo dice y no deja transcribir", { skip: hayElectron ? false : "Electron no está descargado en esta máquina" }, async () => {
  /**
   * El caso exacto del 17 de agosto de 2026, y el más engañoso de todos: la aplicación **estaba
   * abierta y respondía**. Lo que pasaba es que era una compilación de dos días antes, sin el SRT
   * relativo ni la ruta del SRT desplazado. Cada pieza degradaba con elegancia por su cuenta, así
   * que el plugin transcribió un minuto entero, colocó el subtítulo en el sitio equivocado, lo
   * retiró y terminó diciendo «Ruta del puente NLE no encontrada», que no significa nada para
   * quien lo lee.
   *
   * Ahora se comprueba antes de gastar el render, y se dice qué hacer.
   */
  // Una aplicación de un contrato antes —la 4, sin traducción ni detener— es el caso realista hoy.
  const informe = await runHarness({ conPuente: true, contrato: 4 });

  assert.equal(informe.ventanas, 1, "el panel abre igual, para poder explicar qué falta");
  assert.doesNotMatch(informe.mensaje, /Ruta del puente|fetch failed|TypeError/u);
  assert.match(informe.mensaje, /anterior a este plugin/u);
  assert.match(informe.mensaje, /Actualiza la aplicación/u);
  assert.equal(informe.botonDesactivado, true, "transcribir acabaría colocando el subtítulo donde no va");
});

test("el banco no escribe en los datos reales del usuario", { skip: hayElectron ? false : "Electron no está descargado en esta máquina" }, async () => {
  // Esta prueba existe por un fallo cometido: la primera versión del banco escribía un
  // descubrimiento falso en `%APPDATA%\Sincro Studio`, el plugin instalado lo leía después y le
  // anunciaba al usuario un «cierre inesperado» que nunca había ocurrido. Un banco que ensucia el
  // equipo que prueba estropea justo aquello que venía a verificar.
  const antes = existsSync(realDiscoveryPath) ? await readFile(realDiscoveryPath, "utf8") : null;
  const informe = await runHarness({ conPuente: false });

  assert.doesNotMatch(informe.carpetaDeDatos, /Roaming$/u, "el plugin no puede resolver el APPDATA real");
  assert.match(informe.carpetaDeDatos, /sincro-resolve-/u, "tiene que caer en el temporal del banco");

  const despues = existsSync(realDiscoveryPath) ? await readFile(realDiscoveryPath, "utf8") : null;
  assert.equal(despues, antes, "el descubrimiento real del usuario tiene que quedar intacto");
});

test("con Sincro Studio cerrado el panel lo dice y no deja transcribir", { skip: hayElectron ? false : "Electron no está descargado en esta máquina" }, async () => {
  const informe = await runHarness({ conPuente: false });

  // El caso concreto: un descubrimiento que quedó de un cierre forzado. Antes daba
  // «TypeError: fetch failed», que no le dice al usuario qué hacer.
  assert.equal(informe.ventanas, 1, "el panel abre igual, para poder explicar qué falta");
  assert.doesNotMatch(informe.mensaje, /fetch failed|TypeError/u);
  assert.match(informe.mensaje, /Abre Sincro Studio/u);
  // Se exige la frase del descubrimiento obsoleto y no sólo «Abre Sincro Studio», porque los dos
  // caminos —el pid muerto y el puerto que no responde— acaban en el mismo aviso genérico y sin
  // esto la comprobación del pid no la defiende nada: quitarla dejaba la prueba en verde.
  assert.match(informe.mensaje, /cierre inesperado/u);
  assert.equal(informe.botonDesactivado, true, "un botón pulsable promete que algo va a pasar");
  assert.doesNotMatch(informe.textoDelPanel, /Kakao|Revolución del Cacao/u);
});

test("con marcas In/Out el panel anuncia el tramo y su duración, no «hasta el final»", { skip: hayElectron ? false : "Electron no está descargado en esta máquina" }, async () => {
  // El doble marca de 48 a 240 fotogramas a 25 fps: 193 fotogramas, 7,72 s -> «7 s» redondeado.
  // Importa que se anuncie ANTES de pulsar, porque un tramo marcado y «del cabezal al final» pueden
  // diferir en una hora de GPU y el panel no puede dejar que se confundan.
  const informe = await runHarness({ conPuente: true });

  assert.match(informe.textoDelPanel, /In→Out/u, "tiene que decir que usará el rango marcado");
  assert.doesNotMatch(informe.mensaje, /hasta el final/u);
  assert.match(informe.mensaje, /In→Out/u);
});
