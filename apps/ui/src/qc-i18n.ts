import type {
  QcCode,
  QcLimits,
  QcReportCaveat,
  QcSeverity
} from "../../../packages/subtitle-core/src/index.js";
import type { UiLanguage } from "./i18n.js";

/**
 * Textos de los perfiles de QC y del reporte de entrega (P1-14).
 *
 * Escritos idioma por idioma y no traducidos del inglés a la carrera, por el mismo motivo que
 * `storage-i18n.ts`: aquí se le explica al usuario **por qué su entrega no cumple lo que su cliente
 * contrató**, y una frase que suena rara le hace dudar de si entendió el veredicto. Un reporte que no
 * se entiende no se corrige.
 *
 * Los números van con marcador —`{n}`, `{name}`, `{limit}`, `{min}`, `{max}`— y no concatenados: cada
 * idioma los coloca donde le corresponde, y armar las frases sumando cadenas deja a la mitad de los
 * idiomas con la sintaxis del inglés.
 */

/**
 * Los perfiles de fábrica que esta versión sabe nombrar.
 *
 * El núcleo los llama por sus límites —«Predeterminado · 42 caracteres · 17 cps · 80 ms»— para que
 * nadie los lea como un sello de conformidad, pero ese nombre está en español. Aquí se traduce sólo
 * la parte descriptiva y `qcProfileDisplayName` vuelve a pegarle los límites, de modo que la
 * propiedad se conserva en los nueve idiomas. Un identificador de fábrica que esta versión no conozca
 * se enseña con el nombre que traiga el núcleo, que es peor que traducido pero nunca es un hueco.
 */
export type QcFactoryProfileId = "factory-default" | "factory-strict" | "factory-structural";

/** Motivos por los que un perfil que el usuario está escribiendo todavía no se puede guardar. */
export type QcDraftErrorCode =
  | "name-required"
  | "name-too-long"
  | "name-slash"
  | "characters-per-line"
  | "lines"
  | "duration-minimum"
  | "duration-order"
  | "duration-maximum"
  | "reading-speed"
  | "gap";

export interface QcCopy {
  tab: string;
  title: string;
  intro: string;
  notContractual: string;
  linesNote: string;
  unavailable: string;
  discarded: string;
  /**
   * El archivo de perfiles está roto. Se sigue con los de fábrica y **no se borra nada**.
   *
   * Va aparte de `storeUnavailable` porque lo que el usuario tiene que hacer es distinto, y por eso
   * `storeStatus` no es un booleano: ver `DesktopQcProfilesSnapshot`.
   */
  storeCorrupt: string;
  /**
   * El archivo no se pudo leer ahora mismo, pero sus perfiles **siguen existiendo**.
   *
   * La frase tiene que decirlo: con la lista corta delante, quien no sabe esto se pone a rehacer los
   * perfiles que ya tiene, y el primer guardado los deja donde no estaban.
   */
  storeUnavailable: string;
  factoryNames: Record<QcFactoryProfileId, string>;
  factoryBadge: string;
  userBadge: string;
  inUse: string;
  use: string;
  factoryLocked: string;
  duplicate: string;
  edit: string;
  remove: string;
  removeTitle: string;
  removeBody: string;
  cancel: string;
  save: string;
  saving: string;
  newTitle: string;
  editTitle: string;
  basedOn: string;
  nameLabel: string;
  copySuffix: string;
  limitsHeading: string;
  checksHeading: string;
  checksHint: string;
  noUserProfiles: string;
  limitNames: Record<keyof QcLimits, string>;
  notMeasuredTag: string;
  unitCharacters: string;
  unitLines: string;
  unitSeconds: string;
  unitMilliseconds: string;
  unitCps: string;
  severityNames: Record<QcSeverity, string>;
  /**
   * Cómo se nombra **la comprobación**: «Líneas por subtítulo», no «Demasiadas líneas».
   *
   * Es el registro de la dimensión, el mismo de `limitNames`, y por eso va donde se habla de la
   * regla y no de un cue: el desplegable de severidad del formulario, la ficha del perfil y las
   * listas de lo que quedó apagado o no se pudo medir. Ahí no hay ningún defecto que nombrar
   * —«Apagado en este perfil: Demasiadas líneas» diría que se apagó el defecto—, y el nombre tiene
   * que ser el mismo que el usuario acaba de leer en la fila del límite.
   */
  codeNames: Record<QcCode, string>;
  /**
   * Cómo se nombra **el hallazgo sobre un cue concreto**: «Demasiadas líneas».
   *
   * Va en la insignia del cue y en la columna «Incidencia» del reporte, que son los dos sitios donde
   * el texto contesta «qué le pasa a este subtítulo». Antes esos dos sitios tenían dos vocabularios
   * distintos en la misma ventana: la insignia decía «Demasiadas líneas» y la tabla del reporte, a
   * dos palmos, «Líneas por subtítulo».
   *
   * Las palabras son las del informe exportado (`qc-report-html.ts`) **a propósito y verbatim**: es
   * el documento que el cliente del usuario abre, y la fila que se lee en pantalla y la que llega en
   * el PDF tienen que llamarse igual. Están repetidas y no importadas porque aquel archivo es del
   * proceso principal y no puede entrar en el paquete del renderer; que no se separen lo sostiene
   * una prueba (`tests/qc-report-ui.test.ts`), no la buena voluntad.
   */
  findingNames: Record<QcCode, string>;
  draftErrors: Record<QcDraftErrorCode, string>;
  reportTitle: string;
  reportIntro: string;
  profileLabel: string;
  measuring: string;
  measureFailed: string;
  blockingCount: string;
  advisoryCount: string;
  cleanTitle: string;
  openReport: string;
  closeReport: string;
  cuesExamined: string;
  issuesHeading: string;
  columnCue: string;
  columnIn: string;
  columnIssue: string;
  columnMeasured: string;
  columnLimit: string;
  columnSeverity: string;
  goToCue: string;
  notCheckedHeading: string;
  uncheckedCodes: string;
  unverifiableCodes: string;
  caveatsHeading: string;
  caveats: Record<QcReportCaveat, string>;
  exportCsv: string;
  exportPdf: string;
  exporting: string;
  exportSaved: string;
  showingFirst: string;
  exportFailed: string;
}

