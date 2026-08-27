import type { UiLanguage } from "./i18n.js";
import type { CountedText } from "./plural.js";

/**
 * Textos del QA editorial del estudio: las pistas por cue, lo revisado, el filtro y el salto (P1-03).
 *
 * ## Por qué estos textos no se parecen a los de `qc-i18n.ts`
 *
 * Un `QcIssue` es un **hecho**: que un cue dure 3,2 s a 22 cps se verifica con una regla y con una
 * calculadora, y por eso el reporte lo llama «Incidencia» y le pone una severidad. Una pista
 * editorial es una **sospecha**: que unas palabras caigan fuera del habla detectada puede ser un
 * error de sincronización o puede ser un detector que no oyó una voz baja, y quién de los dos es no
 * lo sabe nadie hasta escuchar ese momento.
 *
 * Presentar las dos cosas con las mismas palabras es exactamente el «falso error presentado como
 * definitivo» que la aceptación de P1-03 prohíbe. Por eso aquí no hay vocabulario de veredicto:
 * ninguna de estas frases dice que algo esté mal, todas describen lo que se observó y dejan la
 * conclusión a quien escuche. Hay una prueba que lo comprueba palabra por palabra, en los nueve
 * idiomas, porque el tono es lo primero que se pierde cuando alguien añade una cadena con prisa.
 *
 * ## Por qué `laneClean` y `notMeasured` no se pueden parecer
 *
 * El espejo del falso error es el falso parte de buena salud. El motor local **no produce ninguna
 * medida de confianza** y Azure **no entrega intervalos de habla**: medido sobre los fixtures reales,
 * las 19 palabras de `local.normalized.json` van sin `confidence` y las 19 de
 * `azure.normalized.json` van sin `speechIntervals`. O sea que en cada resultado uno de los dos
 * carriles no se midió, y ése es el caso normal, no el raro. Si el panel dijera «no hay palabras con
 * baja confianza» sobre un resultado local estaría mintiendo con la misma soltura que un error
 * inventado.
 *
 * De ahí que `laneClean` diga que se midió y no salió nada, y que `notMeasured` diga que no había
 * qué medir. Son dos frases distintas a propósito, y `notMeasuredWhy` no culpa al motor ni promete
 * que la señal vaya a llegar: prometerla sería otra afirmación que nadie puede sostener.
 *
 * ## Por qué en español, francés, italiano y portugués no se llaman «pistas»
 *
 * Porque en una aplicación de subtítulos «pista» ya es la pista de audio, y el estudio habla de
 * pistas y canales en la misma pantalla. `pista`, `piste`, `traccia` y `faixa` estaban ocupadas, así
 * que estos idiomas usan la familia de «observación», que además suena a lo que es.
 *
 * ## Por qué los nueve idiomas están escritos enteros
 *
 * Los archivos viejos declaraban el inglés completo y los demás con `...en` más lo que sí se tradujo.
 * Añadir una clave nunca rompía nada y por eso nunca avisaba: 348 textos se vieron en inglés en siete
 * idiomas durante meses. Aquí cada idioma escribe sus veinte claves, sin heredar, y hay una prueba
 * que compara valor por valor contra el inglés.
 *
 * Los textos que acompañan a un número son {@link CountedText} y no cadenas: «1 palabras» llegó a
 * pantalla tres veces desde tres sitios distintos, y el tipo convierte ese descuido en un error de
 * compilación. Ojo con el francés y el portugués, que usan el singular con CERO.
 */
