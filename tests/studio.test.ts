import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  createWaveformDataUrl,
  readStudioSource,
  recomposeStudioSource,
  saveEditedStudioOutputs,
  saveEditedStudioSrt
} from "../apps/desktop/src/studio.js";
import {
  createPreviewMediaResponse,
  parsePreviewByteRange,
  previewContentType
} from "../apps/desktop/src/media-preview.js";
import {
  absoluteStudioMediaSeconds,
  clampStudioTime,
  editStudioCueTiming,
  shouldPauseCuePlayback,
  studioScrollForZoomAnchor,
  studioTimeFromPointer
} from "../apps/ui/src/studio-timeline.js";
import { studioCueWarningDetails } from "../apps/ui/src/studio-warnings.js";
import { runCommand } from "../packages/media-core/src/index.js";
import { resolveFixtureFfmpeg } from "./fixture-ffmpeg.js";

const words = [
  { text: "La", startMs: 100, endMs: 300 },
  { text: "industria", startMs: 320, endMs: 800 },
  { text: "del", startMs: 820, endMs: 1_000 },
  { text: "cacao.", startMs: 1_020, endMs: 1_500 },
  { text: "Crece", startMs: 2_300, endMs: 2_700 },
  { text: "localmente.", startMs: 2_720, endMs: 3_400 }
];

test("calcula scrubbing y tiempos absolutos sin regresar al inicio", () => {
  assert.equal(studioTimeFromPointer(450, 100, 700, 86_545), 43_272.5);
  assert.equal(studioTimeFromPointer(-50, 100, 700, 86_545), 0);
  assert.equal(studioTimeFromPointer(900, 100, 700, 86_545), 86_545);
  assert.equal(clampStudioTime(10_640, 86_545), 10_640);
  assert.equal(absoluteStudioMediaSeconds(10_640, 5_000, 86_545), 15.64);
});

test("el monitor fuerza contain y evita que el video desborde su marco", async () => {
  const css = await readFile(join(process.cwd(), "apps", "ui", "src", "styles.css"), "utf8");
  const rule = /\.studio-player video\s*\{(?<body>[^}]+)\}/u.exec(css)?.groups?.body ?? "";
  assert.match(rule, /position:\s*absolute/u);
  assert.match(rule, /inset:\s*0/u);
  assert.match(rule, /min-height:\s*0/u);
  assert.match(rule, /object-fit:\s*contain/u);
  assert.match(rule, /object-position:\s*center/u);
});