const en: QcCopy = {
  tab: "Delivery QC",
  title: "Delivery profiles",
  intro: "A profile is the set of limits your client asked for. Picking one measures the subtitles again; it never rewrites them.",
  notContractual: "These limits are a starting point, not anyone's standard. Check them against your client's spec sheet before you deliver.",
  linesNote: "Lines per subtitle is measured: a subtitle with more lines than the profile allows is a finding. Changing the number measures again and never re-wraps your subtitles.",
  unavailable: "Profiles are stored by the desktop app. They are unavailable in this window.",
  discarded: "{n} saved profile(s) could not be read and were left out. A profile with an unreadable limit would measure something else without saying so.",
  storeCorrupt: "The file holding your profiles is damaged and could not be read, so only the built-in ones are listed. Your file is not deleted: it is kept as it is, and the next profile you save moves it aside with the date in its name.",
  storeUnavailable: "Your saved profiles could not be read right now — an antivirus or a backup agent may be holding the file open. They are still there, so do not make them again: come back to this tab in a moment.",
  factoryNames: {
    "factory-default": "Default",
    "factory-strict": "Strict",
    "factory-structural": "Structure only"
  },
  factoryBadge: "Built in",
  userBadge: "Yours",
  inUse: "In use",
  use: "Use this profile",
  factoryLocked: "Built-in profiles cannot be edited, so they mean the same thing on every computer. Duplicate one to adjust it.",
  duplicate: "Duplicate",
  edit: "Edit",
  remove: "Delete",
  removeTitle: "Delete this profile?",
  removeBody: "“{name}” is removed from this computer. Reports already exported keep the limits they were measured with.",
  cancel: "Cancel",
  save: "Save profile",
  saving: "Saving…",
  newTitle: "New profile",
  editTitle: "Edit profile",
  basedOn: "Copied from “{name}”.",
  nameLabel: "Name",
  copySuffix: "{name} (copy)",
  limitsHeading: "Limits",
  checksHeading: "What each check means here",
  checksHint: "Blocking is a breach: the file comes back. Advisory is an editorial note: it ships and you discuss it. Off means this profile does not check it, and the report says which checks were off.",
  noUserProfiles: "You have no profiles of your own yet. Duplicate a built-in one to start.",
  limitNames: {
    maxCharactersPerLine: "Characters per line",
    maxLines: "Lines per subtitle",
    minDurationMs: "Shortest duration",
    maxDurationMs: "Longest duration",
    maxCharactersPerSecond: "Reading speed",
    minGapMs: "Gap between subtitles"
  },
  notMeasuredTag: "not measured",
  unitCharacters: "characters",
  unitLines: "lines",
  unitSeconds: "s",
  unitMilliseconds: "ms",
  unitCps: "cps",
  severityNames: {
    blocking: "Blocking",
    advisory: "Advisory",
    off: "Not checked"
  },
  codeNames: {
    overlap: "Overlap",
    empty: "Empty subtitle",
    past_media: "Past the end of the media",
    line_too_long: "Line length",
    short_gap: "Gap between subtitles",
    duration: "Duration",
    reading_speed: "Reading speed",
    too_many_lines: "Lines per subtitle"
  },
  findingNames: {
    overlap: "Overlaps the previous subtitle",
    empty: "Empty subtitle",
    past_media: "Ends after the media",
    line_too_long: "Line too long",
    short_gap: "Gap too short",
    duration: "Duration out of range",
    reading_speed: "Reading speed too high",
    too_many_lines: "Too many lines"
  },
  draftErrors: {
    "name-required": "Give the profile a name.",
    "name-too-long": "The name cannot be longer than {max} characters.",
    "name-slash": "The name cannot contain slashes: it travels inside the report you send your client.",
    "characters-per-line": "Characters per line must be a whole number between {min} and {max}.",
    lines: "Lines per subtitle must be a whole number between {min} and {max}.",
    "duration-minimum": "The shortest duration must be at least {min} ms.",
    "duration-order": "The longest duration cannot be shorter than the shortest one.",
    "duration-maximum": "The longest duration cannot go above {max} seconds.",
    "reading-speed": "Reading speed must be between {min} and {max} characters per second.",
    gap: "The gap must be a whole number between {min} and {max} ms."
  },
  reportTitle: "Delivery check",
  reportIntro: "Measured against the profile below. Changing the profile measures again and never touches your subtitles.",
  profileLabel: "Profile",
  measuring: "Measuring…",
  measureFailed: "The subtitles could not be measured.",
  blockingCount: "{n} blocking",
  advisoryCount: "{n} advisory",
  cleanTitle: "Nothing flagged with this profile.",
  openReport: "Open report",
  closeReport: "Close",
  cuesExamined: "{n} subtitle(s) examined",
  issuesHeading: "Findings",
  columnCue: "No.",
  columnIn: "In",
  columnIssue: "Finding",
  columnMeasured: "Measured",
  columnLimit: "Limit",
  columnSeverity: "Severity",
  goToCue: "Go to subtitle {n}",
  notCheckedHeading: "What this report did not check",
  uncheckedCodes: "Turned off in this profile:",
  unverifiableCodes: "Asked for, but the data to measure it was missing:",
  caveatsHeading: "Read this before you send it",
  caveats: {
    "limits-not-contractual": "The limits are a starting point, not anyone's standard: check them against your client's spec sheet.",
    "reading-speed-tolerance": "Reading speed is flagged above {limit} cps plus a tolerance of {n} cps, so a subtitle a hair over the limit is not listed.",
    "checks-disabled": "This profile turns checks off. A clean report does not mean those rules were met.",
    "checks-unverifiable": "Some checks could not be run because the data was missing.",
    "frame-rate-unknown": "The frame rate is unknown, so times are in hours:minutes:seconds,milliseconds instead of timecode."
  },
  exportCsv: "Export CSV",
  exportPdf: "Export PDF",
  exporting: "Exporting…",
  exportSaved: "Saved as {name}",
  showingFirst: "Showing the first {n} findings. The exported report carries every one of them.",
  exportFailed: "The report could not be exported."
};

