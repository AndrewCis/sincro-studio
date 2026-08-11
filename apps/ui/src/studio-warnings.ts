import type { DesktopStudioCue } from "../../desktop/src/contracts.js";
import {
  DEFAULT_QC_PROFILE,
  evaluateQc,
  type QcCode,
  type QcIssue,
  type QcIssueSeverity,
  type QcProfile
} from "../../../packages/subtitle-core/src/index.js";
import type { UiLanguage } from "./i18n.js";
import { QC_UI_COPY, type QcCopy } from "./qc-i18n.js";
import { fillQcSentence, formatQcNumber, formatQcValue } from "./qc.js";

/**
 * Los códigos que este panel explica. **Se deriva del núcleo**, que desde P1-14 tiene una sola lista
 * (`QC_CODES`): con la unión repetida a mano aquí, añadir un código allí dejaba este archivo corto
 * sin que nada rompiera, y el estudio se quedaba mudo justo en la regla recién añadida.
 *
 * Son todos los que puntúa un perfil, no sólo los del compositor: el reporte marca `too_many_lines`
 * como incumplimiento con los perfiles de fábrica, y una insignia que no lo enseñara volvería a
 * contradecir en pantalla al documento que el usuario entrega.
 */
export type StudioWarningCode = QcCode;

export interface StudioWarningDetail {
  code: StudioWarningCode;
  /**
   * La misma severidad que publica el reporte, y con las mismas palabras: sale del perfil, no de
   * una tabla propia. Ver `studioDocumentWarnings`.
   */
  severity: QcIssueSeverity;
  /**
   * El nombre del hallazgo, y es el **mismo** que la fila del reporte y el del PDF exportado: sale
   * de `QC_UI_COPY[...].findingNames`, no de una tabla de títulos propia. Ver `studioDocumentWarnings`.
   */
  title: string;
  measurement: string;
  recommendation: string;
}

/**
 * Lo que este panel dice **además** del nombre del hallazgo: qué hacer con él.
 *
 * Los títulos ya no están aquí. Eran un tercer vocabulario para los mismos ocho códigos —la insignia
 * decía «Demasiadas líneas», la tabla del reporte «Líneas por subtítulo» y el PDF «Demasiadas
 * líneas», los tres en la misma pantalla o en el mismo envío—, así que el título se toma de
 * `findingNames`, que es la lista única del registro de hallazgo. Aquí queda la corrección, que sí
 * es propia de este panel: el reporte enumera, el estudio arregla.
 */
interface StudioWarningCopy {
  heading: string;
  limit: string;
  lineTooLongFix: string;
  tooManyLinesFix: string;
  readingSpeedFix: string;
  durationFix: string;
  overlapFix: string;
  shortGapFix: string;
  emptyMeasurement: string;
  emptyFix: string;
  pastMediaFix: string;
  /**
   * «Esto no devuelve el archivo», delante de la corrección de un consejo.
   *
   * Está aparte y no dentro de cada frase porque es una afirmación **sobre la severidad**, y la
   * severidad la pone el perfil: escrita dentro del texto, la insignia seguía diciendo «no es un
   * error» sobre una velocidad de lectura que el perfil estricto trata como incumplimiento.
   */
  advisoryNote: string;
}

const en: StudioWarningCopy = {
  heading: "Why this needs review",
  limit: "limit",
  lineTooLongFix: "Shorten the text or insert a line break.",
  tooManyLinesFix: "Merge two lines or split the subtitle in two.",
  readingSpeedFix: "If it feels fast, shorten the text or increase its duration.",
  durationFix: "Adjust IN or OUT to keep it between {min} and {max} seconds.",
  overlapFix: "Move IN after the previous subtitle's OUT.",
  shortGapFix: "Bring the previous subtitle's OUT forward. Do not delay this IN: it is anchored to the speech.",
  emptyMeasurement: "There is no text to display.",
  emptyFix: "Enter text or remove this subtitle.",
  pastMediaFix: "Move OUT before the end of the video.",
  advisoryNote: "This is not an error."
};

