import type { UiLanguage } from "./i18n.js";

export interface ExportUiCopy {
  exportTab: string;
  title: string;
  description: string;
  generalSelections: string;
  custom: string;
  deliverables: string;
  allDeliverables: string;
  allDeliverablesHint: string;
  destination: string;
  sincroFolder: string;
  sincroFolderHint: string;
  sourceFolder: string;
  sourceFolderHint: string;
  embedSubtitles: string;
  embedHint: string;
  originalSafe: string;
  linkFallback: string;
  embeddedReady: string;
  embeddedReadyHint: string;
  professionalFormats: string;
  professionalHint: string;
  ttmlOption: string;
  ittOption: string;
  stlOption: string;
  assOption: string;
  needsFrameRate: string;
  needsStlFrameRate: string;
}

export const EXPORT_UI_COPY: Record<UiLanguage, ExportUiCopy> = {
  en: {
    exportTab: "Export", title: "Final files", description: "Choose where finished files go without adding controls to the main screen.",
    generalSelections: "Quick selections", custom: "Custom", deliverables: "Deliverables",
    allDeliverables: "Everything", allDeliverablesHint: "SRT, TXT and a subtitled video copy",
    destination: "Destination", sincroFolder: "Sincro Studio folder", sincroFolderHint: "Creates a tidy folder in Documents.",
    sourceFolder: "Next to source media", sourceFolderHint: "Uses the video's exact name for SRT and TXT files.",
    embedSubtitles: "Add selectable subtitles to a video copy", embedHint: "Creates a new video with soft subtitle tracks. Video and audio are copied without recompression.",
    originalSafe: "The original is never changed or overwritten.", linkFallback: "Links are exported to the Sincro Studio folder because they have no local source folder.",
    embeddedReady: "Video copy with subtitles ready", embeddedReadyHint: "Selectable subtitle tracks were added without recompressing video or audio.",
    professionalFormats: "Professional formats",
    professionalHint: "Written from the SRT, so keep SRT selected. Each one goes to a different destination.",
    ttmlOption: "TTML 1.0", ittOption: "iTT (Apple)",
    stlOption: "EBU-STL", assOption: "ASS/SSA",
    needsFrameRate: "Needs the material's frame rate", needsStlFrameRate: "Only 25 or 30 fps"
  },
  es: {
    exportTab: "Exportación", title: "Archivos finales", description: "Elige dónde guardar el resultado sin añadir controles a la pantalla principal.",
    generalSelections: "Selecciones generales", custom: "Personalizado", deliverables: "Entregables",
    allDeliverables: "Todo", allDeliverablesHint: "SRT, TXT y una copia del video con subtítulos",
    destination: "Destino", sincroFolder: "Carpeta de Sincro Studio", sincroFolderHint: "Crea una carpeta ordenada dentro de Documentos.",
    sourceFolder: "Junto al medio original", sourceFolderHint: "Usa el nombre exacto del video para los archivos SRT y TXT.",
    embedSubtitles: "Añadir subtítulos seleccionables a una copia del video", embedHint: "Crea un video nuevo con pistas de subtítulos blandos. El video y el audio se copian sin recomprimir.",
    originalSafe: "El original nunca se modifica ni se sobrescribe.", linkFallback: "Los enlaces se exportan a la carpeta de Sincro Studio porque no tienen una carpeta local de origen.",
    embeddedReady: "Copia del video con subtítulos lista", embeddedReadyHint: "Se añadieron pistas seleccionables sin recomprimir el video ni el audio.",
    professionalFormats: "Formatos profesionales",
    professionalHint: "Se escriben a partir del SRT, así que mantenlo marcado. Cada uno va a un destino distinto.",
    ttmlOption: "TTML 1.0", ittOption: "iTT (Apple)",
    stlOption: "EBU-STL", assOption: "ASS/SSA",
    needsFrameRate: "Necesita la cadencia del material", needsStlFrameRate: "Sólo 25 o 30 fps"
  },
  de: {
    exportTab: "Export", title: "Fertige Dateien", description: "Lege den Speicherort fest, ohne den Hauptbildschirm zu überladen.",
    generalSelections: "Schnellauswahl", custom: "Benutzerdefiniert", deliverables: "Ausgabedateien",
    allDeliverables: "Alles", allDeliverablesHint: "SRT, TXT und eine Videokopie mit Untertiteln",
    destination: "Ziel", sincroFolder: "Sincro-Studio-Ordner", sincroFolderHint: "Erstellt einen übersichtlichen Ordner in Dokumente.",
    sourceFolder: "Neben dem Quellmedium", sourceFolderHint: "SRT und TXT erhalten exakt den Videonamen.",
    embedSubtitles: "Wählbare Untertitel in eine Videokopie einfügen", embedHint: "Erstellt ein neues Video mit weichen Untertitelspuren. Video und Audio werden ohne Neukomprimierung kopiert.",
    originalSafe: "Das Original wird nie verändert oder überschrieben.", linkFallback: "Links werden in den Sincro-Studio-Ordner exportiert.",
    embeddedReady: "Videokopie mit Untertiteln bereit", embeddedReadyHint: "Wählbare Spuren wurden ohne Neukomprimierung hinzugefügt.",
    professionalFormats: "Professionelle Formate",
    professionalHint: "Werden aus der SRT erzeugt, also SRT ausgewählt lassen. Jedes geht an ein anderes Ziel.",
    ttmlOption: "TTML 1.0", ittOption: "iTT (Apple)",
    stlOption: "EBU-STL", assOption: "ASS/SSA",
    needsFrameRate: "Benötigt die Bildrate des Materials", needsStlFrameRate: "Nur 25 oder 30 fps"
  },
  fr: {
    exportTab: "Export", title: "Fichiers finaux", description: "Choisissez la destination sans surcharger l’écran principal.",
    generalSelections: "Sélections rapides", custom: "Personnalisé", deliverables: "Livrables",
    allDeliverables: "Tout", allDeliverablesHint: "SRT, TXT et une copie vidéo sous-titrée",
    destination: "Destination", sincroFolder: "Dossier Sincro Studio", sincroFolderHint: "Crée un dossier ordonné dans Documents.",
    sourceFolder: "À côté du média source", sourceFolderHint: "Les fichiers SRT et TXT reprennent exactement le nom de la vidéo.",
    embedSubtitles: "Ajouter des sous-titres sélectionnables à une copie vidéo", embedHint: "Crée une nouvelle vidéo avec des pistes souples. La vidéo et l’audio sont copiés sans recompression.",
    originalSafe: "L’original n’est jamais modifié ni remplacé.", linkFallback: "Les liens sont exportés dans le dossier Sincro Studio.",
    embeddedReady: "Copie vidéo sous-titrée prête", embeddedReadyHint: "Les pistes ont été ajoutées sans recomprimer la vidéo ni l’audio.",
    professionalFormats: "Formats professionnels",
    professionalHint: "Générés à partir du SRT : garde le SRT coché. Chacun va vers une destination différente.",
    ttmlOption: "TTML 1.0", ittOption: "iTT (Apple)",
    stlOption: "EBU-STL", assOption: "ASS/SSA",
    needsFrameRate: "Nécessite la cadence du matériel", needsStlFrameRate: "25 ou 30 ips uniquement"
  },
  it: {
    exportTab: "Esportazione", title: "File finali", description: "Scegli la destinazione senza affollare la schermata principale.",
    generalSelections: "Selezioni rapide", custom: "Personalizzato", deliverables: "File da esportare",
    allDeliverables: "Tutto", allDeliverablesHint: "SRT, TXT e una copia video con sottotitoli",
    destination: "Destinazione", sincroFolder: "Cartella Sincro Studio", sincroFolderHint: "Crea una cartella ordinata in Documenti.",
    sourceFolder: "Accanto al file originale", sourceFolderHint: "I file SRT e TXT usano esattamente il nome del video.",
    embedSubtitles: "Aggiungi sottotitoli selezionabili a una copia del video", embedHint: "Crea un nuovo video con tracce soft. Video e audio vengono copiati senza ricompressione.",
    originalSafe: "L’originale non viene mai modificato o sovrascritto.", linkFallback: "I link vengono esportati nella cartella Sincro Studio.",
    embeddedReady: "Copia video con sottotitoli pronta", embeddedReadyHint: "Le tracce sono state aggiunte senza ricomprimere video o audio.",
    professionalFormats: "Formati professionali",
    professionalHint: "Si scrivono a partire dall'SRT, quindi tienilo selezionato. Ognuno va a una destinazione diversa.",
    ttmlOption: "TTML 1.0", ittOption: "iTT (Apple)",
    stlOption: "EBU-STL", assOption: "ASS/SSA",
    needsFrameRate: "Richiede la cadenza del materiale", needsStlFrameRate: "Solo 25 o 30 fps"
  },
  pt: {
    exportTab: "Exportação", title: "Arquivos finais", description: "Escolha o destino sem sobrecarregar a tela principal.",
    generalSelections: "Seleções rápidas", custom: "Personalizado", deliverables: "Entregáveis",
    allDeliverables: "Tudo", allDeliverablesHint: "SRT, TXT e uma cópia do vídeo com legendas",
    destination: "Destino", sincroFolder: "Pasta do Sincro Studio", sincroFolderHint: "Cria uma pasta organizada em Documentos.",
    sourceFolder: "Ao lado da mídia original", sourceFolderHint: "Os arquivos SRT e TXT usam exatamente o nome do vídeo.",
    embedSubtitles: "Adicionar legendas selecionáveis a uma cópia do vídeo", embedHint: "Cria um novo vídeo com faixas de legenda. Vídeo e áudio são copiados sem recompressão.",
    originalSafe: "O original nunca é alterado ou sobrescrito.", linkFallback: "Links são exportados para a pasta do Sincro Studio.",
    embeddedReady: "Cópia do vídeo com legendas pronta", embeddedReadyHint: "As faixas foram adicionadas sem recomprimir vídeo ou áudio.",
    professionalFormats: "Formatos profissionais",
    professionalHint: "São escritos a partir do SRT, por isso mantém o SRT marcado. Cada um vai para um destino diferente.",
    ttmlOption: "TTML 1.0", ittOption: "iTT (Apple)",
    stlOption: "EBU-STL", assOption: "ASS/SSA",
    needsFrameRate: "Precisa da cadência do material", needsStlFrameRate: "Apenas 25 ou 30 fps"
  },
  ja: {
    exportTab: "書き出し", title: "最終ファイル", description: "メイン画面を複雑にせず保存先を選べます。",
    generalSelections: "クイック選択", custom: "カスタム", deliverables: "出力ファイル",
    allDeliverables: "すべて", allDeliverablesHint: "SRT、TXT、字幕付き動画コピー",
    destination: "保存先", sincroFolder: "Sincro Studioフォルダー", sincroFolderHint: "ドキュメント内に整理されたフォルダーを作成します。",
    sourceFolder: "元メディアと同じ場所", sourceFolderHint: "SRTとTXTに動画と同じ名前を使います。",
    embedSubtitles: "選択可能な字幕を動画コピーに追加", embedHint: "ソフト字幕トラック付きの新しい動画を作成します。映像と音声は再圧縮しません。",
    originalSafe: "元ファイルは変更も上書きもされません。", linkFallback: "リンクはSincro Studioフォルダーに書き出されます。",
    embeddedReady: "字幕付き動画コピーの準備完了", embeddedReadyHint: "映像と音声を再圧縮せず字幕トラックを追加しました。",
    professionalFormats: "プロ向けフォーマット",
    professionalHint: "SRT から生成されるため、SRT は選択したままにしてください。それぞれ納品先が異なります。",
    ttmlOption: "TTML 1.0", ittOption: "iTT (Apple)",
    stlOption: "EBU-STL", assOption: "ASS/SSA",
    needsFrameRate: "素材のフレームレートが必要です", needsStlFrameRate: "25 または 30 fps のみ"
  },
  ko: {
    exportTab: "내보내기", title: "최종 파일", description: "메인 화면을 복잡하게 만들지 않고 저장 위치를 정합니다.",
    generalSelections: "빠른 선택", custom: "사용자 지정", deliverables: "결과물",
    allDeliverables: "모두", allDeliverablesHint: "SRT, TXT 및 자막 영상 사본",
    destination: "대상", sincroFolder: "Sincro Studio 폴더", sincroFolderHint: "문서에 정리된 폴더를 만듭니다.",
    sourceFolder: "원본 미디어 옆", sourceFolderHint: "SRT와 TXT가 영상과 정확히 같은 이름을 사용합니다.",
    embedSubtitles: "선택 가능한 자막을 영상 사본에 추가", embedHint: "소프트 자막 트랙이 있는 새 영상을 만듭니다. 영상과 오디오는 재압축하지 않습니다.",
    originalSafe: "원본은 변경하거나 덮어쓰지 않습니다.", linkFallback: "링크는 Sincro Studio 폴더로 내보냅니다.",
    embeddedReady: "자막이 있는 영상 사본 준비 완료", embeddedReadyHint: "영상과 오디오를 재압축하지 않고 자막 트랙을 추가했습니다.",
    professionalFormats: "전문 포맷",
    professionalHint: "SRT에서 생성되므로 SRT를 선택한 상태로 두세요. 각각 납품처가 다릅니다.",
    ttmlOption: "TTML 1.0", ittOption: "iTT (Apple)",
    stlOption: "EBU-STL", assOption: "ASS/SSA",
    needsFrameRate: "소재의 프레임 레이트가 필요합니다", needsStlFrameRate: "25 또는 30 fps만 가능"
  },
  zh: {
    exportTab: "导出", title: "最终文件", description: "在不增加主界面负担的情况下选择保存位置。",
    generalSelections: "快速选择", custom: "自定义", deliverables: "交付文件",
    allDeliverables: "全部", allDeliverablesHint: "SRT、TXT 和带字幕的视频副本",
    destination: "目标位置", sincroFolder: "Sincro Studio 文件夹", sincroFolderHint: "在“文档”中创建整洁的文件夹。",
    sourceFolder: "原媒体旁边", sourceFolderHint: "SRT 和 TXT 使用与视频完全相同的名称。",
    embedSubtitles: "将可选字幕加入视频副本", embedHint: "创建带软字幕轨的新视频。视频和音频不会重新压缩。",
    originalSafe: "原文件永远不会被修改或覆盖。", linkFallback: "链接内容会导出到 Sincro Studio 文件夹。",
    embeddedReady: "带字幕的视频副本已就绪", embeddedReadyHint: "字幕轨已加入，视频和音频未重新压缩。",
    professionalFormats: "专业格式",
    professionalHint: "由 SRT 生成，请保持勾选 SRT。每种格式对应不同的交付方。",
    ttmlOption: "TTML 1.0", ittOption: "iTT (Apple)",
    stlOption: "EBU-STL", assOption: "ASS/SSA",
    needsFrameRate: "需要素材的帧率", needsStlFrameRate: "仅支持 25 或 30 fps"
  }
};
