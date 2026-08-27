import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

/**
 * Que cada canal que el renderer invoca exista al otro lado.
 *
 * `window.sincro` está tipado con `SincroDesktopApi` entera, así que quien escribe la interfaz
 * obtiene verde en compilación y un rechazo en ejecución: el tipo describe el puente, no el cableado.
 * Es la misma clase de agujero que P1-19, sólo que en el lado del cableado, y se cierra leyendo los
 * dos archivos y comparando los nombres literales.
 */
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function channelNames(file: string, pattern: RegExp): Set<string> {
  const source = readFileSync(path.join(ROOT, file), "utf8");
  const names = new Set<string>();
  for (const match of source.matchAll(pattern)) {
    if (match[1] !== undefined) names.add(match[1]);
  }
  return names;
}

/** Igual que en `desktop-flow.test.ts`: un comentario que nombre algo no es usarlo. */
function codigoSinComentarios(fuente: string): string {
  return fuente.replace(/\/\*[\s\S]*?\*\//gu, " ").replace(/\/\/[^\n]*/gu, " ");
}

const INVOKED = /ipcRenderer\.invoke\(\s*"([^"]+)"/gu;
const HANDLED = /ipcMain\.handle\(\s*"([^"]+)"/gu;
/**
 * La otra mitad del puente: los eventos que van del proceso principal al renderer.
 *
 * `invoke`/`handle` se emparejan arriba, pero un progreso viaja por `webContents.send` y se escucha
 * con `ipcRenderer.on`, y ahí no hay nada que empareje los nombres: una `s` de más en uno de los dos
 * lados deja una barra de progreso que no se mueve nunca, sin error, sin excepción y sin registro.
 * Es el mismo agujero de arriba visto desde el otro sentido, y se cierra igual.
 */
const LISTENED = /ipcRenderer\.on\(\s*"([^"]+)"/gu;
const EMITTED = /\.send\(\s*"([^"]+)"/gu;

/**
 * Los canales que preload ya declara y el proceso principal todavía no maneja.
 *
 * **Está vacía, y eso es el estado bueno.** P1-14 dejó aquí sus seis canales de QC mientras existían
 * el núcleo y el contrato pero no el cableado; al escribir los manejadores se borraron uno a uno,
 * que es para lo que se enumeraban. La prueba de abajo falla si un canal de esta lista sí tiene
 * manejador, así que la lista no puede quedarse desactualizada: quien vuelva a dejar un hueco tiene
 * que declararlo aquí y quien lo cierre tiene que quitarlo.
 */
const PENDING_CHANNELS: readonly string[] = [];

test("cada canal que invoca el renderer tiene manejador, salvo los declarados pendientes", () => {
  const invoked = channelNames("apps/desktop/src/preload.cts", INVOKED);
  const handled = channelNames("apps/desktop/src/main.ts", HANDLED);
  assert.ok(invoked.size > 30, `se leyeron ${invoked.size} canales: el patrón dejó de reconocerlos`);
  const missing = [...invoked].filter((channel) => !handled.has(channel)).sort();
  assert.deepEqual(missing, [...PENDING_CHANNELS].sort());
});

test("un canal pendiente que ya tiene manejador tiene que salir de la lista", () => {
  const handled = channelNames("apps/desktop/src/main.ts", HANDLED);
  assert.deepEqual(PENDING_CHANNELS.filter((channel) => handled.has(channel)), []);
});

test("cada evento que el renderer escucha lo emite alguien en el proceso principal", () => {
  const listened = channelNames("apps/desktop/src/preload.cts", LISTENED);
  const emitted = channelNames("apps/desktop/src/main.ts", EMITTED);
  assert.ok(listened.size > 5, `se leyeron ${listened.size} eventos: el patrón dejó de reconocerlos`);
  assert.deepEqual([...listened].filter((channel) => !emitted.has(channel)).sort(), []);
});

