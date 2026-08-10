import type { UiLanguage } from "./i18n.js";

export interface StudioUiCopy {
  review: string;
  title: string;
  loading: string;
  close: string;
  searchPlaceholder: string;
  replacePlaceholder: string;
  replaceAll: string;
  undo: string;
  redo: string;
  recompose: string;
  recomposeConfirm: string;
  characters: string;
  lines: string;
  /** Separación mínima entre cues, en milisegundos. Ver D-029. */
  minGap: string;
  cues: string;
  issues: string;
  waveformUnavailable: string;
  split: string;
  mergePrevious: string;
  replay: string;
  saveCopy: string;
  saving: string;
  saved: string;
  shiftMs: string;
  applyShift: string;
  noMatches: string;
  manualEdits: string;
  playerHint: string;
  timeline: string;
  playingFeedback: string;
  pausedFeedback: string;
  playPause: string;
  mute: string;
  unmute: string;
  fullscreen: string;
  magneticSnap: string;
  editorHelp: string;
  editorHelpTitle: string;
  editorHelpBody: string;
  zoomLevel: string;
  save: string;
  saveSrt: string;
  saveText: string;
  saveBoth: string;
  saveVtt: string;
  saveJson: string;
  saveAll: string;
  conform: string;
  conformTitle: string;
  conformExplanation: string;
  conformPickFile: string;
  conformChangeFile: string;
  conformTrack: string;
  conformRun: string;
  conformRunning: string;
  conformCancel: string;
  conformStages: Record<"extrayendo-anterior" | "extrayendo-nuevo" | "comparando" | "trasladando", string>;
  conformResultTitle: string;
  /** Lleva `{percent}`. */
  conformCoverage: string;
  /** Lleva `{count}`. */
  conformMoved: string;
  /** Lleva `{count}`. */
  conformRegions: string;
  conformNoOrphans: string;
  /** Lleva `{count}`. */
  conformOrphansHeading: string;
  conformOrphanReasons: Record<"material-eliminado" | "cue-partido-por-un-corte", string>;
  conformDismiss: string;
}

const en: StudioUiCopy = {
  review: "Review", title: "Subtitle studio", loading: "Preparing synchronized review…", close: "Close studio",
  searchPlaceholder: "Find in subtitles", replacePlaceholder: "Replace with", replaceAll: "Replace all",
  undo: "Undo", redo: "Redo", recompose: "Recompose", recomposeConfirm: "Recomposing will replace manual edits. Continue?",
  characters: "Characters/line", lines: "Lines", minGap: "Gap (ms)", cues: "cues", issues: "review points",
  waveformUnavailable: "The waveform could not be generated; editing remains available.", split: "Split", mergePrevious: "Merge with previous",
  replay: "Play or pause this cue", saveCopy: "Save edited SRT", saving: "Saving…", saved: "Edited copy saved",
  shiftMs: "Shift all (ms)", applyShift: "Apply", noMatches: "No matches found.", manualEdits: "manual edits",
  playerHint: "Click or drag the waveform, or select a cue, to seek. Space plays or pauses.",
  timeline: "Subtitle timeline", playingFeedback: "Playing", pausedFeedback: "Paused",
  playPause: "Play or pause", mute: "Mute", unmute: "Restore sound", fullscreen: "Full screen",
  magneticSnap: "Magnetic snap", editorHelp: "Editor help", editorHelpTitle: "How to edit timing",
  editorHelpBody: "Use the thin bar below the video to seek. On the subtitle timeline, turn the wheel to zoom, drag a cue to move it, and drag either edge to change its duration. Hold Shift while scrolling to move horizontally. Magnetic snap joins nearby edges without overlapping them.",
  zoomLevel: "Zoom", save: "Save", saveSrt: "SRT with timing", saveText: "Text only", saveBoth: "SRT + text",
  saveVtt: "WebVTT", saveJson: "JSON with timing", saveAll: "All formats",
  conform: "Conform to a new cut", conformTitle: "Move these subtitles to another version of the cut",
  conformExplanation: "Compares the audio of both versions, finds what survived and moves each subtitle to its new position. Nothing you have edited is retranscribed.",
  conformPickFile: "Choose the new cut", conformChangeFile: "Choose a different file", conformTrack: "Audio track",
  conformRun: "Compare and move", conformRunning: "Comparing…", conformCancel: "Cancel",
  conformStages: {
    "extrayendo-anterior": "Reading the audio of the current cut",
    "extrayendo-nuevo": "Reading the audio of the new cut",
    comparando: "Finding what survived",
    trasladando: "Moving the subtitles"
  },
  conformResultTitle: "Conformed to the new cut",
  conformCoverage: "{percent}% of the new cut recognised", conformMoved: "{count} subtitles moved",
  conformRegions: "{count} regions kept",
  conformNoOrphans: "Every subtitle found its place in the new cut.",
  conformOrphansHeading: "{count} subtitles need your eyes. They were not placed, because guessing would put them over the wrong shot.",
  conformOrphanReasons: {
    "material-eliminado": "the material is no longer in the cut",
    "cue-partido-por-un-corte": "a cut runs through the middle of it"
  },
  conformDismiss: "Dismiss this summary"
};

