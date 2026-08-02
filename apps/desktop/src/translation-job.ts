import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { LocalTranslationProvider, type TranslationProgress } from "../../../packages/providers/src/index.js";
import type { CompositionResult, SubtitleConfig } from "../../../packages/subtitle-core/src/index.js";
import {
  composeTranslatedSubtitles,
  transcriptionLocaleToTranslationLanguage,
  type LocalTranslationProfile,
  type TranslationLanguage
} from "../../../packages/translation-core/src/index.js";
import type { OutputFormat } from "./contracts.js";

export interface DesktopTranslationResult {
  targetLanguage: TranslationLanguage;
  srtPath: string | null;
  textPath: string | null;
  elapsedMs: number;
  peakVramMiB: number | null;
  cueCount: number;
  warningCount: number;
  resumedItems: number;
  model: string;
  profile: LocalTranslationProfile;
  fallbackReason: string | null;
}

export interface RunDesktopTranslationOptions {
  providerName: "local" | "azure";
  locale: string;
  targetLanguage: TranslationLanguage | null;
  translationProfile?: LocalTranslationProfile;
  sourceComposition: CompositionResult;
  subtitleConfig: SubtitleConfig;
  outputFormat: OutputFormat;
  forceSrt?: boolean;
  outputDirectory: string;
  workDirectory: string;
  signal?: AbortSignal;
  onProgress: (event: TranslationProgress) => void;
}

export async function runDesktopTranslation(
  options: RunDesktopTranslationOptions
): Promise<DesktopTranslationResult | null> {
  if (!options.targetLanguage) return null;
  const sourceLanguage = transcriptionLocaleToTranslationLanguage(options.locale);
  const baseName = `${options.providerName}.${options.targetLanguage}`;
  const srtPath = options.outputFormat === "text" && !options.forceSrt ? null : join(options.outputDirectory, `${baseName}.srt`);
  const textPath = options.outputFormat === "srt" ? null : join(options.outputDirectory, `${baseName}.txt`);

  const repoRoot = resolve(process.env.SINCRO_REPO_ROOT ?? process.cwd());
  const pythonPath = process.env.SINCRO_PYTHON
    ?? join(repoRoot, ".venv", process.platform === "win32" ? "Scripts\\python.exe" : "bin/python");
  process.env.HF_HOME ??= join(repoRoot, "workers", "local-asr", ".cache", "huggingface");
  const provider = new LocalTranslationProvider({ pythonPath });
  const artifactDirectory = join(options.workDirectory, "translation", baseName);
  await Promise.all([
    mkdir(artifactDirectory, { recursive: true }),
    mkdir(options.outputDirectory, { recursive: true })
  ]);
  const translated = await provider.translate({
    texts: options.sourceComposition.cues.map((cue) => cue.text),
    sourceLanguage,
    targetLanguage: options.targetLanguage,
    profile: options.translationProfile ?? "auto",
    artifactDirectory,
    ...(options.signal ? { signal: options.signal } : {}),
    onProgress: options.onProgress
  });
  const output = composeTranslatedSubtitles(
    options.sourceComposition,
    translated.translations,
    options.subtitleConfig
  );
  const writes: Promise<void>[] = [
    writeFile(join(options.outputDirectory, `${baseName}.translation.json`), `${JSON.stringify({
      sourceLanguage,
      targetLanguage: options.targetLanguage,
      model: translated.model,
      backend: translated.backend,
      profile: translated.profile,
      fallbackReason: translated.fallbackReason,
      elapsedMs: translated.elapsedMs,
      peakVramMiB: translated.peakVramMiB,
      resumedItems: translated.resumedItems,
      sourceCueCount: options.sourceComposition.cues.length,
      translatedCueCount: output.composition.cues.length,
      warnings: output.composition.warnings
    }, null, 2)}\n`, "utf8")
  ];
  if (srtPath) writes.push(writeFile(srtPath, output.composition.srt, "utf8"));
  if (textPath) writes.push(writeFile(textPath, output.text ? `${output.text}\n` : "", "utf8"));
  await Promise.all(writes);
  return {
    targetLanguage: options.targetLanguage,
    srtPath,
    textPath,
    elapsedMs: translated.elapsedMs,
    peakVramMiB: translated.peakVramMiB,
    cueCount: output.composition.cues.length,
    warningCount: output.composition.warnings.length,
    resumedItems: translated.resumedItems,
    model: translated.model,
    profile: translated.profile,
    fallbackReason: translated.fallbackReason
  };
}
