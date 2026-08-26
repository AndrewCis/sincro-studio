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
  de: { ...en, description: "Exportiert Informationen zu Anwendung, System und Komponenten für den Support. Zugangsdaten und Link-Geheimnisse sind nie enthalten.",
    exporting: "Wird exportiert…",
    exported: "Diagnose gespeichert",
    canceled: "Export abgebrochen",
    title: "Diagnosebericht", exportButton: "Diagnose exportieren", appVersion: "Sincro Studio Version {v}" },
  fr: { ...en, description: "Exporte des informations sur l'application, le système et les composants pour le support. Les identifiants et les secrets de liens n'y figurent jamais.",
    exporting: "Exportation…",
    exported: "Diagnostic enregistré",
    canceled: "Exportation annulée",
    title: "Rapport de diagnostic", exportButton: "Exporter le diagnostic", appVersion: "Sincro Studio version {v}" },
  it: { ...en, description: "Esporta informazioni su applicazione, sistema e componenti per l'assistenza. Non include mai credenziali né segreti dei collegamenti.",
    exporting: "Esportazione…",
    exported: "Diagnostica salvata",
    canceled: "Esportazione annullata",
    title: "Rapporto diagnostico", exportButton: "Esporta diagnostica", appVersion: "Sincro Studio versione {v}" },
  pt: { ...en, description: "Exporta informação da aplicação, do sistema e dos componentes para o suporte. Nunca inclui credenciais nem segredos de ligações.",
    exporting: "A exportar…",
    exported: "Diagnóstico guardado",
    canceled: "Exportação cancelada",
    title: "Relatório de diagnóstico", exportButton: "Exportar diagnóstico", appVersion: "Sincro Studio versão {v}" },
  ja: { ...en, description: "サポート向けにアプリケーション、システム、コンポーネントの情報を書き出します。資格情報やリンクの秘密が含まれることはありません。",
    exporting: "書き出し中…",
    exported: "診断情報を保存しました",
    canceled: "書き出しをキャンセルしました",
    title: "診断レポート", exportButton: "診断をエクスポート", appVersion: "Sincro Studio バージョン {v}" },
  ko: { ...en, description: "지원용으로 애플리케이션, 시스템, 구성 요소 정보를 내보냅니다. 자격 증명이나 링크 비밀은 절대 포함하지 않습니다.",
    exporting: "내보내는 중…",
    exported: "진단 정보를 저장했습니다",
    canceled: "내보내기를 취소했습니다",
    title: "진단 보고서", exportButton: "진단 내보내기", appVersion: "Sincro Studio 버전 {v}" },
  zh: { ...en, description: "为技术支持导出应用、系统与组件信息。绝不包含凭据或链接中的机密。",
    exporting: "正在导出…",
    exported: "诊断信息已保存",
    canceled: "已取消导出",
    title: "诊断报告", exportButton: "导出诊断", appVersion: "Sincro Studio 版本 {v}" }
};
