import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { NleBridge, offsetSrtTimestamps } from "../apps/desktop/src/nle-bridge.js";
import type { DesktopJobResult } from "../apps/desktop/src/contracts.js";

test("desplaza timestamps SRT sin modificar texto o duración", () => {
  const source = "1\r\n00:00:01,250 --> 00:00:03,750\r\nHora citada 00:00:01,250.\r\n";
  assert.equal(
    offsetSrtTimestamps(source, 61_000),
    "1\r\n00:01:02,250 --> 00:01:04,750\r\nHora citada 00:00:01,250.\r\n"
  );
});

test("expone un puente local autenticado, alinea al cabezal y conserva el progreso", async () => {
  const directory = await mkdtemp(join(tmpdir(), "sincro-nle-bridge-"));
  const discoveryPath = join(directory, "nle-bridge.json");
  const audioPath = join(directory, "timeline.wav");
  const srtPath = join(directory, "timeline.srt");
  await Promise.all([
    writeFile(audioPath, Buffer.alloc(64, 1)),
    writeFile(srtPath, "1\r\n00:00:00,000 --> 00:00:01,000\r\nHola.\r\n", "utf8")
  ]);
  const result: DesktopJobResult = {
    jobId: "desktop-job",
    provider: "local",
    artifactDirectory: directory,
    outputDirectory: directory,
    outputFormat: "srt",
    srtPath,
    textPath: null,
    normalizedPath: join(directory, "normalized.json"),
    translatedSrtPath: null,
    translatedTextPath: null,
    embeddedVideoPath: null,
    translationTarget: null,
    translationElapsedMs: 0,
    durationSeconds: 1,
    elapsedMs: 20,
    peakVramMiB: 100,
    wordCount: 1,
    cueCount: 1,
    warningCount: 0,
    wordsOutsideSpeech: 0,
    estimatedCostUsd: 0
  };
  const bridge = new NleBridge({
    discoveryPath,
    status: () => ({ azureReady: false, busy: false }),
    startJob: async (_request, onProgress) => {
      onProgress({ jobId: "desktop-job", stage: "transcribing", fraction: 0.5, detail: "Prueba", elapsedMs: 10 });
      return result;
    }
  });
  try {
    const discovery = await bridge.start();
    assert.match(await readFile(discoveryPath, "utf8"), /127\.0\.0\.1/);
    const unauthorized = await fetch(`${discovery.endpoint}/v1/status`);
    assert.equal(unauthorized.status, 401);
    const headers = { Authorization: `Bearer ${discovery.token}`, "Content-Type": "application/json" };
    const status = await fetch(`${discovery.endpoint}/v1/status`, { headers });
    assert.equal((await status.json() as { name: string }).name, "Sincro Studio");
    const started = await fetch(`${discovery.endpoint}/v1/jobs`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        host: "davinci-resolve",
        audioPath,
        timelineName: "Timeline 1",
        provider: "local",
        locale: "es-EC",
        placementOffsetMs: 5_000
      })
    });
    assert.equal(started.status, 202);
    const { id } = await started.json() as { id: string };
    type Snapshot = { state: string; result: { srtPath: string; placementOffsetMs: number } | null };
    let snapshot: Snapshot | null = null;
    for (let attempt = 0; attempt < 20; attempt += 1) {
      const response = await fetch(`${discovery.endpoint}/v1/jobs/${id}`, { headers });
      snapshot = await response.json() as Snapshot;
      if (snapshot?.state === "complete") break;
      await new Promise((resolvePromise) => setTimeout(resolvePromise, 10));
    }
    assert.equal(snapshot?.state, "complete");
    assert.equal(snapshot?.result?.placementOffsetMs, 5_000);
    assert.match(snapshot?.result?.srtPath ?? "", /\.aligned\.srt$/u);
    assert.match(await readFile(snapshot!.result!.srtPath, "utf8"), /00:00:05,000 --> 00:00:06,000/u);
    assert.match(await readFile(srtPath, "utf8"), /00:00:00,000 --> 00:00:01,000/u);
  } finally {
    bridge.disposeSync();
    await rm(directory, { recursive: true, force: true });
  }
});
