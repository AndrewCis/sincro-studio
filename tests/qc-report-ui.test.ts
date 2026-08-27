import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT_QC_PROFILE,
  FACTORY_QC_PROFILES,
  MAX_CUE_DURATION_MS,
  MIN_GAP_RANGE_MS,
  QC_CODES,
  READING_SPEED_WARNING_MARGIN,
  createUserQcProfile,
  evaluateQc,
  validateQcProfile,
  type QcCode,
  type QcLimits,
  type QcProfile,
  type QcReport,
  type QcSeverity
} from "../packages/subtitle-core/src/index.js";
import { qcReportRows, qcReportToCsv } from "../packages/subtitle-core/src/qc-report.js";
import type { DesktopQcProfilesSnapshot } from "../apps/desktop/src/contracts.js";
import { escapeHtml, qcReportHtml } from "../apps/desktop/src/qc-report-html.js";
import { validateQcExportRequest } from "../apps/desktop/src/validation.js";
import { friendlyErrorMessage } from "../apps/ui/src/errors.js";
import { UI_LANGUAGE_OPTIONS, type UiLanguage } from "../apps/ui/src/i18n.js";
import { QC_UI_COPY, type QcCopy, type QcDraftErrorCode } from "../apps/ui/src/qc-i18n.js";
import {
  QC_CHARACTERS_RANGE,
  QC_LINES_RANGE,
  QC_MIN_DURATION_MS,
  QC_PROFILE_NAME_MAX,
  QC_READING_SPEED_RANGE,
  fillQcSentence,
  formatQcValue,
  nextQcProfileId,
  qcCaveatText,
  qcCheckSummary,
  qcCodeTallies,
  qcExportSuggestedName,
  qcFormErrorText,
  qcFormErrors,
  qcFormFromDuplicate,
  qcInvitesFirstProfile,
  qcLimitRows,
  qcProfileDisplayName,
  qcProfileFromForm,
  qcProfileShortName,
  qcReportForExport,
  qcStoreStatusText,
  type QcProfileForm
} from "../apps/ui/src/qc.js";
import {
  STUDIO_WARNING_COPY,
  studioCueWarningDetails,
  studioDocumentWarnings,
  studioSeverityLabel
} from "../apps/ui/src/studio-warnings.js";

/**
 * Pruebas de la capa de presentación de P1-14. Casi todo lo de aquí es puro: no monta React, no toca
 * el puente y no escribe nada. Lo que sí hace es cotejar contra el núcleo los números que esta capa
 * repite, y cruzar la frontera hasta el proceso principal en el único sitio donde hace falta: el
 * documento que se exporta, que es donde una interfaz puede producir algo que la aplicación rechaza.
 */

const LANGUAGES: UiLanguage[] = UI_LANGUAGE_OPTIONS.map((option) => option.value);

function markersOf(value: string): string[] {
  return (value.match(/\{[a-z]+\}/gu) ?? []).sort();
}

function flatten(copy: unknown, prefix = ""): Map<string, string> {
  const entries = new Map<string, string>();
  for (const [key, value] of Object.entries(copy as Record<string, unknown>)) {
    if (typeof value === "string") entries.set(`${prefix}${key}`, value);
    else if (value && typeof value === "object") {
      for (const [nested, text] of flatten(value, `${prefix}${key}.`)) entries.set(nested, text);
    }
  }
  return entries;
}

/**
 * Las dos tablas de texto de este bloque, comparadas contra el inglés.
 *
 * Están las dos en la misma prueba porque el defecto es el mismo: una clave que sólo existe en `en`
 * no rompe la compilación cuando el idioma que falta es un objeto literal incompleto de otro idioma
 * —lo rompe— pero **sí** se cuela cuando alguien añade una frase y traduce ocho de nueve por
 * descuido de copiar y pegar. Aquí se cae la prueba y no el usuario japonés.
 */
const COPY_TABLES: ReadonlyArray<{ name: string; table: Record<UiLanguage, unknown> }> = [
  { name: "QC_UI_COPY", table: QC_UI_COPY },
  { name: "STUDIO_WARNING_COPY", table: STUDIO_WARNING_COPY }
];

test("los nueve idiomas traen las mismas claves que 'en', sin huecos y con los mismos marcadores", () => {
  assert.equal(LANGUAGES.length, 9);
  for (const { name, table } of COPY_TABLES) {
    const english = flatten(table.en);
    assert.ok(english.size > 0, `${name}.en está vacío`);
    for (const language of LANGUAGES) {
      const copy = flatten(table[language]);
      assert.deepEqual(
        [...copy.keys()].sort(),
        [...english.keys()].sort(),
        `faltan o sobran claves en ${name}.${language}`
      );
      for (const [key, text] of copy) {
        assert.ok(text.trim().length > 0, `${name}.${language}.${key} está vacío`);
        // Un marcador perdido en la traducción deja al usuario sin el número: «{n} incumplimientos»
        // convertido en «incumplimientos» no dice cuántos, y nadie se entera hasta que lo lee.
        assert.deepEqual(
          markersOf(text),
          markersOf(english.get(key) ?? ""),
          `marcadores distintos en ${name}.${language}.${key}`
        );
      }
    }
  }
});

test("cada código que puntúa un perfil tiene nombre en los nueve idiomas", () => {
  // `codeNames` y `findingNames` son `Record<QcCode, string>`, así que un código nuevo rompe la
  // compilación; esto comprueba lo que el tipo no puede: que ninguno se quedó con el relleno inglés.
  for (const language of LANGUAGES) {
    for (const code of QC_CODES) {
      for (const table of ["codeNames", "findingNames"] as const) {
        const name = QC_UI_COPY[language][table][code];
        assert.ok(name.trim().length > 0, `${language}.${table}.${code} está vacío`);
        if (language === "ja" || language === "ko" || language === "zh") {
          assert.notEqual(name, QC_UI_COPY.en[table][code], `${language}.${table}.${code} sigue en inglés`);
        }
      }
    }
  }
});

test("cada idioma está escrito y no copiado del inglés", () => {
  // No prueba la calidad de la traducción; sí que nadie dejó el bloque a medias duplicando el inglés.
  const english = flatten(QC_UI_COPY.en);
  for (const language of LANGUAGES.filter((value) => value !== "en")) {
    const copy = flatten(QC_UI_COPY[language]);
    const identical = [...copy].filter(([key, text]) => english.get(key) === text);
    // Quedan a propósito las unidades cortas —«ms», «s», «cps»— y algún nombre propio.
    assert.ok(identical.length < 8, `${language} repite ${identical.length} cadenas del inglés`);
  }
});

