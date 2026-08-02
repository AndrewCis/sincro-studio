import assert from "node:assert/strict";
import test from "node:test";
import {
  restoreSegmentPunctuation,
  transcriptToPlainText,
  type TranscriptionResult,
  type WordTiming
} from "../packages/provider-contracts/src/index.js";

function timedWords(text: string): WordTiming[] {
  return text.split(" ").map((token, index) => ({
    text: token.replace(/[^\p{L}\p{N}]+/gu, ""),
    startMs: index * 500,
    endMs: index * 500 + 400
  }));
}

test("recupera puntos, comas e interrogación del texto alineado", () => {
  const text = "Un problema. ¿Cómo procesamos 4.200 toneladas? Así, correctamente.";
  const words = timedWords(text);
  const input: TranscriptionResult = {
    provider: "local",
    language: "es-EC",
    text,
    words,
    segments: [{ text, startMs: 0, endMs: 5_000, words }],
    metrics: { elapsedMs: 1, peakVramMiB: 1, estimatedCostUsd: 0, stages: [] },
    metadata: {}
  };

  const restored = restoreSegmentPunctuation(input);

  assert.equal(restored.words.map((word) => word.text).join(" "), text);
  assert.equal(restored.words[0]?.startMs, 0);
  assert.equal(restored.words.at(-1)?.endMs, words.at(-1)?.endMs);
  assert.equal(restored.metadata.punctuationRestoredSegments, 1);
});

test("exporta texto puntuado sin codigos de tiempo", () => {
  const words = timedWords("Primera frase. Segunda frase, bien.");
  const input: TranscriptionResult = {
    provider: "local",
    language: "es-EC",
    text: "Primera frase. Segunda frase, bien.",
    words,
    segments: [
      { text: "Primera frase.", startMs: 0, endMs: 1_000, words: words.slice(0, 2) },
      { text: "Segunda frase, bien.", startMs: 1_100, endMs: 2_500, words: words.slice(2) }
    ],
    metrics: { elapsedMs: 1, peakVramMiB: 1, estimatedCostUsd: 0, stages: [] },
    metadata: {}
  };

  const text = transcriptToPlainText(input);
  assert.equal(text, "Primera frase. Segunda frase, bien.\n");
  assert.doesNotMatch(text, /-->|00:/);
});

test("no fuerza puntuación cuando los tokens léxicos no corresponden", () => {
  const words = timedWords("texto diferente");
  const input: TranscriptionResult = {
    provider: "local",
    language: "es-EC",
    text: "Texto original.",
    words,
    segments: [{ text: "Texto original.", startMs: 0, endMs: 1_000, words }],
    metrics: { elapsedMs: 1, peakVramMiB: 1, estimatedCostUsd: 0, stages: [] },
    metadata: {}
  };

  const restored = restoreSegmentPunctuation(input);

  assert.deepEqual(restored.words, words);
  assert.equal(restored.metadata.punctuationRestoredSegments, 0);
});
