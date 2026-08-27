import type { UiLanguage } from "./i18n.js";
import type { CountedText } from "./plural.js";

/**
 * Textos de la lista de idiomas de destino: elegirlos, verlos correr y saber qué salió (P1-05).
 *
 * ## Por qué estos textos y no una casilla más
 *
 * Hasta P1-05 se traducía a **un** idioma, y un selector no necesita explicarse. Una lista sí, por
 * tres motivos que no son de adorno:
 *
 * 1. **Hay un tope de idiomas y hay que decir por qué existe.** `limitWhy` no dice «máximo ocho»:
 *    dice que cada idioma es una pasada completa del modelo sobre todos los cues y que un video
 *    largo por ocho idiomas es una noche entera. Un tope sin motivo se lee como un capricho del
 *    programa, y quien lo lee así intenta saltárselo o se enfada. Con el coste delante, la decisión
 *    es suya y está informada.
 * 2. **El orden significa algo.** Se traduce en el orden en que el usuario los eligió, así que si
 *    cancela a la mitad se lleva hechos los que más le importaban. Eso sólo sirve si lo sabe antes
 *    de ordenar la lista, no después de cancelar: de ahí `orderMatters`.
 * 3. **Un idioma puede fallar sin llevarse a los demás.** Es el criterio de aceptación de la tanda.
 *    `languageFailed` y `partialResult` existen para contarlo **sin dramatismo**: si el aviso de que
 *    falló el coreano ocupa la pantalla como si se hubiera perdido el trabajo entero, el usuario
 *    cancela lo que sí estaba saliendo bien. Las dos frases dicen lo mismo desde sitios distintos —la
 *    primera mientras corre, la segunda al terminar— y las dos terminan diciendo qué **sí** hay.
 *
 * ## Por qué el tope viaja como `{count}` y no escrito
 *
 * `MAXIMUM_TRANSLATION_TARGETS` vive en `apps/desktop/src/translation-targets.ts`, que es quien lo
 * hace cumplir. Escribir «ocho» en nueve idiomas serían nueve sitios donde el número se queda viejo
 * el día que cambie, y nadie lo notaría porque el texto seguiría compilando. `limitReached` y
 * `limitWhy` llevan un hueco y el número lo pone quien los pinta. Por eso `limitWhy` es un texto
 * contado aunque su forma singular no se vea nunca con el tope en ocho: en cuanto una frase lleva un
 * número dentro, el tipo es el que impide que alguien la pegue a un `1` en la forma equivocada.
 *
 * ## Por qué los nueve idiomas están escritos enteros
 *
 * Los archivos viejos declaraban el inglés completo y los demás con `...en` más lo que sí se tradujo.
 * Añadir una clave nunca rompía nada, y por eso nunca avisaba: 348 textos se veían en inglés en siete
 * idiomas durante meses sin una sola señal. Aquí cada idioma escribe sus doce claves, sin heredar, y
 * `tests/translation-targets-i18n.test.ts` compara valor por valor contra el inglés.
 *
 * Los textos que acompañan a un número son {@link CountedText} y no cadenas. No es ceremonia: «1
 * idiomas» es exactamente el defecto que llegó tres veces a pantalla desde tres sitios distintos, y
 * el tipo lo convierte en un error de compilación. Ojo con el francés y el portugués, que usan el
 * singular con CERO, y con ja/ko/zh, que tienen una sola forma.
 */
