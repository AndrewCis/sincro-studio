import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import { UI_COPY, UI_LANGUAGE_OPTIONS, type UiLanguage } from "../apps/ui/src/i18n.js";
import { JOB_LOG_UI_COPY } from "../apps/ui/src/job-log-i18n.js";
import { counted, type CountedText } from "../apps/ui/src/plural.js";
import { QUEUE_UI_COPY } from "../apps/ui/src/queue-i18n.js";
import { STUDIO_UI_COPY } from "../apps/ui/src/studio-i18n.js";

/**
 * «1 subtítulos», «1 ediciones manuales», «1 puntos para revisar». El mismo defecto tres veces, así
 * que lo que se prueba aquí no es sólo que la función elija bien: es que **no quede ningún texto
 * contado suelto**, ni sin sus dos formas ni interpolado como objeto.
 */

const IDIOMAS = UI_LANGUAGE_OPTIONS.map((opcion) => opcion.value);

const COPIAS: Array<[string, Record<UiLanguage, Record<string, unknown>>]> = [
  ["UI_COPY", UI_COPY as unknown as Record<UiLanguage, Record<string, unknown>>],
  ["STUDIO_UI_COPY", STUDIO_UI_COPY as unknown as Record<UiLanguage, Record<string, unknown>>],
  ["JOB_LOG_UI_COPY", JOB_LOG_UI_COPY as unknown as Record<UiLanguage, Record<string, unknown>>],
  ["QUEUE_UI_COPY", QUEUE_UI_COPY as unknown as Record<UiLanguage, Record<string, unknown>>]
];

function esContado(valor: unknown): valor is CountedText {
  return Boolean(valor) && typeof valor === "object" && !Array.isArray(valor)
    && typeof (valor as CountedText).one === "string"
    && typeof (valor as CountedText).other === "string";
}

test("cada idioma elige la forma que le corresponde, no la que diría el inglés", () => {
  const texto: CountedText = { one: "singular", other: "plural" };
  for (const idioma of ["en", "es", "de", "it"] as UiLanguage[]) {
    assert.equal(counted(idioma, 1, texto), "singular", idioma);
    assert.equal(counted(idioma, 0, texto), "plural", `${idioma} con cero`);
    assert.equal(counted(idioma, 2, texto), "plural", `${idioma} con dos`);
  }
});

test("el francés y el portugués usan el singular con cero", () => {
  /**
   * «0 sous-titre», «0 legenda». Es la razón de no escribir `count === 1`: ese ternario —que estaba
   * en la cabecera de la cola— se equivoca justo aquí, y no se ve porque la tarjeta no aparece con
   * la cola vacía.
   */
  const texto: CountedText = { one: "singular", other: "plural" };
  for (const idioma of ["fr", "pt"] as UiLanguage[]) {
    assert.equal(counted(idioma, 0, texto), "singular", idioma);
    assert.equal(counted(idioma, 1, texto), "singular", idioma);
    assert.equal(counted(idioma, 2, texto), "plural", idioma);
  }
});

test("los idiomas sin plural dan siempre la misma forma", () => {
  const texto: CountedText = { one: "uno", other: "otros" };
  for (const idioma of ["ja", "ko", "zh"] as UiLanguage[]) {
    for (const cantidad of [0, 1, 2, 11, 100]) {
      assert.equal(counted(idioma, cantidad, texto), "otros", `${idioma} con ${cantidad}`);
    }
  }
});

test("un número enorme o con decimales sigue dando una forma válida", () => {
  const texto: CountedText = { one: "uno", other: "otros" };
  for (const cantidad of [1.5, 999_999, 0]) {
    assert.equal(typeof counted("es", cantidad, texto), "string");
  }
});

test("todo texto contado tiene sus dos formas en los nueve idiomas", () => {
  for (const [nombre, copia] of COPIAS) {
    // Las claves contadas se descubren del inglés, que es el que las declara todas.
    const contadas = Object.entries(copia.en)
      .filter(([, valor]) => esContado(valor))
      .map(([clave]) => clave);
    assert.ok(contadas.length > 0, `${nombre} no declara ningún texto contado`);
    for (const idioma of IDIOMAS) {
      for (const clave of contadas) {
        const valor = copia[idioma][clave];
        assert.ok(esContado(valor), `${nombre}.${idioma}.${clave} no es un texto contado`);
        assert.notEqual(valor.one.trim(), "", `${nombre}.${idioma}.${clave} sin singular`);
        assert.notEqual(valor.other.trim(), "", `${nombre}.${idioma}.${clave} sin plural`);
      }
    }
  }
});

/**
 * **No hay prueba de que las dos formas sean distintas, y es a propósito.**
 *
 * La escribí, y falló señalando `charactersInCue` en alemán: *Zeichen* se escribe igual en singular
 * y en plural. Lo mismo pasa con *file* en italiano. Repetir la forma no es sinónimo de haber
 * copiado y pegado: en muchos casos es la traducción correcta, y una prueba que lo prohíba obliga a
 * escribir mal para pasar en verde. Distinguir «invariable» de «descuido» necesita un diccionario,
 * no una aserción.
 */

test("ningún texto contado se interpola dentro de una plantilla", async () => {
  /**
   * El tipo cierra el JSX —poner un `CountedText` donde va un nodo no compila— pero **no cierra las
   * plantillas**: `${copy.issues}` compila y escribe «[object Object]» en pantalla. Este es el único
   * hueco del compilador, así que lo tapa una prueba.
   */
  const raiz = join(process.cwd(), "apps", "ui", "src");
  const contadas = new Set<string>();
  for (const [, copia] of COPIAS) {
    for (const [clave, valor] of Object.entries(copia.en)) {
      if (esContado(valor)) contadas.add(clave);
    }
  }
  const claves = [...contadas].join("|");
  const patron = new RegExp(String.raw`\$\{\s*\w*[Cc]opy\.(${claves})\s*\}`, "u");

  for (const archivo of await readdir(raiz)) {
    if (!archivo.endsWith(".ts") && !archivo.endsWith(".tsx")) continue;
    const fuente = await readFile(join(raiz, archivo), "utf8");
    const encontrado = fuente.match(patron);
    assert.equal(encontrado, null, `${archivo} interpola ${encontrado?.[0]} y escribiría [object Object]`);
  }
});
