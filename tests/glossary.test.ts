import assert from "node:assert/strict";
import test from "node:test";
import {
  applyGlossary,
  formatGlossary,
  glossaryTranslationTerms,
  parseGlossary,
  previewGlossary,
  MAXIMUM_GLOSSARY_ENTRIES,
  type GlossaryEntry
} from "../packages/subtitle-core/src/glossary.js";
import type { WordTiming } from "../packages/provider-contracts/src/index.js";

/** Palabras temporizadas como las devuelve el alineador: una por entrada, 500 ms cada una. */
function palabras(...texto: string[]): WordTiming[] {
  return texto.map((text, index) => ({ text, startMs: index * 500, endMs: index * 500 + 400 }));
}

test("lee el glosario y devuelve las lineas que no pudo leer, en vez de tirarlas", () => {
  /**
   * Un glosario que ignora en silencio la linea que el usuario acaba de escribir es peor que uno que
   * se niega: el usuario ve su termino en la lista, no lo ve aplicado, y no tiene forma de saber por
   * que. Cada problema sale con su numero de linea para poder senalarlo.
   */
  const { entries, problems } = parseGlossary([
    "# Nombres del proyecto",
    "coeur → Cohere",
    "  sincro studio  ->  Sincro Studio  ",
    "",
    "qwen => Qwen",
    "esto no lleva separador",
    " → sin origen",
    "coeur → otra vez"
  ].join("\n"));

  assert.deepEqual(entries, [
    { from: "coeur", to: "Cohere" },
    { from: "sincro studio", to: "Sincro Studio" },
    { from: "qwen", to: "Qwen" }
  ]);
  assert.deepEqual(problems.map((problema) => [problema.line, problema.reason]), [
    [6, "no_separator"],
    [7, "empty_source"],
    [8, "duplicate"]
  ]);
});

test("las tres flechas valen, y el igual a secas no", () => {
  // La flecha no esta en el teclado y `=>` es lo que la gente teclea. El `=` a secas queda fuera a
  // proposito: aparece dentro de terminos tecnicos y haria ambigua una linea como «x=y → z».
  for (const separador of ["→", "->", "=>"]) {
    assert.deepEqual(parseGlossary(`a ${separador} b`).entries, [{ from: "a", to: "b" }]);
  }
  assert.equal(parseGlossary("a = b").entries.length, 0);
  assert.equal(parseGlossary("a = b").problems[0]?.reason, "no_separator");
  // Y una linea con `=` dentro del termino se lee entera, sin partirse por el igual.
  assert.deepEqual(parseGlossary("x=y → z").entries, [{ from: "x=y", to: "z" }]);
});

test("un glosario vacio no cambia una sola letra", () => {
  // La invariante 6 en una asercion: sin entradas del usuario no hay reescritura de ninguna clase.
  const originales = palabras("El", "coeur", "transcribe");
  const resultado = applyGlossary(originales, []);
  assert.deepEqual(resultado.words, originales);
  assert.deepEqual(resultado.changes, []);
});

test("reemplaza conservando los tiempos y dice que cambio y cuantas veces", () => {
  /**
   * Devolver el recuento no es un adorno: un reemplazo que nadie ve es indistinguible de un modelo
   * reescribiendo por su cuenta, que es lo que la invariante 6 prohibe. La interfaz tiene que poder
   * ensenar que se aplico.
   */
  const resultado = applyGlossary(
    palabras("el", "coeur", "y", "el", "coeur"),
    [{ from: "coeur", to: "Cohere" }]
  );
  assert.deepEqual(resultado.words.map((palabra) => palabra.text), ["el", "Cohere", "y", "el", "Cohere"]);
  assert.deepEqual(resultado.changes, [{ from: "coeur", to: "Cohere", count: 2 }]);
  // Los tiempos son los de la palabra que sustituye, intactos.
  assert.equal(resultado.words[1]?.startMs, 500);
  assert.equal(resultado.words[1]?.endMs, 900);
});

test("un termino de varias palabras se funde en una sola entrada con el tramo entero", () => {
  /**
   * «Sincro Studio» llega del alineador como dos entradas. Fundirlas conserva el tramo completo de
   * tiempo y, de paso, hace que el compositor no pueda partir el nombre propio entre dos lineas,
   * porque ahora es un token.
   */
  const resultado = applyGlossary(
    palabras("usa", "sincro", "studio", "hoy"),
    [{ from: "sincro studio", to: "Sincro Studio" }]
  );
  assert.deepEqual(resultado.words.map((palabra) => palabra.text), ["usa", "Sincro Studio", "hoy"]);
  const fundida = resultado.words[1]!;
  assert.equal(fundida.startMs, 500, "empieza donde empezaba la primera");
  assert.equal(fundida.endMs, 1_400, "y termina donde terminaba la ultima");
});