export interface TranslationTargetsUiCopy {
  /** La etiqueta de la lista de destinos. Sustituye al selector de un solo idioma. */
  translateTo: string;
  /** El control que añade un idioma más a la lista. */
  addLanguage: string;
  /**
   * El nombre accesible del botón que quita un idioma.
   *
   * Lleva `{language}` dentro **a propósito**: con ocho chips en fila, ocho botones que se llamen
   * todos «Quitar» dejan a quien navega con lector de pantalla sin saber cuál está tocando. D-092.
   */
  removeLanguage: string;
  /** Cuántos idiomas hay elegidos ahora mismo. Lleva `{count}`. */
  selectedCount: CountedText;
  /** Se llegó al tope, y cuántos caben. El número llega por `{count}`: ver la cabecera. */
  limitReached: CountedText;
  /**
   * Por qué hay un tope, dicho como lo que es: el coste. Lleva `{count}`.
   *
   * Es la frase que evita que el tope parezca arbitrario. Si alguien la acorta a «máximo ocho
   * idiomas», este bloque pierde su motivo de existir.
   */
  limitWhy: CountedText;
  /** Que el orden de la lista es el orden de traducción, y qué significa eso al cancelar. */
  /**
   * Qué pasa con el orden, y qué pasa al cancelar.
   *
   * Decía «se traducen en el orden en que los añadiste» y «si cancelas te llevas hechos los
   * primeros». Las dos eran falsas: los idiomas se agrupan por modelo para cargarlo una sola vez,
   * y los archivos se escriben al final, así que cancelar deja la carpeta vacía. Lo que sí
   * sobrevive son los checkpoints, y eso es mejor noticia que lo que prometía la frase falsa.
   */
  orderMatters: string;
  /** La lista está vacía: no se traduce a nada y sólo queda el original. */
  noTranslation: string;
  /** Mientras corre: por qué idioma va. Lleva `{language}`. */
  translatingLanguage: string;
  /** Ese idioma terminó. Lleva `{language}`. */
  languageDone: string;
  /**
   * Ese idioma no salió. Lleva `{language}`.
   *
   * Termina diciendo que los demás siguen porque sin esa mitad el aviso se lee como «se cayó todo»,
   * y la reacción a eso es cancelar lo que sí iba bien.
   */
  languageFailed: string;
  /** Al terminar: salieron unos y otros no, y dónde está lo que sí salió. Lleva `{count}`. */
  partialResult: CountedText;
}

const en: TranslationTargetsUiCopy = {
  translateTo: "Translate subtitles into",
  addLanguage: "Add a language",
  removeLanguage: "Remove {language} from the list",
  selectedCount: { one: "{count} language", other: "{count} languages" },
  limitReached: {
    one: "That is the limit: one job translates into at most {count} language.",
    other: "That is the limit: one job translates into at most {count} languages."
  },
  limitWhy: {
    one: "Every language is a full pass of the model over every subtitle, so a long video into {count} language is a whole night of work. The limit is there so the button does not offer something that looks free and is not.",
    other: "Every language is a full pass of the model over every subtitle, so a long video into {count} languages is a whole night of work. The limit is there so the button does not offer something that looks free and is not."
  },
  orderMatters: "Some languages share a translation engine and are done together, so the exact order can shift. If you cancel, the work already done is kept and picks up where it left off next time.",
  noTranslation: "Do not translate into any language",
  translatingLanguage: "Translating into {language}…",
  languageDone: "{language} is finished.",
  languageFailed: "{language} did not come out. The remaining languages carry on.",
  partialResult: {
    one: "{count} language did not come out. The ones that did are in the output folder, and the original was left untouched.",
    other: "{count} languages did not come out. The ones that did are in the output folder, and the original was left untouched."
  }
};

const es: TranslationTargetsUiCopy = {
  translateTo: "Traducir subtítulos a",
  addLanguage: "Añadir un idioma",
  removeLanguage: "Quitar {language} de la lista",
  selectedCount: { one: "{count} idioma", other: "{count} idiomas" },
  limitReached: {
    one: "Ese es el tope: un trabajo traduce a {count} idioma como máximo.",
    other: "Ese es el tope: un trabajo traduce a {count} idiomas como máximo."
  },
  limitWhy: {
    one: "Cada idioma es una pasada completa del modelo sobre todos los subtítulos, así que un video largo a {count} idioma es una noche entera. El tope está para que el botón no ofrezca algo que parece gratis y no lo es.",
    other: "Cada idioma es una pasada completa del modelo sobre todos los subtítulos, así que un video largo a {count} idiomas es una noche entera. El tope está para que el botón no ofrezca algo que parece gratis y no lo es."
  },
  orderMatters: "Algunos idiomas comparten motor de traducción y se hacen juntos, así que el orden exacto puede cambiar. Si cancelas, lo avanzado se guarda y la próxima vez continúa donde iba.",
  noTranslation: "No traducir a ningún idioma",
  translatingLanguage: "Traduciendo a {language}…",
  languageDone: "{language} ya está listo.",
  languageFailed: "{language} no salió. Los demás idiomas siguen.",
  partialResult: {
    one: "{count} idioma no salió. Los que sí salieron están en la carpeta de salida, y el original quedó intacto.",
    other: "{count} idiomas no salieron. Los que sí salieron están en la carpeta de salida, y el original quedó intacto."
  }
};

