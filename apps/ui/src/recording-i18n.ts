import type { UiLanguage } from "./i18n.js";

interface RecordingUiCopy {
  recordAudio: string;
  title: string;
  idleHint: string;
  start: string;
  stop: string;
  recording: string;
  preparing: string;
  desktopOnly: string;
  selectedRecording: string;
  chooseOutputTitle: string;
  chooseOutputHint: string;
  timedSrt: string;
  timedSrtHint: string;
  plainText: string;
  plainTextHint: string;
  continue: string;
  microphoneError: string;
}

export const RECORDING_UI_COPY: Record<UiLanguage, RecordingUiCopy> = {
  en: {
    recordAudio: "Record audio", title: "Record from your microphone",
    idleHint: "The audio stays on this computer and can be as long as you need.",
    start: "Start recording", stop: "Stop recording", recording: "Recording…",
    preparing: "Preparing the recording…", desktopOnly: "Recording is available in the desktop app.",
    selectedRecording: "Audio recording", chooseOutputTitle: "How do you want to transcribe it?",
    chooseOutputHint: "Choose one or both deliverables. You can adjust the rest before processing.",
    timedSrt: "With timecodes (SRT)", timedSrtHint: "Timed subtitles ready for video editing.",
    plainText: "Text only (TXT)", plainTextHint: "Continuous text with no timestamps.",
    continue: "Continue", microphoneError: "Microphone access could not be started."
  },
  es: {
    recordAudio: "Grabar audio", title: "Graba desde tu micrófono",
    idleHint: "El audio permanece en este equipo y puedes grabar todo el tiempo que necesites.",
    start: "Empezar a grabar", stop: "Detener grabación", recording: "Grabando…",
    preparing: "Preparando la grabación…", desktopOnly: "La grabación está disponible en la aplicación de escritorio.",
    selectedRecording: "Grabación de audio", chooseOutputTitle: "¿Cómo quieres transcribirla?",
    chooseOutputHint: "Escoge uno o ambos entregables. Podrás ajustar el resto antes de procesar.",
    timedSrt: "Con códigos de tiempo (SRT)", timedSrtHint: "Subtítulos temporizados listos para edición de video.",
    plainText: "Solo texto (TXT)", plainTextHint: "Texto continuo sin marcas de tiempo.",
    continue: "Continuar", microphoneError: "No se pudo iniciar el acceso al micrófono."
  },
  de: {
    recordAudio: "Audio aufnehmen", title: "Mit dem Mikrofon aufnehmen",
    idleHint: "Das Audio bleibt auf diesem Computer; die Aufnahmedauer ist nicht begrenzt.",
    start: "Aufnahme starten", stop: "Aufnahme stoppen", recording: "Aufnahme läuft…",
    preparing: "Aufnahme wird vorbereitet…", desktopOnly: "Aufnahmen sind in der Desktop-App verfügbar.",
    selectedRecording: "Audioaufnahme", chooseOutputTitle: "Wie soll die Aufnahme transkribiert werden?",
    chooseOutputHint: "Wähle eine oder beide Ausgaben. Weitere Einstellungen folgen vor der Verarbeitung.",
    timedSrt: "Mit Zeitcodes (SRT)", timedSrtHint: "Zeitlich abgestimmte Untertitel für den Videoschnitt.",
    plainText: "Nur Text (TXT)", plainTextHint: "Fortlaufender Text ohne Zeitstempel.",
    continue: "Weiter", microphoneError: "Der Mikrofonzugriff konnte nicht gestartet werden."
  },
  fr: {
    recordAudio: "Enregistrer l’audio", title: "Enregistrer depuis votre microphone",
    idleHint: "L’audio reste sur cet ordinateur et la durée d’enregistrement est libre.",
    start: "Démarrer l’enregistrement", stop: "Arrêter l’enregistrement", recording: "Enregistrement…",
    preparing: "Préparation de l’enregistrement…", desktopOnly: "L’enregistrement est disponible dans l’application de bureau.",
    selectedRecording: "Enregistrement audio", chooseOutputTitle: "Comment voulez-vous le transcrire ?",
    chooseOutputHint: "Choisissez un ou deux livrables. Les autres réglages restent modifiables avant le traitement.",
    timedSrt: "Avec codes temporels (SRT)", timedSrtHint: "Sous-titres minutés prêts pour le montage vidéo.",
    plainText: "Texte seul (TXT)", plainTextHint: "Texte continu sans horodatage.",
    continue: "Continuer", microphoneError: "Impossible de démarrer l’accès au microphone."
  },
  it: {
    recordAudio: "Registra audio", title: "Registra dal microfono",
    idleHint: "L’audio resta su questo computer e puoi registrare per tutto il tempo necessario.",
    start: "Avvia registrazione", stop: "Interrompi registrazione", recording: "Registrazione…",
    preparing: "Preparazione della registrazione…", desktopOnly: "La registrazione è disponibile nell’app desktop.",
    selectedRecording: "Registrazione audio", chooseOutputTitle: "Come vuoi trascriverla?",
    chooseOutputHint: "Scegli uno o entrambi i file. Potrai regolare il resto prima dell’elaborazione.",
    timedSrt: "Con timecode (SRT)", timedSrtHint: "Sottotitoli temporizzati pronti per il montaggio.",
    plainText: "Solo testo (TXT)", plainTextHint: "Testo continuo senza marcatori temporali.",
    continue: "Continua", microphoneError: "Impossibile avviare l’accesso al microfono."
  },
  pt: {
    recordAudio: "Gravar áudio", title: "Grave pelo microfone",
    idleHint: "O áudio permanece neste computador e você pode gravar pelo tempo necessário.",
    start: "Iniciar gravação", stop: "Parar gravação", recording: "Gravando…",
    preparing: "Preparando a gravação…", desktopOnly: "A gravação está disponível no aplicativo para computador.",
    selectedRecording: "Gravação de áudio", chooseOutputTitle: "Como deseja transcrevê-la?",
    chooseOutputHint: "Escolha um ou os dois arquivos. O restante pode ser ajustado antes do processamento.",
    timedSrt: "Com códigos de tempo (SRT)", timedSrtHint: "Legendas temporizadas prontas para edição.",
    plainText: "Somente texto (TXT)", plainTextHint: "Texto contínuo sem marcações de tempo.",
    continue: "Continuar", microphoneError: "Não foi possível iniciar o acesso ao microfone."
  },
  ja: {
    recordAudio: "音声を録音", title: "マイクから録音",
    idleHint: "音声はこのパソコン内に保存され、必要なだけ録音できます。",
    start: "録音を開始", stop: "録音を停止", recording: "録音中…",
    preparing: "録音を準備中…", desktopOnly: "録音はデスクトップアプリで利用できます。",
    selectedRecording: "音声録音", chooseOutputTitle: "どの形式で文字起こししますか？",
    chooseOutputHint: "一方または両方を選択できます。処理前に他の設定も変更できます。",
    timedSrt: "タイムコード付き（SRT）", timedSrtHint: "動画編集用の時間付き字幕。",
    plainText: "テキストのみ（TXT）", plainTextHint: "タイムスタンプのない連続テキスト。",
    continue: "続ける", microphoneError: "マイクへのアクセスを開始できませんでした。"
  },
  ko: {
    recordAudio: "오디오 녹음", title: "마이크로 녹음",
    idleHint: "오디오는 이 컴퓨터에만 저장되며 필요한 만큼 녹음할 수 있습니다.",
    start: "녹음 시작", stop: "녹음 중지", recording: "녹음 중…",
    preparing: "녹음 준비 중…", desktopOnly: "녹음은 데스크톱 앱에서 사용할 수 있습니다.",
    selectedRecording: "오디오 녹음", chooseOutputTitle: "어떻게 받아쓸까요?",
    chooseOutputHint: "한 가지 또는 두 가지 결과물을 선택하세요. 처리 전에 나머지 설정을 조정할 수 있습니다.",
    timedSrt: "타임코드 포함 (SRT)", timedSrtHint: "영상 편집용 시간 지정 자막입니다.",
    plainText: "텍스트만 (TXT)", plainTextHint: "타임스탬프 없는 연속 텍스트입니다.",
    continue: "계속", microphoneError: "마이크 접근을 시작할 수 없습니다."
  },
  zh: {
    recordAudio: "录制音频", title: "使用麦克风录音",
    idleHint: "音频仅保存在此电脑上，录制时长不受限制。",
    start: "开始录音", stop: "停止录音", recording: "正在录音…",
    preparing: "正在准备录音…", desktopOnly: "录音功能可在桌面应用中使用。",
    selectedRecording: "音频录音", chooseOutputTitle: "希望如何转录？",
    chooseOutputHint: "可选择一种或两种输出，处理前仍可调整其他设置。",
    timedSrt: "带时间码（SRT）", timedSrtHint: "适合视频编辑的定时字幕。",
    plainText: "仅文本（TXT）", plainTextHint: "不含时间戳的连续文本。",
    continue: "继续", microphoneError: "无法启动麦克风访问。"
  }
};
