import type { WordTiming } from "../../provider-contracts/src/index.js";
import { SPEECH_TOLERANCE_MS, wordsOutsideSpeech } from "../../benchmark-core/src/index.js";

/**
 * Pistas editoriales sobre los cues: sospechas, no fallos (P1-03).
 *
 * ## La distinción que ordena todo el módulo
 *
 * Un `QcIssue` de `validateCues` es un **hecho** sobre el archivo: que un cue dure 3,2 s a 22 cps se
 * verifica con una regla y se comprueba dos veces con el mismo resultado. Lo de aquí abajo es otra
 * cosa: que unas palabras caigan fuera del habla que detectó el VAD es un **indicio** de que algo se
 * torció, y también puede ser un detector equivocándose con una respiración o con música de fondo.
 * Que una palabra venga con 0,42 de confianza no significa que esté mal escrita; significa que el
 * motor no las tiene todas consigo.
 *
 * Presentar las dos cosas con el mismo vocabulario es exactamente el «falso error presentado como
 * definitivo» que la aceptación de P1-03 prohíbe. Por eso la separación es **estructural y no
 * cosmética**, y se nota en tres sitios:
 *
 * 1. **Una pista no tiene severidad. Ninguna.** No es un olvido ni un campo que falte por rellenar:
 *    lo que no existe no se puede pintar con el vocabulario del fallo. Si `EditorialHint` tuviera un
 *    `severity`, tarde o temprano alguien lo pondría en `"error"` y la interfaz enseñaría una
 *    sospecha con las mismas letras rojas que un incumplimiento medido. Quitar el campo es lo que
 *    hace que esa regresión sea imposible en vez de improbable. **No lo añadas para «completar» el
 *    tipo.**
 * 2. Una pista **no entra** en `QC_WARNING_CODES`, ni en `DELIVERY_BLOCKING_WARNING_CODES`, ni en el
 *    reporte de QC, ni en el `.qa.json`. Este módulo no importa ninguna de esas listas ni las toca.
 * 3. El texto de una pista se escribe como observación —«estas palabras caen fuera del habla
 *    detectada»—, nunca como veredicto —«error de sincronización»—. Eso lo cumple la interfaz, pero
 *    empieza aquí: lo único que se publica son cuántas palabras, el peor valor y una muestra.
 *
 * ## El espejo: nunca un «todo bien» falso
 *
 * Lo contrario de un error inventado es un parte de buena salud inventado, y miente igual. Si el
 * panel dijera «ninguna palabra con baja confianza» sobre un resultado del motor local —que **no
 * mide confianza en absoluto**— estaría afirmando algo que nadie ha comprobado.
 *
 * Por eso cada carril reporta uno de **tres** estados y no de dos, y el tipo obliga a distinguirlos:
 * `clean` es «se midió y no hay nada», `flagged` es «se midió y hay pistas» y `not-measured` es «la
 * señal no existe en este resultado». Los tres son respuestas distintas y la interfaz las dice con
 * palabras distintas.
 *
 * Y no es un caso raro: medido sobre los ficheros del repositorio, **cada motor da exactamente una de
 * las dos señales y ninguno da las dos**. El motor local trae `speechIntervals` y ni una sola
 * confianza; Azure trae las confianzas y ningún intervalo de habla. O sea que `not-measured` es el
 * estado normal de un carril en cualquier resultado real, no la excepción.
 *
 * ## Por qué «fuera del habla» se importa en vez de escribirse
 *
 * `wordsOutsideSpeech` ya vive en `benchmark-core` y es la definición que usa el banco de pruebas
 * —incluida su tolerancia de 150 ms—. Escribir aquí una segunda acabaría con dos respuestas
 * distintas a la misma pregunta y una de las dos contradiría al informe de benchmark, sin que nada
 * fallara al construir. Se importa aquélla a propósito.
 *
 * **Y eso tiene un precio que conviene saber: `benchmark-core` importa `node:fs/promises` y
 * `node:path` para escribir su informe, así que este módulo es el primero de `subtitle-core` que
 * arrastra Node.** No lo importes desde `apps/ui`: el renderer se empaqueta con Vite y un `node:fs`
 * rompe la compilación. No hace falta, además, porque las pistas viajan ya calculadas dentro de
 * `DesktopStudioDocument`. Si algún día el renderer las necesitara calcular, lo que hay que mover es
 * `wordsOutsideSpeech` a un módulo puro, no duplicarla.
 */

