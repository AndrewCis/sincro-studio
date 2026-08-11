import { qcReportRows } from "../../../packages/subtitle-core/src/qc-report.js";
import type { QcCode, QcReport, QcReportCaveat } from "../../../packages/subtitle-core/src/index.js";

/**
 * El informe de QC como documento legible (P1-14). Función pura: no toca disco, red ni Electron.
 *
 * Existe aparte de `qc-pdf.ts` por lo de siempre: lo que importa `electron` no se puede cargar en la
 * suite, y el escapado del texto de un cue es justo lo que hay que poder probar. Aquí se decide qué
 * dice el documento; allí sólo se imprime.
 *
 * **De dónde salen los datos.** De `qcReportRows`, la misma función que produce el CSV. No es
 * comodidad: es la garantía de que el archivo automatizable y el archivo legible dicen lo mismo, en
 * el mismo orden y con los números formateados igual. Si el PDF recorriera el modelo por su cuenta,
 * el día que alguien añada una fila al CSV el documento que el cliente lee se quedaría sin ella y
 * nadie se enteraría. Lo único que se añade aquí es la traducción de las claves y la maquetación.
 */

/**
 * Los nueve idiomas de la interfaz.
 *
 * Se declara aquí y no se importa de `apps/ui`: el proceso principal no puede depender del renderer
 * —se compila y se ejecuta aparte— y el idioma llega como una cadena por el puente. Los valores son
 * los mismos que `UiLanguage` a propósito; si la interfaz añadiera uno, aquí caería en el
 * predeterminado en vez de romperse.
 */
export type QcPdfLanguage = "en" | "es" | "de" | "fr" | "it" | "pt" | "ja" | "ko" | "zh";

/** Español: es el idioma en el que está escrito el programa y el que menos sorprende como respaldo. */
const FALLBACK_LANGUAGE: QcPdfLanguage = "es";

/**
 * Cuántas incidencias entran en el PDF.
 *
 * Un documento con cien mil filas no es un documento: es un archivo que ningún cliente abre y que
 * puede dejar la aplicación minutos imprimiendo. Se recorta y **se dice en el propio PDF**, con el
 * recuento completo a la vista, y el CSV sigue llevándolas todas.
 */
export const QC_PDF_MAXIMUM_ISSUES = 2_000;

/** Ancho de un texto de cue dentro de la tabla. Recortar más de esto no aporta y descuadra la hoja. */
const MAXIMUM_CELL_TEXT = 300;

/**
 * Caracteres de control que no significan nada en un subtítulo: los C0 menos el tabulador, el salto
 * de línea y el retorno —que sí aparecen en un cue de dos líneas y son válidos donde acaban—, más el
 * DEL. Un SRT ajeno puede traerlos, y un NUL crudo hace que varias herramientas traten el archivo
 * entregado como binario.
 */
const CONTROL_CHARACTERS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/gu;

/**
 * Escapa texto para meterlo en el HTML del informe.
 *
 * El texto de un cue lo escribe el usuario o llega de un SRT ajeno y termina **dentro de un HTML que
 * se carga en una ventana**. Un subtítulo que contenga `<script>` o `</style>` no puede ejecutar
 * nada ni cerrar el documento antes de tiempo, así que se escapa el juego completo: escapar `<`
 * basta para que ninguna etiqueta se abra, y las comillas y el ampersand evitan además que un texto
 * se escape de un atributo o produzca una entidad que no estaba.
 *
 * Los caracteres de control se sustituyen por U+FFFD **uno a uno y no se borran**: el analizador de
 * HTML ya convierte el NUL en U+FFFD, así que el documento dice lo mismo, pero el archivo deja de
 * llevar bytes que ningún visor sabe enseñar. Se sustituye en vez de quitar porque el informe
 * publica la medida al lado del texto: borrar caracteres dejaría una línea de «43 caracteres» con 40
 * a la vista, y el cliente que los cuente encontraría dos verdades en el mismo documento.
 *
 * Es la primera de tres barreras, no la única: la ventana del informe se abre sin JavaScript y el
 * documento lleva una CSP que prohíbe cualquier origen. Una sola barrera para un documento que sale
 * de la máquina del usuario es poca.
 */
