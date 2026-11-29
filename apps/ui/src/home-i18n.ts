import type { UiLanguage } from "./i18n.js";
import type { CountedText } from "./plural.js";

/**
 * Los textos del Inicio del rediseño de noviembre de 2026 (D-101): la cola agrupada por estado y la
 * tarjeta de lo que está corriendo ahora.
 *
 * Lo que ya existía en otro diccionario se reutiliza en vez de repetirse aquí —«Pausar», «Reintentar»,
 * «Abrir carpeta», «Nuevo proyecto»—: dos traducciones de la misma palabra acaban divergiendo, y la
 * pantalla diría «Pausar» en un sitio y «Detener» en otro para la misma acción.
 */
export interface HomeUiCopy {
  /** El botón de vuelta desde «Nuevo proyecto». */
  home: string;
  nowRunning: string;
  justFinished: string;
  waiting: string;
  /** Los que fallaron. No son «terminados»: no salió el archivo. */
  withErrors: string;
  finished: string;
  /** «quedan {time}». */
  remaining: string;
  /** «{speed}× tiempo real». */
  speed: string;
  /** La memoria que ocupa el motor ahora mismo. No es la de la tarjeta entera. */
  /** La memoria ocupada en la tarjeta entera, no sólo la del motor (D-104). */
  cardMemory: string;
  /** «Bloque {index} de {count}». */
  blockOf: string;
  /** Acompaña a un número: «3 bloques guardados». */
  savedBlocks: CountedText;
  /** La frase que vuelve creíble cerrar a mitad de un trabajo; sólo sale con bloques guardados. */
  canClose: string;
  /** El `title` del tiempo restante: de dónde sale el número. */
  estimateHint: string;
  viewLog: string;
  dismiss: string;
  setupTitle: string;
  /** «{place}» es «Configuración › Modelos» con los nombres que ya usa la interfaz. */
  setupBody: string;
  setupAction: string;
  /** Por qué «Nuevo proyecto» está apagado mientras algo corre. */
  busyHint: string;
  engineMissing: string;
  draftTitle: string;
  draftContinue: string;
  draftDiscard: string;
}

