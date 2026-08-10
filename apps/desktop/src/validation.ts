import type { StartLocalJobRequest } from "./contracts.js";
import {
  isLocalTranslationProfile,
  isTranslationLanguage
} from "../../../packages/translation-core/src/index.js";
import {
  FRAME_RATE_RANGE,
  isMinGapMode,
  isUsableFrameRate,
  MIN_GAP_RANGE_MS
} from "../../../packages/subtitle-core/src/index.js";

export const SUPPORTED_LOCALES: StartLocalJobRequest["locale"][] = [
  "es-EC", "es-ES", "es-MX", "en-US", "fr-FR", "de-DE", "it-IT", "pt-BR", "ja-JP", "ko-KR", "zh-CN"
];

export function validateStartLocalJobRequest(value: unknown): StartLocalJobRequest {
  if (!value || typeof value !== "object") throw new TypeError("Solicitud de trabajo inválida.");
  const request = value as Partial<StartLocalJobRequest>;
  if (request.provider !== "local" && request.provider !== "azure") throw new TypeError("El proveedor no es válido.");
  if (typeof request.sourcePath !== "string" || request.sourcePath.length === 0) throw new TypeError("Falta el archivo fuente.");
  if (request.sourceUrl !== null && (typeof request.sourceUrl !== "string" || !request.sourceUrl.startsWith("https://"))) {
    throw new TypeError("El enlace de origen no es válido.");
  }
  if (!Number.isInteger(request.trackOrdinal) || Number(request.trackOrdinal) < 0) throw new TypeError("La pista no es válida.");
  if (request.channelIndex !== null && (!Number.isInteger(request.channelIndex) || Number(request.channelIndex) < 0 || Number(request.channelIndex) > 63)) {
    throw new TypeError("El canal de audio no es válido.");
  }
  if (!SUPPORTED_LOCALES.includes(request.locale as StartLocalJobRequest["locale"])) throw new TypeError("El idioma no es válido.");
  if (request.startSeconds !== undefined && (!Number.isFinite(request.startSeconds) || Number(request.startSeconds) < 0 || Number(request.startSeconds) > 86_400)) {
    throw new RangeError("El inicio debe estar entre 0 y 24 horas.");
  }
  if (!Number.isFinite(request.durationSeconds) || Number(request.durationSeconds) <= 0 || Number(request.durationSeconds) > 86_400) {
    throw new RangeError("La duración debe estar entre 1 segundo y 24 horas.");
  }
  if (!Number.isInteger(request.charactersPerLine) || Number(request.charactersPerLine) < 1 || Number(request.charactersPerLine) > 80) {
    throw new RangeError("Los caracteres por línea deben estar entre 1 y 80.");
  }
  if (!Number.isInteger(request.maxLines) || Number(request.maxLines) < 1 || Number(request.maxLines) > 4) {
    throw new RangeError("Las líneas por cue deben estar entre 1 y 4.");
  }
  // Ausente significa «trabajo encolado antes de P1-18»: se compone con el valor por defecto.
  // Presente sí se valida, porque un valor absurdo se comería la duración de todos los cues.
  if (
    request.minGapMs !== undefined
    && (
      !Number.isInteger(request.minGapMs)
      || Number(request.minGapMs) < MIN_GAP_RANGE_MS.minimum
      || Number(request.minGapMs) > MIN_GAP_RANGE_MS.maximum
    )
  ) {
    throw new RangeError(
      `La separación entre cues debe estar entre ${MIN_GAP_RANGE_MS.minimum} y ${MIN_GAP_RANGE_MS.maximum} milisegundos.`
    );
  }
  // Igual que arriba: ausente es un trabajo anterior a los modos y se resuelve por sus milisegundos.
  if (request.minGapMode !== undefined && !isMinGapMode(request.minGapMode)) {
    throw new TypeError("El modo de separación entre cues no es válido.");
  }
  // Null es «no hay cadencia forzada», que es legítimo incluso en el modo de cadencia de proyecto:
  // ahí se degrada a la del medio. Lo que no se acepta es un número imposible.
  if (
    request.projectFrameRate !== undefined
    && request.projectFrameRate !== null
    && !isUsableFrameRate(request.projectFrameRate)
  ) {
    throw new RangeError(
      `La cadencia del proyecto debe estar entre ${FRAME_RATE_RANGE.minimum} y ${FRAME_RATE_RANGE.maximum} fotogramas por segundo.`
    );
  }
  if (request.outputFormat !== "srt" && request.outputFormat !== "text" && request.outputFormat !== "both") {
    throw new TypeError("El formato de salida no es valido.");
  }
  if (request.translationTarget !== null && !isTranslationLanguage(request.translationTarget)) {
    throw new TypeError("El idioma de traducción no es válido.");
  }
  if (request.translationProfile !== undefined && !isLocalTranslationProfile(request.translationProfile)) {
    throw new TypeError("El perfil de traducción local no es válido.");
  }
  if (!request.exportSettings || typeof request.exportSettings !== "object") {
    throw new TypeError("Falta la configuración de exportación.");
  }
  if (request.exportSettings.destination !== "sincro-folder" && request.exportSettings.destination !== "source-folder") {
    throw new TypeError("La carpeta de exportación no es válida.");
  }
  if (typeof request.exportSettings.embedSubtitles !== "boolean") {
    throw new TypeError("La opción de integrar subtítulos no es válida.");
  }
  if (request.exportSettings.exportSrt !== undefined && typeof request.exportSettings.exportSrt !== "boolean") {
    throw new TypeError("La opción de exportar SRT no es válida.");
  }
  if (request.exportSettings.exportText !== undefined && typeof request.exportSettings.exportText !== "boolean") {
    throw new TypeError("La opción de exportar texto no es válida.");
  }
  const exportSrt = request.exportSettings.exportSrt ?? request.outputFormat !== "text";
  const exportText = request.exportSettings.exportText ?? request.outputFormat !== "srt";
  if (!exportSrt && !exportText && !request.exportSettings.embedSubtitles) {
    throw new TypeError("Selecciona al menos un entregable.");
  }
  return request as StartLocalJobRequest;
}
