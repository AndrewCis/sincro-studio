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
    entries: { one: "Eintrag", other: "Einträge" }, title: "Auftragsprotokoll",
    openButton: "Auftragsprotokolle ansehen",
    exportButton: "Protokoll exportieren",
    close: "Schließen"
  },
  fr: {
    ...en,
    entries: { one: "entrée", other: "entrées" }, title: "Journal du travail",
    openButton: "Voir les journaux",
    exportButton: "Exporter le journal",
    close: "Fermer"
  },
  it: {
    ...en,
    entries: { one: "voce", other: "voci" }, title: "Registro del lavoro",
    openButton: "Vedi i registri",
    exportButton: "Esporta registro",
    close: "Chiudi"
  },
  pt: {
    ...en,
    entries: { one: "entrada", other: "entradas" }, title: "Registo do trabalho",
    openButton: "Ver registos",
    exportButton: "Exportar registo",
    close: "Fechar"
  },
  ja: {
    ...en,
    entries: { one: "件", other: "件" }, title: "ジョブのログ",
    openButton: "ジョブのログを見る",
    exportButton: "ログをエクスポート",
    close: "閉じる"
  },
  ko: {
    ...en,
    entries: { one: "개 항목", other: "개 항목" }, title: "작업 로그",
    openButton: "작업 로그 보기",
    exportButton: "로그 내보내기",
    close: "닫기"
  },
  zh: {
    ...en,
    entries: { one: "条记录", other: "条记录" }, title: "任务日志",
    openButton: "查看任务日志",
    exportButton: "导出日志",
    close: "关闭"
  }
};