const de: TranslationTargetsUiCopy = {
  translateTo: "Untertitel übersetzen in",
  addLanguage: "Eine Sprache hinzufügen",
  removeLanguage: "{language} aus der Liste entfernen",
  selectedCount: { one: "{count} Sprache", other: "{count} Sprachen" },
  limitReached: {
    one: "Das ist die Grenze: ein Auftrag übersetzt in höchstens {count} Sprache.",
    other: "Das ist die Grenze: ein Auftrag übersetzt in höchstens {count} Sprachen."
  },
  limitWhy: {
    one: "Jede Sprache ist ein vollständiger Durchlauf des Modells über sämtliche Untertitel; ein langes Video in {count} Sprache ist damit eine ganze Nacht Arbeit. Die Grenze sorgt dafür, dass die Schaltfläche nichts anbietet, was gratis aussieht und es nicht ist.",
    other: "Jede Sprache ist ein vollständiger Durchlauf des Modells über sämtliche Untertitel; ein langes Video in {count} Sprachen ist damit eine ganze Nacht Arbeit. Die Grenze sorgt dafür, dass die Schaltfläche nichts anbietet, was gratis aussieht und es nicht ist."
  },
  orderMatters: "Einige Sprachen teilen sich eine Übersetzungs-Engine und werden zusammen erledigt, daher kann sich die genaue Reihenfolge verschieben. Wenn du abbrichst, bleibt das Erledigte erhalten und es geht beim nächsten Mal dort weiter.",
  noTranslation: "In keine Sprache übersetzen",
  translatingLanguage: "{language} wird gerade übersetzt…",
  languageDone: "{language} ist fertig.",
  languageFailed: "{language} hat nicht geklappt. Die übrigen Sprachen laufen weiter.",
  partialResult: {
    one: "{count} Sprache hat nicht geklappt. Die anderen liegen im Ausgabeordner, und das Original blieb unangetastet.",
    other: "{count} Sprachen haben nicht geklappt. Die anderen liegen im Ausgabeordner, und das Original blieb unangetastet."
  }
};

const fr: TranslationTargetsUiCopy = {
  translateTo: "Traduire les sous-titres en",
  addLanguage: "Ajouter une langue",
  removeLanguage: "Retirer {language} de la liste",
  selectedCount: { one: "{count} langue", other: "{count} langues" },
  limitReached: {
    one: "C'est la limite : un traitement traduit vers {count} langue au maximum.",
    other: "C'est la limite : un traitement traduit vers {count} langues au maximum."
  },
  limitWhy: {
    one: "Chaque langue est un passage complet du modèle sur tous les sous-titres : une vidéo longue vers {count} langue, c'est une nuit entière. La limite est là pour que le bouton ne propose pas quelque chose qui a l'air gratuit et ne l'est pas.",
    other: "Chaque langue est un passage complet du modèle sur tous les sous-titres : une vidéo longue vers {count} langues, c'est une nuit entière. La limite est là pour que le bouton ne propose pas quelque chose qui a l'air gratuit et ne l'est pas."
  },
  orderMatters: "Certaines langues partagent un moteur de traduction et sont traitées ensemble : l'ordre exact peut donc changer. Si tu annules, le travail déjà fait est conservé et reprend là où il s'était arrêté.",
  noTranslation: "Ne traduire vers aucune langue",
  translatingLanguage: "Traduction vers {language} en cours…",
  languageDone: "{language} est terminé.",
  languageFailed: "{language} n'a pas abouti. Les autres langues continuent.",
  partialResult: {
    one: "{count} langue n'a pas abouti. Celles qui ont abouti sont dans le dossier de sortie, et l'original est resté intact.",
    other: "{count} langues n'ont pas abouti. Celles qui ont abouti sont dans le dossier de sortie, et l'original est resté intact."
  }
};

