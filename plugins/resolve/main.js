"use strict";

const { app, BrowserWindow, ipcMain, shell } = require("electron");
const { spawn } = require("child_process");
const { randomUUID } = require("crypto");
const { mkdir, readFile, readdir, stat } = require("fs/promises");
const path = require("path");
const { createPluginLog } = require("./shared/nle-log.cjs");

const log = createPluginLog("resolve-plugin");

// El módulo nativo se carga con red, y no por prudencia genérica: si `require` lanza —una versión de
// Resolve con otra ABI, el archivo ausente porque se copió el plugin a mano sin él— el proceso muere
// antes de que exista ninguna ventana, y el usuario ve que «no pasa nada» al pulsar el menú. Cargado
// así, el panel abre y explica qué falta.
let WorkflowIntegration = null;
let nativeModuleError = null;
try {
  WorkflowIntegration = require("./WorkflowIntegration.node");
  log.info("WorkflowIntegration.node cargado");
} catch (error) {
  nativeModuleError = error;
  log.error("WorkflowIntegration.node no se pudo cargar", error);
}

const {
  classifyTrackName,
  collectionEntries,
  describeCollection,
  dictionaryCandidates,
  markRange,
  recommendTrackSelection,
  sanitizeTimelineName,
  timecodeOffsetMs,
  timecodeToFrames
} = require("./shared/nle-core.cjs");

const PLUGIN_ID = "com.sincrostudio.resolve";
const DISCOVERY_PATH = path.join(app.getPath("appData"), "Sincro Studio", "nle-bridge.json");
let resolveObject = null;
let mainWindow = null;

function emitProgress(stage, fraction, detail) {
  mainWindow?.webContents.send("sincro:progress", { stage, fraction, detail });
}

async function getResolve() {
  if (resolveObject) return resolveObject;
  if (!WorkflowIntegration) {
    throw new Error(
      "Falta el componente de Resolve (WorkflowIntegration.node). Vuelve a ejecutar la instalación "
      + "del plugin desde Sincro Studio."
    );
  }
  const initialized = await WorkflowIntegration.Initialize(PLUGIN_ID);
  if (!initialized) throw new Error("Resolve no pudo inicializar Sincro Studio.");
  resolveObject = await WorkflowIntegration.GetResolve();
  if (!resolveObject) throw new Error("No se pudo conectar con DaVinci Resolve.");
  log.info("interfaz de Resolve inicializada");
  return resolveObject;
}

async function getProjectAndTimeline() {
  const resolve = await getResolve();
  const manager = await resolve.GetProjectManager();
  const project = manager && await manager.GetCurrentProject();
  const timeline = project && await project.GetCurrentTimeline();
  if (!project || !timeline) throw new Error("Abre un proyecto y una timeline antes de usar Sincro Studio.");
  return { resolve, manager, project, timeline };
}

/**
 * Qué tramo se va a transcribir y desde qué punto de la timeline empieza.
 *
 * **Manda el rango In/Out, y el cabezal es el respaldo.** Es lo que pide el montaje real: se marca
 * la parte que interesa y se transcribe eso, no desde ahí hasta el final. Sin marcas se conserva el
 * comportamiento anterior —del cabezal en adelante— porque es lo que ya usaban los trabajos hechos.
 *
 * `GetMarkInOut()` devuelve **números de fotograma relativos al inicio de la timeline**, mientras que
 * el cabezal llega como timecode absoluto. Los dos caminos acaban en lo mismo: `offsetFrames` desde
 * el primer fotograma, que es lo que entiende `SetRenderSettings` y también lo que hay que sumarle a
 * los tiempos del SRT para que caigan donde toca.
 */
