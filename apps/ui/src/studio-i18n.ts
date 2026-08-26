import type { UiLanguage } from "./i18n.js";
import type { CountedText } from "./plural.js";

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
  projectIdle: string;
  projectSaved: string;
  projectSaveFailed: string;
  projectVersions: string;
  projectCueCount: string;
  projectEditCount: string;
  projectRestore: string;
  /** Acompaña a un número: las dos formas, elegidas con `counted`. */
  projectRestored: CountedText;
  projectTranscriptChanged: string;
  characters: string;
  lines: string;
  /** Separación mínima entre cues, en milisegundos. Ver D-029. */
  minGap: string;
  /** Acompaña a un número: las dos formas, elegidas con `counted`. */
  cues: CountedText;
  /** Acompaña a un número: las dos formas, elegidas con `counted`. */
  issues: CountedText;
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
  /** Acompaña a un número: las dos formas, elegidas con `counted`. */
  manualEdits: CountedText;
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
  /** Acompaña a un número: las dos formas, elegidas con `counted`. */
  conformMoved: CountedText;
  /** Lleva `{count}`. */
  /** Acompaña a un número: las dos formas, elegidas con `counted`. */
  conformRegions: CountedText;
  conformNoOrphans: string;
  /** Lleva `{count}`. */
  /** Acompaña a un número: las dos formas, elegidas con `counted`. */
  conformOrphansHeading: CountedText;
  conformOrphanReasons: Record<"material-eliminado" | "cue-partido-por-un-corte", string>;
  conformDismiss: string;
}

