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
import { buildSubtitlePreview, channelPositionLabel, formatBytes, formatDuration, formatJobLogTime, outputFormatForDeliverables, stageIndex, transcriptionModelLabel } from "../apps/ui/src/presentation.js";
import {
  createExportQueueItem,
  exportQueueCounts,
  manualMinGapPatch,
  minGapRequestFields,
  replaceExportQueueItemRequest,
  resolveRequestMinGapMs,
  runSequentialExportQueue
} from "../apps/ui/src/queue.js";
import { subtitleConfigForJob } from "../apps/desktop/src/subtitle-config.js";
import { translationOutcomesOf, translationTargetsOf } from "../apps/desktop/src/translation-targets.js";
import { THEME_UI_COPY } from "../apps/ui/src/theme-i18n.js";
import { MODELS_UI_COPY } from "../apps/ui/src/models-i18n.js";
import { EXPORT_UI_COPY } from "../apps/ui/src/export-i18n.js";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { friendlyErrorMessage } from "../apps/ui/src/errors.js";
import { DEFAULT_SUBTITLE_CONFIG, resolveMinGap } from "../packages/subtitle-core/src/index.js";
import type { DesktopJobResult, DesktopMediaInspection, DesktopQueueItemRecord } from "../apps/desktop/src/contracts.js";
import type { MediaFrameRate, MediaInspection } from "../packages/media-core/src/index.js";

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
  // P1-18: los trabajos encolados antes de que existiera la separación no la traen y deben pasar.
  assert.equal(validateStartLocalJobRequest(validRequest).minGapMs, undefined);
  assert.equal(validateStartLocalJobRequest({ ...validRequest, minGapMs: 1 }).minGapMs, 1);
  assert.equal(validateStartLocalJobRequest({ ...validRequest, minGapMs: 500 }).minGapMs, 500);
  assert.throws(() => validateStartLocalJobRequest({ ...validRequest, minGapMs: -1 }), /separación entre cues/);
  assert.throws(() => validateStartLocalJobRequest({ ...validRequest, minGapMs: 501 }), /separación entre cues/);
  assert.throws(() => validateStartLocalJobRequest({ ...validRequest, minGapMs: 80.5 }), /separación entre cues/);
  // Los modos son una capa por encima y también son opcionales: un cliente anterior a ellos no los
  // manda y su trabajo tiene que seguir entrando en la cola.
  assert.equal(validateStartLocalJobRequest(validRequest).minGapMode, undefined);
  assert.equal(validateStartLocalJobRequest(validRequest).projectFrameRate, undefined);
  assert.equal(validateStartLocalJobRequest({ ...validRequest, minGapMode: "automatic" }).minGapMode, "automatic");
  assert.equal(validateStartLocalJobRequest({ ...validRequest, minGapMode: "project-frame-rate", projectFrameRate: 24 }).projectFrameRate, 24);
  assert.equal(validateStartLocalJobRequest({ ...validRequest, projectFrameRate: null }).projectFrameRate, null);
  assert.throws(() => validateStartLocalJobRequest({ ...validRequest, minGapMode: "auto" }), /modo de separación/);
  assert.throws(() => validateStartLocalJobRequest({ ...validRequest, projectFrameRate: 0 }), /cadencia del proyecto/);
  assert.throws(() => validateStartLocalJobRequest({ ...validRequest, projectFrameRate: 1_000 }), /cadencia del proyecto/);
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

