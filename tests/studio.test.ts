import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  createWaveformDataUrl,
  editorialReviewFor,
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
    manuallyEdited: false,
    reviewed: false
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
    manuallyEdited: false,
    reviewed: false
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
    manuallyEdited: false,
    reviewed: false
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

/** El resultado normalizado de un motor real, tal como quedó en disco. */
const fixturePath = (motor: "local" | "azure"): string =>
  join(process.cwd(), "tests", "fixtures", `${motor}.normalized.json`);

/** Los dos carriles como pares legibles, para poder afirmar sobre ellos sin ceremonia. */
const laneStates = (lanes: readonly { kind: string; state: string }[]): Record<string, string> =>
  Object.fromEntries(lanes.map((lane) => [lane.kind, lane.state]));

test("cada motor trae una señal y el estudio dice cuál falta, en vez de darla por limpia", async () => {
  /**
   * Medido sobre los resultados reales del repositorio el 26 de agosto de 2026, y es el caso normal
   * y no el raro: **ningún motor entrega las dos señales**. El local trae los intervalos del VAD y
   * ni una sola confianza; Azure trae las confianzas y ningún intervalo.
   *
   * Lo que esta prueba defiende es la mitad incómoda de P1-03: donde no se midió nada, el carril
   * dice `not-measured`. Enseñar `clean` —«ninguna palabra con baja confianza»— sobre una
   * transcripción local sería un parte de buena salud sobre algo que nadie comprobó, y un «todo
   * bien» falso miente exactamente igual que un error falso.
   */
  const local = await readStudioSource(fixturePath("local"), 42, 2, 600_000, 80);
  assert.deepEqual(local.speechIntervals, [
    { startMs: 200, endMs: 3_300 },
    { startMs: 3_600, endMs: 8_500 }
  ]);
  assert.deepEqual(laneStates(local.lanes), { low_confidence: "not-measured", over_silence: "clean" });
  assert.deepEqual(local.hints, [[], []]);

  const azure = await readStudioSource(fixturePath("azure"), 42, 2, 600_000, 80);
  assert.equal(azure.speechIntervals, null, "Azure no entrega intervalos de habla");
  assert.deepEqual(laneStates(azure.lanes), { low_confidence: "clean", over_silence: "not-measured" });
  assert.deepEqual(azure.hints, [[], []]);

  // Y las dos transcripciones son buenas de verdad: el `clean` de cada una tiene algo detrás. La
  // confianza más baja del fixture de Azure es 0,91 —**no 0,94 en las 19 palabras**, como decía el
  // encargo de la tanda: hay dos valores, uno por segmento— y ninguna baja del umbral de 0,6.
  const confianzas = azure.words.map((word) => word.confidence);
  assert.equal(confianzas.every((value) => typeof value === "number"), true);
  assert.deepEqual([...new Set(confianzas)].sort(), [0.91, 0.94]);

  // Los dos carriles salen siempre, aunque no se hayan podido medir: un carril ausente se leería
  // como que no existe esa clase de sospecha.
  for (const documento of [local, azure]) {
    assert.deepEqual(documento.lanes.map((lane) => lane.kind), ["low_confidence", "over_silence"]);
    assert.deepEqual(documento.lanes.map((lane) => lane.cues), [0, 0]);
  }
});

