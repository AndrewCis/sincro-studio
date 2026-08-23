import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createDiagnosticReport, validateDiagnosticRequest } from "../apps/desktop/src/diagnostics.js";
import { JobLog, formatJobLogForExport, readJobLog } from "../apps/desktop/src/job-log.js";
import { DIAGNOSTICS_UI_COPY } from "../apps/ui/src/diagnostics-i18n.js";
import { UI_LANGUAGE_OPTIONS } from "../apps/ui/src/i18n.js";

/**
 * Que se pueda saber **con qué compilación** pasó lo que pasó.
 *
 * Lo encontró la auditoría del primer arranque del 23 de agosto de 2026: la versión no aparecía en
 * ninguna pantalla, y el registro exportado —el archivo que se adjunta a un correo— tampoco la
 * llevaba. Quien probara la aplicación y reportara un fallo no podía decir qué estaba usando, y al
 * otro lado no había forma de atarlo a una compilación: cada informe empezaba por una pregunta.
 *
 * Son tres puertas y las tres tienen que decir lo mismo, porque las tres se usan en el mismo
 * momento —cuando algo falla— y cualquiera de ellas sola deja el agujero abierto:
 *
 * 1. la pantalla, para poder copiarla en el informe;
 * 2. el registro del trabajo exportado, que viaja solo;
 * 3. el informe de diagnóstico, que ya la llevaba y aquí queda amarrado.
 */
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function fuente(archivo: string): string {
  return readFileSync(path.join(ROOT, archivo), "utf8");
}

/** Igual que en las demás pruebas de cableado: un comentario que nombre algo no es usarlo. */
function codigoSinComentarios(texto: string): string {
  return texto.replace(/\/\*[\s\S]*?\*\//gu, " ").replace(/\/\/[^\n]*/gu, " ");
}

test("el registro exportado dice con qué versión se produjo, y lo dice arriba", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "sincro-version-"));
  try {
    const log = new JobLog(root, "trabajo-uno");
    log.record({ stage: "complete", event: "job_finished" });
    const exportado = formatJobLogForExport(readJobLog(root, "trabajo-uno"), "1.4.2");

    assert.match(exportado, /^# Registro de trabajo de Sincro Studio\r?\n# Versión: 1\.4\.2$/mu);
    /**
     * En la cabecera y antes del identificador del trabajo, no al final: un `.jsonl` puede tener
     * miles de líneas y quien lo abra en un correo ve el principio. Una versión en la última línea
     * es una versión que nadie lee.
     */
    assert.ok(
      exportado.indexOf("# Versión:") < exportado.indexOf("# Trabajo:"),
      "la versión tiene que ir antes del identificador del trabajo"
    );

    // Y sin versión se dice, en vez de dejar la línea colgando con dos puntos y nada detrás.
    assert.match(formatJobLogForExport(readJobLog(root, "trabajo-uno"), ""), /# Versión: desconocida/u);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("la versión del registro exportado es obligatoria: olvidarla no puede compilar", () => {
  /**
   * La mitad que impide la reincidencia. `formatJobLogForExport` ya existía sin versión y nadie se
   * dio cuenta durante semanas justo porque nada obligaba a pasarla. Con un parámetro opcional —o
   * con un valor por defecto— el siguiente sitio que exporte volvería a olvidarla en silencio y el
   * archivo saldría otra vez sin decir de dónde viene; siendo obligatorio, el compilador lo para.
   */
  const codigo = codigoSinComentarios(fuente("apps/desktop/src/job-log.ts"));
  assert.match(
    codigo,
    /formatJobLogForExport\(\s*document: JobLogDocument,\s*appVersion: string\s*\)/u,
    "la versión dejó de ser un parámetro obligatorio de la exportación"
  );
});

test("la versión sale del proceso principal, y no escrita a mano en ningún sitio", () => {
  /**
   * `app.getVersion()` es la única fuente: sale del `package.json` que empaqueta electron-builder.
   * Escribir el número a mano en la interfaz o en la cabecera del registro crearía dos verdades que
   * divergen en la primera publicación, y la que se enseñaría sería justo la equivocada.
   */
  const main = codigoSinComentarios(fuente("apps/desktop/src/main.ts"));

  assert.match(main, /ipcMain\.handle\("app:version", \(\) => app\.getVersion\(\)\)/u, "hay canal");
  assert.match(
    codigoSinComentarios(fuente("apps/desktop/src/preload.cts")),
    /ipcRenderer\.invoke\("app:version"\)/u,
    "y el puente lo invoca"
  );
  // Que un canal invocado tenga manejador lo vigila `ipc-wiring.test.ts` para todos a la vez; lo
  // que se comprueba aquí es de dónde sale el dato y a quién se le entrega.
  assert.match(main, /formatJobLogForExport\(document, app\.getVersion\(\)\)/u, "el registro la recibe");
  assert.match(main, /createDiagnosticReport\(\s*request,\s*app\.getVersion\(\)/u, "y el diagnóstico también");
});

test("la interfaz la pide al arrancar y la pinta junto a los dos botones de soporte", () => {
  const app = codigoSinComentarios(fuente("apps/ui/src/App.tsx"));

  assert.match(app, /window\.sincro\?\.getAppVersion\(\)/u, "la interfaz la pide");
  assert.match(app, /<small className="app-version">/u, "y la dibuja");

  /**
   * Y la dibuja **donde se va cuando algo falla**. Se comprueba por posición contra el segundo
   * bloque `diagnostics-setting` —exportar diagnóstico y ver registros—: una versión perfecta en un
   * «Acerca de» aparte, o tres pestañas más allá, no la encuentra quien está redactando el informe,
   * que es la única persona que la necesita.
   */
  const soporte = app.lastIndexOf('className="diagnostics-setting"');
  const version = app.indexOf('className="app-version"');
  assert.ok(soporte >= 0, "los bloques de soporte siguen dibujándose");
  assert.ok(version > soporte, "la versión va DESPUÉS de los dos botones de soporte, como su pie");
  assert.ok(
    version - soporte < 600,
    `la versión tiene que ser el pie de esos botones, y está ${version - soporte} caracteres más abajo`
  );
});

test("el informe de diagnóstico sigue llevando la versión", () => {
  // Ya la llevaba, y por eso mismo se amarra: es la única de las tres puertas que estaba bien, y
  // nada impedía que un refactor se la llevara por delante sin que ninguna prueba se enterara.
  const request = validateDiagnosticRequest({
    interfaceLanguage: "es",
    theme: "dark",
    view: "ready",
    provider: "local",
    queue: {},
    lastError: "",
    azure: { configured: false, connected: false, authMode: null }
  });
  const report = createDiagnosticReport(request, "1.4.2", { node: "22.0.0" });
  assert.deepEqual(report.application, { name: "Sincro Studio", version: "1.4.2" });
});

test("el texto de la versión lleva marcador en los nueve idiomas, no el número concatenado", () => {
  // El número no cae en el mismo sitio en todos los idiomas —en japonés y en chino va detrás de la
  // palabra, y en alemán la palabra va en mayúscula—, así que se sustituye `{v}` en la plantilla en
  // vez de pegar el número al final de una frase ya traducida.
  for (const { value } of UI_LANGUAGE_OPTIONS) {
    const plantilla = DIAGNOSTICS_UI_COPY[value].appVersion;
    assert.ok(plantilla.includes("{v}"), `«${value}» no deja sitio para el número: ${plantilla}`);
    assert.equal(plantilla.replace("{v}", "0.0.1").includes("{v}"), false);
  }
});
