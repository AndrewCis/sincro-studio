import type { WordTiming } from "../../provider-contracts/src/index.js";
import { joinTokens } from "./index.js";

/**
 * Glosario del proyecto: términos que el usuario decide cómo se escriben (P1-04).
 *
 * ## Por qué esto no viola la invariante 6
 *
 * La invariante prohíbe **usar un LLM para reescribir automáticamente la transcripción**. Un glosario
 * es lo contrario de eso: una lista que escribe el usuario, aplicada de forma determinista, que
 * produce el mismo resultado con las mismas entradas y que se puede leer entera para saber qué va a
 * cambiar. Ningún modelo opina. Si el usuario escribe «coeur → Cohere», eso es una decisión suya
 * sobre su material, no una corrección que el programa se inventa.
 *
 * De ahí salen dos reglas que este módulo no rompe:
 *
 * - **Nada implícito.** No hay entradas de fábrica, ni «correcciones habituales», ni ortografía
 *   automática. Un glosario vacío no cambia una sola letra.
 * - **Nada silencioso.** Aplicar devuelve **qué se cambió y cuántas veces**, para que la interfaz lo
 *   pueda enseñar. Un reemplazo que nadie ve es indistinguible de un modelo reescribiendo por su
 *   cuenta, que es justo lo que la invariante evita.
 *
 * ## Se aplica sobre las palabras temporizadas, no sobre el texto
 *
 * El alineador devuelve una palabra por entrada, con sus milisegundos. Reemplazar sobre el texto ya
 * compuesto dejaría los tiempos apuntando a palabras que ya no están, y la siguiente recomposición
 * —o el estudio— desharía el cambio. Aplicándolo sobre `WordTiming[]`, el glosario sobrevive a
 * recomponer, que es lo que P1-04 pide.
 *
 * ## Los términos de varias palabras se funden en uno
 *
 * «Sincro Studio» llega del alineador como dos entradas. Al reemplazarlo, las dos se funden en una
 * sola que va del `startMs` de la primera al `endMs` de la última. **Eso hace además que el nombre no
 * se pueda partir entre dos líneas**, porque el compositor reparte tokens y ahora es un token: para
 * un nombre propio eso es justo lo que se quiere.
 *
 * ## Y en la traducción significa otra cosa
 *
 * El mismo glosario sirve para traducir, pero no como reemplazo: allí un término quiere decir «no
 * traduzcas esto». `glossaryTranslationTerms` es la traducción de un concepto al otro, y D-087
 * explica el mecanismo —marcar antes de traducir y restaurar después— y por qué es lo único que
 * funciona con los dos motores.
 */

export interface GlossaryEntry {
  /** Lo que dice la transcripción. Una o varias palabras. */
  from: string;
  /** Lo que tiene que decir. Puede ser vacío para borrar el término. */
  to: string;
  /**
   * Si distingue mayúsculas. Por defecto **no**, que es lo que casi siempre se quiere: el motor no
   * sabe si una palabra abre frase, así que «cohere» y «Cohere» son el mismo error.
   */
  caseSensitive?: boolean;
}

/** Cuántas veces se aplicó cada entrada. Vacío significa que el glosario no tocó nada. */
export interface GlossaryApplication {
  words: WordTiming[];
  changes: Array<{ from: string; to: string; count: number }>;
}

/** Tope de entradas. Un glosario de proyecto son decenas de términos, no miles. */
export const MAXIMUM_GLOSSARY_ENTRIES = 500;

/** Tope de longitud de un término, por los dos lados. */
export const MAXIMUM_GLOSSARY_TERM_LENGTH = 200;

/**
 * Separadores admitidos al escribir el glosario a mano, en orden de preferencia.
 *
 * Se admite más de uno porque la flecha no está en el teclado y `=>` es lo que la gente teclea. El
 * `=` a secas queda fuera a propósito: aparece dentro de términos técnicos y convertiría
 * «x=y → z» en una línea ambigua.
 */
const SEPARATORS = ["→", "->", "=>"] as const;

export interface GlossaryParseResult {
  entries: GlossaryEntry[];
  /** Las líneas que no se pudieron leer, con su número y el motivo. No se descartan en silencio. */
  problems: Array<{ line: number; text: string; reason: string }>;
}

/**
 * Lee el glosario escrito a mano, una entrada por línea.
 *
 * **Las líneas malas se devuelven, no se tiran.** Un glosario que ignora en silencio la línea que el
 * usuario acaba de escribir es peor que uno que se niega: el usuario ve su término en la lista, no lo
 * ve aplicado, y no tiene forma de saber por qué.
 */
export function parseGlossary(text: string): GlossaryParseResult {
  const entries: GlossaryEntry[] = [];
  const problems: GlossaryParseResult["problems"] = [];
  const seen = new Set<string>();

  text.split(/\r?\n/u).forEach((raw, index) => {
    const line = raw.trim();
    // Vacías y comentarios: un glosario largo se agrupa por temas y eso se hace con comentarios.
    if (line.length === 0 || line.startsWith("#")) return;

    const separator = SEPARATORS.find((candidate) => line.includes(candidate));
    if (!separator) {
      problems.push({ line: index + 1, text: line, reason: "no_separator" });
      return;
    }
    const cut = line.indexOf(separator);
    const from = line.slice(0, cut).trim();
    const to = line.slice(cut + separator.length).trim();

    if (from.length === 0) {
      problems.push({ line: index + 1, text: line, reason: "empty_source" });
      return;
    }
    if (from.length > MAXIMUM_GLOSSARY_TERM_LENGTH || to.length > MAXIMUM_GLOSSARY_TERM_LENGTH) {
      problems.push({ line: index + 1, text: line, reason: "too_long" });
      return;
    }
    /**
     * Un término repetido es un conflicto, no un duplicado inocente: dos reglas para la misma palabra
     * dan resultados distintos según cuál gane, y quien lo escribió cree que manda la segunda. Se
     * queda la primera y se avisa de la otra.
     */
    const key = from.toLowerCase();
    if (seen.has(key)) {
      problems.push({ line: index + 1, text: line, reason: "duplicate" });
      return;
    }
    seen.add(key);

    if (entries.length >= MAXIMUM_GLOSSARY_ENTRIES) {
      problems.push({ line: index + 1, text: line, reason: "too_many" });
      return;
    }
    entries.push({ from, to });
  });

  return { entries, problems };
}

