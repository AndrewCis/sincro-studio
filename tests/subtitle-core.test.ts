import assert from "node:assert/strict";
import test from "node:test";
import {
  composeSubtitles,
  DEFAULT_SUBTITLE_CONFIG,
  formatSrtTimestamp,
  readingCharacterCount,
  subtitleReadingSpeed,
  validateCues,
  wrapWords
} from "../packages/subtitle-core/src/index.js";
import type { WordTiming } from "../packages/provider-contracts/src/index.js";

const text = "La Ing. María compró 12,5 kg de café ecuatoriano para la demostración final del sistema.";
const words: WordTiming[] = text.split(" ").map((token, index) => ({
  text: token,
  startMs: index * 420,
  endMs: index * 420 + 340
}));

test("la velocidad de lectura ignora espacios y puntuación", () => {
  assert.equal(readingCharacterCount("Hola, mundo!"), 9);
  assert.equal(subtitleReadingSpeed("Hola, mundo!", 1_000), 9);
});

test("tolera desviaciones mínimas sobre el objetivo de lectura", () => {
  const warnings = validateCues([{
    id: 1,
    startMs: 0,
    endMs: 1_000,
    text: "abcdefghijklmnopqr",
    lines: ["abcdefghijklmnopqr"],
    words: []
  }], DEFAULT_SUBTITLE_CONFIG);
  assert.equal(warnings.some((warning) => warning.code === "reading_speed"), false);
});

for (const maxCharactersPerLine of [1, 20, 32, 37, 42, 48, 60, 80]) {
  test(`respeta ${maxCharactersPerLine} caracteres por línea`, () => {
    const result = composeSubtitles(words, { maxCharactersPerLine, mediaDurationMs: 20_000 });
    assert.ok(result.cues.length > 0);
    for (const cue of result.cues) {
      assert.ok(cue.lines.length <= 2);
      for (const line of cue.lines) {
        assert.ok(line.length <= maxCharactersPerLine || !line.includes(" "), line);
      }
    }
    assert.equal(result.warnings.some((warning) => warning.code === "line_too_long"), false);
  });
}

test("no solapa cues y conserva separación de un milisegundo", () => {
  const dense = Array.from({ length: 30 }, (_, index) => ({
    text: `palabra${index}`,
    startMs: index * 120,
    endMs: index * 120 + 300
  }));
  const result = composeSubtitles(dense, { maxCharactersPerLine: 20, minDurationMs: 500, mediaDurationMs: 10_000 });
  for (let index = 1; index < result.cues.length; index += 1) {
    assert.ok(result.cues[index]!.startMs > result.cues[index - 1]!.endMs);
  }
  assert.equal(result.warnings.some((warning) => warning.code === "overlap"), false);
});

test("avisa también cuando una edición queda por debajo de la duración mínima", () => {
  const warnings = validateCues([{
    id: 1,
    startMs: 0,
    endMs: 500,
    text: "Muy breve",
    lines: ["Muy breve"],
    words: []
  }], DEFAULT_SUBTITLE_CONFIG);
  assert.equal(warnings.some((warning) => warning.code === "duration"), true);
});

test("serializa SRT con milisegundos y CRLF de Windows", () => {
  const result = composeSubtitles(words, { mediaDurationMs: 20_000 });
  assert.match(result.srt, /^1\r\n00:00:00,000 --> /);
  assert.equal(result.srt.endsWith("\r\n"), true);
  assert.equal(formatSrtTimestamp(3_726_045), "01:02:06,045");
});

test("permite 1–80 y conserva palabras indivisibles completas", () => {
  const oneCharacter = composeSubtitles(words, { maxCharactersPerLine: 1, maxLines: 1, mediaDurationMs: 20_000 });
  assert.equal(oneCharacter.cues[0]?.lines[0], "La");
  assert.equal(oneCharacter.cues.every((cue) => cue.lines.length === 1), true);
  assert.throws(() => composeSubtitles(words, { maxCharactersPerLine: 0 }), /1 y 80/);
  assert.throws(() => composeSubtitles(words, { maxCharactersPerLine: 81 }), /1 y 80/);
});

test("el corte de línea es determinista", () => {
  const tokens = ["uno", "dos", "tres", "cuatro", "cinco", "seis"];
  assert.deepEqual(wrapWords(tokens, 15, 2), wrapWords(tokens, 15, 2));
});
