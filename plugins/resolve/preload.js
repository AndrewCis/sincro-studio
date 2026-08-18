"use strict";

const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("sincroResolve", {
  getContext: () => ipcRenderer.invoke("resolve:get-context"),
  refreshBridge: () => ipcRenderer.invoke("sincro:bridge-status"),
  preflight: (precision) => ipcRenderer.invoke("sincro:preflight", precision),
  transcribe: (request) => ipcRenderer.invoke("sincro:transcribe", request),
  openOutput: (path) => ipcRenderer.invoke("sincro:open-output", path),
  onProgress: (listener) => {
    const handler = (_event, progress) => listener(progress);
    ipcRenderer.on("sincro:progress", handler);
    return () => ipcRenderer.removeListener("sincro:progress", handler);
  }
});
