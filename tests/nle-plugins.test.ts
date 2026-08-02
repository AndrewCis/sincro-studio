import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import test from "node:test";

const repositoryRoot = resolve(import.meta.dirname, "..");

async function source(path: string): Promise<string> {
  return readFile(resolve(repositoryRoot, path), "utf8");
}

test("Resolve plugin stays compact, dark, and restores track state", async () => {
  const [html, css, main, windowHelper] = await Promise.all([
    source("plugins/resolve/index.html"),
    source("plugins/resolve/styles.css"),
    source("plugins/resolve/main.js"),
    source("plugins/resolve/attach-to-resolve.ps1")
  ]);
  assert.match(css, /color-scheme:\s*dark/iu);
  assert.match(html, /Pistas de voz/iu);
  assert.match(html, /Transcribir desde cabezal/iu);
  assert.doesNotMatch(html, /transcribir (?:desde )?(?:un )?link|sin timestamps|exportar texto/iu);
  assert.match(main, /finally\s*\{/u);
  assert.match(main, /GetCurrentTimecode\(\)/u);
  assert.match(main, /Abre la página Edit y coloca el cabezal/u);
  assert.match(main, /placementOffsetMs/u);
  assert.doesNotMatch(main, /alwaysOnTop:\s*true|setAlwaysOnTop\(true/u);
  assert.match(main, /attachWindowToResolve/u);
  assert.match(main, /spawnSync/u);
  assert.match(main, /windowsHide:\s*true/u);
  assert.match(main, /attachWindowToResolve\(mainWindow\)/u);
  assert.match(windowHelper, /GWLP_HWNDPARENT/u);
  assert.match(windowHelper, /ProcessName -ne "Resolve"/u);
  assert.match(windowHelper, /SetWindowLongPtr/u);
  assert.match(main, /dictionaryCandidates\(formats/u);
  assert.match(main, /OpenPage\("deliver"\)/u);
  assert.match(main, /GetCurrentPage\(\)/u);
  assert.match(main, /OpenPage\(previousPage\)/u);
  assert.match(main, /SetCurrentRenderFormatAndCodec\(formatId,\s*codecId\)/u);
  assert.match(main, /SetTrackEnable\("audio", index, previousTrackStates\[index - 1\]\)/u);
});

test("Premiere plugin targets UXP 25.6 and isolates only selected audio tracks", async () => {
  const manifest = JSON.parse(await source("plugins/premiere/manifest.json")) as {
    manifestVersion: number;
    host: { app: string; minVersion: string };
    requiredPermissions: { localFileSystem: string; network: { domains: string[] } };
  };
  const [html, css, script] = await Promise.all([
    source("plugins/premiere/index.html"),
    source("plugins/premiere/styles.css"),
    source("plugins/premiere/index.js")
  ]);
  assert.equal(manifest.manifestVersion, 5);
  assert.deepEqual(manifest.host, { app: "premierepro", minVersion: "25.6.0" });
  assert.equal(manifest.requiredPermissions.localFileSystem, "fullAccess");
  assert.deepEqual(manifest.requiredPermissions.network.domains, ["http://127.0.0.1"]);
  assert.match(css, /color-scheme:\s*dark/iu);
  assert.match(html, /Pistas de voz/iu);
  assert.match(html, /Transcribir desde cabezal/iu);
  assert.doesNotMatch(html, /transcribir (?:desde )?(?:un )?link|sin timestamps|exportar texto/iu);
  assert.match(script, /getPlayerPosition\(\)/u);
  assert.match(script, /Coloca el cabezal dentro de la secuencia activa/u);
  assert.match(script, /placementOffsetMs/u);
  assert.match(script, /setMute\(!selected\.has\(index\)\)/u);
  assert.match(script, /finally\s*\{/u);
  assert.match(script, /setMute\(previousMuteStates\[index\]\)/u);
  assert.match(script, /project\.importFiles\(\[srtPath\]/u);
});
