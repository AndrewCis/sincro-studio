"use strict";

const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("sincroResolve", {
  getContext: () => ipcRenderer.invoke("resolve:get-context"),
  refreshBridge: () => ipcRenderer.invoke("sincro:bridge-status"),
  preflight: (precision) => ipcRenderer.invoke("sincro:preflight", precision),
  // Sin respuesta: el panel pide el tamaño y sigue con lo suyo. Esperar una confirmación aquí sólo
  // serviría para encadenar redimensionados.
  resizeToContent: (height) => ipcRenderer.send("sincro:resize", height),
  transcribe: (request) => ipcRenderer.invoke("sincro:transcribe", request),
  // Detener el trabajo que corre en el motor (contrato 5). Mientras Resolve renderiza no hay nada
  // que detener por aquí, y la respuesta lo dice.
  cancel: () => ipcRenderer.invoke("sincro:cancel"),
  openOutput: (path) => ipcRenderer.invoke("sincro:open-output", path),
  onProgress: (listener) => {
    const handler = (_event, progress) => listener(progress);
    ipcRenderer.on("sincro:progress", handler);
    return () => ipcRenderer.removeListener("sincro:progress", handler);
  }
});
