import { isUsableFrameRate } from "../../../packages/subtitle-core/src/index.js";

export function clampStudioTime(milliseconds: number, durationMs: number): number {
  if (!Number.isFinite(milliseconds) || !Number.isFinite(durationMs) || durationMs <= 0) return 0;
  return Math.max(0, Math.min(durationMs, milliseconds));
}

export function studioTimeFromPointer(
  clientX: number,
  left: number,
  width: number,
  durationMs: number
): number {
  if (![clientX, left, width, durationMs].every(Number.isFinite) || width <= 0 || durationMs <= 0) return 0;
  return clampStudioTime((clientX - left) / width * durationMs, durationMs);
}

export function studioScrollForZoomAnchor(
  anchorRatio: number,
  pointerOffset: number,
  contentWidth: number,
  viewportWidth: number
): number {
  if (![anchorRatio, pointerOffset, contentWidth, viewportWidth].every(Number.isFinite)) return 0;
  const maximum = Math.max(0, contentWidth - viewportWidth);
  return Math.max(0, Math.min(maximum, anchorRatio * contentWidth - pointerOffset));
}

export function absoluteStudioMediaSeconds(relativeMs: number, sourceStartMs: number, durationMs: number): number {
  return (Math.max(0, sourceStartMs) + clampStudioTime(relativeMs, durationMs)) / 1_000;
}

export function shouldPauseCuePlayback(
  playerPaused: boolean,
  activeCueIndex: number,
  requestedCueIndex: number
): boolean {
  return !playerPaused && activeCueIndex === requestedCueIndex;
}

export type StudioCueTimingEdit = "move" | "start" | "end";

export interface StudioCueTiming {
  startMs: number;
  endMs: number;
}

/** Fotogramas de tolerancia que el estudio ofrece para el imán de cortes. */
export const SHOT_SNAP_FRAME_RANGE = { minimum: 0, maximum: 48 } as const;

/**
 * Tolerancia de fábrica del imán de cortes, en fotogramas.
 *
 * Doce es la ventana con la que trabajan las guías de subtitulado más extendidas para decidir entre
 * pegar el cue al corte o dejarlo claramente lejos; por debajo el imán casi nunca engancha y por
 * encima empieza a mover cues que el usuario había puesto donde quería.
 */
export const DEFAULT_SHOT_SNAP_FRAMES = 12;

/** Cadencia que se asume cuando el medio no declara la suya. */
export const SHOT_SNAP_FALLBACK_FPS = 25;

/**
 * Tolerancia del imán de cortes, de fotogramas a milisegundos. Función pura.
 *
 * Quien subtitula piensa en fotogramas, no en milisegundos: «pegar al corte si está a menos de doce
 * fotogramas» se lee igual sobre cualquier material, mientras que 480 ms son doce fotogramas a 25 fps
 * y algo más de catorce a 30. Por eso la preferencia se guarda en fotogramas y la cadencia del medio
 * la traduce aquí, en un solo sitio y sin tocar nada.
 *
 * Sin cadencia usable se asume 25 y la interfaz lo dice en su texto: quedarse sin imán porque el
 * contenedor no declaró la cadencia sería peor que un imán unos milisegundos más ancho o más
 * estrecho de lo pedido. Se reutiliza `isUsableFrameRate` en vez de escribir aquí otra idea de qué
 * es una cadencia válida, porque dos definiciones de lo mismo acaban divergiendo.
 *
 * Los fotogramas se recortan al rango del estudio, así que un negativo acaba en cero —el mínimo del
 * rango— y cero significa apagado, que es lo que el propio deslizador ofrece en su extremo. Sólo un
 * valor **no finito** vuelve al de fábrica, porque ahí no hay nada que recortar y dejar el imán en
 * un estado indefinido sería peor que devolverlo al que el usuario conoce.
 */
export function shotSnapToleranceMs(frames: number, fps: number | null | undefined): number {
  const requested = Number.isFinite(frames) ? frames : DEFAULT_SHOT_SNAP_FRAMES;
  const usableFrames = Math.min(
    SHOT_SNAP_FRAME_RANGE.maximum,
    Math.max(SHOT_SNAP_FRAME_RANGE.minimum, requested)
  );
  const rate = isUsableFrameRate(fps) ? fps : SHOT_SNAP_FALLBACK_FPS;
  return Math.round(usableFrames * 1_000 / rate);
}

