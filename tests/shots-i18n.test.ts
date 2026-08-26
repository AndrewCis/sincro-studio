import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import { UI_LANGUAGE_OPTIONS, type UiLanguage } from "../apps/ui/src/i18n.js";
import { isAcceptedEnglishIdentity } from "../apps/ui/src/i18n-accepted-identities.js";
import { counted, type CountedText } from "../apps/ui/src/plural.js";
import { SHOTS_UI_COPY, type ShotsUiCopy } from "../apps/ui/src/shots-i18n.js";

/**
 * Que los textos de la detección de planos existan de verdad en los nueve idiomas.
 *
 * Dos defectos distintos viven aquí, y por eso hay dos criterios. El primero es la **clave que
 * falta**: un idioma al que se le olvidó una entrada no se ve por identidad de valor, se ve en
 * pantalla como un hueco. El segundo es la **clave que está pero en inglés**: 348 textos se veían
 * así durante meses porque los bloques heredaban del inglés con `...en` y nadie tenía forma de
 * enterarse. Este archivo no hereda, y esta prueba lo comprueba comparando valor por valor.
 *
 * **No se mide la longitud mínima de las cadenas.** Se retiró una prueba que lo hacía: en chino
 * «磁吸容差» dice lo mismo que «Tolerancia del imán» con una cuarta parte de los caracteres, así que
 * ese umbral mide el alfabeto y obliga a inflar el texto para pasar en verde.
 */

const ARCHIVO = "shots-i18n.ts";
const IDIOMAS = UI_LANGUAGE_OPTIONS.map((opcion) => opcion.value);

/**
 * Las claves que fija el contrato de P1-15.
 *
 * Están escritas a mano en vez de derivarse del propio objeto porque **otro archivo las importa por
 * su nombre**: renombrar una aquí y en el estudio a la vez compilaría, y esta lista es lo que
 * convierte ese cambio silencioso en un fallo.
 */
const CLAVES: ReadonlyArray<keyof ShotsUiCopy> = [
  "detectShots",
  "detecting",
  "cancelDetection",
  "shotsFound",
  "noShots",
  "snapToShots",
  "snapTolerance",
  "toleranceFrames",
  "toleranceHelp",
  "assumedFrameRate",
  "fromCache",
  "audioOnly",
  "detectionCost"
];

/** Los textos que acompañan a un número, que son los que pueden dar «1 cambios de plano». */
const CONTADAS = ["shotsFound", "toleranceFrames"] as const;

function esContado(valor: unknown): valor is CountedText {
  return Boolean(valor) && typeof valor === "object" && !Array.isArray(valor)
    && typeof (valor as CountedText).one === "string"
    && typeof (valor as CountedText).other === "string";
}

/** Las hojas de texto de un bloque: `shotsFound.one` cuenta como una. */
function hojas(valor: unknown, prefijo = ""): Array<[string, string]> {
  if (typeof valor === "string") return [[prefijo, valor]];
  if (!valor || typeof valor !== "object" || Array.isArray(valor)) return [];
  return Object.entries(valor as Record<string, unknown>)
    .flatMap(([clave, hijo]) => hojas(hijo, prefijo ? `${prefijo}.${clave}` : clave));
}

test("el archivo declara exactamente las claves del contrato, ni una menos ni una de más", () => {
  const declaradas = Object.keys(SHOTS_UI_COPY.en).sort();
  assert.deepEqual(declaradas, [...CLAVES].sort());
});

test("los nueve idiomas declaran todas las claves y ninguna se queda vacía", () => {
  const esperadas = hojas(SHOTS_UI_COPY.en).map(([clave]) => clave);
  assert.ok(esperadas.length > CLAVES.length, "las claves contadas aportan dos hojas cada una");
  for (const idioma of IDIOMAS) {
    const propias = new Map(hojas(SHOTS_UI_COPY[idioma]));
    for (const clave of esperadas) {
      const valor = propias.get(clave);
      assert.ok(valor !== undefined, `${idioma} no tiene ${clave}`);
      assert.notEqual(valor.trim(), "", `${idioma}.${clave} está vacío`);
    }
  }
});

