import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import { EDITORIAL_UI_COPY, type EditorialUiCopy } from "../apps/ui/src/editorial-i18n.js";
import { UI_LANGUAGE_OPTIONS, type UiLanguage } from "../apps/ui/src/i18n.js";
import { isAcceptedEnglishIdentity } from "../apps/ui/src/i18n-accepted-identities.js";
import { counted, type CountedText } from "../apps/ui/src/plural.js";

/**
 * Que los textos del QA editorial existan de verdad en los nueve idiomas y **suenen a observación**.
 *
 * Las dos mitades importan lo mismo. La primera es la de siempre: una clave que falta se ve como un
 * hueco en pantalla, y una clave que está pero en inglés no se ve en absoluto —348 textos vivieron
 * así durante meses porque los bloques heredaban del inglés con `...en`—, así que se compara valor
 * por valor.
 *
 * La segunda es propia de P1-03. La aceptación de la tanda es «cero falsos errores presentados como
 * definitivos; distinguir consejo de fallo», y eso se pierde en la primera cadena que alguien añada
 * con prisa escribiendo «error de sincronización» donde tocaba «estas palabras caen fuera del habla
 * detectada». Una pista no tiene severidad —el tipo se encarga— pero sí tiene palabras, y las
 * palabras sí se pueden estropear. De ahí la prueba del vocabulario, y de ahí la que exige que
 * «medido y limpio» y «no se pudo medir» nunca se digan igual: el falso parte de buena salud miente
 * exactamente igual que el falso error.
 *
 * **No se mide la longitud mínima de las cadenas.** Se retiró una prueba que lo hacía: en chino
 * «未测量» dice lo mismo que «No se midió» con la mitad de los caracteres, así que ese umbral mide el
 * alfabeto y obliga a inflar el texto para pasar en verde.
 */

const ARCHIVO = "editorial-i18n.ts";
const IDIOMAS = UI_LANGUAGE_OPTIONS.map((opcion) => opcion.value);

/**
 * Las claves que fija el contrato de P1-03.
 *
 * Están escritas a mano en vez de derivarse del propio objeto porque **el estudio las importa por su
 * nombre**: renombrar una aquí y allá a la vez compilaría, y esta lista es lo que convierte ese
 * cambio silencioso en un fallo.
 */
const CLAVES: ReadonlyArray<keyof EditorialUiCopy> = [
  "hintsHeading",
  "lowConfidence",
  "lowConfidenceWhat",
  "overSilence",
  "overSilenceWhat",
  "notMeasured",
  "notMeasuredWhy",
  "laneClean",
  "lanePartial",
  "skippedCues",
  "unplacedWords",
  "hintedWords",
  "markReviewed",
  "unmarkReviewed",
  "reviewedCount",
  "filterAll",
  "filterUnreviewed",
  "filterIssues",
  "filterHints",
  "nextMatch",
  "previousMatch",
  "noMatches",
  "reviewLost"
];

/** Los textos que acompañan a un número, que son los que pueden dar «1 palabras». */
const CONTADAS = ["hintedWords", "reviewedCount", "skippedCues"] as const;

/**
 * El carril de las pistas: todo lo que el usuario lee **sobre una sospecha**.
 *
 * `filterIssues` no está y no es un olvido: ese filtro nombra los `QcIssue`, que son hechos, y por
 * eso usa a propósito el vocabulario del reporte de QC —«Incidencias», «Befunde», «有问题»—. Meterlo
 * aquí obligaría a suavizar el carril que sí puede permitirse un veredicto.
 */
const CARRIL_DE_PISTAS: ReadonlyArray<keyof EditorialUiCopy> = [
  "hintsHeading",
  "lowConfidence",
  "lowConfidenceWhat",
  "overSilence",
  "overSilenceWhat",
  "notMeasured",
  "notMeasuredWhy",
  "laneClean",
  "hintedWords",
  "filterHints"
];