test("acepta la lista de idiomas y sigue aceptando la forma de un solo idioma", () => {
  /**
   * P1-05. Lo que no puede romperse es la fila de abajo: una petición encolada antes de la lista no
   * la trae, tiene que entrar en la cola igual y traducir lo mismo que el día que se encoló.
   */
  assert.equal(validateStartLocalJobRequest(validRequest).translationTargets, undefined);
  assert.deepEqual(translationTargetsOf(validateStartLocalJobRequest({ ...validRequest, translationTarget: "en" })), ["en"]);

  const varios = { ...validRequest, translationTarget: "en" as const, translationTargets: ["en", "fr", "de"] as const };
  assert.deepEqual(validateStartLocalJobRequest(varios).translationTargets, ["en", "fr", "de"]);
  assert.deepEqual(translationTargetsOf(validateStartLocalJobRequest(varios)), ["en", "fr", "de"]);

  // El tope se dice aquí y no sólo en la interfaz: ocho idiomas son ocho pasadas completas del
  // modelo sobre todos los cues, y un cliente que no sea la interfaz no lo sabe.
  const ocho = ["af", "ca", "da", "de", "el", "en", "fi", "fr"];
  assert.equal(validateStartLocalJobRequest({ ...validRequest, translationTargets: ocho }).translationTargets?.length, 8);
  assert.throws(
    () => validateStartLocalJobRequest({ ...validRequest, translationTargets: [...ocho, "it"] }),
    /8 idiomas/u
  );
  assert.throws(() => validateStartLocalJobRequest({ ...validRequest, translationTargets: ["en", "xx"] }), /idioma de traducción/u);
  assert.throws(() => validateStartLocalJobRequest({ ...validRequest, translationTargets: "en" }), /idiomas de traducción/u);
  // Una lista vacía es una decisión —«no traduzcas»— y no un error: se acepta y no cae al singular.
  assert.deepEqual(
    translationTargetsOf(validateStartLocalJobRequest({ ...validRequest, translationTarget: "en", translationTargets: [] })),
    []
  );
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
    sourceUrl: null,
    frameRate: 25
  };
  const items = ["a", "b", "c"].map((id) =>
    createExportQueueItem(id, { ...inspection, filename: `${id}.mp4`, path: `G:\\media\\${id}.mp4` }, {
      ...validRequest,
      sourcePath: `G:\\media\\${id}.mp4`
    })
  );
  assert.deepEqual(exportQueueCounts(items), { pending: 3, running: 0, paused: 0, completed: 0, failed: 0 });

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
    sourceUrl: null,
    frameRate: null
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

test("un trabajo guardado antes de la cadencia se lee y se compone como antes", async () => {
  // El escenario que no puede romperse: una fila que se escribió cuando la inspección no llevaba
  // cadencia y la petición no llevaba modo. Se simula tal cual, sin los campos nuevos.
  const root = await mkdtemp(join(tmpdir(), "sincro-cola-antigua-"));
  try {
    const store = new DesktopJobStore(join(root, "queue.sqlite"), {
      artifactRoot: join(root, "artifacts"),
      fallbackOutputRoot: join(root, "output")
    });
    const inspeccionAntigua = {
      path: join(root, "viejo.mp4"),
      filename: "viejo.mp4",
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
      // Sin `frameRate` a propósito: así es como quedó escrita en la base de datos del usuario.
    };
    store.saveQueue([{
      id: "viejo",
      // El cast reproduce lo que llega de SQLite, que es JSON sin tipar y sin los campos nuevos.
      inspection: inspeccionAntigua as unknown as DesktopMediaInspection,
      request: { ...validRequest, sourcePath: inspeccionAntigua.path, minGapMs: 80 },
      status: "pending",
      result: null,
      error: ""
    }]);
    const recuperado = store.loadQueue()[0]!;
    store.close();
    // Se lee como «no se sabe», igual que un archivo de sólo audio, y no como un error.
    assert.equal(recuperado.inspection.frameRate, null);
    assert.equal(recuperado.request.minGapMode, undefined);
    // Y la separación que aplicaría sigue siendo la suya: 80 ms, no una derivada de nada.
    const separacion = resolveMinGap({
      mode: recuperado.request.minGapMode,
      projectFrameRate: recuperado.request.projectFrameRate,
      minGapMs: recuperado.request.minGapMs,
      mediaFrameRate: recuperado.inspection.frameRate
    });
    assert.equal(separacion.minGapMs, 80);
    assert.equal(separacion.source, "manual");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

/** Inspección reducida a lo único que mira el armado del compositor: la cadencia del medio. */
function medioCon(frameRate: MediaFrameRate | null): Pick<MediaInspection, "frameRate"> {
  return { frameRate };
}

function cadenciaEntera(fps: number): MediaFrameRate {
  return { numerator: fps, denominator: 1, fps, field: "avg_frame_rate" };
}

/** 23,976 tal como llega de ffprobe: fracción exacta, nunca 24. */
const CADENCIA_23_976: MediaFrameRate = {
  numerator: 24_000,
  denominator: 1_001,
  fps: 24_000 / 1_001,
  field: "avg_frame_rate"
};

test("el número derivado de la cadencia es el que llega al compositor, no los 80 ms de siempre", () => {
  // Éste es el punto que no cubría nadie. Lo que estaba probado eran las funciones puras; el armado
  // de la configuración con la que se compone el archivo que se entrega, no. Revertir esa línea en
  // `local-job.ts` dejaba la derivación entera sin efecto —83 ms en pantalla, 80 en el archivo— y la
  // suite seguía en verde. Es el mismo defecto que P1-19 existe para evitar, una capa más abajo.
  const peticion = {
    charactersPerLine: 42,
    maxLines: 2,
    minGapMs: DEFAULT_SUBTITLE_CONFIG.minGapMs,
    minGapMode: "automatic" as const,
    projectFrameRate: null
  };
  assert.deepEqual(subtitleConfigForJob(peticion, medioCon(cadenciaEntera(24)), 600_000), {
    ...DEFAULT_SUBTITLE_CONFIG,
    maxCharactersPerLine: 42,
    maxLines: 2,
    minGapMs: 83,
    mediaDurationMs: 600_000
  });
  // La fracción exacta da los mismos 83 ms: que coincida con 24 es el resultado de la derivación,
  // no una cadencia redondeada antes de derivar.
  assert.equal(subtitleConfigForJob(peticion, medioCon(CADENCIA_23_976), 600_000).minGapMs, 83);
  assert.equal(subtitleConfigForJob(peticion, medioCon(cadenciaEntera(25)), 600_000).minGapMs, 80);
  assert.equal(subtitleConfigForJob(peticion, medioCon(cadenciaEntera(30)), 600_000).minGapMs, 67);
  // Un archivo de sólo audio no tiene cadencia y eso no es un error: son los 80 ms del compositor.
  assert.equal(
    subtitleConfigForJob(peticion, medioCon(null), 600_000).minGapMs,
    DEFAULT_SUBTITLE_CONFIG.minGapMs
  );
});

test("el armado del compositor respeta los otros dos modos y la petición que no declara ninguno", () => {
  const base = { charactersPerLine: 42, maxLines: 2 };
  // Manual: mandan los milisegundos aunque el medio traiga cadencia y el proyecto la fuerce.
  assert.equal(
    subtitleConfigForJob({ ...base, minGapMs: 120, minGapMode: "manual", projectFrameRate: 24 }, medioCon(cadenciaEntera(25)), 1_000).minGapMs,
    120
  );
  // Cadencia forzada: manda la del proyecto, que es exactamente para lo que existe.
  assert.equal(
    subtitleConfigForJob({ ...base, minGapMs: 80, minGapMode: "project-frame-rate", projectFrameRate: 24 }, medioCon(cadenciaEntera(25)), 1_000).minGapMs,
    83
  );
  // Compatibilidad, que es la parte delicada: una petición sin modo NO consulta la cadencia del
  // medio. Recomponer a 83 ms un trabajo entregado a 80 sería cambiarle el archivo al usuario.
  assert.equal(subtitleConfigForJob({ ...base, minGapMs: 80 }, medioCon(cadenciaEntera(24)), 1_000).minGapMs, 80);
  assert.equal(
    subtitleConfigForJob(base, medioCon(cadenciaEntera(24)), 1_000).minGapMs,
    DEFAULT_SUBTITLE_CONFIG.minGapMs
  );
});

/**
 * Quita comentarios antes de buscar en el código fuente.
 *
 * Sin esto, un comentario que sólo NOMBRE `minGapMs` pone la suite en rojo acusando al archivo de
 * volver a decidir la separación por su cuenta. Es una acusación falsa, y además choca con la regla
 * del proyecto de comentar explicando el porqué: la prueba castigaría justo lo que se pide hacer.
 */
function codigoSinComentarios(fuente: string): string {
  return fuente
    .replace(/\/\*[\s\S]*?\*\//gu, " ")
    .replace(/\/\/[^\n]*/gu, " ");
}

test("las dos rutas arman la configuración con la misma función y ninguna la vuelve a montar", async () => {
  // Invariante 4: el compositor es el mismo para Azure y para la ruta local, así que la resolución
  // de la separación tiene que serlo también; si no, el compositor sería el mismo y compondría
  // distinto, que es justo lo que la invariante prohíbe.
  //
  // Esta prueba lee el código porque el punto que falla no se puede ejercitar de otra forma: correr
  // un trabajo de verdad pide GPU con el worker de Python o una cuenta de Azure pagada. Lo que fija
  // es la conexión —que el número derivado llegue al compositor—, que es precisamente lo que un
  // refactor puede dejar suelto sin que ninguna otra prueba se ponga roja.
  for (const archivo of ["local-job.ts", "azure-job.ts"]) {
    const codigo = codigoSinComentarios(
      await readFile(new URL(`../apps/desktop/src/${archivo}`, import.meta.url), "utf8")
    );
    // Se comprueba la llamada, no su formato: exigir los nombres de los argumentos y una sola línea
    // convertiría un renombre o el formateador en un rojo con una acusación falsa, y una prueba que
    // acusa en falso acaba borrada por ruidosa.
    assert.match(
      codigo,
      /subtitleConfigForJob\s*\(/u,
      `${archivo} ya no arma la configuración con la función compartida`
    );
    assert.match(
      codigo,
      /composeSubtitles\s*\(/u,
      `${archivo} ya no compone con la configuración que arma`
    );
    assert.doesNotMatch(
      codigo,
      /minGapMs/u,
      `${archivo} vuelve a decidir la separación por su cuenta`
    );
  }
});

test("las dos rutas piden los idiomas a la misma función y ninguna rellena el singular a mano", async () => {
  /**
   * P1-05 con la misma técnica que la separación entre cues, y por el mismo motivo: correr un trabajo
   * de verdad pide GPU o una cuenta de Azure pagada, así que lo que se puede fijar aquí es la
   * **conexión**, que es justo lo que un refactor deja suelto sin que nada se ponga rojo.
   *
   * Son dos conexiones y las dos duelen si se sueltan:
   *
   * · Los idiomas salen de `translationTargetsOf` y de nadie más. Leer `request.translationTarget`
   *   aquí sería un segundo sitio decidiendo qué se traduce, y el día que discrepe de la función el
   *   trabajo correría con unos idiomas y la interfaz enseñaría otros.
   * · Los campos en singular los rellena `singularTranslationFields`. Escritos a mano volverían a
   *   apuntar al primer idioma de la lista aunque ése fuera el que falló, y la interfaz anterior a
   *   P1-05 anunciaría una traducción que no existe.
   */
  for (const archivo of ["local-job.ts", "azure-job.ts"]) {
    const codigo = codigoSinComentarios(
      await readFile(new URL(`../apps/desktop/src/${archivo}`, import.meta.url), "utf8")
    );
    assert.match(codigo, /translationTargetsOf\s*\(/u, `${archivo} ya no pide los idiomas a la función común`);
    assert.match(codigo, /runDesktopTranslations\s*\(/u, `${archivo} ya no traduce a la lista de idiomas`);
    assert.match(codigo, /singularTranslationFields\s*\(/u, `${archivo} rellena los campos en singular por su cuenta`);
    assert.doesNotMatch(
      codigo,
      /request\.translationTargets?\b/u,
      `${archivo} vuelve a decidir por su cuenta a qué idiomas se traduce`
    );
  }
});

test("abrir a revisar y la fila de la cola usan la separación con la que se compone", () => {
  // Un trabajo entregado en automático sobre un medio a 24 fps se compuso a 83 ms. Abrir el estudio
  // con los 80 del campo manual movería los OUT que ya se entregaron, y la fila de la cola enseñaría
  // 80 para un trabajo que va a salir a 83.
  const entregado = { minGapMs: 80, minGapMode: "automatic" as const, projectFrameRate: null };
  assert.equal(resolveRequestMinGapMs(entregado, { frameRate: 24 }), 83);
  assert.equal(
    resolveRequestMinGapMs({ ...entregado, minGapMode: "project-frame-rate", projectFrameRate: 24 }, { frameRate: 25 }),
    83
  );
  assert.equal(resolveRequestMinGapMs({ ...entregado, minGapMode: "manual", minGapMs: 120 }, { frameRate: 24 }), 120);
  // Sólo audio, trabajos anteriores a los modos y la fila que todavía no existe: sus milisegundos
  // de siempre, o el valor por defecto del compositor.
  assert.equal(resolveRequestMinGapMs(entregado, { frameRate: null }), 80);
  assert.equal(resolveRequestMinGapMs({ minGapMs: 80 }, { frameRate: 24 }), 80);
  assert.equal(resolveRequestMinGapMs(undefined, undefined), DEFAULT_SUBTITLE_CONFIG.minGapMs);
});

test("escribir los milisegundos en el editor de la cola cambia también el modo a manual", () => {
  const fila = { minGapMs: 80, minGapMode: "automatic" as const, projectFrameRate: null };
  const medio = { frameRate: 24 };
  assert.equal(resolveRequestMinGapMs(fila, medio), 83);
  const editada = { ...fila, ...manualMinGapPatch(120) };
  // Sin declarar el modo, los 120 escritos a mano se quedarían en la petición sin que nadie los
  // mirara: la cadencia del medio seguiría mandando y el archivo saldría a 83.
  assert.equal(resolveRequestMinGapMs(editada, medio), 120);
  assert.equal(editada.minGapMode, "manual");
});

test("la petición que arma la interfaz lleva el modo y la cadencia forzada, no sólo los milisegundos", () => {
  const base = { charactersPerLine: 42, maxLines: 2 };
  // Los milisegundos del control viajan, pero el que decide es el modo. Si sólo viajaran ellos, el
  // proceso principal leería una petición sin modo —que significa «no consultes la cadencia»— y el
  // selector quedaría pintado y sin efecto: 80 ms sobre un medio a 24.
  const automatico = minGapRequestFields({ minGapMs: 80, minGapMode: "automatic", projectFrameRate: null });
  assert.deepEqual(automatico, { minGapMs: 80, minGapMode: "automatic", projectFrameRate: null });
  assert.equal(subtitleConfigForJob({ ...base, ...automatico }, medioCon(cadenciaEntera(24)), 60_000).minGapMs, 83);
  // Y sin `projectFrameRate` en la petición, un medio a 25 daría 80: el usuario habría fijado 24 fps
  // en la interfaz para nada.
  const forzado = minGapRequestFields({ minGapMs: 80, minGapMode: "project-frame-rate", projectFrameRate: 24 });
  assert.equal(subtitleConfigForJob({ ...base, ...forzado }, medioCon(cadenciaEntera(25)), 60_000).minGapMs, 83);
});

test("la interfaz no vuelve a decidir la separación por su cuenta en ninguno de sus tres puntos", async () => {
  // Los tres puntos son lógica de una línea metida dentro del JSX, que no se puede ejercitar sin
  // montar React. Por eso viven en `queue.ts`, que sí se prueba; esto fija que los tres sigan
  // llamándola, porque devolver cualquiera de ellos a su versión anterior deja la suite en verde y
  // el archivo entregado con otra separación.
  const codigo = codigoSinComentarios(
    await readFile(new URL("../apps/ui/src/App.tsx", import.meta.url), "utf8")
  );
  assert.match(
    codigo,
    /minGapRequestFields\s*\(/u,
    "la petición nueva ya no lleva el modo y la cadencia forzada"
  );
  // Dos veces: una para abrir el estudio y otra para la fila de la cola. Se cuenta en vez de fijar
  // el nombre de cada variable, que es detalle de escritura y no de comportamiento.
  assert.ok(
    (codigo.match(/resolveRequestMinGapMs\s*\(/gu) ?? []).length >= 2,
    "el estudio o la fila de la cola dejaron de resolver la separación del trabajo"
  );
  assert.equal(
    (codigo.match(/manualMinGapPatch\s*\(/gu) ?? []).length,
    2,
    "el deslizador y el número del editor de la cola tienen que fijar el modo manual"
  );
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
    sourceUrl: null,
    frameRate: 24_000 / 1_001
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
    // La cadencia sobrevive a la ida y vuelta por SQLite sin redondearse a 24.
    assert.equal(restored[0]?.inspection.frameRate, 24_000 / 1_001);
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
    }],
    frameRate: { numerator: 24_000, denominator: 1_001, fps: 24_000 / 1_001, field: "avg_frame_rate" }
  };
  const desktop = toDesktopInspection(inspection);
  assert.equal(desktop.audioTracks[0]?.audioOrdinal, 0);
  assert.equal(desktop.audioTracks[0]?.isDefault, true);
  assert.equal(desktop.sourceType, "file");
  assert.equal(desktop.sourceUrl, null);
  assert.equal("streamIndex" in desktop.audioTracks[0]!, false);
  // El renderer recibe el número, no la fracción, y sin redondear a 24: 23,976 es el dato real.
  assert.equal(desktop.frameRate, 24_000 / 1_001);
  assert.equal(toDesktopInspection({ ...inspection, frameRate: null }).frameRate, null);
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

test("la marca de tiempo del registro se enseña legible y una ilegible no se convierte en basura", () => {
  // El archivo guarda UTC para que un registro que viaja por correo sea comparable entre husos; la
  // pantalla enseña la hora local porque «a las 15:42» es lo que el usuario recuerda del fallo.
  const enPantalla = formatJobLogTime("2026-08-10T15:42:07.000Z", "es");
  assert.notEqual(enPantalla, "2026-08-10T15:42:07.000Z");
  assert.match(enPantalla, /\d/u);
  // Con segundos, que es lo que distingue dos eventos del mismo minuto en un trabajo con reintentos.
  assert.notEqual(formatJobLogTime("2026-08-10T15:42:07.000Z", "es", true), enPantalla);
  // Un registro escrito por una versión futura debe seguir mirándose, no enseñar «Invalid Date».
  assert.equal(formatJobLogTime("no es una fecha", "es"), "no es una fecha");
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

test("la cadencia y sus modos están traducidos en los nueve idiomas", () => {
  const claves = [
    "minGapModeLabel", "minGapModeAutomatic", "minGapModeProjectFrameRate", "minGapModeManual",
    "projectFrameRateLabel", "exactProjectFrameRateAria", "framesPerSecondShort",
    "minGapFromMedia", "minGapFromProject", "frameRateUnknownWarning"
  ] as const;
  for (const option of UI_LANGUAGE_OPTIONS) {
    const copy = UI_COPY[option.value];
    for (const clave of claves) {
      assert.ok(copy[clave]?.trim().length > 0, `${option.value}.${clave} vacío`);
    }
    // Las frases con marcadores tienen que llevarlos: si un idioma pierde el {ms} o el {fps},
    // el usuario ve una frase a la que le falta justo el número que explica todo.
    for (const clave of ["minGapFromMedia", "minGapFromProject"] as const) {
      assert.ok(copy[clave].includes("{ms}"), `${option.value}.${clave} sin {ms}`);
      assert.ok(copy[clave].includes("{fps}"), `${option.value}.${clave} sin {fps}`);
    }
    // Admitir que no se conoce la cadencia es el mensaje que no puede quedarse en inglés.
    if (option.value !== "en") {
      assert.notEqual(copy.frameRateUnknownWarning, UI_COPY.en.frameRateUnknownWarning, `${option.value} sin traducir`);
      assert.notEqual(copy.minGapModeLabel, UI_COPY.en.minGapModeLabel, `${option.value} sin traducir`);
    }
  }
});

test("los formatos profesionales estan traducidos en los nueve idiomas", () => {
  // Misma red que el gestor de modelos: una clave que falte en un idioma sale como `undefined` en
  // la pantalla de quien lo use, y nadie prueba la aplicacion en coreano antes de entregarla.
  const referencia = Object.keys(EXPORT_UI_COPY.es).sort();
  assert.equal(UI_LANGUAGE_OPTIONS.length, 9);
  for (const option of UI_LANGUAGE_OPTIONS) {
    const copy = EXPORT_UI_COPY[option.value];
    assert.deepEqual(Object.keys(copy).sort(), referencia, `faltan textos de exportacion en ${option.value}`);
    for (const [clave, valor] of Object.entries(copy)) {
      assert.ok(valor.trim().length > 0, `${option.value}.${clave} esta vacio`);
    }
  }
});

test("las casillas de formatos profesionales dependen del SRT y de la cadencia", () => {
  /**
   * Dos estados imposibles que la interfaz tiene que IMPEDIR, no explicar despues:
   *
   * 1. Un formato profesional sin SRT. Se escriben a partir de el, asi que la validacion los
   *    rechaza — y enterarse al pulsar iniciar es enterarse en el peor momento. Encontrado
   *    probando la aplicacion de verdad el 24 de agosto de 2026: con TXT marcado se podia quitar
   *    el SRT y dejar TTML encendido.
   * 2. Un formato que la cadencia no admite: EBU-STL a 24 fps no existe.
   *
   * Se comprueba leyendo el codigo porque el punto que falla vive en el render de un componente que
   * esta suite no monta. Lo que fija es la CONEXION, que es lo que un refactor deja suelto.
   */
  const app = readFileSync(resolve(import.meta.dirname, "..", "apps/ui/src/App.tsx"), "utf8");
  for (const formato of ["formatosAdmitidos.ttml", "formatosAdmitidos.itt", "formatosAdmitidos.stl", "formatosAdmitidos.ass"]) {
    assert.ok(
      app.includes(`${formato} && exportSrt`),
      `${formato} tiene que apagarse tambien sin SRT, o la validacion rechazara la peticion al iniciar`
    );
  }
  // Y lo que se manda al proceso principal se filtra igual: la eleccion vieja no puede viajar
  // cuando el usuario cambia a un medio con otra cadencia.
  assert.ok(app.includes("exportStl: exportStl && formatosAdmitidos.stl"), "la peticion tiene que filtrarse");
  assert.ok(app.includes("deliveryFrameRate: resolvedMinGap.frameRate"), "viaja la cadencia de trabajo");
  // Y la pista de audio: P1-06 estuvo escrito y sin llamantes, que es el patron que este
  // proyecto ya pago dos veces (D-076 y D-081).
  assert.ok(app.includes("exportAudio,"), "la peticion tiene que llevar la pista de audio");
  assert.ok(app.includes("exportCopy.audioChannelHint"), "y avisar de que un canal suelto se recodifica");
});

/** El medio al que apunta `validRequest`, para que petición e inspección se correspondan. */
const inspeccionDeCola = {
  path: "G:\\media\\programa.mp4",
  filename: "programa.mp4",
  sizeBytes: 1_000,
  durationMs: 60_000,
  formatName: "mov,mp4",
  audioTracks: [{
    audioOrdinal: 0, codec: "aac", channels: 2, channelLayout: "stereo",
    sampleRate: 48_000, language: "es", title: "", isDefault: true
  }],
  sourceType: "file" as const,
  sourceUrl: null,
  frameRate: 25
};

test("pausar no marca fallo ni descarta, y el elemento sigue siendo ejecutable", () => {
  /**
   * La aceptacion de P1-01, comprobada sobre las funciones puras de la cola.
   *
   * `paused` no es un adorno de `pending`: los dos se pueden ejecutar, pero solo uno dice que hay
   * trabajo hecho detras. Esa distincion es la que sobrevive a cerrar la aplicacion y la que le dice
   * al usuario que iniciar la cola no va a repetir una hora de transcripcion.
   */
  const item = createExportQueueItem("uno", inspeccionDeCola, validRequest);
  const pausado = { ...item, status: "paused" as const };

  // No es un fallo: no lleva mensaje de error y no tiene resultado.
  assert.equal(pausado.error, "");
  assert.equal(pausado.result, null);

  // Y cuenta como pausado, no como pendiente ni como fallido.
  const cuentas = exportQueueCounts([item, pausado]);
  assert.equal(cuentas.pending, 1);
  assert.equal(cuentas.paused, 1);
  assert.equal(cuentas.failed, 0);

  /**
   * Editar un pausado lo devuelve a pendiente, y eso es correcto: cambiar la peticion invalida los
   * bloques ya calculados —se transcribio con otros ajustes— asi que seguir donde se quedo mezclaria
   * dos trabajos distintos en un mismo archivo.
   */
  const editado = replaceExportQueueItemRequest(pausado, { ...validRequest, charactersPerLine: 30 });
  assert.equal(editado.status, "pending");
});

test("la cola ejecuta los pausados igual que los pendientes", async () => {
  // Reanudar es volver a darle a empezar: si el motor de la cola se saltara los pausados, el usuario
  // veria el boton activo y no pasaria nada.
  const ejecutados: string[] = [];
  const items = [
    { ...createExportQueueItem("a", inspeccionDeCola, validRequest), status: "paused" as const },
    createExportQueueItem("b", inspeccionDeCola, validRequest)
  ];
  await runSequentialExportQueue(items, async (item) => {
    ejecutados.push(item.id);
    return { jobId: item.id } as never;
  });
  assert.deepEqual(ejecutados, ["a", "b"]);
});

test("una pausa sobrevive a cerrar la aplicacion; un trabajo a medias no", async () => {
  /**
   * La otra mitad de la aceptacion de P1-01, y la que de verdad cuesta: **sobrevivir a un reinicio**.
   *
   * Son dos reglas distintas y por eso van juntas en una prueba:
   *
   * · `running` vuelve a `pending` al abrir, porque un trabajo que estaba corriendo cuando el
   *   proceso murio no esta corriendo ahora: dejarlo en `running` seria una fila que nadie mueve.
   * · `paused` se queda `paused`, porque el usuario lo pidio. Devolverlo a `pending` no perderia
   *   trabajo --los checkpoints siguen ahi-- pero si perderia la informacion de que hubo una pasada
   *   anterior, que es justo lo que se mira al volver a abrir la aplicacion al dia siguiente.
   */
  const root = await mkdtemp(join(tmpdir(), "sincro-pausa-"));
  try {
    const opciones = { artifactRoot: join(root, "artifacts"), fallbackOutputRoot: join(root, "output") };
    const ruta = join(root, "queue.sqlite");
    const inspeccion = { ...inspeccionDeCola, path: join(root, "programa.mp4") };
    const peticion = { ...validRequest, sourcePath: inspeccion.path };

    const primera = new DesktopJobStore(ruta, opciones);
    primera.saveQueue([
      { id: "pausado", inspection: inspeccion, request: peticion, status: "paused", result: null, error: "" },
      { id: "corriendo", inspection: inspeccion, request: peticion, status: "running", result: null, error: "" },
      { id: "pendiente", inspection: inspeccion, request: peticion, status: "pending", result: null, error: "" }
    ]);
    primera.close();

    // Se abre de cero, como al arrancar la aplicacion al dia siguiente.
    const segunda = new DesktopJobStore(ruta, opciones);
    const recuperada = segunda.loadQueue();
    segunda.close();

    assert.deepEqual(
      recuperada.map((item) => [item.id, item.status]),
      [["pausado", "paused"], ["corriendo", "pending"], ["pendiente", "pending"]]
    );
    // Y no se convirtio en un fallo por el camino: sin mensaje de error, como lo guardo el usuario.
    assert.equal(recuperada.find((item) => item.id === "pausado")?.error, "");
  } finally {
    // El borrado se perdona: en Windows el `.sqlite` sigue retenido un instante después de cerrarlo
    // —esta prueba abre DOS almacenes sobre el mismo archivo— y un temporal que sobreviva no invalida
    // lo que se acaba de medir. Fallar aquí escondería el resultado detrás de un EBUSY.
    await rm(root, { recursive: true, force: true }).catch(() => undefined);
  }
});

/** Un almacén de cola sobre una raíz temporal, con la petición y el medio ya cuadrados. */
function colaDePrueba(root: string) {
  const outputDirectory = join(root, "output");
  const artifactDirectory = join(root, "artifacts", "trabajo");
  const inspection = { ...inspeccionDeCola, path: join(root, "programa.mp4") };
  return {
    outputDirectory,
    artifactDirectory,
    inspection,
    databasePath: join(root, "queue.sqlite"),
    options: { artifactRoot: join(root, "artifacts"), fallbackOutputRoot: outputDirectory },
    request: { ...validRequest, sourcePath: inspection.path },
    base: {
      jobId: "trabajo",
      provider: "local" as const,
      artifactDirectory,
      outputDirectory,
      outputFormat: "both" as const,
      srtPath: join(outputDirectory, "programa.srt"),
      textPath: join(outputDirectory, "programa.txt"),
      normalizedPath: join(artifactDirectory, "normalized.json"),
      translatedSrtPath: null,
      translatedTextPath: null,
      embeddedVideoPath: null,
      translationTarget: null,
      translationElapsedMs: 0,
      durationSeconds: 60,
      elapsedMs: 1_000,
      peakVramMiB: 100,
      wordCount: 10,
      cueCount: 2,
      warningCount: 0,
      wordsOutsideSpeech: 0,
      estimatedCostUsd: 0
    }
  };
}

test("la cola conserva los idiomas de un trabajo y deriva de ellos los campos en singular", async () => {
  /**
   * P1-05 en el almacén. Lo que fija esta prueba es que **la lista manda**: los campos en singular se
   * derivan de ella y no se aceptan tal como vengan. Aquí llegan en desacuerdo a propósito —el
   * singular anuncia una traducción al alemán que en la lista aparece como fallida— y una fila que
   * dijera las dos cosas a la vez no se puede comprobar desde ninguna de las dos.
   */
  const root = await mkdtemp(join(tmpdir(), "sincro-idiomas-"));
  const cola = colaDePrueba(root);
  try {
    const result: DesktopJobResult = {
      ...cola.base,
      translatedSrtPath: join(cola.outputDirectory, "programa.de.srt"),
      translationTarget: "de",
      translationElapsedMs: 999,
      translations: [
        {
          targetLanguage: "de",
          srtPath: null,
          textPath: null,
          elapsedMs: 0,
          model: null,
          profile: null,
          fallbackReason: null,
          failure: "translation_oom"
        },
        {
          targetLanguage: "fr",
          srtPath: join(cola.outputDirectory, "programa.fr.srt"),
          textPath: join(cola.outputDirectory, "programa.fr.txt"),
          elapsedMs: 4_200,
          model: "tencent/Hy-MT2-1.8B",
          profile: "fast",
          fallbackReason: null,
          failure: null
        }
      ]
    };
    const primera = new DesktopJobStore(cola.databasePath, cola.options);
    primera.saveQueue([{
      id: "trabajo",
      inspection: cola.inspection,
      request: { ...cola.request, translationTarget: "de", translationTargets: ["de", "fr"] },
      status: "completed",
      result,
      error: ""
    }]);
    primera.close();

    const segunda = new DesktopJobStore(cola.databasePath, cola.options);
    const recuperado = segunda.loadQueue()[0]!;
    segunda.close();

    // Los idiomas pedidos sobreviven en la petición, en el orden en que los eligió el usuario.
    assert.deepEqual(recuperado.request.translationTargets, ["de", "fr"]);
    // Y la lista del resultado entera, con el fallo del alemán dentro: su motivo es lo que permite
    // decidir si se reintenta, y perderlo al guardar sería descartarlo en silencio.
    assert.deepEqual(
      recuperado.result?.translations?.map((entrada) => [entrada.targetLanguage, entrada.failure]),
      [["de", "translation_oom"], ["fr", null]]
    );
    // El singular sale de la primera que salió bien, no de lo que traía escrito.
    assert.equal(recuperado.result?.translationTarget, "fr");
    assert.ok(recuperado.result?.translatedSrtPath?.endsWith("programa.fr.srt"));
    assert.equal(recuperado.result?.translationElapsedMs, 4_200);
    assert.equal(recuperado.result?.translationModel, "tencent/Hy-MT2-1.8B");
  } finally {
    await rm(root, { recursive: true, force: true }).catch(() => undefined);
  }
});

test("una traducción guardada que no vale se descarta sola y no se lleva la fila entera", async () => {
  /**
   * `#readItems` se salta la fila que no valida, y con ella la carpeta reanudable de un trabajo de
   * una hora. Así que una entrada rota de la lista **no puede lanzar**: se cae ella y el resto del
   * trabajo sigue. Es lo mismo que ya se hace con otros campos guardados.
   */
  const root = await mkdtemp(join(tmpdir(), "sincro-idiomas-rotos-"));
  const cola = colaDePrueba(root);
  try {
    const result = {
      ...cola.base,
      translations: [
        null,
        "fr",
        { targetLanguage: "klingon", srtPath: null, textPath: null, elapsedMs: 0, model: null, profile: null, fallbackReason: null, failure: null },
        // Una ruta fuera de la carpeta de salida: se descarta el idioma entero, porque anunciarla
        // sería enseñar como entrega un archivo que está en cualquier otro sitio del disco.
        { targetLanguage: "fr", srtPath: join(root, "fuera", "programa.fr.srt"), textPath: null, elapsedMs: 1, model: null, profile: null, fallbackReason: null, failure: null },
        { targetLanguage: "da", srtPath: join(cola.outputDirectory, "programa.da.srt"), textPath: null, elapsedMs: 7, model: null, profile: "fast", fallbackReason: null, failure: null }
      ]
    } as unknown as DesktopJobResult;
    const primera = new DesktopJobStore(cola.databasePath, cola.options);
    primera.saveQueue([{
      id: "trabajo",
      inspection: cola.inspection,
      request: cola.request,
      status: "completed",
      result,
      error: ""
    }]);
    primera.close();

    const segunda = new DesktopJobStore(cola.databasePath, cola.options);
    const recuperada = segunda.loadQueue();
    segunda.close();

    // La fila sigue ahí: es lo que estaba en juego.
    assert.deepEqual(recuperada.map((item) => item.id), ["trabajo"]);
    assert.deepEqual(
      recuperada[0]?.result?.translations?.map((entrada) => entrada.targetLanguage),
      ["da"]
    );
    assert.equal(recuperada[0]?.result?.translationTarget, "da");
  } finally {
    await rm(root, { recursive: true, force: true }).catch(() => undefined);
  }
});

test("un resultado guardado antes de los varios idiomas se lee igual y no se le inventa la lista", async () => {
  /**
   * La invariante 10 vista desde el resultado: lo que se guardó ayer con un idioma tiene que seguir
   * viéndose hoy. El almacén **no le añade la lista**: derivarla es cosa de quien lo lee, con
   * `translationOutcomesOf`, y escribirla aquí sería meter en la base de datos del usuario un dato
   * que él nunca produjo.
   */
  const root = await mkdtemp(join(tmpdir(), "sincro-idioma-viejo-"));
  const cola = colaDePrueba(root);
  try {
    const primera = new DesktopJobStore(cola.databasePath, cola.options);
    primera.saveQueue([{
      id: "trabajo",
      inspection: cola.inspection,
      request: { ...cola.request, translationTarget: "en" },
      status: "completed",
      result: {
        ...cola.base,
        translatedSrtPath: join(cola.outputDirectory, "programa.en.srt"),
        translatedTextPath: join(cola.outputDirectory, "programa.en.txt"),
        translationTarget: "en",
        translationElapsedMs: 3_100,
        translationModel: "facebook/m2m100_418M"
      },
      error: ""
    }]);
    primera.close();

    const segunda = new DesktopJobStore(cola.databasePath, cola.options);
    const recuperado = segunda.loadQueue()[0]!;
    segunda.close();

    assert.equal(recuperado.result?.translations, undefined);
    assert.equal(recuperado.result?.translationTarget, "en");
    assert.equal(recuperado.result?.translationElapsedMs, 3_100);
    // Y quien sí sabe leer la forma nueva ve un idioma, no ninguno: es la mitad de la compatibilidad
    // que mira hacia atrás.
    assert.deepEqual(
      translationOutcomesOf(recuperado.result!).map((entrada) => [entrada.targetLanguage, entrada.failure]),
      [["en", null]]
    );
    assert.deepEqual(translationTargetsOf(recuperado.request), ["en"]);
  } finally {
    await rm(root, { recursive: true, force: true }).catch(() => undefined);
  }
});
