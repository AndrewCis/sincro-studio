import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import { UI_LANGUAGE_OPTIONS, type UiLanguage } from "../apps/ui/src/i18n.js";
import { isAcceptedEnglishIdentity } from "../apps/ui/src/i18n-accepted-identities.js";
import { counted, type CountedText } from "../apps/ui/src/plural.js";
import {
  TRANSLATION_TARGETS_UI_COPY,
  type TranslationTargetsUiCopy
} from "../apps/ui/src/translation-targets-i18n.js";

/**
 * Que los textos de la lista de idiomas existan de verdad en los nueve idiomas (P1-05).
 *
 * Tres defectos distintos viven aquí y por eso hay tres criterios:
 *
 * 1. **La clave que falta.** Un idioma al que se le olvidó una entrada no se ve por identidad de
 *    valor: se ve en pantalla como un hueco.
 * 2. **La clave que está pero en inglés.** 348 textos se veían así durante meses porque los bloques
 *    heredaban del inglés con `...en` y nadie tenía forma de enterarse. Este archivo no hereda, y
 *    aquí se compara valor por valor.
 * 3. **El hueco que se perdió al traducir.** `removeLanguage` sin `{language}` compila, pasa las dos
 *    pruebas de arriba y deja ocho botones llamados «Quitar de la lista» para un lector de pantalla.
 *    Es el defecto más difícil de ver a ojo y el más fácil de comprobar aquí.
 *
 * **No se mide la longitud mínima de las cadenas.** Se retiró una prueba que lo hacía: en chino
 * «字幕翻译为» dice lo mismo que «Traducir subtítulos a» con una cuarta parte de los caracteres, así
 * que ese umbral mide el alfabeto y obliga a inflar el texto para pasar en verde.
 */

const ARCHIVO = "translation-targets-i18n.ts";
const IDIOMAS = UI_LANGUAGE_OPTIONS.map((opcion) => opcion.value);

/**
 * Las claves que fija el contrato de P1-05.
 *
 * Están escritas a mano en vez de derivarse del propio objeto porque **otro archivo las importa por
 * su nombre**: renombrar una aquí y en la pantalla a la vez compilaría, y esta lista es lo que
 * convierte ese cambio silencioso en un fallo.
 */
const CLAVES: ReadonlyArray<keyof TranslationTargetsUiCopy> = [
  "translateTo",
  "addLanguage",
  "removeLanguage",
  "selectedCount",
  "limitReached",
  "limitWhy",
  "orderMatters",
  "noTranslation",
  "translatingLanguage",
  "languageDone",
  "languageFailed",
  "partialResult"
];

/**
 * Los textos que acompañan a un número, que son los que pueden dar «1 idiomas».
 *
 * `limitWhy` está en la lista aunque su forma singular no se vea nunca con el tope en ocho: lleva el
 * tope dentro para no dejar «ocho» escrito a mano en nueve idiomas, y en cuanto una frase lleva un
 * número es el tipo el que impide pegarla a la forma equivocada.
 */
const CONTADAS = ["selectedCount", "limitReached", "limitWhy", "partialResult"] as const;

function esContado(valor: unknown): valor is CountedText {
  return Boolean(valor) && typeof valor === "object" && !Array.isArray(valor)
    && typeof (valor as CountedText).one === "string"
    && typeof (valor as CountedText).other === "string";
}

/** Las hojas de texto de un bloque: `selectedCount.one` cuenta como una. */
function hojas(valor: unknown, prefijo = ""): Array<[string, string]> {
  if (typeof valor === "string") return [[prefijo, valor]];
  if (!valor || typeof valor !== "object" || Array.isArray(valor)) return [];
  return Object.entries(valor as Record<string, unknown>)
    .flatMap(([clave, hijo]) => hojas(hijo, prefijo ? `${prefijo}.${clave}` : clave));
}

/** Los huecos de una cadena, ordenados, para poder comparar conjuntos entre idiomas. */
function huecos(texto: string): string[] {
  return [...texto.matchAll(/\{[a-z]+\}/gu)].map((encontrado) => encontrado[0]).sort();
}

test("el archivo declara exactamente las claves del contrato, ni una menos ni una de más", () => {
  const declaradas = Object.keys(TRANSLATION_TARGETS_UI_COPY.en).sort();
  assert.deepEqual(declaradas, [...CLAVES].sort());
});

