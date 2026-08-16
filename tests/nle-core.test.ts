import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
const {
  classifyTrackName,
  collectionEntries,
  dictionaryCandidates,
  markRange,
  recommendTrackSelection,
  selectDictionaryValue,
  sanitizeTimelineName,
  timecodeToFrames,
  timecodeOffsetMs
} = require("../plugins/shared/nle-core.cjs") as {
  classifyTrackName(name: string): "dialogue" | "music" | "effects" | "unknown";
  /** `unknown` a propósito: el punto de la función es aceptar lo que Resolve mande, sea lo que sea. */
  collectionEntries(value: unknown): Array<[string, string]>;
  dictionaryCandidates(dictionary: unknown, pattern: RegExp, includeAll?: boolean): string[];
  markRange(marks: unknown): { in: number; out: number } | null;
  recommendTrackSelection(tracks: Array<{ index: number; name: string; enabled: boolean; itemCount: number }>): number[];
  selectDictionaryValue(dictionary: Record<string, string>, pattern: RegExp): string | null;
  sanitizeTimelineName(value: string): string;
  timecodeToFrames(timecode: string, frameRate: number): number;
  timecodeOffsetMs(start: string, current: string, frameRate: number): number;
};

test("clasifica diálogo, música y efectos por nombres habituales de NLE", () => {
  assert.equal(classifyTrackName("A1 · Diálogo Boom"), "dialogue");
  assert.equal(classifyTrackName("VO Narración"), "dialogue");
  assert.equal(classifyTrackName("MÚSICA / SCORE"), "music");
  assert.equal(classifyTrackName("SFX y Foley"), "effects");
  assert.equal(classifyTrackName("Audio 4"), "unknown");
});

test("recomienda voz habilitada y evita música, efectos y pistas vacías", () => {
  const selected = recommendTrackSelection([
    { index: 1, name: "Música", enabled: true, itemCount: 10 },
    { index: 2, name: "Diálogo", enabled: true, itemCount: 8 },
    { index: 3, name: "VO", enabled: false, itemCount: 5 },
    { index: 4, name: "SFX", enabled: true, itemCount: 12 },
    { index: 5, name: "Boom vacío", enabled: true, itemCount: 0 }
  ]);
  assert.deepEqual(selected, [2]);
});

test("conserva nombres editoriales y elimina caracteres inseguros", () => {
  assert.equal(sanitizeTimelineName("3. La Revolución: Cacao?"), "3. La Revolución- Cacao-");
});

test("usa el identificador interno de formato y códec que exige Resolve", () => {
  assert.equal(selectDictionaryValue({ Wave: "wav", QuickTime: "mov" }, /wav|wave/iu), "wav");
  assert.equal(selectDictionaryValue({ "Linear PCM": "LinearPCM" }, /pcm|linear/iu), "LinearPCM");
});

test("calcula la posición del cabezal con timecode normal y drop-frame", () => {
  assert.equal(timecodeToFrames("01:00:10:12", 24) - timecodeToFrames("01:00:00:00", 24), 252);
  assert.equal(timecodeOffsetMs("01:00:00:00", "01:00:10:12", 24), 10_500);
  assert.equal(timecodeToFrames("01:00:00;00", 29.97), 107_892);
  assert.equal(timecodeOffsetMs("01:00:00;00", "01:01:00;02", 29.97), 60_060);
});

test("las colecciones de Resolve se recorren venga como venga la forma", () => {
  // Éste es el fallo real del 15 de agosto de 2026, y el motivo de que la lectura sea tolerante:
  // «No se pudo configurar la salida WAV» **sin un solo intento listado**. `Object.entries` sobre
  // cualquier cosa que no sea un objeto plano devuelve la lista vacía SIN LANZAR, así que una
  // colección con otra forma era indistinguible de «Resolve no tiene WAV». Resolve 20.1 pasó a APIs
  // asíncronas y su registro de cambios menciona haber tocado el manejo de colecciones, así que en
  // vez de apostar por una forma se aceptan las plausibles.
  const esperado = [["Wave", "wav"], ["QuickTime", "mov"]];

  assert.deepEqual(collectionEntries({ Wave: "wav", QuickTime: "mov" }), esperado);
  assert.deepEqual(collectionEntries(new Map([["Wave", "wav"], ["QuickTime", "mov"]])), esperado);
  assert.deepEqual(collectionEntries([["Wave", "wav"], ["QuickTime", "mov"]]), esperado);
  // Una lista de cadenas sueltas no trae nombre: el índice hace de clave y el valor es el
  // identificador, que es lo único que necesita `SetCurrentRenderFormatAndCodec`.
  assert.deepEqual(collectionEntries(["wav", "mov"]), [["0", "wav"], ["1", "mov"]]);
  // Un objeto del puente nativo puede heredar sus claves en vez de tenerlas propias.
  assert.deepEqual(collectionEntries(Object.create({ Wave: "wav" })), [["Wave", "wav"]]);

  for (const vacio of [null, undefined, 42, "wav"]) {
    assert.deepEqual(collectionEntries(vacio), [], String(vacio));
  }
});

test("el formato WAV se encuentra en las cuatro formas, no sólo en un objeto plano", () => {
  // La consecuencia de lo anterior sobre el caso que importa: dar con el identificador de WAV.
  for (const formatos of [
    { Wave: "wav", QuickTime: "mov" },
    new Map([["Wave", "wav"], ["QuickTime", "mov"]]),
    [["Wave", "wav"], ["QuickTime", "mov"]],
    ["wav", "mov"]
  ]) {
    assert.ok(dictionaryCandidates(formatos, /wav|wave/iu).includes("wav"), JSON.stringify(String(formatos)));
  }
  // Y no se inventa un formato cuando de verdad no hay ninguno: eso volvería a esconder el fallo.
  assert.deepEqual(dictionaryCandidates({ QuickTime: "mov" }, /wav|wave/iu), []);
});

test("el rango In/Out manda sobre el cabezal, y una marca imposible se descarta", () => {
  // Forma real de `GetMarkInOut()` según el SDK de Resolve 20.2, con las claves omitidas cuando no
  // hay marca. Se prefiere la de audio porque lo que se renderiza son pistas de diálogo.
  assert.deepEqual(markRange({ video: { in: 0, out: 134 }, audio: { in: 48, out: 240 } }), { in: 48, out: 240 });
  assert.deepEqual(markRange({ video: { in: 10, out: 99 } }), { in: 10, out: 99 });

  // Sin marcas se cae al cabezal, que es el comportamiento anterior y el que ya usaban los trabajos
  // hechos: null significa «no hay rango», no «rango vacío».
  for (const sinRango of [{}, null, undefined, { audio: {} }, "in-out", 42]) {
    assert.equal(markRange(sinRango), null, JSON.stringify(sinRango) ?? String(sinRango));
  }

  // Una marca imposible se descarta en vez de corregirse: renderizar un tramo que el usuario no
  // marcó es peor que caer al cabezal, y arreglarlo en silencio escondería la marca mal puesta.
  assert.equal(markRange({ audio: { in: 300, out: 100 } }), null, "invertida");
  assert.equal(markRange({ audio: { in: 50, out: 50 } }), null, "de duración cero");
  assert.equal(markRange({ audio: { in: -5, out: 100 } }), null, "antes del inicio");
  assert.equal(markRange({ audio: { in: 1.5, out: 100 } }), null, "fotograma fraccionario");
});