test("los rangos del formulario son los que el núcleo acepta de verdad", () => {
  const profileWith = (limits: Partial<QcLimits>): QcProfile => ({
    id: "user.rangos",
    name: "Rangos",
    origin: "user",
    limits: { ...DEFAULT_QC_PROFILE.limits, ...limits },
    severity: { ...DEFAULT_QC_PROFILE.severity }
  });
  const accepts = (limits: Partial<QcLimits>): boolean => {
    try {
      validateQcProfile(profileWith(limits));
      return true;
    } catch {
      return false;
    }
  };
  // Si alguien cambia un rango en el núcleo, esta prueba cae y no la interfaz en producción.
  assert.equal(accepts({ maxCharactersPerLine: QC_CHARACTERS_RANGE.minimum }), true);
  assert.equal(accepts({ maxCharactersPerLine: QC_CHARACTERS_RANGE.maximum }), true);
  assert.equal(accepts({ maxCharactersPerLine: QC_CHARACTERS_RANGE.maximum + 1 }), false);
  assert.equal(accepts({ maxLines: QC_LINES_RANGE.maximum }), true);
  assert.equal(accepts({ maxLines: QC_LINES_RANGE.maximum + 1 }), false);
  assert.equal(accepts({ maxCharactersPerSecond: QC_READING_SPEED_RANGE.maximum }), true);
  assert.equal(accepts({ maxCharactersPerSecond: QC_READING_SPEED_RANGE.maximum + 1 }), false);
  assert.equal(accepts({ minGapMs: MIN_GAP_RANGE_MS.maximum }), true);
  assert.equal(accepts({ minGapMs: MIN_GAP_RANGE_MS.maximum + 1 }), false);
  assert.equal(accepts({ minDurationMs: QC_MIN_DURATION_MS }), true);
  assert.equal(accepts({ minDurationMs: QC_MIN_DURATION_MS - 1 }), false);
});

function formOf(overrides: Partial<QcProfileForm> = {}): QcProfileForm {
  return {
    id: "user.prueba",
    name: "Cliente A",
    limits: { ...DEFAULT_QC_PROFILE.limits },
    severity: { ...DEFAULT_QC_PROFILE.severity },
    basedOnName: null,
    isNew: true,
    ...overrides
  };
}

test("un formulario sin errores produce un perfil que el núcleo acepta", () => {
  const form = formOf({
    limits: { maxCharactersPerLine: 37, maxLines: 2, minDurationMs: 800, maxDurationMs: 6_000, maxCharactersPerSecond: 15, minGapMs: 100 }
  });
  assert.deepEqual(qcFormErrors(form), []);
  validateQcProfile(qcProfileFromForm(form));
  assert.equal(qcProfileFromForm(form).origin, "user");
});

test("el formulario enumera todos los campos que están mal, no sólo el primero", () => {
  const errors = qcFormErrors(formOf({
    name: "  ",
    limits: { maxCharactersPerLine: 0, maxLines: 9, minDurationMs: 0, maxDurationMs: -1, maxCharactersPerSecond: 500, minGapMs: 99_999 }
  }));
  assert.deepEqual(errors.sort(), [
    "characters-per-line",
    "duration-minimum",
    "duration-order",
    "gap",
    "lines",
    "name-required",
    "reading-speed"
  ]);
});

test("el formulario comprueba el techo de la duración máxima, y no sólo el orden", () => {
  // El núcleo tiene techo (`MAX_CUE_DURATION_MS`) y el formulario no lo miraba: un perfil de 999 s
  // dejaba el botón de guardar habilitado y el usuario recibía el error desde el fondo, en español y
  // lejos del campo. La prueba mide contra el núcleo, no contra un número escrito aquí.
  const conMaxima = (maxDurationMs: number): QcDraftErrorCode[] =>
    qcFormErrors(formOf({ limits: { ...DEFAULT_QC_PROFILE.limits, maxDurationMs } }));
  assert.deepEqual(conMaxima(MAX_CUE_DURATION_MS), []);
  assert.deepEqual(conMaxima(MAX_CUE_DURATION_MS + 1), ["duration-maximum"]);
  assert.deepEqual(conMaxima(999_000), ["duration-maximum"]);
  // Y lo que el formulario acepta, el núcleo lo acepta; lo que rechaza, el núcleo también.
  validateQcProfile(qcProfileFromForm(formOf({
    limits: { ...DEFAULT_QC_PROFILE.limits, maxDurationMs: MAX_CUE_DURATION_MS }
  })));
  assert.throws(() => validateQcProfile(qcProfileFromForm(formOf({
    limits: { ...DEFAULT_QC_PROFILE.limits, maxDurationMs: MAX_CUE_DURATION_MS + 1 }
  }))), RangeError);
  // El orden y el techo son dos fallos distintos y se enumeran los dos cuando lo son.
  assert.deepEqual(
    conMaxima(999_000).concat(qcFormErrors(formOf({
      limits: { ...DEFAULT_QC_PROFILE.limits, minDurationMs: 5_000, maxDurationMs: 1_000 }
    }))),
    ["duration-maximum", "duration-order"]
  );
  for (const language of LANGUAGES) {
    const text = qcFormErrorText(QC_UI_COPY[language], "duration-maximum");
    assert.equal(text.includes("{"), false, `quedó un marcador sin rellenar en ${language}`);
    // En segundos, que es la unidad del campo que el usuario acaba de escribir.
    assert.ok(text.includes(String(MAX_CUE_DURATION_MS / 1_000)), `falta el techo en ${language}`);
  }
});

test("el nombre no admite barras ni pasa del largo que acepta el núcleo", () => {
  // Invariante 8: el nombre viaja dentro del reporte que el usuario le envía a su cliente.
  assert.deepEqual(qcFormErrors(formOf({ name: "C:\\Users\\alguien\\perfil" })), ["name-slash"]);
  assert.deepEqual(qcFormErrors(formOf({ name: "cliente/norma" })), ["name-slash"]);
  assert.deepEqual(qcFormErrors(formOf({ name: "x".repeat(QC_PROFILE_NAME_MAX) })), []);
  assert.deepEqual(qcFormErrors(formOf({ name: "x".repeat(QC_PROFILE_NAME_MAX + 1) })), ["name-too-long"]);
});

