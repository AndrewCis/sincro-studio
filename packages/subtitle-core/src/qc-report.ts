import {
  formatQcTimecode,
  QC_CODES,
  READING_SPEED_WARNING_MARGIN,
  STRUCTURAL_GAP_MS
} from "./index.js";
import type { QcLimits, QcReport } from "./index.js";

/**
 * Serialización del reporte de QC (P1-14). Funciones puras: no tocan disco, red ni Electron.
 *
 * Vive fuera de `index.ts` para que la dependencia vaya en un solo sentido —quien serializa conoce
 * el modelo, el modelo no conoce a quien serializa— y para que medir no arrastre nunca el coste ni
 * los formatos de exportar.
 */

export const QC_REPORT_SCHEMA = "sincro-qc-report";
export const QC_REPORT_VERSION = 1;

/**
 * Cabeceras del CSV, **en inglés y estables**.
 *
 * Decisión, porque tiene consecuencias: el CSV es el formato que un cliente abre con un script, y
 * una cabecera traducida convierte el idioma de la interfaz en parte del contrato del archivo —el
 * mismo reporte dejaría de poder leerse por cambiar el idioma del programa, y el usuario no tendría
 * forma de saber por qué—. El documento legible y traducido es el PDF; el CSV es el intercambiable.
 * Por el mismo motivo el separador decimal es el punto y el de columnas la coma: son la convención
 * de intercambio, no la del idioma de quien lo abre.
 */
export const QC_CSV_COLUMNS: readonly string[] = [
  "section",
  "key",
  "severity",
  "cue",
  "in",
  "out",
  "measured",
  "limit",
  "unit",
  "text",
  "profile"
];

/**
 * Unidades de las filas `limit`, que no son medidas de un cue y no tienen código propio.
 *
 * **Están los seis límites del perfil, `maxLines` incluido, porque los seis se miden.** Estuvo fuera
 * mientras nadie contaba las líneas: publicarlo entonces hacía que un archivo ajeno con cues de
 * cuatro líneas —el caso de uso entero de `factory-structural`— saliera con cero incidencias bajo
 * una fila que decía «límite: 2 líneas», que es un aval falso. Lo que cerró el hueco no fue callar
 * el límite sino contarlas; ver `QC_REPORT_ONLY_CODES` y `QcLimits.maxLines`.
 */
const LIMIT_UNITS: ReadonlyArray<readonly [keyof QcLimits, string, string]> = [
  ["maxCharactersPerLine", "max_characters_per_line", "characters"],
  ["maxLines", "max_lines", "lines"],
  ["minDurationMs", "min_duration_ms", "milliseconds"],
  ["maxDurationMs", "max_duration_ms", "milliseconds"],
  ["maxCharactersPerSecond", "max_characters_per_second", "characters-per-second"],
  ["minGapMs", "min_gap_ms", "milliseconds"]
];

/**
 * Prefijos con los que una celda se convierte en fórmula al abrir el archivo en una hoja de cálculo.
 *
 * No es una precaución teórica y no es sólo seguridad: es un archivo que el usuario **envía a su
 * cliente**, y un diálogo de guion en español empieza por «-» tan a menudo como el que más. Sin
 * neutralizar, Excel intenta evaluar `- ¿Vienes?` y enseña `#¿NOMBRE?` donde debía ir el subtítulo,
 * así que el mismo arreglo evita la ejecución de una fórmula ajena y que el documento se vea roto.
 */
const CSV_FORMULA_PREFIXES: readonly string[] = ["=", "+", "-", "@", "\t", "\r"];

/** Un número escrito por nosotros. `-30` es la separación negativa de un solape, no una fórmula. */
const PLAIN_NUMBER = /^-?\d+(?:\.\d+)?$/u;

/**
 * Escapa una celda según RFC 4180 y neutraliza la inyección de fórmulas.
 *
 * La neutralización antepone un apóstrofo, que es la marca de texto que entienden las hojas de
 * cálculo. Es visible y es a propósito: preferimos un apóstrofo de más en el texto a que el archivo
 * que el usuario entrega ejecute algo en la máquina de su cliente. **No se aplica a un número bien
 * formado**, porque neutralizar `-30` lo convertiría en texto y rompería cualquier suma del cliente
 * sobre la columna de medidas.
 */
