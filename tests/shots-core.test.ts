import assert from "node:assert/strict";
import { resolve } from "node:path";
import test from "node:test";
import {
  SHOT_DETECTION_THRESHOLD,
  buildShotDetectionArgs,
  frameIndexForMs,
  parseShotMetadata,
  quantizeToFrame
} from "../packages/media-core/src/shots.js";

/**
 * Salida real del sidecar sobre el video sintético de tres planos con cortes en 2 s y 4 s, copiada
 * tal cual de la ejecución del 26 de agosto de 2026. Se conserva literal a propósito: el espaciado
 * de la cabecera y el orden de las claves son parte de lo que hay que saber parsear, y reescribirla
 * «más limpia» convertiría la prueba en una prueba de sí misma.
 */
const SALIDA_REAL = [
  "frame:0    pts:25600   pts_time:2",
  "lavfi.scd.mafd=85.547",
  "lavfi.scd.score=85.547",
  "lavfi.scd.time=2",
  "frame:1    pts:51200   pts_time:4",
  "lavfi.scd.mafd=60.156",
  "lavfi.scd.score=60.156",
  "lavfi.scd.time=4",
  ""
].join("\n");

test("arma la receta medida contra el sidecar y no otra", () => {
  assert.deepEqual(buildShotDetectionArgs({ inputPath: "cortes.mp4" }), [
    "-hide_banner", "-loglevel", "error", "-nostats",
    "-i", resolve("cortes.mp4"),
    "-map", "0:v:0",
    "-filter:v", "scdet=threshold=10,metadata=select:key=lavfi.scd.time,metadata=print:file=-,select=0",
    "-an", "-sn", "-dn",
    "-c:v", "png", "-f", "image2pipe", "-"
  ]);
});

test("la cadena termina en select=0 porque el sidecar sólo lleva el codificador png", () => {
  const args = buildShotDetectionArgs({ inputPath: "cortes.mp4" });
  // `-f null -` sería el remate natural de un análisis y **falla** con este binario: pide el
  // codificador `wrapped_avframe`, que no está compilado. Si alguien lo «arregla» algún día, que
  // sea esta prueba la que se lo diga y no el usuario.
  assert.ok(!args.includes("null"));
  assert.ok(args.at(-3) === "-f" && args.at(-2) === "image2pipe");
  assert.ok(args.some((argument) => argument.endsWith("select=0")));
});

test("el umbral por defecto es el de fábrica de scdet y se puede mover dentro de 0 a 100", () => {
  assert.equal(SHOT_DETECTION_THRESHOLD, 10);
  const suave = buildShotDetectionArgs({ inputPath: "cortes.mp4", threshold: 4.5 });
  assert.ok(suave.includes("scdet=threshold=4.5,metadata=select:key=lavfi.scd.time,metadata=print:file=-,select=0"));
  // La escala de scdet es 0 a 100, no 0 a 1 como el viejo `select='gt(scene,0.4)'`. Un 120 no es un
  // umbral estricto: es un filtro que FFmpeg rechaza, y el error no diría de dónde salió.
  assert.throws(() => buildShotDetectionArgs({ inputPath: "cortes.mp4", threshold: 120 }), RangeError);
  assert.throws(() => buildShotDetectionArgs({ inputPath: "cortes.mp4", threshold: -1 }), RangeError);
  assert.throws(() => buildShotDetectionArgs({ inputPath: "cortes.mp4", threshold: Number.NaN }), RangeError);
});

test("parsea la salida real y ancla cada corte al fotograma donde empieza el plano nuevo", () => {
  // El video mide 6 s a 25 fps y sus cortes están en 2000 ms y 4000 ms: fotogramas 50 y 100.
  assert.deepEqual(parseShotMetadata(SALIDA_REAL, 25), [
    { atMs: 2_000, frame: 50, score: 85.547 },
    { atMs: 4_000, frame: 100, score: 60.156 }
  ]);
});

test("no confunde el contador del filtro con el fotograma del medio", () => {
  // La cabecera dice `frame:0` y `frame:1` porque `metadata=select` ya filtró: numera los cortes,
  // no los fotogramas. Creerle daría dos cortes pegados al inicio del video.
  const cortes = parseShotMetadata(SALIDA_REAL, 25);
  assert.deepEqual(cortes.map((corte) => corte.frame), [50, 100]);
});

test("sin cadencia el fotograma queda en null y el milisegundo es el pts_time redondeado", () => {
  // Null es «no lo sé», no «fotograma cero». Un medio sin cadencia declarada es entrada legítima.
  assert.deepEqual(parseShotMetadata(SALIDA_REAL, null), [
    { atMs: 2_000, frame: null, score: 85.547 },
    { atMs: 4_000, frame: null, score: 60.156 }
  ]);
  // 1000 no es una cadencia: es lo que reporta un Matroska con base de tiempos en milisegundos.
  // Se trata igual que no saberla en vez de cuantizar a una rejilla inventada de 1 ms.
  assert.deepEqual(parseShotMetadata("frame:0 pts:1 pts_time:2.0004\nlavfi.scd.time=2.0004\n", 1_000), [
    { atMs: 2_000, frame: null, score: 0 }
  ]);
});

test("una salida vacía son cero cortes, no un fallo", () => {
  // Un plano secuencia sin cortes produce exactamente esto, y es una respuesta correcta.
  assert.deepEqual(parseShotMetadata("", 25), []);
  assert.deepEqual(parseShotMetadata("\n\n\n", 25), []);
});

