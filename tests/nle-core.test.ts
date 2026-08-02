import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
const {
  classifyTrackName,
  recommendTrackSelection,
  selectDictionaryValue,
  sanitizeTimelineName,
  timecodeToFrames,
  timecodeOffsetMs
} = require("../plugins/shared/nle-core.cjs") as {
  classifyTrackName(name: string): "dialogue" | "music" | "effects" | "unknown";
  recommendTrackSelection(tracks: Array<{ index: number; name: string; enabled: boolean; itemCount: number }>): number[];
  selectDictionaryValue(dictionary: Record<string, string>, pattern: RegExp): string | null;
  sanitizeTimelineName(value: string): string;
  timecodeToFrames(timecode: string, frameRate: number): number;
  timecodeOffsetMs(start: string, current: string, frameRate: number): number;
};

test("clasifica diálogo, música y efectos por nombres habituales de NLE", () => {
  assert.equal(classifyTrackName("A1 · Diálogo Boom"), "dialogue");
  assert.equal(classifyTrackName("VO Narración"), "dialogue");
  assert.equal(classifyTrackName("MÚSICA / SCORE"), "music");
  assert.equal(classifyTrackName("SFX y Foley"), "effects");
  assert.equal(classifyTrackName("Audio 4"), "unknown");
});

test("recomienda voz habilitada y evita música, efectos y pistas vacías", () => {
  const selected = recommendTrackSelection([
    { index: 1, name: "Música", enabled: true, itemCount: 10 },
    { index: 2, name: "Diálogo", enabled: true, itemCount: 8 },
    { index: 3, name: "VO", enabled: false, itemCount: 5 },
    { index: 4, name: "SFX", enabled: true, itemCount: 12 },
    { index: 5, name: "Boom vacío", enabled: true, itemCount: 0 }
  ]);
  assert.deepEqual(selected, [2]);
});

test("conserva nombres editoriales y elimina caracteres inseguros", () => {
  assert.equal(sanitizeTimelineName("3. La Revolución: Cacao?"), "3. La Revolución- Cacao-");
});

test("usa el identificador interno de formato y códec que exige Resolve", () => {
  assert.equal(selectDictionaryValue({ Wave: "wav", QuickTime: "mov" }, /wav|wave/iu), "wav");
  assert.equal(selectDictionaryValue({ "Linear PCM": "LinearPCM" }, /pcm|linear/iu), "LinearPCM");
});

test("calcula la posición del cabezal con timecode normal y drop-frame", () => {
  assert.equal(timecodeToFrames("01:00:10:12", 24) - timecodeToFrames("01:00:00:00", 24), 252);
  assert.equal(timecodeOffsetMs("01:00:00:00", "01:00:10:12", 24), 10_500);
  assert.equal(timecodeToFrames("01:00:00;00", 29.97), 107_892);
  assert.equal(timecodeOffsetMs("01:00:00;00", "01:01:00;02", 29.97), 60_060);
});
