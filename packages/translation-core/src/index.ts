import {
  serializeSrt,
  validateCues,
  wrapWords,
  type CompositionResult,
  type SubtitleConfig,
  type SubtitleCue
} from "../../subtitle-core/src/index.js";

export const TRANSLATION_LANGUAGES = [
  { code: "af" }, { code: "am" }, { code: "ar" }, { code: "ast" }, { code: "az" },
  { code: "ba" }, { code: "be" }, { code: "bg" }, { code: "bn" }, { code: "br" },
  { code: "bs" }, { code: "ca" }, { code: "ceb" }, { code: "cs" }, { code: "cy" },
  { code: "da" }, { code: "de" }, { code: "el" }, { code: "en" }, { code: "es" },
  { code: "et" }, { code: "fa" }, { code: "ff" }, { code: "fi" }, { code: "fr" },
  { code: "fy" }, { code: "ga" }, { code: "gd" }, { code: "gl" }, { code: "gu" },
  { code: "ha" }, { code: "he" }, { code: "hi" }, { code: "hr" }, { code: "ht" },
  { code: "hu" }, { code: "hy" }, { code: "id" }, { code: "ig" }, { code: "ilo" },
  { code: "is" }, { code: "it" }, { code: "ja" }, { code: "jv" }, { code: "ka" },
  { code: "kk" }, { code: "km" }, { code: "kn" }, { code: "ko" }, { code: "lb" },
  { code: "lg" }, { code: "ln" }, { code: "lo" }, { code: "lt" }, { code: "lv" },
  { code: "mg" }, { code: "mk" }, { code: "ml" }, { code: "mn" }, { code: "mr" },
  { code: "ms" }, { code: "my" }, { code: "ne" }, { code: "nl" }, { code: "no" },
  { code: "ns" }, { code: "oc" }, { code: "or" }, { code: "pa" }, { code: "pl" },
  { code: "ps" }, { code: "pt" }, { code: "ro" }, { code: "ru" }, { code: "sd" },
  { code: "si" }, { code: "sk" }, { code: "sl" }, { code: "so" }, { code: "sq" },
  { code: "sr" }, { code: "ss" }, { code: "su" }, { code: "sv" }, { code: "sw" },
  { code: "ta" }, { code: "th" }, { code: "tl" }, { code: "tn" }, { code: "tr" },
  { code: "uk" }, { code: "ur" }, { code: "uz" }, { code: "vi" }, { code: "wo" },
  { code: "xh" }, { code: "yi" }, { code: "yo" }, { code: "zh" }, { code: "zu" }
] as const;

export type TranslationLanguage = typeof TRANSLATION_LANGUAGES[number]["code"];

const TRANSLATION_LANGUAGE_CODES = new Set<string>(TRANSLATION_LANGUAGES.map((language) => language.code));

export const LOCAL_TRANSLATION_PROFILES = ["auto", "quality", "fast", "compatibility"] as const;

export type LocalTranslationProfile = typeof LOCAL_TRANSLATION_PROFILES[number];

const LOCAL_TRANSLATION_PROFILE_IDS = new Set<string>(LOCAL_TRANSLATION_PROFILES);

export function isTranslationLanguage(value: unknown): value is TranslationLanguage {
  return typeof value === "string" && TRANSLATION_LANGUAGE_CODES.has(value);
}

export function isLocalTranslationProfile(value: unknown): value is LocalTranslationProfile {
  return typeof value === "string" && LOCAL_TRANSLATION_PROFILE_IDS.has(value);
}

export function transcriptionLocaleToTranslationLanguage(locale: string): TranslationLanguage {
  const base = locale.split("-")[0]?.toLowerCase();
  if (!isTranslationLanguage(base)) throw new RangeError(`El idioma ${locale} no está disponible para traducción local.`);
  return base;
}

function splitForCapacity(tokens: string[], config: SubtitleConfig): string[][] {
  const groups: string[][] = [];
  let start = 0;
  while (start < tokens.length) {
    let selectedEnd = start + 1;
    for (let end = start + 1; end <= tokens.length; end += 1) {
      if (!wrapWords(tokens.slice(start, end), config.maxCharactersPerLine, config.maxLines)) break;
      selectedEnd = end;
    }
    groups.push(tokens.slice(start, selectedEnd));
    start = selectedEnd;
  }
  return groups;
}

