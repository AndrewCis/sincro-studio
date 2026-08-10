import assert from "node:assert/strict";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { conformStudioSession } from "../apps/desktop/src/conform-job.js";
import { recomposeStudioSource } from "../apps/desktop/src/studio.js";
import { runCommand } from "../packages/media-core/src/index.js";
import type { WordTiming } from "../packages/provider-contracts/src/index.js";
import { DEFAULT_SUBTITLE_CONFIG } from "../packages/subtitle-core/src/index.js";
import { resolveFixtureFfmpeg } from "./fixture-ffmpeg.js";

/**
 * Tres bloques de ruido rosa de dos segundos, cada uno reconocible por su semilla.
 *
 * Se usa ruido y no tonos porque la huella lee cambios en el espectro: un tono sostenido no dice en
 * qué instante estás y no permitiría localizar nada. Ver `conform-core.test.ts`.
 */
async function buildCuts(ffmpeg: string, directory: string): Promise<void> {
  for (const [index, seed] of [11, 22, 33].entries()) {
    const result = await runCommand(ffmpeg, [
      "-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi",
      "-i", `anoisesrc=color=pink:seed=${seed}:duration=2:sample_rate=16000:amplitude=0.6`,
      "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", join(directory, `b${index}.wav`)
    ]);
    assert.equal(result.exitCode, 0, result.stderr);
  }
  const concat = async (order: number[], output: string): Promise<void> => {
    const args = ["-hide_banner", "-loglevel", "error", "-y"];
    for (const index of order) args.push("-i", join(directory, `b${index}.wav`));
    args.push(
      "-filter_complex", `${order.map((_, i) => `[${i}:a]`).join("")}concat=n=${order.length}:v=0:a=1[out]`,
      "-map", "[out]", "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", join(directory, output)
    );
    const result = await runCommand(ffmpeg, args);
    assert.equal(result.exitCode, 0, result.stderr);
  };
  // v1 = A B C. v2 = C A: se elimina B y se mueve C al principio.
  await concat([0, 1, 2], "v1.wav");
  await concat([2, 0], "v2.wav");
}

/** Un cue por bloque, más uno que cruza la frontera entre A y B a propósito. */
const CUES = [
  { startMs: 400, endMs: 1_600, text: "sobre el bloque A" },
  { startMs: 1_800, endMs: 2_400, text: "cruza de A a B" },
  { startMs: 2_600, endMs: 3_600, text: "sobre el bloque B" },
  { startMs: 4_400, endMs: 5_600, text: "sobre el bloque C" }
];

const WORDS: WordTiming[] = [
  { text: "alfa", startMs: 500, endMs: 900 },
  { text: "bravo", startMs: 1_000, endMs: 1_500 },
  { text: "charlie", startMs: 2_700, endMs: 3_200 },
  { text: "delta", startMs: 4_500, endMs: 5_000 }
];