export const STUDIO_WARNING_COPY: Record<UiLanguage, StudioWarningCopy> = {
  en,
  es: {
    heading: "Por qué necesita revisión",
    limit: "límite",
    lineTooLongFix: "Acorta el texto o inserta un salto de línea.",
    tooManyLinesFix: "Junta dos líneas o parte el subtítulo en dos.",
    readingSpeedFix: "Si se siente rápido, acorta el texto o aumenta su duración.",
    durationFix: "Ajusta IN u OUT para dejarla entre {min} y {max} segundos.",
    overlapFix: "Mueve IN después del OUT del subtítulo anterior.",
    shortGapFix: "Adelanta el OUT del subtítulo anterior. No retrases este IN: está anclado al habla.",
    emptyMeasurement: "No hay texto que mostrar.",
    emptyFix: "Escribe el texto o elimina este subtítulo.",
    pastMediaFix: "Mueve OUT antes del final del video.",
    advisoryNote: "No es un error."
  },
  de: {
    heading: "Warum dies geprüft werden sollte", limit: "Grenzwert",
    lineTooLongFix: "Text kürzen oder einen Zeilenumbruch einfügen.",
    tooManyLinesFix: "Zwei Zeilen zusammenführen oder den Untertitel teilen.",
    readingSpeedFix: "Falls es zu schnell wirkt, Text kürzen oder die Einblenddauer verlängern.",
    durationFix: "IN oder OUT auf {min} bis {max} Sekunden anpassen.",
    overlapFix: "IN hinter OUT des vorherigen Untertitels verschieben.",
    shortGapFix: "OUT des vorherigen Untertitels vorziehen. Dieses IN nicht verzögern: es ist an die Sprache gebunden.",
    emptyMeasurement: "Es gibt keinen anzuzeigenden Text.", emptyFix: "Text eingeben oder diesen Untertitel entfernen.",
    pastMediaFix: "OUT vor das Ende des Videos verschieben.",
    advisoryNote: "Kein Fehler."
  },
  fr: {
    heading: "Pourquoi une vérification est nécessaire", limit: "limite",
    lineTooLongFix: "Raccourcissez le texte ou insérez un saut de ligne.",
    tooManyLinesFix: "Fusionnez deux lignes ou coupez le sous-titre en deux.",
    readingSpeedFix: "Si cela semble rapide, raccourcissez le texte ou augmentez sa durée.",
    durationFix: "Ajustez IN ou OUT entre {min} et {max} secondes.",
    overlapFix: "Placez IN après le OUT du sous-titre précédent.",
    shortGapFix: "Avancez le OUT du sous-titre précédent. Ne retardez pas ce IN : il est calé sur la parole.",
    emptyMeasurement: "Aucun texte à afficher.", emptyFix: "Saisissez du texte ou supprimez ce sous-titre.",
    pastMediaFix: "Placez OUT avant la fin de la vidéo.",
    advisoryNote: "Ce n’est pas une erreur."
  },
  it: {
    heading: "Perché richiede una revisione", limit: "limite",
    lineTooLongFix: "Accorcia il testo o inserisci un'interruzione di riga.",
    tooManyLinesFix: "Unisci due righe o dividi il sottotitolo in due.",
    readingSpeedFix: "Se sembra rapido, accorcia il testo o aumentane la durata.",
    durationFix: "Regola IN o OUT tra {min} e {max} secondi.",
    overlapFix: "Sposta IN dopo l'OUT del sottotitolo precedente.",
    shortGapFix: "Anticipa l'OUT del sottotitolo precedente. Non ritardare questo IN: è ancorato al parlato.",
    emptyMeasurement: "Non c'è testo da mostrare.", emptyFix: "Inserisci il testo o elimina questo sottotitolo.",
    pastMediaFix: "Sposta OUT prima della fine del video.",
    advisoryNote: "Non è un errore."
  },
  pt: {
    heading: "Por que precisa de revisão", limit: "limite",
    lineTooLongFix: "Encurte o texto ou insira uma quebra de linha.",
    tooManyLinesFix: "Junte duas linhas ou divida a legenda em duas.",
    readingSpeedFix: "Se parecer rápido, encurte o texto ou aumente sua duração.",
    durationFix: "Ajuste IN ou OUT entre {min} e {max} segundos.",
    overlapFix: "Mova IN para depois do OUT da legenda anterior.",
    shortGapFix: "Antecipe o OUT da legenda anterior. Não atrase este IN: ele está ancorado à fala.",
    emptyMeasurement: "Não há texto para exibir.", emptyFix: "Digite o texto ou remova esta legenda.",
    pastMediaFix: "Mova OUT para antes do fim do vídeo.",
    advisoryNote: "Não é um erro."
  },
  ja: {
    heading: "確認が必要な理由", limit: "上限",
    lineTooLongFix: "テキストを短くするか、改行を入れてください。",
    tooManyLinesFix: "2行をまとめるか、字幕を2つに分けてください。",
    readingSpeedFix: "速く感じる場合は、テキストを短くするか表示時間を延ばしてください。",
    durationFix: "IN または OUT を調整し、{min}〜{max}秒にしてください。",
    overlapFix: "IN を前の字幕の OUT より後に移動してください。",
    shortGapFix: "前の字幕の OUT を前倒ししてください。この IN は音声に合わせてあるので遅らせないでください。",
    emptyMeasurement: "表示するテキストがありません。", emptyFix: "テキストを入力するか、この字幕を削除してください。",
    pastMediaFix: "OUT を動画の終了前に移動してください。",
    advisoryNote: "エラーではありません。"
  },
  ko: {
    heading: "검토가 필요한 이유", limit: "제한",
    lineTooLongFix: "텍스트를 줄이거나 줄바꿈을 넣으세요.",
    tooManyLinesFix: "두 줄을 합치거나 자막을 둘로 나누세요.",
    readingSpeedFix: "빠르게 느껴지면 텍스트를 줄이거나 표시 시간을 늘리세요.",
    durationFix: "IN 또는 OUT을 조정해 {min}~{max}초로 맞추세요.",
    overlapFix: "IN을 이전 자막의 OUT 뒤로 이동하세요.",
    shortGapFix: "이전 자막의 OUT을 앞당기세요. 이 IN은 음성에 고정되어 있으므로 미루지 마세요.",
    emptyMeasurement: "표시할 텍스트가 없습니다.", emptyFix: "텍스트를 입력하거나 이 자막을 삭제하세요.",
    pastMediaFix: "OUT을 영상 끝 이전으로 이동하세요.",
    advisoryNote: "오류가 아닙니다."
  },
  zh: {
    heading: "需要检查的原因", limit: "上限",
    lineTooLongFix: "缩短文字或插入换行。",
    tooManyLinesFix: "合并两行文字，或把这条字幕拆成两条。",
    readingSpeedFix: "如果感觉太快，可缩短文字或延长显示时间。",
    durationFix: "调整 IN 或 OUT，使其保持在 {min} 到 {max} 秒之间。",
    overlapFix: "将 IN 移到上一条字幕的 OUT 之后。",
    shortGapFix: "把上一条字幕的 OUT 提前。不要推迟这条的 IN：它与语音对齐。",
    emptyMeasurement: "没有可显示的文字。", emptyFix: "输入文字或删除此字幕。",
    pastMediaFix: "将 OUT 移到视频结束之前。",
    advisoryNote: "这不是错误。"
  }
};