export const QC_UI_COPY: Record<UiLanguage, QcCopy> = {
  en,
  es: {
    tab: "QC de entrega",
    title: "Perfiles de entrega",
    intro: "Un perfil son los límites que pidió tu cliente. Elegir uno vuelve a medir los subtítulos; no los reescribe nunca.",
    notContractual: "Estos límites son un punto de partida, no la norma de nadie. Contrástalos con la hoja de especificación de tu cliente antes de entregar.",
    linesNote: "Las líneas por subtítulo sí se miden: un subtítulo con más líneas de las que admite el perfil es una incidencia. Cambiar el número vuelve a medir y no reescribe tus subtítulos.",
    unavailable: "Los perfiles los guarda la aplicación de escritorio. En esta ventana no están disponibles.",
    discarded: "No se pudieron leer {n} perfil(es) guardado(s) y quedaron fuera. Un perfil con un límite ilegible mediría otra cosa sin decirlo.",
    storeCorrupt: "El archivo donde se guardan tus perfiles está dañado y no se pudo leer, así que sólo se enumeran los de fábrica. Tu archivo no se borra: se conserva tal cual, y el siguiente perfil que guardes lo aparta con la fecha en el nombre.",
    storeUnavailable: "Ahora mismo no se pudieron leer tus perfiles guardados: puede que un antivirus o una copia de seguridad tengan el archivo abierto. Siguen ahí, así que no los rehagas; vuelve a esta pestaña dentro de un momento.",
    factoryNames: {
      "factory-default": "Predeterminado",
      "factory-strict": "Estricto",
      "factory-structural": "Sólo estructura"
    },
    factoryBadge: "De fábrica",
    userBadge: "Tuyo",
    inUse: "En uso",
    use: "Usar este perfil",
    factoryLocked: "Los perfiles de fábrica no se editan, así que significan lo mismo en cualquier equipo. Duplica uno para ajustarlo.",
    duplicate: "Duplicar",
    edit: "Editar",
    remove: "Borrar",
    removeTitle: "¿Borrar este perfil?",
    removeBody: "«{name}» desaparece de este equipo. Los reportes ya exportados conservan los límites con los que se midieron.",
    cancel: "Cancelar",
    save: "Guardar perfil",
    saving: "Guardando…",
    newTitle: "Perfil nuevo",
    editTitle: "Editar perfil",
    basedOn: "Copiado de «{name}».",
    nameLabel: "Nombre",
    copySuffix: "{name} (copia)",
    limitsHeading: "Límites",
    checksHeading: "Qué significa aquí cada comprobación",
    checksHint: "Incumplimiento es que te devuelven el archivo. Consejo es una nota editorial: se entrega y se discute. No se comprueba es que este perfil no lo mira, y el reporte enumera lo que quedó apagado.",
    noUserProfiles: "Todavía no tienes perfiles propios. Duplica uno de fábrica para empezar.",
    limitNames: {
      maxCharactersPerLine: "Caracteres por línea",
      maxLines: "Líneas por subtítulo",
      minDurationMs: "Duración mínima",
      maxDurationMs: "Duración máxima",
      maxCharactersPerSecond: "Velocidad de lectura",
      minGapMs: "Separación entre subtítulos"
    },
    notMeasuredTag: "no se mide",
    unitCharacters: "caracteres",
    unitLines: "líneas",
    unitSeconds: "s",
    unitMilliseconds: "ms",
    unitCps: "cps",
    severityNames: {
      blocking: "Incumplimiento",
      advisory: "Consejo",
      off: "No se comprueba"
    },
    codeNames: {
      overlap: "Solape",
      empty: "Subtítulo vacío",
      past_media: "Termina después del video",
      line_too_long: "Longitud de línea",
      short_gap: "Separación entre subtítulos",
      duration: "Duración",
      reading_speed: "Velocidad de lectura",
      too_many_lines: "Líneas por subtítulo"
    },
    findingNames: {
      overlap: "Solape con el anterior",
      empty: "Subtítulo vacío",
      past_media: "Termina después del medio",
      line_too_long: "Línea demasiado larga",
      short_gap: "Separación insuficiente",
      duration: "Duración fuera del intervalo",
      reading_speed: "Velocidad de lectura alta",
      too_many_lines: "Demasiadas líneas"
    },
    draftErrors: {
      "name-required": "Ponle un nombre al perfil.",
      "name-too-long": "El nombre no puede pasar de {max} caracteres.",
      "name-slash": "El nombre no admite barras: viaja dentro del reporte que le envías a tu cliente.",
      "characters-per-line": "Los caracteres por línea deben ser un número entero entre {min} y {max}.",
      lines: "Las líneas por subtítulo deben ser un número entero entre {min} y {max}.",
      "duration-minimum": "La duración mínima debe ser de al menos {min} ms.",
      "duration-order": "La duración máxima no puede ser menor que la mínima.",
      "duration-maximum": "La duración máxima no puede pasar de {max} segundos.",
      "reading-speed": "La velocidad de lectura debe estar entre {min} y {max} caracteres por segundo.",
      gap: "La separación debe ser un número entero entre {min} y {max} ms."
    },
    reportTitle: "Comprobación de entrega",
    reportIntro: "Medido con el perfil de abajo. Cambiar de perfil vuelve a medir y no toca tus subtítulos.",
    profileLabel: "Perfil",
    measuring: "Midiendo…",
    measureFailed: "No se pudieron medir los subtítulos.",
    blockingCount: "{n} incumplimiento(s)",
    advisoryCount: "{n} consejo(s)",
    cleanTitle: "Con este perfil no hay nada marcado.",
    openReport: "Ver reporte",
    closeReport: "Cerrar",
    cuesExamined: "{n} subtítulo(s) medido(s)",
    issuesHeading: "Incidencias",
    columnCue: "N.º",
    columnIn: "IN",
    columnIssue: "Incidencia",
    columnMeasured: "Medido",
    columnLimit: "Límite",
    columnSeverity: "Severidad",
    goToCue: "Ir al subtítulo {n}",
    notCheckedHeading: "Qué no comprobó este reporte",
    uncheckedCodes: "Apagado en este perfil:",
    unverifiableCodes: "El perfil lo pedía, pero faltaba el dato para medirlo:",
    caveatsHeading: "Léelo antes de enviarlo",
    caveats: {
      "limits-not-contractual": "Los límites son un punto de partida, no la norma de nadie: contrástalos con la hoja de especificación de tu cliente.",
      "reading-speed-tolerance": "La velocidad de lectura se marca por encima de {limit} cps más una tolerancia de {n} cps, así que un subtítulo justo por encima del límite no aparece.",
      "checks-disabled": "Este perfil apaga comprobaciones. Un reporte limpio no significa que esas reglas se cumplan.",
      "checks-unverifiable": "Algunas comprobaciones no se pudieron hacer porque faltaba el dato.",
      "frame-rate-unknown": "No se conoce la cadencia, así que los tiempos van en horas:minutos:segundos,milisegundos y no en código de tiempo."
    },
    exportCsv: "Exportar CSV",
    exportPdf: "Exportar PDF",
    exporting: "Exportando…",
    exportSaved: "Guardado como {name}",
    showingFirst: "Se enseñan las primeras {n} incidencias. El reporte exportado las lleva todas.",
    exportFailed: "No se pudo exportar el reporte."
  },
  de: {
    tab: "Abnahmeprüfung",
    title: "Abnahmeprofile",
    intro: "Ein Profil sind die Grenzwerte, die Ihr Kunde verlangt hat. Ein anderes Profil misst die Untertitel neu; geändert werden sie nie.",
    notContractual: "Diese Grenzwerte sind ein Ausgangspunkt und nicht die Norm irgendeines Hauses. Gleichen Sie sie vor der Abgabe mit dem Spezifikationsblatt Ihres Kunden ab.",
    linesNote: "Zeilen pro Untertitel werden gemessen: Ein Untertitel mit mehr Zeilen, als das Profil zulässt, ist ein Befund. Eine Änderung misst neu und bricht Ihre Untertitel nie neu um.",
    unavailable: "Die Profile verwaltet die Desktop-Anwendung. In diesem Fenster stehen sie nicht zur Verfügung.",
    discarded: "{n} gespeicherte(s) Profil(e) waren nicht lesbar und wurden ausgelassen. Ein Profil mit einem unlesbaren Grenzwert würde etwas anderes messen, ohne es zu sagen.",
    storeCorrupt: "Die Datei mit Ihren Profilen ist beschädigt und ließ sich nicht lesen, deshalb stehen hier nur die mitgelieferten. Ihre Datei wird nicht gelöscht: Sie bleibt unverändert, und das nächste gespeicherte Profil legt sie mit dem Datum im Namen beiseite.",
    storeUnavailable: "Ihre gespeicherten Profile ließen sich gerade nicht lesen — womöglich hält ein Virenscanner oder ein Sicherungsprogramm die Datei offen. Sie sind weiterhin vorhanden: Legen Sie sie nicht neu an, sondern schauen Sie gleich noch einmal in diesen Reiter.",
    factoryNames: {
      "factory-default": "Standard",
      "factory-strict": "Streng",
      "factory-structural": "Nur Struktur"
    },
    factoryBadge: "Mitgeliefert",
    userBadge: "Eigenes",
    inUse: "Aktiv",
    use: "Dieses Profil verwenden",
    factoryLocked: "Mitgelieferte Profile lassen sich nicht bearbeiten, damit sie auf jedem Rechner dasselbe bedeuten. Duplizieren Sie eines, um es anzupassen.",
    duplicate: "Duplizieren",
    edit: "Bearbeiten",
    remove: "Löschen",
    removeTitle: "Dieses Profil löschen?",
    removeBody: "„{name}“ verschwindet von diesem Rechner. Bereits exportierte Berichte behalten die Grenzwerte, mit denen sie gemessen wurden.",
    cancel: "Abbrechen",
    save: "Profil speichern",
    saving: "Wird gespeichert…",
    newTitle: "Neues Profil",
    editTitle: "Profil bearbeiten",
    basedOn: "Kopiert von „{name}“.",
    nameLabel: "Name",
    copySuffix: "{name} (Kopie)",
    limitsHeading: "Grenzwerte",
    checksHeading: "Was jede Prüfung hier bedeutet",
    checksHint: "Verstoß heißt: Die Datei kommt zurück. Hinweis ist eine redaktionelle Anmerkung — sie wird abgegeben und besprochen. Nicht geprüft heißt, dieses Profil sieht nicht hin, und der Bericht führt auf, was abgeschaltet war.",
    noUserProfiles: "Sie haben noch keine eigenen Profile. Duplizieren Sie ein mitgeliefertes, um anzufangen.",
    limitNames: {
      maxCharactersPerLine: "Zeichen pro Zeile",
      maxLines: "Zeilen pro Untertitel",
      minDurationMs: "Mindestdauer",
      maxDurationMs: "Höchstdauer",
      maxCharactersPerSecond: "Lesetempo",
      minGapMs: "Abstand zwischen Untertiteln"
    },
    notMeasuredTag: "wird nicht gemessen",
    unitCharacters: "Zeichen",
    unitLines: "Zeilen",
    unitSeconds: "s",
    unitMilliseconds: "ms",
    unitCps: "Z/s",
    severityNames: {
      blocking: "Verstoß",
      advisory: "Hinweis",
      off: "Nicht geprüft"
    },
    codeNames: {
      overlap: "Überlappung",
      empty: "Leerer Untertitel",
      past_media: "Endet nach dem Medium",
      line_too_long: "Zeilenlänge",
      short_gap: "Abstand zwischen Untertiteln",
      duration: "Dauer",
      reading_speed: "Lesetempo",
      too_many_lines: "Zeilen pro Untertitel"
    },
    findingNames: {
      overlap: "Überlappt den vorherigen Untertitel",
      empty: "Leerer Untertitel",
      past_media: "Endet nach dem Medium",
      line_too_long: "Zeile zu lang",
      short_gap: "Abstand zu klein",
      duration: "Dauer außerhalb des Bereichs",
      reading_speed: "Zu hohe Lesegeschwindigkeit",
      too_many_lines: "Zu viele Zeilen"
    },
    draftErrors: {
      "name-required": "Geben Sie dem Profil einen Namen.",
      "name-too-long": "Der Name darf höchstens {max} Zeichen lang sein.",
      "name-slash": "Der Name darf keine Schrägstriche enthalten: Er steht in dem Bericht, den Sie Ihrem Kunden schicken.",
      "characters-per-line": "Zeichen pro Zeile müssen eine ganze Zahl zwischen {min} und {max} sein.",
      lines: "Zeilen pro Untertitel müssen eine ganze Zahl zwischen {min} und {max} sein.",
      "duration-minimum": "Die Mindestdauer muss bei mindestens {min} ms liegen.",
      "duration-order": "Die Höchstdauer darf nicht kürzer als die Mindestdauer sein.",
      "duration-maximum": "Die Höchstdauer darf {max} Sekunden nicht überschreiten.",
      "reading-speed": "Das Lesetempo muss zwischen {min} und {max} Zeichen pro Sekunde liegen.",
      gap: "Der Abstand muss eine ganze Zahl zwischen {min} und {max} ms sein."
    },
    reportTitle: "Abnahmeprüfung",
    reportIntro: "Gemessen mit dem Profil unten. Ein Profilwechsel misst neu und rührt Ihre Untertitel nicht an.",
    profileLabel: "Profil",
    measuring: "Wird gemessen…",
    measureFailed: "Die Untertitel konnten nicht gemessen werden.",
    blockingCount: "{n} Verstöße",
    advisoryCount: "{n} Hinweise",
    cleanTitle: "Mit diesem Profil ist nichts beanstandet.",
    openReport: "Bericht öffnen",
    closeReport: "Schließen",
    cuesExamined: "{n} Untertitel geprüft",
    issuesHeading: "Befunde",
    columnCue: "Nr.",
    columnIn: "Anfang",
    columnIssue: "Befund",
    columnMeasured: "Gemessen",
    columnLimit: "Grenzwert",
    columnSeverity: "Einstufung",
    goToCue: "Zu Untertitel {n} springen",
    notCheckedHeading: "Was dieser Bericht nicht geprüft hat",
    uncheckedCodes: "In diesem Profil abgeschaltet:",
    unverifiableCodes: "Vom Profil verlangt, aber die Daten zum Messen fehlten:",
    caveatsHeading: "Vor dem Versenden lesen",
    caveats: {
      "limits-not-contractual": "Die Grenzwerte sind ein Ausgangspunkt und nicht die Norm irgendeines Hauses: Gleichen Sie sie mit dem Spezifikationsblatt Ihres Kunden ab.",
      "reading-speed-tolerance": "Das Lesetempo wird ab {limit} Z/s zuzüglich einer Toleranz von {n} Z/s beanstandet; ein Untertitel knapp über dem Grenzwert erscheint deshalb nicht.",
      "checks-disabled": "Dieses Profil schaltet Prüfungen ab. Ein sauberer Bericht heißt nicht, dass diese Regeln eingehalten sind.",
      "checks-unverifiable": "Einige Prüfungen waren nicht möglich, weil die Daten fehlten.",
      "frame-rate-unknown": "Die Bildrate ist unbekannt, deshalb stehen die Zeiten in Stunden:Minuten:Sekunden,Millisekunden statt im Timecode."
    },
    exportCsv: "CSV exportieren",
    exportPdf: "PDF exportieren",
    exporting: "Wird exportiert…",
    exportSaved: "Gespeichert als {name}",
    showingFirst: "Angezeigt werden die ersten {n} Befunde. Der exportierte Bericht enthält alle.",
    exportFailed: "Der Bericht konnte nicht exportiert werden."
  },
  fr: {
    tab: "Contrôle de livraison",
    title: "Profils de livraison",
    intro: "Un profil, ce sont les limites demandées par votre client. En choisir un remesure les sous-titres ; il ne les réécrit jamais.",
    notContractual: "Ces limites sont un point de départ, pas la norme de qui que ce soit. Comparez-les au cahier des charges de votre client avant de livrer.",
    linesNote: "Le nombre de lignes par sous-titre est mesuré : un sous-titre qui en compte plus que le profil ne l'autorise devient un constat. Changer ce nombre remesure et ne réorganise jamais vos lignes.",
    unavailable: "Les profils sont conservés par l'application de bureau. Ils ne sont pas disponibles dans cette fenêtre.",
    discarded: "{n} profil(s) enregistré(s) étaient illisibles et ont été écartés. Un profil dont une limite est illisible mesurerait autre chose sans le dire.",
    storeCorrupt: "Le fichier qui conserve vos profils est endommagé et n'a pas pu être lu ; seuls les profils fournis sont donc listés. Votre fichier n'est pas supprimé : il est conservé tel quel, et le prochain profil enregistré le mettra de côté avec la date dans son nom.",
    storeUnavailable: "Vos profils enregistrés n'ont pas pu être lus à l'instant : un antivirus ou un agent de sauvegarde tient peut-être le fichier ouvert. Ils existent toujours : ne les refaites pas, revenez sur cet onglet dans un moment.",
    factoryNames: {
      "factory-default": "Par défaut",
      "factory-strict": "Strict",
      "factory-structural": "Structure seule"
    },
    factoryBadge: "Fourni",
    userBadge: "Le vôtre",
    inUse: "Actif",
    use: "Utiliser ce profil",
    factoryLocked: "Les profils fournis ne se modifient pas, afin qu'ils veuillent dire la même chose sur tous les postes. Dupliquez-en un pour l'ajuster.",
    duplicate: "Dupliquer",
    edit: "Modifier",
    remove: "Supprimer",
    removeTitle: "Supprimer ce profil ?",
    removeBody: "« {name} » disparaît de ce poste. Les rapports déjà exportés conservent les limites avec lesquelles ils ont été mesurés.",
    cancel: "Annuler",
    save: "Enregistrer le profil",
    saving: "Enregistrement…",
    newTitle: "Nouveau profil",
    editTitle: "Modifier le profil",
    basedOn: "Copié de « {name} ».",
    nameLabel: "Nom",
    copySuffix: "{name} (copie)",
    limitsHeading: "Limites",
    checksHeading: "Ce que signifie ici chaque contrôle",
    checksHint: "Non-conformité : le fichier vous revient. Conseil : une remarque éditoriale, on livre et on en discute. Non vérifié : ce profil ne le regarde pas, et le rapport énumère ce qui était désactivé.",
    noUserProfiles: "Vous n'avez pas encore de profil à vous. Dupliquez un profil fourni pour commencer.",
    limitNames: {
      maxCharactersPerLine: "Caractères par ligne",
      maxLines: "Lignes par sous-titre",
      minDurationMs: "Durée minimale",
      maxDurationMs: "Durée maximale",
      maxCharactersPerSecond: "Vitesse de lecture",
      minGapMs: "Écart entre sous-titres"
    },
    notMeasuredTag: "non mesuré",
    unitCharacters: "caractères",
    unitLines: "lignes",
    unitSeconds: "s",
    unitMilliseconds: "ms",
    unitCps: "c/s",
    severityNames: {
      blocking: "Non-conformité",
      advisory: "Conseil",
      off: "Non vérifié"
    },
    codeNames: {
      overlap: "Chevauchement",
      empty: "Sous-titre vide",
      past_media: "Se termine après la vidéo",
      line_too_long: "Longueur de ligne",
      short_gap: "Écart entre sous-titres",
      duration: "Durée",
      reading_speed: "Vitesse de lecture",
      too_many_lines: "Lignes par sous-titre"
    },
    findingNames: {
      overlap: "Chevauche le sous-titre précédent",
      empty: "Sous-titre vide",
      past_media: "Se termine après le média",
      line_too_long: "Ligne trop longue",
      short_gap: "Écart trop court",
      duration: "Durée hors de l'intervalle",
      reading_speed: "Vitesse de lecture trop élevée",
      too_many_lines: "Trop de lignes"
    },
    draftErrors: {
      "name-required": "Donnez un nom au profil.",
      "name-too-long": "Le nom ne peut pas dépasser {max} caractères.",
      "name-slash": "Le nom n'accepte pas les barres obliques : il figure dans le rapport que vous envoyez à votre client.",
      "characters-per-line": "Les caractères par ligne doivent être un nombre entier entre {min} et {max}.",
      lines: "Les lignes par sous-titre doivent être un nombre entier entre {min} et {max}.",
      "duration-minimum": "La durée minimale doit être d'au moins {min} ms.",
      "duration-order": "La durée maximale ne peut pas être inférieure à la durée minimale.",
      "duration-maximum": "La durée maximale ne peut pas dépasser {max} secondes.",
      "reading-speed": "La vitesse de lecture doit être comprise entre {min} et {max} caractères par seconde.",
      gap: "L'écart doit être un nombre entier entre {min} et {max} ms."
    },
    reportTitle: "Contrôle de livraison",
    reportIntro: "Mesuré avec le profil ci-dessous. Changer de profil remesure et ne touche pas à vos sous-titres.",
    profileLabel: "Profil",
    measuring: "Mesure en cours…",
    measureFailed: "Les sous-titres n'ont pas pu être mesurés.",
    blockingCount: "{n} non-conformité(s)",
    advisoryCount: "{n} conseil(s)",
    cleanTitle: "Avec ce profil, rien n'est signalé.",
    openReport: "Voir le rapport",
    closeReport: "Fermer",
    cuesExamined: "{n} sous-titre(s) mesuré(s)",
    issuesHeading: "Constats",
    columnCue: "N°",
    columnIn: "Début",
    columnIssue: "Constat",
    columnMeasured: "Mesuré",
    columnLimit: "Limite",
    columnSeverity: "Gravité",
    goToCue: "Aller au sous-titre {n}",
    notCheckedHeading: "Ce que ce rapport n'a pas vérifié",
    uncheckedCodes: "Désactivé dans ce profil :",
    unverifiableCodes: "Demandé par le profil, mais la donnée pour le mesurer manquait :",
    caveatsHeading: "À lire avant de l'envoyer",
    caveats: {
      "limits-not-contractual": "Les limites sont un point de départ, pas la norme de qui que ce soit : comparez-les au cahier des charges de votre client.",
      "reading-speed-tolerance": "La vitesse de lecture est signalée au-delà de {limit} c/s plus une tolérance de {n} c/s : un sous-titre à peine au-dessus de la limite n'apparaît donc pas.",
      "checks-disabled": "Ce profil désactive des contrôles. Un rapport vierge ne veut pas dire que ces règles sont respectées.",
      "checks-unverifiable": "Certains contrôles n'ont pas pu être faits faute de données.",
      "frame-rate-unknown": "La cadence est inconnue : les temps sont donc en heures:minutes:secondes,millisecondes et non en timecode."
    },
    exportCsv: "Exporter en CSV",
    exportPdf: "Exporter en PDF",
    exporting: "Exportation…",
    exportSaved: "Enregistré sous {name}",
    showingFirst: "Seuls les {n} premiers constats sont affichés. Le rapport exporté les contient tous.",
    exportFailed: "Le rapport n'a pas pu être exporté."
  },
  it: {
    tab: "QC di consegna",
    title: "Profili di consegna",
    intro: "Un profilo sono i limiti che ha chiesto il tuo cliente. Sceglierne uno rimisura i sottotitoli; non li riscrive mai.",
    notContractual: "Questi limiti sono un punto di partenza, non lo standard di nessuno. Confrontali con la scheda tecnica del tuo cliente prima di consegnare.",
    linesNote: "Le righe per sottotitolo si misurano: un sottotitolo con più righe di quelle ammesse dal profilo è un rilievo. Cambiare il numero rimisura e non riscrive mai i tuoi sottotitoli.",
    unavailable: "I profili li conserva l'applicazione desktop. In questa finestra non sono disponibili.",
    discarded: "{n} profilo/i salvato/i non era leggibile ed è rimasto fuori. Un profilo con un limite illeggibile misurerebbe altro senza dirlo.",
    storeCorrupt: "Il file che conserva i tuoi profili è danneggiato e non si è potuto leggere, perciò qui restano solo quelli predefiniti. Il tuo file non viene cancellato: resta com'è, e il prossimo profilo che salvi lo mette da parte con la data nel nome.",
    storeUnavailable: "In questo momento i tuoi profili salvati non si sono potuti leggere: forse un antivirus o un agente di backup tiene aperto il file. Ci sono ancora: non rifarli, torna su questa scheda tra un istante.",
    factoryNames: {
      "factory-default": "Predefinito",
      "factory-strict": "Rigoroso",
      "factory-structural": "Solo struttura"
    },
    factoryBadge: "Predefinito",
    userBadge: "Tuo",
    inUse: "In uso",
    use: "Usa questo profilo",
    factoryLocked: "I profili predefiniti non si modificano, così significano la stessa cosa su qualsiasi computer. Duplicane uno per adattarlo.",
    duplicate: "Duplica",
    edit: "Modifica",
    remove: "Elimina",
    removeTitle: "Eliminare questo profilo?",
    removeBody: "«{name}» sparisce da questo computer. I rapporti già esportati mantengono i limiti con cui sono stati misurati.",
    cancel: "Annulla",
    save: "Salva profilo",
    saving: "Salvataggio…",
    newTitle: "Nuovo profilo",
    editTitle: "Modifica profilo",
    basedOn: "Copiato da «{name}».",
    nameLabel: "Nome",
    copySuffix: "{name} (copia)",
    limitsHeading: "Limiti",
    checksHeading: "Che cosa significa qui ogni controllo",
    checksHint: "Non conformità: il file torna indietro. Consiglio: è una nota editoriale, si consegna e se ne discute. Non controllato: questo profilo non lo guarda, e il rapporto elenca ciò che era spento.",
    noUserProfiles: "Non hai ancora profili tuoi. Duplica uno di quelli predefiniti per iniziare.",
    limitNames: {
      maxCharactersPerLine: "Caratteri per riga",
      maxLines: "Righe per sottotitolo",
      minDurationMs: "Durata minima",
      maxDurationMs: "Durata massima",
      maxCharactersPerSecond: "Velocità di lettura",
      minGapMs: "Intervallo tra sottotitoli"
    },
    notMeasuredTag: "non misurato",
    unitCharacters: "caratteri",
    unitLines: "righe",
    unitSeconds: "s",
    unitMilliseconds: "ms",
    unitCps: "cps",
    severityNames: {
      blocking: "Non conformità",
      advisory: "Consiglio",
      off: "Non controllato"
    },
    codeNames: {
      overlap: "Sovrapposizione",
      empty: "Sottotitolo vuoto",
      past_media: "Finisce dopo il video",
      line_too_long: "Lunghezza della riga",
      short_gap: "Intervallo tra sottotitoli",
      duration: "Durata",
      reading_speed: "Velocità di lettura",
      too_many_lines: "Righe per sottotitolo"
    },
    findingNames: {
      overlap: "Si sovrappone al precedente",
      empty: "Sottotitolo vuoto",
      past_media: "Termina dopo il media",
      line_too_long: "Riga troppo lunga",
      short_gap: "Distacco troppo breve",
      duration: "Durata fuori intervallo",
      reading_speed: "Velocità di lettura troppo alta",
      too_many_lines: "Troppe righe"
    },
    draftErrors: {
      "name-required": "Dai un nome al profilo.",
      "name-too-long": "Il nome non può superare {max} caratteri.",
      "name-slash": "Il nome non ammette barre: finisce dentro il rapporto che mandi al tuo cliente.",
      "characters-per-line": "I caratteri per riga devono essere un numero intero tra {min} e {max}.",
      lines: "Le righe per sottotitolo devono essere un numero intero tra {min} e {max}.",
      "duration-minimum": "La durata minima deve essere di almeno {min} ms.",
      "duration-order": "La durata massima non può essere inferiore a quella minima.",
      "duration-maximum": "La durata massima non può superare i {max} secondi.",
      "reading-speed": "La velocità di lettura deve essere tra {min} e {max} caratteri al secondo.",
      gap: "L'intervallo deve essere un numero intero tra {min} e {max} ms."
    },
    reportTitle: "Verifica di consegna",
    reportIntro: "Misurato con il profilo qui sotto. Cambiare profilo rimisura e non tocca i tuoi sottotitoli.",
    profileLabel: "Profilo",
    measuring: "Misurazione…",
    measureFailed: "Non è stato possibile misurare i sottotitoli.",
    blockingCount: "{n} non conformità",
    advisoryCount: "{n} consiglio/i",
    cleanTitle: "Con questo profilo non c'è nulla da segnalare.",
    openReport: "Vedi rapporto",
    closeReport: "Chiudi",
    cuesExamined: "{n} sottotitolo/i misurato/i",
    issuesHeading: "Rilievi",
    columnCue: "N.",
    columnIn: "IN",
    columnIssue: "Rilievo",
    columnMeasured: "Misurato",
    columnLimit: "Limite",
    columnSeverity: "Gravità",
    goToCue: "Vai al sottotitolo {n}",
    notCheckedHeading: "Che cosa non ha controllato questo rapporto",
    uncheckedCodes: "Spento in questo profilo:",
    unverifiableCodes: "Il profilo lo chiedeva, ma mancava il dato per misurarlo:",
    caveatsHeading: "Leggilo prima di inviarlo",
    caveats: {
      "limits-not-contractual": "I limiti sono un punto di partenza, non lo standard di nessuno: confrontali con la scheda tecnica del tuo cliente.",
      "reading-speed-tolerance": "La velocità di lettura viene segnalata oltre {limit} cps più una tolleranza di {n} cps, perciò un sottotitolo appena sopra il limite non compare.",
      "checks-disabled": "Questo profilo spegne dei controlli. Un rapporto pulito non significa che quelle regole siano rispettate.",
      "checks-unverifiable": "Alcuni controlli non si sono potuti fare perché mancava il dato.",
      "frame-rate-unknown": "La frequenza dei fotogrammi non si conosce, quindi i tempi sono in ore:minuti:secondi,millisecondi e non in timecode."
    },
    exportCsv: "Esporta CSV",
    exportPdf: "Esporta PDF",
    exporting: "Esportazione…",
    exportSaved: "Salvato come {name}",
    showingFirst: "Sono mostrati i primi {n} rilievi. Il rapporto esportato li contiene tutti.",
    exportFailed: "Non è stato possibile esportare il rapporto."
  },
  pt: {
    tab: "QC de entrega",
    title: "Perfis de entrega",
    intro: "Um perfil são os limites que o seu cliente pediu. Escolher um volta a medir as legendas; nunca as reescreve.",
    notContractual: "Estes limites são um ponto de partida, não a norma de ninguém. Confira-os com a folha de especificação do seu cliente antes de entregar.",
    linesNote: "As linhas por legenda são medidas: uma legenda com mais linhas do que o perfil admite vira uma ocorrência. Mudar o número volta a medir e nunca reescreve suas legendas.",
    unavailable: "Os perfis são guardados pelo aplicativo de desktop. Nesta janela não estão disponíveis.",
    discarded: "{n} perfil(is) guardado(s) não puderam ser lidos e ficaram de fora. Um perfil com um limite ilegível mediria outra coisa sem avisar.",
    storeCorrupt: "O arquivo onde ficam seus perfis está danificado e não pôde ser lido, então só aparecem os de fábrica. Seu arquivo não é apagado: fica como está, e o próximo perfil que você salvar o afasta com a data no nome.",
    storeUnavailable: "Agora mesmo não foi possível ler seus perfis salvos: pode ser que um antivírus ou um agente de backup esteja com o arquivo aberto. Eles continuam lá, então não os refaça; volte a esta aba daqui a pouco.",
    factoryNames: {
      "factory-default": "Padrão",
      "factory-strict": "Estrito",
      "factory-structural": "Só estrutura"
    },
    factoryBadge: "De fábrica",
    userBadge: "Seu",
    inUse: "Em uso",
    use: "Usar este perfil",
    factoryLocked: "Os perfis de fábrica não se editam, para que signifiquem o mesmo em qualquer computador. Duplique um para ajustá-lo.",
    duplicate: "Duplicar",
    edit: "Editar",
    remove: "Excluir",
    removeTitle: "Excluir este perfil?",
    removeBody: "“{name}” desaparece deste computador. Os relatórios já exportados mantêm os limites com que foram medidos.",
    cancel: "Cancelar",
    save: "Salvar perfil",
    saving: "Salvando…",
    newTitle: "Perfil novo",
    editTitle: "Editar perfil",
    basedOn: "Copiado de “{name}”.",
    nameLabel: "Nome",
    copySuffix: "{name} (cópia)",
    limitsHeading: "Limites",
    checksHeading: "O que significa aqui cada verificação",
    checksHint: "Descumprimento é o arquivo voltar. Sugestão é uma nota editorial: entrega-se e conversa-se. Não verificado é que este perfil não olha, e o relatório lista o que ficou desligado.",
    noUserProfiles: "Você ainda não tem perfis próprios. Duplique um de fábrica para começar.",
    limitNames: {
      maxCharactersPerLine: "Caracteres por linha",
      maxLines: "Linhas por legenda",
      minDurationMs: "Duração mínima",
      maxDurationMs: "Duração máxima",
      maxCharactersPerSecond: "Velocidade de leitura",
      minGapMs: "Intervalo entre legendas"
    },
    notMeasuredTag: "não é medido",
    unitCharacters: "caracteres",
    unitLines: "linhas",
    unitSeconds: "s",
    unitMilliseconds: "ms",
    unitCps: "cps",
    severityNames: {
      blocking: "Descumprimento",
      advisory: "Sugestão",
      off: "Não verificado"
    },
    codeNames: {
      overlap: "Sobreposição",
      empty: "Legenda vazia",
      past_media: "Termina depois do vídeo",
      line_too_long: "Comprimento da linha",
      short_gap: "Intervalo entre legendas",
      duration: "Duração",
      reading_speed: "Velocidade de leitura",
      too_many_lines: "Linhas por legenda"
    },
    findingNames: {
      overlap: "Sobrepõe-se à legenda anterior",
      empty: "Legenda vazia",
      past_media: "Termina depois do média",
      line_too_long: "Linha demasiado longa",
      short_gap: "Intervalo insuficiente",
      duration: "Duração fora do intervalo",
      reading_speed: "Velocidade de leitura alta",
      too_many_lines: "Demasiadas linhas"
    },
    draftErrors: {
      "name-required": "Dê um nome ao perfil.",
      "name-too-long": "O nome não pode passar de {max} caracteres.",
      "name-slash": "O nome não aceita barras: ele vai dentro do relatório que você envia ao seu cliente.",
      "characters-per-line": "Os caracteres por linha devem ser um número inteiro entre {min} e {max}.",
      lines: "As linhas por legenda devem ser um número inteiro entre {min} e {max}.",
      "duration-minimum": "A duração mínima deve ser de pelo menos {min} ms.",
      "duration-order": "A duração máxima não pode ser menor que a mínima.",
      "duration-maximum": "A duração máxima não pode passar de {max} segundos.",
      "reading-speed": "A velocidade de leitura deve ficar entre {min} e {max} caracteres por segundo.",
      gap: "O intervalo deve ser um número inteiro entre {min} e {max} ms."
    },
    reportTitle: "Verificação de entrega",
    reportIntro: "Medido com o perfil abaixo. Trocar de perfil volta a medir e não mexe nas suas legendas.",
    profileLabel: "Perfil",
    measuring: "Medindo…",
    measureFailed: "Não foi possível medir as legendas.",
    blockingCount: "{n} descumprimento(s)",
    advisoryCount: "{n} sugestão(ões)",
    cleanTitle: "Com este perfil não há nada marcado.",
    openReport: "Ver relatório",
    closeReport: "Fechar",
    cuesExamined: "{n} legenda(s) medida(s)",
    issuesHeading: "Ocorrências",
    columnCue: "N.º",
    columnIn: "Entrada",
    columnIssue: "Ocorrência",
    columnMeasured: "Medido",
    columnLimit: "Limite",
    columnSeverity: "Gravidade",
    goToCue: "Ir para a legenda {n}",
    notCheckedHeading: "O que este relatório não verificou",
    uncheckedCodes: "Desligado neste perfil:",
    unverifiableCodes: "O perfil pedia, mas faltou o dado para medir:",
    caveatsHeading: "Leia antes de enviar",
    caveats: {
      "limits-not-contractual": "Os limites são um ponto de partida, não a norma de ninguém: confira-os com a folha de especificação do seu cliente.",
      "reading-speed-tolerance": "A velocidade de leitura é marcada acima de {limit} cps mais uma tolerância de {n} cps, então uma legenda pouco acima do limite não aparece.",
      "checks-disabled": "Este perfil desliga verificações. Um relatório limpo não significa que essas regras foram cumpridas.",
      "checks-unverifiable": "Algumas verificações não puderam ser feitas porque faltou o dado.",
      "frame-rate-unknown": "A cadência é desconhecida, então os tempos vão em horas:minutos:segundos,milissegundos e não em timecode."
    },
    exportCsv: "Exportar CSV",
    exportPdf: "Exportar PDF",
    exporting: "Exportando…",
    exportSaved: "Salvo como {name}",
    showingFirst: "São mostradas as primeiras {n} ocorrências. O relatório exportado traz todas.",
    exportFailed: "Não foi possível exportar o relatório."
  },
  ja: {
    tab: "納品チェック",
    title: "納品プロファイル",
    intro: "プロファイルとは、取引先が指定した基準値のことです。選び直すと字幕を測り直すだけで、字幕そのものは書き換えません。",
    notContractual: "この基準値は出発点であり、どこかの規格そのものではありません。納品前に取引先の仕様書と必ず照合してください。",
    linesNote: "1字幕あたりの行数も測定します。プロファイルが許す行数を超える字幕は指摘になります。数値を変えると測り直すだけで、字幕を組み直すことはありません。",
    unavailable: "プロファイルはデスクトップ版が保存します。このウィンドウでは利用できません。",
    discarded: "保存済みプロファイル {n} 件は読み取れなかったため除外しました。基準値が読めないプロファイルは、黙って別のものを測ってしまいます。",
    storeCorrupt: "プロファイルを保存しているファイルが壊れていて読み取れませんでした。いまは標準のものだけを表示しています。ファイルは削除しません。そのまま残し、次にプロファイルを保存したときに日付を付けた名前で退避します。",
    storeUnavailable: "保存済みのプロファイルをいま読み取れませんでした。ウイルス対策ソフトやバックアップがファイルを開いている可能性があります。プロファイルは残っているので作り直さないでください。少ししてからこのタブをもう一度開いてください。",
    factoryNames: {
      "factory-default": "標準",
      "factory-strict": "厳格",
      "factory-structural": "構造のみ"
    },
    factoryBadge: "標準",
    userBadge: "自分の",
    inUse: "使用中",
    use: "このプロファイルを使う",
    factoryLocked: "標準プロファイルはどの環境でも同じ意味になるよう編集できません。調整するには複製してください。",
    duplicate: "複製",
    edit: "編集",
    remove: "削除",
    removeTitle: "このプロファイルを削除しますか？",
    removeBody: "「{name}」はこのコンピューターから消えます。書き出し済みのレポートは、測定時の基準値をそのまま保持します。",
    cancel: "キャンセル",
    save: "プロファイルを保存",
    saving: "保存中…",
    newTitle: "新しいプロファイル",
    editTitle: "プロファイルを編集",
    basedOn: "「{name}」から複製しました。",
    nameLabel: "名前",
    copySuffix: "{name}（コピー）",
    limitsHeading: "基準値",
    checksHeading: "各チェックの意味",
    checksHint: "「不適合」は差し戻しになる項目です。「参考」は編集上の指摘で、納品したうえで相談します。「未確認」はこのプロファイルが見ない項目で、切った項目はレポートに列挙されます。",
    noUserProfiles: "自分のプロファイルはまだありません。標準のものを複製して始めてください。",
    limitNames: {
      maxCharactersPerLine: "1行の文字数",
      maxLines: "1字幕の行数",
      minDurationMs: "最短表示時間",
      maxDurationMs: "最長表示時間",
      maxCharactersPerSecond: "読字速度",
      minGapMs: "字幕間の間隔"
    },
    notMeasuredTag: "未測定",
    unitCharacters: "文字",
    unitLines: "行",
    unitSeconds: "秒",
    unitMilliseconds: "ミリ秒",
    unitCps: "文字/秒",
    severityNames: {
      blocking: "不適合",
      advisory: "参考",
      off: "未確認"
    },
    codeNames: {
      overlap: "重なり",
      empty: "空の字幕",
      past_media: "動画終了後まで続く",
      line_too_long: "行の長さ",
      short_gap: "字幕間の間隔",
      duration: "表示時間",
      reading_speed: "読字速度",
      too_many_lines: "1字幕の行数"
    },
    findingNames: {
      overlap: "前の字幕と重なっている",
      empty: "字幕が空",
      past_media: "動画の終了後に終わる",
      line_too_long: "行が長すぎる",
      short_gap: "間隔が狭すぎる",
      duration: "表示時間が範囲外",
      reading_speed: "読み速度が速すぎる",
      too_many_lines: "行数が多すぎる"
    },
    draftErrors: {
      "name-required": "プロファイルに名前を付けてください。",
      "name-too-long": "名前は {max} 文字までです。",
      "name-slash": "名前にスラッシュは使えません。取引先に送るレポートに入る項目です。",
      "characters-per-line": "1行の文字数は {min} から {max} までの整数にしてください。",
      lines: "1字幕の行数は {min} から {max} までの整数にしてください。",
      "duration-minimum": "最短表示時間は {min} ミリ秒以上にしてください。",
      "duration-order": "最長表示時間を最短表示時間より短くはできません。",
      "duration-maximum": "最長表示時間は {max} 秒までです。",
      "reading-speed": "読字速度は毎秒 {min} 文字から {max} 文字の範囲にしてください。",
      gap: "間隔は {min} から {max} ミリ秒までの整数にしてください。"
    },
    reportTitle: "納品チェック",
    reportIntro: "下のプロファイルで測定しています。プロファイルを変えると測り直すだけで、字幕には手を触れません。",
    profileLabel: "プロファイル",
    measuring: "測定中…",
    measureFailed: "字幕を測定できませんでした。",
    blockingCount: "不適合 {n} 件",
    advisoryCount: "参考 {n} 件",
    cleanTitle: "このプロファイルでは指摘はありません。",
    openReport: "レポートを見る",
    closeReport: "閉じる",
    cuesExamined: "字幕 {n} 件を測定",
    issuesHeading: "指摘",
    columnCue: "番号",
    columnIn: "IN",
    columnIssue: "指摘",
    columnMeasured: "実測",
    columnLimit: "基準",
    columnSeverity: "区分",
    goToCue: "字幕 {n} へ移動",
    notCheckedHeading: "このレポートが確認していないこと",
    uncheckedCodes: "このプロファイルで切っている項目：",
    unverifiableCodes: "プロファイルは要求したが、測るためのデータがなかった項目：",
    caveatsHeading: "送る前にお読みください",
    caveats: {
      "limits-not-contractual": "基準値は出発点であり、どこかの規格そのものではありません。取引先の仕様書と照合してください。",
      "reading-speed-tolerance": "読字速度は毎秒 {limit} 文字に許容幅 {n} 文字/秒を加えた値を超えたときに指摘します。基準をわずかに超えた字幕は載りません。",
      "checks-disabled": "このプロファイルは一部のチェックを切っています。指摘ゼロは、その規則を満たした証明にはなりません。",
      "checks-unverifiable": "データが足りず、実行できなかったチェックがあります。",
      "frame-rate-unknown": "フレームレートが不明なため、時刻はタイムコードではなく時:分:秒,ミリ秒で表示しています。"
    },
    exportCsv: "CSV を書き出す",
    exportPdf: "PDF を書き出す",
    exporting: "書き出し中…",
    exportSaved: "{name} として保存しました",
    showingFirst: "最初の {n} 件のみ表示しています。書き出したレポートにはすべて含まれます。",
    exportFailed: "レポートを書き出せませんでした。"
  },
  ko: {
    tab: "납품 검수",
    title: "납품 프로파일",
    intro: "프로파일은 고객사가 요구한 기준값입니다. 프로파일을 바꾸면 자막을 다시 측정할 뿐, 자막을 고쳐 쓰지는 않습니다.",
    notContractual: "이 기준값은 출발점일 뿐 어떤 규격 그 자체가 아닙니다. 납품 전에 고객사의 사양서와 대조하세요.",
    linesNote: "자막당 줄 수도 측정합니다. 프로파일이 허용하는 줄 수를 넘는 자막은 지적 사항이 됩니다. 값을 바꾸면 다시 측정할 뿐, 자막을 다시 배치하지는 않습니다.",
    unavailable: "프로파일은 데스크톱 앱이 저장합니다. 이 창에서는 사용할 수 없습니다.",
    discarded: "저장된 프로파일 {n}개를 읽을 수 없어 제외했습니다. 기준값을 읽을 수 없는 프로파일은 아무 말 없이 다른 것을 측정하게 됩니다.",
    storeCorrupt: "프로파일을 저장하는 파일이 손상되어 읽지 못했습니다. 지금은 기본 제공 프로파일만 표시합니다. 파일은 지우지 않습니다. 그대로 두었다가 다음에 프로파일을 저장할 때 날짜를 붙인 이름으로 옮겨 둡니다.",
    storeUnavailable: "지금은 저장된 프로파일을 읽지 못했습니다. 백신이나 백업 프로그램이 파일을 열어 두었을 수 있습니다. 프로파일은 그대로 있으니 다시 만들지 마시고, 잠시 뒤에 이 탭을 다시 열어 보세요.",
    factoryNames: {
      "factory-default": "기본",
      "factory-strict": "엄격",
      "factory-structural": "구조만"
    },
    factoryBadge: "기본 제공",
    userBadge: "내 것",
    inUse: "사용 중",
    use: "이 프로파일 사용",
    factoryLocked: "기본 제공 프로파일은 어느 컴퓨터에서나 같은 뜻이 되도록 편집할 수 없습니다. 조정하려면 복제하세요.",
    duplicate: "복제",
    edit: "편집",
    remove: "삭제",
    removeTitle: "이 프로파일을 삭제할까요?",
    removeBody: "‘{name}’이(가) 이 컴퓨터에서 사라집니다. 이미 내보낸 보고서는 측정 당시의 기준값을 그대로 유지합니다.",
    cancel: "취소",
    save: "프로파일 저장",
    saving: "저장 중…",
    newTitle: "새 프로파일",
    editTitle: "프로파일 편집",
    basedOn: "‘{name}’에서 복제했습니다.",
    nameLabel: "이름",
    copySuffix: "{name} (사본)",
    limitsHeading: "기준값",
    checksHeading: "각 검사의 의미",
    checksHint: "‘위반’은 파일이 반려되는 항목입니다. ‘참고’는 편집상의 의견으로, 납품하고 협의합니다. ‘검사 안 함’은 이 프로파일이 보지 않는 항목이며, 끈 항목은 보고서에 모두 나열됩니다.",
    noUserProfiles: "아직 내 프로파일이 없습니다. 기본 제공 프로파일을 복제해 시작하세요.",
    limitNames: {
      maxCharactersPerLine: "한 줄 글자 수",
      maxLines: "자막당 줄 수",
      minDurationMs: "최소 표시 시간",
      maxDurationMs: "최대 표시 시간",
      maxCharactersPerSecond: "읽기 속도",
      minGapMs: "자막 간 간격"
    },
    notMeasuredTag: "측정 안 함",
    unitCharacters: "자",
    unitLines: "줄",
    unitSeconds: "초",
    unitMilliseconds: "밀리초",
    unitCps: "자/초",
    severityNames: {
      blocking: "위반",
      advisory: "참고",
      off: "검사 안 함"
    },
    codeNames: {
      overlap: "겹침",
      empty: "빈 자막",
      past_media: "영상이 끝난 뒤까지 이어짐",
      line_too_long: "줄 길이",
      short_gap: "자막 간 간격",
      duration: "표시 시간",
      reading_speed: "읽기 속도",
      too_many_lines: "자막당 줄 수"
    },
    findingNames: {
      overlap: "이전 자막과 겹침",
      empty: "자막이 비어 있음",
      past_media: "영상이 끝난 뒤 종료",
      line_too_long: "줄이 너무 김",
      short_gap: "간격이 너무 좁음",
      duration: "표시 시간이 범위를 벗어남",
      reading_speed: "읽기 속도가 너무 빠름",
      too_many_lines: "줄 수가 너무 많음"
    },
    draftErrors: {
      "name-required": "프로파일 이름을 입력하세요.",
      "name-too-long": "이름은 {max}자를 넘을 수 없습니다.",
      "name-slash": "이름에는 슬래시를 쓸 수 없습니다. 고객사에 보내는 보고서에 들어가는 항목입니다.",
      "characters-per-line": "한 줄 글자 수는 {min}에서 {max} 사이의 정수여야 합니다.",
      lines: "자막당 줄 수는 {min}에서 {max} 사이의 정수여야 합니다.",
      "duration-minimum": "최소 표시 시간은 {min}밀리초 이상이어야 합니다.",
      "duration-order": "최대 표시 시간을 최소 표시 시간보다 짧게 둘 수 없습니다.",
      "duration-maximum": "최대 표시 시간은 {max}초를 넘을 수 없습니다.",
      "reading-speed": "읽기 속도는 초당 {min}자에서 {max}자 사이여야 합니다.",
      gap: "간격은 {min}에서 {max}밀리초 사이의 정수여야 합니다."
    },
    reportTitle: "납품 검수",
    reportIntro: "아래 프로파일로 측정했습니다. 프로파일을 바꾸면 다시 측정할 뿐 자막은 건드리지 않습니다.",
    profileLabel: "프로파일",
    measuring: "측정 중…",
    measureFailed: "자막을 측정하지 못했습니다.",
    blockingCount: "위반 {n}건",
    advisoryCount: "참고 {n}건",
    cleanTitle: "이 프로파일에서는 지적된 항목이 없습니다.",
    openReport: "보고서 보기",
    closeReport: "닫기",
    cuesExamined: "자막 {n}개 측정",
    issuesHeading: "지적 사항",
    columnCue: "번호",
    columnIn: "IN",
    columnIssue: "지적 사항",
    columnMeasured: "측정값",
    columnLimit: "기준값",
    columnSeverity: "구분",
    goToCue: "{n}번 자막으로 이동",
    notCheckedHeading: "이 보고서가 확인하지 않은 것",
    uncheckedCodes: "이 프로파일에서 끈 항목:",
    unverifiableCodes: "프로파일은 요구했지만 측정할 데이터가 없던 항목:",
    caveatsHeading: "보내기 전에 읽어 주세요",
    caveats: {
      "limits-not-contractual": "기준값은 출발점일 뿐 어떤 규격 그 자체가 아닙니다. 고객사의 사양서와 대조하세요.",
      "reading-speed-tolerance": "읽기 속도는 초당 {limit}자에 허용치 {n}자/초를 더한 값을 넘을 때 지적합니다. 기준을 아슬아슬하게 넘긴 자막은 목록에 없습니다.",
      "checks-disabled": "이 프로파일은 일부 검사를 끕니다. 지적이 없다고 해서 그 규칙을 지켰다는 뜻은 아닙니다.",
      "checks-unverifiable": "데이터가 없어 수행하지 못한 검사가 있습니다.",
      "frame-rate-unknown": "프레임 레이트를 알 수 없어 시간을 타임코드가 아닌 시:분:초,밀리초로 표시합니다."
    },
    exportCsv: "CSV 내보내기",
    exportPdf: "PDF 내보내기",
    exporting: "내보내는 중…",
    exportSaved: "{name}(으)로 저장했습니다",
    showingFirst: "처음 {n}건만 표시합니다. 내보낸 보고서에는 전부 들어 있습니다.",
    exportFailed: "보고서를 내보내지 못했습니다."
  },
  zh: {
    tab: "交付质检",
    title: "交付配置",
    intro: "配置就是客户要求的各项上限。切换配置只会重新测量字幕，绝不会改写字幕。",
    notContractual: "这些数值只是起点，并非任何机构的规范。交付前请与客户的技术规格表逐条核对。",
    linesNote: "每条字幕的行数也会测量：行数超过配置允许值的字幕即为问题。改动这个数值只是重新测量，绝不会重新排版你的字幕。",
    unavailable: "配置由桌面版保存，此窗口无法使用。",
    discarded: "有 {n} 个已保存的配置无法读取，已被排除。数值读不出来的配置会在无声无息中测量成另一回事。",
    storeCorrupt: "保存配置的文件已损坏，读不出来，因此这里只列出内置配置。你的文件不会被删除：它原样保留，等你下次保存配置时会以带日期的名字挪到一旁。",
    storeUnavailable: "刚才读不到你保存的配置：可能是杀毒软件或备份程序正打开着这个文件。配置仍然还在，不要重新建一遍；过一会儿再回到这个标签页看看。",
    factoryNames: {
      "factory-default": "默认",
      "factory-strict": "严格",
      "factory-structural": "仅结构"
    },
    factoryBadge: "内置",
    userBadge: "自建",
    inUse: "使用中",
    use: "使用此配置",
    factoryLocked: "内置配置不可编辑，这样它在任何电脑上含义都一致。需要调整请先复制一份。",
    duplicate: "复制",
    edit: "编辑",
    remove: "删除",
    removeTitle: "删除此配置？",
    removeBody: "“{name}”将从这台电脑上消失。已导出的报告仍保留当时测量所用的数值。",
    cancel: "取消",
    save: "保存配置",
    saving: "正在保存…",
    newTitle: "新建配置",
    editTitle: "编辑配置",
    basedOn: "复制自“{name}”。",
    nameLabel: "名称",
    copySuffix: "{name}（副本）",
    limitsHeading: "上限",
    checksHeading: "这里每项检查的含义",
    checksHint: "“不合格”意味着文件会被退回；“建议”是编辑层面的意见，可以交付后再商量；“不检查”表示此配置不看该项，报告会列出所有被关闭的检查。",
    noUserProfiles: "你还没有自己的配置。复制一个内置配置即可开始。",
    limitNames: {
      maxCharactersPerLine: "每行字数",
      maxLines: "每条字幕行数",
      minDurationMs: "最短时长",
      maxDurationMs: "最长时长",
      maxCharactersPerSecond: "阅读速度",
      minGapMs: "字幕间隔"
    },
    notMeasuredTag: "不测量",
    unitCharacters: "个字符",
    unitLines: "行",
    unitSeconds: "秒",
    unitMilliseconds: "毫秒",
    unitCps: "字符/秒",
    severityNames: {
      blocking: "不合格",
      advisory: "建议",
      off: "不检查"
    },
    codeNames: {
      overlap: "重叠",
      empty: "空字幕",
      past_media: "结束时间超过视频",
      line_too_long: "单行长度",
      short_gap: "字幕间隔",
      duration: "时长",
      reading_speed: "阅读速度",
      too_many_lines: "每条字幕行数"
    },
    findingNames: {
      overlap: "与上一条字幕重叠",
      empty: "字幕为空",
      past_media: "结束时间超过媒体",
      line_too_long: "单行过长",
      short_gap: "间隔过近",
      duration: "时长超出范围",
      reading_speed: "阅读速度过快",
      too_many_lines: "行数过多"
    },
    draftErrors: {
      "name-required": "请给配置起个名字。",
      "name-too-long": "名称不能超过 {max} 个字符。",
      "name-slash": "名称不能包含斜杠：它会出现在你发给客户的报告里。",
      "characters-per-line": "每行字数必须是 {min} 到 {max} 之间的整数。",
      lines: "每条字幕行数必须是 {min} 到 {max} 之间的整数。",
      "duration-minimum": "最短时长至少为 {min} 毫秒。",
      "duration-order": "最长时长不能小于最短时长。",
      "duration-maximum": "最长时长不能超过 {max} 秒。",
      "reading-speed": "阅读速度必须在每秒 {min} 到 {max} 个字符之间。",
      gap: "间隔必须是 {min} 到 {max} 毫秒之间的整数。"
    },
    reportTitle: "交付检查",
    reportIntro: "按下面的配置测量。切换配置只是重新测量，不会改动你的字幕。",
    profileLabel: "配置",
    measuring: "正在测量…",
    measureFailed: "无法测量这些字幕。",
    blockingCount: "{n} 项不合格",
    advisoryCount: "{n} 项建议",
    cleanTitle: "按此配置没有任何问题。",
    openReport: "查看报告",
    closeReport: "关闭",
    cuesExamined: "已测量 {n} 条字幕",
    issuesHeading: "问题清单",
    columnCue: "序号",
    columnIn: "入点",
    columnIssue: "问题",
    columnMeasured: "实测",
    columnLimit: "上限",
    columnSeverity: "等级",
    goToCue: "跳到第 {n} 条字幕",
    notCheckedHeading: "本报告未检查的内容",
    uncheckedCodes: "此配置已关闭：",
    unverifiableCodes: "配置要求检查，但缺少测量所需的数据：",
    caveatsHeading: "发送前请先阅读",
    caveats: {
      "limits-not-contractual": "这些数值只是起点，并非任何机构的规范：请与客户的技术规格表核对。",
      "reading-speed-tolerance": "阅读速度在每秒 {limit} 个字符再加 {n} 字符/秒的容差之上才会标记，所以刚刚超过上限的字幕不会出现在清单里。",
      "checks-disabled": "此配置关闭了部分检查。报告干净并不代表那些规则已经满足。",
      "checks-unverifiable": "有些检查因为缺少数据而无法进行。",
      "frame-rate-unknown": "帧率未知，因此时间以时:分:秒,毫秒显示，而不是时间码。"
    },
    exportCsv: "导出 CSV",
    exportPdf: "导出 PDF",
    exporting: "正在导出…",
    exportSaved: "已保存为 {name}",
    showingFirst: "仅显示前 {n} 条问题。导出的报告包含全部内容。",
    exportFailed: "无法导出报告。"
  }
};