test("el manejador de cortes está escrito por sesión, mira la caché antes de analizar y tiene por dónde cancelar", () => {
  /**
   * P1-15. Tres cosas que ninguna otra prueba puede ver, porque las tres viven en un manejador que
   * necesita Electron y FFmpeg para ejecutarse:
   *
   * 1. **La caché antes que el análisis.** Detectar los cortes de una película la decodifica entera
   *    y tarda minutos. Si se analizara primero y se guardara después, la caché estaría escrita y
   *    no serviría de nada: el usuario pagaría los minutos cada vez igual.
   * 2. **El renderer no manda rutas.** La petición lleva `sessionId` y nada más, y el medio sale de
   *    la sesión que abrió el proceso principal. Con una ruta dentro, este canal analizaría
   *    cualquier archivo del disco a petición de la interfaz, y además el renderer tendría una ruta
   *    con el nombre del usuario dentro (invariante 8).
   * 3. **El corte se traslada al tramo revisado.** El estudio puede estar mirando desde el minuto
   *    diez, y sus cues se miden desde ahí; un corte llega en tiempo del archivo. Sin la resta, el
   *    imán movería cada cue justo lo que dure el trozo recortado por delante, que es un error
   *    silencioso y creíble: los cortes se verían, sólo que en el sitio equivocado.
   */
  const main = codigoSinComentarios(readFileSync(path.join(ROOT, "apps/desktop/src/main.ts"), "utf8"));
  const contracts = readFileSync(path.join(ROOT, "apps/desktop/src/contracts.ts"), "utf8");

  const consultaLaCache = main.indexOf("readShotCache(cachePath)");
  const analiza = main.indexOf("detectShotChanges({");
  assert.ok(consultaLaCache >= 0, "se mira la caché");
  assert.ok(analiza > consultaLaCache, "y se mira ANTES de decodificar el video");
  assert.ok(main.includes("writeShotCache(cachePath, detection)"), "y lo analizado se guarda");

  assert.ok(main.includes("shot.atMs - session.sourceStartMs"), "el corte se lleva al tramo revisado");
  assert.ok(main.includes("controller.abort("), "cancelar aborta de verdad, no sólo deja de escuchar");

  const peticion = /export interface DesktopShotDetectRequest \{([\s\S]*?)\}/u.exec(contracts);
  assert.ok(peticion, "existe el contrato de la petición");
  assert.deepEqual(
    (peticion[1] ?? "").split(/\r?\n/u).map((linea) => linea.trim()).filter((linea) => linea.length > 0),
    ["sessionId: string;"],
    "la petición es un identificador de sesión y nada más: ninguna ruta cruza el puente"
  );
});

/** El cuerpo de un `ipcMain.handle`, desde su nombre hasta el siguiente manejador. */
function bloqueDelManejador(main: string, canal: string): string {
  const inicio = main.indexOf(`ipcMain.handle("${canal}"`);
  assert.ok(inicio >= 0, `existe el manejador de ${canal}`);
  const siguiente = main.indexOf("ipcMain.handle(", inicio + 1);
  return main.slice(inicio, siguiente < 0 ? undefined : siguiente);
}

test("lo revisado viaja por el canal que ya guarda el proyecto, y no por uno nuevo", () => {
  /**
   * P1-03. La marca de «revisado» cabía en `studio:persist` sin tocar nada: la petición ya lleva los
   * cues y cada cue lleva su `reviewed` dentro. Un canal propio habría partido en dos un estado que
   * es uno solo —este texto, y que alguien lo dio por bueno— y bastaría con que uno de los dos
   * guardados fallara para dejar en disco un proyecto que afirma que se revisó un texto distinto del
   * que hay escrito. Aquí o se escriben los dos o no se escribe ninguno.
   */
  const main = codigoSinComentarios(readFileSync(path.join(ROOT, "apps/desktop/src/main.ts"), "utf8"));
  const preload = codigoSinComentarios(readFileSync(path.join(ROOT, "apps/desktop/src/preload.cts"), "utf8"));

  const manejados = [...main.matchAll(HANDLED)].map((match) => match[1] ?? "");
  const invocados = [...preload.matchAll(INVOKED)].map((match) => match[1] ?? "");
  assert.deepEqual(manejados.filter((canal) => /review|revis/iu.test(canal)), []);
  assert.deepEqual(invocados.filter((canal) => /review|revis/iu.test(canal)), []);

  const persist = bloqueDelManejador(main, "studio:persist");
  assert.ok(persist.includes("projectEditsFrom(cues)"), "el texto editado sale de los cues que llegan");
  assert.ok(persist.includes("projectReviewsFrom(cues)"), "y las marcas, de los mismos cues y en la misma pasada");
  assert.ok(persist.includes("reviews"), "y acaban en el proyecto que se escribe");

  // Exportar también las guarda: marcar un cue y guardar en seguida no puede dejarlas fuera del
  // archivo sólo porque el guardado automático no llegó a correr.
  assert.ok(bloqueDelManejador(main, "studio:save").includes("projectReviewsFrom("), "guardar deja las marcas al día");
});

