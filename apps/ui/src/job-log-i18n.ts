import type { UiLanguage } from "./i18n.js";
import type { CountedText } from "./plural.js";

/**
 * Textos del visor del registro por trabajo (P1-12).
 *
 * Los nombres de los eventos (`job_started`, `checkpoint_written`…) **no se traducen y se enseñan
 * tal cual**. Son el vocabulario del archivo, y quien lea el registro exportado —soporte, o el
 * propio usuario buscando en un correo— tiene que encontrar la misma palabra que ve en pantalla.
 * Traducirlos crearía nueve vocabularios distintos para un archivo que sólo tiene uno.
 */
export interface JobLogUiCopy {
  title: string;
  description: string;
  openButton: string;
  empty: string;
  loading: string;
  close: string;
  exportButton: string;
  exporting: string;
  exported: string;
  canceled: string;
  /** Acompaña a un número: las dos formas, elegidas con `counted`. */
  entries: CountedText;
  rotatedWarning: string;
  unreadableWarning: string;
  redactionNote: string;
  outcome: Record<"running" | "completed" | "failed" | "canceled", string>;
}

const en: JobLogUiCopy = {
  title: "Job log",
  description: "Timestamped record of every job: blocks, checkpoints, memory retries and failures.",
  openButton: "View job logs",
  empty: "No job has been recorded yet.",
  loading: "Loading…",
  close: "Close",
  exportButton: "Export log",
  exporting: "Exporting…",
  exported: "Log saved",
  canceled: "Export canceled",
  entries: { one: "entry", other: "entries" },
  rotatedWarning: "This log reached its size limit; the oldest history is gone. The end is intact.",
  unreadableWarning: "Some lines could not be read, most likely one written when the app closed.",
  redactionNote: "Keys, tokens, link credentials and user names in paths are never stored here.",
  outcome: {
    running: "In progress",
    completed: "Completed",
    failed: "Failed",
    canceled: "Canceled"
  }
};

