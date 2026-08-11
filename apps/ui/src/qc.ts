import {
  MAX_CUE_DURATION_MS,
  MIN_GAP_RANGE_MS,
  QC_CODES,
  READING_SPEED_WARNING_MARGIN,
  cloneQcProfile,
  type QcCode,
  type QcLimits,
  type QcMeasurementUnit,
  type QcProfile,
  type QcReport,
  type QcReportCaveat,
  type QcSeverity
} from "../../../packages/subtitle-core/src/index.js";
import type { DesktopQcProfilesSnapshot } from "../../desktop/src/contracts.js";
import type { UiLanguage } from "./i18n.js";
import { numberLocale } from "./i18n.js";
import type { QcCopy, QcDraftErrorCode, QcFactoryProfileId } from "./qc-i18n.js";

/**
 * Capa de presentación de los perfiles de QC y del reporte de entrega (P1-14).
 *
 * Todo lo de aquí es puro: recibe el modelo que produce `subtitle-core` y devuelve cadenas o
 * estructuras listas para pintar. Nada mide, nada valida por su cuenta y nada llama al puente. Está
 * separado de los componentes para poder probarlo sin montar React, que es lo que hace
 * `tests/qc-report-ui.test.ts`.
 */

/**
 * Rangos que el usuario puede escribir en un perfil.
 *
 * Son los mismos que impone `validateQcProfile` en el núcleo, repetidos aquí a propósito y no por
 * descuido: el núcleo los hace cumplir lanzando un `RangeError` **en español**, y esta interfaz
 * existe en nueve idiomas y tiene que explicar cada campo *antes* de que el usuario pulse guardar. La
 * prueba `tests/qc-report-ui.test.ts` comprueba contra el núcleo que estos números siguen coincidiendo
 * con los suyos, para que la única forma de que se separen sea que alguien ignore una prueba en rojo.
 */
export const QC_CHARACTERS_RANGE = { minimum: 1, maximum: 80 } as const;
export const QC_LINES_RANGE = { minimum: 1, maximum: 4 } as const;
export const QC_READING_SPEED_RANGE = { minimum: 1, maximum: 100 } as const;
export const QC_MIN_DURATION_MS = 1;
export const QC_PROFILE_NAME_MAX = 80;
export { MAX_CUE_DURATION_MS, MIN_GAP_RANGE_MS };

/** El perfil que se está escribiendo. Es estado de la interfaz, todavía no un `QcProfile`. */
export interface QcProfileForm {
  id: string;
  name: string;
  limits: QcLimits;
  severity: Record<QcCode, QcSeverity>;
  /** Nombre del perfil del que se duplicó, sólo para decírselo al usuario. */
  basedOnName: string | null;
  /** `true` mientras no exista en disco: decide el título del formulario y si borrar tiene sentido. */
  isNew: boolean;
}

const FACTORY_PROFILE_IDS: readonly QcFactoryProfileId[] = [
  "factory-default",
  "factory-strict",
  "factory-structural"
];

function isFactoryProfileId(value: string): value is QcFactoryProfileId {
  return (FACTORY_PROFILE_IDS as readonly string[]).includes(value);
}

/** Rellena los marcadores de una frase traducida. Ver el encabezado de `qc-i18n.ts`. */
export function fillQcSentence(
  template: string,
  // `min` y `max` admiten cadena porque hay frases que llevan dentro un número ya escrito en el
  // idioma de quien mira —«entre 1 y 6,5 segundos»—: convertirlo aquí con `String()` le pondría el
  // punto decimal del inglés a los cinco idiomas que usan coma.
  values: {
    n?: number | string;
    name?: string;
    min?: number | string;
    max?: number | string;
    limit?: number | string;
  }
): string {
  return template
    .replace("{n}", values.n === undefined ? "" : String(values.n))
    .replace("{name}", values.name ?? "")
    .replace("{min}", values.min === undefined ? "" : String(values.min))
    .replace("{max}", values.max === undefined ? "" : String(values.max))
    .replace("{limit}", values.limit === undefined ? "" : String(values.limit));
}

