import type { DesktopStage } from "../../desktop/src/contracts.js";
import type { CountedText } from "./plural.js";

export type UiLanguage = "en" | "es" | "de" | "fr" | "it" | "pt" | "ja" | "ko" | "zh";

export const UI_LANGUAGE_OPTIONS: Array<{ value: UiLanguage; label: string }> = [
  { value: "en", label: "English" },
  { value: "es", label: "Español" },
  { value: "de", label: "Deutsch" },
  { value: "fr", label: "Français" },
  { value: "it", label: "Italiano" },
  { value: "pt", label: "Português" },
  { value: "ja", label: "日本語" },
  { value: "ko", label: "한국어" },
  { value: "zh", label: "中文" }
];

export const LANGUAGE_FIELD_LABEL: Record<UiLanguage, string> = {
  en: "Language",
  es: "Lenguaje / Language",
  de: "Sprache / Language",
  fr: "Langue / Language",
  it: "Lingua / Language",
  pt: "Idioma / Language",
  ja: "言語 / Language",
  ko: "언어 / Language",
  zh: "语言 / Language"
};

export interface UiCopy {
  settings: string;
  localEngineReady: string;
  localEngineUnavailable: string;
  localPhase: string;
  newProject: string;
  progressAria: string;
  file: string;
  selected: string;
  pending: string;
  preparation: string;
  configured: string;
  processing: string;
  inProgress: string;
  completed: string;
  result: string;
  srtReadyShort: string;
  privateByDesign: string;
  audioStaysLocal: string;
  createSubtitlesEyebrow: string;
  heroTitle: string;
  heroIntro: string;
  changeFile: string;
  analyzingFile: string;
  chooseMedia: string;
  supportedFormats: string;
  chooseFile: string;
  noRecompress: string;
  selectedFile: string;
  audioTrack: string;
  track: string;
  unlabeled: string;
  /** Acompaña a un número: las dos formas, elegidas con `counted`. */
  channels: CountedText;
  transcriptionEngine: string;
  thisComputer: string;
  privateNoCost: string;
  active: string;
  cloudProcessing: string;
  comingSoon: string;
  srtSettings: string;
  audioLanguage: string;
  changeInSettings: string;
  sample: string;
  quickTest: string;
  validatedCut: string;
  charactersPerLine: string;
  exactCharactersAria: string;
  maxLinesPerCue: string;
  line: string;
  lines: string;
  minGapBetweenCues: string;
  exactMinGapAria: string;
  minGapHelp: string;
  millisecondsShort: string;
  minGapModeLabel: string;
  minGapModeAutomatic: string;
  minGapModeProjectFrameRate: string;
  minGapModeManual: string;
  projectFrameRateLabel: string;
  exactProjectFrameRateAria: string;
  framesPerSecondShort: string;
  /** Frases con marcadores `{ms}` y `{fps}`: cada idioma decide su propio orden de palabras. */
  minGapFromMedia: string;
  minGapFromProject: string;
  frameRateUnknownWarning: string;
  longWordHelp: string;
  realPreview: string;
  cue: string;
  /** Acompaña a un número: las dos formas, elegidas con `counted`. */
  charactersInCue: CountedText;
  perLine: string;
  upTo: string;
  localRoute: string;
  createSubtitlesButton: string;
  webPreviewHint: string;
  processingLocally: string;
  elapsed: string;
  cancel: string;
  processCompleted: string;
  srtReadySentence: string;
  openFolder: string;
  totalTime: string;
  subtitles: string;
  words: string;
  peakVram: string;
  outsideSpeech: string;
  cost: string;
  /** Acompaña a un número: las dos formas, elegidas con `counted`. */
  reviewPoints: CountedText;
  reviewHint: string;
  stepFailed: string;
  back: string;
  preferences: string;
  closeSettings: string;
  interfaceLanguageHint: string;
  audioLanguageHint: string;
  localProcessing: string;
  glossaryTitle: string;
  glossaryHint: string;
  glossaryPlaceholder: string;
  glossaryCount: string;
  glossaryProblems: string;
  glossaryPreviewLabel: string;
  localPreferenceHint: string;
  saveSettings: string;
  startingLocalJob: string;
  previewText: string;
}

const en: UiCopy = {
  settings: "Settings", localEngineReady: "Local engine ready", localEngineUnavailable: "No compatible accelerator on this computer", localPhase: "Long-form · Resumable",
  newProject: "New project", progressAria: "Project progress", file: "File", selected: "Selected", pending: "Pending",
  preparation: "Preparation", configured: "Configured", processing: "Processing", inProgress: "In progress", completed: "Completed",
  result: "Result", srtReadyShort: "SRT ready", privateByDesign: "Private by design", audioStaysLocal: "Audio stays on this computer.",
  createSubtitlesEyebrow: "Create subtitles", heroTitle: "From video to an edit-ready SRT.", heroIntro: "Process complete recordings of one hour or more in resumable blocks.",
  changeFile: "Change file", analyzingFile: "Analyzing file…", chooseMedia: "Choose a video or audio file", supportedFormats: "MP4, MOV, MKV, WAV and other FFmpeg-compatible formats.",
  chooseFile: "Choose file", noRecompress: "The video is read only; it is never recompressed.", selectedFile: "Selected file", audioTrack: "Audio language",
  track: "Track", unlabeled: "Unlabeled", channels: { one: "channel", other: "channels" }, transcriptionEngine: "Transcription engine", thisComputer: "This computer",
  privateNoCost: "Private · no per-minute cost", active: "Active", cloudProcessing: "Cloud processing", comingSoon: "Coming soon", srtSettings: "SRT settings",
  audioLanguage: "Audio language", changeInSettings: "Change in Settings", sample: "Sample", quickTest: "Quick test · 2 min", validatedCut: "Validated cut · 10 min",
  charactersPerLine: "Characters per line", exactCharactersAria: "Exact characters per line", maxLinesPerCue: "Maximum lines per cue", line: "line", lines: "lines",
  minGapBetweenCues: "Gap between subtitles", exactMinGapAria: "Exact gap between subtitles in milliseconds",
  minGapHelp: "80 ms is two frames at 25 fps: below that the eye reads two subtitles as a single block. The gap is opened by trimming the end of the previous subtitle, never by delaying the next one.",
  millisecondsShort: "ms",
  minGapModeLabel: "How the gap is decided", minGapModeAutomatic: "From the file", minGapModeProjectFrameRate: "Project frame rate", minGapModeManual: "Milliseconds by hand",
  projectFrameRateLabel: "Project frame rate", exactProjectFrameRateAria: "Exact project frame rate in frames per second", framesPerSecondShort: "fps",
  minGapFromMedia: "{ms} ms · two frames at the {fps} fps read from the file",
  minGapFromProject: "{ms} ms · two frames at the {fps} fps set for the project",
  frameRateUnknownWarning: "This file declares no frame rate, so 80 ms are used: two frames at 25 fps. If you deliver at another cadence, set the project frame rate.",
  longWordHelp: "A word longer than the limit is always kept whole.", realPreview: "Real preview", cue: "Cue", charactersInCue: { one: "character in cue", other: "characters in cue" },
  perLine: "per line", upTo: "up to", localRoute: "Local route", createSubtitlesButton: "Create subtitles",
  webPreviewHint: "Web preview: open the Electron app to process.", processingLocally: "Processing on this computer", elapsed: "elapsed", cancel: "Cancel",
  processCompleted: "Process completed", srtReadySentence: "Your SRT is ready.", openFolder: "Open folder", totalTime: "Total time", subtitles: "Subtitles",
  words: "Words", peakVram: "Peak VRAM", outsideSpeech: "Outside speech", cost: "Cost", reviewPoints: { one: "point to review", other: "points to review" },
  reviewHint: "These are reading-speed warnings; the SRT has no overlaps.", stepFailed: "This step could not be completed", back: "Back",
  preferences: "Preferences", closeSettings: "Close settings", interfaceLanguageHint: "Changes the Sincro Studio interface. Audio language remains independent.",
  audioLanguageHint: "Cohere transcribes and Qwen aligns using this language. Automatic detection is not used.", localProcessing: "Local processing",
    glossaryTitle: "Project glossary",
    glossaryHint: "One term per line, as «what it says → what it should say». Applied exactly as written, before composing: nothing is rewritten on its own. When translating, those terms are left as they are — write a name on both sides to protect it without changing it.",
    glossaryPlaceholder: "coeur → Cohere\nsincro studio → Sincro Studio\n# a hash starts a comment",
    glossaryCount: "Terms", glossaryProblems: "Unreadable lines",
    glossaryPreviewLabel: "Preview",
  localPreferenceHint: "These preferences are stored on this computer and contain no credentials.", saveSettings: "Save settings",
  startingLocalJob: "Starting local job", previewText: "Ecuadorian cocoa transforms knowledge, work and the future. Every word appears exactly as it will in the final SRT file."
};