const en: StudioUiCopy = {
  review: "Review", title: "Subtitle studio", loading: "Preparing synchronized review…", close: "Close studio",
  searchPlaceholder: "Find in subtitles", replacePlaceholder: "Replace with", replaceAll: "Replace all",
  undo: "Undo", redo: "Redo", recompose: "Recompose",
  projectIdle: "Project autosaves",
  projectSaved: "Project saved",
  projectSaveFailed: "Could not save the project",
  projectVersions: "Versions",
  projectCueCount: "Subtitles",
  projectEditCount: "Edits",
  projectRestore: "Restore",
  projectRestored: { one: "manual edit recovered from the project", other: "manual edits recovered from the project" },
  projectTranscriptChanged: "The material was transcribed again after these edits. They still apply — they are anchored to times — but check them.",
  characters: "Characters/line", lines: "Lines", minGap: "Gap (ms)", cues: { one: "cue", other: "cues" }, issues: { one: "review point", other: "review points" },
  waveformUnavailable: "The waveform could not be generated; editing remains available.", split: "Split", mergePrevious: "Merge with previous",
  replay: "Play or pause this cue", saveCopy: "Save edited SRT", saving: "Saving…", saved: "Edited copy saved",
  shiftMs: "Shift all (ms)", applyShift: "Apply", noMatches: "No matches found.", manualEdits: { one: "manual edit", other: "manual edits" },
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
  conformCoverage: "{percent}% of the new cut recognised", conformMoved: { one: "{count} subtitle moved", other: "{count} subtitles moved" },
  conformRegions: { one: "{count} region kept", other: "{count} regions kept" },
  conformNoOrphans: "Every subtitle found its place in the new cut.",
  conformOrphansHeading: { one: "{count} subtitle needs your eyes. It was not placed, because guessing would put it over the wrong shot.", other: "{count} subtitles need your eyes. They were not placed, because guessing would put them over the wrong shot." },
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
    undo: "Deshacer", redo: "Rehacer", recompose: "Recomponer",
    projectIdle: "El proyecto se guarda solo",
    projectSaved: "Proyecto guardado",
    projectSaveFailed: "No se pudo guardar el proyecto",
    projectVersions: "Versiones",
    projectCueCount: "Subtítulos",
    projectEditCount: "Ediciones",
    projectRestore: "Volver aquí",
    projectRestored: { one: "edición manual recuperada del proyecto", other: "ediciones manuales recuperadas del proyecto" },
    projectTranscriptChanged: "El material se volvió a transcribir después de estas ediciones. Siguen valiendo —están ancladas a tiempos— pero conviene revisarlas.",
    characters: "Caracteres/línea", lines: "Líneas", minGap: "Separación (ms)", cues: { one: "subtítulo", other: "subtítulos" }, issues: { one: "punto para revisar", other: "puntos para revisar" },
    waveformUnavailable: "No se pudo generar la forma de onda; la edición sigue disponible.", split: "Dividir", mergePrevious: "Unir con anterior",
    replay: "Reproducir o pausar este subtítulo", saveCopy: "Guardar SRT editado", saving: "Guardando…", saved: "Copia editada guardada",
    shiftMs: "Desplazar todo (ms)", applyShift: "Aplicar", noMatches: "No se encontraron coincidencias.", manualEdits: { one: "edición manual", other: "ediciones manuales" },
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
    conformCoverage: "{percent} % del corte nuevo reconocido", conformMoved: { one: "{count} subtítulo trasladado", other: "{count} subtítulos trasladados" },
    conformRegions: { one: "{count} región conservada", other: "{count} regiones conservadas" },
    conformNoOrphans: "Todos los subtítulos encontraron su sitio en el corte nuevo.",
    conformOrphansHeading: { one: "{count} subtítulo necesita tu criterio. No se colocó porque adivinar lo pondría sobre el plano equivocado.", other: "{count} subtítulos necesitan tu criterio. No se colocaron porque adivinar los pondría sobre el plano equivocado." },
    conformOrphanReasons: {
      "material-eliminado": "el material ya no está en el corte",
      "cue-partido-por-un-corte": "un corte lo parte por la mitad"
    },
    conformDismiss: "Descartar este resumen"
  },
  de: {
    ...en, waveformUnavailable: "Die Wellenform konnte nicht erzeugt werden; das Bearbeiten bleibt möglich.",
    noMatches: "Keine Treffer gefunden.",
    playerHint: "Klicke oder ziehe die Wellenform, oder wähle einen Untertitel, um zu springen. Leertaste spielt ab oder pausiert.",
    timeline: "Untertitel-Zeitleiste",
    playPause: "Abspielen oder pausieren",
    mute: "Stummschalten",
    unmute: "Ton wiederherstellen",
    fullscreen: "Vollbild",
    magneticSnap: "Magnet",
    editorHelp: "Hilfe zum Editor",
    editorHelpTitle: "So bearbeitest du das Timing",
    editorHelpBody: "Nutze die schmale Leiste unter dem Video, um zu springen. Auf der Untertitelspur zoomst du mit dem Mausrad, ziehst einen Block, um ihn zu verschieben, und ziehst an einer seiner Kanten, um die Dauer zu ändern. Halte Shift beim Scrollen, um dich waagerecht zu bewegen. Der Magnet verbindet nahe Kanten, ohne sie zu überlappen.",
    save: "Speichern",
    saveSrt: "SRT mit Zeiten",
    saveText: "Nur Text",
    saveBoth: "SRT + Text",
    saveJson: "JSON mit Zeiten",
    saveAll: "Alle Formate",
    conform: "An einen neuen Schnitt anpassen",
    conformTitle: "Diese Untertitel in eine andere Fassung des Schnitts übertragen",
    conformExplanation: "Vergleicht den Ton beider Fassungen, findet, was übrig geblieben ist, und verschiebt jeden Untertitel an seine neue Stelle. Nichts, was du bearbeitet hast, wird neu transkribiert.",
    conformPickFile: "Neuen Schnitt wählen",
    conformChangeFile: "Andere Datei wählen",
    conformTrack: "Tonspur",
    conformRun: "Vergleichen und übertragen",
    conformRunning: "Wird verglichen…",
    conformCancel: "Abbrechen",
    conformResultTitle: "An den neuen Schnitt angepasst",
    conformCoverage: "{percent} % des neuen Schnitts erkannt",
    conformNoOrphans: "Jeder Untertitel hat seinen Platz im neuen Schnitt gefunden.",
    conformDismiss: "Diese Zusammenfassung ausblenden",
    conformStages: { "extrayendo-anterior": "Ton des aktuellen Schnitts wird gelesen", "extrayendo-nuevo": "Ton des neuen Schnitts wird gelesen", "comparando": "Es wird gesucht, was übrig blieb", "trasladando": "Untertitel werden übertragen" },
    conformOrphanReasons: { "material-eliminado": "das Material ist nicht mehr im Schnitt", "cue-partido-por-un-corte": "ein Schnitt geht mitten hindurch" },
    conformMoved: { one: "{count} Untertitel übertragen", other: "{count} Untertitel übertragen" },
    conformRegions: { one: "{count} Bereich erhalten", other: "{count} Bereiche erhalten" },
    conformOrphansHeading: { one: "{count} Untertitel braucht deinen Blick. Er wurde nicht platziert, weil Raten ihn über die falsche Einstellung legen würde.", other: "{count} Untertitel brauchen deinen Blick. Sie wurden nicht platziert, weil Raten sie über die falsche Einstellung legen würde." }, manualEdits: { one: "manuelle Änderung", other: "manuelle Änderungen" }, review: "Prüfen", title: "Untertitelstudio", loading: "Synchronisierte Prüfung wird vorbereitet…", close: "Studio schließen",
    searchPlaceholder: "Untertitel durchsuchen", replacePlaceholder: "Ersetzen durch", replaceAll: "Alle ersetzen",
    undo: "Rückgängig", redo: "Wiederholen", recompose: "Neu umbrechen",
    projectIdle: "Projekt speichert automatisch",
    projectSaved: "Projekt gespeichert",
    projectSaveFailed: "Projekt konnte nicht gespeichert werden",
    projectVersions: "Versionen",
    projectCueCount: "Untertitel",
    projectEditCount: "Änderungen",
    projectRestore: "Hierher zurück",
    projectRestored: { one: "manuelle Änderung aus dem Projekt wiederhergestellt", other: "manuelle Änderungen aus dem Projekt wiederhergestellt" },
    projectTranscriptChanged: "Das Material wurde nach diesen Änderungen neu transkribiert. Sie gelten weiterhin — sie hängen an Zeiten — aber prüfe sie.",
    characters: "Zeichen/Zeile", lines: "Zeilen", minGap: "Abstand (ms)", cues: { one: "Untertitel", other: "Untertitel" }, issues: { one: "Prüfpunkt", other: "Prüfpunkte" }, split: "Teilen",
    mergePrevious: "Mit vorherigem verbinden", replay: "Diesen Untertitel abspielen oder pausieren", saveCopy: "Bearbeitete SRT speichern",
    saving: "Speichern…", saved: "Bearbeitete Kopie gespeichert", shiftMs: "Alles verschieben (ms)", applyShift: "Anwenden",
    playingFeedback: "Wiedergabe", pausedFeedback: "Pausiert"
  },
  fr: {
    ...en, waveformUnavailable: "La forme d'onde n'a pas pu être générée ; l'édition reste disponible.",
    noMatches: "Aucune correspondance trouvée.",
    playerHint: "Clique ou fais glisser la forme d'onde, ou sélectionne un sous-titre, pour te déplacer. Espace lit ou met en pause.",
    timeline: "Ligne de temps des sous-titres",
    playPause: "Lire ou mettre en pause",
    mute: "Couper le son",
    unmute: "Rétablir le son",
    fullscreen: "Plein écran",
    magneticSnap: "Aimant",
    editorHelp: "Aide de l'éditeur",
    editorHelpTitle: "Comment modifier le timing",
    editorHelpBody: "Utilise la barre fine sous la vidéo pour te déplacer. Sur la ligne des sous-titres, tourne la molette pour zoomer, fais glisser un bloc pour le déplacer et tire l'un de ses bords pour changer sa durée. Maintiens Maj en défilant pour te déplacer horizontalement. L'aimant réunit les bords proches sans les faire se chevaucher.",
    save: "Enregistrer",
    saveSrt: "SRT avec timing",
    saveText: "Texte seul",
    saveBoth: "SRT + texte",
    saveJson: "JSON avec timing",
    saveAll: "Tous les formats",
    conform: "Conformer à un nouveau montage",
    conformTitle: "Transférer ces sous-titres vers une autre version du montage",
    conformExplanation: "Compare l'audio des deux versions, repère ce qui a survécu et déplace chaque sous-titre à sa nouvelle place. Rien de ce que tu as modifié n'est retranscrit.",
    conformPickFile: "Choisir le nouveau montage",
    conformChangeFile: "Choisir un autre fichier",
    conformTrack: "Piste audio",
    conformRun: "Comparer et déplacer",
    conformRunning: "Comparaison…",
    conformCancel: "Annuler",
    conformResultTitle: "Conformé au nouveau montage",
    conformCoverage: "{percent} % du nouveau montage reconnu",
    conformNoOrphans: "Chaque sous-titre a trouvé sa place dans le nouveau montage.",
    conformDismiss: "Masquer ce résumé",
    conformStages: { "extrayendo-anterior": "Lecture de l'audio du montage actuel", "extrayendo-nuevo": "Lecture de l'audio du nouveau montage", "comparando": "Recherche de ce qui a survécu", "trasladando": "Déplacement des sous-titres" },
    conformOrphanReasons: { "material-eliminado": "le matériau n'est plus dans le montage", "cue-partido-por-un-corte": "une coupe le traverse en son milieu" },
    conformMoved: { one: "{count} sous-titre déplacé", other: "{count} sous-titres déplacés" },
    conformRegions: { one: "{count} région conservée", other: "{count} régions conservées" },
    conformOrphansHeading: { one: "{count} sous-titre a besoin de ton regard. Il n'a pas été placé, car deviner le mettrait sur le mauvais plan.", other: "{count} sous-titres ont besoin de ton regard. Ils n'ont pas été placés, car deviner les mettrait sur le mauvais plan." }, manualEdits: { one: "modification manuelle", other: "modifications manuelles" }, review: "Réviser", title: "Studio de sous-titres", loading: "Préparation de la révision synchronisée…", close: "Fermer le studio",
    searchPlaceholder: "Rechercher dans les sous-titres", replacePlaceholder: "Remplacer par", replaceAll: "Tout remplacer",
    undo: "Annuler", redo: "Rétablir", recompose: "Recomposer",
    projectIdle: "Le projet s'enregistre seul",
    projectSaved: "Projet enregistré",
    projectSaveFailed: "Impossible d'enregistrer le projet",
    projectVersions: "Versions",
    projectCueCount: "Sous-titres",
    projectEditCount: "Modifications",
    projectRestore: "Revenir ici",
    projectRestored: { one: "modification manuelle récupérée du projet", other: "modifications manuelles récupérées du projet" },
    projectTranscriptChanged: "Le matériel a été retranscrit après ces modifications. Elles restent valables — elles sont ancrées aux temps — mais vérifie-les.",
    characters: "Caractères/ligne", lines: "Lignes", minGap: "Écart (ms)", cues: { one: "sous-titre", other: "sous-titres" }, issues: { one: "point à vérifier", other: "points à vérifier" }, split: "Diviser",
    mergePrevious: "Fusionner avec le précédent", replay: "Lire ou mettre en pause ce sous-titre", saveCopy: "Enregistrer le SRT modifié",
    saving: "Enregistrement…", saved: "Copie modifiée enregistrée", shiftMs: "Tout décaler (ms)", applyShift: "Appliquer",
    playingFeedback: "Lecture", pausedFeedback: "En pause"
  },
  it: {
    ...en, waveformUnavailable: "Non è stato possibile generare la forma d'onda; la modifica resta disponibile.",
    noMatches: "Nessuna corrispondenza trovata.",
    playerHint: "Fai clic o trascina la forma d'onda, oppure seleziona un sottotitolo, per spostarti. Spazio riproduce o mette in pausa.",
    timeline: "Linea temporale dei sottotitoli",
    playPause: "Riproduci o metti in pausa",
    mute: "Disattiva l'audio",
    unmute: "Ripristina l'audio",
    fullscreen: "Schermo intero",
    magneticSnap: "Calamita",
    editorHelp: "Aiuto dell'editor",
    editorHelpTitle: "Come modificare il timing",
    editorHelpBody: "Usa la barra sottile sotto il video per spostarti. Sulla linea dei sottotitoli, gira la rotellina per lo zoom, trascina un blocco per spostarlo e tira uno dei suoi bordi per cambiarne la durata. Tieni premuto Maiusc mentre scorri per muoverti in orizzontale. La calamita unisce i bordi vicini senza sovrapporli.",
    save: "Salva",
    saveSrt: "SRT con i tempi",
    saveText: "Solo testo",
    saveBoth: "SRT + testo",
    saveJson: "JSON con i tempi",
    saveAll: "Tutti i formati",
    conform: "Conformare a un nuovo montaggio",
    conformTitle: "Portare questi sottotitoli su un'altra versione del montaggio",
    conformExplanation: "Confronta l'audio delle due versioni, individua ciò che è sopravvissuto e sposta ogni sottotitolo al suo nuovo posto. Nulla di ciò che hai modificato viene ritrascritto.",
    conformPickFile: "Scegli il nuovo montaggio",
    conformChangeFile: "Scegli un altro file",
    conformTrack: "Traccia audio",
    conformRun: "Confronta e sposta",
    conformRunning: "Confronto in corso…",
    conformCancel: "Annulla",
    conformResultTitle: "Conformato al nuovo montaggio",
    conformCoverage: "{percent} % del nuovo montaggio riconosciuto",
    conformNoOrphans: "Ogni sottotitolo ha trovato il suo posto nel nuovo montaggio.",
    conformDismiss: "Nascondi questo riepilogo",
    conformStages: { "extrayendo-anterior": "Lettura dell'audio del montaggio attuale", "extrayendo-nuevo": "Lettura dell'audio del nuovo montaggio", "comparando": "Ricerca di ciò che è sopravvissuto", "trasladando": "Spostamento dei sottotitoli" },
    conformOrphanReasons: { "material-eliminado": "il materiale non è più nel montaggio", "cue-partido-por-un-corte": "un taglio lo spezza a metà" },
    conformMoved: { one: "{count} sottotitolo spostato", other: "{count} sottotitoli spostati" },
    conformRegions: { one: "{count} regione conservata", other: "{count} regioni conservate" },
    conformOrphansHeading: { one: "{count} sottotitolo ha bisogno del tuo giudizio. Non è stato collocato, perché indovinare lo metterebbe sull'inquadratura sbagliata.", other: "{count} sottotitoli hanno bisogno del tuo giudizio. Non sono stati collocati, perché indovinare li metterebbe sull'inquadratura sbagliata." }, manualEdits: { one: "modifica manuale", other: "modifiche manuali" }, review: "Rivedi", title: "Studio sottotitoli", loading: "Preparazione della revisione sincronizzata…", close: "Chiudi studio",
    searchPlaceholder: "Cerca nei sottotitoli", replacePlaceholder: "Sostituisci con", replaceAll: "Sostituisci tutto",
    undo: "Annulla", redo: "Ripristina", recompose: "Ricomponi",
    projectIdle: "Il progetto si salva da solo",
    projectSaved: "Progetto salvato",
    projectSaveFailed: "Non è stato possibile salvare il progetto",
    projectVersions: "Versioni",
    projectCueCount: "Sottotitoli",
    projectEditCount: "Modifiche",
    projectRestore: "Torna qui",
    projectRestored: { one: "modifica manuale recuperata dal progetto", other: "modifiche manuali recuperate dal progetto" },
    projectTranscriptChanged: "Il materiale è stato ritrascritto dopo queste modifiche. Restano valide — sono ancorate ai tempi — ma conviene controllarle.",
    characters: "Caratteri/riga", lines: "Righe", minGap: "Distacco (ms)", cues: { one: "sottotitolo", other: "sottotitoli" }, issues: { one: "punto da rivedere", other: "punti da rivedere" }, split: "Dividi",
    mergePrevious: "Unisci al precedente", replay: "Riproduci o metti in pausa questo sottotitolo", saveCopy: "Salva SRT modificato",
    saving: "Salvataggio…", saved: "Copia modificata salvata", shiftMs: "Sposta tutto (ms)", applyShift: "Applica",
    playingFeedback: "Riproduzione", pausedFeedback: "In pausa"
  },
  pt: {
    ...en, waveformUnavailable: "Não foi possível gerar a forma de onda; a edição continua disponível.",
    noMatches: "Não foram encontradas correspondências.",
    playerHint: "Clica ou arrasta a forma de onda, ou seleciona uma legenda, para navegar. Espaço reproduz ou pausa.",
    timeline: "Linha de tempo das legendas",
    playPause: "Reproduzir ou pausar",
    mute: "Silenciar",
    unmute: "Restaurar o som",
    fullscreen: "Ecrã inteiro",
    magneticSnap: "Íman",
    editorHelp: "Ajuda do editor",
    editorHelpTitle: "Como editar o timing",
    editorHelpBody: "Usa a barra fina por baixo do vídeo para navegar. Na linha das legendas, roda a roda do rato para aproximar, arrasta um bloco para o mover e puxa uma das suas margens para mudar a duração. Mantém Shift enquanto rolas para te moveres na horizontal. O íman junta margens próximas sem as sobrepor.",
    save: "Guardar",
    saveSrt: "SRT com tempos",
    saveText: "Só texto",
    saveBoth: "SRT + texto",
    saveJson: "JSON com tempos",
    saveAll: "Todos os formatos",
    conform: "Conformar a outro corte",
    conformTitle: "Levar estas legendas para outra versão do corte",
    conformExplanation: "Compara o áudio das duas versões, localiza o que sobreviveu e move cada legenda para a sua nova posição. Nada do que editaste é transcrito de novo.",
    conformPickFile: "Escolher o corte novo",
    conformChangeFile: "Escolher outro ficheiro",
    conformTrack: "Pista de áudio",
    conformRun: "Comparar e transferir",
    conformRunning: "A comparar…",
    conformCancel: "Cancelar",
    conformResultTitle: "Conformado ao corte novo",
    conformCoverage: "{percent} % do corte novo reconhecido",
    conformNoOrphans: "Todas as legendas encontraram o seu lugar no corte novo.",
    conformDismiss: "Dispensar este resumo",
    conformStages: { "extrayendo-anterior": "A ler o áudio do corte atual", "extrayendo-nuevo": "A ler o áudio do corte novo", "comparando": "A localizar o que sobreviveu", "trasladando": "A transferir as legendas" },
    conformOrphanReasons: { "material-eliminado": "o material já não está no corte", "cue-partido-por-un-corte": "um corte parte-o ao meio" },
    conformMoved: { one: "{count} legenda transferida", other: "{count} legendas transferidas" },
    conformRegions: { one: "{count} região conservada", other: "{count} regiões conservadas" },
    conformOrphansHeading: { one: "{count} legenda precisa do teu critério. Não foi colocada, porque adivinhar poria-a sobre o plano errado.", other: "{count} legendas precisam do teu critério. Não foram colocadas, porque adivinhar poria-as sobre o plano errado." }, manualEdits: { one: "edição manual", other: "edições manuais" }, review: "Revisar", title: "Estúdio de legendas", loading: "Preparando a revisão sincronizada…", close: "Fechar estúdio",
    searchPlaceholder: "Buscar nas legendas", replacePlaceholder: "Substituir por", replaceAll: "Substituir tudo",
    undo: "Desfazer", redo: "Refazer", recompose: "Recompor",
    projectIdle: "O projeto guarda-se sozinho",
    projectSaved: "Projeto guardado",
    projectSaveFailed: "Não foi possível guardar o projeto",
    projectVersions: "Versões",
    projectCueCount: "Legendas",
    projectEditCount: "Edições",
    projectRestore: "Voltar aqui",
    projectRestored: { one: "edição manual recuperada do projeto", other: "edições manuais recuperadas do projeto" },
    projectTranscriptChanged: "O material foi transcrito de novo depois destas edições. Continuam a valer — estão ancoradas a tempos — mas convém revê-las.",
    characters: "Caracteres/linha", lines: "Linhas", minGap: "Intervalo (ms)", cues: { one: "legenda", other: "legendas" }, issues: { one: "ponto para revisar", other: "pontos para revisar" }, split: "Dividir",
    mergePrevious: "Unir à anterior", replay: "Reproduzir ou pausar esta legenda", saveCopy: "Salvar SRT editado",
    saving: "Salvando…", saved: "Cópia editada salva", shiftMs: "Deslocar tudo (ms)", applyShift: "Aplicar",
    playingFeedback: "Reproduzindo", pausedFeedback: "Pausado"
  },
  ja: {
    ...en, waveformUnavailable: "波形を生成できませんでしたが、編集はそのまま行えます。",
    noMatches: "一致するものが見つかりません。",
    playerHint: "波形をクリックまたはドラッグするか、字幕を選ぶと移動します。スペースで再生と一時停止。",
    timeline: "字幕のタイムライン",
    playPause: "再生または一時停止",
    mute: "ミュート",
    unmute: "ミュート解除",
    fullscreen: "全画面",
    magneticSnap: "スナップ",
    editorHelp: "エディターのヘルプ",
    editorHelpTitle: "タイミングの編集方法",
    editorHelpBody: "動画の下にある細いバーで移動できます。字幕のタイムラインでは、ホイールで拡大縮小、ブロックをドラッグして移動、端をドラッグして長さを変更します。Shift を押しながらスクロールすると横に動きます。スナップは近い端どうしを重ねずにつなぎます。",
    save: "保存",
    saveSrt: "タイミング付き SRT",
    saveText: "テキストのみ",
    saveBoth: "SRT + テキスト",
    saveJson: "タイミング付き JSON",
    saveAll: "すべての形式",
    conform: "別の編集版に合わせる",
    conformTitle: "この字幕を別バージョンの編集に移す",
    conformExplanation: "両バージョンの音声を比べ、残っている部分を見つけて、字幕をそれぞれ新しい位置へ移します。編集した内容が文字起こしし直されることはありません。",
    conformPickFile: "新しい編集版を選ぶ",
    conformChangeFile: "別のファイルを選ぶ",
    conformTrack: "音声トラック",
    conformRun: "比較して移す",
    conformRunning: "比較しています…",
    conformCancel: "キャンセル",
    conformResultTitle: "新しい編集版に合わせました",
    conformCoverage: "新しい編集版の {percent} % を認識",
    conformNoOrphans: "すべての字幕が新しい編集版で居場所を見つけました。",
    conformDismiss: "この要約を閉じる",
    conformStages: { "extrayendo-anterior": "現在の編集版の音声を読んでいます", "extrayendo-nuevo": "新しい編集版の音声を読んでいます", "comparando": "残っている部分を探しています", "trasladando": "字幕を移しています" },
    conformOrphanReasons: { "material-eliminado": "その素材はもう編集版にありません", "cue-partido-por-un-corte": "カットが途中を分断しています" },
    conformMoved: { one: "{count} 件の字幕を移しました", other: "{count} 件の字幕を移しました" },
    conformRegions: { one: "{count} か所が残りました", other: "{count} か所が残りました" },
    conformOrphansHeading: { one: "{count} 件の字幕はあなたの判断が必要です。推測すると誤ったショットに載せてしまうため、配置していません。", other: "{count} 件の字幕はあなたの判断が必要です。推測すると誤ったショットに載せてしまうため、配置していません。" }, manualEdits: { one: "件の手動編集", other: "件の手動編集" }, review: "確認", title: "字幕スタジオ", loading: "同期レビューを準備中…", close: "スタジオを閉じる",
    searchPlaceholder: "字幕を検索", replacePlaceholder: "置換後", replaceAll: "すべて置換",
    undo: "元に戻す", redo: "やり直す", recompose: "再構成",
    projectIdle: "プロジェクトは自動保存されます",
    projectSaved: "プロジェクトを保存しました",
    projectSaveFailed: "プロジェクトを保存できませんでした",
    projectVersions: "バージョン",
    projectCueCount: "字幕",
    projectEditCount: "編集",
    projectRestore: "ここに戻す",
    projectRestored: { one: "件の手動編集をプロジェクトから復元しました", other: "件の手動編集をプロジェクトから復元しました" },
    projectTranscriptChanged: "これらの編集のあとに素材が再度文字起こしされました。編集は時間に紐づいているので有効ですが、確認してください。",
    characters: "文字/行", lines: "行", minGap: "間隔 (ms)", cues: { one: "字幕", other: "字幕" }, issues: { one: "確認項目", other: "確認項目" }, split: "分割",
    mergePrevious: "前と結合", replay: "この字幕を再生または一時停止", saveCopy: "編集済みSRTを保存",
    saving: "保存中…", saved: "編集済みコピーを保存しました", shiftMs: "全体移動 (ms)", applyShift: "適用",
    playingFeedback: "再生", pausedFeedback: "一時停止"
  },
  ko: {
    ...en, waveformUnavailable: "파형을 만들지 못했지만 편집은 계속할 수 있습니다.",
    noMatches: "일치하는 항목이 없습니다.",
    playerHint: "파형을 클릭하거나 끌거나, 자막을 선택하면 이동합니다. 스페이스로 재생과 일시정지.",
    timeline: "자막 타임라인",
    playPause: "재생 또는 일시정지",
    mute: "음소거",
    unmute: "음소거 해제",
    fullscreen: "전체 화면",
    magneticSnap: "자석",
    editorHelp: "편집기 도움말",
    editorHelpTitle: "타이밍 편집 방법",
    editorHelpBody: "영상 아래의 가는 막대로 이동합니다. 자막 타임라인에서는 휠로 확대·축소하고, 블록을 끌어 옮기고, 양쪽 가장자리를 끌어 길이를 바꿉니다. Shift를 누른 채 스크롤하면 가로로 이동합니다. 자석은 가까운 가장자리끼리 겹치지 않게 붙여 줍니다.",
    save: "저장",
    saveSrt: "타이밍이 있는 SRT",
    saveText: "텍스트만",
    saveBoth: "SRT + 텍스트",
    saveJson: "타이밍이 있는 JSON",
    saveAll: "모든 형식",
    conform: "다른 편집본에 맞추기",
    conformTitle: "이 자막을 다른 버전의 편집본으로 옮기기",
    conformExplanation: "두 버전의 오디오를 비교해 남아 있는 부분을 찾고, 각 자막을 새 위치로 옮깁니다. 직접 편집한 내용은 다시 전사하지 않습니다.",
    conformPickFile: "새 편집본 선택",
    conformChangeFile: "다른 파일 선택",
    conformTrack: "오디오 트랙",
    conformRun: "비교하고 옮기기",
    conformRunning: "비교하는 중…",
    conformCancel: "취소",
    conformResultTitle: "새 편집본에 맞췄습니다",
    conformCoverage: "새 편집본의 {percent} % 인식",
    conformNoOrphans: "모든 자막이 새 편집본에서 자리를 찾았습니다.",
    conformDismiss: "이 요약 닫기",
    conformStages: { "extrayendo-anterior": "현재 편집본의 오디오를 읽는 중", "extrayendo-nuevo": "새 편집본의 오디오를 읽는 중", "comparando": "남아 있는 부분을 찾는 중", "trasladando": "자막을 옮기는 중" },
    conformOrphanReasons: { "material-eliminado": "그 소재가 편집본에 더 이상 없습니다", "cue-partido-por-un-corte": "컷이 한가운데를 가릅니다" },
    conformMoved: { one: "{count}개의 자막을 옮겼습니다", other: "{count}개의 자막을 옮겼습니다" },
    conformRegions: { one: "{count}개 구간이 남았습니다", other: "{count}개 구간이 남았습니다" },
    conformOrphansHeading: { one: "{count}개의 자막은 직접 확인해야 합니다. 추측하면 엉뚱한 숏에 얹히게 되므로 배치하지 않았습니다.", other: "{count}개의 자막은 직접 확인해야 합니다. 추측하면 엉뚱한 숏에 얹히게 되므로 배치하지 않았습니다." }, manualEdits: { one: "개의 수동 편집", other: "개의 수동 편집" }, review: "검토", title: "자막 스튜디오", loading: "동기화 검토 준비 중…", close: "스튜디오 닫기",
    searchPlaceholder: "자막 검색", replacePlaceholder: "바꿀 내용", replaceAll: "모두 바꾸기",
    undo: "실행 취소", redo: "다시 실행", recompose: "재구성",
    projectIdle: "프로젝트는 자동 저장됩니다",
    projectSaved: "프로젝트 저장됨",
    projectSaveFailed: "프로젝트를 저장하지 못했습니다",
    projectVersions: "버전",
    projectCueCount: "자막",
    projectEditCount: "편집",
    projectRestore: "여기로 되돌리기",
    projectRestored: { one: "개의 수동 편집을 프로젝트에서 복원했습니다", other: "개의 수동 편집을 프로젝트에서 복원했습니다" },
    projectTranscriptChanged: "이 편집 이후에 소재를 다시 전사했습니다. 편집은 시간에 고정되어 있어 여전히 유효하지만 확인해 보세요.",
    characters: "글자/줄", lines: "줄", minGap: "간격 (ms)", cues: { one: "자막", other: "자막" }, issues: { one: "검토 항목", other: "검토 항목" }, split: "나누기",
    mergePrevious: "이전 자막과 합치기", replay: "이 자막 재생 또는 일시정지", saveCopy: "편집한 SRT 저장",
    saving: "저장 중…", saved: "편집본을 저장했습니다", shiftMs: "전체 이동 (ms)", applyShift: "적용",
    playingFeedback: "재생 중", pausedFeedback: "일시정지"
  },
  zh: {
    ...en, waveformUnavailable: "无法生成波形，但仍然可以编辑。",
    noMatches: "没有找到匹配项。",
    playerHint: "点击或拖动波形，或选中一条字幕即可跳转。空格键播放或暂停。",
    timeline: "字幕时间线",
    playPause: "播放或暂停",
    mute: "静音",
    unmute: "恢复声音",
    fullscreen: "全屏",
    magneticSnap: "磁吸",
    editorHelp: "编辑器帮助",
    editorHelpTitle: "如何编辑时间轴",
    editorHelpBody: "用视频下方的细条跳转。在字幕时间线上，滚动滚轮缩放，拖动一块字幕移动它，拖动它的任一边缘改变时长。按住 Shift 滚动可横向移动。磁吸会把相近的边缘对齐而不让它们重叠。",
    save: "保存",
    saveSrt: "带时间的 SRT",
    saveText: "仅文本",
    saveBoth: "SRT + 文本",
    saveJson: "带时间的 JSON",
    saveAll: "全部格式",
    conform: "对齐到新的剪辑版本",
    conformTitle: "把这些字幕搬到另一个剪辑版本",
    conformExplanation: "比较两个版本的音频，找出保留下来的部分，把每条字幕移到新的位置。你编辑过的内容不会被重新转写。",
    conformPickFile: "选择新的剪辑",
    conformChangeFile: "选择其他文件",
    conformTrack: "音频轨道",
    conformRun: "比较并搬移",
    conformRunning: "正在比较…",
    conformCancel: "取消",
    conformResultTitle: "已对齐到新的剪辑",
    conformCoverage: "已识别新剪辑的 {percent} %",
    conformNoOrphans: "每条字幕都在新剪辑里找到了位置。",
    conformDismiss: "关闭这个摘要",
    conformStages: { "extrayendo-anterior": "正在读取当前剪辑的音频", "extrayendo-nuevo": "正在读取新剪辑的音频", "comparando": "正在寻找保留下来的部分", "trasladando": "正在搬移字幕" },
    conformOrphanReasons: { "material-eliminado": "这段素材已经不在剪辑里", "cue-partido-por-un-corte": "有一个剪切点从中间穿过" },
    conformMoved: { one: "已搬移 {count} 条字幕", other: "已搬移 {count} 条字幕" },
    conformRegions: { one: "保留了 {count} 个区间", other: "保留了 {count} 个区间" },
    conformOrphansHeading: { one: "{count} 条字幕需要你来判断。没有放置，因为猜测会把它放到错误的镜头上。", other: "{count} 条字幕需要你来判断。没有放置，因为猜测会把它们放到错误的镜头上。" }, manualEdits: { one: "处手动编辑", other: "处手动编辑" }, review: "审校", title: "字幕工作室", loading: "正在准备同步审校…", close: "关闭工作室",
    searchPlaceholder: "搜索字幕", replacePlaceholder: "替换为", replaceAll: "全部替换",
    undo: "撤销", redo: "重做", recompose: "重新排版",
    projectIdle: "项目会自动保存",
    projectSaved: "项目已保存",
    projectSaveFailed: "无法保存项目",
    projectVersions: "版本",
    projectCueCount: "字幕",
    projectEditCount: "编辑",
    projectRestore: "回到这里",
    projectRestored: { one: "处手动编辑已从项目中恢复", other: "处手动编辑已从项目中恢复" },
    projectTranscriptChanged: "这些编辑之后素材又被重新转写过。编辑锚定在时间上，仍然有效，但建议检查一下。",
    characters: "字符/行", lines: "行", minGap: "间隔 (ms)", cues: { one: "条字幕", other: "条字幕" }, issues: { one: "个检查点", other: "个检查点" }, split: "拆分",
    mergePrevious: "与上一条合并", replay: "播放或暂停此字幕", saveCopy: "保存编辑后的SRT",
    saving: "正在保存…", saved: "已保存编辑副本", shiftMs: "整体偏移 (ms)", applyShift: "应用",
    playingFeedback: "正在播放", pausedFeedback: "已暂停"
  }
};
