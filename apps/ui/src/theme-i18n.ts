import type { UiLanguage } from "./i18n.js";

interface ThemeUiCopy {
  appearance: string;
  appearanceHint: string;
  /**
   * Lo que el tema NO cambia (D-102): la columna izquierda del estudio es oscura en los dos. La
   * maqueta de Apariencia lo decía al lado del selector, y callarlo haría pensar que el claro falla.
   */
  studioNote: string;
  light: string;
  dark: string;
}

export const THEME_UI_COPY: Record<UiLanguage, ThemeUiCopy> = {
  en: { appearance: "Appearance", appearanceHint: "Choose the interface theme for this device.", studioNote: "The subtitle editor follows this theme. The video, waveform and tools always stay dark: that is how an image is judged.", light: "Light", dark: "Dark" },
  es: { appearance: "Apariencia", appearanceHint: "Elige el tema de la interfaz para este equipo.", studioNote: "El editor de subtítulos sigue este tema. El vídeo, la forma de onda y las herramientas se quedan siempre oscuros: así se juzga una imagen.", light: "Claro", dark: "Oscuro" },
  de: { appearance: "Darstellung", appearanceHint: "Wähle das Oberflächendesign für dieses Gerät.", studioNote: "Der Untertitel-Editor folgt diesem Design. Video, Wellenform und Werkzeuge bleiben immer dunkel: So beurteilt man ein Bild.", light: "Hell", dark: "Dunkel" },
  fr: { appearance: "Apparence", appearanceHint: "Choisissez le thème de l’interface pour cet appareil.", studioNote: "L’éditeur de sous-titres suit ce thème. La vidéo, la forme d’onde et les outils restent toujours sombres : c’est ainsi qu’on juge une image.", light: "Clair", dark: "Sombre" },
  it: { appearance: "Aspetto", appearanceHint: "Scegli il tema dell’interfaccia per questo dispositivo.", studioNote: "L’editor dei sottotitoli segue questo tema. Il video, la forma d’onda e gli strumenti restano sempre scuri: è così che si giudica un’immagine.", light: "Chiaro", dark: "Scuro" },
  pt: { appearance: "Aparência", appearanceHint: "Escolha o tema da interface para este dispositivo.", studioNote: "O editor de legendas segue este tema. O vídeo, a forma de onda e as ferramentas ficam sempre escuros: é assim que se avalia uma imagem.", light: "Claro", dark: "Escuro" },
  ja: { appearance: "外観", appearanceHint: "この端末で使用するインターフェーステーマを選択します。", studioNote: "字幕エディターはこのテーマに従います。映像・波形・ツールは常にダークのままです。映像を正しく判断するためです。", light: "ライト", dark: "ダーク" },
  ko: { appearance: "화면 모드", appearanceHint: "이 기기에서 사용할 인터페이스 테마를 선택하세요.", studioNote: "자막 편집기는 이 테마를 따릅니다. 영상, 파형, 도구는 항상 어둡게 유지됩니다. 영상을 제대로 판단하기 위해서입니다.", light: "라이트", dark: "다크" },
  zh: { appearance: "外观", appearanceHint: "选择此设备使用的界面主题。", studioNote: "字幕编辑器跟随此主题。视频、波形和工具始终保持深色：这样才能准确判断画面。", light: "浅色", dark: "深色" }
};
