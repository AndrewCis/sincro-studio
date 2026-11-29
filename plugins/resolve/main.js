"use strict";

const { app, BrowserWindow, ipcMain, screen, shell } = require("electron");
const { spawn } = require("child_process");
const { randomUUID } = require("crypto");
const { mkdir, open, readFile, readdir, stat, writeFile } = require("fs/promises");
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
  audioPresetCandidates,
  chooseRenderedAudio,
  classifyTrackName,
  climbRenderLadder,
  collectionEntries,
  describeCollection,
  describeValue,
  dictionaryCandidates,
  formatLadderReport,
  framesToMs,
  interpretTargetFrame,
  losslessContainerCandidates,
  markRange,
  presetNames,
  recommendTrackSelection,
  renderOutputVerdict,
  sanitizeTimelineName,
  timecodeToFrames
} = require("./shared/nle-core.cjs");
const { createSubtitlePlacer } = require("./shared/nle-placement.cjs");

// El motor de colocación se ata al registro del plugin una sola vez, al cargar.
const colocador = createSubtitlePlacer(log);

const PLUGIN_ID = "com.sincrostudio.resolve";
const DISCOVERY_PATH = path.join(app.getPath("appData"), "Sincro Studio", "nle-bridge.json");
let resolveObject = null;
let mainWindow = null;

/**
 * El avance que ve el panel. `extra` lleva lo que mide la aplicación (D-100) —bloque, tiempo
 * restante y velocidad, memoria del motor— **sólo cuando lo trae**: un campo ausente no se rellena
 * aquí con un cero, porque el panel lo leería como un dato.
 */
function emitProgress(stage, fraction, detail, extra = {}) {
  mainWindow?.webContents.send("sincro:progress", { stage, fraction, detail, ...extra });
}

/** Lo que el panel puede enseñar de un avance del motor, copiado tal cual y sólo si viene. */
function medidasDelMotor(progress) {
  const extra = {};
  if (progress?.block && Number.isInteger(progress.block.count) && progress.block.count > 0) extra.block = progress.block;
  if (progress?.estimate && Number.isFinite(progress.estimate.remainingMs)) extra.estimate = progress.estimate;
  if (progress?.memory && Number.isFinite(progress.memory.usedMiB)) extra.memory = progress.memory;
  return extra;
}

