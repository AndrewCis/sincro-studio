import { sincroError } from "./errors.js";
import type {
  DesktopQcEvaluateRequest,
  DesktopQcExportFormat,
  DesktopQcExportRequest,
  DesktopStudioCue,
  StartLocalJobRequest
} from "./contracts.js";
import {
  isLocalTranslationProfile,
  isTranslationLanguage
} from "../../../packages/translation-core/src/index.js";
import { isTranscriptionPrecision } from "../../../packages/provider-contracts/src/index.js";
import { MAXIMUM_TRANSLATION_TARGETS } from "./translation-targets.js";
import { MAXIMUM_GLOSSARY_ENTRIES, MAXIMUM_GLOSSARY_TERM_LENGTH } from "../../../packages/subtitle-core/src/glossary.js";
import {
  FRAME_RATE_RANGE,
  isMinGapMode,
  isQcCode,
  isQcSeverity,
  isUsableFrameRate,
  joinTokens,
  MIN_GAP_RANGE_MS,
  neutralizeQcControlCharacters,
  QC_CODES,
  qcDocumentLabel,
  qcTimecodeFormat,
  qcReportDeclarations,
  usableQcMediaDurationMs,
  validateQcProfile,
  type QcCode,
  type QcFrameRate,
  type QcIssue,
  type QcIssueSeverity,
  type QcLimits,
  type QcMeasurementUnit,
  type QcProfile,
  type QcReport,
  type QcSeverityMap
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
  /**
   * La lista de idiomas (P1-05). **Ausente sigue significando «lo que diga `translationTarget`»**,
   * que es lo que trae un trabajo encolado antes de esta versión: por eso se valida sólo si viene, y
   * por eso la forma vieja de arriba no se toca.
   *
   * Presente sí se comprueba entera. Un idioma que este programa no conoce se quedaría dentro del
   * worker sin traducir nada, y una lista sin tope deja pedir en dos clics algo que son ocho pasadas
   * completas del modelo sobre todos los cues: una noche entera de acelerador.
   *
   * Se cuenta lo que llega, sin quitar repetidos antes: quien pida nueve idiomas está pidiendo más
   * de lo que se admite, y ocho de ellos iguales no lo convierte en una petición razonable. Quitar
   * repetidos es lo que hace `translationTargetsOf` al ejecutar, y ahí sí, porque entonces ya se
   * aceptó el trabajo.
   */
  if (request.translationTargets !== undefined) {
    if (!Array.isArray(request.translationTargets)) {
      throw new TypeError("Los idiomas de traducción no son válidos.");
    }
    if (request.translationTargets.length > MAXIMUM_TRANSLATION_TARGETS) {
      throw new RangeError(`Un trabajo admite ${MAXIMUM_TRANSLATION_TARGETS} idiomas de traducción como máximo.`);
    }
    for (const idioma of request.translationTargets) {
      if (!isTranslationLanguage(idioma)) throw new TypeError("El idioma de traducción no es válido.");
    }
  }
  if (request.translationProfile !== undefined && !isLocalTranslationProfile(request.translationProfile)) {
    throw new TypeError("El perfil de traducción local no es válido.");
  }
  // Ausente es «trabajo encolado antes de que la precisión existiera»: se reanuda con la de fábrica.
  // Presente sí se valida, porque una precisión que el motor no conoce detendría el trabajo dentro
  // del worker, después de haber extraído el audio y con el usuario esperando.
  if (request.precision !== undefined && !isTranscriptionPrecision(request.precision)) {
    throw new TypeError("La precisión del motor local no es válida.");
  }
  if (request.precisionFallback !== undefined && typeof request.precisionFallback !== "boolean") {
    throw new TypeError("La opción de bajar la precisión no es válida.");
  }
  if (
    request.launchedFrom !== undefined
    && request.launchedFrom !== "app"
    && request.launchedFrom !== "davinci-resolve"
    && request.launchedFrom !== "adobe-premiere-pro"
  ) {
    throw new TypeError("El origen del trabajo no es válido.");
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
  /**
   * El glosario (P1-04). Se valida entrada a entrada porque lo escribe una persona y llega por el
   * puente: el tipo describe lo que se espera, no lo que llega.
   *
   * **Un término vacío se rechaza y un destino vacío no**: el destino vacío es la forma de borrar
   * una muletilla, y es deliberado; un origen vacío casaría con todo.
   */
  if (request.glossary !== undefined) {
    if (!Array.isArray(request.glossary)) throw new TypeError("El glosario no es válido.");
    if (request.glossary.length > MAXIMUM_GLOSSARY_ENTRIES) {
      throw new RangeError(`El glosario admite ${MAXIMUM_GLOSSARY_ENTRIES} términos como máximo.`);
    }
    for (const entrada of request.glossary) {
      if (typeof entrada !== "object" || entrada === null) throw new TypeError("El glosario no es válido.");
      const { from, to, caseSensitive } = entrada as unknown as Record<string, unknown>;
      if (typeof from !== "string" || from.trim().length === 0) {
        throw new TypeError("Un término del glosario no tiene qué buscar.");
      }
      if (typeof to !== "string") throw new TypeError("Un término del glosario no tiene reemplazo.");
      if (from.length > MAXIMUM_GLOSSARY_TERM_LENGTH || to.length > MAXIMUM_GLOSSARY_TERM_LENGTH) {
        throw new RangeError(`Un término del glosario pasa de ${MAXIMUM_GLOSSARY_TERM_LENGTH} caracteres.`);
      }
      if (caseSensitive !== undefined && typeof caseSensitive !== "boolean") {
        throw new TypeError("La distinción de mayúsculas del glosario no es válida.");
      }
    }
  }

  /**
   * Los formatos profesionales (P1-16). Se validan uno a uno y no como grupo porque cada uno es una
   * casilla independiente en la interfaz, y porque `undefined` tiene que seguir significando «no» para
   * un trabajo encolado antes de que existieran.
   */
  for (const [campo, etiqueta] of [
    ["exportTtml", "TTML"],
    ["exportItt", "iTT"],
    ["exportStl", "EBU-STL"],
    ["exportAss", "ASS"],
    ["exportAudio", "la pista de audio"]
  ] as const) {
    const valor = request.exportSettings[campo];
    if (valor !== undefined && typeof valor !== "boolean") {
      throw new TypeError(`La opción de exportar ${etiqueta} no es válida.`);
    }
  }
  const cadencia = request.exportSettings.deliveryFrameRate;
  if (cadencia !== undefined && cadencia !== null && !isUsableFrameRate(cadencia)) {
    throw new TypeError("La cadencia de entrega no es válida.");
  }

  const exportSrt = request.exportSettings.exportSrt ?? request.outputFormat !== "text";
  const exportText = request.exportSettings.exportText ?? request.outputFormat !== "srt";
  const profesionales = Boolean(request.exportSettings.exportTtml)
    || Boolean(request.exportSettings.exportItt)
    || Boolean(request.exportSettings.exportStl)
    || Boolean(request.exportSettings.exportAss);
  /**
   * La pista de audio cuenta como entregable **por sí sola**: no sale de la transcripción sino del
   * medio, así que pedir sólo el audio es una petición legítima y no un descuido.
   */
  const audio = Boolean(request.exportSettings.exportAudio);
  if (!exportSrt && !exportText && !request.exportSettings.embedSubtitles && !profesionales && !audio) {
    throw sincroError("no_deliverable_selected", "Selecciona al menos un entregable.");
  }
  /**
   * Y un entregable profesional sin SRT no se puede servir: los tres se escriben **a partir del SRT
   * entregado**, que es lo que garantiza que todos lleven los mismos cues. Se dice aquí, antes de
   * transcribir, y no al final de una hora de trabajo.
   */
  if (profesionales && !exportSrt) {
    throw sincroError("professional_needs_srt", "Los formatos profesionales se escriben a partir del SRT: márcalo también.");
  }
  return request as StartLocalJobRequest;
}

/**
 * Control de calidad (P1-14): lo que llega del renderer para medir y para exportar.
 *
 * El puente entrega `unknown` y el tipo de `window.sincro` sólo describe la forma que se espera, no
 * la que llega: quien escribe la interfaz obtiene verde en compilación y aquí puede aparecer
 * cualquier cosa. Y el informe no es un dato interno cualquiera: es el documento que el usuario
 * **envía a su cliente**, así que un campo malformado no puede convertirse en una celda vacía dentro
 * de él.
 */

/** El mismo tope que el reconformado: son documentos de subtítulos, no bases de datos. */
const MAXIMUM_QC_CUES = 250_000;
const MAXIMUM_QC_ISSUES = 500_000;
const MAXIMUM_QC_TEXT = 20_000;
const MAXIMUM_QC_LINES = 200;

/**
 * Los juegos cerrados de valores, escritos como `Record` y no como lista **a propósito**.
 *
 * Una lista con `satisfies` acepta quedarse corta —sobra un elemento, nunca falta—, mientras que un
 * `Record` completo rompe la compilación en cuanto el tipo gana un valor nuevo. Es la misma regla
 * que `QcSeverityMap` sigue con los códigos de aviso: si mañana hay una advertencia más, esto deja
 * de compilar en vez de descartarla en silencio dentro del documento que se entrega.
 *
 * **La pertenencia se comprueba con `Object.hasOwn` y nunca con `in`.** `in` recorre la cadena de
 * prototipos, así que `"__proto__" in QC_EXPORT_FORMATS` —o `"toString"`, o `"constructor"`— era
 * `true` y esos cinco nombres heredados pasaban por valores válidos: acababan en la columna de
 * unidad del CSV entregado, en la fila de advertencias y en el formato de exportación, que decide la
 * extensión que se propone en el diálogo de guardado.
 *
 * Las advertencias del informe ya no necesitan su juego: dejaron de leerse de la carga y se derivan
 * enteras del perfil, la duración del medio y la cadencia. Ver `validateQcReport`.
 */
const QC_MEASUREMENT_UNITS: Record<QcMeasurementUnit, true> = {
  characters: true,
  lines: true,
  "characters-per-second": true,
  milliseconds: true,
  none: true
};

const QC_TIMECODE_FORMATS: Record<QcReport["timecodeFormat"], true> = {
  "smpte-nondrop": true,
  "smpte-nondrop-hfr": true,
  milliseconds: true
};

const QC_EXPORT_FORMATS: Record<DesktopQcExportFormat, true> = { csv: true, pdf: true, json: true };

function qcObject(value: unknown, message: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new TypeError(message);
  return value as Record<string, unknown>;
}

function qcFiniteNumber(value: unknown, message: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) throw new TypeError(message);
  return value;
}