test("recomponer devuelve pistas nuevas, no las del documento anterior", () => {
  /**
   * Recomponer mueve los bordes de los cues, y los bordes deciden qué palabras cae dentro de cada
   * uno. Devolver los cues nuevos con las pistas viejas colgaría cada sospecha de un cue que no es
   * el suyo: una afirmación falsa sobre el archivo con la misma cara que una verdadera, que es justo
   * lo que P1-03 existe para no producir.
   *
   * Se comprueba en los tres sitios que recomponen —cambiar la disposición, volver a una versión y
   * reconformar contra otro corte— porque el agujero se abre en cuanto uno de los tres se olvida.
   */
  const main = codigoSinComentarios(readFileSync(path.join(ROOT, "apps/desktop/src/main.ts"), "utf8"));
  for (const canal of ["studio:recompose", "studio:restore-version"]) {
    const bloque = bloqueDelManejador(main, canal);
    assert.ok(bloque.includes("hints: recomposed.hints"), `${canal} devuelve las pistas recalculadas`);
    assert.ok(bloque.includes("lanes: recomposed.lanes"), `${canal} devuelve los carriles con ellas`);
    assert.ok(bloque.includes("session.speechIntervals"), `${canal} recalcula con el habla que midió el VAD`);
  }
  const conform = bloqueDelManejador(main, "studio:conform");
  assert.ok(conform.includes("editorialReviewFor(trasladados"), "el reconformado las calcula sobre los cues que devuelve");
  // Y el habla detectada no viaja al corte nuevo: sus intervalos son de la línea de tiempo anterior.
  assert.ok(conform.includes("speechIntervals: null"), "en el corte nuevo nadie ha medido dónde hay voz");
});

test("la carpeta de datos se puede pedir por línea de órdenes, y sin pedirla es la de siempre", () => {
  /**
   * Descubierto el 20 de agosto de 2026 persiguiendo otra cosa. `main.ts` fijaba la carpeta de datos
   * **incondicionalmente**, pisando `--user-data-dir`, y eso tenía dos consecuencias:
   *
   * 1. La comprobación de equipo limpio arrancaba el paquete con una carpeta temporal creyendo que
   *    lo aislaba, y en realidad lo ejecutaba **contra los datos reales del usuario**: su cola, sus
   *    ajustes, su caché. Una prueba de instalación limpia que escribe en la instalación de verdad
   *    no está probando lo que dice probar, y además puede estropear lo que mide.
   * 2. Como el bloqueo de instancia única va por carpeta de datos, esa comprobación chocaba con la
   *    aplicación que el usuario tuviera abierta y se apuntaba como fallo del paquete. Fue así como
   *    apareció: un «murió antes de 8 segundos» con un paquete perfectamente sano.
   *
   * La guarda pide las dos mitades, porque quitar cualquiera reabre uno de los dos agujeros: que se
   * consulte el conmutador, y que la carpeta de siempre siga siendo la de siempre cuando no se pide.
   */
  const main = readFileSync(path.resolve(import.meta.dirname, "..", "apps/desktop/src/main.ts"), "utf8");
  assert.ok(
    main.includes('app.commandLine.getSwitchValue("user-data-dir")'),
    "se consulta lo que se pidió por línea de órdenes"
  );
  assert.ok(
    main.includes("if (!carpetaDeDatosPedida) {"),
    "y sólo se impone la carpeta de siempre cuando no se pidió otra"
  );
  assert.ok(
    main.includes('app.setPath("userData", join(app.getPath("appData"), "Sincro Studio"))'),
    "sin pedirla, la carpeta sigue siendo la de siempre"
  );
});

