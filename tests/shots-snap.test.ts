import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT_SHOT_SNAP_FRAMES,
  SHOT_SNAP_FALLBACK_FPS,
  SHOT_SNAP_FRAME_RANGE,
  editStudioCueTiming,
  shotSnapToleranceMs,
  type StudioCueTiming,
  type StudioCueTimingEdit
} from "../apps/ui/src/studio-timeline.js";

/** Tres cues holgados: el reparto habitual con el que se mide el editor en el resto de la suite. */
const HOLGADOS: readonly StudioCueTiming[] = [
  { startMs: 0, endMs: 1_000 },
  { startMs: 1_500, endMs: 2_500 },
  { startMs: 3_000, endMs: 4_000 }
];

/** Cues tan apretados que la separación editorial no cabe y manda el tope estructural. */
const APRETADOS: readonly StudioCueTiming[] = [
  { startMs: 0, endMs: 1_000 },
  { startMs: 1_010, endMs: 1_050 },
  { startMs: 1_060, endMs: 2_000 }
];

/** Cues que ya vienen solapados. Entran a propósito: el archivo abierto puede traerlos así. */
const SOLAPADOS: readonly StudioCueTiming[] = [
  { startMs: 0, endMs: 1_200 },
  { startMs: 1_000, endMs: 2_000 },
  { startMs: 1_500, endMs: 2_400 }
];

// Con estos cues y 80 ms de separación mínima, el IN del cue del medio no puede bajar de aquí.
const SUELO_DEL_MEDIO = 1_080;
// Y su OUT no puede pasar de aquí.
const TECHO_DEL_MEDIO = 2_920;

type Caso = [
  readonly StudioCueTiming[],
  number,
  StudioCueTimingEdit,
  number,
  number,
  boolean,
  number,
  number,
  StudioCueTiming
];

/**
 * Lo que devolvía `editStudioCueTiming` **antes** de que existiera el imán de cortes.
 *
 * No están calculados a mano ni copiados de la nueva implementación: salieron de ejecutar la versión
 * anterior del módulo, la del commit previo a esta tanda. Son el ancla de la promesa de la tanda —con
 * el imán de cortes apagado el editor no cambia—, y por eso son números literales: si mañana alguien
 * toca las cotas o el imán, esto se cae aquí y no en la mano de quien esté subtitulando.
 */
const ANTES_DEL_IMAN_DE_CORTES: readonly Caso[] = [
  [HOLGADOS, 1, "move", -480, 5_000, true, 30, 80, { startMs: 1_080, endMs: 2_080 }],
  [HOLGADOS, 1, "end", 480, 5_000, true, 30, 80, { startMs: 1_500, endMs: 2_920 }],
  [HOLGADOS, 1, "start", -2_000, 5_000, false, 30, 80, { startMs: 1_080, endMs: 2_500 }],
  [HOLGADOS, 1, "start", -380, 5_000, true, 30, 80, { startMs: 1_120, endMs: 2_500 }],
  [HOLGADOS, 1, "start", -400, 5_000, true, 30, 80, { startMs: 1_080, endMs: 2_500 }],
  [HOLGADOS, 1, "start", -460, 5_000, true, 30, 80, { startMs: 1_080, endMs: 2_500 }],
  [HOLGADOS, 1, "move", -100, 5_000, true, 30, 80, { startMs: 1_400, endMs: 2_400 }],
  [HOLGADOS, 1, "move", -350, 5_000, true, 30, 80, { startMs: 1_150, endMs: 2_150 }],
  [HOLGADOS, 1, "end", -50, 5_000, true, 30, 80, { startMs: 1_500, endMs: 2_450 }],
  [HOLGADOS, 0, "end", 5_000, 5_000, false, 30, 80, { startMs: 0, endMs: 1_420 }],
  [HOLGADOS, 2, "end", 2_000, 5_000, true, 30, 80, { startMs: 3_000, endMs: 5_000 }],
  [HOLGADOS, 0, "move", -50, 5_000, true, 30, 1, { startMs: 0, endMs: 1_000 }],
  [APRETADOS, 1, "start", -500, 3_000, false, 30, 200, { startMs: 1_001, endMs: 1_050 }],
  [SOLAPADOS, 1, "move", -300, 5_000, true, 30, 80, { startMs: 1_201, endMs: 2_201 }]
];