/**
 * Un texto que va a entrar en el informe, con los caracteres de control ya neutralizados.
 *
 * Se limpia **aquí, donde el texto entra**, y no sólo al pintar el PDF: `escapeHtml` cierra esa vía,
 * pero el CSV es la otra y es justo el archivo que el usuario **envía a su cliente**. Un NUL o un ESC
 * crudos de un SRT ajeno acababan tal cual en la columna del texto, y un NUL crudo basta para que
 * varias herramientas traten el archivo entregado como binario y se nieguen a abrirlo.
 *
 * El juego de caracteres y la sustitución uno a uno por U+FFFD están en
 * `neutralizeQcControlCharacters`, que es la misma que aplican ahora el nombre del documento y el
 * del perfil: eran las otras dos puertas por las que un control llegaba crudo al CSV, y ninguna de
 * las dos pasa por aquí.
 */
function qcText(value: unknown, message: string): string {
  if (typeof value !== "string") throw new TypeError(message);
  if (value.length > MAXIMUM_QC_TEXT) throw new RangeError(message);
  return neutralizeQcControlCharacters(value);
}

/**
 * El mismo texto con los espacios colapsados. Sólo sirve para comparar; no se guarda nada de esto.
 *
 * Los tres productores de cues del programa escriben lo mismo con separadores distintos: `buildCues`
 * y `parseSrt` unen las líneas con un espacio y el estudio parte el texto por los saltos de línea.
 * Colapsar borra exactamente esa diferencia y deja a la vista la que importa, que son las palabras.
 */