test("el motor local se puede instalar desde donde el mensaje de error dice que se instala", () => {
  /**
   * El callejón sin salida que esto cierra, abierto desde el 2 de agosto de 2026 hasta el 20:
   * `installPythonRuntime` e `installWorkerDependencies` estaban escritas y probadas, **y no las
   * llamaba nadie**. Cuando faltaba el motor, la aplicación decía «Instálalo desde Configuración →
   * Modelos», y en Configuración › Modelos no había nada que lo instalara.
   *
   * La guarda tiene tres partes porque son tres agujeros distintos, y cerrar uno solo no vale:
   * que exista el manejador, que la interfaz lo llame, y que el bloque viva en la pestaña a la que
   * el mensaje apunta. Un botón perfecto en la pestaña equivocada deja el callejón igual de cerrado
   * para quien siga la instrucción.
   */
  const main = readFileSync(path.join(ROOT, "apps/desktop/src/main.ts"), "utf8");
  const app = readFileSync(path.join(ROOT, "apps/ui/src/App.tsx"), "utf8");

  assert.ok(main.includes('ipcMain.handle("engine:install"'), "hay quien instale");
  assert.ok(main.includes('ipcMain.handle("engine:cancel"'), "y se puede cancelar: son 2,7 GB");
  assert.ok(main.includes("installWorkerDependencies({"), "y llama de verdad al instalador");
  assert.ok(main.includes("selectTorchVariants(driverVersion)"), "con la variante que admita el equipo");

  assert.ok(app.includes("window.sincro.installLocalEngine()"), "la interfaz lo llama");
  assert.ok(app.includes('className="engine-setting"'), "y tiene su bloque");

  /**
   * Y el bloque está en la pestaña de modelos, que es a la que el mensaje manda. Se comprueba por
   * posición: el bloque tiene que aparecer DESPUÉS de la apertura de esa pestaña y ANTES de la
   * siguiente, porque si estuviera en otra el usuario seguiría sin encontrarlo.
   */
  /**
   * Se ancla en la APERTURA DEL RENDER de la pestaña, no en la cadena `settingsTab === "models"` a
   * secas: esa aparece antes en la fila de botones, y con ella la comprobación pasaba igual con el
   * bloque mudado a otra pestaña. Lo comprobó una mutación, que es para lo que sirven.
   *
   * Y se exige **proximidad**, no sólo orden: el bloque es lo primero de la pestaña porque sin
   * intérprete los modelos no sirven de nada, y «está en algún punto más abajo» no es eso.
   */
  const aperturaModelos = app.indexOf('{settingsTab === "models" && <div className="models-settings">');
  const bloqueMotor = app.indexOf('className="engine-setting"');
  assert.ok(aperturaModelos >= 0, "la pestaña de modelos se dibuja en algún sitio");
  assert.ok(bloqueMotor > aperturaModelos, "el bloque va DENTRO de Modelos, no antes");
  assert.ok(
    bloqueMotor - aperturaModelos < 600,
    `el bloque tiene que abrir la pestaña, y está ${bloqueMotor - aperturaModelos} caracteres más abajo`
  );
  assert.ok(main.includes("Instálalo desde Configuración → Modelos"), "el mensaje sigue apuntando ahí");

  /**
   * **Y en desarrollo no se instala.** El destino sería el `.venv` del repositorio, y esta misma
   * función lo borra antes de poner el entorno nuevo: un clic habría destruido el entorno de trabajo
   * de quien desarrolla. La guarda del paquete lo impide, pero aquí se sabe cuál es el caso y se
   * puede decir lo correcto en vez de proponer un borrado.
   */
  assert.ok(main.includes("if (!runtimeLayout().packaged) {"), "en desarrollo no se instala");
  assert.ok(main.includes("setup-local-worker.ps1"), "y se dice cómo se prepara ahí");
});

test("pip se ejecuta con el intérprete recién instalado, no con una ruta adivinada", () => {
  /**
   * Medido el 21 de agosto de 2026 instalando de verdad en una carpeta temporal
   * (`pnpm verify:engine`), que es la única forma de saberlo:
   *
   * ```text
   * El intérprete está en:                ...\sincro-motor-comprobacion\python.exe
   * resolvePythonExecutable() apuntaba a: ...\sincro-motor-comprobacion\.venv\Scripts\python.exe (NO EXISTE)
   * ```
   *
   * `resolvePythonExecutable(dir)` describe un **entorno virtual**, y lo que se descarga es una
   * compilación autónoma de CPython, que pone el ejecutable en la raíz. Con esa ruta el botón
   * descargaba y extraía bien para morir en la primera llamada a pip con un «No se pudo preparar
   * pip» sin motivo visible: el fallo aparecía a dos pasos de su causa.
   *
   * Y hay un segundo filo: esa función devuelve `SINCRO_PYTHON` antes que nada si está puesta, así
   * que en un equipo con la variable definida los 2,7 GB habrían ido a parar al intérprete de otro.
   *
   * La guarda pide las dos mitades —usar la respuesta del instalador y comprobar que la hay— porque
   * `pythonPath` es `null` cuando el intérprete no aparece, y `null` a pip es otra vez un error a
   * dos pasos de su causa.
   */
  /**
   * Sobre el código **sin comentarios**: el arreglo lleva encima un comentario que nombra la llamada
   * vieja para explicar qué se rompía, y buscando en el texto crudo esa explicación se acusaría a sí
   * misma. La regla del proyecto pide comentar el porqué; la prueba no puede castigarlo.
   */
  const main = codigoSinComentarios(readFileSync(path.join(ROOT, "apps/desktop/src/main.ts"), "utf8"));

  assert.ok(
    !main.includes("resolvePythonExecutable(directory)"),
    "la ruta del intérprete no se adivina por convención de nombres"
  );
  assert.ok(main.includes("const entorno = await installPythonRuntime({"), "se guarda lo que devuelve");
  assert.ok(main.includes("pythonPath: entorno.pythonPath"), "y pip usa esa ruta");
  assert.ok(main.includes("if (!entorno.pythonPath) {"), "y si no hay intérprete se dice, no se sigue");
});

