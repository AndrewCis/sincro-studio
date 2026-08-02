import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  buildConformMapping,
  buildFingerprint,
  buildSourcePhases,
  conformCues,
  DEFAULT_MATCH_OPTIONS,
  hammingDistance,
  matchFingerprints,
  readPcmMono16,
  remapMs,
  runContaining,
  summariseConform,
  subBandEnergies,
  type Fingerprint,
  type MatchOptions
} from "../packages/conform-core/src/index.js";
import { parseSrt, serializeSrt } from "../packages/subtitle-core/src/index.js";
import { runCommand } from "../packages/media-core/src/index.js";
import { resolveFixtureFfmpeg } from "./fixture-ffmpeg.js";

/**
 * Reparte los bits de un número pequeño por los 32 disponibles.
 *
 * Sin esto, escribir `1, 2, 3, 4` en una prueba produce códigos que distan dos o tres bits entre
 * sí, es decir que se parecen más de lo que se parecen dos audios recomprimidos. La prueba pasaría
 * o fallaría por un motivo que no tiene nada que ver con lo que quiere comprobar.
 */
function spreadCode(value: number): number {
  // El multiplicador salió de buscar cuál separa más los valores que estas pruebas usan. Un barrido
  // de tres millones de constantes no pasa de 11 bits, y no es un defecto de la búsqueda: con 29
  // códigos de 32 bits ése es el límite estadístico. Es también la separación que tiene el material
  // real, así que el margen que ejercitan estas pruebas es el margen de verdad.
  let x = Math.imul(value, 0x7f27) >>> 0;
  x = (x ^ (x >>> 16)) >>> 0;
  x = Math.imul(x, 0x85ebca6b) >>> 0;
  x = (x ^ (x >>> 13)) >>> 0;
  x = Math.imul(x, 0xc2b2ae35) >>> 0;
  return (x ^ (x >>> 16)) >>> 0;
}

/** Huella sintética: cada número es un fotograma, y cualquiera distinto de cero puede anclar. */
function fingerprintFrom(codes: number[], frameMs = 100): Fingerprint {
  return {
    codes: Uint32Array.from(codes.map((code) => (code === 0 ? 0 : spreadCode(code)))),
    anchorable: Uint8Array.from(codes.map((code) => (code === 0 ? 0 : 1))),
    frameMs,
    offsetMs: 0
  };
}

/**
 * A escala sintética un fotograma dura 100 ms, así que la ventana de tolerancia por omisión
 * —pensada para 32 ms— abarcaría más que la grabación entera.
 */
const SYNTHETIC: Partial<MatchOptions> = { verificationFrames: 2, toleranceWindow: 3 };

test("los códigos de prueba están tan separados como lo estarían dos audios distintos", () => {
  // Si esto falla, el resto de pruebas de este archivo dejan de significar lo que dicen medir:
  // dos fotogramas que representan material distinto se tomarían por el mismo.
  const codes = [1, 2, 3, 4, 5, 6, 7, 8, 9, 21, 22, 23, 24, 50, 51, 52, 53,
    70, 71, 72, 73, 74, 75, 90, 91, 92, 93, 94, 95].map(spreadCode);
  let minimum = 32;
  for (let i = 0; i < codes.length; i += 1) {
    for (let j = i + 1; j < codes.length; j += 1) {
      minimum = Math.min(minimum, hammingDistance(codes[i]!, codes[j]!));
    }
  }
  assert.ok(
    minimum > DEFAULT_MATCH_OPTIONS.maximumMeanBits,
    `dos códigos distintos sólo distan ${minimum} bits y la tolerancia es ${DEFAULT_MATCH_OPTIONS.maximumMeanBits}`
  );
});