function qcCollapsedText(value: string): string {
  return value.replace(/\s+/gu, " ").trim();
}

/**
 * Los cues que se van a medir.
 *
 * **No se exige que duren nada.** Un cue con `endMs <= startMs` es justo lo que el código `duration`
 * existe para reportar, así que rechazarlo aquí —como sí hace el reconformado, que necesita un
 * intervalo con el que trabajar— dejaría fuera de la medida el documento que más falta la necesita.
 *
 * El número de cue del informe es su posición en lo que se envió, no el identificador que trajera el
 * renderer: así el número que el cliente lee en el informe es el mismo que el usuario tiene delante.
 *
 * **Las líneas se exigen, no se suplen.** Sustituir por `[]` unas líneas ausentes o mal formadas era
 * el aval falso de siempre con otra ropa: el informe seguía declarando `line_too_long` y ahora
 * también `too_many_lines` como comprobados, y un cue con una línea de 119 caracteres bajo un perfil
 * de 42 salía con cero incidencias. Descartar las que sobraran por encima del tope tenía el mismo
 * problema desde que se cuentan: recortar la lista es falsear la medida. Es la misma exigencia que
 * ya se le hacía a `text`.
 *
 * **Y una lista vacía es lo mismo que una lista ausente**, aunque el tipo la deje pasar: los dos
 * códigos que miden por línea recorren `cue.lines`, así que sobre cero líneas no miden nada y el cue
 * sale limpio con las dos comprobaciones declaradas en verde. No es un caso teórico ni exótico: era
 * la carga que firmaba el aval falso —`lines: []` con 119 caracteres de texto bajo un perfil de 42—.
 * Ninguna de las tres fuentes de cues del programa produce un cue sin líneas: `parseSrt` descarta el
 * bloque que no tiene ninguna, `buildCues` siempre envuelve al menos una y el estudio parte el texto
 * por los saltos de línea, que devuelve una línea incluso sobre el texto vacío.
 *
 * **Las líneas y el texto tienen que decir lo mismo.** Es el caso hermano y hacía falta decidirlo:
 * las medidas por línea —longitud y recuento— leen `cue.lines` y la velocidad de lectura lee
 * `cue.text`, así que con `lines: ["ok"]` y 119 caracteres de texto el informe mide dos documentos
 * distintos y ninguno de los dos existe. Lo que se exige es lo único que las tres fuentes garantizan
 * y lo único que importa: las mismas palabras. El separador no cuenta —unas unen con espacio y el
 * estudio con salto de línea— y por eso se comparan con los espacios colapsados; lo que no se admite
 * es que sobre o falte texto en un lado. Se rechaza en vez de recomponer el que falte, porque un cue
 * que llega descuadrado es un error de quien lo envía y adivinar cuál de los dos vale sería elegir
 * por él qué documento se mide.
 */
