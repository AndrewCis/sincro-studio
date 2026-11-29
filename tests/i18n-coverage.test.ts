import assert from "node:assert/strict";
import test from "node:test";
import { DIAGNOSTICS_UI_COPY } from "../apps/ui/src/diagnostics-i18n.js";
import { UI_LANGUAGE_OPTIONS, type UiLanguage } from "../apps/ui/src/i18n.js";
import { HOME_UI_COPY } from "../apps/ui/src/home-i18n.js";
import { JOB_LOG_UI_COPY } from "../apps/ui/src/job-log-i18n.js";
import { STUDIO_UI_COPY } from "../apps/ui/src/studio-i18n.js";
import {
  ACCEPTED_ENGLISH_IDENTITIES,
  isAcceptedEnglishIdentity
} from "../apps/ui/src/i18n-accepted-identities.js";

/**
 * Que ningún idioma vuelva a quedarse en inglés sin que nadie se entere.
 *
 * Los archivos de textos declaran el inglés entero y los demás con `...en` más lo que sí se tradujo.
 * Eso hace que añadir una clave nunca rompa nada —y que nunca avise—: durante meses, treinta y siete
 * claves del estudio y trece del registro se veían en inglés en siete idiomas, más de la mitad de la
 * pantalla de revisión, sin una sola señal. Esta prueba convierte ese silencio en un fallo.
 *
 * El criterio es la identidad con el inglés, que no es perfecta: «Zoom» o «WebVTT» coinciden por
 * derecho propio. Por eso hay una lista de excepciones, y **cada una lleva escrito su motivo**: sin
 * eso, la lista sería el sitio donde se esconde lo que falta.
 */

type Copia = Record<UiLanguage, Record<string, unknown>>;

const MODULOS: Array<[string, Copia]> = [
  ["studio-i18n.ts", STUDIO_UI_COPY as unknown as Copia],
  ["job-log-i18n.ts", JOB_LOG_UI_COPY as unknown as Copia],
  ["diagnostics-i18n.ts", DIAGNOSTICS_UI_COPY as unknown as Copia],
  ["home-i18n.ts", HOME_UI_COPY as unknown as Copia]
];

const IDIOMAS = UI_LANGUAGE_OPTIONS.map((opcion) => opcion.value).filter((idioma) => idioma !== "en");

/** Las hojas de texto de un objeto de copias: `outcome.failed` cuenta como una. */
function hojas(valor: unknown, prefijo = ""): Array<[string, string]> {
  if (typeof valor === "string") return [[prefijo, valor]];
  if (!valor || typeof valor !== "object" || Array.isArray(valor)) return [];
  return Object.entries(valor as Record<string, unknown>)
    .flatMap(([clave, hijo]) => hojas(hijo, prefijo ? `${prefijo}.${clave}` : clave));
}

test("ningún idioma se queda con el texto en inglés sin declararlo", () => {
  const pendientes: string[] = [];
  for (const [archivo, copia] of MODULOS) {
    const ingles = new Map(hojas(copia.en));
    for (const idioma of IDIOMAS) {
      const propio = new Map(hojas(copia[idioma]));
      for (const [clave, valor] of ingles) {
        if (propio.get(clave) !== valor) continue;
        if (isAcceptedEnglishIdentity(archivo, clave, idioma)) continue;
        pendientes.push(`${archivo} · ${clave} · ${idioma}`);
      }
    }
  }
  assert.deepEqual(pendientes, [], `sin traducir:\n${pendientes.join("\n")}`);
});

test("cada idioma declara todas las claves que declara el inglés", () => {
  // La identidad de valor no ve una clave que directamente no exista, y ese caso rompe en pantalla.
  for (const [archivo, copia] of MODULOS) {
    const claves = hojas(copia.en).map(([clave]) => clave);
    for (const idioma of IDIOMAS) {
      const propias = new Set(hojas(copia[idioma]).map(([clave]) => clave));
      for (const clave of claves) {
        assert.ok(propias.has(clave), `${archivo}: ${idioma} no tiene ${clave}`);
      }
    }
  }
});

test("toda excepción de la lista lleva su motivo escrito", () => {
  assert.ok(Object.keys(ACCEPTED_ENGLISH_IDENTITIES).length > 0);
  for (const [entrada, motivo] of Object.entries(ACCEPTED_ENGLISH_IDENTITIES)) {
    assert.ok(motivo.trim().length > 15, `${entrada} sin un motivo de verdad`);
    assert.match(entrada, /^[\w.-]+\.ts:\w+(?::\w{2})?$/u, `${entrada} no tiene la forma archivo:clave[:idioma]`);
  }
});

test("no sobra ninguna excepción", () => {
  /**
   * Una excepción que ya no hace falta —porque el texto se tradujo— deja de proteger nada y empieza
   * a tapar: si mañana alguien rompe esa traducción, la lista dirá que estaba previsto.
   */
  for (const entrada of Object.keys(ACCEPTED_ENGLISH_IDENTITIES)) {
    const [archivo, clave, idioma] = entrada.split(":");
    assert.ok(archivo && clave, `${entrada} no tiene la forma archivo:clave[:idioma]`);
    const copia = MODULOS.find(([nombre]) => nombre === archivo)?.[1];
    assert.ok(copia, `${entrada} nombra un archivo que no existe`);
    const ingles = new Map(hojas(copia.en)).get(clave);
    assert.ok(ingles !== undefined, `${entrada} nombra una clave que no existe`);
    const idiomasQueMirar = idioma ? [idioma as UiLanguage] : IDIOMAS;
    const sigueHaciendoFalta = idiomasQueMirar.some(
      (candidato) => new Map(hojas(copia[candidato])).get(clave) === ingles
    );
    assert.ok(sigueHaciendoFalta, `${entrada} ya no hace falta: el texto está traducido`);
  }
});
