import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { EMPTY_AZURE_SETTINGS, toPublicAzureSettings, validateAzureSettingsInput } from "../apps/desktop/src/azure-config.js";
import { DesktopJobStore } from "../apps/desktop/src/job-store.js";
import { toDesktopInspection } from "../apps/desktop/src/local-job.js";
import { AudioRecordingStore } from "../apps/desktop/src/recording-store.js";
import { validateStartLocalJobRequest } from "../apps/desktop/src/validation.js";
import { isUiLanguage, LANGUAGE_FIELD_LABEL, stageLabel, UI_COPY, UI_LANGUAGE_OPTIONS } from "../apps/ui/src/i18n.js";
import { buildSubtitlePreview, channelPositionLabel, formatBytes, formatDuration, outputFormatForDeliverables, stageIndex, transcriptionModelLabel } from "../apps/ui/src/presentation.js";
import { createExportQueueItem, exportQueueCounts, replaceExportQueueItemRequest, runSequentialExportQueue } from "../apps/ui/src/queue.js";
import { THEME_UI_COPY } from "../apps/ui/src/theme-i18n.js";
import { MODELS_UI_COPY } from "../apps/ui/src/models-i18n.js";
import { friendlyErrorMessage } from "../apps/ui/src/errors.js";
import type { DesktopJobResult, DesktopMediaInspection, DesktopQueueItemRecord } from "../apps/desktop/src/contracts.js";
import type { MediaInspection } from "../packages/media-core/src/index.js";

const validRequest = {
  provider: "local" as const,
  sourcePath: "G:\\media\\programa.mp4",
  sourceUrl: null,
  trackOrdinal: 0,
  channelIndex: null,
  locale: "es-EC" as const,
  durationSeconds: 600,
  charactersPerLine: 42,
  maxLines: 2,
  outputFormat: "both" as const,
  translationTarget: null,
  exportSettings: {
    destination: "sincro-folder" as const,
    embedSubtitles: false
  }
};

test("elimina el envoltorio técnico de los errores IPC", () => {
  assert.equal(
    friendlyErrorMessage(new Error(
      "Error invoking remote method 'job:start': Error: No hay suficiente VRAM libre."
    )),
    "No hay suficiente VRAM libre."
  );
});

