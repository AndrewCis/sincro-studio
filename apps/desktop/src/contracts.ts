import type {
  LocalTranslationProfile,
  TranslationLanguage
} from "../../../packages/translation-core/src/index.js";

export type DesktopStage =
  | "analyzing"
  | "preparing"
  | "vad"
  | "transcribing"
  | "aligning"
  | "composing"
  | "translating"
  | "verifying"
  | "exporting"
  | "complete";

export interface DesktopAudioTrack {
  audioOrdinal: number;
  codec: string;
  channels: number | null;
  channelLayout: string;
  sampleRate: number | null;
  language: string;
  title: string;
  isDefault: boolean;
}

export interface DesktopMediaInspection {
  path: string;
  filename: string;
  sizeBytes: number;
  durationMs: number;
  formatName: string;
  audioTracks: DesktopAudioTrack[];
  sourceType: "file" | "url" | "recording";
  sourceUrl: string | null;
}

export interface DesktopRecordingSession {
  id: string;
  mimeType: string;
}

export type OutputFormat = "srt" | "text" | "both";
export type ExportDestination = "sincro-folder" | "source-folder";

export interface ExportSettings {
  destination: ExportDestination;
  /** Standalone SRT file. Omitted by legacy clients and inferred from outputFormat. */
  exportSrt?: boolean;
  /** Plain TXT transcript. Omitted by legacy clients and inferred from outputFormat. */
  exportText?: boolean;
  embedSubtitles: boolean;
}

export interface StartLocalJobRequest {
  provider: "local" | "azure";
  sourcePath: string;
  sourceUrl: string | null;
  trackOrdinal: number;
  channelIndex: number | null;
  locale: "es-EC" | "es-ES" | "es-MX" | "en-US" | "fr-FR" | "de-DE" | "it-IT" | "pt-BR" | "ja-JP" | "ko-KR" | "zh-CN";
  /** Optional source offset used by NLE plugins to start at the current playhead. */
  startSeconds?: number;
  durationSeconds: number;
  charactersPerLine: number;
  maxLines: number;
  outputFormat: OutputFormat;
  translationTarget: TranslationLanguage | null;
  /** Local translation quality profile. Legacy clients omit it and use automatic selection. */
  translationProfile?: LocalTranslationProfile;
  exportSettings: ExportSettings;
}

export interface DesktopJobProgress {
  jobId: string;
  stage: DesktopStage;
  fraction: number;
  detail: string;
  elapsedMs: number;
}

export interface DesktopJobResult {
  jobId: string;
  provider: "local" | "azure";
  artifactDirectory: string;
  outputDirectory: string;
  outputFormat: OutputFormat;
  srtPath: string | null;
  textPath: string | null;
  normalizedPath: string;
  translatedSrtPath: string | null;
  translatedTextPath: string | null;
  embeddedVideoPath: string | null;
  translationTarget: TranslationLanguage | null;
  translationElapsedMs: number;
  translationModel?: string | null;
  translationProfile?: LocalTranslationProfile | null;
  translationFallbackReason?: string | null;
  durationSeconds: number;
  elapsedMs: number;
  peakVramMiB: number | null;
  wordCount: number;
  cueCount: number;
  warningCount: number;
  wordsOutsideSpeech: number | null;
  estimatedCostUsd: number;
}

export type DesktopQueueStatus = "pending" | "running" | "completed" | "failed";

export interface DesktopQueueItemRecord {
  id: string;
  inspection: DesktopMediaInspection;
  request: StartLocalJobRequest;
  status: DesktopQueueStatus;
  result: DesktopJobResult | null;
  error: string;
}

export interface DesktopStudioOpenRequest {
  sourcePath: string;
  normalizedPath: string;
  outputDirectory: string;
  trackOrdinal: number;
  channelIndex: number | null;
  startSeconds: number;
  durationSeconds: number;
  charactersPerLine: number;
  maxLines: number;
}

export interface DesktopStudioCue {
  id: number;
  startMs: number;
  endMs: number;
  text: string;
  lines: string[];
  warningCodes: string[];
  manuallyEdited: boolean;
}