/** El trabajo del puente que está corriendo ahora, para poder detenerlo desde el panel. */
let trabajoEnCurso = null;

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
  // **`GetResolvePromise` y no `GetResolve`**, y esto decide si los topes de tiempo sirven de algo.
  //
  // El README de Workflow Integrations las distingue: la variante de promesas devuelve un objeto
  // cuyas llamadas **todas** devuelven promesas. `GetResolve()` devuelve la variante bloqueante, y
  // ahí `await` no espera nada: la llamada retiene el hilo hasta que Resolve conteste. Con eso, el
  // `Promise.race` que envuelve cada peldaño de la escalera **no puede dispararse jamás** —el
  // temporizador ni siquiera corre mientras el hilo está bloqueado—, así que el tope existía sobre
  // el papel y no en los hechos. Es lo que explica que una llamada se comiera 10,5 segundos sin que
  // nada la interrumpiera.
  //
  // Se cae a la variante vieja si no existe, porque una versión anterior de Resolve no la trae y es
  // preferible funcionar sin tope que no funcionar.
  resolveObject = typeof WorkflowIntegration.GetResolvePromise === "function"
    ? await WorkflowIntegration.GetResolvePromise()
    : await WorkflowIntegration.GetResolve();
  log.info(`interfaz obtenida con ${typeof WorkflowIntegration.GetResolvePromise === "function" ? "GetResolvePromise" : "GetResolve (sin promesas: los topes de tiempo no podrán interrumpir)"}`);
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

  // Los dos extremos de la numeración de fotogramas de la timeline. Hacen falta para saber en qué
  // fotograma de `GetStart()` tiene que caer el subtítulo: una timeline que empieza en 01:00:00:00
  // no numera desde cero. Se leen con red porque su ausencia no puede tumbar una transcripción.
  const startFrameCrudo = await Promise.resolve(timeline.GetStartFrame?.()).catch(() => undefined);
  const endFrameCrudo = await Promise.resolve(timeline.GetEndFrame?.()).catch(() => undefined);
  const startFrame = Number.isFinite(Number(startFrameCrudo)) ? Number(startFrameCrudo) : 0;
  const endFrame = Number.isFinite(Number(endFrameCrudo)) ? Number(endFrameCrudo) : 0;

  try {
    const headOffsetFrames = timecodeToFrames(currentTimecode, frameRate) - timecodeToFrames(startTimecode, frameRate);
    const offsetFrames = range ? range.in : headOffsetFrames;
    const objetivo = interpretTargetFrame({ startFrame, endFrame, offsetFrames });
    return {
      startTimecode,
      currentTimecode,
      frameRate,
      startFrame,
      endFrame,
      /**
       * Qué devolvieron de verdad `GetStartFrame()`/`GetEndFrame()`, sin normalizar.
       *
       * Medido: el registro anterior anotó `primerFotograma: 0` y eso podía significar dos cosas
       * distintas —que la timeline empieza en cero o que la llamada devolvió `undefined` y
       * `Number(undefined) || 0` lo convirtió en cero—. Un dato que no distingue esas dos cosas no
       * sirve para decidir nada.
       */
      startFrameCrudo: describeValue(startFrameCrudo),
      endFrameCrudo: describeValue(endFrameCrudo),
      /** De dónde salió el tramo. La interfaz lo dice para que nadie transcriba media hora sin querer. */
      rangeSource: range ? "in-out" : "playhead",
      markIn: range ? range.in : null,
      markOut: range ? range.out : null,
      offsetFrames,
      /** El fotograma de `GetStart()` donde tiene que empezar el tramo colocado. */
      targetFrame: objetivo.objetivo,
      targetFrameInterpretacion: objetivo.interpretacion,
      targetFrameAlternativa: objetivo.alternativa,
      targetFrameAmbiguo: objetivo.ambiguo,
      /** Duración del tramo, o null cuando va del cabezal al final y todavía no se sabe. */
      rangeDurationMs: range ? framesToMs(range.out - range.in + 1, frameRate) : null,
      rangeDurationFrames: range ? range.out - range.in + 1 : null,
      // Con la tasa EXACTA: a 23,976 declarados y 24000/1001 reales, un In a 3 h 18 min se iba casi
      // seis fotogramas tarde. Ver `exactFrameRate` en nle-core.
      placementOffsetMs: framesToMs(offsetFrames, frameRate)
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
  const ruta = path.join(__dirname, "engine.json");
  let crudo;
  try {
    crudo = await readFile(ruta, "utf8");
  } catch (error) {
    log.error("no hay engine.json: el motor no se puede arrancar solo", error);
    return null;
  }
  try {
    /**
     * **Se quita el BOM antes de parsear, y esto no es cosmética: era el fallo entero.**
     *
     * `Set-Content -Encoding utf8` de Windows PowerShell escribe UTF-8 **con BOM**, y `JSON.parse`
     * lanza con esos tres bytes delante («Unexpected token »). El `catch` de la versión anterior
     * devolvía `null` en silencio, así que `ensureEngine` se rendía sin decir nada: en todo el
     * registro del usuario no existe ni una línea «arrancando el motor». El autoarranque no falló
     * nunca — **nunca llegó a intentarse**, durante días.
     *
     * El instalador ya no pone BOM, pero esto se queda: un engine.json escrito a mano con el Bloc
     * de notas también lo lleva, y el arreglo cuesta una llamada.
     */
    // El escape y no el carácter: un BOM literal aquí sería invisible en el editor, y el siguiente
    // que lea esta línea no podría saber qué se está quitando.
    const config = JSON.parse(crudo.replace(/^\ufeff/u, ""));
    const launcher = typeof config.launcher === "string" && config.launcher.length > 0 ? config.launcher : null;
    if (!launcher) log.error("engine.json no trae la ruta del lanzador", { claves: Object.keys(config).join(", ") });
    return launcher;
  } catch (error) {
    // Se registra el error Y una muestra corta del archivo: sin ella, «JSON no válido» no dice si
    // el problema es un BOM, un archivo a medio escribir o una ruta con comillas mal escapadas.
    log.error(`engine.json no se pudo interpretar (empieza por: ${JSON.stringify(crudo.slice(0, 12))})`, error);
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
      /**
       * Se arranca en **modo motor**: sin ventana de la aplicación, sólo el puente y la bandeja.
       *
       * Antes abría la aplicación completa encima del montaje del usuario, que tenía que apartarla
       * cada vez. Y `windowsHide` pasa a `true`: aunque el lanzador esté compilado como aplicación
       * de interfaz, un destello de consola al arrancar es justo lo que el usuario pidió evitar.
       */
      spawn(launcher, ["--nle-engine"], { detached: true, stdio: "ignore", windowsHide: true }).unref();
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

/**
 * Qué versión del puente necesita este plugin. Ver `NLE_BRIDGE_CONTRACT` en `nle-bridge.ts`.
 *
 * Con el 1, todo «funcionaba»: la aplicación contestaba, transcribía y devolvía un SRT. Lo que no
 * mandaba eran el SRT relativo y el milisegundaje del primer cue, y sin eso el subtítulo se coloca
 * en un sitio que no es. Un desajuste que produce un resultado incorrecto tiene que detenerse aquí,
 * antes de gastarle al usuario el render y la transcripción, y no degradar en silencio.
 */
const CONTRATO_NECESARIO = 5;

function comprobarContrato(status) {
  const contrato = Number(status?.contract) || 0;
  if (contrato >= CONTRATO_NECESARIO) return status;
  log.error("el puente es anterior a lo que necesita el plugin", { contrato, necesario: CONTRATO_NECESARIO });
  throw new Error(
    "La copia de Sincro Studio que se abrió es anterior a este plugin y le faltan las piezas que hacen "
    + "falta para colocar el subtítulo en su sitio, así que no se empieza. Actualiza la aplicación "
    + "—`pnpm build` si la ejecutas desde el repositorio—, ciérrala y vuelve a abrir el panel."
  );
}

async function bridgeStatus() {
  // Se intenta arrancar antes de rendirse: es la diferencia entre «no funciona» y «espera un momento».
  if (!await bridgeIsUp()) {
    emitProgress("starting-engine", 0, "Arrancando el motor de transcripción…");
    await ensureEngine();
  }
  return comprobarContrato(await bridgeRequest("/v1/status"));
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

/**
 * El archivo de audio que dejó Resolve, o un error que dice exactamente qué había en la carpeta.
 *
 * Ya no exige `.wav`. La razón está comprobada leyendo el resto del programa: `validateJobRequest`
 * (apps/desktop/src/nle-bridge.ts) sólo mira que la ruta sea absoluta y que el archivo pese más de
 * 44 bytes, y `buildPrepareAudioArgs` (packages/media-core/src/index.ts) **siempre** reextrae con
 * `-map 0:a:N -vn -sn -dn -ac 1 -ar 16000 -c:a pcm_s16le`. Al motor le da igual la caja mientras
 * FFmpeg la lea; el que exigía WAV era este filtro y nada más. Lo que sí se sigue exigiendo es que
 * no venga comprimido con pérdida, que es el invariante 2.
 */
async function findRenderedAudio(directory, baseName) {
  const files = await readdir(directory);
  const entries = [];
  for (const filename of files) {
    const metadata = await stat(path.join(directory, filename)).catch(() => null);
    if (!metadata?.isFile()) continue;
    entries.push({ filename, size: metadata.size, mtimeMs: metadata.mtimeMs });
  }
  const eleccion = chooseRenderedAudio(entries, baseName);
  const inventario = entries.map((entrada) => `${entrada.filename} (${entrada.size} B)`).join(", ") || "nada";
  log.info("archivos que dejó Resolve", { inventario, elegido: eleccion.chosen?.filename ?? null });

  if (!eleccion.chosen) {
    if (eleccion.lossy.length > 0) {
      throw new Error(
        `Resolve escribió ${eleccion.lossy.map((entrada) => entrada.filename).join(", ")}, que está comprimido `
        + "con pérdida. Transcribir eso metería una generación con pérdida en el camino del subtítulo, así que "
        + "se prefiere fallar. Revisa el formato de la página Deliver."
      );
    }
    throw new Error(`Resolve no dejó ningún archivo de audio utilizable. En la carpeta había: ${inventario}.`);
  }
  if (eleccion.extras.length > 0) {
    // Callar esto era el fallo silencioso más caro posible: un SRT completo en apariencia, hecho con
    // el audio de un solo corte de la timeline.
    throw new Error(
      `Resolve dividió la salida en ${eleccion.extras.length + 1} archivos `
      + `(${[eleccion.chosen, ...eleccion.extras].map((entrada) => entrada.filename).join(", ")}). `
      + "Eso pasa cuando el modo de render quedó en «Individual clips»: transcribir sólo el primero daría un "
      + "subtítulo incompleto sin avisar."
    );
  }
  return path.join(directory, eleccion.chosen.filename);
}

/* ------------------------------------------------------------------------------------------------
 * Dejar Resolve configurado para escupir audio sin pérdida.
 *
 * **El fallo, medido sobre Resolve Studio 20.2.1 en este equipo.** `GetRenderFormats()` sí ofrece
 * `Wave → wav`, pero `GetRenderCodecs("wav")` devuelve `{}` y
 * `SetCurrentRenderFormatAndCodec("wav", "")` **no lanza y no aplica**: al releer con
 * `GetCurrentRenderFormatAndCodec()` el formato seguía sin ser WAV. Lo mismo con `"Wave"`. Entre las
 * dos llamadas pasaron 10,5 segundos, y eso sigue sin explicación (ver el comentario de
 * `callResolve`).
 *
 * **Por qué esto es una escalera y no un arreglo.** Nadie puede probar contra Resolve salvo el
 * usuario, abriendo el plugin desde el menú y pulsando el botón; cada vuelta le cuesta una sesión
 * entera. Así que en lugar de apostar por la hipótesis más probable, se intentan todas en una sola
 * pulsación, de la mejor respaldada a la más desesperada, **releyendo el estado después de cada
 * una** y anotando la fila correspondiente. Gane o pierda, el registro y el mensaje de error salen
 * con la tabla completa y la próxima decisión se toma con datos y no con conjeturas.
 * ---------------------------------------------------------------------------------------------- */

/** Tope por llamada. Con una llamada que tardó 10,5 s, el doble es holgado y sigue siendo finito. */
const RESOLVE_CALL_TIMEOUT_MS = 20_000;
/** Tope de la escalera entera, para que el panel no se quede en silencio varios minutos. */
const RENDER_LADDER_BUDGET_MS = 120_000;
/** Cuántos presets con pinta de audio se llegan a probar. Más allá del segundo ya son adivinanzas. */
const MAXIMUM_AUDIO_PRESETS = 2;

function elapsedMs(start) {
  return Math.round(Number(process.hrtime.bigint() - start) / 1e5) / 10;
}

/**
 * Una llamada a Resolve, cronometrada y con tope de espera.
 *
 * Se mide con `process.hrtime.bigint()` y no con `Date.now()` porque lo que interesa es la duración
 * y no la hora: un ajuste del reloj del sistema en mitad de un render falsearía la resta.
 *
 * **Lo que este tope hace y lo que NO hace, dicho claro:** `Promise.race` deja de esperar, pero no
 * cancela nada. Si la llamada nativa está de verdad bloqueada dentro de Resolve, sigue viva y puede
 * resolverse después; lo único que se gana es que el panel no se quede colgado sin decir nada. Para
 * que el bloqueo termine también del lado de Resolve está `WorkflowIntegration.SetAPITimeout`, que
 * su documentación describe con «By default, apis dont timeout» y que se activa sólo mientras dura
 * la escalera.
 */
async function callResolve(label, action, limitMs = RESOLVE_CALL_TIMEOUT_MS) {
  const start = process.hrtime.bigint();
  let timer = null;
  try {
    const value = await Promise.race([
      (async () => action())(),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(`no respondió en ${Math.round(limitMs / 1_000)} s`)), limitMs);
      })
    ]);
    return { label, ok: true, value, error: null, ms: elapsedMs(start) };
  } catch (error) {
    return { label, ok: false, value: undefined, error, ms: elapsedMs(start) };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function errorText(error) {
  return String(error?.message ?? error ?? "error sin mensaje");
}

/**
 * Todo lo que Resolve sabe decir de su estado de render, antes de tocar nada.
 *
 * Son lecturas: no cambian nada y valen para la próxima vuelta aunque la escalera entera falle.
 * Entre ellas va `GetRenderPresets()`, que la documentación marca como obsoleta pero que devuelve un
 * diccionario en vez de una lista y puede traer el literal exacto que `LoadRenderPreset` espera —el
 * dato que hoy no se registra y que decide si el primer peldaño puede existir siquiera—.
 */
async function surveyRenderState(project) {
  const lecturas = [
    ["formatos", "GetRenderFormats()", () => project.GetRenderFormats()],
    ["presetList", "GetRenderPresetList()", () => project.GetRenderPresetList()],
    ["presetDict", "GetRenderPresets()", () => project.GetRenderPresets()],
    ["quickExport", "GetQuickExportRenderPresets()", () => project.GetQuickExportRenderPresets()],
    ["modo", "GetCurrentRenderMode()", () => project.GetCurrentRenderMode()],
    ["actual", "GetCurrentRenderFormatAndCodec()", () => project.GetCurrentRenderFormatAndCodec()]
  ];
  const survey = {};
  for (const [indice, [clave, etiqueta, accion]] of lecturas.entries()) {
    // Se avisa ANTES de cada lectura, no después: con seis llamadas que pueden bloquearse, el panel
    // pasaba hasta dos minutos mudo tras «Aislando pistas de diálogo» y era indistinguible de uno
    // colgado. Decir qué se está preguntando cuesta una línea y cambia por completo lo que se ve.
    emitProgress("rendering", 0.03 + 0.002 * indice, `Consultando a Resolve · ${etiqueta}`);
    const lectura = await callResolve(etiqueta, accion);
    survey[clave] = lectura;
    const entradas = collectionEntries(lectura.value);
    log.info(`sonda ${etiqueta}`, {
      ms: lectura.ms,
      forma: describeCollection(lectura.value),
      // El valor crudo sólo cuando no es una colección recorrible: si no, se duplicaría entero y el
      // registro se rotaría solo, tirando justo la información que se vino a buscar.
      valor: entradas.length > 0 ? undefined : describeValue(lectura.value),
      entradas,
      error: lectura.ok ? undefined : errorText(lectura.error)
    });
  }
  return survey;
}

async function applyFormatAndCodec(project, formatId, codecId) {
  return project.SetCurrentRenderFormatAndCodec(formatId, codecId);
}

/**
 * Los peldaños, en orden, con el origen de cada idea anotado para que nadie confunda un hallazgo con
 * una corazonada.
 *
 * - `ejemplo-real`: sale de código o de datos que existen y funcionan (ejemplos oficiales de
 *   Blackmagic, o los propios trabajos de render que Resolve escribió en este equipo).
 * - `documentado`: está en el README del SDK instalado en la máquina.
 * - `conjetura`: es razonable y nadie la ha visto funcionar. Va marcada así también en el registro.
 */
function buildRenderLadder(project, { formats, presets }) {
  const escalera = [];
  const waveIds = dictionaryCandidates(formats, /wav|wave/iu);

  for (const nombre of presets.slice(0, MAXIMUM_AUDIO_PRESETS)) {
    escalera.push({
      // Es el camino que usan los dos proyectos vivos que hacen justo esto —renderizar el audio de
      // una timeline de Resolve para transcribirlo—: AutoSubs y StoryToolkitAI cargan el preset de
      // sólo audio y NO llaman a SetCurrentRenderFormatAndCodec. Coincide con el ejemplo oficial
      // RenderTimelineWithFCPXML.js, que también carga un preset y no toca el formato.
      llamada: `LoadRenderPreset(${JSON.stringify(nombre)})`,
      origen: "escrito-por-resolve",
      // Se queda en cierto para que este peldaño NO se conforme con un contenedor sin pérdida: un
      // preset de audio que deja puesto un códec de vídeo no hizo lo que se le pidió, y aceptarlo
      // era justo lo que llevaba a elegir `mov/ProRes422` y a que después fallaran los ajustes.
      exigeWave: true,
      // Lo que sí abre es la vía «sólo audio»: cargó y no dejó códec puesto. Un render de sólo audio
      // no tiene formato de vídeo que declarar. Ver `climbRenderLadder`.
      presetDeAudio: true,
      audioCodec: null,
      audioCodecObligatorio: false,
      extraSettings: {},
      ejecutar: () => project.LoadRenderPreset(nombre)
    });
  }

  for (const [posicion, formatId] of waveIds.entries()) {
    // «lpcm» no es un identificador inventado: es el que Resolve escribe en sus propios registros de
    // render. En este equipo hay 1822 trabajos guardados bajo ...\Batch Renders\*.xml y 85 son WAV;
    // los 85, sin una sola excepción, llevan <RecordFormatType>wav</RecordFormatType> con
    // <RecordFormatSubType>lpcm</RecordFormatSubType> y aud_codec=lpcm. Verificado leyéndolos.
    escalera.push({
      llamada: `SetCurrentRenderFormatAndCodec(${JSON.stringify(formatId)}, "lpcm")`,
      origen: posicion === 0 ? "escrito-por-resolve" : "conjetura",
      exigeWave: true,
      audioCodec: "lpcm",
      audioCodecObligatorio: false,
      extraSettings: {},
      ejecutar: () => applyFormatAndCodec(project, formatId, "lpcm")
    });
  }

  const primerWave = waveIds[0];
  if (primerWave) {
    escalera.push({
      // CONJETURA, y se marca como tal: en la interfaz de Deliver el desplegable «Wave» vive en la
      // pestaña Audio, que sólo tiene sentido con «Export Video» apagado. Quizá por eso el formato
      // no se aplicaba. Invierte el orden del ejemplo oficial, así que va después de lo respaldado.
      // El resondeo de códecs cuesta una llamada y, salga lo que salga, responde de una vez si la
      // lista vacía de GetRenderCodecs("wav") dependía del vídeo.
      llamada: `SetRenderSettings({ExportVideo:false}) → GetRenderCodecs(${JSON.stringify(primerWave)}) → SetCurrentRenderFormatAndCodec`,
      origen: "conjetura",
      exigeWave: true,
      audioCodec: "lpcm",
      audioCodecObligatorio: false,
      extraSettings: {},
      async ejecutar() {
        const apagado = await project.SetRenderSettings({ ExportVideo: false, ExportAudio: true });
        const codecs = await project.GetRenderCodecs(primerWave);
        const entradas = collectionEntries(codecs);
        log.info(`códecs de ${primerWave} con el vídeo ya apagado`, {
          apagado: describeValue(apagado),
          forma: describeCollection(codecs),
          entradas
        });
        const codecId = entradas[0]?.[1] ?? "lpcm";
        const aplicado = await applyFormatAndCodec(project, primerWave, codecId);
        return `ExportVideo:false=${describeValue(apagado)}, códecs=${entradas.length}, `
          + `Set(${primerWave},${codecId})=${describeValue(aplicado)}`;
      }
    });

    escalera.push({
      // CONJETURA. «Linear PCM» es la etiqueta que el binario de Resolve tiene en el bloque de
      // códecs de audio del render (junto a «aac»), leída en Resolve.exe de este equipo. Nadie ha
      // visto que SetCurrentRenderFormatAndCodec la acepte.
      llamada: `SetCurrentRenderFormatAndCodec(${JSON.stringify(primerWave)}, "Linear PCM")`,
      origen: "conjetura",
      exigeWave: true,
      audioCodec: "lpcm",
      audioCodecObligatorio: false,
      extraSettings: {},
      ejecutar: () => applyFormatAndCodec(project, primerWave, "Linear PCM")
    });
  }

  const contenedores = losslessContainerCandidates(formats);
  if (contenedores.length > 0) {
    escalera.push({
      /**
       * ÚLTIMO PELDAÑO, y el único que renuncia al WAV. **Qué se pierde al usarlo:** el archivo que
       * entrega Resolve no es un `.wav` sino un contenedor de vídeo sin vídeo (normalmente `.mov`)
       * con el audio en Linear PCM dentro.
       *
       * **Qué NO se pierde:** ni una muestra. PCM en una caja distinta es la misma PCM, y el motor
       * reextrae igual con FFmpeg a 16 kHz mono. Por eso este peldaño es honesto y no un apaño: da
       * un audio utilizable en vez de un error, sin mentir sobre lo que hizo —el aviso viaja hasta
       * el panel y queda en el registro—.
       *
       * MP4 queda fuera a propósito: en Resolve significa AAC, y eso sí rompería el invariante 2.
       */
      llamada: `SetCurrentRenderFormatAndCodec(<contenedor sin pérdida de ${contenedores.slice(0, 3).join("/")}>) con AudioCodec "lpcm"`,
      origen: "conjetura",
      exigeWave: false,
      audioCodec: "lpcm",
      // Obligatorio aquí: un MOV admite AAC, así que si Resolve no acepta el códec de audio hay que
      // fallar en vez de arriesgarse a transcribir una mezcla comprimida.
      audioCodecObligatorio: true,
      // Red de seguridad por si «ExportVideo:false» no se respetara en un contenedor de vídeo: que
      // el vídeo inútil sea diminuto en vez de un master. Son claves documentadas del README.
      extraSettings: { FormatWidth: 256, FormatHeight: 144 },
      async ejecutar() {
        const probados = [];
        for (const formatId of contenedores.slice(0, 3)) {
          const codecs = await project.GetRenderCodecs(formatId);
          const entradas = collectionEntries(codecs);
          log.info(`códecs de ${formatId}`, { forma: describeCollection(codecs), entradas });
          if (entradas.length === 0) {
            probados.push(`${formatId}=sin códecs`);
            continue;
          }
          // El códec de vídeo da igual —el vídeo va apagado— pero el parámetro hay que rellenarlo.
          const codecId = entradas[0][1];
          await project.SetRenderSettings({ ExportVideo: false, ExportAudio: true });
          const aplicado = await applyFormatAndCodec(project, formatId, codecId);
          // Se relee aquí dentro, y no sólo fuera, para poder pasar al siguiente contenedor cuando
          // éste no cuaje. Fiarse del booleano sería repetir el error que trajo hasta aquí.
          const actual = await project.GetCurrentRenderFormatAndCodec();
          const veredicto = renderOutputVerdict(actual?.format);
          probados.push(`Set(${formatId},${codecId})=${describeValue(aplicado)} → ${describeValue(actual?.format)}`);
          if (veredicto.kind === "wave" || veredicto.kind === "sin-perdida") break;
        }
        return probados.join(", ") || "ningún contenedor ofrecido";
      }
    });
  }

  return escalera;
}

/**
 * Sube la escalera y devuelve el primer peldaño que **de verdad** dejó puesto algo utilizable.
 *
 * No se cree el booleano de retorno de ninguna llamada: ya se midió que `SetCurrentRenderFormatAndCodec`
 * puede no lanzar y no aplicar. La única fuente de verdad es `GetCurrentRenderFormatAndCodec()`
 * después de cada intento.
 */
async function configureAudioRender(project) {
  const survey = await surveyRenderState(project);
  const formats = survey.formatos.value;
  const presets = [
    ...audioPresetCandidates(survey.presetList.value),
    ...audioPresetCandidates(survey.presetDict.value)
  ].filter((nombre, indice, todos) => todos.indexOf(nombre) === indice);
  log.info("presets con pinta de sólo audio", { presets });

  const escalera = buildRenderLadder(project, { formats, presets });
  const inicio = process.hrtime.bigint();
  const { accepted, rows: tabla } = await climbRenderLadder(escalera, {
    budgetMs: RENDER_LADDER_BUDGET_MS,
    elapsed: () => elapsedMs(inicio),
    runStep: (peldano, indice, total) => {
      // El progreso se emite antes de llamar: con un peldaño que puede tardar 20 s, un panel mudo es
      // indistinguible de un panel colgado.
      emitProgress("rendering", 0.03 + 0.005 * indice, `Configurando la salida de audio · ${indice + 1}/${total}`);
      return callResolve(peldano.llamada, () => peldano.ejecutar());
    },
    readCurrent: () => callResolve("GetCurrentRenderFormatAndCodec()", () => project.GetCurrentRenderFormatAndCodec()),
    // Cada fila se escribe en cuanto ocurre y no al final: si Resolve se cuelga en el peldaño
    // siguiente, lo aprendido hasta ahí ya está en el disco.
    onRow: (fila, indice, total) => log.info(`peldaño ${indice + 1}/${total}`, fila)
  });

  if (accepted) {
    const esWave = accepted.verdict.kind === "wave";
    return {
      formatId: accepted.format,
      codecId: accepted.codec,
      esWave,
      audioCodec: accepted.step.audioCodec,
      audioCodecObligatorio: accepted.step.audioCodecObligatorio,
      extraSettings: accepted.step.extraSettings,
      // Lo que se perdió al llegar hasta aquí, dicho tal cual y sin adornos.
      aviso: esWave
        ? null
        : `Resolve no dejó seleccionar el formato Wave, así que el audio sale en «${accepted.format}» con PCM `
          + "dentro. No se pierde calidad —es la misma PCM en otra caja y el motor la reextrae igual— pero el "
          + "archivo intermedio no es un .wav.",
      tabla
    };
  }

  const ofrecidos = survey.formatos.ok
    ? collectionEntries(formats).map(([clave, valor]) => `${clave}=${valor}`).join(", ")
    : `GetRenderFormats() falló (${errorText(survey.formatos.error)})`;
  const presetsVistos = survey.presetList.ok
    ? presetNames(survey.presetList.value).join(", ")
    : `GetRenderPresetList() falló (${errorText(survey.presetList.error)})`;
  log.error("la escalera de configuración de salida falló entera", { tabla: formatLadderReport(tabla) });
  throw new Error(
    "No se pudo dejar Resolve configurado para entregar audio sin pérdida. Esto es lo que se intentó, con lo que "
    + "quedó puesto tras releer cada intento: "
    + `${formatLadderReport(tabla, " | ") || "no había ni un peldaño que intentar"}. `
    + `Formatos que ofreció Resolve: ${ofrecidos || "ninguno"}. `
    + `Presets que enumeró: ${presetsVistos || "ninguno"}. `
    + "El detalle completo, con tiempos por llamada, está en el registro del plugin (resolve-plugin.log)."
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
  /**
   * **Guardar sus ajustes de render como un preset temporal, para poder devolvérselos enteros.**
   *
   * El plugin carga «Audio Only» para sacar el WAV, y al terminar le dejaba eso puesto en la página
   * Deliver: la próxima vez que fuera a exportar su vídeo, exportaba sólo audio. Restaurar formato y
   * códec no basta, porque el preset seleccionado sigue siendo el nuestro.
   *
   * No hay ninguna llamada que lea el preset actual —`GetRenderPresetList` da los nombres, no cuál
   * está puesto—, así que se hace al revés: `SaveAsNewRenderPreset` congela los ajustes que él tenía
   * en un preset con nombre nuestro, y al terminar se vuelve a cargar y se borra. Si el nombre ya
   * existiera de una pasada anterior que no pudo limpiar, se borra antes.
   */
  const PRESET_DEL_USUARIO = "Sincro · ajustes previos";
  let presetGuardado = false;
  try {
    await project.DeleteRenderPreset(PRESET_DEL_USUARIO);
  } catch { /* no existía, que es lo normal */ }
  try {
    presetGuardado = Boolean(await project.SaveAsNewRenderPreset(PRESET_DEL_USUARIO));
  } catch (error) {
    log.error("no se pudieron guardar los ajustes de render del usuario", error);
  }
  log.info("ajustes de render del usuario, guardados para devolvérselos", {
    preset: PRESET_DEL_USUARIO,
    guardado: presetGuardado,
    consecuencia: presetGuardado ? "se restauran al terminar" : "al terminar quedará el preset de sólo audio"
  });
  // Se lee con la envoltura tolerante porque no todas las versiones tienen que devolver una promesa
  // aquí, y perder el trabajo entero por no poder leer un entero que sólo sirve para restaurar sería
  // absurdo.
  const previousRenderMode = (await callResolve("GetCurrentRenderMode()", () => project.GetCurrentRenderMode())).value;
  const previousPage = await resolve.GetCurrentPage();
  const directory = path.join(app.getPath("temp"), "Sincro Studio", "Resolve", randomUUID());
  const baseName = sanitizeTimelineName(await timeline.GetName());
  await mkdir(directory, { recursive: true });
  let jobId = null;
  let timeoutActivado = false;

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

    // Mientras dura la escalera, que una llamada bloqueada falle en vez de esperar para siempre. La
    // documentación del módulo lo dice literalmente: «By default, apis dont timeout». Se pone algo
    // por encima del tope propio para que gane el nuestro y el mensaje sea el que explica el peldaño.
    try {
      timeoutActivado = Boolean(await WorkflowIntegration?.SetAPITimeout(Math.round(RESOLVE_CALL_TIMEOUT_MS / 1_000) + 5));
      log.info("SetAPITimeout activado", { activado: timeoutActivado });
    } catch (error) {
      log.error("SetAPITimeout no está disponible en esta versión", error);
    }

    const salida = await configureAudioRender(project);
    if (salida.aviso) {
      log.info("la salida de audio no es WAV", { formato: salida.formatId, aviso: salida.aviso });
      emitProgress("rendering", 0.05, "Resolve no aceptó Wave; se usa un contenedor sin pérdida");
    }

    // Un solo archivo continuo. Sin esto, un proyecto que quedó en «Individual clips» escribe un
    // archivo por corte y la transcripción saldría de un fragmento. Está documentado: 0 = Individual
    // clips, 1 = Single clip.
    const modoPuesto = await callResolve("SetCurrentRenderMode(1)", () => project.SetCurrentRenderMode(1));
    const modoLeido = await callResolve("GetCurrentRenderMode()", () => project.GetCurrentRenderMode());
    log.info("modo de render", {
      anterior: describeValue(previousRenderMode),
      devuelto: modoPuesto.ok ? describeValue(modoPuesto.value) : `lanzó (${errorText(modoPuesto.error)})`,
      leido: modoLeido.ok ? describeValue(modoLeido.value) : `lanzó (${errorText(modoLeido.error)})`,
      ms: Math.round(modoPuesto.ms + modoLeido.ms)
    });
    // Si se pudo leer un número y no es 1, se sabe que va a partir la salida y se para aquí.
    //
    // **`ok` significa «no lanzó», no «se pudo leer».** Un `GetCurrentRenderMode()` que devuelva
    // `undefined` sin lanzar dejaba `ok` en cierto, `Number(undefined)` es `NaN`, `NaN !== 1` es
    // cierto, y la transcripción entera moría por un entero que sólo sirve de garantía. Si no hay
    // número no se aborta: el caso malo lo caza igual `findRenderedAudio` al encontrar varios
    // archivos, y tirar una vuelta entera del usuario por una lectura ausente no lo compensa.
    // **El tope global se apaga aquí, no en el `finally`.** Cubría la escalera —que es para lo que se
    // puso— pero seguía puesto durante `AddRenderJob`, `StartRendering` y todo el sondeo del render,
    // que tardan legítimamente minutos. Un tope de 30 s sobre eso convierte un render normal en un
    // fallo. La escalera termina en la línea de arriba; el tope tiene que terminar con ella.
    if (timeoutActivado) {
      try {
        await WorkflowIntegration?.SetAPITimeout(0);
        timeoutActivado = false;
        log.info("SetAPITimeout desactivado al terminar la escalera");
      } catch (error) {
        log.error("no se pudo desactivar SetAPITimeout", error);
      }
    }

    const modoNumero = Number(modoLeido.value);
    if (modoLeido.ok && Number.isFinite(modoNumero) && modoNumero !== 1) {
      throw new Error(
        `Resolve no se dejó poner en modo «Single clip» (quedó en ${describeValue(modoLeido.value)}). En modo `
        + "«Individual clips» escribe un archivo por corte y la transcripción saldría de un fragmento."
      );
    }

    // `SelectAllFrames` en cierto hace que Resolve **ignore MarkIn y MarkOut** —lo dice su propia
    // documentación—, así que con las marcas puestas tiene que ir en falso o se renderiza la
    // timeline entera y se transcribe media hora de más.
    const usaRango = placement.rangeSource === "in-out";
    const ajustesEsenciales = {
      TargetDir: directory,
      CustomName: baseName,
      SelectAllFrames: !usaRango,
      ...(usaRango ? { MarkIn: placement.markIn, MarkOut: placement.markOut } : {}),
      ExportVideo: false,
      ExportAudio: true,
      // Sólo va aquí cuando el contenedor admite audio con pérdida: entonces es la única garantía de
      // que la mezcla salga en PCM, y su rechazo tiene que abortar el trabajo.
      ...(salida.audioCodecObligatorio && salida.audioCodec ? { AudioCodec: salida.audioCodec } : {}),
      ReplaceExistingFilesInPlace: false
    };
    // **Se registra lo que se va a mandar ANTES de mandarlo.** El mensaje de error decía «los
    // ajustes exactos están en el registro» y era falso: no se escribían, así que el fallo llegaba
    // sin el único dato que lo explica. Un mensaje que promete información que no existe es peor que
    // uno que no promete nada.
    log.info("ajustes esenciales que se van a enviar", ajustesEsenciales);
    const configured = await project.SetRenderSettings(ajustesEsenciales);
    log.info("ajustes esenciales de render", {
      rango: usaRango ? `${placement.markIn}-${placement.markOut}` : "cabezal al final",
      formato: `${salida.formatId}/${salida.codecId || "(sin códec)"}`,
      audioCodec: salida.audioCodecObligatorio ? salida.audioCodec : "(no obligatorio)",
      devuelto: describeValue(configured)
    });

    if (!configured) {
      // `SetRenderSettings` es de todo o nada: una sola clave que no le guste tumba la llamada
      // entera y devuelve `false` **sin decir cuál**. Adivinar cuál sobra cuesta una vuelta del
      // usuario por intento, así que se averigua aquí: primero lo imprescindible, y luego cada clave
      // opcional por separado, quedándose con las que acepta.
      //
      // Es lo que convierte un «no se pudo» en un diagnóstico. Y si el mínimo entra, el trabajo sigue
      // con lo que Resolve sí admitió en vez de morir por una clave secundaria.
      const minimo = { TargetDir: directory, CustomName: baseName };
      const conMinimo = await callResolve("SetRenderSettings(mínimo)", () => project.SetRenderSettings(minimo));
      log.info("ajustes mínimos", { enviado: minimo, devuelto: describeValue(conMinimo.value), ok: conMinimo.ok });

      if (!conMinimo.ok || !conMinimo.value) {
        throw new Error(
          `Resolve rechazó incluso la carpeta y el nombre de salida (${describeValue(conMinimo.value)}). `
          + "No es un problema de memoria: SetRenderSettings sólo valida, no reserva nada. "
          + "El registro del plugin lleva lo que se envió."
        );
      }

      const rechazadas = [];
      const aceptadas = [];
      for (const [clave, valor] of Object.entries(ajustesEsenciales)) {
        if (clave in minimo) continue;
        const suelta = await callResolve(`SetRenderSettings({${clave}})`, () => project.SetRenderSettings({ [clave]: valor }));
        const admitida = suelta.ok && Boolean(suelta.value);
        (admitida ? aceptadas : rechazadas).push(`${clave}=${describeValue(valor)}`);
        log.info(`ajuste suelto ${clave}`, { valor: describeValue(valor), devuelto: describeValue(suelta.value), admitida });
      }
      log.info("resultado del descarte", { aceptadas, rechazadas });

      if (rechazadas.length > 0) {
        emitProgress("rendering", 0.06, `Resolve no admitió: ${rechazadas.join(", ")}`);
      }
      // Con la carpeta y el nombre puestos ya se puede renderizar; lo que Resolve rechazó queda
      // dicho, en el panel y en el registro, en vez de tumbar el trabajo entero.
      if (usaRango && rechazadas.some((clave) => /^Mark(In|Out)=/u.test(clave))) {
        throw new Error(
          `Resolve no admitió el rango marcado (${rechazadas.join(", ")}), así que renderizaría la timeline `
          + "entera y transcribiría mucho más de lo pedido. Quita las marcas In/Out y usa el cabezal, o "
          + "revisa el registro del plugin."
        );
      }
    }

    // Los refinamientos van en una segunda llamada y su fallo NO aborta nada: si Resolve rechazara
    // una sola de estas claves, perder la vuelta entera por la profundidad de bits sería absurdo
    // cuando el audio ya iba a salir correcto sin ellas. La documentación describe SetRenderSettings
    // como «sets given settings», y los ejemplos oficiales le pasan subconjuntos distintos, así que
    // fusiona en vez de reemplazar.
    const ajustesOpcionales = {
      ...(salida.audioCodec && !salida.audioCodecObligatorio ? { AudioCodec: salida.audioCodec } : {}),
      AudioBitDepth: 16,
      AudioSampleRate: 48_000,
      ...salida.extraSettings
    };
    const refinado = await callResolve("SetRenderSettings(refinamientos)", () => project.SetRenderSettings(ajustesOpcionales));
    log.info("ajustes opcionales de render", {
      ajustes: ajustesOpcionales,
      devuelto: refinado.ok ? describeValue(refinado.value) : `lanzó (${errorText(refinado.error)})`,
      ms: refinado.ms
    });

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
      audioPath: await findRenderedAudio(directory, baseName),
      currentTimecode: placement.currentTimecode,
      // Se devuelve porque `transcribe` lo reenvía al panel: antes lo leía de este objeto y no estaba,
      // así que el resultado viajaba con `rangeSource: undefined` y el panel no podía decir de dónde
      // salió el tramo.
      rangeSource: placement.rangeSource,
      renderedFormat: salida.formatId,
      renderWarning: salida.aviso,
      placementOffsetMs: placement.placementOffsetMs,
      // La colocación necesita el mismo tramo con el que se renderizó, no el que haya cuando termine:
      // entre el render y la colocación pasan minutos y el usuario puede haber movido el cabezal o
      // las marcas. Lo que se transcribió es esto y aquí va entero.
      placement
    };
  } finally {
    if (timeoutActivado) {
      // Se apaga en cuanto acaba la escalera: dejarlo puesto le pondría un tope a llamadas que sí
      // pueden tardar legítimamente. Un 0 lo desactiva, según la documentación del módulo.
      try { await WorkflowIntegration?.SetAPITimeout(0); } catch { /* Resolve puede haberse ido. */ }
    }
    if (jobId) {
      try { await project.DeleteRenderJob(jobId); } catch {}
    }
    for (let index = 1; index <= trackCount; index += 1) {
      try { await timeline.SetTrackEnable("audio", index, previousTrackStates[index - 1]); } catch {}
    }
    if (Number.isInteger(previousRenderMode)) {
      try { await project.SetCurrentRenderMode(previousRenderMode); } catch {}
    }
    // La condición anterior exigía también un códec no vacío, y un formato de audio no tiene: si el
    // usuario ya tenía Wave puesto, el plugin no se lo devolvía. Lo que no se puede restaurar por API
    // es el resto de la página Deliver (destino, nombre, rango): no hay ninguna llamada que lea los
    // ajustes actuales para volver a ponerlos, así que queda dicho aquí en vez de fingir que sí.
    if (previousFormat?.format) {
      try { await project.SetCurrentRenderFormatAndCodec(previousFormat.format, previousFormat.codec ?? ""); } catch {}
    }
    // Y su preset entero: sin esto la página Deliver se queda en «Audio Only» y su siguiente
    // exportación sale sin vídeo. Se borra el temporal después, para no dejarle basura en la lista.
    if (presetGuardado) {
      let restaurado = false;
      try { restaurado = Boolean(await project.LoadRenderPreset(PRESET_DEL_USUARIO)); } catch {}
      try { await project.DeleteRenderPreset(PRESET_DEL_USUARIO); } catch {}
      log.info("ajustes de render devueltos al usuario", {
        preset: PRESET_DEL_USUARIO,
        restaurado,
        nota: restaurado ? "su página Deliver vuelve a estar como estaba" : "Resolve no aceptó recargarlo"
      });
    }
    if (previousPage && String(previousPage).toLowerCase() !== "deliver") {
      try { await resolve.OpenPage(previousPage); } catch {}
    }
  }
}

/**
 * Coloca el SRT en la pista de subtítulos.
 *
 * El motor vive en `plugins/shared/nle-placement.cjs` y no aquí por la misma razón que la escalera
 * de render: este archivo requiere `electron` y la suite no puede cargarlo. Lo que queda en el
 * plugin es lo único que no se puede probar sin Resolve —conseguir el proyecto, la timeline y el
 * Media Pool—; el motor entero se ejercita contra un doble en `tests/resolve-placement.test.ts`.
 */
async function importSrt(peticion) {
  const { resolve, project, timeline } = await getProjectAndTimeline();
  const mediaPool = await project.GetMediaPool();
  /**
   * Se coloca desde la página **Edit**, y es el experimento de D-049, no una preferencia.
   *
   * Las 14 mediciones que concluyeron «la inserción es el final de la timeline y no se puede mover»
   * se hicieron todas con Deliver abierto, porque el render deja esa página puesta y se colocaba sin
   * salir. En Edit la semántica de inserción de Resolve es otra en la interfaz y nadie la ha medido
   * por la API. El motor sólo prueba la palanca del cabezal cuando lee `pagina: "edit"`, así que
   * esta llamada es la que enciende o apaga el experimento entero.
   */
  const paginaAntes = describeValue(await resolve.GetCurrentPage());
  if (paginaAntes !== "edit") {
    const abierta = await Promise.resolve(resolve.OpenPage("edit")).catch(() => false);
    log.info("página para colocar", { antes: paginaAntes, pedida: "edit", devuelto: describeValue(abierta) });
  }
  try {
    return await colocador.colocarSrt({ resolve, timeline, mediaPool, project }, peticion);
  } finally {
    /**
     * **Deliver no es «la página que tenía»: es la que abrimos nosotros.**
     *
     * Corregido el 20 de agosto de 2026, pedido por el usuario: *«después de crear los subtítulos de
     * fusion en la línea de tiempo, te manda a la pestaña de export»*. Y tenía razón. El render abre
     * Deliver para sacar el audio, así que cuando la colocación pregunta «¿dónde estabas?» la
     * respuesta ya está contaminada: lee Deliver, y al terminar le devuelve ahí.
     *
     * Devolverle a Deliver es lo peor de las tres opciones. Sus subtítulos acaban de aparecer en la
     * timeline y la pantalla que ve no los enseña; encima está la página desde la que se exporta, o
     * sea la que invita a pensar que el plugin dejó algo a medio hacer.
     *
     * Así que Deliver se trata como lo que es —un paso interno— y no se restaura. Cualquier otra
     * página sí: si él estaba en Color o en Fairlight, eso sí era suyo.
     */
    const eraNuestra = paginaAntes === "deliver";
    if (paginaAntes !== "edit" && paginaAntes !== "undefined" && !eraNuestra) {
      try { await resolve.OpenPage(paginaAntes); } catch {}
    } else if (eraNuestra) {
      log.info("no se vuelve a Deliver al terminar", {
        motivo: "esa página la abrió el plugin para sacar el audio, no el usuario",
        seQuedaEn: "edit",
        porQue: "es donde acaban de aparecer los subtítulos"
      });
    }
  }
}

/**
 * Exporta muestras de la timeline para decidir la Ruta B de P1-21, sondeando la API si hace falta.
 *
 * La primera versión pedía `resolve.EXPORT_DRT` y `resolve.EXPORT_FCPXML_1_10`, y la pasada del 18
 * de agosto midió que **no existen en el objeto JS**: las constantes están registradas dentro de
 * Resolve.exe para el binding de Python y el envoltorio de Workflow Integration no las expone. Como
 * adivinar un entero a ciegas es una conjetura, se hace lo mismo que con la escalera de render: se
 * prueba cada candidato y se deja constancia de lo que salió, para que el resultado sea CONCLUYENTE.
 *
 * La sonda exporta `Timeline.Export(ruta, n)` para n = 0…16 —el README instalado lista 17 tipos— a
 * un archivo por candidato, y anota tamaño y primeros bytes. Exportar sólo escribe archivos: no toca
 * el proyecto, y cada archivo lleva nombre propio (invariante 7). La identificación no necesita otra
 * sesión del usuario: los archivos quedan en `artifacts/timeline-muestras/` y se inspeccionan desde
 * fuera. Si la carpeta ya tiene una sonda completa, no se repite.
 */
const CANDIDATOS_DE_EXPORTACION = Array.from({ length: 17 }, (_, indice) => indice);

async function exportarMuestrasDeTimeline(resolve, timeline, jobId) {
  const carpeta = path.join(app.getPath("appData"), "Sincro Studio", "artifacts", "timeline-muestras");
  await mkdir(carpeta, { recursive: true }).catch(() => {});

  // Por si alguna versión sí expone las constantes: la vía documentada primero.
  const directas = [
    { etiqueta: "drt", constante: resolve?.EXPORT_DRT },
    { etiqueta: "fcpxml", constante: resolve?.EXPORT_FCPXML_1_10 }
  ].filter((variante) => variante.constante !== undefined);
  for (const variante of directas) {
    const ruta = path.join(carpeta, `muestra-${jobId}.${variante.etiqueta}`);
    const exportada = await Promise.resolve(timeline.Export(ruta, variante.constante)).catch(() => false);
    log.info("muestra de timeline por constante documentada", { tipo: variante.etiqueta, ruta, devuelto: describeValue(exportada) });
  }
  if (directas.length > 0) return;

  const yaSondeado = await readdir(carpeta).catch(() => []);
  if (yaSondeado.some((nombre) => nombre.startsWith("sonda-fin-"))) {
    log.info("la sonda de exportación ya se corrió; no se repite", { carpeta });
    return;
  }

  const tabla = [];
  for (const candidato of CANDIDATOS_DE_EXPORTACION) {
    const ruta = path.join(carpeta, `sonda-${String(candidato).padStart(2, "0")}.dat`);
    let devuelto;
    try {
      // Con tope: un tipo de exportación que abra un flujo pesado no puede colgar el plugin.
      devuelto = await Promise.race([
        Promise.resolve(timeline.Export(ruta, candidato)),
        new Promise((_, reject) => { setTimeout(() => reject(new Error("tope de 15 s")), 15_000); })
      ]);
    } catch (error) {
      tabla.push(`${candidato}: lanzó (${String(error?.message ?? error).slice(0, 60)})`);
      continue;
    }
    const hueso = await stat(ruta).catch(() => null);
    if (!hueso || hueso.size === 0) {
      tabla.push(`${candidato}: devolvió ${describeValue(devuelto)}, sin archivo`);
      continue;
    }
    const cabeza = Buffer.alloc(Math.min(96, hueso.size));
    const asa = await open(ruta, "r");
    await asa.read(cabeza, 0, cabeza.length, 0);
    await asa.close();
    const texto = cabeza.toString("latin1").replace(/[^\x20-\x7e]/gu, ".");
    tabla.push(`${candidato}: ${hueso.size} B · ${texto.slice(0, 70)}`);
  }
  log.info("sonda de tipos de exportación (Ruta B)", { carpeta, tabla });
  // La marca de «ya corrió», con el id del trabajo para poder rastrearla.
  const cierre = path.join(carpeta, `sonda-fin-${jobId}.txt`);
  await writeFile(cierre, `${tabla.join("\n")}\n`, "utf8").catch(() => {});
}

async function transcribe(_event, request) {
  // Se asegura el motor ANTES de renderizar: aislar pistas, abrir Deliver y renderizar puede tardar
  // minutos, y descubrir al final que no hay a quién mandarle el audio desperdicia todo eso.
  if (!await bridgeIsUp()) {
    emitProgress("starting-engine", 0.01, "Arrancando el motor de transcripción…");
    if (!await ensureEngine()) throw new Error(BRIDGE_CLOSED_MESSAGE);
  }
  // Y por el mismo motivo se comprueba QUÉ motor arrancó, no sólo que arrancara: una llamada local
  // de milisegundos frente a un render de minutos que acabaría colocando el subtítulo donde no va.
  comprobarContrato(await bridgeRequest("/v1/status"));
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
      // La precisión del motor local, elegida en el panel. Se envía sólo si el panel la mandó, para
      // que un panel anterior a este ajuste siga funcionando con la de fábrica.
      ...(request.precision ? { precision: request.precision } : {}),
      ...(request.precisionFallback === true ? { precisionFallback: true } : {}),
      // Composición elegida en el panel (contrato 4). Sólo viaja lo que el panel mandó: ausencia es
      // «usa el valor de fábrica», que es lo que hacía antes de existir esta sección.
      ...(Number.isInteger(request.charactersPerLine) ? { charactersPerLine: request.charactersPerLine } : {}),
      ...(Number.isInteger(request.maxLines) ? { maxLines: request.maxLines } : {}),
      ...(Number.isInteger(request.minGapMs) ? { minGapMs: request.minGapMs } : {}),
      // Traducción (contrato 5): la lista que eligió el panel, y sólo si eligió alguna. El puente la
      // valida con las reglas de la aplicación; aquí no se filtra nada.
      ...(Array.isArray(request.translationTargets) && request.translationTargets.length > 0
        ? { translationTargets: request.translationTargets }
        : {}),
      placementOffsetMs: rendered.placementOffsetMs,
      // Con marcas In/Out, Resolve entrega el audio ya recortado desde la marca de entrada, así que
      // el motor **no** debe volver a saltar ese offset dentro del archivo: se comería el principio
      // del tramo. Sin marcas el render trae la timeline entera y el salto sigue haciendo falta.
      audioStartsAtPlacement: rendered.rangeSource === "in-out"
    })
  });
  trabajoEnCurso = started.id;
  try {
    return await esperarYColocar(request, rendered, started);
  } finally {
    trabajoEnCurso = null;
  }
}

