import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { planTranscriptionBlocks } from "../packages/job-core/src/index.js";
import {
  inspectMedia,
  prepareAudioClip,
  resolveMediaBinary,
  runCommand
} from "../packages/media-core/src/index.js";
import { resolveFixtureFfmpeg } from "./fixture-ffmpeg.js";

test("inspecciona un MP4 de más de una hora y extrae correctamente su último bloque", async (context) => {
  let ffmpeg: string;
  let ffprobe: string;
  try {
    [ffmpeg, ffprobe] = await Promise.all([resolveFixtureFfmpeg(), resolveMediaBinary("ffprobe")]);
  } catch {
    context.skip("FFmpeg/ffprobe no están disponibles.");
    return;
  }

  const directory = await mkdtemp(join(tmpdir(), "sincro-long-media-"));
  const source = join(directory, "long-form.mp4");
  const output = join(directory, "last-block.wav");
  const generated = await runCommand(ffmpeg, [
    "-hide_banner", "-nostdin", "-y",
    "-f", "lavfi", "-i", "color=c=black:s=16x16:r=1",
    "-f", "lavfi", "-i", "anullsrc=r=16000:cl=mono",
    "-t", "3665",
    "-c:v", "libx264", "-preset", "ultrafast",
    "-c:a", "aac", "-b:a", "16k",
    source
  ]);
  assert.equal(generated.exitCode, 0, generated.stderr);

  const inspection = await inspectMedia(source, ffprobe);
  const blocks = planTranscriptionBlocks(inspection.durationMs);
  assert.equal(blocks.length, 7);
  const last = blocks.at(-1)!;
  assert.equal(last.startMs, 3_600_000);
  assert.ok(last.durationMs >= 64_900 && last.durationMs <= 65_100);

  const prepared = await prepareAudioClip({
    inputPath: source,
    outputPath: output,
    audioOrdinal: 0,
    startSeconds: last.startMs / 1_000,
    durationSeconds: last.durationMs / 1_000
  }, ffmpeg, undefined, ffprobe);
  assert.equal(prepared.verification.videoStreamCount, 0);
  assert.equal(prepared.verification.sampleRate, 16_000);
  assert.ok(prepared.verification.durationMs >= 64_800);
});