export function validateQcCues(value: unknown): DesktopStudioCue[] {
  if (!Array.isArray(value)) throw new TypeError("Los subtítulos que se van a medir no son válidos.");
  if (value.length > MAXIMUM_QC_CUES) throw new RangeError("Hay demasiados subtítulos para medir.");
  return value.map((candidate, index) => {
    const cue = qcObject(candidate, `El subtítulo ${index + 1} no es válido.`);
    const startMs = qcFiniteNumber(cue.startMs, `Los tiempos del subtítulo ${index + 1} no son válidos.`);
    const endMs = qcFiniteNumber(cue.endMs, `Los tiempos del subtítulo ${index + 1} no son válidos.`);
    if (startMs < 0 || endMs < 0) throw new TypeError(`Los tiempos del subtítulo ${index + 1} no son válidos.`);
    const rawLines = cue.lines;
    if (!Array.isArray(rawLines)) throw new TypeError(`Las líneas del subtítulo ${index + 1} no son válidas.`);
    if (rawLines.length > MAXIMUM_QC_LINES) throw new RangeError(`El subtítulo ${index + 1} tiene demasiadas líneas.`);
    const lines = rawLines.map((line) => qcText(line, `Las líneas del subtítulo ${index + 1} no son válidas.`));
    // El texto se comprueba antes que la coherencia para que un texto ausente o gigante siga
    // diciendo lo que le pasa: enterarse por «no coinciden» sería mandar a mirar el sitio que no es.
    const text = qcText(cue.text, `El texto del subtítulo ${index + 1} no es válido.`);
    if (lines.length === 0) throw new TypeError(`El subtítulo ${index + 1} no tiene líneas.`);
    /**
     * **Se unen con la misma regla con la que el compositor las escribió**, y por eso `joinTokens`
     * en vez de `join(" ")`.
     *
     * Aquí ponía `lines.join(" ")`, que era correcto mientras el compositor unía todo con espacios.
     * Desde P1-20 no lo hace: en chino y japonés une sin espacio, porque esas escrituras no separan
     * palabras. Con la unión vieja, el `text` de un cue CJK de dos líneas nunca coincidía con sus
     * líneas y esta comprobación lanzaba «no coinciden con su texto» **a todo usuario chino o
     * japonés**, en el estudio y al abrir un SRT ajeno.
     *
     * Lo cazó la lente de consistencia de la tanda del 23 de agosto de 2026, y es el fallo que el
     * paralelismo introduce: el agente que cambió el compositor no podía ver este archivo, y ninguna
     * prueba de las que había mezclaba CJK con validación.
     */
    if (qcCollapsedText(joinTokens(lines)) !== qcCollapsedText(text)) {
      throw new TypeError(`Las líneas del subtítulo ${index + 1} no coinciden con su texto.`);
    }
    return {
      id: index + 1,
      startMs: Math.round(startMs),
      endMs: Math.round(endMs),
      text,
      lines,
      warningCodes: [],
      manuallyEdited: cue.manuallyEdited === true,
      // Se conserva la marca que traiga, pero **no cambia nada de lo que se mide** (P1-03): medir es
      // comprobar el documento contra el perfil, y que alguien lo haya mirado no altera un límite.
      reviewed: cue.reviewed === true
    };
  });
}

