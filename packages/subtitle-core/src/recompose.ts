import type { WordTiming } from "../../provider-contracts/src/index.js";
import {
  composeSubtitles,
  DEFAULT_SUBTITLE_CONFIG,
  validateCues,
  type SubtitleConfig,
  type SubtitleCue,
  type SubtitleWarning
} from "./index.js";

/**
 * Recomponer **alrededor** de lo editado a mano, no encima (P1-04).
 *
 * ## El problema
 *
 * El compositor construye los cues desde las palabras temporizadas, así que recomponer con otros
 * caracteres por línea vuelve a empezar y se lleva por delante cualquier texto que el usuario haya
 * reescrito en el estudio. Hasta ahora eso se resolvía preguntando —«vas a perder tus ediciones,
 * ¿seguro?»— y perdiéndolas. Una pregunta no es una solución: el usuario que quiere cambiar el ancho
 * de línea y conservar sus arreglos no tiene ninguna respuesta buena que dar.
 *
 * ## La regla
 *
 * **Lo que se editó a mano se queda tal cual; lo que no, se recompone.** Un cue editado es un tramo
 * de tiempo congelado: ni su texto ni sus tiempos cambian, pase lo que pase con los parámetros. El
 * resto del material se vuelve a componer con la configuración nueva.
 *
 * Eso convierte una advertencia en una promesa que se puede enunciar en una frase, y hace que
 * cambiar caracteres por línea a mitad de una revisión deje de ser una decisión de todo o nada.
 *
 * ## Por qué cada tramo se compone por separado
 *
 * Componer todas las palabras sobrantes de una vez dejaría al compositor juntar en un mismo cue una
 * palabra de antes de un tramo congelado con otra de después, y ese cue cruzaría por encima del
 * texto editado. Componiendo tramo a tramo eso no puede pasar: cada uno sólo ve sus palabras.
 *
 * A cada tramo se le pasa además **su propio final como duración del medio**. El compositor estira
 * el último cue hasta la duración legible mínima, y sin ese techo lo estiraría hasta el final del
 * vídeo, invadiendo el cue congelado que viene detrás.
 *
 * ## Lo que NO hace: mover un cue congelado para abrir la separación
 *
 * Cuando un cue recompuesto queda pegado al congelado que le sigue, el recorte que abriría el hueco
 * tendría que salir del congelado —D-029 dice que la separación se abre recortando el final del cue
 * anterior— y eso es modificar trabajo manual. No se hace: se deja el hueco corto y `validateCues`
 * emite `short_gap`, que es exactamente lo que el compositor ya hace cuando no puede abrir el hueco
 * sin romper la duración legible. La incidencia queda a la vista y la decide el usuario.
 */

/** Un tramo intocable: el texto y los tiempos que el usuario fijó a mano. */
export interface FrozenCue {
  startMs: number;
  endMs: number;
  text: string;
  lines: string[];
}

export interface RecomposeAroundEditsResult {
  cues: SubtitleCue[];
  warnings: SubtitleWarning[];
  /** Cuántos cues venían congelados y salen intactos. */
  preserved: number;
  /** Cuántos se compusieron de nuevo desde las palabras. */
  recomposed: number;
}

/**
 * Los tramos congelados, ordenados y sin solapes.
 *
 * El estudio ya impide que dos cues se solapen, pero esto también lee de un archivo de proyecto que
 * pudo escribirse con otra versión o editarse a mano. Un solape aquí produciría cues cruzados, así
 * que el que llega tarde se descarta en vez de romper la composición entera.
 */
function usableFrozen(frozen: readonly FrozenCue[]): FrozenCue[] {
  const ordered = frozen
    .filter((cue) => Number.isFinite(cue.startMs) && Number.isFinite(cue.endMs) && cue.endMs > cue.startMs)
    .map((cue) => ({
      startMs: Math.max(0, Math.round(cue.startMs)),
      endMs: Math.round(cue.endMs),
      text: cue.text,
      lines: [...cue.lines]
    }))
    .sort((left, right) => left.startMs - right.startMs || left.endMs - right.endMs);

  const kept: FrozenCue[] = [];
  for (const cue of ordered) {
    const previous = kept.at(-1);
    if (previous && cue.startMs <= previous.endMs) continue;
    kept.push(cue);
  }
  return kept;
}