test("guarda la grabación por fragmentos y aísla cada ventana", async () => {
  const root = await mkdtemp(join(tmpdir(), "sincro-recording-"));
  try {
    const store = new AudioRecordingStore(root, 1_024, 256);
    const session = await store.start(7, "audio/webm;codecs=opus");
    assert.equal(session.mimeType, "audio/webm");
    await store.append(7, session.id, new Uint8Array([1, 2, 3]));
    await assert.rejects(() => store.append(8, session.id, new Uint8Array([9])), /no existe/);
    await store.append(7, session.id, new Uint8Array([4, 5]));
    const path = await store.finish(7, session.id);
    assert.deepEqual([...await readFile(path)], [1, 2, 3, 4, 5]);

    const canceled = await store.start(7, "audio/ogg");
    await store.append(7, canceled.id, new Uint8Array([6]));
    await store.cancel(7, canceled.id);
    assert.equal((await readdir(root)).some((filename) => filename.includes(canceled.id)), false);

    const empty = await store.start(7, "audio/webm");
    await assert.rejects(() => store.finish(7, empty.id), /vacía/);
    assert.equal((await readdir(root)).some((filename) => filename.includes(empty.id)), false);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("valida el contrato seguro del trabajo local", () => {
  assert.deepEqual(validateStartLocalJobRequest(validRequest), validRequest);
  assert.equal(validateStartLocalJobRequest({ ...validRequest, durationSeconds: 5_400 }).durationSeconds, 5_400);
  assert.equal(validateStartLocalJobRequest({ ...validRequest, startSeconds: 75.5 }).startSeconds, 75.5);
  assert.throws(() => validateStartLocalJobRequest({ ...validRequest, startSeconds: -1 }), /inicio/);
  assert.throws(() => validateStartLocalJobRequest({ ...validRequest, durationSeconds: 86_401 }), /24 horas/);
  assert.throws(() => validateStartLocalJobRequest({ ...validRequest, charactersPerLine: 0 }), /1 y 80/);
  assert.throws(() => validateStartLocalJobRequest({ ...validRequest, maxLines: 5 }), /1 y 4/);
  assert.equal(validateStartLocalJobRequest({ ...validRequest, charactersPerLine: 1 }).charactersPerLine, 1);
  assert.equal(validateStartLocalJobRequest({ ...validRequest, locale: "en-US" }).locale, "en-US");
  assert.throws(() => validateStartLocalJobRequest({ ...validRequest, locale: "ar-SA" }), /idioma/);
  assert.equal(validateStartLocalJobRequest({ ...validRequest, channelIndex: 1 }).channelIndex, 1);
  assert.throws(() => validateStartLocalJobRequest({ ...validRequest, channelIndex: -1 }), /canal/);
  assert.equal(validateStartLocalJobRequest({ ...validRequest, outputFormat: "text" }).outputFormat, "text");
  assert.throws(() => validateStartLocalJobRequest({ ...validRequest, outputFormat: "docx" }), /formato/);
  assert.equal(validateStartLocalJobRequest({ ...validRequest, translationTarget: "en" }).translationTarget, "en");
  assert.throws(() => validateStartLocalJobRequest({ ...validRequest, translationTarget: "xx" }), /traducción/);
  assert.equal(validateStartLocalJobRequest({ ...validRequest, translationProfile: "quality" }).translationProfile, "quality");
  assert.throws(() => validateStartLocalJobRequest({ ...validRequest, translationProfile: "maximum" }), /perfil de traducción/);
  assert.equal(validateStartLocalJobRequest({
    ...validRequest,
    exportSettings: { destination: "source-folder", embedSubtitles: true }
  }).exportSettings.embedSubtitles, true);
  assert.deepEqual(validateStartLocalJobRequest({
    ...validRequest,
    outputFormat: "srt",
    exportSettings: { destination: "source-folder", exportSrt: false, exportText: false, embedSubtitles: true }
  }).exportSettings, { destination: "source-folder", exportSrt: false, exportText: false, embedSubtitles: true });
  assert.throws(() => validateStartLocalJobRequest({
    ...validRequest,
    exportSettings: { destination: "source-folder", exportSrt: false, exportText: false, embedSubtitles: false }
  }), /entregable/);
  assert.throws(() => validateStartLocalJobRequest({ ...validRequest, exportSettings: undefined }), /exportación/);
  assert.equal(validateStartLocalJobRequest({ ...validRequest, sourceUrl: "https://example.com/video" }).sourceUrl, "https://example.com/video");
  assert.throws(() => validateStartLocalJobRequest({ ...validRequest, sourceUrl: "http://example.com/video" }), /enlace/);
});

test("deriva el artefacto interno para cualquier combinación de entregables", () => {
  assert.equal(outputFormatForDeliverables(true, false), "srt");
  assert.equal(outputFormatForDeliverables(false, true), "text");
  assert.equal(outputFormatForDeliverables(true, true), "both");
  assert.equal(outputFormatForDeliverables(false, false), "srt");
});

test("muestra los modelos técnicos que utiliza cada motor", () => {
  assert.equal(
    transcriptionModelLabel("local"),
    "(Silero VAD · CohereLabs/cohere-transcribe-03-2026 · Qwen/Qwen3-ForcedAligner-0.6B-hf)"
  );
  assert.equal(
    transcriptionModelLabel("azure"),
    "(Azure Speech base model · Batch Transcription API 2025-10-15)"
  );
});

test("la cola ejecuta un archivo a la vez, continúa tras errores y se puede detener", async () => {
  const inspection: DesktopMediaInspection = {
    path: "G:\\media\\programa.mp4",
    filename: "programa.mp4",
    sizeBytes: 1_500,
    durationMs: 600_000,
    formatName: "mp4",
    audioTracks: [{
      audioOrdinal: 0,
      codec: "aac",
      channels: 2,
      channelLayout: "stereo",
      sampleRate: 48_000,
      language: "es",
      title: "Diálogo",
      isDefault: true
    }],
    sourceType: "file",
    sourceUrl: null
  };
  const items = ["a", "b", "c"].map((id) =>
    createExportQueueItem(id, { ...inspection, filename: `${id}.mp4`, path: `G:\\media\\${id}.mp4` }, {
      ...validRequest,
      sourcePath: `G:\\media\\${id}.mp4`
    })
  );
  assert.deepEqual(exportQueueCounts(items), { pending: 3, running: 0, completed: 0, failed: 0 });

  let active = 0;
  let maximumActive = 0;
  const started: string[] = [];
  const completed: string[] = [];
  const failed: string[] = [];
  await runSequentialExportQueue(items, async (item) => {
    active += 1;
    maximumActive = Math.max(maximumActive, active);
    await Promise.resolve();
    active -= 1;
    if (item.id === "b") throw new Error("fallo esperado");
    return { jobId: item.id } as DesktopJobResult;
  }, {
    onStart: (item) => started.push(item.id),
    onSuccess: (item) => completed.push(item.id),
    onFailure: (item) => failed.push(item.id)
  });
  assert.equal(maximumActive, 1);
  assert.deepEqual(started, ["a", "b", "c"]);
  assert.deepEqual(completed, ["a", "c"]);
  assert.deepEqual(failed, ["b"]);

  let stop = false;
  const resumed: string[] = [];
  await runSequentialExportQueue(items, async (item) => {
    resumed.push(item.id);
    return { jobId: item.id } as DesktopJobResult;
  }, {
    shouldStop: () => stop,
    onSuccess: () => { stop = true; }
  });
  assert.deepEqual(resumed, ["a"]);
});

test("editar un archivo conserva su identidad y lo devuelve a pendiente", () => {
  const inspection: DesktopMediaInspection = {
    path: "G:\\media\\cola.mp4",
    filename: "cola.mp4",
    sizeBytes: 2_000,
    durationMs: 60_000,
    formatName: "mp4",
    audioTracks: [],
    sourceType: "file",
    sourceUrl: null
  };
  const item = {
    ...createExportQueueItem("queue-1", inspection, validRequest),
    status: "completed" as const,
    result: { jobId: "old-job" } as DesktopJobResult
  };
  const edited = replaceExportQueueItemRequest(item, {
    ...validRequest,
    locale: "en-US",
    exportSettings: { ...validRequest.exportSettings, exportSrt: false, exportText: true }
  });
  assert.equal(edited.id, item.id);
  assert.equal(edited.inspection, item.inspection);
  assert.equal(edited.request.locale, "en-US");
  assert.deepEqual(edited.request.exportSettings, {
    destination: "sincro-folder",
    embedSubtitles: false,
    exportSrt: false,
    exportText: true
  });
  assert.equal(edited.status, "pending");
  assert.equal(edited.result, null);
});

test("SQLite conserva la cola y recupera un trabajo interrumpido como pendiente", async () => {
  const root = await mkdtemp(join(tmpdir(), "sincro-queue-"));
  const databasePath = join(root, "queue.sqlite");
  const outputDirectory = join(root, "output");
  const artifactDirectory = join(root, "artifacts", "job-complete");
  const inspectionFor = (id: string): DesktopMediaInspection => ({
    path: join(root, `${id}.mp4`),
    filename: `${id}.mp4`,
    sizeBytes: 2_048,
    durationMs: 600_000,
    formatName: "mp4",
    audioTracks: [{
      audioOrdinal: 0,
      codec: "aac",
      channels: 2,
      channelLayout: "stereo",
      sampleRate: 48_000,
      language: "es",
      title: "Dialogo",
      isDefault: true
    }],
    sourceType: "file",
    sourceUrl: null
  });
  const completedResult: DesktopJobResult = {
    jobId: "job-complete",
    provider: "local",
    artifactDirectory,
    outputDirectory,
    outputFormat: "both",
    srtPath: join(outputDirectory, "complete.srt"),
    textPath: join(outputDirectory, "complete.txt"),
    normalizedPath: join(artifactDirectory, "normalized.json"),
    translatedSrtPath: null,
    translatedTextPath: null,
    embeddedVideoPath: null,
    translationTarget: null,
    translationElapsedMs: 0,
    durationSeconds: 600,
    elapsedMs: 12_345,
    peakVramMiB: 1_814,
    wordCount: 1_200,
    cueCount: 180,
    warningCount: 2,
    wordsOutsideSpeech: 0,
    estimatedCostUsd: 0
  };
  const completeInspection = inspectionFor("complete");
  const interruptedInspection = inspectionFor("interrupted");
  const records: DesktopQueueItemRecord[] = [{
    id: "complete",
    inspection: completeInspection,
    request: { ...validRequest, sourcePath: completeInspection.path },
    status: "completed",
    result: completedResult,
    error: ""
  }, {
    id: "interrupted",
    inspection: interruptedInspection,
    request: { ...validRequest, sourcePath: interruptedInspection.path, locale: "en-US" },
    status: "running",
    result: null,
    error: "mensaje transitorio"
  }];

  try {
    const storeOptions = {
      artifactRoot: join(root, "artifacts"),
      fallbackOutputRoot: outputDirectory
    };
    const firstRun = new DesktopJobStore(databasePath, storeOptions);
    firstRun.saveQueue(records);
    firstRun.close();

    const secondRun = new DesktopJobStore(databasePath, storeOptions);
    const restored = secondRun.loadQueue();
    assert.deepEqual(restored.map((item) => item.id), ["complete", "interrupted"]);
    assert.equal(restored[0]?.status, "completed");
    assert.equal(restored[0]?.result?.elapsedMs, 12_345);
    assert.equal(restored[1]?.status, "pending");
    assert.equal(restored[1]?.error, "");
    assert.equal(restored[1]?.request.locale, "en-US");
    secondRun.saveQueue([restored[1]!]);
    secondRun.close();

    const thirdRun = new DesktopJobStore(databasePath, storeOptions);
    assert.deepEqual(thirdRun.loadQueue().map((item) => item.id), ["interrupted"]);
    assert.throws(() => thirdRun.saveQueue([restored[0]!, restored[0]!]), /repetidos/);
    thirdRun.close();
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("reduce ffprobe al contrato serializable de la interfaz", () => {
  const inspection: MediaInspection = {
    path: "G:\\media\\programa.mp4",
    filename: "programa.mp4",
    sizeBytes: 1_500,
    formatName: "mp4",
    durationMs: 600_000,
    audioTracks: [{
      audioOrdinal: 0,
      streamIndex: 2,
      codec: "aac",
      codecLongName: "AAC",
      channels: 2,
      channelLayout: "stereo",
      sampleRate: 48_000,
      bitrate: 320_000,
      durationMs: 600_000,
      language: "es",
      title: "Programa",
      isDefault: true
    }]
  };
  const desktop = toDesktopInspection(inspection);
  assert.equal(desktop.audioTracks[0]?.audioOrdinal, 0);
  assert.equal(desktop.audioTracks[0]?.isDefault, true);
  assert.equal(desktop.sourceType, "file");
  assert.equal(desktop.sourceUrl, null);
  assert.equal("streamIndex" in desktop.audioTracks[0]!, false);
});

test("presenta duración, tamaño y etapas de forma determinista", () => {
  assert.equal(formatDuration(785_076), "13:05");
  assert.equal(formatDuration(3_661_000), "1:01:01");
  assert.equal(formatBytes(1_589_425_131), "1.48 GB");
  assert.ok(stageIndex("aligning") > stageIndex("vad"));
  assert.equal(channelPositionLabel(0, 2, "stereo"), "L");
  assert.equal(channelPositionLabel(1, 2, "stereo"), "R");
  assert.equal(channelPositionLabel(4, 6, "5.1(side)"), "SL");
});

test("la vista previa usa el compositor real para caracteres y líneas", () => {
  const sample = "Transformación sostenible del cacao ecuatoriano para mercados internacionales.";
  const narrow = buildSubtitlePreview(sample, 1, 1);
  const regular = buildSubtitlePreview(sample, 42, 2);
  const fourLines = buildSubtitlePreview(sample, 20, 4);

  assert.equal(narrow.lines.length, 1);
  assert.equal(narrow.lines[0], "Transformación");
  assert.ok((narrow.lines[0]?.length ?? 0) > 1, "una palabra indivisible debe conservarse completa");
  assert.ok(narrow.cueCount > regular.cueCount);
  assert.ok(fourLines.lines.length <= 4);
  assert.notDeepEqual(regular.lines, fourLines.lines);
});

test("localiza la interfaz y conserva la etiqueta nativa junto a Language", () => {
  assert.equal(LANGUAGE_FIELD_LABEL.en, "Language");
  assert.equal(LANGUAGE_FIELD_LABEL.es, "Lenguaje / Language");
  assert.equal(LANGUAGE_FIELD_LABEL.de, "Sprache / Language");
  assert.equal(UI_COPY.de.settings, "Einstellungen");
  assert.equal(UI_COPY.ja.audioLanguage, "音声言語");
  assert.equal(stageLabel("zh", "transcribing"), "转录");
  assert.equal(UI_LANGUAGE_OPTIONS.length, 9);
  assert.equal(isUiLanguage("ko"), true);
  assert.equal(isUiLanguage("xx"), false);
  assert.equal(THEME_UI_COPY.es.dark, "Oscuro");
  assert.equal(THEME_UI_COPY.en.light, "Light");
});

test("valida Azure sin devolver secretos a la interfaz", () => {
  const stored = validateAzureSettingsInput({
    authMode: "api-key",
    region: "EastUS",
    endpoint: "",
    tenantId: "organizations",
    clientId: "",
    key: "secret-key",
    containerSasUrl: "https://storage.test/audio?sv=1&sig=secret",
    ratePerHourUsd: 1.25
  }, EMPTY_AZURE_SETTINGS);
  assert.equal(stored.region, "eastus");
  assert.equal(stored.key, "secret-key");
  const publicSettings = toPublicAzureSettings(stored, { connected: true });
  assert.equal(publicSettings.connected, true);
  assert.equal(publicSettings.keyStored, true);
  assert.equal("key" in publicSettings, false);
  assert.equal("containerSasUrl" in publicSettings, false);

  const preserved = validateAzureSettingsInput({
    authMode: "api-key",
    region: "eastus",
    endpoint: "",
    tenantId: "organizations",
    clientId: "",
    key: "",
    containerSasUrl: "",
    ratePerHourUsd: 1.25
  }, stored);
  assert.equal(preserved.key, stored.key);
  assert.equal(preserved.containerSasUrl, stored.containerSasUrl);
  assert.throws(() => validateAzureSettingsInput({ ...preserved, authMode: "entra", endpoint: "", clientId: "" }, stored), /endpoint personalizado/);
});

test("el gestor de modelos está traducido en los nueve idiomas de interfaz", () => {
  const reference = Object.keys(MODELS_UI_COPY.es).sort();
  assert.equal(UI_LANGUAGE_OPTIONS.length, 9);
  for (const option of UI_LANGUAGE_OPTIONS) {
    const copy = MODELS_UI_COPY[option.value];
    assert.ok(copy, `falta el idioma ${option.value}`);
    assert.deepEqual(Object.keys(copy).sort(), reference, `claves distintas en ${option.value}`);
    for (const [key, value] of Object.entries(copy)) {
      assert.ok(value.trim().length > 0, `${option.value}.${key} vacío`);
    }
  }
  // Un texto sin traducir es peor que uno ausente: parece correcto y no lo es.
  assert.notEqual(MODELS_UI_COPY.ja.download, MODELS_UI_COPY.en.download);
  assert.notEqual(MODELS_UI_COPY.es.remove, MODELS_UI_COPY.en.remove);
});
