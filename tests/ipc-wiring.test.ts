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

const INVOKED = /ipcRenderer\.invoke\(\s*"([^"]+)"/gu;
const HANDLED = /ipcMain\.handle\(\s*"([^"]+)"/gu;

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
});