/** Lo que una pista puede señalar. Deliberadamente corto, y sin severidad. */
export const EDITORIAL_HINT_KINDS = ["low_confidence", "over_silence"] as const;
export type EditorialHintKind = (typeof EDITORIAL_HINT_KINDS)[number];

/**
 * Qué se sabe de un carril. Son tres y no dos porque «no se pudo medir» no es «está limpio»: ver la
 * cabecera del módulo.
 */
export type EditorialLaneState = "clean" | "flagged" | "not-measured";

/**
 * Una sospecha sobre un cue. **No lleva severidad, y es a propósito**: lo que no existe no se puede
 * pintar como si fuera un fallo.
 */
export interface EditorialHint {
  kind: EditorialHintKind;
  /** Cuántas palabras del cue la disparan. */
  words: number;
  /** El peor valor observado: la confianza más baja, o los ms más lejos del habla. */
  worst: number;
  /** Las palabras señaladas, para poder enseñarlas. Como máximo `MAXIMUM_HINT_SAMPLES`. */
  sample: string[];
}

export interface EditorialLane {
  /**
   * Cues que quedaron fuera de la medición, y por eso este campo existe.
   *
   * Sin él, un archivo con un solo cue revisable y quinientos escritos a mano devolvía `clean`, y
   * `clean` se enseña como «se midió todo y no salió nada». Es cierto que no se encontró nada y es
   * falso que se mirara el archivo: la primera mitad de la frase no puede sostener a la segunda.
   * Con el número delante, la interfaz puede decir sobre cuánto habla.
   */
  skipped: number;
  /**
   * Palabras señaladas que no caen dentro de ningún cue.
   *
   * No pueden enseñarse en ninguna fila —el filtro «con observaciones» las dejaría apuntando a
   * nada— pero **se midieron y salieron**. Descartarlas sin contarlas dejaba el carril en `clean`
   * sobre un archivo donde el motor sí había dudado, que es la misma mentira que `skipped` evita un
   * nivel más arriba. El estado sigue resumiendo los cues, porque es lo que se entrega; este número
   * está para que nadie afirme que no salió nada.
   */
  unplaced: number;
  kind: EditorialHintKind;
  state: EditorialLaneState;
  /** Cuántos cues llevan esta pista. Cero cuando el estado no es `flagged`. */
  cues: number;
}

export interface EditorialReview {
  /** Una entrada por cue, en el mismo orden. Vacía cuando ese cue no tiene ninguna. */
  perCue: EditorialHint[][];
  /** Un carril por tipo, siempre los dos, cada uno con su estado. */
  lanes: EditorialLane[];
}

export interface EditorialOptions {
  /** Por debajo de esto una palabra se señala. Ver «umbrales». */
  confidenceBelow?: number;
  /** Cuánto puede alejarse una palabra del habla detectada antes de señalarla, en ms. */
  silenceToleranceMs?: number;
}

/**
 * Umbral de confianza de fábrica.
 *
 * **No está calibrado, y eso se dice aquí en vez de fingir una medición**: no hay corpus en este
 * repositorio con el que averiguar dónde empieza lo dudoso. Es un punto de partida conservador para
 * una señal que hoy sólo produce Azure, y por eso es una opción y no una constante enterrada: cuando
 * haya material real se mueve sin tocar el código.
 *
 * La única cifra real disponible es la del fixture de Azure —0,94 en las 19 palabras—, y eso sirve
 * para comprobar que un resultado bueno **no** se señala, no para saber dónde empieza lo malo.
 */
export const DEFAULT_CONFIDENCE_BELOW = 0.6;

/**
 * Tolerancia de fábrica para «fuera del habla», en ms.
 *
 * **Es literalmente la de `wordsOutsideSpeech`, no una copia con el mismo valor.** Antes eran dos
 * cifras independientes que hoy coincidían, y bastaba con que alguien afinara una para que el banco
 * de pruebas y el estudio contestaran distinto a la misma pregunta sobre el mismo archivo.
 */