/**
 * Número tal y como lo escribe el idioma de la interfaz.
 *
 * En la pantalla sí se usa la coma decimal de quien mira —«17,5 cps» en español— porque aquí no hay
 * ningún contrato que respetar; el punto decimal del CSV es otra decisión y vive en `qc-report.ts`,
 * donde el archivo lo lee un guion del cliente y no una persona.
 */
export function formatQcNumber(language: UiLanguage, value: number): string {
  if (!Number.isFinite(value)) return "";
  return new Intl.NumberFormat(numberLocale(language), { maximumFractionDigits: 1 }).format(value);
}

export function qcUnitLabel(copy: QcCopy, unit: QcMeasurementUnit): string {
  switch (unit) {
    case "characters": return copy.unitCharacters;
    case "lines": return copy.unitLines;
    case "characters-per-second": return copy.unitCps;
    case "milliseconds": return copy.unitMilliseconds;
    case "none": return "";
  }
}

/**
 * Una medida con su unidad, o el guion largo cuando no hay magnitud.
 *
 * El guion no es decorativo: `evaluateQc` reporta medida, límite y unidad nulos cuando la incidencia
 * no es una cantidad —un cue vacío, o una velocidad de lectura sobre un cue de duración cero—, y una
 * celda en blanco junto a un límite se lee como un dato que falta y no como «esto no se mide así».
 */
export function formatQcValue(
  copy: QcCopy,
  language: UiLanguage,
  value: number | null,
  unit: QcMeasurementUnit
): string {
  if (value === null || !Number.isFinite(value)) return "—";
  const label = qcUnitLabel(copy, unit);
  const number = formatQcNumber(language, value);
  return label ? `${number} ${label}` : number;
}

/**
 * Los tres límites de cabecera de un perfil, en el orden en que los nombra el núcleo.
 *
 * Es un resumen y no la lista entera —las duraciones y las líneas no caben en un desplegable—; la
 * lista completa está en la ficha del perfil, que enseña las seis filas con `qcLimitRows`. Lo que sí
 * hace es no enumerar la velocidad de lectura cuando el perfil la apaga, igual que el núcleo con el
 * nombre de `factory-structural`: un límite que no se comprueba dentro del nombre del perfil es la
 * clase de aval falso que P1-14 evita en el reporte.
 */
export function qcProfileLimitsSummary(copy: QcCopy, language: UiLanguage, profile: QcProfile): string {
  const parts = [`${formatQcNumber(language, profile.limits.maxCharactersPerLine)} ${copy.unitCharacters}`];
  if (profile.severity.reading_speed !== "off") {
    parts.push(`${formatQcNumber(language, profile.limits.maxCharactersPerSecond)} ${copy.unitCps}`);
  }
  parts.push(`${formatQcNumber(language, profile.limits.minGapMs)} ${copy.unitMilliseconds}`);
  return parts.join(" · ");
}

/**
 * El nombre de un perfil, sin sus límites: traducido si es de fábrica, tal cual si lo escribió él.
 *
 * Un identificador de fábrica que esta versión no conozca se queda con el nombre que trae el núcleo,
 * que está en español pero nunca es un hueco.
 */
export function qcProfileShortName(copy: QcCopy, profile: QcProfile): string {
  if (profile.origin !== "factory" || !isFactoryProfileId(profile.id)) return profile.name;
  return copy.factoryNames[profile.id];
}

/**
 * El nombre con el que se enseña un perfil **en pantalla**.
 *
 * Los de fábrica llevan el nombre traducido **más sus límites**, porque el núcleo los nombra así a
 * propósito para que nadie los lea como un sello de conformidad; traducir sólo la palabra
 * «Predeterminado» habría perdido esa propiedad. Los del usuario se enseñan tal cual: los escribió él.
 *
 * En un desplegable o en la cabecera del reporte los límites no están a la vista en ningún otro
 * sitio, así que aquí sí compensan. Dentro del documento exportado no: ver `qcReportForExport`.
 */
export function qcProfileDisplayName(copy: QcCopy, language: UiLanguage, profile: QcProfile): string {
  if (profile.origin !== "factory" || !isFactoryProfileId(profile.id)) return profile.name;
  return `${qcProfileShortName(copy, profile)} · ${qcProfileLimitsSummary(copy, language, profile)}`;
}