test("duplicar produce un identificador libre y un nombre guardable en los nueve idiomas", () => {
  const existing = ["factory-default", "user.abc"];
  assert.equal(nextQcProfileId(existing, "abc"), "user.abc-2");
  const form = qcFormFromDuplicate(QC_UI_COPY.es, "es", DEFAULT_QC_PROFILE, existing, "k7z1");
  assert.equal(form.isNew, true);
  assert.match(form.basedOnName ?? "", /^Predeterminado · 42 caracteres/u);
  assert.match(form.name, /\(copia\)$/u);
  // El duplicado nace del original y no de la fábrica: sus límites y su severidad son los de aquél.
  assert.deepEqual(form.limits, DEFAULT_QC_PROFILE.limits);
  assert.deepEqual(form.severity, DEFAULT_QC_PROFILE.severity);
  validateQcProfile(qcProfileFromForm(form));

  // El nombre nacía del resumen de límites, que lleva la unidad de caracteres por segundo, y esa
  // unidad tiene barra en cinco idiomas: duplicar un perfil de fábrica en alemán nacía con el error
  // «el nombre no admite barras» sobre un nombre que había escrito la interfaz.
  for (const language of LANGUAGES) {
    for (const profile of FACTORY_QC_PROFILES) {
      const duplicate = qcFormFromDuplicate(QC_UI_COPY[language], language, profile, [], "k7z1");
      assert.deepEqual(qcFormErrors(duplicate), [], `no se puede guardar el duplicado en ${language}`);
      assert.ok(duplicate.name.length <= QC_PROFILE_NAME_MAX);
      validateQcProfile(qcProfileFromForm(duplicate));
    }
  }
});

test("el nombre de un perfil de fábrica se traduce y en pantalla conserva sus límites", () => {
  const structural = FACTORY_QC_PROFILES.find((profile) => profile.id === "factory-structural");
  assert.ok(structural);
  const japanese = qcProfileDisplayName(QC_UI_COPY.ja, "ja", DEFAULT_QC_PROFILE);
  assert.match(japanese, /^標準 · 42 文字 · 17 文字\/秒 · 80 ミリ秒$/u);
  // El perfil que apaga la velocidad de lectura no la enumera: un límite que no se comprueba dentro
  // del nombre es la clase de aval falso que P1-14 evita.
  const englishStructural = qcProfileDisplayName(QC_UI_COPY.en, "en", structural);
  assert.equal(englishStructural.includes("cps"), false);
  assert.match(englishStructural, /^Structure only · 42 characters · 80 ms$/u);
  // Un perfil del usuario se enseña tal y como lo escribió, con y sin límites.
  const mine = qcProfileFromForm(formOf({ name: "Norma del cliente" }));
  assert.equal(qcProfileDisplayName(QC_UI_COPY.en, "en", mine), "Norma del cliente");
  assert.equal(qcProfileShortName(QC_UI_COPY.en, mine), "Norma del cliente");
});

test("el reporte exportado lleva el nombre traducido, sin límites, y no toca la constante de fábrica", () => {
  const report = evaluateQc({
    cues: [{ id: 1, startMs: 0, endMs: 2_000, lines: ["Hola"], text: "Hola" }],
    profile: DEFAULT_QC_PROFILE,
    mediaDurationMs: 10_000
  });
  const exported = qcReportForExport(report, QC_UI_COPY.de);
  // Los límites viajan enteros en `profile.limits` y el CSV y el PDF los imprimen en sus filas:
  // repetirlos dentro del nombre es lo que reventaba la exportación en cinco idiomas.
  assert.equal(exported.profile.name, "Standard");
  assert.deepEqual(exported.profile.limits, DEFAULT_QC_PROFILE.limits);
  assert.equal(exported.profile.id, DEFAULT_QC_PROFILE.id);
  assert.equal(DEFAULT_QC_PROFILE.name, "Predeterminado · 42 caracteres · 17 cps · 80 ms");
  assert.equal(report.profile.name, "Predeterminado · 42 caracteres · 17 cps · 80 ms");
});

const EXPORT_CUES = [
  { id: 1, startMs: 0, endMs: 900, lines: ["Una línea corriente"], text: "Una línea corriente" },
  {
    id: 2,
    startMs: 950,
    endMs: 3_000,
    lines: ["Una línea bastante más larga de lo que cabe en el límite", "y otra debajo", "y una tercera"],
    text: "Una línea bastante más larga de lo que cabe en el límite\ny otra debajo\ny una tercera"
  }
];

test("exportar CSV y PDF funciona en los nueve idiomas con los tres perfiles de fábrica y uno propio", () => {
  const mine = createUserQcProfile({
    id: "user.cliente",
    name: "Norma del cliente",
    limits: { ...DEFAULT_QC_PROFILE.limits, maxCharactersPerLine: 37 }
  });
  const profiles: QcProfile[] = [...FACTORY_QC_PROFILES, mine];
  let combinations = 0;
  for (const profile of profiles) {
    for (const language of LANGUAGES) {
      const report = evaluateQc({
        cues: EXPORT_CUES,
        profile,
        mediaDurationMs: 2_500,
        frameRate: { fps: 25 },
        documentName: "entrega.srt"
      });
      const exportable = qcReportForExport(report, QC_UI_COPY[language]);
      for (const format of ["csv", "pdf"] as const) {
        // El viaje entero, tal y como lo hace `QcReportPanel.exportReport`: el objeto cruza el puente
        // serializado y el proceso principal lo valida antes de escribir nada. Aquí es donde el
        // nombre del perfil con una barra dentro lanzaba un `RangeError` en de, fr, ja, ko y zh —el
        // botón de exportar no funcionaba— y donde ninguna prueba miraba.
        const request = validateQcExportRequest(JSON.parse(JSON.stringify({
          report: exportable,
          format,
          interfaceLanguage: language,
          suggestedName: qcExportSuggestedName("entrega.srt")
        })));
        assert.equal(request.format, format);
        combinations += 1;
      }
      const csv = qcReportToCsv(exportable);
      assert.ok(csv.includes(qcProfileShortName(QC_UI_COPY[language], profile)), `el CSV en ${language} no lleva el perfil`);
      assert.equal(csv.includes("\\"), false, `el CSV en ${language} trae una barra invertida`);
      // El PDF se imprime desde este HTML; es lo más lejos que se puede llegar sin Electron.
      const html = qcReportHtml(exportable, language);
      assert.equal(html.includes("{"), html.includes("{"), "marcador");
      assert.match(html, /<html/u);
      assert.equal(/\{[a-z]+\}/u.test(html), false, `quedó un marcador sin rellenar en el PDF de ${language}`);
    }
  }
  assert.equal(combinations, 9 * 4 * 2);
});

test("una medida sin magnitud se enseña como tal y no como una celda vacía", () => {
  const copy: QcCopy = QC_UI_COPY.es;
  assert.equal(formatQcValue(copy, "es", null, "none"), "—");
  assert.equal(formatQcValue(copy, "es", Number.POSITIVE_INFINITY, "characters-per-second"), "—");
  assert.equal(formatQcValue(copy, "es", 18.24, "characters-per-second"), "18,2 cps");
  assert.equal(formatQcValue(QC_UI_COPY.en, "en", 18.24, "characters-per-second"), "18.2 cps");
  assert.equal(formatQcValue(copy, "es", -30, "milliseconds"), "-30 ms");
  assert.equal(formatQcValue(copy, "es", 3, "lines"), "3 líneas");
});

