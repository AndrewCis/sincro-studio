import type { UiLanguage } from "./i18n.js";

/**
 * Textos del motor local, en Configuración › Modelos.
 *
 * Existe porque hasta el 20 de agosto de 2026 **la aplicación no podía instalarlo**: las funciones
 * estaban escritas y probadas y no las llamaba nadie, y el mensaje de error mandaba a esta misma
 * pestaña, donde no había nada que lo instalara.
 */
export interface EngineCopy {
  title: string;
  /** Qué es y qué cuesta. El tamaño va delante: son 2,7 GB y se dice antes, no después. */
  intro: string;
  install: string;
  installing: string;
  cancel: string;
  statusReady: string;
  statusIncomplete: string;
  statusMissing: string;
  /** Con qué variante de GPU se instalaría, dicho antes de descargar nada. */
  willUse: string;
  /** Sin tarjeta compatible: se dice que quedará en CPU y qué significa eso. */
  cpuOnly: string;
  location: string;
}

export const ENGINE_COPY: Record<UiLanguage, EngineCopy> = {
  en: {
    title: "Local engine",
    intro: "Transcribes on your own machine, with no account and no per-minute cost. About 2.7 GB to download, ten to thirty minutes.",
    install: "Install the local engine",
    installing: "Installing…",
    cancel: "Cancel",
    statusReady: "Ready",
    statusIncomplete: "Incomplete",
    statusMissing: "Not installed",
    willUse: "Will use",
    cpuOnly: "No compatible NVIDIA card found: it would run on CPU, which is far slower.",
    location: "Installs to"
  },
  es: {
    title: "Motor local",
    intro: "Transcribe en tu propio equipo, sin cuenta y sin coste por minuto. Unos 2,7 GB de descarga, entre diez y treinta minutos.",
    install: "Instalar el motor local",
    installing: "Instalando…",
    cancel: "Cancelar",
    statusReady: "Listo",
    statusIncomplete: "Incompleto",
    statusMissing: "Sin instalar",
    willUse: "Usará",
    cpuOnly: "No se encontró una tarjeta NVIDIA compatible: funcionaría por CPU, que es mucho más lento.",
    location: "Se instala en"
  },
  de: {
    title: "Lokale Engine",
    intro: "Transkribiert auf dem eigenen Rechner, ohne Konto und ohne Minutenkosten. Etwa 2,7 GB Download, zehn bis dreißig Minuten.",
    install: "Lokale Engine installieren",
    installing: "Wird installiert…",
    cancel: "Abbrechen",
    statusReady: "Bereit",
    statusIncomplete: "Unvollständig",
    statusMissing: "Nicht installiert",
    willUse: "Verwendet",
    cpuOnly: "Keine kompatible NVIDIA-Karte gefunden: Es liefe über die CPU, was deutlich langsamer ist.",
    location: "Installiert nach"
  },
  fr: {
    title: "Moteur local",
    intro: "Transcrit sur ta propre machine, sans compte et sans coût à la minute. Environ 2,7 Go à télécharger, dix à trente minutes.",
    install: "Installer le moteur local",
    installing: "Installation…",
    cancel: "Annuler",
    statusReady: "Prêt",
    statusIncomplete: "Incomplet",
    statusMissing: "Non installé",
    willUse: "Utilisera",
    cpuOnly: "Aucune carte NVIDIA compatible trouvée : il tournerait sur le processeur, bien plus lentement.",
    location: "S'installe dans"
  },
  it: {
    title: "Motore locale",
    intro: "Trascrive sul tuo computer, senza account e senza costi al minuto. Circa 2,7 GB da scaricare, dai dieci ai trenta minuti.",
    install: "Installa il motore locale",
    installing: "Installazione…",
    cancel: "Annulla",
    statusReady: "Pronto",
    statusIncomplete: "Incompleto",
    statusMissing: "Non installato",
    willUse: "Userà",
    cpuOnly: "Nessuna scheda NVIDIA compatibile: funzionerebbe su CPU, molto più lentamente.",
    location: "Si installa in"
  },
  pt: {
    title: "Motor local",
    intro: "Transcreve no teu próprio computador, sem conta e sem custo por minuto. Cerca de 2,7 GB para descarregar, dez a trinta minutos.",
    install: "Instalar o motor local",
    installing: "A instalar…",
    cancel: "Cancelar",
    statusReady: "Pronto",
    statusIncomplete: "Incompleto",
    statusMissing: "Não instalado",
    willUse: "Vai usar",
    cpuOnly: "Não se encontrou uma placa NVIDIA compatível: funcionaria por CPU, muito mais lento.",
    location: "Instala em"
  },
  ja: {
    title: "ローカルエンジン",
    intro: "アカウントも従量課金もなく、自分の PC で文字起こしします。ダウンロードは約 2.7 GB、10〜30 分ほどです。",
    install: "ローカルエンジンをインストール",
    installing: "インストール中…",
    cancel: "キャンセル",
    statusReady: "準備完了",
    statusIncomplete: "未完了",
    statusMissing: "未インストール",
    willUse: "使用予定",
    cpuOnly: "対応する NVIDIA カードが見つかりません。CPU で動作しますが、大幅に遅くなります。",
    location: "インストール先"
  },
  ko: {
    title: "로컬 엔진",
    intro: "계정도 분당 요금도 없이 내 컴퓨터에서 전사합니다. 약 2.7 GB 다운로드, 10~30분 소요.",
    install: "로컬 엔진 설치",
    installing: "설치 중…",
    cancel: "취소",
    statusReady: "준비됨",
    statusIncomplete: "불완전",
    statusMissing: "설치 안 됨",
    willUse: "사용 예정",
    cpuOnly: "호환되는 NVIDIA 카드를 찾지 못했습니다. CPU로 동작하지만 훨씬 느립니다.",
    location: "설치 위치"
  },
  zh: {
    title: "本地引擎",
    intro: "在你自己的电脑上转写，无需账号，也没有按分钟计费。约需下载 2.7 GB，耗时十到三十分钟。",
    install: "安装本地引擎",
    installing: "正在安装…",
    cancel: "取消",
    statusReady: "就绪",
    statusIncomplete: "不完整",
    statusMissing: "未安装",
    willUse: "将使用",
    cpuOnly: "未找到兼容的 NVIDIA 显卡：将以 CPU 运行，速度慢得多。",
    location: "安装位置"
  }
};
