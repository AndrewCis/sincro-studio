import { contextBridge, ipcRenderer, webUtils } from "electron";
import type { AzureDeviceCodePrompt, AzureSettingsInput, DesktopJobProgress, RemoteMediaProgress, SincroDesktopApi, StartLocalJobRequest } from "./contracts.js";

const api: SincroDesktopApi = {
  getComputeCapabilities: () => ipcRenderer.invoke("compute:capabilities"),
  pickMedia: () => ipcRenderer.invoke("dialog:pick-media") as Promise<string | null>,
  pickMediaFiles: () => ipcRenderer.invoke("dialog:pick-media-files") as Promise<string[]>,
  getPathForFile: (file) => webUtils.getPathForFile(file),
  inspectMedia: (path) => ipcRenderer.invoke("media:inspect", path),
  inspectRemoteMedia: (url) => ipcRenderer.invoke("media:inspect-remote", url),
  startAudioRecording: (mimeType) => ipcRenderer.invoke("recording:start", mimeType),
  appendAudioRecording: (id, chunk) => ipcRenderer.invoke("recording:append", id, chunk),
  finishAudioRecording: (id) => ipcRenderer.invoke("recording:finish", id),
  cancelAudioRecording: (id) => ipcRenderer.invoke("recording:cancel", id),
  loadExportQueue: () => ipcRenderer.invoke("queue:load"),
  saveExportQueue: (items) => ipcRenderer.invoke("queue:save", items),
  openStudio: (request) => ipcRenderer.invoke("studio:open", request),
  recomposeStudio: (request) => ipcRenderer.invoke("studio:recompose", request),
  saveStudio: (request) => ipcRenderer.invoke("studio:save", request),
  exportDiagnostics: (request) => ipcRenderer.invoke("diagnostics:export", request),
  setWindowFullscreen: (enabled) => ipcRenderer.invoke("window:fullscreen:set", enabled) as Promise<boolean>,
  startLocalJob: (request: StartLocalJobRequest) => ipcRenderer.invoke("job:start", request),
  getAzureSettings: () => ipcRenderer.invoke("azure:settings:get"),
  saveAzureSettings: (settings: AzureSettingsInput) => ipcRenderer.invoke("azure:settings:save", settings),
  testAzureConnection: () => ipcRenderer.invoke("azure:connection:test"),
  connectAzureAccount: () => ipcRenderer.invoke("azure:account:connect"),
  disconnectAzure: () => ipcRenderer.invoke("azure:disconnect"),
  openExternal: (url: string) => ipcRenderer.invoke("external:open", url) as Promise<void>,
  cancelJob: (jobId) => ipcRenderer.invoke("job:cancel", jobId) as Promise<boolean>,
  openOutput: (path) => ipcRenderer.invoke("artifact:open", path) as Promise<void>,
  onJobProgress: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, progress: DesktopJobProgress) => listener(progress);
    ipcRenderer.on("job:progress", handler);
    return () => ipcRenderer.removeListener("job:progress", handler);
  },
  onRemoteMediaProgress: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, progress: RemoteMediaProgress) => listener(progress);
    ipcRenderer.on("media:remote-progress", handler);
    return () => ipcRenderer.removeListener("media:remote-progress", handler);
  },
  onAzureDeviceCode: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, prompt: AzureDeviceCodePrompt) => listener(prompt);
    ipcRenderer.on("azure:device-code", handler);
    return () => ipcRenderer.removeListener("azure:device-code", handler);
  },
  onWindowFullscreenChange: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, enabled: boolean) => listener(enabled);
    ipcRenderer.on("window:fullscreen-changed", handler);
    return () => ipcRenderer.removeListener("window:fullscreen-changed", handler);
  }
};

contextBridge.exposeInMainWorld("sincro", api);
