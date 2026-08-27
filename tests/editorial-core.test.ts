import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import test from "node:test";
import {
  EDITORIAL_HINT_KINDS,
  MAXIMUM_HINT_SAMPLES,
  reviewEditorially,
  type EditorialHintKind,
  type EditorialLane,
  type EditorialReview
} from "../packages/subtitle-core/src/editorial.js";
import { composeSubtitles, DEFAULT_SUBTITLE_CONFIG } from "../packages/subtitle-core/src/index.js";
import type { TranscriptionResult, WordTiming } from "../packages/provider-contracts/src/index.js";

/**
 * Las pruebas del núcleo de pistas editoriales (P1-03).
 *
 * Lo que se vigila aquí no es sólo que cuente bien, sino las dos afirmaciones que la aceptación
 * prohíbe: **un fallo que no existe** y **un «todo bien» sobre algo que nadie midió**. De ahí que
 * casi todas las pruebas de abajo comparen contra `not-measured` y no sólo contra el recuento.
 */

/** Una palabra; sin `confidence` cuando no se pasa, que es lo que devuelve el motor local. */
function word(text: string, startMs: number, endMs: number, confidence?: number): WordTiming {
  return confidence === undefined ? { text, startMs, endMs } : { text, startMs, endMs, confidence };
}

function lane(review: EditorialReview, kind: EditorialHintKind): EditorialLane {
  const found = review.lanes.find((entry) => entry.kind === kind);
  assert.ok(found, `el carril ${kind} tiene que estar siempre, aunque no se haya podido medir`);
  return found;
}

/** Un cue por segundo, que es suficiente para repartir palabras sin depender del compositor. */
const CUES = [
  { startMs: 0, endMs: 1_000 },
  { startMs: 1_001, endMs: 2_000 },
  { startMs: 2_001, endMs: 3_000 }
];

async function fixture(name: string): Promise<TranscriptionResult> {
  return JSON.parse(await readFile(resolve(`tests/fixtures/${name}`), "utf8")) as TranscriptionResult;
}

test("los dos carriles están siempre, en el orden del catálogo", () => {
  const review = reviewEditorially(CUES, [], null);
  assert.deepEqual(review.lanes.map((entry) => entry.kind), [...EDITORIAL_HINT_KINDS]);
  assert.equal(review.perCue.length, CUES.length);
});

/* ------------------------------------------------------------------------------------------------
 * Los ficheros reales: cada motor da una señal y ninguno da las dos.
 * ---------------------------------------------------------------------------------------------- */

test("motor local: la confianza no se midió y el silencio sale limpio", async () => {
  const local = await fixture("local.normalized.json");
  const config = { ...DEFAULT_SUBTITLE_CONFIG, mediaDurationMs: 600_000 };
  const cues = composeSubtitles(local.words, config).cues;
  const review = reviewEditorially(cues, local.words, local.speechIntervals ?? null);

  // El worker local no produce ni una sola confianza, así que decir «ninguna palabra dudosa» sería
  // un parte de buena salud sobre algo que nadie midió.
  assert.equal(lane(review, "low_confidence").state, "not-measured");
  assert.equal(lane(review, "low_confidence").cues, 0);
  // Sí trae `speechIntervals`, y ninguna de las 19 palabras cae fuera: eso sí es «limpio».
  assert.equal(lane(review, "over_silence").state, "clean");
  assert.equal(lane(review, "over_silence").cues, 0);
  assert.deepEqual(review.perCue.flat(), []);
});

test("Azure: la confianza sale limpia y el silencio no se midió", async () => {
  const azure = await fixture("azure.normalized.json");
  const config = { ...DEFAULT_SUBTITLE_CONFIG, mediaDurationMs: 600_000 };
  const cues = composeSubtitles(azure.words, config).cues;
  // El contrato de P1-03 dice «0,94 en las 19» y el fichero trae dos valores, uno por segmento: 0,94
  // en las siete primeras y 0,91 en las doce restantes. Cambia la cifra, no la conclusión —las dos
  // están muy por encima de 0,6—, y se ancla aquí para que se note si el fixture se toca.
  const confianzas = [...new Set(azure.words.map((entry) => entry.confidence))].sort();
  assert.deepEqual(confianzas, [0.91, 0.94]);
  assert.equal(azure.words.length, 19);

  const review = reviewEditorially(cues, azure.words, azure.speechIntervals ?? null);
  // Un resultado bueno no se señala.
  assert.equal(lane(review, "low_confidence").state, "clean");
  // Azure no manda intervalos de habla; el carril no puede opinar.
  assert.equal(lane(review, "over_silence").state, "not-measured");
  assert.deepEqual(review.perCue.flat(), []);
});

/* ------------------------------------------------------------------------------------------------
 * Carril de confianza: los tres estados y el umbral.
 * ---------------------------------------------------------------------------------------------- */

test("sin ninguna confianza el carril es `not-measured`, nunca `clean`", () => {
  const review = reviewEditorially(CUES, [word("hola", 100, 400), word("mundo", 500, 900)], null);
  assert.equal(lane(review, "low_confidence").state, "not-measured");
});

