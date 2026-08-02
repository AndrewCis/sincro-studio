import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  LocalAsrProvider,
  localWorkerExitMessage,
  parseNvidiaGpuMemory
} from "../packages/providers/src/local.js";

test("interpreta la memoria disponible reportada por NVIDIA", () => {
  assert.deepEqual(
    parseNvidiaGpuMemory("NVIDIA GeForce RTX 3070, 8192, 4290, 3728\r\n"),
    {
      name: "NVIDIA GeForce RTX 3070",
      totalMiB: 8192,
      usedMiB: 4290,
      freeMiB: 3728
    }
  );
  assert.equal(parseNvidiaGpuMemory("salida no compatible"), null);
});

test("traduce el acceso inválido nativo a una acción comprensible", () => {
  const message = localWorkerExitMessage(3221225477);
  assert.match(message, /0xC0000005/u);
  assert.match(message, /DaVinci Resolve/u);
  assert.match(message, /permanece en la cola/u);
});

test("consume el protocolo JSONL del worker y conserva métricas", async () => {
  const directory = await mkdtemp(join(tmpdir(), "sincro-local-test-"));
  const worker = join(directory, "fake-worker.mjs");
  await writeFile(worker, `
    process.stdin.setEncoding("utf8");
    let input = "";
    process.stdin.on("data", chunk => input += chunk);
    process.stdin.on("end", () => {
      const request = JSON.parse(input.trim());
      process.stdout.write(JSON.stringify({type:"progress",stage:"vad",fraction:1}) + "\\n");
      process.stdout.write(JSON.stringify({type:"result",result:{
        provider:"local",language:request.locale,text:"hola",words:[{text:"hola",startMs:0,endMs:500}],segments:[],speechIntervals:[{startMs:0,endMs:600}],
        metrics:{elapsedMs:1,peakVramMiB:1234,estimatedCostUsd:0,stages:[{stage:"fake",elapsedMs:1,peakVramMiB:1234}]},metadata:{fake:true}
      }}) + "\\n");
    });
  `, "utf8");
  try {
    const events: string[] = [];
    const provider = new LocalAsrProvider({ pythonPath: process.execPath, workerPath: worker });
    const result = await provider.transcribe({
      audioPath: join(directory, "unused.wav"),
      durationMs: 1_000,
      locale: "es-EC",
      artifactDirectory: directory,
      onProgress: (event) => events.push(event.stage)
    });
    assert.equal(result.text, "hola");
    assert.equal(result.metrics.estimatedCostUsd, 0);
    assert.ok((result.metrics.peakVramMiB ?? 0) >= 1234);
    assert.deepEqual(events, ["vad"]);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
