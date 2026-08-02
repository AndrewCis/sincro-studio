import assert from "node:assert/strict";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createExportPlan } from "../apps/desktop/src/export-job.js";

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