test("basta una palabra con confianza para que el carril se pueda medir", () => {
  const words = [word("hola", 100, 400), word("mundo", 500, 900, 0.9)];
  const review = reviewEditorially(CUES, words, null);
  // Se midió y no hay nada por debajo del umbral: eso es `clean`, y es distinto de no haber mirado.
  assert.equal(lane(review, "low_confidence").state, "clean");
  assert.equal(lane(review, "low_confidence").cues, 0);
});

test("una palabra justo en el umbral no se señala; por debajo sí", () => {
  const justo = reviewEditorially(CUES, [word("justo", 100, 400, 0.6)], null, { confidenceBelow: 0.6 });
  assert.equal(lane(justo, "low_confidence").state, "clean");

  const debajo = reviewEditorially(CUES, [word("debajo", 100, 400, 0.59)], null, { confidenceBelow: 0.6 });
  assert.equal(lane(debajo, "low_confidence").state, "flagged");
  assert.equal(lane(debajo, "low_confidence").cues, 1);
});

test("confianza 0 se señala y confianza 1 no", () => {
  // Es la trampa clásica: con `if (word.confidence)` el cero —la peor medida posible— se leería como
  // «esta palabra no trae confianza» y se colaría sin señalar.
  const words = [word("cero", 100, 400, 0), word("uno", 1_100, 1_400, 1)];
  const review = reviewEditorially(CUES, words, null);
  assert.equal(lane(review, "low_confidence").state, "flagged");
  assert.equal(lane(review, "low_confidence").cues, 1);
  assert.deepEqual(review.perCue[0]?.map((hint) => hint.sample), [["cero"]]);
  assert.deepEqual(review.perCue[1], []);
});

test("`worst` es la confianza más baja del cue, no la última vista", () => {
  const words = [word("a", 100, 200, 0.5), word("b", 300, 400, 0.2), word("c", 500, 600, 0.4)];
  const review = reviewEditorially(CUES, words, null);
  const hint = review.perCue[0]?.[0];
  assert.ok(hint, "el primer cue tiene que llevar la pista");
  assert.equal(hint.kind, "low_confidence");
  assert.equal(hint.words, 3);
  assert.equal(hint.worst, 0.2);
});

test("una palabra sin confianza dentro de un resultado que sí la trae no se señala ni se da por buena", () => {
  const words = [word("medida", 100, 400, 0.9), word("muda", 500, 900)];
  const review = reviewEditorially(CUES, words, null);
  assert.equal(lane(review, "low_confidence").state, "clean");
  assert.deepEqual(review.perCue.flat(), []);
});

/* ------------------------------------------------------------------------------------------------
 * Carril de silencio: los tres estados, y que la lista vacía no es la lista ausente.
 * ---------------------------------------------------------------------------------------------- */

test("sin `speechIntervals` el carril es `not-measured`", () => {
  const review = reviewEditorially(CUES, [word("hola", 100, 400)], null);
  assert.equal(lane(review, "over_silence").state, "not-measured");
  assert.equal(lane(review, "over_silence").cues, 0);
});

test("con habla que cubre las palabras el carril sale `clean`", () => {
  const words = [word("hola", 100, 400), word("mundo", 1_100, 1_400)];
  const review = reviewEditorially(CUES, words, [{ startMs: 0, endMs: 2_000 }]);
  assert.equal(lane(review, "over_silence").state, "clean");
  assert.deepEqual(review.perCue.flat(), []);
});

test("`speechIntervals` vacío sí se midió: no hubo habla y todas las palabras quedan fuera", () => {
  // Vacío y ausente son cosas distintas y aquí no se confunden: una lista vacía es un VAD que corrió
  // y no encontró voz en ninguna parte, y eso es una medición, no una ausencia de medición.
  const words = [word("hola", 100, 400), word("mundo", 1_100, 1_400)];
  const review = reviewEditorially(CUES, words, []);
  assert.equal(lane(review, "over_silence").state, "flagged");
  assert.equal(lane(review, "over_silence").cues, 2);
  const hint = review.perCue[0]?.[0];
  assert.ok(hint, "el primer cue tiene que llevar la pista");
  // Sin un solo intervalo no hay borde contra el que medir distancia: `worst` queda en 0 a propósito
  // y lo que informa es `words`.
  assert.equal(hint.worst, 0);
  assert.equal(hint.words, 1);
});

test("una palabra lejos del habla se señala y `worst` son los ms más lejos", () => {
  const words = [word("dentro", 100, 400), word("fantasma", 1_500, 1_700), word("lejos", 2_100, 2_300)];
  const review = reviewEditorially(CUES, words, [{ startMs: 0, endMs: 1_000 }]);
  assert.equal(lane(review, "over_silence").state, "flagged");
  assert.equal(lane(review, "over_silence").cues, 2);
  // «fantasma» empieza 500 ms después del final del habla; «lejos», 1.100 ms después.
  assert.equal(review.perCue[1]?.[0]?.worst, 500);
  assert.equal(review.perCue[2]?.[0]?.worst, 1_100);
});

