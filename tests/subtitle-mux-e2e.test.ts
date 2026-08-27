import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import { finalizeDesktopExport } from "../apps/desktop/src/export-job.js";
import { translationOutcomesOf } from "../apps/desktop/src/translation-targets.js";
import type { DesktopJobProgress, DesktopJobResult, StartLocalJobRequest } from "../apps/desktop/src/contracts.js";
import {
  inspectMediaStreams,
  muxSoftSubtitles,
  resolveMediaBinary,
  runCommand
} from "../packages/media-core/src/index.js";
import { resolveFixtureFfmpeg } from "./fixture-ffmpeg.js";

const SRT = "1\r\n00:00:00,100 --> 00:00:01,600\r\nLa revolución del cacao.\r\n";

async function generateMedia(path: string): Promise<void> {
  const ffmpeg = await resolveFixtureFfmpeg();
  const result = await runCommand(ffmpeg, [
    "-hide_banner", "-loglevel", "error", "-y",
    "-f", "lavfi", "-i", "color=c=black:s=160x90:d=2",
    "-f", "lavfi", "-i", "sine=frequency=440:duration=2",
    "-map", "0:v:0", "-map", "1:a:0",
    "-c:v", "mpeg4", "-c:a", "aac",
    path
  ]);
  assert.equal(result.exitCode, 0, result.stderr);
}