export const DEFAULT_SILENCE_TOLERANCE_MS = SPEECH_TOLERANCE_MS;

/**
 * Cuántas palabras se enseñan de un cue señalado.
 *
 * Enseñar la lista entera de un cue largo llena la pantalla sin decir más de lo que dicen cinco; el
 * número de verdad va en `words`, que sí las cuenta todas.
 */
export const MAXIMUM_HINT_SAMPLES = 5;

/**
 * La confianza de una palabra, o `null` si no trae ninguna.
 *
 * Existe para no escribir `if (word.confidence)`, que trataría una confianza de **0** —la peor
 * posible, la que más urge señalar— como si la palabra no trajera medida.
 */
function confidenceOf(word: WordTiming): number | null {
  return typeof word.confidence === "number" && Number.isFinite(word.confidence) ? word.confidence : null;
}

/**
 * A cuántos ms del habla más cercana queda una palabra; 0 si la toca o la solapa.
 *
 * Es la distancia que corresponde al criterio de `wordsOutsideSpeech`: aquella función considera que
 * una palabra está fuera cuando no solapa ningún intervalo ensanchado por la tolerancia, o sea
 * exactamente cuando esta distancia supera la tolerancia. Calcularla de otro modo haría que `worst`
 * contradijera a la propia lista de palabras señaladas.
 *
 * **Sin ningún intervalo devuelve 0 y no es un descuido**: cuando el VAD no detectó habla en ninguna
 * parte no hay borde contra el que medir una distancia. La pista sigue siendo cierta —esas palabras
 * caen fuera del habla detectada, que es ninguna— y lo que informa entonces es `words`, no `worst`.
 */
function distanceToSpeechMs(word: WordTiming, intervals: readonly { startMs: number; endMs: number }[]): number {
  let nearest: number | null = null;
  for (const interval of intervals) {
    const gap = Math.max(0, interval.startMs - word.endMs, word.startMs - interval.endMs);
    if (nearest === null || gap < nearest) nearest = gap;
  }
  return nearest ?? 0;
}

/**
 * En qué cue cae una palabra, decidido por su **punto medio**, o -1 si no cae en ninguno.
 *
 * Es el mismo criterio que `insideFrozen` en `recompose.ts`, y tiene que serlo: si el estudio
 * repartiera las palabras de una manera y la recomposición de otra, una palabra señalada aparecería
 * bajo un cue y se recompondría dentro de otro. Una palabra a caballo del borde va a un sitio o al
 * otro, nunca a los dos.
 */
function cueOfWord(word: WordTiming, cues: readonly { startMs: number; endMs: number }[]): number {
  const middle = (word.startMs + word.endMs) / 2;
  return cues.findIndex((cue) => middle >= cue.startMs && middle <= cue.endMs);
}

/** Una palabra señalada junto al número que la señaló: su confianza, o sus ms fuera del habla. */
interface FlaggedWord {
  word: WordTiming;
  value: number;
}

/**
 * Revisa los cues y devuelve las sospechas, nunca veredictos.
 *
 * `speechIntervals` distingue tres cosas y las tres importan: `null` es «este motor no da la señal»
 * y deja el carril en `not-measured`; una lista con intervalos es la medición normal; y una lista
 * **vacía** es una medición de verdad que dice que no se detectó habla en ninguna parte, así que
 * todas las palabras quedan fuera. Vacío no es lo mismo que ausente y aquí no se confunden.
 *
 * Del lado de la confianza el criterio equivalente es «¿la trae alguna palabra?»: el motor local no
 * produce ninguna, y decir «ninguna palabra con baja confianza» sobre ese resultado sería un parte
 * de buena salud sobre algo que nadie midió.
 */