/**
 * Un grupo de imanes con su propia tolerancia.
 *
 * `nearestSnap` recorre varios grupos porque los candidatos no se miden igual: el borde del cue
 * vecino se imanta con la tolerancia del arrastre —unos píxeles traducidos a milisegundos, así que
 * depende del zoom— y el corte de plano con la que eligió quien subtitula, en fotogramas. Con una
 * sola lista y una sola tolerancia habría que sacrificar una de las dos.
 *
 * Los cortes viajan como el arreglo que ya tiene la interfaz, sin copiarlo: una película larga pasa
 * del millar y esto se recalcula en cada pulso del mouse mientras se arrastra un cue.
 */
interface StudioSnapGroup {
  readonly atMs: readonly number[];
  readonly withinMs: number;
}

function nearestSnap(value: number, groups: readonly StudioSnapGroup[]): number {
  let nearest = value;
  let distance = Number.POSITIVE_INFINITY;
  for (const group of groups) {
    for (const candidate of group.atMs) {
      const candidateDistance = Math.abs(candidate - value);
      if (candidateDistance <= group.withinMs && candidateDistance < distance) {
        nearest = candidate;
        distance = candidateDistance;
      }
    }
  }
  return nearest;
}

/**
 * Los imanes de un borde: primero el del cue vecino y detrás los cortes de plano.
 *
 * El orden decide los empates, porque `nearestSnap` conserva el primero que encuentra a esa
 * distancia. El vecino va delante a propósito: con la lista de cortes vacía —o con el imán de
 * cortes apagado— el editor tiene que comportarse exactamente como antes de que los cortes
 * existieran, y eso incluye los empates.
 *
 * Una tolerancia de cero fotogramas quita el grupo entero en vez de dejarlo con ventana cero, y eso
 * no es lo mismo aunque lo parezca: un corte que cayera justo encima del borde no lo movería, pero
 * ganaría la carrera por distancia cero y dejaría sin imantar al cue vecino, que sí lo habría movido.
 * Quien pone la tolerancia en cero está apagando el imán de cortes, no pidiendo que enganche sólo en
 * el milisegundo exacto.
 */
function snapGroups(
  boundaryMs: number,
  boundaryToleranceMs: number,
  shotsMs: readonly number[],
  shotToleranceMs: number
): readonly StudioSnapGroup[] {
  const boundary: StudioSnapGroup = { atMs: [boundaryMs], withinMs: boundaryToleranceMs };
  if (shotsMs.length === 0 || !(shotToleranceMs > 0)) return [boundary];
  return [boundary, { atMs: shotsMs, withinMs: shotToleranceMs }];
}

/**
 * Separación que el editor abre de verdad entre dos cues.
 *
 * Suelo de 1 ms porque dos cues que comparten un milisegundo se solapan para cualquier reproductor;
 * igual que en el compositor, `minGapMs: 0` significa «sin exigencia editorial», no «pegados».
 */
function effectiveGap(minGapMs: number): number {
  return Number.isFinite(minGapMs) ? Math.max(1, Math.round(minGapMs)) : 1;
}

/**
 * Hasta dónde puede retroceder el IN de un cue.
 *
 * El tope es la separación mínima con el cue anterior, no el milisegundo estructural: si el editor
 * dejara arrastrar hasta pegarlos, empujaría al usuario justo al estado que la propia regla marca
 * como defecto y le pediría luego deshacerlo. Cuando esa separación no cabe —el cue se quedaría sin
 * duración— se vuelve al tope estructural: romper el cue sería peor que un hueco corto, que además
 * queda señalado con `short_gap`.
 */
export function studioCueStartFloor(
  cues: readonly StudioCueTiming[],
  cueIndex: number,
  minGapMs: number
): number {
  const cue = cues[cueIndex];
  const previous = cues[cueIndex - 1];
  if (!cue || !previous) return 0;
  const editorial = previous.endMs + effectiveGap(minGapMs);
  return editorial <= cue.endMs - 1 ? editorial : previous.endMs + 1;
}

/** Simétrico de `studioCueStartFloor` para el OUT. */
export function studioCueEndCeiling(
  cues: readonly StudioCueTiming[],
  cueIndex: number,
  durationMs: number,
  minGapMs: number
): number {
  const cue = cues[cueIndex];
  const next = cues[cueIndex + 1];
  if (!cue || !next) return durationMs;
  const editorial = next.startMs - effectiveGap(minGapMs);
  return editorial >= cue.startMs + 1 ? editorial : next.startMs - 1;
}

