import type { UiLanguage } from "./i18n.js";

export interface ModelsCopy {
  modelsTab: string;
  title: string;
  intro: string;
  cacheLocation: string;
  freeSpace: string;
  freeSpaceUnknown: string;
  allReady: string;
  missingRequired: string;
  pendingDownload: string;
  required: string;
  optional: string;
  statusReady: string;
  statusIncomplete: string;
  statusMissing: string;
  download: string;
  downloading: string;
  cancel: string;
  repair: string;
  remove: string;
  removeWarning: string;
  confirmRemove: string;
  confirmRepair: string;
  nothingToRepair: string;
  keepOriginal: string;
  purposeTranscription: string;
  purposeAlignment: string;
  purposeTranslation: string;
  tokenTitle: string;
  tokenExplain: string;
  tokenLink: string;
  tokenPresent: string;
  tokenMissing: string;
  tokenSave: string;
  tokenClear: string;
}

/** Textos del gestor de modelos, separados para no engordar más el diccionario principal. */
export const MODELS_UI_COPY: Record<UiLanguage, ModelsCopy> = {
  en: {
    modelsTab: "Models", title: "Local models",
    intro: "The local engine runs on this computer. These files are downloaded once and stay on your disk.",
    cacheLocation: "Location", freeSpace: "Free space", freeSpaceUnknown: "not reported by the system",
    allReady: "Everything needed to transcribe on this computer is ready.",
    missingRequired: "Missing files needed to transcribe on this computer.",
    pendingDownload: "left to download",
    required: "Required", optional: "Optional",
    statusReady: "Ready", statusIncomplete: "Incomplete", statusMissing: "Not downloaded",
    download: "Download", downloading: "Downloading", cancel: "Cancel",
    repair: "Repair", remove: "Remove",
    removeWarning: "This one is required to transcribe on this computer.",
    confirmRemove: "Remove this model?", confirmRepair: "Clean up the leftovers of this model?",
    nothingToRepair: "There is nothing to clean up; run the download again.",
    keepOriginal: "Nothing is deleted until you confirm.",
    purposeTranscription: "Transcription", purposeAlignment: "Word timing", purposeTranslation: "Translation",
    tokenTitle: "Hugging Face access",
    tokenExplain: "The transcription model is restricted by its author. Create a free account, accept its terms on the model page and paste a read token here. Approval is automatic.",
    tokenLink: "huggingface.co/settings/tokens",
    tokenPresent: "Token saved", tokenMissing: "No token saved",
    tokenSave: "Save", tokenClear: "Remove"
  },
  es: {
    modelsTab: "Modelos", title: "Modelos locales",
    intro: "El motor local funciona en este equipo. Estos archivos se descargan una vez y quedan en tu disco.",
    cacheLocation: "Ubicación", freeSpace: "Espacio libre", freeSpaceUnknown: "no reportado por el sistema",
    allReady: "Está todo lo necesario para transcribir en este equipo.",
    missingRequired: "Faltan archivos necesarios para transcribir en este equipo.",
    pendingDownload: "por descargar",
    required: "Obligatorio", optional: "Opcional",
    statusReady: "Listo", statusIncomplete: "Incompleto", statusMissing: "Sin descargar",
    download: "Descargar", downloading: "Descargando", cancel: "Cancelar",
    repair: "Reparar", remove: "Eliminar",
    removeWarning: "Este es obligatorio para transcribir en este equipo.",
    confirmRemove: "¿Eliminar este modelo?", confirmRepair: "¿Limpiar los restos de este modelo?",
    nothingToRepair: "No hay restos que limpiar; vuelve a ejecutar la descarga.",
    keepOriginal: "No se elimina nada hasta que confirmes.",
    purposeTranscription: "Transcripción", purposeAlignment: "Tiempo por palabra", purposeTranslation: "Traducción",
    tokenTitle: "Acceso a Hugging Face",
    tokenExplain: "El modelo de transcripción está restringido por su autor. Crea una cuenta gratuita, acepta sus condiciones en la página del modelo y pega aquí un token de lectura. La aprobación es automática.",
    tokenLink: "huggingface.co/settings/tokens",
    tokenPresent: "Token guardado", tokenMissing: "Sin token guardado",
    tokenSave: "Guardar", tokenClear: "Quitar"
  },
  de: {
    modelsTab: "Modelle", title: "Lokale Modelle",
    intro: "Die lokale Engine läuft auf diesem Computer. Diese Dateien werden einmal geladen und bleiben auf der Festplatte.",
    cacheLocation: "Ort", freeSpace: "Freier Speicher", freeSpaceUnknown: "vom System nicht gemeldet",
    allReady: "Alles Nötige zum Transkribieren auf diesem Computer ist vorhanden.",
    missingRequired: "Es fehlen Dateien zum Transkribieren auf diesem Computer.",
    pendingDownload: "noch zu laden",
    required: "Erforderlich", optional: "Optional",
    statusReady: "Bereit", statusIncomplete: "Unvollständig", statusMissing: "Nicht geladen",
    download: "Herunterladen", downloading: "Wird geladen", cancel: "Abbrechen",
    repair: "Reparieren", remove: "Entfernen",
    removeWarning: "Dieses Modell ist zum Transkribieren erforderlich.",
    confirmRemove: "Dieses Modell entfernen?", confirmRepair: "Reste dieses Modells aufräumen?",
    nothingToRepair: "Es gibt nichts aufzuräumen; starte den Download erneut.",
    keepOriginal: "Es wird nichts gelöscht, bevor du bestätigst.",
    purposeTranscription: "Transkription", purposeAlignment: "Wort-Timing", purposeTranslation: "Übersetzung",
    tokenTitle: "Hugging-Face-Zugang",
    tokenExplain: "Das Transkriptionsmodell ist vom Autor beschränkt. Erstelle ein kostenloses Konto, akzeptiere die Bedingungen auf der Modellseite und füge hier ein Lese-Token ein. Die Freigabe erfolgt automatisch.",
    tokenLink: "huggingface.co/settings/tokens",
    tokenPresent: "Token gespeichert", tokenMissing: "Kein Token gespeichert",
    tokenSave: "Speichern", tokenClear: "Entfernen"
  },
  fr: {
    modelsTab: "Modèles", title: "Modèles locaux",
    intro: "Le moteur local fonctionne sur cet ordinateur. Ces fichiers se téléchargent une fois et restent sur votre disque.",
    cacheLocation: "Emplacement", freeSpace: "Espace libre", freeSpaceUnknown: "non communiqué par le système",
    allReady: "Tout le nécessaire pour transcrire sur cet ordinateur est prêt.",
    missingRequired: "Il manque des fichiers pour transcrire sur cet ordinateur.",
    pendingDownload: "à télécharger",
    required: "Obligatoire", optional: "Facultatif",
    statusReady: "Prêt", statusIncomplete: "Incomplet", statusMissing: "Non téléchargé",
    download: "Télécharger", downloading: "Téléchargement", cancel: "Annuler",
    repair: "Réparer", remove: "Supprimer",
    removeWarning: "Celui-ci est obligatoire pour transcrire sur cet ordinateur.",
    confirmRemove: "Supprimer ce modèle ?", confirmRepair: "Nettoyer les restes de ce modèle ?",
    nothingToRepair: "Il n'y a rien à nettoyer ; relancez le téléchargement.",
    keepOriginal: "Rien n'est supprimé tant que vous ne confirmez pas.",
    purposeTranscription: "Transcription", purposeAlignment: "Minutage des mots", purposeTranslation: "Traduction",
    tokenTitle: "Accès à Hugging Face",
    tokenExplain: "Le modèle de transcription est restreint par son auteur. Créez un compte gratuit, acceptez ses conditions sur la page du modèle et collez ici un jeton de lecture. L'approbation est automatique.",
    tokenLink: "huggingface.co/settings/tokens",
    tokenPresent: "Jeton enregistré", tokenMissing: "Aucun jeton enregistré",
    tokenSave: "Enregistrer", tokenClear: "Retirer"
  },
  it: {
    modelsTab: "Modelli", title: "Modelli locali",
    intro: "Il motore locale funziona su questo computer. Questi file si scaricano una volta e restano sul disco.",
    cacheLocation: "Posizione", freeSpace: "Spazio libero", freeSpaceUnknown: "non riportato dal sistema",
    allReady: "C'è tutto il necessario per trascrivere su questo computer.",
    missingRequired: "Mancano file necessari per trascrivere su questo computer.",
    pendingDownload: "da scaricare",
    required: "Obbligatorio", optional: "Facoltativo",
    statusReady: "Pronto", statusIncomplete: "Incompleto", statusMissing: "Non scaricato",
    download: "Scarica", downloading: "Scaricamento", cancel: "Annulla",
    repair: "Ripara", remove: "Rimuovi",
    removeWarning: "Questo è obbligatorio per trascrivere su questo computer.",
    confirmRemove: "Rimuovere questo modello?", confirmRepair: "Ripulire i resti di questo modello?",
    nothingToRepair: "Non c'è nulla da ripulire; riavvia lo scaricamento.",
    keepOriginal: "Non viene eliminato nulla finché non confermi.",
    purposeTranscription: "Trascrizione", purposeAlignment: "Tempi delle parole", purposeTranslation: "Traduzione",
    tokenTitle: "Accesso a Hugging Face",
    tokenExplain: "Il modello di trascrizione è soggetto a restrizioni del suo autore. Crea un account gratuito, accetta le condizioni nella pagina del modello e incolla qui un token di lettura. L'approvazione è automatica.",
    tokenLink: "huggingface.co/settings/tokens",
    tokenPresent: "Token salvato", tokenMissing: "Nessun token salvato",
    tokenSave: "Salva", tokenClear: "Rimuovi"
  },
  pt: {
    modelsTab: "Modelos", title: "Modelos locais",
    intro: "O motor local funciona neste computador. Estes ficheiros descarregam-se uma vez e ficam no disco.",
    cacheLocation: "Localização", freeSpace: "Espaço livre", freeSpaceUnknown: "não reportado pelo sistema",
    allReady: "Está tudo o que é preciso para transcrever neste computador.",
    missingRequired: "Faltam ficheiros necessários para transcrever neste computador.",
    pendingDownload: "por descarregar",
    required: "Obrigatório", optional: "Opcional",
    statusReady: "Pronto", statusIncomplete: "Incompleto", statusMissing: "Não descarregado",
    download: "Descarregar", downloading: "A descarregar", cancel: "Cancelar",
    repair: "Reparar", remove: "Remover",
    removeWarning: "Este é obrigatório para transcrever neste computador.",
    confirmRemove: "Remover este modelo?", confirmRepair: "Limpar os restos deste modelo?",
    nothingToRepair: "Não há nada para limpar; volte a executar a descarga.",
    keepOriginal: "Nada é eliminado até confirmares.",
    purposeTranscription: "Transcrição", purposeAlignment: "Tempo por palavra", purposeTranslation: "Tradução",
    tokenTitle: "Acesso ao Hugging Face",
    tokenExplain: "O modelo de transcrição é restrito pelo autor. Cria uma conta gratuita, aceita as condições na página do modelo e cola aqui um token de leitura. A aprovação é automática.",
    tokenLink: "huggingface.co/settings/tokens",
    tokenPresent: "Token guardado", tokenMissing: "Sem token guardado",
    tokenSave: "Guardar", tokenClear: "Remover"
  },
  ja: {
    modelsTab: "モデル", title: "ローカルモデル",
    intro: "ローカルエンジンはこの端末で動作します。これらのファイルは一度ダウンロードすればディスクに残ります。",
    cacheLocation: "保存先", freeSpace: "空き容量", freeSpaceUnknown: "システムから取得できません",
    allReady: "この端末で文字起こしするための準備が整っています。",
    missingRequired: "この端末で文字起こしするために必要なファイルが不足しています。",
    pendingDownload: "が未取得",
    required: "必須", optional: "任意",
    statusReady: "準備完了", statusIncomplete: "未完了", statusMissing: "未取得",
    download: "ダウンロード", downloading: "ダウンロード中", cancel: "キャンセル",
    repair: "修復", remove: "削除",
    removeWarning: "これはこの端末での文字起こしに必須です。",
    confirmRemove: "このモデルを削除しますか？", confirmRepair: "このモデルの残りを整理しますか？",
    nothingToRepair: "整理するものはありません。ダウンロードをやり直してください。",
    keepOriginal: "確認するまで何も削除されません。",
    purposeTranscription: "文字起こし", purposeAlignment: "単語のタイミング", purposeTranslation: "翻訳",
    tokenTitle: "Hugging Face へのアクセス",
    tokenExplain: "文字起こしモデルは作者によって制限されています。無料アカウントを作成し、モデルのページで条件に同意して、読み取り用トークンをここに貼り付けてください。承認は自動です。",
    tokenLink: "huggingface.co/settings/tokens",
    tokenPresent: "トークンを保存済み", tokenMissing: "トークンは未保存",
    tokenSave: "保存", tokenClear: "削除"
  },
  ko: {
    modelsTab: "모델", title: "로컬 모델",
    intro: "로컬 엔진은 이 컴퓨터에서 실행됩니다. 이 파일들은 한 번만 내려받으면 디스크에 남습니다.",
    cacheLocation: "위치", freeSpace: "남은 공간", freeSpaceUnknown: "시스템에서 보고하지 않음",
    allReady: "이 컴퓨터에서 전사하는 데 필요한 것이 모두 준비되었습니다.",
    missingRequired: "이 컴퓨터에서 전사하는 데 필요한 파일이 없습니다.",
    pendingDownload: "남음",
    required: "필수", optional: "선택",
    statusReady: "준비됨", statusIncomplete: "불완전", statusMissing: "내려받지 않음",
    download: "내려받기", downloading: "내려받는 중", cancel: "취소",
    repair: "복구", remove: "삭제",
    removeWarning: "이 모델은 이 컴퓨터에서 전사하는 데 필수입니다.",
    confirmRemove: "이 모델을 삭제할까요?", confirmRepair: "이 모델의 잔여 파일을 정리할까요?",
    nothingToRepair: "정리할 것이 없습니다. 내려받기를 다시 실행하세요.",
    keepOriginal: "확인하기 전까지 아무것도 삭제되지 않습니다.",
    purposeTranscription: "전사", purposeAlignment: "단어 타이밍", purposeTranslation: "번역",
    tokenTitle: "Hugging Face 접근",
    tokenExplain: "전사 모델은 제작자가 접근을 제한했습니다. 무료 계정을 만들고 모델 페이지에서 약관에 동의한 뒤 읽기 토큰을 여기에 붙여넣으세요. 승인은 자동입니다.",
    tokenLink: "huggingface.co/settings/tokens",
    tokenPresent: "토큰 저장됨", tokenMissing: "저장된 토큰 없음",
    tokenSave: "저장", tokenClear: "삭제"
  },
  zh: {
    modelsTab: "模型", title: "本地模型",
    intro: "本地引擎在此电脑上运行。这些文件只需下载一次，之后会保留在磁盘中。",
    cacheLocation: "位置", freeSpace: "可用空间", freeSpaceUnknown: "系统未报告",
    allReady: "在此电脑上转写所需的一切已就绪。",
    missingRequired: "缺少在此电脑上转写所需的文件。",
    pendingDownload: "待下载",
    required: "必需", optional: "可选",
    statusReady: "就绪", statusIncomplete: "不完整", statusMissing: "未下载",
    download: "下载", downloading: "下载中", cancel: "取消",
    repair: "修复", remove: "删除",
    removeWarning: "此模型是在本机转写的必需项。",
    confirmRemove: "要删除此模型吗？", confirmRepair: "要清理此模型的残留吗？",
    nothingToRepair: "没有需要清理的内容；请重新执行下载。",
    keepOriginal: "在你确认之前不会删除任何内容。",
    purposeTranscription: "转写", purposeAlignment: "逐词时间", purposeTranslation: "翻译",
    tokenTitle: "Hugging Face 访问",
    tokenExplain: "转录模型由作者设置了访问限制。请注册免费账号，在模型页面接受其条款，然后把只读令牌粘贴到这里。审批是自动的。",
    tokenLink: "huggingface.co/settings/tokens",
    tokenPresent: "已保存令牌", tokenMissing: "未保存令牌",
    tokenSave: "保存", tokenClear: "移除"
  }
};