export interface DesktopStudioDocument {
  sessionId: string;
  mediaUrl: string;
  waveformDataUrl: string | null;
  durationMs: number;
  sourceStartMs: number;
  /** Pista sobre la que se transcribió. El reconformado la propone por omisión. */
  trackOrdinal: number;
  charactersPerLine: number;
  maxLines: number;
  cues: DesktopStudioCue[];
  warningCount: number;
}

export interface DesktopStudioRecomposeRequest {
  sessionId: string;
  charactersPerLine: number;
  maxLines: number;
}

export interface DesktopStudioSaveRequest extends DesktopStudioRecomposeRequest {
  cues: DesktopStudioCue[];
  formats: DesktopStudioSaveFormat[];
}

export type DesktopStudioSaveFormat = "srt" | "text" | "vtt" | "json";

export interface DesktopConformRequest {
  sessionId: string;
  /** Medio de la versión nueva del corte. Debe venir de un archivo que el usuario haya elegido. */
  revisedPath: string;
  trackOrdinal: number;
  /** Los cues tal como están ahora en el estudio, con sus ediciones manuales. */
  cues: DesktopStudioCue[];
  charactersPerLine: number;
  maxLines: number;
}

/** Por qué un subtítulo no pudo trasladarse. Se muestra al usuario, no se resuelve por él. */
export type DesktopConformOrphanReason = "material-eliminado" | "cue-partido-por-un-corte";

export interface DesktopConformOrphan {
  startMs: number;
  endMs: number;
  text: string;
  reason: DesktopConformOrphanReason;
}

export interface DesktopConformProgress {
  stage: "extrayendo-anterior" | "extrayendo-nuevo" | "comparando" | "trasladando";
  fraction: number;
}

export interface DesktopConformResult {
  mediaUrl: string;
  waveformDataUrl: string | null;
  durationMs: number;
  cues: DesktopStudioCue[];
  orphans: DesktopConformOrphan[];
  warningCount: number;
  /** Proporción del corte nuevo explicada por material del anterior, de 0 a 1. */
  targetCoverage: number;
  /** Regiones conservadas que se localizaron. Una sola significa que sólo se recortaron extremos. */
  runs: number;
}

export interface DesktopStudioSaveResult {
  srtPath: string | null;
  textPath: string | null;
  vttPath: string | null;
  jsonPath: string | null;
  qaPath: string;
  cueCount: number;
  warningCount: number;
}

export interface DesktopDiagnosticRequest {
  interfaceLanguage: string;
  theme: string;
  view: string;
  provider: string;
  queue: Record<string, number>;
  lastError: string;
  azure: {
    configured: boolean;
    connected: boolean;
    authMode: AzureAuthMode | null;
  };
}

export interface DesktopDiagnosticResult {
  path: string;
}

export interface RemoteMediaProgress {
  stage: "validating" | "downloading" | "inspecting";
  fraction: number | null;
  detail: string;
}

export type AzureAuthMode = "api-key" | "entra";

export interface AzureSettingsInput {
  authMode: AzureAuthMode;
  region: string;
  endpoint: string;
  tenantId: string;
  clientId: string;
  key?: string;
  containerSasUrl?: string;
  ratePerHourUsd: number;
}

export interface AzureSettingsPublic {
  authMode: AzureAuthMode;
  region: string;
  endpoint: string;
  tenantId: string;
  clientId: string;
  ratePerHourUsd: number;
  keyStored: boolean;
  containerSasStored: boolean;
  configured: boolean;
  connected: boolean;
  accountUsername: string;
  lastTestedAt: string;
}

export interface AzureConnectionResult {
  ok: boolean;
  message: string;
  testedAt: string;
  settings: AzureSettingsPublic;
}

export interface AzureDeviceCodePrompt {
  message: string;
  userCode: string;
  verificationUri: string;
}

/**
 * What the renderer is allowed to know about the local accelerator. Deliberately a summary:
 * the UI needs to decide whether to offer the local engine, not to reason about devices.
 */
export interface DesktopComputeCapabilities {
  backend: "cuda" | "mps" | "cpu";
  deviceName: string;
  unifiedMemory: boolean;
  /** True when the local engine can run at a usable speed on this machine. */
  localEngineSupported: boolean;
}