/**
 * El reporte que se exporta, con el nombre del perfil traducido y **sin el resumen de límites**.
 *
 * Traducirlo hace falta: el documento lo abre el cliente del usuario, y «Predeterminado» dentro de un
 * reporte que por lo demás está en japonés no lo entiende nadie. Meterle además los límites no: el
 * reporte ya lleva `profile.limits` entero y el CSV y el PDF los imprimen en sus propias filas, así
 * que el nombre repetía un dato que el documento publica mejor al lado. Y repetirlo costaba caro:
 * la unidad de caracteres por segundo lleva barra en cinco idiomas —`Z/s`, `c/s`, `文字/秒`, `자/초`,
 * `字符/秒`— y `validateQcProfile` rechaza un nombre de perfil con barras por la invariante 8, así que
 * exportar reventaba en de, fr, ja, ko y zh con los dos perfiles de fábrica más usados. El campo
 * `name` es un nombre; los límites son datos y viajan como datos.
 *
 * Se cambia sobre una copia —`cloneQcProfile`— para no tocar la constante de fábrica que la interfaz
 * tiene en memoria.
 */
export function qcReportForExport(report: QcReport, copy: QcCopy): QcReport {
  const profile = cloneQcProfile(report.profile);
  profile.name = qcProfileShortName(copy, report.profile);
  return { ...report, profile };
}

export interface QcLimitRow {
  key: keyof QcLimits;
  label: string;
  value: string;
  /**
   * Advertencia pegada al número, o `null` cuando el límite se comprueba de verdad.
   *
   * Son dos cosas distintas y por eso no es un booleano: un límite que **nadie mide** —ninguno
   * ahora mismo, desde que el núcleo cuenta las líneas con `too_many_lines`— y un límite cuyo código
   * el perfil apagó, que es **este perfil no lo comprueba**. Sin la marca, la ficha de
   * `factory-structural` enseñaba «Velocidad de lectura: 17 cps» sobre un perfil que la tiene
   * apagada, que es un aval falso con el número a la vista.
   */
  note: string | null;
}

/**
 * El código que hace cumplir cada límite, o `null` si ninguno lo mide.
 *
 * Hoy no hay ninguno en `null`. Se conserva el hueco porque la relación no es una identidad —un
 * límite puede publicarse sin que nadie lo mida, que es como llegó `maxLines` a P1-14— y porque el
 * día que vuelva a pasar la ficha tiene que decirlo en vez de enseñar el número a secas.
 */
const LIMIT_CODES: Readonly<Record<keyof QcLimits, QcCode | null>> = {
  maxCharactersPerLine: "line_too_long",
  maxLines: "too_many_lines",
  minDurationMs: "duration",
  maxDurationMs: "duration",
  maxCharactersPerSecond: "reading_speed",
  minGapMs: "short_gap"
};

/** Los límites del perfil como filas legibles, cada una con lo que no se comprueba de ella. */
export function qcLimitRows(
  copy: QcCopy,
  language: UiLanguage,
  limits: QcLimits,
  severity?: Readonly<Record<QcCode, QcSeverity>>
): QcLimitRow[] {
  const noteFor = (key: keyof QcLimits): string | null => {
    const code = LIMIT_CODES[key];
    if (code === null) return copy.notMeasuredTag;
    return severity && severity[code] === "off" ? copy.severityNames.off : null;
  };
  const row = (key: keyof QcLimits, value: string): QcLimitRow => ({
    key,
    label: copy.limitNames[key],
    value,
    note: noteFor(key)
  });
  const seconds = (milliseconds: number): string =>
    `${formatQcNumber(language, milliseconds / 1_000)} ${copy.unitSeconds}`;
  return [
    row("maxCharactersPerLine", `${formatQcNumber(language, limits.maxCharactersPerLine)} ${copy.unitCharacters}`),
    row("maxLines", `${formatQcNumber(language, limits.maxLines)} ${copy.unitLines}`),
    row("minDurationMs", seconds(limits.minDurationMs)),
    row("maxDurationMs", seconds(limits.maxDurationMs)),
    row("maxCharactersPerSecond", `${formatQcNumber(language, limits.maxCharactersPerSecond)} ${copy.unitCps}`),
    row("minGapMs", `${formatQcNumber(language, limits.minGapMs)} ${copy.unitMilliseconds}`)
  ];
}