const es: UiCopy = {
  settings: "Configuración", localEngineReady: "Motor local listo", localEngineUnavailable: "Este equipo no tiene un acelerador compatible", localPhase: "Larga duración · Reanudable",
  newProject: "Nuevo proyecto", progressAria: "Progreso del proyecto", file: "Archivo", selected: "Seleccionado", pending: "Pendiente",
  preparation: "Preparación", configured: "Configurado", processing: "Procesamiento", inProgress: "En curso", completed: "Completado",
  result: "Resultado", srtReadyShort: "SRT listo", privateByDesign: "Privado por diseño", audioStaysLocal: "El audio permanece en este equipo.",
  createSubtitlesEyebrow: "Crear subtítulos", heroTitle: "Del video a un SRT listo para editar.", heroIntro: "Procesa grabaciones completas de una hora o más en bloques reanudables.",
  changeFile: "Cambiar archivo", analyzingFile: "Analizando el archivo…", chooseMedia: "Elige un video o audio", supportedFormats: "MP4, MOV, MKV, WAV y otros formatos compatibles con FFmpeg.",
  chooseFile: "Elegir archivo", noRecompress: "El video solo se lee; nunca se vuelve a comprimir.", selectedFile: "Archivo seleccionado", audioTrack: "Pista de audio",
  track: "Pista", unlabeled: "Sin etiqueta", channels: { one: "canal", other: "canales" }, transcriptionEngine: "Motor de transcripción", thisComputer: "Este equipo",
  privateNoCost: "Privado · sin coste por minuto", active: "Activo", cloudProcessing: "Procesamiento en la nube", comingSoon: "Próximamente", srtSettings: "Ajustes del SRT",
  audioLanguage: "Idioma del audio", changeInSettings: "Cambiar en Configuración", sample: "Muestra", quickTest: "Prueba rápida · 2 min", validatedCut: "Corte validado · 10 min",
  charactersPerLine: "Caracteres por línea", exactCharactersAria: "Valor exacto de caracteres por línea", maxLinesPerCue: "Líneas máximas por cue", line: "línea", lines: "líneas",
  minGapBetweenCues: "Separación entre cues", exactMinGapAria: "Valor exacto de separación entre cues en milisegundos",
  minGapHelp: "80 ms son dos fotogramas a 25 fps: por debajo, el ojo lee dos cues como un solo bloque. La separación se abre recortando el final del cue anterior, nunca retrasando el siguiente.",
  millisecondsShort: "ms",
  minGapModeLabel: "Cómo se decide la separación", minGapModeAutomatic: "Según el archivo", minGapModeProjectFrameRate: "Cadencia del proyecto", minGapModeManual: "Milisegundos a mano",
  projectFrameRateLabel: "Cadencia del proyecto", exactProjectFrameRateAria: "Valor exacto de la cadencia del proyecto en fotogramas por segundo", framesPerSecondShort: "fps",
  minGapFromMedia: "{ms} ms · dos fotogramas a los {fps} fps leídos del archivo",
  minGapFromProject: "{ms} ms · dos fotogramas a los {fps} fps fijados para el proyecto",
  frameRateUnknownWarning: "Este archivo no declara cadencia, así que se usan 80 ms: dos fotogramas a 25 fps. Si entregas a otra cadencia, fija la del proyecto.",
  longWordHelp: "Una palabra más larga que el límite siempre se conserva completa.", realPreview: "Vista previa real", cue: "Cue", charactersInCue: { one: "carácter en el cue", other: "caracteres en el cue" },
  perLine: "por línea", upTo: "hasta", localRoute: "Ruta local", createSubtitlesButton: "Crear subtítulos",
  webPreviewHint: "Vista previa web: abre la aplicación Electron para procesar.", processingLocally: "Procesando en este equipo", elapsed: "transcurridos", cancel: "Cancelar",
  processCompleted: "Proceso completado", srtReadySentence: "Tu SRT está listo.", openFolder: "Abrir carpeta", totalTime: "Tiempo total", subtitles: "Subtítulos",
  words: "Palabras", peakVram: "Pico VRAM", outsideSpeech: "Fuera de voz", cost: "Coste", reviewPoints: { one: "punto para revisar", other: "puntos para revisar" },
  reviewHint: "Son avisos de velocidad de lectura; el SRT no tiene solapamientos.", stepFailed: "No se pudo completar el paso", back: "Volver",
  preferences: "Preferencias", closeSettings: "Cerrar configuración", interfaceLanguageHint: "Cambia la interfaz de Sincro Studio. El idioma del audio permanece independiente.",
  audioLanguageHint: "Cohere transcribe y Qwen alinea usando este idioma. No se realiza detección automática.", localProcessing: "Procesamiento local",
    glossaryTitle: "Glosario del proyecto",
    glossaryHint: "Un término por línea, como «lo que dice → lo que debe decir». Se aplica tal cual, antes de componer: nada se reescribe solo. Al traducir, esos términos no se traducen: escribe un nombre a los dos lados para protegerlo sin cambiarlo.",
    glossaryPlaceholder: "coeur → Cohere\nsincro studio → Sincro Studio\n# la almohadilla abre un comentario",
    glossaryCount: "Términos", glossaryProblems: "Líneas ilegibles",
    glossaryPreviewLabel: "Vista previa",
  localPreferenceHint: "Estas preferencias se guardan en este equipo y no contienen credenciales.", saveSettings: "Guardar configuración",
  startingLocalJob: "Iniciando trabajo local", previewText: "El cacao ecuatoriano transforma conocimiento, trabajo y futuro. Cada palabra aparece exactamente como quedará en el archivo SRT final."
};

