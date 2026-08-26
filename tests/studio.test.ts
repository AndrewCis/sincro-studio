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
import { composeSubtitles, DEFAULT_SUBTITLE_CONFIG } from "../packages/subtitle-core/src/index.js";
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

test("el estudio ofrece la separación entre cues junto a caracteres y líneas", async () => {
  const source = await readFile(join(process.cwd(), "apps", "ui", "src", "Studio.tsx"), "utf8");
  // El estudio es el único sitio de la aplicación donde recomponer es gratis: sin este control, para
  // cambiar la separación de un trabajo ya transcrito había que volver a lanzarlo (invariante 5).
  const tools = /<div className="studio-layout-tools">(?<body>[\s\S]*?)<\/div>/u.exec(source)?.groups?.body ?? "";
  assert.match(tools, /copy\.characters/u);
  assert.match(tools, /copy\.lines/u);
  assert.match(tools, /copy\.minGap/u);
  assert.match(tools, /setMinGapMs\(clampStudioMinGap\(event\.target\.value, document\.minGapMs\)\)/u);
  // Y lo que se recompone, guarda o reconforma lleva el valor elegido, no el del compositor.
  assert.match(source, /onRecompose\(cues, charactersPerLine, maxLines, minGapMs\)/u);
  assert.match(source, /onSave\(cues, charactersPerLine, maxLines, minGapMs, formats\)/u);
  assert.match(source, /onConform\([^)]*maxLines, minGapMs\)/u);
});

test("recomponer manda los cues, y por eso ya no pregunta si puede borrarlos", async () => {
  /**
   * La pregunta «¿seguro que quieres perder tus ediciones?» existía porque recomponer volvía a
   * componer desde las palabras. Ahora los cues editados viajan en la petición y salen intactos
   * (D-088), así que la pregunta desapareció **y su texto también**: una advertencia que promete una
   * pérdida que ya no ocurre es peor que no tener ninguna.
   */
  const source = await readFile(join(process.cwd(), "apps", "ui", "src", "Studio.tsx"), "utf8");
  assert.doesNotMatch(source, /window\.confirm/u);
  const textos = await readFile(join(process.cwd(), "apps", "ui", "src", "studio-i18n.ts"), "utf8");
  assert.doesNotMatch(textos, /recomposeConfirm/u);
});

test("el trabajo manual se guarda solo, y sólo cuando hay algo que guardar", async () => {
  const source = await readFile(join(process.cwd(), "apps", "ui", "src", "Studio.tsx"), "utf8");
  // Sin la guarda, abrir una revisión y no tocar nada escribiría el proyecto igualmente.
  assert.match(source, /if \(cues === untouchedCuesRef\.current\) return undefined;/u);
  assert.match(source, /onPersist\(cues, charactersPerLine, maxLines, minGapMs\)/u);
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
  // Con 1 ms —«sin exigencia editorial»— el editor topa donde topaba antes de P1-18.
  assert.deepEqual(editStudioCueTiming(cues, 1, "move", -480, 5_000, true, 30, 1), {
    startMs: 1_001,
    endMs: 2_001
  });
  assert.deepEqual(editStudioCueTiming(cues, 1, "end", 480, 5_000, true, 30, 1), {
    startMs: 1_500,
    endMs: 2_999
  });
  assert.deepEqual(editStudioCueTiming(cues, 1, "start", -2_000, 5_000, false, 30, 1), {
    startMs: 1_001,
    endMs: 2_500
  });
});

