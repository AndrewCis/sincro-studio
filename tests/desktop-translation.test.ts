import assert from "node:assert/strict";
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  runDesktopTranslations,
  translationProgressStep,
  TRANSLATION_FAILURE
} from "../apps/desktop/src/translation-job.js";
import { singularTranslationFields } from "../apps/desktop/src/translation-targets.js";
import { composeSubtitles, DEFAULT_SUBTITLE_CONFIG } from "../packages/subtitle-core/src/index.js";
import type { TranslationLanguage } from "../packages/translation-core/src/index.js";

const CONFIG = { ...DEFAULT_SUBTITLE_CONFIG, mediaDurationMs: 5_000 };

/** La misma composición fuente en todas las pruebas: un cue, dos palabras, tiempos reales. */
function composicionFuente() {
  return composeSubtitles([
    { text: "Texto", startMs: 0, endMs: 800 },
    { text: "original.", startMs: 900, endMs: 1_800 }
  ], CONFIG);
}

/**
 * Un traductor falso que habla el JSONL del worker de verdad.
 *
 * **Existe porque la alternativa no se puede correr en la suite.** Traducir a dos idiomas de verdad
 * pide GPU y varios gigas de modelo, así que sin esto lo único comprobable sería el caso en que el
 * idioma de destino coincide con el de origen —el único que no arranca ningún proceso—, y justo lo
 * que P1-05 tiene que garantizar es lo otro: N idiomas, sus archivos, y que el que falla no se lleve
 * a los demás.
 *
 * Se instala como `workers/translator/worker.py` dentro de una raíz temporal y se ejecuta con Node,
 * que es lo que permiten las dos variables de entorno que ya existían: `SINCRO_REPO_ROOT` decide
 * dónde se busca el script y `SINCRO_PYTHON` con qué se lanza. No hace falta ninguna costura nueva
 * en el código de producción.
 *
 * Anota cada arranque en un archivo: es lo que permite **exigir** que N idiomas sean un proceso y no
 * creérselo. Ver el comentario de `runDesktopTranslations` sobre la carga única del modelo.
 */
const TRADUCTOR_FALSO = `
let entrada = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (parte) => { entrada += parte; });
process.stdin.on("end", () => {
  const peticion = JSON.parse(entrada);
  const idiomas = Array.isArray(peticion.target_languages) && peticion.target_languages.length > 0
    ? peticion.target_languages
    : [peticion.target_language];
  if (process.env.SINCRO_FALSO_REGISTRO) {
    require("node:fs").appendFileSync(
      process.env.SINCRO_FALSO_REGISTRO,
      JSON.stringify({ idiomas, model: peticion.model, outputDir: peticion.output_dir }) + "\\n",
      "utf8"
    );
  }
  const fallan = (process.env.SINCRO_FALSO_FALLA || "").split(",").filter(Boolean);
  const escribir = (mensaje) => process.stdout.write(JSON.stringify(mensaje) + "\\n");
  escribir({ type: "progress", stage: "loading", fraction: null, detail: "Cargando el modelo" });
  const resultados = idiomas.map((idioma) => {
    escribir({ type: "progress", stage: "translating", fraction: 0.5, targetLanguage: idioma, detail: "Traduciendo" });
    if (fallan.includes(idioma)) {
      return { targetLanguage: idioma, error: "El traductor falso no pudo con este idioma.", code: "translation_oom" };
    }
    return {
      targetLanguage: idioma,
      translations: peticion.texts.map((texto) => "[" + idioma + "] " + texto),
      elapsedMs: 1234,
      peakVramMiB: 512,
      model: peticion.model,
      backend: peticion.backend,
      profile: peticion.profile,
      fallbackReason: null,
      resumedItems: 0,
      protectedTerms: 0,
      protectedMarks: 0,
      retriedCues: 0
    };
  });
  escribir({ type: "result", result: { results: resultados } });
});
`;

interface MotorFalso {
  /** Raíz temporal completa: dentro cuelgan `repo`, `output` y `work`. */
  root: string;
  outputDirectory: string;
  workDirectory: string;
  registro: string;
}

async function instalarMotorFalso(fallan: TranslationLanguage[] = []): Promise<MotorFalso> {
  const root = await mkdtemp(join(tmpdir(), "sincro-traduccion-"));
  const repo = join(root, "repo");
  await mkdir(join(repo, "workers", "translator"), { recursive: true });
  await writeFile(join(repo, "workers", "translator", "worker.py"), TRADUCTOR_FALSO, "utf8");
  process.env.SINCRO_REPO_ROOT = repo;
  process.env.SINCRO_PYTHON = process.execPath;
  process.env.SINCRO_FALSO_REGISTRO = join(root, "arranques.jsonl");
  process.env.SINCRO_FALSO_FALLA = fallan.join(",");
  return {
    root,
    outputDirectory: join(root, "output"),
    workDirectory: join(root, "work"),
    registro: join(root, "arranques.jsonl")
  };
}