test("la tolerancia es la misma que la del banco de pruebas y se puede mover", () => {
  // 100 ms fuera: dentro de los 150 de fábrica, así que no se señala.
  const words = [word("rozando", 1_100, 1_100 + 1)];
  const habla = [{ startMs: 0, endMs: 1_000 }];
  assert.equal(lane(reviewEditorially(CUES, words, habla), "over_silence").state, "clean");
  assert.equal(
    lane(reviewEditorially(CUES, words, habla, { silenceToleranceMs: 50 }), "over_silence").state,
    "flagged"
  );
});

/* ------------------------------------------------------------------------------------------------
 * Reparto de palabras a cues, y los bordes.
 * ---------------------------------------------------------------------------------------------- */

test("el punto medio decide el cue, igual que `insideFrozen`", () => {
  // La primera cae a caballo del borde con su punto medio en 1.000 (primer cue); la segunda lo tiene
  // en 1.050 (segundo cue). Ninguna se cuenta dos veces.
  const words = [word("borde", 900, 1_100, 0.1), word("siguiente", 950, 1_150, 0.1)];
  const review = reviewEditorially(CUES, words, null);
  assert.deepEqual(review.perCue[0]?.map((hint) => hint.sample), [["borde"]]);
  assert.deepEqual(review.perCue[1]?.map((hint) => hint.sample), [["siguiente"]]);
  assert.equal(lane(review, "low_confidence").cues, 2);
});

test("una palabra señalada que no cae en ningún cue no inventa una pista", () => {
  // El carril resume los cues, que es lo que se entrega; una pista bajo ningún cue dejaría el filtro
  // «con pistas» apuntando a nada. Decisión anotada en el informe de P1-03.
  const review = reviewEditorially(CUES, [word("huérfana", 50_000, 50_400, 0.1)], null);
  assert.equal(lane(review, "low_confidence").state, "clean");
  assert.equal(lane(review, "low_confidence").cues, 0);
  assert.deepEqual(review.perCue, [[], [], []]);
});

test("un cue sin palabras sale con la lista vacía y no estorba a los demás", () => {
  const words = [word("sola", 100, 400, 0.1)];
  const review = reviewEditorially(CUES, words, null);
  assert.equal(review.perCue.length, 3);
  assert.equal(review.perCue[0]?.length, 1);
  assert.deepEqual(review.perCue[1], []);
  assert.deepEqual(review.perCue[2], []);
});

test("sin cues no hay nada que revisar y los carriles siguen diciendo qué se midió", () => {
  const review = reviewEditorially([], [word("sola", 100, 400, 0.1)], []);
  assert.deepEqual(review.perCue, []);
  assert.equal(lane(review, "low_confidence").state, "clean");
  assert.equal(lane(review, "over_silence").state, "clean");
});

/* ------------------------------------------------------------------------------------------------
 * Muestra, forma de la pista y los dos carriles a la vez.
 * ---------------------------------------------------------------------------------------------- */

test("la muestra se corta en MAXIMUM_HINT_SAMPLES pero `words` las cuenta todas", () => {
  const words = Array.from({ length: 7 }, (unused, index) =>
    word(`p${index}`, index * 100, index * 100 + 80, 0.1)
  );
  const review = reviewEditorially([{ startMs: 0, endMs: 1_000 }], words, null);
  const hint = review.perCue[0]?.[0];
  assert.ok(hint, "las siete caen en el mismo cue");
  assert.equal(hint.words, 7);
  assert.equal(hint.sample.length, MAXIMUM_HINT_SAMPLES);
  assert.deepEqual(hint.sample, ["p0", "p1", "p2", "p3", "p4"]);
});

test("una pista no tiene severidad, y esta prueba está aquí para que siga sin tenerla", () => {
  // No es un campo que falte: lo que no existe no se puede pintar con el vocabulario del fallo. Si
  // alguien «completa» el tipo, esto se cae y hay que venir a leer por qué.
  const review = reviewEditorially(CUES, [word("dudosa", 100, 400, 0.1)], null);
  const hint = review.perCue[0]?.[0];
  assert.ok(hint, "el primer cue tiene que llevar la pista");
  assert.deepEqual(Object.keys(hint).sort(), ["kind", "sample", "words", "worst"]);
  // El carril sí ganó dos números —`skipped` y `unplaced`—, y ninguno de los dos es una severidad:
  // dicen sobre cuánto se midió, para que la interfaz no afirme «se midió todo» sobre medio archivo.
  for (const entry of review.lanes) {
    assert.deepEqual(Object.keys(entry).sort(), ["cues", "kind", "skipped", "state", "unplaced"]);
  }
});

test("un cue puede llevar las dos pistas, y salen en el orden del catálogo", () => {
  const words = [word("dudosa", 100, 400, 0.1)];
  const review = reviewEditorially(CUES, words, [{ startMs: 5_000, endMs: 6_000 }]);
  assert.deepEqual(review.perCue[0]?.map((hint) => hint.kind), ["low_confidence", "over_silence"]);
  assert.equal(lane(review, "low_confidence").state, "flagged");
  assert.equal(lane(review, "over_silence").state, "flagged");
});
