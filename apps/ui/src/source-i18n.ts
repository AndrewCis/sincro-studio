import type { UiLanguage } from "./i18n.js";

interface SourceUiCopy {
  localFile: string;
  videoLink: string;
  pasteVideoLink: string;
  linkPlaceholder: string;
  analyzeLink: string;
  linkHelp: string;
  downloadPreparing: string;
  selectedLink: string;
  changeSource: string;
  outputFormat: string;
  srtOption: string;
  textOption: string;
  bothOption: string;
  srtHelp: string;
  textHelp: string;
  bothHelp: string;
  subtitleSettings: string;
  textPreviewTitle: string;
  textPreviewExplanation: string;
  textReadySentence: string;
  bothReadySentence: string;
  outputReadyShort: string;
  createTextButton: string;
  createBothButton: string;
}

export const SOURCE_UI_COPY: Record<UiLanguage, SourceUiCopy> = {
  en: {
    localFile: "Local file", videoLink: "Video link", pasteVideoLink: "Paste a video link",
    linkPlaceholder: "https://www.youtube.com/watch?v=…", analyzeLink: "Analyze link",
    linkHelp: "Public HTTPS links only. One video is downloaded to a temporary cache; DRM is not bypassed.",
    downloadPreparing: "Preparing the linked video", selectedLink: "Linked video", changeSource: "Change source",
    outputFormat: "Output format", srtOption: "SRT subtitles", textOption: "Text only", bothOption: "Both",
    srtHelp: "Timed subtitles", textHelp: "Clean text without timecodes", bothHelp: "SRT and TXT",
    subtitleSettings: "Subtitle settings", textPreviewTitle: "Plain-text preview",
    textPreviewExplanation: "The TXT file will contain this kind of continuous text, with punctuation and no timestamps.",
    textReadySentence: "Your plain-text transcript is ready", bothReadySentence: "Your SRT and text transcript are ready",
    outputReadyShort: "Output ready", createTextButton: "Create transcript", createBothButton: "Create SRT + text"
  },
  es: {
    localFile: "Archivo local", videoLink: "Enlace de video", pasteVideoLink: "Pega un enlace de video",
    linkPlaceholder: "https://www.youtube.com/watch?v=…", analyzeLink: "Analizar enlace",
    linkHelp: "Sólo enlaces HTTPS públicos. Se descarga un video a la caché temporal; no se elude DRM.",
    downloadPreparing: "Preparando el video del enlace", selectedLink: "Video por enlace", changeSource: "Cambiar fuente",
    outputFormat: "Formato de salida", srtOption: "Subtítulos SRT", textOption: "Sólo texto", bothOption: "Ambos",
    srtHelp: "Subtítulos con tiempos", textHelp: "Texto limpio sin códigos de tiempo", bothHelp: "SRT y TXT",
    subtitleSettings: "Configuración de subtítulos", textPreviewTitle: "Vista previa del texto",
    textPreviewExplanation: "El archivo TXT tendrá este tipo de texto continuo, con puntuación y sin marcas de tiempo.",
    textReadySentence: "Tu transcripción en texto está lista", bothReadySentence: "Tu SRT y transcripción en texto están listos",
    outputReadyShort: "Salida lista", createTextButton: "Crear transcripción", createBothButton: "Crear SRT + texto"
  },
  de: {
    localFile: "Lokale Datei", videoLink: "Videolink", pasteVideoLink: "Videolink einfügen",
    linkPlaceholder: "https://www.youtube.com/watch?v=…", analyzeLink: "Link analysieren",
    linkHelp: "Nur öffentliche HTTPS-Links. Ein Video wird temporär gespeichert; DRM wird nicht umgangen.",
    downloadPreparing: "Verlinktes Video wird vorbereitet", selectedLink: "Verlinktes Video", changeSource: "Quelle ändern",
    outputFormat: "Ausgabeformat", srtOption: "SRT-Untertitel", textOption: "Nur Text", bothOption: "Beides",
    srtHelp: "Untertitel mit Zeitangaben", textHelp: "Reiner Text ohne Zeitcodes", bothHelp: "SRT und TXT",
    subtitleSettings: "Untertiteleinstellungen", textPreviewTitle: "Textvorschau",
    textPreviewExplanation: "Die TXT-Datei enthält fortlaufenden Text mit Satzzeichen und ohne Zeitstempel.",
    textReadySentence: "Deine Texttranskription ist fertig", bothReadySentence: "SRT und Texttranskription sind fertig",
    outputReadyShort: "Ausgabe fertig", createTextButton: "Transkription erstellen", createBothButton: "SRT + Text erstellen"
  },
  fr: {
    localFile: "Fichier local", videoLink: "Lien vidéo", pasteVideoLink: "Collez un lien vidéo",
    linkPlaceholder: "https://www.youtube.com/watch?v=…", analyzeLink: "Analyser le lien",
    linkHelp: "Liens HTTPS publics uniquement. Une vidéo est mise en cache temporaire; aucun DRM n’est contourné.",
    downloadPreparing: "Préparation de la vidéo liée", selectedLink: "Vidéo liée", changeSource: "Changer de source",
    outputFormat: "Format de sortie", srtOption: "Sous-titres SRT", textOption: "Texte seul", bothOption: "Les deux",
    srtHelp: "Sous-titres minutés", textHelp: "Texte sans codes temporels", bothHelp: "SRT et TXT",
    subtitleSettings: "Réglages des sous-titres", textPreviewTitle: "Aperçu du texte",
    textPreviewExplanation: "Le fichier TXT contiendra un texte continu, ponctué et sans horodatage.",
    textReadySentence: "Votre transcription texte est prête", bothReadySentence: "Vos fichiers SRT et texte sont prêts",
    outputReadyShort: "Sortie prête", createTextButton: "Créer la transcription", createBothButton: "Créer SRT + texte"
  },
  it: {
    localFile: "File locale", videoLink: "Link video", pasteVideoLink: "Incolla un link video",
    linkPlaceholder: "https://www.youtube.com/watch?v=…", analyzeLink: "Analizza link",
    linkHelp: "Solo link HTTPS pubblici. Un video viene salvato nella cache temporanea; il DRM non viene aggirato.",
    downloadPreparing: "Preparazione del video collegato", selectedLink: "Video da link", changeSource: "Cambia sorgente",
    outputFormat: "Formato di uscita", srtOption: "Sottotitoli SRT", textOption: "Solo testo", bothOption: "Entrambi",
    srtHelp: "Sottotitoli temporizzati", textHelp: "Testo pulito senza timecode", bothHelp: "SRT e TXT",
    subtitleSettings: "Impostazioni sottotitoli", textPreviewTitle: "Anteprima testo",
    textPreviewExplanation: "Il file TXT conterrà testo continuo con punteggiatura e senza marcatori temporali.",
    textReadySentence: "La trascrizione testuale è pronta", bothReadySentence: "SRT e trascrizione testuale sono pronti",
    outputReadyShort: "Output pronto", createTextButton: "Crea trascrizione", createBothButton: "Crea SRT + testo"
  },
  pt: {
    localFile: "Arquivo local", videoLink: "Link de vídeo", pasteVideoLink: "Cole um link de vídeo",
    linkPlaceholder: "https://www.youtube.com/watch?v=…", analyzeLink: "Analisar link",
    linkHelp: "Somente links HTTPS públicos. Um vídeo é baixado para cache temporário; DRM não é contornado.",
    downloadPreparing: "Preparando o vídeo do link", selectedLink: "Vídeo por link", changeSource: "Alterar fonte",
    outputFormat: "Formato de saída", srtOption: "Legendas SRT", textOption: "Somente texto", bothOption: "Ambos",
    srtHelp: "Legendas com tempo", textHelp: "Texto limpo sem códigos de tempo", bothHelp: "SRT e TXT",
    subtitleSettings: "Configurações de legenda", textPreviewTitle: "Prévia do texto",
    textPreviewExplanation: "O arquivo TXT terá texto contínuo, com pontuação e sem marcações de tempo.",
    textReadySentence: "Sua transcrição em texto está pronta", bothReadySentence: "Seu SRT e texto estão prontos",
    outputReadyShort: "Saída pronta", createTextButton: "Criar transcrição", createBothButton: "Criar SRT + texto"
  },
  ja: {
    localFile: "ローカルファイル", videoLink: "動画リンク", pasteVideoLink: "動画リンクを貼り付け",
    linkPlaceholder: "https://www.youtube.com/watch?v=…", analyzeLink: "リンクを解析",
    linkHelp: "公開HTTPSリンクのみ。動画は一時キャッシュに保存され、DRMは回避しません。",
    downloadPreparing: "リンク動画を準備中", selectedLink: "リンク動画", changeSource: "ソースを変更",
    outputFormat: "出力形式", srtOption: "SRT字幕", textOption: "テキストのみ", bothOption: "両方",
    srtHelp: "時間付き字幕", textHelp: "タイムコードなしのテキスト", bothHelp: "SRTとTXT",
    subtitleSettings: "字幕設定", textPreviewTitle: "テキストプレビュー",
    textPreviewExplanation: "TXTには句読点付きの連続テキストが入り、タイムスタンプは含まれません。",
    textReadySentence: "テキスト文字起こしが完成しました", bothReadySentence: "SRTとテキストが完成しました",
    outputReadyShort: "出力完了", createTextButton: "文字起こしを作成", createBothButton: "SRT + テキストを作成"
  },
  ko: {
    localFile: "로컬 파일", videoLink: "동영상 링크", pasteVideoLink: "동영상 링크 붙여넣기",
    linkPlaceholder: "https://www.youtube.com/watch?v=…", analyzeLink: "링크 분석",
    linkHelp: "공개 HTTPS 링크만 지원합니다. 동영상은 임시 캐시에 저장되며 DRM을 우회하지 않습니다.",
    downloadPreparing: "링크 동영상 준비 중", selectedLink: "링크 동영상", changeSource: "소스 변경",
    outputFormat: "출력 형식", srtOption: "SRT 자막", textOption: "텍스트만", bothOption: "둘 다",
    srtHelp: "시간 정보가 있는 자막", textHelp: "타임코드 없는 텍스트", bothHelp: "SRT와 TXT",
    subtitleSettings: "자막 설정", textPreviewTitle: "텍스트 미리보기",
    textPreviewExplanation: "TXT 파일에는 문장 부호가 있는 연속 텍스트만 포함되고 타임스탬프는 없습니다.",
    textReadySentence: "텍스트 전사가 준비되었습니다", bothReadySentence: "SRT와 텍스트가 준비되었습니다",
    outputReadyShort: "출력 준비됨", createTextButton: "전사 만들기", createBothButton: "SRT + 텍스트 만들기"
  },
  zh: {
    localFile: "本地文件", videoLink: "视频链接", pasteVideoLink: "粘贴视频链接",
    linkPlaceholder: "https://www.youtube.com/watch?v=…", analyzeLink: "分析链接",
    linkHelp: "仅支持公开的 HTTPS 链接。视频会存入临时缓存；不会绕过 DRM。",
    downloadPreparing: "正在准备链接视频", selectedLink: "链接视频", changeSource: "更换来源",
    outputFormat: "输出格式", srtOption: "SRT 字幕", textOption: "仅文本", bothOption: "两者",
    srtHelp: "带时间的字幕", textHelp: "无时间码的纯文本", bothHelp: "SRT 和 TXT",
    subtitleSettings: "字幕设置", textPreviewTitle: "文本预览",
    textPreviewExplanation: "TXT 文件将包含带标点的连续文本，不含时间戳。",
    textReadySentence: "纯文本转录已完成", bothReadySentence: "SRT 和文本转录已完成",
    outputReadyShort: "输出已完成", createTextButton: "创建转录", createBothButton: "创建 SRT + 文本"
  }
};
