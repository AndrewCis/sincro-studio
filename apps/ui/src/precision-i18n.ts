import type { UiLanguage } from "./i18n.js";

/**
 * Textos de la precisión del motor local.
 *
 * Van en su propio archivo por el mismo motivo que los de modelos o almacenamiento: el diccionario
 * principal ya es largo y esto es un bloque cerrado que se lee entero cuando se trabaja en él.
 *
 * **Las cifras no están escritas aquí.** Ni una. Todo lo que dice «2,6 veces más rápido» o «0,34 %»
 * sale de `TRANSCRIPTION_PRECISION_CATALOG` y entra por los marcadores `{...}`, porque son
 * mediciones y las mediciones se repiten: el día que alguien vuelva a medir sobre el corpus real,
 * el número cambia en un sitio y no en nueve traducciones que nadie revisaría. Llegan ya escritas
 * con el separador decimal de cada idioma —«2,6» en español, «2.6» en inglés—, que lo resuelve
 * `precisionFacts` en un solo sitio.
 */
export interface PrecisionCopy {
  /** Etiqueta del ajuste. */
  setting: string;
  settingHint: string;
  maximumLabel: string;
  maximumHint: string;
  fitLabel: string;
  /**
   * `{speed}` veces más rápida **generando**, `{divergence}` % de palabras distintas sobre `{words}`.
   *
   * La frase nombra el fragmento de 120 s a propósito: lo medido es `generate()`, y sobre 24 minutos
   * de material la ventaja fue de 2,07× y no de 2,6×. Ver `precisionFacts`.
   */
  fitHint: string;
  fallbackLabel: string;
  /**
   * Dónde queda constancia de lo que salió con la precisión reducida.
   *
   * Decía «queda anotado en el archivo entregado» y era falso: el único archivo que lo anota es el
   * `*.qa.json` de artefactos, que no se entrega —y encima caduca con la política de retención—.
   * Pedir permiso con un argumento que no se cumple es exactamente lo que este proyecto está
   * quitando, así que la frase dice ahora lo que de verdad pasa, incluido lo que **no** pasa.
   */
  fallbackHint: string;
  /** Aviso de que la memoria que se enseña está extrapolada, no medida sobre un trabajo largo. */
  estimatedRequirement: string;
  /** Cabecera del diálogo que se abre cuando la memoria no llega. */
  offerTitle: string;
  /** `{free}` MiB libres en `{device}`, la precisión pide `{required}` MiB. */
  offerIntro: string;
  /** Lo medido sobre la precisión máxima con la tarjeta apretada. `{floor}` MiB. */
  offerEvidence: string;
  offerKeep: string;
  /** `{required}` MiB. */
  offerSwitch: string;
  offerCancel: string;
  offerCancelHint: string;
  /** Cuando ni siquiera la reducida tiene evidencia de funcionar. */
  offerNoEvidence: string;
  /** Etiqueta del resultado: con qué se hizo. */
  usedLabel: string;
  /** Aviso cuando lo entregado no se hizo con lo que se pidió. `{requested}` y `{used}`. */
  usedDiffers: string;
  /** `{n}` fragmentos recuperados que no declaran su precisión. */
  usedUnknown: string;
  /**
   * Cuando el trabajo no trae ninguna precisión.
   *
   * Un dato ausente y «todo salió como pediste» no pueden verse igual: antes el bloque entero
   * desaparecía si la lista venía vacía, así que un fallo aguas arriba se leía como que no hubo
   * ninguna degradación.
   */
  usedMissing: string;
}

/** Nombre visible de cada precisión. No se traduce: es un identificador técnico del motor. */
export const PRECISION_LABELS = { float16: "float16", int8: "int8", nf4: "nf4" } as const;

