import assert from "node:assert/strict";
import test from "node:test";
import { EstimateRestartPolicy, ProgressEstimator } from "../packages/job-core/src/estimate.js";

/**
 * El estimador de tiempo restante y velocidad (diseño de noviembre de 2026).
 *
 * Lo que estas pruebas sujetan es que el número **no se invente**: ni al arrancar, ni tras un salto
 * por bloques recuperados, ni cuando el avance retrocede. Un «termina en 0:05» falso al reanudar un
 * trabajo de una hora haría que alguien se quedara mirando la pantalla en vez de irse.
 */

const DIEZ_MINUTOS = 600_000;

/** Un trabajo que avanza un 1 % cada 6 s: el trabajo entero dura lo mismo que el medio. */
function avanceConstante(estimador: ProgressEstimator, desde: number, hasta: number, cadaMs = 6_000) {
  let ultimo = null;
  for (let paso = desde; paso <= hasta; paso += 1) {
    ultimo = estimador.observe(paso / 100, paso * cadaMs);
  }
  return ultimo;
}

test("sin medida suficiente no hay número", () => {
  const estimador = new ProgressEstimator({ mediaDurationMs: DIEZ_MINUTOS });
  assert.equal(estimador.observe(0, 0), null);
  // 12 s observados y un 2 %: por debajo de los 20 s que hacen falta.
  assert.equal(estimador.observe(0.01, 6_000), null);
  assert.equal(estimador.observe(0.02, 12_000), null);
});

test("a ritmo constante, el restante y la velocidad son los que salen de la cuenta", () => {
  const estimador = new ProgressEstimator({ mediaDurationMs: DIEZ_MINUTOS });
  const estimacion = avanceConstante(estimador, 0, 50);
  assert.ok(estimacion, "con 300 s observados tiene que haber número");
  // Al 50 % de un trabajo de 600 s, faltan 300 s.
  assert.equal(estimacion.remainingMs, 300_000);
  // 600 s de medio en 600 s de trabajo: tiempo real exacto.
  assert.equal(estimacion.speedFactor, 1);
});

test("la velocidad compara contra la duración del medio, no contra el reloj", () => {
  // Un medio de 60 minutos procesado al mismo ritmo (el trabajo entero dura 10 minutos): 6×.
  const estimador = new ProgressEstimator({ mediaDurationMs: 6 * DIEZ_MINUTOS });
  const estimacion = avanceConstante(estimador, 0, 40);
  assert.equal(estimacion?.speedFactor, 6);
});

test("un salto por bloques recuperados, avisado con restart, no infla el ritmo", () => {
  const estimador = new ProgressEstimator({ mediaDurationMs: DIEZ_MINUTOS });
  estimador.observe(0.02, 0);
  // Tres bloques recuperados en un segundo: la fracción salta sin que se haya trabajado nada.
  estimador.observe(0.5, 1_000, { restart: true });
  // A partir de ahí, el ritmo real: un 1 % cada 6 s.
  let estimacion = null;
  for (let paso = 1; paso <= 10; paso += 1) {
    estimacion = estimador.observe(0.5 + paso / 100, 1_000 + paso * 6_000);
  }
  assert.ok(estimacion);
  // Falta un 40 % a un 1 % cada 6 s: 240 s. Ni un segundo menos.
  assert.equal(estimacion.remainingMs, 240_000);
});

test("sin restart, ese mismo salto daría un número que miente: por eso existe", () => {
  const estimador = new ProgressEstimator({ mediaDurationMs: DIEZ_MINUTOS });
  estimador.observe(0.02, 0);
  estimador.observe(0.5, 1_000);
  let estimacion = null;
  for (let paso = 1; paso <= 10; paso += 1) {
    estimacion = estimador.observe(0.5 + paso / 100, 1_000 + paso * 6_000);
  }
  assert.ok(estimacion);
  assert.ok(estimacion.remainingMs < 120_000, `sin reinicio promete ${estimacion.remainingMs} ms: el doble de optimista`);
});

test("si el avance retrocede, la base anterior deja de valer", () => {
  const estimador = new ProgressEstimator({ mediaDurationMs: DIEZ_MINUTOS });
  avanceConstante(estimador, 0, 30);
  // Reintento con fragmentos más pequeños: la fracción vuelve atrás.
  assert.equal(estimador.observe(0.2, 190_000), null, "justo tras retroceder no hay medida");
});

test("con eventos espaciados se mide desde el último anterior a la ventana", () => {
  const estimador = new ProgressEstimator({ mediaDurationMs: DIEZ_MINUTOS, windowMs: 120_000 });
  // Una etapa larga y silenciosa: un evento cada tres minutos.
  estimador.observe(0.1, 0);
  estimador.observe(0.4, 180_000);
  const estimacion = estimador.observe(0.7, 360_000);
  assert.ok(estimacion, "con eventos espaciados no puede quedarse sin base");
  // Desde la base de 180 s: 0,3 en 180 s. Falta 0,3: otros 180 s.
  assert.equal(estimacion.remainingMs, 180_000);
});

