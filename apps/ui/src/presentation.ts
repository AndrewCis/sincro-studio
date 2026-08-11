import type { DesktopStage, OutputFormat } from "../../desktop/src/contracts.js";
import { TRANSCRIPTION_MODEL_CATALOG, type ProviderId } from "../../../packages/provider-contracts/src/index.js";
import { composeSubtitles } from "../../../packages/subtitle-core/src/index.js";

export const STAGE_IDS: DesktopStage[] = [
  "analyzing",
  "preparing",
  "vad",
  "transcribing",
  "aligning",
  "composing",
  "translating",
  "verifying",
  "exporting",
  "complete"
];

export function formatDuration(milliseconds: number): string {
  const totalSeconds = Math.max(0, Math.round(milliseconds / 1_000));
  const hours = Math.floor(totalSeconds / 3_600);
  const minutes = Math.floor((totalSeconds % 3_600) / 60);
  const seconds = totalSeconds % 60;
  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`
    : `${minutes}:${String(seconds).padStart(2, "0")}`;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1_024 ** 2) return `${Math.max(1, Math.round(bytes / 1_024))} KB`;
  if (bytes < 1_024 ** 3) return `${(bytes / 1_024 ** 2).toFixed(1)} MB`;
  return `${(bytes / 1_024 ** 3).toFixed(2)} GB`;
}

export function stageIndex(stage: DesktopStage): number {
  return Math.max(0, STAGE_IDS.indexOf(stage));
}

/**
 * Marca de tiempo del registro por trabajo, en la hora local de quien mira.
 *
 * El archivo guarda UTC porque un registro que viaja por correo tiene que ser comparable entre
 * husos; la pantalla enseña la hora del usuario porque «a las 15:42» es lo que él recuerda de
 * cuándo se le cayó el trabajo. Una fecha ilegible se devuelve tal cual en vez de convertirse en
 * «Invalid Date»: un registro escrito por una versión futura debe seguir mirándose.
 */
export function formatJobLogTime(value: string, language: string, withSeconds = false): string {
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return parsed.toLocaleString(language, {
    dateStyle: "short",
    timeStyle: withSeconds ? "medium" : "short"
  });
}

export function outputFormatForDeliverables(exportSrt: boolean, exportText: boolean): OutputFormat {
  if (exportSrt && exportText) return "both";
  return exportText ? "text" : "srt";
}

export function transcriptionModelLabel(provider: ProviderId): string {
  if (provider === "azure") {
    const azure = TRANSCRIPTION_MODEL_CATALOG.azure;
    return `(${azure.transcription} · ${azure.api} ${azure.apiVersion})`;
  }
  const local = TRANSCRIPTION_MODEL_CATALOG.local;
  return `(${local.vad} · ${local.transcription} · ${local.alignment})`;
}

export function channelPositionLabel(channelIndex: number, channels: number, channelLayout: string): string {
  const normalized = channelLayout.toLowerCase();
  const positions = normalized === "stereo" || channels === 2
    ? ["L", "R"]
    : normalized.includes("5.1(side)")
      ? ["FL", "FR", "FC", "LFE", "SL", "SR"]
      : normalized.includes("5.1") || channels === 6
        ? ["FL", "FR", "FC", "LFE", "BL", "BR"]
        : normalized.includes("7.1") || channels === 8
          ? ["FL", "FR", "FC", "LFE", "BL", "BR", "SL", "SR"]
          : [];
  return positions[channelIndex] ?? `CH${channelIndex + 1}`;
}

export interface SubtitlePreview {
  lines: string[];
  cueCount: number;
  visibleText: string;
  cues: Array<{ lines: string[]; text: string }>;
}

/** Uses the production compositor so the preview shows one real cue, not a forced wrap. */
export function buildSubtitlePreview(text: string, maxCharactersPerLine: number, maxLines: number): SubtitlePreview {
  const tokens = text.trim().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return { lines: [], cueCount: 0, visibleText: "", cues: [] };

  const words = tokens.map((token, index) => ({
    text: token,
    startMs: index * 380,
    endMs: index * 380 + 300
  }));
  const composition = composeSubtitles(words, {
    maxCharactersPerLine,
    maxLines,
    mediaDurationMs: words.at(-1)!.endMs + 1_000
  });
  const cue = composition.cues[0];
  return {
    lines: cue?.lines ?? [],
    cueCount: composition.cues.length,
    visibleText: cue?.text ?? "",
    cues: composition.cues.map((item) => ({ lines: item.lines, text: item.text }))
  };
}
