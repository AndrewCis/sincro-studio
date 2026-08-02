import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { runDesktopTranslation } from "../apps/desktop/src/translation-job.js";
import { composeSubtitles, DEFAULT_SUBTITLE_CONFIG } from "../packages/subtitle-core/src/index.js";

test("genera archivos traducidos separados sin sustituir la composición fuente", async () => {
  const directory = await mkdtemp(join(tmpdir(), "sincro-desktop-translation-"));
  const outputDirectory = join(directory, "output");
  const workDirectory = join(directory, "work");
  const config = { ...DEFAULT_SUBTITLE_CONFIG, mediaDurationMs: 5_000 };
  const source = composeSubtitles([
    { text: "Texto", startMs: 0, endMs: 800 },
    { text: "original.", startMs: 900, endMs: 1_800 }
  ], config);
  try {
    const translated = await runDesktopTranslation({
      providerName: "local",
      locale: "es-EC",
      targetLanguage: "es",
      sourceComposition: source,
      subtitleConfig: config,
      outputFormat: "both",
      outputDirectory,
      workDirectory,
      onProgress: () => undefined
    });
    assert.ok(translated?.srtPath?.endsWith("local.es.srt"));
    assert.ok(translated?.textPath?.endsWith("local.es.txt"));
    assert.match(await readFile(translated!.srtPath!, "utf8"), /Texto original\./);
    assert.equal(await readFile(translated!.textPath!, "utf8"), "Texto original.\n");
    assert.equal(source.cues.map((cue) => cue.text).join(" "), "Texto original.");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
