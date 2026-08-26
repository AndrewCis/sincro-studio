import { errorCodeFromWorker, sincroError } from "./errors.js";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import {
  findPythonExecutable,
  huggingFaceCacheDirectory,
  workerScriptPath
} from "../../../packages/platform-core/src/index.js";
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
  /** Cuántos términos del glosario se protegieron y cuántos cues hubo que rehacer sin marcas. */
  protectedTerms: number;
  retriedCues: number;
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
  /**
   * Los términos del glosario que no se traducen. Vienen ya derivados —el `to` de cada entrada— para
   * que este módulo no tenga que saber cómo está escrito un glosario. Ver `glossaryTranslationTerms`.
   */
  protectedTerms?: string[];
  outputFormat: OutputFormat;
  forceSrt?: boolean;
  outputDirectory: string;
  workDirectory: string;
  signal?: AbortSignal;
  onProgress: (event: TranslationProgress) => void;
}

/**
 * Traduce y, si el worker falla con un código conocido, lo etiqueta.
 *
 * El proveedor ya reintenta solo con un modelo más pequeño cuando puede (ver `LocalTranslationProvider`);
 * cuando llega aquí un error es que ya no había salida automática, y entonces lo único que queda es
 * decirle a la persona qué hacer, en su idioma.
 */
async function traducirConCodigo(
  provider: LocalTranslationProvider,
  request: Parameters<LocalTranslationProvider["translate"]>[0]
): Promise<Awaited<ReturnType<LocalTranslationProvider["translate"]>>> {
  try {
    return await provider.translate(request);
  } catch (error: unknown) {
    const codigo = errorCodeFromWorker((error as { code?: string | null } | null)?.code ?? null);
    if (codigo) throw sincroError(codigo, error instanceof Error ? error.message : String(error));
    throw error;
  }
}

export async function runDesktopTranslation(
  options: RunDesktopTranslationOptions
): Promise<DesktopTranslationResult | null> {
  if (!options.targetLanguage) return null;
  const sourceLanguage = transcriptionLocaleToTranslationLanguage(options.locale);
  const baseName = `${options.providerName}.${options.targetLanguage}`;
  const srtPath = options.outputFormat === "text" && !options.forceSrt ? null : join(options.outputDirectory, `${baseName}.srt`);
  const textPath = options.outputFormat === "srt" ? null : join(options.outputDirectory, `${baseName}.txt`);

  // El mismo arreglo que en `local-job.ts`: el intérprete y el script se buscan donde están de
  // verdad, no relativos al directorio de trabajo, que instalada la aplicación no apunta al proyecto.
  const pythonPath = await findPythonExecutable();
  if (!pythonPath) {
    throw sincroError("engine_missing", "No se encontró el motor local en este equipo. Instálalo desde Configuración → Modelos."
    );
  }
  process.env.HF_HOME ??= huggingFaceCacheDirectory();
  const provider = new LocalTranslationProvider({
    pythonPath,
    workerPath: workerScriptPath("translator")
  });
  const artifactDirectory = join(options.workDirectory, "translation", baseName);
  await Promise.all([
    mkdir(artifactDirectory, { recursive: true }),
    mkdir(options.outputDirectory, { recursive: true })
  ]);
  const translated = await traducirConCodigo(provider, {
    texts: options.sourceComposition.cues.map((cue) => cue.text),
    ...(options.protectedTerms?.length ? { protectedTerms: options.protectedTerms } : {}),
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
      // El archivo que acompaña la entrega tiene que poder responder «¿se respetaron mis términos?»
      // meses después. Un reintento alto significa que en ese par de idiomas no se respetaron.
      protectedTerms: translated.protectedTerms ?? 0,
      protectedMarks: translated.protectedMarks ?? 0,
      retriedCues: translated.retriedCues ?? 0,
      warnings: output.composition.warnings
    }, null, 2)}\n`, "utf8")
  ];
  if (srtPath) writes.push(writeFile(srtPath, output.composition.srt, "utf8"));
  if (textPath) writes.push(writeFile(textPath, output.text ? `${output.text}\n` : "", "utf8"));
  await Promise.all(writes);
  return {
    targetLanguage: options.targetLanguage,
    protectedTerms: translated.protectedTerms ?? 0,
    retriedCues: translated.retriedCues ?? 0,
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