test("los límites que no se comprueban salen marcados y no como un aval", () => {
  const rows = qcLimitRows(QC_UI_COPY.es, "es", DEFAULT_QC_PROFILE.limits, DEFAULT_QC_PROFILE.severity);
  // Las líneas por cue ya se miden —código `too_many_lines`—, así que la fila deja de llevar la
  // marca de «no se mide» que llevaba mientras el reporte publicaba el límite sin comprobarlo.
  assert.equal(rows.find((row) => row.key === "maxLines")?.note, null);
  assert.equal(rows.filter((row) => row.note !== null).length, 0);
  assert.equal(rows.find((row) => row.key === "minDurationMs")?.value, "1 s");
  assert.equal(rows.find((row) => row.key === "minGapMs")?.value, "80 ms");

  const structural = FACTORY_QC_PROFILES.find((profile) => profile.id === "factory-structural");
  assert.ok(structural);
  const apagados = qcLimitRows(QC_UI_COPY.es, "es", structural.limits, structural.severity);
  // El perfil apaga velocidad y duración: sus tres filas lo dicen en vez de enseñar el número solo.
  assert.deepEqual(
    apagados.filter((row) => row.note === QC_UI_COPY.es.severityNames.off).map((row) => row.key),
    ["minDurationMs", "maxDurationMs", "maxCharactersPerSecond"]
  );
  // Un perfil que apaga las líneas también lo dice, que es lo que antes no se podía ni preguntar.
  const sinLineas: QcProfile = {
    ...DEFAULT_QC_PROFILE,
    severity: { ...DEFAULT_QC_PROFILE.severity, too_many_lines: "off" }
  };
  assert.equal(
    qcLimitRows(QC_UI_COPY.es, "es", sinLineas.limits, sinLineas.severity).find((row) => row.key === "maxLines")?.note,
    QC_UI_COPY.es.severityNames.off
  );
});

test("la ficha del perfil enumera las tres severidades, incluida la que lo define", () => {
  const strict = FACTORY_QC_PROFILES.find((profile) => profile.id === "factory-strict");
  assert.ok(strict);
  // Con sólo el consejo y lo apagado, la ficha del perfil estricto no pintaba ni una línea: mide
  // los ocho códigos como incumplimiento y había que deducirlo del silencio.
  const rows = qcCheckSummary(QC_UI_COPY.es, strict);
  assert.deepEqual(rows.map((row) => row.severity), ["blocking"]);
  assert.deepEqual(rows[0]?.codes, [...QC_CODES]);
  assert.equal(rows[0]?.label, QC_UI_COPY.es.severityNames.blocking);

  const structural = FACTORY_QC_PROFILES.find((profile) => profile.id === "factory-structural");
  assert.ok(structural);
  const mixed = qcCheckSummary(QC_UI_COPY.es, structural);
  assert.deepEqual(mixed.map((row) => row.severity), ["blocking", "off"]);
  assert.deepEqual(mixed.find((row) => row.severity === "off")?.codes, ["duration", "reading_speed"]);
  // Un grupo vacío no se enumera: «Consejo: (nada)» tampoco dice nada.
  assert.equal(mixed.some((row) => row.codes.length === 0), false);
  assert.deepEqual(
    qcCheckSummary(QC_UI_COPY.es, DEFAULT_QC_PROFILE).map((row) => row.severity),
    ["blocking", "advisory"]
  );
});

function snapshotOf(overrides: Partial<DesktopQcProfilesSnapshot> = {}): DesktopQcProfilesSnapshot {
  return {
    profiles: [...FACTORY_QC_PROFILES],
    selectedProfileId: DEFAULT_QC_PROFILE.id,
    discardedProfileCount: 0,
    storeStatus: "ok",
    ...overrides
  };
}

test("los tres estados del archivo de perfiles dicen tres cosas distintas, en los nueve idiomas", () => {
  // El almacén distingue «se leyó bien», «está roto» y «ahora no se pudo leer», y la diferencia no es
  // cosmética: con `unavailable` los perfiles del usuario siguen existiendo. Enseñar el mismo texto
  // para los dos fallos —o ninguno— es lo que le hace rehacer encima perfiles que ya tiene.
  for (const language of LANGUAGES) {
    const copy = QC_UI_COPY[language];
    assert.equal(qcStoreStatusText(copy, "ok"), null, `${language}: «todo bien» no se anuncia`);
    const corrupto = qcStoreStatusText(copy, "corrupt");
    const ilegible = qcStoreStatusText(copy, "unavailable");
    assert.equal(corrupto, copy.storeCorrupt);
    assert.equal(ilegible, copy.storeUnavailable);
    assert.ok(corrupto && corrupto.trim().length > 0, `${language}: falta el texto del archivo roto`);
    assert.ok(ilegible && ilegible.trim().length > 0, `${language}: falta el texto del archivo ilegible`);
    assert.notEqual(corrupto, ilegible, `${language}: los dos fallos dicen lo mismo`);
    // Y ninguno de los dos se confunde con «esta ventana no tiene puente de escritorio», que es otro
    // motivo distinto para ver la misma lista corta.
    assert.notEqual(corrupto, copy.unavailable);
    assert.notEqual(ilegible, copy.unavailable);
  }
});

test("la invitación a crear el primer perfil sólo sale cuando de verdad no hay ninguno", () => {
  const mio = createUserQcProfile({
    id: "user.cliente",
    name: "Norma del cliente",
    limits: { ...DEFAULT_QC_PROFILE.limits }
  });
  // El caso del hallazgo: `[].every(...)` es `true`, así que con la lista vacía el panel decía a la
  // vez que los perfiles no están disponibles y que duplicase uno de fábrica que no se veía.
  assert.equal(qcInvitesFirstProfile(snapshotOf({ profiles: [] })), false);
  assert.equal(qcInvitesFirstProfile(null), false);
  // Con los de fábrica delante y ninguno suyo, la invitación es lo correcto.
  assert.equal(qcInvitesFirstProfile(snapshotOf()), true);
  assert.equal(qcInvitesFirstProfile(snapshotOf({ profiles: [...FACTORY_QC_PROFILES, mio] })), false);
  // Y con el archivo sin leer no se invita a nada: sus perfiles siguen ahí y rehacerlos los pierde.
  assert.equal(qcInvitesFirstProfile(snapshotOf({ storeStatus: "unavailable" })), false);
  assert.equal(qcInvitesFirstProfile(snapshotOf({ storeStatus: "corrupt" })), false);
});