export function escapeHtml(value: string): string {
  return value
    .replace(CONTROL_CHARACTERS, "\uFFFD")
    .replace(/&/gu, "&amp;")
    .replace(/</gu, "&lt;")
    .replace(/>/gu, "&gt;")
    .replace(/"/gu, "&quot;")
    .replace(/'/gu, "&#39;");
}

/**
 * Traduce una clave que llega dentro del informe.
 *
 * Se busca con `Object.hasOwn` y no indexando directamente: `copy.caveats["toString"]` devuelve la
 * función heredada de `Object.prototype`, el `??` no salta porque no es `undefined` y `escapeHtml`
 * recibiría una función —`value.replace is not a function`, la exportación entera muerta—. El
 * validador del proceso principal es quien tiene que cerrar el origen, pero este documento se
 * entrega a un cliente: antes imprimir la clave técnica que reventar al exportar.
 */
function translated(labels: Record<string, string>, key: string): string {
  return Object.hasOwn(labels, key) ? labels[key] ?? key : key;
}

/**
 * Normaliza lo que llegue —`es-EC`, `ZH`, `pt-BR`— al idioma del documento.
 *
 * **Con `Object.hasOwn` y nunca con `in`**, por lo mismo que los cuatro juegos cerrados de
 * `validation.ts`: `in` recorre la cadena de prototipos y el idioma no es un juego cerrado al llegar
 * aquí —`validateQcExportRequest` sólo exige que `interfaceLanguage` sea una cadena de hasta 35
 * caracteres—. Con `in`, `constructor` pasaba por idioma, `QC_PDF_COPY.constructor` devolvía la
 * función `Object` y exportar el PDF moría con «Cannot convert undefined or null to object» en vez de
 * caer al respaldo. Era el quinto sitio con el mismo defecto y el único que se entrega a un cliente.
 */
export function qcPdfLanguage(value: string): QcPdfLanguage {
  const base = value.toLowerCase().split(/[-_]/u, 1)[0] ?? "";
  return Object.hasOwn(QC_PDF_COPY, base) ? base as QcPdfLanguage : FALLBACK_LANGUAGE;
}

interface QcPdfCopy {
  title: string;
  document: string;
  profile: string;
  origin: string;
  originFactory: string;
  originUser: string;
  generatedAt: string;
  timecodes: string;
  frameRate: string;
  cueCount: string;
  mediaDuration: string;
  blockingCount: string;
  advisoryCount: string;
  blocking: string;
  advisory: string;
  statusOff: string;
  statusUnverifiable: string;
  limitsHeading: string;
  checksHeading: string;
  caveatsHeading: string;
  issuesHeading: string;
  noIssues: string;
  columnSeverity: string;
  columnCue: string;
  columnIn: string;
  columnOut: string;
  columnIssue: string;
  columnMeasured: string;
  columnLimit: string;
  columnText: string;
  characters: string;
  /**
   * Unidad de lo que se mide por líneas: el límite `max_lines` y la incidencia `too_many_lines`. Sin
   * ella la fila del límite salía como «2» a secas al lado de un «42 caracteres», y quien leyera el
   * documento tenía que adivinar de qué eran esos dos.
   */
  lines: string;
  /** `{shown}` y `{total}`: cuántas incidencias caben y cuántas hay. */
  truncated: string;
  footer: string;
  /**
   * Cómo se nombra **la comprobación**: «Líneas por subtítulo», no «Demasiadas líneas».
   *
   * Es el registro de la dimensión y por eso va en la tabla «qué se comprobó», donde cada fila dice
   * si esa regla se miró o no. Ahí no hay ningún defecto que nombrar: «Demasiadas líneas · No
   * comprobado» afirma que se dejó de mirar el defecto, no la regla, y encima contradice la fila del
   * límite que el cliente acaba de leer dos centímetros más arriba.
   *
   * Las palabras son las de `codeNames` en `apps/ui/src/qc-i18n.ts` **verbatim**, por lo mismo que
   * `findingNames`: la lista de «lo que no se comprobó» de la ventana y esta tabla nombran la misma
   * cosa, y el usuario compara la pantalla con el PDF que acaba de exportar.
   */
  codeNames: Record<QcCode, string>;
  /**
   * Cómo se nombra **el hallazgo sobre un cue concreto**: «Demasiadas líneas». Va en la columna
   * «Incidencia», que es donde el documento contesta qué le pasa a este subtítulo.
   *
   * `QcCode`, no `SubtitleWarningCode`: el reporte puntúa también los códigos que sólo existen en él
   * —`too_many_lines`— y con la unión corta un código nuevo saldría en el PDF del cliente con su
   * nombre técnico en inglés, compilando limpio.
   */
  findingNames: Record<QcCode, string>;
  /**
   * Cómo se escriben los tiempos de este documento.
   *
   * El reporte lo declara con la clave del CSV —`smpte-nondrop`, `milliseconds`— y el documento la
   * imprimía tal cual: «Códigos de tiempo: milliseconds» dentro del archivo que abre el cliente, en
   * los nueve idiomas. El dato tiene que estar —un guion que parsee `HH:MM:SS:FF` se rompe con el
   * campo de tres dígitos, y por eso el núcleo distingue `smpte-nondrop-hfr`—, así que se traduce en
   * vez de callarse, y cada uno lleva su patrón entre paréntesis para que no haya que saberse la
   * convención de memoria.
   */
  timecodeFormats: Record<QcReport["timecodeFormat"], string>;
  caveats: Record<QcReportCaveat, string>;
  limits: Record<string, string>;
}

/**
 * El texto del documento en los nueve idiomas.
 *
 * `codeNames`, `findingNames` y `caveats` son `Record` completos a propósito: el día que el núcleo
 * añada un código o una advertencia, esto deja de compilar en los nueve idiomas a la vez. Es molesto
 * y es lo que se quiere:
 * un documento que se entrega a un cliente no puede enseñar una clave en inglés porque alguien se
 * olvidó de traducirla. `limits` no puede serlo —sus claves las inventa el CSV y no son un tipo—, así
 * que una clave nueva sale con su nombre técnico y a la vista.
 *
 * **Y salió.** Cuando el núcleo empezó a medir las líneas, `qcReportRows` publicó la fila del límite
 * y este documento imprimió «max_lines» en los nueve idiomas, compilando limpio, dentro del archivo
 * que el usuario le manda a su cliente. La prueba «ninguna clave técnica del CSV sale cruda en el
 * PDF» recorre las filas de límite de verdad, así que la próxima no puede llegar hasta ahí.
 */
const QC_PDF_COPY: Record<QcPdfLanguage, QcPdfCopy> = {
  es: {
    title: "Informe de control de calidad de subtítulos",
    document: "Documento", profile: "Perfil aplicado", origin: "Origen del perfil",
    originFactory: "De fábrica", originUser: "Del usuario",
    generatedAt: "Generado", timecodes: "Códigos de tiempo", frameRate: "Cadencia",
    cueCount: "Subtítulos examinados", mediaDuration: "Duración del medio",
    blockingCount: "Incumplimientos", advisoryCount: "Consejos",
    blocking: "Incumplimiento", advisory: "Consejo",
    statusOff: "No comprobado", statusUnverifiable: "No se pudo comprobar",
    limitsHeading: "Límites del perfil", checksHeading: "Qué se comprobó",
    caveatsHeading: "Lo que este informe no afirma", issuesHeading: "Incidencias",
    noIssues: "No se encontró ninguna incidencia con este perfil.",
    columnSeverity: "Severidad", columnCue: "Nº", columnIn: "Entrada", columnOut: "Salida",
    columnIssue: "Incidencia", columnMeasured: "Medida", columnLimit: "Límite", columnText: "Texto",
    characters: "caracteres", lines: "líneas",
    truncated: "Se muestran las primeras {shown} incidencias de {total}. El CSV las lleva todas.",
    footer: "Generado por Sincro Studio. Mide el documento tal y como está; no lo modifica.",
    codeNames: {
      overlap: "Solape", empty: "Subtítulo vacío", past_media: "Termina después del video",
      line_too_long: "Longitud de línea", short_gap: "Separación entre subtítulos",
      duration: "Duración", reading_speed: "Velocidad de lectura",
      too_many_lines: "Líneas por subtítulo"
    },
    findingNames: {
      overlap: "Solape con el anterior", empty: "Subtítulo vacío", past_media: "Termina después del medio",
      line_too_long: "Línea demasiado larga", short_gap: "Separación insuficiente",
      duration: "Duración fuera del intervalo", reading_speed: "Velocidad de lectura alta",
      too_many_lines: "Demasiadas líneas"
    },
    timecodeFormats: {
      "smpte-nondrop": "SMPTE sin descarte (HH:MM:SS:FF)",
      "smpte-nondrop-hfr": "SMPTE sin descarte, fotograma de tres dígitos (HH:MM:SS:FFF)",
      milliseconds: "Milisegundos (HH:MM:SS,mmm)"
    },
    caveats: {
      "limits-not-contractual": "Los límites de este perfil son un punto de partida, no una norma. Contrástalos con la hoja de especificación de tu cliente antes de entregar.",
      "reading-speed-tolerance": "La velocidad de lectura se marca a partir del límite más la tolerancia; el límite que se publica es el del perfil.",
      "checks-disabled": "Este perfil apaga comprobaciones. Aparecen abajo como «No comprobado» y este informe no dice nada sobre ellas.",
      "checks-unverifiable": "Faltaron datos para comprobar algo que el perfil sí pedía. Aparece como «No se pudo comprobar».",
      "frame-rate-unknown": "No se conoce la cadencia: los tiempos van en milisegundos, no en fotogramas."
    },
    limits: {
      max_characters_per_line: "Caracteres por línea", max_lines: "Líneas por subtítulo",
      min_duration_ms: "Duración mínima",
      max_duration_ms: "Duración máxima", max_characters_per_second: "Velocidad de lectura máxima",
      min_gap_ms: "Separación mínima entre subtítulos", structural_gap_ms: "Separación estructural (solape)",
      reading_speed_tolerance: "Tolerancia de velocidad de lectura"
    }
  },
  en: {
    title: "Subtitle quality control report",
    document: "Document", profile: "Applied profile", origin: "Profile origin",
    originFactory: "Built in", originUser: "User defined",
    generatedAt: "Generated", timecodes: "Timecodes", frameRate: "Frame rate",
    cueCount: "Subtitles examined", mediaDuration: "Media duration",
    blockingCount: "Breaches", advisoryCount: "Advisories",
    blocking: "Breach", advisory: "Advisory",
    statusOff: "Not checked", statusUnverifiable: "Could not be checked",
    limitsHeading: "Profile limits", checksHeading: "What was checked",
    caveatsHeading: "What this report does not claim", issuesHeading: "Findings",
    noIssues: "No findings with this profile.",
    columnSeverity: "Severity", columnCue: "No.", columnIn: "In", columnOut: "Out",
    columnIssue: "Finding", columnMeasured: "Measured", columnLimit: "Limit", columnText: "Text",
    characters: "characters", lines: "lines",
    truncated: "Showing the first {shown} findings out of {total}. The CSV carries all of them.",
    footer: "Generated by Sincro Studio. It measures the document as it stands; it does not change it.",
    codeNames: {
      overlap: "Overlap", empty: "Empty subtitle", past_media: "Past the end of the media",
      line_too_long: "Line length", short_gap: "Gap between subtitles",
      duration: "Duration", reading_speed: "Reading speed",
      too_many_lines: "Lines per subtitle"
    },
    findingNames: {
      overlap: "Overlaps the previous subtitle", empty: "Empty subtitle", past_media: "Ends after the media",
      line_too_long: "Line too long", short_gap: "Gap too short",
      duration: "Duration out of range", reading_speed: "Reading speed too high",
      too_many_lines: "Too many lines"
    },
    timecodeFormats: {
      "smpte-nondrop": "SMPTE non-drop (HH:MM:SS:FF)",
      "smpte-nondrop-hfr": "SMPTE non-drop, three-digit frames (HH:MM:SS:FFF)",
      milliseconds: "Milliseconds (HH:MM:SS,mmm)"
    },
    caveats: {
      "limits-not-contractual": "These profile limits are a starting point, not a standard. Check them against your client's specification sheet before delivering.",
      "reading-speed-tolerance": "Reading speed is flagged above the limit plus the tolerance; the limit published here is the profile's own.",
      "checks-disabled": "This profile disables checks. They appear below as \"Not checked\" and this report says nothing about them.",
      "checks-unverifiable": "Data was missing for a check this profile did ask for. It appears as \"Could not be checked\".",
      "frame-rate-unknown": "The frame rate is unknown: times are in milliseconds, not frames."
    },
    limits: {
      max_characters_per_line: "Characters per line", max_lines: "Lines per subtitle",
      min_duration_ms: "Minimum duration",
      max_duration_ms: "Maximum duration", max_characters_per_second: "Maximum reading speed",
      min_gap_ms: "Minimum gap between subtitles", structural_gap_ms: "Structural gap (overlap)",
      reading_speed_tolerance: "Reading speed tolerance"
    }
  },
  de: {
    title: "Qualitätsbericht der Untertitel",
    document: "Dokument", profile: "Angewendetes Profil", origin: "Herkunft des Profils",
    originFactory: "Werkseitig", originUser: "Vom Benutzer",
    generatedAt: "Erstellt", timecodes: "Timecodes", frameRate: "Bildrate",
    cueCount: "Geprüfte Untertitel", mediaDuration: "Mediendauer",
    blockingCount: "Verstöße", advisoryCount: "Hinweise",
    blocking: "Verstoß", advisory: "Hinweis",
    statusOff: "Nicht geprüft", statusUnverifiable: "Konnte nicht geprüft werden",
    limitsHeading: "Grenzwerte des Profils", checksHeading: "Was geprüft wurde",
    caveatsHeading: "Was dieser Bericht nicht behauptet", issuesHeading: "Befunde",
    noIssues: "Mit diesem Profil wurden keine Befunde gefunden.",
    columnSeverity: "Schweregrad", columnCue: "Nr.", columnIn: "Anfang", columnOut: "Ende",
    columnIssue: "Befund", columnMeasured: "Gemessen", columnLimit: "Grenzwert", columnText: "Text",
    characters: "Zeichen", lines: "Zeilen",
    truncated: "Es werden die ersten {shown} von {total} Befunden gezeigt. Die CSV-Datei enthält alle.",
    footer: "Erstellt von Sincro Studio. Es misst das Dokument, wie es ist; es verändert es nicht.",
    codeNames: {
      overlap: "Überlappung", empty: "Leerer Untertitel", past_media: "Endet nach dem Medium",
      line_too_long: "Zeilenlänge", short_gap: "Abstand zwischen Untertiteln",
      duration: "Dauer", reading_speed: "Lesetempo",
      too_many_lines: "Zeilen pro Untertitel"
    },
    findingNames: {
      overlap: "Überlappt den vorherigen Untertitel", empty: "Leerer Untertitel", past_media: "Endet nach dem Medium",
      line_too_long: "Zeile zu lang", short_gap: "Abstand zu klein",
      duration: "Dauer außerhalb des Bereichs", reading_speed: "Zu hohe Lesegeschwindigkeit",
      too_many_lines: "Zu viele Zeilen"
    },
    timecodeFormats: {
      "smpte-nondrop": "SMPTE non-drop (HH:MM:SS:FF)",
      "smpte-nondrop-hfr": "SMPTE non-drop, dreistellige Bildnummer (HH:MM:SS:FFF)",
      milliseconds: "Millisekunden (HH:MM:SS,mmm)"
    },
    caveats: {
      "limits-not-contractual": "Die Grenzwerte dieses Profils sind ein Ausgangspunkt, keine Norm. Gleichen Sie sie vor der Lieferung mit dem Pflichtenheft Ihres Kunden ab.",
      "reading-speed-tolerance": "Die Lesegeschwindigkeit wird ab dem Grenzwert plus Toleranz markiert; veröffentlicht wird der Grenzwert des Profils.",
      "checks-disabled": "Dieses Profil schaltet Prüfungen ab. Sie erscheinen unten als „Nicht geprüft“, und dieser Bericht sagt nichts über sie aus.",
      "checks-unverifiable": "Für eine vom Profil verlangte Prüfung fehlten Daten. Sie erscheint als „Konnte nicht geprüft werden“.",
      "frame-rate-unknown": "Die Bildrate ist unbekannt: Die Zeiten sind in Millisekunden, nicht in Bildern."
    },
    limits: {
      max_characters_per_line: "Zeichen pro Zeile", max_lines: "Zeilen pro Untertitel",
      min_duration_ms: "Mindestdauer",
      max_duration_ms: "Höchstdauer", max_characters_per_second: "Maximale Lesegeschwindigkeit",
      min_gap_ms: "Mindestabstand zwischen Untertiteln", structural_gap_ms: "Struktureller Abstand (Überlappung)",
      reading_speed_tolerance: "Toleranz der Lesegeschwindigkeit"
    }
  },
  fr: {
    title: "Rapport de contrôle qualité des sous-titres",
    document: "Document", profile: "Profil appliqué", origin: "Origine du profil",
    originFactory: "D'usine", originUser: "De l'utilisateur",
    generatedAt: "Généré le", timecodes: "Codes temporels", frameRate: "Cadence",
    cueCount: "Sous-titres examinés", mediaDuration: "Durée du média",
    blockingCount: "Non-conformités", advisoryCount: "Conseils",
    blocking: "Non-conformité", advisory: "Conseil",
    statusOff: "Non vérifié", statusUnverifiable: "N'a pas pu être vérifié",
    limitsHeading: "Limites du profil", checksHeading: "Ce qui a été vérifié",
    caveatsHeading: "Ce que ce rapport n'affirme pas", issuesHeading: "Constats",
    noIssues: "Aucun constat avec ce profil.",
    columnSeverity: "Gravité", columnCue: "N°", columnIn: "Entrée", columnOut: "Sortie",
    columnIssue: "Constat", columnMeasured: "Mesure", columnLimit: "Limite", columnText: "Texte",
    characters: "caractères", lines: "lignes",
    truncated: "Affichage des {shown} premiers constats sur {total}. Le CSV les contient tous.",
    footer: "Généré par Sincro Studio. Il mesure le document tel quel ; il ne le modifie pas.",
    codeNames: {
      overlap: "Chevauchement", empty: "Sous-titre vide", past_media: "Se termine après la vidéo",
      line_too_long: "Longueur de ligne", short_gap: "Écart entre sous-titres",
      duration: "Durée", reading_speed: "Vitesse de lecture",
      too_many_lines: "Lignes par sous-titre"
    },
    findingNames: {
      overlap: "Chevauche le sous-titre précédent", empty: "Sous-titre vide", past_media: "Se termine après le média",
      line_too_long: "Ligne trop longue", short_gap: "Écart trop court",
      duration: "Durée hors de l'intervalle", reading_speed: "Vitesse de lecture trop élevée",
      too_many_lines: "Trop de lignes"
    },
    timecodeFormats: {
      "smpte-nondrop": "SMPTE non-drop (HH:MM:SS:FF)",
      "smpte-nondrop-hfr": "SMPTE non-drop, images à trois chiffres (HH:MM:SS:FFF)",
      milliseconds: "Millisecondes (HH:MM:SS,mmm)"
    },
    caveats: {
      "limits-not-contractual": "Les limites de ce profil sont un point de départ, pas une norme. Comparez-les au cahier des charges de votre client avant la livraison.",
      "reading-speed-tolerance": "La vitesse de lecture est signalée au-delà de la limite plus la tolérance ; la limite publiée est celle du profil.",
      "checks-disabled": "Ce profil désactive des vérifications. Elles figurent ci-dessous comme « Non vérifié » et ce rapport n'en dit rien.",
      "checks-unverifiable": "Des données manquaient pour une vérification demandée par le profil. Elle figure comme « N'a pas pu être vérifié ».",
      "frame-rate-unknown": "La cadence est inconnue : les temps sont en millisecondes, pas en images."
    },
    limits: {
      max_characters_per_line: "Caractères par ligne", max_lines: "Lignes par sous-titre",
      min_duration_ms: "Durée minimale",
      max_duration_ms: "Durée maximale", max_characters_per_second: "Vitesse de lecture maximale",
      min_gap_ms: "Écart minimal entre sous-titres", structural_gap_ms: "Écart structurel (chevauchement)",
      reading_speed_tolerance: "Tolérance de vitesse de lecture"
    }
  },
  it: {
    title: "Rapporto di controllo qualità dei sottotitoli",
    document: "Documento", profile: "Profilo applicato", origin: "Origine del profilo",
    originFactory: "Di fabbrica", originUser: "Dell'utente",
    generatedAt: "Generato", timecodes: "Timecode", frameRate: "Frequenza",
    cueCount: "Sottotitoli esaminati", mediaDuration: "Durata del media",
    blockingCount: "Non conformità", advisoryCount: "Consigli",
    blocking: "Non conformità", advisory: "Consiglio",
    statusOff: "Non verificato", statusUnverifiable: "Non è stato possibile verificarlo",
    limitsHeading: "Limiti del profilo", checksHeading: "Che cosa è stato verificato",
    caveatsHeading: "Ciò che questo rapporto non afferma", issuesHeading: "Rilievi",
    noIssues: "Nessun rilievo con questo profilo.",
    columnSeverity: "Gravità", columnCue: "N.", columnIn: "Inizio", columnOut: "Fine",
    columnIssue: "Rilievo", columnMeasured: "Misura", columnLimit: "Limite", columnText: "Testo",
    characters: "caratteri", lines: "righe",
    truncated: "Sono mostrati i primi {shown} rilievi su {total}. Il CSV li contiene tutti.",
    footer: "Generato da Sincro Studio. Misura il documento così com'è; non lo modifica.",
    codeNames: {
      overlap: "Sovrapposizione", empty: "Sottotitolo vuoto", past_media: "Finisce dopo il video",
      line_too_long: "Lunghezza della riga", short_gap: "Intervallo tra sottotitoli",
      duration: "Durata", reading_speed: "Velocità di lettura",
      too_many_lines: "Righe per sottotitolo"
    },
    findingNames: {
      overlap: "Si sovrappone al precedente", empty: "Sottotitolo vuoto", past_media: "Termina dopo il media",
      line_too_long: "Riga troppo lunga", short_gap: "Distacco troppo breve",
      duration: "Durata fuori intervallo", reading_speed: "Velocità di lettura troppo alta",
      too_many_lines: "Troppe righe"
    },
    timecodeFormats: {
      "smpte-nondrop": "SMPTE non-drop (HH:MM:SS:FF)",
      "smpte-nondrop-hfr": "SMPTE non-drop, fotogrammi a tre cifre (HH:MM:SS:FFF)",
      milliseconds: "Millisecondi (HH:MM:SS,mmm)"
    },
    caveats: {
      "limits-not-contractual": "I limiti di questo profilo sono un punto di partenza, non una norma. Confrontali con il capitolato del tuo cliente prima della consegna.",
      "reading-speed-tolerance": "La velocità di lettura viene segnalata oltre il limite più la tolleranza; il limite pubblicato è quello del profilo.",
      "checks-disabled": "Questo profilo disattiva dei controlli. Compaiono sotto come «Non verificato» e il rapporto non dice nulla su di essi.",
      "checks-unverifiable": "Mancavano i dati per un controllo richiesto dal profilo. Compare come «Non è stato possibile verificarlo».",
      "frame-rate-unknown": "La frequenza è sconosciuta: i tempi sono in millisecondi, non in fotogrammi."
    },
    limits: {
      max_characters_per_line: "Caratteri per riga", max_lines: "Righe per sottotitolo",
      min_duration_ms: "Durata minima",
      max_duration_ms: "Durata massima", max_characters_per_second: "Velocità di lettura massima",
      min_gap_ms: "Distacco minimo tra sottotitoli", structural_gap_ms: "Distacco strutturale (sovrapposizione)",
      reading_speed_tolerance: "Tolleranza di velocità di lettura"
    }
  },
  pt: {
    title: "Relatório de controlo de qualidade de legendas",
    document: "Documento", profile: "Perfil aplicado", origin: "Origem do perfil",
    originFactory: "De fábrica", originUser: "Do utilizador",
    generatedAt: "Gerado", timecodes: "Códigos de tempo", frameRate: "Cadência",
    cueCount: "Legendas examinadas", mediaDuration: "Duração do média",
    blockingCount: "Incumprimentos", advisoryCount: "Conselhos",
    blocking: "Incumprimento", advisory: "Conselho",
    statusOff: "Não verificado", statusUnverifiable: "Não foi possível verificar",
    limitsHeading: "Limites do perfil", checksHeading: "O que foi verificado",
    caveatsHeading: "O que este relatório não afirma", issuesHeading: "Ocorrências",
    noIssues: "Nenhuma ocorrência com este perfil.",
    columnSeverity: "Gravidade", columnCue: "N.º", columnIn: "Entrada", columnOut: "Saída",
    columnIssue: "Ocorrência", columnMeasured: "Medida", columnLimit: "Limite", columnText: "Texto",
    characters: "caracteres", lines: "linhas",
    truncated: "Mostram-se as primeiras {shown} ocorrências de {total}. O CSV leva todas.",
    footer: "Gerado pelo Sincro Studio. Mede o documento tal como está; não o altera.",
    codeNames: {
      overlap: "Sobreposição", empty: "Legenda vazia", past_media: "Termina depois do vídeo",
      line_too_long: "Comprimento da linha", short_gap: "Intervalo entre legendas",
      duration: "Duração", reading_speed: "Velocidade de leitura",
      too_many_lines: "Linhas por legenda"
    },
    findingNames: {
      overlap: "Sobrepõe-se à legenda anterior", empty: "Legenda vazia", past_media: "Termina depois do média",
      line_too_long: "Linha demasiado longa", short_gap: "Intervalo insuficiente",
      duration: "Duração fora do intervalo", reading_speed: "Velocidade de leitura alta",
      too_many_lines: "Demasiadas linhas"
    },
    timecodeFormats: {
      "smpte-nondrop": "SMPTE non-drop (HH:MM:SS:FF)",
      "smpte-nondrop-hfr": "SMPTE non-drop, fotogramas de três dígitos (HH:MM:SS:FFF)",
      milliseconds: "Milissegundos (HH:MM:SS,mmm)"
    },
    caveats: {
      "limits-not-contractual": "Os limites deste perfil são um ponto de partida, não uma norma. Confronte-os com o caderno de encargos do seu cliente antes de entregar.",
      "reading-speed-tolerance": "A velocidade de leitura é assinalada a partir do limite mais a tolerância; o limite publicado é o do perfil.",
      "checks-disabled": "Este perfil desliga verificações. Aparecem abaixo como «Não verificado» e este relatório nada diz sobre elas.",
      "checks-unverifiable": "Faltaram dados para uma verificação que o perfil pedia. Aparece como «Não foi possível verificar».",
      "frame-rate-unknown": "A cadência é desconhecida: os tempos vão em milissegundos, não em fotogramas."
    },
    limits: {
      max_characters_per_line: "Caracteres por linha", max_lines: "Linhas por legenda",
      min_duration_ms: "Duração mínima",
      max_duration_ms: "Duração máxima", max_characters_per_second: "Velocidade de leitura máxima",
      min_gap_ms: "Intervalo mínimo entre legendas", structural_gap_ms: "Intervalo estrutural (sobreposição)",
      reading_speed_tolerance: "Tolerância de velocidade de leitura"
    }
  },
  ja: {
    title: "字幕品質チェック報告書",
    document: "ファイル", profile: "適用プロファイル", origin: "プロファイルの出所",
    originFactory: "標準搭載", originUser: "ユーザー作成",
    generatedAt: "作成日時", timecodes: "タイムコード", frameRate: "フレームレート",
    cueCount: "確認した字幕数", mediaDuration: "メディアの長さ",
    blockingCount: "不適合", advisoryCount: "提案",
    blocking: "不適合", advisory: "提案",
    statusOff: "未確認", statusUnverifiable: "確認できず",
    limitsHeading: "プロファイルの上限", checksHeading: "確認した項目",
    caveatsHeading: "この報告書が保証しないこと", issuesHeading: "検出項目",
    noIssues: "このプロファイルでは検出項目はありません。",
    columnSeverity: "区分", columnCue: "番号", columnIn: "イン", columnOut: "アウト",
    columnIssue: "検出項目", columnMeasured: "実測", columnLimit: "上限", columnText: "本文",
    characters: "文字", lines: "行",
    truncated: "{total} 件のうち先頭 {shown} 件を表示しています。CSV にはすべて含まれます。",
    footer: "Sincro Studio が作成しました。字幕を現状のまま測定するだけで、変更はしません。",
    codeNames: {
      overlap: "重なり", empty: "空の字幕", past_media: "動画終了後まで続く",
      line_too_long: "行の長さ", short_gap: "字幕間の間隔",
      duration: "表示時間", reading_speed: "読字速度",
      too_many_lines: "1字幕の行数"
    },
    findingNames: {
      overlap: "前の字幕と重なっている", empty: "字幕が空", past_media: "動画の終了後に終わる",
      line_too_long: "行が長すぎる", short_gap: "間隔が狭すぎる",
      duration: "表示時間が範囲外", reading_speed: "読み速度が速すぎる",
      too_many_lines: "行数が多すぎる"
    },
    timecodeFormats: {
      "smpte-nondrop": "SMPTE ノンドロップ（HH:MM:SS:FF）",
      "smpte-nondrop-hfr": "SMPTE ノンドロップ、フレーム3桁（HH:MM:SS:FFF）",
      milliseconds: "ミリ秒（HH:MM:SS,mmm）"
    },
    caveats: {
      "limits-not-contractual": "このプロファイルの数値は出発点であり、規格ではありません。納品前に取引先の仕様書と照合してください。",
      "reading-speed-tolerance": "読み速度は上限に許容幅を加えた値を超えた場合に表示されます。記載している上限はプロファイルの値です。",
      "checks-disabled": "このプロファイルは一部の確認を無効にしています。下の表に「未確認」と示され、本報告書はそれらについて何も述べません。",
      "checks-unverifiable": "プロファイルが求めた確認に必要なデータがありませんでした。「確認できず」と表示されます。",
      "frame-rate-unknown": "フレームレートが不明なため、時間はフレームではなくミリ秒で表示しています。"
    },
    limits: {
      max_characters_per_line: "1行あたりの文字数", max_lines: "1字幕の行数",
      min_duration_ms: "最短表示時間",
      max_duration_ms: "最長表示時間", max_characters_per_second: "最大読み速度",
      min_gap_ms: "字幕間の最小間隔", structural_gap_ms: "構造上の最小間隔（重なり）",
      reading_speed_tolerance: "読み速度の許容幅"
    }
  },
  ko: {
    title: "자막 품질 검사 보고서",
    document: "파일", profile: "적용 프로필", origin: "프로필 출처",
    originFactory: "기본 제공", originUser: "사용자 작성",
    generatedAt: "생성 시각", timecodes: "타임코드", frameRate: "프레임 레이트",
    cueCount: "검사한 자막 수", mediaDuration: "미디어 길이",
    blockingCount: "위반", advisoryCount: "권고",
    blocking: "위반", advisory: "권고",
    statusOff: "확인하지 않음", statusUnverifiable: "확인할 수 없음",
    limitsHeading: "프로필 제한", checksHeading: "확인한 항목",
    caveatsHeading: "이 보고서가 보장하지 않는 것", issuesHeading: "검출 항목",
    noIssues: "이 프로필에서는 검출된 항목이 없습니다.",
    columnSeverity: "구분", columnCue: "번호", columnIn: "시작", columnOut: "끝",
    columnIssue: "검출 항목", columnMeasured: "측정값", columnLimit: "제한", columnText: "본문",
    characters: "자", lines: "줄",
    truncated: "전체 {total}건 중 처음 {shown}건만 표시합니다. CSV에는 모두 들어 있습니다.",
    footer: "Sincro Studio가 생성했습니다. 문서를 있는 그대로 측정할 뿐 수정하지 않습니다.",
    codeNames: {
      overlap: "겹침", empty: "빈 자막", past_media: "영상이 끝난 뒤까지 이어짐",
      line_too_long: "줄 길이", short_gap: "자막 간 간격",
      duration: "표시 시간", reading_speed: "읽기 속도",
      too_many_lines: "자막당 줄 수"
    },
    findingNames: {
      overlap: "이전 자막과 겹침", empty: "자막이 비어 있음", past_media: "영상이 끝난 뒤 종료",
      line_too_long: "줄이 너무 김", short_gap: "간격이 너무 좁음",
      duration: "표시 시간이 범위를 벗어남", reading_speed: "읽기 속도가 너무 빠름",
      too_many_lines: "줄 수가 너무 많음"
    },
    timecodeFormats: {
      "smpte-nondrop": "SMPTE 논드롭(HH:MM:SS:FF)",
      "smpte-nondrop-hfr": "SMPTE 논드롭, 프레임 3자리(HH:MM:SS:FFF)",
      milliseconds: "밀리초(HH:MM:SS,mmm)"
    },
    caveats: {
      "limits-not-contractual": "이 프로필의 수치는 출발점이며 규격이 아닙니다. 납품 전에 거래처의 사양서와 대조하세요.",
      "reading-speed-tolerance": "읽기 속도는 제한값에 허용 오차를 더한 값을 넘을 때 표시됩니다. 여기에 적힌 제한값은 프로필의 값입니다.",
      "checks-disabled": "이 프로필은 일부 검사를 끕니다. 아래에 「확인하지 않음」으로 표시되며 이 보고서는 그에 대해 아무것도 말하지 않습니다.",
      "checks-unverifiable": "프로필이 요구한 검사에 필요한 데이터가 없었습니다. 「확인할 수 없음」으로 표시됩니다.",
      "frame-rate-unknown": "프레임 레이트를 알 수 없어 시간을 프레임이 아닌 밀리초로 표시합니다."
    },
    limits: {
      max_characters_per_line: "줄당 문자 수", max_lines: "자막당 줄 수",
      min_duration_ms: "최소 표시 시간",
      max_duration_ms: "최대 표시 시간", max_characters_per_second: "최대 읽기 속도",
      min_gap_ms: "자막 간 최소 간격", structural_gap_ms: "구조적 최소 간격(겹침)",
      reading_speed_tolerance: "읽기 속도 허용 오차"
    }
  },
  zh: {
    title: "字幕质量检查报告",
    document: "文件", profile: "所用配置", origin: "配置来源",
    originFactory: "内置", originUser: "用户自建",
    generatedAt: "生成时间", timecodes: "时间码", frameRate: "帧率",
    cueCount: "检查的字幕数", mediaDuration: "媒体时长",
    blockingCount: "不合规", advisoryCount: "建议",
    blocking: "不合规", advisory: "建议",
    statusOff: "未检查", statusUnverifiable: "无法检查",
    limitsHeading: "配置的上限", checksHeading: "检查的项目",
    caveatsHeading: "本报告未做出的保证", issuesHeading: "问题清单",
    noIssues: "使用此配置未发现问题。",
    columnSeverity: "类别", columnCue: "序号", columnIn: "入点", columnOut: "出点",
    columnIssue: "问题", columnMeasured: "实测", columnLimit: "上限", columnText: "文字",
    characters: "个字符", lines: "行",
    truncated: "共 {total} 条，仅显示前 {shown} 条。CSV 文件包含全部。",
    footer: "由 Sincro Studio 生成。只按现状测量文档，不会修改它。",
    codeNames: {
      overlap: "重叠", empty: "空字幕", past_media: "结束时间超过视频",
      line_too_long: "单行长度", short_gap: "字幕间隔",
      duration: "时长", reading_speed: "阅读速度",
      too_many_lines: "每条字幕行数"
    },
    findingNames: {
      overlap: "与上一条字幕重叠", empty: "字幕为空", past_media: "结束时间超过媒体",
      line_too_long: "单行过长", short_gap: "间隔过近",
      duration: "时长超出范围", reading_speed: "阅读速度过快",
      too_many_lines: "行数过多"
    },
    timecodeFormats: {
      "smpte-nondrop": "SMPTE 非丢帧（HH:MM:SS:FF）",
      "smpte-nondrop-hfr": "SMPTE 非丢帧，三位帧号（HH:MM:SS:FFF）",
      milliseconds: "毫秒（HH:MM:SS,mmm）"
    },
    caveats: {
      "limits-not-contractual": "本配置的数值只是起点，不是标准。交付前请与客户的技术规范逐条核对。",
      "reading-speed-tolerance": "阅读速度在超过上限加容差后才标记；此处公布的是配置本身的上限。",
      "checks-disabled": "此配置关闭了部分检查。它们在下表中显示为“未检查”，本报告对其不作任何说明。",
      "checks-unverifiable": "配置要求的某项检查缺少数据，显示为“无法检查”。",
      "frame-rate-unknown": "帧率未知：时间以毫秒显示，而非帧。"
    },
    limits: {
      max_characters_per_line: "每行字符数", max_lines: "每条字幕行数",
      min_duration_ms: "最短时长",
      max_duration_ms: "最长时长", max_characters_per_second: "最大阅读速度",
      min_gap_ms: "字幕间最小间隔", structural_gap_ms: "结构性最小间隔（重叠）",
      reading_speed_tolerance: "阅读速度容差"
    }
  }
};

/**
 * Estilos del documento.
 *
 * **Monocromo a propósito.** El criterio de aceptación es que un incumplimiento se distinga de un
 * consejo de un vistazo *y* que el papel siga sirviendo en blanco y negro, así que la diferencia no
 * la lleva el color: la lleva la forma —relleno macizo contra contorno—, un símbolo (● contra ○), la
 * palabra completa y el grosor de la regla a la izquierda de la fila. Cualquiera de las cuatro basta
 * si se pierden las demás, incluida una impresora que ignore los fondos.
 *
 * `thead` se repite en cada página y ninguna fila se parte por la mitad: un informe de veinte hojas
 * en el que la tabla pierde su cabecera al pasar de página no se puede leer.
 */
const QC_PDF_STYLES = `
@page { size: A4; margin: 15mm 13mm 14mm 13mm; }
* { box-sizing: border-box; }
body { margin: 0; color: #000; background: #fff;
  font-family: "Segoe UI", "Helvetica Neue", Arial, "Yu Gothic UI", "Meiryo", "Malgun Gothic", "Microsoft YaHei", sans-serif;
  font-size: 9.5pt; line-height: 1.45; }
h1 { font-size: 15pt; margin: 0; letter-spacing: -0.01em; }
h2 { font-size: 10.5pt; margin: 6mm 0 1.5mm; padding-bottom: 0.8mm; border-bottom: 1.2pt solid #000;
  text-transform: uppercase; letter-spacing: 0.06em; }
header { border-bottom: 2pt solid #000; padding-bottom: 2mm; margin-bottom: 3mm; }
header .app { font-size: 8pt; letter-spacing: 0.14em; text-transform: uppercase; }
dl { display: grid; grid-template-columns: 42mm 1fr; gap: 0.6mm 3mm; margin: 0; }
dt { font-size: 8pt; text-transform: uppercase; letter-spacing: 0.05em; padding-top: 0.4mm; }
dd { margin: 0; font-weight: 600; overflow-wrap: anywhere; }
.verdict { display: flex; gap: 3mm; margin: 4mm 0 0; }
.tally { flex: 1; padding: 2.5mm 3mm; border: 1.2pt solid #000; display: flex; align-items: baseline; gap: 2.5mm; }
.tally-blocking { background: #000; color: #fff; border-width: 1.2pt; }
.tally .mark { font-size: 11pt; line-height: 1; }
.tally .count { font-size: 17pt; font-weight: 700; line-height: 1; }
.tally .label { font-size: 8.5pt; text-transform: uppercase; letter-spacing: 0.06em; }
table { width: 100%; border-collapse: collapse; }
thead { display: table-header-group; }
tr { break-inside: avoid; }
th { text-align: left; font-size: 8pt; text-transform: uppercase; letter-spacing: 0.05em;
  border-bottom: 1.2pt solid #000; padding: 0.8mm 2mm 0.8mm 0; }
td { border-bottom: 0.4pt solid #b0b0b0; padding: 1mm 2mm 1mm 0; vertical-align: top; }
td:last-child, th:last-child { padding-right: 0; }
.pairs td:first-child { width: 62mm; }
.pairs td:last-child { font-weight: 600; }
.issues { font-size: 8.5pt; }
/* Las cabeceras de esta tabla son palabras cortas en los nueve idiomas; partirlas —«番/号»— sólo
   ensancha la fila sin ganar nada. */
.issues th { white-space: nowrap; }
.issues td { padding-left: 2mm; }
.issues .cue, .issues .time, .issues .measure { white-space: nowrap; font-variant-numeric: tabular-nums; }
.issues .text { overflow-wrap: anywhere; white-space: pre-wrap; }
.issues .severity { padding-left: 0; }
tr.blocking td:first-child { border-left: 2.2pt solid #000; }
tr.advisory td:first-child { border-left: 0.8pt dotted #000; }
.badge { display: inline-block; padding: 0.3mm 1.4mm; border: 0.9pt solid #000; font-size: 7.5pt;
  font-weight: 700; text-transform: uppercase; letter-spacing: 0.04em; white-space: nowrap; }
.badge-blocking { background: #000; color: #fff; }
.badge-advisory { background: #fff; color: #000; }
ul { margin: 0; padding-left: 5mm; }
li { margin-bottom: 1mm; }
p.note { margin: 2mm 0 0; font-size: 8.5pt; }
footer { margin-top: 6mm; padding-top: 1.5mm; border-top: 0.8pt solid #000; font-size: 7.5pt; }
`;

/** Etiquetas de unidad. Las claves son las del CSV; una desconocida no imprime nada, nunca la clave. */
function unitLabel(unit: string, copy: QcPdfCopy): string {
  if (unit === "characters") return copy.characters;
  // `lines` es la unidad de `max_lines` y de `too_many_lines`. Sin ella la fila decía «2» a secas: la
  // regla de arriba impide que salga la clave técnica, pero también dejaba la medida sin unidad.
  if (unit === "lines") return copy.lines;
  if (unit === "characters-per-second") return "cps";
  if (unit === "milliseconds") return "ms";
  if (unit === "frames-per-second") return "fps";
  return "";
}

function withUnit(value: string, unit: string, copy: QcPdfCopy): string {
  if (value === "") return "";
  const label = unitLabel(unit, copy);
  return label === "" ? value : `${value} ${label}`;
}

/** Una celda de texto del documento: recortada para que quepa y siempre escapada. */
function cell(value: string): string {
  const trimmed = value.length > MAXIMUM_CELL_TEXT ? `${value.slice(0, MAXIMUM_CELL_TEXT)}…` : value;
  return escapeHtml(trimmed);
}

interface QcRow {
  section: string;
  key: string;
  severity: string;
  in: string;
  out: string;
  cue: string;
  measured: string;
  limit: string;
  unit: string;
  text: string;
}

/** Las columnas de `qcReportRows`, con nombre. El orden lo fija `QC_CSV_COLUMNS`. */
function namedRows(report: QcReport): QcRow[] {
  return qcReportRows(report).map((row) => ({
    section: row[0] ?? "",
    key: row[1] ?? "",
    severity: row[2] ?? "",
    cue: row[3] ?? "",
    in: row[4] ?? "",
    out: row[5] ?? "",
    measured: row[6] ?? "",
    limit: row[7] ?? "",
    unit: row[8] ?? "",
    text: row[9] ?? ""
  }));
}

function severityBadge(severity: string, copy: QcPdfCopy): string {
  const blocking = severity === "blocking";
  const label = blocking ? copy.blocking : copy.advisory;
  // El símbolo va dentro de la insignia y no como color de fondo: si el visor o la impresora
  // descartan los fondos, «● Incumplimiento» sigue leyéndose distinto de «○ Consejo».
  return `<span class="badge badge-${blocking ? "blocking" : "advisory"}">${blocking ? "●" : "○"} ${escapeHtml(label)}</span>`;
}

function checkStatus(severity: string, copy: QcPdfCopy): string {
  if (severity === "blocking") return `● ${escapeHtml(copy.blocking)}`;
  if (severity === "advisory") return `○ ${escapeHtml(copy.advisory)}`;
  if (severity === "unverifiable") return `— ${escapeHtml(copy.statusUnverifiable)}`;
  return `— ${escapeHtml(copy.statusOff)}`;
}

/** Etiqueta de una fila de la cabecera. Devuelve null cuando la fila no va en la cabecera. */
function summaryLabel(key: string, copy: QcPdfCopy): string | null {
  const labels: Record<string, string> = {
    document: copy.document,
    profile_name: copy.profile,
    profile_origin: copy.origin,
    generated_at: copy.generatedAt,
    timecode_format: copy.timecodes,
    frame_rate: copy.frameRate,
    cues_examined: copy.cueCount,
    media_duration_ms: copy.mediaDuration
  };
  return labels[key] ?? null;
}

function summaryValue(row: QcRow, copy: QcPdfCopy): string {
  if (row.key === "profile_origin") {
    return escapeHtml(row.text === "factory" ? copy.originFactory : copy.originUser);
  }
  // El formato de los tiempos viaja como la clave del CSV y salía cruda —«Códigos de tiempo:
  // milliseconds»— en el archivo que abre el cliente. Se traduce con `translated`, que deja pasar la
  // clave si un día llega una que este documento no conoce: peor que traducida, pero nunca un hueco.
  if (row.key === "timecode_format") return escapeHtml(translated(copy.timecodeFormats, row.text));
  const measured = withUnit(row.measured, row.unit, copy);
  if (measured === "") return cell(row.text);
  // La cadencia trae además su fracción exacta: 24000/1001 no es 23,976 y el documento tiene que
  // poder cotejarse contra el timeline del cliente.
  return row.text === "" ? escapeHtml(measured) : `${escapeHtml(measured)} (${cell(row.text)})`;
}

/**
 * El informe como documento HTML completo, listo para imprimirse a PDF.
 *
 * Lo que el documento tiene que declarar sí o sí, porque es lo que separa una medida de un sello de
 * conformidad: el perfil aplicado con sus límites, la fecha, el documento medido —**sólo su nombre**,
 * nunca su ruta, que lleva el nombre del usuario (invariante 8)— y qué no se comprobó.
 */
export function qcReportHtml(report: QcReport, language: string): string {
  const copy = QC_PDF_COPY[qcPdfLanguage(language)];
  const rows = namedRows(report);
  const summary = rows.filter((row) => row.section === "summary");
  const limits = rows.filter((row) => row.section === "limit");
  const checks = rows.filter((row) => row.section === "check");
  const caveats = rows.filter((row) => row.section === "caveat");
  const issues = rows.filter((row) => row.section === "issue");
  const shown = issues.slice(0, QC_PDF_MAXIMUM_ISSUES);

  const identity = summary
    .map((row) => {
      const label = summaryLabel(row.key, copy);
      return label === null ? "" : `<dt>${escapeHtml(label)}</dt><dd>${summaryValue(row, copy)}</dd>`;
    })
    .join("");

  const tally = (kind: "blocking" | "advisory", count: number, label: string): string =>
    `<div class="tally tally-${kind}"><span class="mark">${kind === "blocking" ? "●" : "○"}</span>`
    + `<span class="count">${escapeHtml(String(count))}</span>`
    + `<span class="label">${escapeHtml(label)}</span></div>`;

  const limitRows = limits
    .map((row) => `<tr><td>${escapeHtml(translated(copy.limits, row.key))}</td>`
      + `<td>${escapeHtml(withUnit(row.limit, row.unit, copy))}</td></tr>`)
    .join("");

  // El nombre de la dimensión y no el del hallazgo: cada fila dice si esa **regla** se miró, y con
  // el registro de hallazgo la tabla afirmaba «Demasiadas líneas · No comprobado», que es decir que
  // se dejó de mirar el defecto. Es además el nombre que el usuario tiene delante en la ventana, en
  // la lista de lo que no se comprobó. Ver `codeNames` y `findingNames`.
  const checkRows = checks
    .map((row) => `<tr><td>${escapeHtml(translated(copy.codeNames, row.key))}</td>`
      + `<td>${checkStatus(row.severity, copy)}</td></tr>`)
    .join("");

  const caveatItems = caveats
    .map((row) => `<li>${escapeHtml(translated(copy.caveats, row.key))}</li>`)
    .join("");

  const issueRows = shown
    .map((row) => {
      const measure = withUnit(row.measured, row.unit, copy);
      // La unidad se escribe una sola vez: «108 caracteres · Límite 42» y no «… · Límite 42
      // caracteres». Va con la medida, que es lo que se lee primero; si no hay medida —una
      // incidencia sin magnitud— se queda con el límite para que la celda no pierda la unidad.
      const limit = row.limit === ""
        ? ""
        : `${copy.columnLimit} ${measure === "" ? withUnit(row.limit, row.unit, copy) : row.limit}`;
      const measured = [measure, limit].filter((part) => part !== "").join(" · ");
      return `<tr class="${row.severity === "blocking" ? "blocking" : "advisory"}">`
        + `<td class="severity">${severityBadge(row.severity, copy)}</td>`
        + `<td class="cue">${escapeHtml(row.cue)}</td>`
        + `<td class="time">${escapeHtml(row.in)}</td>`
        + `<td class="time">${escapeHtml(row.out)}</td>`
        // Aquí sí el nombre del hallazgo: la columna contesta qué le pasa a **este** cue, con las
        // mismas palabras que la insignia del estudio y la tabla de la ventana.
        + `<td>${escapeHtml(translated(copy.findingNames, row.key))}</td>`
        + `<td class="measure">${escapeHtml(measured)}</td>`
        + `<td class="text">${cell(row.text)}</td></tr>`;
    })
    .join("");

  const truncated = issues.length > shown.length
    ? `<p class="note">${escapeHtml(copy.truncated
      .replace("{shown}", String(shown.length))
      .replace("{total}", String(issues.length)))}</p>`
    : "";

  const issuesSection = issues.length === 0
    ? `<p class="note">${escapeHtml(copy.noIssues)}</p>`
    : `<table class="issues"><thead><tr>`
      + `<th>${escapeHtml(copy.columnSeverity)}</th><th>${escapeHtml(copy.columnCue)}</th>`
      + `<th>${escapeHtml(copy.columnIn)}</th><th>${escapeHtml(copy.columnOut)}</th>`
      + `<th>${escapeHtml(copy.columnIssue)}</th><th>${escapeHtml(copy.columnMeasured)}</th>`
      + `<th>${escapeHtml(copy.columnText)}</th></tr></thead><tbody>${issueRows}</tbody></table>${truncated}`;

  // La CSP prohíbe todo origen y sólo deja los estilos que van escritos aquí dentro. El documento no
  // necesita nada de fuera —ni una fuente, ni una imagen—, así que cualquier petición que saliera de
  // él sólo podría venir de un texto que se hubiera escapado del escapado.
  return `<!DOCTYPE html>
<html lang="${escapeHtml(qcPdfLanguage(language))}">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>${escapeHtml(copy.title)}</title>
<style>${QC_PDF_STYLES}</style>
</head>
<body>
<header>
<div class="app">Sincro Studio</div>
<h1>${escapeHtml(copy.title)}</h1>
</header>
<dl>${identity}</dl>
<div class="verdict">${tally("blocking", report.counts.blocking, copy.blockingCount)}${tally("advisory", report.counts.advisory, copy.advisoryCount)}</div>
<h2>${escapeHtml(copy.limitsHeading)}</h2>
<table class="pairs"><tbody>${limitRows}</tbody></table>
<h2>${escapeHtml(copy.checksHeading)}</h2>
<table class="pairs"><tbody>${checkRows}</tbody></table>
<h2>${escapeHtml(copy.caveatsHeading)}</h2>
<ul>${caveatItems}</ul>
<h2>${escapeHtml(copy.issuesHeading)}</h2>
${issuesSection}
<footer>${escapeHtml(copy.footer)}</footer>
</body>
</html>
`;
}