test("un solo intervalo de habla corrupto deja el carril sin medir, en vez de inventar sospechas", async () => {
  const root = await mkdtemp(join(tmpdir(), "sincro-studio-vad-"));
  try {
    const normalizedPath = join(root, "normalizado.json");
    await writeFile(normalizedPath, `${JSON.stringify({
      provider: "local",
      words,
      speechIntervals: [
        { startMs: 2_000, endMs: 3_600 },
        { startMs: 900, endMs: 100 },
        { startMs: "1000", endMs: 2_000 },
        null,
        { startMs: -5, endMs: 400 }
      ]
    })}\n`, "utf8");

    /**
     * **Si uno solo no se entiende, no se usa ninguno.** Esta prueba afirmaba lo contrario —que el
     * bueno sobreviviera y se midiera con él— y estaba equivocada, aunque su razonamiento fuera
     * correcto en la mitad que importaba.
     *
     * Lo correcto sigue siendo que la revisión NO se caiga: el texto que se entrega no depende de un
     * campo auxiliar, y perder el trabajo de alguien por un número mal escrito saldría carísimo. Eso
     * se mantiene y se comprueba abajo.
     *
     * Lo que estaba mal era seguir midiendo. Un mapa del habla con un agujero hace que todas las
     * palabras del tramo perdido salgan «fuera del habla»: no es media medición, es una respuesta
     * equivocada con aspecto de buena, y manda al usuario a escuchar momentos donde no pasa nada. La
     * respuesta honesta con un mapa incompleto es «no se midió».
     */
    const abierto = await readStudioSource(normalizedPath, 20, 2, 4_000, 80);
    assert.equal(abierto.speechIntervals, null, "con uno ilegible no se usa ninguno");
    assert.equal(laneStates(abierto.lanes).over_silence, "not-measured");
    // Y lo que sí tenía que sobrevivir sobrevive: la revisión se abre con su texto entero.
    assert.equal(abierto.cues.length > 0, true, "la revisión no se cae por un campo auxiliar roto");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("sin ningún intervalo utilizable el carril calla, en vez de señalar el documento entero", async () => {
  const root = await mkdtemp(join(tmpdir(), "sincro-studio-vad-vacio-"));
  try {
    /**
     * Una lista vacía diría «el VAD midió y no encontró voz en ninguna parte», y con eso **todas**
     * las palabras del archivo caen fuera del habla: el documento entero cubierto de sospechas
     * nacidas de que falta el dato, no de nada que pase en el audio. Es la misma regla que el núcleo
     * aplica a la confianza, que declara `not-measured` cuando ni una sola palabra la trae.
     */
    for (const [nombre, valor] of [["vacio", []], ["basura", [null, 7, {}]], ["ausente", undefined]] as const) {
      const normalizedPath = join(root, `${nombre}.json`);
      await writeFile(normalizedPath, `${JSON.stringify({ provider: "local", words, speechIntervals: valor })}\n`, "utf8");
      const abierto = await readStudioSource(normalizedPath, 20, 2, 4_000, 80);
      assert.equal(abierto.speechIntervals, null, nombre);
      assert.equal(laneStates(abierto.lanes).over_silence, "not-measured", nombre);
      assert.deepEqual(abierto.hints.flat(), [], `${nombre}: ni una sola pista inventada`);
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("las pistas se recalculan al recomponer, porque los cues cambian de bordes", () => {
  // El habla empieza en 2.000 ms, así que las cuatro primeras palabras caen fuera y las dos últimas
  // dentro. Con 20 caracteres por línea van en un solo cue; estrechando, se reparten en varios.
  const habla = [{ startMs: 2_000, endMs: 3_600 }];
  const ancho = recomposeStudioSource(words, 20, 2, 4_000, 80, [], habla);
  const pistaAncha = ancho.hints.flat();
  assert.equal(pistaAncha.length, 1, "las cuatro palabras señaladas caen en el mismo cue");
  assert.deepEqual(pistaAncha[0]?.kind, "over_silence");
  assert.equal(pistaAncha[0]?.words, 4);
  // El peor valor es el de la palabra más lejos del habla: «La» acaba en 300 y el habla abre en
  // 2.000, o sea 1.700 ms de distancia.
  assert.equal(pistaAncha[0]?.worst, 1_700);
  assert.deepEqual(ancho.lanes.find((lane) => lane.kind === "over_silence")?.cues, 1);

  const estrecho = recomposeStudioSource(words, 8, 1, 4_000, 80, [], habla);
  assert.ok(estrecho.cues.length > ancho.cues.length, "estrechar parte los cues");
  const carril = estrecho.lanes.find((lane) => lane.kind === "over_silence");
  assert.ok((carril?.cues ?? 0) > 1, "y las mismas palabras señaladas quedan repartidas en más cues");
  // Las palabras señaladas siguen siendo las mismas cuatro: lo que cambió es dónde se enseñan.
  assert.equal(estrecho.hints.flat().reduce((total, hint) => total + hint.words, 0), 4);
  // Y cada pista cuelga de un cue que de verdad contiene esas palabras.
  estrecho.hints.forEach((pistas, index) => {
    const cue = estrecho.cues[index]!;
    for (const pista of pistas) {
      for (const texto of pista.sample) assert.ok(cue.text.includes(texto), `${texto} no está en «${cue.text}»`);
    }
  });
});

test("un cue escrito a mano no recibe pistas, y tampoco cuenta en el carril", () => {
  /**
   * Un cue congelado lleva `words: []` porque lo escribió una persona, así que las palabras del
   * motor ya no respaldan su texto. Decir «estas cuatro palabras caen fuera del habla» sobre un
   * texto reescrito señalaría unas palabras que ahí ya no están: exactamente el falso hallazgo que
   * P1-03 existe para no producir.
   *
   * Ese cue **no sale `clean`** —nadie pudo mirarlo— y tampoco sale `flagged`. Lo dice su lista de
   * pistas vacía, sin ningún estado nuevo que inventar.
   *
   * Y el carril tiene que **decir cuántos se quedaron fuera**. Sin ese número, un archivo con un cue
   * revisable y quinientos escritos a mano volvía `clean`, y la interfaz enseña `clean` como «se
   * midió en todo el archivo y no salió nada». La segunda mitad de esa frase era falsa, y era el
   * parte de buena salud falso que el único criterio de aceptación de P1-03 prohíbe.
   */
  const habla = [{ startMs: 2_000, endMs: 3_600 }];
  const sinCongelar = recomposeStudioSource(words, 20, 2, 4_000, 80, [], habla);
  const señalado = sinCongelar.cues.findIndex((_cue, index) => (sinCongelar.hints[index] ?? []).length > 0);
  assert.ok(señalado >= 0, "sin congelar nada, ese cue sí tiene pista");

  const cue = sinCongelar.cues[señalado]!;
  const congelado = recomposeStudioSource(words, 20, 2, 4_000, 80, [
    { startMs: cue.startMs, endMs: cue.endMs, text: "Lo escribí yo.", lines: ["Lo escribí yo."] }
  ], habla);
  const posicion = congelado.cues.findIndex((item) => item.text === "Lo escribí yo.");
  assert.ok(posicion >= 0, "el texto de la persona queda intacto");
  assert.equal(congelado.cues[posicion]?.manuallyEdited, true);
  assert.deepEqual(congelado.hints[posicion], [], "un texto reescrito no se juzga con las palabras de antes");
  // Y la palabra que cae bajo ese cue no se cuela en el de al lado ni infla el carril.
  assert.deepEqual(congelado.hints.flat(), []);
  assert.equal(laneStates(congelado.lanes).over_silence, "clean");
  const carril = congelado.lanes.find((lane) => lane.kind === "over_silence");
  assert.equal(carril?.cues, 0);
  assert.equal(carril?.skipped, 1, "el carril tiene que declarar el cue que no pudo mirar");

  /**
   * Y el caso límite: con **todo** el documento escrito a mano no queda nada que mirar, así que los
   * carriles dicen `not-measured` y no `clean`. Sería cierto que no se encontró nada —no había dónde
   * buscar— y por eso mismo es el parte de buena salud falso que P1-03 prohíbe.
   */
  const todoAMano = recomposeStudioSource(
    words,
    20,
    2,
    4_000,
    80,
    sinCongelar.cues.map((item) => ({ startMs: item.startMs, endMs: item.endMs, text: "Mío.", lines: ["Mío."] })),
    habla
  );
  assert.equal(todoAMano.cues.every((item) => item.manuallyEdited), true);
  assert.deepEqual(laneStates(todoAMano.lanes), { low_confidence: "not-measured", over_silence: "not-measured" });
  assert.deepEqual(todoAMano.lanes.map((lane) => lane.cues), [0, 0]);
});

test("la pista cuenta todas las palabras y enseña como mucho cinco", () => {
  // Siete palabras seguidas y ni una gota de habla cerca: caben en un cue ancho y todas se señalan.
  const siete = Array.from({ length: 7 }, (_value, index) => ({
    text: `palabra${index}`,
    startMs: 10_000 + index * 320,
    endMs: 10_000 + index * 320 + 300
  }));
  const documento = recomposeStudioSource(siete, 80, 2, 30_000, 80, [], [{ startMs: 0, endMs: 1_000 }]);
  const pistas = documento.hints.flat();
  assert.equal(pistas.length, 1);
  const pista = pistas[0]!;
  // El número de verdad va en `words`; la muestra se corta porque enseñar la lista entera de un cue
  // largo llena la pantalla sin decir más de lo que dicen cinco.
  assert.equal(pista.words, 7);
  assert.equal(pista.sample.length, 5);
  assert.deepEqual(pista.sample, ["palabra0", "palabra1", "palabra2", "palabra3", "palabra4"]);
  // El peor valor es el de la última palabra, la más lejos del final del habla.
  assert.equal(pista.worst, siete[6]!.startMs - 1_000);
});

test("un cue recién compuesto no viene revisado, y una pista nunca trae severidad", async () => {
  const documento = recomposeStudioSource(words, 20, 2, 4_000, 80, [], [{ startMs: 2_000, endMs: 3_600 }]);
  // Afirmar «revisado» por omisión sería el mismo parte de buena salud falso, dicho de otra manera.
  assert.deepEqual(documento.cues.map((cue) => cue.reviewed), documento.cues.map(() => false));
  // Las marcas guardadas las vuelve a poner el proceso principal con `withReviewed`, que es el único
  // que sabe qué proyecto abrió la revisión.

  /**
   * Y el contrato que cruza el puente **no tiene dónde escribir una severidad**. No es un olvido: si
   * `DesktopEditorialHint` la tuviera, tarde o temprano alguien la pondría en `"error"` y la interfaz
   * pintaría una sospecha con las mismas letras rojas que un incumplimiento medido. Que el campo no
   * exista es lo que hace esa regresión imposible en vez de improbable.
   */
  const contracts = await readFile(join(process.cwd(), "apps", "desktop", "src", "contracts.ts"), "utf8");
  const bloque = /export interface DesktopEditorialHint \{(?<body>[\s\S]*?)\}/u.exec(contracts)?.groups?.body ?? "";
  assert.deepEqual(
    bloque.split(/\r?\n/u).map((linea) => linea.trim()).filter((linea) => linea.length > 0),
    ["kind: string;", "words: number;", "worst: number;", "sample: string[];"],
    "una pista es tipo, recuento, peor valor y muestra: nada con lo que pintarla de fallo"
  );
  const hint = documento.hints.flat()[0];
  assert.ok(hint, "hay una pista de verdad que comprobar");
  assert.deepEqual(Object.keys(hint).sort(), ["kind", "sample", "words", "worst"]);
});

test("el reparto de pistas respeta el orden de los cues aunque haya huecos", () => {
  /**
   * `editorialReviewFor` devuelve una entrada por cue, en el mismo orden, y las de los cues sin nada
   * son listas vacías. La interfaz indexa por posición: una lista corta o desordenada colgaría cada
   * sospecha del cue equivocado, que es peor que no enseñar ninguna.
   */
  const cues = recomposeStudioSource(words, 20, 2, 4_000, 80).cues;
  const revision = editorialReviewFor(cues, words, [{ startMs: 2_000, endMs: 3_600 }]);
  assert.equal(revision.hints.length, cues.length);
  assert.equal(revision.hints.every(Array.isArray), true);
  // Sin palabras no hay nada que mirar, y eso son dos listas vacías y dos carriles sin medición.
  const vacia = editorialReviewFor(cues, [], null);
  assert.deepEqual(vacia.hints, cues.map(() => []));
  assert.deepEqual(laneStates(vacia.lanes), { low_confidence: "not-measured", over_silence: "not-measured" });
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