test("la advertencia de la tolerancia sale con sus números dentro", () => {
  const report = evaluateQc({
    cues: [{ id: 1, startMs: 0, endMs: 2_000, lines: ["Hola"], text: "Hola" }],
    profile: DEFAULT_QC_PROFILE
  });
  assert.ok(report.caveats.includes("reading-speed-tolerance"));
  for (const language of LANGUAGES) {
    const text = qcCaveatText(QC_UI_COPY[language], language, report, "reading-speed-tolerance");
    assert.equal(text.includes("{"), false, `quedó un marcador sin rellenar en ${language}`);
    assert.ok(text.includes("17"), `falta el límite del perfil en ${language}`);
    assert.ok(text.includes(String(READING_SPEED_WARNING_MARGIN)), `falta la tolerancia en ${language}`);
  }
  // Las demás advertencias no llevan números y salen literales.
  assert.equal(qcCaveatText(QC_UI_COPY.es, "es", report, "checks-disabled"), QC_UI_COPY.es.caveats["checks-disabled"]);
});

test("el resumen por código cuenta por severidad y omite lo que no salió", () => {
  const report = evaluateQc({
    cues: [
      { id: 1, startMs: 0, endMs: 400, lines: ["Corto"], text: "Corto" },
      { id: 2, startMs: 300, endMs: 3_000, lines: ["Se solapa con el anterior"], text: "Se solapa con el anterior" }
    ],
    profile: DEFAULT_QC_PROFILE,
    mediaDurationMs: 60_000
  });
  const tallies = qcCodeTallies(report);
  assert.deepEqual(tallies.map((tally) => tally.code), ["overlap", "duration"]);
  assert.deepEqual(tallies.find((tally) => tally.code === "overlap"), { code: "overlap", blocking: 1, advisory: 0 });
  assert.deepEqual(tallies.find((tally) => tally.code === "duration"), { code: "duration", blocking: 0, advisory: 1 });
  // El orden es el del núcleo —primero lo estructural, después lo editorial—, no el de aparición.
  assert.ok(QC_CODES.indexOf("overlap") < QC_CODES.indexOf("duration"));
});

test("el nombre sugerido para exportar nunca lleva ruta ni extensión", () => {
  assert.equal(qcExportSuggestedName("entrega final.mkv"), "entrega final-qc");
  assert.equal(qcExportSuggestedName("C:\\Users\\alguien\\Videos\\entrega.srt"), "entrega-qc");
  assert.equal(qcExportSuggestedName("/home/alguien/entrega.mov"), "entrega-qc");
  assert.equal(qcExportSuggestedName(""), "sincro-qc");
});

test("rellenar una frase no deja marcadores ni escribe «undefined»", () => {
  assert.equal(fillQcSentence(QC_UI_COPY.es.blockingCount, { n: 3 }), "3 incumplimiento(s)");
  assert.equal(fillQcSentence(QC_UI_COPY.ja.goToCue, { n: 12 }), "字幕 12 へ移動");
  assert.equal(fillQcSentence("{name}", {}), "");
  // Los decimales de un límite se escriben en el idioma de quien mira, no con el punto del inglés.
  assert.equal(fillQcSentence("{min}–{max}", { min: "1", max: "6,5" }), "1–6,5");
});

const cue = (id: number, startMs: number, endMs: number, text: string) => ({
  id,
  startMs,
  endMs,
  text,
  lines: text.split("\n"),
  warningCodes: [] as string[],
  manuallyEdited: false,
  // P1-03 añadió el campo a `DesktopStudioCue`. Aquí va en `false` porque nada de lo que mide este
  // archivo depende de él: un cue revisado incumple el perfil exactamente igual que uno sin mirar.
  reviewed: false
});

const strictProfile = (): QcProfile => {
  const profile = FACTORY_QC_PROFILES.find((entry) => entry.id === "factory-strict");
  assert.ok(profile);
  return profile;
};

/** Una línea de exactamente `length` caracteres, con un espacio: partible, como pide el compositor. */
const lineOf = (length: number): string => `${"a".repeat(length - 6)} final`;

test("la insignia del cue y el reporte miden lo mismo, con el mismo perfil", () => {
  // Éste es el caso que se contradecía en pantalla: el estudio compuesto a 42 y el perfil a 37.
  const cues = [cue(1, 0, 3_000, lineOf(46))];
  assert.equal(cues[0]?.text.length, 46);
  const strict = strictProfile();
  const badge = studioCueWarningDetails(cues, 0, 42, 80, 60_000, "es", strict);
  const report = evaluateQc({ cues, profile: strict, mediaDurationMs: 60_000 });

  assert.deepEqual(badge.map((detail) => detail.code), report.issues.map((issue) => issue.code));
  assert.deepEqual(badge.map((detail) => detail.severity), report.issues.map((issue) => issue.severity));
  const linea = badge.find((detail) => detail.code === "line_too_long");
  assert.ok(linea, "con el perfil estricto la línea de 46 caracteres es incidencia");
  assert.equal(linea.severity, "blocking");
  // El límite que publica la insignia es el del perfil, no el de la composición: aquí decía
  // «46 caracteres · límite: 42» junto a un reporte que decía 37, en la misma pantalla.
  assert.match(linea.measurement, /límite: 37 caracteres/u);
  assert.equal(linea.measurement.includes("42"), false);

  // Y el caso simétrico, que era el peor: 40 caracteres no enseñaban insignia ninguna mientras el
  // reporte los contaba como incumplimiento.
  const cuarenta = [cue(1, 0, 3_000, lineOf(40))];
  assert.equal(studioCueWarningDetails(cuarenta, 0, 42, 80, 60_000, "es").length, 0);
  assert.deepEqual(
    studioCueWarningDetails(cuarenta, 0, 42, 80, 60_000, "es", strict).map((detail) => detail.code),
    evaluateQc({ cues: cuarenta, profile: strict, mediaDurationMs: 60_000 }).issues.map((issue) => issue.code)
  );
});

