import type { DesktopStage, OutputFormat } from "../../desktop/src/contracts.js";
import {
  DEFAULT_TRANSCRIPTION_PRECISION,
  TRANSCRIPTION_MODEL_CATALOG,
  TRANSCRIPTION_PRECISION_CATALOG,
  transcriptionPrecisionRequirementMiB,
  type ProviderId,
  type TranscriptionPrecision
} from "../../../packages/provider-contracts/src/index.js";
import { composeSubtitles } from "../../../packages/subtitle-core/src/index.js";
import { numberLocale, type UiLanguage } from "./i18n.js";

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

/** El nombre del archivo sin su extensión, que es como se lee un medio en una lista. */
export function fileStem(filename: string): string {
  return filename.replace(/\.[^.]+$/u, "");
}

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

/**
 * Una cifra medida escrita como la escribe el idioma que se está mirando.
 *
 * Existe porque convivían dos separadores decimales en la misma frase: la velocidad salía con
 * `toFixed(1)` —«2.6» con punto— y la divergencia con `String()` —«0.34»—, y las dos se insertaban
 * tal cual en las nueve traducciones, así que en español se leía «2.6 veces» junto a «0,34» escrito
 * a mano en otro sitio. Un número mal puntuado en la frase que decide si alguien acepta cambiar de
 * precisión no es un detalle tipográfico: es la cifra que se le pide que crea.
 */
function measuredNumber(value: number, language: UiLanguage, maximumFractionDigits: number): string {
  // Sin separador de millares a propósito. Lo que se unifica es la COMA DECIMAL, que es lo que
  // chirriaba; agrupar además dejaría «2.900 MiB» en español junto a los «5900 MiB» que escribe el
  // mensaje del motor y a los «MiB» sueltos del resto de la interfaz, cambiando una inconsistencia
  // por otra. Y en español el punto de millar se confunde con el decimal en cifras cortas.
  return value.toLocaleString(numberLocale(language), { maximumFractionDigits, useGrouping: false });
}

/** Memoria en MiB, escrita como en el resto de la aplicación: entera y sin agrupar. */
export function formatMemoryMiB(value: number, language: UiLanguage): string {
  return measuredNumber(Math.round(value), language, 0);
}

/**
 * Los valores medidos de una precisión, listos para entrar en una frase traducida.
 *
 * Salen del catálogo y no de la interfaz: son mediciones, y el día que se repitan sobre el corpus
 * real tienen que cambiar en un sitio, no en nueve idiomas.
 *
 * `speed` es el tiempo de `generate()` sobre un fragmento de 120 s, **no** lo que tarda el trabajo:
 * sobre 24 minutos de material la ventaja de nf4 fue de 2,07× (31,0 s frente a 15,0 s) y no de
 * 2,6×, porque cargar el modelo cuantizado cuesta casi el doble y ni el VAD ni el alineador cambian.
 * Por eso las frases dicen «genera N veces más rápido» y nombran el fragmento: presentar el 2,6×
 * como la mejora del trabajo sería usar una medición para responder a otra pregunta. Una precisión
 * más lenta que la referencia devuelve un factor menor que 1 y la frase lo diría igual de mal, así
 * que esta función no se usa para 8 bits, que la interfaz no ofrece.
 *
 * `estimated` dice si la memoria que se enseña está medida o extrapolada, porque el catálogo lo
 * distingue y hasta ahora la interfaz no: «Necesita 2900 MiB» se leía con el mismo tono que los
 * 5900 medidos sobre 189 minutos.
 */
export interface PrecisionFacts {
  /** Lo que rellena los marcadores de la frase traducida, ya escrito para leerse. */
  values: { required: string; speed: string; divergence: string; words: string };
  /** El mismo requisito en número, para comparar y para volver a formatearlo donde haga falta. */
  requiredMiB: number;
  estimated: boolean;
}

export function precisionFacts(precision: TranscriptionPrecision, language: UiLanguage): PrecisionFacts {
  const profile = TRANSCRIPTION_PRECISION_CATALOG[precision];
  const requiredMiB = transcriptionPrecisionRequirementMiB(precision);
  return {
    values: {
      required: formatMemoryMiB(requiredMiB, language),
      speed: measuredNumber(1 / profile.relativeGenerationTime, language, 1),
      divergence: measuredNumber(profile.divergenceFromFloat16Percent ?? 0, language, 2),
      words: measuredNumber(profile.divergenceSampleWords, language, 0)
    },
    requiredMiB,
    // Sólo si el número que se acaba enseñando es el extrapolado: cuando manda el suelo del
    // alineador, la cifra visible ya no es la extrapolada y llamarla «estimada» sería otra
    // imprecisión, de las que este bloque existe para quitar.
    estimated: profile.requirementBasis === "extrapolated" && requiredMiB === profile.minimumFreeMemoryMiB
  };
}

/**
 * Con qué precisión salió un trabajo, resumido para poder pintarlo igual en los dos sitios.
 *
 * Vive aquí y no dentro de la pantalla de resultado porque hacen falta dos vistas del mismo dato: la
 * tarjeta del trabajo suelto y **la fila de la cola**, donde hasta ahora no se veía nada. Un lote de
 * diez archivos podía salir entero en nf4 sin que la interfaz lo dijera una sola vez, porque el aviso
 * vivía dentro del panel de resultado y `runQueue` lo borra al empezar.
 *
 * `missing` no es «no hubo degradación»: es que el trabajo no declaró ninguna precisión, y eso puede
 * ser un fallo aguas arriba. Antes esos dos casos se veían igual —el bloque desaparecía— y ésa es
 * justo la confusión que no puede quedar.
 *
 * Devuelve `null` cuando no hay nada que decir: Azure no tiene precisión que declarar y fingir una
 * sería inventarla.
 */
export interface TranscriptionPrecisionNote {
  missing: boolean;
  differs: boolean;
  /** Las precisiones que produjeron el texto, ya unidas para leerlas: «float16 + nf4». */
  used: string;
  requested: TranscriptionPrecision;
  unknownFragments: number;
}

export function transcriptionPrecisionNote(result: {
  provider: "local" | "azure";
  transcriptionPrecision?: TranscriptionPrecision | null;
  transcriptionPrecisionsUsed?: TranscriptionPrecision[];
  transcriptionFragmentsWithoutPrecision?: number;
}): TranscriptionPrecisionNote | null {
  if (result.provider !== "local") return null;
  const used = result.transcriptionPrecisionsUsed ?? [];
  const requested = result.transcriptionPrecision ?? DEFAULT_TRANSCRIPTION_PRECISION;
  return {
    missing: used.length === 0,
    differs: used.some((item) => item !== requested),
    used: used.join(" + "),
    requested,
    unknownFragments: result.transcriptionFragmentsWithoutPrecision ?? 0
  };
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
