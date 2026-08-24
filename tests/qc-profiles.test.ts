import assert from "node:assert/strict";
import test from "node:test";
import {
  createUserQcProfile,
  DEFAULT_QC_PROFILE,
  DEFAULT_QC_PROFILE_ID,
  DEFAULT_SUBTITLE_CONFIG,
  DELIVERY_BLOCKING_WARNING_CODES,
  evaluateQc,
  FACTORY_QC_PROFILES,
  findQcProfile,
  formatQcTimecode,
  isQcCode,
  isSubtitleWarningCode,
  MAX_CUE_DURATION_MS,
  normalizeUserQcProfile,
  parseSrt,
  QC_CODES,
  QC_REPORT_ONLY_CODES,
  QC_WARNING_CODES,
  qcBlockingCodes,
  qcDocumentLabel,
  qcLimitsFromSubtitleConfig,
  READING_SPEED_WARNING_MARGIN,
  STRUCTURAL_GAP_MS,
  subtitleConfigFromQcProfile,
  validateCues,
  validateQcProfile
} from "../packages/subtitle-core/src/index.js";
import type { QcProfile, QcReport, SubtitleCue } from "../packages/subtitle-core/src/index.js";
import {
  escapeCsvCell,
  QC_CSV_COLUMNS,
  qcReportToCsv,
  qcReportToJson
} from "../packages/subtitle-core/src/qc-report.js";
import { validateQcCues, validateQcExportRequest } from "../apps/desktop/src/validation.js";

/**
 * Un documento con una incidencia de cada código, y sólo una por cue.
 *
 * Está construido para que cada cue rompa exactamente una regla: así el orden de salida es el orden
 * de los cues y cualquier medida de más o de menos se ve a simple vista. Los números de duración y
 * de velocidad están holgados a propósito en los cues que no deben avisar por ellos.
 */
const LONG_LINE = "Una línea deliberadamente larga que se pasa del límite de caracteres";
const FAST_LINE = "Texto rápido para leer en un segundo";
const MEDIA_DURATION_MS = 20_000;

function cue(id: number, startMs: number, endMs: number, line: string): SubtitleCue {
  return { id, startMs, endMs, lines: [line], text: line, words: [] };
}

const DOCUMENT: SubtitleCue[] = [
  cue(1, 0, 3_000, "Buenas tardes a todos."),
  cue(2, 3_200, 7_200, LONG_LINE),
  cue(3, 7_100, 10_000, "Se solapa con el anterior."),
  cue(4, 10_030, 12_000, "Casi pegado al anterior."),
  cue(5, 12_500, 13_500, FAST_LINE),
  cue(6, 14_000, 14_500, "Hola"),
  cue(7, 15_000, 16_500, "   "),
  cue(8, 18_000, 21_000, "Termina después del medio.")
];

/** El código y el cue de cada incidencia, que es lo que se compara en casi todas las pruebas. */
function fingerprint(report: QcReport): string[] {
  return report.issues.map((issue) => `${issue.cueId}:${issue.code}:${issue.severity}`);
}

function evaluateWith(profile: QcProfile): QcReport {
  return evaluateQc({ cues: DOCUMENT, profile, mediaDurationMs: MEDIA_DURATION_MS });
}

function factory(id: string): QcProfile {
  const profile = FACTORY_QC_PROFILES.find((candidate) => candidate.id === id);
  assert.ok(profile, `falta el perfil de fábrica ${id}`);
  return profile;
}

/** Las filas del CSV ya partidas, sin BOM ni cabecera. */
function csvRows(csv: string): string[] {
  return csv.replace(/^\uFEFF/u, "").split("\r\n").filter((line) => line.length > 0).slice(1);
}

test("el perfil predeterminado reproduce exactamente la configuración de siempre", () => {
  assert.equal(DEFAULT_QC_PROFILE.id, DEFAULT_QC_PROFILE_ID);
  assert.equal(DEFAULT_QC_PROFILE.origin, "factory");
  assert.deepEqual(DEFAULT_QC_PROFILE.limits, qcLimitsFromSubtitleConfig(DEFAULT_SUBTITLE_CONFIG));
  // El puente hacia el compositor tiene que devolver la configuración de fábrica intacta: si algún
  // día no coincide, recomponer «con el perfil predeterminado» cambiaría los tiempos entregados.
  assert.deepEqual(subtitleConfigFromQcProfile(DEFAULT_QC_PROFILE), DEFAULT_SUBTITLE_CONFIG);
});

test("los códigos que invalidan una entrega siguen siendo los mismos que antes de los perfiles", () => {
  // La lista literal que `DELIVERY_BLOCKING_WARNING_CODES` tenía escrita a mano cuando la introdujo
  // D-029, con su orden. No está en `baseline-0.0.1` —ahí la constante todavía no existía—, así que
  // el punto de comparación es el commit de D-029 y no el tag. `benchmark-core` decide con ella si
  // una entrega pasa: derivarla del perfil no puede cambiar el veredicto de quien no elige perfil.
  assert.deepEqual(
    [...DELIVERY_BLOCKING_WARNING_CODES],
    ["overlap", "empty", "past_media", "line_too_long", "short_gap"]
  );
  assert.equal(DEFAULT_QC_PROFILE.severity.reading_speed, "advisory");
  assert.equal(DEFAULT_QC_PROFILE.severity.duration, "advisory");
  // Y la lista es derivada de verdad: ningún código bloqueante del perfil se queda fuera. Es la
  // ceguera que D-029 prohíbe, y la única forma de que vuelva es que alguien la escriba otra vez.
  for (const code of QC_WARNING_CODES) {
    assert.equal(
      DELIVERY_BLOCKING_WARNING_CODES.includes(code),
      DEFAULT_QC_PROFILE.severity[code] === "blocking",
      code
    );
  }
  // Pero sólo con los códigos que el compositor puede emitir. `too_many_lines` es incumplimiento
  // para el perfil —lo mide el reporte— y aun así no entra aquí: quien consume esta lista compara
  // contra los avisos de `validateCues`, donde ese código no aparece jamás, así que dejarlo entrar
  // sería prometer una comprobación que por esa vía no se hace.
  assert.equal(DEFAULT_QC_PROFILE.severity.too_many_lines, "blocking");
  assert.deepEqual(qcBlockingCodes(DEFAULT_QC_PROFILE), [...DELIVERY_BLOCKING_WARNING_CODES, "too_many_lines"]);
  assert.equal((DELIVERY_BLOCKING_WARNING_CODES as readonly string[]).includes("too_many_lines"), false);
  for (const code of QC_REPORT_ONLY_CODES) {
    assert.equal(isSubtitleWarningCode(code), false, code);
    assert.equal(isQcCode(code), true, code);
  }
});

test("cada perfil de fábrica mapea todos los códigos y ninguno se repite", () => {
  assert.ok(FACTORY_QC_PROFILES.length >= 3);
  const ids = FACTORY_QC_PROFILES.map((profile) => profile.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const profile of FACTORY_QC_PROFILES) {
    assert.equal(profile.origin, "factory");
    for (const code of QC_CODES) {
      assert.ok(["blocking", "advisory", "off"].includes(profile.severity[code]), `${profile.id}/${code}`);
    }
  }
});

test("los avisos en español no cambiaron al pasar la medida al motor de QC", () => {
  // Es la prueba de la refactorización: `validateCues` ahora mide con `measureCues`, y lo que ve el
  // estudio, la cola y el QA propio tiene que seguir siendo carácter por carácter lo de antes.
  const warnings = validateCues(DOCUMENT, { ...DEFAULT_SUBTITLE_CONFIG, mediaDurationMs: MEDIA_DURATION_MS });
  assert.deepEqual(warnings.map((warning) => `${warning.cueId}:${warning.code}`), [
    "2:line_too_long",
    "3:overlap",
    "4:short_gap",
    "5:reading_speed",
    "6:duration",
    "7:empty",
    "8:past_media"
  ]);
  const byCode = new Map(warnings.map((warning) => [warning.code, warning.message]));
  assert.equal(byCode.get("line_too_long"), "Una línea supera 42 caracteres.");
  assert.equal(byCode.get("overlap"), "El cue se solapa con el anterior.");
  assert.equal(byCode.get("short_gap"), "Sólo hay 30 ms de separación con el cue anterior; el mínimo es 80 ms.");
  assert.equal(byCode.get("reading_speed"), "Velocidad de lectura 30.0 cps.");
  assert.equal(byCode.get("duration"), "La duración del cue está fuera del intervalo permitido.");
  assert.equal(byCode.get("empty"), "El cue está vacío.");
  assert.equal(byCode.get("past_media"), "El cue termina después del medio.");
});