test("los nueve idiomas declaran todas las claves y ninguna se queda vacía", () => {
  const esperadas = hojas(TRANSLATION_TARGETS_UI_COPY.en).map(([clave]) => clave);
  assert.ok(esperadas.length > CLAVES.length, "las claves contadas aportan dos hojas cada una");
  for (const idioma of IDIOMAS) {
    const propias = new Map(hojas(TRANSLATION_TARGETS_UI_COPY[idioma]));
    for (const clave of esperadas) {
      const valor = propias.get(clave);
      assert.ok(valor !== undefined, `${idioma} no tiene ${clave}`);
      assert.notEqual(valor.trim(), "", `${idioma}.${clave} está vacío`);
    }
  }
});

test("ningún idioma se queda con el texto en inglés", () => {
  /**
   * Copiar el bloque inglés y traducir «lo importante» es exactamente cómo se llegó a los 348 textos
   * sin traducir. Si algún día una coincidencia fuera legítima, el sitio donde se declara con su
   * motivo es `i18n-accepted-identities.ts`, no un comentario aquí.
   */
  const ingles = new Map(hojas(TRANSLATION_TARGETS_UI_COPY.en));
  const pendientes: string[] = [];
  for (const idioma of IDIOMAS) {
    if (idioma === "en") continue;
    for (const [clave, valor] of hojas(TRANSLATION_TARGETS_UI_COPY[idioma])) {
      if (ingles.get(clave) !== valor) continue;
      if (isAcceptedEnglishIdentity(ARCHIVO, clave, idioma)) continue;
      pendientes.push(`${clave} · ${idioma}`);
    }
  }
  assert.deepEqual(pendientes, [], `sin traducir:\n${pendientes.join("\n")}`);
});

test("ninguna traducción pierde el hueco del idioma ni el del número", () => {
  /**
   * `removeLanguage` sin `{language}` deja ocho botones con el mismo nombre accesible, y
   * `selectedCount` sin `{count}` deja la cuenta sin número. Las dos cosas compilan y ninguna de las
   * pruebas de arriba las ve: el texto está, está traducido y está mal.
   */
  const ingles = new Map(hojas(TRANSLATION_TARGETS_UI_COPY.en));
  for (const idioma of IDIOMAS) {
    for (const [clave, valor] of hojas(TRANSLATION_TARGETS_UI_COPY[idioma])) {
      const original = ingles.get(clave);
      assert.ok(original !== undefined, `${idioma} tiene ${clave}, que el inglés no declara`);
      assert.deepEqual(huecos(valor), huecos(original), `${idioma}.${clave} no lleva los mismos huecos`);
    }
  }
  // Y que los huecos que se están comprobando existan de verdad, porque comparar dos listas vacías
  // pasa siempre y no comprueba nada.
  assert.deepEqual(huecos(TRANSLATION_TARGETS_UI_COPY.en.removeLanguage), ["{language}"]);
  assert.deepEqual(huecos(TRANSLATION_TARGETS_UI_COPY.en.selectedCount.other), ["{count}"]);
});

test("todo texto que acompaña a un número tiene sus dos formas en los nueve idiomas", () => {
  const contadasDelIngles = Object.entries(TRANSLATION_TARGETS_UI_COPY.en)
    .filter(([, valor]) => esContado(valor))
    .map(([clave]) => clave)
    .sort();
  // Si mañana entra otra clave contada y no se añade aquí, sus formas dejarían de comprobarse.
  assert.deepEqual(contadasDelIngles, [...CONTADAS].sort());
  for (const idioma of IDIOMAS) {
    for (const clave of CONTADAS) {
      assert.ok(
        esContado(TRANSLATION_TARGETS_UI_COPY[idioma][clave]),
        `${idioma}.${clave} no es un texto contado`
      );
    }
  }
});

test("el francés y el portugués usan el singular con cero", () => {
  /**
   * «0 langue», «0 idioma». Es la razón de no escribir `count === 1`: ese ternario acierta en inglés
   * y se equivoca en dos de los nueve idiomas, y no se ve porque la lista vacía enseña
   * `noTranslation` y tapa justo el caso cero.
   */
  for (const idioma of ["fr", "pt"] as UiLanguage[]) {
    for (const clave of CONTADAS) {
      const texto = TRANSLATION_TARGETS_UI_COPY[idioma][clave];
      assert.equal(counted(idioma, 0, texto), texto.one, `${idioma}.${clave} con cero`);
      assert.equal(counted(idioma, 1, texto), texto.one, `${idioma}.${clave} con uno`);
      assert.equal(counted(idioma, 2, texto), texto.other, `${idioma}.${clave} con dos`);
    }
  }
  // Y que la distinción sea real en estos dos, porque si `one` y `other` coincidieran la comprobación
  // de arriba pasaría sin comprobar nada.
  assert.notEqual(
    TRANSLATION_TARGETS_UI_COPY.fr.selectedCount.one,
    TRANSLATION_TARGETS_UI_COPY.fr.selectedCount.other
  );
  assert.notEqual(
    TRANSLATION_TARGETS_UI_COPY.pt.selectedCount.one,
    TRANSLATION_TARGETS_UI_COPY.pt.selectedCount.other
  );
});

