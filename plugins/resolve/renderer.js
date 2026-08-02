"use strict";

const mockContext = {
  projectName: "Kakao",
  timelineName: "3. La Revolución del Cacao",
  currentTimecode: "01:02:14:08",
  placementOffsetMs: 134333,
  tracks: [
    { index: 1, name: "Diálogo · Boom", subtype: "mono", enabled: true, itemCount: 18, role: "dialogue" },
    { index: 2, name: "VO Narración", subtype: "mono", enabled: true, itemCount: 7, role: "dialogue" },
    { index: 3, name: "Música", subtype: "stereo", enabled: true, itemCount: 4, role: "music" },
    { index: 4, name: "SFX / Ambiente", subtype: "stereo", enabled: true, itemCount: 12, role: "effects" }
  ],
  recommendedTrackIndexes: [1, 2]
};

let context = null;
let resultPath = "";
const selectedTracks = new Set();
const $ = (selector) => document.querySelector(selector);

function setMessage(message, state = "") {
  $("#message").textContent = message;
  $("#message").dataset.state = state;
}

function renderTracks() {
  const root = $("#tracks");
  root.innerHTML = "";
  for (const track of context.tracks) {
    const role = track.role || window.SincroNleCore?.classifyTrackName(track.name) || "unknown";
    const row = document.createElement("label");
    row.className = `track-row ${selectedTracks.has(track.index) ? "selected" : ""} ${track.enabled ? "" : "muted"}`;

    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.checked = selectedTracks.has(track.index);

    const index = document.createElement("span");
    index.className = "track-index";
    index.textContent = `A${track.index}`;

    const copy = document.createElement("span");
    copy.className = "track-copy";
    const name = document.createElement("strong");
    name.textContent = track.name;
    const detail = document.createElement("small");
    detail.textContent = `${track.subtype || "audio"} · ${track.itemCount} clips${track.enabled ? "" : " · silenciada"}`;
    copy.append(name, detail);

    const badge = document.createElement("span");
    badge.className = `role ${role}`;
    badge.textContent = role === "dialogue" ? "VOZ" : role === "music" ? "MÚSICA" : role === "effects" ? "SFX" : "AUDIO";
    row.append(checkbox, index, copy, badge);
    checkbox.addEventListener("change", (event) => {
      if (event.target.checked) selectedTracks.add(track.index);
      else selectedTracks.delete(track.index);
      renderTracks();
    });
    root.appendChild(row);
  }
}

async function loadContext() {
  try {
    context = window.sincroResolve ? await window.sincroResolve.getContext() : mockContext;
    selectedTracks.clear();
    for (const index of context.recommendedTrackIndexes) selectedTracks.add(index);
    $("#timeline-name").textContent = context.timelineName;
    $("#project-name").textContent = `${context.projectName} · Desde ${context.currentTimecode}`;
    renderTracks();
    const bridge = window.sincroResolve ? await window.sincroResolve.refreshBridge() : { azureReady: true, busy: false };
    $("#engine-status").classList.toggle("ready", true);
    $("#provider").querySelector('option[value="azure"]').disabled = !bridge.azureReady;
    setMessage(`Se transcribirá desde el cabezal (${context.currentTimecode}) usando sólo las pistas marcadas.`);
  } catch (error) {
    $("#engine-status").classList.remove("ready");
    setMessage(error.message || String(error), "error");
  }
}

function updateProgress(progress) {
  const fraction = Math.max(0, Math.min(1, Number(progress.fraction || 0)));
  $("#progress-card").hidden = false;
  $("#progress-detail").textContent = progress.detail || "Procesando";
  $("#progress-value").textContent = `${Math.round(fraction * 100)}%`;
  $("#progress-bar").style.width = `${fraction * 100}%`;
}

async function transcribe() {
  if (!context || selectedTracks.size === 0) {
    setMessage("Selecciona al menos una pista de voz.", "error");
    return;
  }
  $("#transcribe").disabled = true;
  $("#open-output").hidden = true;
  setMessage("Resolve aislará las pistas y alineará el SRT con la posición actual del cabezal.");
  try {
    const result = window.sincroResolve
      ? await window.sincroResolve.transcribe({
          timelineName: context.timelineName,
          trackIndexes: [...selectedTracks],
          locale: $("#locale").value,
          provider: $("#provider").value
        })
      : await new Promise((resolve) => {
          let fraction = 0;
          const timer = setInterval(() => {
            fraction += 0.12;
            updateProgress({ fraction, detail: fraction < 0.35 ? "Preparando audio" : "Transcribiendo" });
            if (fraction >= 1) {
              clearInterval(timer);
              resolve({ srtPath: "C:\\Sincro Studio\\Timeline.srt", imported: true, cueCount: 128 });
            }
          }, 100);
        });
    resultPath = result.srtPath;
    updateProgress({ fraction: 1, detail: result.imported ? "SRT importado al Media Pool" : "SRT listo" });
    setMessage(result.imported
      ? `${result.cueCount} subtítulos alineados desde ${result.placementTimecode || context.currentTimecode} · SRT en Media Pool.`
      : `${result.cueCount} subtítulos alineados y listos.`, "success");
    $("#open-output").hidden = false;
  } catch (error) {
    setMessage(error.message || String(error), "error");
  } finally {
    $("#transcribe").disabled = false;
  }
}

document.addEventListener("DOMContentLoaded", () => {
  $("#refresh").addEventListener("click", loadContext);
  $("#transcribe").addEventListener("click", transcribe);
  $("#open-output").addEventListener("click", () => window.sincroResolve?.openOutput(resultPath));
  window.sincroResolve?.onProgress(updateProgress);
  void loadContext();
});
