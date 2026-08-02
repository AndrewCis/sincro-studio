import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import test from "node:test";
import { buildBenchmarkReport, wordErrorRate, wordsOutsideSpeech } from "../packages/benchmark-core/src/index.js";
import type { TranscriptionResult } from "../packages/provider-contracts/src/index.js";
import { composeSubtitles, DEFAULT_SUBTITLE_CONFIG } from "../packages/subtitle-core/src/index.js";

test("calcula WER con sustituciones, inserciones y borrados", () => {
  const result = wordErrorRate("uno dos tres cuatro", "uno más tres cinco extra");
  assert.equal(result.referenceWords, 4);
  assert.equal(result.substitutions, 2);
  assert.equal(result.insertions, 1);
  assert.equal(result.deletions, 0);
  assert.equal(result.wer, 0.75);
});

test("marca palabras fuera de intervalos VAD", () => {
  const words = [
    { text: "voz", startMs: 100, endMs: 200 },
    { text: "fantasma", startMs: 900, endMs: 1_000 }
  ];
  assert.deepEqual(wordsOutsideSpeech(words, [{ startMs: 0, endMs: 400 }], 0).map((word) => word.text), ["fantasma"]);
});

test("el informe compara ambos motores sin inventar WER si no hay referencia", async () => {
  const azure = JSON.parse(await readFile(resolve("tests/fixtures/azure.normalized.json"), "utf8")) as TranscriptionResult;
  const local = JSON.parse(await readFile(resolve("tests/fixtures/local.normalized.json"), "utf8")) as TranscriptionResult;
  const config = { ...DEFAULT_SUBTITLE_CONFIG, mediaDurationMs: 600_000 };
  const report = buildBenchmarkReport({
    sourcePath: "fixture",
    audioTrackOrdinal: 0,
    startSeconds: 0,
    durationSeconds: 600,
    locale: "es-EC",
    subtitleConfig: config,
    entries: [
      { result: azure, composition: composeSubtitles(azure.words, config) },
      { result: local, composition: composeSubtitles(local.words, config) }
    ]
  });
  assert.equal(report.providers.length, 2);
  assert.equal(report.providers.every((provider) => provider.wer === null), true);
  assert.equal(report.gate.tenMinuteSliceCompleted, true);
  assert.equal(report.gate.localUnder7500MiB, true);
  assert.ok((report.comparison.transcriptAgreementWer ?? 0) > 0);
});

test("el gate local acepta un corte completo aunque Azure esté diferido", async () => {
  const local = JSON.parse(await readFile(resolve("tests/fixtures/local.normalized.json"), "utf8")) as TranscriptionResult;
  const config = { ...DEFAULT_SUBTITLE_CONFIG, mediaDurationMs: 600_000 };
  const report = buildBenchmarkReport({
    sourcePath: "fixture",
    audioTrackOrdinal: 0,
    startSeconds: 0,
    durationSeconds: 600,
    locale: "es-EC",
    subtitleConfig: config,
    entries: [{ result: local, composition: composeSubtitles(local.words, config) }]
  });
  assert.equal(report.providers.length, 1);
  assert.equal(report.gate.tenMinuteSliceCompleted, true);
  assert.equal(report.comparison.transcriptAgreementWer, null);
});
