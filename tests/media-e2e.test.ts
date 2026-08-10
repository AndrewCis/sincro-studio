import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { inspectMedia, prepareAudioClip, runCommand, selectAudioTrack } from "../packages/media-core/src/index.js";
import { DEFAULT_SUBTITLE_CONFIG, minGapForFrameRate, resolveMinGap } from "../packages/subtitle-core/src/index.js";
import { resolveFixtureFfmpeg } from "./fixture-ffmpeg.js";

test("integra inspección, selección de segunda pista y WAV sin video", { timeout: 30_000 }, async () => {
  const directory = await mkdtemp(join(tmpdir(), "sincro-media-test-"));
  try {
    const source = join(directory, "two-tracks.mkv");
    const output = join(directory, "selected.wav");
    const leftOutput = join(directory, "left.wav");
    const rightOutput = join(directory, "right.wav");
    const ffmpeg = await resolveFixtureFfmpeg();
    const generated = await runCommand(ffmpeg, [
      "-hide_banner", "-loglevel", "error", "-y",
      "-f", "lavfi", "-i", "color=c=black:s=160x90:d=2",
      "-f", "lavfi", "-i", "sine=frequency=440:duration=2",
      "-f", "lavfi", "-i", "sine=frequency=660:duration=2",
      "-f", "lavfi", "-i", "sine=frequency=880:duration=2",
      "-filter_complex", "[1:a][2:a]amerge=inputs=2[stereo]",
      "-map", "0:v:0", "-map", "[stereo]", "-map", "3:a:0",
      "-c:v", "mpeg4", "-c:a", "aac",
      "-metadata:s:a:0", "language=eng", "-metadata:s:a:1", "language=spa",
      "-disposition:a:0", "default", "-disposition:a:1", "0",
      source
    ]);
    assert.equal(generated.exitCode, 0, generated.stderr);
    const inspection = await inspectMedia(source);
    assert.equal(inspection.audioTracks.length, 2);
    assert.equal(inspection.audioTracks[0]?.channels, 2);
    assert.equal(selectAudioTrack(inspection).audioOrdinal, 0);
    assert.equal(selectAudioTrack(inspection, 1).language, "spa");
    const prepared = await prepareAudioClip({
      inputPath: source,
      outputPath: output,
      audioOrdinal: 1,
      durationSeconds: 1
    });
    assert.deepEqual(prepared.verification, {
      codec: "pcm_s16le",
      sampleRate: 16_000,
      channels: 1,
      durationMs: 1_000,
      videoStreamCount: 0
    });
    await prepareAudioClip({ inputPath: source, outputPath: leftOutput, audioOrdinal: 0, channelIndex: 0, durationSeconds: 1 });
    await prepareAudioClip({ inputPath: source, outputPath: rightOutput, audioOrdinal: 0, channelIndex: 1, durationSeconds: 1 });
    assert.notDeepEqual(await readFile(leftOutput), await readFile(rightOutput));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("lee la cadencia de archivos reales y admite que un WAV no la tiene", { timeout: 60_000 }, async () => {
  const directory = await mkdtemp(join(tmpdir(), "sincro-cadencia-test-"));
  try {
    const ffmpeg = await resolveFixtureFfmpeg();
    // Se generan con ffmpeg de verdad para comprobar contra lo que ffprobe publica realmente, no
    // contra un JSON escrito a mano que podría no parecerse a la salida auténtica.
    const generar = async (path: string, argumentosDeVideo: string[]) => {
      const generated = await runCommand(ffmpeg, [
        "-hide_banner", "-loglevel", "error", "-y",
        ...argumentosDeVideo,
        "-f", "lavfi", "-i", "sine=frequency=440:duration=2",
        "-shortest", path
      ]);
      assert.equal(generated.exitCode, 0, generated.stderr);
    };

    const veinticuatro = join(directory, "cine.mkv");
    await generar(veinticuatro, ["-f", "lavfi", "-i", "color=c=black:s=160x90:d=2:r=24", "-c:v", "mpeg4"]);
    const cine = await inspectMedia(veinticuatro);
    assert.equal(cine.frameRate?.fps, 24);
    // Dos fotogramas a 24 fps son 83 ms, no los 80 que valen a 25: éste es el archivo que se
    // entregaba corto por 3 ms antes de este trabajo.
    assert.equal(minGapForFrameRate(cine.frameRate!.fps), 83);
    assert.equal(resolveMinGap({ mode: "automatic", mediaFrameRate: cine.frameRate!.fps }).minGapMs, 83);

    const ntsc = join(directory, "ntsc.mp4");
    await generar(ntsc, ["-f", "lavfi", "-i", "color=c=black:s=160x90:d=2:r=24000/1001", "-c:v", "mpeg4"]);
    const inspeccionNtsc = await inspectMedia(ntsc);
    // La fracción sobrevive al contenedor: 23,976 no puede convertirse en 24 por el camino.
    assert.equal(inspeccionNtsc.frameRate?.fps, 24_000 / 1_001);
    assert.equal(minGapForFrameRate(inspeccionNtsc.frameRate!.fps), 83);

    // Y el caso que no debe romper nada: un archivo de sólo audio no tiene cadencia, y componer
    // sigue usando la separación de siempre.
    const soloAudio = join(directory, "dialogo.wav");
    const generado = await runCommand(ffmpeg, [
      "-hide_banner", "-loglevel", "error", "-y",
      "-f", "lavfi", "-i", "sine=frequency=440:duration=2",
      "-c:a", "pcm_s16le", soloAudio
    ]);
    assert.equal(generado.exitCode, 0, generado.stderr);
    const audio = await inspectMedia(soloAudio);
    assert.equal(audio.frameRate, null);
    assert.equal(audio.audioTracks.length, 1);
    const sinCadencia = resolveMinGap({ mode: "automatic", mediaFrameRate: audio.frameRate });
    assert.equal(sinCadencia.minGapMs, DEFAULT_SUBTITLE_CONFIG.minGapMs);
    assert.equal(sinCadencia.source, "default", "la interfaz tiene que poder decir que no la conoce");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