async function getTimelinePlacement(timeline) {
  const startTimecode = await timeline.GetStartTimecode();
  const currentTimecode = await timeline.GetCurrentTimecode();
  const frameRate = Number.parseFloat(String(await timeline.GetSetting("timelineFrameRate")));
  if (typeof startTimecode !== "string" || typeof currentTimecode !== "string" || !Number.isFinite(frameRate) || frameRate <= 0) {
    throw new Error("Abre la página Edit y coloca el cabezal dentro de la timeline.");
  }

  let marks = null;
  try {
    marks = await timeline.GetMarkInOut();
  } catch (error) {
    log.error("GetMarkInOut no está disponible en esta versión de Resolve", error);
  }
  // Las marcas vienen agrupadas por tipo —{video:{in,out}, audio:{…}}—; para aislar pistas de
  // diálogo manda la de audio, y si sólo hay de vídeo se usa ésa antes que rendirse.
  const range = markRange(marks);

  try {
    const headOffsetFrames = timecodeToFrames(currentTimecode, frameRate) - timecodeToFrames(startTimecode, frameRate);
    const offsetFrames = range ? range.in : headOffsetFrames;
    const framesToMs = (frames) => Math.round(frames * 1_000 / frameRate);
    return {
      startTimecode,
      currentTimecode,
      frameRate,
      /** De dónde salió el tramo. La interfaz lo dice para que nadie transcriba media hora sin querer. */
      rangeSource: range ? "in-out" : "playhead",
      markIn: range ? range.in : null,
      markOut: range ? range.out : null,
      /** Duración del tramo, o null cuando va del cabezal al final y todavía no se sabe. */
      rangeDurationMs: range ? framesToMs(range.out - range.in + 1) : null,
      placementOffsetMs: framesToMs(offsetFrames)
    };
  } catch {
    throw new Error("Resolve no pudo convertir la posición actual del cabezal.");
  }
}

const BRIDGE_CLOSED_MESSAGE = "Abre Sincro Studio para conectar el motor de transcripción.";

/**
 * ¿Sigue vivo el proceso que escribió el archivo de descubrimiento?
 *
 * `kill(pid, 0)` no envía ninguna señal: sólo pregunta. Existe porque el archivo se borra en
 * `before-quit`, y un cierre forzado —un fallo, el administrador de tareas, un corte— lo deja
 * apuntando a un puerto muerto. Sin esta comprobación el plugin intentaba conectarse igual y el
 * usuario recibía «TypeError: fetch failed», que no le dice qué hacer.
 */
function processIsAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return true; // Archivo de una versión sin `pid`: se intenta.
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === "EPERM"; // Existe pero es de otro usuario: vivo.
  }
}

async function readBridgeDiscovery() {
  let discovery;
  try {
    discovery = JSON.parse(await readFile(DISCOVERY_PATH, "utf8"));
  } catch {
    throw new Error(BRIDGE_CLOSED_MESSAGE);
  }
  if (!/^http:\/\/127\.0\.0\.1:\d+$/u.test(discovery.endpoint) || typeof discovery.token !== "string") {
    throw new Error("La conexión local de Sincro Studio no es válida.");
  }
  if (!processIsAlive(discovery.pid)) {
    log.error("descubrimiento obsoleto: el proceso que lo escribió ya no existe");
    throw new Error(`${BRIDGE_CLOSED_MESSAGE} La conexión anterior quedó abierta tras un cierre inesperado.`);
  }
  return discovery;
}

async function bridgeRequest(route, options = {}) {
  const discovery = await readBridgeDiscovery();
  let response;
  try {
    response = await fetch(`${discovery.endpoint}${route}`, {
      ...options,
      headers: {
        Authorization: `Bearer ${discovery.token}`,
        "Content-Type": "application/json",
        ...(options.headers || {})
      }
    });
  } catch (error) {
    // `fetch` traduce cualquier fallo de red a un «TypeError: fetch failed» sin causa visible. Aquí
    // sólo hay un motivo posible y conviene decirlo: al otro lado no hay nadie escuchando.
    log.error(`el puente no respondió en ${route}`, error);
    throw new Error(BRIDGE_CLOSED_MESSAGE);
  }
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || `Sincro Studio respondió HTTP ${response.status}.`);
  return body;
}

