import type { UiLanguage } from "./i18n.js";

export interface DiagnosticsUiCopy {
  title: string;
  description: string;
  exportButton: string;
  exporting: string;
  exported: string;
  canceled: string;
}

const en: DiagnosticsUiCopy = {
  title: "Diagnostic report",
  description: "Exports app, system and runtime information for support. Credentials and URL secrets are never included.",
  exportButton: "Export diagnostic",
  exporting: "Exporting…",
  exported: "Diagnostic saved",
  canceled: "Export canceled"
};

export const DIAGNOSTICS_UI_COPY: Record<UiLanguage, DiagnosticsUiCopy> = {
  en,
  es: {
    title: "Informe de diagnóstico",
    description: "Exporta información de la aplicación, el sistema y los componentes para soporte. Nunca incluye credenciales ni secretos de enlaces.",
    exportButton: "Exportar diagnóstico",
    exporting: "Exportando…",
    exported: "Diagnóstico guardado",
    canceled: "Exportación cancelada"
  },
  de: { ...en, title: "Diagnosebericht", exportButton: "Diagnose exportieren" },
  fr: { ...en, title: "Rapport de diagnostic", exportButton: "Exporter le diagnostic" },
  it: { ...en, title: "Rapporto diagnostico", exportButton: "Esporta diagnostica" },
  pt: { ...en, title: "Relatório de diagnóstico", exportButton: "Exportar diagnóstico" },
  ja: { ...en, title: "診断レポート", exportButton: "診断をエクスポート" },
  ko: { ...en, title: "진단 보고서", exportButton: "진단 내보내기" },
  zh: { ...en, title: "诊断报告", exportButton: "导出诊断" }
};
