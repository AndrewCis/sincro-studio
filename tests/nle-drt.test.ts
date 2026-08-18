import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);

/**
 * El módulo que lee y edita el DRT de Resolve (D-050).
 *
 * La referencia del formato es la exportación real del 18 de agosto de 2026: un ZIP con
 * `project.xml`, `MediaPool/Master/MpFolder.xml` y `SeqContainer/<uuid>.xml`, con las entradas
 * comprimidas en deflate. Aquí se fabrica un DRT sintético con la misma estructura y se ejercita el
 * ciclo entero, incluidas las negativas: mover un cue que no existe, o uno ambiguo, no puede tocar
 * nada — un clon a medio mover es una timeline que parece correcta y no lo es.
 */
const { escribirZip, leerZip, moverCuesEnDrt, iniciosDeSubtitulos } = require("../plugins/shared/nle-drt.cjs") as {
  escribirZip(entradas: Array<{ nombre: string; datos: Buffer }>): Buffer;
  leerZip(archivo: Buffer): Array<{ nombre: string; datos: Buffer }>;
  moverCuesEnDrt(drt: Buffer, movimientos: Array<{ de: number; a: number }>): {
    ok: boolean; motivo?: string; drt?: Buffer; cuesMovidos?: number;
  };
  iniciosDeSubtitulos(drt: Buffer): number[];
};

function cue(nombre: string, start: number): string {
  return `<Element><Sm2TiGenerator><PrettyType>Subtitle</PrettyType><Name>${nombre}</Name>` +
    `<Start>${start}</Start><Duration>20</Duration></Sm2TiGenerator></Element>`;
}

function drtSintetico(cues: string[], fueraDePista = ""): Buffer {
  const xml = `<?xml version="1.0"?><Sm>${fueraDePista}<SubtitleTrackVec><Element><Sm2TiTrack><Items>` +
    `${cues.join("")}</Items></Sm2TiTrack></Element></SubtitleTrackVec></Sm>`;
  return escribirZip([
    { nombre: "project.xml", datos: Buffer.from("<project/>", "utf8") },
    { nombre: "SeqContainer/abc.xml", datos: Buffer.from(xml, "utf8") }
  ]);
}

test("el ZIP propio se escribe y se relee entero, byte a byte", () => {
  const entradas = [
    { nombre: "project.xml", datos: Buffer.from("hola", "utf8") },
    { nombre: "SeqContainer/x.xml", datos: Buffer.from("<xml/>".repeat(1000), "utf8") }
  ];
  const releidas = leerZip(escribirZip(entradas));
  assert.equal(releidas.length, 2);
  assert.deepEqual(releidas.map((entrada) => entrada.nombre), entradas.map((entrada) => entrada.nombre));
  assert.ok(releidas[0]!.datos.equals(entradas[0]!.datos));
  assert.ok(releidas[1]!.datos.equals(entradas[1]!.datos));
});

test("mover cues cambia exactamente los pedidos y respeta el resto", () => {
  const drt = drtSintetico([cue("uno", 100), cue("dos", 200), cue("tres", 287316)]);
  const movido = moverCuesEnDrt(drt, [{ de: 287316, a: 285857 }]);
  assert.equal(movido.ok, true);
  assert.equal(movido.cuesMovidos, 1);
  assert.deepEqual(iniciosDeSubtitulos(movido.drt!), [100, 200, 285857]);
});

test("un cue inexistente o ambiguo no mueve NADA: todo o nada", () => {
  const drt = drtSintetico([cue("uno", 100), cue("dos", 100), cue("tres", 300)]);
  const inexistente = moverCuesEnDrt(drt, [{ de: 999, a: 1 }]);
  assert.equal(inexistente.ok, false);
  assert.match(String(inexistente.motivo), /aparece 0 veces/u);

  // 100 está dos veces: moverlo sería adivinar cuál, y adivinar aquí es corromper la timeline.
  const ambiguo = moverCuesEnDrt(drt, [{ de: 300, a: 1 }, { de: 100, a: 2 }]);
  assert.equal(ambiguo.ok, false);
  assert.match(String(ambiguo.motivo), /aparece 2 veces/u);
  // Y el original queda como estaba: el fallo de un movimiento no deja el resto aplicado.
  assert.deepEqual(iniciosDeSubtitulos(drt), [100, 200, 300].map((n, i) => [100, 100, 300][i]!));
});

test("los Start de vídeo y audio no se tocan aunque coincidan en número", () => {
  // El XML real lleva <Start> también en las pistas de vídeo y audio. La zona editable es SOLO
  // <SubtitleTrackVec>: la primera versión de la cirugía manual encontró 4 coincidencias del mismo
  // fotograma en el archivo completo, y sólo una era el subtítulo.
  const fuera = `<VideoTrackVec><Item><Start>287316</Start></Item></VideoTrackVec>`;
  const drt = drtSintetico([cue("uno", 287316)], fuera);
  const movido = moverCuesEnDrt(drt, [{ de: 287316, a: 100 }]);
  assert.equal(movido.ok, true);
  const xml = leerZip(movido.drt!).find((entrada) => entrada.nombre.startsWith("SeqContainer/"))!.datos.toString("utf8");
  assert.match(xml, /<VideoTrackVec><Item><Start>287316<\/Start><\/Item><\/VideoTrackVec>/u, "el vídeo queda intacto");
  assert.deepEqual(iniciosDeSubtitulos(movido.drt!), [100]);
});

test("un DRT sin secuencia o sin pista de subtítulos se rechaza diciendo qué falta", () => {
  const sinSecuencia = escribirZip([{ nombre: "project.xml", datos: Buffer.from("<p/>", "utf8") }]);
  assert.match(String(moverCuesEnDrt(sinSecuencia, [{ de: 1, a: 2 }]).motivo), /no trae el XML de la secuencia/u);

  const sinPista = escribirZip([
    { nombre: "project.xml", datos: Buffer.from("<p/>", "utf8") },
    { nombre: "SeqContainer/abc.xml", datos: Buffer.from("<Sm><VideoTrackVec/></Sm>", "utf8") }
  ]);
  assert.match(String(moverCuesEnDrt(sinPista, [{ de: 1, a: 2 }]).motivo), /no tiene pista de subtítulos/u);

  assert.throws(() => leerZip(Buffer.from("esto no es un zip")), /no parece un DRT/u);
});
