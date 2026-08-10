import type { DesktopStudioCue } from "../../desktop/src/contracts.js";
import {
  DEFAULT_SUBTITLE_CONFIG,
  READING_SPEED_WARNING_MARGIN,
  subtitleReadingSpeed
} from "../../../packages/subtitle-core/src/index.js";
import type { UiLanguage } from "./i18n.js";

export type StudioWarningCode =
  | "line_too_long"
  | "reading_speed"
  | "duration"
  | "overlap"
  | "empty"
  | "past_media"
  | "short_gap";

export interface StudioWarningDetail {
  code: StudioWarningCode;
  severity: "advisory" | "warning";
  title: string;
  measurement: string;
  recommendation: string;
}

interface StudioWarningCopy {
  heading: string;
  limit: string;
  characters: string;
  lineTooLong: string;
  lineTooLongFix: string;
  readingSpeed: string;
  readingSpeedFix: string;
  duration: string;
  durationFix: string;
  overlap: string;
  overlapFix: string;
  shortGap: string;
  shortGapFix: string;
  empty: string;
  emptyMeasurement: string;
  emptyFix: string;
  pastMedia: string;
  pastMediaFix: string;
}

const en: StudioWarningCopy = {
  heading: "Why this needs review",
  limit: "limit",
  characters: "characters",
  lineTooLong: "Line is too long",
  lineTooLongFix: "Shorten the text or insert a line break.",
  readingSpeed: "Demanding reading pace (advisory)",
  readingSpeedFix: "This is not an error. If it feels fast, shorten the text or increase its duration.",
  duration: "Duration is outside the recommended range",
  durationFix: "Adjust IN or OUT to keep it between 1 and 7 seconds.",
  overlap: "Overlaps the previous subtitle",
  overlapFix: "Move IN after the previous subtitle's OUT.",
  shortGap: "Too close to the previous subtitle",
  shortGapFix: "Bring the previous subtitle's OUT forward. Do not delay this IN: it is anchored to the speech.",
  empty: "Subtitle is empty",
  emptyMeasurement: "There is no text to display.",
  emptyFix: "Enter text or remove this subtitle.",
  pastMedia: "Ends after the media",
  pastMediaFix: "Move OUT before the end of the video."
};