test("una entrega en chino se mide de verdad: el punto ciego mordía en los SRT importados", () => {
  // El caso de uso entero de P1-14 es abrir la entrega de otra casa para medirla, y `parseSrt`
  // conserva las líneas tal y como vienen. Una línea china no lleva espacios, así que con la exención
  // vieja —«no lleva espacios» por «no se puede partir»— el informe publicaba «42 caracteres por
  // línea» y no comprobaba ni una. Es el aval falso más caro que se le puede firmar a un cliente que
  // entrega en CJK. La salida propia no caía en el hueco porque el compositor une con espacios.
  const linea = "中文字幕行".repeat(18);
  assert.equal(linea.length, 90);
  const cues = parseSrt(`1\r\n00:00:01,000 --> 00:00:08,000\r\n${linea}\r\n`);
  assert.equal(cues.length, 1);
  const report = evaluateQc({ cues, profile: DEFAULT_QC_PROFILE, mediaDurationMs: MEDIA_DURATION_MS });
  const larga = report.issues.find((issue) => issue.code === "line_too_long");
  assert.equal(larga?.severity, "blocking");
  assert.equal(larga?.measured, 90);
  assert.equal(larga?.limit, 42);
  assert.ok(csvRows(qcReportToCsv(report)).some((row) => row.startsWith("issue,line_too_long,blocking,")));
  // Y los avisos de siempre dicen lo mismo: el estudio y el informe no pueden discrepar por esto.
  const warnings = validateCues(cues, { ...DEFAULT_SUBTITLE_CONFIG, mediaDurationMs: MEDIA_DURATION_MS });
  assert.deepEqual(warnings.map((warning) => warning.code), ["line_too_long"]);
  // Lo que sigue exento es lo que de verdad no se puede partir: una URL más larga que el límite no se
  // arregla por un espacio que no existe, y acusarla sería ruido sobre el que el usuario no actúa.
  const url = "https://ejemplo.com/temporada-1/episodio-12/entrega-final-revisada.html";
  assert.ok(url.length > DEFAULT_QC_PROFILE.limits.maxCharactersPerLine);
  const conUrl = evaluateQc({
    cues: parseSrt(`1\r\n00:00:01,000 --> 00:00:08,000\r\n${url}\r\n`),
    profile: DEFAULT_QC_PROFILE,
    mediaDurationMs: MEDIA_DURATION_MS
  });
  assert.deepEqual(conUrl.issues, []);
});

test("la severidad es del perfil: la misma velocidad de lectura es consejo o incumplimiento", () => {
  const relaxed = evaluateWith(DEFAULT_QC_PROFILE);
  const strict = evaluateWith(factory("factory-strict"));
  const readingSpeed = (report: QcReport): string | undefined =>
    report.issues.find((issue) => issue.code === "reading_speed")?.severity;
  assert.equal(readingSpeed(relaxed), "advisory");
  assert.equal(readingSpeed(strict), "blocking");
  assert.deepEqual(relaxed.counts, { blocking: 5, advisory: 2 });
  assert.deepEqual(strict.counts, { blocking: 7, advisory: 0 });
  // Y el documento medido es el mismo: cambiar de perfil no reescribió un solo cue.
  assert.deepEqual(relaxed.issues.map((issue) => issue.cueId), strict.issues.map((issue) => issue.cueId));
});

test("un perfil que apaga un código no lo mide y el reporte enumera lo que no comprobó", () => {
  const report = evaluateWith(factory("factory-structural"));
  assert.equal(report.issues.some((issue) => issue.code === "reading_speed"), false);
  assert.equal(report.issues.some((issue) => issue.code === "duration"), false);
  assert.deepEqual(report.uncheckedCodes, ["duration", "reading_speed"]);
  assert.ok(report.caveats.includes("checks-disabled"));
  assert.deepEqual(report.counts, { blocking: 5, advisory: 0 });
  // Sin esta fila, un reporte «sin incidencias de velocidad» pasaría por un aval de la velocidad.
  const rows = csvRows(qcReportToCsv(report));
  assert.ok(rows.includes("check,reading_speed,off,,,,,,,,factory-structural"));
  assert.ok(rows.includes("caveat,checks-disabled,,,,,,,,,factory-structural"));
});

const SEIS_LINEAS: SubtitleCue = {
  id: 1,
  startMs: 0,
  endMs: 6_000,
  lines: ["Línea uno", "Línea dos", "Línea tres", "Línea cuatro", "Línea cinco", "Línea seis"],
  text: "Línea uno Línea dos Línea tres Línea cuatro Línea cinco Línea seis",
  words: []
};

test("el reporte cuenta las líneas por cue y lo publica como el límite que es", () => {
  // Era el aval falso más caro del documento: un archivo ajeno de seis líneas —el caso de uso entero
  // de `factory-structural`, que `parseSrt` conserva tal cual— salía con «0 incidencias» bajo un
  // perfil que anunciaba «límite: 2 líneas». Un cue de tres líneas donde la especificación dice dos
  // es un rechazo de entrega, así que se cuenta.
  for (const profile of FACTORY_QC_PROFILES) {
    const report = evaluateQc({ cues: [SEIS_LINEAS], profile, mediaDurationMs: MEDIA_DURATION_MS });
    const lineas = report.issues.find((issue) => issue.code === "too_many_lines");
    assert.equal(lineas?.severity, "blocking", profile.id);
    assert.equal(lineas?.measured, 6, profile.id);
    assert.equal(lineas?.limit, profile.limits.maxLines, profile.id);
    assert.equal(lineas?.unit, "lines", profile.id);
    assert.equal(lineas?.cueId, 1, profile.id);
    const rows = csvRows(qcReportToCsv(report));
    // El límite vuelve a la tabla porque ya se mide, y el código tiene su fila `check` como el resto.
    assert.ok(rows.some((row) => row.startsWith("limit,max_lines,")
      && row.endsWith(`,${profile.limits.maxLines},lines,,${profile.id}`)), profile.id);
    assert.ok(rows.includes(`check,too_many_lines,blocking,,,,,,,,${profile.id}`), profile.id);
    // Y la advertencia que decía que no se comprobaban ya no es cierta, así que no se emite.
    assert.equal(report.caveats.some((caveat) => String(caveat).includes("line-count")), false, profile.id);
    assert.equal(rows.some((row) => row.startsWith("caveat,line-count")), false, profile.id);
  }
  // Un cue dentro del límite no produce nada: se cuenta el exceso, no el hecho de tener dos líneas.
  const dosLineas = evaluateQc({
    cues: [{ ...SEIS_LINEAS, lines: ["Línea uno", "Línea dos"], text: "Línea uno Línea dos" }],
    profile: DEFAULT_QC_PROFILE,
    mediaDurationMs: MEDIA_DURATION_MS
  });
  assert.deepEqual(dosLineas.issues, []);
  // Y un perfil que lo apague lo enumera entre lo no comprobado, como cualquier otro código.
  const sinLineas = createUserQcProfile({
    id: "sin-conteo-de-lineas",
    name: "Sin conteo de líneas",
    limits: DEFAULT_QC_PROFILE.limits,
    severity: { too_many_lines: "off" }
  });
  const apagado = evaluateQc({ cues: [SEIS_LINEAS], profile: sinLineas, mediaDurationMs: MEDIA_DURATION_MS });
  assert.deepEqual(apagado.issues, []);
  assert.deepEqual(apagado.uncheckedCodes, ["too_many_lines"]);
});

test("una línea en blanco de más cuenta como línea", () => {
  // Lo prometía el comentario de `too_many_lines` —«ocupa pantalla igual y la casa de subtitulado la
  // cuenta»— y no lo defendía nadie: descartar las vacías antes de contar dejaba la suite entera en
  // verde. `parseSrt` no las produce, pero el estudio sí, y basta un salto de línea de más al editar
  // un cue para que lo que se entrega tenga tres líneas donde la especificación dice dos.
  const conVacia: SubtitleCue = {
    id: 1,
    startMs: 0,
    endMs: 3_000,
    lines: ["Primera línea", "", "Segunda línea"],
    text: "Primera línea\n\nSegunda línea",
    words: []
  };
  const report = evaluateQc({ cues: [conVacia], profile: DEFAULT_QC_PROFILE, mediaDurationMs: MEDIA_DURATION_MS });
  const lineas = report.issues.find((issue) => issue.code === "too_many_lines");
  assert.equal(lineas?.measured, 3, "la línea en blanco cuenta: son tres líneas, no dos");
  assert.equal(lineas?.limit, 2);
  assert.equal(lineas?.severity, "blocking");
  assert.deepEqual(report.issues.map((issue) => issue.code), ["too_many_lines"]);
  // Sin ella el mismo cue cumple: lo que se mide es el exceso, no el hecho de llevar una vacía.
  const sinVacia = evaluateQc({
    cues: [{ ...conVacia, lines: ["Primera línea", "Segunda línea"] }],
    profile: DEFAULT_QC_PROFILE,
    mediaDurationMs: MEDIA_DURATION_MS
  });
  assert.deepEqual(sinVacia.issues, []);
  // Y llega así desde el estudio: el puente tampoco normaliza las líneas antes de medirlas.
  assert.deepEqual(
    validateQcCues([{ startMs: 0, endMs: 3_000, text: conVacia.text, lines: conVacia.lines }])[0]?.lines,
    conVacia.lines
  );
});

test("la incidencia de líneas de más sobrevive al puente hacia el proceso principal", () => {
  // El código es nuevo y el validador del proceso principal comprueba los suyos contra juegos
  // cerrados: si se hubiera quedado con el juego del compositor, el informe se podría ver en
  // pantalla y no se podría exportar, que es la peor de las dos mitades.
  const report = evaluateQc({ cues: [SEIS_LINEAS], profile: DEFAULT_QC_PROFILE, mediaDurationMs: MEDIA_DURATION_MS });
  const request = JSON.parse(JSON.stringify({ report, format: "csv", interfaceLanguage: "es" })) as unknown;
  const validated = validateQcExportRequest(request);
  assert.deepEqual(validated.report.issues.map((issue) => `${issue.code}:${issue.severity}`), ["too_many_lines:blocking"]);
  assert.deepEqual(validated.report.counts, { blocking: 1, advisory: 0 });
  assert.equal(validated.report.issues[0]?.unit, "lines");
});

