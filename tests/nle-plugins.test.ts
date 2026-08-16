import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import test from "node:test";

const repositoryRoot = resolve(import.meta.dirname, "..");

async function source(path: string): Promise<string> {
  return readFile(resolve(repositoryRoot, path), "utf8");
}

/**
 * Quita los comentarios antes de buscar en el fuente.
 *
 * Mismo motivo que en `desktop-flow.test.ts`: sin esto, el comentario que explica **por qué** se
 * quitó el mock —y que necesita nombrarlo para que se entienda— acusa al archivo de seguir
 * teniéndolo. Una prueba que castiga justo el comentario que el proyecto pide escribir acaba
 * borrada por ruidosa, y con ella se pierde lo que sí protegía.
 */
function codigoSinComentarios(fuente: string): string {
  return fuente
    .replace(/\/\*[\s\S]*?\*\//gu, " ")
    .replace(/\/\/[^\n]*/gu, " ");
}

test("Resolve plugin stays compact, dark, and restores track state", async () => {
  const [html, css, main] = await Promise.all([
    source("plugins/resolve/index.html"),
    source("plugins/resolve/styles.css"),
    source("plugins/resolve/main.js")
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
  assert.match(main, /dictionaryCandidates\(formats/u);
  assert.match(main, /OpenPage\("deliver"\)/u);
  assert.match(main, /GetCurrentPage\(\)/u);
  assert.match(main, /OpenPage\(previousPage\)/u);
  assert.match(main, /SetCurrentRenderFormatAndCodec\(formatId,\s*codecId\)/u);
  assert.match(main, /SetTrackEnable\("audio", index, previousTrackStates\[index - 1\]\)/u);
});

test("el panel de Resolve no inventa datos cuando el puente no está", async () => {
  // Aquí vivía un `mockContext` de diseño —proyecto «Kakao», cuatro pistas— y una transcripción
  // simulada que devolvía una ruta inventada con barra de progreso. Cuando el preload no cargaba, el
  // panel enseñaba ese proyecto y FINGÍA transcribir, que es indistinguible de funcionar. Es el
  // defecto que hacía imposible diagnosticar «no funciona».
  const renderer = codigoSinComentarios(await source("plugins/resolve/renderer.js"));
  assert.doesNotMatch(renderer, /mockContext|Kakao|La Revolución del Cacao/u);
  assert.doesNotMatch(renderer, /setInterval/u, "una barra de progreso simulada es una transcripción falsa");
  assert.doesNotMatch(renderer, /Sincro Studio\\\\Timeline\.srt/u);
  // Sin puente se dice y se desactiva, en vez de continuar con datos de ninguna parte.
  assert.match(renderer, /bridgeMissingError/u);
  assert.match(renderer, /if \(!window\.sincroResolve\) throw bridgeMissingError\(\)/u);
  assert.match(renderer, /\$\("#transcribe"\)\.disabled = true/u);
});

test("el plugin de Resolve deja rastro de sus fallos y no se ata a la ventana de Resolve", async () => {
  const main = await source("plugins/resolve/main.js");

  // Un plugin de Workflow Integration es ciego: Resolve no muestra su salida en ninguna parte, así
  // que sin registro propio cualquier fallo es indistinguible de «no pasa nada».
  assert.match(main, /createPluginLog/u);
  assert.match(main, /log\.guard\(/u);
  assert.match(main, /uncaughtException/u);
  assert.match(main, /preload-error/u);
  // El módulo nativo se carga con red: si lanza, el panel tiene que abrir para poder explicarlo.
  assert.match(main, /try \{\s*WorkflowIntegration = require/u);

  // El enganche por PowerShell hacía SetWindowLongPtr(GWLP_HWNDPARENT) ENTRE PROCESOS, que Windows
  // no soporta, y lo hacía con un spawnSync que compila C# en mitad de la creación de la ventana.
  // Los ejemplos oficiales de Blackmagic no hacen nada parecido.
  const codigo = codigoSinComentarios(main);
  assert.doesNotMatch(codigo, /spawnSync|attachWindowToResolve|GWLP_HWNDPARENT/u);

  // `child_process` sí se usa, para arrancar el motor, y por eso la guarda dejó de prohibir el
  // módulo entero: lo que estaba mal era el enganche de ventana, no requerir el módulo. Lo que se
  // exige ahora es la propiedad que importa de ese arranque: **desprendido**. Si el motor colgara
  // del proceso del plugin, cerrar el panel mataría una transcripción de media hora en marcha.
  assert.match(codigo, /spawn\([^)]*\)/u, "el motor se arranca con spawn");
  assert.match(codigo, /detached:\s*true/u);
  assert.match(codigo, /\.unref\(\)/u);
  assert.doesNotMatch(codigo, /spawn\([^)]*\)\.(?!unref)/u, "un spawn sin unref ata el motor al panel");

  // El archivo de descubrimiento lleva un pid y hay que creerle sólo si sigue vivo.
  assert.match(main, /processIsAlive/u);
  assert.match(main, /process\.kill\(pid, 0\)/u);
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
