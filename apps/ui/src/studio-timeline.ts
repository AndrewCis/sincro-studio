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

function nearestSnap(value: number, candidates: readonly number[], thresholdMs: number): number {
  let nearest = value;
  let distance = Math.max(0, thresholdMs) + 1;
  for (const candidate of candidates) {
    const candidateDistance = Math.abs(candidate - value);
    if (candidateDistance <= thresholdMs && candidateDistance < distance) {
      nearest = candidate;
      distance = candidateDistance;
    }
  }
  return nearest;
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

export function editStudioCueTiming(
  cues: readonly StudioCueTiming[],
  cueIndex: number,
  mode: StudioCueTimingEdit,
  deltaMs: number,
  durationMs: number,
  snap: boolean,
  snapThresholdMs: number,
  minGapMs: number
): StudioCueTiming {
  const cue = cues[cueIndex];
  if (!cue || !Number.isFinite(deltaMs) || durationMs <= 0) {
    return cue ? { ...cue } : { startMs: 0, endMs: 1 };
  }
  const requestedDelta = Math.round(deltaMs);

  if (mode === "start") {
    const previousBoundary = studioCueStartFloor(cues, cueIndex, minGapMs);
    const requested = cue.startMs + requestedDelta;
    const snapped = snap ? nearestSnap(requested, [previousBoundary], snapThresholdMs) : requested;
    return {
      startMs: Math.max(previousBoundary, Math.min(cue.endMs - 1, snapped)),
      endMs: cue.endMs
    };
  }
  if (mode === "end") {
    const nextBoundary = studioCueEndCeiling(cues, cueIndex, durationMs, minGapMs);
    const requested = cue.endMs + requestedDelta;
    const snapped = snap ? nearestSnap(requested, [nextBoundary], snapThresholdMs) : requested;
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
    const snapStart = nearestSnap(startMs, [previousBoundary], snapThresholdMs);
    const snapEnd = nearestSnap(endMs, [nextBoundary], snapThresholdMs);
    const startDistance = snapStart === startMs ? Number.POSITIVE_INFINITY : Math.abs(snapStart - startMs);
    const endDistance = snapEnd === endMs ? Number.POSITIVE_INFINITY : Math.abs(snapEnd - endMs);
    if (startDistance <= endDistance) {
      startMs = snapStart;
      endMs = startMs + cueDuration;
    } else if (endDistance < Number.POSITIVE_INFINITY) {
      endMs = snapEnd;
      startMs = endMs - cueDuration;
    }
  }
  return { startMs, endMs };
}