/**
 * Aplica al cue el arrastre del editor: mover, correr el IN o correr el OUT.
 *
 * `shotsMs` y `shotSnapThresholdMs` llegan al final y son opcionales porque el imán de cortes se
 * **suma** a los candidatos que ya había: sin cortes detectados, o con el interruptor apagado, la
 * lista vuelve a ser la de siempre y el resultado es idéntico al de antes de que existieran. Eso es
 * criterio de aceptación y tiene prueba propia en `tests/shots-snap.test.ts`.
 *
 * Lo que sale del imán vuelve a pasar por `studioCueStartFloor` y `studioCueEndCeiling`, así que un
 * corte que caiga encima del cue vecino se recorta ahí: la separación mínima se respeta sola y no
 * hay que volver a comprobarla aquí.
 */
export function editStudioCueTiming(
  cues: readonly StudioCueTiming[],
  cueIndex: number,
  mode: StudioCueTimingEdit,
  deltaMs: number,
  durationMs: number,
  snap: boolean,
  snapThresholdMs: number,
  minGapMs: number,
  shotsMs: readonly number[] = [],
  shotSnapThresholdMs = 0
): StudioCueTiming {
  const cue = cues[cueIndex];
  if (!cue || !Number.isFinite(deltaMs) || durationMs <= 0) {
    return cue ? { ...cue } : { startMs: 0, endMs: 1 };
  }
  const requestedDelta = Math.round(deltaMs);

  if (mode === "start") {
    const previousBoundary = studioCueStartFloor(cues, cueIndex, minGapMs);
    const requested = cue.startMs + requestedDelta;
    const snapped = snap
      ? nearestSnap(requested, snapGroups(previousBoundary, snapThresholdMs, shotsMs, shotSnapThresholdMs))
      : requested;
    return {
      startMs: Math.max(previousBoundary, Math.min(cue.endMs - 1, snapped)),
      endMs: cue.endMs
    };
  }
  if (mode === "end") {
    const nextBoundary = studioCueEndCeiling(cues, cueIndex, durationMs, minGapMs);
    const requested = cue.endMs + requestedDelta;
    const snapped = snap
      ? nearestSnap(requested, snapGroups(nextBoundary, snapThresholdMs, shotsMs, shotSnapThresholdMs))
      : requested;
    return {
      startMs: cue.startMs,
      endMs: Math.min(nextBoundary, Math.max(cue.startMs + 1, snapped))
    };
  }

  const cueDuration = cue.endMs - cue.startMs;
  const gap = effectiveGap(minGapMs);
  const structuralPrevious = cueIndex === 0 ? 0 : cues[cueIndex - 1]!.endMs + 1;
  const structuralNext = cueIndex === cues.length - 1 ? durationMs : cues[cueIndex + 1]!.startMs - 1;
  const editorialPrevious = cueIndex === 0 ? 0 : cues[cueIndex - 1]!.endMs + gap;
  const editorialNext = cueIndex === cues.length - 1 ? durationMs : cues[cueIndex + 1]!.startMs - gap;
  // Al mover se conserva la duración, así que la separación se exige sólo si el cue cabe entre las
  // dos: forzarla sin sitio lo empujaría sobre el cue siguiente, que es peor que el hueco corto.
  const fits = editorialPrevious + cueDuration <= editorialNext;
  const previousBoundary = fits ? editorialPrevious : structuralPrevious;
  const nextBoundary = fits ? editorialNext : structuralNext;
  let startMs = Math.max(previousBoundary, Math.min(nextBoundary - cueDuration, cue.startMs + requestedDelta));
  let endMs = startMs + cueDuration;
  if (snap) {
    const snapStart = nearestSnap(startMs, snapGroups(previousBoundary, snapThresholdMs, shotsMs, shotSnapThresholdMs));
    const snapEnd = nearestSnap(endMs, snapGroups(nextBoundary, snapThresholdMs, shotsMs, shotSnapThresholdMs));
    const startDistance = snapStart === startMs ? Number.POSITIVE_INFINITY : Math.abs(snapStart - startMs);
    const endDistance = snapEnd === endMs ? Number.POSITIVE_INFINITY : Math.abs(snapEnd - endMs);
    // Al mover, el resultado del imán se vuelve a recortar contra las cotas: un corte de plano puede
    // caer detrás del cue anterior o delante del siguiente, y pegarse a él rompería la separación
    // que el arrastre ya había respetado. Con la lista de cortes vacía esto no cambia nada, porque
    // entonces el único candidato es la propia cota y recortarla contra sí misma la devuelve igual.
    if (startDistance <= endDistance) {
      startMs = Math.max(previousBoundary, Math.min(nextBoundary - cueDuration, snapStart));
      endMs = startMs + cueDuration;
    } else if (endDistance < Number.POSITIVE_INFINITY) {
      endMs = Math.min(nextBoundary, Math.max(previousBoundary + cueDuration, snapEnd));
      startMs = endMs - cueDuration;
    }
  }
  return { startMs, endMs };
}