/** La cadencia con la que salen los códigos de tiempo. `null` es «no se conoce», que es legítimo. */
export function validateQcFrameRate(value: unknown): QcFrameRate | null {
  if (value === null || value === undefined) return null;
  const source = qcObject(value, "La cadencia no es válida.");
  if (!isUsableFrameRate(source.fps)) {
    throw new RangeError(
      `La cadencia debe estar entre ${FRAME_RATE_RANGE.minimum} y ${FRAME_RATE_RANGE.maximum} fotogramas por segundo.`
    );
  }
  const numerator = source.numerator;
  const denominator = source.denominator;
  if (numerator === undefined && denominator === undefined) return { fps: source.fps };
  // La fracción exacta viaja entera o no viaja: media fracción no es una cadencia, y el núcleo la
  // descartaría igualmente. Se rechaza aquí para que el error diga qué llegó mal.
  if (
    typeof numerator !== "number" || typeof denominator !== "number"
    || !Number.isFinite(numerator) || !Number.isFinite(denominator)
    || numerator <= 0 || denominator <= 0
  ) {
    throw new TypeError("La fracción de la cadencia no es válida.");
  }
  return { fps: source.fps, numerator, denominator };
}

export function validateQcEvaluateRequest(value: unknown): DesktopQcEvaluateRequest {
  const source = qcObject(value, "La solicitud de control de calidad no es válida.");
  if (typeof source.profileId !== "string" || source.profileId.length === 0) {
    throw new TypeError("Falta el perfil con el que medir.");
  }
  const mediaDurationMs = source.mediaDurationMs;
  if (mediaDurationMs !== undefined && (typeof mediaDurationMs !== "number" || !Number.isFinite(mediaDurationMs))) {
    throw new TypeError("La duración del medio no es válida.");
  }
  const documentName = source.documentName;
  if (documentName !== undefined && typeof documentName !== "string") {
    throw new TypeError("El nombre del documento no es válido.");
  }
  return {
    profileId: source.profileId,
    cues: validateQcCues(source.cues),
    ...(mediaDurationMs === undefined ? {} : { mediaDurationMs }),
    ...(source.frameRate === undefined ? {} : { frameRate: validateQcFrameRate(source.frameRate) }),
    // Invariante 8 otra vez y no por desconfianza del renderer: `qcDocumentLabel` es donde no se
    // puede olvidar, y aquí es donde el nombre entra al proceso principal.
    ...(documentName === undefined ? {} : { documentName: qcDocumentLabel(documentName) })
  };
}