/**
 * La corrección de cada código. El nombre del hallazgo no está aquí: ver `StudioWarningCopy`.
 *
 * Es un `Record` completo sobre `QcCode` a propósito: cuando el núcleo añada un código, esto deja de
 * compilar y el estudio no puede quedarse mudo justo en la regla recién añadida.
 */
const CODE_FIXES: Readonly<Record<StudioWarningCode, (copy: StudioWarningCopy) => string>> = {
  overlap: (copy) => copy.overlapFix,
  empty: (copy) => copy.emptyFix,
  past_media: (copy) => copy.pastMediaFix,
  line_too_long: (copy) => copy.lineTooLongFix,
  short_gap: (copy) => copy.shortGapFix,
  duration: (copy) => copy.durationFix,
  reading_speed: (copy) => copy.readingSpeedFix,
  too_many_lines: (copy) => copy.tooManyLinesFix
};

/**
 * El perfil con el que se mide cuando todavía no hay ninguno elegido.
 *
 * No es el de fábrica tal cual: lleva **los tres** parámetros con los que se compuso este trabajo
 * —caracteres por línea, líneas por subtítulo y separación—, que son los tres que el usuario tiene
 * delante en la columna de herramientas. Con un umbral de fábrica escrito fijo, un trabajo compuesto
 * con otros números enseñaba la insignia sin explicación —o la explicaba sin insignia—, que es el
 * defecto que este panel existe para no tener; con las líneas quedaba peor todavía, porque un
 * trabajo compuesto a tres líneas se medía contra dos y la insignia acusaba a un cue que cumplía lo
 * que se le pidió. El nombre y el identificador son los del perfil de fábrica porque este perfil
 * sólo mide: nunca se enseña ni se guarda ni viaja a un reporte.
 */
function compositionQcProfile(charactersPerLine: number, maxLines: number, minGapMs: number): QcProfile {
  return {
    ...DEFAULT_QC_PROFILE,
    limits: {
      ...DEFAULT_QC_PROFILE.limits,
      maxCharactersPerLine: charactersPerLine,
      maxLines,
      minGapMs
    }
  };
}

/** La medida y el límite de una incidencia, con las mismas unidades que la tabla del reporte. */
function measurementText(
  copy: StudioWarningCopy,
  qcCopy: QcCopy,
  language: UiLanguage,
  issue: QcIssue
): string {
  // Un cue vacío no tiene magnitud —el núcleo lo reporta con medida, límite y unidad nulos—, así que
  // en vez de un guion se explica con palabras lo que falta.
  if (issue.code === "empty") return copy.emptyMeasurement;
  const measured = formatQcValue(qcCopy, language, issue.measured, issue.unit);
  if (issue.limit === null) return measured;
  return `${measured} · ${copy.limit}: ${formatQcValue(qcCopy, language, issue.limit, issue.unit)}`;
}

