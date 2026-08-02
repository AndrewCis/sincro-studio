import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  HY_MT2_FAST_MODEL,
  HY_MT2_QUALITY_MODEL,
  LocalTranslationProvider,
  M2M100_COMPATIBILITY_MODEL,
  resolveLocalTranslationRuntime
} from "../packages/providers/src/translation.js";

test("selecciona Hy-MT2 según perfil, VRAM e idiomas compatibles", () => {
  assert.equal(
    resolveLocalTranslationRuntime("auto", "es", "en", { totalMiB: 8_192, freeMiB: 7_000 }).model,
    HY_MT2_QUALITY_MODEL
  );
  assert.equal(
    resolveLocalTranslationRuntime("auto", "es", "en", { totalMiB: 6_000, freeMiB: 5_000 }).model,
    HY_MT2_FAST_MODEL
  );
  assert.equal(
    resolveLocalTranslationRuntime("quality", "es", "en", null).quantization,
    "int4"
  );
  assert.equal(
    resolveLocalTranslationRuntime("auto", "af", "en", { totalMiB: 24_000, freeMiB: 20_000 }).model,
    M2M100_COMPATIBILITY_MODEL
  );
  assert.equal(
    resolveLocalTranslationRuntime("compatibility", "es", "en", { totalMiB: 24_000, freeMiB: 20_000 }).model,
    M2M100_COMPATIBILITY_MODEL
  );
});

test("consume el protocolo JSONL del traductor y conserva orden y métricas", async () => {
  const directory = await mkdtemp(join(tmpdir(), "sincro-translation-test-"));
  const worker = join(directory, "fake-translator.mjs");
  await writeFile(worker, `
    process.stdin.setEncoding("utf8");
    let input = "";
    process.stdin.on("data", chunk => input += chunk);
    process.stdin.on("end", () => {
      const request = JSON.parse(input.trim());
      process.stdout.write(JSON.stringify({type:"progress",stage:"translating",fraction:0.5,detail:"1/2"}) + "\\n");
      process.stdout.write(JSON.stringify({type:"result",result:{
        translations:request.texts.map(text => "EN:" + text),elapsedMs:5,peakVramMiB:512,
        model:request.model,backend:request.backend,profile:request.profile,fallbackReason:null,resumedItems:1
      }}) + "\\n");
    });
  `, "utf8");
  try {
    const events: string[] = [];
    const provider = new LocalTranslationProvider({
      pythonPath: process.execPath,
      workerPath: worker,
      gpuMemory: { totalMiB: 8_192, freeMiB: 7_000 }
    });
    const result = await provider.translate({
      texts: ["uno", "dos"],
      sourceLanguage: "es",
      targetLanguage: "en",
      artifactDirectory: directory,
      onProgress: (event) => events.push(event.stage)
    });
    assert.deepEqual(result.translations, ["EN:uno", "EN:dos"]);
    assert.equal(result.resumedItems, 1);
    assert.equal(result.model, HY_MT2_QUALITY_MODEL);
    assert.equal(result.backend, "hy-mt2");
    assert.equal(result.profile, "auto");
    assert.ok((result.peakVramMiB ?? 0) >= 512);
    assert.deepEqual(events, ["translating"]);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("el perfil automático reintenta con Hy-MT2 1.8B si el 7B no puede cuantizarse", async () => {
  const directory = await mkdtemp(join(tmpdir(), "sincro-translation-fallback-"));
  const worker = join(directory, "fake-translator.mjs");
  await writeFile(worker, `
    process.stdin.setEncoding("utf8");
    let input = "";
    process.stdin.on("data", chunk => input += chunk);
    process.stdin.on("end", () => {
      const request = JSON.parse(input.trim());
      if (request.model.includes("7B")) {
        process.stdout.write(JSON.stringify({
          type:"error",code:"quantization_unavailable",error:"quantizer unavailable"
        }) + "\\n");
        process.exitCode = 1;
        return;
      }
      process.stdout.write(JSON.stringify({type:"result",result:{
        translations:request.texts.map(text => "FAST:" + text),elapsedMs:4,peakVramMiB:2048,
        model:request.model,backend:request.backend,profile:request.profile,fallbackReason:null,resumedItems:0
      }}) + "\\n");
    });
  `, "utf8");
  try {
    const details: string[] = [];
    const provider = new LocalTranslationProvider({
      pythonPath: process.execPath,
      workerPath: worker,
      gpuMemory: { totalMiB: 8_192, freeMiB: 7_000 }
    });
    const result = await provider.translate({
      texts: ["hola"],
      sourceLanguage: "es",
      targetLanguage: "en",
      profile: "auto",
      artifactDirectory: directory,
      onProgress: (event) => details.push(event.detail ?? "")
    });
    assert.equal(result.model, HY_MT2_FAST_MODEL);
    assert.deepEqual(result.translations, ["FAST:hola"]);
    assert.match(result.fallbackReason ?? "", /7B/);
    assert.ok(details.some((detail) => detail.includes("1.8B")));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