export const STUDIO_UI_COPY: Record<UiLanguage, StudioUiCopy> = {
  en,
  es: {
    review: "Revisar", title: "Estudio de subtítulos", loading: "Preparando la revisión sincronizada…", close: "Cerrar estudio",
    searchPlaceholder: "Buscar en subtítulos", replacePlaceholder: "Reemplazar con", replaceAll: "Reemplazar todo",
    undo: "Deshacer", redo: "Rehacer", recompose: "Recomponer", recomposeConfirm: "Recomponer reemplazará las ediciones manuales. ¿Continuar?",
    characters: "Caracteres/línea", lines: "Líneas", minGap: "Separación (ms)", cues: "subtítulos", issues: "puntos para revisar",
    waveformUnavailable: "No se pudo generar la forma de onda; la edición sigue disponible.", split: "Dividir", mergePrevious: "Unir con anterior",
    replay: "Reproducir o pausar este subtítulo", saveCopy: "Guardar SRT editado", saving: "Guardando…", saved: "Copia editada guardada",
    shiftMs: "Desplazar todo (ms)", applyShift: "Aplicar", noMatches: "No se encontraron coincidencias.", manualEdits: "ediciones manuales",
    playerHint: "Haz clic o arrastra la forma de onda, o selecciona un subtítulo, para navegar. Espacio reproduce o pausa.",
    timeline: "Línea de tiempo de subtítulos", playingFeedback: "Reproduciendo", pausedFeedback: "Pausado",
    playPause: "Reproducir o pausar", mute: "Silenciar", unmute: "Restaurar sonido", fullscreen: "Pantalla completa",
    magneticSnap: "Imán", editorHelp: "Ayuda del editor", editorHelpTitle: "Cómo editar el timing",
    editorHelpBody: "Usa la barra fina bajo el video para navegar. En la línea de subtítulos, gira la rueda para hacer zoom, arrastra un bloque para moverlo y arrastra cualquiera de sus bordes para cambiar su duración. Mantén Shift al desplazar para moverte horizontalmente. El imán une bordes cercanos sin solaparlos.",
    zoomLevel: "Zoom", save: "Guardar", saveSrt: "SRT con tiempos", saveText: "Solo texto", saveBoth: "SRT + texto",
    saveVtt: "WebVTT", saveJson: "JSON con tiempos", saveAll: "Todos los formatos",
    conform: "Reconformar a otro corte", conformTitle: "Llevar estos subtítulos a otra versión del corte",
    conformExplanation: "Compara el audio de las dos versiones, localiza lo que sobrevivió y mueve cada subtítulo a su nueva posición. Nada de lo que hayas editado se vuelve a transcribir.",
    conformPickFile: "Elegir el corte nuevo", conformChangeFile: "Elegir otro archivo", conformTrack: "Pista de audio",
    conformRun: "Comparar y trasladar", conformRunning: "Comparando…", conformCancel: "Cancelar",
    conformStages: {
      "extrayendo-anterior": "Leyendo el audio del corte actual",
      "extrayendo-nuevo": "Leyendo el audio del corte nuevo",
      comparando: "Localizando lo que sobrevivió",
      trasladando: "Trasladando los subtítulos"
    },
    conformResultTitle: "Reconformado al corte nuevo",
    conformCoverage: "{percent} % del corte nuevo reconocido", conformMoved: "{count} subtítulos trasladados",
    conformRegions: "{count} regiones conservadas",
    conformNoOrphans: "Todos los subtítulos encontraron su sitio en el corte nuevo.",
    conformOrphansHeading: "{count} subtítulos necesitan tu criterio. No se colocaron porque adivinar los pondría sobre el plano equivocado.",
    conformOrphanReasons: {
      "material-eliminado": "el material ya no está en el corte",
      "cue-partido-por-un-corte": "un corte lo parte por la mitad"
    },
    conformDismiss: "Descartar este resumen"
  },
  de: {
    ...en, review: "Prüfen", title: "Untertitelstudio", loading: "Synchronisierte Prüfung wird vorbereitet…", close: "Studio schließen",
    searchPlaceholder: "Untertitel durchsuchen", replacePlaceholder: "Ersetzen durch", replaceAll: "Alle ersetzen",
    undo: "Rückgängig", redo: "Wiederholen", recompose: "Neu umbrechen", recomposeConfirm: "Der neue Umbruch ersetzt manuelle Änderungen. Fortfahren?",
    characters: "Zeichen/Zeile", lines: "Zeilen", minGap: "Abstand (ms)", cues: "Untertitel", issues: "Prüfpunkte", split: "Teilen",
    mergePrevious: "Mit vorherigem verbinden", replay: "Diesen Untertitel abspielen oder pausieren", saveCopy: "Bearbeitete SRT speichern",
    saving: "Speichern…", saved: "Bearbeitete Kopie gespeichert", shiftMs: "Alles verschieben (ms)", applyShift: "Anwenden",
    playingFeedback: "Wiedergabe", pausedFeedback: "Pausiert"
  },
  fr: {
    ...en, review: "Réviser", title: "Studio de sous-titres", loading: "Préparation de la révision synchronisée…", close: "Fermer le studio",
    searchPlaceholder: "Rechercher dans les sous-titres", replacePlaceholder: "Remplacer par", replaceAll: "Tout remplacer",
    undo: "Annuler", redo: "Rétablir", recompose: "Recomposer", recomposeConfirm: "La recomposition remplacera les modifications manuelles. Continuer ?",
    characters: "Caractères/ligne", lines: "Lignes", minGap: "Écart (ms)", cues: "sous-titres", issues: "points à vérifier", split: "Diviser",
    mergePrevious: "Fusionner avec le précédent", replay: "Lire ou mettre en pause ce sous-titre", saveCopy: "Enregistrer le SRT modifié",
    saving: "Enregistrement…", saved: "Copie modifiée enregistrée", shiftMs: "Tout décaler (ms)", applyShift: "Appliquer",
    playingFeedback: "Lecture", pausedFeedback: "En pause"
  },
  it: {
    ...en, review: "Rivedi", title: "Studio sottotitoli", loading: "Preparazione della revisione sincronizzata…", close: "Chiudi studio",
    searchPlaceholder: "Cerca nei sottotitoli", replacePlaceholder: "Sostituisci con", replaceAll: "Sostituisci tutto",
    undo: "Annulla", redo: "Ripristina", recompose: "Ricomponi", recomposeConfirm: "La ricomposizione sostituirà le modifiche manuali. Continuare?",
    characters: "Caratteri/riga", lines: "Righe", minGap: "Distacco (ms)", cues: "sottotitoli", issues: "punti da rivedere", split: "Dividi",
    mergePrevious: "Unisci al precedente", replay: "Riproduci o metti in pausa questo sottotitolo", saveCopy: "Salva SRT modificato",
    saving: "Salvataggio…", saved: "Copia modificata salvata", shiftMs: "Sposta tutto (ms)", applyShift: "Applica",
    playingFeedback: "Riproduzione", pausedFeedback: "In pausa"
  },
  pt: {
    ...en, review: "Revisar", title: "Estúdio de legendas", loading: "Preparando a revisão sincronizada…", close: "Fechar estúdio",
    searchPlaceholder: "Buscar nas legendas", replacePlaceholder: "Substituir por", replaceAll: "Substituir tudo",
    undo: "Desfazer", redo: "Refazer", recompose: "Recompor", recomposeConfirm: "A recomposição substituirá as edições manuais. Continuar?",
    characters: "Caracteres/linha", lines: "Linhas", minGap: "Intervalo (ms)", cues: "legendas", issues: "pontos para revisar", split: "Dividir",
    mergePrevious: "Unir à anterior", replay: "Reproduzir ou pausar esta legenda", saveCopy: "Salvar SRT editado",
    saving: "Salvando…", saved: "Cópia editada salva", shiftMs: "Deslocar tudo (ms)", applyShift: "Aplicar",
    playingFeedback: "Reproduzindo", pausedFeedback: "Pausado"
  },
  ja: {
    ...en, review: "確認", title: "字幕スタジオ", loading: "同期レビューを準備中…", close: "スタジオを閉じる",
    searchPlaceholder: "字幕を検索", replacePlaceholder: "置換後", replaceAll: "すべて置換",
    undo: "元に戻す", redo: "やり直す", recompose: "再構成", recomposeConfirm: "再構成すると手動編集が置き換わります。続行しますか？",
    characters: "文字/行", lines: "行", minGap: "間隔 (ms)", cues: "字幕", issues: "確認項目", split: "分割",
    mergePrevious: "前と結合", replay: "この字幕を再生または一時停止", saveCopy: "編集済みSRTを保存",
    saving: "保存中…", saved: "編集済みコピーを保存しました", shiftMs: "全体移動 (ms)", applyShift: "適用",
    playingFeedback: "再生", pausedFeedback: "一時停止"
  },
  ko: {
    ...en, review: "검토", title: "자막 스튜디오", loading: "동기화 검토 준비 중…", close: "스튜디오 닫기",
    searchPlaceholder: "자막 검색", replacePlaceholder: "바꿀 내용", replaceAll: "모두 바꾸기",
    undo: "실행 취소", redo: "다시 실행", recompose: "재구성", recomposeConfirm: "재구성하면 수동 편집이 대체됩니다. 계속할까요?",
    characters: "글자/줄", lines: "줄", minGap: "간격 (ms)", cues: "자막", issues: "검토 항목", split: "나누기",
    mergePrevious: "이전 자막과 합치기", replay: "이 자막 재생 또는 일시정지", saveCopy: "편집한 SRT 저장",
    saving: "저장 중…", saved: "편집본을 저장했습니다", shiftMs: "전체 이동 (ms)", applyShift: "적용",
    playingFeedback: "재생 중", pausedFeedback: "일시정지"
  },
  zh: {
    ...en, review: "审校", title: "字幕工作室", loading: "正在准备同步审校…", close: "关闭工作室",
    searchPlaceholder: "搜索字幕", replacePlaceholder: "替换为", replaceAll: "全部替换",
    undo: "撤销", redo: "重做", recompose: "重新排版", recomposeConfirm: "重新排版会替换手动编辑。是否继续？",
    characters: "字符/行", lines: "行", minGap: "间隔 (ms)", cues: "条字幕", issues: "个检查点", split: "拆分",
    mergePrevious: "与上一条合并", replay: "播放或暂停此字幕", saveCopy: "保存编辑后的SRT",
    saving: "正在保存…", saved: "已保存编辑副本", shiftMs: "整体偏移 (ms)", applyShift: "应用",
    playingFeedback: "正在播放", pausedFeedback: "已暂停"
  }
};
