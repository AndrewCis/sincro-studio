import type { UiLanguage } from "./i18n.js";
import type { CountedText } from "./plural.js";

/**
 * Textos de la detección de cambios de plano y del imán del estudio (P1-15).
 *
 * ## Por qué los nueve idiomas están escritos enteros
 *
 * Los archivos viejos declaraban el inglés completo y los demás como `...en` más lo que sí se
 * tradujo. Añadir una clave nunca rompía nada, y por eso nunca avisaba: 348 textos se veían en
 * inglés en siete idiomas durante meses sin una sola señal. Aquí cada idioma escribe sus trece
 * claves, sin heredar, y hay una prueba que compara valor por valor contra el inglés.
 *
 * ## Por qué la tolerancia se cuenta en fotogramas
 *
 * Quien subtitula piensa en fotogramas, no en milisegundos: la ventana que usan las guías de
 * subtitulado más extendidas para decidir entre pegarse al corte o quedarse lejos de él está escrita
 * en fotogramas. Cuando el medio no declara su cadencia hay que convertir a milisegundos con algo, y
 * eso —asumir 25 fps— se le dice al usuario con `assumedFrameRate` en vez de callarlo: una
 * tolerancia que en un material a 24 fps mide otra cosa de la que dice es peor que no tenerla.
 *
 * ## Por qué hay un texto que avisa del coste
 *
 * `detectionCost` existe porque analizar decodifica el video **entero**, y en una película larga eso
 * son minutos con el ventilador a tope. El botón sin ese aviso parece gratis, se pulsa sin pensar y
 * la primera impresión es que la aplicación se colgó. Por la misma razón se dice que es cancelable y
 * que el resultado queda guardado: las dos cosas cambian la decisión de pulsarlo.
 *
 * Los textos que acompañan a un número son {@link CountedText} y no cadenas. No es ceremonia: «1
 * cambios de plano» llegó a producción tres veces desde tres sitios distintos, y el tipo convierte
 * ese descuido en un error de compilación.
 */
export interface ShotsUiCopy {
  /** El botón que arranca el análisis. Nunca automático: ver `detectionCost`. */
  detectShots: string;
  detecting: string;
  cancelDetection: string;
  /** Acompaña al número de cortes encontrados: las dos formas, elegidas con `counted`. */
  shotsFound: CountedText;
  noShots: string;
  /** El interruptor del imán, que se suma a los candidatos de imantado que ya había. */
  snapToShots: string;
  snapTolerance: string;
  /** Acompaña al número de fotogramas de la tolerancia. */
  toleranceFrames: CountedText;
  toleranceHelp: string;
  /**
   * El medio no declara cadencia y la tolerancia se calcula asumiendo 25 fps.
   *
   * Se dice siempre que pasa. La alternativa —convertir en silencio— deja al usuario creyendo que
   * ajustó doce fotogramas de su material cuando ajustó doce de otro.
   */
  assumedFrameRate: string;
  /** El resultado salió de la caché de `studio-cache`, así que el video no se volvió a leer. */
  fromCache: string;
  audioOnly: string;
  /** Lo que cuesta pulsar el botón, dicho antes de pulsarlo. */
  detectionCost: string;
}

const en: ShotsUiCopy = {
  detectShots: "Detect shot changes",
  detecting: "Detecting shot changes…",
  cancelDetection: "Cancel detection",
  shotsFound: { one: "shot change", other: "shot changes" },
  noShots: "No shot changes were found in this video.",
  snapToShots: "Snap to shot changes",
  snapTolerance: "Snap tolerance",
  toleranceFrames: { one: "frame", other: "frames" },
  toleranceHelp: "While you drag an edge, if a shot change falls within this many frames the edge lands exactly on the cut.",
  assumedFrameRate: "This media does not declare its frame rate, so the tolerance is measured assuming 25 fps.",
  fromCache: "These shot changes come from an earlier analysis of this same file; the video was not read again.",
  audioOnly: "This file has no video track, so there is nothing to detect shot changes in.",
  detectionCost: "Detecting reads the whole video from start to finish, which takes minutes on a long film. You can cancel it at any time, and the result is kept for the next time."
};

const es: ShotsUiCopy = {
  detectShots: "Detectar cambios de plano",
  detecting: "Detectando cambios de plano…",
  cancelDetection: "Cancelar la detección",
  shotsFound: { one: "cambio de plano", other: "cambios de plano" },
  noShots: "No se encontró ningún cambio de plano en este video.",
  snapToShots: "Imantar a los cambios de plano",
  snapTolerance: "Tolerancia del imán",
  toleranceFrames: { one: "fotograma", other: "fotogramas" },
  toleranceHelp: "Mientras arrastras un borde, si un cambio de plano cae dentro de esa cantidad de fotogramas el borde queda exactamente sobre el corte.",
  assumedFrameRate: "Este medio no declara su cadencia, así que la tolerancia se mide asumiendo 25 fps.",
  fromCache: "Estos cambios de plano salen de un análisis anterior de este mismo archivo; el video no se volvió a leer.",
  audioOnly: "Este archivo no tiene pista de video, así que no hay dónde detectar cambios de plano.",
  detectionCost: "Detectar lee el video entero de principio a fin, y en una película larga eso tarda minutos. Puedes cancelarlo cuando quieras y el resultado se guarda para la próxima vez."
};