for (const extension of ["mp4", "mkv"] as const) {
  test(`integra SRT en ${extension.toUpperCase()} conservando los códecs de video y audio`, { timeout: 30_000 }, async () => {
    const directory = await mkdtemp(join(tmpdir(), `sincro-mux-${extension}-`));
    try {
      const source = join(directory, `programa.${extension}`);
      const subtitle = join(directory, "programa.srt");
      const output = join(directory, `programa - subtitulado.${extension}`);
      await Promise.all([generateMedia(source), writeFile(subtitle, SRT, "utf8")]);
      const sourceBefore = await stat(source);
      const input = await inspectMediaStreams(source);
      const muxed = await muxSoftSubtitles({
        inputPath: source,
        outputPath: output,
        subtitles: [{ path: subtitle, language: "spa", title: "Sincro Studio · Original" }]
      });
      const sourceAfter = await stat(source);
      assert.deepEqual(muxed.videoCodecs, input.videoCodecs);
      assert.deepEqual(muxed.audioCodecs, input.audioCodecs);
      assert.deepEqual(muxed.newSubtitleCodecs, [extension === "mp4" ? "mov_text" : "subrip"]);
      assert.equal(sourceAfter.size, sourceBefore.size);
      assert.equal(sourceAfter.mtimeMs, sourceBefore.mtimeMs);
      assert.ok((await stat(output)).size > 0);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
}

test("exporta los entregables con el nombre del video y crea una copia subtitulada", { timeout: 30_000 }, async () => {
  const directory = await mkdtemp(join(tmpdir(), "sincro-final-export-"));
  try {
    const source = join(directory, "3. La Revolución del Cacao.mp4");
    const artifacts = join(directory, "artifacts");
    const output = join(directory, "output");
    const artifactSrt = join(artifacts, "local.srt");
    const artifactText = join(artifacts, "local.txt");
    await generateMedia(source);
    await mkdir(artifacts, { recursive: true });
    await Promise.all([
      writeFile(artifactSrt, SRT, "utf8"),
      writeFile(artifactText, "La revolución del cacao.\n", "utf8")
    ]);
    const request: StartLocalJobRequest = {
      provider: "local",
      sourcePath: source,
      sourceUrl: null,
      trackOrdinal: 0,
      channelIndex: null,
      locale: "es-EC",
      durationSeconds: 2,
      charactersPerLine: 42,
      maxLines: 2,
      outputFormat: "both",
      translationTarget: null,
      exportSettings: { destination: "sincro-folder", embedSubtitles: true }
    };
    const artifactResult: DesktopJobResult = {
      jobId: "test-job",
      provider: "local",
      artifactDirectory: artifacts,
      outputDirectory: artifacts,
      outputFormat: "both",
      srtPath: artifactSrt,
      textPath: artifactText,
      normalizedPath: join(artifacts, "local.normalized.json"),
      translatedSrtPath: null,
      translatedTextPath: null,
      embeddedVideoPath: null,
      translationTarget: null,
      translationElapsedMs: 0,
      durationSeconds: 2,
      elapsedMs: 10,
      peakVramMiB: 100,
      wordCount: 4,
      cueCount: 1,
      warningCount: 0,
      wordsOutsideSpeech: 0,
      estimatedCostUsd: 0
    };
    const progress: DesktopJobProgress[] = [];
    const final = await finalizeDesktopExport({
      request,
      result: artifactResult,
      fallbackExportDirectory: output,
      onProgress: (event) => progress.push(event)
    });
    assert.equal(final.srtPath, join(output, "3. La Revolución del Cacao.srt"));
    assert.equal(final.textPath, join(output, "3. La Revolución del Cacao.txt"));
    assert.equal(final.embeddedVideoPath, join(output, "3. La Revolución del Cacao - subtitulado.mp4"));
    assert.deepEqual(progress.map((event) => event.stage), ["exporting", "complete"]);
    assert.deepEqual((await inspectMediaStreams(final.embeddedVideoPath!)).subtitleCodecs, ["mov_text"]);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

/**
 * Las etiquetas de idioma de las pistas ya integradas, leídas del contenedor.
 *
 * Se preguntan a ffprobe y no se dan por buenas porque lo que decide si el reproductor ofrece
 * «Français» es lo que quedó ESCRITO en el archivo, no lo que la aplicación creyó pasarle a FFmpeg.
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

for (const extension of ["mp4", "mkv"] as const) {
  test(`integra el original y un idioma por traducción que salió en ${extension.toUpperCase()}`, { timeout: 60_000 }, async () => {
    /**
     * El criterio de aceptación de P1-05 dentro del video: original + N idiomas con los *language
     * tags* correctos, y **fallar un idioma no borra los demás**.
     *
     * Se pide neerlandés a propósito. Con un solo idioma nadie notaba que la tabla de etiquetas sólo
     * tenía los nueve idiomas de la interfaz y que el resto de los cien que el traductor admite
     * salían como `und`; con varias pistas en el mismo archivo, una sin etiqueta es una pista que el
     * reproductor no sabe ofrecer.
     *
     * Y se comprueba en los dos contenedores porque no guardan lo mismo, ver abajo.
     */
    const carpeta = await mkdtemp(join(tmpdir(), `sincro-mux-n-${extension}-`));
    try {
      const medio = join(carpeta, `programa.${extension}`);
      const artefactos = join(carpeta, "artefactos");
      const destino = join(carpeta, "salida");
      await mkdir(artefactos, { recursive: true });
      await generateMedia(medio);
      await Promise.all([
        writeFile(join(artefactos, "local.srt"), SRT, "utf8"),
        writeFile(join(artefactos, "local.fr.srt"), SRT, "utf8"),
        writeFile(join(artefactos, "local.nl.srt"), SRT, "utf8")
      ]);

      const request = {
        provider: "local", sourcePath: medio, sourceUrl: null, trackOrdinal: 0, channelIndex: null,
        locale: "es-EC", durationSeconds: 2, charactersPerLine: 42, maxLines: 2,
        outputFormat: "srt", translationTarget: "fr", translationTargets: ["fr", "de", "nl"],
        exportSettings: { destination: "sincro-folder", exportSrt: true, exportText: false, embedSubtitles: true }
      } as unknown as StartLocalJobRequest;
      const artifactResult = {
        jobId: "prueba-n", provider: "local", artifactDirectory: artefactos, outputDirectory: artefactos,
        outputFormat: "srt", srtPath: join(artefactos, "local.srt"), textPath: null,
        normalizedPath: join(artefactos, "local.normalized.json"),
        embeddedVideoPath: null,
        translations: [
          {
            targetLanguage: "fr", srtPath: join(artefactos, "local.fr.srt"), textPath: null,
            elapsedMs: 1_100, model: "modelo-de-prueba", profile: "quality", fallbackReason: null, failure: null
          },
          {
            targetLanguage: "de", srtPath: null, textPath: null,
            elapsedMs: 400, model: null, profile: null, fallbackReason: null, failure: "translation_failed"
          },
          {
            targetLanguage: "nl", srtPath: join(artefactos, "local.nl.srt"), textPath: null,
            elapsedMs: 1_300, model: "modelo-de-prueba", profile: "quality", fallbackReason: null, failure: null
          }
        ],
        // Los campos en singular llegan como los deja el trabajo: la primera que salió bien.
        translatedSrtPath: join(artefactos, "local.fr.srt"), translatedTextPath: null,
        translationTarget: "fr", translationElapsedMs: 1_100,
        durationSeconds: 2, elapsedMs: 10, peakVramMiB: 100, wordCount: 4, cueCount: 1,
        warningCount: 0, wordsOutsideSpeech: 0, estimatedCostUsd: 0
      } as unknown as DesktopJobResult;

      const final = await finalizeDesktopExport({
        request,
        result: artifactResult,
        fallbackExportDirectory: destino,
        onProgress: () => undefined
      });

      // Tres pistas dentro del video, no cuatro: el alemán falló y no deja una pista vacía.
      const codec = extension === "mp4" ? "mov_text" : "subrip";
      assert.deepEqual((await inspectMediaStreams(final.embeddedVideoPath!)).subtitleCodecs, [codec, codec, codec]);

      // La original primero y luego los idiomas que salieron, cada uno con su etiqueta.
      const pistas = await pistasDeSubtitulos(final.embeddedVideoPath!);
      assert.deepEqual(pistas.map((pista) => pista.language), ["spa", "fra", "nld"]);

      /**
       * El título sólo se comprueba en Matroska, y no por comodidad: **medido el 26 de agosto de
       * 2026**, un MP4 no conserva un título por pista —ffprobe lo devuelve vacío— aunque sí conserva
       * el idioma. Ése es justo el motivo de que el criterio de aceptación sea la etiqueta de idioma
       * y no el título: es lo único que llega al reproductor en los dos contenedores.
       */
      if (extension === "mkv") {
        assert.deepEqual(pistas.map((pista) => pista.title), [
          "Sincro Studio · Original (es-EC)",
          "Sincro Studio · FR",
          "Sincro Studio · NL"
        ]);
      }

      // Y en la carpeta, dos sidecars traducidos y ninguno del alemán.
      assert.deepEqual((await readdir(destino)).sort(), [
        `programa - subtitulado.${extension}`, "programa.fr.srt", "programa.nl.srt", "programa.srt"
      ]);

      // El alemán sigue en la lista con su motivo: fallar un idioma no lo borra de lo que se cuenta.
      const lista = translationOutcomesOf(final);
      assert.deepEqual(lista.map((traduccion) => traduccion.targetLanguage), ["fr", "de", "nl"]);
      assert.equal(lista[1]?.failure, "translation_failed");
      assert.equal(lista[0]?.srtPath, join(destino, "programa.fr.srt"));
      assert.equal(final.translationTarget, "fr");
    } finally {
      await rm(carpeta, { recursive: true, force: true });
    }
  });
}