test("el arrastre no puede dejar un par por debajo de la separación mínima", () => {
  const cues = [
    { startMs: 0, endMs: 1_000 },
    { startMs: 1_500, endMs: 2_500 },
    { startMs: 3_000, endMs: 4_000 }
  ];
  // Antes el tope era `anterior.endMs + 1`: el editor empujaba al usuario exactamente al estado que
  // él mismo marca como defecto y luego le pedía deshacerlo con el aviso `short_gap`.
  assert.deepEqual(editStudioCueTiming(cues, 1, "move", -480, 5_000, true, 30, 80), {
    startMs: 1_080,
    endMs: 2_080
  });
  assert.deepEqual(editStudioCueTiming(cues, 1, "end", 480, 5_000, true, 30, 80), {
    startMs: 1_500,
    endMs: 2_920
  });
  assert.deepEqual(editStudioCueTiming(cues, 1, "start", -2_000, 5_000, false, 30, 80), {
    startMs: 1_080,
    endMs: 2_500
  });
  // Y lo que sale del editor ya no dispara el aviso que sí disparaba con el tope de 1 ms.
  const arrastrado = editStudioCueTiming(cues, 0, "end", 5_000, 5_000, false, 30, 80);
  assert.equal(arrastrado.endMs, 1_420, "el OUT se detiene 80 ms antes del IN siguiente");

  // Cuando la separación no cabe se vuelve al tope estructural: romper el cue sería peor.
  const pegados = [
    { startMs: 0, endMs: 1_000 },
    { startMs: 1_010, endMs: 1_050 },
    { startMs: 1_060, endMs: 2_000 }
  ];
  const apretado = editStudioCueTiming(pegados, 1, "start", -500, 3_000, false, 30, 200);
  assert.equal(apretado.startMs, 1_001);
  assert.ok(apretado.startMs < apretado.endMs, "el cue nunca puede quedar invertido");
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
  const details = studioCueWarningDetails(cues, 0, 42, DEFAULT_SUBTITLE_CONFIG.minGapMs, 2_000, "es");
  assert.deepEqual(details.map((detail) => detail.code), ["line_too_long", "reading_speed"]);
  assert.match(details[0]!.measurement, /límite: 42/u);
  assert.match(details[1]!.measurement, /límite: 17 cps/u);
  assert.equal(details[1]!.severity, "advisory");
  assert.match(details[1]!.recommendation, /No es un error/u);
});

test("distingue el solape de la separación corta y manda corregir el OUT anterior", () => {
  const cue = (id: number, startMs: number, endMs: number) => ({
    id,
    startMs,
    endMs,
    text: "Un subtítulo cualquiera",
    lines: ["Un subtítulo cualquiera"],
    warningCodes: [] as string[],
    manuallyEdited: false
  });
  // 30 ms de separación: no se solapan, pero el ojo los lee como un solo bloque (P1-18).
  const pegados = studioCueWarningDetails([cue(1, 0, 2_000), cue(2, 2_030, 4_000)], 1, 42, 80, 10_000, "es");
  const shortGap = pegados.find((detail) => detail.code === "short_gap");
  assert.ok(shortGap, "el estudio debe explicar la separación corta, no sólo marcarla");
  assert.equal(pegados.some((detail) => detail.code === "overlap"), false);
  assert.match(shortGap.measurement, /30 ms/u);
  assert.match(shortGap.measurement, /límite: 80 ms/u);
  // La corrección nunca es mover este IN: está anclado al habla.
  assert.match(shortGap.recommendation, /OUT del subtítulo anterior/u);
  // Con 80 ms exactos ya no hay nada que decir.
  const correcto = studioCueWarningDetails([cue(1, 0, 2_000), cue(2, 2_080, 4_000)], 1, 42, 80, 10_000, "es");
  assert.equal(correcto.some((detail) => detail.code === "short_gap"), false);
  // Un solape sigue reportándose como solape y no como separación corta.
  const solapado = studioCueWarningDetails([cue(1, 0, 2_000), cue(2, 1_900, 4_000)], 1, 42, 80, 10_000, "es");
  assert.equal(solapado.some((detail) => detail.code === "overlap"), true);
  assert.equal(solapado.some((detail) => detail.code === "short_gap"), false);
});