test("la severidad de la insignia sale del perfil y no de la frase traducida", () => {
  const rapido = [cue(1, 0, 1_000, "Este texto es deliberadamente demasiado largo para leerse en un segundo.")];
  for (const language of LANGUAGES) {
    const copy = STUDIO_WARNING_COPY[language];
    // La severidad no está escrita dentro de ninguna frase de este panel. Se busca la forma en que
    // estaba —entre paréntesis, «(sugerencia)», «（提案）»— porque la palabra suelta aparece en
    // chino dentro de «时长超出建议范围», que es «fuera del rango recomendado» y no una severidad.
    const severityWords = [
      QC_UI_COPY[language].severityNames.blocking,
      QC_UI_COPY[language].severityNames.advisory,
      QC_UI_COPY[language].severityNames.off
    ];
    for (const [key, text] of flatten(copy)) {
      for (const word of severityWords) {
        for (const marked of [`(${word})`, `（${word}）`, ` ${word})`]) {
          assert.equal(text.includes(marked), false, `${language}.${key} lleva la severidad escrita dentro`);
        }
      }
    }
    // Y el nombre del hallazgo de la velocidad de lectura, que es donde estaba, tampoco la lleva
    // suelta. El título de la insignia ya no vive en esta tabla: sale de `findingNames`.
    for (const word of severityWords) {
      assert.equal(
        QC_UI_COPY[language].findingNames.reading_speed.includes(word),
        false,
        `${language}: la severidad está dentro del nombre del hallazgo`
      );
    }
    const porDefecto = studioCueWarningDetails(rapido, 0, 42, 80, 10_000, language);
    const consejo = porDefecto.find((detail) => detail.code === "reading_speed");
    assert.ok(consejo);
    assert.equal(consejo.severity, "advisory");
    assert.equal(studioSeverityLabel(language, "advisory"), QC_UI_COPY[language].severityNames.advisory);
    // «No es un error» sólo acompaña a un consejo, y se compone aparte.
    assert.ok(consejo.recommendation.startsWith(copy.advisoryNote), `${language}: falta la nota del consejo`);

    const conEstricto = studioCueWarningDetails(rapido, 0, 42, 80, 10_000, language, strictProfile());
    const incumplimiento = conEstricto.find((detail) => detail.code === "reading_speed");
    assert.ok(incumplimiento);
    assert.equal(incumplimiento.severity, "blocking");
    assert.equal(incumplimiento.title, consejo.title);
    assert.equal(incumplimiento.recommendation.includes(copy.advisoryNote), false,
      `${language}: sigue diciendo que no es un error sobre un incumplimiento`);
  }
});

test("la corrección de la duración lleva los límites del perfil, no los de fábrica", () => {
  const corto = [cue(1, 0, 400, "Muy corto")];
  const porDefecto = studioCueWarningDetails(corto, 0, 42, 80, 10_000, "es")
    .find((detail) => detail.code === "duration");
  assert.ok(porDefecto);
  assert.match(porDefecto.recommendation, /entre 1 y 7 segundos/u);
  const conEstricto = studioCueWarningDetails(corto, 0, 42, 80, 10_000, "es", strictProfile())
    .find((detail) => detail.code === "duration");
  assert.ok(conEstricto);
  // El perfil estricto pide 1–6 s: la frase decía 1 a 7 pasara lo que pasara.
  assert.match(conEstricto.recommendation, /entre 1 y 6 segundos/u);
  assert.equal(conEstricto.severity, "blocking");
});

test("un código apagado no produce insignia, y apagarlo no se lleva por delante los demás", () => {
  const rapido = [cue(1, 0, 1_000, "Este texto es deliberadamente demasiado largo para leerse en un segundo.")];
  const apagado: QcProfile = {
    ...DEFAULT_QC_PROFILE,
    severity: { ...DEFAULT_QC_PROFILE.severity, reading_speed: "off" }
  };
  const detalles = studioCueWarningDetails(rapido, 0, 42, 80, 10_000, "es", apagado);
  assert.equal(detalles.some((detail) => detail.code === "reading_speed"), false);
  assert.equal(detalles.some((detail) => detail.code === "line_too_long"), true);
});

test("las líneas de más se explican en el estudio, igual que en el reporte", () => {
  const tresLineas = [cue(1, 0, 3_000, "Primera\nSegunda\nTercera")];
  const detalle = studioCueWarningDetails(tresLineas, 0, 42, 80, 10_000, "es")
    .find((item) => item.code === "too_many_lines");
  assert.ok(detalle, "el reporte lo marca; la insignia no puede callarse");
  assert.equal(detalle.severity, "blocking");
  assert.equal(detalle.measurement, "3 líneas · límite: 2 líneas");
  assert.equal(detalle.title, QC_UI_COPY.es.findingNames.too_many_lines);
});

/**
 * Las filas de la tabla «qué se comprobó» del documento exportado, en pares nombre/estado.
 *
 * Se localiza por su sitio y no por su título: los textos del PDF viven en el proceso principal y no
 * se exportan, así que desde aquí no se puede leer su encabezado. El documento pinta dos tablas
 * `pairs` y en este orden —los límites del perfil primero, «qué se comprobó» después—, así que la
 * segunda es ésta.
 */
function pdfCheckRows(html: string): Array<[string, string]> {
  const body = html.split("<table class=\"pairs\"><tbody>")[2]?.split("</tbody>")[0] ?? "";
  return [...body.matchAll(/<tr><td>([^<]*)<\/td><td>([^<]*)<\/td><\/tr>/gu)]
    .map((match) => [match[1] ?? "", match[2] ?? ""]);
}

/** Cómo llama la columna «Incidencia» del documento a cada hallazgo, fila por fila. */
function pdfIssueNames(html: string): string[] {
  const body = html.split("<table class=\"issues\">")[1] ?? "";
  return [...body.matchAll(/<td class="time">[^<]*<\/td><td>([^<]*)<\/td><td class="measure">/gu)]
    .map((match) => match[1] ?? "");
}

test("la pantalla y el documento nombran cada código con el mismo criterio", () => {
  // El defecto que cierra esto: el mismo código con dos nombres dentro del mismo producto, y el
  // usuario comparando la pantalla con el PDF que acaba de exportar. Son dos registros y cada uno
  // tiene su sitio: la **dimensión** nombra la regla que se enciende o se apaga —la tabla de «qué se
  // comprobó», la lista de lo que quedó fuera— y el **hallazgo** nombra lo que le pasa a un cue —la
  // insignia del estudio, la columna «Incidencia»—. La regla es la misma en los dos sitios; lo que
  // aquí se comprueba es que cada registro es uno solo y que está donde le toca.
  const tresLineas = [cue(1, 0, 3_000, "Primera\nSegunda\nTercera")];
  for (const language of LANGUAGES) {
    const copy = QC_UI_COPY[language];
    const insignia = studioCueWarningDetails(tresLineas, 0, 42, 80, 10_000, language)
      .find((detail) => detail.code === "too_many_lines");
    assert.ok(insignia, `${language}: la insignia no marca las tres líneas`);
    // La tabla del reporte pinta `findingNames[issue.code]`, que es exactamente esto.
    assert.equal(insignia.title, copy.findingNames.too_many_lines);
    assert.notEqual(
      copy.findingNames.too_many_lines,
      copy.codeNames.too_many_lines,
      `${language}: los dos registros se han vuelto el mismo texto y ya no se distingue cuál es cuál`
    );

    // Y en el documento que abre el cliente, con las mismas palabras que la ventana. El PDF vive en
    // el proceso principal y sus textos no pueden entrar en el paquete del renderer, así que están
    // repetidos allí; que no se separen lo sujeta esta prueba y no la buena voluntad.
    const html = qcReportHtml(evaluateQc({
      cues: tresLineas,
      profile: DEFAULT_QC_PROFILE,
      mediaDurationMs: 10_000,
      documentName: "entrega.srt"
    }), language);
    // «Qué se comprobó» enumera los ocho códigos, en el orden del núcleo y por su dimensión. Aquí
    // decía «Demasiadas líneas · Incumplimiento», que nombra el defecto sobre una fila que habla de
    // la regla, y contradecía a la ventana en el mismo envío.
    assert.deepEqual(
      pdfCheckRows(html).map(([name]) => name),
      QC_CODES.map((code) => escapeHtml(copy.codeNames[code])),
      `${language}: la tabla de «qué se comprobó» no nombra las dimensiones`
    );
    // Y la columna «Incidencia» sigue nombrando el hallazgo, con las palabras de la insignia.
    assert.deepEqual(
      pdfIssueNames(html),
      [escapeHtml(copy.findingNames.too_many_lines)],
      `${language}: la columna «Incidencia» no nombra el hallazgo`
    );
  }
});

