/**
 * Qué textos de la interfaz se están viendo en inglés sin que nadie lo haya decidido.
 *
 * Los archivos de textos declaran el inglés entero y los demás idiomas con `...en` más las claves
 * que sí se tradujeron. Eso es cómodo para añadir una clave —nada se rompe— y silencioso cuando
 * nadie vuelve: la clave se queda en inglés y no hay ningún aviso.
 *
 * Este script recorre los módulos ya cargados —no el texto fuente, que miente con las anidadas— y
 * compara cada idioma contra el inglés por **identidad de valor**: si un idioma comparte exactamente
 * la misma cadena que el inglés, o no la tradujo o coincide. Las coincidencias legítimas existen
 * («SRT», «Azure»), así que la lista es un punto de partida para mirar, no un veredicto.
 *
 *     pnpm i18n:gaps            # el resumen
 *     pnpm i18n:gaps -- detalle # además, cada clave con su valor en inglés
 */

import { DIAGNOSTICS_UI_COPY } from "../apps/ui/src/diagnostics-i18n.js";
import { isAcceptedEnglishIdentity } from "../apps/ui/src/i18n-accepted-identities.js";
import { UI_LANGUAGE_OPTIONS, type UiLanguage } from "../apps/ui/src/i18n.js";
import { HOME_UI_COPY } from "../apps/ui/src/home-i18n.js";
import { JOB_LOG_UI_COPY } from "../apps/ui/src/job-log-i18n.js";
import { STUDIO_UI_COPY } from "../apps/ui/src/studio-i18n.js";

type Copia = Record<UiLanguage, Record<string, unknown>>;

const MODULOS: Array<[string, Copia]> = [
  ["studio-i18n.ts", STUDIO_UI_COPY as unknown as Copia],
  ["job-log-i18n.ts", JOB_LOG_UI_COPY as unknown as Copia],
  ["diagnostics-i18n.ts", DIAGNOSTICS_UI_COPY as unknown as Copia],
  ["home-i18n.ts", HOME_UI_COPY as unknown as Copia]
];

const IDIOMAS = UI_LANGUAGE_OPTIONS.map((opcion) => opcion.value).filter((idioma) => idioma !== "en");

/**
 * Coincidir con el inglés no siempre es un descuido, y un informe que las cuenta todas es un informe
 * que nadie mira. Las excepciones —cada una con su motivo— viven junto a los textos, no aquí, para
 * que la prueba pueda leerlas sin ejecutar este informe.
 */

/** Las claves de un objeto de textos, aplanadas: `conformStages.comparando` cuenta como una. */
function hojas(valor: unknown, prefijo = ""): Array<[string, string]> {
  if (typeof valor === "string") return [[prefijo, valor]];
  if (!valor || typeof valor !== "object" || Array.isArray(valor)) return [];
  return Object.entries(valor as Record<string, unknown>)
    .flatMap(([clave, hijo]) => hojas(hijo, prefijo ? `${prefijo}.${clave}` : clave));
}

const detalle = process.argv.includes("detalle");
let total = 0;

for (const [archivo, copia] of MODULOS) {
  const ingles = new Map(hojas(copia.en));
  const pendientes = new Map<string, string[]>();

  for (const idioma of IDIOMAS) {
    const propio = new Map(hojas(copia[idioma]));
    for (const [clave, valorIngles] of ingles) {
      if (propio.get(clave) !== valorIngles) continue;
      if (isAcceptedEnglishIdentity(archivo, clave, idioma)) continue;
      pendientes.set(clave, [...(pendientes.get(clave) ?? []), idioma]);
    }
  }

  const cadenas = [...pendientes.values()].reduce((suma, idiomas) => suma + idiomas.length, 0);
  total += cadenas;
  console.log(`${archivo.padEnd(22)} ${String(ingles.size).padStart(3)} textos · ${String(pendientes.size).padStart(3)} sin traducir en algún idioma · ${cadenas} cadenas`);
  if (!detalle) continue;
  for (const [clave, idiomas] of pendientes) {
    console.log(`  ${clave} [${idiomas.join(",")}]`);
    console.log(`    en: ${JSON.stringify(ingles.get(clave))}`);
  }
}

console.log(total === 0
  ? "\nNada por traducir: cada idioma dice lo suyo."
  : `\nTotal: ${total} cadenas por revisar.`);
process.exit(total === 0 ? 0 : 1);
