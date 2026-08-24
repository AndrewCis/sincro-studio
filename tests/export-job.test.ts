import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createExportPlan, deliveryFormatsForFrameRate, finalizeDesktopExport } from "../apps/desktop/src/export-job.js";
import { audioExportExtension } from "../packages/media-core/src/index.js";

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