export function escapeCsvCell(value: string): string {
  const first = value.slice(0, 1);
  const guarded = first !== "" && !PLAIN_NUMBER.test(value) && CSV_FORMULA_PREFIXES.includes(first)
    ? `'${value}`
    : value;
  return /["\r\n,]/u.test(guarded) ? `"${guarded.replace(/"/gu, "\"\"")}"` : guarded;
}

function formatNumber(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return "";
  if (Number.isInteger(value)) return String(value);
  // Tres decimales bastan para caracteres por segundo y evitan que un artefacto binario —17,000000
  // 000000004— acabe en un documento que se entrega. El separador es el punto: ver `QC_CSV_COLUMNS`.
  return value.toFixed(3).replace(/0+$/u, "").replace(/\.$/u, "");
}

interface QcCsvRow {
  section: "summary" | "limit" | "check" | "caveat" | "issue";
  key: string;
  severity?: string;
  cue?: number;
  in?: string;
  out?: string;
  measured?: number | null;
  limit?: number | null;
  unit?: string;
  text?: string;
}

/**
 * Las filas del reporte, ya ordenadas y sin escapar, para que el CSV y el PDF enseñen exactamente lo
 * mismo en el mismo orden. Cada valor ya es una cadena; los números vienen formateados.
 *
 * El orden no es decorativo. Primero lo que el documento afirma sobre sí mismo —perfil, cadencia,
 * recuentos—, después los límites, después **qué se comprobó y qué no**, después las advertencias y
 * sólo al final las incidencias. Un reporte sin incidencias sigue llevando todo lo anterior: si la
 * tabla empezara por las incidencias, un archivo limpio saldría vacío y parecería un aval.
 */
export function qcReportRows(report: QcReport): string[][] {
  const rows: QcCsvRow[] = [
    { section: "summary", key: "document", text: report.documentName },
    { section: "summary", key: "profile_name", text: report.profile.name },
    { section: "summary", key: "profile_origin", text: report.profile.origin }
  ];
  if (report.generatedAt !== null) {
    rows.push({ section: "summary", key: "generated_at", text: report.generatedAt });
  }
  rows.push({ section: "summary", key: "timecode_format", text: report.timecodeFormat });
  if (report.frameRate) {
    const { numerator, denominator } = report.frameRate;
    rows.push({
      section: "summary",
      key: "frame_rate",
      measured: report.frameRate.fps,
      unit: "frames-per-second",
      // La fracción exacta va como texto para que no la redondee nadie: 24000/1001 no es 23,976.
      text: numerator !== undefined && denominator !== undefined ? `${numerator}/${denominator}` : ""
    });
  }
  rows.push({ section: "summary", key: "cues_examined", measured: report.cueCount, unit: "count" });
  if (report.mediaDurationMs !== null) {
    rows.push({
      section: "summary",
      key: "media_duration_ms",
      measured: report.mediaDurationMs,
      unit: "milliseconds"
    });
  }
  rows.push(
    { section: "summary", key: "blocking_issues", severity: "blocking", measured: report.counts.blocking, unit: "count" },
    { section: "summary", key: "advisory_issues", severity: "advisory", measured: report.counts.advisory, unit: "count" }
  );
  for (const [key, label, unit] of LIMIT_UNITS) {
    rows.push({ section: "limit", key: label, limit: report.profile.limits[key], unit });
  }
  // Un solape se reporta contra este suelo estructural y no contra `min_gap_ms`: dos cues que
  // comparten un milisegundo se solapan para cualquier reproductor, con perfil o sin él. Sin esta
  // fila el documento enseñaba dos límites de separación —1 y 80— sin decir cuál regía cada código,
  // y el déficit que el cliente calculara por la columna `limit` no era el que tiene que corregir.
  rows.push({ section: "limit", key: "structural_gap_ms", limit: STRUCTURAL_GAP_MS, unit: "milliseconds" });
  // Ver el caveat `reading-speed-tolerance`: el límite publicado es el contratado, y el disparo está
  // en ese límite más esta tolerancia. Sólo se declara si el perfil comprueba la velocidad; si la
  // apagó, ya está enumerada entre lo no comprobado y esta fila sólo sería ruido.
  if (report.profile.severity.reading_speed !== "off") {
    rows.push({
      section: "limit",
      key: "reading_speed_tolerance",
      limit: READING_SPEED_WARNING_MARGIN,
      unit: "characters-per-second"
    });
  }
  for (const code of QC_CODES) {
    // `severity` de una fila `check` lleva además `unverifiable`: el perfil sí lo pedía, pero faltó
    // el dato con el que medirlo. Callarlo dejaría el código como comprobado y en verde.
    const status = report.unverifiableCodes.includes(code) ? "unverifiable" : report.profile.severity[code];
    rows.push({ section: "check", key: code, severity: status });
  }
  for (const caveat of report.caveats) {
    rows.push({ section: "caveat", key: caveat });
  }
  for (const issue of report.issues) {
    rows.push({
      section: "issue",
      key: issue.code,
      severity: issue.severity,
      cue: issue.cueId,
      in: formatQcTimecode(issue.startMs, report.frameRate),
      out: formatQcTimecode(issue.endMs, report.frameRate),
      measured: issue.measured,
      limit: issue.limit,
      unit: issue.unit,
      text: issue.text
    });
  }
  return rows.map((row) => [
    row.section,
    row.key,
    row.severity ?? "",
    row.cue === undefined ? "" : String(row.cue),
    row.in ?? "",
    row.out ?? "",
    formatNumber(row.measured ?? null),
    formatNumber(row.limit ?? null),
    row.unit ?? "",
    row.text ?? "",
    report.profile.id
  ]);
}

/**
 * El reporte como CSV.
 *
 * Empieza por BOM UTF-8 porque sin él Excel lee el archivo en la página de códigos del sistema y
 * destroza los acentos y el CJK —y el CJK es justo el material en el que un reporte de velocidad de
 * lectura importa más—. Los saltos de línea son CRLF, como pide RFC 4180 y como ya escribe el SRT.
 */
export function qcReportToCsv(report: QcReport): string {
  const lines = [QC_CSV_COLUMNS, ...qcReportRows(report)]
    .map((row) => row.map(escapeCsvCell).join(","));
  return `\uFEFF${lines.join("\r\n")}\r\n`;
}

/**
 * El reporte como JSON. Es lo que hace el documento automatizable y lo que la CLI escupe.
 *
 * Lleva `schema` y `version` porque un archivo que un tercero va a leer dentro de dos años tiene que
 * poder decir qué es sin que nadie se lo explique.
 */
export function qcReportToJson(report: QcReport): string {
  return `${JSON.stringify({ schema: QC_REPORT_SCHEMA, version: QC_REPORT_VERSION, ...report }, null, 2)}\n`;
}
