"use strict";

/**
 * El panel no inventa datos nunca.
 *
 * Aquí vivía un `mockContext` con un proyecto «Kakao», cuatro pistas y una transcripción simulada
 * que devolvía `C:\Sincro Studio\Timeline.srt` con una barra de progreso falsa. Servía para diseñar
 * la interfaz sin Resolve, y se quedó: cuando el puente del preload no cargaba —que es justo el
 * caso que hay que diagnosticar— el panel enseñaba pistas de un proyecto que no existe y **fingía
 * transcribir**. El usuario veía algo que funcionaba y no hacía nada.
 *
 * Sin puente, el panel lo dice y se desactiva. Un panel que admite que no está conectado es
 * infinitamente más útil que uno que aparenta estarlo.
 */
function bridgeMissingError() {
  return new Error(
    "El panel no pudo conectarse con Resolve. Cierra el panel, reinicia DaVinci Resolve y vuelve a "
    + "abrirlo desde Workspace › Workflow Integrations › Sincro Studio."
  );
}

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
    if (!window.sincroResolve) throw bridgeMissingError();
    context = await window.sincroResolve.getContext();
    selectedTracks.clear();
    for (const index of context.recommendedTrackIndexes) selectedTracks.add(index);
    $("#timeline-name").textContent = context.timelineName;
    $("#project-name").textContent = `${context.projectName} · Desde ${context.currentTimecode}`;
    renderTracks();
    // El estado del motor se enciende **después** de que el puente conteste, no antes: encenderlo
    // por haber leído la timeline decía «listo» con Sincro Studio cerrado.
    const bridge = await window.sincroResolve.refreshBridge();
    $("#engine-status").classList.add("ready");
    $("#provider").querySelector('option[value="azure"]').disabled = !bridge.azureReady;
    $("#transcribe").disabled = false;
    setMessage(`Se transcribirá desde el cabezal (${context.currentTimecode}) usando sólo las pistas marcadas.`);
  } catch (error) {
    context = null;
    $("#engine-status").classList.remove("ready");
    // Se desactiva el botón porque sin contexto no hay nada que transcribir, y un botón que se puede
    // pulsar promete que algo va a pasar.
    $("#transcribe").disabled = true;
    $("#tracks").innerHTML = "";
    $("#timeline-name").textContent = "Sin conexión";
    $("#project-name").textContent = "DaVinci Resolve";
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
    if (!window.sincroResolve) throw bridgeMissingError();
    const result = await window.sincroResolve.transcribe({
      timelineName: context.timelineName,
      trackIndexes: [...selectedTracks],
      locale: $("#locale").value,
      provider: $("#provider").value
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
  // Arranca desactivado y lo enciende `loadContext` cuando el puente contesta de verdad. Al revés
  // —encendido y desactivar si falla— deja una ventana en la que el botón se puede pulsar antes de
  // que se sepa si hay con qué.
  $("#transcribe").disabled = true;
  $("#refresh").addEventListener("click", loadContext);
  $("#transcribe").addEventListener("click", transcribe);
  $("#open-output").addEventListener("click", () => window.sincroResolve?.openOutput(resultPath));
  window.sincroResolve?.onProgress(updateProgress);
  void loadContext();
});

// Cualquier fallo del panel acaba en el mensaje, en vez de en una consola que nadie mira. Sin esto,
// un error de carga del propio renderer dejaba el panel congelado en «Conectando…» para siempre.
window.addEventListener("error", (event) => {
  setMessage(`Fallo en el panel: ${event.message}`, "error");
});
window.addEventListener("unhandledrejection", (event) => {
  setMessage(`Fallo en el panel: ${event.reason?.message || String(event.reason)}`, "error");
});