/** El texto de una advertencia del reporte, con los números del perfil que la produjo dentro. */
export function qcCaveatText(copy: QcCopy, language: UiLanguage, report: QcReport, caveat: QcReportCaveat): string {
  if (caveat !== "reading-speed-tolerance") return copy.caveats[caveat];
  return fillQcSentence(copy.caveats[caveat], {
    limit: formatQcNumber(language, report.profile.limits.maxCharactersPerSecond),
    n: formatQcNumber(language, READING_SPEED_WARNING_MARGIN)
  });
}

export interface QcCodeTally {
  code: QcCode;
  blocking: number;
  advisory: number;
}

/**
 * Cuántas incidencias hay de cada código, en el orden estable de `QC_CODES`.
 *
 * Sirve para el resumen compacto del estudio: con trescientas incidencias, una lista plana no dice
 * nada y «12 líneas largas, 4 solapes» sí dice por dónde empezar.
 */
export function qcCodeTallies(report: QcReport): QcCodeTally[] {
  return QC_CODES
    .map((code) => ({
      code,
      blocking: report.issues.filter((issue) => issue.code === code && issue.severity === "blocking").length,
      advisory: report.issues.filter((issue) => issue.code === code && issue.severity === "advisory").length
    }))
    .filter((tally) => tally.blocking + tally.advisory > 0);
}

export interface QcCheckSummaryRow {
  severity: QcSeverity;
  label: string;
  codes: QcCode[];
}

/**
 * Qué comprueba un perfil, agrupado por severidad, para la ficha del perfil.
 *
 * Enumera **las tres** severidades y no sólo el consejo y lo apagado. La ficha de `factory-strict`
 * —que trata los siete códigos como incumplimiento— no pintaba ninguna línea, así que la propiedad
 * que define a ese perfil, que es justo lo que lo distingue del predeterminado, había que deducirla
 * del silencio. Un grupo vacío se omite: enumerar «Incumplimiento: (nada)» tampoco dice nada.
 */
export function qcCheckSummary(copy: QcCopy, profile: QcProfile): QcCheckSummaryRow[] {
  const severities: QcSeverity[] = ["blocking", "advisory", "off"];
  return severities
    .map((severity) => ({
      severity,
      label: copy.severityNames[severity],
      codes: QC_CODES.filter((code) => profile.severity[code] === severity)
    }))
    .filter((row) => row.codes.length > 0);
}

/**
 * El aviso que corresponde al estado del archivo de perfiles, o `null` cuando se leyó bien.
 *
 * Son tres estados y no dos, y la diferencia cambia lo que el usuario debe hacer: ver `storeStatus`
 * en `DesktopQcProfilesSnapshot`. Con `ok` no se enseña nada: un aviso permanente que dice que todo
 * está bien es un aviso que nadie lee el día que dice lo contrario.
 */
export function qcStoreStatusText(
  copy: QcCopy,
  status: DesktopQcProfilesSnapshot["storeStatus"]
): string | null {
  switch (status) {
    case "ok": return null;
    case "corrupt": return copy.storeCorrupt;
    case "unavailable": return copy.storeUnavailable;
  }
}

/**
 * Si toca invitar al usuario a crear su primer perfil propio.
 *
 * Hacen falta tres cosas y no sobra ninguna. Sin exigir la lista no vacía, el panel decía a la vez
 * «los perfiles los guarda la aplicación de escritorio, aquí no están» y «duplica uno de fábrica
 * para empezar», sobre una lista donde no había ninguno que duplicar: `profiles.every(...)` sobre
 * una lista vacía es `true` por definición. Y sin mirar el estado del almacén, un archivo que no se
 * pudo leer —donde los perfiles del usuario **siguen existiendo**— invitaba a rehacerlos encima.
 */
export function qcInvitesFirstProfile(snapshot: DesktopQcProfilesSnapshot | null): boolean {
  if (!snapshot || snapshot.storeStatus !== "ok") return false;
  return snapshot.profiles.length > 0 && snapshot.profiles.every((profile) => profile.origin === "factory");
}

