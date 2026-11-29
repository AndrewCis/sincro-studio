import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import type { DesktopJobProgress, StartLocalJobRequest } from "../apps/desktop/src/contracts.js";
import { countRecoverableLocalBlocks, localBlockCheckpointPath, runLocalDesktopJob } from "../apps/desktop/src/local-job.js";
import { planTranscriptionBlocks, writeCompletedBlock } from "../packages/job-core/src/index.js";
import { inspectMedia, resolveMediaBinary, runCommand } from "../packages/media-core/src/index.js";
import type { TranscriptionResult } from "../packages/provider-contracts/src/index.js";
import { resolveFixtureFfmpeg } from "./fixture-ffmpeg.js";

/**
 * Los datos que el rediseño de noviembre de 2026 enseña y que antes no existían: cuántos bloques
 * hay guardados, cuántos se recuperaron y en qué bloque va el trabajo.
 *
 * La regla que se sujeta aquí es la de la reanudación: **la pantalla no puede prometer más bloques
 * guardados de los que la reanudación va a aprovechar.** Un «9 bloques guardados» que al reanudar
 * resultan ser 6 convierte la frase que tranquiliza en una que engaña.
 */

function request(overrides: Partial<StartLocalJobRequest> = {}): StartLocalJobRequest {
  return {
    provider: "local",
    sourcePath: "G:\\media\\programa.mp4",
    sourceUrl: null,
    trackOrdinal: 0,
    channelIndex: null,
    locale: "es-EC",
    durationSeconds: 1_500,
    charactersPerLine: 42,
    maxLines: 2,
    outputFormat: "srt",
    translationTarget: null,
    exportSettings: { destination: "sincro-folder", embedSubtitles: false },
    ...overrides
  };
}

function blockResult(precision: string, locale = "es-EC"): TranscriptionResult {
  return {
    provider: "local",
    language: locale,
    text: "hola",
    words: [{ text: "hola", startMs: 100, endMs: 600 }],
    segments: [],
    metrics: { elapsedMs: 1, peakVramMiB: 1, estimatedCostUsd: 0, stages: [] },
    metadata: { transcriptionPrecisionRequested: precision, transcriptionPrecisions: [precision] }
  };
}

test("la ruta del checkpoint de un bloque es una sola, la que usa la reanudación", () => {
  assert.equal(
    localBlockCheckpointPath("W", 3),
    join("W", "local", "block-0003", "block.complete.json")
  );
});

test("cuenta los bloques que la reanudación aprovecharía", async () => {
  const work = await mkdtemp(join(tmpdir(), "sincro-recuperables-"));
  try {
    const blocks = planTranscriptionBlocks(1_500_000);
    assert.ok(blocks.length >= 3, "25 minutos son al menos tres bloques");
    for (const block of blocks.slice(0, 2)) {
      await writeCompletedBlock(localBlockCheckpointPath(work, block.index), block, blockResult("float16"));
    }
    assert.deepEqual(await countRecoverableLocalBlocks(request(), work), { saved: 2, count: blocks.length });
  } finally {
    await rm(work, { recursive: true, force: true });
  }
});

test("un bloque en otra precisión no cuenta, porque al reanudar tampoco se aprovecharía", async () => {
  const work = await mkdtemp(join(tmpdir(), "sincro-recuperables-"));
  try {
    const [primero] = planTranscriptionBlocks(1_500_000);
    await writeCompletedBlock(localBlockCheckpointPath(work, 0), primero!, blockResult("nf4"));
    // Quien pide la máxima no recibe un bloque hecho con menos bits: la pantalla tampoco lo promete.
    assert.equal((await countRecoverableLocalBlocks(request({ precision: "float16" }), work)).saved, 0);
    // Quien pidió nf4 sí lo aprovecha.
    assert.equal((await countRecoverableLocalBlocks(request({ precision: "nf4" }), work)).saved, 1);
  } finally {
    await rm(work, { recursive: true, force: true });
  }
});