/**
 * Detiene el trabajo del puente que está corriendo (contrato 5).
 *
 * Antes de que el puente lo acepte —mientras Resolve todavía renderiza el audio— no hay nada que
 * detener por este camino, y se dice: el render es de Resolve y se para desde Resolve.
 */
async function detenerTrabajo() {
  if (!trabajoEnCurso) return { cancelled: false };
  await bridgeRequest(`/v1/jobs/${trabajoEnCurso}/cancel`, { method: "POST" });
  return { cancelled: true };
}

async function esperarYColocar(request, rendered, started) {
  while (true) {
    const snapshot = await bridgeRequest(`/v1/jobs/${started.id}`);
    // Detenido desde el panel no es un fallo: vuelve como un desenlace propio, sin colocar nada.
    if (snapshot.state === "error" && snapshot.cancelled) return { cancelled: true };
    if (snapshot.state === "error") throw new Error(snapshot.error || "La transcripción falló.");
    if (snapshot.state === "complete") {
      const colocacion = await importSrt({
        // El que se ENTREGA sigue siendo el absoluto: fuera de Resolve es el único que sirve.
        srtAbsoluto: snapshot.result.srtPath,
        // El que se COLOCA es el relativo, y el contrato 2 garantiza que venga: caer al absoluto
        // «para no romperse» es exactamente lo que colocaba el subtítulo tres horas más allá.
        srtRelativo: snapshot.result.relativeSrtPath || snapshot.result.srtPath,
        primerCueMs: Number(snapshot.result.firstCueMs) || 0,
        // Qué pidió el usuario. Hoy sólo cambia lo que se le dice al terminar —los rótulos Text+ aún
        // no pueden escribir su texto desde este puente— pero queda registrado desde ya.
        placementMode: request.placementMode === "titles" ? "titles" : "subtitles",
        placement: rendered.placement,
        // La Ruta B (D-050): si los cues caen al final —que es lo medido—, el motor clona la
        // timeline por archivo con los cues ya en su sitio. La carpeta lleva el id del trabajo
        // para no pisar nada (invariante 7).
        rutaB: {
          carpeta: path.join(app.getPath("appData"), "Sincro Studio", "artifacts", "timeline-clones"),
          jobId: started.id,
          timelineName: request.timelineName
        },
        pedirSrtDesplazado: (offsetMs) => bridgeRequest(`/v1/jobs/${started.id}/srt?offsetMs=${Math.round(offsetMs)}`)
      });
      // Las muestras de la Ruta B salen en la misma pasada, gane o pierda la colocación: es lo que
      // permite decidir el plan B sin gastarle otra sesión al usuario. Nunca tumban el trabajo.
      try {
        const { resolve, timeline } = await getProjectAndTimeline();
        await exportarMuestrasDeTimeline(resolve, timeline, started.id);
      } catch (error) {
        log.error("no se pudieron exportar las muestras de timeline", error);
      }
      const { imported, subtitleTrackReady, placed } = colocacion;
      emitProgress("complete", 1, placed ? "SRT en la pista de subtítulos" : imported ? "SRT en el Media Pool" : "SRT listo para importar");
      return {
        ...snapshot.result,
        ...colocacion,
        /** Verdadero sólo si los cues quedaron en la pista **y** en el fotograma pedido. */
        placed,
        imported,
        subtitleTrackReady,
        rangeSource: rendered.rangeSource,
        // Si hubo que renunciar al WAV, el panel lo dice. Un respaldo silencioso es una mentira
        // pequeña que se descubre tarde, cuando alguien busca el .wav intermedio y no está.
        renderWarning: rendered.renderWarning,
        renderedFormat: rendered.renderedFormat,
        placementTimecode: rendered.currentTimecode
      };
    }
    const progress = snapshot.progress;
    emitProgress(
      progress?.stage || "transcribing",
      0.32 + 0.66 * Number(progress?.fraction || 0),
      progress?.detail || "Transcribiendo",
      medidasDelMotor(progress)
    );
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 700));
  }
}