export const HOME_UI_COPY: Record<UiLanguage, HomeUiCopy> = {
  en: {
    home: "Home", nowRunning: "Right now", justFinished: "Just finished", waiting: "Waiting",
    withErrors: "Did not finish", finished: "Finished", remaining: "{time} left", speed: "{speed}× real time",
    cardMemory: "Card memory", blockOf: "Block {index} of {count}",
    savedBlocks: { one: "block saved", other: "blocks saved" },
    canClose: "the app can be closed: it continues where it stopped",
    estimateHint: "Estimated from the pace of the last few minutes.",
    viewLog: "View log", dismiss: "Close",
    setupTitle: "Before transcribing on this computer",
    setupBody: "The local engine or the required models are not installed yet. They are installed once, from {place}.",
    setupAction: "Go to models",
    busyHint: "Something is running: another project can be prepared when it finishes.",
    engineMissing: "Local engine not installed",
    draftTitle: "Half-prepared project", draftContinue: "Continue", draftDiscard: "Discard"
  },
  es: {
    home: "Inicio", nowRunning: "Ahora mismo", justFinished: "Acaba de terminar", waiting: "Esperando",
    withErrors: "No terminaron", finished: "Terminados", remaining: "quedan {time}", speed: "{speed}× tiempo real",
    cardMemory: "Memoria de la tarjeta", blockOf: "Bloque {index} de {count}",
    savedBlocks: { one: "bloque guardado", other: "bloques guardados" },
    canClose: "puedes cerrar el programa: sigue donde quedó",
    estimateHint: "Estimado con el ritmo de los últimos minutos.",
    viewLog: "Ver el registro", dismiss: "Cerrar",
    setupTitle: "Antes de transcribir en este equipo",
    setupBody: "Todavía faltan el motor local o los modelos obligatorios. Se instalan una sola vez, desde {place}.",
    setupAction: "Ir a Modelos",
    busyHint: "Hay algo en marcha: cuando termine podrás preparar otro proyecto.",
    engineMissing: "Motor local sin instalar",
    draftTitle: "Proyecto a medio preparar", draftContinue: "Continuar", draftDiscard: "Descartar"
  },
  de: {
    home: "Start", nowRunning: "Gerade jetzt", justFinished: "Gerade fertig", waiting: "Wartend",
    withErrors: "Nicht abgeschlossen", finished: "Fertig", remaining: "noch {time}", speed: "{speed}× Echtzeit",
    cardMemory: "Grafikspeicher", blockOf: "Block {index} von {count}",
    savedBlocks: { one: "Block gespeichert", other: "Blöcke gespeichert" },
    canClose: "das Programm kann geschlossen werden: es macht dort weiter, wo es aufgehört hat",
    estimateHint: "Geschätzt aus dem Tempo der letzten Minuten.",
    viewLog: "Protokoll ansehen", dismiss: "Schließen",
    setupTitle: "Vor dem Transkribieren auf diesem Computer",
    setupBody: "Die lokale Engine oder die erforderlichen Modelle fehlen noch. Sie werden einmal installiert, unter {place}.",
    setupAction: "Zu den Modellen",
    busyHint: "Es läuft gerade etwas: Danach kann ein weiteres Projekt vorbereitet werden.",
    engineMissing: "Lokale Engine nicht installiert",
    draftTitle: "Halb vorbereitetes Projekt", draftContinue: "Fortsetzen", draftDiscard: "Verwerfen"
  },
  fr: {
    home: "Accueil", nowRunning: "En ce moment", justFinished: "Vient de terminer", waiting: "En attente",
    withErrors: "Inachevés", finished: "Terminés", remaining: "encore {time}", speed: "{speed}× le temps réel",
    cardMemory: "Mémoire de la carte", blockOf: "Bloc {index} sur {count}",
    savedBlocks: { one: "bloc enregistré", other: "blocs enregistrés" },
    canClose: "le programme peut être fermé : il reprendra là où il s’est arrêté",
    estimateHint: "Estimé d’après le rythme des dernières minutes.",
    viewLog: "Voir le journal", dismiss: "Fermer",
    setupTitle: "Avant de transcrire sur cet ordinateur",
    setupBody: "Le moteur local ou les modèles obligatoires ne sont pas encore installés. Ils s’installent une seule fois, depuis {place}.",
    setupAction: "Aller aux modèles",
    busyHint: "Une tâche est en cours : un autre projet pourra être préparé quand elle sera terminée.",
    engineMissing: "Moteur local non installé",
    draftTitle: "Projet à moitié préparé", draftContinue: "Continuer", draftDiscard: "Abandonner"
  },
  it: {
    home: "Inizio", nowRunning: "In questo momento", justFinished: "Appena terminato", waiting: "In attesa",
    withErrors: "Non completati", finished: "Completati", remaining: "mancano {time}", speed: "{speed}× tempo reale",
    cardMemory: "Memoria della scheda", blockOf: "Blocco {index} di {count}",
    savedBlocks: { one: "blocco salvato", other: "blocchi salvati" },
    canClose: "il programma si può chiudere: riprende da dove si era fermato",
    estimateHint: "Stimato dal ritmo degli ultimi minuti.",
    viewLog: "Vedi il registro", dismiss: "Chiudi",
    setupTitle: "Prima di trascrivere su questo computer",
    setupBody: "Mancano ancora il motore locale o i modelli obbligatori. Si installano una sola volta, da {place}.",
    setupAction: "Vai ai modelli",
    busyHint: "C’è qualcosa in corso: quando finisce si potrà preparare un altro progetto.",
    engineMissing: "Motore locale non installato",
    draftTitle: "Progetto preparato a metà", draftContinue: "Continua", draftDiscard: "Scarta"
  },
  pt: {
    home: "Início", nowRunning: "Agora mesmo", justFinished: "Acabou de terminar", waiting: "Aguardando",
    withErrors: "Não terminaram", finished: "Terminados", remaining: "faltam {time}", speed: "{speed}× tempo real",
    cardMemory: "Memória da placa", blockOf: "Bloco {index} de {count}",
    savedBlocks: { one: "bloco salvo", other: "blocos salvos" },
    canClose: "o programa pode ser fechado: ele continua de onde parou",
    estimateHint: "Estimado pelo ritmo dos últimos minutos.",
    viewLog: "Ver o registro", dismiss: "Fechar",
    setupTitle: "Antes de transcrever neste computador",
    setupBody: "Ainda faltam o motor local ou os modelos obrigatórios. Eles são instalados uma única vez, em {place}.",
    setupAction: "Ir para Modelos",
    busyHint: "Há algo em andamento: quando terminar, outro projeto poderá ser preparado.",
    engineMissing: "Motor local não instalado",
    draftTitle: "Projeto preparado pela metade", draftContinue: "Continuar", draftDiscard: "Descartar"
  },
  ja: {
    home: "ホーム", nowRunning: "処理中", justFinished: "完了したばかり", waiting: "待機中",
    withErrors: "完了しなかった項目", finished: "完了", remaining: "残り {time}", speed: "実時間の {speed} 倍",
    cardMemory: "GPU メモリ", blockOf: "ブロック {index}/{count}",
    savedBlocks: { one: "ブロック保存済み", other: "ブロック保存済み" },
    canClose: "プログラムを閉じても大丈夫です。止まったところから再開します",
    estimateHint: "直近数分のペースから推定しています。",
    viewLog: "ログを見る", dismiss: "閉じる",
    setupTitle: "このコンピューターで文字起こしする前に",
    setupBody: "ローカルエンジンまたは必須モデルがまだインストールされていません。{place} から一度だけインストールします。",
    setupAction: "モデルへ",
    busyHint: "処理中の作業があります。終わったら次のプロジェクトを準備できます。",
    engineMissing: "ローカルエンジン未インストール",
    draftTitle: "準備途中のプロジェクト", draftContinue: "続ける", draftDiscard: "破棄"
  },
  ko: {
    home: "홈", nowRunning: "지금 처리 중", justFinished: "방금 완료됨", waiting: "대기 중",
    withErrors: "완료되지 않음", finished: "완료됨", remaining: "{time} 남음", speed: "실시간의 {speed}배",
    cardMemory: "그래픽 메모리", blockOf: "블록 {index}/{count}",
    savedBlocks: { one: "블록 저장됨", other: "블록 저장됨" },
    canClose: "프로그램을 닫아도 됩니다. 멈춘 곳부터 이어서 진행합니다",
    estimateHint: "최근 몇 분의 속도로 추정했습니다.",
    viewLog: "로그 보기", dismiss: "닫기",
    setupTitle: "이 컴퓨터에서 전사하기 전에",
    setupBody: "로컬 엔진이나 필수 모델이 아직 설치되지 않았습니다. {place}에서 한 번만 설치하면 됩니다.",
    setupAction: "모델로 이동",
    busyHint: "진행 중인 작업이 있습니다. 끝나면 다른 프로젝트를 준비할 수 있습니다.",
    engineMissing: "로컬 엔진 미설치",
    draftTitle: "준비 중인 프로젝트", draftContinue: "계속", draftDiscard: "버리기"
  },
  zh: {
    home: "首页", nowRunning: "正在处理", justFinished: "刚刚完成", waiting: "等待中",
    withErrors: "未完成", finished: "已完成", remaining: "剩余 {time}", speed: "实时的 {speed} 倍",
    cardMemory: "显卡内存", blockOf: "第 {index}/{count} 块",
    savedBlocks: { one: "块已保存", other: "块已保存" },
    canClose: "可以关闭程序：它会从停下的地方继续",
    estimateHint: "根据最近几分钟的速度估算。",
    viewLog: "查看日志", dismiss: "关闭",
    setupTitle: "在本机转写之前",
    setupBody: "本地引擎或必需模型尚未安装。只需在 {place} 中安装一次。",
    setupAction: "前往模型",
    busyHint: "有任务正在进行：完成后即可准备下一个项目。",
    engineMissing: "本地引擎未安装",
    draftTitle: "准备到一半的项目", draftContinue: "继续", draftDiscard: "放弃"
  }
};

/** Rellena un texto con `{nombre}`; lo que no viene se deja tal cual para que el hueco se vea. */
export function fillHomeText(template: string, values: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/gu, (whole, key: string) => values[key] ?? whole);
}