/**
 * Identificador libre para un perfil nuevo.
 *
 * El juego de caracteres es el que admite el núcleo (`QC_PROFILE_ID_PATTERN`) y la semilla entra por
 * parámetro para que esto siga siendo puro y comprobable: quien llama pasa el reloj.
 */
export function nextQcProfileId(existingIds: readonly string[], seed: string): string {
  const base = `user.${seed.replace(/[^A-Za-z0-9._-]/gu, "")}`.slice(0, 60) || "user.profile";
  if (!existingIds.includes(base)) return base;
  for (let suffix = 2; suffix < 1_000; suffix += 1) {
    const candidate = `${base}-${suffix}`;
    if (!existingIds.includes(candidate)) return candidate;
  }
  return `${base}-${existingIds.length + 1}`;
}

/** Abre el formulario sobre un perfil del usuario que ya existe. */
export function qcFormFromProfile(profile: QcProfile): QcProfileForm {
  return {
    id: profile.id,
    name: profile.name,
    limits: { ...profile.limits },
    severity: { ...profile.severity },
    basedOnName: null,
    isNew: false
  };
}

/**
 * Duplica un perfil para editarlo.
 *
 * Es la única forma de partir de uno de fábrica, y por eso el formulario recuerda de cuál se copió:
 * el usuario tiene que poder ver que lo que está tocando ya no es aquel perfil, sino uno suyo.
 *
 * El nombre del duplicado nace del nombre corto y no del que se enseña con los límites dentro. Con el
 * resumen dentro, duplicar un perfil de fábrica en alemán, francés, japonés, coreano o chino producía
 * un nombre con la barra de la unidad de caracteres por segundo, y entonces el formulario nacía con
 * el error «el nombre no admite barras» acusando al usuario de algo que había escrito la interfaz.
 */
export function qcFormFromDuplicate(
  copy: QcCopy,
  language: UiLanguage,
  profile: QcProfile,
  existingIds: readonly string[],
  seed: string
): QcProfileForm {
  const displayName = qcProfileDisplayName(copy, language, profile);
  return {
    id: nextQcProfileId(existingIds, seed),
    name: fillQcSentence(copy.copySuffix, { name: qcProfileShortName(copy, profile) }).slice(0, QC_PROFILE_NAME_MAX),
    limits: { ...profile.limits },
    severity: { ...profile.severity },
    basedOnName: displayName,
    isNew: true
  };
}

/**
 * Qué le falta al formulario para poder guardarse, como códigos que la interfaz traduce.
 *
 * Se comprueba aquí y **además** en el núcleo al guardar. No es desconfianza: el núcleo lanza un
 * error en español con el primer fallo que encuentra, y lo que el usuario necesita mientras escribe
 * es ver todos los campos que están mal, en su idioma y junto al campo.
 */
export function qcFormErrors(form: QcProfileForm): QcDraftErrorCode[] {
  const errors: QcDraftErrorCode[] = [];
  const name = form.name.trim();
  if (name.length === 0) errors.push("name-required");
  else if (name.length > QC_PROFILE_NAME_MAX) errors.push("name-too-long");
  if (/[\\/]/u.test(form.name)) errors.push("name-slash");
  const { limits } = form;
  if (
    !Number.isInteger(limits.maxCharactersPerLine)
    || limits.maxCharactersPerLine < QC_CHARACTERS_RANGE.minimum
    || limits.maxCharactersPerLine > QC_CHARACTERS_RANGE.maximum
  ) {
    errors.push("characters-per-line");
  }
  if (
    !Number.isInteger(limits.maxLines)
    || limits.maxLines < QC_LINES_RANGE.minimum
    || limits.maxLines > QC_LINES_RANGE.maximum
  ) {
    errors.push("lines");
  }
  if (!Number.isFinite(limits.minDurationMs) || limits.minDurationMs < QC_MIN_DURATION_MS) {
    errors.push("duration-minimum");
  }
  if (!Number.isFinite(limits.maxDurationMs) || limits.maxDurationMs < limits.minDurationMs) {
    errors.push("duration-order");
  }
  // El techo es el del núcleo (`MAX_CUE_DURATION_MS`) y por eso se comprueba aquí también: sin esto
  // el formulario daba por bueno un perfil de 999 s, dejaba habilitado el botón de guardar y el
  // usuario se enteraba por el `RangeError` en español que devolvía el proceso principal, lejos del
  // campo que lo causó. Va aparte de `duration-order` porque son dos fallos distintos: el orden se
  // arregla subiendo la máxima y el techo se arregla bajándola.
  if (Number.isFinite(limits.maxDurationMs) && limits.maxDurationMs > MAX_CUE_DURATION_MS) {
    errors.push("duration-maximum");
  }
  if (
    !Number.isFinite(limits.maxCharactersPerSecond)
    || limits.maxCharactersPerSecond < QC_READING_SPEED_RANGE.minimum
    || limits.maxCharactersPerSecond > QC_READING_SPEED_RANGE.maximum
  ) {
    errors.push("reading-speed");
  }
  if (
    !Number.isInteger(limits.minGapMs)
    || limits.minGapMs < MIN_GAP_RANGE_MS.minimum
    || limits.minGapMs > MIN_GAP_RANGE_MS.maximum
  ) {
    errors.push("gap");
  }
  return errors;
}