export const STUDIO_WARNING_COPY: Record<UiLanguage, StudioWarningCopy> = {
  en,
  es: {
    heading: "Por qué necesita revisión",
    limit: "límite",
    characters: "caracteres",
    lineTooLong: "La línea es demasiado larga",
    lineTooLongFix: "Acorta el texto o inserta un salto de línea.",
    readingSpeed: "Ritmo de lectura exigente (sugerencia)",
    readingSpeedFix: "No es un error. Si se siente rápido, acorta el texto o aumenta su duración.",
    duration: "La duración está fuera del rango recomendado",
    durationFix: "Ajusta IN u OUT para dejarla entre 1 y 7 segundos.",
    overlap: "Se solapa con el subtítulo anterior",
    overlapFix: "Mueve IN después del OUT del subtítulo anterior.",
    shortGap: "Está demasiado pegado al subtítulo anterior",
    shortGapFix: "Adelanta el OUT del subtítulo anterior. No retrases este IN: está anclado al habla.",
    empty: "El subtítulo está vacío",
    emptyMeasurement: "No hay texto que mostrar.",
    emptyFix: "Escribe el texto o elimina este subtítulo.",
    pastMedia: "Termina después del video",
    pastMediaFix: "Mueve OUT antes del final del video."
  },
  de: {
    heading: "Warum dies geprüft werden sollte", limit: "Grenzwert", characters: "Zeichen",
    lineTooLong: "Zeile ist zu lang", lineTooLongFix: "Text kürzen oder einen Zeilenumbruch einfügen.",
    readingSpeed: "Anspruchsvolles Lesetempo (Hinweis)", readingSpeedFix: "Kein Fehler. Falls es zu schnell wirkt, Text kürzen oder die Einblenddauer verlängern.",
    duration: "Dauer liegt außerhalb des empfohlenen Bereichs", durationFix: "IN oder OUT auf 1 bis 7 Sekunden anpassen.",
    overlap: "Überlappt den vorherigen Untertitel", overlapFix: "IN hinter OUT des vorherigen Untertitels verschieben.",
    shortGap: "Zu dicht am vorherigen Untertitel", shortGapFix: "OUT des vorherigen Untertitels vorziehen. Dieses IN nicht verzögern: es ist an die Sprache gebunden.",
    empty: "Untertitel ist leer", emptyMeasurement: "Es gibt keinen anzuzeigenden Text.", emptyFix: "Text eingeben oder diesen Untertitel entfernen.",
    pastMedia: "Endet nach dem Medium", pastMediaFix: "OUT vor das Ende des Videos verschieben."
  },
  fr: {
    heading: "Pourquoi une vérification est nécessaire", limit: "limite", characters: "caractères",
    lineTooLong: "La ligne est trop longue", lineTooLongFix: "Raccourcissez le texte ou insérez un saut de ligne.",
    readingSpeed: "Rythme de lecture soutenu (conseil)", readingSpeedFix: "Ce n’est pas une erreur. Si cela semble rapide, raccourcissez le texte ou augmentez sa durée.",
    duration: "La durée est hors de la plage recommandée", durationFix: "Ajustez IN ou OUT entre 1 et 7 secondes.",
    overlap: "Chevauche le sous-titre précédent", overlapFix: "Placez IN après le OUT du sous-titre précédent.",
    shortGap: "Trop proche du sous-titre précédent", shortGapFix: "Avancez le OUT du sous-titre précédent. Ne retardez pas ce IN : il est calé sur la parole.",
    empty: "Le sous-titre est vide", emptyMeasurement: "Aucun texte à afficher.", emptyFix: "Saisissez du texte ou supprimez ce sous-titre.",
    pastMedia: "Se termine après la vidéo", pastMediaFix: "Placez OUT avant la fin de la vidéo."
  },
  it: {
    heading: "Perché richiede una revisione", limit: "limite", characters: "caratteri",
    lineTooLong: "La riga è troppo lunga", lineTooLongFix: "Accorcia il testo o inserisci un'interruzione di riga.",
    readingSpeed: "Ritmo di lettura impegnativo (suggerimento)", readingSpeedFix: "Non è un errore. Se sembra rapido, accorcia il testo o aumentane la durata.",
    duration: "La durata non è nell'intervallo consigliato", durationFix: "Regola IN o OUT tra 1 e 7 secondi.",
    overlap: "Si sovrappone al sottotitolo precedente", overlapFix: "Sposta IN dopo l'OUT del sottotitolo precedente.",
    shortGap: "Troppo vicino al sottotitolo precedente", shortGapFix: "Anticipa l'OUT del sottotitolo precedente. Non ritardare questo IN: è ancorato al parlato.",
    empty: "Il sottotitolo è vuoto", emptyMeasurement: "Non c'è testo da mostrare.", emptyFix: "Inserisci il testo o elimina questo sottotitolo.",
    pastMedia: "Termina dopo il video", pastMediaFix: "Sposta OUT prima della fine del video."
  },
  pt: {
    heading: "Por que precisa de revisão", limit: "limite", characters: "caracteres",
    lineTooLong: "A linha está muito longa", lineTooLongFix: "Encurte o texto ou insira uma quebra de linha.",
    readingSpeed: "Ritmo de leitura exigente (sugestão)", readingSpeedFix: "Não é um erro. Se parecer rápido, encurte o texto ou aumente sua duração.",
    duration: "A duração está fora do intervalo recomendado", durationFix: "Ajuste IN ou OUT entre 1 e 7 segundos.",
    overlap: "Sobrepõe a legenda anterior", overlapFix: "Mova IN para depois do OUT da legenda anterior.",
    shortGap: "Muito perto da legenda anterior", shortGapFix: "Antecipe o OUT da legenda anterior. Não atrase este IN: ele está ancorado à fala.",
    empty: "A legenda está vazia", emptyMeasurement: "Não há texto para exibir.", emptyFix: "Digite o texto ou remova esta legenda.",
    pastMedia: "Termina depois do vídeo", pastMediaFix: "Mova OUT para antes do fim do vídeo."
  },
  ja: {
    heading: "確認が必要な理由", limit: "上限", characters: "文字",
    lineTooLong: "行が長すぎます", lineTooLongFix: "テキストを短くするか、改行を入れてください。",
    readingSpeed: "やや速い読字ペース（提案）", readingSpeedFix: "エラーではありません。速く感じる場合は、テキストを短くするか表示時間を延ばしてください。",
    duration: "表示時間が推奨範囲外です", durationFix: "IN または OUT を調整し、1〜7秒にしてください。",
    overlap: "前の字幕と重なっています", overlapFix: "IN を前の字幕の OUT より後に移動してください。",
    shortGap: "前の字幕との間隔が狭すぎます", shortGapFix: "前の字幕の OUT を前倒ししてください。この IN は音声に合わせてあるので遅らせないでください。",
    empty: "字幕が空です", emptyMeasurement: "表示するテキストがありません。", emptyFix: "テキストを入力するか、この字幕を削除してください。",
    pastMedia: "動画終了後に終わります", pastMediaFix: "OUT を動画の終了前に移動してください。"
  },
  ko: {
    heading: "검토가 필요한 이유", limit: "제한", characters: "자",
    lineTooLong: "줄이 너무 깁니다", lineTooLongFix: "텍스트를 줄이거나 줄바꿈을 넣으세요.",
    readingSpeed: "다소 빠른 읽기 속도(제안)", readingSpeedFix: "오류가 아닙니다. 빠르게 느껴지면 텍스트를 줄이거나 표시 시간을 늘리세요.",
    duration: "표시 시간이 권장 범위를 벗어났습니다", durationFix: "IN 또는 OUT을 조정해 1~7초로 맞추세요.",
    overlap: "이전 자막과 겹칩니다", overlapFix: "IN을 이전 자막의 OUT 뒤로 이동하세요.",
    shortGap: "이전 자막과 너무 가깝습니다", shortGapFix: "이전 자막의 OUT을 앞당기세요. 이 IN은 음성에 고정되어 있으므로 미루지 마세요.",
    empty: "자막이 비어 있습니다", emptyMeasurement: "표시할 텍스트가 없습니다.", emptyFix: "텍스트를 입력하거나 이 자막을 삭제하세요.",
    pastMedia: "영상이 끝난 뒤 종료됩니다", pastMediaFix: "OUT을 영상 끝 이전으로 이동하세요."
  },
  zh: {
    heading: "需要检查的原因", limit: "上限", characters: "个字符",
    lineTooLong: "单行文字过长", lineTooLongFix: "缩短文字或插入换行。",
    readingSpeed: "阅读节奏较快（建议）", readingSpeedFix: "这不是错误。如果感觉太快，可缩短文字或延长显示时间。",
    duration: "时长超出建议范围", durationFix: "调整 IN 或 OUT，使其保持在 1 到 7 秒之间。",
    overlap: "与上一条字幕重叠", overlapFix: "将 IN 移到上一条字幕的 OUT 之后。",
    shortGap: "与上一条字幕间隔过近", shortGapFix: "把上一条字幕的 OUT 提前。不要推迟这条的 IN：它与语音对齐。",
    empty: "字幕为空", emptyMeasurement: "没有可显示的文字。", emptyFix: "输入文字或删除此字幕。",
    pastMedia: "结束时间超过视频", pastMediaFix: "将 OUT 移到视频结束之前。"
  }
};