/**
 * Un perfil **del usuario** —no el predeterminado— sobre un documento que rompe varias reglas.
 *
 * Los dos detalles importan para lo que se prueba debajo: con el perfil de fábrica y una sola
 * incidencia, media docena de filas del documento no llegan a pintarse, y son justo las que pueden
 * imprimir una clave técnica. La severidad se toca a propósito para que salgan los tres estados de
 * la tabla de comprobaciones: incumplimiento, consejo y apagado.
 */
function messyUserReport(mediaDurationMs?: number, fps: number | null = 25): QcReport {
  const profile = createUserQcProfile({
    id: "user.cliente",
    name: "Norma del cliente",
    limits: {
      maxCharactersPerLine: 37,
      maxLines: 2,
      minDurationMs: 1_000,
      maxDurationMs: 6_000,
      maxCharactersPerSecond: 15,
      minGapMs: 120
    },
    severity: { empty: "off", short_gap: "advisory" }
  });
  return evaluateQc({
    cues: [
      cue(1, 0, 400, "Muy corto"),
      cue(2, 420, 3_000, "Una línea bastante más larga de lo que cabe en el límite del cliente"),
      cue(3, 3_010, 6_000, "Primera\nSegunda\nTercera"),
      cue(4, 5_900, 7_000, "Se solapa con el anterior y además va rapidísimo de leer, muchísimo"),
      cue(5, 8_000, 30_000, "Termina después del video")
    ],
    profile,
    mediaDurationMs,
    frameRate: fps === null ? null : { fps },
    documentName: "entrega.srt"
  });
}

/** El texto que un humano lee en el documento: sin estilos, sin etiquetas y sin atributos. */
function documentText(html: string): string {
  return html.replace(/<style>[\s\S]*?<\/style>/gu, " ").replace(/<[^>]+>/gu, " ");
}

test("ninguna clave técnica cruda llega al documento con un perfil del usuario y varios códigos", () => {
  // Ya pasó una vez: cuando el núcleo empezó a medir las líneas, el documento imprimió «max_lines»
  // en los nueve idiomas, compilando limpio, dentro del archivo que el usuario le manda a su cliente.
  // Las claves se leen del mismo sitio del que las saca el documento —`qcReportRows`—, así que una
  // fila nueva entra sola en esta lista. Sólo las que llevan separador: «duration» o «empty» sueltas
  // son además palabras inglesas legítimas del propio texto del informe.
  // Los cuatro casos cubren las tres formas en que el reporte declara los tiempos —código SMPTE, el
  // de tres dígitos de la alta cadencia y milisegundos—, que es otra clave del CSV que sale impresa.
  const reports = [
    messyUserReport(10_000),
    messyUserReport(),
    messyUserReport(10_000, null),
    messyUserReport(10_000, 120)
  ];
  const keys = new Set<string>();
  const formats = new Set<string>();
  for (const report of reports) {
    for (const row of qcReportRows(report)) {
      for (const column of [row[0], row[1], row[8]]) {
        if (column !== undefined && /[_-]/u.test(column)) keys.add(column);
      }
      // El formato de los tiempos viaja en la columna del texto, y también es una clave del CSV.
      if (row[1] === "timecode_format" && row[9] !== undefined) formats.add(row[9]);
    }
  }
  // La lista tiene que traer de verdad las cuatro familias: límites, códigos, advertencias y tiempos.
  assert.ok(keys.has("max_lines"), "no se recogieron las claves de los límites");
  assert.ok(keys.has("too_many_lines"), "no se recogieron las claves de los códigos");
  assert.ok(keys.has("reading-speed-tolerance"), "no se recogieron las claves de las advertencias");
  assert.deepEqual(
    [...formats].sort(),
    ["milliseconds", "smpte-nondrop", "smpte-nondrop-hfr"],
    "no se recogieron las tres declaraciones de formato de tiempo"
  );
  // Y el identificador del perfil, que viaja en el CSV y no tiene nada que hacer en el documento.
  keys.add("user.cliente");
  for (const report of reports) {
    for (const language of LANGUAGES) {
      const html = qcReportHtml(report, language);
      const text = documentText(html);
      for (const key of keys) {
        assert.equal(text.includes(key), false, `${key} sale crudo en el documento en ${language}`);
      }
      // El formato se comprueba por la celda entera y no buscándolo dentro del texto: «milliseconds»
      // es además una palabra inglesa legítima y sale dentro de la advertencia de la cadencia
      // desconocida. Lo que no puede pasar es que la celda **sea** la clave.
      for (const format of formats) {
        assert.equal(
          html.includes(`<dd>${format}</dd>`),
          false,
          `el formato de los tiempos «${format}» sale crudo en ${language}`
        );
      }
    }
  }
  // Con duración del medio y sin ella, porque sin ella `past_media` sale como «no se pudo comprobar»
  // y ésa es una fila que el otro caso no llega a pintar.
  assert.deepEqual(reports[0]?.unverifiableCodes, []);
  assert.deepEqual(reports[1]?.unverifiableCodes, ["past_media"]);
  // Y de verdad hay incidencias de varios códigos: sin esto la prueba pasaría sobre un documento
  // vacío sin enterarse.
  assert.ok(new Set(reports[0]?.issues.map((issue) => issue.code)).size >= 4);
});