test("con el imán de cortes apagado el editor devuelve exactamente lo de antes", () => {
  for (const [cues, index, mode, delta, duration, snap, threshold, gap, esperado] of ANTES_DEL_IMAN_DE_CORTES) {
    const sinParametrosNuevos = editStudioCueTiming(cues, index, mode, delta, duration, snap, threshold, gap);
    assert.deepEqual(sinParametrosNuevos, esperado, `${mode} ${delta} sin los parámetros nuevos`);

    // Las tres formas de tener el imán de cortes apagado tienen que dar lo mismo, hasta el milisegundo.
    const sinCortes = editStudioCueTiming(cues, index, mode, delta, duration, snap, threshold, gap, [], 480);
    assert.deepEqual(sinCortes, esperado, `${mode} ${delta} sin cortes detectados`);

    // Tolerancia cero es «no me imantes a los cortes». Que un corte caiga justo encima del borde no
    // puede robarle el imán al cue vecino, que es lo que pasaba antes de tratar el cero aparte.
    const toleranciaCero = editStudioCueTiming(
      cues, index, mode, delta, duration, snap, threshold, gap, [1_000, 1_100, 2_400, 3_000], 0
    );
    assert.deepEqual(toleranciaCero, esperado, `${mode} ${delta} con tolerancia cero`);

    const cortesLejos = editStudioCueTiming(
      cues, index, mode, delta, duration, snap, threshold, gap, [100_000, 200_000], 480
    );
    assert.deepEqual(cortesLejos, esperado, `${mode} ${delta} con los cortes fuera de tolerancia`);
  }
});

test("el imán de cortes no se enciende solo cuando el imán general está apagado", () => {
  // Los cortes son candidatos del mismo imán, no un imán aparte: si el usuario lo apagó, no hay imán.
  const conImanApagado = editStudioCueTiming(HOLGADOS, 1, "start", -380, 5_000, false, 30, 80, [1_150], 480);
  assert.deepEqual(conImanApagado, { startMs: 1_120, endMs: 2_500 });
});

test("un corte dentro de la tolerancia se lleva el IN que no enganchaba en nada", () => {
  // Sin cortes el IN se quedaba en 1120: el borde del cue anterior estaba a 40 ms y la tolerancia del
  // arrastre es de 30. El corte de plano tiene su propia tolerancia, mucho más ancha, y sí lo alcanza.
  const conCorte = editStudioCueTiming(HOLGADOS, 1, "start", -380, 5_000, true, 30, 80, [1_150], 480);
  assert.deepEqual(conCorte, { startMs: 1_150, endMs: 2_500 });
});

test("el corte sólo le gana al borde del cue vecino si está más cerca", () => {
  // Arrastre a 1100: el borde del cue anterior queda a 20 ms y el corte a 50. Gana el borde.
  const ganaElVecino = editStudioCueTiming(HOLGADOS, 1, "start", -400, 5_000, true, 30, 80, [1_150], 480);
  assert.deepEqual(ganaElVecino, { startMs: SUELO_DEL_MEDIO, endMs: 2_500 });

  // Mismo arrastre, corte a 5 ms: ahora gana el corte.
  const ganaElCorte = editStudioCueTiming(HOLGADOS, 1, "start", -400, 5_000, true, 30, 80, [1_095], 480);
  assert.deepEqual(ganaElCorte, { startMs: 1_095, endMs: 2_500 });

  // Empatados a 20 ms gana el vecino, porque es quien mandaba antes de que los cortes existieran.
  const empate = editStudioCueTiming(HOLGADOS, 1, "start", -400, 5_000, true, 30, 80, [1_120], 480);
  assert.deepEqual(empate, { startMs: SUELO_DEL_MEDIO, endMs: 2_500 });
});