test("contar las líneas no cambió lo que el resto de la aplicación llama aviso", () => {
  // La trampa de este código: el compositor no lo emite. `validateCues` alimenta la cola, el estudio
  // y el `.qa.json`, y `DELIVERY_BLOCKING_WARNING_CODES` decide con ella si una entrega pasa, así que
  // un aviso nuevo ahí habría cambiado de golpe el veredicto de todo eso sobre archivos ya medidos.
  const warnings = validateCues([SEIS_LINEAS], { ...DEFAULT_SUBTITLE_CONFIG, mediaDurationMs: MEDIA_DURATION_MS });
  assert.deepEqual(warnings.map((warning) => warning.code), []);
  assert.equal(warnings.some((warning) => String(warning.code) === "too_many_lines"), false);
  // Y el mismo cue medido por el reporte sí lo dice: son dos preguntas distintas, no dos verdades.
  const report = evaluateQc({ cues: [SEIS_LINEAS], profile: DEFAULT_QC_PROFILE, mediaDurationMs: MEDIA_DURATION_MS });
  assert.deepEqual(report.issues.map((issue) => issue.code), ["too_many_lines"]);
});

test("la tolerancia de la velocidad de lectura se declara en el documento", () => {
  // El disparo está en el límite más la tolerancia, así que con un perfil que dice 17 cps el primer
  // cue marcado va por encima de 18. Sin declararlo, un cliente que filtrara el CSV por
  // `measured > limit` obtenía un veredicto distinto del que cuenta la cabecera del mismo archivo.
  const cps = (caracteres: number): SubtitleCue => ({
    id: 1,
    startMs: 0,
    endMs: 2_000,
    lines: ["a".repeat(caracteres)],
    text: "a".repeat(caracteres),
    words: []
  });
  const limite = DEFAULT_QC_PROFILE.limits.maxCharactersPerSecond;
  const enElUmbral = evaluateQc({ cues: [cps(2 * (limite + READING_SPEED_WARNING_MARGIN))], profile: DEFAULT_QC_PROFILE });
  assert.deepEqual(enElUmbral.issues, [], "estar justo en el umbral efectivo todavía cumple");
  const porEncima = evaluateQc({ cues: [cps(2 * (limite + READING_SPEED_WARNING_MARGIN) + 1)], profile: DEFAULT_QC_PROFILE });
  assert.equal(porEncima.issues[0]?.code, "reading_speed");
  assert.equal(porEncima.issues[0]?.limit, limite, "el límite publicado es el contratado, no el umbral");
  const rows = csvRows(qcReportToCsv(porEncima));
  assert.ok(rows.some((row) => row.endsWith(`,${READING_SPEED_WARNING_MARGIN},characters-per-second,,factory-default`)
    && row.startsWith("limit,reading_speed_tolerance,")), rows.join("\n"));
  assert.ok(porEncima.caveats.includes("reading-speed-tolerance"));
  // Si el perfil apaga la velocidad, ya está enumerada entre lo no comprobado y la fila sobra.
  const structural = evaluateWith(factory("factory-structural"));
  assert.equal(structural.caveats.includes("reading-speed-tolerance"), false);
  assert.equal(
    csvRows(qcReportToCsv(structural)).some((row) => row.startsWith("limit,reading_speed_tolerance,")),
    false
  );
});

test("el límite de un solape es el suelo estructural, y el documento lo dice", () => {
  const rows = csvRows(qcReportToCsv(evaluateWith(DEFAULT_QC_PROFILE)));
  const overlap = evaluateWith(DEFAULT_QC_PROFILE).issues.find((issue) => issue.code === "overlap");
  assert.equal(overlap?.limit, STRUCTURAL_GAP_MS);
  // Dos límites de separación distintos conviven en el mismo documento —1 para el solape y 80 para
  // la separación editorial—, así que los dos tienen que estar declarados o el cliente calcula el
  // déficit contra el que no era.
  assert.ok(rows.some((row) => row.startsWith("limit,structural_gap_ms,")
    && row.endsWith(`,${STRUCTURAL_GAP_MS},milliseconds,,factory-default`)), rows.join("\n"));
  assert.ok(rows.some((row) => row.startsWith("limit,min_gap_ms,") && row.endsWith(",80,milliseconds,,factory-default")));
});

test("lo que el perfil pedía y no se pudo medir se declara, no se da por bueno", () => {
  const report = evaluateQc({ cues: DOCUMENT, profile: DEFAULT_QC_PROFILE });
  assert.equal(report.issues.some((issue) => issue.code === "past_media"), false);
  assert.deepEqual(report.unverifiableCodes, ["past_media"]);
  assert.ok(report.caveats.includes("checks-unverifiable"));
  assert.equal(report.mediaDurationMs, null);
  assert.ok(csvRows(qcReportToCsv(report)).includes("check,past_media,unverifiable,,,,,,,,factory-default"));
  // Y si además el perfil lo tenía apagado, no hay nada pendiente: ya está contado como no medido.
  const withoutPastMedia = createUserQcProfile({
    id: "sin-fin-de-medio",
    name: "Sin fin de medio",
    limits: DEFAULT_QC_PROFILE.limits,
    severity: { past_media: "off" }
  });
  const second = evaluateQc({ cues: DOCUMENT, profile: withoutPastMedia });
  assert.deepEqual(second.unverifiableCodes, []);
  assert.deepEqual(second.uncheckedCodes, ["past_media"]);
});

test("exportar no se fía de lo que le manden: lo que el informe declara se vuelve a derivar", () => {
  // `uncheckedCodes` ya se derivaba del perfil, pero `unverifiableCodes` y las advertencias
  // condicionales se aceptaban tal y como venían. Ésta es la carga que firmaba el aval falso: el
  // informe no tiene duración de medio —así que `past_media` no se pudo comprobar— y llega con las
  // dos listas vacías. Se exportaba un documento que declaraba comprobado lo que nadie midió.
  const medido = evaluateQc({ cues: DOCUMENT, profile: DEFAULT_QC_PROFILE });
  assert.deepEqual(medido.unverifiableCodes, ["past_media"]);
  const exportado = validateQcExportRequest(JSON.parse(JSON.stringify({
    report: { ...medido, unverifiableCodes: [], caveats: [] },
    format: "csv",
    interfaceLanguage: "es"
  })) as unknown).report;
  assert.deepEqual(exportado.unverifiableCodes, ["past_media"]);
  assert.deepEqual(exportado.caveats, medido.caveats);
  assert.ok(csvRows(qcReportToCsv(exportado)).includes("check,past_media,unverifiable,,,,,,,,factory-default"));
  // Y la otra dirección, que es la misma mentira del revés: inventarse advertencias sobre un informe
  // que sí midió todo dejaría al cliente descontando incidencias que no faltan.
  const completo = evaluateQc({
    cues: DOCUMENT,
    profile: DEFAULT_QC_PROFILE,
    mediaDurationMs: MEDIA_DURATION_MS,
    frameRate: { fps: 25 }
  });
  const inflado = validateQcExportRequest(JSON.parse(JSON.stringify({
    report: {
      ...completo,
      unverifiableCodes: ["past_media", "overlap"],
      caveats: ["checks-unverifiable", "frame-rate-unknown", "checks-disabled"]
    },
    format: "csv",
    interfaceLanguage: "es"
  })) as unknown).report;
  assert.deepEqual(inflado.unverifiableCodes, []);
  assert.deepEqual(inflado.caveats, ["limits-not-contractual", "reading-speed-tolerance"]);
  // Y la duración del medio se juzga con la regla del núcleo: un cero no es una medida, así que el
  // informe no puede publicarlo entre sus datos y a la vez dar `past_media` por comprobado.
  const cero = validateQcExportRequest(JSON.parse(JSON.stringify({
    report: { ...completo, mediaDurationMs: 0 },
    format: "csv",
    interfaceLanguage: "es"
  })) as unknown).report;
  assert.equal(cero.mediaDurationMs, null);
  assert.deepEqual(cero.unverifiableCodes, ["past_media"]);
  assert.ok(cero.caveats.includes("checks-unverifiable"));
});

test("una duración del medio que no es una medida cuenta como no conocida", () => {
  // Ausente no era la única forma de no saberla, y la comprobación débil daba el aval falso justo
  // sobre el código que el perfil marca como incumplimiento: `NaN` comparaba falso contra todos los
  // cues —cero incidencias y el código emitido como comprobado— y `0`, que es lo que devuelve la
  // inspección cuando el contenedor no declara duración, marcaba el documento entero.
  for (const invalida of [Number.NaN, Number.POSITIVE_INFINITY, 0, -1]) {
    const report = evaluateQc({ cues: DOCUMENT, profile: DEFAULT_QC_PROFILE, mediaDurationMs: invalida });
    assert.equal(report.issues.some((issue) => issue.code === "past_media"), false, String(invalida));
    assert.deepEqual(report.unverifiableCodes, ["past_media"], String(invalida));
    assert.ok(report.caveats.includes("checks-unverifiable"), String(invalida));
    assert.equal(report.mediaDurationMs, null, String(invalida));
    assert.ok(csvRows(qcReportToCsv(report)).includes("check,past_media,unverifiable,,,,,,,,factory-default"));
  }
  // Y los avisos de siempre miden lo mismo: el estudio y el reporte no pueden discrepar por esto.
  const warnings = validateCues(DOCUMENT, { ...DEFAULT_SUBTITLE_CONFIG, mediaDurationMs: Number.NaN });
  assert.equal(warnings.some((warning) => warning.code === "past_media"), false);
});