export interface EditorialUiCopy {
  /**
   * El título del bloque de pistas.
   *
   * Es una frase y no un sustantivo —«Worth a look», «Observaciones»— mientras que los filtros de
   * abajo sí son sustantivos: un título tiene sitio para marcar el tono y una pastilla de filtro no,
   * y el tono es la mitad del trabajo en este bloque.
   */
  hintsHeading: string;
  /** El carril de la confianza que declara el propio motor. Hoy sólo lo produce Azure. */
  lowConfidence: string;
  /** Qué significa, en una frase de observación: el motor dudó, no que la palabra esté mal. */
  lowConfidenceWhat: string;
  /** El carril del texto que cae fuera del habla detectada. Hoy sólo lo produce la ruta local. */
  overSilence: string;
  /** Qué significa, diciendo también que el detector puede ser el que se equivoca. */
  overSilenceWhat: string;
  /** La señal no existe en este resultado. No es «limpio»: ver el bloque de arriba. */
  notMeasured: string;
  /**
   * Por qué no se midió, **sin atribuir una causa que la interfaz no puede conocer**.
   *
   * `not-measured` llega por tres caminos: el motor no produce la señal, un reconformado dejó atrás
   * los intervalos de la línea de tiempo anterior, o el archivo los traía ilegibles. El texto decía
   * siempre el primero, así que tras reconformar una transcripción local acusaba al motor de no
   * entregar algo que sí había entregado. El titular era cierto; la explicación estaba inventada.
   */
  notMeasuredWhy: string;
  /** Se midió el archivo entero y no salió nada. Tiene que sonar a medido, no a «que se sepa». */
  laneClean: string;
  /**
   * Lo que se dice cuando se midió **una parte** del archivo y no salió nada.
   *
   * Existe porque `laneClean` promete el archivo entero, y esa promesa era falsa en cuanto había
   * un cue escrito a mano: sus palabras ya no respaldan su texto, así que queda fuera del reparto.
   * Un archivo con un cue revisable y quinientos a mano decía «se midió en todo el archivo».
   */
  lanePartial: string;
  /** Cuántos cues quedaron fuera. Acompaña a `lanePartial`. */
  skippedCues: CountedText;
  /** Aviso de que hay palabras señaladas que no caben en ninguna fila. */
  unplacedWords: string;
  /** Acompaña al número de palabras que disparan una pista dentro de un cue. */
  hintedWords: CountedText;
  /** Nombre accesible del botón que marca un cue como revisado (D-092: todo botón lo lleva). */
  markReviewed: string;
  /** El mismo botón cuando ya está marcado, que es lo que lee quien va con lector de pantalla. */
  unmarkReviewed: string;
  /** Acompaña al número de cues que alguien ya dio por buenos. */
  reviewedCount: CountedText;
  filterAll: string;
  filterUnreviewed: string;
  /** Los cues con `QcIssue`, que son hechos: usa el vocabulario del reporte de QC. */
  filterIssues: string;
  /** Los cues con pistas, que son sospechas: usa el vocabulario de este archivo. */
  filterHints: string;
  /** El filtro no oculta cues, sólo dirige el salto; de ahí que estos dos hablen de saltar. */
  nextMatch: string;
  previousMatch: string;
  noMatches: string;
  /**
   * Al recomponer se perdieron marcas porque esos cues cambiaron de bordes.
   *
   * Parece una pérdida y es lo correcto: una marca de revisado dice «alguien leyó esto», y un cue
   * que ya no empieza y termina donde empezaba no es lo que esa persona leyó. Se avisa en vez de
   * hacerlo callando, porque una marca que desaparece sin explicación se lee como un defecto.
   */
  reviewLost: string;
}

const en: EditorialUiCopy = {
  hintsHeading: "Worth a look",
  lowConfidence: "Low confidence",
  lowConfidenceWhat: "The transcription engine itself reported that it was less sure of these words than of the rest. Worth listening to that moment again.",
  overSilence: "Text over silence",
  overSilenceWhat: "These words fall outside the speech the detector found. Sometimes the detector did not hear a quiet voice, and sometimes the timing drifted; listening to that moment tells you which.",
  notMeasured: "Not measured",
  notMeasuredWhy: "This review has no measurement for that signal. Not every engine reports it, and a reconform leaves the earlier one behind. That is not the same as a clean lane, and it is not a promise that it will arrive later.",
  laneClean: "Measured across the whole file, and nothing came up.",
  lanePartial: "Nothing came up in the part that could be measured. Some of the file was left out.",
  skippedCues: { one: "cue left out", other: "cues left out" },
  unplacedWords: "Some flagged words do not belong to any cue, so they are not shown on a row.",
  hintedWords: { one: "word", other: "words" },
  markReviewed: "Mark this cue as reviewed",
  unmarkReviewed: "Remove the reviewed mark from this cue",
  reviewedCount: { one: "cue reviewed", other: "cues reviewed" },
  filterAll: "All",
  filterUnreviewed: "Unreviewed",
  filterIssues: "With findings",
  filterHints: "With hints",
  nextMatch: "Go to the next matching cue",
  previousMatch: "Go to the previous matching cue",
  noMatches: "No cue matches this filter right now.",
  reviewLost: "Recomposing moved the edges of some cues, so their reviewed marks were let go: a cue that no longer starts and ends where it did is not the one you read."
};