export function reviewEditorially(
  cues: readonly { startMs: number; endMs: number }[],
  words: readonly WordTiming[],
  speechIntervals: readonly { startMs: number; endMs: number }[] | null,
  options?: EditorialOptions
): EditorialReview {
  const confidenceBelow = options?.confidenceBelow ?? DEFAULT_CONFIDENCE_BELOW;
  const silenceToleranceMs = options?.silenceToleranceMs ?? DEFAULT_SILENCE_TOLERANCE_MS;

  // La señal de confianza existe si la trae AL MENOS UNA palabra. Con cero palabras tampoco se midió
  // nada, y por eso este mismo `some` deja el carril en `not-measured` sobre un resultado vacío.
  const confidenceMeasured = words.some((word) => confidenceOf(word) !== null);
  const flaggedConfidence: FlaggedWord[] = [];
  if (confidenceMeasured) {
    for (const word of words) {
      const confidence = confidenceOf(word);
      // Una palabra sin confianza dentro de un resultado que sí la trae no se señala ni se da por
      // buena: no hay nada que comparar con el umbral.
      if (confidence === null) continue;
      // Estrictamente **por debajo**: una palabra justo en el umbral no se señala. Con `<=`, poner
      // el umbral en 1 señalaría hasta las palabras perfectas.
      if (confidence < confidenceBelow) flaggedConfidence.push({ word, value: confidence });
    }
  }

  const silenceMeasured = speechIntervals !== null;
  const flaggedSilence: FlaggedWord[] = [];
  if (speechIntervals !== null) {
    // `wordsOutsideSpeech` filtra, así que devuelve las mismas referencias que entraron y el
    // conjunto sirve para reconocerlas sin volver a decidir qué es estar fuera del habla.
    const outside = new Set(wordsOutsideSpeech([...words], [...speechIntervals], silenceToleranceMs));
    for (const word of words) {
      if (outside.has(word)) flaggedSilence.push({ word, value: distanceToSpeechMs(word, speechIntervals) });
    }
  }

  const perCue: EditorialHint[][] = cues.map(() => []);
  const lanes: EditorialLane[] = [];

  for (const kind of EDITORIAL_HINT_KINDS) {
    const measured = kind === "low_confidence" ? confidenceMeasured : silenceMeasured;
    if (!measured) {
      lanes.push({ kind, state: "not-measured", cues: 0, skipped: 0, unplaced: 0 });
      continue;
    }

    const flagged = kind === "low_confidence" ? flaggedConfidence : flaggedSilence;
    // En confianza el peor valor es el más bajo; en silencio, el más alto. Es el mismo campo `worst`
    // leído en dos direcciones, y por eso el sentido se decide aquí y no en quien lo pinta.
    const worstIsLowest = kind === "low_confidence";

    let flaggedCues = 0;
    let unplaced = 0;
    for (const { word, value } of flagged) {
      const index = cueOfWord(word, cues);
      // Una palabra que no cae en ningún cue no se puede enseñar en ninguna fila, así que no suma
      // al recuento de cues; pero **sí se cuenta aparte**. Descartarla del todo dejaba el carril en
      // `clean` sobre un archivo donde el motor había dudado, y `clean` se lee como «no salió nada».
      if (index < 0) {
        unplaced += 1;
        continue;
      }
      const bucket = perCue[index];
      if (!bucket) continue;
      const existing = bucket.find((hint) => hint.kind === kind);
      if (!existing) {
        flaggedCues += 1;
        bucket.push({ kind, words: 1, worst: value, sample: [word.text] });
        continue;
      }
      existing.words += 1;
      if (worstIsLowest ? value < existing.worst : value > existing.worst) existing.worst = value;
      if (existing.sample.length < MAXIMUM_HINT_SAMPLES) existing.sample.push(word.text);
    }

    // `skipped` lo rellena quien sabe qué cues quedaron fuera del reparto: aquí sólo llegan los
    // revisables, así que desde el núcleo siempre es cero. Ver `editorialReviewFor`.
    lanes.push({ kind, state: flaggedCues > 0 ? "flagged" : "clean", cues: flaggedCues, skipped: 0, unplaced });
  }

  // Dentro de un cue las pistas salen en el orden de `EDITORIAL_HINT_KINDS`, porque se recorren en
  // ese orden. Que sea estable importa: la interfaz las enumera y no debe bailar entre ejecuciones.
  return { perCue, lanes };
}
