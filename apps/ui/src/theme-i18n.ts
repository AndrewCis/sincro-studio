import type { UiLanguage } from "./i18n.js";

interface ThemeUiCopy {
  appearance: string;
  appearanceHint: string;
  light: string;
  dark: string;
}

export const THEME_UI_COPY: Record<UiLanguage, ThemeUiCopy> = {
  en: { appearance: "Appearance", appearanceHint: "Choose the interface theme for this device.", light: "Light", dark: "Dark" },
  es: { appearance: "Apariencia", appearanceHint: "Elige el tema de la interfaz para este equipo.", light: "Claro", dark: "Oscuro" },
  de: { appearance: "Darstellung", appearanceHint: "Wähle das Oberflächendesign für dieses Gerät.", light: "Hell", dark: "Dunkel" },
  fr: { appearance: "Apparence", appearanceHint: "Choisissez le thème de l’interface pour cet appareil.", light: "Clair", dark: "Sombre" },
  it: { appearance: "Aspetto", appearanceHint: "Scegli il tema dell’interfaccia per questo dispositivo.", light: "Chiaro", dark: "Scuro" },
  pt: { appearance: "Aparência", appearanceHint: "Escolha o tema da interface para este dispositivo.", light: "Claro", dark: "Escuro" },
  ja: { appearance: "外観", appearanceHint: "この端末で使用するインターフェーステーマを選択します。", light: "ライト", dark: "ダーク" },
  ko: { appearance: "화면 모드", appearanceHint: "이 기기에서 사용할 인터페이스 테마를 선택하세요.", light: "라이트", dark: "다크" },
  zh: { appearance: "外观", appearanceHint: "选择此设备使用的界面主题。", light: "浅色", dark: "深色" }
};