const de: UiCopy = {
  settings: "Einstellungen", localEngineReady: "Lokale Engine bereit", localEngineUnavailable: "Dieser Computer hat keinen kompatiblen Beschleuniger", localPhase: "Langform · Fortsetzbar",
  newProject: "Neues Projekt", progressAria: "Projektfortschritt", file: "Datei", selected: "Ausgewählt", pending: "Ausstehend",
  preparation: "Vorbereitung", configured: "Konfiguriert", processing: "Verarbeitung", inProgress: "In Bearbeitung", completed: "Abgeschlossen",
  result: "Ergebnis", srtReadyShort: "SRT bereit", privateByDesign: "Datenschutz eingebaut", audioStaysLocal: "Das Audio bleibt auf diesem Computer.",
  createSubtitlesEyebrow: "Untertitel erstellen", heroTitle: "Vom Video zur schnittfertigen SRT-Datei.", heroIntro: "Verarbeite vollständige Aufnahmen von einer Stunde oder mehr in fortsetzbaren Blöcken.",
  changeFile: "Datei wechseln", analyzingFile: "Datei wird analysiert…", chooseMedia: "Video- oder Audiodatei auswählen", supportedFormats: "MP4, MOV, MKV, WAV und weitere FFmpeg-kompatible Formate.",
  chooseFile: "Datei auswählen", noRecompress: "Das Video wird nur gelesen und nie neu komprimiert.", selectedFile: "Ausgewählte Datei", audioTrack: "Audiospur",
  track: "Spur", unlabeled: "Ohne Bezeichnung", channels: { one: "Kanal", other: "Kanäle" }, transcriptionEngine: "Transkriptions-Engine", thisComputer: "Dieser Computer",
  privateNoCost: "Privat · keine Kosten pro Minute", active: "Aktiv", cloudProcessing: "Cloud-Verarbeitung", comingSoon: "Demnächst", srtSettings: "SRT-Einstellungen",
  audioLanguage: "Audiosprache", changeInSettings: "In Einstellungen ändern", sample: "Ausschnitt", quickTest: "Schnelltest · 2 Min.", validatedCut: "Validierter Ausschnitt · 10 Min.",
  charactersPerLine: "Zeichen pro Zeile", exactCharactersAria: "Exakte Zeichen pro Zeile", maxLinesPerCue: "Maximale Zeilen pro Cue", line: "Zeile", lines: "Zeilen",
  minGapBetweenCues: "Abstand zwischen Untertiteln", exactMinGapAria: "Exakter Abstand zwischen Untertiteln in Millisekunden",
  minGapHelp: "80 ms sind zwei Bilder bei 25 fps: darunter liest das Auge zwei Untertitel als einen einzigen Block. Der Abstand entsteht durch Kürzen des vorherigen Untertitels, nie durch Verzögern des nächsten.",
  millisecondsShort: "ms",
  minGapModeLabel: "Wie der Abstand bestimmt wird", minGapModeAutomatic: "Aus der Datei", minGapModeProjectFrameRate: "Projekt-Bildrate", minGapModeManual: "Millisekunden von Hand",
  projectFrameRateLabel: "Projekt-Bildrate", exactProjectFrameRateAria: "Exakte Projekt-Bildrate in Bildern pro Sekunde", framesPerSecondShort: "fps",
  minGapFromMedia: "{ms} ms · zwei Bilder bei den {fps} fps aus der Datei",
  minGapFromProject: "{ms} ms · zwei Bilder bei den {fps} fps des Projekts",
  frameRateUnknownWarning: "Diese Datei gibt keine Bildrate an, daher werden 80 ms verwendet: zwei Bilder bei 25 fps. Lege die Projekt-Bildrate fest, wenn du mit einer anderen Bildrate lieferst.",
  longWordHelp: "Ein Wort, das länger als das Limit ist, bleibt immer vollständig.", realPreview: "Echte Vorschau", cue: "Cue", charactersInCue: { one: "Zeichen im Cue", other: "Zeichen im Cue" },
  perLine: "pro Zeile", upTo: "bis zu", localRoute: "Lokaler Ablauf", createSubtitlesButton: "Untertitel erstellen",
  webPreviewHint: "Web-Vorschau: Öffne zum Verarbeiten die Electron-App.", processingLocally: "Verarbeitung auf diesem Computer", elapsed: "vergangen", cancel: "Abbrechen",
  processCompleted: "Vorgang abgeschlossen", srtReadySentence: "Deine SRT-Datei ist bereit.", openFolder: "Ordner öffnen", totalTime: "Gesamtzeit", subtitles: "Untertitel",
  words: "Wörter", peakVram: "VRAM-Spitze", outsideSpeech: "Außerhalb Sprache", cost: "Kosten", reviewPoints: { one: "Punkt zur Prüfung", other: "Punkte zur Prüfung" },
  reviewHint: "Dies sind Lesegeschwindigkeitswarnungen; die SRT enthält keine Überlappungen.", stepFailed: "Dieser Schritt konnte nicht abgeschlossen werden", back: "Zurück",
  preferences: "Präferenzen", closeSettings: "Einstellungen schließen", interfaceLanguageHint: "Ändert die Oberfläche von Sincro Studio. Die Audiosprache bleibt unabhängig.",
  audioLanguageHint: "Cohere transkribiert und Qwen richtet mit dieser Sprache aus. Es gibt keine automatische Erkennung.", localProcessing: "Lokale Verarbeitung",
    glossaryTitle: "Projektglossar",
    glossaryHint: "Ein Begriff pro Zeile, als «was gesagt wird → was stehen soll». Wird genau so angewendet, vor dem Setzen: nichts wird von selbst umgeschrieben. Beim Übersetzen bleiben diese Begriffe stehen — schreibe einen Namen auf beide Seiten, um ihn zu schützen, ohne ihn zu ändern.",
    glossaryPlaceholder: "coeur → Cohere\nsincro studio → Sincro Studio\n# die Raute beginnt einen Kommentar",
    glossaryCount: "Begriffe", glossaryProblems: "Unlesbare Zeilen",
    glossaryPreviewLabel: "Vorschau",
  localPreferenceHint: "Diese Einstellungen werden auf diesem Computer gespeichert und enthalten keine Zugangsdaten.", saveSettings: "Einstellungen speichern",
  startingLocalJob: "Lokaler Auftrag wird gestartet", previewText: "Ecuadorianischer Kakao verwandelt Wissen, Arbeit und Zukunft. Jedes Wort erscheint genau wie in der endgültigen SRT-Datei."
};