function registerIpc() {
  // Todo manejador pasa por `log.guard`: una excepción en el proceso principal llegaba al panel como
  // un mensaje suelto que desaparecía al pulsar cualquier otra cosa, y no quedaba rastro de ella.
  ipcMain.handle("resolve:get-context", log.guard("get-context", getContext));
  /**
   * El panel pide el alto que necesita y la ventana se lo da, con dos topes.
   *
   * El de arriba es el área de trabajo del monitor —una ventana más alta que la pantalla es peor que
   * una con barras— y el de abajo es el mínimo del propio panel. El ancho no se toca: el plugin es
   * una columna estrecha a propósito (invariante 11) y dejar que el contenido lo estire acabaría con
   * un panel del ancho de la pantalla.
   */
  ipcMain.on("sincro:resize", (_event, height) => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    const pedido = Math.ceil(Number(height));
    if (!Number.isFinite(pedido) || pedido <= 0) return;
    const pantalla = screen.getDisplayMatching(mainWindow.getBounds()).workAreaSize;
    const [ancho, altoActual] = mainWindow.getContentSize();
    // El mínimo es el de la propia ventana (`minHeight`), no uno inventado aquí: con 360 fijo, un
    // panel cuyo contenido cabe en menos se quedaba con espacio muerto abajo y parecía que no encogía.
    const alto = Math.max(mainWindow.getMinimumSize()[1], Math.min(pedido, pantalla.height - 40));
    if (Math.abs(alto - altoActual) < 4) return;
    mainWindow.setContentSize(ancho, alto);
  });
  ipcMain.handle("sincro:bridge-status", log.guard("bridge-status", bridgeStatus));
  // Qué va a pasar con la memoria ANTES de empezar, para que el panel pueda preguntar en vez de que
  // el motor baje la precisión por su cuenta y se cuente cuando el SRT ya está entregado.
  ipcMain.handle("sincro:preflight", log.guard("preflight", (_event, precision) =>
    bridgeRequest(`/v1/preflight?precision=${encodeURIComponent(String(precision))}`)));
  ipcMain.handle("sincro:transcribe", log.guard("transcribe", transcribe));
  ipcMain.handle("sincro:cancel", log.guard("cancel", detenerTrabajo));
  ipcMain.handle("sincro:open-output", log.guard("open-output", async (_event, outputPath) => {
    shell.showItemInFolder(outputPath);
  }));
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 390,
    height: 610,
    minWidth: 340,
    minHeight: 260,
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