/**
 * El vocabulario del fallo en cada idioma, que en el carril de las pistas no puede aparecer.
 *
 * No es una lista de palabras feas: es la frontera entre «esto está roto» y «mira esto». Quien lea
 * una pista tiene que pensar «voy a mirarlo», no «esto está mal», y basta una de estas palabras para
 * que piense lo segundo.
 */
const PALABRAS_DE_FALLO: Record<UiLanguage, readonly string[]> = {
  en: ["error", "wrong", "incorrect", "fail", "failed", "failure", "invalid", "bad", "broken"],
  es: ["error", "errores", "fallo", "falla", "fallido", "incorrecto", "incorrecta", "mal", "mala", "equivocado", "roto"],
  de: ["Fehler", "fehlerhaft", "falsch", "ungültig", "kaputt"],
  fr: ["erreur", "erreurs", "incorrect", "incorrecte", "faux", "mauvais", "échec", "cassé"],
  it: ["errore", "errori", "sbagliato", "sbagliata", "errato", "errata", "guasto"],
  pt: ["erro", "erros", "errado", "errada", "incorreto", "incorrecto", "falha", "falhou"],
  ja: ["エラー", "誤り", "間違", "不正", "失敗", "不具合"],
  ko: ["오류", "잘못", "틀림", "틀린", "실패", "고장"],
  zh: ["错误", "有误", "错", "失败", "不正确", "故障"]
};

/**
 * Los idiomas que no separan las palabras con nada: ahí `\b` y `\P{L}` no existen como frontera, así
 * que sus términos se buscan como subcadena. En los idiomas con espacios sí se exige la frontera,
 * porque si no «mal» saltaría dentro de «normal» y la prueba se volvería ruido.
 *
 * Los rangos son kana, ideogramas CJK y hangul, y ni uno más. Aquí había también el bloque de
 * ideogramas de compatibilidad, y se quitó al medirlo: sus caracteres cambian de identidad en cuanto
 * algo normaliza el archivo —U+F900 se convierte en U+8C48—, así que el rango habría dejado de
 * cubrir lo que dice cubrir sin que nadie lo viera. Ninguno de los términos de arriba vive ahí.
 */
const SIN_ESPACIOS = /[぀-ヿ㐀-䶿一-鿿가-힯]/u;

function contieneTermino(texto: string, termino: string): boolean {
  if (SIN_ESPACIOS.test(termino)) return texto.includes(termino);
  return new RegExp(String.raw`(^|\P{L})${termino}(\P{L}|$)`, "iu").test(texto);
}

function esContado(valor: unknown): valor is CountedText {
  return Boolean(valor) && typeof valor === "object" && !Array.isArray(valor)
    && typeof (valor as CountedText).one === "string"
    && typeof (valor as CountedText).other === "string";
}

/** Las hojas de texto de un bloque: `hintedWords.one` cuenta como una. */
function hojas(valor: unknown, prefijo = ""): Array<[string, string]> {
  if (typeof valor === "string") return [[prefijo, valor]];
  if (!valor || typeof valor !== "object" || Array.isArray(valor)) return [];
  return Object.entries(valor as Record<string, unknown>)
    .flatMap(([clave, hijo]) => hojas(hijo, prefijo ? `${prefijo}.${clave}` : clave));
}

test("el archivo declara exactamente las claves del contrato, ni una menos ni una de más", () => {
  const declaradas = Object.keys(EDITORIAL_UI_COPY.en).sort();
  assert.deepEqual(declaradas, [...CLAVES].sort());
});