const fr: UiCopy = {
  settings: "Paramètres", localEngineReady: "Moteur local prêt", localEngineUnavailable: "Cet ordinateur n’a pas d’accélérateur compatible", localPhase: "Long format · Reprise possible",
  newProject: "Nouveau projet", progressAria: "Progression du projet", file: "Fichier", selected: "Sélectionné", pending: "En attente",
  preparation: "Préparation", configured: "Configuré", processing: "Traitement", inProgress: "En cours", completed: "Terminé",
  result: "Résultat", srtReadyShort: "SRT prêt", privateByDesign: "Confidentiel par conception", audioStaysLocal: "L’audio reste sur cet ordinateur.",
  createSubtitlesEyebrow: "Créer des sous-titres", heroTitle: "De la vidéo à un SRT prêt au montage.", heroIntro: "Traitez des enregistrements complets d’une heure ou plus par blocs récupérables.",
  changeFile: "Changer de fichier", analyzingFile: "Analyse du fichier…", chooseMedia: "Choisir une vidéo ou un audio", supportedFormats: "MP4, MOV, MKV, WAV et autres formats compatibles FFmpeg.",
  chooseFile: "Choisir un fichier", noRecompress: "La vidéo est seulement lue, jamais recompressée.", selectedFile: "Fichier sélectionné", audioTrack: "Piste audio",
  track: "Piste", unlabeled: "Sans étiquette", channels: { one: "canal", other: "canaux" }, transcriptionEngine: "Moteur de transcription", thisComputer: "Cet ordinateur",
  privateNoCost: "Privé · aucun coût par minute", active: "Actif", cloudProcessing: "Traitement dans le cloud", comingSoon: "Bientôt", srtSettings: "Paramètres SRT",
  audioLanguage: "Langue de l’audio", changeInSettings: "Modifier dans Paramètres", sample: "Extrait", quickTest: "Test rapide · 2 min", validatedCut: "Extrait validé · 10 min",
  charactersPerLine: "Caractères par ligne", exactCharactersAria: "Nombre exact de caractères par ligne", maxLinesPerCue: "Lignes maximales par cue", line: "ligne", lines: "lignes",
  minGapBetweenCues: "Écart entre les sous-titres", exactMinGapAria: "Écart exact entre les sous-titres en millisecondes",
  minGapHelp: "80 ms correspondent à deux images à 25 fps : en dessous, l’œil lit deux sous-titres comme un seul bloc. L’écart est créé en raccourcissant la fin du sous-titre précédent, jamais en retardant le suivant.",
  millisecondsShort: "ms",
  minGapModeLabel: "Comment l’écart est décidé", minGapModeAutomatic: "D’après le fichier", minGapModeProjectFrameRate: "Cadence du projet", minGapModeManual: "Millisecondes à la main",
  projectFrameRateLabel: "Cadence du projet", exactProjectFrameRateAria: "Cadence exacte du projet en images par seconde", framesPerSecondShort: "ips",
  minGapFromMedia: "{ms} ms · deux images aux {fps} ips lues dans le fichier",
  minGapFromProject: "{ms} ms · deux images aux {fps} ips fixées pour le projet",
  frameRateUnknownWarning: "Ce fichier ne déclare aucune cadence, donc 80 ms sont utilisées : deux images à 25 ips. Si vous livrez à une autre cadence, fixez celle du projet.",
  longWordHelp: "Un mot plus long que la limite est toujours conservé en entier.", realPreview: "Aperçu réel", cue: "Cue", charactersInCue: { one: "caractère dans le cue", other: "caractères dans le cue" },
  perLine: "par ligne", upTo: "jusqu’à", localRoute: "Parcours local", createSubtitlesButton: "Créer les sous-titres",
  webPreviewHint: "Aperçu web : ouvrez l’application Electron pour traiter.", processingLocally: "Traitement sur cet ordinateur", elapsed: "écoulées", cancel: "Annuler",
  processCompleted: "Traitement terminé", srtReadySentence: "Votre SRT est prêt.", openFolder: "Ouvrir le dossier", totalTime: "Temps total", subtitles: "Sous-titres",
  words: "Mots", peakVram: "Pic VRAM", outsideSpeech: "Hors parole", cost: "Coût", reviewPoints: { one: "point à vérifier", other: "points à vérifier" },
  reviewHint: "Ce sont des alertes de vitesse de lecture ; le SRT ne comporte aucun chevauchement.", stepFailed: "Cette étape n’a pas pu être terminée", back: "Retour",
  preferences: "Préférences", closeSettings: "Fermer les paramètres", interfaceLanguageHint: "Modifie l’interface de Sincro Studio. La langue audio reste indépendante.",
  audioLanguageHint: "Cohere transcrit et Qwen aligne avec cette langue. La détection automatique n’est pas utilisée.", localProcessing: "Traitement local",
    glossaryTitle: "Glossaire du projet",
    glossaryHint: "Un terme par ligne, sous la forme «ce qui est dit → ce qu'il faut écrire». Appliqué tel quel, avant la composition : rien n'est réécrit tout seul. À la traduction, ces termes sont laissés tels quels : écris un nom des deux côtés pour le protéger sans le changer.",
    glossaryPlaceholder: "coeur → Cohere\nsincro studio → Sincro Studio\n# le dièse ouvre un commentaire",
    glossaryCount: "Termes", glossaryProblems: "Lignes illisibles",
    glossaryPreviewLabel: "Aperçu",
  localPreferenceHint: "Ces préférences sont stockées sur cet ordinateur et ne contiennent aucun identifiant.", saveSettings: "Enregistrer les paramètres",
  startingLocalJob: "Démarrage du traitement local", previewText: "Le cacao équatorien transforme le savoir, le travail et l’avenir. Chaque mot apparaît exactement comme dans le fichier SRT final."
};