/** El texto de un error del formulario con su rango dentro. */
export function qcFormErrorText(copy: QcCopy, error: QcDraftErrorCode): string {
  switch (error) {
    case "name-too-long":
      return fillQcSentence(copy.draftErrors[error], { max: QC_PROFILE_NAME_MAX });
    case "characters-per-line":
      return fillQcSentence(copy.draftErrors[error], {
        min: QC_CHARACTERS_RANGE.minimum,
        max: QC_CHARACTERS_RANGE.maximum
      });
    case "lines":
      return fillQcSentence(copy.draftErrors[error], {
        min: QC_LINES_RANGE.minimum,
        max: QC_LINES_RANGE.maximum
      });
    case "duration-minimum":
      return fillQcSentence(copy.draftErrors[error], { min: QC_MIN_DURATION_MS });
    // En segundos y no en milisegundos: el campo que el usuario acaba de escribir está en segundos,
    // y decirle «60000 ms» sobre un «999» le obliga a hacer la cuenta para saber si cumple. Sesenta
    // es entero, así que no hay coma decimal que traducir y el número se escribe igual en los nueve.
    case "duration-maximum":
      return fillQcSentence(copy.draftErrors[error], { max: MAX_CUE_DURATION_MS / 1_000 });
    case "reading-speed":
      return fillQcSentence(copy.draftErrors[error], {
        min: QC_READING_SPEED_RANGE.minimum,
        max: QC_READING_SPEED_RANGE.maximum
      });
    case "gap":
      return fillQcSentence(copy.draftErrors[error], {
        min: MIN_GAP_RANGE_MS.minimum,
        max: MIN_GAP_RANGE_MS.maximum
      });
    default:
      return copy.draftErrors[error];
  }
}

/** El formulario como perfil del usuario. Todavía sin validar: eso lo hace el núcleo al guardar. */
export function qcProfileFromForm(form: QcProfileForm): QcProfile {
  return {
    id: form.id,
    name: form.name.trim(),
    origin: "user",
    limits: { ...form.limits },
    severity: { ...form.severity }
  };
}

/**
 * Nombre sugerido para el archivo exportado, **sin ruta ni extensión** (invariante 8).
 *
 * El proceso principal lo sanea igualmente y le pone la extensión; aquí sólo se propone algo que el
 * usuario reconozca en el diálogo de guardado.
 */
export function qcExportSuggestedName(documentName: string): string {
  // Se recortan directorios y unidad aunque quien llama ya mande sólo el nombre: es la misma
  // precaución que toma `qcDocumentLabel` en el núcleo, y aquí el valor viaja a un diálogo de
  // guardado que el usuario puede tener compartiendo pantalla.
  const withoutDirectories = (documentName.split(/[\\/]/u).at(-1) ?? "").replace(/^[A-Za-z]:/u, "");
  const stem = withoutDirectories.replace(/\.[^.]{1,8}$/u, "").trim();
  return `${stem || "sincro"}-qc`;
}
