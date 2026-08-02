import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { AZURE_SPEECH_API_VERSION, AzureBatchProvider, normalizeAzureResult, testAzureSpeechConnection } from "../packages/providers/src/azure.js";

const rawAzure = {
  source: "https://storage.test/container/audio.wav?sig=secret&sp=r",
  durationMilliseconds: 2_580,
  combinedRecognizedPhrases: [{ display: "Hola mundo." }],
  recognizedPhrases: [{
    recognitionStatus: "Success",
    offsetInTicks: 7_600_000,
    durationInTicks: 13_200_000,
    nBest: [{
      confidence: 0.9,
      display: "Hola mundo.",
      displayWords: [
        { displayText: "Hola", offsetInTicks: 7_600_000, durationInTicks: 7_600_000 },
        { displayText: "mundo.", offsetInTicks: 15_200_000, durationInTicks: 5_600_000 }
      ]
    }]
  }]
};

test("normaliza ticks, palabras y confianza al contrato común", () => {
  const result = normalizeAzureResult(rawAzure, "es-EC", 1234, 0.25);
  assert.equal(result.words[0]?.startMs, 760);
  assert.equal(result.words[1]?.endMs, 2080);
  assert.equal(result.words[0]?.confidence, 0.9);
  assert.equal(result.metrics.estimatedCostUsd, 0.25);
});

test("ejecuta Batch, sanea SAS y elimina el trabajo remoto", async () => {
  const directory = await mkdtemp(join(tmpdir(), "sincro-azure-test-"));
  const calls: Array<{ url: string; method: string }> = [];
  const fakeFetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    calls.push({ url, method });
    if (url.includes("transcriptions:submit")) {
      return Response.json({ self: "https://speech.test/speechtotext/transcriptions/1?api-version=x", status: "Succeeded", links: { files: "https://speech.test/speechtotext/transcriptions/1/files" } });
    }
    if (url.endsWith("/files")) {
      return Response.json({ values: [{ kind: "Transcription", links: { contentUrl: "https://speech.test/result?sig=result-secret" } }] });
    }
    if (url.startsWith("https://speech.test/result")) return Response.json(rawAzure);
    if (method === "DELETE") return new Response(null, { status: 204 });
    return new Response("unexpected", { status: 500 });
  }) as typeof fetch;
  try {
    const audioPath = join(directory, "audio.wav");
    await writeFile(audioPath, new Uint8Array([82, 73, 70, 70]));
    const provider = new AzureBatchProvider({
      key: "test-key",
      endpoint: "https://speech.test",
      contentUrl: "https://storage.test/audio.wav?sig=input-secret",
      ratePerHourUsd: 1,
      fetchImpl: fakeFetch
    });
    const result = await provider.transcribe({
      audioPath,
      durationMs: 600_000,
      locale: "es-EC",
      artifactDirectory: directory
    });
    assert.equal(result.words.length, 2);
    assert.ok(calls.some((call) => call.method === "DELETE" && call.url.includes("/transcriptions/1")));
    const sanitized = await readFile(join(directory, "azure-raw.sanitized.json"), "utf8");
    assert.equal(sanitized.includes("secret"), false);
    assert.match(sanitized, /https:\/\/storage\.test\/container\/audio\.wav/);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("reanuda Azure Batch sin volver a subir ni crear otro trabajo", async () => {
  const directory = await mkdtemp(join(tmpdir(), "sincro-azure-resume-"));
  const audioPath = join(directory, "audio.wav");
  const calls: Array<{ url: string; method: string; phase: number }> = [];
  let phase = 1;
  const fakeFetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    calls.push({ url, method, phase });
    if (method === "PUT") return new Response(null, { status: 201 });
    if (url.includes("transcriptions:submit")) {
      return Response.json({
        self: "https://speech.test/speechtotext/transcriptions/resume-me?api-version=x",
        status: "Running"
      });
    }
    if (url.endsWith("/files")) {
      return Response.json({ values: [{ kind: "Transcription", links: { contentUrl: "https://speech.test/result?sig=result-secret" } }] });
    }
    if (url.startsWith("https://speech.test/result")) return Response.json(rawAzure);
    if (method === "DELETE") return new Response(null, { status: 204 });
    if (url.includes("/speechtotext/transcriptions/resume-me")) {
      return phase === 1
        ? new Response("fallo transitorio", { status: 503 })
        : Response.json({
          self: "https://speech.test/speechtotext/transcriptions/resume-me?api-version=x",
          status: "Succeeded",
          links: { files: "https://speech.test/speechtotext/transcriptions/resume-me/files" }
        });
    }
    return new Response("unexpected", { status: 500 });
  }) as typeof fetch;

  try {
    await writeFile(audioPath, new Uint8Array([82, 73, 70, 70, 1, 2, 3, 4]));
    const options = {
      key: "test-key",
      endpoint: "https://speech.test",
      containerSasUrl: "https://storage.test/container?sv=1&sig=container-secret",
      ratePerHourUsd: 1,
      pollInitialMs: 0,
      fetchImpl: fakeFetch
    };
    await assert.rejects(
      () => new AzureBatchProvider(options).transcribe({
        audioPath,
        durationMs: 600_000,
        locale: "es-EC",
        artifactDirectory: directory
      }),
      /503/
    );
    const checkpointPath = join(directory, "azure-checkpoint.json");
    const checkpoint = await readFile(checkpointPath, "utf8");
    assert.equal(checkpoint.includes("container-secret"), false);
    assert.equal(checkpoint.includes("?"), false);
    assert.match(checkpoint, /resume-me/);
    assert.equal(calls.filter((call) => call.method === "PUT").length, 1);
    assert.equal(calls.filter((call) => call.url.includes("transcriptions:submit")).length, 1);
    assert.equal(calls.some((call) => call.method === "DELETE"), false);

    phase = 2;
    const result = await new AzureBatchProvider(options).transcribe({
      audioPath,
      durationMs: 600_000,
      locale: "es-EC",
      artifactDirectory: directory
    });
    assert.equal(result.words.length, 2);
    assert.equal(calls.filter((call) => call.method === "PUT").length, 1);
    assert.equal(calls.filter((call) => call.url.includes("transcriptions:submit")).length, 1);
    assert.ok(calls.some((call) => call.phase === 2 && call.method === "DELETE" && call.url.includes("/transcriptions/resume-me")));
    assert.ok(calls.some((call) => call.phase === 2 && call.method === "DELETE" && call.url.startsWith("https://storage.test/container/sincro-")));
    await assert.rejects(() => readFile(checkpointPath, "utf8"), /ENOENT/);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("prueba conexión Azure con token Entra y la API estable actual", async () => {
  let requestedUrl = "";
  let authorization = "";
  const fakeFetch = (async (input: string | URL | Request, init?: RequestInit) => {
    requestedUrl = String(input);
    authorization = new Headers(init?.headers).get("Authorization") ?? "";
    return Response.json({ values: [] });
  }) as typeof fetch;
  await testAzureSpeechConnection({
    endpoint: "https://speech-resource.cognitiveservices.azure.com",
    authorizationHeader: async () => "Bearer test-token",
    fetchImpl: fakeFetch
  });
  assert.match(requestedUrl, new RegExp(`api-version=${AZURE_SPEECH_API_VERSION}`));
  assert.equal(authorization, "Bearer test-token");
});