test("evaluar rechaza un perfil malformado en vez de firmar un reporte que se contradice", () => {
  // Una severidad ausente no suma en ningún recuento: la cabecera decía «0 incumplimientos, 0
  // consejos» encima de una tabla que listaba incidencias con la columna de severidad vacía. Al otro
  // lado del puente IPC el perfil llega como `unknown`, así que se comprueba aquí.
  const sinSeveridad = JSON.parse(
    JSON.stringify({ ...DEFAULT_QC_PROFILE, severity: { overlap: "blocking" } })
  ) as QcProfile;
  assert.throws(() => evaluateQc({ cues: DOCUMENT, profile: sinSeveridad }), /severidad/);
  const inventada = {
    ...DEFAULT_QC_PROFILE,
    severity: { ...DEFAULT_QC_PROFILE.severity, overlap: "crítico" }
  } as unknown as QcProfile;
  assert.throws(() => evaluateQc({ cues: DOCUMENT, profile: inventada }), /severidad/);
  const limitesImposibles = {
    ...DEFAULT_QC_PROFILE,
    limits: { ...DEFAULT_QC_PROFILE.limits, maxCharactersPerLine: -5 }
  } as QcProfile;
  assert.throws(() => evaluateQc({ cues: DOCUMENT, profile: limitesImposibles }), /caracteres por línea/);
  // Y los de fábrica pasan su propia validación: la puerta no está puesta contra ellos.
  for (const profile of FACTORY_QC_PROFILES) {
    assert.doesNotThrow(() => evaluateQc({ cues: DOCUMENT, profile }), profile.id);
  }
});

test("todos los códigos aparecen en el documento, comprobados o no", () => {
  // Si un código se quedara fuera de `QC_CODES` no tendría fila `check`, y el cliente no tendría
  // forma de saber que existe una regla que este reporte no le contó.
  const rows = csvRows(qcReportToCsv(evaluateWith(DEFAULT_QC_PROFILE)));
  for (const code of QC_CODES) {
    assert.ok(rows.some((row) => row.startsWith(`check,${code},`)), code);
  }
  assert.equal(new Set(QC_CODES).size, QC_CODES.length);
  // Y las dos listas no se pisan: un código del compositor no puede colarse como código del reporte.
  assert.deepEqual(QC_CODES.filter(isSubtitleWarningCode), [...QC_WARNING_CODES]);
});

test("cada incidencia lleva la medida y el límite como números, no dentro de una frase", () => {
  const report = evaluateWith(DEFAULT_QC_PROFILE);
  const byCode = new Map(report.issues.map((issue) => [issue.code, issue]));
  assert.deepEqual(
    { ...byCode.get("line_too_long"), text: undefined },
    {
      code: "line_too_long",
      severity: "blocking",
      cueId: 2,
      startMs: 3_200,
      endMs: 7_200,
      text: undefined,
      measured: LONG_LINE.length,
      limit: 42,
      unit: "characters"
    }
  );
  assert.equal(byCode.get("overlap")?.measured, -100);
  assert.equal(byCode.get("overlap")?.limit, 1);
  assert.equal(byCode.get("short_gap")?.measured, 30);
  assert.equal(byCode.get("short_gap")?.limit, 80);
  assert.equal(byCode.get("reading_speed")?.measured, 30);
  assert.equal(byCode.get("reading_speed")?.limit, 17);
  assert.equal(byCode.get("reading_speed")?.unit, "characters-per-second");
  // La duración reporta el extremo que se rompió, no el intervalo entero metido en una cadena.
  assert.equal(byCode.get("duration")?.measured, 500);
  assert.equal(byCode.get("duration")?.limit, DEFAULT_SUBTITLE_CONFIG.minDurationMs);
  assert.equal(byCode.get("past_media")?.measured, 21_000);
  assert.equal(byCode.get("past_media")?.limit, MEDIA_DURATION_MS);
  // Un cue vacío no tiene magnitud, y se dice con null en vez de inventar un cero comparable.
  assert.equal(byCode.get("empty")?.measured, null);
  assert.equal(byCode.get("empty")?.unit, "none");
  assert.equal(report.cueCount, DOCUMENT.length);
});

test("la duración reporta el extremo que se rompió también por arriba", () => {
  // El documento de prueba sólo rompe el mínimo, así que sin este caso el lado alto no está medido
  // por nadie y `limit` podría ser siempre `minDurationMs` sin que nada se pusiera en rojo.
  const largo = evaluateQc({ cues: [cue(1, 0, 12_000, "Dura doce segundos.")], profile: DEFAULT_QC_PROFILE });
  const duracion = largo.issues.find((issue) => issue.code === "duration");
  assert.equal(duracion?.measured, 12_000);
  assert.equal(duracion?.limit, DEFAULT_SUBTITLE_CONFIG.maxDurationMs);
  const corto = evaluateQc({ cues: [cue(1, 0, 500, "Hola")], profile: DEFAULT_QC_PROFILE });
  assert.equal(corto.issues.find((issue) => issue.code === "duration")?.limit, DEFAULT_SUBTITLE_CONFIG.minDurationMs);
});

test("un cue sin duración medible se acusa sin cifra, y se dice que no la tiene", () => {
  // Las dos verdades a la vez, que es de lo que se trata: el aviso de siempre sigue imprimiendo
  // «Infinity» —la interfaz no cambió— y el documento que se envía al cliente no puede llevar esa
  // palabra ni una celda vacía junto a un límite, que sería una acusación indistinguible de un dato
  // que falta. Pasa entera a la forma documentada de «esto no tiene magnitud».
  const cero: SubtitleCue = { id: 1, startMs: 5_000, endMs: 5_000, lines: ["Texto"], text: "Texto", words: [] };
  const warnings = validateCues([cero], DEFAULT_SUBTITLE_CONFIG);
  assert.deepEqual(warnings.map((warning) => warning.code), ["duration", "reading_speed"]);
  assert.equal(warnings[1]?.message, "Velocidad de lectura Infinity cps.");
  const report = evaluateQc({ cues: [cero], profile: DEFAULT_QC_PROFILE });
  const velocidad = report.issues.find((issue) => issue.code === "reading_speed");
  assert.equal(velocidad?.measured, null);
  assert.equal(velocidad?.limit, null);
  assert.equal(velocidad?.unit, "none");
  const row = csvRows(qcReportToCsv(report)).find((line) => line.startsWith("issue,reading_speed,"));
  assert.ok(row?.includes(",,,none,Texto,"), row);
  // Y la duración inválida sigue reportándose por su propio código, con su medida.
  assert.equal(report.issues.find((issue) => issue.code === "duration")?.measured, 0);
});

test("evaluar no toca los cues ni el perfil de fábrica", () => {
  const antes = structuredClone(DOCUMENT);
  const report = evaluateWith(factory("factory-strict"));
  evaluateWith(DEFAULT_QC_PROFILE);
  assert.deepEqual(DOCUMENT, antes, "medir es sólo lectura: cambiar de perfil no recompone");
  report.profile.name = "editado por la interfaz";
  report.profile.limits.maxCharactersPerLine = 1;
  assert.equal(factory("factory-strict").name, "Estricto · 37 caracteres · 15 cps · 100 ms");
  assert.equal(factory("factory-strict").limits.maxCharactersPerLine, 37);
});

test("los códigos de tiempo van en fotogramas cuando se conoce la cadencia y en milisegundos cuando no", () => {
  assert.equal(formatQcTimecode(0, { fps: 25 }), "00:00:00:00");
  assert.equal(formatQcTimecode(1_200, { fps: 25 }), "00:00:01:05");
  assert.equal(formatQcTimecode(3_726_045, { fps: 25 }), "01:02:06:01");
  // 23,976 cuenta a 24 fotogramas nominales, así que el primer segundo se queda en el 23. Es la
  // deriva conocida del código no drop, y por eso el reporte declara `smpte-nondrop`.
  const exact = { fps: 24_000 / 1_001, numerator: 24_000, denominator: 1_001 };
  assert.equal(formatQcTimecode(1_000, exact), "00:00:00:23");
  assert.equal(formatQcTimecode(1_000, { fps: 24_000 / 1_001 }), "00:00:00:23");
  assert.equal(formatQcTimecode(1_000, { fps: 24 }), "00:00:01:00");
  // Sin cadencia y con una cadencia que no lo es —el 1000 de la base de tiempos de un Matroska—,
  // milisegundos. Fingir que se conoce la cadencia es peor que admitir que no; ver D-030.
  assert.equal(formatQcTimecode(1_200), "00:00:01,200");
  assert.equal(formatQcTimecode(1_200, null), "00:00:01,200");
  assert.equal(formatQcTimecode(1_200, { fps: 1_000 }), "00:00:01,200");
});