test("el termino mas largo gana, sin importar en que linea lo escribio el usuario", () => {
  /**
   * Sin este orden el resultado dependeria de como estuviera escrito el glosario: con «studio» antes,
   * «sincro studio» no llegaria a probarse nunca y el nombre propio saldria partido por dentro. Es
   * justo la clase de sorpresa que un glosario existe para quitar.
   */
  const entradas: GlossaryEntry[] = [
    { from: "studio", to: "Estudio" },
    { from: "sincro studio", to: "Sincro Studio" }
  ];
  assert.deepEqual(
    applyGlossary(palabras("sincro", "studio"), entradas).words.map((palabra) => palabra.text),
    ["Sincro Studio"]
  );
  // Y «studio» suelto sigue aplicandose donde no forma parte del nombre.
  assert.deepEqual(
    applyGlossary(palabras("el", "studio"), entradas).words.map((palabra) => palabra.text),
    ["el", "Estudio"]
  );
});

test("no distingue mayusculas salvo que se pida, porque el motor no sabe si abre frase", () => {
  const entrada = [{ from: "cohere", to: "Cohere" }];
  assert.deepEqual(
    applyGlossary(palabras("Cohere", "y", "COHERE"), entrada).words.map((palabra) => palabra.text),
    ["Cohere", "y", "Cohere"]
  );
  // Con `caseSensitive` sólo cae la forma exacta: sirve para distinguir siglas de palabras.
  const estricta = [{ from: "IT", to: "TI", caseSensitive: true }];
  assert.deepEqual(
    applyGlossary(palabras("IT", "it"), estricta).words.map((palabra) => palabra.text),
    ["TI", "it"]
  );
});

test("un destino vacio borra el termino, que es como se quitan las muletillas", () => {
  const resultado = applyGlossary(
    palabras("bueno", "el", "eh", "resultado"),
    [{ from: "eh", to: "" }, { from: "bueno", to: "" }]
  );
  assert.deepEqual(resultado.words.map((palabra) => palabra.text), ["el", "resultado"]);
  assert.deepEqual(
    resultado.changes,
    [{ from: "eh", to: "", count: 1 }, { from: "bueno", to: "", count: 1 }]
  );
});

test("ida y vuelta: lo que se guarda se vuelve a leer igual", () => {
  const texto = "coeur → Cohere\nsincro studio → Sincro Studio";
  assert.equal(formatGlossary(parseGlossary(texto).entries), texto);
});

test("la vista previa ensena el resultado sobre una linea suelta", () => {
  // Es lo que permite comprobar un termino sin transcribir de nuevo: se escribe la linea como suena y
  // se ve como quedaria.
  const entradas = parseGlossary("coeur → Cohere\nsincro studio → Sincro Studio").entries;
  assert.equal(previewGlossary("el coeur de sincro studio", entradas), "el Cohere de Sincro Studio");
  assert.equal(previewGlossary("nada que cambiar", entradas), "nada que cambiar");
});

test("el tope de entradas se declara en vez de llenarse en silencio", () => {
  // Sin tope, un pegado accidental de un CSV entero llenaria el archivo de ajustes y nadie lo notaria
  // hasta que el arranque tardara.
  const lineas = Array.from({ length: MAXIMUM_GLOSSARY_ENTRIES + 5 }, (_, index) => `t${index} → T${index}`);
  const { entries, problems } = parseGlossary(lineas.join("\n"));
  assert.equal(entries.length, MAXIMUM_GLOSSARY_ENTRIES);
  assert.equal(problems.length, 5);
  assert.equal(problems[0]?.reason, "too_many");
});

/**
 * El glosario visto desde la traducción: allí un término no reemplaza nada, sólo dice «no traduzcas
 * esto». Lo que viaja es el lado derecho, y estas pruebas fijan por qué.
 */
test("al traductor viaja el término escrito, no el que el motor oyó mal", () => {
  const { entries } = parseGlossary("coeur → Cohere");
  assert.deepEqual(glossaryTranslationTerms(entries), ["Cohere"]);
});

test("una entrada que borra no aporta término que proteger", () => {
  const { entries } = parseGlossary("eh →");
  assert.deepEqual(glossaryTranslationTerms(entries), []);
});

test("un término se protege escribiéndolo a los dos lados", () => {
  // No hace falta sintaxis nueva: la entrada identidad no toca la transcripción y sí protege.
  const { entries } = parseGlossary("Sincro Studio → Sincro Studio");
  assert.deepEqual(glossaryTranslationTerms(entries), ["Sincro Studio"]);
});

test("dos entradas que apuntan al mismo término lo mandan una sola vez", () => {
  const { entries } = parseGlossary("coeur → Cohere\ncojere → cohere");
  assert.deepEqual(glossaryTranslationTerms(entries), ["Cohere"]);
});

test("un glosario vacío no manda términos, y eso deja la traducción exactamente como estaba", () => {
  assert.deepEqual(glossaryTranslationTerms([]), []);
});