test("el umbral del estudio es el del trabajo, no la constante del compositor", () => {
  const cue = (id: number, startMs: number, endMs: number) => ({
    id,
    startMs,
    endMs,
    text: "Un subtítulo cualquiera",
    lines: ["Un subtítulo cualquiera"],
    warningCodes: [] as string[],
    manuallyEdited: false
  });
  const par = [cue(1, 0, 2_000), cue(2, 2_150, 4_000)];
  // 150 ms de separación: correcto para un trabajo de 80 ms, corto para uno de 200. Con el umbral
  // escrito fijo, el proceso principal marcaba la insignia y este panel no sabía explicarla.
  const conOchenta = studioCueWarningDetails(par, 1, 42, 80, 10_000, "es");
  assert.equal(conOchenta.some((detail) => detail.code === "short_gap"), false);
  const conDoscientos = studioCueWarningDetails(par, 1, 42, 200, 10_000, "es");
  const aviso = conDoscientos.find((detail) => detail.code === "short_gap");
  assert.ok(aviso, "con 200 ms el par de 150 ms sí es corto");
  assert.match(aviso.measurement, /límite: 200 ms/u);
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
    const opened = await readStudioSource(normalizedPath, 20, 2, 4_000, DEFAULT_SUBTITLE_CONFIG.minGapMs);
    assert.equal(opened.words.length, 6);
    assert.ok(opened.cues.length >= 2);
    assert.ok(opened.cues.every((cue) => cue.lines.length <= 2));

    const narrow = recomposeStudioSource(opened.words, 8, 1, 4_000, DEFAULT_SUBTITLE_CONFIG.minGapMs);
    assert.ok(narrow.cues.length > opened.cues.length);
    assert.deepEqual(narrow.words, opened.words);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("el estudio revisa con la separación del trabajo y no con la del compositor", async () => {
  const root = await mkdtemp(join(tmpdir(), "sincro-studio-gap-"));
  try {
    const normalizedPath = join(root, "normalizado.json");
    // Habla continua: sin pausas largas el recorte del OUT es lo único que abre la separación.
    const continuo = Array.from({ length: 24 }, (_value, index) => ({
      text: `palabra${index}`,
      startMs: index * 320,
      endMs: index * 320 + 300
    }));
    await writeFile(normalizedPath, `${JSON.stringify({ provider: "local", words: continuo })}\n`, "utf8");

    // Reproducir una entrega antigua: compuesta con 1 ms, el estudio debe enseñar esos tiempos.
    const antigua = await readStudioSource(normalizedPath, 20, 2, 20_000, 1);
    const entregada = composeSubtitles(continuo, {
      maxCharactersPerLine: 20,
      maxLines: 2,
      mediaDurationMs: 20_000,
      minGapMs: 1
    });
    assert.deepEqual(
      antigua.cues.map((cue) => [cue.startMs, cue.endMs]),
      entregada.cues.map((cue) => [cue.startMs, cue.endMs]),
      "abrir el estudio no puede mover ni un milisegundo de lo entregado"
    );

    // Y con el valor profesional el estudio recompone de verdad, sin mover ningún inicio.
    const revisada = recomposeStudioSource(antigua.words, 20, 2, 20_000, 80);
    assert.equal(revisada.cues.length, antigua.cues.length);
    assert.deepEqual(
      revisada.cues.map((cue) => cue.startMs),
      antigua.cues.map((cue) => cue.startMs),
      "cambiar la separación nunca retrasa un inicio"
    );
    assert.ok(
      revisada.cues.some((cue, index) => cue.endMs < antigua.cues[index]!.endMs),
      "con 80 ms tiene que haber recortado algún OUT"
    );
    for (let index = 1; index < revisada.cues.length; index += 1) {
      const anterior = revisada.cues[index - 1]!;
      const hueco = revisada.cues[index]!.startMs - anterior.endMs;
      const recortable = anterior.endMs - anterior.startMs > DEFAULT_SUBTITLE_CONFIG.minDurationMs;
      assert.ok(hueco >= 80 || !recortable, `separación de ${hueco} ms con margen para recortar`);
    }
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
      mediaDurationMs: 4_000,
      minGapMs: DEFAULT_SUBTITLE_CONFIG.minGapMs
    });
    const second = await saveEditedStudioSrt({
      outputDirectory: root,
      sourcePath,
      cues,
      charactersPerLine: 20,
      maxLines: 2,
      mediaDurationMs: 4_000,
      minGapMs: DEFAULT_SUBTITLE_CONFIG.minGapMs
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
      mediaDurationMs: 4_000,
      minGapMs: DEFAULT_SUBTITLE_CONFIG.minGapMs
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
      minGapMs: DEFAULT_SUBTITLE_CONFIG.minGapMs,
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
      minGapMs: DEFAULT_SUBTITLE_CONFIG.minGapMs,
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