test("por encima de 99 fotogramas el campo no cabe en dos dígitos y el reporte lo declara", () => {
  // `FRAME_RATE_RANGE` admite hasta 480, y ahí `HH:MM:SS:FF` deja de ser cierto. Recortar el campo
  // daría un número falso, así que se ensancha y el formato declarado cambia: un guion del cliente
  // que parsee dos dígitos tiene que poder enterarse por el propio documento.
  assert.equal(formatQcTimecode(1_000, { fps: 480 }), "00:00:01:000");
  const conMuchos = evaluateQc({ cues: DOCUMENT, profile: DEFAULT_QC_PROFILE, frameRate: { fps: 120 } });
  assert.equal(conMuchos.timecodeFormat, "smpte-nondrop-hfr");
  const normal = evaluateQc({ cues: DOCUMENT, profile: DEFAULT_QC_PROFILE, frameRate: { fps: 99 } });
  assert.equal(normal.timecodeFormat, "smpte-nondrop");
});

test("el reporte declara con qué cadencia emitió los tiempos", () => {
  const sinCadencia = evaluateWith(DEFAULT_QC_PROFILE);
  assert.equal(sinCadencia.timecodeFormat, "milliseconds");
  assert.equal(sinCadencia.frameRate, null);
  assert.ok(sinCadencia.caveats.includes("frame-rate-unknown"));
  const conCadencia = evaluateQc({
    cues: DOCUMENT,
    profile: DEFAULT_QC_PROFILE,
    mediaDurationMs: MEDIA_DURATION_MS,
    frameRate: { fps: 24_000 / 1_001, numerator: 24_000, denominator: 1_001 }
  });
  assert.equal(conCadencia.timecodeFormat, "smpte-nondrop");
  assert.equal(conCadencia.frameRate?.numerator, 24_000);
  assert.equal(conCadencia.caveats.includes("frame-rate-unknown"), false);
  const overlap = csvRows(qcReportToCsv(conCadencia)).find((row) => row.startsWith("issue,overlap,"));
  assert.ok(overlap?.includes("00:00:07:02"), overlap);
});

test("el reporte siempre advierte de que sus límites no son un contrato", () => {
  assert.ok(evaluateWith(DEFAULT_QC_PROFILE).caveats.includes("limits-not-contractual"));
  assert.ok(evaluateWith(factory("factory-strict")).caveats.includes("limits-not-contractual"));
});

test("el CSV lleva BOM, CRLF y cabeceras estables en inglés", () => {
  const csv = qcReportToCsv(evaluateWith(DEFAULT_QC_PROFILE));
  assert.equal(csv.startsWith("\uFEFF"), true, "sin BOM, Excel destroza los acentos y el CJK");
  assert.equal(csv.slice(1).split("\r\n")[0], QC_CSV_COLUMNS.join(","));
  assert.equal(csv.endsWith("\r\n"), true);
  assert.equal(csv.includes("\n") && !csv.includes("\r\n\r\n"), true);
  const rows = csvRows(csv);
  assert.ok(rows.some((row) => row.startsWith("summary,cues_examined,")));
  assert.ok(rows.some((row) => row.startsWith("limit,max_characters_per_line,")));
  // El perfil viaja en cada fila: un CSV que se concatena con otro no puede perder con qué se midió.
  assert.equal(rows.every((row) => row.endsWith(",factory-default")), true);
});

test("el CSV escapa comas, comillas y saltos de línea del texto del cue", () => {
  const report = evaluateQc({
    cues: [{ id: 1, startMs: 0, endMs: 200, lines: ["a"], text: "Dijo \"hola\", y se fue\nsin más" }],
    profile: DEFAULT_QC_PROFILE
  });
  const row = csvRows(qcReportToCsv(report)).find((line) => line.startsWith("issue,duration,"));
  assert.ok(row?.includes("\"Dijo \"\"hola\"\", y se fue\nsin más\""), row);
  assert.equal(escapeCsvCell("sin nada raro"), "sin nada raro");
  assert.equal(escapeCsvCell("con, coma"), "\"con, coma\"");
  assert.equal(escapeCsvCell("\"entrecomillado\""), "\"\"\"entrecomillado\"\"\"");
});

test("el CSV neutraliza la inyección de fórmulas sin estropear los números", () => {
  for (const peligroso of ["=SUM(A1:A9)", "+1+1", "-2+3", "@SUM(A1)", "\tformula", "\rformula"]) {
    const escaped = escapeCsvCell(peligroso);
    const value = escaped.startsWith("\"") ? escaped.slice(1, -1) : escaped;
    assert.equal(value.startsWith("'"), true, peligroso);
    assert.equal(value.slice(1), peligroso, "el texto se conserva entero detrás del apóstrofo");
  }
  // Un guion de diálogo es el caso frecuente, y sin esto Excel enseña un error donde va el subtítulo.
  assert.equal(escapeCsvCell("- ¿Vienes?"), "'- ¿Vienes?");
  // Y un número escrito por nosotros no se neutraliza: la separación negativa de un solape tiene
  // que seguir sumando en la hoja del cliente.
  assert.equal(escapeCsvCell("-100"), "-100");
  assert.equal(escapeCsvCell("30"), "30");
  assert.equal(escapeCsvCell("-0.5"), "-0.5");
  const overlap = csvRows(qcReportToCsv(evaluateWith(DEFAULT_QC_PROFILE)))
    .find((row) => row.startsWith("issue,overlap,"));
  assert.ok(overlap?.includes(",-100,1,milliseconds,"), overlap);
});

test("el JSON es el formato automatizable y conserva los números como números", () => {
  const report = evaluateQc({
    cues: DOCUMENT,
    profile: DEFAULT_QC_PROFILE,
    mediaDurationMs: MEDIA_DURATION_MS,
    documentName: "entrega.srt",
    generatedAt: "2026-08-10T12:00:00.000Z"
  });
  const parsed = JSON.parse(qcReportToJson(report)) as Record<string, unknown> & QcReport;
  assert.equal(parsed.schema, "sincro-qc-report");
  assert.equal(parsed.version, 1);
  assert.equal(parsed.documentName, "entrega.srt");
  assert.equal(parsed.generatedAt, "2026-08-10T12:00:00.000Z");
  assert.equal(parsed.profile.id, DEFAULT_QC_PROFILE_ID);
  assert.deepEqual(fingerprint(parsed), fingerprint(report));
  const shortGap = parsed.issues.find((issue) => issue.code === "short_gap");
  assert.equal(typeof shortGap?.measured, "number");
  assert.equal(typeof shortGap?.limit, "number");
});

test("ni el nombre del documento ni el del perfil pueden llevar una ruta", () => {
  // Invariante 8: el reporte se envía a un cliente y una ruta filtra el nombre real del usuario.
  assert.equal(qcDocumentLabel("C:\\Users\\alguien\\Videos\\entrega.srt"), "entrega.srt");
  assert.equal(qcDocumentLabel("/home/alguien/entrega.srt"), "entrega.srt");
  // Relativa a la unidad: no lleva separador y antes pasaba entera.
  assert.equal(qcDocumentLabel("C:entrega.srt"), "entrega.srt");
  const report = evaluateQc({
    cues: DOCUMENT,
    profile: DEFAULT_QC_PROFILE,
    documentName: "C:\\Users\\alguien\\Videos\\entrega.srt"
  });
  assert.equal(report.documentName, "entrega.srt");
  assert.equal(qcReportToCsv(report).includes("Users"), false);
  // El nombre del perfil sale en la fila `summary,profile_name` del mismo archivo, así que la puerta
  // tiene que estar puesta también ahí: se rechaza al crearlo, en vez de recortarlo en silencio.
  for (const ruta of [
    "C:\\Users\\alguien\\Trabajo\\norma",
    "C:/Users/alguien/norma",
    "C:norma.json",
    "\\\\servidor\\privado\\alguien",
    "//servidor/privado/alguien",
    "/home/alguien/norma",
    "norma de \\\\nas\\entregas",
    "%USERPROFILE%\\normas",
    "~/normas",
    // Las tres formas que se colaban: ninguna lleva unidad, ni raíz UNC, ni la carpeta del perfil
    // escrita con su nombre, así que ningún patrón las veía. Y llevan el nombre real dentro igual.
    "..\\..\\juani\\norma",
    "../../juani/norma",
    "norma en ..\\juani",
    "%APPDATA%\\Sincro\\juani",
    "$env:USERPROFILE",
    "${env:APPDATA}\\Sincro\\juani"
  ]) {
    assert.throws(
      () => createUserQcProfile({ id: "con-ruta", name: ruta, limits: DEFAULT_QC_PROFILE.limits }),
      /ruta/,
      ruta
    );
  }
  assert.equal(
    normalizeUserQcProfile({
      id: "con-ruta",
      name: "/home/alguien/norma",
      origin: "user",
      limits: DEFAULT_QC_PROFILE.limits,
      severity: {}
    }),
    null
  );
});

