import type { UiLanguage } from "./i18n.js";

export interface QueueUiCopy {
  title: string;
  file: string;
  files: string;
  addFiles: string;
  addCurrent: string;
  startQueue: string;
  resumeQueue: string;
  stopQueue: string;
  clearCompleted: string;
  pending: string;
  running: string;
  completed: string;
  failed: string;
  remove: string;
  retry: string;
  edit: string;
  editTitle: string;
  editHint: string;
  saveChanges: string;
  openFolder: string;
  multipleSelected: string;
}

export const QUEUE_UI_COPY: Record<UiLanguage, QueueUiCopy> = {
  en: {
    title: "Export queue", file: "file", files: "files", addFiles: "Add files", addCurrent: "Add to queue",
    startQueue: "Start queue", resumeQueue: "Resume queue", stopQueue: "Stop queue",
    clearCompleted: "Clear completed", pending: "Pending", running: "Processing", completed: "Completed",
    failed: "Failed", remove: "Remove", retry: "Retry", edit: "Edit settings",
    editTitle: "File settings", editHint: "These changes apply only to this queue item.",
    saveChanges: "Save and queue", openFolder: "Open folder",
    multipleSelected: "The selected files were added with the current settings."
  },
  es: {
    title: "Cola de exportación", file: "archivo", files: "archivos", addFiles: "Añadir archivos", addCurrent: "Añadir a la cola",
    startQueue: "Iniciar cola", resumeQueue: "Reanudar cola", stopQueue: "Detener cola",
    clearCompleted: "Quitar completados", pending: "Pendiente", running: "Procesando", completed: "Completado",
    failed: "Falló", remove: "Quitar", retry: "Reintentar", edit: "Editar configuración",
    editTitle: "Configuración del archivo", editHint: "Estos cambios se aplican únicamente a este elemento de la cola.",
    saveChanges: "Guardar y poner en cola", openFolder: "Abrir carpeta",
    multipleSelected: "Los archivos seleccionados se añadieron con la configuración actual."
  },
  de: {
    title: "Exportwarteschlange", file: "Datei", files: "Dateien", addFiles: "Dateien hinzufügen", addCurrent: "Zur Warteschlange",
    startQueue: "Warteschlange starten", resumeQueue: "Fortsetzen", stopQueue: "Warteschlange stoppen",
    clearCompleted: "Fertige entfernen", pending: "Ausstehend", running: "Verarbeitung", completed: "Fertig",
    failed: "Fehlgeschlagen", remove: "Entfernen", retry: "Erneut versuchen", edit: "Einstellungen bearbeiten",
    editTitle: "Dateieinstellungen", editHint: "Diese Änderungen gelten nur für diesen Warteschlangeneintrag.",
    saveChanges: "Speichern und einreihen", openFolder: "Ordner öffnen",
    multipleSelected: "Die ausgewählten Dateien wurden mit den aktuellen Einstellungen hinzugefügt."
  },
  fr: {
    title: "File d’exportation", file: "fichier", files: "fichiers", addFiles: "Ajouter des fichiers", addCurrent: "Ajouter à la file",
    startQueue: "Démarrer la file", resumeQueue: "Reprendre", stopQueue: "Arrêter la file",
    clearCompleted: "Retirer les terminés", pending: "En attente", running: "Traitement", completed: "Terminé",
    failed: "Échec", remove: "Retirer", retry: "Réessayer", edit: "Modifier les réglages",
    editTitle: "Réglages du fichier", editHint: "Ces changements s’appliquent uniquement à cet élément.",
    saveChanges: "Enregistrer et remettre en file", openFolder: "Ouvrir le dossier",
    multipleSelected: "Les fichiers sélectionnés ont été ajoutés avec les réglages actuels."
  },
  it: {
    title: "Coda di esportazione", file: "file", files: "file", addFiles: "Aggiungi file", addCurrent: "Aggiungi alla coda",
    startQueue: "Avvia coda", resumeQueue: "Riprendi coda", stopQueue: "Ferma coda",
    clearCompleted: "Rimuovi completati", pending: "In attesa", running: "Elaborazione", completed: "Completato",
    failed: "Errore", remove: "Rimuovi", retry: "Riprova", edit: "Modifica impostazioni",
    editTitle: "Impostazioni del file", editHint: "Le modifiche si applicano solo a questo elemento della coda.",
    saveChanges: "Salva e accoda", openFolder: "Apri cartella",
    multipleSelected: "I file selezionati sono stati aggiunti con le impostazioni attuali."
  },
  pt: {
    title: "Fila de exportação", file: "arquivo", files: "arquivos", addFiles: "Adicionar arquivos", addCurrent: "Adicionar à fila",
    startQueue: "Iniciar fila", resumeQueue: "Retomar fila", stopQueue: "Parar fila",
    clearCompleted: "Remover concluídos", pending: "Pendente", running: "Processando", completed: "Concluído",
    failed: "Falhou", remove: "Remover", retry: "Tentar novamente", edit: "Editar configuração",
    editTitle: "Configuração do arquivo", editHint: "As alterações valem somente para este item da fila.",
    saveChanges: "Salvar e colocar na fila", openFolder: "Abrir pasta",
    multipleSelected: "Os arquivos selecionados foram adicionados com as configurações atuais."
  },
  ja: {
    title: "書き出しキュー", file: "ファイル", files: "ファイル", addFiles: "ファイルを追加", addCurrent: "キューに追加",
    startQueue: "キューを開始", resumeQueue: "キューを再開", stopQueue: "キューを停止",
    clearCompleted: "完了項目を削除", pending: "待機中", running: "処理中", completed: "完了",
    failed: "失敗", remove: "削除", retry: "再試行", edit: "設定を編集",
    editTitle: "ファイル設定", editHint: "変更はこのキュー項目にのみ適用されます。",
    saveChanges: "保存してキューに追加", openFolder: "フォルダーを開く",
    multipleSelected: "選択したファイルを現在の設定で追加しました。"
  },
  ko: {
    title: "내보내기 대기열", file: "파일", files: "파일", addFiles: "파일 추가", addCurrent: "대기열에 추가",
    startQueue: "대기열 시작", resumeQueue: "대기열 재개", stopQueue: "대기열 중지",
    clearCompleted: "완료 항목 지우기", pending: "대기 중", running: "처리 중", completed: "완료",
    failed: "실패", remove: "제거", retry: "다시 시도", edit: "설정 편집",
    editTitle: "파일 설정", editHint: "변경 사항은 이 대기열 항목에만 적용됩니다.",
    saveChanges: "저장 후 대기열에 추가", openFolder: "폴더 열기",
    multipleSelected: "선택한 파일을 현재 설정으로 추가했습니다."
  },
  zh: {
    title: "导出队列", file: "个文件", files: "个文件", addFiles: "添加文件", addCurrent: "加入队列",
    startQueue: "开始队列", resumeQueue: "继续队列", stopQueue: "停止队列",
    clearCompleted: "清除已完成", pending: "等待中", running: "处理中", completed: "已完成",
    failed: "失败", remove: "移除", retry: "重试", edit: "编辑设置",
    editTitle: "文件设置", editHint: "更改仅适用于此队列项。",
    saveChanges: "保存并加入队列", openFolder: "打开文件夹",
    multipleSelected: "所选文件已使用当前设置加入队列。"
  }
};
