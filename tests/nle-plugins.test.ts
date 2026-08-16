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

test("la salida de audio se configura con una escalera que deja constancia de cada intento", async () => {
  // El fallo del 16 de agosto de 2026: `SetCurrentRenderFormatAndCodec("wav", "")` no lanzaba y no
  // aplicaba, el código sólo capturaba excepciones y el mensaje decía «Intentos: wav/(sin códec)»
  // sin contar qué quedó puesto. Como nadie puede probar contra Resolve salvo el usuario pulsando el
  // botón, lo que se exige aquí es que el próximo intento sea CONCLUYENTE gane o pierda.
  const main = await source("plugins/resolve/main.js");
  const codigo = codigoSinComentarios(main);

  // Una escalera de estrategias, y la lógica que decide vive en el módulo compartido porque main.js
  // requiere electron y la suite no puede cargarlo. Ésa es la razón de que esto llevara tanto roto.
  assert.match(codigo, /climbRenderLadder\(escalera/u);
  assert.match(codigo, /buildRenderLadder/u);
  // Cada peldaño se relee: el booleano de retorno ya demostró que puede mentir.
  assert.match(codigo, /readCurrent: \(\) => callResolve\("GetCurrentRenderFormatAndCodec\(\)"/u);
  // El origen de cada idea queda anotado, para que una conjetura no se lea como un hallazgo. La
  // etiqueta de `lpcm` dice «escrito-por-resolve» y no «ejemplo-real» a propósito: lo verificado es
  // que ése es el subtipo que el propio Resolve guarda en sus 85 trabajos WAV de este equipo, no que
  // ninguna documentación ni ningún ejemplo lo pasen a esta API. La diferencia importa porque el
  // literal viaja al registro y a la tabla del error, y ahí decide cuánto se fía el que lo lea.
  assert.match(codigo, /origen: "escrito-por-resolve"/u);
  assert.match(codigo, /origen: "conjetura"/u);
  assert.doesNotMatch(codigo, /origen: "ejemplo-real"/u, "ninguna documentación respalda ese argumento");

  // Las sondas que faltaban, incluida la GetRenderPresets() obsoleta: puede traer el literal exacto
  // que espera LoadRenderPreset, que no se puede deducir de ninguna documentación.
  assert.match(codigo, /GetRenderPresetList\(\)/u);
  assert.match(codigo, /GetRenderPresets\(\)/u);
  assert.match(codigo, /LoadRenderPreset\(nombre\)/u);

  // Tope por llamada y cronómetro propio: hay una llamada que tardó 10,5 s y nadie sabe por qué.
  assert.match(codigo, /process\.hrtime\.bigint\(\)/u);
  assert.match(codigo, /Promise\.race/u);
  assert.match(codigo, /RESOLVE_CALL_TIMEOUT_MS/u);
  assert.match(codigo, /RENDER_LADDER_BUDGET_MS/u);
  assert.match(codigo, /SetAPITimeout\(0\)/u, "el tope global se apaga al salir de la escalera");
  // Y progreso entre peldaños, o el panel es indistinguible de uno colgado.
  assert.match(codigo, /emitProgress\("rendering", 0\.03 \+ 0\.005 \* indice/u);

  // Si todo falla, el mensaje lleva la tabla entera, no sólo la lista de pares intentados.
  assert.match(codigo, /formatLadderReport\(tabla, " \| "\)/u);

  // Un archivo por corte era un fallo silencioso: se pone el modo «Single clip» y se verifica.
  assert.match(codigo, /SetCurrentRenderMode\(1\)/u);
  assert.match(codigo, /GetCurrentRenderMode\(\)/u);

  // Ya no se ata el resultado a la extensión .wav —aguas abajo se reextrae PCM con FFmpeg igual—,
  // pero sí se sigue exigiendo que no venga comprimido con pérdida (invariante 2).
  assert.doesNotMatch(codigo, /\/\\\.wav\$\/iu/u, "el filtro por extensión .wav era el único que exigía WAV");
  assert.match(codigo, /chooseRenderedAudio/u);
  assert.match(codigo, /eleccion\.lossy\.length > 0/u, "un archivo con pérdida tiene que dar error, no transcribirse");
  assert.match(main, /invariante 2/u, "y el porqué queda escrito, que es lo que impide que alguien lo relaje");

  // Restaurar el formato anterior ya no exige que hubiera códec: un formato de audio no tiene, así
  // que con Wave puesto de antes el plugin no se lo devolvía al usuario.
  assert.match(codigo, /previousFormat\.format, previousFormat\.codec \?\? ""/u);
  assert.doesNotMatch(codigo, /previousFormat\?\.format && previousFormat\?\.codec/u);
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

test("cuando Resolve rechaza los ajustes, el plugin averigua qué clave sobra", async () => {
  // `SetRenderSettings` es de todo o nada: una sola clave que no le guste tumba la llamada entera y
  // devuelve `false` **sin decir cuál**. Adivinarla cuesta una vuelta del usuario por intento —abrir
  // Resolve, pulsar, leer— así que el plugin la busca solo.
  const codigo = codigoSinComentarios(await source("plugins/resolve/main.js"));

  // Primero lo imprescindible, y si eso entra, cada clave opcional por separado.
  assert.match(codigo, /const minimo = \{ TargetDir: directory, CustomName: baseName \}/u);
  assert.match(codigo, /for \(const \[clave, valor\] of Object\.entries\(ajustesEsenciales\)\)/u);
  assert.match(codigo, /SetRenderSettings\(\{ \[clave\]: valor \}\)/u);
  assert.match(codigo, /resultado del descarte/u);

  // El mensaje decía «los ajustes exactos están en el registro» y NO se escribían: prometía un dato
  // que no existía, que es peor que no prometer nada. Ahora se registran antes de enviarlos.
  assert.match(codigo, /log\.info\("ajustes esenciales que se van a enviar", ajustesEsenciales\)/u);

  // Un rango rechazado sí aborta: renderizar la timeline entera transcribiría mucho más de lo pedido
  // y se comería la GPU sin que nadie lo haya pedido.
  assert.match(codigo, /Mark\(In\|Out\)=/u);
});