test("una barra que no es una ruta se admite, y por eso el informe sale en los nueve idiomas", () => {
  // La prohibición era de cualquier barra, y la barra es un carácter de texto normal: la unidad de
  // caracteres por segundo la lleva dentro en cinco de los nueve idiomas de la interfaz. Con un
  // nombre de perfil compuesto con ella, `validateQcProfile` lanzaba desde dentro de la exportación
  // y no salía ni el CSV ni el PDF —en de, fr, ja, ko y zh, con los dos perfiles más usados—. Lo que
  // la invariante 8 protege es que no se filtre una ruta, y «文字/秒» no es una ruta.
  const unidades: ReadonlyArray<readonly [string, string]> = [
    ["en", "cps"],
    ["es", "cps"],
    ["de", "Z/s"],
    ["fr", "c/s"],
    ["it", "cps"],
    ["pt", "cps"],
    ["ja", "文字/秒"],
    ["ko", "자/초"],
    ["zh", "字符/秒"]
  ];
  for (const [idioma, unidad] of unidades) {
    const profile = createUserQcProfile({
      id: `norma-${idioma}`,
      name: `Norma · 42 · 17 ${unidad} · 80 ms`,
      limits: DEFAULT_QC_PROFILE.limits
    });
    const report = evaluateQc({ cues: DOCUMENT, profile, mediaDurationMs: MEDIA_DURATION_MS });
    // La cadena entera que recorre el informe al exportarse, incluido el paso por IPC que lo
    // convierte en `unknown`: es el cruce de capas donde reventaba.
    const request = JSON.parse(JSON.stringify({
      report,
      format: "csv",
      interfaceLanguage: idioma,
      suggestedName: "entrega-qc"
    })) as unknown;
    const validated = validateQcExportRequest(request);
    assert.equal(validated.report.profile.name, profile.name, idioma);
    assert.ok(qcReportToCsv(validated.report).includes(unidad), idioma);
  }
  // Y la otra dirección de los patrones que se añadieron después: un porcentaje, unos puntos y un
  // dólar tampoco son una ruta. Ampliar la regla no puede convertir en fuga un nombre corriente,
  // porque el precio de un falso positivo es el mismo de antes: el informe no se exporta.
  for (const nombre of [
    "Entrega entre 10% y 20% de margen",
    "Norma 2.0... revisión final",
    "Coste 5$ por minuto",
    "Cliente A/B · 42 · 17 cps",
    "100%",
    "Reunión del 3.. al 5"
  ]) {
    assert.equal(
      createUserQcProfile({ id: "sin-ruta", name: nombre, limits: DEFAULT_QC_PROFILE.limits }).name,
      nombre,
      nombre
    );
  }
});

test("el margen de la velocidad de lectura está fijado: con el perfil predeterminado se acusa por encima de 18 cps", () => {
  // Ninguna prueba fijaba este número. Las que lo tocaban estaban escritas **en términos de la propia
  // constante** —`2 * (límite + margen)`—, así que seguían en verde con cualquier margen: cambiarlo
  // de 1 a 5 dejaba las 427 pruebas pasando y el programa acusando a partir de 22 cps en vez de 18,
  // que es una diferencia que el cliente ve en el informe entregado. Aquí los números van escritos a
  // mano a propósito: es lo único que convierte esta prueba en una que puede fallar.
  const cps = (caracteres: number): SubtitleCue => ({
    id: 1,
    startMs: 0,
    endMs: 2_000,
    lines: ["a".repeat(caracteres)],
    text: "a".repeat(caracteres),
    words: []
  });
  assert.equal(DEFAULT_QC_PROFILE.limits.maxCharactersPerSecond, 17);
  // 36 caracteres en 2 s son 18,0 cps clavados: el límite contratado más la tolerancia. Estar justo
  // en el umbral todavía cumple, y esto es lo que se rompe si la tolerancia baja de 1.
  assert.deepEqual(evaluateQc({ cues: [cps(36)], profile: DEFAULT_QC_PROFILE }).issues, []);
  // 37 son 18,5 cps y ya se acusan. Esto es lo que se rompe si la tolerancia sube de 1: con 5 el
  // disparo se iría a 22 cps y este cue saldría limpio.
  const acusado = evaluateQc({ cues: [cps(37)], profile: DEFAULT_QC_PROFILE }).issues;
  assert.deepEqual(acusado.map((issue) => issue.code), ["reading_speed"]);
  assert.equal(acusado[0]?.measured, 18.5);
  assert.equal(acusado[0]?.limit, 17, "el límite publicado es el contratado, no el umbral");
  // Y el número que dispara es el mismo que el documento publica: si dejaran de coincidir, el cliente
  // que sumara el límite y la tolerancia del CSV obtendría un umbral que no es el que se aplicó.
  assert.equal(READING_SPEED_WARNING_MARGIN, 1);
  const rows = csvRows(qcReportToCsv(evaluateQc({ cues: [cps(37)], profile: DEFAULT_QC_PROFILE })));
  assert.ok(
    rows.includes("limit,reading_speed_tolerance,,,,,,1,characters-per-second,,factory-default"),
    rows.join("\n")
  );
});

test("un perfil del usuario se valida antes de guardarse", () => {
  const profile = createUserQcProfile({
    id: "casa-cliente-1",
    name: "  Cliente 1  ",
    limits: { ...DEFAULT_QC_PROFILE.limits, maxCharactersPerLine: 37, maxCharactersPerSecond: 12 },
    severity: { reading_speed: "blocking" }
  });
  assert.equal(profile.origin, "user");
  assert.equal(profile.name, "Cliente 1");
  assert.equal(profile.severity.reading_speed, "blocking");
  assert.equal(profile.severity.overlap, "blocking");
  assert.throws(
    () => createUserQcProfile({ id: "con espacio", name: "x", limits: DEFAULT_QC_PROFILE.limits }),
    /identificador/
  );
  assert.throws(
    () => createUserQcProfile({ id: "sin-nombre", name: "   ", limits: DEFAULT_QC_PROFILE.limits }),
    /nombre/
  );
  // El mensaje dice «entre 1 y 100» y la comprobación tiene que decir lo mismo: con `<= 0` se
  // aceptaba medio carácter por segundo bajo un mensaje que afirmaba lo contrario.
  const conVelocidad = (maxCharactersPerSecond: number): QcProfile => createUserQcProfile({
    id: "cps",
    name: "x",
    limits: { ...DEFAULT_QC_PROFILE.limits, maxCharactersPerSecond }
  });
  assert.equal(conVelocidad(1).limits.maxCharactersPerSecond, 1);
  assert.equal(conVelocidad(100).limits.maxCharactersPerSecond, 100);
  for (const imposible of [0, 0.5, 100.5]) {
    assert.throws(() => conVelocidad(imposible), /velocidad de lectura/, String(imposible));
  }
  assert.throws(
    () => createUserQcProfile({
      id: "separacion-imposible",
      name: "x",
      limits: { ...DEFAULT_QC_PROFILE.limits, minGapMs: 900 }
    }),
    /separación mínima entre cues/
  );
});

test("un perfil guardado en disco se lee con desconfianza", () => {
  const stored = {
    id: "casa-cliente-1",
    name: "Cliente 1",
    origin: "factory",
    limits: DEFAULT_QC_PROFILE.limits,
    // Guardado antes de que existiera un código: la severidad que falta se hereda del predeterminado.
    severity: { overlap: "blocking", reading_speed: "blocking" }
  };
  const profile = normalizeUserQcProfile(stored);
  assert.ok(profile);
  assert.equal(profile.origin, "user", "un archivo del usuario no puede hacerse pasar por uno de fábrica");
  assert.equal(profile.severity.reading_speed, "blocking");
  assert.equal(profile.severity.past_media, DEFAULT_QC_PROFILE.severity.past_media);
  // Un límite ilegible invalida el perfil entero: sustituirlo daría un reporte que mide otra cosa.
  assert.equal(normalizeUserQcProfile({ ...stored, limits: { ...stored.limits, minGapMs: "80" } }), null);
  // Una severidad presente pero inválida no es un archivo viejo, es un archivo corrupto.
  assert.equal(normalizeUserQcProfile({ ...stored, severity: { overlap: "grave" } }), null);
  assert.equal(normalizeUserQcProfile({ ...stored, id: DEFAULT_QC_PROFILE_ID }), null);
  assert.equal(normalizeUserQcProfile(null), null);
  assert.equal(normalizeUserQcProfile({ id: "x" }), null);
});

test("la duración máxima de un cue tiene techo, para que el código `duration` pueda saltar", () => {
  // Sin techo, un perfil con once días de duración máxima se guardaba sin protestar: el reporte
  // publicaba ese número entre sus límites y `duration` no podía dispararse nunca por arriba.
  assert.equal(
    createUserQcProfile({
      id: "duracion-al-limite",
      name: "Duración al límite",
      limits: { ...DEFAULT_QC_PROFILE.limits, maxDurationMs: MAX_CUE_DURATION_MS }
    }).limits.maxDurationMs,
    MAX_CUE_DURATION_MS
  );
  assert.throws(
    () => createUserQcProfile({
      id: "once-dias",
      name: "Once días",
      limits: { ...DEFAULT_QC_PROFILE.limits, maxDurationMs: 1_000_000_000 }
    }),
    /duración máxima de un cue/
  );
});

/** Una solicitud de exportación tal y como llega del renderer: JSON puro, del otro lado del puente. */
function exportRequest(report: Record<string, unknown>, overrides: Record<string, unknown> = {}): unknown {
  const base = evaluateQc({ cues: DOCUMENT, profile: DEFAULT_QC_PROFILE, mediaDurationMs: MEDIA_DURATION_MS });
  return JSON.parse(JSON.stringify({
    report: { ...base, ...report },
    format: "csv",
    interfaceLanguage: "es",
    ...overrides
  })) as unknown;
}

