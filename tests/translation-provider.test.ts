import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  HY_MT_FAST_MODEL,
  HY_MT_QUALITY_MODEL,
  LocalTranslationProvider,
  M2M100_COMPATIBILITY_MODEL,
  requestedTargetLanguages,
  resolveLocalTranslationRuntime,
  type LocalTranslationRequest
} from "../packages/providers/src/translation.js";

/** Lo que el proveedor le manda al worker por la entrada estándar, tal cual lo lee la prueba. */
interface WorkerCall {
  texts: string[];
  source_language: string;
  target_language: string;
  target_languages: string[];
  model: string;
  backend: string;
}

/**
 * Escribe un worker falso y le pone un registro de llamadas.
 *
 * El registro no es adorno: la promesa de esta tanda es **una sola carga del modelo para N idiomas**,
 * y sin contar arranques una prueba no puede distinguir eso de N procesos que casualmente devuelven
 * lo mismo.
 */
async function workerFalso(directory: string, cuerpo: string): Promise<{ worker: string; log: string }> {
  const worker = join(directory, "fake-translator.mjs");
  const log = join(directory, "llamadas.jsonl");
  await writeFile(worker, `
    import { appendFileSync } from "node:fs";
    process.stdin.setEncoding("utf8");
    let input = "";
    process.stdin.on("data", chunk => input += chunk);
    process.stdin.on("end", () => {
      const request = JSON.parse(input.trim());
      appendFileSync(${JSON.stringify(log)}, JSON.stringify(request) + "\\n");
      const emit = (payload) => process.stdout.write(JSON.stringify(payload) + "\\n");
      const languages = request.target_languages ?? [request.target_language];
      const traducir = (language, text) => language.toUpperCase() + ":" + text;
      const entrada = (language, extra) => Object.assign({
        targetLanguage: language,
        translations: request.texts.map(text => traducir(language, text)),
        elapsedMs: 5,
        peakVramMiB: 512,
        model: request.model,
        backend: request.backend,
        profile: request.profile,
        fallbackReason: null,
        resumedItems: 1
      }, extra ?? {});
      ${cuerpo}
    });
  `, "utf8");
  return { worker, log };
}

async function llamadas(log: string): Promise<WorkerCall[]> {
  const crudo = await readFile(log, "utf8").catch(() => "");
  return crudo.split(/\r?\n/u).filter((line) => line.trim()).map((line) => JSON.parse(line) as WorkerCall);
}

/** Indexar con `noUncheckedIndexedAccess` da `T | undefined`; esto falla la prueba en vez de arrastrarlo. */
function exigir<T>(value: T | undefined | null, motivo: string): T {
  if (value === undefined || value === null) throw new Error(motivo);
  return value;
}