test("un corte fuera de la tolerancia se ignora", () => {
  const lejano = editStudioCueTiming(HOLGADOS, 1, "start", -380, 5_000, true, 30, 80, [3_000], 480);
  assert.deepEqual(lejano, { startMs: 1_120, endMs: 2_500 }, "el corte a 1880 ms no pinta nada");

  // Justo fuera: 481 ms con tolerancia de 480. Un fotograma decide, que es el punto de medirla así.
  const justoFuera = editStudioCueTiming(HOLGADOS, 1, "start", -380, 5_000, true, 30, 80, [1_601], 480);
  assert.deepEqual(justoFuera, { startMs: 1_120, endMs: 2_500 });
  const justoDentro = editStudioCueTiming(HOLGADOS, 1, "start", -380, 5_000, true, 30, 80, [1_600], 480);
  assert.deepEqual(justoDentro, { startMs: 1_600, endMs: 2_500 });
});

test("un corte que rompería la separación mínima queda recortado por las cotas", () => {
  // El corte cae dentro del hueco de 80 ms que el editor mantiene con el cue anterior.
  const enElHueco = editStudioCueTiming(HOLGADOS, 1, "start", -300, 5_000, true, 30, 80, [1_020], 480);
  assert.deepEqual(enElHueco, { startMs: SUELO_DEL_MEDIO, endMs: 2_500 });
  assert.equal(enElHueco.startMs - HOLGADOS[0]!.endMs, 80, "la separación mínima sigue en pie");
  // Y sin el corte el IN se habría quedado donde lo soltó el mouse: el imán es quien lo movió.
  assert.deepEqual(
    editStudioCueTiming(HOLGADOS, 1, "start", -300, 5_000, true, 30, 80),
    { startMs: 1_200, endMs: 2_500 }
  );

  // Simétrico por el OUT: el corte cae pasado el techo y el techo manda.
  const pasadoElTecho = editStudioCueTiming(HOLGADOS, 1, "end", 100, 5_000, true, 30, 80, [2_950], 480);
  assert.deepEqual(pasadoElTecho, { startMs: 1_500, endMs: TECHO_DEL_MEDIO });
  assert.equal(HOLGADOS[2]!.startMs - pasadoElTecho.endMs, 80, "la separación mínima sigue en pie");
  assert.deepEqual(
    editStudioCueTiming(HOLGADOS, 1, "end", 100, 5_000, true, 30, 80),
    { startMs: 1_500, endMs: 2_600 }
  );
});

test("al mover, el imán de cortes conserva la duración del cue", () => {
  const duracion = HOLGADOS[1]!.endMs - HOLGADOS[1]!.startMs;

  // El corte engancha por el IN.
  const porElIn = editStudioCueTiming(HOLGADOS, 1, "move", -100, 5_000, true, 30, 80, [1_300], 480);
  assert.deepEqual(porElIn, { startMs: 1_300, endMs: 2_300 });
  assert.equal(porElIn.endMs - porElIn.startMs, duracion);

  // Y aquí por el OUT, que es el borde que queda más cerca de un corte.
  const porElOut = editStudioCueTiming(HOLGADOS, 1, "move", -100, 5_000, true, 30, 80, [2_450], 480);
  assert.deepEqual(porElOut, { startMs: 1_450, endMs: 2_450 });
  assert.equal(porElOut.endMs - porElOut.startMs, duracion);

  // Un corte detrás del cue anterior no puede arrastrar el cue encima de él: manda la cota, y la
  // duración se conserva igual porque mover es mover.
  const recortado = editStudioCueTiming(HOLGADOS, 1, "move", -350, 5_000, true, 30, 80, [1_000], 480);
  assert.deepEqual(recortado, { startMs: SUELO_DEL_MEDIO, endMs: SUELO_DEL_MEDIO + duracion });
  assert.equal(recortado.endMs - recortado.startMs, duracion);
  assert.equal(recortado.startMs - HOLGADOS[0]!.endMs, 80, "la separación mínima sigue en pie");
});