test("encuentra una región conservada aunque se haya desplazado en el tiempo", () => {
  // El corte nuevo empieza más tarde: se eliminó material del principio.
  const source = fingerprintFrom([9, 9, 1, 2, 3, 4, 5, 6, 7, 8]);
  const target = fingerprintFrom([1, 2, 3, 4, 5, 6, 7, 8]);
  const runs = matchFingerprints(source, target, { minimumRunMs: 500, ...SYNTHETIC });
  assert.equal(runs.length, 1);
  assert.equal(runs[0]?.sourceStartFrame, 2);
  assert.equal(runs[0]?.targetStartFrame, 0);
  assert.equal(runs[0]?.frames, 8);
});

test("detecta dos regiones cuando se elimina material intermedio", () => {
  const source = fingerprintFrom([1, 2, 3, 4, 50, 51, 52, 53, 5, 6, 7, 8]);
  const target = fingerprintFrom([1, 2, 3, 4, 5, 6, 7, 8]);
  const runs = matchFingerprints(source, target, { minimumRunMs: 400, ...SYNTHETIC });
  assert.equal(runs.length, 2);
  assert.deepEqual(runs.map((run) => run.sourceStartFrame), [0, 8]);
  assert.deepEqual(runs.map((run) => run.targetStartFrame), [0, 4]);
});

test("sigue una región reordenada, que es lo que un remontaje hace de verdad", () => {
  // El montador movió la segunda mitad al principio.
  const source = fingerprintFrom([1, 2, 3, 4, 21, 22, 23, 24]);
  const target = fingerprintFrom([21, 22, 23, 24, 1, 2, 3, 4]);
  const runs = matchFingerprints(source, target, { minimumRunMs: 400, ...SYNTHETIC });
  assert.equal(runs.length, 2);
  const primero = runs.find((run) => run.targetStartFrame === 0);
  assert.equal(primero?.sourceStartFrame, 4, "el bloque movido debe localizarse en su origen");
});

test("el silencio no sirve de ancla ni inventa coincidencias", () => {
  // Dos silencios largos idénticos no significan que sea el mismo material.
  const source = fingerprintFrom([0, 0, 0, 0, 0, 0, 0, 0]);
  const target = fingerprintFrom([0, 0, 0, 0, 0, 0, 0, 0]);
  assert.deepEqual(matchFingerprints(source, target, { minimumRunMs: 200, ...SYNTHETIC }), []);
});

test("una coincidencia demasiado corta se descarta", () => {
  const source = fingerprintFrom([1, 2, 90, 91, 92, 93, 94, 95]);
  const target = fingerprintFrom([1, 2, 70, 71, 72, 73, 74, 75]);
  // Dos fotogramas son 200 ms: por debajo del mínimo no se acepta como región conservada.
  assert.deepEqual(matchFingerprints(source, target, { minimumRunMs: 1_000, ...SYNTHETIC }), []);
});