const de: ShotsUiCopy = {
  detectShots: "Schnitte erkennen",
  detecting: "Schnitte werden erkannt…",
  cancelDetection: "Erkennung abbrechen",
  shotsFound: { one: "Schnitt", other: "Schnitte" },
  noShots: "In diesem Video wurde kein einziger Schnitt gefunden.",
  snapToShots: "An Schnitten einrasten",
  snapTolerance: "Einrast-Toleranz",
  toleranceFrames: { one: "Bild", other: "Bilder" },
  toleranceHelp: "Wenn beim Ziehen einer Kante ein Schnitt innerhalb dieser Anzahl von Bildern liegt, landet die Kante genau auf dem Schnitt.",
  assumedFrameRate: "Dieses Medium gibt seine Bildrate nicht an, daher wird die Toleranz mit angenommenen 25 fps gerechnet.",
  fromCache: "Diese Schnitte stammen aus einer früheren Analyse derselben Datei; das Video wurde nicht erneut gelesen.",
  audioOnly: "Diese Datei hat keine Videospur, also gibt es nichts, worin sich Schnitte finden ließen.",
  detectionCost: "Die Erkennung liest das gesamte Video von Anfang bis Ende; bei einem langen Film dauert das Minuten. Du kannst jederzeit abbrechen, und das Ergebnis bleibt für das nächste Mal erhalten."
};

const fr: ShotsUiCopy = {
  detectShots: "Détecter les changements de plan",
  detecting: "Détection des changements de plan…",
  cancelDetection: "Annuler la détection",
  shotsFound: { one: "changement de plan", other: "changements de plan" },
  noShots: "Aucun changement de plan n'a été trouvé dans cette vidéo.",
  snapToShots: "Aimanter aux changements de plan",
  snapTolerance: "Tolérance de l'aimant",
  toleranceFrames: { one: "image", other: "images" },
  toleranceHelp: "Pendant que tu déplaces un bord, si un changement de plan tombe dans cet intervalle d'images, le bord se pose exactement sur la coupe.",
  assumedFrameRate: "Ce média ne déclare pas sa cadence : la tolérance est donc calculée en supposant 25 ips.",
  fromCache: "Ces changements de plan proviennent d'une analyse précédente du même fichier ; la vidéo n'a pas été relue.",
  audioOnly: "Ce fichier n'a pas de piste vidéo : il n'y a rien où chercher des changements de plan.",
  detectionCost: "La détection lit toute la vidéo du début à la fin, ce qui prend plusieurs minutes sur un long métrage. Tu peux l'annuler à tout moment et le résultat est conservé pour la prochaine fois."
};

const it: ShotsUiCopy = {
  detectShots: "Rileva i cambi di inquadratura",
  detecting: "Rilevamento dei cambi di inquadratura…",
  cancelDetection: "Annulla il rilevamento",
  shotsFound: { one: "cambio di inquadratura", other: "cambi di inquadratura" },
  noShots: "In questo video non è stato trovato nessun cambio di inquadratura.",
  snapToShots: "Aggancia ai cambi di inquadratura",
  snapTolerance: "Tolleranza della calamita",
  toleranceFrames: { one: "fotogramma", other: "fotogrammi" },
  toleranceHelp: "Mentre trascini un bordo, se un cambio di inquadratura cade entro questo numero di fotogrammi il bordo si posa esattamente sullo stacco.",
  assumedFrameRate: "Questo file non dichiara la sua cadenza, quindi la tolleranza si calcola assumendo 25 fps.",
  fromCache: "Questi cambi di inquadratura vengono da un'analisi precedente dello stesso file; il video non è stato riletto.",
  audioOnly: "Questo file non ha una traccia video, quindi non c'è dove cercare i cambi di inquadratura.",
  detectionCost: "Il rilevamento legge tutto il video dall'inizio alla fine e su un film lungo ci mette minuti. Puoi annullarlo quando vuoi e il risultato resta salvato per la volta successiva."
};