function qcLimits(value: unknown): QcLimits {
  const source = qcObject(value, "Los límites del perfil no son válidos.");
  const read = (key: keyof QcLimits): number =>
    qcFiniteNumber(source[key], "Los límites del perfil no son válidos.");
  return {
    maxCharactersPerLine: read("maxCharactersPerLine"),
    maxLines: read("maxLines"),
    minDurationMs: read("minDurationMs"),
    maxDurationMs: read("maxDurationMs"),
    maxCharactersPerSecond: read("maxCharactersPerSecond"),
    minGapMs: read("minGapMs")
  };
}

function qcSeverityMap(value: unknown): QcSeverityMap {
  const source = qcObject(value, "La severidad del perfil no es válida.");
  const severity: Partial<Record<QcCode, QcSeverityMap[QcCode]>> = {};
  for (const code of QC_CODES) {
    const stored = source[code];
    if (!isQcSeverity(stored)) throw new TypeError(`La severidad del código ${code} no es válida.`);
    severity[code] = stored;
  }
  return severity as QcSeverityMap;
}

/**
 * Un perfil tal y como viaja dentro de un informe.
 *
 * Se valida con `validateQcProfile`, el mismo control que se aplica al guardarlo, porque el informe
 * enumera los límites del perfil como parte de lo que afirma: un perfil imposible ahí dentro
 * publicaría un límite con el que nadie pudo medir. No se normaliza como perfil del usuario —eso
 * rechazaría los de fábrica, que son precisamente los que más se exportan— y el nombre puede venir
 * ya traducido por la interfaz, que es lo previsto.
 */
export function validateQcProfilePayload(value: unknown): QcProfile {
  const source = qcObject(value, "El perfil del informe no es válido.");
  if (typeof source.id !== "string" || typeof source.name !== "string") {
    throw new TypeError("El perfil del informe no es válido.");
  }
  if (source.origin !== "factory" && source.origin !== "user") {
    throw new TypeError("El origen del perfil no es válido.");
  }
  const profile: QcProfile = {
    id: source.id,
    name: source.name,
    origin: source.origin,
    limits: qcLimits(source.limits),
    severity: qcSeverityMap(source.severity)
  };
  validateQcProfile(profile);
  return profile;
}

/**
 * Una incidencia del informe. `null` cuando el perfil apaga ese código.
 *
 * **La severidad se toma del perfil del propio informe, no de la que traiga la incidencia.** No es
 * volver a evaluar —no se mira ni un cue— sino impedir que el documento se contradiga: una fila que
 * dijera «incumplimiento» bajo un perfil que llama consejo a ese código sería una acusación que el
 * mismo archivo desmiente dos secciones más arriba.
 */
function qcIssue(value: unknown, severity: QcSeverityMap, index: number): QcIssue | null {
  const source = qcObject(value, `La incidencia ${index + 1} del informe no es válida.`);
  // El juego ancho: una incidencia del informe puede llevar un código que sólo existe en el reporte
  // —`too_many_lines`—, que `isSubtitleWarningCode` rechazaría por no ser un aviso del compositor.
  if (!isQcCode(source.code)) throw new TypeError(`El código de la incidencia ${index + 1} no es válido.`);
  const effective = severity[source.code];
  if (effective === "off") return null;
  const unit = source.unit;
  if (typeof unit !== "string" || !Object.hasOwn(QC_MEASUREMENT_UNITS, unit)) {
    throw new TypeError(`La unidad de la incidencia ${index + 1} no es válida.`);
  }
  const measure = (raw: unknown): number | null =>
    raw === null || raw === undefined ? null : qcFiniteNumber(raw, `La medida de la incidencia ${index + 1} no es válida.`);
  return {
    code: source.code,
    severity: effective,
    cueId: Math.round(qcFiniteNumber(source.cueId, `El número de cue de la incidencia ${index + 1} no es válido.`)),
    startMs: Math.round(qcFiniteNumber(source.startMs, `Los tiempos de la incidencia ${index + 1} no son válidos.`)),
    endMs: Math.round(qcFiniteNumber(source.endMs, `Los tiempos de la incidencia ${index + 1} no son válidos.`)),
    measured: measure(source.measured),
    limit: measure(source.limit),
    unit: unit as QcMeasurementUnit,
    text: qcText(source.text, `El texto de la incidencia ${index + 1} no es válido.`)
  };
}