const it: UiCopy = {
  settings: "Impostazioni", localEngineReady: "Motore locale pronto", localEngineUnavailable: "Questo computer non ha un acceleratore compatibile", localPhase: "Lunga durata · Ripristinabile",
  newProject: "Nuovo progetto", progressAria: "Avanzamento del progetto", file: "File", selected: "Selezionato", pending: "In attesa",
  preparation: "Preparazione", configured: "Configurato", processing: "Elaborazione", inProgress: "In corso", completed: "Completato",
  result: "Risultato", srtReadyShort: "SRT pronto", privateByDesign: "Privato per progettazione", audioStaysLocal: "L’audio rimane su questo computer.",
  createSubtitlesEyebrow: "Crea sottotitoli", heroTitle: "Dal video a un SRT pronto per il montaggio.", heroIntro: "Elabora registrazioni complete di un’ora o più in blocchi ripristinabili.",
  changeFile: "Cambia file", analyzingFile: "Analisi del file…", chooseMedia: "Scegli un video o un audio", supportedFormats: "MP4, MOV, MKV, WAV e altri formati compatibili con FFmpeg.",
  chooseFile: "Scegli file", noRecompress: "Il video viene solo letto e non viene mai ricompresso.", selectedFile: "File selezionato", audioTrack: "Traccia audio",
  track: "Traccia", unlabeled: "Senza etichetta", channels: { one: "canale", other: "canali" }, transcriptionEngine: "Motore di trascrizione", thisComputer: "Questo computer",
  privateNoCost: "Privato · nessun costo al minuto", active: "Attivo", cloudProcessing: "Elaborazione cloud", comingSoon: "Prossimamente", srtSettings: "Impostazioni SRT",
  audioLanguage: "Lingua dell’audio", changeInSettings: "Cambia in Impostazioni", sample: "Campione", quickTest: "Test rapido · 2 min", validatedCut: "Estratto validato · 10 min",
  charactersPerLine: "Caratteri per riga", exactCharactersAria: "Numero esatto di caratteri per riga", maxLinesPerCue: "Righe massime per cue", line: "riga", lines: "righe",
  minGapBetweenCues: "Distanza tra i sottotitoli", exactMinGapAria: "Distanza esatta tra i sottotitoli in millisecondi",
  minGapHelp: "80 ms sono due fotogrammi a 25 fps: al di sotto l’occhio legge due sottotitoli come un unico blocco. La distanza si apre accorciando la fine del sottotitolo precedente, mai ritardando il successivo.",
  millisecondsShort: "ms",
  minGapModeLabel: "Come si decide la distanza", minGapModeAutomatic: "Dal file", minGapModeProjectFrameRate: "Frame rate del progetto", minGapModeManual: "Millisecondi a mano",
  projectFrameRateLabel: "Frame rate del progetto", exactProjectFrameRateAria: "Frame rate esatto del progetto in fotogrammi al secondo", framesPerSecondShort: "fps",
  minGapFromMedia: "{ms} ms · due fotogrammi ai {fps} fps letti dal file",
  minGapFromProject: "{ms} ms · due fotogrammi ai {fps} fps impostati per il progetto",
  frameRateUnknownWarning: "Questo file non dichiara un frame rate, quindi si usano 80 ms: due fotogrammi a 25 fps. Se consegni a un’altra cadenza, imposta quella del progetto.",
  longWordHelp: "Una parola più lunga del limite viene sempre mantenuta intera.", realPreview: "Anteprima reale", cue: "Cue", charactersInCue: { one: "carattere nel cue", other: "caratteri nel cue" },
  perLine: "per riga", upTo: "fino a", localRoute: "Percorso locale", createSubtitlesButton: "Crea sottotitoli",
  webPreviewHint: "Anteprima web: apri l’app Electron per elaborare.", processingLocally: "Elaborazione su questo computer", elapsed: "trascorsi", cancel: "Annulla",
  processCompleted: "Elaborazione completata", srtReadySentence: "Il tuo SRT è pronto.", openFolder: "Apri cartella", totalTime: "Tempo totale", subtitles: "Sottotitoli",
  words: "Parole", peakVram: "Picco VRAM", outsideSpeech: "Fuori dal parlato", cost: "Costo", reviewPoints: { one: "punto da rivedere", other: "punti da rivedere" },
  reviewHint: "Sono avvisi sulla velocità di lettura; il SRT non presenta sovrapposizioni.", stepFailed: "Non è stato possibile completare questo passaggio", back: "Indietro",
  preferences: "Preferenze", closeSettings: "Chiudi impostazioni", interfaceLanguageHint: "Cambia l’interfaccia di Sincro Studio. La lingua audio rimane indipendente.",
  audioLanguageHint: "Cohere trascrive e Qwen allinea usando questa lingua. Il rilevamento automatico non viene utilizzato.", localProcessing: "Elaborazione locale",
    glossaryTitle: "Glossario del progetto",
    glossaryHint: "Un termine per riga, come «quel che dice → quel che deve dire». Applicato così com'è, prima di comporre: niente si riscrive da solo. Traducendo, quei termini restano come sono: scrivi un nome da entrambi i lati per proteggerlo senza cambiarlo.",
    glossaryPlaceholder: "coeur → Cohere\nsincro studio → Sincro Studio\n# il cancelletto apre un commento",
    glossaryCount: "Termini", glossaryProblems: "Righe illeggibili",
    glossaryPreviewLabel: "Anteprima",
  localPreferenceHint: "Queste preferenze vengono salvate su questo computer e non contengono credenziali.", saveSettings: "Salva impostazioni",
  startingLocalJob: "Avvio elaborazione locale", previewText: "Il cacao ecuadoriano trasforma conoscenza, lavoro e futuro. Ogni parola appare esattamente come nel file SRT finale."
};

const pt: UiCopy = {
  settings: "Configurações", localEngineReady: "Motor local pronto", localEngineUnavailable: "Este computador não tem um acelerador compatível", localPhase: "Longa duração · Retomável",
  newProject: "Novo projeto", progressAria: "Progresso do projeto", file: "Arquivo", selected: "Selecionado", pending: "Pendente",
  preparation: "Preparação", configured: "Configurado", processing: "Processamento", inProgress: "Em andamento", completed: "Concluído",
  result: "Resultado", srtReadyShort: "SRT pronto", privateByDesign: "Privado por design", audioStaysLocal: "O áudio permanece neste computador.",
  createSubtitlesEyebrow: "Criar legendas", heroTitle: "Do vídeo a um SRT pronto para edição.", heroIntro: "Processe gravações completas de uma hora ou mais em blocos retomáveis.",
  changeFile: "Trocar arquivo", analyzingFile: "Analisando o arquivo…", chooseMedia: "Escolha um vídeo ou áudio", supportedFormats: "MP4, MOV, MKV, WAV e outros formatos compatíveis com FFmpeg.",
  chooseFile: "Escolher arquivo", noRecompress: "O vídeo é apenas lido; nunca é recomprimido.", selectedFile: "Arquivo selecionado", audioTrack: "Faixa de áudio",
  track: "Faixa", unlabeled: "Sem rótulo", channels: { one: "canal", other: "canais" }, transcriptionEngine: "Motor de transcrição", thisComputer: "Este computador",
  privateNoCost: "Privado · sem custo por minuto", active: "Ativo", cloudProcessing: "Processamento na nuvem", comingSoon: "Em breve", srtSettings: "Configurações do SRT",
  audioLanguage: "Idioma do áudio", changeInSettings: "Alterar em Configurações", sample: "Amostra", quickTest: "Teste rápido · 2 min", validatedCut: "Trecho validado · 10 min",
  charactersPerLine: "Caracteres por linha", exactCharactersAria: "Número exato de caracteres por linha", maxLinesPerCue: "Máximo de linhas por cue", line: "linha", lines: "linhas",
  minGapBetweenCues: "Intervalo entre legendas", exactMinGapAria: "Intervalo exato entre legendas em milissegundos",
  minGapHelp: "80 ms são dois quadros a 25 fps: abaixo disso o olho lê duas legendas como um único bloco. O intervalo é aberto encurtando o fim da legenda anterior, nunca atrasando a seguinte.",
  millisecondsShort: "ms",
  minGapModeLabel: "Como o intervalo é decidido", minGapModeAutomatic: "Pelo arquivo", minGapModeProjectFrameRate: "Taxa de quadros do projeto", minGapModeManual: "Milissegundos à mão",
  projectFrameRateLabel: "Taxa de quadros do projeto", exactProjectFrameRateAria: "Taxa de quadros exata do projeto em quadros por segundo", framesPerSecondShort: "fps",
  minGapFromMedia: "{ms} ms · dois quadros nos {fps} fps lidos do arquivo",
  minGapFromProject: "{ms} ms · dois quadros nos {fps} fps definidos para o projeto",
  frameRateUnknownWarning: "Este arquivo não declara taxa de quadros, então são usados 80 ms: dois quadros a 25 fps. Se entregar em outra cadência, defina a do projeto.",
  longWordHelp: "Uma palavra maior que o limite é sempre mantida inteira.", realPreview: "Prévia real", cue: "Cue", charactersInCue: { one: "caractere no cue", other: "caracteres no cue" },
  perLine: "por linha", upTo: "até", localRoute: "Rota local", createSubtitlesButton: "Criar legendas",
  webPreviewHint: "Prévia web: abra o aplicativo Electron para processar.", processingLocally: "Processando neste computador", elapsed: "decorridos", cancel: "Cancelar",
  processCompleted: "Processo concluído", srtReadySentence: "Seu SRT está pronto.", openFolder: "Abrir pasta", totalTime: "Tempo total", subtitles: "Legendas",
  words: "Palavras", peakVram: "Pico de VRAM", outsideSpeech: "Fora da fala", cost: "Custo", reviewPoints: { one: "ponto para revisar", other: "pontos para revisar" },
  reviewHint: "São avisos de velocidade de leitura; o SRT não tem sobreposições.", stepFailed: "Não foi possível concluir esta etapa", back: "Voltar",
  preferences: "Preferências", closeSettings: "Fechar configurações", interfaceLanguageHint: "Altera a interface do Sincro Studio. O idioma do áudio permanece independente.",
  audioLanguageHint: "O Cohere transcreve e o Qwen alinha usando este idioma. A detecção automática não é usada.", localProcessing: "Processamento local",
    glossaryTitle: "Glossário do projeto",
    glossaryHint: "Um termo por linha, como «o que diz → o que deve dizer». Aplicado tal e qual, antes de compor: nada se reescreve sozinho. Ao traduzir, esses termos ficam como estão: escreve um nome dos dois lados para o proteger sem o alterar.",
    glossaryPlaceholder: "coeur → Cohere\nsincro studio → Sincro Studio\n# o cardinal abre um comentário",
    glossaryCount: "Termos", glossaryProblems: "Linhas ilegíveis",
    glossaryPreviewLabel: "Pré-visualização",
  localPreferenceHint: "Estas preferências são salvas neste computador e não contêm credenciais.", saveSettings: "Salvar configurações",
  startingLocalJob: "Iniciando processamento local", previewText: "O cacau equatoriano transforma conhecimento, trabalho e futuro. Cada palavra aparece exatamente como no arquivo SRT final."
};

