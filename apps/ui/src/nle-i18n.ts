import type { UiLanguage } from "./i18n.js";

/**
 * Textos de la integración con editores de vídeo, en Configuración.
 *
 * Existe porque el plugin de DaVinci Resolve **no era alcanzable** para quien no tuviera el
 * repositorio: ni los módulos ni su instalador viajaban en el paquete, y el script sólo se podía
 * ejecutar a mano desde el código fuente. Instalarlo es ahora una acción de la aplicación.
 */
export interface NleCopy {
  title: string;
  /** Qué es, para quien no sepa que el plugin existe. */
  intro: string;
  install: string;
  installing: string;
  /** Se dice antes de intentarlo: el plugin no aparece hasta reiniciar Resolve. */
  needsRestart: string;
  /** Y el requisito que más veces va a fallar: la versión gratuita no admite plugins. */
  needsStudio: string;
  onlyWindows: string;
}

const EN: NleCopy = {
  title: "DaVinci Resolve",
  intro: "Transcribe straight from a Resolve timeline and get the subtitles back in place, without leaving the editor.",
  install: "Install the Resolve plugin",
  installing: "Installing…",
  needsRestart: "Restart Resolve after installing: it only loads its plugins on startup.",
  needsStudio: "Requires DaVinci Resolve Studio. The free version does not load Workflow Integrations.",
  onlyWindows: "The Resolve plugin is Windows only for now."
};

export const NLE_COPY: Record<UiLanguage, NleCopy> = {
  en: EN,
  es: {
    title: "DaVinci Resolve",
    intro: "Transcribe directamente desde una timeline de Resolve y recibe los subtítulos en su sitio, sin salir del editor.",
    install: "Instalar el plugin de Resolve",
    installing: "Instalando…",
    needsRestart: "Reinicia Resolve después de instalarlo: sólo carga sus plugins al arrancar.",
    needsStudio: "Necesita DaVinci Resolve Studio. La versión gratuita no carga Workflow Integrations.",
    onlyWindows: "El plugin de Resolve es sólo para Windows por ahora."
  },
  de: {
    title: "DaVinci Resolve",
    intro: "Transkribiere direkt aus einer Resolve-Timeline und erhalte die Untertitel an ihrem Platz zurück, ohne den Schnitt zu verlassen.",
    install: "Resolve-Plugin installieren",
    installing: "Wird installiert…",
    needsRestart: "Starte Resolve nach der Installation neu: Plugins werden nur beim Start geladen.",
    needsStudio: "Erfordert DaVinci Resolve Studio. Die kostenlose Version lädt keine Workflow Integrations.",
    onlyWindows: "Das Resolve-Plugin gibt es vorerst nur für Windows."
  },
  fr: {
    title: "DaVinci Resolve",
    intro: "Transcris directement depuis une timeline Resolve et récupère les sous-titres à leur place, sans quitter le montage.",
    install: "Installer le plugin Resolve",
    installing: "Installation…",
    needsRestart: "Redémarre Resolve après l'installation : les plugins ne se chargent qu'au démarrage.",
    needsStudio: "Nécessite DaVinci Resolve Studio. La version gratuite ne charge pas les Workflow Integrations.",
    onlyWindows: "Le plugin Resolve est réservé à Windows pour l'instant."
  },
  it: {
    title: "DaVinci Resolve",
    intro: "Trascrivi direttamente da una timeline di Resolve e ricevi i sottotitoli al loro posto, senza uscire dal montaggio.",
    install: "Installa il plugin di Resolve",
    installing: "Installazione…",
    needsRestart: "Riavvia Resolve dopo l'installazione: carica i plugin solo all'avvio.",
    needsStudio: "Richiede DaVinci Resolve Studio. La versione gratuita non carica le Workflow Integrations.",
    onlyWindows: "Il plugin di Resolve è solo per Windows per ora."
  },
  pt: {
    title: "DaVinci Resolve",
    intro: "Transcreve diretamente de uma timeline do Resolve e recebe as legendas no lugar, sem sair da edição.",
    install: "Instalar o plugin do Resolve",
    installing: "A instalar…",
    needsRestart: "Reinicia o Resolve depois de instalar: só carrega os plugins ao arrancar.",
    needsStudio: "Requer DaVinci Resolve Studio. A versão gratuita não carrega Workflow Integrations.",
    onlyWindows: "O plugin do Resolve é só para Windows por agora."
  },
  ja: {
    title: "DaVinci Resolve",
    intro: "Resolve のタイムラインから直接文字起こしし、編集画面を離れずに字幕を所定の位置で受け取れます。",
    install: "Resolve プラグインをインストール",
    installing: "インストール中…",
    needsRestart: "インストール後に Resolve を再起動してください。プラグインは起動時にのみ読み込まれます。",
    needsStudio: "DaVinci Resolve Studio が必要です。無償版は Workflow Integrations を読み込みません。",
    onlyWindows: "Resolve プラグインは現時点で Windows のみです。"
  },
  ko: {
    title: "DaVinci Resolve",
    intro: "Resolve 타임라인에서 바로 전사하고, 편집 화면을 떠나지 않고 자막을 제자리에 받습니다.",
    install: "Resolve 플러그인 설치",
    installing: "설치 중…",
    needsRestart: "설치 후 Resolve를 다시 시작하세요. 플러그인은 시작할 때만 불러옵니다.",
    needsStudio: "DaVinci Resolve Studio가 필요합니다. 무료 버전은 Workflow Integrations를 불러오지 않습니다.",
    onlyWindows: "Resolve 플러그인은 현재 Windows 전용입니다."
  },
  zh: {
    title: "DaVinci Resolve",
    intro: "直接从 Resolve 时间线转写，并在不离开剪辑界面的情况下让字幕回到原位。",
    install: "安装 Resolve 插件",
    installing: "正在安装…",
    needsRestart: "安装后请重启 Resolve：插件只在启动时加载。",
    needsStudio: "需要 DaVinci Resolve Studio。免费版不加载 Workflow Integrations。",
    onlyWindows: "Resolve 插件目前仅支持 Windows。"
  }
};