test("los juegos cerrados del validador no aceptan lo que heredan de Object.prototype", () => {
  // `"__proto__" in QC_EXPORT_FORMATS` es true: el operador recorre la cadena de prototipos, así que
  // cinco nombres heredados pasaban por valores válidos y acababan dentro del documento entregado
  // —la unidad de una medida, una advertencia, el formato de los códigos de tiempo— o decidiendo la
  // extensión del archivo que se propone al guardar.
  const heredados = ["__proto__", "constructor", "toString", "hasOwnProperty", "valueOf"];
  for (const nombre of heredados) {
    assert.throws(() => validateQcExportRequest(exportRequest({}, { format: nombre })), /formato de exportación/, nombre);
    assert.throws(
      () => validateQcExportRequest(exportRequest({ timecodeFormat: nombre })),
      /códigos de tiempo/,
      nombre
    );
    const issues = [{
      code: "line_too_long", severity: "blocking", cueId: 1, startMs: 0, endMs: 1_000,
      measured: 60, limit: 42, unit: nombre, text: "x"
    }];
    assert.throws(() => validateQcExportRequest(exportRequest({ issues })), /unidad/, nombre);
  }
  // El de los caveats era el peor: aguas abajo alguien indexa un objeto con esa clave, y con
  // «toString» la búsqueda devolvía la función heredada en vez de un texto. Ahora ya no hay juego
  // cerrado que burlar porque las advertencias **dejaron de leerse de la carga**: se derivan del
  // perfil, de la duración del medio y de la cadencia, así que lo que llegue en `caveats` no llega a
  // ninguna parte y lo que sale es lo que este informe puede afirmar.
  const conBasura = validateQcExportRequest(exportRequest({ caveats: heredados }));
  assert.deepEqual(
    conBasura.report.caveats,
    ["limits-not-contractual", "reading-speed-tolerance", "frame-rate-unknown"]
  );
});

test("un cue sin líneas legibles se rechaza en vez de medirse como si no tuviera ninguna", () => {
  // Sustituirlas por `[]` era el aval falso de siempre: el informe seguía declarando `line_too_long`
  // y `too_many_lines` como comprobados y el cue salía limpio. Es la misma exigencia que ya tenía
  // `text`, que sí se rechazaba cuando venía mal.
  // Con espacios a propósito: una línea sin ninguno es indivisible y `measureCues` no la acusa.
  const larga = "palabra ".repeat(15).trim();
  assert.equal(larga.length, 119);
  const bueno = validateQcCues([{ startMs: 0, endMs: 2_000, text: larga, lines: [larga] }]);
  const report = evaluateQc({ cues: bueno, profile: DEFAULT_QC_PROFILE, mediaDurationMs: MEDIA_DURATION_MS });
  assert.equal(report.issues.some((issue) => issue.code === "line_too_long"), true);
  for (const roto of [
    { startMs: 0, endMs: 2_000, text: larga },
    { startMs: 0, endMs: 2_000, text: larga, lines: "no soy un array" },
    { startMs: 0, endMs: 2_000, text: larga, lines: [larga, 7] }
  ]) {
    assert.throws(() => validateQcCues([roto]), /líneas del subtítulo 1/, JSON.stringify(roto));
  }
  // Y recortar las que sobran también falsearía la medida desde que se cuentan.
  assert.throws(() => validateQcCues([{ startMs: 0, endMs: 2_000, text: "x", lines: Array(500).fill("x") }]), /demasiadas líneas/);
});

test("la lista de líneas vacía es la carga que firmaba el aval falso, y ya no entra", () => {
  // La reproducción exacta: `lines: []` con 119 caracteres de texto bajo un perfil de 42. El tipo la
  // dejaba pasar —era un array de cadenas— y los dos códigos que miden por línea recorren
  // `cue.lines`, así que sobre cero líneas no medían nada: cero incidencias, cero advertencias y las
  // dos comprobaciones enumeradas en verde, sobre un cue que incumple de sobra. La duración es de
  // 7 000 ms a propósito, que es el máximo del perfil: así ni `duration` ni `reading_speed` tapan el
  // hueco y lo que sale es exactamente lo que salía, un documento limpio.
  const larga = "palabra ".repeat(15).trim();
  const vacia = { startMs: 0, endMs: 7_000, text: larga, lines: [] };
  assert.throws(() => validateQcCues([vacia]), /no tiene líneas/);
  // Y que el aval era falso de verdad: con las líneas que le corresponden, el mismo cue incumple.
  const medido = evaluateQc({
    cues: validateQcCues([{ ...vacia, lines: [larga] }]),
    profile: DEFAULT_QC_PROFILE,
    mediaDurationMs: MEDIA_DURATION_MS
  });
  assert.deepEqual(medido.issues.map((issue) => issue.code), ["line_too_long"]);
  assert.deepEqual(medido.counts, { blocking: 1, advisory: 0 });
});

test("las líneas y el texto de un cue tienen que decir lo mismo", () => {
  // El caso hermano del anterior y el motivo de exigir coherencia: las medidas por línea leen
  // `cue.lines` y la velocidad de lectura lee `cue.text`, así que con `lines: ["ok"]` y 119
  // caracteres de texto el informe mide dos documentos y ninguno de los dos existe. Con este cue el
  // resultado era el mismo aval falso: la línea de dos caracteres cabe en cualquier perfil.
  const larga = "palabra ".repeat(15).trim();
  assert.throws(
    () => validateQcCues([{ startMs: 0, endMs: 7_000, text: larga, lines: ["ok"] }]),
    /no coinciden con su texto/
  );
  // Sobrar tampoco vale: el desajuste no tiene un lado bueno.
  assert.throws(
    () => validateQcCues([{ startMs: 0, endMs: 7_000, text: "ok", lines: [larga] }]),
    /no coinciden con su texto/
  );
  // Y lo que sí tiene que seguir pasando son las tres formas en las que el programa produce cues,
  // que escriben las mismas palabras con separadores distintos: el compositor y `parseSrt` unen las
  // líneas con un espacio, y el estudio parte el texto por los saltos de línea. Por eso se comparan
  // con los espacios colapsados y no carácter a carácter.
  const legitimos = [
    { startMs: 0, endMs: 2_000, text: "Buenas tardes a todos.", lines: ["Buenas tardes", "a todos."] },
    { startMs: 0, endMs: 2_000, text: "Buenas tardes\na todos.", lines: ["Buenas tardes", "a todos."] },
    { startMs: 0, endMs: 2_000, text: "Buenas tardes  ", lines: ["Buenas tardes"] },
    // Un cue vacío del estudio: `"".split(/\r?\n/)` devuelve una línea, no ninguna. Es justo lo que
    // el código `empty` existe para reportar, así que tiene que llegar a medirse.
    { startMs: 0, endMs: 2_000, text: "   ", lines: ["   "] }
  ];
  for (const cue of legitimos) {
    assert.equal(validateQcCues([cue]).length, 1, JSON.stringify(cue));
  }
  const vacio = evaluateQc({
    cues: validateQcCues([legitimos[3]!]),
    profile: DEFAULT_QC_PROFILE,
    mediaDurationMs: MEDIA_DURATION_MS
  });
  assert.deepEqual(vacio.issues.map((issue) => issue.code), ["empty"]);
});

test("un carácter de control del texto no llega crudo al CSV que se entrega", () => {
  // `escapeHtml` los neutraliza en la vía del PDF, pero el CSV es la otra y es la que el usuario
  // envía a su cliente: un NUL crudo hace que varias herramientas traten el archivo entregado como
  // binario. Un SRT ajeno puede traerlos, así que se limpian donde el texto entra.
  const sucio = "hola\u0000mundo\u001b[31m";
  const cues = validateQcCues([{ startMs: 0, endMs: 2_000, text: sucio, lines: [sucio] }]);
  assert.equal(cues[0]?.text.includes("\u0000"), false);
  assert.equal(cues[0]?.text.includes("\u001b"), false);
  // Sustituidos uno a uno y no borrados: el informe publica la medida al lado del texto, así que
  // quitar caracteres dejaría una fila que dice una longitud y un texto que tiene otra.
  assert.equal(cues[0]?.text.length, sucio.length);
  assert.equal(cues[0]?.text, "hola\uFFFDmundo\uFFFD[31m");
  // El tabulador, el salto de línea y el retorno sí significan algo en un cue de dos líneas y se
  // conservan; el CSV ya los entrecomilla según RFC 4180.
  const conSaltos = validateQcCues([{ startMs: 0, endMs: 2_000, text: "hola\nmundo", lines: ["hola", "mundo"] }]);
  assert.equal(conSaltos[0]?.text, "hola\nmundo");
  const csv = qcReportToCsv(evaluateQc({
    cues: validateQcCues([{ startMs: 0, endMs: 2_000, text: sucio, lines: [sucio] }]),
    profile: DEFAULT_QC_PROFILE,
    mediaDurationMs: MEDIA_DURATION_MS
  }));
  assert.equal(csv.includes("\u0000"), false);
  assert.equal(csv.includes("\u001b"), false);
});

