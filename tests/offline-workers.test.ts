import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { DESKTOP_ERROR_CODES, errorCodeFromWorker } from "../apps/desktop/src/errors.js";
import { LocalAsrProvider } from "../packages/providers/src/local.js";
import {
  HY_MT2_FAST_MODEL,
  HY_MT2_QUALITY_MODEL,
  LocalTranslationProvider,
  M2M100_COMPATIBILITY_MODEL,
  resolveLocalTranslationRuntime,
  translationModelChoices
} from "../packages/providers/src/translation.js";
import { workerEnvironment } from "../packages/providers/src/worker-environment.js";
import { LOCAL_TRANSLATION_PROFILES } from "../packages/translation-core/src/index.js";

/**
 * D-099: los workers cargan los modelos del disco, sin red y sin credenciales.
 *
 * Lo encontró una persona el 26 de noviembre de 2026: su token de Hugging Face —uno de sesión, de
 * los que caducan a los 30 días— había vencido hacía 68, y el Hub contestaba 401 a todo, también a
 * los modelos públicos. Los cinco modelos del catálogo fallaban a la vez, con un «Repository Not
 * Found» en inglés sobre modelos que estaban enteros en el disco. Con la red cortada cargaron los
 * cinco sin tocar nada más.
 */

/** Igual que en las demás pruebas de cableado: un comentario que nombre algo no es usarlo. */
function codigoSinComentarios(fuente: string): string {
  return fuente.replace(/\/\*[\s\S]*?\*\//gu, " ").replace(/\/\/[^\n]*/gu, " ");
}

/** Pone una variable para una prueba y la devuelve como estaba, exista o no. */
async function conVariable<T>(nombre: string, valor: string, cuerpo: () => Promise<T>): Promise<T> {
  const antes = process.env[nombre];
  process.env[nombre] = valor;
  try {
    return await cuerpo();
  } finally {
    if (antes === undefined) delete process.env[nombre];
    else process.env[nombre] = antes;
  }
}

/** Lo que un worker falso cuenta de su propio entorno. */
const ENTORNO_VISTO = `JSON.stringify({
  offline: process.env.HF_HUB_OFFLINE ?? null,
  transformersOffline: process.env.TRANSFORMERS_OFFLINE ?? null,
  token: process.env.HF_TOKEN ?? null,
  tokenAntiguo: process.env.HUGGING_FACE_HUB_TOKEN ?? null,
  hfHome: process.env.HF_HOME ?? null,
  utf8: process.env.PYTHONUTF8 ?? null
})`;

test("el entorno de un worker corta la red y no lleva credenciales", () => {
  const base = {
    PATH: "C:\\Windows",
    HF_TOKEN: "hf_unacredencialquenodebeviajar",
    HUGGING_FACE_HUB_TOKEN: "hf_elnombreantiguodelamisma",
    HF_HOME: "D:\\modelos"
  };
  const entorno = workerEnvironment(base);
  assert.equal(entorno.HF_HUB_OFFLINE, "1");
  // El nombre antiguo también: el motor admite un rango de `transformers`, no una versión fija.
  assert.equal(entorno.TRANSFORMERS_OFFLINE, "1");
  assert.equal(entorno.HF_TOKEN, undefined, "un proceso sin red no necesita la credencial");
  assert.equal(entorno.HUGGING_FACE_HUB_TOKEN, undefined);
  assert.equal(entorno.HF_HOME, "D:\\modelos", "la caché que se pidió se respeta");
  assert.equal(entorno.PATH, "C:\\Windows", "el resto del entorno pasa tal cual");
  assert.equal(entorno.PYTHONUTF8, "1");
  // Y no toca el entorno que le dieron: es el del proceso principal.
  assert.equal(base.HF_TOKEN, "hf_unacredencialquenodebeviajar");
  assert.ok(workerEnvironment({}).HF_HOME, "sin caché pedida se usa la de siempre");
});

test("el worker de transcripción nace sin red y sin el token, aunque el proceso lo tenga", async () => {
  // Por comportamiento y no leyendo el código: lo que importa es lo que **recibe** el proceso
  // hijo, y una prueba que leyera `local.ts` pasaría igual con el entorno armado en otro sitio.
  const directory = await mkdtemp(join(tmpdir(), "sincro-sin-red-asr-"));
  const worker = join(directory, "worker-que-cuenta-su-entorno.mjs");
  await writeFile(worker, `
    process.stdin.setEncoding("utf8");
    let input = "";
    process.stdin.on("data", chunk => input += chunk);
    process.stdin.on("end", () => {
      const request = JSON.parse(input.trim());
      process.stdout.write(JSON.stringify({type:"result",result:{
        provider:"local",language:request.locale,text:${ENTORNO_VISTO},words:[{text:"x",startMs:0,endMs:500}],
        segments:[],speechIntervals:[{startMs:0,endMs:600}],
        metrics:{elapsedMs:1,peakVramMiB:1,estimatedCostUsd:0,stages:[]},metadata:{}
      }}) + "\\n");
    });
  `, "utf8");
  try {
    const resultado = await conVariable("HF_TOKEN", "hf_tokendelentornodedesarrollo", async () => {
      const provider = new LocalAsrProvider({ pythonPath: process.execPath, workerPath: worker, computeCapabilities: null });
      return provider.transcribe({
        audioPath: join(directory, "sin-uso.wav"),
        durationMs: 1_000,
        locale: "es-EC",
        artifactDirectory: directory
      });
    });
    const visto = JSON.parse(resultado.text) as Record<string, string | null>;
    assert.equal(visto.offline, "1", "el worker de transcripción salía a Hugging Face en cada trabajo");
    assert.equal(visto.transformersOffline, "1");
    assert.equal(visto.token, null, "la credencial llegó a un proceso que no la necesita");
    assert.equal(visto.utf8, "1", "el protocolo lleva español: sin esto se rompe en la consola de Windows");
    assert.ok(visto.hfHome, "sin HF_HOME el worker no encuentra la caché de la aplicación");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("el worker de traducción nace sin red y sin el token, aunque el proceso lo tenga", async () => {
  const directory = await mkdtemp(join(tmpdir(), "sincro-sin-red-mt-"));
  const worker = join(directory, "traductor-que-cuenta-su-entorno.mjs");
  await writeFile(worker, `
    process.stdin.setEncoding("utf8");
    let input = "";
    process.stdin.on("data", chunk => input += chunk);
    process.stdin.on("end", () => {
      const request = JSON.parse(input.trim());
      process.stdout.write(JSON.stringify({type:"result",result:{
        translations:[${ENTORNO_VISTO}],elapsedMs:1,peakVramMiB:1,
        model:request.model,backend:request.backend,profile:request.profile,fallbackReason:null,resumedItems:0
      }}) + "\\n");
    });
  `, "utf8");
  try {
    const resultado = await conVariable("HF_TOKEN", "hf_tokendelentornodedesarrollo", async () => {
      const provider = new LocalTranslationProvider({ pythonPath: process.execPath, workerPath: worker, gpuMemory: null });
      return provider.translate({
        texts: ["hola"],
        sourceLanguage: "es",
        targetLanguage: "en",
        profile: "fast",
        artifactDirectory: directory
      });
    });
    const visto = JSON.parse(resultado.translations[0] ?? "{}") as Record<string, string | null>;
    assert.equal(visto.offline, "1", "el traductor podía bajarse a escondidas un modelo de 16 GB");
    assert.equal(visto.transformersOffline, "1");
    assert.equal(visto.token, null);
    assert.equal(visto.tokenAntiguo, null);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

/**
 * Traductor falso cuyo 7B «no está en el disco»: contesta como el worker de verdad sin red.
 * Cuenta además qué modelos se pidieron, para ver si hubo reintento y con cuál.
 */
async function traductorSinElGrande(directory: string): Promise<{ worker: string; log: string }> {
  const worker = join(directory, "traductor-sin-7b.mjs");
  const log = join(directory, "pedidos.log");
  await writeFile(worker, `
    import { appendFileSync } from "node:fs";
    process.stdin.setEncoding("utf8");
    let input = "";
    process.stdin.on("data", chunk => input += chunk);
    process.stdin.on("end", () => {
      const request = JSON.parse(input.trim());
      appendFileSync(${JSON.stringify(log)}, request.model + "\\n");
      if (request.model.includes("7B")) {
        process.stdout.write(JSON.stringify({
          type:"error",code:"model_not_downloaded",
          error:"El modelo " + request.model + " no está descargado en este equipo. Descárgalo desde Configuración → Modelos."
        }) + "\\n");
        process.exitCode = 1;
        return;
      }
      process.stdout.write(JSON.stringify({type:"result",result:{
        translations:request.texts.map(text => "PEQUEÑO:" + text),elapsedMs:4,peakVramMiB:2048,
        model:request.model,backend:request.backend,profile:request.profile,fallbackReason:null,resumedItems:0
      }}) + "\\n");
    });
  `, "utf8");
  return { worker, log };
}

test("en automático, sin el 7B descargado se sigue con el 1.8B y se dice por qué", async () => {
  /**
   * Sin esto, quien bajó sólo el pequeño y tiene una GPU grande vería al automático elegir el 7B y
   * fallar. Antes de D-099 no pasaba porque el 7B se bajaba solo, a escondidas.
   *
   * El motivo tiene que ser el de verdad: «la GPU no pudo cargarlo» mandaría a la persona a cerrar
   * aplicaciones para liberar una memoria que no tiene nada que ver.
   */
  const directory = await mkdtemp(join(tmpdir(), "sincro-sin-7b-"));
  const { worker, log } = await traductorSinElGrande(directory);
  try {
    const avisos: string[] = [];
    const provider = new LocalTranslationProvider({
      pythonPath: process.execPath,
      workerPath: worker,
      gpuMemory: { totalMiB: 24_000, freeMiB: 20_000 }
    });
    const resultado = await provider.translate({
      texts: ["hola"],
      sourceLanguage: "es",
      targetLanguage: "en",
      profile: "auto",
      artifactDirectory: directory,
      onProgress: (event) => avisos.push(event.detail ?? "")
    });
    assert.equal(resultado.model, HY_MT2_FAST_MODEL);
    assert.deepEqual(resultado.translations, ["PEQUEÑO:hola"]);
    assert.deepEqual(
      readFileSync(log, "utf8").trim().split(/\r?\n/u),
      [HY_MT2_QUALITY_MODEL, HY_MT2_FAST_MODEL],
      "se pide el grande, falta, y se pide el pequeño: ni más intentos ni menos"
    );
    assert.match(resultado.fallbackReason ?? "", /no está descargado/u);
    assert.ok(avisos.some((aviso) => /no está descargado/u.test(aviso)), avisos.join(" | "));
    assert.ok(!avisos.some((aviso) => /GPU/u.test(aviso)), "un modelo ausente no es un problema de GPU");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("con el perfil de calidad elegido a mano, no se cambia de modelo a escondidas", async () => {
  // El reintento es del automático. Quien eligió «calidad» eligió el 7B, y darle el 1.8B sin
  // preguntar sería entregarle otra traducción que la que pidió. Falla, y con su código.
  const directory = await mkdtemp(join(tmpdir(), "sincro-calidad-sin-7b-"));
  const { worker, log } = await traductorSinElGrande(directory);
  try {
    const provider = new LocalTranslationProvider({
      pythonPath: process.execPath,
      workerPath: worker,
      gpuMemory: { totalMiB: 24_000, freeMiB: 20_000 }
    });
    const error = await provider.translate({
      texts: ["hola"],
      sourceLanguage: "es",
      targetLanguage: "en",
      profile: "quality",
      artifactDirectory: directory
    }).then(() => null, (reason: unknown) => reason);
    assert.ok(error instanceof Error, "tenía que fallar");
    assert.equal((error as Error & { code?: string }).code, "model_not_downloaded");
    assert.deepEqual(readFileSync(log, "utf8").trim().split(/\r?\n/u), [HY_MT2_QUALITY_MODEL]);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("los modelos que puede necesitar una traducción, por perfil", () => {
  const grande = { totalMiB: 24_000, freeMiB: 20_000 };
  const pequena = { totalMiB: 6_000, freeMiB: 5_000 };
  // Automático con GPU grande: vale cualquiera de los dos, porque si falta el 7B sigue con el 1.8B.
  assert.deepEqual(translationModelChoices("auto", "es", ["en"], grande), [[HY_MT2_QUALITY_MODEL, HY_MT2_FAST_MODEL]]);
  // Con GPU pequeña el automático ni mira el 7B: exigir «cualquiera» dejaría pasar a quien sólo
  // tiene el grande, que aquí no se usaría.
  assert.deepEqual(translationModelChoices("auto", "es", ["en"], pequena), [[HY_MT2_FAST_MODEL]]);
  assert.deepEqual(translationModelChoices("quality", "es", ["en"], grande), [[HY_MT2_QUALITY_MODEL]]);
  assert.deepEqual(translationModelChoices("fast", "es", ["en"], grande), [[HY_MT2_FAST_MODEL]]);
  assert.deepEqual(translationModelChoices("compatibility", "es", ["en"], grande), [[M2M100_COMPATIBILITY_MODEL]]);
  // Varios idiomas: un par que Hy-MT2 no cubre añade M2M100, y los repetidos no se duplican.
  assert.deepEqual(
    translationModelChoices("fast", "es", ["en", "af", "fr", "af"], grande),
    [[HY_MT2_FAST_MODEL], [M2M100_COMPATIBILITY_MODEL]]
  );
  assert.deepEqual(translationModelChoices("auto", "es", [], grande), [], "sin traducción no hace falta nada");
});

test("la guarda nunca bloquea un modelo que el traductor sí usaría", () => {
  /**
   * La propiedad que importa, comprobada en todas las combinaciones y no en cuatro ejemplos: el
   * modelo que elige `resolveLocalTranslationRuntime` tiene que estar en algún grupo. Si la guarda
   * y el selector se separaran, un trabajo que habría salido quedaría bloqueado antes de empezar.
   */
  const memorias = [null, { totalMiB: 6_000, freeMiB: 5_000 }, { totalMiB: 24_000, freeMiB: 20_000 }];
  for (const perfil of LOCAL_TRANSLATION_PROFILES) {
    for (const memoria of memorias) {
      for (const destino of ["en", "fr", "af", "ja"] as const) {
        const elegido = resolveLocalTranslationRuntime(perfil, "es", destino, memoria).model;
        const grupos = translationModelChoices(perfil, "es", [destino], memoria);
        assert.ok(
          grupos.some((grupo) => grupo.includes(elegido)),
          `${perfil} · ${destino} · ${JSON.stringify(memoria)}: el traductor usaría ${elegido} y la guarda no lo admite`
        );
      }
    }
  }
});

test("«falta el modelo» es un código que la interfaz traduce, y el del worker pasa tal cual", () => {
  assert.ok((DESKTOP_ERROR_CODES as readonly string[]).includes("model_not_downloaded"));
  // El mismo nombre en los workers y en la aplicación (D-027): por eso basta con dejarlo pasar.
  assert.equal(errorCodeFromWorker("model_not_downloaded"), "model_not_downloaded");
});

test("la guarda está donde pasan todos los trabajos, también los del panel de Resolve", () => {
  /**
   * El agujero que esto cierra: la guarda vivía en el canal `job:start`, y el puente NLE llama a
   * `executeDesktopJob` directamente. Un trabajo del panel de Resolve se saltaba la comprobación de
   * motor y modelos que el propio comentario de `assertLocalEngineReady` decía que lo protegía.
   */
  // Sin CRLF: `main.ts` lo usa, y buscar «\n}\n» sobre el texto crudo no encontraría nada y dejaría
  // pasar la última comprobación sin mirar.
  const main = codigoSinComentarios(
    readFileSync(new URL("../apps/desktop/src/main.ts", import.meta.url), "utf8").replace(/\r\n/gu, "\n")
  );
  const inicio = main.indexOf("async function executeDesktopJob(");
  assert.ok(inicio >= 0, "existe executeDesktopJob");
  const cuerpo = main.slice(inicio, main.indexOf("\nasync function ", inicio + 1));

  const guarda = cuerpo.indexOf("await assertJobCanRun(request);");
  const reserva = cuerpo.indexOf("controllers.set(");
  assert.ok(guarda >= 0, "executeDesktopJob comprueba motor y modelos");
  assert.ok(guarda < reserva, "y lo hace antes de reservar el trabajo");
  // Una segunda mirada tras esperar: mientras se comprobaba pudo arrancar otro (invariante 9).
  const despues = cuerpo.slice(guarda, reserva);
  assert.match(despues, /controllers\.size > 0/u, "falta volver a mirar si ya hay un trabajo después de esperar");

  // El canal ya no la necesita, y el puente pasa por el mismo sitio.
  const canal = main.slice(main.indexOf('ipcMain.handle("job:start"'), main.indexOf('ipcMain.handle("job:cancel"'));
  assert.ok(!canal.includes("assertLocalEngineReady"), "la guarda vuelve a estar sólo en el canal");
  const nle = main.slice(main.indexOf("async function executeNleJob("));
  assert.match(nle.slice(0, nle.indexOf("\nasync function ", 1)), /return executeDesktopJob\(/u);

  // Y la guarda mira la traducción, venga el trabajo de Azure o del motor local.
  const asegurar = main.slice(main.indexOf("async function assertJobCanRun("));
  assert.match(asegurar.slice(0, asegurar.indexOf("\n}\n")), /await assertTranslationModelsReady\(request\)/u);
});

test("un token de sesión pegado en Configuración dice por qué no sirve, antes que el aviso genérico", () => {
  // El orden importa: si el aviso genérico se mirara primero, el específico no saldría nunca, porque
  // un token de sesión tampoco pasa la comprobación general.
  const main = codigoSinComentarios(readFileSync(new URL("../apps/desktop/src/main.ts", import.meta.url), "utf8"));
  const canal = main.slice(main.indexOf('ipcMain.handle("models:set-token"'), main.indexOf('ipcMain.handle("models:clear-token"'));
  const sesion = canal.indexOf("looksLikeHuggingFaceSessionToken(token)");
  const generico = canal.indexOf("looksLikeHuggingFaceToken(token)");
  assert.ok(sesion >= 0, "el canal reconoce el token de sesión");
  assert.ok(sesion < generico, "y lo mira antes que el aviso genérico");
  assert.match(canal, /30 días/u, "y dice que caduca");
});