/**
 * El informe que el renderer quiere exportar.
 *
 * Se exporta lo que se vio: aquí no se vuelve a medir ni un cue. Lo que sí se hace es dejar el
 * documento coherente consigo mismo —los recuentos se rehacen sumando las incidencias que quedan y
 * **todo lo que el informe declara sobre sí mismo se deriva** del perfil que lleva dentro, de la
 * duración del medio y de la cadencia—, porque un archivo cuya cabecera dice «0 incumplimientos»
 * sobre una tabla que lista tres es peor que no exportarlo. Para un informe salido de `evaluateQc`
 * estas derivaciones devuelven exactamente lo que ya traía.
 *
 * Los códigos apagados ya se derivaban, pero `unverifiableCodes` y las advertencias condicionales se
 * aceptaban tal y como venían, y eso era el mismo aval falso por la puerta de al lado: una carga con
 * las dos listas vacías sobre un informe con la duración del medio en `null` y `past_media` encendido
 * exportaba un documento que declaraba comprobado lo que no se pudo medir. Se derivan con
 * `qcReportDeclarations`, que es la misma función que usa `evaluateQc`, para que no haya dos verdades
 * sobre cuándo advertir.
 */
export function validateQcReport(value: unknown): QcReport {
  const source = qcObject(value, "El informe de control de calidad no es válido.");
  const profile = validateQcProfilePayload(source.profile);
  if (!Array.isArray(source.issues)) throw new TypeError("Las incidencias del informe no son válidas.");
  if (source.issues.length > MAXIMUM_QC_ISSUES) throw new RangeError("El informe tiene demasiadas incidencias para exportarse.");
  const issues: QcIssue[] = [];
  const counts: Record<QcIssueSeverity, number> = { blocking: 0, advisory: 0 };
  for (const [index, candidate] of source.issues.entries()) {
    const issue = qcIssue(candidate, profile.severity, index);
    if (!issue) continue;
    issues.push(issue);
    counts[issue.severity] += 1;
  }
  const frameRate = validateQcFrameRate(source.frameRate);
  if (typeof source.timecodeFormat !== "string" || !Object.hasOwn(QC_TIMECODE_FORMATS, source.timecodeFormat)) {
    throw new TypeError("El formato de los códigos de tiempo del informe no es válido.");
  }
  // El formato no se acepta: **se deriva**, con la misma función que lo decidió al medir.
  //
  // Se comprueba antes que sea uno de los valores del juego porque una carga malformada tiene que
  // decir qué le pasa, pero el valor que viaja al documento sale de la cadencia. Comprobar una sola
  // dirección —«sin cadencia no puede declarar SMPTE»— dejaba abiertas las otras dos: un informe a
  // más de 99 fotogramas por segundo puede declarar `smpte-nondrop` mientras el código de tiempo que
  // lleva al lado tiene un campo de tres dígitos, y quien lo cotease leería mal la última cifra.
  // Es el mismo criterio que las declaraciones de arriba: lo que el documento dice sobre sí mismo lo
  // decide quien mide, no quien exporta.
  const timecodeFormat = qcTimecodeFormat(frameRate);
  const rawMediaDurationMs = source.mediaDurationMs;
  if (rawMediaDurationMs !== null && (typeof rawMediaDurationMs !== "number" || !Number.isFinite(rawMediaDurationMs))) {
    throw new TypeError("La duración del medio del informe no es válida.");
  }
  // Un cero o un negativo no son una medida, y así los trata el núcleo: se guardan como «no se
  // conoce» en vez de publicarse en la fila `summary,media_duration_ms` de un documento que a la vez
  // declara `past_media` sin comprobar. Es la misma regla, no una parecida.
  const mediaDurationMs = usableQcMediaDurationMs(rawMediaDurationMs);
  const generatedAt = typeof source.generatedAt === "string" && Number.isFinite(Date.parse(source.generatedAt))
    ? source.generatedAt.slice(0, 64)
    : null;
  const declarations = qcReportDeclarations(profile, mediaDurationMs, frameRate);
  return {
    profile,
    documentName: qcDocumentLabel(typeof source.documentName === "string" ? source.documentName : ""),
    generatedAt,
    cueCount: Math.max(0, Math.round(qcFiniteNumber(source.cueCount, "El recuento de cues del informe no es válido."))),
    mediaDurationMs,
    frameRate,
    timecodeFormat: timecodeFormat as QcReport["timecodeFormat"],
    issues,
    counts,
    uncheckedCodes: declarations.uncheckedCodes,
    unverifiableCodes: declarations.unverifiableCodes,
    caveats: declarations.caveats
  };
}