test("un trabajo parado no promete un final imposible", () => {
  const estimador = new ProgressEstimator({ mediaDurationMs: DIEZ_MINUTOS });
  estimador.observe(0.5, 0);
  assert.equal(estimador.observe(0.5, 60_000), null, "sin avance no hay ritmo");
  // Un 1 % en más de una hora proyecta más de 48 horas: ahí el número ya no sirve y se calla.
  assert.equal(estimador.observe(0.5101, 3_700_000), null);
});

test("un trabajo lento pero que avanza sí da su número, aunque sea malo", () => {
  const estimador = new ProgressEstimator({ mediaDurationMs: DIEZ_MINUTOS });
  estimador.observe(0.5, 0);
  // Un 1 % en dos minutos: falta 1,6 horas. Es lento, y es verdad; callarlo sería esconderlo.
  const estimacion = estimador.observe(0.5101, 120_000);
  assert.ok(estimacion);
  assert.ok(estimacion.remainingMs > 5_000_000 && estimacion.remainingMs < 6_000_000);
});

test("al llegar al final, lo que falta es cero", () => {
  const estimador = new ProgressEstimator({ mediaDurationMs: DIEZ_MINUTOS });
  avanceConstante(estimador, 0, 99);
  assert.equal(estimador.observe(1, 100 * 6_000)?.remainingMs, 0);
});

test("una observación con números rotos no rompe nada", () => {
  const estimador = new ProgressEstimator({ mediaDurationMs: DIEZ_MINUTOS });
  assert.equal(estimador.observe(Number.NaN, 0), null);
  assert.equal(estimador.observe(0.1, Number.POSITIVE_INFINITY), null);
});

test("al entrar en la traducción la medida empieza de nuevo, y no a cada idioma (D-104)", () => {
  const politica = new EstimateRestartPolicy();
  assert.equal(politica.shouldRestart({ stage: "transcribing", recoveredBlocks: 0 }), false);
  assert.equal(politica.shouldRestart({ stage: "aligning", recoveredBlocks: 0 }), false);
  assert.equal(politica.shouldRestart({ stage: "translating", recoveredBlocks: 0 }), true, "otro modelo, otro ritmo");
  assert.equal(politica.shouldRestart({ stage: "translating", recoveredBlocks: 0 }), false, "una vez: los idiomas siguen el mismo ritmo");
  assert.equal(politica.shouldRestart({ stage: "verifying", recoveredBlocks: 0 }), false);
  // Y los bloques recuperados siguen reiniciando, como en D-100.
  assert.equal(politica.shouldRestart({ stage: "transcribing", recoveredBlocks: 2 }), true);
  assert.equal(politica.shouldRestart({ stage: "transcribing", recoveredBlocks: 2 }), false);
});

test("con la política, la traducción no hereda el ritmo de la transcripción (el caso medido)", () => {
  // Lo que pasó de verdad: transcribir llevó la fracción al 94 % en 25 s y traducir tardó diez
  // minutos en el 6 % restante. Sin reiniciar, la estimación decía segundos.
  const sinReiniciar = new ProgressEstimator({ mediaDurationMs: DIEZ_MINUTOS });
  const conPolitica = new ProgressEstimator({ mediaDurationMs: DIEZ_MINUTOS });
  const politica = new EstimateRestartPolicy();
  const avisos: Array<{ stage: string; fraction: number; elapsedMs: number }> = [];
  for (let s = 0; s <= 25; s += 1) avisos.push({ stage: "transcribing", fraction: 0.94 * s / 25, elapsedMs: s * 1_000 });
  for (let s = 1; s <= 120; s += 1) avisos.push({ stage: "translating", fraction: 0.94 + 0.06 * s / 600, elapsedMs: 25_000 + s * 1_000 });
  let ingenua = null;
  let buena = null;
  for (const aviso of avisos) {
    ingenua = sinReiniciar.observe(aviso.fraction, aviso.elapsedMs);
    buena = conPolitica.observe(aviso.fraction, aviso.elapsedMs, { restart: politica.shouldRestart(aviso) });
    // Medio minuto dentro de la traducción: es cuando la pantalla de verdad dijo «quedan 0:02».
    if (aviso.stage === "translating" && aviso.elapsedMs === 55_000) {
      assert.ok(ingenua !== null && ingenua.remainingMs < 60_000, "sin reiniciar promete segundos para diez minutos de trabajo");
      assert.equal(buena, null, "con la política calla mientras no ha medido el ritmo de traducir");
    }
  }
  // Dos minutos dentro de la traducción: quedan ocho de los diez.
  assert.ok(buena !== null, "con la política hay número una vez medido el ritmo de traducir");
  assert.ok(Math.abs(buena!.remainingMs - 480_000) < 30_000, `con la política dice unos ocho minutos, y dijo ${buena!.remainingMs} ms`);
});
