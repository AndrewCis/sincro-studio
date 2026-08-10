import assert from "node:assert/strict";
import test from "node:test";
import { composeSubtitles, DEFAULT_SUBTITLE_CONFIG } from "../packages/subtitle-core/src/index.js";
import {
  composeTranslatedSubtitles,
  isTranslationLanguage,
  TRANSLATION_LANGUAGES,
  transcriptionLocaleToTranslationLanguage
} from "../packages/translation-core/src/index.js";

test("mapea variantes regionales y valida idiomas de traducción", () => {
  assert.equal(transcriptionLocaleToTranslationLanguage("es-EC"), "es");
  assert.equal(transcriptionLocaleToTranslationLanguage("zh-CN"), "zh");
  assert.equal(isTranslationLanguage("uk"), true);
  assert.equal(isTranslationLanguage("xx"), false);
  assert.equal(TRANSLATION_LANGUAGES.length, 100);
});

test("conserva el intervalo fuente y recompone una traducción más larga", () => {
  const config = {
    ...DEFAULT_SUBTITLE_CONFIG,
    maxCharactersPerLine: 12,
    maxLines: 1,
    mediaDurationMs: 8_000
  };
  const source = composeSubtitles([
    { text: "Hola.", startMs: 0, endMs: 3_500 }
  ], config);
  const translated = composeTranslatedSubtitles(
    source,
    ["This translated subtitle is deliberately much longer."],
    config
  );

  assert.ok(translated.composition.cues.length > 1);
  assert.equal(translated.composition.cues[0]?.startMs, source.cues[0]?.startMs);
  assert.equal(translated.composition.cues.at(-1)?.endMs, source.cues[0]?.endMs);
  assert.equal(
    translated.composition.cues.every((cue) => cue.lines.every((line) => line.length <= 12 || !line.includes(" "))),
    true
  );
  for (let index = 1; index < translated.composition.cues.length; index += 1) {
    assert.ok(translated.composition.cues[index]!.startMs > translated.composition.cues[index - 1]!.endMs);
  }
  assert.match(translated.text, /deliberately/);
});

/**
 * El entregable traducido es tan entregable como el original.
 *
 * El compositor de traducción partía los cues con 1 ms fijo, así que un trabajo EN→ES salía con la
 * separación que P1-18 existe para prohibir —y con avisos `short_gap` que el usuario no podía
 * corregir desde ninguna parte, porque el estudio sólo abre el idioma de origen.
 */
test("la traducción abre la separación mínima recortando el OUT, nunca retrasando el IN", () => {
  const base = {
    ...DEFAULT_SUBTITLE_CONFIG,
    maxCharactersPerLine: 12,
    maxLines: 1,
    // Un cue de veinte segundos: la traducción se parte en trozos que superan de sobra la duración
    // mínima, así que el recorte cabe en todos y no hay excusa para dejar ninguno a 1 ms.
    maxDurationMs: 20_000,
    mediaDurationMs: 25_000
  };
  const source = composeSubtitles([{ text: "Hola.", startMs: 0, endMs: 20_000 }], { ...base, minGapMs: 80 });
  const traduccion = ["This translated subtitle is deliberately much longer."];
  const partido = composeTranslatedSubtitles(source, traduccion, { ...base, minGapMs: 80 });
  const cues = partido.composition.cues;
  assert.ok(cues.length > 2, "la traducción tiene que haberse partido para que la prueba mida algo");

  for (let index = 1; index < cues.length; index += 1) {
    const anterior = cues[index - 1]!;
    const separacion = cues[index]!.startMs - anterior.endMs;
    const recortable = anterior.endMs - anterior.startMs > base.minDurationMs;
    assert.ok(separacion > 0, `los trozos ${index} y ${index + 1} se solapan`);
    assert.ok(
      separacion >= 80 || !recortable,
      `sólo hay ${separacion} ms entre los trozos ${index} y ${index + 1} con margen para recortar`
    );
  }
  assert.equal(
    partido.composition.warnings.filter((warning) => warning.code === "short_gap").length,
    0,
    "el SRT traducido no puede salir con avisos de separación que nadie puede corregir"
  );

  // El intervalo del cue de origen se respeta y ningún inicio se mueve al subir la separación.
  const conUnMilisegundo = composeTranslatedSubtitles(source, traduccion, { ...base, minGapMs: 1 });
  assert.equal(cues[0]!.startMs, source.cues[0]!.startMs);
  assert.equal(cues.at(-1)!.endMs, source.cues[0]!.endMs);
  assert.deepEqual(
    cues.map((cue) => cue.startMs),
    conUnMilisegundo.composition.cues.map((cue) => cue.startMs),
    "abrir la separación nunca puede retrasar el inicio de un trozo"
  );
  assert.ok(
    cues.every((cue, index) => cue.endMs <= conUnMilisegundo.composition.cues[index]!.endMs),
    "la separación sólo se abre adelantando el final"
  );
  assert.deepEqual(cues.map((cue) => cue.text), conUnMilisegundo.composition.cues.map((cue) => cue.text));

  // Compatibilidad: 0 y 1 reproducen exactamente la salida anterior a P1-18.
  const sinExigencia = composeTranslatedSubtitles(source, traduccion, { ...base, minGapMs: 0 });
  assert.equal(sinExigencia.composition.srt, conUnMilisegundo.composition.srt);
});

test("la traducción avisa en vez de forzar cuando el trozo no da para recortar", () => {
  const base = {
    ...DEFAULT_SUBTITLE_CONFIG,
    maxCharactersPerLine: 12,
    maxLines: 1,
    mediaDurationMs: 5_000
  };
  // Tres segundos para un texto que se parte en varios trozos: ninguno llega a la duración mínima,
  // así que recortar 80 ms más los dejaría todavía más ilegibles.
  const source = composeSubtitles([{ text: "Hola.", startMs: 0, endMs: 3_000 }], { ...base, minGapMs: 80 });
  const apretado = composeTranslatedSubtitles(
    source,
    ["This translated subtitle is deliberately much longer."],
    { ...base, minGapMs: 80 }
  );
  const cues = apretado.composition.cues;
  const cortos = cues.filter((cue, index) => index > 0 && cue.startMs - cues[index - 1]!.endMs < 80);
  assert.ok(cortos.length > 0, "este material sirve justamente porque el recorte no cabe");
  for (const cue of cortos) {
    const anterior = cues[cues.indexOf(cue) - 1]!;
    assert.ok(
      anterior.endMs - anterior.startMs <= base.minDurationMs,
      "sólo se renuncia a la separación cuando el trozo anterior ya está en su duración mínima"
    );
  }
  // Y la renuncia queda a la vista en vez de tapada.
  assert.equal(
    apretado.composition.warnings.filter((warning) => warning.code === "short_gap").length,
    cortos.length
  );
});