/**
 * Dónde está Sincro Studio, para poder arrancarlo.
 *
 * Lo escribe el instalador del plugin en `engine.json`, porque el plugin vive en ProgramData y no
 * tiene forma de adivinar dónde quedó la aplicación. Si el archivo no está —una instalación hecha a
 * mano, o de una versión anterior— no se arranca nada y se pide abrirla, que es lo que ya pasaba.
 */
async function readEngineLauncher() {
  try {
    const config = JSON.parse(await readFile(path.join(__dirname, "engine.json"), "utf8"));
    return typeof config.launcher === "string" && config.launcher.length > 0 ? config.launcher : null;
  } catch {
    return null;
  }
}

/** ¿Hay ya un descubrimiento válido y vivo? Sin lanzar, para poder preguntarlo en un bucle. */
async function bridgeIsUp() {
  try {
    await readBridgeDiscovery();
    return true;
  } catch {
    return false;
  }
}

let engineStart = null;

/**
 * Arranca Sincro Studio si no está, y espera a que levante el puente.
 *
 * **Por qué el plugin lo hace y no el usuario:** abrir el panel dentro de Resolve y que lo primero
 * que diga sea «abre otra aplicación» convierte una función en un trámite. El motor es un detalle de
 * implementación de este producto, no algo que el montador tenga que saber que existe.
 *
 * Se lanza **desprendido** (`detached` + `unref`) a propósito: si colgara del proceso del plugin,
 * cerrar el panel mataría una transcripción de media hora en marcha. Y se guarda la promesa para que
 * dos llamadas seguidas —el panel al abrirse y el usuario pulsando actualizar— no abran dos.
 */
async function ensureEngine() {
  if (await bridgeIsUp()) return true;
  if (engineStart) return engineStart;

  const launcher = await readEngineLauncher();
  if (!launcher) return false;

  engineStart = (async () => {
    log.info(`arrancando el motor: ${launcher}`);
    try {
      spawn(launcher, [], { detached: true, stdio: "ignore", windowsHide: false }).unref();
    } catch (error) {
      log.error("no se pudo arrancar el motor", error);
      return false;
    }
    // Arrancar Electron y abrir el puerto lleva unos segundos. Se sondea en vez de esperar un tiempo
    // fijo: un equipo lento tardaría más que cualquier número que se elija aquí.
    for (let intento = 0; intento < 60; intento += 1) {
      await new Promise((wait) => setTimeout(wait, 1_000));
      if (await bridgeIsUp()) {
        log.info(`el motor respondió tras ${intento + 1} s`);
        return true;
      }
    }
    log.error("el motor no levantó el puente en 60 s");
    return false;
  })().finally(() => { engineStart = null; });

  return engineStart;
}

async function bridgeStatus() {
  // Se intenta arrancar antes de rendirse: es la diferencia entre «no funciona» y «espera un momento».
  if (!await bridgeIsUp()) {
    emitProgress("starting-engine", 0, "Arrancando el motor de transcripción…");
    await ensureEngine();
  }
  return bridgeRequest("/v1/status");
}

async function getContext() {
  const { project, timeline } = await getProjectAndTimeline();
  const placement = await getTimelinePlacement(timeline);
  const count = await timeline.GetTrackCount("audio");
  const tracks = [];
  for (let index = 1; index <= count; index += 1) {
    const items = await timeline.GetItemListInTrack("audio", index) || [];
    const name = await timeline.GetTrackName("audio", index) || `Audio ${index}`;
    tracks.push({
      index,
      name,
      subtype: await timeline.GetTrackSubType("audio", index) || "",
      enabled: Boolean(await timeline.GetIsTrackEnabled("audio", index)),
      locked: Boolean(await timeline.GetIsTrackLocked("audio", index)),
      itemCount: items.length,
      role: classifyTrackName(name)
    });
  }
  return {
    host: "DaVinci Resolve",
    projectName: await project.GetName(),
    timelineName: await timeline.GetName(),
    ...placement,
    tracks,
    recommendedTrackIndexes: recommendTrackSelection(tracks)
  };
}