test("el token de Hugging Face se usa al descargar y nunca vuelve al renderer", () => {
  /**
   * El bloqueo que esto cierra, encontrado el 23 de agosto de 2026: el modelo de transcripcion del
   * catalogo es un repositorio restringido de Hugging Face, y `models:download` llamaba a
   * `fetchModel` **sin `source`**, es decir siempre de forma anonima y sin ningun sitio donde poner
   * una credencial. Cualquiera que instalara la aplicacion se quedaba sin poder transcribir.
   *
   * La guarda pide las dos mitades, y la segunda es de seguridad: que la descarga reciba el token
   * (si no, el campo de la interfaz seria decorativo) y que **el token no cruce el puente de vuelta**
   * (invariante 8). Para dibujar la interfaz basta un booleano, asi que devolver el valor seria
   * exponer una credencial al renderer a cambio de nada.
   */
  const main = codigoSinComentarios(readFileSync(path.join(ROOT, "apps/desktop/src/main.ts"), "utf8"));
  const contracts = readFileSync(path.join(ROOT, "apps/desktop/src/contracts.ts"), "utf8");

  assert.ok(main.includes("huggingFaceToken.read()"), "la descarga lee el token guardado");
  assert.ok(main.includes("...(token ? { token } : {})"), "y se lo pasa al descargador");
  assert.ok(main.includes("looksLikeHuggingFaceToken(token)"), "y no se guarda cualquier cosa");

  /**
   * El contrato del estado del token tiene UN campo, y es booleano. Se comprueba sobre el bloque de
   * la interfaz —no sobre el archivo entero— porque lo que importa es que ahi no aparezca `token:
   * string`: es el sitio por donde se escaparia.
   */
  const bloque = /export interface DesktopHuggingFaceTokenStatus \{([\s\S]*?)\}/u.exec(contracts);
  assert.ok(bloque, "existe el contrato del estado del token");
  assert.deepEqual(
    (bloque[1] ?? "").split(/\r?\n/u).map((linea) => linea.trim()).filter((linea) => linea.length > 0),
    ["present: boolean;"],
    "el estado del token es un booleano y nada mas: el valor no cruza el puente"
  );
});

test("lo revisado se aplica al abrir, al recomponer y al restaurar, y se guarda al persistir", () => {
  /**
   * La promesa central de P1-03 —marcar un cue y encontrárselo mañana— no la sujetaba nada.
   *
   * `withReviewed` y `projectReviewsFrom` tenían sus pruebas de unidad, pero **ningún sitio
   * comprobaba que `main.ts` las llamara**: borrar la llamada de `studio:open` dejaba la suite
   * entera en verde y las marcas desaparecían al reabrir. Es el mismo hueco que ya costó caro con
   * la separación entre cues (D-030): la derivación probada, y el punto donde se aplica, no.
   *
   * Se mide sobre el código **sin comentarios**, que es lo que hace `codigoSinComentarios`: un
   * comentario que mencione `withReviewed` no aplica ninguna marca, y una prueba que lo aceptara
   * mediría la documentación en vez del programa.
   */
  const main = codigoSinComentarios(readFileSync(path.join(ROOT, "apps/desktop/src/main.ts"), "utf8"));
  const llamadas = (main.match(/withReviewed\(/gu) ?? []).length;
  assert.ok(llamadas >= 3, `esperaba withReviewed en abrir, recomponer y restaurar; encontré ${llamadas}`);
  // Al abrir: las marcas guardadas se aplican a los cues que salen del normalizado.
  assert.match(main, /cues: withReviewed\(source\.cues, project\.reviews\)/u, "no se aplican al abrir");
  // Al recomponer: las de la petición, porque el usuario pudo marcar sin haber guardado todavía.
  assert.match(main, /withReviewed\(recomposed\.cues, projectReviewsFrom\(cues\)\)/u, "no se aplican al recomponer");
  // Al restaurar una versión: las de la sesión, que son las últimas guardadas.
  assert.match(main, /withReviewed\(recomposed\.cues, session\.project\.reviews\)/u, "no se aplican al restaurar");
  // Al persistir: se extraen de los cues y viajan al archivo de proyecto.
  assert.match(main, /reviews = projectReviewsFrom\(cues\)/u, "no se guardan al persistir");
});