const it: TranslationTargetsUiCopy = {
  translateTo: "Traduci i sottotitoli in",
  addLanguage: "Aggiungi una lingua",
  removeLanguage: "Togli {language} dall'elenco",
  selectedCount: { one: "{count} lingua", other: "{count} lingue" },
  limitReached: {
    one: "Questo è il limite: un lavoro traduce al massimo in {count} lingua.",
    other: "Questo è il limite: un lavoro traduce al massimo in {count} lingue."
  },
  limitWhy: {
    one: "Ogni lingua è una passata completa del modello su tutti i sottotitoli, quindi un video lungo in {count} lingua è una nottata intera. Il limite serve perché il pulsante non offra una cosa che sembra gratis e non lo è.",
    other: "Ogni lingua è una passata completa del modello su tutti i sottotitoli, quindi un video lungo in {count} lingue è una nottata intera. Il limite serve perché il pulsante non offra una cosa che sembra gratis e non lo è."
  },
  orderMatters: "Alcune lingue condividono il motore di traduzione e si fanno insieme, quindi l'ordine esatto può cambiare. Se annulli, quello che si è fatto resta e la volta dopo riprende da lì.",
  noTranslation: "Non tradurre in nessuna lingua",
  translatingLanguage: "Traduzione in {language} in corso…",
  languageDone: "{language} è pronto.",
  languageFailed: "{language} non è riuscita. Le altre lingue proseguono.",
  partialResult: {
    one: "{count} lingua non è riuscita. Quelle riuscite sono nella cartella di uscita e l'originale è rimasto intatto.",
    other: "{count} lingue non sono riuscite. Quelle riuscite sono nella cartella di uscita e l'originale è rimasto intatto."
  }
};

const pt: TranslationTargetsUiCopy = {
  // «Idioma» y no «língua» porque es lo que ya dice `i18n.ts` en portugués: dos palabras para lo
  // mismo en la misma pantalla se leen como un descuido, y aquí manda la consistencia.
  translateTo: "Traduzir legendas para",
  addLanguage: "Adicionar um idioma",
  removeLanguage: "Retirar {language} da lista",
  selectedCount: { one: "{count} idioma", other: "{count} idiomas" },
  limitReached: {
    one: "É este o limite: um trabalho traduz no máximo para {count} idioma.",
    other: "É este o limite: um trabalho traduz no máximo para {count} idiomas."
  },
  limitWhy: {
    one: "Cada idioma é uma passagem completa do modelo por todas as legendas, por isso um vídeo longo para {count} idioma é uma noite inteira. O limite existe para que o botão não ofereça uma coisa que parece de graça e não é.",
    other: "Cada idioma é uma passagem completa do modelo por todas as legendas, por isso um vídeo longo para {count} idiomas é uma noite inteira. O limite existe para que o botão não ofereça uma coisa que parece de graça e não é."
  },
  orderMatters: "Alguns idiomas partilham o motor de tradução e fazem-se juntos, por isso a ordem exacta pode mudar. Se cancelares, o que já se fez fica guardado e da próxima vez continua daí.",
  noTranslation: "Não traduzir para nenhum idioma",
  translatingLanguage: "A traduzir para {language}…",
  languageDone: "{language} está pronto.",
  languageFailed: "{language} não saiu. Os restantes idiomas continuam.",
  partialResult: {
    one: "{count} idioma não saiu. Os que saíram estão na pasta de saída e o original ficou intacto.",
    other: "{count} idiomas não saíram. Os que saíram estão na pasta de saída e o original ficou intacto."
  }
};

const ja: TranslationTargetsUiCopy = {
  translateTo: "字幕の翻訳先",
  addLanguage: "言語を追加",
  removeLanguage: "{language} をリストから外す",
  // El japonés, el coreano y el chino no distinguen singular de plural: sus dos formas se escriben
  // iguales a propósito. Dejar `one` vacío sería un hueco que alguien acabaría rellenando mal.
  selectedCount: { one: "{count} 言語", other: "{count} 言語" },
  limitReached: {
    one: "ここが上限です。1 つの処理で翻訳できるのは最大 {count} 言語までです。",
    other: "ここが上限です。1 つの処理で翻訳できるのは最大 {count} 言語までです。"
  },
  limitWhy: {
    one: "言語ごとに、モデルがすべての字幕を最初から最後まで処理します。長い動画を {count} 言語にするとなると一晩がかりです。上限があるのは、無料に見えて実はそうでない処理をボタンが勧めないようにするためです。",
    other: "言語ごとに、モデルがすべての字幕を最初から最後まで処理します。長い動画を {count} 言語にするとなると一晩がかりです。上限があるのは、無料に見えて実はそうでない処理をボタンが勧めないようにするためです。"
  },
  orderMatters: "同じ翻訳エンジンを使う言語はまとめて処理されるので、実際の順番は変わることがあります。中止しても、そこまでの作業は残り、次回はその続きから進みます。",
  noTranslation: "どの言語にも翻訳しない",
  translatingLanguage: "{language} に翻訳しています…",
  languageDone: "{language} が終わりました。",
  languageFailed: "{language} は出力できませんでした。ほかの言語はそのまま続きます。",
  partialResult: {
    one: "{count} 言語は出力できませんでした。出力できたものは出力フォルダーにあり、元のファイルはそのままです。",
    other: "{count} 言語は出力できませんでした。出力できたものは出力フォルダーにあり、元のファイルはそのままです。"
  }
};

