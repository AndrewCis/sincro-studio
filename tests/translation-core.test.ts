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