test("traslada instantes y reconoce el material eliminado", () => {
  const source = fingerprintFrom([1, 2, 3, 4, 50, 51, 5, 6, 7, 8]);
  const target = fingerprintFrom([1, 2, 3, 4, 5, 6, 7, 8]);
  const mapping = buildConformMapping(source, target, { minimumRunMs: 400, ...SYNTHETIC });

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
  const mapping = buildConformMapping(source, target, { minimumRunMs: 400, ...SYNTHETIC });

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
  const mapping = buildConformMapping(source, target, { minimumRunMs: 400, ...SYNTHETIC });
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

test("un tono sostenido casi no produce huella, y eso es correcto", () => {
  // Un seno perfecto tiene el mismo espectro en todos los fotogramas. Como cada bit mide un
  // *cambio* respecto al fotograma anterior, apenas hay nada que medir. No es un fallo: un tono
  // liso no dice en qué instante estás, así que ninguna huella temporal puede localizarlo. Queda
  // escrito para que nadie construya una prueba sobre tonos y crea que mide algo.
  //
  // Vale además de red de seguridad del suelo por banda: sin él las 30 bandas vacías del tono
  // emitían bits al azar y esta prueba pasaría a fallar.
  const samples = new Int16Array(16_000);
  for (let index = 0; index < samples.length; index += 1) {
    samples[index] = Math.round(12_000 * Math.sin((2 * Math.PI * 440 * index) / 16_000));
  }
  const fingerprint = buildFingerprint(samples);
  assert.ok(fingerprint.codes.length > 20);
  // Se ignora el arranque: la ventana de Hann todavía está entrando en el tono.
  const estables = Array.from(fingerprint.codes.slice(2));
  const activos = estables.map((code) => hammingDistance(code, 0));
  assert.ok(
    Math.max(...activos) <= 3,
    `un tono sólo debería excitar su propia banda y llegó a activar ${Math.max(...activos)} bits`
  );
  const separacion = Math.max(...estables.map((code) => hammingDistance(code, estables[0]!)));
  assert.ok(separacion <= 4, `dos instantes del mismo tono distan ${separacion} bits`);
});

test("las bandas siguen a la frecuencia que las excita", () => {
  // Comprobación directa de la etapa espectral, sin pasar por los bits: un tono de 1 kHz tiene que
  // dejar su energía en la banda que cubre 1 kHz y no en las demás.
  const samples = new Int16Array(16_000);
  for (let index = 0; index < samples.length; index += 1) {
    samples[index] = Math.round(12_000 * Math.sin((2 * Math.PI * 1_000 * index) / 16_000));
  }
  const { energies } = subBandEnergies(samples);
  const row = energies[5]!;
  let strongest = 0;
  for (let band = 1; band < row.length; band += 1) {
    if (row[band]! > row[strongest]!) strongest = band;
  }
  // Bandas logarítmicas de 300 a 5.300 Hz en 33 pasos: 1 kHz cae por la banda 13.
  assert.ok(strongest >= 11 && strongest <= 15, `la energía se concentró en la banda ${strongest}`);
});

/** Genera ruido rosa reproducible: material con variación espectral, que es lo que la huella lee. */
async function noiseSegment(
  ffmpeg: string,
  directory: string,
  seed: number,
  name: string
): Promise<void> {
  const result = await runCommand(ffmpeg, [
    "-hide_banner", "-loglevel", "error", "-y",
    "-f", "lavfi",
    "-i", `anoisesrc=color=pink:seed=${seed}:duration=2:sample_rate=16000:amplitude=0.6`,
    "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", join(directory, name)
  ]);
  assert.equal(result.exitCode, 0, result.stderr);
}

test("reconforma audio real cortado y reordenado", async (context) => {
  const ffmpeg = await resolveFixtureFfmpeg().catch(() => null);
  if (!ffmpeg) {
    context.skip("FFmpeg no está disponible.");
    return;
  }
  const directory = await mkdtemp(join(tmpdir(), "sincro-conform-"));
  try {
    // Tres bloques distintos de dos segundos cada uno: A, B, C.
    for (const [index, seed] of [11, 22, 33].entries()) {
      await noiseSegment(ffmpeg, directory, seed, `bloque-${index}.wav`);
    }
    const concat = async (order: number[], output: string): Promise<void> => {
      const args = ["-hide_banner", "-loglevel", "error", "-y"];
      for (const index of order) args.push("-i", join(directory, `bloque-${index}.wav`));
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

    const v1 = buildSourcePhases(readPcmMono16(await readFile(join(directory, "v1.wav"))));
    const v2 = buildFingerprint(readPcmMono16(await readFile(join(directory, "v2.wav"))));
    const mapping = buildConformMapping(v1, v2, { minimumRunMs: 500 });

    assert.equal(mapping.runs.length, 2, "deben localizarse los dos bloques conservados");

    // Un cue sobre el bloque A (0–2 s) debe reaparecer donde ahora está A, es decir tras C.
    const conformedA = conformCues([{ startMs: 400, endMs: 1_600 }], mapping).conformed[0];
    assert.ok(conformedA, "el cue sobre material conservado debe sobrevivir");
    assert.ok(
      Math.abs(conformedA.startMs - 2_400) <= 200,
      `A empezaba en 0 s y ahora empieza en 2 s; el cue debería caer cerca de 2.400 ms y cayó en ${conformedA.startMs}`
    );

    // Un cue sobre el bloque B (2–4 s) desapareció con el material.
    const orphan = conformCues([{ startMs: 2_400, endMs: 3_600 }], mapping).orphaned[0];
    assert.equal(orphan?.reason, "material-eliminado");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("sobrevive a que el remontaje venga recodificado en AAC", async (context) => {
  // Esta es la prueba que la huella anterior no pasaba. Medido el 2 de agosto de 2026, con energía
  // absoluta y cruces por cero el remontaje en AAC daba 0 de 118 cues reconformados: el códec
  // altera la forma de onda y las dos medidas se apoyaban en las muestras exactas.
  const ffmpeg = await resolveFixtureFfmpeg().catch(() => null);
  if (!ffmpeg) {
    context.skip("FFmpeg no está disponible.");
    return;
  }
  const directory = await mkdtemp(join(tmpdir(), "sincro-conform-aac-"));
  try {
    for (const [index, seed] of [11, 22, 33].entries()) {
      await noiseSegment(ffmpeg, directory, seed, `bloque-${index}.wav`);
    }
    // v1 = A B C sin pérdida, que es el corte sobre el que se hizo el SRT.
    const v1Args = ["-hide_banner", "-loglevel", "error", "-y"];
    for (const index of [0, 1, 2]) v1Args.push("-i", join(directory, `bloque-${index}.wav`));
    v1Args.push(
      "-filter_complex", "[0:a][1:a][2:a]concat=n=3:v=0:a=1[out]", "-map", "[out]",
      "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", join(directory, "v1.wav")
    );
    assert.equal((await runCommand(ffmpeg, v1Args)).exitCode, 0);

    // v2 = C A, pero pasando por AAC y volviendo a PCM: lo que llega de un montador de verdad.
    const aacArgs = ["-hide_banner", "-loglevel", "error", "-y"];
    for (const index of [2, 0]) aacArgs.push("-i", join(directory, `bloque-${index}.wav`));
    aacArgs.push(
      "-filter_complex", "[0:a][1:a]concat=n=2:v=0:a=1[out]", "-map", "[out]",
      "-ac", "1", "-ar", "16000", "-c:a", "aac", "-b:a", "128k", join(directory, "v2.m4a")
    );
    const encoded = await runCommand(ffmpeg, aacArgs);
    if (encoded.exitCode !== 0) {
      // La compilación LGPL que se distribuye no incluye el codificador AAC. No es un fallo de la
      // huella, así que la prueba se salta en vez de dar un rojo que despista.
      context.skip("Esta compilación de FFmpeg no puede codificar AAC.");
      return;
    }
    assert.equal((await runCommand(ffmpeg, [
      "-hide_banner", "-loglevel", "error", "-y", "-i", join(directory, "v2.m4a"),
      "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", join(directory, "v2.wav")
    ])).exitCode, 0);

    const v1 = buildSourcePhases(readPcmMono16(await readFile(join(directory, "v1.wav"))));
    const v2 = buildFingerprint(readPcmMono16(await readFile(join(directory, "v2.wav"))));
    const mapping = buildConformMapping(v1, v2, { minimumRunMs: 500 });

    assert.ok(mapping.runs.length >= 2, `sólo se localizaron ${mapping.runs.length} regiones`);
    const conformedA = conformCues([{ startMs: 400, endMs: 1_600 }], mapping).conformed[0];
    assert.ok(conformedA, "con AAC de por medio el cue tiene que seguir encontrándose");
    assert.ok(
      Math.abs(conformedA.startMs - 2_400) <= 200,
      `el cue debería caer cerca de 2.400 ms y cayó en ${conformedA.startMs}`
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
