import assert from "node:assert/strict";
import test from "node:test";
import {
  STUDIO_FILTERS,
  filterStudioCues,
  nextFilteredCue,
  type StudioFilter
} from "../apps/ui/src/studio-filter.js";

/**
 * Lo que se prueba aquí es el recorrido, no la interfaz. Dos cosas se comprueban una y otra vez
 * porque son las que se rompen al tocar esto:
 *
 * 1. El filtro **devuelve índices sobre los cues originales**. Si algún día alguien lo cambiara por
 *    una lista recortada de cues, los índices dejarían de servir para seleccionar y las pruebas de
 *    «pasa el tercero» pasarían igual. Por eso se afirman los índices exactos y no los conteos.
 * 2. Navegar **da la vuelta**, y con una sola coincidencia eso significa quedarse donde estás, no
 *    quedarte sin destino.
 */

/** Un documento de juguete: `reviewed` por posición, y avisos y pistas contados por posición. */
function documento(reviewed: readonly boolean[], issues: readonly number[], hints: readonly number[]) {
  return {
    cues: reviewed.map((valor) => ({ reviewed: valor })),
    // Sólo se mira `length`, así que basta con arreglos del tamaño correcto.
    issues: issues.map((cantidad) => new Array<string>(cantidad).fill("x")),
    hints: hints.map((cantidad) => new Array<string>(cantidad).fill("x"))
  };
}

test("«all» devuelve todos los índices en orden", () => {
  const { cues, issues, hints } = documento([true, false, true], [0, 2, 0], [1, 0, 0]);
  assert.deepEqual(filterStudioCues(cues, issues, hints, "all"), [0, 1, 2]);
});

test("cada filtro selecciona lo suyo, y avisos y pistas no se mezclan", () => {
  //        cue:            0      1      2      3
  const { cues, issues, hints } = documento(
    [true, false, true, false],
    [0, 1, 0, 0],
    [0, 0, 2, 0]
  );
  assert.deepEqual(filterStudioCues(cues, issues, hints, "unreviewed"), [1, 3]);
  assert.deepEqual(filterStudioCues(cues, issues, hints, "issues"), [1]);
  // El 2 tiene pistas y ningún aviso: si «hints» devolviera también el 1, una sospecha se estaría
  // contando como incumplimiento, que es lo que P1-03 prohíbe.
  assert.deepEqual(filterStudioCues(cues, issues, hints, "hints"), [2]);
});

test("un cue revisado con avisos sigue apareciendo en «issues»", () => {
  // Dar por bueno un cue no borra lo que la regla mide sobre él; sólo lo saca de «por revisar».
  const { cues, issues, hints } = documento([true], [3], [0]);
  assert.deepEqual(filterStudioCues(cues, issues, hints, "issues"), [0]);
  assert.deepEqual(filterStudioCues(cues, issues, hints, "unreviewed"), []);
});

test("con la lista de cues vacía todos los filtros devuelven vacío", () => {
  for (const filtro of STUDIO_FILTERS) {
    assert.deepEqual(filterStudioCues([], [], [], filtro), [], filtro);
  }
});

test("un cue sin entrada de avisos o de pistas cuenta como limpio, no como señalado", () => {
  /**
   * Pasa de verdad: al recomponer, los cues cambian antes de que se recalculen los avisos. Señalar
   * un cue del que no se sabe nada sería inventarse un hallazgo.
   */
  const { cues } = documento([false, false, false], [], []);
  assert.deepEqual(filterStudioCues(cues, [], [], "issues"), []);
  assert.deepEqual(filterStudioCues(cues, [{ length: 1 }], [], "issues"), [0]);
  assert.deepEqual(filterStudioCues(cues, [], [], "hints"), []);
  // Y lo que sobra tampoco inventa índices: no hay cue 7 al que saltar.
  assert.deepEqual(
    filterStudioCues(cues, [{ length: 0 }, { length: 0 }, { length: 0 }, { length: 9 }], [], "issues"),
    []
  );
});