async function findRenderedWav(directory, baseName) {
  const files = await readdir(directory);
  const candidates = [];
  for (const filename of files) {
    if (!/\.wav$/iu.test(filename)) continue;
    const filePath = path.join(directory, filename);
    const metadata = await stat(filePath);
    candidates.push({ filePath, metadata, preferred: filename.toLowerCase().startsWith(baseName.toLowerCase()) });
  }
  candidates.sort((left, right) => Number(right.preferred) - Number(left.preferred) || right.metadata.mtimeMs - left.metadata.mtimeMs);
  if (!candidates[0] || candidates[0].metadata.size < 44) throw new Error("Resolve no produjo un WAV utilizable.");
  return candidates[0].filePath;
}

/**
 * Deja a Resolve configurado para escupir un WAV, y lo comprueba releyendo.
 *
 * **El fallo que esto arregla, medido sobre Resolve Studio 20.2.1:** `GetRenderFormats()` sí ofrece
 * `Wave → wav`, pero `GetRenderCodecs("wav")` devuelve `{}`. No es un error: WAV es PCM sin
 * comprimir y no hay familia de códecs que elegir. El código anterior exigía un códec para dar el
 * formato por bueno, así que **descartaba el único formato que servía** y acababa diciendo que
 * Resolve no ofrecía WAV, con la lista de formatos delante enseñando que sí.
 *
 * De ahí que un formato sin códecs se intente igual, con la cadena vacía. Y de ahí, sobre todo, que
 * el resultado **se relea con `GetCurrentRenderFormatAndCodec`** en vez de creerle al valor de
 * retorno: un `true` optimista con el formato sin aplicar habría producido un MP4 donde se espera un
 * WAV, y eso no se descubre hasta que el render termina y no aparece el archivo.
 */
async function configureWaveRender(project) {
  const formats = await project.GetRenderFormats();
  log.info("formatos de render", { entradas: collectionEntries(formats) });
  const formatCandidates = dictionaryCandidates(formats, /wav|wave/iu);
  const attempts = [];

  for (const formatId of formatCandidates) {
    let codecs = null;
    try {
      codecs = await project.GetRenderCodecs(formatId);
    } catch (error) {
      log.error(`GetRenderCodecs(${formatId}) lanzó`, error);
    }
    const disponibles = collectionEntries(codecs);
    log.info(`códecs de ${formatId}`, { entradas: disponibles });

    // La cadena vacía va SIEMPRE al final: si Resolve declara códecs, se prefiere uno suyo; sólo
    // cuando no declara ninguno —el caso de WAV— se pide el formato a secas.
    const codecCandidates = [...dictionaryCandidates(codecs, /pcm|wave|linear/iu, true), ""];
    for (const codecId of codecCandidates) {
      attempts.push(`${formatId}/${codecId || "(sin códec)"}`);
      try {
        await project.SetCurrentRenderFormatAndCodec(formatId, codecId);
      } catch {
        continue; // Resolve rechaza el par; se prueba el siguiente.
      }
      // Se comprueba lo que quedó puesto, no lo que dijo que hizo.
      const actual = await project.GetCurrentRenderFormatAndCodec().catch(() => null);
      const puesto = String(actual?.format ?? "");
      if (/wav|wave/iu.test(puesto)) {
        log.info(`salida configurada: ${puesto}/${actual?.codec ?? ""}`);
        return { formatId: puesto, codecId: String(actual?.codec ?? "") };
      }
    }
  }

  // El mensaje enumera lo que Resolve SÍ ofreció. Un «no se pudo» a secas obliga a otra vuelta
  // entera para averiguar contra qué se intentó.
  const ofrecidos = collectionEntries(formats).map(([clave, valor]) => `${clave}=${valor}`).join(", ");
  throw new Error(
    `No se pudo configurar la salida WAV. ${attempts.length
      ? `Intentos: ${attempts.join(", ")}.`
      : "Resolve no ofreció ningún formato con «wav» en el nombre."} `
    + `Formatos disponibles: ${ofrecidos || "ninguno"}.`
  );
}