/**
 * Explica los avisos de cada cue del documento con la medida, el límite y qué hacer.
 *
 * **Mide con `evaluateQc`, que es la misma función que produce el reporte que el usuario entrega.**
 * Antes esto era una tercera implementación de los mismos avisos, con sus propios límites clavados a
 * `DEFAULT_SUBTITLE_CONFIG` y su propia idea de la severidad, y se contradecía con el reporte en
 * pantalla: con `factory-strict` elegido, un cue de 40 caracteres no enseñaba insignia mientras el
 * reporte lo contaba como incumplimiento contra 37, y uno de 46 la enseñaba diciendo «límite: 42»
 * junto a un reporte que decía 37. Ahora la medida, el límite, la unidad y la severidad salen de la
 * misma evaluación; lo único que queda aquí es traducirla.
 *
 * `profile` es el perfil de QC elegido (P1-14). `null` —o ausente— mide con el perfil predeterminado
 * ajustado a la composición del trabajo; ver `compositionQcProfile`.
 *
 * `maxLines` va al final y con valor por omisión porque llegó después que los otros dos: hay sitios
 * que sólo preguntan por los tiempos —separación, solape, duración— y no tienen ese número a mano.
 * El valor por omisión es el mismo del perfil de fábrica que esta función usaba antes escrito fijo,
 * así que para ellos no cambia nada; el estudio, que es quien compone, sí lo pasa.
 *
 * Se mide el documento entero de una vez y no cue a cue porque `evaluateQc` recorre la lista: pedirlo
 * por cue convertía en cuadrático lo que es lineal.
 */
export function studioDocumentWarnings(
  cues: readonly DesktopStudioCue[],
  charactersPerLine: number,
  minGapMs: number,
  mediaDurationMs: number,
  language: UiLanguage,
  profile: QcProfile | null = null,
  maxLines: number = DEFAULT_QC_PROFILE.limits.maxLines
): StudioWarningDetail[][] {
  const copy = STUDIO_WARNING_COPY[language];
  const qcCopy = QC_UI_COPY[language];
  const applied = profile ?? compositionQcProfile(charactersPerLine, maxLines, minGapMs);
  const seconds = (milliseconds: number): string => formatQcNumber(language, milliseconds / 1_000);
  // Los cues del estudio son `QcMeasurableCue` completos y los límites de composición que entran por
  // parámetro vienen ya recortados a su rango por el propio estudio, así que la validación de `evaluateQc`
  // no puede fallar aquí; y si un día fallara, sería un perfil corrupto y hay que verlo, no taparlo.
  const report = evaluateQc({ cues, profile: applied, mediaDurationMs });
  const perCue = cues.map(() => [] as StudioWarningDetail[]);
  const indexById = new Map(cues.map((cue, index) => [cue.id, index]));
  for (const issue of report.issues) {
    const index = indexById.get(issue.cueId);
    if (index === undefined) continue;
    const recommendation = fillQcSentence(CODE_FIXES[issue.code](copy), {
      min: seconds(applied.limits.minDurationMs),
      max: seconds(applied.limits.maxDurationMs)
    });
    perCue[index]?.push({
      code: issue.code,
      severity: issue.severity,
      // El nombre del hallazgo es el mismo que la tabla del reporte y el del PDF que se entrega: dos
      // palabras distintas para el mismo código, a dos palmos en la misma ventana, obligan al usuario
      // a averiguar si le están hablando de una cosa o de dos.
      title: qcCopy.findingNames[issue.code],
      measurement: measurementText(copy, qcCopy, language, issue),
      // «No es un error» es una afirmación sobre la severidad y por eso se compone aquí, con la que
      // el perfil acaba de decidir, en vez de estar escrita dentro de la frase de cada código.
      recommendation: issue.severity === "advisory" ? `${copy.advisoryNote} ${recommendation}` : recommendation
    });
  }
  return perCue;
}

/** Los avisos de un solo cue. Ver `studioDocumentWarnings`, que es donde está el criterio. */
export function studioCueWarningDetails(
  cues: readonly DesktopStudioCue[],
  cueIndex: number,
  charactersPerLine: number,
  minGapMs: number,
  mediaDurationMs: number,
  language: UiLanguage,
  profile: QcProfile | null = null,
  maxLines: number = DEFAULT_QC_PROFILE.limits.maxLines
): StudioWarningDetail[] {
  return studioDocumentWarnings(
    cues,
    charactersPerLine,
    minGapMs,
    mediaDurationMs,
    language,
    profile,
    maxLines
  )[cueIndex] ?? [];
}

/** La palabra con la que se nombra una severidad. Es la misma que usa el reporte, y a propósito. */
export function studioSeverityLabel(language: UiLanguage, severity: QcIssueSeverity): string {
  return QC_UI_COPY[language].severityNames[severity];
}
