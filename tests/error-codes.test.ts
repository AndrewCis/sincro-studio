import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import {
  DESKTOP_ERROR_CODES,
  isDesktopErrorCode,
  errorCodeFromWorker,
  readErrorCode,
  sincroError,
  type DesktopErrorCode
} from "../apps/desktop/src/errors.js";
import { ERROR_UI_COPY } from "../apps/ui/src/error-i18n.js";
import { localizedErrorMessage } from "../apps/ui/src/errors.js";
import { UI_LANGUAGE_OPTIONS } from "../apps/ui/src/i18n.js";

/**
 * Los errores que una persona lee, en su idioma.
 *
 * El proceso principal habla español y sólo el `message` sobrevive al puente de Electron, así que el
 * código viaja dentro del texto. Lo que se prueba aquí es que ese viaje no pierde nada y que la
 * etiqueta **nunca** llega a la pantalla.
 */

const IDIOMAS = UI_LANGUAGE_OPTIONS.map((opcion) => opcion.value);

test("el código va y vuelve entero", () => {
  const error = sincroError("engine_missing", "No se encontró el motor local.");
  const leido = readErrorCode(error.message);
  assert.equal(leido.code, "engine_missing");
  assert.equal(leido.message, "No se encontró el motor local.");
});

test("un mensaje sin etiqueta se devuelve tal cual", () => {
  const leido = readErrorCode("El identificador de la cola no es válido.");
  assert.equal(leido.code, null);
  assert.equal(leido.message, "El identificador de la cola no es válido.");
});

test("una etiqueta que no reconocemos se quita igual", () => {
  /**
   * Un código de otra versión no puede acabar en pantalla como `[sincro:algo]`. El texto que lo
   * acompaña sigue siendo cierto, así que se enseña ése.
   */
  const leido = readErrorCode("[sincro:de_otra_version] El texto que sí se entiende.");
  assert.equal(leido.code, null);
  assert.equal(leido.message, "El texto que sí se entiende.");
});

test("sobrevive al envoltorio que le pone Electron", () => {
  // Es la forma exacta en que el renderer recibe un rechazo de `ipcMain.handle`.
  const delPuente = new Error(
    `Error invoking remote method 'job:start-local': Error: ${sincroError("job_already_running", "Ya hay un trabajo en curso.").message}`
  );
  assert.equal(localizedErrorMessage(delPuente, "de"), ERROR_UI_COPY.de.job_already_running);
});

test("cada código está traducido en los nueve idiomas", () => {
  for (const idioma of IDIOMAS) {
    for (const codigo of DESKTOP_ERROR_CODES) {
      const texto = ERROR_UI_COPY[idioma][codigo];
      assert.equal(typeof texto, "string", `${idioma}.${codigo}`);
      // Sólo que no esté vacío. Un mínimo de caracteres mide el alfabeto, no el contenido: en chino
      // «没有可搬移的字幕。» dice lo mismo que una frase española de cuarenta letras, y un umbral
      // pensado en latín obliga a inflar el texto para pasar en verde.
      assert.notEqual(texto.trim(), "", `${idioma}.${codigo} está vacío`);
    }
  }
});

test("ningún idioma repite el texto del inglés sin ser inglés", () => {
  // Un código añadido y copiado del inglés en los ocho bloques es el defecto que esta prueba busca.
  for (const idioma of IDIOMAS) {
    if (idioma === "en") continue;
    for (const codigo of DESKTOP_ERROR_CODES) {
      assert.notEqual(
        ERROR_UI_COPY[idioma][codigo],
        ERROR_UI_COPY.en[codigo],
        `${idioma}.${codigo} está en inglés`
      );
    }
  }
});

test("un error sin código se enseña con su propio texto, no vacío", () => {
  /**
   * Es la garantía que sostiene todo lo demás: los doscientos mensajes de validación que no llevan
   * código tienen que seguir viéndose como antes. El peor caso de esta función es no haber hecho
   * nada, nunca una pantalla en blanco.
   */
  const suelto = new Error("Error invoking remote method 'qc:export': RangeError: El nombre del perfil no admite barras.");
  assert.equal(localizedErrorMessage(suelto, "ja"), "El nombre del perfil no admite barras.");
});

test("los códigos del worker son los mismos nombres que ya usaba la política de memoria", () => {
  // Dos vocabularios para la misma cosa terminan divergiendo; se reutilizan los del worker (D-027).
  for (const codigo of ["gpu_memory_exhausted", "alignment_memory_exhausted", "host_memory_exhausted"]) {
    assert.equal(errorCodeFromWorker(codigo), codigo as DesktopErrorCode);
  }
  assert.equal(errorCodeFromWorker("un_codigo_que_no_existe"), null);
  assert.equal(errorCodeFromWorker(null), null);
  assert.equal(errorCodeFromWorker(undefined), null);
});

test("no se cree cualquier cosa que llegue como código", () => {
  for (const valor of [null, undefined, 7, {}, [], "", "ENGINE_MISSING"]) {
    assert.equal(isDesktopErrorCode(valor), false, String(valor));
  }
  assert.equal(isDesktopErrorCode("engine_missing"), true);
});

test("todo código declarado se lanza desde algún sitio", async () => {
  /**
   * Un código que nadie lanza es una traducción que nadie va a leer, y con el tiempo se convierte en
   * la excusa para no borrar nada. Se comprueba leyendo las fuentes del proceso principal.
   */
  const raiz = join(process.cwd(), "apps", "desktop", "src");
  const fuentes = await Promise.all(
    (await readdir(raiz))
      .filter((archivo) => archivo.endsWith(".ts") && archivo !== "errors.ts")
      .map((archivo) => readFile(join(raiz, archivo), "utf8"))
  );
  const todo = fuentes.join("\n");
  for (const codigo of DESKTOP_ERROR_CODES) {
    // Con espacio libre tras el paréntesis: un `sincroError(` partido en dos líneas también lanza.
    // Buscar el texto literal en una sola línea fallaba en falso por formato (D-099).
    const lanzado = new RegExp(`sincroError\\(\\s*"${codigo}"`, "u").test(todo);
    // Los del worker no se escriben a mano: llegan por `errorCodeFromWorker`.
    const delWorker = ["gpu_memory_exhausted", "alignment_memory_exhausted", "host_memory_exhausted", "translation_oom", "quantization_unavailable"];
    assert.ok(lanzado || delWorker.includes(codigo), `${codigo} no lo lanza nadie`);
  }
});
