import assert from "node:assert/strict";
import test from "node:test";

// Regression coverage is exercised through the exported parser without spawning pnpm.
import { parseArguments, resolveCliMinGap } from "../apps/cli/src/index.js";
import { DEFAULT_SUBTITLE_CONFIG } from "../packages/subtitle-core/src/index.js";

test("ignora el separador -- que pnpm conserva en Windows", () => {
  const path = "F:\\Video con espacios.mp4";
  const parsed = parseArguments(["inspect", "--", path]);
  assert.deepEqual(parsed.positionals, [path]);
});

test("--gap y --fps conviven con --gap ganando siempre", () => {
  const conBanderas = (...flags: string[]) => parseArguments(["run", "video.mp4", ...flags]);
  // --gap solo: el comportamiento de siempre, intacto.
  assert.equal(resolveCliMinGap(conBanderas("--gap", "120"), null).minGapMs, 120);
  assert.equal(resolveCliMinGap(conBanderas("--gap", "1"), 24).minGapMs, 1, "--gap 1 reproduce entregas anteriores a P1-18");
  // --fps solo: deriva dos fotogramas de esa cadencia.
  assert.equal(resolveCliMinGap(conBanderas("--fps", "24"), null).minGapMs, 83);
  assert.equal(resolveCliMinGap(conBanderas("--fps", "23.976"), null).minGapMs, 83);
  assert.equal(resolveCliMinGap(conBanderas("--fps", "30"), null).minGapMs, 67);
  // Los dos juntos: manda --gap, porque es el número exacto que alguien pidió.
  assert.equal(resolveCliMinGap(conBanderas("--gap", "100", "--fps", "24"), 25).minGapMs, 100);
  // --fps gana sobre la cadencia del medio, que es justo para lo que existe.
  assert.equal(resolveCliMinGap(conBanderas("--fps", "24"), 25).minGapMs, 83);
});

test("sin banderas manda la cadencia del medio y sin medio quedan los 80 ms", () => {
  const desnudo = parseArguments(["run", "video.mp4"]);
  assert.equal(resolveCliMinGap(desnudo, 24).minGapMs, 83);
  assert.equal(resolveCliMinGap(desnudo, 24_000 / 1_001).minGapMs, 83);
  assert.equal(resolveCliMinGap(desnudo, 25).minGapMs, 80);
  // `demo` y `recompose` no tienen medio delante, y un WAV no tiene cadencia: mismo resultado que
  // antes de este trabajo, y el texto lo dice en vez de fingir que la conoce.
  const sinCadencia = resolveCliMinGap(desnudo, null);
  assert.equal(sinCadencia.minGapMs, DEFAULT_SUBTITLE_CONFIG.minGapMs);
  assert.match(sinCadencia.explanation, /no declara cadencia/);
  assert.match(resolveCliMinGap(desnudo, 24).explanation, /dos fotogramas/);
});

test("una cadencia imposible en --fps se rechaza en vez de convertirse en 80 en silencio", () => {
  assert.throws(() => resolveCliMinGap(parseArguments(["run", "v.mp4", "--fps", "0"]), null), /--fps/);
  assert.throws(() => resolveCliMinGap(parseArguments(["run", "v.mp4", "--fps", "1000"]), null), /--fps/);
  assert.throws(() => resolveCliMinGap(parseArguments(["run", "v.mp4", "--fps", "abc"]), null), /--fps/);
  // Y un --gap fuera de rango sigue reventando donde reventaba, en el compositor, con su mensaje.
  assert.equal(resolveCliMinGap(parseArguments(["run", "v.mp4", "--gap", "9000"]), null).minGapMs, 9_000);
});