/**
 * A qué tramo pertenece una palabra, decidido por su **punto medio**.
 *
 * Una palabra que cae a caballo del borde tiene que ir a un sitio o al otro, nunca a los dos: con
 * cualquier criterio de solape acabaría contada dos veces y saldría repetida en pantalla.
 */
function insideFrozen(word: WordTiming, frozen: readonly FrozenCue[]): boolean {
  const middle = (word.startMs + word.endMs) / 2;
  return frozen.some((cue) => middle >= cue.startMs && middle <= cue.endMs);
}

export function recomposeAroundEdits(
  words: readonly WordTiming[],
  frozen: readonly FrozenCue[],
  overrides: Partial<SubtitleConfig> = {}
): RecomposeAroundEditsResult {
  const config: SubtitleConfig = { ...DEFAULT_SUBTITLE_CONFIG, ...overrides };
  const anchors = usableFrozen(frozen);
  // Sin nada congelado esto tiene que ser indistinguible de componer y ya está: es la garantía de
  // que añadir esta ruta no cambia lo que sale de un trabajo que nadie ha tocado.
  if (anchors.length === 0) {
    const composition = composeSubtitles([...words], config);
    return {
      cues: composition.cues,
      warnings: composition.warnings,
      preserved: 0,
      recomposed: composition.cues.length
    };
  }

  const ceiling = config.mediaDurationMs ?? Math.max(
    anchors.at(-1)!.endMs,
    ...words.map((word) => word.endMs)
  );
  const free = [...words].filter((word) => !insideFrozen(word, anchors));

  const recomposed: SubtitleCue[] = [];
  let segmentStart = 0;
  for (const anchor of [...anchors, null]) {
    // Hasta dónde llegan las palabras del tramo, y hasta dónde puede estirarse un cue. No son el
    // mismo número: un cue que acabara justo en el inicio del congelado ya lo estaría tocando.
    const wordLimit = anchor ? anchor.startMs : ceiling;
    const segmentCeiling = anchor ? anchor.startMs - 1 : ceiling;
    if (segmentCeiling > segmentStart) {
      const segmentWords = free.filter((word) => {
        const middle = (word.startMs + word.endMs) / 2;
        return middle >= segmentStart && middle < wordLimit;
      });
      if (segmentWords.length > 0) {
        const composition = composeSubtitles(segmentWords, { ...config, mediaDurationMs: segmentCeiling });
        for (const cue of composition.cues) {
          // Recortar contra el tramo es lo que garantiza que nada invada un cue congelado: una
          // palabra a caballo del borde puede empezar antes, y el compositor estira el final.
          const startMs = Math.max(cue.startMs, segmentStart);
          const endMs = Math.min(cue.endMs, segmentCeiling);
          if (endMs > startMs) recomposed.push({ ...cue, startMs, endMs });
        }
      }
    }
    if (anchor) segmentStart = anchor.endMs + 1;
  }

  const frozenCues: SubtitleCue[] = anchors.map((cue) => ({
    id: 0,
    startMs: cue.startMs,
    endMs: cue.endMs,
    text: cue.text,
    lines: [...cue.lines],
    // Un cue editado a mano ya no tiene palabras que lo respalden: el texto lo escribió una persona.
    // Dejarlas vacías es lo mismo que hace el estudio al validar lo editado, y lo que impide que
    // alguien intente recomponerlo desde dentro.
    words: []
  }));

  const merged = [...frozenCues, ...recomposed]
    .sort((left, right) => left.startMs - right.startMs || left.endMs - right.endMs)
    .map((cue, index) => ({ ...cue, id: index + 1 }));

  return {
    cues: merged,
    warnings: validateCues(merged, config),
    preserved: frozenCues.length,
    recomposed: recomposed.length
  };
}