test("los nueve idiomas declaran todas las claves y ninguna se queda vacía", () => {
  const esperadas = hojas(EDITORIAL_UI_COPY.en).map(([clave]) => clave);
  assert.ok(esperadas.length > CLAVES.length, "las claves contadas aportan dos hojas cada una");
  for (const idioma of IDIOMAS) {
    const propias = new Map(hojas(EDITORIAL_UI_COPY[idioma]));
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
  const ingles = new Map(hojas(EDITORIAL_UI_COPY.en));
  const pendientes: string[] = [];
  for (const idioma of IDIOMAS) {
    if (idioma === "en") continue;
    for (const [clave, valor] of hojas(EDITORIAL_UI_COPY[idioma])) {
      if (ingles.get(clave) !== valor) continue;
      if (isAcceptedEnglishIdentity(ARCHIVO, clave, idioma)) continue;
      pendientes.push(`${clave} · ${idioma}`);
    }
  }
  assert.deepEqual(pendientes, [], `sin traducir:\n${pendientes.join("\n")}`);
});

test("ninguna pista habla el idioma del fallo", () => {
  /**
   * La aceptación de P1-03 se juega aquí. «Estas palabras caen fuera del habla detectada» invita a
   * escuchar; «error de sincronización» afirma algo que nadie ha comprobado, y encima suele ser el
   * detector el que se equivocó. El tipo ya impide pintar una pista con una severidad porque no la
   * tiene; esto impide escribirle el vocabulario.
   */
  const encontradas: string[] = [];
  for (const idioma of IDIOMAS) {
    const copia = EDITORIAL_UI_COPY[idioma];
    for (const clave of CARRIL_DE_PISTAS) {
      for (const [hoja, texto] of hojas(copia[clave], clave)) {
        for (const termino of PALABRAS_DE_FALLO[idioma]) {
          if (contieneTermino(texto, termino)) encontradas.push(`${idioma}.${hoja} dice «${termino}»`);
        }
      }
    }
  }
  assert.deepEqual(encontradas, [], `el carril de pistas suena a veredicto:\n${encontradas.join("\n")}`);
});

test("la prueba del vocabulario sabe encontrar lo que busca", () => {
  // Una prueba que nunca puede fallar no protege nada: si el detector estuviera roto, la de arriba
  // pasaría en verde con cualquier texto. Estas tres comprobaciones lo mantienen honesto.
  assert.equal(contieneTermino("hubo un error de sincronización", "error"), true);
  assert.equal(contieneTermino("这里有错误", "错误"), true);
  // Y que la frontera de palabra sea real: «mal» no puede saltar dentro de «normal».
  assert.equal(contieneTermino("es lo normal y no lo raro", "mal"), false);
});

test("«medido y limpio» y «no se pudo medir» no se dicen igual en ningún idioma", () => {
  /**
   * Es el punto entero de que haya tres estados y no dos. El motor local no produce confianza y
   * Azure no entrega intervalos de habla —medido sobre los fixtures: 19 palabras sin `confidence` en
   * uno, 19 sin `speechIntervals` en el otro—, así que en cada resultado un carril no se midió. Si
   * ese carril se leyera igual que uno limpio, la interfaz estaría firmando un parte de buena salud
   * que nadie extendió.
   */
  for (const idioma of IDIOMAS) {
    const copia = EDITORIAL_UI_COPY[idioma];
    assert.notEqual(copia.laneClean, copia.notMeasured, `${idioma} confunde limpio con no medido`);
    assert.notEqual(copia.laneClean, copia.notMeasuredWhy, `${idioma} confunde limpio con no medido`);
  }
});

test("la explicación de «no se pudo medir» no promete que la señal vaya a llegar", () => {
  // Prometer la confianza del motor local sería otra afirmación que nadie puede sostener: el worker
  // no la produce y el alineador sólo sabría de colocación en el tiempo, que es otra cosa. Ver el
  // «fuera de alcance» del contrato.
  const PROMESAS: Record<UiLanguage, readonly string[]> = {
    en: ["soon", "shortly"],
    es: ["pronto", "próximamente"],
    de: ["bald", "demnächst"],
    fr: ["bientôt", "prochainement"],
    it: ["presto", "prossimamente"],
    pt: ["brevemente"],
    ja: ["近日", "まもなく"],
    ko: ["곧", "조만간"],
    zh: ["很快", "即将"]
  };
  for (const idioma of IDIOMAS) {
    for (const termino of PROMESAS[idioma]) {
      const texto = EDITORIAL_UI_COPY[idioma].notMeasuredWhy;
      assert.equal(contieneTermino(texto, termino), false, `${idioma}.notMeasuredWhy promete «${termino}»`);
    }
  }
});

test("todo texto que acompaña a un número tiene sus dos formas en los nueve idiomas", () => {
  const contadasDelIngles = Object.entries(EDITORIAL_UI_COPY.en)
    .filter(([, valor]) => esContado(valor))
    .map(([clave]) => clave)
    .sort();
  // Si mañana entra otra clave contada y no se añade aquí, sus formas dejarían de comprobarse.
  assert.deepEqual(contadasDelIngles, [...CONTADAS].sort());
  for (const idioma of IDIOMAS) {
    for (const clave of CONTADAS) {
      assert.ok(esContado(EDITORIAL_UI_COPY[idioma][clave]), `${idioma}.${clave} no es un texto contado`);
    }
  }
});

test("el francés y el portugués usan el singular con cero", () => {
  /**
   * «0 mot», «0 palavra». Es la razón de no escribir `count === 1`: ese ternario acierta en inglés y
   * se equivoca en dos de los nueve idiomas, y no se ve porque el aviso de «ninguno coincide» tapa
   * justo el caso cero.
   */
  for (const idioma of ["fr", "pt"] as UiLanguage[]) {
    for (const clave of CONTADAS) {
      const texto = EDITORIAL_UI_COPY[idioma][clave];
      assert.equal(counted(idioma, 0, texto), texto.one, `${idioma}.${clave} con cero`);
      assert.equal(counted(idioma, 1, texto), texto.one, `${idioma}.${clave} con uno`);
      assert.equal(counted(idioma, 2, texto), texto.other, `${idioma}.${clave} con dos`);
    }
  }
  // Y que la distinción sea real en estos dos, porque si `one` y `other` coincidieran la prueba de
  // arriba pasaría sin comprobar nada.
  assert.notEqual(EDITORIAL_UI_COPY.fr.hintedWords.one, EDITORIAL_UI_COPY.fr.hintedWords.other);
  assert.notEqual(EDITORIAL_UI_COPY.pt.hintedWords.one, EDITORIAL_UI_COPY.pt.hintedWords.other);
});

test("el español usa el plural con cero y el singular sólo con uno", () => {
  for (const clave of CONTADAS) {
    const texto = EDITORIAL_UI_COPY.es[clave];
    assert.equal(counted("es", 0, texto), texto.other, `es.${clave} con cero`);
    assert.equal(counted("es", 1, texto), texto.one, `es.${clave} con uno`);
    assert.equal(counted("es", 2, texto), texto.other, `es.${clave} con dos`);
  }
  assert.notEqual(EDITORIAL_UI_COPY.es.hintedWords.one, EDITORIAL_UI_COPY.es.hintedWords.other);
});

test("el japonés, el coreano y el chino dan la misma forma con cero, con uno y con dos", () => {
  // No distinguen: sus dos formas están escritas iguales a propósito, e inventarles una distinción
  // sería escribir un japonés que ningún japonés escribe.
  for (const idioma of ["ja", "ko", "zh"] as UiLanguage[]) {
    for (const clave of CONTADAS) {
      const texto = EDITORIAL_UI_COPY[idioma][clave];
      assert.equal(texto.one, texto.other, `${idioma}.${clave} inventa una distinción que el idioma no hace`);
      for (const cantidad of [0, 1, 2]) {
        assert.equal(counted(idioma, cantidad, texto), texto.other, `${idioma}.${clave} con ${cantidad}`);
      }
    }
  }
});

test("ningún texto contado se interpola dentro de una plantilla", async () => {
  /**
   * El tipo cierra el JSX —un `CountedText` donde va un nodo no compila— pero **no cierra las
   * plantillas**: `${copy.hintedWords}` compila y escribe «[object Object]» en pantalla. La misma red
   * que tiende `shots-i18n.test.ts` para sus dos claves contadas, aquí para las mías.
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
