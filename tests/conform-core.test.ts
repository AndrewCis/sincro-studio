import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  buildConformMapping,
  buildFingerprint,
  conformCues,
  matchFingerprints,
  readPcmMono16,
  remapMs,
  runContaining,
  summariseConform,
  type Fingerprint
} from "../packages/conform-core/src/index.js";
import { parseSrt, serializeSrt } from "../packages/subtitle-core/src/index.js";
import { runCommand } from "../packages/media-core/src/index.js";
import { resolveFixtureFfmpeg } from "./fixture-ffmpeg.js";

/** Huella sintética: cada número es un fotograma, y cualquiera distinto de cero puede anclar. */
function fingerprintFrom(codes: number[], frameMs = 100): Fingerprint {
  return {
    codes: Uint16Array.from(codes),
    anchorable: Uint8Array.from(codes.map((code) => (code === 0 ? 0 : 1))),
    frameMs
  };
}

test("encuentra una región conservada aunque se haya desplazado en el tiempo", () => {
  // El corte nuevo empieza más tarde: se eliminó material del principio.
  const source = fingerprintFrom([9, 9, 1, 2, 3, 4, 5, 6, 7, 8]);
  const target = fingerprintFrom([1, 2, 3, 4, 5, 6, 7, 8]);
  const runs = matchFingerprints(source, target, { minimumRunMs: 500 });
  assert.equal(runs.length, 1);
  assert.equal(runs[0]?.sourceStartFrame, 2);
  assert.equal(runs[0]?.targetStartFrame, 0);
  assert.equal(runs[0]?.frames, 8);
});

test("detecta dos regiones cuando se elimina material intermedio", () => {
  const source = fingerprintFrom([1, 2, 3, 4, 50, 51, 52, 53, 5, 6, 7, 8]);
  const target = fingerprintFrom([1, 2, 3, 4, 5, 6, 7, 8]);
  const runs = matchFingerprints(source, target, { minimumRunMs: 400 });
  assert.equal(runs.length, 2);
  assert.deepEqual(runs.map((run) => run.sourceStartFrame), [0, 8]);
  assert.deepEqual(runs.map((run) => run.targetStartFrame), [0, 4]);
});

test("sigue una región reordenada, que es lo que un remontaje hace de verdad", () => {
  // El montador movió la segunda mitad al principio.
  const source = fingerprintFrom([1, 2, 3, 4, 21, 22, 23, 24]);
  const target = fingerprintFrom([21, 22, 23, 24, 1, 2, 3, 4]);
  const runs = matchFingerprints(source, target, { minimumRunMs: 400 });
  assert.equal(runs.length, 2);
  const primero = runs.find((run) => run.targetStartFrame === 0);
  assert.equal(primero?.sourceStartFrame, 4, "el bloque movido debe localizarse en su origen");
});

test("el silencio no sirve de ancla ni inventa coincidencias", () => {
  // Dos silencios largos idénticos no significan que sea el mismo material.
  const source = fingerprintFrom([0, 0, 0, 0, 0, 0, 0, 0]);
  const target = fingerprintFrom([0, 0, 0, 0, 0, 0, 0, 0]);
  assert.deepEqual(matchFingerprints(source, target, { minimumRunMs: 200 }), []);
});

test("una coincidencia demasiado corta se descarta", () => {
  const source = fingerprintFrom([1, 2, 90, 91, 92, 93, 94, 95]);
  const target = fingerprintFrom([1, 2, 70, 71, 72, 73, 74, 75]);
  // Dos fotogramas son 200 ms: por debajo del mínimo no se acepta como región conservada.
  assert.deepEqual(matchFingerprints(source, target, { minimumRunMs: 1_000 }), []);
});

test("traslada instantes y reconoce el material eliminado", () => {
  const source = fingerprintFrom([1, 2, 3, 4, 50, 51, 5, 6, 7, 8]);
  const target = fingerprintFrom([1, 2, 3, 4, 5, 6, 7, 8]);
  const mapping = buildConformMapping(source, target, { minimumRunMs: 400 });

  assert.equal(remapMs(mapping, 0), 0);
  assert.equal(remapMs(mapping, 300), 300);
  // Lo que estaba en los fotogramas 4 y 5 del original ya no existe.
  assert.equal(remapMs(mapping, 450), null);
  assert.equal(runContaining(mapping, 450), -1);
  // Lo posterior se desplaza justo lo que duraba el material eliminado.
  assert.equal(remapMs(mapping, 600), 400);
});

test("un cue partido por un corte se marca en vez de colocarse a la fuerza", () => {
  const source = fingerprintFrom([1, 2, 3, 4, 50, 51, 5, 6, 7, 8]);
  const target = fingerprintFrom([1, 2, 3, 4, 5, 6, 7, 8]);
  const mapping = buildConformMapping(source, target, { minimumRunMs: 400 });

  const cues = [
    { startMs: 0, endMs: 300 },        // entero dentro de la primera región
    { startMs: 300, endMs: 700 },      // atraviesa el corte
    { startMs: 420, endMs: 580 },      // cae entero en el material eliminado
    { startMs: 700, endMs: 900 }       // entero dentro de la segunda región
  ];
  const result = conformCues(cues, mapping);

  assert.equal(result.conformed.length, 2);
  assert.equal(result.orphaned.length, 2);
  assert.deepEqual(
    result.orphaned.map((item) => item.reason).sort(),
    ["cue-partido-por-un-corte", "material-eliminado"]
  );
  // Colocar el cue partido habría puesto un subtítulo sobre un plano que no le corresponde.
  assert.ok(result.conformed.every((item) => item.startMs < item.endMs));
});