test("traslada cues y palabras a la nueva versión del corte", async (context) => {
  const ffmpeg = await resolveFixtureFfmpeg().catch(() => null);
  if (!ffmpeg) {
    context.skip("FFmpeg no está disponible.");
    return;
  }
  const directory = await mkdtemp(join(tmpdir(), "sincro-conform-job-"));
  try {
    await buildCuts(ffmpeg, directory);
    const stages: string[] = [];
    const outcome = await conformStudioSession({
      originalPath: join(directory, "v1.wav"),
      revisedPath: join(directory, "v2.wav"),
      workDirectory: join(directory, "trabajo"),
      trackOrdinal: 0,
      sourceStartMs: 0,
      sourceDurationMs: 6_000,
      cues: CUES,
      words: WORDS,
      minimumRunMs: 500,
      onProgress: (progress) => stages.push(progress.stage)
    });

    // A pasó de empezar en 0 s a empezar en 2 s, porque ahora va detrás de C.
    const bloqueA = outcome.cues.find((item) => item.cue.text === "sobre el bloque A");
    assert.ok(bloqueA, "el cue sobre material conservado debe sobrevivir");
    assert.ok(
      Math.abs(bloqueA.startMs - 2_400) <= 200,
      `debería caer cerca de 2.400 ms y cayó en ${bloqueA.startMs}`
    );

    // C encabeza el corte nuevo: lo que estaba en 4.400 ms pasa al principio.
    const bloqueC = outcome.cues.find((item) => item.cue.text === "sobre el bloque C");
    assert.ok(bloqueC, "el bloque movido debe localizarse");
    assert.ok(
      Math.abs(bloqueC.startMs - 400) <= 200,
      `debería caer cerca de 400 ms y cayó en ${bloqueC.startMs}`
    );

    // B se eliminó, y el cue que lo cruzaba no se coloca a la fuerza.
    const razones = new Map(outcome.orphans.map((item) => [item.cue.text, item.reason]));
    assert.equal(razones.get("sobre el bloque B"), "material-eliminado");
    assert.equal(razones.get("cruza de A a B"), "cue-partido-por-un-corte");

    // Las palabras siguen el mismo mapa: sin esto, recomponer desharía el traslado.
    const porTexto = new Map(outcome.words.map((word) => [word.text, word]));
    assert.ok(!porTexto.has("charlie"), "la palabra del material eliminado no debe sobrevivir");
    assert.ok(Math.abs(porTexto.get("alfa")!.startMs - 2_500) <= 200);
    assert.ok(Math.abs(porTexto.get("delta")!.startMs - 500) <= 200);
    assert.deepEqual(
      outcome.words.map((word) => word.startMs),
      [...outcome.words.map((word) => word.startMs)].sort((left, right) => left - right),
      "las palabras deben quedar en orden cronológico del corte nuevo"
    );

    assert.equal(outcome.revisedDurationMs, 4_000);
    assert.deepEqual(
      [...new Set(stages)],
      ["extrayendo-anterior", "extrayendo-nuevo", "comparando", "trasladando"]
    );

    // Los PCM intermedios pesan como el corte entero; dejarlos convertiría cada uso en basura.
    const restos = await readdir(join(directory, "trabajo"));
    assert.deepEqual(restos, [], `quedaron archivos temporales: ${restos.join(", ")}`);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("recomponer después de reconformar respeta los tiempos del corte nuevo", async (context) => {
  // Ésta es la regresión que justifica trasladar también las palabras. El estudio recompone los
  // cues desde las palabras al cambiar caracteres por línea; si las palabras se hubieran quedado
  // con los tiempos del corte anterior, el primer cambio de formato posterior al reconformado
  // habría devuelto los subtítulos a posiciones de una versión que ya no existe, sin avisar.
  const ffmpeg = await resolveFixtureFfmpeg().catch(() => null);
  if (!ffmpeg) {
    context.skip("FFmpeg no está disponible.");
    return;
  }
  const directory = await mkdtemp(join(tmpdir(), "sincro-conform-recompose-"));
  try {
    await buildCuts(ffmpeg, directory);
    const outcome = await conformStudioSession({
      originalPath: join(directory, "v1.wav"),
      revisedPath: join(directory, "v2.wav"),
      workDirectory: join(directory, "trabajo"),
      trackOrdinal: 0,
      sourceStartMs: 0,
      sourceDurationMs: 6_000,
      cues: CUES,
      words: WORDS,
      minimumRunMs: 500
    });

    const recompuesto = recomposeStudioSource(
      outcome.words,
      42,
      2,
      outcome.revisedDurationMs,
      DEFAULT_SUBTITLE_CONFIG.minGapMs
    );
    assert.ok(recompuesto.cues.length > 0, "debe recomponer algo a partir de las palabras trasladadas");
    assert.ok(
      recompuesto.cues.every((cue) => cue.endMs <= outcome.revisedDurationMs),
      "ningún cue puede caer más allá del final del corte nuevo"
    );
    const delta = recompuesto.cues.find((cue) => cue.text.includes("delta"));
    assert.ok(delta && delta.startMs < 1_500, "delta venía del bloque que ahora encabeza el corte");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("una pista que el corte nuevo no tiene falla con un mensaje legible", async (context) => {
  const ffmpeg = await resolveFixtureFfmpeg().catch(() => null);
  if (!ffmpeg) {
    context.skip("FFmpeg no está disponible.");
    return;
  }
  const directory = await mkdtemp(join(tmpdir(), "sincro-conform-track-"));
  try {
    await buildCuts(ffmpeg, directory);
    await assert.rejects(
      conformStudioSession({
        originalPath: join(directory, "v1.wav"),
        revisedPath: join(directory, "v2.wav"),
        workDirectory: join(directory, "trabajo"),
        // Los archivos de prueba tienen una sola pista, así que la 3 no existe.
        trackOrdinal: 3,
        sourceStartMs: 0,
        sourceDurationMs: 6_000,
        cues: CUES,
        words: WORDS
      }),
      /audio de esta versión del corte/u
    );
    // Incluso fallando, no puede dejar el PCM a medias ocupando disco.
    const restos = await readdir(join(directory, "trabajo")).catch(() => [] as string[]);
    assert.deepEqual(restos, []);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