const es: EditorialUiCopy = {
  hintsHeading: "Observaciones",
  lowConfidence: "Confianza baja",
  lowConfidenceWhat: "El motor de transcripción dijo por su cuenta que de estas palabras estaba menos seguro que del resto. Vale la pena volver a escuchar ese momento.",
  overSilence: "Texto sobre silencio",
  overSilenceWhat: "Estas palabras caen fuera del habla que encontró el detector. A veces el detector no oyó una voz baja y a veces los tiempos se corrieron; escuchar ese momento te dice cuál de las dos.",
  notMeasured: "No se midió",
  notMeasuredWhy: "Esta revisión no trae ninguna medición de esa señal. No todos los motores la entregan, y un reconformado deja atrás la anterior. Eso no es lo mismo que un carril limpio, y tampoco promete que vaya a llegar después.",
  laneClean: "Se midió en todo el archivo y no salió nada.",
  lanePartial: "En la parte que se pudo medir no salió nada. Una parte del archivo quedó fuera.",
  skippedCues: { one: "subtítulo fuera", other: "subtítulos fuera" },
  unplacedWords: "Algunas palabras señaladas no pertenecen a ningún subtítulo, así que no salen en ninguna fila.",
  hintedWords: { one: "palabra", other: "palabras" },
  markReviewed: "Marcar este subtítulo como revisado",
  unmarkReviewed: "Quitar la marca de revisado de este subtítulo",
  reviewedCount: { one: "subtítulo revisado", other: "subtítulos revisados" },
  filterAll: "Todos",
  filterUnreviewed: "Sin revisar",
  filterIssues: "Con incidencias",
  filterHints: "Con observaciones",
  nextMatch: "Ir al siguiente subtítulo que coincide",
  previousMatch: "Ir al subtítulo anterior que coincide",
  noMatches: "Ningún subtítulo coincide con este filtro por ahora.",
  reviewLost: "Al recomponer se movieron los bordes de algunos subtítulos, así que sus marcas de revisado se soltaron: un subtítulo que ya no empieza y termina donde empezaba no es el que leíste."
};

const de: EditorialUiCopy = {
  hintsHeading: "Beobachtungen",
  // «Hinweis» está ocupada: así se llama la severidad `advisory` en `qc-i18n.ts`. Usarla aquí borraría
  // justo la línea entre el hecho y la sospecha que este archivo existe para trazar.
  lowConfidence: "Geringe Konfidenz",
  lowConfidenceWhat: "Die Transkriptions-Engine hat selbst gemeldet, dass sie sich bei diesen Wörtern weniger sicher war als beim Rest. Hör dir die Stelle noch einmal an.",
  overSilence: "Text über Stille",
  overSilenceWhat: "Diese Wörter liegen außerhalb der Sprache, die der Detektor gefunden hat. Mal hat der Detektor eine leise Stimme nicht gehört, mal sind die Zeiten verrutscht; die Stelle selbst verrät, was davon.",
  notMeasured: "Nicht gemessen",
  notMeasuredWhy: "Für diese Fassung liegt keine Messung dieses Signals vor. Nicht jede Engine liefert es, und ein Neuabgleich lässt die vorherige zurück. Das ist nicht dasselbe wie eine saubere Spur, und es ist kein Versprechen, dass sie später kommt.",
  laneClean: "Über die ganze Datei gemessen, und es ist nichts aufgetaucht.",
  lanePartial: "Im messbaren Teil ist nichts aufgetaucht. Ein Teil der Datei blieb außen vor.",
  skippedCues: { one: "Untertitel ausgelassen", other: "Untertitel ausgelassen" },
  unplacedWords: "Einige markierte Wörter gehören zu keinem Untertitel und erscheinen deshalb in keiner Zeile.",
  hintedWords: { one: "Wort", other: "Wörter" },
  markReviewed: "Diesen Untertitel als durchgesehen markieren",
  unmarkReviewed: "Die Markierung von diesem Untertitel entfernen",
  // Der Plural von «Untertitel» ist «Untertitel»: beide Formen stehen absichtlich gleich da.
  reviewedCount: { one: "Untertitel durchgesehen", other: "Untertitel durchgesehen" },
  filterAll: "Alle",
  filterUnreviewed: "Nicht durchgesehen",
  filterIssues: "Mit Befunden",
  filterHints: "Mit Beobachtungen",
  nextMatch: "Zum nächsten passenden Untertitel springen",
  previousMatch: "Zum vorherigen passenden Untertitel springen",
  noMatches: "Im Moment passt kein Untertitel zu diesem Filter.",
  reviewLost: "Beim Neuumbrechen haben sich die Kanten einiger Untertitel verschoben, deshalb sind ihre Markierungen weggefallen: ein Untertitel, der anderswo anfängt und aufhört, ist nicht mehr der, den du gelesen hast."
};