test("ningún arrastre con cortes deja el cue invertido ni pisando al vecino", () => {
  // Barrido bruto: lo que sale del editor tiene que ser un cue válido pase lo que pase, y los cortes
  // están puestos justo donde más molestan —encima de los vecinos y de los bordes de las cotas—.
  const cortes = [0, 990, 1_000, 1_020, 1_079, 1_081, 1_500, 2_499, 2_921, 3_000, 4_000, 5_000];
  // `SOLAPADOS` entra ya pisado, y arrastrar un borde no arregla el otro: ahí sólo se puede exigir
  // que el cue no quede invertido. Exigirle además que no pise sería pedirle al editor que repare
  // un archivo que llegó así, y eso no es lo que hace un arrastre.
  const repartos = [HOLGADOS, APRETADOS, SOLAPADOS];
  const modos: StudioCueTimingEdit[] = ["move", "start", "end"];
  let comprobados = 0;
  for (const cues of repartos) {
    const entraLimpio = cues.every((cue, posicion) => posicion === 0 || cues[posicion - 1]!.endMs < cue.startMs);
    for (let index = 0; index < cues.length; index += 1) {
      for (const mode of modos) {
        for (const delta of [-5_000, -480, -81, -1, 0, 1, 81, 480, 5_000]) {
          for (const gap of [0, 1, 80, 500]) {
            const timing = editStudioCueTiming(cues, index, mode, delta, 5_000, true, 30, gap, cortes, 480);
            comprobados += 1;
            assert.ok(
              timing.startMs < timing.endMs,
              `cue invertido en ${mode} ${delta} gap=${gap}: ${JSON.stringify(timing)}`
            );
            if (!entraLimpio) continue;
            const anterior = cues[index - 1];
            const siguiente = cues[index + 1];
            if (anterior) {
              assert.ok(
                timing.startMs > anterior.endMs,
                `pisa al anterior en ${mode} ${delta} gap=${gap}: ${JSON.stringify(timing)}`
              );
            }
            if (siguiente) {
              assert.ok(
                timing.endMs < siguiente.startMs,
                `pisa al siguiente en ${mode} ${delta} gap=${gap}: ${JSON.stringify(timing)}`
              );
            }
          }
        }
      }
    }
  }
  assert.ok(comprobados >= 300, "el barrido tiene que cubrir algo, no pasar de largo");
});

test("la tolerancia del imán se dice en fotogramas y la cadencia la traduce", () => {
  assert.equal(DEFAULT_SHOT_SNAP_FRAMES, 12);
  assert.deepEqual(SHOT_SNAP_FRAME_RANGE, { minimum: 0, maximum: 48 });
  assert.equal(SHOT_SNAP_FALLBACK_FPS, 25);

  assert.equal(shotSnapToleranceMs(12, 25), 480);
  assert.equal(shotSnapToleranceMs(12, 30), 400);
  assert.equal(shotSnapToleranceMs(12, 24_000 / 1_001), 500, "23,976 y 24 caen en el mismo entero");
  assert.equal(shotSnapToleranceMs(12, 24), 500);
  assert.equal(shotSnapToleranceMs(0, 25), 0, "cero fotogramas es apagar el imán, no un error");

  // Sin cadencia usable se asume 25: quedarse sin imán porque el contenedor no la declaró sería peor.
  assert.equal(shotSnapToleranceMs(12, null), 480);
  assert.equal(shotSnapToleranceMs(12, undefined), 480);
  assert.equal(shotSnapToleranceMs(12, 0), 480);
  assert.equal(shotSnapToleranceMs(12, Number.NaN), 480);
  assert.equal(shotSnapToleranceMs(12, 100_000), 480, "una cadencia absurda no es una cadencia");

  // Fuera de rango se recorta —y el mínimo del rango, cero, es el apagado que ofrece el propio deslizador—; sólo lo no finito vuelve al de fábrica.
  assert.equal(shotSnapToleranceMs(99, 25), 1_920);
  assert.equal(shotSnapToleranceMs(-3, 25), 0);
  assert.equal(shotSnapToleranceMs(Number.NaN, 25), 480);
});
