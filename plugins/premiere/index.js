"use strict";

let ppro = null;
let fs = null;
let path = null;
let os = null;
try {
  ppro = require("premierepro");
  fs = require("fs");
  path = require("path");
  os = require("os");
} catch {
  // Browser preview mode.
}

const DIALOGUE_PATTERNS = [
  /\b(?:dialog|dialogue|diálogo|dx)\b/iu,
  /\b(?:voice|voz|vo|voiceover|locución|narración|narration)\b/iu,
  /\b(?:boom|lav|lavalier|mic|micro|entrevista|interview|speech)\b/iu
];
const MUSIC_PATTERNS = [/\b(?:music|música|mx|score|song|tema|banda|soundtrack)\b/iu];
const EFFECT_PATTERNS = [/\b(?:sfx|fx|efecto|effects?|foley|ambience|ambiente|room tone|wild track)\b/iu];
const mockContext = {
  projectName: "Kakao",
  timelineName: "3. La Revolución del Cacao",
  placementOffsetMs: 134333,
  placementLabel: "00:02:14",
  tracks: [
    { index: 0, name: "Diálogo · Boom", muted: false, itemCount: 18, role: "dialogue" },
    { index: 1, name: "VO Narración", muted: false, itemCount: 7, role: "dialogue" },
    { index: 2, name: "Música", muted: false, itemCount: 4, role: "music" },
    { index: 3, name: "SFX / Ambiente", muted: true, itemCount: 12, role: "effects" }
  ],
  recommendedTrackIndexes: [0, 1]
};

let context = null;
const selectedTracks = new Set();
const $ = (selector) => document.querySelector(selector);

function classifyTrackName(name) {
  const normalized = String(name || "").trim();
  if (DIALOGUE_PATTERNS.some((pattern) => pattern.test(normalized))) return "dialogue";
  if (MUSIC_PATTERNS.some((pattern) => pattern.test(normalized))) return "music";
  if (EFFECT_PATTERNS.some((pattern) => pattern.test(normalized))) return "effects";
  return "unknown";
}

function recommendedTracks(tracks) {
  const available = tracks.filter((track) => !track.muted && track.itemCount > 0);
  const dialogue = available.filter((track) => track.role === "dialogue");
  if (dialogue.length) return dialogue.map((track) => track.index);
  const neutral = available.filter((track) => track.role === "unknown");
  if (neutral.length) return neutral.map((track) => track.index);
  return available.slice(0, 1).map((track) => track.index);
}