test("selecciona Hy-MT3 según perfil, VRAM e idiomas compatibles", () => {
  assert.equal(
    resolveLocalTranslationRuntime("auto", "es", "en", { totalMiB: 8_192, freeMiB: 7_000 }).model,
    HY_MT_QUALITY_MODEL
  );
  assert.equal(
    resolveLocalTranslationRuntime("auto", "es", "en", { totalMiB: 6_000, freeMiB: 5_000 }).model,
    HY_MT_FAST_MODEL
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

test("los idiomas pedidos salen de una sola función, en orden y sin repetidos", () => {
  // Sin lista manda el singular: es lo que trae un trabajo encolado antes de que existiera la lista.
  assert.deepEqual(requestedTargetLanguages({ targetLanguage: "en" }), ["en"]);
  // Con lista manda la lista, aunque el singular diga otra cosa.
  assert.deepEqual(
    requestedTargetLanguages({ targetLanguage: "en", targetLanguages: ["fr", "de", "en"] }),
    ["fr", "de", "en"]
  );
  // El orden es el del usuario. Que luego los idiomas se agrupen por modelo es cosa de más abajo:
  // esta función devuelve lo que se pidió, no el orden en que se va a ejecutar.
  assert.deepEqual(
    requestedTargetLanguages({ targetLanguage: "pt", targetLanguages: ["pt", "en", "pt", "en", "fr"] }),
    ["pt", "en", "fr"]
  );
  /**
   * Una lista vacía **sí** es «ningún idioma», y ausente es «no me consta».
   *
   * Esto afirmaba lo contrario, y con ello el paquete y la aplicación daban respuestas distintas a la
   * misma pregunta: `translationTargetsOf` devolvía `[]` donde aquí salía `["de"]`. Hoy no hay camino
   * vivo que lo dispare, pero `translateAll` es API pública y la contradicción ya estaba escrita.
   */
  assert.deepEqual(requestedTargetLanguages({ targetLanguage: "de", targetLanguages: [] }), []);
  // Ausente sigue cayendo al singular, que es lo que trae un trabajo encolado antes de P1-05.
  assert.deepEqual(requestedTargetLanguages({ targetLanguage: "de" }), ["de"]);
});

test("consume el protocolo JSONL del traductor y conserva orden y métricas", async () => {
  const directory = await mkdtemp(join(tmpdir(), "sincro-translation-test-"));
  const { worker, log } = await workerFalso(directory, `
    emit({type:"progress",stage:"translating",fraction:0.5,detail:"1/2",targetLanguage:languages[0]});
    emit({type:"result",result:{results:languages.map(language => entrada(language))}});
  `);
  try {
    const events: string[] = [];
    const idiomas: (string | undefined)[] = [];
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
      onProgress: (event) => { events.push(event.stage); idiomas.push(event.targetLanguage); }
    });
    assert.deepEqual(result.translations, ["EN:uno", "EN:dos"]);
    assert.equal(result.resumedItems, 1);
    assert.equal(result.model, HY_MT_QUALITY_MODEL);
    assert.equal(result.backend, "hy-mt2");
    assert.equal(result.profile, "auto");
    assert.ok((result.peakVramMiB ?? 0) >= 512);
    assert.deepEqual(events, ["translating"]);
    assert.deepEqual(idiomas, ["en"]);
    // El singular sigue saliendo por el tubo: un worker anterior a los varios idiomas lo necesita.
    const call = exigir((await llamadas(log))[0], "el worker no llegó a arrancar");
    assert.equal(call.target_language, "en");
    assert.deepEqual(call.target_languages, ["en"]);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("traduce a dos idiomas seguidos en un solo proceso, en el orden pedido", async () => {
  const directory = await mkdtemp(join(tmpdir(), "sincro-translation-varios-"));
  const { worker, log } = await workerFalso(directory, `
    for (const language of languages) {
      emit({type:"progress",stage:"translating",fraction:1,detail:"cue 2/2",targetLanguage:language});
    }
    emit({type:"result",result:{results:languages.map(language => entrada(language))}});
  `);
  try {
    const avance: { stage: string; targetLanguage: string | undefined }[] = [];
    const provider = new LocalTranslationProvider({
      pythonPath: process.execPath,
      workerPath: worker,
      gpuMemory: { totalMiB: 8_192, freeMiB: 7_000 }
    });
    const outcomes = await provider.translateAll({
      texts: ["uno", "dos"],
      sourceLanguage: "es",
      targetLanguage: "en",
      targetLanguages: ["en", "fr"],
      artifactDirectory: directory,
      onProgress: (event) => avance.push({ stage: event.stage, targetLanguage: event.targetLanguage })
    });

    assert.deepEqual(outcomes.map((outcome) => outcome.targetLanguage), ["en", "fr"]);
    assert.deepEqual(exigir(outcomes[0]?.result, "faltó el inglés").translations, ["EN:uno", "EN:dos"]);
    assert.deepEqual(exigir(outcomes[1]?.result, "faltó el francés").translations, ["FR:uno", "FR:dos"]);
    assert.equal(outcomes[0]?.error, null);
    assert.equal(outcomes[1]?.error, null);
    // El avance identifica el idioma: «cue 2/2» sin idioma no le dice nada a quien pidió dos.
    assert.deepEqual(avance, [
      { stage: "translating", targetLanguage: "en" },
      { stage: "translating", targetLanguage: "fr" }
    ]);
    // Un proceso, una carga del modelo: eso es lo que se estaba comprando con todo esto.
    const registradas = await llamadas(log);
    assert.equal(registradas.length, 1);
    const call = exigir(registradas[0], "el worker no llegó a arrancar");
    assert.deepEqual(call.target_languages, ["en", "fr"]);
    assert.equal(call.target_language, "en");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("un idioma que falla no se lleva por delante al que sí salió", async () => {
  const directory = await mkdtemp(join(tmpdir(), "sincro-translation-parcial-"));
  const { worker, log } = await workerFalso(directory, `
    emit({type:"error",targetLanguage:"fr",code:"translation_oom",error:"la GPU se quedó sin memoria"});
    emit({type:"result",result:{results:[entrada("en")]}});
  `);
  try {
    const provider = new LocalTranslationProvider({
      pythonPath: process.execPath,
      workerPath: worker,
      gpuMemory: { totalMiB: 8_192, freeMiB: 7_000 }
    });
    const outcomes = await provider.translateAll({
      texts: ["uno"],
      sourceLanguage: "es",
      targetLanguage: "en",
      targetLanguages: ["en", "fr"],
      profile: "auto",
      artifactDirectory: directory
    });

    assert.deepEqual(exigir(outcomes[0]?.result, "el inglés tenía que salir").translations, ["EN:uno"]);
    assert.equal(outcomes[0]?.error, null);
    // El fallo vuelve atado a su idioma, con el código del worker, y no como excepción de la llamada.
    assert.equal(outcomes[1]?.targetLanguage, "fr");
    assert.equal(outcomes[1]?.result, null);
    assert.equal(outcomes[1]?.code, "translation_oom");
    assert.match(outcomes[1]?.error ?? "", /memoria/u);
    // Y un fallo de UN idioma no dispara el reintento con el modelo pequeño: eso es para cuando no
    // arranca el proceso entero. Si lo disparara, el inglés ya traducido se volvería a traducir.
    assert.equal((await llamadas(log)).length, 1);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("los idiomas que el worker se saltó vuelven como fallo suyo, no como silencio", async () => {
  const directory = await mkdtemp(join(tmpdir(), "sincro-translation-faltantes-"));
  const { worker, log } = await workerFalso(directory, `
    emit({type:"result",result:{results:[entrada("en")]}});
  `);
  try {
    const provider = new LocalTranslationProvider({
      pythonPath: process.execPath,
      workerPath: worker,
      gpuMemory: { totalMiB: 8_192, freeMiB: 7_000 }
    });
    const outcomes = await provider.translateAll({
      texts: ["uno"],
      sourceLanguage: "es",
      targetLanguage: "en",
      targetLanguages: ["en", "fr", "de"],
      artifactDirectory: directory
    });

    // Se devuelve una entrada por idioma PEDIDO, no por idioma contestado: quien pidió tres tiene
    // derecho a ver qué pasó con los tres.
    assert.deepEqual(outcomes.map((outcome) => outcome.targetLanguage), ["en", "fr", "de"]);
    assert.ok(outcomes[0]?.result);
    for (const outcome of [outcomes[1], outcomes[2]]) {
      assert.equal(outcome?.result, null);
      assert.match(outcome?.error ?? "", /no devolvió este idioma/u);
    }
    assert.equal((await llamadas(log)).length, 1);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("un idioma que nadie pidió no se cuela en el resultado ni en el avance", async () => {
  const directory = await mkdtemp(join(tmpdir(), "sincro-translation-intruso-"));
  const { worker } = await workerFalso(directory, `
    emit({type:"progress",stage:"translating",fraction:0.5,detail:"intruso",targetLanguage:"pt"});
    emit({type:"result",result:{results:[entrada("en"), entrada("pt")]}});
  `);
  try {
    const idiomas: (string | undefined)[] = [];
    const provider = new LocalTranslationProvider({
      pythonPath: process.execPath,
      workerPath: worker,
      gpuMemory: { totalMiB: 8_192, freeMiB: 7_000 }
    });
    const outcomes = await provider.translateAll({
      texts: ["uno"],
      sourceLanguage: "es",
      targetLanguage: "en",
      targetLanguages: ["en"],
      artifactDirectory: directory,
      onProgress: (event) => idiomas.push(event.targetLanguage)
    });

    // Traducir a portugués sin que nadie lo pidiera acabaría en un archivo `.pt.srt` que el usuario
    // no encargó: se descarta.
    assert.equal(outcomes.length, 1);
    assert.equal(exigir(outcomes[0], "faltó el único idioma pedido").targetLanguage, "en");
    assert.deepEqual(exigir(outcomes[0]?.result, "faltó el inglés").translations, ["EN:uno"]);
    // Y el avance de un idioma ajeno no se le cuelga al que sí se pidió: llega sin etiqueta.
    assert.deepEqual(idiomas, [undefined]);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("la forma vieja de un solo idioma sigue entendiéndose", async () => {
  const directory = await mkdtemp(join(tmpdir(), "sincro-translation-vieja-"));
  const { worker } = await workerFalso(directory, `
    // Sin lista y sin etiqueta: exactamente lo que contesta el worker anterior a esta tanda.
    emit({type:"progress",stage:"translating",fraction:1,detail:"cue 1/1"});
    emit({type:"result",result:entrada(request.target_language)});
  `);
  try {
    const idiomas: (string | undefined)[] = [];
    const provider = new LocalTranslationProvider({
      pythonPath: process.execPath,
      workerPath: worker,
      gpuMemory: { totalMiB: 8_192, freeMiB: 7_000 }
    });
    const petition: LocalTranslationRequest = {
      texts: ["uno"],
      sourceLanguage: "es",
      targetLanguage: "en",
      artifactDirectory: directory,
      onProgress: (event) => { idiomas.push(event.targetLanguage); }
    };

    const result = await provider.translate({ ...petition });
    assert.deepEqual(result.translations, ["EN:uno"]);
    // Un solo idioma y un mensaje sin etiquetar: no hay ambigüedad, así que se rellena.
    assert.deepEqual(idiomas, ["en"]);

    const outcomes = await provider.translateAll({ ...petition });
    assert.equal(outcomes.length, 1);
    assert.equal(exigir(outcomes[0], "faltó el resultado").targetLanguage, "en");
    assert.deepEqual(exigir(outcomes[0]?.result, "faltó el inglés").translations, ["EN:uno"]);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("los idiomas se agrupan por modelo: dos cargas como mucho, y el orden es el del usuario", async () => {
  const directory = await mkdtemp(join(tmpdir(), "sincro-translation-grupos-"));
  const { worker, log } = await workerFalso(directory, `
    emit({type:"result",result:{results:languages.map(language => entrada(language))}});
  `);
  try {
    const provider = new LocalTranslationProvider({
      pythonPath: process.execPath,
      workerPath: worker,
      gpuMemory: { totalMiB: 8_192, freeMiB: 7_000 }
    });
    // "af" no está en la lista de idiomas que se mandan a Hy-MT3 y cae a M2M100; "en" y "fr" sí están.
    const outcomes = await provider.translateAll({
      texts: ["uno"],
      sourceLanguage: "es",
      targetLanguage: "en",
      targetLanguages: ["en", "af", "fr"],
      artifactDirectory: directory
    });

    // El resultado va en el orden que pidió el usuario, no en el orden en que corrieron los modelos.
    assert.deepEqual(outcomes.map((outcome) => outcome.targetLanguage), ["en", "af", "fr"]);
    for (const outcome of outcomes) assert.ok(outcome.result, `faltó ${outcome.targetLanguage}`);

    const registradas = await llamadas(log);
    assert.equal(registradas.length, 2);
    const hyMt2 = exigir(
      registradas.find((call) => call.model === HY_MT_QUALITY_MODEL),
      "no arrancó el proceso de Hy-MT3"
    );
    const m2m100 = exigir(
      registradas.find((call) => call.model === M2M100_COMPATIBILITY_MODEL),
      "no arrancó el proceso de M2M100"
    );
    // Dos procesos porque son dos modelos, no porque sean tres idiomas.
    assert.deepEqual(hyMt2.target_languages, ["en", "fr"]);
    assert.deepEqual(m2m100.target_languages, ["af"]);
    assert.equal(exigir(outcomes[1]?.result, "faltó el afrikáans").fallbackReason?.includes("M2M100"), true);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("el perfil automático reintenta con Hy-MT3 1.8B si el 7B no puede cuantizarse", async () => {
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
    assert.equal(result.model, HY_MT_FAST_MODEL);
    assert.deepEqual(result.translations, ["FAST:hola"]);
    assert.match(result.fallbackReason ?? "", /7B/u);
    assert.ok(details.some((detail) => detail.includes("1.8B")));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("el fallo de un modelo no borra lo que ya tradujo el otro", async () => {
  const directory = await mkdtemp(join(tmpdir(), "sincro-translation-grupo-roto-"));
  const { worker } = await workerFalso(directory, `
    // M2M100 no arranca; Hy-MT3 sí. El error no lleva idioma: es del proceso, no de un idioma.
    if (request.model.includes("m2m100")) {
      emit({type:"error",error:"no se pudo cargar el modelo de compatibilidad"});
      process.exitCode = 1;
      return;
    }
    emit({type:"result",result:{results:languages.map(language => entrada(language))}});
  `);
  try {
    const provider = new LocalTranslationProvider({
      pythonPath: process.execPath,
      workerPath: worker,
      gpuMemory: { totalMiB: 8_192, freeMiB: 7_000 }
    });
    const outcomes = await provider.translateAll({
      texts: ["uno"],
      sourceLanguage: "es",
      targetLanguage: "en",
      targetLanguages: ["af", "en"],
      artifactDirectory: directory
    });

    assert.deepEqual(outcomes.map((outcome) => outcome.targetLanguage), ["af", "en"]);
    assert.equal(outcomes[0]?.result, null);
    assert.match(outcomes[0]?.error ?? "", /compatibilidad/u);
    // Y el inglés, que iba por el otro modelo, sigue entregándose.
    assert.deepEqual(exigir(outcomes[1]?.result, "el inglés tenía que salir").translations, ["EN:uno"]);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