const ja: UiCopy = {
  settings: "設定", localEngineReady: "ローカルエンジン準備完了", localEngineUnavailable: "この端末には対応するアクセラレータがありません", localPhase: "長時間 · 再開可能",
  newProject: "新規プロジェクト", progressAria: "プロジェクトの進行状況", file: "ファイル", selected: "選択済み", pending: "保留中",
  preparation: "準備", configured: "設定済み", processing: "処理", inProgress: "処理中", completed: "完了",
  result: "結果", srtReadyShort: "SRT準備完了", privateByDesign: "プライバシー重視", audioStaysLocal: "音声はこのコンピューター内に保持されます。",
  createSubtitlesEyebrow: "字幕を作成", heroTitle: "動画から編集可能なSRTへ。", heroIntro: "1時間以上の録画全体を再開可能なブロックで処理します。",
  changeFile: "ファイルを変更", analyzingFile: "ファイルを解析中…", chooseMedia: "動画または音声を選択", supportedFormats: "MP4、MOV、MKV、WAVなど、FFmpeg対応形式。",
  chooseFile: "ファイルを選択", noRecompress: "動画は読み取りのみで、再圧縮されません。", selectedFile: "選択したファイル", audioTrack: "音声トラック",
  track: "トラック", unlabeled: "ラベルなし", channels: { one: "チャンネル", other: "チャンネル" }, transcriptionEngine: "文字起こしエンジン", thisComputer: "このコンピューター",
  privateNoCost: "非公開 · 1分あたりの費用なし", active: "有効", cloudProcessing: "クラウド処理", comingSoon: "近日公開", srtSettings: "SRT設定",
  audioLanguage: "音声言語", changeInSettings: "設定で変更", sample: "サンプル", quickTest: "クイックテスト · 2分", validatedCut: "検証用クリップ · 10分",
  charactersPerLine: "1行あたりの文字数", exactCharactersAria: "1行あたりの正確な文字数", maxLinesPerCue: "1キューの最大行数", line: "行", lines: "行",
  minGapBetweenCues: "字幕間の間隔", exactMinGapAria: "字幕間の正確な間隔（ミリ秒）",
  minGapHelp: "80 ms は 25 fps の2フレームです。これより短いと、目は2つの字幕を1つの塊として読みます。間隔は前の字幕の終わりを縮めて確保し、次の字幕の開始は決して遅らせません。",
  millisecondsShort: "ms",
  minGapModeLabel: "間隔の決め方", minGapModeAutomatic: "ファイルから", minGapModeProjectFrameRate: "プロジェクトのフレームレート", minGapModeManual: "ミリ秒を手入力",
  projectFrameRateLabel: "プロジェクトのフレームレート", exactProjectFrameRateAria: "プロジェクトの正確なフレームレート（フレーム毎秒）", framesPerSecondShort: "fps",
  minGapFromMedia: "{ms} ms · ファイルから読み取った {fps} fps の2フレーム",
  minGapFromProject: "{ms} ms · プロジェクトに指定した {fps} fps の2フレーム",
  frameRateUnknownWarning: "このファイルはフレームレートを申告していないため、80 ms（25 fps の2フレーム）を使用します。別のフレームレートで納品する場合は、プロジェクトのフレームレートを指定してください。",
  longWordHelp: "上限より長い単語も分割せず、そのまま保持します。", realPreview: "実際のプレビュー", cue: "キュー", charactersInCue: { one: "キュー内の文字", other: "キュー内の文字" },
  perLine: "1行あたり", upTo: "最大", localRoute: "ローカル処理", createSubtitlesButton: "字幕を作成",
  webPreviewHint: "Webプレビュー：処理するにはElectronアプリを開いてください。", processingLocally: "このコンピューターで処理中", elapsed: "経過", cancel: "キャンセル",
  processCompleted: "処理完了", srtReadySentence: "SRTの準備ができました。", openFolder: "フォルダーを開く", totalTime: "合計時間", subtitles: "字幕",
  words: "単語", peakVram: "最大VRAM", outsideSpeech: "発話区間外", cost: "費用", reviewPoints: { one: "確認ポイント", other: "確認ポイント" },
  reviewHint: "読み速度に関する警告です。SRTに重なりはありません。", stepFailed: "この手順を完了できませんでした", back: "戻る",
  preferences: "環境設定", closeSettings: "設定を閉じる", interfaceLanguageHint: "Sincro Studioの表示言語を変更します。音声言語とは別に設定できます。",
  audioLanguageHint: "Cohereが文字起こしし、Qwenがこの言語で整列します。自動検出は使用しません。", localProcessing: "ローカル処理",
    glossaryTitle: "プロジェクト用語集",
    glossaryHint: "1行に1語、「聞こえたまま → 正しい表記」の形式で。組版の前にそのまま適用されます。勝手に書き換えることはありません。翻訳時にはこれらの用語はそのまま残ります。変えずに保護したい名前は、矢印の両側に同じものを書いてください。",
    glossaryPlaceholder: "coeur → Cohere\nsincro studio → Sincro Studio\n# 番号記号でコメント",
    glossaryCount: "用語", glossaryProblems: "読めない行",
    glossaryPreviewLabel: "プレビュー",
  localPreferenceHint: "設定はこのコンピューターに保存され、認証情報は含まれません。", saveSettings: "設定を保存",
  startingLocalJob: "ローカル処理を開始中", previewText: "エクアドルのカカオは、知識、仕事、未来を変えます。各単語は最終SRTファイルとまったく同じように表示されます。"
};