/**
 * El nombre que se propone en el diálogo de guardado, saneado.
 *
 * No pasa por `sanitizeBaseName`, que recorta la extensión porque su entrada es el nombre de un
 * medio: aquí lo que llega ya es un tallo, y «mi.video.final-qc» se quedaría en «mi.video». Lo que
 * sí hay que quitar son los separadores —un nombre con `..\` elegiría carpeta por su cuenta— y los
 * caracteres que Windows no admite. Devuelve cadena vacía cuando no queda nada utilizable.
 */
function qcSuggestedName(value: string): string {
  const cleaned = (value.split(/[\\/]/u).at(-1) ?? "")
    .replace(/^[A-Za-z]:/u, "")
    .replace(/[<>:"|?*\u0000-\u001f]/gu, "-")
    .replace(/\s+/gu, " ")
    .slice(0, 120)
    // Limpiar los extremos va **después** del recorte y no antes: cortar por el carácter 120 podía
    // dejar el nombre acabado en punto, y detrás se le añade la extensión —«nombre..csv»—.
    .replace(/^[ .]+|[ .]+$/gu, "");
  // En Windows «CON», «NUL» o «COM1» no son nombres sino dispositivos, con cualquier extensión y en
  // cualquier carpeta, así que proponerlos lleva a un guardado que falla sin motivo visible. Se mira
  // el tallo hasta el primer punto porque «CON.entrega» también es el dispositivo.
  return QC_RESERVED_DEVICE_NAMES.test(cleaned.split(".")[0] ?? "") ? "" : cleaned;
}

/** Los nombres que Windows reserva para dispositivos. Ver `qcSuggestedName`. */
const QC_RESERVED_DEVICE_NAMES = /^(?:CON|PRN|AUX|NUL|COM\d|LPT\d)$/iu;

export function validateQcExportRequest(value: unknown): DesktopQcExportRequest {
  const source = qcObject(value, "La solicitud de exportación no es válida.");
  const format = source.format;
  if (typeof format !== "string" || !Object.hasOwn(QC_EXPORT_FORMATS, format)) {
    throw new TypeError("El formato de exportación no es válido.");
  }
  if (typeof source.interfaceLanguage !== "string") throw new TypeError("Falta el idioma de la interfaz.");
  const suggestedName = source.suggestedName;
  if (suggestedName !== undefined && typeof suggestedName !== "string") {
    throw new TypeError("El nombre sugerido no es válido.");
  }
  const suggested = suggestedName === undefined ? "" : qcSuggestedName(suggestedName);
  return {
    report: validateQcReport(source.report),
    format: format as DesktopQcExportFormat,
    interfaceLanguage: source.interfaceLanguage.slice(0, 35),
    // Se omite cuando no queda nada: quien llama pone entonces su propio nombre con fecha, en vez de
    // proponer un archivo llamado «-».
    ...(suggested === "" ? {} : { suggestedName: suggested })
  };
}
