"use strict";

const { app, BrowserWindow, ipcMain, shell } = require("electron");
const { spawnSync } = require("child_process");
const { randomUUID } = require("crypto");
const { mkdir, readFile, readdir, stat } = require("fs/promises");
const path = require("path");
const WorkflowIntegration = require("./WorkflowIntegration.node");
const {
  classifyTrackName,
  recommendTrackSelection,
  sanitizeTimelineName,
  timecodeOffsetMs
} = require("./shared/nle-core.cjs");

const PLUGIN_ID = "com.sincrostudio.resolve";
const DISCOVERY_PATH = path.join(app.getPath("appData"), "Sincro Studio", "nle-bridge.json");
let resolveObject = null;
let mainWindow = null;

function nativeWindowHandle(window) {
  const handle = window.getNativeWindowHandle();
  return handle.length >= 8
    ? handle.readBigUInt64LE(0).toString()
    : String(handle.readUInt32LE(0));
}

function attachWindowToResolve(window) {
  const helperPath = path.join(__dirname, "attach-to-resolve.ps1");
  const windowHandle = nativeWindowHandle(window);
  const args = [
    "-NoProfile",
    "-NonInteractive",
    "-ExecutionPolicy", "Bypass",
    "-File", helperPath,
    "-PluginWindowHandle", windowHandle,
    "-ResolveProcessId", String(process.ppid)
  ];
  const helper = spawnSync("C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe", args, {
    windowsHide: true,
    encoding: "utf8"
  });
  if (helper.error) throw helper.error;
  if (helper.status !== 0) {
    throw new Error(String(helper.stderr || "").trim() || "No se pudo vincular el panel con Resolve.");
  }
}

function emitProgress(stage, fraction, detail) {
  mainWindow?.webContents.send("sincro:progress", { stage, fraction, detail });
}

async function getResolve() {
  if (resolveObject) return resolveObject;
  const initialized = await WorkflowIntegration.Initialize(PLUGIN_ID);
  if (!initialized) throw new Error("Resolve no pudo inicializar Sincro Studio.");
  resolveObject = await WorkflowIntegration.GetResolve();
  if (!resolveObject) throw new Error("No se pudo conectar con DaVinci Resolve.");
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

async function getTimelinePlacement(timeline) {
  const startTimecode = await timeline.GetStartTimecode();
  const currentTimecode = await timeline.GetCurrentTimecode();
  const frameRate = Number.parseFloat(String(await timeline.GetSetting("timelineFrameRate")));
  if (typeof startTimecode !== "string" || typeof currentTimecode !== "string" || !Number.isFinite(frameRate) || frameRate <= 0) {
    throw new Error("Abre la página Edit y coloca el cabezal dentro de la timeline.");
  }
  try {
    return {
      startTimecode,
      currentTimecode,
      frameRate,
      placementOffsetMs: timecodeOffsetMs(startTimecode, currentTimecode, frameRate)
    };
  } catch {
    throw new Error("Resolve no pudo convertir la posición actual del cabezal.");
  }
}

async function readBridgeDiscovery() {
  let discovery;
  try {
    discovery = JSON.parse(await readFile(DISCOVERY_PATH, "utf8"));
  } catch {
    throw new Error("Abre Sincro Studio para conectar el motor de transcripción.");
  }
  if (!/^http:\/\/127\.0\.0\.1:\d+$/u.test(discovery.endpoint) || typeof discovery.token !== "string") {
    throw new Error("La conexión local de Sincro Studio no es válida.");
  }
  return discovery;
}

async function bridgeRequest(route, options = {}) {
  const discovery = await readBridgeDiscovery();
  const response = await fetch(`${discovery.endpoint}${route}`, {
    ...options,
    headers: {
      Authorization: `Bearer ${discovery.token}`,
      "Content-Type": "application/json",
      ...(options.headers || {})
    }
  });
  const body = await response.json();
  if (!response.ok) throw new Error(body.error || `Sincro Studio respondió HTTP ${response.status}.`);
  return body;
}

async function bridgeStatus() {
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

function dictionaryCandidates(dictionary, pattern, includeAll = false) {
  const entries = Object.entries(dictionary || {});
  const matching = entries.filter(([key, value]) => pattern.test(String(key)) || pattern.test(String(value)));
  const selected = matching.length > 0 ? matching : (includeAll ? entries : []);
  return [...new Set(selected.flatMap(([key, value]) => [String(value), String(key)]))];
}

async function configureWaveRender(project) {
  const formats = await project.GetRenderFormats() || {};
  const formatCandidates = dictionaryCandidates(formats, /wav|wave/iu);
  const attempts = [];
  for (const formatId of formatCandidates) {
    let codecs;
    try {
      codecs = await project.GetRenderCodecs(formatId) || {};
    } catch {
      attempts.push(`${formatId}/sin códecs`);
      continue;
    }
    const codecCandidates = dictionaryCandidates(codecs, /pcm|wave|linear/iu, true);
    for (const codecId of codecCandidates) {
      attempts.push(`${formatId}/${codecId}`);
      try {
        if (await project.SetCurrentRenderFormatAndCodec(formatId, codecId)) {
          return { formatId, codecId };
        }
      } catch {
        // Try the next identifier pair returned by Resolve.
      }
    }
  }
  throw new Error(`No se pudo configurar la salida WAV${attempts.length ? ` (${attempts.join(", ")})` : ""}.`);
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
    const configured = await project.SetRenderSettings({
      TargetDir: directory,
      CustomName: baseName,
      SelectAllFrames: true,
      ExportVideo: false,
      ExportAudio: true,
      AudioCodec: codecId,
      AudioBitDepth: 16,
      AudioSampleRate: 48000,
      ReplaceExistingFilesInPlace: false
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

async function importSrt(srtPath) {
  const { project } = await getProjectAndTimeline();
  const mediaPool = await project.GetMediaPool();
  const imported = mediaPool && await mediaPool.ImportMedia([srtPath]);
  return Boolean(imported && imported.length > 0);
}

async function transcribe(_event, request) {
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
      const imported = await importSrt(snapshot.result.srtPath);
      emitProgress("complete", 1, imported ? "SRT importado al Media Pool" : "SRT listo para importar");
      return { ...snapshot.result, imported, placementTimecode: rendered.currentTimecode };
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
  ipcMain.handle("resolve:get-context", getContext);
  ipcMain.handle("sincro:bridge-status", bridgeStatus);
  ipcMain.handle("sincro:transcribe", transcribe);
  ipcMain.handle("sincro:open-output", async (_event, outputPath) => {
    shell.showItemInFolder(outputPath);
  });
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
  try {
    attachWindowToResolve(mainWindow);
  } catch (error) {
    console.error("[window] No se pudo asociar el panel con Resolve:", error);
  }
  void mainWindow.loadFile("index.html").catch((error) => {
    console.error("[window] No se pudo cargar el panel:", error);
  });
}

app.whenReady().then(() => {
  registerIpc();
  createWindow();
});

app.on("window-all-closed", () => app.quit());
app.on("before-quit", () => {
  try { WorkflowIntegration.CleanUp(); } catch {}
});