const ko: UiCopy = {
  settings: "설정", localEngineReady: "로컬 엔진 준비됨", localEngineUnavailable: "이 컴퓨터에는 호환되는 가속기가 없습니다", localPhase: "장시간 · 재개 가능",
  newProject: "새 프로젝트", progressAria: "프로젝트 진행 상황", file: "파일", selected: "선택됨", pending: "대기 중",
  preparation: "준비", configured: "설정됨", processing: "처리", inProgress: "진행 중", completed: "완료",
  result: "결과", srtReadyShort: "SRT 준비됨", privateByDesign: "개인정보 보호 설계", audioStaysLocal: "오디오는 이 컴퓨터에만 유지됩니다.",
  createSubtitlesEyebrow: "자막 만들기", heroTitle: "영상에서 편집 가능한 SRT로.", heroIntro: "한 시간 이상의 전체 녹화를 재개 가능한 블록으로 처리합니다.",
  changeFile: "파일 변경", analyzingFile: "파일 분석 중…", chooseMedia: "비디오 또는 오디오 선택", supportedFormats: "MP4, MOV, MKV, WAV 및 기타 FFmpeg 호환 형식.",
  chooseFile: "파일 선택", noRecompress: "영상은 읽기만 하며 다시 압축하지 않습니다.", selectedFile: "선택한 파일", audioTrack: "오디오 트랙",
  track: "트랙", unlabeled: "라벨 없음", channels: { one: "채널", other: "채널" }, transcriptionEngine: "음성 인식 엔진", thisComputer: "이 컴퓨터",
  privateNoCost: "비공개 · 분당 비용 없음", active: "활성", cloudProcessing: "클라우드 처리", comingSoon: "출시 예정", srtSettings: "SRT 설정",
  audioLanguage: "오디오 언어", changeInSettings: "설정에서 변경", sample: "샘플", quickTest: "빠른 테스트 · 2분", validatedCut: "검증 클립 · 10분",
  charactersPerLine: "줄당 문자 수", exactCharactersAria: "줄당 정확한 문자 수", maxLinesPerCue: "큐당 최대 줄 수", line: "줄", lines: "줄",
  minGapBetweenCues: "자막 간 간격", exactMinGapAria: "자막 간 정확한 간격(밀리초)",
  minGapHelp: "80 ms는 25 fps에서 두 프레임입니다. 그보다 짧으면 눈이 두 자막을 한 덩어리로 읽습니다. 간격은 앞 자막의 끝을 줄여서 확보하며, 다음 자막의 시작은 절대 미루지 않습니다.",
  millisecondsShort: "ms",
  minGapModeLabel: "간격을 정하는 방식", minGapModeAutomatic: "파일에서", minGapModeProjectFrameRate: "프로젝트 프레임 레이트", minGapModeManual: "밀리초 직접 입력",
  projectFrameRateLabel: "프로젝트 프레임 레이트", exactProjectFrameRateAria: "프로젝트의 정확한 프레임 레이트(초당 프레임)", framesPerSecondShort: "fps",
  minGapFromMedia: "{ms} ms · 파일에서 읽은 {fps} fps의 두 프레임",
  minGapFromProject: "{ms} ms · 프로젝트에 지정한 {fps} fps의 두 프레임",
  frameRateUnknownWarning: "이 파일은 프레임 레이트를 알려주지 않으므로 80 ms, 즉 25 fps의 두 프레임을 사용합니다. 다른 프레임 레이트로 납품한다면 프로젝트 프레임 레이트를 지정하세요.",
  longWordHelp: "제한보다 긴 단어도 항상 온전히 유지됩니다.", realPreview: "실제 미리보기", cue: "큐", charactersInCue: { one: "큐의 문자", other: "큐의 문자" },
  perLine: "줄당", upTo: "최대", localRoute: "로컬 경로", createSubtitlesButton: "자막 만들기",
  webPreviewHint: "웹 미리보기: 처리하려면 Electron 앱을 여세요.", processingLocally: "이 컴퓨터에서 처리 중", elapsed: "경과", cancel: "취소",
  processCompleted: "처리 완료", srtReadySentence: "SRT가 준비되었습니다.", openFolder: "폴더 열기", totalTime: "총 시간", subtitles: "자막",
  words: "단어", peakVram: "최대 VRAM", outsideSpeech: "발화 구간 밖", cost: "비용", reviewPoints: { one: "검토할 지점", other: "검토할 지점" },
  reviewHint: "읽기 속도 경고이며 SRT에는 겹침이 없습니다.", stepFailed: "이 단계를 완료할 수 없습니다", back: "뒤로",
  preferences: "환경설정", closeSettings: "설정 닫기", interfaceLanguageHint: "Sincro Studio 인터페이스를 변경합니다. 오디오 언어와는 별도로 설정됩니다.",
  audioLanguageHint: "Cohere가 전사하고 Qwen이 이 언어로 정렬합니다. 자동 감지는 사용하지 않습니다.", localProcessing: "로컬 처리",
    glossaryTitle: "프로젝트 용어집",
    glossaryHint: "한 줄에 한 항목씩 «들린 대로 → 표기할 대로» 형식으로. 조판 전에 그대로 적용되며, 임의로 다시 쓰지 않습니다. 번역할 때 이 항목들은 그대로 유지됩니다. 바꾸지 않고 보호하려면 이름을 양쪽에 똑같이 적으세요.",
    glossaryPlaceholder: "coeur → Cohere\nsincro studio → Sincro Studio\n# 우물 정 기호는 주석",
    glossaryCount: "항목", glossaryProblems: "읽을 수 없는 줄",
    glossaryPreviewLabel: "미리 보기",
  localPreferenceHint: "이 설정은 컴퓨터에 저장되며 자격 증명을 포함하지 않습니다.", saveSettings: "설정 저장",
  startingLocalJob: "로컬 작업 시작 중", previewText: "에콰도르 카카오는 지식과 노동, 미래를 변화시킵니다. 모든 단어는 최종 SRT 파일과 똑같이 표시됩니다."
};