const fr: EditorialUiCopy = {
  hintsHeading: "Observations",
  lowConfidence: "Confiance faible",
  lowConfidenceWhat: "Le moteur de transcription a signalé de lui-même qu'il était moins sûr de ces mots que du reste. Cela vaut la peine de réécouter ce passage.",
  overSilence: "Texte sur du silence",
  overSilenceWhat: "Ces mots tombent en dehors de la parole détectée. Parfois le détecteur n'a pas entendu une voix basse, parfois les temps ont glissé : écouter le passage te dira lequel des deux.",
  notMeasured: "Non mesuré",
  notMeasuredWhy: "Cette révision ne contient aucune mesure de ce signal. Tous les moteurs ne le fournissent pas, et un reconformage laisse la précédente derrière lui. Ce n'est pas la même chose qu'une piste propre, et ce n'est pas une promesse qu'elle arrivera plus tard.",
  laneClean: "Mesuré sur tout le fichier, et rien n'est ressorti.",
  lanePartial: "Rien n'est ressorti de la partie mesurable. Une partie du fichier est restée de côté.",
  skippedCues: { one: "sous-titre écarté", other: "sous-titres écartés" },
  unplacedWords: "Certains mots signalés n'appartiennent à aucun sous-titre : ils n'apparaissent sur aucune ligne.",
  hintedWords: { one: "mot", other: "mots" },
  markReviewed: "Marquer ce sous-titre comme relu",
  unmarkReviewed: "Retirer la marque de relecture de ce sous-titre",
  reviewedCount: { one: "sous-titre relu", other: "sous-titres relus" },
  filterAll: "Tous",
  filterUnreviewed: "Non relus",
  filterIssues: "Avec constats",
  filterHints: "Avec observations",
  nextMatch: "Aller au sous-titre correspondant suivant",
  previousMatch: "Aller au sous-titre correspondant précédent",
  noMatches: "Aucun sous-titre ne correspond à ce filtre pour l'instant.",
  reviewLost: "La recomposition a déplacé les bords de certains sous-titres, leurs marques de relecture ont donc été lâchées : un sous-titre qui ne commence et ne finit plus au même endroit n'est pas celui que tu as lu."
};

const it: EditorialUiCopy = {
  hintsHeading: "Osservazioni",
  lowConfidence: "Confidenza bassa",
  lowConfidenceWhat: "Il motore di trascrizione ha segnalato da sé di essere meno sicuro di queste parole che del resto. Vale la pena riascoltare quel punto.",
  overSilence: "Testo sul silenzio",
  overSilenceWhat: "Queste parole cadono fuori dal parlato che il rilevatore ha trovato. A volte il rilevatore non ha sentito una voce bassa, a volte i tempi si sono spostati: ascoltare quel punto ti dice quale delle due.",
  notMeasured: "Non misurato",
  notMeasuredWhy: "Questa revisione non contiene nessuna misura di quel segnale. Non tutti i motori lo forniscono, e un riconformato si lascia indietro quella precedente. Non è la stessa cosa di una corsia pulita, e non promette che arriverà più avanti.",
  laneClean: "Misurato su tutto il file e non è emerso nulla.",
  lanePartial: "Nella parte che si è potuta misurare non è emerso nulla. Una parte del file è rimasta fuori.",
  skippedCues: { one: "sottotitolo escluso", other: "sottotitoli esclusi" },
  unplacedWords: "Alcune parole segnalate non appartengono a nessun sottotitolo, quindi non compaiono in nessuna riga.",
  hintedWords: { one: "parola", other: "parole" },
  markReviewed: "Segna questo sottotitolo come revisionato",
  unmarkReviewed: "Togli il segno di revisionato da questo sottotitolo",
  reviewedCount: { one: "sottotitolo revisionato", other: "sottotitoli revisionati" },
  filterAll: "Tutti",
  filterUnreviewed: "Non revisionati",
  filterIssues: "Con rilievi",
  filterHints: "Con osservazioni",
  nextMatch: "Vai al sottotitolo corrispondente successivo",
  previousMatch: "Vai al sottotitolo corrispondente precedente",
  noMatches: "Al momento nessun sottotitolo corrisponde a questo filtro.",
  reviewLost: "Ricomponendo si sono spostati i bordi di alcuni sottotitoli, quindi i loro segni di revisione sono stati lasciati andare: un sottotitolo che non comincia e non finisce più dov'era non è quello che hai letto."
};

