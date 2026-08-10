import type { MediaInspection } from "../../../packages/media-core/src/index.js";
import {
  DEFAULT_SUBTITLE_CONFIG,
  resolveMinGap,
  type SubtitleConfig
} from "../../../packages/subtitle-core/src/index.js";
import type { StartLocalJobRequest } from "./contracts.js";

/**
 * Lo único que el compositor necesita de la petición. Se pide en trozos y no la petición entera
 * para que una prueba pueda armar el caso con cuatro campos en vez de con un trabajo completo.
 */
export type SubtitleJobRequest = Pick<
  StartLocalJobRequest,
  "charactersPerLine" | "maxLines" | "minGapMs" | "minGapMode" | "projectFrameRate"
>;

/**
 * Arma la configuración con la que se compone el archivo que se entrega. Función pura.
 *
 * Existe por un defecto concreto: la derivación de la separación (`resolveMinGap`) estaba probada,
 * pero **el punto donde su resultado llega al compositor no lo estaba**. Con el armado escrito a
 * mano dentro de cada trabajo, revertir una sola línea en `local-job.ts` dejaba la función sin
 * efecto —el usuario veía «83 ms» en pantalla y el SRT salía a 80— y la suite entera seguía en
 * verde. Es el mismo defecto que esta función existe para evitar, una capa más abajo.
 *
 * Se usa en la ruta local y en la de Azure porque la invariante 4 dice que el compositor es el
 * mismo para las dos; si la resolución de la separación no fuera también la misma, el compositor
 * sería el mismo pero compondría distinto, que es justo lo que la invariante prohíbe.
 *
 * La cadencia se lee de la **inspección del medio**, nunca de la petición: la petición sólo puede
 * forzar una cadencia distinta, y esa precedencia ya la decide `resolveMinGap`.
 */
export function subtitleConfigForJob(
  request: SubtitleJobRequest,
  inspection: Pick<MediaInspection, "frameRate">,
  mediaDurationMs: number
): SubtitleConfig {
  return {
    ...DEFAULT_SUBTITLE_CONFIG,
    maxCharactersPerLine: request.charactersPerLine,
    maxLines: request.maxLines,
    minGapMs: resolveMinGap({
      mode: request.minGapMode,
      projectFrameRate: request.projectFrameRate,
      minGapMs: request.minGapMs,
      mediaFrameRate: inspection.frameRate?.fps ?? null
    }).minGapMs,
    mediaDurationMs
  };
}