function safeName(value) {
  return (String(value || "Secuencia")
    .replace(/[<>:"/\\|?*\u0000-\u001f]/gu, "-")
    .replace(/\s+/gu, " ")
    .replace(/[ .]+$/gu, "")
    .trim() || "Secuencia").slice(0, 120);
}

function formatPlacement(milliseconds) {
  const totalSeconds = Math.max(0, Math.floor(Number(milliseconds || 0) / 1_000));
  const hours = Math.floor(totalSeconds / 3_600);
  const minutes = Math.floor(totalSeconds % 3_600 / 60);
  const seconds = totalSeconds % 60;
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

async function getSequencePlacement(sequence) {
  const playerPosition = await sequence.getPlayerPosition();
  const seconds = Number(playerPosition?.seconds);
  if (!Number.isFinite(seconds) || seconds < 0) {
    throw new Error("Coloca el cabezal dentro de la secuencia activa.");
  }
  const placementOffsetMs = Math.round(seconds * 1_000);
  return { placementOffsetMs, placementLabel: formatPlacement(placementOffsetMs) };
}

function setMessage(message, state = "") {
  $("#message").textContent = message;
  $("#message").dataset.state = state;
}

function updateProgress(fraction, detail) {
  const value = Math.max(0, Math.min(1, Number(fraction || 0)));
  $("#progress-card").hidden = false;
  $("#progress-detail").textContent = detail || "Procesando";
  $("#progress-value").textContent = `${Math.round(value * 100)}%`;
  $("#progress-bar").style.width = `${value * 100}%`;
}

async function readBridgeDiscovery() {
  const discoveryPath = path.join(os.homedir(), "AppData", "Roaming", "Sincro Studio", "nle-bridge.json");
  let discovery;
  try {
    discovery = JSON.parse(await fs.readFile(discoveryPath, { encoding: "utf-8" }));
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

async function getPremiereContext() {
  const project = await ppro.Project.getActiveProject();
  const sequence = project && await project.getActiveSequence();
  if (!project || !sequence) throw new Error("Abre un proyecto y una secuencia antes de usar Sincro Studio.");
  const placement = await getSequencePlacement(sequence);
  const count = await sequence.getAudioTrackCount();
  const tracks = [];
  for (let index = 0; index < count; index += 1) {
    const track = await sequence.getAudioTrack(index);
    const items = track.getTrackItems(ppro.Constants.TrackItemType.CLIP, false) || [];
    const name = track.name || `Audio ${index + 1}`;
    tracks.push({
      index,
      name,
      muted: Boolean(await track.isMuted()),
      itemCount: items.length,
      role: classifyTrackName(name)
    });
  }
  return {
    project,
    sequence,
    projectName: project.name,
    timelineName: sequence.name,
    ...placement,
    tracks,
    recommendedTrackIndexes: recommendedTracks(tracks)
  };
}

function renderTracks() {
  const root = $("#tracks");
  root.innerHTML = "";
  for (const track of context.tracks) {
    const role = track.role || "unknown";
    const row = document.createElement("label");
    row.className = `track-row ${selectedTracks.has(track.index) ? "selected" : ""} ${track.muted ? "muted" : ""}`;

    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.checked = selectedTracks.has(track.index);
    checkbox.addEventListener("change", () => {
      if (checkbox.checked) selectedTracks.add(track.index);
      else selectedTracks.delete(track.index);
      renderTracks();
    });

    const index = document.createElement("span");
    index.className = "track-index";
    index.textContent = `A${track.index + 1}`;

    const copy = document.createElement("span");
    copy.className = "track-copy";
    const name = document.createElement("strong");
    name.textContent = track.name;
    const detail = document.createElement("small");
    detail.textContent = `${track.itemCount} clips${track.muted ? " · silenciada" : ""}`;
    copy.append(name, detail);

    const badge = document.createElement("span");
    badge.className = `role ${role}`;
    badge.textContent = role === "dialogue" ? "VOZ" : role === "music" ? "MÚSICA" : role === "effects" ? "SFX" : "AUDIO";
    row.append(checkbox, index, copy, badge);
    root.appendChild(row);
  }
}

async function loadContext() {
  try {
    context = ppro ? await getPremiereContext() : mockContext;
    selectedTracks.clear();
    for (const index of context.recommendedTrackIndexes) selectedTracks.add(index);
    $("#timeline-name").textContent = context.timelineName;
    $("#project-name").textContent = `${context.projectName} · Desde ${context.placementLabel}`;
    renderTracks();
    const status = ppro ? await bridgeRequest("/v1/status") : { azureReady: true };
    $("#engine-status").classList.add("ready");
    $("#provider").querySelector('option[value="azure"]').disabled = !status.azureReady;
    setMessage(`Se transcribirá desde el cabezal (${context.placementLabel}) usando sólo las pistas marcadas.`);
  } catch (error) {
    $("#engine-status").classList.remove("ready");
    setMessage(error.message || String(error), "error");
  }
}

async function findAudioPreset() {
  const candidates = [
    "C:\\Program Files\\Adobe\\Adobe Premiere Pro 2026\\Settings\\EncoderPresets\\WAV_Mono_16bit_16kHz.epr",
    "C:\\Program Files\\Adobe\\Adobe Premiere Pro 2026\\Settings\\EncoderPresets\\Wave48mono16.epr"
  ];
  for (const candidate of candidates) {
    try {
      const metadata = await fs.lstat(candidate);
      if (metadata?.isFile?.() || Number(metadata?.size || 0) > 0) return candidate;
    } catch {
      // Try the next installed preset.
    }
  }
  throw new Error("No se encontró el preset WAV incluido con Premiere Pro 2026.");
}

async function waitForRenderedFile(outputPath) {
  const startedAt = Date.now();
  let lastSize = -1;
  let stableChecks = 0;
  while (Date.now() - startedAt < 30 * 60 * 1000) {
    try {
      const metadata = await fs.lstat(outputPath);
      if (metadata.size > 44 && metadata.size === lastSize) stableChecks += 1;
      else stableChecks = 0;
      lastSize = metadata.size;
      if (stableChecks >= 2) return;
    } catch {
      // The encoder has not created the file yet.
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  throw new Error("Premiere tardó demasiado en preparar el audio.");
}

async function renderSelectedAudio() {
  const selected = new Set([...selectedTracks].map(Number));
  if (!context?.sequence || selected.size === 0) throw new Error("Selecciona al menos una pista de voz.");
  const trackCount = await context.sequence.getAudioTrackCount();
  if ([...selected].some((index) => !Number.isInteger(index) || index < 0 || index >= trackCount)) {
    throw new Error("La selección de pistas ya no coincide con la secuencia.");
  }

  const tracks = [];
  const previousMuteStates = [];
  for (let index = 0; index < trackCount; index += 1) {
    const track = await context.sequence.getAudioTrack(index);
    tracks.push(track);
    previousMuteStates.push(Boolean(await track.isMuted()));
  }

  const outputDirectory = path.join(os.homedir(), "AppData", "Local", "Temp", "Sincro Studio", "Premiere");
  const outputPath = path.join(outputDirectory, `${safeName(context.timelineName)}-${Date.now()}.wav`);
  await fs.mkdir(outputDirectory, { recursive: true });

  try {
    updateProgress(.05, "Aislando pistas de diálogo");
    for (let index = 0; index < trackCount; index += 1) {
      const changed = await tracks[index].setMute(!selected.has(index));
      if (!changed) throw new Error(`No se pudo aislar la pista A${index + 1}.`);
    }
    const presetPath = await findAudioPreset();
    const encoder = ppro.EncoderManager.getManager();
    updateProgress(.12, "Preparando audio en Premiere");
    const accepted = await encoder.exportSequence(
      context.sequence,
      ppro.Constants.ExportType.IMMEDIATELY,
      outputPath,
      presetPath,
      true
    );
    if (!accepted) throw new Error("Premiere no pudo iniciar la exportación de audio.");
    await waitForRenderedFile(outputPath);
    return outputPath;
  } finally {
    for (let index = 0; index < tracks.length; index += 1) {
      try {
        await tracks[index].setMute(previousMuteStates[index]);
      } catch {
        // Continue restoring every track even if one fails.
      }
    }
  }
}

async function importSrt(srtPath) {
  const targetBin = await context.project.getInsertionBin();
  return Boolean(await context.project.importFiles([srtPath], true, targetBin, false));
}

async function transcribeInPremiere() {
  const { placementOffsetMs, placementLabel } = await getSequencePlacement(context.sequence);
  const audioPath = await renderSelectedAudio();
  updateProgress(.32, "Enviando audio a Sincro Studio");
  const started = await bridgeRequest("/v1/jobs", {
    method: "POST",
    body: JSON.stringify({
      host: "adobe-premiere-pro",
      audioPath,
      timelineName: context.timelineName,
      provider: $("#provider").value,
      locale: $("#locale").value,
      placementOffsetMs
    })
  });
  while (true) {
    const snapshot = await bridgeRequest(`/v1/jobs/${started.id}`);
    if (snapshot.state === "error") throw new Error(snapshot.error || "La transcripción falló.");
    if (snapshot.state === "complete") {
      const imported = await importSrt(snapshot.result.srtPath);
      updateProgress(1, imported ? "SRT importado al proyecto" : "SRT listo");
      return { ...snapshot.result, imported, placementLabel };
    }
    const progress = snapshot.progress;
    updateProgress(.32 + .66 * Number(progress?.fraction || 0), progress?.detail || "Transcribiendo");
    await new Promise((resolve) => setTimeout(resolve, 700));
  }
}

async function transcribe() {
  if (!context || selectedTracks.size === 0) {
    setMessage("Selecciona al menos una pista de voz.", "error");
    return;
  }
  $("#transcribe").disabled = true;
  setMessage("Premiere aislará las pistas y alineará el SRT con la posición actual del cabezal.");
  try {
    const result = ppro
      ? await transcribeInPremiere()
      : await new Promise((resolve) => {
          let fraction = 0;
          const timer = setInterval(() => {
            fraction += .12;
            updateProgress(fraction, fraction < .35 ? "Preparando audio" : "Transcribiendo");
            if (fraction >= 1) {
              clearInterval(timer);
              resolve({ cueCount: 128, imported: true, placementLabel: context.placementLabel });
            }
          }, 100);
        });
    setMessage(
      result.imported
        ? `${result.cueCount} subtítulos alineados desde ${result.placementLabel || context.placementLabel} · SRT en el proyecto.`
        : `${result.cueCount} subtítulos alineados y listos.`,
      "success"
    );
  } catch (error) {
    setMessage(error.message || String(error), "error");
  } finally {
    $("#transcribe").disabled = false;
  }
}

window.addEventListener("load", () => {
  $("#refresh").addEventListener("click", loadContext);
  $("#transcribe").addEventListener("click", transcribe);
  void loadContext();
});
