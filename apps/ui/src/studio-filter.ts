/**
 * Filtrar y navegar por los cues del estudio. Puro: ni React, ni DOM, ni estado.
 *
 * ## El filtro no oculta nada
 *
 * `filterStudioCues` devuelve **qué índices pasan**, no una lista recortada de cues, y esa diferencia
 * es la función entera. Ocultar los cues que no pasan rompe la noción de qué va antes y después de
 * qué, que es la mitad del oficio de subtitular: un cue de dos líneas sólo se juzga mal o bien contra
 * el que lo precede —el hueco, la repetición, la frase partida— y un editor que los esconda obliga a
 * apagar el filtro para entender lo que acaba de encontrar. La interfaz atenúa los que no pasan y usa
 * esta lista para saltar entre los que sí.
 *
 * ## Por qué no hay un filtro por severidad
 *
 * Hay `issues` y hay `hints`, y son dos filtros distintos a propósito. Un `QcIssue` es un hecho sobre
 * el archivo; una pista editorial es una sospecha, y por eso ni siquiera tiene severidad (ver
 * `packages/subtitle-core/src/editorial.ts`). Meterlos en el mismo cubo obligaría a hablar de las dos
 * con las mismas palabras y volvería a presentar una sospecha como si fuera un fallo, que es justo lo
 * que P1-03 prohíbe.
 */

/**
 * Los cuatro filtros del estudio.
 *
 * `unreviewed` es el de repasar —lo que nadie ha dado por bueno todavía—, `issues` el de los
 * incumplimientos del perfil de QC y `hints` el de las sospechas editoriales.
 */
export const STUDIO_FILTERS = ["all", "unreviewed", "issues", "hints"] as const;
export type StudioFilter = (typeof STUDIO_FILTERS)[number];

/**
 * Los índices de los cues que pasan el filtro, en orden ascendente.
 *
 * Manda `cues`: el recorrido es por sus índices y sólo por ellos, porque un índice que no apunta a
 * ningún cue no se puede seleccionar ni desplazar a la vista. Si `issuesPerCue` o `hintsPerCue` vienen
 * más cortos —un documento recién recompuesto cuyos avisos aún no se recalculan—, el cue que no tiene
 * entrada cuenta como **sin avisos y sin pistas**, nunca como señalado: inventarle un hallazgo a un
 * cue del que no se sabe nada es exactamente el falso error que esta tanda existe para evitar. Y si
 * vienen más largas, lo que sobra se ignora por la misma razón.
 *
 * Los tres arreglos se aceptan como `readonly` y no se copian: esto se llama en cada render del panel
 * de cues y una película larga pasa del millar.
 */
export function filterStudioCues(
  cues: readonly { reviewed: boolean }[],
  issuesPerCue: readonly { length: number }[],
  hintsPerCue: readonly { length: number }[],
  filter: StudioFilter
): number[] {
  const matches: number[] = [];
  for (let index = 0; index < cues.length; index += 1) {
    const cue = cues[index];
    if (!cue) continue;
    // `noUncheckedIndexedAccess`: fuera de rango esto es `undefined`, y ahí el conteo es cero.
    const issues = issuesPerCue[index]?.length ?? 0;
    const hints = hintsPerCue[index]?.length ?? 0;
    const passes =
      filter === "all" ? true
      : filter === "unreviewed" ? !cue.reviewed
      : filter === "issues" ? issues > 0
      : hints > 0;
    if (passes) matches.push(index);
  }
  return matches;
}

/**
 * El siguiente índice que pasa el filtro después de `from`, o `null` si no pasa ninguno.
 *
 * **Da la vuelta al llegar al final**, de la última coincidencia a la primera y al revés. Repasar
 * avisos es un recorrido circular: quedarse quieto en la última obligaría a volver a mano al principio
 * para dar otra pasada, y la segunda pasada es la que encuentra lo que la primera dejó a medias.
 * Con una sola coincidencia eso significa que avanzar te devuelve donde ya estás, que es la respuesta
 * honesta —hay exactamente un sitio al que ir— y no `null`, que diría que no hay ninguno.
 *
 * `from` es el índice del cue seleccionado, **no** una posición dentro de `matches`, así que no tiene
 * por qué ser una coincidencia ni estar en rango: desde un cue cualquiera se salta a la siguiente
 * coincidencia en la dirección pedida, y desde fuera del documento se entra por el extremo que toca.
 * La comparación es estricta (`>` y `<`), de modo que estando parado sobre una coincidencia se avanza
 * a la de al lado en vez de quedarse pegado a la misma.
 *
 * La búsqueda es por valor y no por posición —el menor mayor que `from`, el mayor menor que `from`—,
 * así que una lista desordenada sigue dando un recorrido coherente en lugar de saltar al azar. Con la
 * lista que devuelve `filterStudioCues`, que ya viene ordenada, es lo mismo.
 */
export function nextFilteredCue(matches: readonly number[], from: number, direction: 1 | -1): number | null {
  let candidate: number | null = null;
  let wrap: number | null = null;
  for (const index of matches) {
    if (direction === 1) {
      if (index > from && (candidate === null || index < candidate)) candidate = index;
      if (wrap === null || index < wrap) wrap = index;
    } else {
      if (index < from && (candidate === null || index > candidate)) candidate = index;
      if (wrap === null || index > wrap) wrap = index;
    }
  }
  // Sin coincidencias los dos quedan en `null` y no hay a dónde ir. Con un `from` que no es un número
  // —`NaN` desde un campo vacío— ninguna comparación se cumple y se entra por el extremo, que es
  // mejor que devolver `null` teniendo coincidencias a la vista.
  return candidate ?? wrap;
}
