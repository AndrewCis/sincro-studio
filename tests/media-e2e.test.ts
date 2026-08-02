import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { inspectMedia, prepareAudioClip, runCommand, selectAudioTrack } from "../packages/media-core/src/index.js";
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
