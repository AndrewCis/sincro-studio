import assert from "node:assert/strict";
import test from "node:test";
import {
  describeNavigationTarget,
  isOwnInterface,
  type InterfaceOrigin
} from "../apps/desktop/src/window-security.js";
import { commandFailureDetail } from "../packages/media-core/src/index.js";
import { redactDiagnosticString } from "../apps/desktop/src/diagnostics.js";

const EMPAQUETADA: InterfaceOrigin = {
  bundledIndexPath: "C:\\Program Files\\Sincro Studio\\resources\\app.asar\\apps\\ui\\dist\\index.html"
};
const DESARROLLO: InterfaceOrigin = {
  developmentUrl: "http://127.0.0.1:5173",
  bundledIndexPath: EMPAQUETADA.bundledIndexPath
};

test("instalada, sólo se admite el index.html propio", () => {
  assert.equal(
    isOwnInterface("file:///C:/Program%20Files/Sincro%20Studio/resources/app.asar/apps/ui/dist/index.html", EMPAQUETADA),
    true
  );
  // Windows no distingue mayúsculas en rutas y Electron puede entregar la unidad en otra caja.
  assert.equal(
    isOwnInterface("file:///c:/program%20files/Sincro%20Studio/resources/app.asar/apps/ui/dist/index.html", EMPAQUETADA),
    true
  );
});

test("no basta con ser un archivo local: cualquier otro HTML del disco se rechaza", () => {
  // Este es el caso que motiva exigir el archivo exacto y no sólo el protocolo `file:`.
  assert.equal(isOwnInterface("file:///C:/Users/alguien/Downloads/pagina.html", EMPAQUETADA), false);
  assert.equal(isOwnInterface("file:///C:/Windows/System32/drivers/etc/hosts", EMPAQUETADA), false);
});

test("ningún destino remoto es la interfaz propia", () => {
  // Una navegación aquí volvería a ejecutar el preload y entregaría el puente IPC entero.
  for (const destino of [
    "https://ejemplo.invalido/",
    "http://ejemplo.invalido/",
    "http://127.0.0.1:5173/",
    "data:text/html,<script>fetch('/')</script>",
    "javascript:alert(1)",
    "about:blank",
    "sincro-media://preview/token"
  ]) {
    assert.equal(isOwnInterface(destino, EMPAQUETADA), false, `debería rechazarse: ${destino}`);
  }
});

test("en desarrollo se admite el origen de Vite y nada más", () => {
  assert.equal(isOwnInterface("http://127.0.0.1:5173/", DESARROLLO), true);
  assert.equal(isOwnInterface("http://127.0.0.1:5173/src/main.tsx", DESARROLLO), true);
  // Otro puerto de loopback es otro servidor: no tiene por qué ser el nuestro.
  assert.equal(isOwnInterface("http://127.0.0.1:5174/", DESARROLLO), false);
  assert.equal(isOwnInterface("http://localhost:5173/", DESARROLLO), false);
  assert.equal(isOwnInterface("https://ejemplo.invalido/", DESARROLLO), false);
  // Con servidor de desarrollo activo, el archivo empaquetado tampoco es lo que se está sirviendo.
  assert.equal(isOwnInterface("file:///C:/Program%20Files/Sincro%20Studio/resources/app.asar/apps/ui/dist/index.html", DESARROLLO), false);
});

test("una URL ilegible no se toma por la interfaz propia", () => {
  for (const basura of ["", "   ", "no-es-una-url", "://roto"]) {
    assert.equal(isOwnInterface(basura, EMPAQUETADA), false);
  }
});

test("el registro de un bloqueo no revela la ruta ni la consulta", () => {
  // Invariante 8: ni rutas con el nombre del usuario ni tokens en registros o diagnósticos.
  assert.equal(describeNavigationTarget("file:///C:/Users/juanito/Videos/clase.mp4"), "file:");
  assert.equal(
    describeNavigationTarget("https://ejemplo.invalido/callback?code=secreto&state=abc"),
    "https://ejemplo.invalido"
  );
  assert.equal(describeNavigationTarget("http://127.0.0.1:5173/x"), "http://127.0.0.1:5173");
  assert.equal(describeNavigationTarget("no-es-una-url"), "destino ilegible");
  for (const valor of [
    "file:///C:/Users/juanito/Videos/clase.mp4",
    "https://ejemplo.invalido/callback?code=secreto"
  ]) {
    const descrito = describeNavigationTarget(valor);
    assert.ok(!descrito.includes("juanito"), "no puede aparecer el nombre del usuario");
    assert.ok(!descrito.includes("secreto"), "no puede aparecer un token de la consulta");
  }
});

test("la salida de error de un proceso se recorta y conserva el final", () => {
  // FFmpeg escribe megabytes con un archivo roto, y ese texto acaba en la interfaz y en el registro.
  const largo = `${"relleno ".repeat(5_000)}Invalid data found when processing input`;
  const recortado = commandFailureDetail(largo);
  assert.ok(recortado.length <= 801, `quedó en ${recortado.length} caracteres`);
  assert.ok(recortado.endsWith("Invalid data found when processing input"), "el motivo real está al final");
  assert.ok(recortado.startsWith("…"), "debe verse que está recortado");
  // Lo corto pasa entero y sin marca.
  assert.equal(commandFailureDetail("  No such file or directory  "), "No such file or directory");
});

test("un mensaje de error con una ruta del usuario se redacta en el diagnóstico", () => {
  // Los mensajes de FFmpeg llevan la ruta de entrada, y de ahí pasan al informe de diagnóstico.
  const mensaje = commandFailureDetail(
    "C:\\Users\\juanito\\Videos\\clase.mp4: Invalid data found when processing input"
  );
  const redactado = redactDiagnosticString(mensaje);
  assert.ok(!redactado.includes("juanito"), `el nombre del usuario sobrevivió: ${redactado}`);
  assert.ok(redactado.includes("Invalid data found"), "el motivo del fallo debe conservarse");
});