async function renderSelectedAudio(selectedTrackIndexes) {
  const { resolve, project, timeline } = await getProjectAndTimeline();
  const placement = await getTimelinePlacement(timeline);
  if (await project.IsRenderingInProgress()) throw new Error("Resolve ya está renderizando otro trabajo.");
  const trackCount = await timeline.GetTrackCount("audio");
  const selected = new Set(selectedTrackIndexes.map(Number));
  if (selected.size === 0 || [...selected].some((index) => !Number.isInteger(index) || index < 1 || index > trackCount)) {
    throw new Error("Selecciona al menos una pista de diálogo.");
  }

  const previousTrackStates = [];
  for (let index = 1; index <= trackCount; index += 1) {
    previousTrackStates.push(Boolean(await timeline.GetIsTrackEnabled("audio", index)));
  }
  const previousFormat = await project.GetCurrentRenderFormatAndCodec();
  const previousPage = await resolve.GetCurrentPage();
  const directory = path.join(app.getPath("temp"), "Sincro Studio", "Resolve", randomUUID());
  const baseName = sanitizeTimelineName(await timeline.GetName());
  await mkdir(directory, { recursive: true });
  let jobId = null;

  try {
    emitProgress("rendering", 0.03, "Aislando pistas de diálogo");
    for (let index = 1; index <= trackCount; index += 1) {
      const shouldEnable = selected.has(index);
      if (!await timeline.SetTrackEnable("audio", index, shouldEnable)) {
        throw new Error(`No se pudo aislar la pista A${index}.`);
      }
    }
    if (!await resolve.OpenPage("deliver")) {
      throw new Error("Resolve no pudo abrir la página Deliver para preparar el audio.");
    }
    const { codecId } = await configureWaveRender(project);
    // `SelectAllFrames` en cierto hace que Resolve **ignore MarkIn y MarkOut** —lo dice su propia
    // documentación—, así que con las marcas puestas tiene que ir en falso o se renderiza la
    // timeline entera y se transcribe media hora de más.
    const usaRango = placement.rangeSource === "in-out";
    const configured = await project.SetRenderSettings({
      TargetDir: directory,
      CustomName: baseName,
      SelectAllFrames: !usaRango,
      ...(usaRango ? { MarkIn: placement.markIn, MarkOut: placement.markOut } : {}),
      ExportVideo: false,
      ExportAudio: true,
      // Sólo se manda el códec cuando Resolve declaró uno: WAV no tiene familia de códecs y
      // mandarle la cadena vacía aquí hace que rechace la configuración entera.
      ...(codecId ? { AudioCodec: codecId } : {}),
      AudioBitDepth: 16,
      AudioSampleRate: 48000,
      ReplaceExistingFilesInPlace: false
    });
    log.info("ajustes de render", {
      rango: usaRango ? `${placement.markIn}-${placement.markOut}` : "cabezal al final",
      codec: codecId || "(ninguno)"
    });
    if (!configured) throw new Error("Resolve rechazó la configuración de audio.");
    jobId = await project.AddRenderJob();
    if (!jobId || !await project.StartRendering(jobId)) throw new Error("Resolve no pudo iniciar el render de audio.");

    while (await project.IsRenderingInProgress()) {
      const status = await project.GetRenderJobStatus(jobId) || {};
      const percentage = Number(status.CompletionPercentage || 0);
      emitProgress("rendering", 0.05 + 0.25 * Math.max(0, Math.min(1, percentage / 100)), `Preparando audio · ${Math.round(percentage)}%`);
      await new Promise((resolvePromise) => setTimeout(resolvePromise, 500));
    }
    const status = await project.GetRenderJobStatus(jobId) || {};
    if (!/complete/iu.test(String(status.JobStatus || ""))) {
      throw new Error(`El render de audio terminó con estado: ${status.JobStatus || "desconocido"}.`);
    }
    return {
      audioPath: await findRenderedWav(directory, baseName),
      currentTimecode: placement.currentTimecode,
      placementOffsetMs: placement.placementOffsetMs
    };
  } finally {
    if (jobId) {
      try { await project.DeleteRenderJob(jobId); } catch {}
    }
    for (let index = 1; index <= trackCount; index += 1) {
      try { await timeline.SetTrackEnable("audio", index, previousTrackStates[index - 1]); } catch {}
    }
    if (previousFormat?.format && previousFormat?.codec) {
      try { await project.SetCurrentRenderFormatAndCodec(previousFormat.format, previousFormat.codec); } catch {}
    }
    if (previousPage && String(previousPage).toLowerCase() !== "deliver") {
      try { await resolve.OpenPage(previousPage); } catch {}
    }
  }
}