export const PRECISION_UI_COPY: Record<UiLanguage, PrecisionCopy> = {
  en: {
    setting: "Transcription precision",
    settingHint: "How many bits the local engine uses to load the model. It only affects this computer's engine.",
    maximumLabel: "Maximum quality",
    maximumHint: "The reference. Needs {required} MiB of free graphics memory.",
    fitLabel: "Make it fit",
    fitHint: "Needs {required} MiB. Measured on 16 August 2026: it generates {speed}× faster on a 120 s fragment, and {divergence}% of words came out different from maximum quality over {words} measured words of clean studio speech. It has not been measured on noisy audio.",
    fallbackLabel: "Lower the precision if memory runs out",
    fallbackHint: "Instead of stopping the job. What comes out with the reduced precision is stated when the job finishes and stays in the job report inside the app; the delivered subtitle file does not say it.",
    estimatedRequirement: "That memory figure is an estimate, not a measurement: nobody has run this precision for hours.",
    offerTitle: "Not enough free graphics memory",
    offerIntro: "{device} has {free} MiB free and this precision asks for {required} MiB.",
    offerEvidence: "It can still work: with {floor} MiB free the engine transcribed the same text, only slower.",
    offerKeep: "Keep maximum quality",
    offerSwitch: "Use the reduced precision ({required} MiB)",
    offerCancel: "Cancel",
    offerCancelHint: "The job stays in the queue.",
    offerNoEvidence: "Below this point nothing has been measured, so the engine does not promise it will work.",
    usedLabel: "Precision",
    usedDiffers: "Asked for {requested} and part of it came out with {used}: there was not enough memory and the engine lowered the precision.",
    usedUnknown: "{n} fragment(s) recovered from an earlier version do not record which precision produced them.",
    usedMissing: "This job did not record which precision produced it. That does not mean nothing was lowered: it means it is not known."
  },
  es: {
    setting: "Precisión de transcripción",
    settingHint: "Con cuántos bits carga el modelo el motor de este equipo. No afecta a Azure.",
    maximumLabel: "Calidad máxima",
    maximumHint: "La referencia. Necesita {required} MiB libres de memoria gráfica.",
    fitLabel: "Que quepa",
    fitHint: "Necesita {required} MiB. Medido el 16 de agosto de 2026: genera {speed} veces más rápido sobre un fragmento de 120 s, y el {divergence} % de las palabras salió distinto que con la calidad máxima sobre {words} palabras de locución limpia. No se ha medido con audio ruidoso.",
    fallbackLabel: "Bajar la precisión si falta memoria",
    fallbackHint: "En vez de detener el trabajo. Lo que salga con la precisión reducida se dice al terminar y queda en el informe del trabajo, dentro de la aplicación; el archivo entregado no lo dice.",
    estimatedRequirement: "Esa cifra de memoria es una estimación, no una medición: nadie ha corrido esta precisión durante horas.",
    offerTitle: "No hay suficiente memoria gráfica libre",
    offerIntro: "{device} tiene {free} MiB libres y esta precisión pide {required} MiB.",
    offerEvidence: "Puede funcionar igualmente: con {floor} MiB libres el motor transcribió el mismo texto, sólo que más lento.",
    offerKeep: "Seguir con calidad máxima",
    offerSwitch: "Usar la precisión reducida ({required} MiB)",
    offerCancel: "Cancelar",
    offerCancelHint: "El trabajo se queda en la cola.",
    offerNoEvidence: "Por debajo de aquí no se ha medido nada, así que el motor no promete que funcione.",
    usedLabel: "Precisión",
    usedDiffers: "Se pidió {requested} y parte salió con {used}: faltó memoria y el motor bajó la precisión.",
    usedUnknown: "{n} fragmento(s) recuperados de una versión anterior no dejan constancia de con qué precisión se hicieron.",
    usedMissing: "El trabajo no dejó constancia de con qué precisión se transcribió. No significa que no se bajara: significa que no se sabe."
  },
  de: {
    setting: "Transkriptionsgenauigkeit",
    settingHint: "Mit wie vielen Bits die lokale Engine das Modell lädt. Betrifft nur die Engine dieses Rechners.",
    maximumLabel: "Höchste Qualität",
    maximumHint: "Die Referenz. Benötigt {required} MiB freien Grafikspeicher.",
    fitLabel: "Damit es passt",
    fitHint: "Benötigt {required} MiB. Gemessen am 16. August 2026: erzeugt {speed}-mal schneller bei einem 120-s-Abschnitt, und {divergence} % der Wörter fielen anders aus als bei höchster Qualität, über {words} gemessene Wörter sauberer Studioaufnahmen. Mit verrauschtem Ton wurde nicht gemessen.",
    fallbackLabel: "Genauigkeit senken, wenn der Speicher nicht reicht",
    fallbackHint: "Statt den Auftrag abzubrechen. Was mit der reduzierten Genauigkeit entsteht, wird am Ende genannt und bleibt im Auftragsbericht innerhalb der App; die gelieferte Datei sagt es nicht.",
    estimatedRequirement: "Diese Speicherangabe ist eine Schätzung, keine Messung: Diese Genauigkeit lief noch nie stundenlang.",
    offerTitle: "Zu wenig freier Grafikspeicher",
    offerIntro: "{device} hat {free} MiB frei, diese Genauigkeit verlangt {required} MiB.",
    offerEvidence: "Es kann trotzdem laufen: mit {floor} MiB frei lieferte die Engine denselben Text, nur langsamer.",
    offerKeep: "Bei höchster Qualität bleiben",
    offerSwitch: "Reduzierte Genauigkeit verwenden ({required} MiB)",
    offerCancel: "Abbrechen",
    offerCancelHint: "Der Auftrag bleibt in der Warteschlange.",
    offerNoEvidence: "Unterhalb dieses Punktes wurde nichts gemessen, die Engine verspricht daher nichts.",
    usedLabel: "Genauigkeit",
    usedDiffers: "Angefordert war {requested}, ein Teil entstand mit {used}: der Speicher reichte nicht und die Engine senkte die Genauigkeit.",
    usedUnknown: "{n} aus einer älteren Version übernommene Fragmente halten nicht fest, mit welcher Genauigkeit sie entstanden.",
    usedMissing: "Dieser Auftrag hält nicht fest, mit welcher Genauigkeit er entstand. Das heißt nicht, dass nichts gesenkt wurde: Es heißt, dass es unbekannt ist."
  },
  fr: {
    setting: "Précision de transcription",
    settingHint: "Avec combien de bits le moteur local charge le modèle. Ne concerne que le moteur de cet ordinateur.",
    maximumLabel: "Qualité maximale",
    maximumHint: "La référence. Demande {required} Mio de mémoire graphique libre.",
    fitLabel: "Pour que ça tienne",
    fitHint: "Demande {required} Mio. Mesuré le 16 août 2026 : génère {speed} fois plus vite sur un fragment de 120 s, et {divergence} % des mots sont sortis différents de la qualité maximale sur {words} mots de voix de studio. Non mesuré sur de l'audio bruité.",
    fallbackLabel: "Baisser la précision si la mémoire manque",
    fallbackHint: "Plutôt que d'arrêter le travail. Ce qui sort en précision réduite est indiqué à la fin et reste dans le rapport du travail, dans l'application ; le fichier livré ne le dit pas.",
    estimatedRequirement: "Ce chiffre de mémoire est une estimation, pas une mesure : personne n'a fait tourner cette précision pendant des heures.",
    offerTitle: "Mémoire graphique libre insuffisante",
    offerIntro: "{device} dispose de {free} Mio libres et cette précision en demande {required}.",
    offerEvidence: "Cela peut fonctionner quand même : avec {floor} Mio libres, le moteur a rendu le même texte, seulement plus lentement.",
    offerKeep: "Garder la qualité maximale",
    offerSwitch: "Utiliser la précision réduite ({required} Mio)",
    offerCancel: "Annuler",
    offerCancelHint: "Le travail reste dans la file.",
    offerNoEvidence: "En dessous de ce point rien n'a été mesuré : le moteur ne promet donc rien.",
    usedLabel: "Précision",
    usedDiffers: "{requested} a été demandé et une partie est sortie en {used} : la mémoire a manqué et le moteur a baissé la précision.",
    usedUnknown: "{n} fragment(s) récupérés d'une version antérieure n'indiquent pas avec quelle précision ils ont été produits.",
    usedMissing: "Ce travail n'a pas consigné avec quelle précision il a été fait. Cela ne veut pas dire que rien n'a été baissé : cela veut dire qu'on ne le sait pas."
  },
  it: {
    setting: "Precisione di trascrizione",
    settingHint: "Con quanti bit il motore locale carica il modello. Riguarda solo il motore di questo computer.",
    maximumLabel: "Qualità massima",
    maximumHint: "Il riferimento. Richiede {required} MiB di memoria grafica libera.",
    fitLabel: "Perché ci stia",
    fitHint: "Richiede {required} MiB. Misurato il 16 agosto 2026: genera {speed} volte più veloce su un frammento di 120 s, e il {divergence} % delle parole è risultato diverso dalla qualità massima su {words} parole di parlato pulito. Non misurato con audio rumoroso.",
    fallbackLabel: "Abbassare la precisione se manca memoria",
    fallbackHint: "Invece di fermare il lavoro. Ciò che esce con la precisione ridotta viene detto alla fine e resta nel rapporto del lavoro, dentro l'applicazione; il file consegnato non lo dice.",
    estimatedRequirement: "Quella cifra di memoria è una stima, non una misura: nessuno ha fatto girare questa precisione per ore.",
    offerTitle: "Memoria grafica libera insufficiente",
    offerIntro: "{device} ha {free} MiB liberi e questa precisione ne chiede {required}.",
    offerEvidence: "Può funzionare comunque: con {floor} MiB liberi il motore ha restituito lo stesso testo, solo più lentamente.",
    offerKeep: "Restare sulla qualità massima",
    offerSwitch: "Usare la precisione ridotta ({required} MiB)",
    offerCancel: "Annulla",
    offerCancelHint: "Il lavoro resta in coda.",
    offerNoEvidence: "Al di sotto di questo punto non è stato misurato nulla, quindi il motore non promette che funzioni.",
    usedLabel: "Precisione",
    usedDiffers: "È stata chiesta {requested} e una parte è uscita con {used}: è mancata memoria e il motore ha abbassato la precisione.",
    usedUnknown: "{n} frammento/i recuperati da una versione precedente non registrano con quale precisione sono stati prodotti.",
    usedMissing: "Questo lavoro non ha registrato con quale precisione è stato fatto. Non vuol dire che non sia stata abbassata: vuol dire che non si sa."
  },
  pt: {
    setting: "Precisão da transcrição",
    settingHint: "Com quantos bits o motor local carrega o modelo. Só afeta o motor deste computador.",
    maximumLabel: "Qualidade máxima",
    maximumHint: "A referência. Precisa de {required} MiB de memória gráfica livre.",
    fitLabel: "Para caber",
    fitHint: "Precisa de {required} MiB. Medido em 16 de agosto de 2026: gera {speed} vezes mais rápido num fragmento de 120 s, e {divergence} % das palavras saíram diferentes da qualidade máxima em {words} palavras de locução limpa. Não foi medido com áudio ruidoso.",
    fallbackLabel: "Baixar a precisão se faltar memória",
    fallbackHint: "Em vez de parar o trabalho. O que sair com a precisão reduzida é dito no fim e fica no relatório do trabalho, dentro da aplicação; o ficheiro entregue não o diz.",
    estimatedRequirement: "Esse valor de memória é uma estimativa, não uma medição: ninguém correu esta precisão durante horas.",
    offerTitle: "Não há memória gráfica livre suficiente",
    offerIntro: "{device} tem {free} MiB livres e esta precisão pede {required} MiB.",
    offerEvidence: "Ainda pode funcionar: com {floor} MiB livres o motor devolveu o mesmo texto, apenas mais devagar.",
    offerKeep: "Continuar com qualidade máxima",
    offerSwitch: "Usar a precisão reduzida ({required} MiB)",
    offerCancel: "Cancelar",
    offerCancelHint: "O trabalho fica na fila.",
    offerNoEvidence: "Abaixo deste ponto nada foi medido, por isso o motor não promete que funcione.",
    usedLabel: "Precisão",
    usedDiffers: "Foi pedida {requested} e parte saiu com {used}: faltou memória e o motor baixou a precisão.",
    usedUnknown: "{n} fragmento(s) recuperados de uma versão anterior não registam com que precisão foram produzidos.",
    usedMissing: "Este trabalho não registou com que precisão foi feito. Não quer dizer que nada tenha sido baixado: quer dizer que não se sabe."
  },
  ja: {
    setting: "文字起こしの精度",
    settingHint: "このパソコンのエンジンがモデルを何ビットで読み込むか。Azure には影響しません。",
    maximumLabel: "最高品質",
    maximumHint: "基準となる設定です。空きグラフィックメモリが {required} MiB 必要です。",
    fitLabel: "収まるように",
    fitHint: "{required} MiB 必要です。2026年8月16日の計測: 120 秒の断片では生成が {speed} 倍の速さで、スタジオ収録の {words} 語のうち {divergence} % の単語が最高品質と異なりました。雑音の多い音声では計測していません。",
    fallbackLabel: "メモリが足りないときは精度を下げる",
    fallbackHint: "処理を中断する代わりに。低い精度で出た部分は完了時に表示され、アプリ内の作業レポートに残ります。納品ファイルには書かれません。",
    estimatedRequirement: "このメモリの数値は推定であり、計測値ではありません。この精度で何時間も動かした実績はまだありません。",
    offerTitle: "空きグラフィックメモリが足りません",
    offerIntro: "{device} の空きは {free} MiB で、この精度は {required} MiB を必要とします。",
    offerEvidence: "それでも動く可能性があります。空き {floor} MiB でも同じ文章が得られ、遅くなっただけでした。",
    offerKeep: "最高品質のまま進める",
    offerSwitch: "低い精度を使う（{required} MiB）",
    offerCancel: "キャンセル",
    offerCancelHint: "処理はキューに残ります。",
    offerNoEvidence: "これより下は計測されていないため、動作は保証できません。",
    usedLabel: "精度",
    usedDiffers: "{requested} を指定しましたが、一部は {used} で出力されました。メモリが足りず、エンジンが精度を下げました。",
    usedUnknown: "以前のバージョンから引き継いだ {n} 個の断片には、どの精度で作られたかの記録がありません。",
    usedMissing: "この処理はどの精度で行われたかを記録していません。精度が下がらなかったという意味ではなく、分からないという意味です。"
  },
  ko: {
    setting: "전사 정밀도",
    settingHint: "이 컴퓨터의 엔진이 모델을 몇 비트로 불러올지. Azure에는 영향이 없습니다.",
    maximumLabel: "최고 품질",
    maximumHint: "기준값입니다. 여유 그래픽 메모리가 {required} MiB 필요합니다.",
    fitLabel: "메모리에 맞추기",
    fitHint: "{required} MiB가 필요합니다. 2026년 8월 16일 측정: 120초 조각에서 생성이 {speed}배 빠르며, 스튜디오 녹음 {words}단어 중 {divergence} %가 최고 품질과 다르게 나왔습니다. 잡음이 있는 음성은 측정하지 않았습니다.",
    fallbackLabel: "메모리가 부족하면 정밀도를 낮추기",
    fallbackHint: "작업을 중단하는 대신에. 낮은 정밀도로 나온 부분은 완료 시 표시되고 앱 안의 작업 보고서에 남습니다. 납품 파일에는 적히지 않습니다.",
    estimatedRequirement: "이 메모리 수치는 추정값이며 측정값이 아닙니다. 이 정밀도로 몇 시간씩 돌려본 적이 없습니다.",
    offerTitle: "여유 그래픽 메모리가 부족합니다",
    offerIntro: "{device}의 여유 메모리는 {free} MiB이고 이 정밀도는 {required} MiB를 요구합니다.",
    offerEvidence: "그래도 동작할 수 있습니다. 여유 {floor} MiB에서도 같은 텍스트가 나왔고 느려졌을 뿐입니다.",
    offerKeep: "최고 품질로 계속",
    offerSwitch: "낮은 정밀도 사용 ({required} MiB)",
    offerCancel: "취소",
    offerCancelHint: "작업은 대기열에 남습니다.",
    offerNoEvidence: "이 아래로는 측정된 바가 없어 동작을 약속할 수 없습니다.",
    usedLabel: "정밀도",
    usedDiffers: "{requested}을(를) 요청했지만 일부는 {used}(으)로 나왔습니다. 메모리가 부족해 엔진이 정밀도를 낮췄습니다.",
    usedUnknown: "이전 버전에서 복구한 조각 {n}개는 어떤 정밀도로 만들어졌는지 기록이 없습니다.",
    usedMissing: "이 작업은 어떤 정밀도로 만들어졌는지 기록하지 않았습니다. 낮아지지 않았다는 뜻이 아니라 알 수 없다는 뜻입니다."
  },
  zh: {
    setting: "转写精度",
    settingHint: "本机引擎以多少位加载模型。不影响 Azure。",
    maximumLabel: "最高质量",
    maximumHint: "基准设置。需要 {required} MiB 空闲显存。",
    fitLabel: "让它装得下",
    fitHint: "需要 {required} MiB。2026 年 8 月 16 日实测：在 120 秒的片段上生成快 {speed} 倍，在 {words} 个纯净录音词中有 {divergence} % 的词与最高质量不同。未在嘈杂音频上测过。",
    fallbackLabel: "显存不足时降低精度",
    fallbackHint: "而不是中止任务。以较低精度产出的部分会在完成时说明，并留在应用内的作业报告里；交付的文件里没有这一项。",
    estimatedRequirement: "这个显存数字是估算，不是实测：还没有人用这个精度连续跑过几个小时。",
    offerTitle: "空闲显存不足",
    offerIntro: "{device} 空闲 {free} MiB，而该精度需要 {required} MiB。",
    offerEvidence: "仍有可能跑得动：在只剩 {floor} MiB 时，引擎给出了相同的文本，只是更慢。",
    offerKeep: "继续用最高质量",
    offerSwitch: "改用较低精度（{required} MiB）",
    offerCancel: "取消",
    offerCancelHint: "任务会留在队列中。",
    offerNoEvidence: "低于这个点没有任何实测数据，引擎不保证能跑。",
    usedLabel: "精度",
    usedDiffers: "请求的是 {requested}，但有一部分是以 {used} 产生的：显存不足，引擎降低了精度。",
    usedUnknown: "从旧版本恢复的 {n} 个片段没有记录它们是以哪种精度产生的。",
    usedMissing: "这个任务没有记录它是以哪种精度产出的。这不代表没有降过精度，而是无从得知。"
  }
};

/**
 * Rellena los marcadores de una frase traducida.
 *
 * Marcadores y no concatenación porque el orden de las palabras cambia con el idioma: en japonés
 * la cifra va donde no va en español, y una frase partida en trozos se traduce mal por definición.
 * Es la misma función que ya usan los textos de almacenamiento.
 */
export function fillPrecisionSentence(
  template: string,
  values: Record<string, string | number | undefined>
): string {
  // Un marcador sin valor se deja tal cual, visible. Sustituirlo por cadena vacía dejaría frases
  // como «necesita  MiB libres», que parecen un fallo de traducción en vez de un dato que falta.
  return template.replace(/\{(\w+)\}/gu, (match, key: string) => {
    const value = values[key];
    return value === undefined ? match : String(value);
  });
}