async function desinstalarMotorFalso(motor: MotorFalso): Promise<void> {
  delete process.env.SINCRO_REPO_ROOT;
  delete process.env.SINCRO_PYTHON;
  delete process.env.SINCRO_FALSO_REGISTRO;
  delete process.env.SINCRO_FALSO_FALLA;
  await rm(motor.root, { recursive: true, force: true });
}

async function existe(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

test("genera archivos traducidos separados sin sustituir la composición fuente", async () => {
  const directory = await mkdtemp(join(tmpdir(), "sincro-desktop-translation-"));
  const outputDirectory = join(directory, "output");
  const workDirectory = join(directory, "work");
  const source = composicionFuente();
  try {
    const [traducida] = await runDesktopTranslations({
      providerName: "local",
      locale: "es-EC",
      targetLanguages: ["es"],
      sourceComposition: source,
      subtitleConfig: CONFIG,
      outputFormat: "both",
      outputDirectory,
      workDirectory,
      onProgress: () => undefined
    });
    assert.ok(traducida?.translation.srtPath?.endsWith("local.es.srt"));
    assert.ok(traducida?.translation.textPath?.endsWith("local.es.txt"));
    assert.equal(traducida?.translation.failure, null);
    assert.match(await readFile(traducida!.translation.srtPath!, "utf8"), /Texto original\./);
    assert.equal(await readFile(traducida!.translation.textPath!, "utf8"), "Texto original.\n");
    assert.equal(source.cues.map((cue) => cue.text).join(" "), "Texto original.");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("traduce a varios idiomas con una sola carga y cada uno deja sus archivos", async () => {
  const motor = await instalarMotorFalso();
  try {
    const traducciones = await runDesktopTranslations({
      providerName: "local",
      locale: "es-EC",
      targetLanguages: ["en", "fr", "de"],
      // Fijo, no automático: el perfil automático mira la GPU de quien corra la suite y elegiría
      // modelos distintos en cada máquina, que es justo lo que decide cómo se agrupan los idiomas.
      translationProfile: "fast",
      sourceComposition: composicionFuente(),
      subtitleConfig: CONFIG,
      outputFormat: "both",
      outputDirectory: motor.outputDirectory,
      workDirectory: motor.workDirectory,
      onProgress: () => undefined
    });

    // En el orden que los pidió el usuario, que es en el que se traducen.
    assert.deepEqual(traducciones.map((entrada) => entrada.translation.targetLanguage), ["en", "fr", "de"]);
    for (const idioma of ["en", "fr", "de"] as const) {
      const entrada = traducciones.find((candidata) => candidata.translation.targetLanguage === idioma)!;
      assert.equal(entrada.translation.failure, null);
      assert.ok(entrada.translation.srtPath?.endsWith(`local.${idioma}.srt`), `${idioma}: nombre del SRT`);
      assert.match(await readFile(entrada.translation.srtPath!, "utf8"), new RegExp(`\\[${idioma}\\] Texto original\\.`));
      assert.equal(await readFile(entrada.translation.textPath!, "utf8"), `[${idioma}] Texto original.\n`);
      // El archivo que acompaña la entrega, uno por idioma: sin él nadie puede responder meses
      // después con qué modelo salió ese archivo.
      assert.ok(await existe(join(motor.outputDirectory, `local.${idioma}.translation.json`)));
      // Con varios idiomas cada uno conserva el tiempo que midió el worker: repartir el arranque de
      // Python entre los tres sería inventarse números.
      assert.equal(entrada.translation.elapsedMs, 1_234);
    }

    /**
     * Y **un solo proceso para los tres**, que es la razón de ser de la tanda: hasta P1-05 eran tres
     * arranques y tres cargas de un modelo de 7B. Se mide contando los arranques que anotó el propio
     * traductor falso, no creyéndoselo.
     */
    const arranques = (await readFile(motor.registro, "utf8")).trim().split("\n");
    assert.equal(arranques.length, 1);
    assert.deepEqual(JSON.parse(arranques[0]!).idiomas, ["en", "fr", "de"]);

    // Y los campos en singular del resultado los ocupa el primero, para quien todavía lee sólo ésos.
    const singular = singularTranslationFields(traducciones.map((entrada) => entrada.translation));
    assert.equal(singular.translationTarget, "en");
    assert.ok(singular.translatedSrtPath?.endsWith("local.en.srt"));
  } finally {
    await desinstalarMotorFalso(motor);
  }
});

test("un idioma que falla no borra a los demás ni tumba el trabajo", async () => {
  /**
   * El criterio de aceptación de P1-05, y la prueba que muere si alguien vuelve a propagar la
   * excepción: el inglés falla, el francés tiene que seguir entregándose y la llamada no puede
   * lanzar. El motivo del inglés viaja en su entrada, no en un `throw`.
   */
  const motor = await instalarMotorFalso(["en"]);
  try {
    const traducciones = await runDesktopTranslations({
      providerName: "local",
      locale: "es-EC",
      targetLanguages: ["en", "fr"],
      translationProfile: "fast",
      sourceComposition: composicionFuente(),
      subtitleConfig: CONFIG,
      outputFormat: "both",
      outputDirectory: motor.outputDirectory,
      workDirectory: motor.workDirectory,
      onProgress: () => undefined
    });

    const ingles = traducciones[0]!;
    assert.equal(ingles.translation.targetLanguage, "en");
    // El código del worker se reutiliza tal cual; el texto se queda en el trabajo, no cruza el puente.
    assert.equal(ingles.translation.failure, "translation_oom");
    assert.match(ingles.failureDetail ?? "", /no pudo con este idioma/u);
    assert.equal(ingles.translation.srtPath, null);
    assert.equal(ingles.translation.elapsedMs, 0);
    // Y no deja un archivo de cero bytes con el que alguien crea que hay traducción.
    assert.equal(await existe(join(motor.outputDirectory, "local.en.srt")), false);

    const frances = traducciones[1]!;
    assert.equal(frances.translation.failure, null);
    assert.match(await readFile(frances.translation.srtPath!, "utf8"), /\[fr\] Texto original\./u);

    // Los campos en singular se los queda el que salió bien, no el primero de la lista: si se
    // quedaran con el inglés, la interfaz vieja anunciaría una traducción que no existe.
    const singular = singularTranslationFields(traducciones.map((entrada) => entrada.translation));
    assert.equal(singular.translationTarget, "fr");
    assert.ok(singular.translatedSrtPath?.endsWith("local.fr.srt"));
  } finally {
    await desinstalarMotorFalso(motor);
  }
});

test("sin motor local la traducción falla por idioma y no se lleva la transcripción", async () => {
  /**
   * Es el caso de Azure: transcribir ya se pagó, así que perder el trabajo entero porque este equipo
   * no tiene el motor local de traducción sería cobrar una hora de nube para no entregar nada. Cada
   * idioma se lleva su motivo —uno que la interfaz ya sabe traducir— y el trabajo termina.
   */
  const root = await mkdtemp(join(tmpdir(), "sincro-sin-motor-"));
  const anterior = process.env.SINCRO_PYTHON;
  try {
    delete process.env.SINCRO_PYTHON;
    // Una raíz sin `.venv`: es lo que ve una instalación a la que todavía no le han descargado el
    // motor. `findPythonExecutable` contesta que no hay ninguno, que es una respuesta y no un fallo.
    process.env.SINCRO_REPO_ROOT = join(root, "repo");
    const traducciones = await runDesktopTranslations({
      providerName: "azure",
      locale: "es-EC",
      targetLanguages: ["en", "fr"],
      sourceComposition: composicionFuente(),
      subtitleConfig: CONFIG,
      outputFormat: "both",
      outputDirectory: join(root, "output"),
      workDirectory: join(root, "work"),
      onProgress: () => undefined
    });
    assert.deepEqual(
      traducciones.map((entrada) => [entrada.translation.targetLanguage, entrada.translation.failure]),
      [["en", "engine_missing"], ["fr", "engine_missing"]]
    );
    assert.equal(singularTranslationFields(traducciones.map((entrada) => entrada.translation)).translationTarget, null);
  } finally {
    delete process.env.SINCRO_REPO_ROOT;
    if (anterior !== undefined) process.env.SINCRO_PYTHON = anterior;
    await rm(root, { recursive: true, force: true });
  }
});

test("el checkpoint de un trabajo anterior se adopta en la carpeta compartida", async () => {
  /**
   * Invariante 10 con la forma que toma en P1-05: hasta ahora cada idioma tenía su carpeta porque
   * cada idioma era un proceso; ahora comparten una. Sin adoptar lo de ayer, quien tenga a medias la
   * traducción de una película la perdería justo al actualizar, con la carpeta anterior llena y
   * nadie mirándola.
   */
  const motor = await instalarMotorFalso();
  try {
    const compartida = join(motor.workDirectory, "translation", "local");
    const anterior = join(motor.workDirectory, "translation", "local.en");
    await mkdir(anterior, { recursive: true });
    await writeFile(join(anterior, "translation-checkpoint.json"), "{\"items\":\"de ayer\"}", "utf8");
    // Y uno de esta versión, que no se puede pisar: es más nuevo que el que se adoptaría.
    await mkdir(compartida, { recursive: true });
    await writeFile(join(compartida, "translation-checkpoint.fr.json"), "{\"items\":\"de hoy\"}", "utf8");
    await mkdir(join(motor.workDirectory, "translation", "local.fr"), { recursive: true });
    await writeFile(
      join(motor.workDirectory, "translation", "local.fr", "translation-checkpoint.json"),
      "{\"items\":\"de anteayer\"}",
      "utf8"
    );

    await runDesktopTranslations({
      providerName: "local",
      locale: "es-EC",
      targetLanguages: ["en", "fr"],
      translationProfile: "fast",
      sourceComposition: composicionFuente(),
      subtitleConfig: CONFIG,
      outputFormat: "srt",
      outputDirectory: motor.outputDirectory,
      workDirectory: motor.workDirectory,
      onProgress: () => undefined
    });

    assert.equal(await readFile(join(compartida, "translation-checkpoint.en.json"), "utf8"), "{\"items\":\"de ayer\"}");
    assert.equal(await readFile(join(compartida, "translation-checkpoint.fr.json"), "utf8"), "{\"items\":\"de hoy\"}");
    // Se copia y no se mueve: quien vuelva a la versión anterior sigue encontrando su trabajo.
    assert.equal(await existe(join(anterior, "translation-checkpoint.json")), true);
    // Y el worker recibe una sola carpeta para los dos idiomas, que es lo que obliga a que los
    // checkpoints se separen por nombre dentro de ella.
    assert.equal(JSON.parse((await readFile(motor.registro, "utf8")).trim()).outputDir, compartida);
  } finally {
    await desinstalarMotorFalso(motor);
  }
});

test("el avance llega ya en la escala del trabajo y aquí sólo se recorta y se etiqueta", () => {
  /**
   * Esta prueba afirmaba el reparto viejo, y el reparto viejo dividía la fracción **dos veces**: el
   * worker la calcula sobre todos los idiomas de su grupo, el proveedor la lleva a la escala global,
   * y aquí se volvía a dividir entre el número de idiomas. Con cuatro idiomas la barra se quedaba en
   * el 25 % teniéndolo todo hecho.
   *
   * Quien puede convertirla es el proveedor, porque es el único que sabe cómo quedaron los grupos.
   * Aquí sólo se recorta, y lo que se decide es la etiqueta.
   */
  const idiomas: TranslationLanguage[] = ["en", "fr", "de", "it"];
  // Cargar el modelo no es progreso: es lo que pasa antes del primer cue.
  assert.deepEqual(
    translationProgressStep(idiomas, { stage: "loading", fraction: null, targetLanguage: "fr" }),
    { fraction: 0, detail: "FR · Traduciendo subtítulos localmente" }
  );
  assert.equal(
    translationProgressStep(idiomas, { stage: "translating", fraction: 0.5, targetLanguage: "de", detail: "Cue 120/900" }).fraction,
    0.5
  );
  assert.equal(
    translationProgressStep(idiomas, { stage: "translating", fraction: 1, targetLanguage: "it" }).fraction,
    1
  );
  // Con un solo idioma no se etiqueta nada: la interfaz ya enseña a cuál traduce, y el tramo es suyo
  // entero, así que el reparto no puede cambiar lo que se veía antes de P1-05.
  assert.deepEqual(
    translationProgressStep(["es"], { stage: "translating", fraction: 0.4, detail: "Cue 4/10" }),
    { fraction: 0.4, detail: "Cue 4/10" }
  );
  // Un idioma que nadie pidió no le presta su etiqueta al texto: el avance se enseña sin atribuir.
  assert.deepEqual(
    translationProgressStep(idiomas, { stage: "translating", fraction: 0.3, targetLanguage: "ja", detail: "Cue 3/10" }),
    { fraction: 0.3, detail: "Cue 3/10" }
  );
  // Y sin idiomas no hay tramo que repartir: es lo que devuelve un trabajo que sólo transcribe.
  assert.equal(translationProgressStep([], { stage: "translating", fraction: 0.5 }).fraction, 1);
});

test("un fallo sin nombre del motor se llama de una sola manera", () => {
  // Si esto cambia, cambia también lo que la interfaz tiene que saber traducir. Está aquí para que
  // el día que se declare en `DESKTOP_ERROR_CODES` no haya dos cadenas distintas circulando.
  assert.equal(TRANSLATION_FAILURE, "translation_failed");
});