/**
 * Deja el SRT lo más cerca posible de la pista de subtítulos.
 *
 * **Lo que la API no permite, y conviene que quede escrito para que nadie lo busque otra vez:** no
 * hay forma de crear los cues de una pista de subtítulos desde un script. Se revisaron las tres
 * vías del SDK de Resolve 20.2 —`ImportIntoTimeline` sólo acepta AAF, `ImportMedia` deja el archivo
 * en el Media Pool, y `AppendToTimeline` admite `mediaType` de vídeo o audio pero no de subtítulo—.
 * `CreateSubtitlesFromAudio` existe, pero transcribe con el motor de Resolve: no importa el nuestro.
 *
 * Automatizar el arrastre con el ratón está prohibido por el invariante 12, y con razón: se rompe en
 * cuanto cambia el tema, la resolución o el idioma de la interfaz.
 *
 * Así que se hace lo único honesto: importar al Media Pool y **crear la pista de subtítulos si no
 * hay ninguna**, para que el único paso manual que queda sea un arrastre a una pista que ya existe y
 * está a la vista, en vez de dos pasos y una búsqueda.
 */
async function importSrt(srtPath) {
  const { project, timeline } = await getProjectAndTimeline();
  const mediaPool = await project.GetMediaPool();
  const imported = mediaPool && await mediaPool.ImportMedia([srtPath]);

  let subtitleTrackReady = false;
  try {
    const existing = Number(await timeline.GetTrackCount("subtitle")) || 0;
    subtitleTrackReady = existing > 0 || Boolean(await timeline.AddTrack("subtitle"));
    log.info(`pista de subtítulos: ${existing > 0 ? "ya existía" : subtitleTrackReady ? "creada" : "no se pudo crear"}`);
  } catch (error) {
    log.error("no se pudo preparar la pista de subtítulos", error);
  }

  return { imported: Boolean(imported && imported.length > 0), subtitleTrackReady };
}