test("descarta basura sin llevarse por delante los cortes buenos", () => {
  const mezcla = [
    "Press [q] to stop, [?] for help",
    "frame:0    pts:25600   pts_time:2",
    "lavfi.scd.score=85.547",
    "lavfi.scd.time=2",
    "[scdet @ 000001] lavfi.scd.score: 85.547, lavfi.scd.time: 2",
    "lavfi.scd.time=99",
    "frame= 0 fps=0.0 q=0.0 Lsize= 0KiB time=N/A"
  ].join("\n");
  // La clave suelta del final no tiene cabecera propia, así que no puede inventarse un corte en 99 s.
  assert.deepEqual(parseShotMetadata(mezcla, 25), [{ atMs: 2_000, frame: 50, score: 85.547 }]);
});

test("un pts_time que no es un número tira su bloque y no contamina el anterior", () => {
  const roto = [
    "frame:0    pts:25600   pts_time:2",
    "lavfi.scd.score=85.547",
    "lavfi.scd.time=2",
    "frame:1    pts:51200   pts_time:N/A",
    "lavfi.scd.score=99.9",
    "lavfi.scd.time=4"
  ].join("\n");
  // Lo importante del segundo caso no es que desaparezca, sino que su 99,9 no acabe pegado al corte
  // de 2 s: adivinar el tiempo de un bloque roto pondría un imán donde no hay corte.
  assert.deepEqual(parseShotMetadata(roto, 25), [{ atMs: 2_000, frame: 50, score: 85.547 }]);
  assert.deepEqual(parseShotMetadata("frame:0 pts:0 pts_time:-1\nlavfi.scd.time=-1\n", 25), []);
});

test("un bloque sin lavfi.scd.time no es un corte", () => {
  // `metadata=select:key=lavfi.scd.time` filtró justo por esa clave, así que un bloque que no la
  // trae es texto suelto o una salida cortada a la mitad.
  const sinClave = "frame:0    pts:25600   pts_time:2\nlavfi.scd.mafd=85.547\nlavfi.scd.score=85.547";
  assert.deepEqual(parseShotMetadata(sinClave, 25), []);
  assert.deepEqual(parseShotMetadata("frame:0 pts:0 pts_time:2\nlavfi.scd.time=N/A\n", 25), []);
});

test("una puntuación ilegible no borra el corte, sólo se queda sin explicación", () => {
  const sinPuntuacion = "frame:0    pts:25600   pts_time:2\nlavfi.scd.score=nan\nlavfi.scd.time=2";
  assert.deepEqual(parseShotMetadata(sinPuntuacion, 25), [{ atMs: 2_000, frame: 50, score: 0 }]);
});

test("ordena y funde los cortes que caen en el mismo fotograma", () => {
  const desordenado = [
    "frame:0 pts:1 pts_time:4",
    "lavfi.scd.score=60.156",
    "lavfi.scd.time=4",
    "frame:1 pts:2 pts_time:2",
    "lavfi.scd.score=70",
    "lavfi.scd.time=2",
    "frame:2 pts:3 pts_time:2.01",
    "lavfi.scd.score=85.547",
    "lavfi.scd.time=2.01"
  ].join("\n");
  // 2 s y 2,01 s son el mismo fotograma 50 a 25 fps: un solo corte, y gana la puntuación más alta
  // para que lo que se enseñe sea la evidencia más fuerte y no la última que llegó.
  assert.deepEqual(parseShotMetadata(desordenado, 25), [
    { atMs: 2_000, frame: 50, score: 85.547 },
    { atMs: 4_000, frame: 100, score: 60.156 }
  ]);
});

test("acepta los saltos de línea de Windows", () => {
  assert.deepEqual(parseShotMetadata(SALIDA_REAL.replace(/\n/gu, "\r\n"), 25), [
    { atMs: 2_000, frame: 50, score: 85.547 },
    { atMs: 4_000, frame: 100, score: 60.156 }
  ]);
});

test("cuantiza a la rejilla de fotogramas y no al milisegundo más cercano", () => {
  assert.equal(quantizeToFrame(2_000, 25), 2_000);
  assert.equal(quantizeToFrame(2_010, 25), 2_000);
  assert.equal(quantizeToFrame(2_030, 25), 2_040);
  // A 23,976 el fotograma dura 41,708… ms, así que la rejilla no cae en milisegundos redondos: el
  // fotograma 48 son 2002 ms. Entregar 2000 sería un corte movido a ojos del NLE.
  assert.equal(quantizeToFrame(2_000, 24_000 / 1_001), 2_002);
  assert.equal(frameIndexForMs(2_000, 24_000 / 1_001), 48);
});

test("sin cadencia utilizable la cuantización se limita a redondear el milisegundo", () => {
  assert.equal(quantizeToFrame(1_234.6, null), 1_235);
  assert.equal(frameIndexForMs(1_234.6, null), null);
  // Fuera del rango de cadencias creíbles se trata como desconocida: 1000 fps es un artefacto de la
  // base de tiempos de Matroska y 0 no es una cadencia.
  assert.equal(quantizeToFrame(2_000, 1_000), 2_000);
  assert.equal(frameIndexForMs(2_000, 1_000), null);
  assert.equal(quantizeToFrame(2_000, 0), 2_000);
  assert.equal(frameIndexForMs(2_000, Number.NaN), null);
});

test("nada cae antes del primer fotograma", () => {
  // Un tiempo negativo no existe en el medio y sólo serviría para arrastrarse hasta la interfaz.
  assert.equal(quantizeToFrame(-40, 25), 0);
  assert.equal(frameIndexForMs(-40, 25), 0);
  assert.equal(quantizeToFrame(-40, null), 0);
});