const pt: EditorialUiCopy = {
  hintsHeading: "Observações",
  lowConfidence: "Confiança baixa",
  lowConfidenceWhat: "O motor de transcrição indicou por si próprio que estava menos seguro destas palavras do que do resto. Vale a pena ouvir esse momento outra vez.",
  overSilence: "Texto sobre silêncio",
  // «Detector» y no «detetor» por lo mismo que en `shots-i18n.ts`: manda la grafía que ya usa
  // `i18n.ts`, y dos ortografías del mismo término en la misma pantalla se leen como un descuido.
  overSilenceWhat: "Estas palavras caem fora da fala que o detector encontrou. Umas vezes o detector não ouviu uma voz baixa, outras vezes os tempos deslizaram; ouvir esse momento diz-te qual das duas.",
  notMeasured: "Não medido",
  notMeasuredWhy: "Esta revisão não traz nenhuma medição desse sinal. Nem todos os motores o entregam, e um reconformado deixa a anterior para trás. Isso não é o mesmo que uma faixa limpa, e também não promete que venha mais tarde.",
  laneClean: "Medido no ficheiro inteiro e não saiu nada.",
  lanePartial: "Na parte que se conseguiu medir não saiu nada. Uma parte do ficheiro ficou de fora.",
  skippedCues: { one: "legenda de fora", other: "legendas de fora" },
  unplacedWords: "Algumas palavras assinaladas não pertencem a nenhuma legenda, por isso não aparecem em nenhuma linha.",
  hintedWords: { one: "palavra", other: "palavras" },
  markReviewed: "Marcar esta legenda como revista",
  unmarkReviewed: "Retirar a marca de revista desta legenda",
  reviewedCount: { one: "legenda revista", other: "legendas revistas" },
  filterAll: "Todas",
  filterUnreviewed: "Por rever",
  filterIssues: "Com ocorrências",
  filterHints: "Com observações",
  nextMatch: "Ir para a legenda correspondente seguinte",
  previousMatch: "Ir para a legenda correspondente anterior",
  noMatches: "Neste momento nenhuma legenda corresponde a este filtro.",
  reviewLost: "Ao recompor, as extremidades de algumas legendas mudaram, por isso as suas marcas de revista foram largadas: uma legenda que já não começa e acaba onde começava não é a que leste."
};

const ja: EditorialUiCopy = {
  hintsHeading: "気になる点",
  lowConfidence: "信頼度が低い語",
  lowConfidenceWhat: "文字起こしエンジン自身が、これらの語はほかより自信がないと申告しています。その箇所をもう一度聞いてみるとよさそうです。",
  overSilence: "無音にかかる語",
  overSilenceWhat: "これらの語は、検出された発話の外側にかかっています。小さな声を検出器が拾えていないこともあれば、時間がずれていることもあります。その箇所を聞けば、どちらなのか分かります。",
  notMeasured: "未計測",
  notMeasuredWhy: "この版には、その情報の計測がありません。すべてのエンジンが出すわけではなく、再コンフォームすると前の計測は残りません。これは「計測して何も出なかった」とは別のことで、あとから出てくるという約束でもありません。",
  laneClean: "ファイル全体を計測して、何も出ませんでした。",
  lanePartial: "計測できた範囲では何も出ませんでした。ファイルの一部は対象外です。",
  skippedCues: { one: "件を対象外", other: "件を対象外" },
  unplacedWords: "印の付いた語の一部はどのカットにも属さないため、行には表示されません。",
  // El japonés, el coreano y el chino no distinguen singular de plural: sus dos formas se escriben
  // iguales a propósito. Dejar `one` vacío sería un hueco que alguien acabaría rellenando mal.
  hintedWords: { one: "語", other: "語" },
  markReviewed: "この字幕を確認済みにする",
  unmarkReviewed: "この字幕の確認済みを取り消す",
  reviewedCount: { one: "件の字幕を確認済み", other: "件の字幕を確認済み" },
  filterAll: "すべて",
  filterUnreviewed: "未確認",
  filterIssues: "指摘あり",
  filterHints: "気になる点あり",
  nextMatch: "次の該当する字幕へ",
  previousMatch: "前の該当する字幕へ",
  noMatches: "いまこの絞り込みに当てはまる字幕はありません。",
  reviewLost: "再構成で一部の字幕の端が動いたため、その確認済みの印は外しました。始まりと終わりが変わった字幕は、あなたが読んだものとは別の字幕だからです。"
};