test("el informe mide cobertura y cuántos cues sobrevivieron", () => {
  const source = fingerprintFrom([1, 2, 3, 4, 50, 51, 5, 6, 7, 8]);
  const target = fingerprintFrom([1, 2, 3, 4, 5, 6, 7, 8]);
  const mapping = buildConformMapping(source, target, { minimumRunMs: 400 });
  const cues = [{ startMs: 0, endMs: 300 }, { startMs: 420, endMs: 580 }];
  const report = summariseConform(mapping, conformCues(cues, mapping), cues.length);

  assert.equal(report.sourceDurationMs, 1_000);
  assert.equal(report.targetDurationMs, 800);
  assert.equal(report.matchedSourceMs, 800);
  assert.equal(report.targetCoverage, 1);
  assert.equal(report.conformed, 1);
  assert.equal(report.orphaned, 1);
});

test("lee y vuelve a escribir un SRT sin perder tiempos ni texto", () => {
  const original = "1\r\n00:00:01,500 --> 00:00:03,250\r\nPrimera línea\r\nSegunda línea\r\n\r\n"
    + "2\r\n00:01:05,000 --> 00:01:07,000\r\nOtro cue\r\n";
  const cues = parseSrt(original);
  assert.equal(cues.length, 2);
  assert.equal(cues[0]?.startMs, 1_500);
  assert.equal(cues[0]?.endMs, 3_250);
  assert.deepEqual(cues[0]?.lines, ["Primera línea", "Segunda línea"]);
  assert.equal(cues[1]?.startMs, 65_000);
  // Al volver a serializar, los tiempos tienen que sobrevivir intactos.
  assert.deepEqual(parseSrt(serializeSrt(cues)).map((cue) => cue.startMs), [1_500, 65_000]);
});

test("tolera SRT sin numeración, con BOM y con saltos LF", () => {
  const raw = "\u{FEFF}00:00:02.000 --> 00:00:04.000\nSin número\n\n\n99\n00:00:05,000 --> 00:00:06,000\nDesordenado\n";
  const cues = parseSrt(raw);
  assert.equal(cues.length, 2);
  assert.equal(cues[0]?.text, "Sin número");
  // La numeración del archivo no se respeta: se renumera al serializar.
  assert.equal(cues[1]?.id, 2);
});

test("reconforma audio real cortado y reordenado", async (context) => {
  const ffmpeg = await resolveFixtureFfmpeg().catch(() => null);
  if (!ffmpeg) {
    context.skip("FFmpeg no está disponible.");
    return;
  }
  const directory = await mkdtemp(join(tmpdir(), "sincro-conform-"));
  try {
    // Tres tonos distintos de dos segundos cada uno: A, B, C.
    const tones = ["440", "660", "880"];
    for (const [index, frequency] of tones.entries()) {
      await runCommand(ffmpeg, [
        "-hide_banner", "-loglevel", "error", "-y",
        "-f", "lavfi", "-i", `sine=frequency=${frequency}:duration=2:sample_rate=16000`,
        "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le",
        join(directory, `tono-${index}.wav`)
      ]);
    }
    const concat = async (order: number[], output: string): Promise<void> => {
      const args = ["-hide_banner", "-loglevel", "error", "-y"];
      for (const index of order) args.push("-i", join(directory, `tono-${index}.wav`));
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

    const v1 = buildFingerprint(readPcmMono16(await readFile(join(directory, "v1.wav"))));
    const v2 = buildFingerprint(readPcmMono16(await readFile(join(directory, "v2.wav"))));
    const mapping = buildConformMapping(v1, v2, { minimumRunMs: 500 });

    assert.equal(mapping.runs.length, 2, "deben localizarse los dos bloques conservados");

    // Un cue sobre el tono A (0–2 s) debe reaparecer donde ahora está A, es decir tras C.
    const cueEnA = { startMs: 400, endMs: 1_600 };
    const conformedA = conformCues([cueEnA], mapping).conformed[0];
    assert.ok(conformedA, "el cue sobre material conservado debe sobrevivir");
    assert.ok(
      Math.abs(conformedA.startMs - 2_400) <= 200,
      `A empezaba en 0 s y ahora empieza en 2 s; el cue debería caer cerca de 2.400 ms y cayó en ${conformedA.startMs}`
    );

    // Un cue sobre el tono B (2–4 s) desapareció con el material.
    const orphan = conformCues([{ startMs: 2_400, endMs: 3_600 }], mapping).orphaned[0];
    assert.equal(orphan?.reason, "material-eliminado");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
