import assert from "node:assert/strict";
import { mkdtemp, readFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import test from "node:test";
import {
  mergeTranscriptionBlocks,
  planTranscriptionBlocks,
  readCompletedBlock,
  writeCompletedBlock
} from "../packages/job-core/src/index.js";
import type { TranscriptionResult } from "../packages/provider-contracts/src/index.js";

function result(text: string, startMs: number, endMs: number, cost = 0): TranscriptionResult {
  return {
    provider: "local",
    language: "es-EC",
    text,
    words: [{ text, startMs, endMs }],
    segments: [{ text, startMs, endMs, words: [{ text, startMs, endMs }] }],
    speechIntervals: [{ startMs, endMs }],
    metrics: {
      elapsedMs: 1_000,
      peakVramMiB: 1_800,
      estimatedCostUsd: cost,
      stages: [{ stage: "cohere", elapsedMs: 1_000, peakVramMiB: 1_800 }]
    },
    metadata: { fixture: true }
  };
}

test("divide noventa minutos en nueve bloques seguros y conserva el último resto", () => {
  const blocks = planTranscriptionBlocks(90 * 60 * 1_000);
  assert.equal(blocks.length, 9);
  assert.equal(blocks[0]?.startMs, 0);
  assert.equal(blocks[8]?.startMs, 80 * 60 * 1_000);
  assert.equal(blocks[8]?.durationMs, 10 * 60 * 1_000);

  const withRemainder = planTranscriptionBlocks(60 * 60 * 1_000 + 12_345);
  assert.equal(withRemainder.length, 7);
  assert.equal(withRemainder.at(-1)?.durationMs, 12_345);
});

test("consolida bloques con offsets absolutos, métricas y VAD", () => {
  const blocks = planTranscriptionBlocks(1_200_000);
  const merged = mergeTranscriptionBlocks([
    { block: blocks[0]!, result: result("Primero.", 100, 500) },
    { block: blocks[1]!, result: { ...result("Segundo.", 200, 700), metrics: { ...result("", 0, 1).metrics, peakVramMiB: 2_400 } } }
  ]);

  assert.equal(merged.text, "Primero. Segundo.");
  assert.deepEqual(merged.words.map((word) => word.startMs), [100, 600_200]);
  assert.equal(merged.segments[1]?.endMs, 600_700);
  assert.equal(merged.speechIntervals?.[1]?.startMs, 600_200);
  assert.equal(merged.metrics.elapsedMs, 2_000);
  assert.equal(merged.metrics.peakVramMiB, 2_400);
  assert.match(merged.metrics.stages[1]?.stage ?? "", /^block_0002:/);
});

test("guarda y recupera únicamente checkpoints compatibles", async () => {
  const directory = await mkdtemp(join(tmpdir(), "sincro-job-core-"));
  const checkpointPath = join(directory, "block.complete.json");
  const block = planTranscriptionBlocks(600_000)[0]!;
  const transcription = result("Persistido.", 0, 500);

  await writeCompletedBlock(checkpointPath, block, transcription);
  assert.equal((await readCompletedBlock(checkpointPath, block, "local", "es-EC", null))?.text, "Persistido.");
  assert.equal(await readCompletedBlock(checkpointPath, { ...block, startMs: 1 }, "local", "es-EC", null), null);
  assert.equal(await readCompletedBlock(checkpointPath, block, "azure", "es-EC", null), null);
  assert.match(await readFile(checkpointPath, "utf8"), /"schemaVersion": 1/);
});