const ko: EditorialUiCopy = {
  hintsHeading: "살펴볼 점",
  lowConfidence: "신뢰도가 낮은 단어",
  lowConfidenceWhat: "전사 엔진이 스스로 이 단어들은 나머지보다 확신이 덜하다고 알려 왔습니다. 그 대목을 다시 들어 보면 좋겠습니다.",
  overSilence: "무음 구간에 걸친 말",
  overSilenceWhat: "이 단어들은 검출된 발화 바깥에 놓여 있습니다. 작은 목소리를 검출기가 놓쳤을 수도 있고, 시간이 밀렸을 수도 있습니다. 그 대목을 들어 보면 어느 쪽인지 알 수 있습니다.",
  notMeasured: "측정 안 됨",
  notMeasuredWhy: "이 검토본에는 그 신호의 측정이 없습니다. 모든 엔진이 내주지는 않고, 리컨폼을 하면 이전 측정은 남지 않습니다. 이것은 깨끗한 레인과 다르며, 나중에 생긴다는 약속도 아닙니다.",
  laneClean: "파일 전체를 측정했고, 나온 것이 없습니다.",
  lanePartial: "측정할 수 있었던 부분에서는 나온 것이 없습니다. 파일의 일부는 제외됐습니다.",
  skippedCues: { one: "개 제외", other: "개 제외" },
  unplacedWords: "표시된 단어 일부는 어느 자막에도 속하지 않아 행에 나오지 않습니다.",
  hintedWords: { one: "개의 단어", other: "개의 단어" },
  markReviewed: "이 자막을 검토함으로 표시",
  unmarkReviewed: "이 자막의 검토 표시 해제",
  reviewedCount: { one: "개의 자막을 검토함", other: "개의 자막을 검토함" },
  filterAll: "전체",
  filterUnreviewed: "미검토",
  filterIssues: "지적 사항 있음",
  filterHints: "살펴볼 점 있음",
  nextMatch: "다음 해당 자막으로 이동",
  previousMatch: "이전 해당 자막으로 이동",
  noMatches: "지금 이 필터에 해당하는 자막이 없습니다.",
  reviewLost: "재구성하면서 일부 자막의 경계가 움직여, 그 검토 표시는 놓아 주었습니다. 시작과 끝이 달라진 자막은 읽었던 그 자막이 아니기 때문입니다."
};

const zh: EditorialUiCopy = {
  hintsHeading: "值得留意的地方",
  lowConfidence: "置信度偏低的词",
  lowConfidenceWhat: "转写引擎自己表示，对这几个词不如对其余部分有把握。可以回去再听一遍那个位置。",
  overSilence: "落在静音处的词",
  overSilenceWhat: "这些词落在检测到的语音之外。有时是检测器没听见轻声说话，有时是时间轴偏了；听一下那个位置就知道是哪一种。",
  notMeasured: "未测量",
  notMeasuredWhy: "这一版没有这项信号的测量。并不是每个引擎都会给出它，重新套对也会把之前的留在后面。这和「测过而没有发现」不是一回事，也不承诺以后会有。",
  laneClean: "已经把整个文件测过一遍，没有出现任何东西。",
  lanePartial: "在可以测量的部分里没有出现任何东西。文件的一部分没有纳入。",
  skippedCues: { one: "条未纳入", other: "条未纳入" },
  unplacedWords: "有些标记出来的词不属于任何一条字幕，因此不会显示在行里。",
  hintedWords: { one: "个词", other: "个词" },
  markReviewed: "把这条字幕标记为已复核",
  unmarkReviewed: "取消这条字幕的已复核标记",
  reviewedCount: { one: "条字幕已复核", other: "条字幕已复核" },
  filterAll: "全部",
  filterUnreviewed: "未复核",
  filterIssues: "有问题",
  filterHints: "有值得留意的地方",
  nextMatch: "跳到下一条符合的字幕",
  previousMatch: "跳到上一条符合的字幕",
  noMatches: "目前没有字幕符合这个筛选条件。",
  reviewLost: "重新排版让一些字幕的边界动了，所以它们的已复核标记没有保留：起点和终点都变了的字幕，已经不是你看过的那一条。"
};

export const EDITORIAL_UI_COPY: Record<UiLanguage, EditorialUiCopy> = { en, es, de, fr, it, pt, ja, ko, zh };
