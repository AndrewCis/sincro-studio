import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import test from "node:test";
import { createContext, runInContext } from "node:vm";
import { resolvePluginInstallArguments } from "../packages/platform-core/src/index.js";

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
  /**
   * El botón NO puede llevar el texto escrito a mano.
   *
   * Decía «Transcribir desde cabezal» fijo en el HTML, hubiera marcas In/Out o no. Con un tramo
   * marcado transcribía el tramo correctamente y el botón seguía prometiendo otra cosa, así que el
   * usuario no podía distinguir un rótulo desactualizado de un plugin que ignoraba sus marcas. Lo
   * pone el renderer a partir del contexto, y el contexto se relee al recuperar el foco porque las
   * marcas se ponen en Resolve, no en el panel.
   */
  assert.doesNotMatch(html, /Transcribir desde cabezal/iu);
  const panel = codigoSinComentarios(await source("plugins/resolve/renderer.js"));
  assert.ok(panel.includes("function etiquetaDelBoton(context)"), "el rótulo se calcula, no se escribe a mano");
  assert.ok(panel.includes('$("#transcribe").textContent = etiquetaDelBoton(context)'), "y el botón lo usa");
  // Y al terminar dice que terminó, en vez de dejar la misma pantalla que antes de empezar.
  assert.ok(panel.includes("Transcripción completada"), "un trabajo que acaba tiene que decir que acabó");
  assert.ok(panel.includes("Transcribir otra vez"), "repetir tiene que verse como repetir");
  assert.ok(panel.includes('addEventListener("focus", () => { void loadContext(); })'), "y el contexto se relee al volver al panel");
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
  // El experimento de D-049 se enciende colocando desde Edit, y las muestras de la Ruta B salen en
  // la misma pasada para no gastarle otra sesión al usuario.
  assert.match(main, /OpenPage\("edit"\)/u);
  /**
   * **Y al terminar NO se le devuelve a Deliver.**
   *
   * Pedido por el usuario el 20 de agosto de 2026: «después de crear los subtítulos de fusion en la
   * línea de tiempo, te manda a la pestaña de export». El render abre Deliver para sacar el audio,
   * así que cuando la colocación pregunta «¿dónde estabas?» la respuesta ya viene contaminada. Y hay
   * un lazo: una pasada le deja en Deliver, la siguiente lo lee como suyo y le vuelve a dejar ahí.
   *
   * Sus subtítulos acaban de aparecer en la timeline y Deliver no los enseña. Se queda en Edit.
   */
  assert.ok(main.includes('const eraNuestra = paginaAntes === "deliver"'), "Deliver se reconoce como página nuestra");
  assert.ok(main.includes("&& !eraNuestra"), "y no se restaura al terminar");
  assert.match(main, /exportarMuestrasDeTimeline/u);
  assert.match(main, /EXPORT_DRT/u);
  assert.match(main, /EXPORT_FCPXML_1_10/u);

  /**
   * **D1 · El BOM de `engine.json`.** Es el fallo que tuvo el autoarranque roto días en silencio:
   * PowerShell escribe UTF-8 con BOM, `JSON.parse` lanza con esos tres bytes delante y el `catch`
   * devolvía null sin decir nada. En el registro del usuario no había ni una línea «arrancando el
   * motor»: nunca llegó a intentarse. Se exige quitar el BOM al leer, escribirlo sin BOM al
   * instalar, y **registrar** cuando el lanzador no se pueda leer.
   */
  assert.match(main, /replace\(\/\^\\ufeff\/u, ""\)/u, "el BOM se quita antes de parsear");
  assert.match(main, /engine\.json no se pudo interpretar/u, "y un engine.json ilegible se registra");
  /**
   * **H · El preset de render del usuario se le devuelve.**
   *
   * El plugin carga «Audio Only» para sacar el WAV y le dejaba eso puesto en la página Deliver: la
   * siguiente vez que el usuario exportara su vídeo, exportaba sólo audio. No hay llamada que lea el
   * preset actual, así que se congelan sus ajustes en uno temporal y se le recargan al terminar.
   */
  assert.ok(main.includes("SaveAsNewRenderPreset(PRESET_DEL_USUARIO)"), "se guardan sus ajustes antes");
  assert.ok(main.includes("LoadRenderPreset(PRESET_DEL_USUARIO)"), "y se le devuelven al terminar");
  assert.ok(main.includes("DeleteRenderPreset(PRESET_DEL_USUARIO)"), "sin dejarle el temporal en la lista");

  const instalador = await source("scripts/install-resolve-plugin.ps1");
  assert.match(instalador, /UTF8Encoding\(\$false\)/u, "el instalador escribe engine.json sin BOM");
  assert.doesNotMatch(instalador, /engine\.json"\) -Encoding utf8/u, "Set-Content -Encoding utf8 pone BOM");

  /**
   * **D2 · Modo motor.** Tres piezas, y dos de las tres fallaron en la primera prueba real —que es
   * exactamente por qué se prueba arrancándolo y no leyéndolo:
   *
   * 1. El plugin arranca con el flag y sin consola.
   * 2. **El lanzador REENVÍA los argumentos.** `Main()` no los recibía y `Arguments` sólo llevaba el
   *    punto de entrada, así que el flag se perdía por el camino y se abría la aplicación completa
   *    con su ventana encima del montaje. Medido: el proceso salía sin el flag y con ventana.
   * 3. **El icono de la bandeja existe.** Se pedía `assets/icon.png`, que no está: el archivo se
   *    llama `sincro-studio.ico`. Con `new Tray` lanzando y el error tragado, el motor habría
   *    quedado corriendo sin ventana Y sin ninguna forma de cerrarlo a mano.
   */
  assert.match(main, /spawn\(launcher, \["--nle-engine"\][\s\S]{0,80}windowsHide: true/u);
  const lanzador = await source("scripts/windows-launcher.cs");
  assert.match(lanzador, /private static void Main\(string\[\] args\)/u, "sin args, el flag se pierde");
  assert.match(lanzador, /args\.Select/u, "y hay que reenviarlos, no sólo recibirlos");
  const escritorio = await source("apps/desktop/src/main.ts");
  assert.doesNotMatch(escritorio, /"assets", "icon\.png"/u, "ese archivo no existe en el repositorio");
  /**
   * **Cada icono que el código pueda elegir tiene que existir de verdad.**
   *
   * La primera versión de esta guardia sólo comprobaba que los nombres buenos APARECIERAN en el
   * fuente, y no servía: al mutar la rama de Windows a `icon.png` los nombres seguían apareciendo
   * en la otra rama y la prueba pasaba en verde con el defecto puesto. Ahora se extraen los
   * candidatos del propio fuente y se comprueba el disco, que es lo que `new Tray` va a hacer.
   */
  assert.doesNotMatch(escritorio, /"assets", "icon\.png"/u, "ese archivo no existe en el repositorio");
  const listas = [...escritorio.matchAll(/const candidatos = process\.platform[\s\S]{0,220}?;/gu)];
  assert.equal(listas.length, 1, "los candidatos del icono se declaran en un solo sitio");
  const nombres = [...listas[0]![0].matchAll(/"([^"]+\.(?:ico|png))"/gu)].map((m) => m[1]!);
  assert.ok(nombres.length >= 2, `hacen falta candidatos, y sólo hay ${nombres.length}`);
  for (const nombre of new Set(nombres)) {
    assert.ok(
      existsSync(resolve(repositoryRoot, "assets", nombre)),
      `el código puede elegir assets/${nombre} y ese archivo no existe: la bandeja lanzaría y el `
      + "motor quedaría sin ventana y sin forma de cerrarlo"
    );
  }

  /**
   * **C · La ventana se ajusta al contenido.** El panel crecía al terminar y Windows le metía
   * barras: desplazar un panel de 390 px para leer una frase es lo contrario de compacto.
   */
  assert.match(main, /ipcMain\.on\("sincro:resize"/u);
  assert.match(main, /setContentSize\(ancho, alto\)/u);
  const estilos = await source("plugins/resolve/styles.css");
  assert.match(estilos, /html, body \{ overflow: hidden; \}/u, "el panel nunca se desliza");
  assert.match(estilos, /#tracks \{[^}]*overflow-y: auto/u, "la lista de pistas SÍ, y es la única");

  /**
   * **D · La casilla de bajar la precisión va JUNTO a su desplegable**, en la segunda columna.
   * Cruzando las dos columnas dejaba media fila vacía debajo de Precisión: medido a 390 px —el
   * ancho real del panel— la sección pasó de 150 px a 120 px para decir exactamente lo mismo.
   * Invariante 11: los plugins NLE siguen compactos.
   */
  assert.ok(
    estilos.includes(".fallback-row { grid-column:2;"),
    "la casilla comparte fila con Precisión en vez de cruzar las dos columnas"
  );

  /**
   * **F · El instalador PODA lo que ya no existe.**
   *
   * Copiar sin borrar deja módulos zombis en ProgramData: al retirar el módulo de los rótulos —el que
   * insertaba rótulos con ripple y movía el montaje del usuario— el archivo siguió instalado después
   * de reinstalar. Ya no lo llamaba nadie, pero ahí estaba. Lo que se retira del código tiene que
   * desaparecer también de la máquina.
   */
  assert.ok(
    instalador.includes("Remove-Item -LiteralPath $sobrante.FullName"),
    "el instalador tiene que borrar los módulos que ya no existen"
  );
  assert.ok(
    instalador.includes("$sharedNames -notcontains $sobrante.Name"),
    "y sólo los que ya no están en el repositorio, no los buenos"
  );
  /**
   * **G · Cómo colocar se elige en el panel, y el aviso aparece DESPUÉS de elegir.**
   *
   * «Tu timeline se sustituye por una copia» es exactamente lo que nadie espera, y hasta ahora sólo
   * se contaba al terminar, cuando ya había pasado. Un aviso escrito de antemano en la documentación
   * no lo lee nadie: éste vive pegado al desplegable que lo decide y cambia con la elección.
   */
  assert.match(html, /<select id="placement-mode">/u, "el desplegable de modo existe");
  assert.match(html, /value="subtitles"/u, "con la pista de subtítulos");
  assert.match(html, /value="titles"/u, "y con los rótulos Text+");
  assert.match(html, /id="placement-mode-note"/u, "y el sitio donde vive el aviso");
  assert.ok(panel.includes("AVISOS_DE_COLOCACION"), "el panel tiene un aviso por modo");
  assert.match(panel, /se sustituye por una copia idéntica/u, "y el de subtítulos dice lo que pasa de verdad");
  assert.match(panel, /EN PRUEBAS/u, "y el de rótulos no promete lo que todavía no hace");
  /**
   * Y **no** promete colocar subtítulos. Lo prometió durante tres pasadas del usuario, después de que
   * el modo dejara de tocar la timeline: leía «esta pasada colocará subtítulos», no veía aparecer nada
   * y concluyó que no transcribía. Sí transcribía. El aviso era lo que mentía.
   */
  /**
   * Actualizado el 20 de agosto de 2026: el modo ya coloca, así que el aviso dice lo que va a hacer
   * —pista de vídeo NUEVA, sin copiar la timeline— y sigue sin prometer de más: dice que el primer
   * rótulo se comprueba y que si no cae donde toca se retira solo.
   */
  assert.ok(panel.includes("pista de vídeo NUEVA"), "el aviso dice dónde van a caer los rótulos");
  assert.ok(panel.includes("se retira solo"), "y qué pasa si el primero no cae donde toca");
  assert.ok(!panel.includes("esta pasada colocará subtítulos"), "y no promete lo contrario de lo que hace");
  /**
   * **Y el desenlace de los rótulos NO promete Ctrl+Z.** El deshacer de Fusion agrupa la escritura de
   * UNA composición, no las N colocaciones: prometer una tecla que no lo deshace todo es peor que no
   * decir nada. Lo que sí es cierto, y lo hace el propio motor, es retirar la tanda anterior.
   */
  const desenlaceDeRotulos = panel.slice(panel.indexOf("rótulos Text+ colocados"), panel.indexOf("rótulos Text+ colocados") + 700);
  assert.ok(desenlaceDeRotulos.length > 0, "el panel cuenta el desenlace de los rótulos");
  assert.ok(!desenlaceDeRotulos.includes("Ctrl+Z"), "sin prometer un deshacer que no deshace todo");
  /**
   * Y avisa cuando no había marcas In/Out. Sin ellas el tramo arranca en el cabezal, los rótulos
   * aparecen más tarde de lo esperado y lo anterior no se transcribe: el usuario lo vivió como un
   * fallo de los rótulos —«aparece con un delay al inicio»— cuando habían caído exactos.
   */
  assert.ok(panel.includes("no tenías marcas In/Out"), "el panel avisa de que no había marcas");
  assert.ok(panel.includes("result.sinMarcas"), "y lo decide con el dato del motor, no adivinando");
  // Trozo corto: el texto vive partido entre concatenaciones y una frase larga se rompe al reformatear.
  assert.ok(desenlaceDeRotulos.includes("esta tanda se retira"), "y con lo que sí es cierto");
  assert.ok(panel.includes("opciones.placementMode = modoDeColocacion()"), "la elección viaja con la petición");
  assert.match(main, /placementMode: request\.placementMode === "titles" \? "titles" : "subtitles"/u,
    "y llega al motor saneada, no tal cual venga");
  /** **E · Opciones de subtítulos en el panel**, plegadas para no engordarlo (invariante 11). */
  assert.match(html, /<details id="subtitle-options"/u);
  /**
   * **Cada opción lleva su deslizador, y la rueda del ratón cambia el valor.**
   *
   * Pedido por el usuario el 20 de agosto de 2026: la fila era etiqueta a la izquierda, casilla a la
   * derecha, y medio panel de aire en medio.
   *
   * `passive: false` no es un detalle: sin él el navegador ignora el `preventDefault` y el panel se
   * desplazaría A LA VEZ que cambia el número, que es peor que no tener rueda.
   */
  assert.equal((html.match(/class="deslizador"/gu) ?? []).length, 3, "un deslizador por opción");
  assert.match(html, /data-para="chars-per-line"/u, "y cada uno sabe a qué casilla acompaña");
  assert.ok(panel.includes("function conectarOpcionesDeSubtitulos()"), "el panel los conecta");
  assert.ok(panel.includes("{ passive: false }"), "y la rueda puede frenar el desplazamiento");
  assert.ok(panel.includes("evento.shiftKey ? paso * 10 : paso"), "con Mayúsculas salta de diez en diez");
  assert.match(html, /id="chars-per-line"/u);
  assert.match(html, /id="max-lines"/u);
  assert.match(html, /id="min-gap"/u);
  assert.ok(panel.includes("function opcionesDeSubtitulos()"), "y el panel las lee");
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

/* ------------------------------------------------------------------------------------------------
 * El panel de Resolve, EJECUTADO.
 *
 * Todo lo de arriba lee el texto de los archivos, y con eso no se puede demostrar lo único que
 * importaba aquí: qué manda el panel cuando alguien pulsa Transcribir. La prueba de eso vivía en el
 * banco de Electron, que se salta en cuanto no hay Electron descargado, así que el desplegable de
 * precisión llegó con la bajada automática INVERTIDA —«Calidad máxima» la encendía sola— y la suite
 * entera en verde.
 *
 * `renderer.js` es un script de navegador sin imports, así que se corre tal cual en un contexto de
 * `node:vm` con un DOM del tamaño justo. No es un navegador y no lo pretende: lo que se ejercita es
 * la decisión del panel, que es código propio y es donde estaba el fallo.
 * ---------------------------------------------------------------------------------------------- */

type Listener = (event: unknown) => unknown;

interface FakeElement {
  /** Alto de la caja, para poder ejercitar el ajuste de la ventana. */
  alto: number;
  getBoundingClientRect(): { height: number };
  id: string;
  textContent: string;
  innerHTML: string;
  className: string;
  value: string;
  checked: boolean;
  disabled: boolean;
  hidden: boolean;
  dataset: Record<string, string>;
  style: Record<string, string>;
  classes: Set<string>;
  classList: {
    add: (name: string) => void;
    remove: (name: string) => void;
    toggle: (name: string, force: boolean) => void;
    contains: (name: string) => boolean;
  };
  parentElement: FakeElement | null;
  children: FakeElement[];
  listeners: Map<string, Listener[]>;
  addEventListener: (name: string, fn: Listener) => void;
  append: (...nodes: FakeElement[]) => void;
  appendChild: (node: FakeElement) => FakeElement;
  querySelector: (selector: string) => FakeElement;
  fire: (name: string, event?: unknown) => unknown[];
}

function fakeElement(id = ""): FakeElement {
  const element: FakeElement = {
    id,
    alto: 0,
    getBoundingClientRect: () => ({ height: element.alto }),
    textContent: "",
    innerHTML: "",
    className: "",
    value: "",
    checked: false,
    disabled: false,
    hidden: false,
    dataset: {},
    style: {},
    classes: new Set<string>(),
    classList: {
      add: (name) => { element.classes.add(name); },
      remove: (name) => { element.classes.delete(name); },
      toggle: (name, force) => { if (force) element.classes.add(name); else element.classes.delete(name); },
      contains: (name) => element.classes.has(name)
    },
    parentElement: null,
    children: [],
    listeners: new Map<string, Listener[]>(),
    addEventListener: (name, fn) => {
      element.listeners.set(name, [...element.listeners.get(name) ?? [], fn]);
    },
    append: (...nodes) => { element.children.push(...nodes); },
    appendChild: (node) => { element.children.push(node); return node; },
    // El panel busca la opción de Azure dentro del desplegable de motor: se devuelve un nodo suelto
    // porque lo único que hace con él es marcarlo desactivado.
    querySelector: () => fakeElement(),
    fire: (name, event = { target: element }) => (element.listeners.get(name) ?? []).map((fn) => fn(event))
  };
  return element;
}

interface PanelRun {
  /** Lo que el panel mandó por el puente al pulsar Transcribir. */
  sent: Record<string, unknown>;
  message: string;
  state: string;
  fallbackDisabled: boolean;
  /** Si la barra de progreso quedó escondida al terminar. */
  barraOculta: boolean;
  /** Simula que el usuario vuelve al panel a mitad del trabajo. */
  volverAlPanel(): void;
  /** El estado del botón AHORA, no cuando terminó. */
  botonDesactivado(): boolean;
  /** El mensaje AHORA, para comprobar que nadie lo pisa. */
  mensajeAhora(): string;
  /** El texto de la pregunta que salió antes de empezar, si salió alguna. */
  pregunta: string;
  /** Los botones que ofreció esa pregunta, en orden. */
  opciones: string[];
  /** Cuántas veces se llamó al puente. Cero significa que no se transcribió nada. */
  transcripciones: number;
  /** Cada alto que el panel le pidió a la ventana, en orden. */
  tamanosPedidos: number[];
  cambiarAltoDelContenido(alto: number): void;
  /** Un elemento del panel por id, para mirar lo que pintó (D-103). */
  elemento(id: string): FakeElement;
  /** En qué momento está el panel: listo, corriendo o terminado. */
  estado(): string;
  /** Simula un aviso de avance del motor, como los que reenvía el proceso del plugin. */
  avisar(progress: Record<string, unknown>): void;
}

/**
 * Arranca el panel real y pulsa Transcribir.
 *
 * `precision` y `fallbackChecked` son lo que el usuario deja puesto antes de pulsar; `result` es lo
 * que devuelve el puente, que es donde ahora viaja la precisión con la que se transcribió de verdad.
 */
async function runResolvePanel(options: {
  precision: string;
  /** La transcripción no termina nunca: deja el panel con un trabajo en marcha, a propósito. */
  enCurso?: boolean;
  /** La transcripción revienta, como reventó de verdad por falta de memoria. */
  falla?: string;
  fallbackChecked?: boolean;
  provider?: string;
  result?: Record<string, unknown>;
  /** Lo que contesta `/v1/preflight`. Ausente: la ruta no existe y no se pregunta nada. */
  preflight?: Record<string, unknown>;
  /** Qué botón pulsa el usuario en la pregunta, por su texto. */
  responde?: RegExp;
  /** Lo que el usuario escribió en las opciones de subtítulos, por id de campo. */
  opciones?: Record<string, string>;
  /** Alto del contenido al arrancar, para el ajuste de la ventana. */
  altoInicial?: number;
  /** Lo que contesta el estado del puente. Ausente: sólo `azureReady`, como una aplicación vieja. */
  puente?: Record<string, unknown>;
  /** Idiomas que el usuario añade en «Traducir también a» antes de pulsar. */
  traducirA?: string[];
}): Promise<PanelRun> {
  const ids = [
    "message", "tracks", "timeline-name", "project-name", "engine-status", "provider", "locale",
    "precision", "precision-fallback", "transcribe", "refresh", "open-output", "progress-card",
    "progress-detail", "progress-value", "progress-bar", "ask", "ask-text", "ask-buttons",
    "chars-per-line", "max-lines", "min-gap",
    // Los del panel en tres estados (D-103).
    "progress-stage", "progress-remaining", "progress-remaining-value", "instruments",
    "inst-block", "inst-block-value", "inst-speed", "inst-speed-value", "inst-memory", "inst-memory-value",
    "inst-memory-track", "inst-memory-bar", "stop", "again", "result-title", "result-count", "result-count-label",
    "result-elapsed", "copy-card", "copy-title", "copy-body", "copy-note", "translations-card", "translations-list",
    "qc-card", "qc-title", "file-card", "file-name", "file-folder", "translate", "translate-add", "translate-chips",
    "translate-chosen", "g-placement", "g-tracks", "g-tracks-note", "g-range", "g-range-note", "privacy-text",
    "ficha-eyebrow", "config-summary-list", "norma-summary", "placement-mode"
  ];
  const elements = new Map(ids.map((id) => [id, fakeElement(id)]));
  /** El <main> del panel, con el alto que la prueba decida. */
  const contenido = fakeElement("main");
  contenido.alto = options.altoInicial ?? 640;
  for (const element of elements.values()) element.parentElement = fakeElement();
  elements.get("locale")!.value = "es-EC";
  elements.get("provider")!.value = options.provider ?? "local";
  elements.get("precision")!.value = options.precision;
  elements.get("precision-fallback")!.checked = options.fallbackChecked ?? true;
  // Los valores por defecto son los del HTML; la prueba puede pisarlos.
  elements.get("chars-per-line")!.value = "42";
  elements.get("max-lines")!.value = "2";
  elements.get("min-gap")!.value = "80";
  for (const [id, valor] of Object.entries(options.opciones ?? {})) elements.get(id)!.value = valor;

  const sent: Array<Record<string, unknown>> = [];
  /** Cada alto que el panel le pidió a la ventana, en orden. */
  const tamanosPedidos: number[] = [];
  let avisarDeCambioDeTamano: (() => void) | null = null;
  const documentListeners = new Map<string, Listener>();
  const document = {
    // La ventana se mide con `documentElement.scrollHeight`; sin esto el panel reventaba al arrancar.
    documentElement: { scrollHeight: 640 },
    body: fakeElement("body"),
    addEventListener: (name: string, fn: Listener) => { documentListeners.set(name, fn); },
    createElement: () => fakeElement(),
    querySelector: (selector: string) => {
      // `main` es el contenedor que mide el panel: su alto NO depende de la ventana, y ésa es toda
      // la diferencia entre poder encoger y no poder.
      if (selector === "main") return contenido;
      return elements.get(selector.replace("#", "")) ?? fakeElement();
    },
    /**
     * El doble tenía `querySelector` y no `querySelectorAll`, así que en cuanto el panel empezó a
     * buscar los deslizadores por clase, nueve pruebas de otras cosas reventaron con un
     * `TypeError`. Una lista vacía es la respuesta correcta aquí: estas pruebas no van de los
     * deslizadores —de eso se encarga la guarda del HTML— y lo que exigen es que el arranque del
     * panel no se caiga.
     */
    querySelectorAll: () => []
  };
  const escuchasDeVentana = new Map<string, Listener>();
  let escuchaDeAvance: ((progress: Record<string, unknown>) => void) | null = null;
  const window = {
    addEventListener: (name: string, fn: Listener) => { escuchasDeVentana.set(name, fn); },
    // El panel monta un ResizeObserver sobre el contenido; aquí se guarda su callback para poder
    // simular que el contenido cambió de alto.
    ResizeObserver: class {
      readonly #avisar: () => void;
      constructor(avisar: () => void) { this.#avisar = avisar; }
      observe() { avisarDeCambioDeTamano = this.#avisar; }
      disconnect() {}
    },
    sincroResolve: {
      getContext: () => Promise.resolve({
        timelineName: "Timeline 1",
        projectName: "Proyecto",
        rangeSource: "playhead",
        rangeDurationMs: 60_000,
        currentTimecode: "01:00:00:00",
        tracks: [{ index: 1, name: "Diálogo", role: "dialogue", enabled: true, itemCount: 3, subtype: "stereo" }],
        recommendedTrackIndexes: [1]
      }),
      refreshBridge: () => Promise.resolve(options.puente ?? { azureReady: false }),
      ...(options.preflight ? { preflight: () => Promise.resolve(options.preflight) } : {}),
      transcribe: (request: Record<string, unknown>) => {
        sent.push(request);
        // Con `enCurso`, la transcripción se queda colgada a propósito: es el único momento en el
        // que el foco puede hacer daño, y por tanto el único en el que se puede probar.
        if (options.enCurso) return new Promise(() => {});
        if (options.falla) return Promise.reject(new Error(options.falla));
        return Promise.resolve({
          srtPath: "C:/salida/timeline.srt",
          cueCount: 12,
          imported: true,
          subtitleTrackReady: true,
          ...options.result
        });
      },
      openOutput: () => Promise.resolve(),
      resizeToContent: (height: number) => { tamanosPedidos.push(height); },
      onProgress: (listener: (progress: Record<string, unknown>) => void) => { escuchaDeAvance = listener; }
    }
  };

  const sandbox = { window, document, console, ResizeObserver: window.ResizeObserver };
  createContext(sandbox);
  runInContext(await source("plugins/resolve/renderer.js"), sandbox);

  documentListeners.get("DOMContentLoaded")!({});
  // Un turno del bucle basta: `loadContext` sólo espera dos promesas ya resueltas.
  await new Promise((done) => { setTimeout(done, 0); });
  // Los idiomas se eligen como lo haría alguien: escogiéndolos en el desplegable de añadir.
  for (const idioma of options.traducirA ?? []) {
    elements.get("translate-add")!.value = idioma;
    elements.get("translate-add")!.fire("change");
  }
  const enMarcha = Promise.all(elements.get("transcribe")!.fire("click"));
  // La pregunta bloquea a `transcribe` hasta que alguien pulse: hay que dejarla salir y responder
  // desde fuera. Esperar la promesa antes de contestar colgaría el banco para siempre.
  await new Promise((done) => { setTimeout(done, 0); });
  const botones = elements.get("ask-buttons")!.children as FakeElement[];
  const pregunta = elements.get("ask-text")!.textContent;
  const opciones = botones.map((boton) => boton.textContent);
  if (options.responde) {
    const elegido = botones.find((boton) => options.responde!.test(boton.textContent));
    assert.ok(elegido, `ninguna opción coincide con ${String(options.responde)}: ${opciones.join(" | ")}`);
    elegido.fire("click");
  }
  // Con el trabajo a medias no se espera: la gracia de esa prueba es mirar el panel MIENTRAS
  // corre, y esperar una transcripción que no termina nunca colgaría la suite.
  if (!options.enCurso) await enMarcha;

  return {
    sent: sent[0] ?? {},
    message: elements.get("message")!.textContent,
    state: elements.get("message")!.dataset.state ?? "",
    fallbackDisabled: elements.get("precision-fallback")!.disabled,
    barraOculta: elements.get("progress-card")!.hidden === true,
    /** Para poder simular que el usuario vuelve al panel a mitad del trabajo. */
    volverAlPanel: () => escuchasDeVentana.get("focus")?.({}),
    botonDesactivado: () => elements.get("transcribe")!.disabled,
    mensajeAhora: () => elements.get("message")!.textContent,
    pregunta,
    opciones,
    transcripciones: sent.length,
    tamanosPedidos,
    /** Cambia el alto del contenido y avisa, como haría el navegador de verdad. */
    cambiarAltoDelContenido: (alto: number) => {
      contenido.alto = alto;
      avisarDeCambioDeTamano?.();
    },
    elemento: (id: string) => elements.get(id) ?? fakeElement(id),
    estado: () => contenido.dataset.estado ?? "",
    avisar: (progress: Record<string, unknown>) => { escuchaDeAvance?.(progress); }
  };
}


/** El informe que devuelve `/v1/preflight` cuando float16 no cabe y sí cabe la reducida. */
const NO_CABE_FLOAT16 = {
  deviceName: "NVIDIA GeForce RTX 3070",
  freeMiB: 2_669,
  verified: true,
  requested: { precision: "float16", requiredMiB: 5_900, outcome: "below-evidence", missingMiB: 3_231 },
  precisions: [],
  offered: { precision: "nf4", requiredMiB: 2_900, outcome: "below-requirement", missingMiB: 231 }
};

test("antes de bajar la precisión se PREGUNTA, y las tres respuestas hacen cosas distintas", async () => {
  /**
   * Petición del usuario, y corrige un defecto de fondo: bajar de float16 a cuatro bits **cambia el
   * resultado que va a entregar**, y ocurría en silencio. La casilla lo autorizaba de una vez para
   * siempre y el panel lo mencionaba al terminar, cuando ya no hay ninguna decisión que tomar.
   * Enterarse entonces no es información.
   */
  const bajando = await runResolvePanel({
    precision: "float16",
    preflight: NO_CABE_FLOAT16,
    responde: /Continuar con nf4/u
  });
  // La pregunta lleva los números con los que se decide, no un «no hay memoria» a secas.
  assert.match(bajando.pregunta, /RTX 3070/u);
  assert.match(bajando.pregunta, /2669 MiB/u);
  assert.match(bajando.pregunta, /3231 MiB/u);
  assert.deepEqual(bajando.opciones, ["Continuar con nf4", "Intentarlo con float16", "Cancelar"]);
  assert.equal(bajando.sent.precision, "nf4", "se transcribe con la que sí cabe");
  assert.equal(bajando.sent.precisionFallback, true);

  // Insistir es una respuesta legítima: puede haberse liberado memoria entre medias.
  const insistiendo = await runResolvePanel({
    precision: "float16",
    preflight: NO_CABE_FLOAT16,
    responde: /Intentarlo con float16/u
  });
  assert.equal(insistiendo.sent.precision, "float16");
  assert.equal(insistiendo.sent.precisionFallback, false, "insistir es insistir: no se baja a escondidas");

  // **Cancelar no toca nada.** Es la respuesta que faltaba y la que hace que preguntar sirva.
  const cancelando = await runResolvePanel({
    precision: "float16",
    preflight: NO_CABE_FLOAT16,
    responde: /Cancelar/u
  });
  assert.equal(cancelando.transcripciones, 0, "cancelar no puede lanzar la transcripción igual");
  assert.match(cancelando.message, /cancelada/iu);
  assert.doesNotMatch(cancelando.message, /completada/iu);
});

test("si la precisión pedida cabe, no se molesta a nadie", async () => {
  // Preguntar cuando no hay nada que decidir es ruido, y el ruido acaba en que nadie lee los avisos.
  // `offered` en `null` es justo eso: el puente ya calculó que no hay alternativa que ofrecer.
  const cabe = await runResolvePanel({
    precision: "float16",
    preflight: { ...NO_CABE_FLOAT16, offered: null }
  });
  assert.equal(cabe.pregunta, "", "sin nada que decidir no hay pregunta");
  assert.equal(cabe.sent.precision, "float16");
  assert.equal(cabe.transcripciones, 1);
});

test("la ventana del panel crece con el contenido y —sobre todo— vuelve a encoger", async () => {
  /**
   * El defecto que reportó el usuario: «se auto expande pero no se auto comprime».
   *
   * La primera versión medía `documentElement.scrollHeight`, que vale **como mínimo** lo que mide la
   * ventana. En cuanto la ventana crecía, ese número no podía volver a bajar: el panel se quedaba
   * grande para siempre, con espacio muerto debajo. Ahora se mide la caja del `<main>`, que no sabe
   * nada del tamaño de la ventana.
   *
   * Encoger es la mitad que faltaba, así que es la que esta prueba defiende de verdad.
   */
  const panel = await runResolvePanel({ precision: "float16", altoInicial: 520 });
  assert.deepEqual(panel.tamanosPedidos.slice(0, 1), [520], "al arrancar pide lo que ocupa");

  // Crece —un mensaje largo, la tarjeta de progreso— y la ventana lo sigue.
  panel.cambiarAltoDelContenido(760);
  assert.equal(panel.tamanosPedidos.at(-1), 760);

  // Y encoge, que es lo que estaba roto.
  panel.cambiarAltoDelContenido(430);
  assert.equal(panel.tamanosPedidos.at(-1), 430, "tiene que poder VOLVER a un tamaño menor");

  // Un cambio de un píxel no pide nada: el umbral es lo que impide el bucle
  // redimensionar → observar → redimensionar.
  const pedidosAntes = panel.tamanosPedidos.length;
  panel.cambiarAltoDelContenido(431);
  assert.equal(panel.tamanosPedidos.length, pedidosAntes, "un píxel no puede disparar un redimensionado");
});

test("las opciones de subtítulos del panel viajan en la petición, y una inválida no se inventa", async () => {
  /**
   * Pedido del usuario: poder componer desde el plugin sin salir a la aplicación. Lo que se exige
   * aquí es lo que hace que sirva: que lo elegido LLEGUE. Y que un campo imposible se quede fuera
   * en vez de corregirse solo — corregirlo daría subtítulos que él no pidió sin decírselo, y el
   * motor tiene valores de fábrica precisamente para eso.
   */
  const elegido = await runResolvePanel({
    precision: "float16",
    opciones: { "chars-per-line": "37", "max-lines": "3", "min-gap": "120" }
  });
  assert.equal(elegido.sent.charactersPerLine, 37);
  assert.equal(elegido.sent.maxLines, 3);
  assert.equal(elegido.sent.minGapMs, 120);

  // Fuera de rango y vacío: no viajan, y el motor compone con lo de fábrica.
  const imposible = await runResolvePanel({
    precision: "float16",
    opciones: { "chars-per-line": "999", "max-lines": "", "min-gap": "-5" }
  });
  assert.equal(imposible.sent.charactersPerLine, undefined, "80 es el máximo: 999 no se recorta a 80");
  assert.equal(imposible.sent.maxLines, undefined);
  assert.equal(imposible.sent.minGapMs, undefined);
  assert.equal(imposible.transcripciones, 1, "y aun así se transcribe: no es un error, es un defecto");
});

test("elegir «Calidad máxima» en el panel de Resolve NO enciende la bajada automática", async () => {
  // El fallo era una condición invertida: la bajada se deducía del desplegable y se encendía
  // justamente con «Calidad máxima». Es decir, la única opción que promete no cambiar nada era la
  // única que autorizaba cambiarlo, y desde el panel no se podía apagar. Ahora lo decide la casilla.
  const conCasilla = await runResolvePanel({ precision: "float16", fallbackChecked: true });
  assert.equal(conCasilla.sent.precision, "float16");
  assert.equal(conCasilla.sent.precisionFallback, true);

  const sinCasilla = await runResolvePanel({ precision: "float16", fallbackChecked: false });
  assert.equal(sinCasilla.sent.precision, "float16");
  assert.equal(sinCasilla.sent.precisionFallback, false, "la casilla apagada tiene que llegar apagada");

  // Con «Que quepa» no hay nada que bajar, y la casilla se apaga a la vista en vez de quedarse
  // marcada prometiendo una reacción que no puede ocurrir.
  const queQuepa = await runResolvePanel({ precision: "nf4", fallbackChecked: true });
  assert.equal(queQuepa.sent.precision, "nf4");
  assert.equal(queQuepa.sent.precisionFallback, false);
  assert.equal(queQuepa.fallbackDisabled, true);
});

test("el panel de Resolve dice con qué precisión salió el SRT, y dice cuándo no lo sabe", async () => {
  // Desde Resolve no hay pantalla de resultado: el único rastro de una bajada era el prefijo de la
  // barra de progreso, que desaparece al terminar. Un montajista podía entregar un SRT hecho en
  // parte con cuatro bits sin enterarse nunca.
  const bajada = await runResolvePanel({
    precision: "float16",
    result: { transcriptionPrecision: "float16", transcriptionPrecisionsUsed: ["float16", "nf4"] }
  });
  assert.equal(bajada.state, "success");
  assert.match(bajada.message, /Se pidió float16 y parte salió con float16 \+ nf4/u);
  assert.match(bajada.message, /El SRT entregado no lo dice/u);

  const sinBajada = await runResolvePanel({
    precision: "float16",
    result: { transcriptionPrecision: "float16", transcriptionPrecisionsUsed: ["float16"] }
  });
  assert.match(sinBajada.message, /Precisión float16\./u);
  assert.doesNotMatch(sinBajada.message, /bajó la precisión/u);

  // Y el dato ausente se dice como dato ausente: que el trabajo no declare ninguna precisión no
  // puede leerse igual que «no se bajó nada».
  const sinDato = await runResolvePanel({ precision: "float16", result: { transcriptionPrecisionsUsed: [] } });
  assert.match(sinDato.message, /No consta con qué precisión se transcribió/u);

  // Azure no tiene precisión que declarar y el panel no se la inventa.
  const azure = await runResolvePanel({ precision: "float16", provider: "azure" });
  assert.doesNotMatch(azure.message, /recisión/u);
});

test("el plugin entrega el SRT absoluto y coloca el relativo, y el motor de colocación es cargable", async () => {
  // La causa de fondo medida el 16 de agosto de 2026: el SRT que se colocaba llevaba tiempos
  // absolutos de la timeline, así que el clip que Resolve construye con él va del fotograma cero al
  // último cue —más de tres horas con tres horas de vacío delante— y el punto de inserción se suma
  // a los tiempos que el archivo ya trae. Con el relativo, el bloque dura lo que dura el tramo.
  //
  // Lo que se comprueba aquí es el CABLEADO, que vive en main.js y no se puede ejecutar sin
  // Electron. El comportamiento del motor —medir, corregir, retirar, restaurar— se ejecuta de
  // verdad contra un Resolve simulado en `tests/resolve-placement.test.ts`.
  const codigo = codigoSinComentarios(await source("plugins/resolve/main.js"));

  assert.match(codigo, /srtAbsoluto: snapshot\.result\.srtPath/u);
  assert.match(codigo, /srtRelativo: snapshot\.result\.relativeSrtPath \|\| snapshot\.result\.srtPath/u);
  assert.match(codigo, /primerCueMs: Number\(snapshot\.result\.firstCueMs\)/u);
  assert.match(codigo, /jobs\/\$\{started\.id\}\/srt\?offsetMs=/u);
  // El tramo con el que se colocará es el mismo con el que se renderizó, y no el que haya cuando
  // termine: entre una cosa y otra pasan minutos y el usuario puede mover el cabezal.
  assert.match(codigo, /placement: rendered\.placement/u);

  // Y el motor se carga sin Electron. Si alguien vuelve a meterlo en main.js, esto se cae.
  const placer = codigoSinComentarios(await source("plugins/shared/nle-placement.cjs"));
  assert.doesNotMatch(placer, /require\("electron"\)/u);
  assert.match(placer, /module\.exports = \{ createSubtitlePlacer/u);
});

test("nada de lo que el plugin coloca puede costarle al usuario lo que ya tenía", async () => {
  // Tres salvaguardas que valen más leídas en el fuente que ejercitadas, porque el coste de
  // equivocarse es trabajo ajeno destruido y no una prueba en rojo.
  const placer = codigoSinComentarios(await source("plugins/shared/nle-placement.cjs"));

  // 1. `DeleteClips` con el segundo argumento en `false` EXPLÍCITO. Con `true` hace ripple delete y
  //    desplaza la timeline entera.
  assert.match(placer, /"DeleteClips", aBorrar, false/u);
  assert.doesNotMatch(placer, /"DeleteClips",[^)]*true/u);
  // 2. **Sólo se retira lo que este intento añadió**, identificado uno a uno comparando una foto de
  //    la pista de antes con otra de después. Antes se borraba la pista entera y por eso sólo podía
  //    usarse sobre una vacía; esa prudencia salía cara por el otro lado, porque en una pista con
  //    trabajo del usuario no se retiraba nada y cada intento fallido dejaba dieciséis cues sueltos
  //    dentro de su montaje.
  assert.match(placer, /const clavesPrevias = await clavesDePista\(timeline, indicePista\)/u);
  assert.match(placer, /const nuestros = \[\.\.\.ahora\.entries\(\)\]\.filter\(\(\[clave\]\) => !clavesPrevias\.has\(clave\)\)/u);
  // 2b. Y esa misma lista es la que se MIDE. Medir sobre la pista entera con trabajo del usuario
  //     delante daba el primer cue suyo por punto de aterrizaje, declaraba mal colocado un
  //     subtítulo que estaba en su sitio y lo retiraba: una colocación buena destruida por una
  //     medida contaminada. Ver la prueba de `resolve-placement`.
  assert.match(placer, /leerIniciosDeItems\(nuestros\)/u);
  assert.doesNotMatch(placer, /leerIniciosDeItems\(colocacion\.items\)/u);
  assert.match(placer, /borrarLoColocado\(timeline, indicePista, plan\.motivo, nuestros\)/u);
  // 3. Y si no se puede releer la pista para distinguirlo, ni se mide ni se borra nada.
  assert.match(placer, /no se pudo releer la pista para distinguir lo nuestro/u);
  assert.match(placer, /!nuestros \|\| nuestros\.length === 0/u);
  // 3. Y si Resolve enrutó a otra pista, tampoco: ahí puede haber trabajo suyo.
  assert.match(placer, /colocacion\.fuera\.length > 0/u);
  /**
   * 4. **Las marcas In/Out del usuario no se pueden perder porque no hay ninguna llamada que las
   *    escriba.** Decisión suya, dicha con el caso delante: se quedan donde las dejó, en todos los
   *    casos, y siguen siendo la referencia de qué tramo se transcribe.
   *
   *    Se comprueba sobre el fuente y no ejercitándolo a propósito. Una política que el código
   *    respeta depende de que la respete en todos los caminos —incluidos los que ninguna prueba
   *    recorre, y un `finally` que no se alcanza—; que la llamada no exista no depende de nada. Se
   *    llegó aquí después de dos intentos de hacerlo bien escribiéndolas: primero restaurándolas
   *    —y `ClearMarkInOut` **lanza** en el equipo real, así que restaurar podía fallar—, y luego
   *    moviéndolas sólo cuando devolverlas no exigía borrarlas.
   */
  // `ClearMarkInOut` NUNCA: es la que lanza en el equipo real y la que podría dejarle unas marcas
  // imposibles de quitar. `SetMarkInOut` sólo dentro de `devolverMarcas`, que escribe exactamente
  // las que él tenía después de que Resolve se las llevara por delante al colocar.
  assert.doesNotMatch(placer, /"ClearMarkInOut"/u);
  assert.equal([...placer.matchAll(/"SetMarkInOut"/gu)].length, 1, "sólo la escritura de devolverMarcas");
  const desdeDevolver = placer.slice(placer.indexOf("async function devolverMarcas"));
  assert.ok(desdeDevolver.includes('"SetMarkInOut"'), "la unica escritura vive dentro de devolverMarcas");
  const nucleo = codigoSinComentarios(await source("plugins/shared/nle-core.cjs"));
  assert.doesNotMatch(nucleo, /"SetMarkInOut"|"ClearMarkInOut"|markClearAttempts|planMarkRestore/u);
  // Y que siguen igual se comprueba releyendo, no afirmándolo.
  assert.match(placer, /\} finally \{[\s\S]{0,600}comprobarMarcasIntactas\(timeline, marcasIniciales\)/u);
  assert.match(placer, /marksEqual\(final\.marcas, previo\)/u);
  /**
   * 5. **El cabezal se mueve sólo como experimento de D-049, y con las salvaguardas completas.**
   *
   *    Se enterró en D-045 —desde Deliver no mueve la inserción— y D-046 corrigió el diagnóstico
   *    que lo culpaba de borrar las marcas: era la colocación, y las marcas ya se devuelven. Lo que
   *    lo desentierra es que las 14 mediciones fueron todas desde Deliver: en Edit la semántica de
   *    inserción es otra y nadie la ha medido. El objetivo del usuario —misma timeline, nada suyo
   *    se mueve, sólo aparecen los subtítulos— sólo puede cumplirse entero por esta vía.
   *
   *    Lo que se exige del fuente: exactamente dos escrituras (mover y devolver), la puerta de
   *    página escrita en la condición, y la devolución en el finally.
   */
  assert.equal([...placer.matchAll(/"SetCurrentTimecode"/gu)].length, 2, "mover y devolver, nada más");
  assert.match(placer, /pagina === "edit"/u);
  assert.match(placer, /\} finally \{[\s\S]{0,700}"SetCurrentTimecode", cabezalInicial/u);

  const panel = codigoSinComentarios(await source("plugins/resolve/renderer.js"));
  assert.match(panel, /result\.placed[\s\S]{0,160}colocados[\s\S]{0,80}fotograma \$\{result\.targetFrame\}/u);
  assert.match(panel, /result\.placementIssue/u);
  assert.match(panel, /result\.marksNote/u);
});

test("el panel distingue colocado, mal colocado y no colocado, y nunca anuncia lo que no pasó", async () => {
  const clonado = await runResolvePanel({ precision: "float16", result: { placed: false, landedInClone: true, cloneName: "Timeline 4 · subtitulada", cueCount: 16, imported: true } });
  assert.equal(clonado.state, "success", "el clon verificado ES el desenlace bueno");
  assert.match(clonado.message, /Timeline 4 · subtitulada/u);
  assert.match(clonado.message, /respaldo/u);

  // El caso medido: el panel anunció «subtítulos colocados en la pista de subtítulos» y estaban a
  // tres horas de distancia. Un «listo» que el usuario descubre falso al mirar la timeline es peor
  // que un error, porque cierra el panel y entrega la timeline.
  const bien = await runResolvePanel({
    precision: "float16",
    result: { placed: true, trackIndex: 2, trackCreated: true, targetFrame: 285_857, cueCount: 16 }
  });
  assert.equal(bien.state, "success");
  assert.match(bien.message, /16 subtítulos colocados en la pista de subtítulos 2/u);
  assert.match(bien.message, /fotograma 285857/u);
  assert.match(bien.message, /recién creada/u);

  const mal = await runResolvePanel({
    precision: "float16",
    result: {
      placed: false,
      imported: true,
      trackIndex: 2,
      placementIssue: "Resolve dejó los subtítulos en el fotograma 573173 en vez del 285857 "
        + "(287316 fotogramas (3 h 19 min 39 s) más tarde). Se han quitado para no dejarlos mal puestos."
    }
  });
  assert.equal(mal.state, "error", "una colocación fallida no puede pintarse de verde");
  assert.match(mal.message, /573173 en vez del 285857/u);
  assert.doesNotMatch(mal.message, /subtítulos colocados/u);

  // Las marcas son trabajo del usuario: si no volvieron a su sitio se dice aunque todo lo demás
  // haya salido bien.
  const sinMarcas = await runResolvePanel({
    precision: "float16",
    result: {
      placed: true,
      trackIndex: 1,
      targetFrame: 100,
      marksRestored: false,
      marksNote: "El plugin puso marcas In/Out para colocar el subtítulo y Resolve no dejó quitarlas: "
        + "bórralas tú con Alt+I y Alt+O."
    }
  });
  assert.equal(sinMarcas.state, "error");
  assert.match(sinMarcas.message, /Alt\+I y Alt\+O/u);
});

test("volver al panel a mitad del trabajo no lo reactiva ni le borra el mensaje", async () => {
  // Reportado por el usuario, y son dos síntomas del mismo defecto: el panel relee el contexto al
  // recuperar el foco —correcto, porque las marcas se ponen en Resolve, no aquí— y eso, con un
  // trabajo en marcha, reactivaba el botón (parecía terminado, con la barra aún corriendo) y
  // **borraba el mensaje**, incluido el error que explicaba el fallo: la pasada parecía no haber
  // ocurrido nunca.
  const panel = await runResolvePanel({ precision: "float16", enCurso: true });

  assert.equal(panel.botonDesactivado(), true, "durante el trabajo el botón está gris");
  const antes = panel.mensajeAhora();

  panel.volverAlPanel();
  await new Promise((done) => { setTimeout(done, 0); });

  assert.equal(panel.botonDesactivado(), true, "y sigue gris después de volver al panel");
  assert.equal(panel.mensajeAhora(), antes, "y el mensaje sigue siendo el del trabajo, no se pisa");
});

test("si el trabajo muere, la barra se va y el error se queda", async () => {
  // La barra se quedaba clavada en el porcentaje donde hubiera fallado y eso se lee como «sigue
  // trabajando». El usuario lo describió literalmente: «se congela ahí». Pasó de verdad tres veces
  // seguidas con el motor local muriéndose por memoria.
  const panel = await runResolvePanel({
    precision: "float16",
    falla: "El proceso se quedó sin memoria del sistema, no del acelerador."
  });
  assert.equal(panel.state, "error");
  assert.match(panel.message, /sin memoria del sistema/u, "el porqué se queda escrito");
  assert.equal(panel.barraOculta, true, "y la barra desaparece: un progreso parado invita a esperar");
});

test("el instalador pone el plugin de Resolve, y no se atreve a tumbar la instalación", async () => {
  /**
   * Hasta el 28 de agosto de 2026 el plugin viajaba en el paquete pero **sólo** se instalaba desde
   * Configuración: hasta que alguien abría Sincro Studio una vez, el panel de Resolve pedía «abre
   * la aplicación a mano». Ahora lo pone el propio instalador.
   *
   * Lo que esta prueba protege son las dos reglas que lo hacen aceptable, porque las dos son
   * fáciles de romper sin que nada avise:
   *
   * 1. **Un equipo sin Resolve no ve nada.** El script exige el SDK y fallaría sin él.
   * 2. **Un fallo del plugin no tumba la instalación.** El plugin es un extra.
   *
   * Y una tercera que es de sincronía: los argumentos tienen que ser los mismos que arma
   * `resolvePluginInstallArguments`. Si se separan, el `engine.json` apuntaría a un ejecutable que
   * no existe y el autoarranque quedaría roto **en silencio**, que es exactamente como estuvo roto
   * días por el BOM de PowerShell.
   */
  const yml = await source("electron-builder.yml");
  assert.match(yml, /include: build\/installer\.nsh/u, "el instalador ya no incluye el enganche");
  assert.ok(existsSync(resolve(repositoryRoot, "build/installer.nsh")), "falta build/installer.nsh");

  const nsh = await source("build/installer.nsh");
  assert.match(nsh, /!macro customInstall/u, "sin customInstall no se instala nada");
  assert.match(nsh, /!macro customUnInstall/u, "desinstalar tiene que llevarse el plugin");

  // 1. La guarda: se comprueba el SDK antes de ejecutar el script.
  assert.match(
    nsh,
    /IfFileExists[^\n]*WorkflowIntegration\.node/u,
    "sin comprobar el SDK, un equipo sin Resolve vería fallar el instalador"
  );

  // 2. Nada de abortar. NSIS aborta con `Abort` o con `Quit`; ninguno puede estar aquí.
  const instrucciones = nsh.split(/\r?\n/u).map((linea) => linea.replace(/;.*$/u, "").trim());
  assert.deepEqual(
    instrucciones.filter((linea) => /^(Abort|Quit)\b/u.test(linea)),
    [],
    "un fallo del plugin no puede tumbar la instalación de la aplicación"
  );

  // 3. Los mismos argumentos que la aplicación. Se comparan con los que arma el propio helper.
  const plan = {
    script: "S", repositoryRoot: "R", launcher: "L"
  };
  for (const bandera of resolvePluginInstallArguments(plan).filter((a) => a.startsWith("-"))) {
    assert.ok(nsh.includes(bandera), `el enganche del instalador no pasa ${bandera}`);
  }
  // Y las dos rutas, que son las que hacen que el engine.json apunte a algo que existe.
  assert.match(nsh, /-RepositoryRoot "\$INSTDIR\\resources"/u, "los recursos no están donde la app los busca");
  assert.match(nsh, /-Launcher "\$INSTDIR\\\$\{APP_EXECUTABLE_FILENAME\}"/u, "el lanzador no es el ejecutable instalado");
});


/* ------------------------------------------------------------------------------------------------
 * El panel en tres momentos (D-103). La regla de D-042 manda más que nunca: con más tarjetas hay
 * más sitios donde esconder un dato inventado, así que cada prueba mira primero lo que NO se pinta.
 * ---------------------------------------------------------------------------------------------- */

test("mientras corre, la cinta y los instrumentos sólo enseñan lo que mide la aplicación", async () => {
  const panel = await runResolvePanel({ precision: "float16", enCurso: true });
  assert.equal(panel.estado(), "corriendo");

  // Lo que manda el propio plugin mientras Resolve renderiza no trae medidas: nada que pintar.
  panel.avisar({ stage: "rendering", fraction: 0.1, detail: "Preparando el audio en Resolve" });
  assert.equal(panel.elemento("progress-stage").textContent, "Preparando el audio");
  assert.equal(panel.elemento("progress-remaining").hidden, true, "sin estimación no hay tiempo restante");
  assert.equal(panel.elemento("instruments").hidden, true, "sin medidas no hay instrumentos");
  assert.equal(panel.elemento("stop").disabled, true, "el render es de Resolve: ahí no hay qué detener");

  // El motor ya trabaja y aún no hay bastante para estimar: bloque sí, tiempo restante no.
  panel.avisar({ stage: "transcribing", fraction: 0.4, detail: "Bloque 1/8", block: { index: 0, count: 8, saved: 0 } });
  assert.equal(panel.elemento("progress-stage").textContent, "Transcribiendo");
  assert.equal(panel.elemento("instruments").hidden, false);
  assert.equal(panel.elemento("inst-block-value").textContent, "1 / 8");
  assert.equal(panel.elemento("inst-speed").hidden, true, "la velocidad sale de la estimación, que no llegó");
  assert.equal(panel.elemento("inst-memory").hidden, true);
  assert.equal(panel.elemento("progress-remaining").hidden, true);
  assert.equal(panel.elemento("stop").disabled, false, "con el motor trabajando se puede detener");

  // Con todo medido, todo se pinta, y con los números que llegaron.
  panel.avisar({
    stage: "aligning", fraction: 0.62, detail: "Bloque 4/8",
    block: { index: 3, count: 8, saved: 3 },
    estimate: { remainingMs: 877_000, speedFactor: 8.4 },
    memory: { usedMiB: 5_214, totalMiB: 8_192 }
  });
  assert.equal(panel.elemento("progress-remaining-value").textContent, "14:37");
  assert.equal(panel.elemento("inst-block-value").textContent, "4 / 8");
  assert.equal(panel.elemento("inst-speed-value").textContent, "8,4×");
  assert.equal(panel.elemento("inst-memory-value").textContent, "5,1 GiB");
  assert.equal(panel.elemento("inst-memory-track").hidden, false);

  // Sin el total de la tarjeta, la memoria se dice pero no se dibuja una proporción inventada.
  panel.avisar({ stage: "aligning", fraction: 0.63, memory: { usedMiB: 5_214, totalMiB: null } });
  assert.equal(panel.elemento("inst-memory-track").hidden, true);
});

test("terminado, cada tarjeta sale de un campo del resultado y calla cuando no lo hay", async () => {
  const clon = await runResolvePanel({
    precision: "float16",
    result: {
      placed: false, landedInClone: true, cloneName: "Entrevista v3", backupName: "Entrevista v3 (respaldo)",
      cueCount: 428, elapsedMs: 522_000, warningCount: 3, srtPath: "C:/Users/alguien/Documents/Sincro Studio/Subtítulos/Entrevista v3 - subtitulos.srt",
      translations: [
        { targetLanguage: "en", srtPath: "C:/x/Entrevista v3 - subtitulos.en.srt", failure: null },
        { targetLanguage: "pt", srtPath: null, failure: "translation_failed" }
      ]
    }
  });
  assert.equal(clon.estado(), "terminado");
  assert.equal(clon.elemento("result-title").textContent, "Colocado");
  assert.equal(clon.elemento("result-count").textContent, "428");
  assert.equal(clon.elemento("result-elapsed").textContent, "en 8 min 42 s");
  assert.equal(clon.elemento("copy-card").hidden, false, "hubo copia: se dice sí o sí");
  assert.match(clon.elemento("copy-body").textContent, /Entrevista v3/u);
  assert.match(clon.elemento("copy-note").textContent, /Entrevista v3 \(respaldo\)/u);
  assert.equal(clon.elemento("translations-card").hidden, false);
  const filas = clon.elemento("translations-list").children;
  assert.deepEqual(filas.map((fila) => fila.className), ["bien", "mal"], "la que falló no se pinta como hecha");
  assert.equal(clon.elemento("qc-title").textContent, "3 puntos para revisar");
  assert.equal(clon.elemento("file-name").textContent, "Entrevista v3 - subtitulos.srt");
  // Sólo las dos últimas carpetas: la ruta entera lleva el nombre del usuario (invariante 8).
  assert.equal(clon.elemento("file-folder").textContent, "Sincro Studio › Subtítulos");
  assert.doesNotMatch(clon.elemento("file-folder").textContent, /alguien/u);

  // Sin copia, sin traducciones y sin recuento de avisos: esas tarjetas no aparecen.
  const sencillo = await runResolvePanel({ precision: "float16", result: { placed: true, trackIndex: 1, targetFrame: 10, cueCount: 12 } });
  assert.equal(sencillo.elemento("copy-card").hidden, true, "sin copia no se anuncia una copia");
  assert.equal(sencillo.elemento("translations-card").hidden, true, "sin traducciones pedidas no hay lista");
  assert.equal(sencillo.elemento("qc-card").hidden, true, "sin el dato, ni «sin avisos» ni «0 avisos»");
  assert.equal(sencillo.elemento("result-elapsed").textContent, "", "sin tiempo medido no se inventa uno");
});

test("detener desde el panel vuelve a antes de pulsar, sin anunciar éxito ni fallo", async () => {
  const detenido = await runResolvePanel({ precision: "float16", result: { cancelled: true } });
  assert.equal(detenido.estado(), "listo");
  assert.match(detenido.message, /Detenido/u);
  assert.match(detenido.message, /empieza de cero/u, "no promete que siga donde quedó");
  assert.doesNotMatch(detenido.message, /completada/iu);
  assert.notEqual(detenido.state, "success");
  assert.equal(detenido.botonDesactivado(), false, "se puede repetir con la misma configuración");
});

test("traducir desde el panel: los idiomas salen del puente y viajan en la petición", async () => {
  // Una aplicación sin la lista (contrato 4) no ofrece traducir: no hay nada honesto que ofrecer.
  const sinLista = await runResolvePanel({ precision: "float16" });
  assert.equal(sinLista.elemento("translate").hidden, true);
  assert.equal(sinLista.sent.translationTargets, undefined, "sin elegir nada no se pide traducir");

  const conLista = await runResolvePanel({
    precision: "float16",
    puente: { azureReady: false, contract: 5, translationLanguages: ["en", "es", "pt", "fr"], maxTranslationTargets: 2 },
    // «es» es el idioma del audio (es-EC): no se ofrece y no se cuela. «fr» pasa del tope de 2.
    traducirA: ["pt", "es", "en", "fr"]
  });
  assert.equal(conLista.elemento("translate").hidden, false);
  // Se copia al reino de la prueba: el arreglo nace dentro de `vm` y su prototipo es otro.
  assert.deepEqual([...(conLista.sent.translationTargets as string[])], ["pt", "en"], "en el orden elegido, sin el del audio y con el tope");
  assert.equal(conLista.elemento("translate-chosen").textContent, "PT, EN");
});

test("las garantías dicen lo que se va a hacer con esta timeline, no una frase fija", async () => {
  const panel = await runResolvePanel({ precision: "float16", enCurso: true });
  assert.equal(panel.elemento("g-placement").textContent, "Copia con subtítulos");
  assert.equal(panel.elemento("g-tracks").textContent, "Sólo A1");
  assert.equal(panel.elemento("g-range").textContent, "Desde el cabezal", "el contexto del doble no trae marcas");
  assert.equal(panel.elemento("ficha-eyebrow").textContent, "ESTÁ TRABAJANDO SOBRE");
  assert.equal(panel.elemento("privacy-text").textContent, "Nada sale de este equipo");

  const azure = await runResolvePanel({ precision: "float16", provider: "azure" });
  assert.match(azure.elemento("privacy-text").textContent, /Azure/u, "con Azure el audio sale, y se dice");
});