test("el reproductor usa controles propios y no vuelve a mostrar la interfaz HTML nativa", async () => {
  const source = await readFile(join(process.cwd(), "apps", "ui", "src", "Studio.tsx"), "utf8");
  assert.doesNotMatch(source, /<video[\s\S]{0,240}\bcontrols\b/u);
  assert.match(source, /className="studio-player-controls"/u);
  assert.match(source, /className="studio-progress-track"/u);
  assert.match(source, /className=\{`studio-snap-button/u);
  assert.match(source, /<Icon name="magnet"\/>/u);
  assert.doesNotMatch(source, /studio-snap-toggle/u);
});

test("el zoom conserva bajo el mouse el mismo instante de la timeline", () => {
  const oldWidth = 1_000;
  const scrollLeft = 200;
  const pointerOffset = 100;
  const anchorRatio = (scrollLeft + pointerOffset) / oldWidth;
  assert.equal(studioScrollForZoomAnchor(anchorRatio, pointerOffset, 2_000, 500), 500);
  assert.equal(studioScrollForZoomAnchor(0, 250, 2_000, 500), 0);
  assert.equal(studioScrollForZoomAnchor(1, 250, 2_000, 500), 1_500);
});

test("mueve y redimensiona subtítulos con límites e imán sin solaparlos", () => {
  const cues = [
    { startMs: 0, endMs: 1_000 },
    { startMs: 1_500, endMs: 2_500 },
    { startMs: 3_000, endMs: 4_000 }
  ];
  assert.deepEqual(editStudioCueTiming(cues, 1, "move", -480, 5_000, true, 30), {
    startMs: 1_001,
    endMs: 2_001
  });
  assert.deepEqual(editStudioCueTiming(cues, 1, "end", 480, 5_000, true, 30), {
    startMs: 1_500,
    endMs: 2_999
  });
  assert.deepEqual(editStudioCueTiming(cues, 1, "start", -2_000, 5_000, false, 30), {
    startMs: 1_001,
    endMs: 2_500
  });
});

test("el botón del cue pausa si ya está reproduciendo ese subtítulo", () => {
  assert.equal(shouldPauseCuePlayback(false, 3, 3), true);
  assert.equal(shouldPauseCuePlayback(true, 3, 3), false);
  assert.equal(shouldPauseCuePlayback(false, 2, 3), false);
});

test("explica cada advertencia con medida, límite y recomendación", () => {
  const cues = [{
    id: 1,
    startMs: 0,
    endMs: 1_000,
    text: "Este texto es deliberadamente demasiado largo para leerse en un segundo.",
    lines: ["Este texto es deliberadamente demasiado largo para leerse en un segundo."],
    warningCodes: ["reading_speed", "line_too_long"],
    manuallyEdited: false
  }];
  const details = studioCueWarningDetails(cues, 0, 42, 2_000, "es");
  assert.deepEqual(details.map((detail) => detail.code), ["line_too_long", "reading_speed"]);
  assert.match(details[0]!.measurement, /límite: 42/u);
  assert.match(details[1]!.measurement, /límite: 17 cps/u);
  assert.equal(details[1]!.severity, "advisory");
  assert.match(details[1]!.recommendation, /No es un error/u);
});

test("sirve rangos de bytes para que Chromium pueda buscar dentro del video", async () => {
  const root = await mkdtemp(join(tmpdir(), "sincro-studio-range-"));
  const mediaPath = join(root, "preview.mp4");
  try {
    await writeFile(mediaPath, Buffer.alloc(4_096, 7));
    assert.deepEqual(parsePreviewByteRange("bytes=1000-1999", 4_096), { start: 1_000, end: 1_999 });
    assert.deepEqual(parsePreviewByteRange("bytes=4000-", 4_096), { start: 4_000, end: 4_095 });
    assert.deepEqual(parsePreviewByteRange("bytes=-256", 4_096), { start: 3_840, end: 4_095 });
    assert.equal(parsePreviewByteRange("bytes=5000-", 4_096), null);
    assert.equal(previewContentType(mediaPath), "video/mp4");

    const response = await createPreviewMediaResponse(mediaPath, "GET", "bytes=1000-1999");
    assert.equal(response.status, 206);
    assert.equal(response.headers.get("accept-ranges"), "bytes");
    assert.equal(response.headers.get("content-range"), "bytes 1000-1999/4096");
    assert.equal(response.headers.get("content-length"), "1000");
    assert.equal((await response.arrayBuffer()).byteLength, 1_000);

    const invalid = await createPreviewMediaResponse(mediaPath, "GET", "bytes=5000-");
    assert.equal(invalid.status, 416);
    assert.equal(invalid.headers.get("content-range"), "bytes */4096");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("abre y recompone el resultado normalizado sin volver a transcribir", async () => {
  const root = await mkdtemp(join(tmpdir(), "sincro-studio-review-"));
  try {
    const normalizedPath = join(root, "normalizado.json");
    await writeFile(normalizedPath, `${JSON.stringify({ provider: "local", words })}\n`, "utf8");
    const opened = await readStudioSource(normalizedPath, 20, 2, 4_000);
    assert.equal(opened.words.length, 6);
    assert.ok(opened.cues.length >= 2);
    assert.ok(opened.cues.every((cue) => cue.lines.length <= 2));

    const narrow = recomposeStudioSource(opened.words, 8, 1, 4_000);
    assert.ok(narrow.cues.length > opened.cues.length);
    assert.deepEqual(narrow.words, opened.words);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("guarda una copia SRT editada, su QA y nunca sobrescribe", async () => {
  const root = await mkdtemp(join(tmpdir(), "sincro-studio-save-"));
  const sourcePath = join(root, "Clase de cacao.mp4");
  const cues = [{
    id: 1,
    startMs: 100,
    endMs: 1_500,
    text: "La industria del cacao.",
    lines: ["La industria del cacao."],
    warningCodes: [],
    manuallyEdited: true
  }, {
    id: 2,
    startMs: 2_300,
    endMs: 3_400,
    text: "Crece localmente.",
    lines: ["Crece localmente."],
    warningCodes: [],
    manuallyEdited: true
  }];
  try {
    const first = await saveEditedStudioSrt({
      outputDirectory: root,
      sourcePath,
      cues,
      charactersPerLine: 20,
      maxLines: 2,
      mediaDurationMs: 4_000
    });
    const second = await saveEditedStudioSrt({
      outputDirectory: root,
      sourcePath,
      cues,
      charactersPerLine: 20,
      maxLines: 2,
      mediaDurationMs: 4_000
    });
    assert.notEqual(first.srtPath, second.srtPath);
    assert.match(first.srtPath, /Clase de cacao - editado\.srt$/u);
    assert.match(second.srtPath, /Clase de cacao - editado \(2\)\.srt$/u);
    assert.match(await readFile(first.srtPath, "utf8"), /00:00:00,100 --> 00:00:01,500/u);
    const qa = JSON.parse(await readFile(first.qaPath, "utf8")) as { cueCount: number; warnings: unknown[] };
    assert.equal(qa.cueCount, 2);
    assert.ok(Array.isArray(qa.warnings));
    await assert.rejects(() => saveEditedStudioSrt({
      outputDirectory: root,
      sourcePath,
      cues: [cues[0], { ...cues[1], startMs: 1_000 }],
      charactersPerLine: 20,
      maxLines: 2,
      mediaDurationMs: 4_000
    }), /solapa/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("el editor exporta texto, SRT, WebVTT y JSON temporizado", async () => {
  const root = await mkdtemp(join(tmpdir(), "sincro-studio-formats-"));
  const sourcePath = join(root, "Entrevista.mp4");
  const cues = [{
    id: 1,
    startMs: 0,
    endMs: 900,
    text: "Primera frase.",
    lines: ["Primera frase."],
    warningCodes: [],
    manuallyEdited: true
  }, {
    id: 2,
    startMs: 1_000,
    endMs: 2_000,
    text: "Segunda frase.",
    lines: ["Segunda frase."],
    warningCodes: [],
    manuallyEdited: true
  }];
  try {
    const textOnly = await saveEditedStudioOutputs({
      outputDirectory: root,
      sourcePath,
      cues,
      charactersPerLine: 42,
      maxLines: 2,
      mediaDurationMs: 2_000,
      formats: ["text"]
    });
    assert.equal(textOnly.srtPath, null);
    assert.ok(textOnly.textPath);
    assert.equal(await readFile(textOnly.textPath, "utf8"), "Primera frase.\n\nSegunda frase.\n");

    const allFormats = await saveEditedStudioOutputs({
      outputDirectory: root,
      sourcePath,
      cues,
      charactersPerLine: 42,
      maxLines: 2,
      mediaDurationMs: 2_000,
      formats: ["srt", "text", "vtt", "json"],
      words: [
        { text: "Primera", startMs: 0, endMs: 400, confidence: .98 },
        { text: "frase.", startMs: 410, endMs: 900, confidence: .97 }
      ]
    });
    assert.ok(allFormats.srtPath);
    assert.ok(allFormats.textPath);
    assert.ok(allFormats.vttPath);
    assert.ok(allFormats.jsonPath);
    assert.match(await readFile(allFormats.vttPath, "utf8"), /^WEBVTT\r?\n\r?\n1\r?\n00:00:00\.000 --> 00:00:00\.900/u);
    const json = JSON.parse(await readFile(allFormats.jsonPath, "utf8")) as {
      cues: Array<{ startMs: number }>;
      words: Array<{ text: string; confidence: number }>;
    };
    assert.equal(json.cues[1]!.startMs, 1_000);
    assert.deepEqual(json.words[0], { text: "Primera", startMs: 0, endMs: 400, confidence: .98 });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("genera una forma de onda PNG reutilizable desde la pista seleccionada", async () => {
  const root = await mkdtemp(join(tmpdir(), "sincro-studio-waveform-"));
  try {
    const audioPath = join(root, "tone.wav");
    const waveformPath = join(root, "waveform.png");
    const ffmpeg = await resolveFixtureFfmpeg();
    const generated = await runCommand(ffmpeg, [
      "-hide_banner", "-loglevel", "error", "-y",
      "-f", "lavfi",
      "-i", "sine=frequency=440:duration=1",
      "-c:a", "pcm_s16le",
      audioPath
    ]);
    assert.equal(generated.exitCode, 0, generated.stderr);
    const first = await createWaveformDataUrl({
      sourcePath: audioPath,
      outputPath: waveformPath,
      trackOrdinal: 0,
      channelIndex: null,
      startSeconds: 0,
      durationSeconds: 1
    });
    const second = await createWaveformDataUrl({
      sourcePath: audioPath,
      outputPath: waveformPath,
      trackOrdinal: 0,
      channelIndex: null,
      startSeconds: 0,
      durationSeconds: 1
    });
    assert.match(first, /^data:image\/png;base64,/u);
    assert.equal(second, first);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