export const JOB_LOG_UI_COPY: Record<UiLanguage, JobLogUiCopy> = {
  en,
  es: {
    title: "Registro del trabajo",
    description: "Historia con marca de tiempo de cada trabajo: bloques, checkpoints, reintentos por memoria y fallos.",
    openButton: "Ver registros de trabajos",
    empty: "Todavía no hay ningún trabajo registrado.",
    loading: "Cargando…",
    close: "Cerrar",
    exportButton: "Exportar registro",
    exporting: "Exportando…",
    exported: "Registro guardado",
    canceled: "Exportación cancelada",
    entries: { one: "entrada", other: "entradas" },
    rotatedWarning: "Este registro alcanzó su tope de tamaño y perdió la historia más antigua. El final está intacto.",
    unreadableWarning: "Alguna línea no se pudo leer; lo más probable es que se escribiera justo al cerrarse la aplicación.",
    redactionNote: "Aquí nunca se guardan claves, tokens, credenciales de enlaces ni nombres de usuario en rutas.",
    outcome: {
      running: "En curso",
      completed: "Terminado",
      failed: "Falló",
      canceled: "Cancelado"
    }
  },
  de: {
    ...en,
    description: "Zeitgestempelte Aufzeichnung jedes Auftrags: Blöcke, Checkpoints, Speicher-Neuversuche und Fehler.",
    empty: "Es wurde noch kein Auftrag aufgezeichnet.",
    loading: "Wird geladen…",
    exporting: "Wird exportiert…",
    exported: "Protokoll gespeichert",
    canceled: "Export abgebrochen",
    rotatedWarning: "Dieses Protokoll hat seine Größengrenze erreicht und die älteste Historie verloren. Das Ende ist unversehrt.",
    unreadableWarning: "Manche Zeilen konnten nicht gelesen werden; am wahrscheinlichsten eine, die beim Schließen der Anwendung geschrieben wurde.",
    redactionNote: "Schlüssel, Tokens, Zugangsdaten von Links und Benutzernamen in Pfaden werden hier nie gespeichert.",
    outcome: { running: "Läuft", completed: "Abgeschlossen", failed: "Fehlgeschlagen", canceled: "Abgebrochen" },
    entries: { one: "Eintrag", other: "Einträge" }, title: "Auftragsprotokoll",
    openButton: "Auftragsprotokolle ansehen",
    exportButton: "Protokoll exportieren",
    close: "Schließen"
  },
  fr: {
    ...en,
    description: "Historique horodaté de chaque travail : blocs, points de reprise, reprises pour mémoire et échecs.",
    empty: "Aucun travail n'a encore été enregistré.",
    loading: "Chargement…",
    exporting: "Exportation…",
    exported: "Journal enregistré",
    canceled: "Exportation annulée",
    rotatedWarning: "Ce journal a atteint sa taille limite et a perdu l'historique le plus ancien. La fin est intacte.",
    unreadableWarning: "Certaines lignes n'ont pas pu être lues ; très probablement une écrite au moment de la fermeture de l'application.",
    redactionNote: "Les clés, jetons, identifiants de liens et noms d'utilisateur dans les chemins ne sont jamais enregistrés ici.",
    outcome: { running: "En cours", completed: "Terminé", failed: "Échoué", canceled: "Annulé" },
    entries: { one: "entrée", other: "entrées" }, title: "Journal du travail",
    openButton: "Voir les journaux",
    exportButton: "Exporter le journal",
    close: "Fermer"
  },
  it: {
    ...en,
    description: "Cronologia con marca temporale di ogni lavoro: blocchi, checkpoint, ritentativi per memoria ed errori.",
    empty: "Non è stato ancora registrato nessun lavoro.",
    loading: "Caricamento…",
    exporting: "Esportazione…",
    exported: "Registro salvato",
    canceled: "Esportazione annullata",
    rotatedWarning: "Questo registro ha raggiunto il limite di dimensione e ha perso la cronologia più vecchia. La parte finale è intatta.",
    unreadableWarning: "Alcune righe non si sono potute leggere; con ogni probabilità una scritta proprio alla chiusura dell'applicazione.",
    redactionNote: "Qui non si salvano mai chiavi, token, credenziali di collegamenti né nomi utente nei percorsi.",
    outcome: { running: "In corso", completed: "Completato", failed: "Fallito", canceled: "Annullato" },
    entries: { one: "voce", other: "voci" }, title: "Registro del lavoro",
    openButton: "Vedi i registri",
    exportButton: "Esporta registro",
    close: "Chiudi"
  },
  pt: {
    ...en,
    description: "Histórico com marca de tempo de cada trabalho: blocos, checkpoints, repetições por memória e falhas.",
    empty: "Ainda não há nenhum trabalho registado.",
    loading: "A carregar…",
    exporting: "A exportar…",
    exported: "Registo guardado",
    canceled: "Exportação cancelada",
    rotatedWarning: "Este registo atingiu o seu limite de tamanho e perdeu o histórico mais antigo. O final está intacto.",
    unreadableWarning: "Algumas linhas não puderam ser lidas; muito provavelmente uma escrita mesmo ao fechar a aplicação.",
    redactionNote: "Aqui nunca se guardam chaves, tokens, credenciais de ligações nem nomes de utilizador em caminhos.",
    outcome: { running: "Em curso", completed: "Terminado", failed: "Falhou", canceled: "Cancelado" },
    entries: { one: "entrada", other: "entradas" }, title: "Registo do trabalho",
    openButton: "Ver registos",
    exportButton: "Exportar registo",
    close: "Fechar"
  },
  ja: {
    ...en,
    description: "各ジョブのタイムスタンプ付き記録。ブロック、チェックポイント、メモリ不足の再試行、失敗。",
    empty: "まだ記録されたジョブはありません。",
    loading: "読み込み中…",
    exporting: "書き出し中…",
    exported: "ログを保存しました",
    canceled: "書き出しをキャンセルしました",
    rotatedWarning: "このログはサイズの上限に達し、古い履歴が失われました。末尾はそのまま残っています。",
    unreadableWarning: "読み取れなかった行があります。アプリケーションを閉じた瞬間に書かれたものである可能性が高いです。",
    redactionNote: "鍵、トークン、リンクの資格情報、パス内のユーザー名は、ここには一切保存されません。",
    outcome: { running: "実行中", completed: "完了", failed: "失敗", canceled: "キャンセル" },
    entries: { one: "件", other: "件" }, title: "ジョブのログ",
    openButton: "ジョブのログを見る",
    exportButton: "ログをエクスポート",
    close: "閉じる"
  },
  ko: {
    ...en,
    description: "각 작업의 타임스탬프 기록: 블록, 체크포인트, 메모리 재시도, 실패.",
    empty: "아직 기록된 작업이 없습니다.",
    loading: "불러오는 중…",
    exporting: "내보내는 중…",
    exported: "로그를 저장했습니다",
    canceled: "내보내기를 취소했습니다",
    rotatedWarning: "이 로그는 크기 한계에 도달해 가장 오래된 기록이 사라졌습니다. 끝부분은 그대로입니다.",
    unreadableWarning: "읽지 못한 줄이 있습니다. 애플리케이션이 닫히는 순간에 기록된 줄일 가능성이 높습니다.",
    redactionNote: "키, 토큰, 링크 자격 증명, 경로에 담긴 사용자 이름은 여기에 절대 저장되지 않습니다.",
    outcome: { running: "진행 중", completed: "완료", failed: "실패", canceled: "취소됨" },
    entries: { one: "개 항목", other: "개 항목" }, title: "작업 로그",
    openButton: "작업 로그 보기",
    exportButton: "로그 내보내기",
    close: "닫기"
  },
  zh: {
    ...en,
    description: "每个任务的带时间戳记录：分块、检查点、内存重试与失败。",
    empty: "还没有记录任何任务。",
    loading: "正在加载…",
    exporting: "正在导出…",
    exported: "日志已保存",
    canceled: "已取消导出",
    rotatedWarning: "这份日志已达到大小上限，最早的历史已经丢失。末尾部分完好。",
    unreadableWarning: "有些行无法读取，最有可能是应用关闭时写入的那一行。",
    redactionNote: "这里从不保存密钥、令牌、链接凭据，也不保存路径中的用户名。",
    outcome: { running: "进行中", completed: "已完成", failed: "失败", canceled: "已取消" },
    entries: { one: "条记录", other: "条记录" }, title: "任务日志",
    openButton: "查看任务日志",
    exportButton: "导出日志",
    close: "关闭"
  }
};