test("sin coincidencias no hay a dónde ir", () => {
  assert.equal(nextFilteredCue([], 0, 1), null);
  assert.equal(nextFilteredCue([], 0, -1), null);
  assert.equal(nextFilteredCue([], 5, 1), null);
});

test("con una sola coincidencia avanzar te deja donde estás", () => {
  // Dar la vuelta con un único destino devuelve ese destino. `null` diría que no hay ninguno, y sí lo
  // hay: es donde ya estás parado.
  assert.equal(nextFilteredCue([4], 4, 1), 4);
  assert.equal(nextFilteredCue([4], 4, -1), 4);
});

test("navegar hacia adelante da la vuelta al llegar al final", () => {
  const coincidencias = [1, 4, 7];
  assert.equal(nextFilteredCue(coincidencias, 1, 1), 4);
  assert.equal(nextFilteredCue(coincidencias, 4, 1), 7);
  assert.equal(nextFilteredCue(coincidencias, 7, 1), 1);
});

test("navegar hacia atrás da la vuelta al llegar al principio", () => {
  const coincidencias = [1, 4, 7];
  assert.equal(nextFilteredCue(coincidencias, 7, -1), 4);
  assert.equal(nextFilteredCue(coincidencias, 4, -1), 1);
  assert.equal(nextFilteredCue(coincidencias, 1, -1), 7);
});

test("desde un cue que no es coincidencia se salta a la siguiente en esa dirección", () => {
  const coincidencias = [1, 4, 7];
  assert.equal(nextFilteredCue(coincidencias, 2, 1), 4);
  assert.equal(nextFilteredCue(coincidencias, 5, -1), 4);
  assert.equal(nextFilteredCue(coincidencias, 0, 1), 1);
  assert.equal(nextFilteredCue(coincidencias, 0, -1), 7);
});

test("un «from» fuera de rango entra por el extremo que toca", () => {
  const coincidencias = [1, 4, 7];
  assert.equal(nextFilteredCue(coincidencias, 999, 1), 1);
  assert.equal(nextFilteredCue(coincidencias, 999, -1), 7);
  assert.equal(nextFilteredCue(coincidencias, -1, 1), 1);
  assert.equal(nextFilteredCue(coincidencias, -1, -1), 7);
  // Sin selección todavía la interfaz puede no tener número: mejor entrar por el extremo que
  // contestar que no hay coincidencias teniéndolas.
  assert.equal(nextFilteredCue(coincidencias, Number.NaN, 1), 1);
  assert.equal(nextFilteredCue(coincidencias, Number.NaN, -1), 7);
});

test("el recorrido de un filtro real recorre y vuelve a empezar", () => {
  const { cues, issues, hints } = documento(
    [false, true, false, true, false],
    [0, 0, 0, 0, 0],
    [1, 0, 0, 0, 3]
  );
  const filtro: StudioFilter = "hints";
  const coincidencias = filterStudioCues(cues, issues, hints, filtro);
  assert.deepEqual(coincidencias, [0, 4]);
  const visitados: number[] = [];
  let actual = -1;
  for (let paso = 0; paso < 3; paso += 1) {
    const siguiente = nextFilteredCue(coincidencias, actual, 1);
    assert.notEqual(siguiente, null);
    actual = siguiente ?? actual;
    visitados.push(actual);
  }
  // La tercera vuelta cae otra vez en el primero: el recorrido es circular, no una lista que se agota.
  assert.deepEqual(visitados, [0, 4, 0]);
});

test("una lista desordenada sigue dando un recorrido coherente", () => {
  // No debería llegar desordenada, pero si llega el salto se calcula por valor y no por posición, así
  // que el orden de repaso sigue siendo el del documento.
  const coincidencias = [7, 1, 4];
  assert.equal(nextFilteredCue(coincidencias, 1, 1), 4);
  assert.equal(nextFilteredCue(coincidencias, 7, 1), 1);
  assert.equal(nextFilteredCue(coincidencias, 1, -1), 7);
});
