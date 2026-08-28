import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { access, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import test, { type TestContext } from "node:test";
import type {
  DesktopJobResult,
  DesktopMediaInspection,
  StartLocalJobRequest
} from "../apps/desktop/src/contracts.js";
import { finalizeDesktopExport, languageTag } from "../apps/desktop/src/export-job.js";
import { DesktopJobStore } from "../apps/desktop/src/job-store.js";
import { toDesktopInspection } from "../apps/desktop/src/local-job.js";
import { subtitleConfigForJob } from "../apps/desktop/src/subtitle-config.js";
import {
  runDesktopTranslations,
  type DesktopTranslationOutcome
} from "../apps/desktop/src/translation-job.js";
import {
  singularTranslationFields,
  translationOutcomesOf,
  translationTargetsOf
} from "../apps/desktop/src/translation-targets.js";
import { validateStartLocalJobRequest } from "../apps/desktop/src/validation.js";
import { inspectMedia, resolveMediaBinary, runCommand, sidecarBinaryPath } from "../packages/media-core/src/index.js";
import { HY_MT2_FAST_MODEL, type TranslationProgress } from "../packages/providers/src/index.js";
import { composeSubtitles, type CompositionResult, type SubtitleConfig } from "../packages/subtitle-core/src/index.js";
import {
  transcriptionLocaleToTranslationLanguage,
  type TranslationLanguage
} from "../packages/translation-core/src/index.js";
import { resolveFixtureFfmpeg } from "./fixture-ffmpeg.js";

/**
 * P1-05 de punta a punta: pedir varios idiomas, entregarlos y volver a leerlos mañana.
 *
 * ## Qué cubre esto que no cubre ninguna otra prueba
 *
 * Cada módulo de la tanda ya tiene la suya, pero todas arman su entrada a mano. Aquí el archivo que
 * exporta `export-job` es **el que acaba de escribir `translation-job`**, y el resultado que se
 * guarda en SQLite es **el que devolvió la exportación**. Los tres criterios de aceptación viven
 * justo en esas costuras:
 *
 * - Si el trabajo nombra su artefacto `local.fr.srt` y la exportación busca otra cosa, cada módulo
 *   sigue en verde por separado y el usuario se queda sin el archivo.
 * - Si la etiqueta de idioma de la pista no corresponde con el texto que lleva dentro, contar pistas
 *   no lo destapa: hay que abrir cada una y mirar **cuál es cuál**.
 * - Si al guardar se pierde el motivo de un idioma fallido, mañana nadie sabe qué reintentar.
 *
 * ## Dobles: uno solo, y por qué
 *
 * El único doble es el worker de Python, y no se puede evitar: traducir de verdad a tres idiomas
 * pide GPU y varios gigas de modelo. Habla el JSONL del worker real —incluidos los checkpoints por
 * idioma— y se instala como `workers/translator/worker.py` en una raíz temporal, que es lo que
 * permiten `SINCRO_REPO_ROOT` y `SINCRO_PYTHON`, las dos variables que ya existían. Todo lo demás es
 * el código de producción: la validación de la petición, el trabajo de traducción, el planificador
 * de nombres, FFmpeg de verdad para integrar y leer las pistas, y SQLite de verdad para la cola.
 */

/**
 * Los binarios que se distribuyen: el mux y la lectura de pistas tienen que correr contra ellos.
 *
 * Se resuelven al cargar el módulo, no dentro de las pruebas, porque `traducir()` mueve
 * `SINCRO_REPO_ROOT` a la raíz falsa mientras dura la llamada y `sidecarBinaryPath` lo lee: pedirlos
 * ahí adentro daría la ruta de un repositorio de mentira.
 */
const FFMPEG_SIDECAR = sidecarBinaryPath("ffmpeg");
const FFPROBE_SIDECAR = sidecarBinaryPath("ffprobe");

/**
 * Sin el FFmpeg que se distribuye esto se salta, porque si no mediría el binario equivocado.
 *
 * Aquí el peligro no es un rojo, es un verde. Medido el 27 de agosto de 2026 con el sidecar
 * escondido: las cinco pruebas de abajo **pasaban igual**, porque `resolveMediaBinary` cae hacia el
 * `ffmpeg-static` de desarrollo —un binario GPL completo, D-025— y con ése el mux y la lectura de
 * pistas funcionan de sobra. O sea que un clon recién hecho, donde `sidecars/ffmpeg/*` no está por
 * el `.gitignore`, daba por verificado contra el binario del producto algo que nunca lo tocó. Ésa
 * es exactamente la forma del fallo de D-093, sólo que del lado del banco de pruebas.
 *
 * Saltarse no afloja nada: donde el binario está, corre lo mismo que corría y afirma lo mismo. Lo
 * que cambia es que donde no está, lo dice en vez de mentir en verde.
 *
 * Los medios de prueba se siguen fabricando con `resolveFixtureFfmpeg`, que es otro binario a
 * propósito: el sidecar no lleva `lavfi`, `mpeg4` ni `aac` y no puede sintetizar un video.
 */
async function saltarSinSidecar(context: TestContext): Promise<boolean> {
  for (const binario of [FFMPEG_SIDECAR, FFPROBE_SIDECAR]) {
    const hay = await access(binario, constants.X_OK).then(() => true, () => false);
    if (hay) continue;
    context.skip(
      `Falta ${basename(binario)}, el binario que se distribuye: compílalo con "pnpm ffmpeg:build". Sin él esto integraría y leería las pistas con otro FFmpeg que el de la aplicación instalada, y pasaría sin haber comprobado lo que dice comprobar.`
    );
    return true;
  }
  return false;
}

/** Español de Ecuador, que es el idioma de origen de todos los casos de aquí. */
const LOCALE = "es-EC" as const;
const SOURCE_LANGUAGE = transcriptionLocaleToTranslationLanguage(LOCALE);

/**
 * Las palabras con las que se compone el original, con tiempos que producen **dos** cues.
 *
 * Dos y no uno a propósito: con un solo cue, un worker que devolviera la cantidad equivocada de
 * textos pasaría desapercibido, y ésa es una de las formas en que un idioma se pierde.
 */
const PALABRAS = [
  { text: "Hoy", startMs: 200, endMs: 700 },
  { text: "abrimos", startMs: 750, endMs: 1_400 },
  // La pausa que parte el cue: el compositor sólo corta si pasa de `pauseBreakMs` **y** lo que lleva
  // ya llega a `minDurationMs`, así que los tiempos de arriba no son decorativos.
  { text: "la", startMs: 2_200, endMs: 2_600 },
  { text: "fábrica.", startMs: 2_650, endMs: 3_200 }
];

/**
 * Un traductor falso que habla el JSONL del worker de verdad, **checkpoints incluidos**.
 *
 * Reproduce lo que hace `workers/translator/worker.py`: lee `target_languages` y cae a
 * `target_language` cuando no viene, escribe `translation-checkpoint.<idioma>.json` dentro del
 * `output_dir` que le pasen —uno por idioma, nunca compartido—, lee el antiguo
 * `translation-checkpoint.json` como respaldo, y cuando todo estaba recuperado no anuncia ninguna
 * carga de modelo. Que los nombres de esos archivos sean los mismos en los dos lados del tubo lo
 * comprueba una prueba aparte, para que este doble no pueda darse la razón a sí mismo.
 *
 * Anota cada arranque y la petición entera en un JSONL: es lo que permite **exigir** que N idiomas
 * sean un proceso, y comprobar que el campo en singular sigue viajando para un worker anterior.
 *
 * `NL` en vez de un salto escrito: este texto se escribe dentro de una plantilla de TypeScript y las
 * barras invertidas de un `\n` se cuentan dos veces por el camino. Con `String.fromCharCode(10)` no
 * hay nada que escapar y el protocolo sale exacto.
 */
const TRADUCTOR_FALSO = `
const { appendFileSync, readFileSync, writeFileSync } = require("node:fs");
const { createHash } = require("node:crypto");
const { join } = require("node:path");
const NL = String.fromCharCode(10);

let entrada = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (parte) => { entrada += parte; });
process.stdin.on("end", () => {
  const peticion = JSON.parse(entrada);
  const idiomas = Array.isArray(peticion.target_languages) && peticion.target_languages.length > 0
    ? peticion.target_languages
    : [peticion.target_language];
  appendFileSync(process.env.SINCRO_FALSO_REGISTRO, JSON.stringify({
    idiomas,
    target_language: peticion.target_language,
    target_languages: peticion.target_languages,
    model: peticion.model,
    output_dir: peticion.output_dir,
    texts: peticion.texts
  }) + NL, "utf8");

  const fallan = (process.env.SINCRO_FALSO_FALLA || "").split(",").filter(Boolean);
  const escribir = (mensaje) => process.stdout.write(JSON.stringify(mensaje) + NL);
  const digestDe = (idioma) => createHash("sha256")
    .update(JSON.stringify([peticion.texts, peticion.source_language, idioma, peticion.model]))
    .digest("hex");
  const leerCheckpoint = (ruta, digest) => {
    try {
      const guardado = JSON.parse(readFileSync(ruta, "utf8"));
      if (guardado.source_digest !== digest) return null;
      if (!Array.isArray(guardado.translations)) return null;
      if (guardado.translations.length !== peticion.texts.length) return null;
      return guardado.translations;
    } catch (error) {
      return null;
    }
  };
  const entrega = (idioma, traducciones, recuperados, origen) => ({
    targetLanguage: idioma,
    translations: traducciones,
    elapsedMs: 1234,
    peakVramMiB: 512,
    model: peticion.model,
    backend: peticion.backend,
    profile: peticion.profile,
    fallbackReason: null,
    resumedItems: recuperados,
    resumedFrom: origen,
    protectedTerms: 0,
    protectedMarks: 0,
    retriedCues: 0
  });

  let cargado = false;
  const resultados = [];
  for (const idioma of idiomas) {
    const digest = digestDe(idioma);
    const propio = join(peticion.output_dir, "translation-checkpoint." + idioma + ".json");
    const antiguo = join(peticion.output_dir, "translation-checkpoint.json");
    let recuperado = leerCheckpoint(propio, digest);
    let origen = "language";
    if (!recuperado) {
      recuperado = leerCheckpoint(antiguo, digest);
      origen = recuperado ? "legacy" : "none";
    }
    if (recuperado) {
      escribir({
        type: "progress", stage: "translating", fraction: 1, targetLanguage: idioma,
        detail: idioma + " · " + recuperado.length + " cues recuperados"
      });
      resultados.push(entrega(idioma, recuperado, recuperado.length, origen));
      continue;
    }
    if (!cargado) {
      escribir({ type: "progress", stage: "loading", fraction: null, detail: "Preparando " + peticion.model });
      cargado = true;
    }
    escribir({
      type: "progress", stage: "translating", fraction: 0.5, targetLanguage: idioma,
      detail: idioma + " · cue 1/" + peticion.texts.length
    });
    if (fallan.includes(idioma)) {
      resultados.push({
        targetLanguage: idioma,
        error: "El traductor falso no pudo con " + idioma + ".",
        code: "translation_oom"
      });
      continue;
    }
    const traducciones = peticion.texts.map((texto) => "[" + idioma + "] " + texto);
    writeFileSync(propio, JSON.stringify({
      schema_version: 2,
      source_digest: digest,
      source_language: peticion.source_language,
      target_language: idioma,
      model: peticion.model,
      backend: peticion.backend,
      profile: peticion.profile,
      translations: traducciones
    }, null, 2), "utf8");
    resultados.push(entrega(idioma, traducciones, 0, "none"));
  }
  escribir({ type: "result", result: { results: resultados } });
});
`;

/**
 * El digest con el que el **traductor falso** identifica su checkpoint.
 *
 * No es el del worker de verdad —ése lo calcula `checkpoints.source_digest` en Python— y no
 * pretende serlo: aquí sólo hace falta que un checkpoint sembrado por la prueba sea reconocible y
 * que el de un idioma nunca pase por el de otro, que es lo que la receta garantiza al meter el
 * idioma dentro. Lo que sí es del producto —cómo se llama el archivo y en qué carpeta vive— se
 * comprueba contra las dos fuentes reales en «el nombre del checkpoint…».
 */
function digestFalso(
  texts: readonly string[],
  sourceLanguage: string,
  targetLanguage: string,
  model: string
): string {
  return createHash("sha256")
    .update(JSON.stringify([texts, sourceLanguage, targetLanguage, model]))
    .digest("hex");
}

/** Video y audio de verdad: el mux y la lectura de pistas corren contra un contenedor real. */
async function generarMedio(path: string): Promise<void> {
  const ffmpeg = await resolveFixtureFfmpeg();
  const resultado = await runCommand(ffmpeg, [
    "-hide_banner", "-loglevel", "error", "-y",
    "-f", "lavfi", "-i", "color=c=black:s=160x90:d=4",
    "-f", "lavfi", "-i", "sine=frequency=440:duration=4",
    "-map", "0:v:0", "-map", "1:a:0",
    "-c:v", "mpeg4", "-c:a", "aac",
    path
  ]);
  assert.equal(resultado.exitCode, 0, resultado.stderr);
}

/**
 * El texto de una pista de subtítulos **sacado del contenedor**, no el que se creyó meter.
 *
 * Contar pistas no basta para el criterio de aceptación: cuatro pistas bien etiquetadas con el
 * francés dentro de la del alemán son cuatro pistas mal. Se extrae con `-c copy`, así que no hace
 * falta ningún codificador de los que el sidecar no lleva (D-002), y por eso el contenedor de esta
 * prueba es Matroska: el `subrip` de un MKV se copia tal cual a un `.srt` y el `mov_text` de un MP4
 * habría que transcodificarlo. Las etiquetas de idioma en MP4 ya las cubre `subtitle-mux-e2e`.
 */
async function textoDePista(video: string, indice: number, destino: string): Promise<string> {
  const ffmpeg = await resolveMediaBinary("ffmpeg");
  const archivo = join(destino, `pista-${indice}.srt`);
  const salida = await runCommand(ffmpeg, [
    "-hide_banner", "-loglevel", "error", "-y",
    "-i", resolve(video),
    "-map", `0:s:${indice}`,
    "-c", "copy",
    archivo
  ]);
  assert.equal(salida.exitCode, 0, salida.stderr);
  return readFile(archivo, "utf8");
}

interface Escenario {
  root: string;
  repo: string;
  /** La carpeta interna del trabajo: donde el trabajo deja `local.srt`, `local.fr.srt` y compañía. */
  artifacts: string;
  /** La carpeta reanudable: dentro cuelga `translation/local` con los checkpoints. */
  work: string;
  /** Donde acaba la entrega del usuario. */
  salida: string;
  extraido: string;
  registro: string;
  medio: string;
  inspection: DesktopMediaInspection;
  composition: CompositionResult;
  config: SubtitleConfig;
  request: StartLocalJobRequest;
}

/**
 * Un trabajo ya transcrito y listo para traducir.
 *
 * La transcripción no se ejecuta —pide GPU, modelos y una hora— pero tampoco se inventa: el original
 * se compone con `composeSubtitles` de verdad, con la misma configuración que arma
 * `subtitleConfigForJob` a partir de la inspección real del medio, y se escribe donde lo deja
 * `local-job`. Lo que empieza de verdad en esta prueba es lo que P1-05 cambió.
 */
async function montarEscenario(nombre: string, targets: {
  translationTarget: TranslationLanguage | null;
  translationTargets?: TranslationLanguage[];
}): Promise<Escenario> {
  const root = await mkdtemp(join(tmpdir(), `sincro-p105-${nombre}-`));
  const repo = join(root, "repo");
  const artifacts = join(root, "artifacts", "trabajo");
  const salida = join(root, "salida");
  const extraido = join(root, "extraido");
  const medio = join(root, "programa.mkv");
  await mkdir(join(repo, "workers", "translator"), { recursive: true });
  await Promise.all([
    writeFile(join(repo, "workers", "translator", "worker.py"), TRADUCTOR_FALSO, "utf8"),
    mkdir(artifacts, { recursive: true }),
    mkdir(salida, { recursive: true }),
    mkdir(extraido, { recursive: true })
  ]);
  await generarMedio(medio);

  // La inspección de verdad, y la del renderer derivada de ella: la cadencia con la que se compone
  // sale del medio y no de un número escrito a mano, igual que en `local-job`.
  const media = await inspectMedia(medio);
  const inspection = toDesktopInspection(media);
  const request = validateStartLocalJobRequest({
    provider: "local",
    sourcePath: inspection.path,
    sourceUrl: null,
    trackOrdinal: 0,
    channelIndex: null,
    locale: LOCALE,
    durationSeconds: 4,
    charactersPerLine: 42,
    maxLines: 2,
    outputFormat: "both",
    translationProfile: "fast",
    ...targets,
    exportSettings: { destination: "sincro-folder", embedSubtitles: true }
  });
  const config = subtitleConfigForJob(request, media, 4_000);
  const composition = composeSubtitles(PALABRAS, config);
  // El fixture vale por sus dos cues (ver `PALABRAS`), y eso depende de reglas del compositor que
  // pueden cambiar sin que esta prueba se entere. Se comprueba aquí para que el día que cambien se
  // vea, en vez de quedarse en silencio comprobando la mitad.
  assert.equal(composition.cues.length, 2, "las palabras del fixture ya no componen dos cues");
  // Lo que deja la transcripción, con los nombres que usa `local-job`: son los que la exportación
  // espera encontrar, así que escribirlos con otro nombre haría pasar esta prueba y fallar el
  // producto.
  await Promise.all([
    writeFile(join(artifacts, "local.srt"), composition.srt, "utf8"),
    writeFile(join(artifacts, "local.txt"), `${composition.cues.map((cue) => cue.text).join(" ")}\n`, "utf8")
  ]);
  return {
    root,
    repo,
    artifacts,
    work: join(root, "work"),
    salida,
    extraido,
    registro: join(root, "arranques.jsonl"),
    medio,
    inspection,
    composition,
    config,
    request
  };
}

interface Traduccion {
  outcomes: DesktopTranslationOutcome[];
  avances: TranslationProgress[];
}

/**
 * Traduce con el motor falso montado, y lo desmonta antes de devolver.
 *
 * **`SINCRO_REPO_ROOT` se pone y se quita alrededor de la llamada, no alrededor de la prueba.** No
 * es limpieza: `resolveMediaBinary` busca el FFmpeg que se distribuye en
 * `<SINCRO_REPO_ROOT>/sidecars/ffmpeg`, así que dejarlo apuntando a la raíz falsa haría que la
 * exportación integrara el video con otro binario que el que lleva el producto —y esta prueba
 * existe justo para correr contra el de verdad.
 */
async function traducir(
  escenario: Escenario,
  idiomas: readonly TranslationLanguage[],
  fallan: readonly TranslationLanguage[] = []
): Promise<Traduccion> {
  const anteriorRoot = process.env.SINCRO_REPO_ROOT;
  const anteriorPython = process.env.SINCRO_PYTHON;
  process.env.SINCRO_REPO_ROOT = escenario.repo;
  process.env.SINCRO_PYTHON = process.execPath;
  process.env.SINCRO_FALSO_REGISTRO = escenario.registro;
  process.env.SINCRO_FALSO_FALLA = fallan.join(",");
  const avances: TranslationProgress[] = [];
  try {
    const outcomes = await runDesktopTranslations({
      providerName: "local",
      locale: LOCALE,
      targetLanguages: idiomas,
      // Fijo y no automático: el perfil automático mira la GPU de quien corra la suite, y de ahí sale
      // el modelo, que es lo que decide cómo se agrupan los idiomas y con qué identidad se guarda el
      // checkpoint. Con «fast» el escenario es el mismo en cualquier máquina.
      translationProfile: "fast",
      sourceComposition: escenario.composition,
      subtitleConfig: escenario.config,
      outputFormat: escenario.request.outputFormat,
      forceSrt: escenario.request.exportSettings.embedSubtitles,
      outputDirectory: escenario.artifacts,
      workDirectory: escenario.work,
      onProgress: (evento) => avances.push(evento)
    });
    return { outcomes, avances };
  } finally {
    if (anteriorRoot === undefined) delete process.env.SINCRO_REPO_ROOT;
    else process.env.SINCRO_REPO_ROOT = anteriorRoot;
    if (anteriorPython === undefined) delete process.env.SINCRO_PYTHON;
    else process.env.SINCRO_PYTHON = anteriorPython;
    delete process.env.SINCRO_FALSO_REGISTRO;
    delete process.env.SINCRO_FALSO_FALLA;
  }
}

/**
 * El resultado del trabajo, armado con las dos líneas con las que lo arma `local-job`.
 *
 * Los campos en singular salen de `singularTranslationFields` y de nadie más, que es lo que impide
 * que un día la interfaz vieja enseñe un idioma y la nueva otro.
 */
function resultadoDelTrabajo(
  escenario: Escenario,
  outcomes: readonly DesktopTranslationOutcome[]
): DesktopJobResult {
  const entregas = outcomes.map((outcome) => outcome.translation);
  return {
    jobId: "trabajo",
    provider: "local",
    artifactDirectory: escenario.artifacts,
    outputDirectory: escenario.artifacts,
    outputFormat: escenario.request.outputFormat,
    srtPath: join(escenario.artifacts, "local.srt"),
    textPath: join(escenario.artifacts, "local.txt"),
    normalizedPath: join(escenario.artifacts, "local.normalized.json"),
    ...singularTranslationFields(entregas),
    embeddedVideoPath: null,
    translations: entregas,
    durationSeconds: 4,
    elapsedMs: 1_000,
    peakVramMiB: 512,
    wordCount: PALABRAS.length,
    cueCount: escenario.composition.cues.length,
    warningCount: escenario.composition.warnings.length,
    wordsOutsideSpeech: 0,
    estimatedCostUsd: 0
  };
}

/** Los idiomas que el worker recibió en cada arranque, y la petición entera de cada uno. */
async function arranques(escenario: Escenario): Promise<Record<string, unknown>[]> {
  const registro = await readFile(escenario.registro, "utf8");
  return registro.trim().split("\n").map((linea) => JSON.parse(linea) as Record<string, unknown>);
}

/**
 * La cola de verdad, sobre SQLite, con la raíz del escenario como carpeta de confianza.
 *
 * La misma raíz para artefactos y salida porque en esta prueba los dos cuelgan de ella: antes de
 * exportar el resultado apunta a la carpeta interna del trabajo y después a la del usuario, y las
 * dos formas tienen que poder guardarse.
 */
function abrirCola(escenario: Escenario): DesktopJobStore {
  return new DesktopJobStore(join(escenario.root, "queue.sqlite"), {
    artifactRoot: escenario.root,
    fallbackOutputRoot: escenario.root
  });
}

test("pide tres idiomas y salen el original y los tres, cada archivo y cada pista con lo suyo", { timeout: 120_000 }, async (context) => {
  if (await saltarSinSidecar(context)) return;
  /**
   * Los dos primeros criterios de aceptación juntos, que es como se viven: **original + N idiomas**
   * y **nombres y etiquetas de idioma correctos**. Los tres idiomas se piden en un orden que no es
   * el alfabético para que un `sort()` escondido en el camino se note.
   */
  const idiomas: TranslationLanguage[] = ["fr", "ja", "de"];
  const escenario = await montarEscenario("tres", {
    // La interfaz rellena los dos campos: el singular con el primero, para que una versión anterior
    // —o el plugin de un NLE— siga sabiendo qué traducir.
    translationTarget: "fr",
    translationTargets: idiomas
  });
  try {
    assert.deepEqual(translationTargetsOf(escenario.request), idiomas);
    const { outcomes, avances } = await traducir(escenario, idiomas);

    // En el orden en que los pidió el usuario, y ninguno falló.
    assert.deepEqual(outcomes.map((entrada) => entrada.translation.targetLanguage), idiomas);
    assert.deepEqual(outcomes.map((entrada) => entrada.translation.failure), [null, null, null]);
    // Y un solo proceso para los tres, que es la razón de ser de la tanda: hasta P1-05 eran tres
    // arranques y tres cargas de un modelo de 7B. Se cuenta lo que anotó el propio worker.
    const lanzamientos = await arranques(escenario);
    assert.equal(lanzamientos.length, 1);
    assert.deepEqual(lanzamientos[0]?.target_languages, idiomas);
    // El avance dice de qué idioma habla: sin eso la interfaz enseña «cue 120/900» de nadie.
    assert.deepEqual(
      [...new Set(avances.filter((evento) => evento.targetLanguage).map((evento) => evento.targetLanguage))],
      idiomas
    );

    const final = await finalizeDesktopExport({
      request: escenario.request,
      result: resultadoDelTrabajo(escenario, outcomes),
      fallbackExportDirectory: escenario.salida,
      onProgress: () => undefined
    });

    // En la carpeta del usuario: el original, los tres pares traducidos y el video subtitulado.
    assert.deepEqual((await readdir(escenario.salida)).sort(), [
      "programa - subtitulado.mkv",
      "programa.de.srt", "programa.de.txt",
      "programa.fr.srt", "programa.fr.txt",
      "programa.ja.srt", "programa.ja.txt",
      "programa.srt", "programa.txt"
    ]);
    // Y cada archivo lleva su idioma dentro, no el de al lado: es la mitad de «cuál es cuál» que se
    // ve sin abrir el video.
    for (const idioma of idiomas) {
      assert.match(
        await readFile(join(escenario.salida, `programa.${idioma}.srt`), "utf8"),
        new RegExp(`\\[${idioma}\\] Hoy abrimos`, "u"),
        `${idioma}: el sidecar entregado no lleva su propia traducción`
      );
    }
    // El original se entrega intacto: traducir no lo sustituye (invariante 6).
    assert.equal(await readFile(join(escenario.salida, "programa.srt"), "utf8"), escenario.composition.srt);

    /**
     * La otra mitad de «cuál es cuál», dentro del contenedor: cuatro pistas, la original primero y
     * después las tres en el orden pedido, cada una con su etiqueta ISO y con **su** texto. Las
     * etiquetas se leen del archivo y no se dan por buenas, porque lo que decide si el reproductor
     * ofrece «Français» es lo que quedó escrito.
     */
    const pistas = await pistasDeSubtitulos(final.embeddedVideoPath!);
    assert.deepEqual(pistas.map((pista) => pista.language), ["spa", "fra", "jpn", "deu"]);
    assert.deepEqual(pistas.map((pista) => pista.title), [
      `Sincro Studio · Original (${LOCALE})`,
      "Sincro Studio · FR",
      "Sincro Studio · JA",
      "Sincro Studio · DE"
    ]);
    assert.match(await textoDePista(final.embeddedVideoPath!, 0, escenario.extraido), /Hoy abrimos/u);
    for (const [posicion, idioma] of idiomas.entries()) {
      assert.match(
        await textoDePista(final.embeddedVideoPath!, posicion + 1, escenario.extraido),
        new RegExp(`\\[${idioma}\\] `, "u"),
        `la pista ${posicion + 1} está etiquetada como ${languageTag(idioma)} y no lleva el ${idioma}`
      );
    }

    // Los campos en singular se los queda el primero que salió bien, con su tiempo y su modelo: lo
    // que lee todo lo escrito antes de P1-05 sigue apuntando a una traducción que existe.
    assert.equal(final.translationTarget, "fr");
    assert.equal(final.translatedSrtPath, join(escenario.salida, "programa.fr.srt"));
    assert.equal(final.translationElapsedMs, 1_234);
    assert.equal(final.translationModel, HY_MT2_FAST_MODEL);

    // Y la cola guarda las tres y las devuelve enteras, que es lo que se verá mañana al abrir.
    const cola = abrirCola(escenario);
    cola.saveQueue([{
      id: "trabajo",
      inspection: escenario.inspection,
      request: escenario.request,
      status: "completed",
      result: final,
      error: ""
    }]);
    cola.close();
    const segunda = abrirCola(escenario);
    const guardado = segunda.loadQueue()[0]!;
    segunda.close();
    assert.deepEqual(
      guardado.result?.translations?.map((entrada) => [entrada.targetLanguage, entrada.srtPath]),
      idiomas.map((idioma) => [idioma, join(escenario.salida, `programa.${idioma}.srt`)])
    );
  } finally {
    await rm(escenario.root, { recursive: true, force: true });
  }
});

test("un idioma que falla no borra a los demás ni deja nada a medias", { timeout: 120_000 }, async (context) => {
  if (await saltarSinSidecar(context)) return;
  /**
   * El tercer criterio de aceptación, con el que falla **en medio** y no al final: los dos que sí
   * salieron tienen que llegar completos a la carpeta del usuario y a las pistas del video, el que
   * no salió tiene que quedar identificado con su motivo, y de él no puede sobrar nada —ni un
   * sidecar de cero bytes, ni un artefacto suelto, ni una pista vacía dentro del contenedor—.
   */
  const idiomas: TranslationLanguage[] = ["fr", "de", "ja"];
  const escenario = await montarEscenario("falla", {
    translationTarget: "fr",
    translationTargets: idiomas
  });
  try {
    const { outcomes } = await traducir(escenario, idiomas, ["de"]);

    assert.deepEqual(
      outcomes.map((entrada) => [entrada.translation.targetLanguage, entrada.translation.failure]),
      [["fr", null], ["de", "translation_oom"], ["ja", null]]
    );
    // El motivo del motor se queda en el trabajo; al puente sólo cruza el código, que es lo que la
    // interfaz sabe traducir a los nueve idiomas.
    assert.match(outcomes[1]?.failureDetail ?? "", /no pudo con de/u);
    // Y no deja artefacto ninguno con el que alguien crea que hay traducción.
    const artefactos = (await readdir(escenario.artifacts)).sort();
    assert.equal(artefactos.some((archivo) => archivo.includes(".de.")), false, artefactos.join(", "));

    const resultado = resultadoDelTrabajo(escenario, outcomes);
    const final = await finalizeDesktopExport({
      request: escenario.request,
      result: resultado,
      fallbackExportDirectory: escenario.salida,
      onProgress: () => undefined
    });

    // Dos pares entregados y ni rastro del alemán.
    assert.deepEqual((await readdir(escenario.salida)).sort(), [
      "programa - subtitulado.mkv",
      "programa.fr.srt", "programa.fr.txt",
      "programa.ja.srt", "programa.ja.txt",
      "programa.srt", "programa.txt"
    ]);
    // Tres pistas, no cuatro: el que falló no deja una pista vacía que el reproductor ofrecería.
    const pistas = await pistasDeSubtitulos(final.embeddedVideoPath!);
    assert.deepEqual(pistas.map((pista) => pista.language), ["spa", "fra", "jpn"]);
    assert.match(await textoDePista(final.embeddedVideoPath!, 1, escenario.extraido), /\[fr\] /u);
    assert.match(await textoDePista(final.embeddedVideoPath!, 2, escenario.extraido), /\[ja\] /u);

    /**
     * El alemán sigue contado, con su motivo y sin rutas. Es lo que permite reintentarlo: si al
     * fallar desapareciera de la lista, mañana nadie sabría que se pidió.
     */
    const lista = translationOutcomesOf(final);
    assert.deepEqual(lista.map((entrada) => entrada.targetLanguage), idiomas);
    assert.deepEqual(
      [lista[1]?.failure, lista[1]?.srtPath, lista[1]?.textPath],
      ["translation_oom", null, null]
    );
    // Y el singular se lo queda el que sí salió, no el primero de la lista.
    assert.equal(final.translationTarget, "fr");

    /**
     * Y el filtro aguanta el caso feo: un resultado guardado que declara **archivos** para un idioma
     * que falló.
     *
     * No es rebuscado. La cola sanea las rutas de la lista guardada pero no exige que un fallo venga
     * sin ellas, así que basta un `result_json` escrito por otra versión —o tocado a mano— para que
     * la exportación entregue un archivo de un idioma que nunca salió. Aquí el alemán fallido se
     * lleva las rutas del francés: si la exportación se fía del idioma en vez de mirar si salió, en
     * la carpeta aparece un `programa.de.srt` que por dentro está en francés, y eso es exactamente
     * lo que un cliente no puede recibir.
     */
    const conRutas: DesktopJobResult = {
      ...resultado,
      translations: resultado.translations!.map((entrada) => entrada.targetLanguage === "de"
        ? {
            ...entrada,
            srtPath: join(escenario.artifacts, "local.fr.srt"),
            textPath: join(escenario.artifacts, "local.fr.txt")
          }
        : entrada)
    };
    const otraSalida = join(escenario.root, "salida-2");
    const otra = await finalizeDesktopExport({
      request: escenario.request,
      result: conRutas,
      fallbackExportDirectory: otraSalida,
      onProgress: () => undefined
    });
    assert.equal(
      (await readdir(otraSalida)).some((archivo) => archivo.includes(".de.")),
      false,
      "un idioma que falló se llevó archivos a la carpeta del usuario"
    );
    assert.deepEqual(
      (await pistasDeSubtitulos(otra.embeddedVideoPath!)).map((pista) => pista.language),
      ["spa", "fra", "jpn"]
    );

    // El motivo sobrevive a la cola: es el dato con el que mañana se decide reintentar.
    const cola = abrirCola(escenario);
    cola.saveQueue([{
      id: "trabajo",
      inspection: escenario.inspection,
      request: escenario.request,
      status: "completed",
      result: final,
      error: ""
    }]);
    cola.close();
    const segunda = abrirCola(escenario);
    const guardado = segunda.loadQueue()[0]!;
    segunda.close();
    assert.deepEqual(
      guardado.result?.translations?.map((entrada) => [entrada.targetLanguage, entrada.failure]),
      [["fr", null], ["de", "translation_oom"], ["ja", null]]
    );
    assert.equal(guardado.result?.translationTarget, "fr");
  } finally {
    await rm(escenario.root, { recursive: true, force: true });
  }
});

test("un trabajo encolado con la forma vieja corre hoy y entrega exactamente lo mismo", { timeout: 120_000 }, async (context) => {
  if (await saltarSinSidecar(context)) return;
  /**
   * La invariante 10 vista desde la petición. La forma vieja se fabrica **literal**: un
   * `translationTarget` y ni rastro de `translationTargets`, que es lo que hay hoy en la cola de
   * quien tenga cuarenta trabajos esperando. Y no se ejecuta la que se fabricó sino la que
   * **devuelve SQLite**, porque el camino real pasa por ahí.
   *
   * «Lo mismo que producía antes» se mide comparando con la forma nueva de un solo idioma, que es la
   * que escribe la interfaz de hoy: los dos archivos entregados tienen que ser idénticos byte a
   * byte. Si algún día el plural cambiara el nombre o el contenido, esta comparación lo dice.
   */
  const viejo = await montarEscenario("viejo", { translationTarget: "fr" });
  const nuevo = await montarEscenario("nuevo", { translationTarget: "fr", translationTargets: ["fr"] });
  try {
    assert.equal("translationTargets" in viejo.request, false, "la forma vieja no declara la lista");

    const cola = abrirCola(viejo);
    cola.saveQueue([{
      id: "trabajo",
      inspection: viejo.inspection,
      request: viejo.request,
      status: "pending",
      result: null,
      error: ""
    }]);
    cola.close();
    const segunda = abrirCola(viejo);
    const encolado = segunda.loadQueue()[0]!;
    segunda.close();
    // Sale de la cola tal cual entró, sin lista y con su idioma: nadie le añade nada al pasar.
    assert.equal(encolado.request.translationTargets, undefined);
    assert.equal(encolado.request.translationTarget, "fr");
    // Y la única función que normaliza las dos formas lo lee como un idioma.
    const idiomas = translationTargetsOf(encolado.request);
    assert.deepEqual(idiomas, ["fr"]);

    const { outcomes } = await traducir(viejo, idiomas);
    /**
     * El campo en singular sigue viajando por el tubo. No es adorno: un `worker.py` anterior a esta
     * tanda hace `request["target_language"]` y sin él reventaría en vez de traducir.
     */
    const lanzamiento = (await arranques(viejo))[0]!;
    assert.equal(lanzamiento.target_language, "fr");
    assert.deepEqual(lanzamiento.target_languages, ["fr"]);

    const finalViejo = await finalizeDesktopExport({
      request: encolado.request,
      result: resultadoDelTrabajo(viejo, outcomes),
      fallbackExportDirectory: viejo.salida,
      onProgress: () => undefined
    });
    assert.deepEqual((await readdir(viejo.salida)).sort(), [
      "programa - subtitulado.mkv", "programa.fr.srt", "programa.fr.txt", "programa.srt", "programa.txt"
    ]);
    assert.equal(finalViejo.translationTarget, "fr");
    assert.equal(finalViejo.translatedSrtPath, join(viejo.salida, "programa.fr.srt"));
    assert.equal(finalViejo.translatedTextPath, join(viejo.salida, "programa.fr.txt"));
    // Dos pistas: la original y la traducción, como el día que se encoló.
    assert.deepEqual(
      (await pistasDeSubtitulos(finalViejo.embeddedVideoPath!)).map((pista) => pista.language),
      ["spa", "fra"]
    );

    // Y la misma petición escrita en plural entrega exactamente los mismos bytes.
    const { outcomes: outcomesNuevo } = await traducir(nuevo, translationTargetsOf(nuevo.request));
    await finalizeDesktopExport({
      request: nuevo.request,
      result: resultadoDelTrabajo(nuevo, outcomesNuevo),
      fallbackExportDirectory: nuevo.salida,
      onProgress: () => undefined
    });
    assert.deepEqual(await readdir(viejo.salida), await readdir(nuevo.salida));
    for (const archivo of ["programa.srt", "programa.txt", "programa.fr.srt", "programa.fr.txt"]) {
      assert.equal(
        await readFile(join(viejo.salida, archivo), "utf8"),
        await readFile(join(nuevo.salida, archivo), "utf8"),
        `${archivo}: la forma vieja y la nueva no entregan lo mismo`
      );
    }
  } finally {
    await rm(viejo.root, { recursive: true, force: true });
    await rm(nuevo.root, { recursive: true, force: true });
  }
});

test("un resultado guardado con la forma vieja se lee, se exporta y se vuelve a guardar sin perderse nada", { timeout: 120_000 }, async (context) => {
  if (await saltarSinSidecar(context)) return;
  /**
   * La invariante 10 vista desde el resultado, y el ciclo entero: lo que se guardó ayer con un solo
   * idioma se lee hoy, se exporta como se exportaba y vuelve a guardarse. Ese último tramo es el que
   * ninguna prueba de módulo alcanza: entre leer y escribir, el resultado pasa por el plural, y si
   * ahí se perdiera el idioma la fila volvería a la cola sin traducción.
   *
   * El resultado se fabrica **literal**, con los siete campos en singular y sin `translations`, que
   * es la forma exacta que hay hoy en el SQLite de quien tenga trabajos terminados.
   */
  const escenario = await montarEscenario("resultado-viejo", { translationTarget: "fr" });
  try {
    // Los archivos que ese trabajo dejó ayer en su carpeta interna, con los nombres de entonces.
    await Promise.all([
      writeFile(join(escenario.artifacts, "local.fr.srt"), escenario.composition.srt.replace(/Hoy/gu, "[fr] Hoy"), "utf8"),
      writeFile(join(escenario.artifacts, "local.fr.txt"), "[fr] Hoy abrimos la fábrica.\n", "utf8")
    ]);
    const guardadoAyer = {
      jobId: "trabajo",
      provider: "local" as const,
      artifactDirectory: escenario.artifacts,
      outputDirectory: escenario.artifacts,
      outputFormat: "both" as const,
      srtPath: join(escenario.artifacts, "local.srt"),
      textPath: join(escenario.artifacts, "local.txt"),
      normalizedPath: join(escenario.artifacts, "local.normalized.json"),
      translatedSrtPath: join(escenario.artifacts, "local.fr.srt"),
      translatedTextPath: join(escenario.artifacts, "local.fr.txt"),
      translationTarget: "fr" as const,
      translationElapsedMs: 3_100,
      translationModel: "facebook/m2m100_418M",
      embeddedVideoPath: null,
      durationSeconds: 4,
      elapsedMs: 9_000,
      peakVramMiB: 512,
      wordCount: PALABRAS.length,
      cueCount: escenario.composition.cues.length,
      warningCount: 0,
      wordsOutsideSpeech: 0,
      estimatedCostUsd: 0
    };

    const cola = abrirCola(escenario);
    cola.saveQueue([{
      id: "trabajo",
      inspection: escenario.inspection,
      request: escenario.request,
      status: "completed",
      result: guardadoAyer,
      error: ""
    }]);
    cola.close();
    const segunda = abrirCola(escenario);
    const recuperado = segunda.loadQueue()[0]!.result!;
    segunda.close();

    // Se lee tal cual se guardó, y **no se le inventa la lista**: escribirla sería meter en la base
    // de datos del usuario un dato que él nunca produjo.
    assert.equal(recuperado.translations, undefined);
    assert.equal(recuperado.translationTarget, "fr");
    assert.equal(recuperado.translationElapsedMs, 3_100);
    assert.equal(recuperado.translationModel, "facebook/m2m100_418M");
    // Y quien sí sabe leer la forma nueva ve un idioma, no ninguno.
    assert.deepEqual(
      translationOutcomesOf(recuperado).map((entrada) => [entrada.targetLanguage, entrada.failure]),
      [["fr", null]]
    );

    const final = await finalizeDesktopExport({
      request: escenario.request,
      result: recuperado,
      fallbackExportDirectory: escenario.salida,
      onProgress: () => undefined
    });
    assert.deepEqual((await readdir(escenario.salida)).sort(), [
      "programa - subtitulado.mkv", "programa.fr.srt", "programa.fr.txt", "programa.srt", "programa.txt"
    ]);
    assert.match(await readFile(join(escenario.salida, "programa.fr.srt"), "utf8"), /\[fr\] Hoy/u);
    assert.deepEqual(
      (await pistasDeSubtitulos(final.embeddedVideoPath!)).map((pista) => pista.language),
      ["spa", "fra"]
    );
    // Al exportar, el tiempo de la traducción de ayer no se pierde: es lo que la tarjeta enseña.
    assert.equal(final.translationElapsedMs, 3_100);
    assert.equal(final.translationModel, "facebook/m2m100_418M");

    // Y se vuelve a guardar, ya con la lista, sin que el idioma se caiga por el camino.
    const tercera = abrirCola(escenario);
    tercera.saveQueue([{
      id: "trabajo",
      inspection: escenario.inspection,
      request: escenario.request,
      status: "completed",
      result: final,
      error: ""
    }]);
    tercera.close();
    const cuarta = abrirCola(escenario);
    const devuelto = cuarta.loadQueue()[0]!.result!;
    cuarta.close();
    assert.deepEqual(
      devuelto.translations?.map((entrada) => [entrada.targetLanguage, entrada.srtPath]),
      [["fr", join(escenario.salida, "programa.fr.srt")]]
    );
    assert.equal(devuelto.translationTarget, "fr");
    assert.equal(devuelto.translatedSrtPath, join(escenario.salida, "programa.fr.srt"));
  } finally {
    await rm(escenario.root, { recursive: true, force: true });
  }
});

test("reanudar un idioma no toca el checkpoint del otro, y el del nombre antiguo se sigue aprovechando", { timeout: 120_000 }, async (context) => {
  if (await saltarSinSidecar(context)) return;
  /**
   * Invariante 10 con la forma que toma en P1-05.
   *
   * Hasta esta tanda cada idioma tenía su carpeta —`translation/local.fr`— porque cada idioma era un
   * proceso; ahora los N comparten proceso y por tanto comparten carpeta, y el checkpoint lleva el
   * idioma en el nombre. Si nadie adoptara lo de ayer, quien tenga a medias la traducción de una
   * película la perdería **justo al actualizar**, con la carpeta anterior llena y nadie mirándola.
   *
   * Por eso el checkpoint sembrado no dice «cue 1» sino una frase reconocible: que aparezca en el
   * archivo entregado es la prueba de que el trabajo de ayer se aprovechó de verdad y no se
   * retradujo por detrás.
   */
  const idiomas: TranslationLanguage[] = ["fr", "de"];
  const escenario = await montarEscenario("checkpoints", {
    translationTarget: "fr",
    translationTargets: idiomas
  });
  try {
    const textos = escenario.composition.cues.map((cue) => cue.text);
    const deAyer = textos.map((_, indice) => `RECUPERADO DE AYER ${indice + 1}`);
    const anterior = join(escenario.work, "translation", "local.fr");
    await mkdir(anterior, { recursive: true });
    await writeFile(join(anterior, "translation-checkpoint.json"), `${JSON.stringify({
      schema_version: 2,
      source_digest: digestFalso(textos, SOURCE_LANGUAGE, "fr", HY_MT2_FAST_MODEL),
      source_language: SOURCE_LANGUAGE,
      target_language: "fr",
      model: HY_MT2_FAST_MODEL,
      backend: "hy-mt2",
      profile: "fast",
      translations: deAyer
    }, null, 2)}\n`, "utf8");

    const primera = await traducir(escenario, idiomas);
    // El francés vuelve entero del checkpoint de ayer y el alemán se traduce ahora.
    assert.deepEqual(primera.outcomes.map((entrada) => entrada.resumedItems), [textos.length, 0]);
    const compartida = join(escenario.work, "translation", "local");
    assert.deepEqual((await readdir(compartida)).sort(), [
      "translation-checkpoint.de.json", "translation-checkpoint.fr.json"
    ]);
    // Se copió, no se movió: quien vuelva a la versión anterior sigue encontrando su trabajo donde
    // esa versión lo busca.
    assert.equal(
      JSON.parse(await readFile(join(anterior, "translation-checkpoint.json"), "utf8")).translations[0],
      "RECUPERADO DE AYER 1"
    );
    // Y traducir el alemán no tocó el checkpoint del francés: cada idioma escribe sólo el suyo.
    assert.deepEqual(
      JSON.parse(await readFile(join(compartida, "translation-checkpoint.fr.json"), "utf8")).translations,
      deAyer
    );

    const final = await finalizeDesktopExport({
      request: escenario.request,
      result: resultadoDelTrabajo(escenario, primera.outcomes),
      fallbackExportDirectory: escenario.salida,
      onProgress: () => undefined
    });
    // La hora de trabajo de ayer está en el archivo que recibe el usuario. Es lo que estaba en juego.
    assert.match(await readFile(join(escenario.salida, "programa.fr.srt"), "utf8"), /RECUPERADO DE AYER 1/u);
    assert.match(await readFile(join(escenario.salida, "programa.de.srt"), "utf8"), /\[de\] Hoy abrimos/u);
    assert.deepEqual(
      (await pistasDeSubtitulos(final.embeddedVideoPath!)).map((pista) => pista.language),
      ["spa", "fra", "deu"]
    );

    /**
     * Y una segunda pasada sobre la misma carpeta —lo que pasa al reintentar un trabajo— no vuelve a
     * traducir nada: los dos idiomas salen de su propio checkpoint. Se mide por lo que **no** ocurre,
     * que es que nadie anuncie una carga de modelo; el worker de verdad ni siquiera importa torch en
     * ese caso.
     */
    const segunda = await traducir(escenario, idiomas);
    assert.deepEqual(segunda.outcomes.map((entrada) => entrada.resumedItems), [textos.length, textos.length]);
    assert.equal(segunda.avances.some((evento) => evento.stage === "loading"), false);
    assert.equal(segunda.outcomes[0]?.translation.failure, null);
    assert.match(
      await readFile(segunda.outcomes[0]!.translation.srtPath!, "utf8"),
      /RECUPERADO DE AYER 1/u,
      "al reanudar, el francés dejó de salir de su checkpoint"
    );
  } finally {
    await rm(escenario.root, { recursive: true, force: true });
  }
});

test("el nombre del checkpoint por idioma es el mismo en los dos lados del tubo", async () => {
  /**
   * El traductor de las pruebas de arriba es un doble, así que por sí solo podría estar de acuerdo
   * consigo mismo: comprueba que reanudar funciona con **los nombres que él inventó**. Lo que hace
   * que eso signifique algo es que los dos extremos de verdad usen esos mismos nombres, y esos dos
   * extremos están en lenguajes distintos y los escribieron manos distintas.
   *
   * `apps/desktop` adopta el checkpoint de ayer con el nombre nuevo y `workers/translator` lo busca
   * con ese nombre. Si uno de los dos lo cambia, lo que se pierde es el progreso de un trabajo largo
   * y **no lo nota nadie**: reanudar simplemente vuelve a empezar, en silencio. Por eso se lee el
   * código, igual que hacen las pruebas del `.qa.json` y del cableado IPC con los tramos que no se
   * pueden ejecutar en la suite.
   *
   * Ésta es la única de este archivo sin la guarda del sidecar, y a propósito: no ejecuta ningún
   * binario, sólo lee los dos extremos del tubo. Un clon sin el FFmpeg que se distribuye tiene que
   * seguir corriéndola.
   */
  const worker = await readFile(new URL("../workers/translator/worker.py", import.meta.url), "utf8");
  assert.match(
    worker,
    /f"translation-checkpoint\.\{target_language\}\.json"/u,
    "el worker ya no escribe el checkpoint con el idioma en el nombre"
  );
  assert.match(
    worker,
    /LEGACY_CHECKPOINT_NAME\s*=\s*"translation-checkpoint\.json"/u,
    "el worker ya no lee el checkpoint anterior a P1-05 como respaldo"
  );
  const trabajo = await readFile(new URL("../apps/desktop/src/translation-job.ts", import.meta.url), "utf8");
  assert.match(
    trabajo,
    /`translation-checkpoint\.\$\{language\}\.json`/u,
    "el trabajo adopta el checkpoint de ayer con otro nombre que el que el worker busca"
  );
  // Y lo adopta desde la carpeta de la versión anterior, que era una por idioma.
  assert.match(trabajo, /`\$\{options\.providerName\}\.\$\{language\}`/u);
});

/**
 * Las pistas de subtítulos ya integradas, leídas del contenedor con ffprobe.
 *
 * Vive al final porque es infraestructura: lo que interesa arriba es qué se comprueba, no cómo se
 * pregunta. Se pregunta y no se da por bueno porque lo que decide si el reproductor ofrece
 * «Français» es lo que quedó escrito en el archivo, no lo que la aplicación creyó pasarle a FFmpeg.
 */
async function pistasDeSubtitulos(path: string): Promise<{ language: string; title: string }[]> {
  const ffprobe = await resolveMediaBinary("ffprobe");
  const salida = await runCommand(ffprobe, [
    "-v", "error",
    "-select_streams", "s",
    "-show_entries", "stream_tags=language,title",
    "-of", "json",
    resolve(path)
  ]);
  assert.equal(salida.exitCode, 0, salida.stderr);
  const leido = JSON.parse(salida.stdout) as { streams?: { tags?: { language?: string; title?: string } }[] };
  return (leido.streams ?? []).map((stream) => ({
    language: stream.tags?.language ?? "",
    title: stream.tags?.title ?? ""
  }));
}
