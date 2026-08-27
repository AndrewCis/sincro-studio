import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createExportPlan, deliveryFormatsForFrameRate, finalizeDesktopExport, languageTag } from "../apps/desktop/src/export-job.js";
import { translationOutcomesOf } from "../apps/desktop/src/translation-targets.js";
import { audioExportExtension } from "../packages/media-core/src/index.js";
import { TRANSLATION_LANGUAGES } from "../packages/translation-core/src/index.js";

test("usa el nombre exacto del medio y agrupa conflictos sin sobrescribir", async () => {
  const directory = await mkdtemp(join(tmpdir(), "sincro-export-plan-"));
  try {
    const sourcePath = join(directory, "3. La Revolución del Cacao.mp4");
    const exact = await createExportPlan({
      directory,
      sourcePath,
      outputFormat: "both",
      translationTarget: "en",
      embedSubtitles: true
    });
    assert.equal(exact.srtPath, join(directory, "3. La Revolución del Cacao.srt"));
    assert.equal(exact.textPath, join(directory, "3. La Revolución del Cacao.txt"));
    assert.equal(exact.translatedSrtPath, join(directory, "3. La Revolución del Cacao.en.srt"));
    assert.equal(exact.embeddedVideoPath, join(directory, "3. La Revolución del Cacao - subtitulado.mp4"));

    await writeFile(exact.srtPath!, "ocupado", "utf8");
    const conflict = await createExportPlan({
      directory,
      sourcePath,
      outputFormat: "both",
      translationTarget: "en",
      embedSubtitles: true
    });
    assert.equal(conflict.srtPath, join(directory, "3. La Revolución del Cacao (2).srt"));
    assert.equal(conflict.translatedTextPath, join(directory, "3. La Revolución del Cacao (2).en.txt"));
    assert.equal(conflict.embeddedVideoPath, join(directory, "3. La Revolución del Cacao (2) - subtitulado.mp4"));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("permite cualquier combinación de entregables, incluso sólo video", async () => {
  const directory = await mkdtemp(join(tmpdir(), "sincro-export-custom-"));
  try {
    const sourcePath = join(directory, "programa.mp4");
    const textOnly = await createExportPlan({
      directory,
      sourcePath,
      outputFormat: "text",
      translationTarget: null,
      exportSrt: false,
      exportText: true,
      embedSubtitles: false
    });
    assert.equal(textOnly.srtPath, null);
    assert.equal(textOnly.textPath, join(directory, "programa.txt"));
    assert.equal(textOnly.embeddedVideoPath, null);

    const videoOnly = await createExportPlan({
      directory,
      sourcePath,
      outputFormat: "srt",
      translationTarget: "en",
      exportSrt: false,
      exportText: false,
      embedSubtitles: true
    });
    assert.equal(videoOnly.srtPath, null);
    assert.equal(videoOnly.textPath, null);
    assert.equal(videoOnly.translatedSrtPath, null);
    assert.equal(videoOnly.embeddedVideoPath, join(directory, "programa - subtitulado.mp4"));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("los formatos profesionales entran en la busqueda de nombre libre", async () => {
  /**
   * Si el `.ttml` de una entrega anterior existe y el `.srt` no, el juego entero tiene que
   * desplazarse a «(2)». Sin esto, la exportacion elegiria un nombre mirando solo los archivos que
   * ya conocia y pisaria un TTML que alguien entrego ayer.
   */
  const carpeta = await mkdtemp(join(tmpdir(), "sincro-export-"));
  try {
    await writeFile(join(carpeta, "clip.ttml"), "entrega anterior", "utf8");
    const plan = await createExportPlan({
      directory: carpeta,
      sourcePath: join(carpeta, "clip.mp4"),
      outputFormat: "srt",
      translationTarget: null,
      embedSubtitles: false,
      exportTtml: true
    });
    assert.equal(plan.stem, "clip (2)");
    assert.ok(plan.ttmlPath?.endsWith("clip (2).ttml"), String(plan.ttmlPath));
    assert.ok(plan.srtPath?.endsWith("clip (2).srt"), String(plan.srtPath));
    // Lo que no se pidio no se planifica: null es «no se pidio», no una ruta vacia.
    assert.equal(plan.stlPath, null);
    assert.equal(plan.ittPath, null);
    assert.equal(plan.assPath, null);
  } finally {
    await rm(carpeta, { recursive: true, force: true });
  }
});

test("que formatos admite cada cadencia, decidido antes de transcribir y no despues", () => {
  /**
   * Enterarse de que EBU-STL no admite 24 fps DESPUES de una hora de transcripcion seria la peor
   * forma de saberlo. Esta funcion es la que la interfaz usa para apagar las casillas imposibles.
   *
   * EBU Tech 3264 define exactamente dos formatos de disco, STL25.01 y STL30.01: 24, 23,976 y 29,97
   * se rechazan a proposito en vez de mapearse al mas cercano, porque declarar 30 sobre material a
   * 29,97 desincroniza casi dos segundos por hora.
   */
  assert.deepEqual(deliveryFormatsForFrameRate(25), { ttml: true, itt: true, stl: true, ass: true });
  assert.deepEqual(deliveryFormatsForFrameRate(30), { ttml: true, itt: true, stl: true, ass: true });

  // A 24 fps el iTT si se puede escribir y el EBU-STL no. Es la distincion que importa.
  assert.deepEqual(deliveryFormatsForFrameRate(24), { ttml: true, itt: true, stl: false, ass: true });
  assert.deepEqual(deliveryFormatsForFrameRate(29.97), { ttml: true, itt: true, stl: false, ass: true });

  // Sin cadencia sobreviven los dos que no la necesitan: TTML escribe tiempos de reloj y ASS,
  // centesimas. Los otros dos no se pueden ofrecer.
  assert.deepEqual(deliveryFormatsForFrameRate(null), { ttml: true, itt: false, stl: false, ass: true });
  assert.deepEqual(deliveryFormatsForFrameRate(undefined), { ttml: true, itt: false, stl: false, ass: true });

  // Y una cadencia que el codigo de tiempo no sabe escribir tampoco da iTT, aunque sea utilizable
  // para el resto del programa: camara lenta de telefono a 120 fps.
  assert.equal(deliveryFormatsForFrameRate(120).itt, false);
  assert.equal(deliveryFormatsForFrameRate(120).ttml, true);
});

test("exportar escribe de verdad los cuatro formatos profesionales, y salen del SRT entregado", async () => {
  /**
   * La prueba que demuestra el CABLEADO, no los serializadores: que pedir los formatos en la
   * peticion termine en cuatro archivos en la carpeta del usuario. Los serializadores tienen sus
   * propios bancos; lo que aqui podria estar roto es el camino, y un camino roto no lo ve ninguno
   * de ellos.
   *
   * Se comprueba ademas que los tres formatos salgan DEL SRT: si alguno leyera otra fuente, el texto
   * podria divergir del archivo que el usuario revisa, que es justo lo que este diseno evita.
   */
  const trabajo = await mkdtemp(join(tmpdir(), "sincro-e2e-"));
  try {
    const medio = join(trabajo, "clip.mp4");
    await writeFile(medio, "no es un video de verdad, pero existe y no se toca", "utf8");
    const artefactos = join(trabajo, "artefactos");
    await mkdir(artefactos, { recursive: true });
    const srtOrigen = join(artefactos, "local.srt");
    await writeFile(
      srtOrigen,
      "1\r\n00:00:01,000 --> 00:00:02,000\r\nEn el Ecuador\r\n\r\n2\r\n00:00:03,000 --> 00:00:04,000\r\nhay un problema\r\n",
      "utf8"
    );
    const destino = join(trabajo, "salida");

    const peticion = {
      provider: "local", sourcePath: medio, sourceUrl: null, trackOrdinal: 0, channelIndex: null,
      locale: "es-EC", durationSeconds: 10, charactersPerLine: 42, maxLines: 2,
      outputFormat: "srt", translationTarget: null,
      exportSettings: {
        destination: "sincro-folder", exportSrt: true, exportText: false, embedSubtitles: false,
        exportTtml: true, exportItt: true, exportStl: true, exportAss: true, deliveryFrameRate: 25
      }
    } as unknown as Parameters<typeof finalizeDesktopExport>[0]["request"];

    const resultado = await finalizeDesktopExport({
      request: peticion,
      result: {
        jobId: "prueba", provider: "local", artifactDirectory: artefactos, outputDirectory: artefactos,
        outputFormat: "srt", srtPath: srtOrigen, textPath: null,
        normalizedPath: join(artefactos, "local.normalized.json"),
        translatedSrtPath: null, translatedTextPath: null, embeddedVideoPath: null,
        translationTarget: null, translationElapsedMs: 0, durationSeconds: 10, elapsedMs: 100,
        peakVramMiB: null, wordCount: 6, cueCount: 2, warningCount: 0, wordsOutsideSpeech: null,
        estimatedCostUsd: 0
      } as unknown as Parameters<typeof finalizeDesktopExport>[0]["result"],
      fallbackExportDirectory: destino,
      onProgress: () => undefined
    });

    // Los cuatro existen y el resultado los declara.
    for (const ruta of [resultado.ttmlPath, resultado.ittPath, resultado.stlPath, resultado.assPath]) {
      assert.ok(ruta, "el resultado tiene que declarar la ruta de cada formato pedido");
      assert.ok((await stat(ruta!)).size > 0, `${ruta} salio vacio`);
    }

    // Y llevan el texto del SRT, que es de donde tienen que salir.
    const ttml = await readFile(resultado.ttmlPath!, "utf8");
    assert.ok(ttml.includes("En el Ecuador") && ttml.includes("hay un problema"), ttml.slice(0, 400));
    assert.ok(ttml.includes('xml:lang="spa"'), "el idioma del trabajo tiene que viajar al TTML");
    const ass = await readFile(resultado.assPath!, "utf8");
    assert.ok(ass.includes("En el Ecuador"), ass.slice(0, 300));

    // El EBU-STL es binario: se comprueba su forma, que es lo que lo hace legible para una emisora.
    const stl = await readFile(resultado.stlPath!);
    assert.equal((stl.byteLength - 1_024) % 128, 0, "el STL no es GSI de 1024 mas bloques de 128");

    // Y el medio original sigue intacto: la exportacion nunca lo toca (invariante 7).
    assert.equal(await readFile(medio, "utf8"), "no es un video de verdad, pero existe y no se toca");
  } finally {
    await rm(trabajo, { recursive: true, force: true });
  }
});

test("pedir iTT con una cadencia que no lo admite no deja media entrega en el disco", async () => {
  /**
   * Un juego incompleto de entregables es peor que ninguno, porque parece completo: el usuario ve el
   * `.srt` y el `.ttml` en su carpeta y da por hecho que el `.itt` que pidio tambien esta.
   */
  const trabajo = await mkdtemp(join(tmpdir(), "sincro-e2e-"));
  try {
    const medio = join(trabajo, "clip.mp4");
    await writeFile(medio, "medio", "utf8");
    const artefactos = join(trabajo, "artefactos");
    await mkdir(artefactos, { recursive: true });
    const srtOrigen = join(artefactos, "local.srt");
    await writeFile(srtOrigen, "1\r\n00:00:01,000 --> 00:00:02,000\r\nHola\r\n", "utf8");
    const destino = join(trabajo, "salida");

    const peticion = {
      provider: "local", sourcePath: medio, sourceUrl: null, trackOrdinal: 0, channelIndex: null,
      locale: "es-EC", durationSeconds: 10, charactersPerLine: 42, maxLines: 2,
      outputFormat: "srt", translationTarget: null,
      exportSettings: {
        destination: "sincro-folder", exportSrt: true, exportText: false, embedSubtitles: false,
        exportItt: true, deliveryFrameRate: null
      }
    } as unknown as Parameters<typeof finalizeDesktopExport>[0]["request"];

    await assert.rejects(
      finalizeDesktopExport({
        request: peticion,
        result: {
          jobId: "prueba", provider: "local", artifactDirectory: artefactos, outputDirectory: artefactos,
          outputFormat: "srt", srtPath: srtOrigen, textPath: null,
          normalizedPath: join(artefactos, "local.normalized.json"),
          translatedSrtPath: null, translatedTextPath: null, embeddedVideoPath: null,
          translationTarget: null, translationElapsedMs: 0, durationSeconds: 10, elapsedMs: 100,
          peakVramMiB: null, wordCount: 1, cueCount: 1, warningCount: 0, wordsOutsideSpeech: null,
          estimatedCostUsd: 0
        } as unknown as Parameters<typeof finalizeDesktopExport>[0]["result"],
        fallbackExportDirectory: destino,
        onProgress: () => undefined
      }),
      /cadencia/u
    );

    // Y la carpeta queda LIMPIA: ni el SRT que si se habia copiado sobrevive.
    const quedaron = await readdir(destino).catch(() => []);
    assert.deepEqual(quedaron, [], `quedaron restos: ${quedaron.join(", ")}`);
  } finally {
    await rm(trabajo, { recursive: true, force: true });
  }
});

test("la pista de audio se planifica con la extension de SU codec, no la del original", async () => {
  /**
   * El fallo que esto cierra, senalado por la lente de robustez el 23 de agosto de 2026: el cableado
   * natural es derivar la extension del codec de origen, y eso es correcto al COPIAR la pista y
   * falso al extraer un canal, porque ahi el archivo ya no lleva ese codec sino PCM. Con un origen
   * AAC daba `.m4a` y FFmpeg moria con «Could not find tag for codec pcm_s16le».
   *
   * Se comprueba sobre el plan y no ejecutando FFmpeg: lo que puede estar mal es el NOMBRE, y
   * `exportAudioTrack` ya tiene su propio banco para lo que escribe.
   */
  const carpeta = await mkdtemp(join(tmpdir(), "sincro-audio-"));
  try {
    const copia = await createExportPlan({
      directory: carpeta,
      sourcePath: join(carpeta, "clip.mp4"),
      outputFormat: "srt",
      translationTarget: null,
      embedSubtitles: false,
      audioExtension: audioExportExtension("aac", null)
    });
    assert.ok(copia.audioPath?.endsWith("clip - audio.m4a"), String(copia.audioPath));

    const canal = await createExportPlan({
      directory: carpeta,
      sourcePath: join(carpeta, "clip.mp4"),
      outputFormat: "srt",
      translationTarget: null,
      embedSubtitles: false,
      audioExtension: audioExportExtension("aac", 1)
    });
    assert.ok(canal.audioPath?.endsWith("clip - audio.wav"), String(canal.audioPath));

    // El sufijo « - audio» no es decoracion: sin el, exportar el audio de un .m4a junto al medio
    // original chocaria con el nombre del propio medio.
    assert.ok(!copia.audioPath?.endsWith("clip.m4a"), "el audio no puede llamarse como el medio");

    // Y sin pedirlo no se planifica nada.
    const sinAudio = await createExportPlan({
      directory: carpeta,
      sourcePath: join(carpeta, "clip.mp4"),
      outputFormat: "srt",
      translationTarget: null,
      embedSubtitles: false
    });
    assert.equal(sinAudio.audioPath, null);
  } finally {
    await rm(carpeta, { recursive: true, force: true });
  }
});

/* ------------------------------------------------------------------------------------------------
 * P1-05: N idiomas en la misma entrega.
 * ---------------------------------------------------------------------------------------------- */

const SRT_DE_PRUEBA = "1\r\n00:00:01,000 --> 00:00:02,000\r\nEn el Ecuador\r\n";

type PeticionDePrueba = Parameters<typeof finalizeDesktopExport>[0]["request"];
type ResultadoDePrueba = Parameters<typeof finalizeDesktopExport>[0]["result"];

/**
 * Las dos fabricas de abajo existen porque una peticion y un resultado completos son treinta campos
 * de los que estas pruebas usan cinco, y repetirlos enteros esconderia justo el campo que cada
 * prueba esta mirando. El `as unknown as` es el mismo que ya usan las pruebas de mas arriba.
 */
function peticionDePrueba(medio: string, extra: Record<string, unknown> = {}): PeticionDePrueba {
  return {
    provider: "local", sourcePath: medio, sourceUrl: null, trackOrdinal: 0, channelIndex: null,
    locale: "es-EC", durationSeconds: 10, charactersPerLine: 42, maxLines: 2,
    outputFormat: "both", translationTarget: null,
    exportSettings: { destination: "sincro-folder", embedSubtitles: false },
    ...extra
  } as unknown as PeticionDePrueba;
}

function resultadoDePrueba(artefactos: string, extra: Record<string, unknown> = {}): ResultadoDePrueba {
  return {
    jobId: "prueba", provider: "local", artifactDirectory: artefactos, outputDirectory: artefactos,
    outputFormat: "both",
    srtPath: join(artefactos, "local.srt"), textPath: join(artefactos, "local.txt"),
    normalizedPath: join(artefactos, "local.normalized.json"),
    translatedSrtPath: null, translatedTextPath: null, embeddedVideoPath: null,
    translationTarget: null, translationElapsedMs: 0, durationSeconds: 10, elapsedMs: 100,
    peakVramMiB: null, wordCount: 3, cueCount: 1, warningCount: 0, wordsOutsideSpeech: null,
    estimatedCostUsd: 0,
    ...extra
  } as unknown as ResultadoDePrueba;
}

/** Los artefactos internos de una traduccion que salio bien. */
async function escribirTraduccion(artefactos: string, idioma: string): Promise<void> {
  await Promise.all([
    writeFile(join(artefactos, `local.${idioma}.srt`), SRT_DE_PRUEBA, "utf8"),
    writeFile(join(artefactos, `local.${idioma}.txt`), `texto en ${idioma}`, "utf8")
  ]);
}

function traduccionBuena(artefactos: string, idioma: string, elapsedMs: number): Record<string, unknown> {
  return {
    targetLanguage: idioma,
    srtPath: join(artefactos, `local.${idioma}.srt`),
    textPath: join(artefactos, `local.${idioma}.txt`),
    elapsedMs, model: "modelo-de-prueba", profile: "quality", fallbackReason: null, failure: null
  };
}

test("todos los idiomas que el traductor admite tienen etiqueta de contenedor", () => {
  /**
   * «Language tags correctos» es literalmente el criterio de aceptacion de P1-05, y con una sola
   * pista nadie lo notaba: la tabla tenia los nueve idiomas de la interfaz y los otros noventa y uno
   * que el traductor admite salian como `und`. Una pista `und` entre varias es una pista que el
   * reproductor no sabe ofrecer.
   *
   * Esta prueba tambien es la que avisa cuando alguien anade un idioma a `translation-core` y se
   * olvida de la tabla, que es como volveria a pasar.
   */
  const codigos = TRANSLATION_LANGUAGES.map((idioma) => idioma.code);
  assert.deepEqual(codigos.filter((codigo) => languageTag(codigo) === "und"), []);

  // Y dos idiomas distintos no pueden compartir etiqueta: dos pistas con el mismo tag son
  // indistinguibles en el menu del reproductor.
  const etiquetas = codigos.map((codigo) => languageTag(codigo));
  assert.equal(new Set(etiquetas).size, etiquetas.length);

  // La variante terminologica de ISO 639-2, que es la que ya usaba esta tabla: `deu`, no `ger`.
  assert.equal(languageTag("de-DE"), "deu");
  assert.equal(languageTag("zh-CN"), "zho");
  assert.equal(languageTag("nl"), "nld");
  // `ns` no es ISO: es como M2M100 llama al sotho del norte, y su ISO 639-2 es `nso`.
  assert.equal(languageTag("ns"), "nso");
  // Lo que no se conoce sigue saliendo como `und` en vez de inventarse una etiqueta.
  assert.equal(languageTag("qq"), "und");
});

test("planifica un juego de archivos por idioma con el patron de nombre de siempre", async () => {
  /**
   * El patron no cambia con N idiomas: sigue siendo `<base>.<idioma>.srt` y `<base>.<idioma>.txt`.
   * Y el orden es el que puso el usuario, no el alfabetico: si cancela a la mitad se lleva hechos
   * los que mas le importaban.
   */
  const carpeta = await mkdtemp(join(tmpdir(), "sincro-export-n-"));
  try {
    const medio = join(carpeta, "programa.mp4");
    const plan = await createExportPlan({
      directory: carpeta,
      sourcePath: medio,
      outputFormat: "both",
      translationTarget: "pt",
      translationTargets: ["pt", "de", "fr"],
      embedSubtitles: false
    });
    assert.deepEqual(plan.translations.map((traduccion) => traduccion.targetLanguage), ["pt", "de", "fr"]);
    assert.equal(plan.translations[0]?.srtPath, join(carpeta, "programa.pt.srt"));
    assert.equal(plan.translations[0]?.textPath, join(carpeta, "programa.pt.txt"));
    assert.equal(plan.translations[2]?.srtPath, join(carpeta, "programa.fr.srt"));

    // Los campos en singular se quedan y apuntan al primero de la lista: lo que hoy los lee sigue
    // leyendo un archivo que existe.
    assert.equal(plan.translatedSrtPath, join(carpeta, "programa.pt.srt"));
    assert.equal(plan.translatedTextPath, join(carpeta, "programa.pt.txt"));

    // Sin la lista manda el singular, que es lo que trae un trabajo encolado antes de P1-05.
    const viejo = await createExportPlan({
      directory: carpeta,
      sourcePath: medio,
      outputFormat: "both",
      translationTarget: "en",
      embedSubtitles: false
    });
    assert.deepEqual(viejo.translations.map((traduccion) => traduccion.targetLanguage), ["en"]);
    assert.equal(viejo.translatedSrtPath, join(carpeta, "programa.en.srt"));

    // Y con `outputFormat: "text"` no hay `.srt` de ningun idioma, no uno vacio.
    const soloTexto = await createExportPlan({
      directory: carpeta,
      sourcePath: medio,
      outputFormat: "text",
      translationTarget: null,
      translationTargets: ["pt", "fr"],
      embedSubtitles: false
    });
    assert.deepEqual(soloTexto.translations.map((traduccion) => traduccion.srtPath), [null, null]);
    assert.equal(soloTexto.translations[1]?.textPath, join(carpeta, "programa.fr.txt"));
  } finally {
    await rm(carpeta, { recursive: true, force: true });
  }
});

test("los N idiomas entran en la busqueda de nombre libre y ningun nombre choca con otro", async () => {
  /**
   * Dos idiomas nunca dan el mismo nombre, pero un idioma y un sufijo del original si podrian: por
   * eso se comprueba sobre un medio que YA se llama «clip.it», traduciendo justamente a «it» y con
   * todos los entregables pedidos a la vez. Si dos coincidieran, el segundo en escribirse fallaria
   * con EEXIST y se caeria la entrega entera.
   */
  const carpeta = await mkdtemp(join(tmpdir(), "sincro-export-choque-"));
  try {
    // Una entrega anterior dejo el frances: el juego entero tiene que desplazarse a «(2)», tambien
    // por culpa de un archivo que solo existe por un idioma.
    await writeFile(join(carpeta, "programa.fr.srt"), "entrega anterior", "utf8");
    const desplazado = await createExportPlan({
      directory: carpeta,
      sourcePath: join(carpeta, "programa.mp4"),
      outputFormat: "both",
      translationTarget: "pt",
      translationTargets: ["pt", "fr"],
      embedSubtitles: true
    });
    assert.equal(desplazado.stem, "programa (2)");
    assert.equal(desplazado.translations[1]?.srtPath, join(carpeta, "programa (2).fr.srt"));

    const todo = await createExportPlan({
      directory: carpeta,
      sourcePath: join(carpeta, "clip.it.mkv"),
      outputFormat: "both",
      translationTarget: "it",
      translationTargets: ["it", "is", "id"],
      embedSubtitles: true,
      exportTtml: true,
      exportItt: true,
      exportStl: true,
      exportAss: true,
      audioExtension: ".wav"
    });
    assert.equal(todo.stem, "clip.it");
    assert.equal(todo.srtPath, join(carpeta, "clip.it.srt"));
    // El original y el italiano no chocan: el traducido siempre lleva el idioma DENTRO del nombre.
    assert.equal(todo.translations[0]?.srtPath, join(carpeta, "clip.it.it.srt"));

    const nombres = [
      todo.srtPath,
      todo.textPath,
      ...todo.translations.flatMap((traduccion) => [traduccion.srtPath, traduccion.textPath]),
      todo.embeddedVideoPath,
      todo.ttmlPath,
      todo.ittPath,
      todo.stlPath,
      todo.assPath,
      todo.audioPath
    ].filter((ruta): ruta is string => Boolean(ruta));
    // Dos del original, seis de los tres idiomas, el video, los cuatro profesionales y el audio.
    assert.equal(nombres.length, 14, `faltan entregables en el plan: ${nombres.join(", ")}`);
    // En minusculas porque el disco de Windows no distingue mayusculas: dos nombres que solo se
    // diferencien en eso serian el mismo archivo.
    const distintos = new Set(nombres.map((ruta) => ruta.toLowerCase()));
    assert.equal(distintos.size, nombres.length, `dos entregables piden el mismo nombre: ${nombres.join(", ")}`);
  } finally {
    await rm(carpeta, { recursive: true, force: true });
  }
});

test("tres idiomas con uno fallido dejan dos juegos de archivos, no tres", async () => {
  /**
   * El criterio de aceptacion de P1-05: fallar un idioma no borra los demas. El aleman no deja ni
   * un archivo de cero bytes ni desaparece de la lista —su motivo tiene que llegar a la interfaz—,
   * y los campos en singular apuntan a la primera traduccion que SI salio, no a la primera a secas.
   */
  const trabajo = await mkdtemp(join(tmpdir(), "sincro-multi-"));
  try {
    const medio = join(trabajo, "clip.mp4");
    await writeFile(medio, "no es un video de verdad, pero existe y no se toca", "utf8");
    const artefactos = join(trabajo, "artefactos");
    await mkdir(artefactos, { recursive: true });
    await Promise.all([
      writeFile(join(artefactos, "local.srt"), SRT_DE_PRUEBA, "utf8"),
      writeFile(join(artefactos, "local.txt"), "texto original", "utf8"),
      escribirTraduccion(artefactos, "pt"),
      escribirTraduccion(artefactos, "fr")
    ]);
    const destino = join(trabajo, "salida");

    const final = await finalizeDesktopExport({
      request: peticionDePrueba(medio, { translationTargets: ["pt", "de", "fr"] }),
      result: resultadoDePrueba(artefactos, {
        translations: [
          traduccionBuena(artefactos, "pt", 1_200),
          {
            targetLanguage: "de", srtPath: null, textPath: null, elapsedMs: 300,
            model: null, profile: null, fallbackReason: null, failure: "translation_failed"
          },
          traduccionBuena(artefactos, "fr", 1_500)
        ],
        // Los campos en singular llegan como los deja el trabajo: la primera que salio bien.
        translationTarget: "pt",
        translatedSrtPath: join(artefactos, "local.pt.srt"),
        translatedTextPath: join(artefactos, "local.pt.txt"),
        translationElapsedMs: 1_200
      }),
      fallbackExportDirectory: destino,
      onProgress: () => undefined
    });

    // Dos juegos traducidos y ninguno del aleman: seis archivos, no ocho.
    const entregados = (await readdir(destino)).sort();
    assert.deepEqual(entregados, [
      "clip.fr.srt", "clip.fr.txt", "clip.pt.srt", "clip.pt.txt", "clip.srt", "clip.txt"
    ]);

    // El fallido sigue en la lista, con su motivo y sin rutas que no existen.
    const lista = translationOutcomesOf(final);
    assert.deepEqual(lista.map((traduccion) => traduccion.targetLanguage), ["pt", "de", "fr"]);
    assert.equal(lista[1]?.failure, "translation_failed");
    assert.equal(lista[1]?.srtPath, null);
    assert.equal(lista[1]?.textPath, null);

    // Y los dos que salieron apuntan a la carpeta del usuario, no a la de artefactos.
    assert.equal(lista[0]?.srtPath, join(destino, "clip.pt.srt"));
    assert.equal(lista[0]?.textPath, join(destino, "clip.pt.txt"));
    assert.equal(lista[0]?.elapsedMs, 1_200);
    assert.equal(lista[2]?.srtPath, join(destino, "clip.fr.srt"));
    assert.equal(lista[2]?.failure, null);

    // Los campos en singular: la primera que salio bien, y un archivo que de verdad esta ahi.
    assert.equal(final.translationTarget, "pt");
    assert.equal(final.translatedSrtPath, join(destino, "clip.pt.srt"));
    assert.equal(final.translatedTextPath, join(destino, "clip.pt.txt"));
    assert.ok((await stat(final.translatedSrtPath!)).size > 0);
    assert.equal(await readFile(join(destino, "clip.fr.txt"), "utf8"), "texto en fr");

    // Y el medio original sigue intacto (invariante 7).
    assert.equal(await readFile(medio, "utf8"), "no es un video de verdad, pero existe y no se toca");
  } finally {
    await rm(trabajo, { recursive: true, force: true });
  }
});

test("si un idioma no se puede copiar, la entrega entera se deshace", async () => {
  /**
   * El plan transaccional de D-014 tiene que seguir valiendo con N archivos. Aqui el frances declara
   * un artefacto que no existe —un disco lleno, un antivirus, una carpeta borrada a mitad de camino
   * dan lo mismo— y lo que no puede quedar es el portugues suelto en la carpeta del usuario: media
   * entrega es peor que ninguna, porque parece completa.
   */
  const trabajo = await mkdtemp(join(tmpdir(), "sincro-multi-roto-"));
  try {
    const medio = join(trabajo, "clip.mp4");
    await writeFile(medio, "medio", "utf8");
    const artefactos = join(trabajo, "artefactos");
    await mkdir(artefactos, { recursive: true });
    await Promise.all([
      writeFile(join(artefactos, "local.srt"), SRT_DE_PRUEBA, "utf8"),
      writeFile(join(artefactos, "local.txt"), "texto original", "utf8"),
      escribirTraduccion(artefactos, "pt")
    ]);
    const destino = join(trabajo, "salida");

    await assert.rejects(
      finalizeDesktopExport({
        request: peticionDePrueba(medio, { translationTargets: ["pt", "fr"] }),
        result: resultadoDePrueba(artefactos, {
          translations: [
            traduccionBuena(artefactos, "pt", 1_200),
            // El frances dice que salio bien pero su .srt no esta en el disco.
            traduccionBuena(artefactos, "fr", 1_500)
          ],
          translationTarget: "pt",
          translatedSrtPath: join(artefactos, "local.pt.srt"),
          translatedTextPath: join(artefactos, "local.pt.txt")
        }),
        fallbackExportDirectory: destino,
        onProgress: () => undefined
      }),
      /ENOENT/u
    );

    // Ni el original ni el portugues, que si se habian copiado, sobreviven.
    const quedaron = await readdir(destino).catch(() => []);
    assert.deepEqual(quedaron, [], `quedaron restos: ${quedaron.join(", ")}`);
  } finally {
    await rm(trabajo, { recursive: true, force: true });
  }
});

test("un resultado guardado antes de P1-05 se exporta exactamente como se exportaba ayer", async () => {
  /**
   * Invariante 10 vista desde la exportacion: un trabajo que quedo en la cola con un solo idioma no
   * trae la lista, y de sus campos en singular se deriva una de un solo elemento. Si esto se
   * rompiera, la traduccion de un trabajo de ayer se descartaria en silencio.
   */
  const trabajo = await mkdtemp(join(tmpdir(), "sincro-viejo-"));
  try {
    const medio = join(trabajo, "clip.mp4");
    await writeFile(medio, "medio", "utf8");
    const artefactos = join(trabajo, "artefactos");
    await mkdir(artefactos, { recursive: true });
    await Promise.all([
      writeFile(join(artefactos, "local.srt"), SRT_DE_PRUEBA, "utf8"),
      writeFile(join(artefactos, "local.txt"), "texto original", "utf8"),
      escribirTraduccion(artefactos, "en")
    ]);
    const destino = join(trabajo, "salida");

    const final = await finalizeDesktopExport({
      request: peticionDePrueba(medio, { translationTarget: "en" }),
      result: resultadoDePrueba(artefactos, {
        translationTarget: "en",
        translatedSrtPath: join(artefactos, "local.en.srt"),
        translatedTextPath: join(artefactos, "local.en.txt"),
        translationElapsedMs: 900
      }),
      fallbackExportDirectory: destino,
      onProgress: () => undefined
    });

    assert.equal(final.translatedSrtPath, join(destino, "clip.en.srt"));
    assert.equal(final.translatedTextPath, join(destino, "clip.en.txt"));
    assert.equal(final.translationTarget, "en");
    assert.equal(final.translationElapsedMs, 900);
    assert.deepEqual((await readdir(destino)).sort(), ["clip.en.srt", "clip.en.txt", "clip.srt", "clip.txt"]);

    // Y quien lea el resultado con la funcion nueva ve una lista de uno, no una lista vacia.
    const lista = translationOutcomesOf(final);
    assert.equal(lista.length, 1);
    assert.equal(lista[0]?.targetLanguage, "en");
    assert.equal(lista[0]?.srtPath, join(destino, "clip.en.srt"));
    assert.equal(lista[0]?.failure, null);
  } finally {
    await rm(trabajo, { recursive: true, force: true });
  }
});
