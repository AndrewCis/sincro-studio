import { contextBridge, ipcRenderer, webUtils } from "electron";
import type { AzureDeviceCodePrompt, AzureSettingsInput, DesktopConformProgress, DesktopJobProgress, DesktopLocalEngineProgress, DesktopModelProgress, DesktopRetentionPolicy, DesktopShotProgress, DesktopStorageCategory, RemoteMediaProgress, SincroDesktopApi, StartLocalJobRequest } from "./contracts.js";

const api: SincroDesktopApi = {
  getComputeCapabilities: () => ipcRenderer.invoke("compute:capabilities"),
  checkLocalEngineMemory: (precision) => ipcRenderer.invoke("compute:memory", precision),
  getModels: () => ipcRenderer.invoke("models:list"),
  downloadModel: (id: string) => ipcRenderer.invoke("models:download", id),
  cancelModelDownload: (id: string) => ipcRenderer.invoke("models:cancel", id) as Promise<boolean>,
  getHuggingFaceTokenStatus: () => ipcRenderer.invoke("models:token-status"),
  setHuggingFaceToken: (token: string) => ipcRenderer.invoke("models:set-token", token),
  clearHuggingFaceToken: () => ipcRenderer.invoke("models:clear-token"),
  planModelCleanup: (id: string, action: "repair" | "remove") => ipcRenderer.invoke("models:plan", id, action),
  applyModelCleanup: (id: string, action: "repair" | "remove") => ipcRenderer.invoke("models:apply", id, action),
  onModelProgress: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, progress: DesktopModelProgress) => listener(progress);
    ipcRenderer.on("models:progress", handler);
    return () => ipcRenderer.removeListener("models:progress", handler);
  },
  getStorageUsage: () => ipcRenderer.invoke("storage:usage"),
  planStorageCleanup: (category: DesktopStorageCategory, includeReferenced: boolean) =>
    ipcRenderer.invoke("storage:plan", category, includeReferenced),
  applyStorageCleanup: (category: DesktopStorageCategory, includeReferenced: boolean) =>
    ipcRenderer.invoke("storage:apply", category, includeReferenced),
  getRetentionPolicy: () => ipcRenderer.invoke("storage:policy:get"),
  saveRetentionPolicy: (policy: DesktopRetentionPolicy) => ipcRenderer.invoke("storage:policy:save", policy),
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
  persistStudioProject: (request) => ipcRenderer.invoke("studio:persist", request),
  restoreStudioVersion: (request) => ipcRenderer.invoke("studio:restore-version", request),
  saveStudio: (request) => ipcRenderer.invoke("studio:save", request),
  conformStudio: (request) => ipcRenderer.invoke("studio:conform", request),
  onConformProgress: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, progress: DesktopConformProgress) => listener(progress);
    ipcRenderer.on("studio:conform-progress", handler);
    return () => ipcRenderer.removeListener("studio:conform-progress", handler);
  },
  detectShots: (request) => ipcRenderer.invoke("studio:shots:detect", request),
  cancelShots: (request) => ipcRenderer.invoke("studio:shots:cancel", request) as Promise<boolean>,
  onShotProgress: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, progress: DesktopShotProgress) => listener(progress);
    ipcRenderer.on("studio:shots-progress", handler);
    return () => ipcRenderer.removeListener("studio:shots-progress", handler);
  },
  // Perfiles de QC (P1-14). El puente es sólo transporte: nada se comprueba aquí porque aquí no hay
  // dónde —el objeto cruza como `unknown`—, y los manejadores del proceso principal validan todo lo
  // que llega antes de tocar el disco o de escribir un documento que sale de la máquina.
  listQcProfiles: () => ipcRenderer.invoke("qc:profiles:list"),
  saveQcProfile: (profile) => ipcRenderer.invoke("qc:profiles:save", profile),
  deleteQcProfile: (id: string) => ipcRenderer.invoke("qc:profiles:delete", id),
  selectQcProfile: (id: string) => ipcRenderer.invoke("qc:profiles:select", id),
  evaluateQcDocument: (request) => ipcRenderer.invoke("qc:evaluate", request),
  exportQcReport: (request) => ipcRenderer.invoke("qc:export", request),
  exportDiagnostics: (request) => ipcRenderer.invoke("diagnostics:export", request),
  getAppVersion: () => ipcRenderer.invoke("app:version") as Promise<string>,
  recoverableBlocks: (request) => ipcRenderer.invoke("job:recoverable", request),
  listJobLogs: () => ipcRenderer.invoke("job-log:list"),
  readJobLog: (jobId: string) => ipcRenderer.invoke("job-log:read", jobId),
  exportJobLog: (jobId: string) => ipcRenderer.invoke("job-log:export", jobId),
  setWindowFullscreen: (enabled) => ipcRenderer.invoke("window:fullscreen:set", enabled) as Promise<boolean>,
  startLocalJob: (request: StartLocalJobRequest) => ipcRenderer.invoke("job:start", request),
  getAzureSettings: () => ipcRenderer.invoke("azure:settings:get"),
  saveAzureSettings: (settings: AzureSettingsInput) => ipcRenderer.invoke("azure:settings:save", settings),
  testAzureConnection: () => ipcRenderer.invoke("azure:connection:test"),
  connectAzureAccount: () => ipcRenderer.invoke("azure:account:connect"),
  disconnectAzure: () => ipcRenderer.invoke("azure:disconnect"),
  installResolvePlugin: () => ipcRenderer.invoke("nle:install-resolve-plugin"),
  localEngineStatus: () => ipcRenderer.invoke("engine:status"),
  installLocalEngine: () => ipcRenderer.invoke("engine:install"),
  cancelLocalEngineInstall: () => ipcRenderer.invoke("engine:cancel"),
  onLocalEngineProgress: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, progress: DesktopLocalEngineProgress) => listener(progress);
    ipcRenderer.on("engine:progress", handler);
    return () => ipcRenderer.removeListener("engine:progress", handler);
  },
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