test("el español usa el plural con cero y el singular sólo con uno", () => {
  for (const clave of CONTADAS) {
    const texto = TRANSLATION_TARGETS_UI_COPY.es[clave];
    assert.equal(counted("es", 0, texto), texto.other, `es.${clave} con cero`);
    assert.equal(counted("es", 1, texto), texto.one, `es.${clave} con uno`);
    assert.equal(counted("es", 2, texto), texto.other, `es.${clave} con dos`);
  }
  assert.notEqual(
    TRANSLATION_TARGETS_UI_COPY.es.selectedCount.one,
    TRANSLATION_TARGETS_UI_COPY.es.selectedCount.other
  );
});

test("el japonés, el coreano y el chino dan la misma forma con cero, con uno y con dos", () => {
  // No distinguen singular de plural: sus dos formas están escritas iguales a propósito, y una
  // distinción inventada se leería como un error de idioma.
  for (const idioma of ["ja", "ko", "zh"] as UiLanguage[]) {
    for (const clave of CONTADAS) {
      const texto = TRANSLATION_TARGETS_UI_COPY[idioma][clave];
      assert.equal(texto.one, texto.other, `${idioma}.${clave} inventa una distinción que el idioma no hace`);
      for (const cantidad of [0, 1, 2]) {
        assert.equal(counted(idioma, cantidad, texto), texto.other, `${idioma}.${clave} con ${cantidad}`);
      }
    }
  }
});

test("el aviso de que un idioma falló no es una etiqueta suelta: lleva una segunda oración", () => {
  /**
   * El criterio de aceptación de la tanda visto desde la pantalla es que **fallar un idioma no borra
   * los demás**, y esa mitad —«los otros siguen», «lo que sí salió está aquí»— es la que se pierde
   * cuando alguien acorta el texto para que quepa. Comprobar que *dice eso* necesitaría nueve
   * diccionarios; lo que sí se puede comprobar sin ellos es que la frase no se quedó en una sola
   * oración, que es la forma que toma el recorte.
   *
   * El separador se busca en la familia ancha a propósito. El chino une las dos mitades con «，» y no
   * con punto, y una prueba que exigiera «。» estaría midiendo la puntuación de un idioma con la
   * gramática de otro: exactamente la trampa por la que se retiró la prueba de longitud mínima.
   */
  const separadores = /[.。；;，、:：]/u;
  for (const idioma of IDIOMAS) {
    const copia = TRANSLATION_TARGETS_UI_COPY[idioma];
    for (const [clave, texto] of [
      ["languageFailed", copia.languageFailed],
      ["partialResult.one", copia.partialResult.one],
      ["partialResult.other", copia.partialResult.other]
    ] as const) {
      const sinCierre = texto.replace(/[.。]\s*$/u, "");
      assert.ok(
        separadores.test(sinCierre),
        `${idioma}.${clave} es una sola oración: falta la mitad que dice qué sigue en pie`
      );
    }
  }
});

test("ningún texto contado se interpola dentro de una plantilla", async () => {
  /**
   * El tipo cierra el JSX —un `CountedText` donde va un nodo no compila— pero **no cierra las
   * plantillas**: `${copy.selectedCount}` compila y escribe «[object Object]» en pantalla.
   * `plural.test.ts` ya tiende esta red, pero sólo sobre las copias de su propia lista, y esa lista
   * no es mía: aquí se tiende para las tres claves contadas de este archivo.
   */
  const raiz = join(process.cwd(), "apps", "ui", "src");
  const patron = new RegExp(String.raw`\$\{\s*\w*[Cc]opy\.(${CONTADAS.join("|")})\s*\}`, "u");
  for (const archivo of await readdir(raiz)) {
    if (!archivo.endsWith(".ts") && !archivo.endsWith(".tsx")) continue;
    const fuente = await readFile(join(raiz, archivo), "utf8");
    const encontrado = fuente.match(patron);
    assert.equal(encontrado, null, `${archivo} interpola ${encontrado?.[0]} y escribiría [object Object]`);
  }
});
