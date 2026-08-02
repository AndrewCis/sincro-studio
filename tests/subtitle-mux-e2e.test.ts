import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { finalizeDesktopExport } from "../apps/desktop/src/export-job.js";
import type { DesktopJobProgress, DesktopJobResult, StartLocalJobRequest } from "../apps/desktop/src/contracts.js";
import {
  inspectMediaStreams,
  muxSoftSubtitles,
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