/**
 * Reparte el texto traducido dentro del intervalo del cue de origen.
 *
 * La separación entre trozos sigue la misma regla que el compositor del idioma origen (D-029): se
 * abre **recortando el final del trozo anterior**, nunca retrasando el inicio del siguiente. El
 * inicio de cada trozo aproxima el punto del habla donde entra ese texto, así que moverlo
 * desincronizaría la lectura respecto a lo que se oye; el final, en cambio, se puede adelantar sin
 * que el ojo lo note. Recortar por debajo de la duración legible sería peor que la separación
 * corta, así que en ese caso se conserva la duración y `validateCues` emite `short_gap`: se avisa
 * en vez de forzar.
 *
 * El SRT traducido es un entregable de primera clase —se escribe en disco y es el que se muxea—,
 * de modo que aplicar aquí la regla no es cosmético: sin esto el idioma destino salía con 1 ms de
 * separación y con avisos que el usuario no tenía ningún control para corregir.
 */
function translatedCueParts(cue: SubtitleCue, translation: string, config: SubtitleConfig): SubtitleCue[] {
  const tokens = translation.trim().split(/\s+/u).filter(Boolean);
  if (tokens.length === 0) {
    return [{ ...cue, lines: [], text: "", words: [] }];
  }
  const groups = splitForCapacity(tokens, config);
  const weights = groups.map((group) => Math.max(1, group.join(" ").length));
  const totalWeight = weights.reduce((sum, weight) => sum + weight, 0);
  const duration = Math.max(groups.length, cue.endMs - cue.startMs);
  // Mismo suelo estructural que el compositor: dos cues que comparten un milisegundo se solapan para
  // cualquier reproductor, así que `minGapMs: 0` o `1` reproducen exactamente la salida anterior.
  const gap = Math.max(1, config.minGapMs);
  let consumedWeight = 0;
  return groups.map((group, index) => {
    const startMs = index === 0
      ? cue.startMs
      : cue.startMs + Math.round(duration * consumedWeight / totalWeight);
    consumedWeight += weights[index]!;
    const last = index === groups.length - 1;
    // Frontera proporcional al peso del texto: es el inicio del trozo siguiente y no se mueve.
    const boundaryMs = cue.startMs + Math.round(duration * consumedWeight / totalWeight);
    // Techo estructural: no invadir el inicio del trozo siguiente. Techo editorial: el recorte que
    // abre la separación pedida. Suelo legible: lo que el trozo necesita para poder leerse.
    const structuralEnd = last ? cue.endMs : boundaryMs - 1;
    const separatedEnd = last ? cue.endMs : boundaryMs - gap;
    const readableEnd = Math.min(structuralEnd, startMs + config.minDurationMs);
    const endMs = Math.max(separatedEnd, readableEnd);
    const text = group.join(" ");
    return {
      id: 0,
      startMs,
      endMs: Math.max(startMs + 1, endMs),
      lines: wrapWords(group, config.maxCharactersPerLine, config.maxLines) ?? [text],
      text,
      words: []
    };
  });
}

export interface TranslatedComposition {
  composition: CompositionResult;
  text: string;
}

export function composeTranslatedSubtitles(
  source: CompositionResult,
  translations: string[],
  config: SubtitleConfig
): TranslatedComposition {
  if (translations.length !== source.cues.length) {
    throw new RangeError("La cantidad de traducciones no coincide con los cues originales.");
  }
  const cues = source.cues
    .flatMap((cue, index) => translatedCueParts(cue, translations[index] ?? "", config))
    .map((cue, index) => ({ ...cue, id: index + 1 }));
  const warnings = validateCues(cues, config);
  return {
    composition: { cues, warnings, srt: serializeSrt(cues) },
    text: translations.map((translation) => translation.trim()).filter(Boolean).join(" ")
  };
}