test("un bloque de otro idioma no cuenta", async () => {
  const work = await mkdtemp(join(tmpdir(), "sincro-recuperables-"));
  try {
    const [primero] = planTranscriptionBlocks(1_500_000);
    await writeCompletedBlock(localBlockCheckpointPath(work, 0), primero!, blockResult("float16", "en-US"));
    assert.equal((await countRecoverableLocalBlocks(request({ locale: "es-EC" }), work)).saved, 0);
  } finally {
    await rm(work, { recursive: true, force: true });
  }
});

test("sin carpeta de trabajo hay cero guardados, no un error", async () => {
  const work = join(tmpdir(), `sincro-no-existe-${Date.now()}`);
  const recuento = await countRecoverableLocalBlocks(request(), work);
  assert.equal(recuento.saved, 0);
  assert.ok(recuento.count >= 3);
});

test("un trabajo con sus bloques guardados avisa cuántos lleva y cuántos recuperó", async (context) => {
  let ffmpeg: string;
  let ffprobe: string;
  try {
    [ffmpeg, ffprobe] = await Promise.all([resolveFixtureFfmpeg(), resolveMediaBinary("ffprobe")]);
  } catch {
    context.skip("FFmpeg/ffprobe no están disponibles.");
    return;
  }
  const directory = await mkdtemp(join(tmpdir(), "sincro-avisos-"));
  try {
    // 25 minutos de silencio: tres bloques, y ninguno pasa por el modelo porque todos están
    // guardados. Es el camino real de una reanudación —inspeccionar, recuperar, componer— sin GPU.
    const source = join(directory, "programa.m4a");
    const generado = await runCommand(ffmpeg, [
      "-hide_banner", "-nostdin", "-y",
      "-f", "lavfi", "-i", "anullsrc=r=16000:cl=mono",
      "-t", "1500", "-c:a", "aac", "-b:a", "16k", source
    ]);
    assert.equal(generado.exitCode, 0, generado.stderr);
    const inspection = await inspectMedia(source, ffprobe);
    const work = join(directory, "jobs", "huella");
    const blocks = planTranscriptionBlocks(inspection.durationMs);
    for (const block of blocks) {
      await writeCompletedBlock(localBlockCheckpointPath(work, block.index), block, blockResult("float16"));
    }

    const avisos: DesktopJobProgress[] = [];
    try {
      await runLocalDesktopJob(
        "trabajo-de-prueba",
        request({ sourcePath: source, durationSeconds: inspection.durationMs / 1_000 }),
        join(directory, "salida"),
        work,
        (progress) => avisos.push(progress)
      );
    } catch (error: unknown) {
      if (error instanceof Error && error.message.includes("engine_missing")) {
        context.skip("No hay intérprete de Python en este equipo: la ruta local no arranca.");
        return;
      }
      throw error;
    }

    const recuperados = avisos.filter((aviso) => aviso.detail.includes("recuperado"));
    assert.equal(recuperados.length, blocks.length, "un aviso por bloque recuperado");
    // Cada recuperado sube los dos contadores: es lo que le dice al estimador que el salto no es
    // trabajo, y a la pantalla cuántos sobreviven a un cierre.
    recuperados.forEach((aviso, posicion) => {
      assert.equal(aviso.recoveredBlocks, posicion + 1);
      assert.deepEqual(aviso.block, { index: posicion, count: blocks.length, saved: posicion + 1 });
    });
    // Al componer, todos guardados: lo que venga después no pone en riesgo ninguno.
    const componiendo = avisos.find((aviso) => aviso.stage === "composing");
    assert.deepEqual(componiendo?.block, { index: blocks.length - 1, count: blocks.length, saved: blocks.length });
    // El primer aviso, antes de planear bloques, no inventa ninguno.
    assert.equal(avisos[0]?.block, undefined);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