test("los caracteres de control tampoco entran por el nombre del documento ni por el del perfil", () => {
  // Las otras dos puertas, que son las que `qcText` no cubre: el nombre del documento lo compone el
  // núcleo desde una ruta del sistema de archivos y el del perfil lo escribe el usuario. El PDF se
  // salvaba porque `escapeHtml` los sustituye; el CSV, que es el archivo que se le manda al cliente,
  // los llevaba crudos en las filas `summary,document` y `summary,profile_name`.
  const report = evaluateQc({
    cues: DOCUMENT,
    profile: DEFAULT_QC_PROFILE,
    mediaDurationMs: MEDIA_DURATION_MS,
    documentName: "entrega\u0000final\u001b[31m.srt"
  });
  // Sustituidos uno a uno, como el texto de los cues: el documento no puede decir una longitud y
  // enseñar otra, y aquí además el nombre es lo que el cliente coteja contra su copia.
  assert.equal(report.documentName, "entrega\uFFFDfinal\uFFFD[31m.srt");
  const csv = qcReportToCsv(report);
  assert.equal(csv.includes("\u0000"), false);
  assert.equal(csv.includes("\u001b"), false);
  // El tabulador y el salto siguen valiendo donde acaban; en un nombre se colapsan como cualquier
  // espacio, que es lo que ya hacía antes.
  assert.equal(qcDocumentLabel("entrega\tfinal.srt"), "entrega final.srt");
  // El nombre del perfil se rechaza en vez de corregirse, igual que con las rutas: uno arreglado en
  // silencio ya no es el que el usuario escribió, y aquí no hay ningún nombre legítimo que salvar.
  assert.throws(
    () => createUserQcProfile({
      id: "con-control",
      name: "Norma\u0000oculta",
      limits: DEFAULT_QC_PROFILE.limits
    }),
    /caracteres de control/
  );
  assert.equal(
    normalizeUserQcProfile({
      id: "con-control",
      name: "Norma\u0000oculta",
      origin: "user",
      limits: DEFAULT_QC_PROFILE.limits,
      severity: {}
    }),
    null
  );
  // Y en el informe que vuelve del renderer para exportarse, que es donde el perfil llega como
  // `unknown` y donde la interfaz pudo haberle puesto ya su nombre traducido.
  assert.throws(
    () => validateQcExportRequest(exportRequest({ profile: { ...DEFAULT_QC_PROFILE, name: "Norma\u0000oculta" } })),
    /caracteres de control/
  );
});

test("el identificador de un perfil se comprueba también por su tipo", () => {
  // `RegExp.test` coacciona su argumento a cadena: `test(undefined)` probaba el literal «undefined»,
  // que encaja con el patrón, así que un perfil sin identificador pasaba entero. Y el identificador
  // decide con qué perfil se mide y sale en la última columna de todas las filas del CSV entregado.
  for (const id of [undefined, null, 5, {}, ["factory-default"]]) {
    assert.throws(
      () => validateQcProfile({ ...DEFAULT_QC_PROFILE, id } as unknown as QcProfile),
      /identificador/,
      JSON.stringify(id) ?? "undefined"
    );
  }
  // Y evaluar usa el mismo control, que es donde llega lo que cruza el puente como `unknown`.
  assert.throws(
    () => evaluateQc({ cues: DOCUMENT, profile: { ...DEFAULT_QC_PROFILE, id: undefined } as unknown as QcProfile }),
    /identificador/
  );
});

test("el nombre que se propone al guardar no puede ser un dispositivo de Windows ni acabar en punto", () => {
  const propuesto = (suggestedName: string): string | undefined =>
    validateQcExportRequest(exportRequest({}, { suggestedName })).suggestedName;
  assert.equal(propuesto("entrega-qc"), "entrega-qc");
  assert.equal(propuesto("..\\..\\Inicio\\malo"), "malo");
  // «CON.csv» no es un archivo sino el dispositivo de consola, en cualquier carpeta y con cualquier
  // extensión, así que proponerlo lleva a un guardado que falla sin motivo visible.
  for (const dispositivo of ["CON", "con", "NUL", "com1", "LPT9", "CON.entrega"]) {
    assert.equal(propuesto(dispositivo), undefined, dispositivo);
  }
  // El recorte a 120 iba antes de limpiar los extremos, así que un nombre largo podía acabar en
  // punto y el proceso principal le pegaba la extensión detrás: «nombre..csv».
  const largo = `${"n".repeat(119)}.entrega`;
  const recortado = propuesto(largo);
  assert.equal(recortado?.length, 119);
  assert.equal(recortado?.endsWith("."), false);
});

test("un perfil que ya no existe se dice, no se sustituye en silencio", () => {
  assert.equal(findQcProfile(DEFAULT_QC_PROFILE_ID)?.id, DEFAULT_QC_PROFILE_ID);
  assert.equal(findQcProfile("borrado-por-el-usuario"), null);
  const user = createUserQcProfile({ id: "mio", name: "Mío", limits: DEFAULT_QC_PROFILE.limits });
  assert.equal(findQcProfile("mio", [user])?.origin, "user");
});

test("una línea sin espacio corriente pero con un separador que sí parte se mide igual", () => {
  // La exención de `line_too_long` existe para el token irrompible —una URL, un compuesto alemán—,
  // no para cualquier línea sin U+0020. Un SRT tipografiado puede separar con espacio fino o con el
  // espacio sin ancho, que es lo que trae un texto tailandés bien preparado, y esas líneas sí se
  // pueden partir: eximirlas dejaba el límite del perfil publicado y sin comprobar.
  const largo = (separador: string): string => Array.from({ length: 12 }, () => "palabra").join(separador);
  const medir = (linea: string): number => evaluateQc({
    cues: [{ id: 1, startMs: 0, endMs: 7_000, lines: [linea], text: linea }],
    profile: DEFAULT_QC_PROFILE,
    mediaDurationMs: MEDIA_DURATION_MS
  }).issues.filter((issue) => issue.code === "line_too_long").length;

  for (const [nombre, separador] of [
    ["espacio corriente", " "],
    ["espacio fino U+2009", " "],
    ["espacio sin ancho U+200B", "​"],
    ["espacio ideográfico U+3000", "　"]
  ] as const) {
    assert.equal(medir(largo(separador)), 1, nombre);
  }
  // Y las dos direcciones: los espacios duros existen para PROHIBIR el corte, así que una línea que
  // sólo los lleva sigue siendo irrompible y acusarla sería ruido sobre el que nadie puede actuar.
  for (const [nombre, separador] of [
    ["espacio duro U+00A0", " "],
    ["espacio estrecho duro U+202F", " "]
  ] as const) {
    assert.equal(medir(largo(separador)), 0, nombre);
  }
  assert.equal(medir(`https://ejemplo.com/${"segmento-".repeat(6)}final`), 0, "una URL sigue exenta");
});

test("el formato de los códigos de tiempo lo decide la cadencia, no quien exporta", () => {
  // Comprobar una sola dirección —«sin cadencia no puede declarar SMPTE»— dejaba pasar las otras
  // dos. Un informe a más de 99 fotogramas por segundo lleva un campo de tres dígitos al lado, así
  // que declarar `smpte-nondrop` hace que quien lo coteje lea mal la última cifra.
  const formato = (report: Record<string, unknown>): string =>
    validateQcExportRequest(exportRequest(report)).report.timecodeFormat;
  assert.equal(formato({ frameRate: null, timecodeFormat: "milliseconds" }), "milliseconds");
  assert.equal(formato({ frameRate: { fps: 25 }, timecodeFormat: "milliseconds" }), "smpte-nondrop");
  assert.equal(formato({ frameRate: { fps: 120 }, timecodeFormat: "smpte-nondrop" }), "smpte-nondrop-hfr");
  // Un valor fuera del juego sigue diciendo qué le pasa en vez de corregirse en silencio.
  assert.throws(() => validateQcExportRequest(exportRequest({ timecodeFormat: "inventado" })), /códigos de tiempo/);
});

test("un cue chino o japones de dos lineas pasa la validacion: se une como lo escribio el compositor", () => {
  /**
   * La regresion que esto cierra, cazada por la lente de consistencia de la tanda del 23 de agosto
   * de 2026 y NO por la suite, que estaba entera en verde.
   *
   * `validateQcCues` comprobaba la coherencia con `lines.join(" ")`, que era correcto mientras el
   * compositor unia todo con espacios. Desde P1-20 no lo hace: en chino y japones une sin espacio,
   * porque esas escrituras no separan palabras. Con la union vieja, el `text` de un cue CJK de dos
   * lineas jamas coincidia con sus lineas y la validacion lanzaba «no coinciden con su texto» a
   * **todo usuario chino o japones**, en el estudio y al abrir un SRT ajeno.
   *
   * Es el fallo que el paralelismo introduce: quien cambio el compositor no podia ver este archivo.
   */
  const dosLineas = validateQcCues([
    { startMs: 0, endMs: 3_000, text: "字字字字字字", lines: ["字字字", "字字字"] }
  ]);
  assert.equal(dosLineas.length, 1);
  assert.deepEqual(dosLineas[0]?.lines, ["字字字", "字字字"]);

  // Y el latino sigue exigiendo su espacio entre lineas, que es lo que siempre hizo.
  const latino = validateQcCues([
    { startMs: 0, endMs: 3_000, text: "Hola que tal", lines: ["Hola que", "tal"] }
  ]);
  assert.equal(latino.length, 1);

  // Lo que NO puede pasar es que la comprobacion se haya vuelto permisiva: un texto que de verdad
  // no corresponde con sus lineas tiene que seguir siendo rechazado, en las dos escrituras.
  assert.throws(
    () => validateQcCues([{ startMs: 0, endMs: 3_000, text: "字字字字", lines: ["字字字", "字字字"] }]),
    /no coinciden con su texto/u
  );
  assert.throws(
    () => validateQcCues([{ startMs: 0, endMs: 3_000, text: "Hola que tal", lines: ["Hola", "otra"] }]),
    /no coinciden con su texto/u
  );
});