const ko: TranslationTargetsUiCopy = {
  translateTo: "자막 번역 언어",
  addLanguage: "언어 추가",
  removeLanguage: "목록에서 {language} 빼기",
  selectedCount: { one: "{count}개 언어", other: "{count}개 언어" },
  limitReached: {
    one: "여기가 상한입니다. 한 작업에서 번역할 수 있는 언어는 최대 {count}개입니다.",
    other: "여기가 상한입니다. 한 작업에서 번역할 수 있는 언어는 최대 {count}개입니다."
  },
  limitWhy: {
    one: "언어 하나마다 모델이 모든 자막을 처음부터 끝까지 훑습니다. 긴 영상을 {count}개 언어로 돌리면 하룻밤이 꼬박 걸립니다. 상한이 있는 이유는 공짜처럼 보이지만 그렇지 않은 일을 버튼이 권하지 않게 하려는 것입니다.",
    other: "언어 하나마다 모델이 모든 자막을 처음부터 끝까지 훑습니다. 긴 영상을 {count}개 언어로 돌리면 하룻밤이 꼬박 걸립니다. 상한이 있는 이유는 공짜처럼 보이지만 그렇지 않은 일을 버튼이 권하지 않게 하려는 것입니다."
  },
  orderMatters: "같은 번역 엔진을 쓰는 언어들은 함께 처리되므로 실제 순서는 달라질 수 있습니다. 중지해도 지금까지 한 작업은 남아 있고, 다음에 그 지점부터 이어집니다.",
  noTranslation: "어떤 언어로도 번역하지 않음",
  translatingLanguage: "{language}(으)로 번역하는 중…",
  languageDone: "{language} 번역이 끝났습니다.",
  languageFailed: "{language}은(는) 나오지 않았습니다. 나머지 언어는 그대로 이어집니다.",
  partialResult: {
    one: "{count}개 언어가 나오지 않았습니다. 나온 언어는 출력 폴더에 있고 원본은 그대로입니다.",
    other: "{count}개 언어가 나오지 않았습니다. 나온 언어는 출력 폴더에 있고 원본은 그대로입니다."
  }
};

const zh: TranslationTargetsUiCopy = {
  translateTo: "字幕翻译为",
  addLanguage: "添加语言",
  removeLanguage: "从列表中移除 {language}",
  selectedCount: { one: "{count} 种语言", other: "{count} 种语言" },
  limitReached: {
    one: "这里就是上限：一个任务最多翻译成 {count} 种语言。",
    other: "这里就是上限：一个任务最多翻译成 {count} 种语言。"
  },
  limitWhy: {
    one: "每一种语言都要让模型把所有字幕从头到尾跑一遍，长视频翻成 {count} 种语言就是一整夜。设上限，是为了不让按钮推荐一件看着免费、其实不免费的事。",
    other: "每一种语言都要让模型把所有字幕从头到尾跑一遍，长视频翻成 {count} 种语言就是一整夜。设上限，是为了不让按钮推荐一件看着免费、其实不免费的事。"
  },
  orderMatters: "有些语言共用同一个翻译引擎，会一起处理，所以实际顺序可能会变。如果你取消，已经做完的部分会保留，下次从那里继续。",
  noTranslation: "不翻译成任何语言",
  translatingLanguage: "正在翻译成 {language}…",
  languageDone: "{language} 已经完成。",
  languageFailed: "{language} 没有出来，其余语言照常继续。",
  partialResult: {
    one: "{count} 种语言没有出来。出来的都在输出文件夹里，原文没有改动。",
    other: "{count} 种语言没有出来。出来的都在输出文件夹里，原文没有改动。"
  }
};

export const TRANSLATION_TARGETS_UI_COPY: Record<UiLanguage, TranslationTargetsUiCopy> = {
  en, es, de, fr, it, pt, ja, ko, zh
};