export interface DesktopModelState {
  id: string;
  repository: string;
  purpose: "transcription" | "alignment" | "translation";
  requirement: "required" | "optional";
  status: "ready" | "incomplete" | "missing";
  approximateBytes: number;
  presentBytes: number;
  /** Qué deja de funcionar sin él, en lenguaje llano. */
  neededFor: string;
  detail: string;
  license: string;
}

export interface DesktopModelsSnapshot {
  cacheRoot: string;
  /** Null cuando el sistema no lo reporta; nunca se presenta como cero. */
  freeBytes: number | null;
  models: DesktopModelState[];
  /** Cuántos modelos obligatorios impiden usar la ruta local. */
  missingRequired: number;
  /** Bytes que faltan por descargar para dejar la ruta local operativa. */
  pendingRequiredBytes: number;
}

export interface DesktopModelProgress {
  modelId: string;
  file: string;
  fraction: number;
  receivedBytes: number;
  totalBytes: number;
}

/** Resultado de una acción de mantenimiento que aún no se ha confirmado. */
export interface DesktopCleanupPlan {
  modelId: string;
  items: number;
  freedBytes: number;
  removesRequiredModel: boolean;
  detail: string;
}

export interface SincroDesktopApi {
  getComputeCapabilities(): Promise<DesktopComputeCapabilities>;
  getModels(): Promise<DesktopModelsSnapshot>;
  downloadModel(id: string): Promise<DesktopModelsSnapshot>;
  cancelModelDownload(id: string): Promise<boolean>;
  planModelCleanup(id: string, action: "repair" | "remove"): Promise<DesktopCleanupPlan>;
  applyModelCleanup(id: string, action: "repair" | "remove"): Promise<DesktopModelsSnapshot>;
  onModelProgress(listener: (progress: DesktopModelProgress) => void): () => void;
  pickMedia(): Promise<string | null>;
  pickMediaFiles(): Promise<string[]>;
  getPathForFile(file: File): string;
  inspectMedia(path: string): Promise<DesktopMediaInspection>;
  inspectRemoteMedia(url: string): Promise<DesktopMediaInspection>;
  startAudioRecording(mimeType: string): Promise<DesktopRecordingSession>;
  appendAudioRecording(id: string, chunk: Uint8Array): Promise<void>;
  finishAudioRecording(id: string): Promise<DesktopMediaInspection>;
  cancelAudioRecording(id: string): Promise<void>;
  loadExportQueue(): Promise<DesktopQueueItemRecord[]>;
  saveExportQueue(items: DesktopQueueItemRecord[]): Promise<void>;
  openStudio(request: DesktopStudioOpenRequest): Promise<DesktopStudioDocument>;
  recomposeStudio(request: DesktopStudioRecomposeRequest): Promise<Pick<DesktopStudioDocument, "cues" | "warningCount" | "charactersPerLine" | "maxLines">>;
  saveStudio(request: DesktopStudioSaveRequest): Promise<DesktopStudioSaveResult>;
  conformStudio(request: DesktopConformRequest): Promise<DesktopConformResult>;
  onConformProgress(listener: (progress: DesktopConformProgress) => void): () => void;
  exportDiagnostics(request: DesktopDiagnosticRequest): Promise<DesktopDiagnosticResult | null>;
  setWindowFullscreen(enabled: boolean): Promise<boolean>;
  startLocalJob(request: StartLocalJobRequest): Promise<DesktopJobResult>;
  getAzureSettings(): Promise<AzureSettingsPublic>;
  saveAzureSettings(settings: AzureSettingsInput): Promise<AzureSettingsPublic>;
  testAzureConnection(): Promise<AzureConnectionResult>;
  connectAzureAccount(): Promise<AzureConnectionResult>;
  disconnectAzure(): Promise<AzureSettingsPublic>;
  openExternal(url: string): Promise<void>;
  cancelJob(jobId: string): Promise<boolean>;
  openOutput(path: string): Promise<void>;
  onJobProgress(listener: (progress: DesktopJobProgress) => void): () => void;
  onRemoteMediaProgress(listener: (progress: RemoteMediaProgress) => void): () => void;
  onAzureDeviceCode(listener: (prompt: AzureDeviceCodePrompt) => void): () => void;
  onWindowFullscreenChange(listener: (enabled: boolean) => void): () => void;
}