/** El glosario de vuelta a texto, para volver a enseñarlo tal y como se guardó. */
export function formatGlossary(entries: readonly GlossaryEntry[]): string {
  return entries.map((entry) => `${entry.from} → ${entry.to}`).join("\n");
}

/**
 * Cuántas palabras ocupa un término. Se cuenta con la misma partición que usa el alineador —espacios—
 * porque es contra sus entradas contra lo que se va a comparar.
 */
function termWords(from: string): string[] {
  return from.split(/\s+/u).filter((part) => part.length > 0);
}

function sameWord(left: string, right: string, caseSensitive: boolean): boolean {
  return caseSensitive ? left === right : left.toLowerCase() === right.toLowerCase();
}

/**
 * Aplica el glosario a las palabras temporizadas.
 *
 * **Las entradas más largas ganan.** Se ordenan por número de palabras descendente, así que
 * «Sincro Studio → Sincro Studio» se aplica antes que «Studio → Estudio» y el nombre propio no se
 * parte por dentro. Sin ese orden, el resultado dependería de en qué línea escribió el usuario cada
 * término, que es exactamente la clase de sorpresa que un glosario existe para quitar.
 *
 * Un término con `to` vacío **borra** la palabra: es la forma de quitar muletillas que el alineador
 * transcribe pero que no van en el subtítulo.
 */
export function applyGlossary(
  words: readonly WordTiming[],
  entries: readonly GlossaryEntry[]
): GlossaryApplication {
  if (entries.length === 0) return { words: [...words], changes: [] };

  const prepared = entries
    .map((entry) => ({ entry, parts: termWords(entry.from) }))
    .filter((candidate) => candidate.parts.length > 0)
    .sort((left, right) => right.parts.length - left.parts.length);

  const counts = new Map<string, number>();
  const result: WordTiming[] = [];

  for (let index = 0; index < words.length;) {
    const match = prepared.find(({ entry, parts }) => parts.every((part, offset) => {
      const word = words[index + offset];
      return word !== undefined && sameWord(word.text, part, entry.caseSensitive === true);
    }));

    if (!match) {
      result.push({ ...words[index]! });
      index += 1;
      continue;
    }

    const first = words[index]!;
    const last = words[index + match.parts.length - 1]!;
    counts.set(match.entry.from, (counts.get(match.entry.from) ?? 0) + 1);
    // El `to` vacío borra: no se empuja nada y el hueco de tiempo se lo reparten sus vecinos, que es
    // lo que ya hace el compositor con cualquier silencio.
    if (match.entry.to.length > 0) {
      result.push({
        text: match.entry.to,
        startMs: first.startMs,
        endMs: last.endMs,
        ...(first.confidence === undefined ? {} : { confidence: first.confidence })
      });
    }
    index += match.parts.length;
  }

  return {
    words: result,
    changes: entries
      .filter((entry) => counts.has(entry.from))
      .map((entry) => ({ from: entry.from, to: entry.to, count: counts.get(entry.from)! }))
  };
}

/**
 * Qué términos del glosario viajan al traductor, y por qué son los de la derecha.
 *
 * Al traducir, el glosario ya no reemplaza nada: el reemplazo se hizo antes, sobre la transcripción.
 * Lo que queda es la grafía que el usuario eligió, y lo que se quiere de ella es que **no se
 * traduzca**: «Sincro Studio» no es «Estudio Sincronizado» ni «Casa Grande» es «Maison Grande».
 *
 * De ahí que viaje el `to` y no el `from`: el `from` es lo que el motor oyó mal y ya no está en el
 * texto. Las entradas que borran —`to` vacío— no aportan nada, porque su término desapareció.
 *
 * **Un término se protege escribiéndolo a los dos lados.** «Sincro Studio → Sincro Studio» no cambia
 * la transcripción y sí protege la traducción. No hace falta sintaxis nueva para eso, y añadirla
 * habría cambiado el significado de las líneas sin separador, que hoy se avisan como ilegibles.
 */
export function glossaryTranslationTerms(entries: readonly GlossaryEntry[]): string[] {
  const terms: string[] = [];
  const seen = new Set<string>();
  for (const entry of entries) {
    const term = entry.to.trim();
    if (term.length === 0) continue;
    const key = term.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    terms.push(term);
  }
  return terms;
}

/** El texto que produciría el glosario sobre una línea suelta, para la vista previa de la interfaz. */
export function previewGlossary(text: string, entries: readonly GlossaryEntry[]): string {
  const words = text.split(/\s+/u).filter((part) => part.length > 0)
    .map((part, index) => ({ text: part, startMs: index, endMs: index + 1 }));
  return joinTokens(applyGlossary(words, entries).words.map((word) => word.text));
}
