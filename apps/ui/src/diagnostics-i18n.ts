import type { UiLanguage } from "./i18n.js";

export interface DiagnosticsUiCopy {
  title: string;
  description: string;
  exportButton: string;
  exporting: string;
  exported: string;
  canceled: string;
  /**
   * La versión que se está usando, con `{v}` por el número.
   *
   * Va con marcador y no concatenada por la misma razón que el resto de los textos del proyecto:
   * el número no cae en el mismo sitio en todos los idiomas. Vive en los textos del diagnóstico
   * porque se dibuja ahí, junto a los dos botones de soporte, y es el dato que hay que copiar en
   * un informe de fallo antes que ningún otro.
   */
  appVersion: string;
}

const en: DiagnosticsUiCopy = {
  title: "Diagnostic report",
  description: "Exports app, system and runtime information for support. Credentials and URL secrets are never included.",
  exportButton: "Export diagnostic",
  exporting: "Exporting…",
  exported: "Diagnostic saved",
  canceled: "Export canceled",
  appVersion: "Sincro Studio version {v}"
};

export const DIAGNOSTICS_UI_COPY: Record<UiLanguage, DiagnosticsUiCopy> = {
  en,
  es: {
    title: "Informe de diagnóstico",
    description: "Exporta información de la aplicación, el sistema y los componentes para soporte. Nunca incluye credenciales ni secretos de enlaces.",
    exportButton: "Exportar diagnóstico",
    exporting: "Exportando…",
    exported: "Diagnóstico guardado",
    canceled: "Exportación cancelada",
    appVersion: "Sincro Studio versión {v}"
  },
  de: { ...en, title: "Diagnosebericht", exportButton: "Diagnose exportieren", appVersion: "Sincro Studio Version {v}" },
  fr: { ...en, title: "Rapport de diagnostic", exportButton: "Exporter le diagnostic", appVersion: "Sincro Studio version {v}" },
  it: { ...en, title: "Rapporto diagnostico", exportButton: "Esporta diagnostica", appVersion: "Sincro Studio versione {v}" },
  pt: { ...en, title: "Relatório de diagnóstico", exportButton: "Exportar diagnóstico", appVersion: "Sincro Studio versão {v}" },
  ja: { ...en, title: "診断レポート", exportButton: "診断をエクスポート", appVersion: "Sincro Studio バージョン {v}" },
  ko: { ...en, title: "진단 보고서", exportButton: "진단 내보내기", appVersion: "Sincro Studio 버전 {v}" },
  zh: { ...en, title: "诊断报告", exportButton: "导出诊断", appVersion: "Sincro Studio 版本 {v}" }
};
