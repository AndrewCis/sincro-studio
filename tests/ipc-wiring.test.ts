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