async function transcribe(_event, request) {
  // Se asegura el motor ANTES de renderizar: aislar pistas, abrir Deliver y renderizar puede tardar
  // minutos, y descubrir al final que no hay a quién mandarle el audio desperdicia todo eso.
  if (!await bridgeIsUp()) {
    emitProgress("starting-engine", 0.01, "Arrancando el motor de transcripción…");
    if (!await ensureEngine()) throw new Error(BRIDGE_CLOSED_MESSAGE);
  }
  const rendered = await renderSelectedAudio(request.trackIndexes || []);
  emitProgress("transcribing", 0.32, "Enviando audio al motor local");
  const started = await bridgeRequest("/v1/jobs", {
    method: "POST",
    body: JSON.stringify({
      host: "davinci-resolve",
      audioPath: rendered.audioPath,
      timelineName: request.timelineName,
      provider: request.provider,
      locale: request.locale,
      placementOffsetMs: rendered.placementOffsetMs
    })
  });
  while (true) {
    const snapshot = await bridgeRequest(`/v1/jobs/${started.id}`);
    if (snapshot.state === "error") throw new Error(snapshot.error || "La transcripción falló.");
    if (snapshot.state === "complete") {
      const { imported, subtitleTrackReady } = await importSrt(snapshot.result.srtPath);
      emitProgress("complete", 1, imported ? "SRT en el Media Pool" : "SRT listo para importar");
      return {
        ...snapshot.result,
        imported,
        subtitleTrackReady,
        rangeSource: rendered.rangeSource,
        placementTimecode: rendered.currentTimecode
      };
    }
    const progress = snapshot.progress;
    emitProgress(
      progress?.stage || "transcribing",
      0.32 + 0.66 * Number(progress?.fraction || 0),
      progress?.detail || "Transcribiendo"
    );
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 700));
  }
}

function registerIpc() {
  // Todo manejador pasa por `log.guard`: una excepción en el proceso principal llegaba al panel como
  // un mensaje suelto que desaparecía al pulsar cualquier otra cosa, y no quedaba rastro de ella.
  ipcMain.handle("resolve:get-context", log.guard("get-context", getContext));
  ipcMain.handle("sincro:bridge-status", log.guard("bridge-status", bridgeStatus));
  ipcMain.handle("sincro:transcribe", log.guard("transcribe", transcribe));
  ipcMain.handle("sincro:open-output", log.guard("open-output", async (_event, outputPath) => {
    shell.showItemInFolder(outputPath);
  }));
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 390,
    height: 610,
    minWidth: 340,
    minHeight: 520,
    useContentSize: true,
    backgroundColor: "#111411",
    title: "Sincro Studio",
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });
  mainWindow.setMenu(null);

  // Que el panel diga lo que le pasa aunque el fallo sea del propio panel.
  mainWindow.webContents.on("preload-error", (_event, preloadPath, error) => {
    log.error(`el preload falló: ${preloadPath}`, error);
  });
  mainWindow.webContents.on("render-process-gone", (_event, details) => {
    log.error("el proceso del panel se cayó", details);
  });
  mainWindow.webContents.on("did-fail-load", (_event, code, description) => {
    log.error(`el panel no cargó (${code})`, description);
  });

  // `loadFile` resuelve la ruta relativa contra la carpeta de la aplicación, y quien decide cuál es
  // esa carpeta es Resolve. Se pasa absoluta para no depender de eso.
  void mainWindow.loadFile(path.join(__dirname, "index.html")).catch((error) => {
    log.error("no se pudo cargar el panel", error);
  });
  log.info("ventana creada");
}

app.whenReady().then(() => {
  log.info("plugin iniciado", {
    electron: process.versions.electron,
    node: process.versions.node,
    abi: process.versions.modules,
    nativo: WorkflowIntegration ? "cargado" : `no disponible: ${nativeModuleError?.message ?? "desconocido"}`
  });
  registerIpc();
  createWindow();
});

// Sin esto, cualquier excepción fuera de un manejador mataba el plugin sin dejar rastro: para el
// usuario, el panel simplemente desaparecía.
process.on("uncaughtException", (error) => log.error("excepción no capturada", error));
process.on("unhandledRejection", (error) => log.error("promesa rechazada sin manejar", error));

app.on("window-all-closed", () => app.quit());
app.on("before-quit", () => {
  log.info("plugin cerrándose");
  try { WorkflowIntegration?.CleanUp(); } catch { /* Resolve ya puede haberse ido. */ }
});