function rounded(value: number, digits = 1): string {
  return value.toFixed(digits).replace(/\.0$/u, "");
}

/**
 * Explica los avisos de un cue con la medida, el límite y qué hacer.
 *
 * `minGapMs` llega por parámetro y no de la constante porque el proceso principal marca `short_gap`
 * con la separación del trabajo: con el umbral escrito fijo aquí, un trabajo compuesto con otro
 * valor enseñaba la insignia sin explicación —o la explicaba sin insignia—, que es exactamente el
 * defecto que este panel existe para no tener.
 */
export function studioCueWarningDetails(
  cues: readonly DesktopStudioCue[],
  cueIndex: number,
  charactersPerLine: number,
  minGapMs: number,
  mediaDurationMs: number,
  language: UiLanguage
): StudioWarningDetail[] {
  const cue = cues[cueIndex];
  if (!cue) return [];
  const copy = STUDIO_WARNING_COPY[language];
  const details: StudioWarningDetail[] = [];
  const durationMs = cue.endMs - cue.startMs;
  if (!cue.text.trim()) {
    details.push({
      code: "empty",
      severity: "warning",
      title: copy.empty,
      measurement: copy.emptyMeasurement,
      recommendation: copy.emptyFix
    });
  }
  if (durationMs < DEFAULT_SUBTITLE_CONFIG.minDurationMs || durationMs > DEFAULT_SUBTITLE_CONFIG.maxDurationMs) {
    details.push({
      code: "duration",
      severity: "warning",
      title: copy.duration,
      measurement: `${rounded(durationMs / 1_000, 2)} s · ${copy.limit}: 1–7 s`,
      recommendation: copy.durationFix
    });
  }
  const previous = cues[cueIndex - 1];
  if (previous && cue.startMs <= previous.endMs) {
    details.push({
      code: "overlap",
      severity: "warning",
      title: copy.overlap,
      measurement: `${previous.endMs - cue.startMs + 1} ms`,
      recommendation: copy.overlapFix
    });
  } else if (previous && cue.startMs - previous.endMs < minGapMs) {
    // Mismo criterio que `validateCues`: se avisa en el cue de la derecha porque es el par lo que
    // falla, pero la corrección siempre está en el OUT del anterior.
    details.push({
      code: "short_gap",
      severity: "warning",
      title: copy.shortGap,
      measurement: `${cue.startMs - previous.endMs} ms · ${copy.limit}: ${minGapMs} ms`,
      recommendation: copy.shortGapFix
    });
  }
  const longestLine = Math.max(0, ...cue.lines.map((line) => line.length));
  const longBreakableLine = cue.lines.some((line) => line.length > charactersPerLine && line.includes(" "));
  if (longBreakableLine) {
    details.push({
      code: "line_too_long",
      severity: "warning",
      title: copy.lineTooLong,
      measurement: `${longestLine} ${copy.characters} · ${copy.limit}: ${charactersPerLine}`,
      recommendation: copy.lineTooLongFix
    });
  }
  const cps = subtitleReadingSpeed(cue.text, durationMs);
  if (cps > DEFAULT_SUBTITLE_CONFIG.maxCharactersPerSecond + READING_SPEED_WARNING_MARGIN) {
    details.push({
      code: "reading_speed",
      severity: "advisory",
      title: copy.readingSpeed,
      measurement: `${rounded(cps)} cps · ${copy.limit}: ${DEFAULT_SUBTITLE_CONFIG.maxCharactersPerSecond} cps`,
      recommendation: copy.readingSpeedFix
    });
  }
  if (cue.endMs > mediaDurationMs) {
    details.push({
      code: "past_media",
      severity: "warning",
      title: copy.pastMedia,
      measurement: `${cue.endMs - mediaDurationMs} ms`,
      recommendation: copy.pastMediaFix
    });
  }
  return details;
}
