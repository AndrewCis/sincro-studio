import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import test from "node:test";
import { buildBenchmarkReport, wordErrorRate, wordsOutsideSpeech } from "../packages/benchmark-core/src/index.js";
import type { TranscriptionResult } from "../packages/provider-contracts/src/index.js";
import { composeSubtitles, DEFAULT_SUBTITLE_CONFIG, validateCues } from "../packages/subtitle-core/src/index.js";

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

test("el informe delata las separaciones cortas y deja constancia de con cuál se compuso", async () => {
  const fixture = JSON.parse(await readFile(resolve("tests/fixtures/local.normalized.json"), "utf8")) as TranscriptionResult;
  // Habla continua: sin pausas, la separación entre cues la decide el compositor y no el silencio.
  const continuo = Array.from({ length: 30 }, (_value, index) => ({
    text: `palabra${index}`,
    startMs: index * 400,
    endMs: index * 400 + 400
  }));
  const local: TranscriptionResult = { ...fixture, words: continuo };
  const config = { ...DEFAULT_SUBTITLE_CONFIG, maxDurationMs: 3_000, mediaDurationMs: 20_000 };
  // Una entrega antigua, compuesta con 1 ms, medida contra el criterio profesional de hoy: es el
  // caso en el que el veredicto automático decía «SRT válido» con el archivo lleno de pares pegados.
  const antigua = composeSubtitles(local.words, { ...config, minGapMs: 1 });
  const revisada = { ...antigua, warnings: validateCues(antigua.cues, config) };
  assert.ok(
    revisada.warnings.some((warning) => warning.code === "short_gap"),
    "el material tiene que traer separaciones cortas para que la prueba mida algo"
  );
  const informe = buildBenchmarkReport({
    sourcePath: "fixture",
    audioTrackOrdinal: 0,
    startSeconds: 0,
    durationSeconds: 600,
    locale: "es-EC",
    subtitleConfig: config,
    entries: [{ result: local, composition: revisada }]
  });
  assert.equal(informe.gate.allSrtValid, false);
  // Y el retrato de configuración distingue dos ejecuciones que producen archivos distintos.
  assert.equal(informe.subtitleConfig.minGapMs, 80);
  const conUnMilisegundo = buildBenchmarkReport({
    sourcePath: "fixture",
    audioTrackOrdinal: 0,
    startSeconds: 0,
    durationSeconds: 600,
    locale: "es-EC",
    subtitleConfig: { ...config, minGapMs: 1 },
    entries: [{ result: local, composition: antigua }]
  });
  assert.equal(conUnMilisegundo.subtitleConfig.minGapMs, 1);
  assert.equal(conUnMilisegundo.gate.allSrtValid, true, "con 1 ms pedido, 1 ms de separación es válido");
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