test("la insignia mide con los tres parámetros de composición del trabajo, no sólo con dos", () => {
  // Un trabajo compuesto a tres líneas: los cues de tres líneas son lo que se pidió, no un defecto.
  const tresLineas = [cue(1, 0, 3_000, "Primera\nSegunda\nTercera")];
  const codigos = (maxLines: number): string[] =>
    studioCueWarningDetails(tresLineas, 0, 42, 80, 10_000, "es", null, maxLines).map((detail) => detail.code);
  // Con el 2 del perfil de fábrica escrito fijo, la insignia acusaba a un cue que cumplía.
  assert.deepEqual(codigos(2), ["too_many_lines"]);
  assert.deepEqual(codigos(3), []);
  assert.deepEqual(codigos(4), []);
  // Y al revés: un trabajo compuesto a una línea sí tiene que marcar las dos de este cue.
  const dosLineas = [cue(1, 0, 3_000, "Primera\nSegunda")];
  assert.deepEqual(
    studioCueWarningDetails(dosLineas, 0, 42, 80, 10_000, "es", null, 1).map((detail) => detail.code),
    ["too_many_lines"]
  );
  assert.equal(studioCueWarningDetails(dosLineas, 0, 42, 80, 10_000, "es", null, 2).length, 0);
  // El límite que se publica es el del trabajo, no el de fábrica: sin esto la insignia decía
  // «límite: 2 líneas» sobre un trabajo compuesto a otra cosa.
  const cuatroLineas = [cue(1, 0, 3_000, "Primera\nSegunda\nTercera\nCuarta")];
  const detalle = studioCueWarningDetails(cuatroLineas, 0, 42, 80, 10_000, "es", null, 3)
    .find((item) => item.code === "too_many_lines");
  assert.ok(detalle);
  assert.equal(detalle.measurement, "4 líneas · límite: 3 líneas");
  // Un perfil elegido sigue mandando sobre los tres: es el perfil el que decide, no la composición.
  assert.deepEqual(
    studioCueWarningDetails(tresLineas, 0, 42, 80, 10_000, "es", DEFAULT_QC_PROFILE, 3)
      .map((item) => item.code),
    ["too_many_lines"]
  );
});

test("sin perfil, el estudio mide con los límites de la composición", () => {
  const cues = [
    cue(1, 0, 2_000, "Un subtítulo cualquiera"),
    cue(2, 2_030, 2_200, ""),
    cue(3, 2_100, 12_000, "Se solapa y dura demasiado")
  ];
  const severidades = studioDocumentWarnings(cues, 42, 80, 3_000, "es")
    .map((detalles) => detalles.map((detail) => `${detail.code}:${detail.severity}`));
  assert.deepEqual(severidades, [
    [],
    // `duration` sale como consejo y no como incumplimiento: el núcleo lo trata como criterio
    // editorial —no está en `DELIVERY_BLOCKING_WARNING_CODES` y el `.qa.json` que se entrega nunca
    // lo contó como bloqueante—, así que la insignia dice lo que dirá el reporte que se entrega.
    ["empty:blocking", "duration:advisory", "short_gap:blocking"],
    ["duration:advisory", "overlap:blocking", "past_media:blocking"]
  ]);
  // La separación es la del trabajo y no la constante del compositor: con 200 ms, el par de 30 ms
  // sigue marcado y el límite que se enseña es el del trabajo.
  const conDoscientos = studioDocumentWarnings(cues, 42, 200, 3_000, "es")[1]
    ?.find((detail) => detail.code === "short_gap");
  assert.ok(conDoscientos);
  assert.match(conDoscientos.measurement, /límite: 200 ms/u);
});

test("cada cue recibe sus incidencias y sólo las suyas", () => {
  const cues = [cue(1, 0, 2_000, "Correcto"), cue(2, 2_500, 2_900, "Corto")];
  const porCue = studioDocumentWarnings(cues, 42, 80, 10_000, "es");
  assert.equal(porCue.length, cues.length);
  assert.deepEqual(porCue[0], []);
  assert.deepEqual(porCue[1]?.map((detail) => detail.code), ["duration"]);
});

test("sólo se acusa de larga la línea que se puede partir, también sin espacios", () => {
  // Una URL larga no se puede arreglar y el aviso sobraba: sigue exenta.
  const indivisible = [cue(1, 0, 3_000, "x".repeat(80))];
  assert.equal(
    studioCueWarningDetails(indivisible, 0, 42, 80, 10_000, "es").some((detail) => detail.code === "line_too_long"),
    false
  );
  // Pero «no lleva espacios» no era la pregunta. En chino y en japonés **ninguna** línea los lleva,
  // así que la comprobación de longitud no se hacía nunca justo en el material donde más importa.
  // Esta capa no tiene copia propia de la regla —la insignia mide con `evaluateQc`, igual que el
  // reporte—, así que hereda el arreglo del núcleo; la prueba está aquí para que se note si alguien
  // vuelve a escribir la medida a mano en la interfaz.
  for (const largo of ["字".repeat(80), "あ".repeat(80), "한".repeat(80)]) {
    const cjk = [cue(1, 0, 12_000, largo)];
    assert.equal(
      studioCueWarningDetails(cjk, 0, 42, 80, 20_000, "es").some((detail) => detail.code === "line_too_long"),
      true,
      `la insignia calla sobre una línea de 80 caracteres de «${largo.slice(0, 1)}»`
    );
  }
});

test("el envoltorio del puente se quita también cuando el error no es un Error pelado", () => {
  // El núcleo valida lanzando `RangeError` y el proceso principal rechaza con `TypeError`: con el
  // patrón escrito sólo para `Error`, el usuario leía el nombre de la clase y el canal IPC dentro
  // del aviso. Ver `friendlyErrorMessage`.
  assert.equal(
    friendlyErrorMessage(new RangeError("El nombre del perfil no admite barras.")),
    "El nombre del perfil no admite barras."
  );
  assert.equal(
    friendlyErrorMessage(new Error("Error invoking remote method 'qc:export': RangeError: No cabe.")),
    "No cabe."
  );
  assert.equal(
    friendlyErrorMessage(new Error("Error invoking remote method 'qc:profiles:save': TypeError: Perfil inválido.")),
    "Perfil inválido."
  );
});

test("los códigos y las severidades del formulario cubren todo lo que puntúa un perfil", () => {
  // El formulario ofrece un desplegable por código: si el núcleo añade uno y aquí no se enumera,
  // el usuario no puede decidir su severidad y el perfil guarda la de fábrica sin decírselo.
  const form = formOf();
  const severities: QcSeverity[] = ["blocking", "advisory", "off"];
  for (const code of QC_CODES) {
    const value: QcSeverity | undefined = (form.severity as Record<QcCode, QcSeverity>)[code];
    assert.ok(value && severities.includes(value), `el formulario no sabe qué severidad tiene ${code}`);
  }
});
