import { canWriteTtmlFrames } from "./delivery-ttml.js";
import { STL_FRAME_RATES } from "./delivery-stl.js";
import { isUsableFrameRate } from "./index.js";

/**
 * Qué formatos de entrega admite una cadencia — y cuáles no.
 *
 * **Vive en un módulo propio para que la interfaz y el proceso principal usen la misma respuesta.**
 * Es una pregunta sobre los formatos, no sobre el escritorio: si viviera en `export-job.ts`, el
 * renderer no podría importarla y acabaría con su propia copia de las reglas. Dos listas de reglas
 * para la misma pregunta divergen, y entonces la interfaz ofrece una casilla que la exportación
 * rechaza.
 *
 * Se responde **antes de transcribir**, que es el punto entero: enterarse de que EBU-STL no admite
 * 24 fps después de una hora de trabajo sería la peor forma de saberlo. La interfaz apaga con esto las
 * casillas imposibles, y la exportación vuelve a preguntarlo porque una casilla apagada no es una
 * garantía —la petición llega por un puente y el tipo describe lo que se espera, no lo que llega—.
 */
export interface DeliveryFormatSupport {
  /** Siempre: sin cadencia, TTML escribe los tiempos en reloj, que es TTML válido. */
  ttml: boolean;
  /** El perfil de Apple exige código de tiempo, así que exige una cadencia que se pueda escribir. */
  itt: boolean;
  /** EBU Tech 3264 define dos formatos de disco y nada más: STL25.01 y STL30.01. */
  stl: boolean;
  /** Siempre: ASS lleva sus tiempos en centésimas y no consulta la cadencia. */
  ass: boolean;
}

export function deliveryFormatsForFrameRate(frameRate: number | null | undefined): DeliveryFormatSupport {
  const usable = typeof frameRate === "number" && isUsableFrameRate(frameRate) ? frameRate : null;
  return {
    ttml: true,
    itt: usable !== null && canWriteTtmlFrames({ fps: usable }),
    /**
     * 24, 23,976 y 29,97 se rechazan a propósito en vez de mapearse a la más cercana: un archivo que
     * declara 30 sobre material a 29,97 se desincroniza casi dos segundos por hora, y esa decisión es
     * de quien entrega, no del programa.
     */
    stl: usable !== null && STL_FRAME_RATES.some((admitida) => admitida === usable),
    ass: true
  };
}