const pt: ShotsUiCopy = {
  // «Detectar» y «detecção» se escriben así porque es la grafía que ya usa `i18n.ts`: dos ortografías
  // del mismo término en la misma pantalla se leen como un descuido, y aquí manda la consistencia.
  detectShots: "Detectar mudanças de plano",
  detecting: "A detectar mudanças de plano…",
  cancelDetection: "Cancelar a detecção",
  shotsFound: { one: "mudança de plano", other: "mudanças de plano" },
  noShots: "Não se encontrou nenhuma mudança de plano neste vídeo.",
  snapToShots: "Ajustar às mudanças de plano",
  snapTolerance: "Tolerância do íman",
  toleranceFrames: { one: "fotograma", other: "fotogramas" },
  toleranceHelp: "Enquanto arrastas uma extremidade, se uma mudança de plano cair dentro deste número de fotogramas a extremidade fica exatamente sobre o corte.",
  assumedFrameRate: "Este ficheiro não declara a sua cadência, por isso a tolerância é calculada assumindo 25 fps.",
  fromCache: "Estas mudanças de plano vêm de uma análise anterior do mesmo ficheiro; o vídeo não foi lido outra vez.",
  audioOnly: "Este ficheiro não tem faixa de vídeo, por isso não há onde procurar mudanças de plano.",
  detectionCost: "A detecção lê o vídeo inteiro do princípio ao fim e, num filme longo, isso demora minutos. Podes cancelar quando quiseres e o resultado fica guardado para a próxima vez."
};

const ja: ShotsUiCopy = {
  detectShots: "カット点を検出",
  detecting: "カット点を検出中…",
  cancelDetection: "検出を中止",
  // El japonés, el coreano y el chino no distinguen singular de plural: sus dos formas se escriben
  // iguales a propósito. Dejar `one` vacío sería un hueco que alguien acabaría rellenando mal.
  shotsFound: { one: "件のカット点", other: "件のカット点" },
  noShots: "この動画からカット点は見つかりませんでした。",
  snapToShots: "カット点にスナップ",
  snapTolerance: "スナップの許容範囲",
  toleranceFrames: { one: "フレーム", other: "フレーム" },
  toleranceHelp: "端をドラッグしているあいだ、この範囲のフレーム内にカット点があれば、端はカット点にぴったり吸い付きます。",
  assumedFrameRate: "この素材はフレームレートを申告していないため、許容範囲は 25 fps として計算しています。",
  fromCache: "このカット点は同じファイルを以前に解析した結果です。動画は読み直していません。",
  audioOnly: "このファイルには映像トラックがないため、カット点を探す対象がありません。",
  detectionCost: "検出では動画を最初から最後まで読み込むため、長編では数分かかります。いつでも中止でき、結果は次回のために保存されます。"
};

const ko: ShotsUiCopy = {
  detectShots: "컷 전환 감지",
  detecting: "컷 전환을 감지하는 중…",
  cancelDetection: "감지 취소",
  shotsFound: { one: "개의 컷 전환", other: "개의 컷 전환" },
  noShots: "이 영상에서 컷 전환을 찾지 못했습니다.",
  snapToShots: "컷 전환에 자석으로 붙이기",
  snapTolerance: "자석 허용 범위",
  toleranceFrames: { one: "프레임", other: "프레임" },
  toleranceHelp: "가장자리를 끄는 동안 이 프레임 수 안에 컷 전환이 있으면 가장자리가 컷에 정확히 붙습니다.",
  assumedFrameRate: "이 소재는 프레임 레이트를 알려 주지 않아, 허용 범위를 25 fps 기준으로 계산합니다.",
  fromCache: "이 컷 전환은 같은 파일을 이전에 분석한 결과입니다. 영상을 다시 읽지 않았습니다.",
  audioOnly: "이 파일에는 영상 트랙이 없어 컷 전환을 찾을 곳이 없습니다.",
  detectionCost: "감지는 영상을 처음부터 끝까지 읽기 때문에 긴 작품에서는 몇 분이 걸립니다. 언제든 취소할 수 있고, 결과는 다음을 위해 저장됩니다."
};

const zh: ShotsUiCopy = {
  detectShots: "检测镜头切换",
  detecting: "正在检测镜头切换…",
  cancelDetection: "取消检测",
  shotsFound: { one: "个镜头切换", other: "个镜头切换" },
  noShots: "在这个视频里没有找到镜头切换。",
  snapToShots: "磁吸到镜头切换",
  snapTolerance: "磁吸容差",
  toleranceFrames: { one: "帧", other: "帧" },
  toleranceHelp: "拖动字幕边缘时，如果这个帧数范围内有镜头切换，边缘就会正好落在切点上。",
  assumedFrameRate: "这个素材没有声明帧率，因此容差按 25 fps 计算。",
  fromCache: "这些镜头切换来自对同一个文件的上一次分析，没有重新读取视频。",
  audioOnly: "这个文件没有视频轨道，因此没有可以检测镜头切换的地方。",
  detectionCost: "检测会把整个视频从头读到尾，长片需要几分钟。你可以随时取消，结果会保存下来供下次使用。"
};

export const SHOTS_UI_COPY: Record<UiLanguage, ShotsUiCopy> = { en, es, de, fr, it, pt, ja, ko, zh };