const zh: UiCopy = {
  settings: "设置", localEngineReady: "本地引擎已就绪", localEngineUnavailable: "此电脑没有兼容的加速器", localPhase: "长时处理 · 可恢复",
  newProject: "新项目", progressAria: "项目进度", file: "文件", selected: "已选择", pending: "待处理",
  preparation: "准备", configured: "已配置", processing: "处理", inProgress: "进行中", completed: "已完成",
  result: "结果", srtReadyShort: "SRT已就绪", privateByDesign: "隐私优先设计", audioStaysLocal: "音频始终保留在此电脑上。",
  createSubtitlesEyebrow: "创建字幕", heroTitle: "从视频生成可编辑的SRT。", heroIntro: "以可恢复的分块处理一小时或更长的完整录制。",
  changeFile: "更换文件", analyzingFile: "正在分析文件…", chooseMedia: "选择视频或音频", supportedFormats: "支持MP4、MOV、MKV、WAV及其他FFmpeg兼容格式。",
  chooseFile: "选择文件", noRecompress: "视频仅被读取，绝不会重新压缩。", selectedFile: "已选文件", audioTrack: "音轨",
  track: "轨道", unlabeled: "无标签", channels: { one: "声道", other: "声道" }, transcriptionEngine: "转录引擎", thisComputer: "此电脑",
  privateNoCost: "私密 · 无每分钟费用", active: "已启用", cloudProcessing: "云端处理", comingSoon: "即将推出", srtSettings: "SRT设置",
  audioLanguage: "音频语言", changeInSettings: "在设置中更改", sample: "样本", quickTest: "快速测试 · 2分钟", validatedCut: "验证片段 · 10分钟",
  charactersPerLine: "每行字符数", exactCharactersAria: "每行精确字符数", maxLinesPerCue: "每条字幕最大行数", line: "行", lines: "行",
  minGapBetweenCues: "字幕间隔", exactMinGapAria: "字幕之间的精确间隔（毫秒）",
  minGapHelp: "80 毫秒相当于 25 fps 下的两帧：低于此值，眼睛会把两条字幕读成一整块。间隔通过缩短上一条字幕的结束时间来留出，绝不推迟下一条字幕的开始。",
  millisecondsShort: "ms",
  minGapModeLabel: "间隔的决定方式", minGapModeAutomatic: "取自文件", minGapModeProjectFrameRate: "项目帧率", minGapModeManual: "手动输入毫秒",
  projectFrameRateLabel: "项目帧率", exactProjectFrameRateAria: "项目的精确帧率（帧每秒）", framesPerSecondShort: "fps",
  minGapFromMedia: "{ms} 毫秒 · 从文件读到的 {fps} fps 下的两帧",
  minGapFromProject: "{ms} 毫秒 · 为项目设定的 {fps} fps 下的两帧",
  frameRateUnknownWarning: "该文件未声明帧率，因此使用 80 毫秒，即 25 fps 下的两帧。若按其他帧率交付，请设置项目帧率。",
  longWordHelp: "超过限制的单词始终保持完整。", realPreview: "实际预览", cue: "字幕", charactersInCue: { one: "条字幕中的字符", other: "条字幕中的字符" },
  perLine: "每行", upTo: "最多", localRoute: "本地流程", createSubtitlesButton: "创建字幕",
  webPreviewHint: "网页预览：请打开Electron应用进行处理。", processingLocally: "正在此电脑上处理", elapsed: "已用时间", cancel: "取消",
  processCompleted: "处理完成", srtReadySentence: "你的SRT已准备好。", openFolder: "打开文件夹", totalTime: "总时间", subtitles: "字幕",
  words: "词数", peakVram: "VRAM峰值", outsideSpeech: "语音区间外", cost: "费用", reviewPoints: { one: "个待检查点", other: "个待检查点" },
  reviewHint: "这些是阅读速度警告；SRT没有重叠。", stepFailed: "无法完成此步骤", back: "返回",
  preferences: "偏好设置", closeSettings: "关闭设置", interfaceLanguageHint: "更改Sincro Studio界面语言。音频语言可独立设置。",
  audioLanguageHint: "Cohere使用此语言转录，Qwen使用此语言对齐。不使用自动检测。", localProcessing: "本地处理",
    glossaryTitle: "项目术语表",
    glossaryHint: "每行一条，格式为「听到的 → 应写成的」。在排版前原样应用，不会自行改写任何内容。翻译时这些术语会原样保留。想保护某个名称而不改动它，就在箭头两侧写同样的内容。",
    glossaryPlaceholder: "coeur → Cohere\nsincro studio → Sincro Studio\n# 井号开始注释",
    glossaryCount: "术语", glossaryProblems: "无法解析的行",
    glossaryPreviewLabel: "预览",
  localPreferenceHint: "这些设置保存在此电脑上，不包含任何凭据。", saveSettings: "保存设置",
  startingLocalJob: "正在启动本地任务", previewText: "厄瓜多尔可可改变着知识、工作与未来。每个词都会与最终SRT文件中的显示完全一致。"
};

export const UI_COPY: Record<UiLanguage, UiCopy> = { en, es, de, fr, it, pt, ja, ko, zh };

const STAGE_LABELS: Record<UiLanguage, Record<DesktopStage, string>> = {
  en: { analyzing: "Analyzing", preparing: "Preparing audio", vad: "Detecting speech", transcribing: "Transcribing", aligning: "Aligning", composing: "Creating SRT", translating: "Translating", verifying: "Verifying", exporting: "Exporting", complete: "Ready" },
  es: { analyzing: "Analizando", preparing: "Preparando audio", vad: "Detectando voz", transcribing: "Transcribiendo", aligning: "Alineando", composing: "Creando SRT", translating: "Traduciendo", verifying: "Verificando", exporting: "Exportando", complete: "Listo" },
  de: { analyzing: "Analyse", preparing: "Audio vorbereiten", vad: "Sprache erkennen", transcribing: "Transkribieren", aligning: "Ausrichten", composing: "SRT erstellen", translating: "Übersetzen", verifying: "Prüfen", exporting: "Exportieren", complete: "Bereit" },
  fr: { analyzing: "Analyse", preparing: "Préparation audio", vad: "Détection de parole", transcribing: "Transcription", aligning: "Alignement", composing: "Création SRT", translating: "Traduction", verifying: "Vérification", exporting: "Exportation", complete: "Prêt" },
  it: { analyzing: "Analisi", preparing: "Preparazione audio", vad: "Rilevamento voce", transcribing: "Trascrizione", aligning: "Allineamento", composing: "Creazione SRT", translating: "Traduzione", verifying: "Verifica", exporting: "Esportazione", complete: "Pronto" },
  pt: { analyzing: "Analisando", preparing: "Preparando áudio", vad: "Detectando voz", transcribing: "Transcrevendo", aligning: "Alinhando", composing: "Criando SRT", translating: "Traduzindo", verifying: "Verificando", exporting: "Exportando", complete: "Pronto" },
  ja: { analyzing: "解析", preparing: "音声準備", vad: "発話検出", transcribing: "文字起こし", aligning: "整列", composing: "SRT作成", translating: "翻訳", verifying: "検証", exporting: "書き出し", complete: "完了" },
  ko: { analyzing: "분석", preparing: "오디오 준비", vad: "음성 감지", transcribing: "전사", aligning: "정렬", composing: "SRT 생성", translating: "번역", verifying: "검증", exporting: "내보내기", complete: "준비됨" },
  zh: { analyzing: "分析", preparing: "准备音频", vad: "检测语音", transcribing: "转录", aligning: "对齐", composing: "生成SRT", translating: "翻译", verifying: "验证", exporting: "导出", complete: "就绪" }
};

export function isUiLanguage(value: string | null): value is UiLanguage {
  return UI_LANGUAGE_OPTIONS.some((option) => option.value === value);
}

export function stageLabel(language: UiLanguage, stage: DesktopStage): string {
  return STAGE_LABELS[language][stage];
}

export function numberLocale(language: UiLanguage): string {
  return ({ en: "en-US", es: "es-EC", de: "de-DE", fr: "fr-FR", it: "it-IT", pt: "pt-BR", ja: "ja-JP", ko: "ko-KR", zh: "zh-CN" })[language];
}