test("ningún idioma se queda con el texto en inglés", () => {
  /**
   * Copiar el bloque inglés y traducir «lo importante» es exactamente cómo se llegó a los 348
   * textos sin traducir. Si algún día una coincidencia fuera legítima —«Zoom», «WebVTT»—, el sitio
   * donde se declara con su motivo es `i18n-accepted-identities.ts`, no un comentario aquí.
   */
  const ingles = new Map(hojas(SHOTS_UI_COPY.en));
  const pendientes: string[] = [];
  for (const idioma of IDIOMAS) {
    if (idioma === "en") continue;
    for (const [clave, valor] of hojas(SHOTS_UI_COPY[idioma])) {
      if (ingles.get(clave) !== valor) continue;
      if (isAcceptedEnglishIdentity(ARCHIVO, clave, idioma)) continue;
      pendientes.push(`${clave} · ${idioma}`);
    }
  }
  assert.deepEqual(pendientes, [], `sin traducir:\n${pendientes.join("\n")}`);
});

test("todo texto que acompaña a un número tiene sus dos formas en los nueve idiomas", () => {
  const contadasDelIngles = Object.entries(SHOTS_UI_COPY.en)
    .filter(([, valor]) => esContado(valor))
    .map(([clave]) => clave)
    .sort();
  // Si mañana entra otra clave contada y no se añade aquí, sus formas dejarían de comprobarse.
  assert.deepEqual(contadasDelIngles, [...CONTADAS].sort());
  for (const idioma of IDIOMAS) {
    for (const clave of CONTADAS) {
      assert.ok(esContado(SHOTS_UI_COPY[idioma][clave]), `${idioma}.${clave} no es un texto contado`);
    }
  }
});

test("el francés y el portugués usan el singular con cero", () => {
  /**
   * «0 changement de plan», «0 mudança de plano». Es la razón de no escribir `count === 1`: ese
   * ternario acierta en inglés y se equivoca en dos de los nueve idiomas, y no se ve porque el aviso
   * de «no se encontró ninguno» tapa justo el caso cero.
   */
  for (const idioma of ["fr", "pt"] as UiLanguage[]) {
    for (const clave of CONTADAS) {
      const texto = SHOTS_UI_COPY[idioma][clave];
      assert.equal(counted(idioma, 0, texto), texto.one, `${idioma}.${clave} con cero`);
      assert.equal(counted(idioma, 1, texto), texto.one, `${idioma}.${clave} con uno`);
      assert.equal(counted(idioma, 2, texto), texto.other, `${idioma}.${clave} con dos`);
    }
  }
  // Y que la distinción sea real en estos dos, porque si `one` y `other` coincidieran la prueba de
  // arriba pasaría sin comprobar nada.
  assert.notEqual(SHOTS_UI_COPY.fr.shotsFound.one, SHOTS_UI_COPY.fr.shotsFound.other);
  assert.notEqual(SHOTS_UI_COPY.pt.shotsFound.one, SHOTS_UI_COPY.pt.shotsFound.other);
});

test("el español usa el plural con cero y el singular sólo con uno", () => {
  for (const clave of CONTADAS) {
    const texto = SHOTS_UI_COPY.es[clave];
    assert.equal(counted("es", 0, texto), texto.other, `es.${clave} con cero`);
    assert.equal(counted("es", 1, texto), texto.one, `es.${clave} con uno`);
    assert.equal(counted("es", 2, texto), texto.other, `es.${clave} con dos`);
  }
});

test("ningún texto contado se interpola dentro de una plantilla", async () => {
  /**
   * El tipo cierra el JSX —un `CountedText` donde va un nodo no compila— pero **no cierra las
   * plantillas**: `${copy.shotsFound}` compila y escribe «[object Object]» en pantalla. `plural.test.ts`
   * ya hace esta comprobación, pero sólo sobre las copias que tiene en su lista, y esa lista no es
   * mía. La misma red se tiende aquí para las dos claves contadas de este archivo.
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

test("el japonés da la misma forma con cero, con uno y con dos", () => {
  // Japonés, coreano y chino no distinguen: sus dos formas están escritas iguales a propósito.
  for (const idioma of ["ja", "ko", "zh"] as UiLanguage[]) {
    for (const clave of CONTADAS) {
      const texto = SHOTS_UI_COPY[idioma][clave];
      assert.equal(texto.one, texto.other, `${idioma}.${clave} inventa una distinción que el idioma no hace`);
      for (const cantidad of [0, 1, 2]) {
        assert.equal(counted(idioma, cantidad, texto), texto.other, `${idioma}.${clave} con ${cantidad}`);
      }
    }
  }
});
