import assert from "node:assert/strict";
import test from "node:test";
import {
  encodeIso6937,
  findUnrepresentableCharacters,
  formatStlTimecode,
  serializeStl,
  serializeStlWithReport,
  STL_GSI_BLOCK_BYTES,
  STL_TEXT_FIELD_BYTES,
  STL_TTI_BLOCK_BYTES,
  stlFramesFromMs,
  stlMsFromFrames,
  stlTimecode
} from "../packages/subtitle-core/src/delivery-stl.js";
import type { StlOptions, StlSerializableCue } from "../packages/subtitle-core/src/delivery-stl.js";

/** Cadencia de trabajo de casi todas las pruebas: 25 fps es el `STL25.01` europeo. */
const PAL: StlOptions = { frameRate: 25 };

function cue(id: number, startMs: number, endMs: number, ...lines: string[]): StlSerializableCue {
  return { id, startMs, endMs, lines };
}

const CUES: StlSerializableCue[] = [
  cue(1, 1_000, 3_000, "Buenas tardes."),
  cue(2, 3_080, 5_000, "¿Cuántos años?"),
  cue(3, 5_080, 7_000, "Hola", "Adiós")
];

/** El bloque TTI número `index`, ya sin el GSI de delante. */
function tti(bytes: Uint8Array, index: number): Uint8Array {
  const offset = STL_GSI_BLOCK_BYTES + index * STL_TTI_BLOCK_BYTES;
  return bytes.subarray(offset, offset + STL_TTI_BLOCK_BYTES);
}

/** El campo de texto de un TTI: los 112 bytes que van detrás de los 16 de cabecera. */
function textField(bytes: Uint8Array, index: number): Uint8Array {
  return tti(bytes, index).subarray(16, 16 + STL_TEXT_FIELD_BYTES);
}

/** Un campo del GSI leído como texto, que es como están escritos todos menos el propio TF. */
function gsiText(bytes: Uint8Array, offset: number, length: number): string {
  return String.fromCharCode(...bytes.subarray(offset, offset + length));
}

/** El TF sin el relleno 0x8F del final, que es lo que se compara byte a byte. */
function usedText(bytes: Uint8Array, index: number): number[] {
  const field = [...textField(bytes, index)];
  let end = field.length;
  while (end > 0 && field[end - 1] === 0x8f) end -= 1;
  return field.slice(0, end);
}

/**
 * Previene que un campo del GSI o un bloque TTI cambie de tamaño.
 *
 * Es la primera comprobación del formato y la más barata: el lector salta 1024 bytes y luego avanza
 * de 128 en 128, así que un byte de más en cualquier sitio no produce un archivo con un error, sino
 * uno en el que todo lo que va detrás está desplazado y se lee como basura sin que nada proteste.
 */
test("el GSI ocupa 1024 bytes y cada TTI 128", () => {
  const bytes = serializeStl(CUES, PAL);
  assert.equal(bytes.length, STL_GSI_BLOCK_BYTES + CUES.length * STL_TTI_BLOCK_BYTES);
  assert.equal(bytes.length, 1_024 + 3 * 128);
  for (let index = 0; index < CUES.length; index += 1) {
    assert.equal(tti(bytes, index).length, 128);
  }
});

/** Un archivo sin cues sigue siendo un archivo: el GSI existe y declara cero de todo. */
test("sin cues se escribe sólo el GSI y declara cero bloques", () => {
  const bytes = serializeStl([], PAL);
  assert.equal(bytes.length, STL_GSI_BLOCK_BYTES);
  assert.equal(gsiText(bytes, 238, 5), "00000");
  assert.equal(gsiText(bytes, 243, 5), "00000");
  assert.equal(gsiText(bytes, 264, 8), "00000000");
});

/**
 * Previene que el recuento de bloques deje de coincidir con el archivo.
 *
 * TNB no es decorativo: hay lectores que reservan memoria con él y dejan de leer al llegar a su
 * cuenta. Si dice menos bloques de los que hay, los últimos subtítulos desaparecen sin ningún error.
 */
test("hay un TTI por cue y el TNB del GSI cuenta los que hay de verdad", () => {
  const report = serializeStlWithReport(CUES, PAL);
  assert.equal(report.ttiBlockCount, 3);
  assert.equal(report.subtitleCount, 3);
  assert.equal(gsiText(report.bytes, 238, 5), "00003");
  assert.equal(gsiText(report.bytes, 243, 5), "00003");
});

/**
 * Previene que un campo del GSI corra a todos los que van detrás.
 *
 * Las longitudes son fijas y el relleno es espacio; un campo con un carácter de más desplaza el resto
 * del bloque y el lector no se entera, porque lee lo que haya en el desplazamiento que le toca.
 */
test("los campos del GSI caen en su desplazamiento exacto", () => {
  const bytes = serializeStl(CUES, { ...PAL, languageCode: "0A", countryOfOrigin: "ECU" });
  assert.equal(gsiText(bytes, 0, 3), "850");
  assert.equal(gsiText(bytes, 3, 8), "STL25.01");
  assert.equal(gsiText(bytes, 11, 1), "0");
  assert.equal(gsiText(bytes, 12, 2), "00");
  assert.equal(gsiText(bytes, 14, 2), "0A");
  // Los títulos y los nombres se quedan en blanco cuando no se declaran: son 32 espacios, no ceros.
  assert.equal(gsiText(bytes, 16, 32), " ".repeat(32));
  assert.equal(gsiText(bytes, 224, 6), "      ");
  assert.equal(gsiText(bytes, 236, 2), "00");
  assert.equal(gsiText(bytes, 248, 3), "001");
  // MNC y MNR se miden sobre el propio archivo: la fila más larga es «¿Cuántos años?».
  assert.equal(gsiText(bytes, 251, 2), "14");
  assert.equal(gsiText(bytes, 253, 2), "02");
  assert.equal(gsiText(bytes, 255, 1), "1");
  assert.equal(gsiText(bytes, 256, 8), "00000000");
  // TCF es el código de tiempo del primer cue: 1000 ms a 25 fps son 25 fotogramas, o sea un segundo.
  assert.equal(gsiText(bytes, 264, 8), "00000100");
  assert.equal(gsiText(bytes, 272, 1), "1");
  assert.equal(gsiText(bytes, 273, 1), "1");
  assert.equal(gsiText(bytes, 274, 3), "ECU");
  // El área reservada y la de usuario quedan en blanco hasta el final del bloque.
  assert.equal(gsiText(bytes, 373, 75), " ".repeat(75));
  assert.equal(gsiText(bytes, 448, 576), " ".repeat(576));
});

/**
 * Previene que el código de tiempo pierda o invente fotogramas al ir y volver.
 *
 * A 30 fps un fotograma no dura 33 ms justos, así que redondear mal en cualquiera de los dos sentidos
 * desplaza el subtítulo un fotograma cada pocos segundos, que es justo el error que nadie ve en el
 * archivo y todos ven en pantalla.
 */
test("el código de tiempo va y vuelve a fotogramas sin perder ninguno", () => {
  for (const fps of [25, 30] as const) {
    for (let frames = 0; frames < 400; frames += 1) {
      assert.equal(stlFramesFromMs(stlMsFromFrames(frames, fps), fps), frames);
    }
  }
  assert.deepEqual(stlTimecode(3_723_450, 25), { hours: 1, minutes: 2, seconds: 3, frames: 11 });
  assert.equal(formatStlTimecode(3_723_450, 25), "01020311");
  assert.equal(formatStlTimecode(3_723_450, 30), "01020314");
  assert.equal(formatStlTimecode(0, 25), "00000000");
});

/**
 * Previene que TCI y TCO se escriban como texto o al revés.
 *
 * Los ocho bytes de tiempo de un TTI son binarios, no ASCII: si se escribieran como caracteres, un
 * segundo saldría como 0x31 y el subtítulo aparecería a la hora 49.
 */
test("TCI y TCO son cuatro bytes binarios cada uno", () => {
  const bytes = serializeStl([cue(1, 3_723_450, 3_725_000, "Hola")], PAL);
  const block = tti(bytes, 0);
  assert.deepEqual([...block.subarray(5, 9)], [1, 2, 3, 11]);
  // 3 725 000 ms a 25 fps son 93 125 fotogramas: 1:02:05 y cero fotogramas.
  assert.deepEqual([...block.subarray(9, 13)], [1, 2, 5, 0]);
});

/**
 * Previene que SN se escriba en el orden de bytes equivocado.
 *
 * Es el único campo binario de más de un byte del formato y va en little-endian; escribirlo al revés
 * numera el subtítulo 1 como el 256 y el archivo se lee desordenado.
 */
test("SN es little-endian y empieza en cero", () => {
  const many = Array.from({ length: 300 }, (_, index) => cue(index + 1, index * 2_000, index * 2_000 + 1_500, "Hola"));
  const bytes = serializeStl(many, PAL);
  assert.deepEqual([...tti(bytes, 0).subarray(1, 3)], [0, 0]);
  assert.deepEqual([...tti(bytes, 259).subarray(1, 3)], [3, 1]);
});

/**
 * Previene que un acento salga como un byte suelto de Latin-1.
 *
 * Es el fallo que este módulo existe para no cometer: ISO 6937 pone el diacrítico **delante** de la
 * letra, así que `á` son 0xC2 0x61. Un archivo con el 0xE1 de Latin-1 se escribe sin protestar, pasa
 * cualquier validación de tamaño y sale con basura donde iban las tildes.
 */
test("las tildes españolas salen como diacrítico más letra, byte a byte", () => {
  assert.deepEqual([...encodeIso6937("Corazón")], [0x43, 0x6f, 0x72, 0x61, 0x7a, 0xc2, 0x6f, 0x6e]);
  assert.deepEqual(
    [...encodeIso6937("¿Cuántos años?")],
    [0xbf, 0x43, 0x75, 0xc2, 0x61, 0x6e, 0x74, 0x6f, 0x73, 0x20, 0x61, 0xc4, 0x6e, 0x6f, 0x73, 0x3f]
  );
  assert.deepEqual([...encodeIso6937("pingüino")], [0x70, 0x69, 0x6e, 0x67, 0xc8, 0x75, 0x69, 0x6e, 0x6f]);
  assert.deepEqual([...encodeIso6937("Ñ")], [0xc4, 0x4e]);
  // Y lo mismo dentro del archivo: el TF del segundo cue lleva exactamente esos bytes.
  const bytes = serializeStl(CUES, PAL);
  assert.deepEqual(
    usedText(bytes, 1),
    [0xbf, 0x43, 0x75, 0xc2, 0x61, 0x6e, 0x74, 0x6f, 0x73, 0x20, 0x61, 0xc4, 0x6e, 0x6f, 0x73, 0x3f]
  );
});

/**
 * Previene que un SRT ajeno con acentos descompuestos salga distinto del mismo texto precompuesto.
 *
 * Unicode admite `á` como un carácter o como `a` más un acento combinante, y un archivo de otra casa
 * puede traer cualquiera de los dos. Sin normalizar, la forma descompuesta dejaba el acento suelto
 * detrás de la letra y salían tres bytes en vez de dos.
 */
test("el texto descompuesto produce los mismos bytes que el precompuesto", () => {
  assert.deepEqual([...encodeIso6937("Corazo\u0301n")], [...encodeIso6937("Corazón")]);
  assert.deepEqual([...encodeIso6937("An\u0303o")], [...encodeIso6937("Año")]);
});

/**
 * Previene que las filas de un cue se peguen o que el hueco sobrante se rellene con espacios.
 *
 * El relleno del TF es 0x8F, no 0x20: un espacio se ve como un espacio y descoloca el centrado de la
 * fila, y el separador de filas es 0x8A, no un salto de línea.
 */
test("las filas van separadas por 0x8A y el resto del TF se rellena con 0x8F", () => {
  const bytes = serializeStl(CUES, PAL);
  const field = textField(bytes, 2);
  assert.deepEqual(
    usedText(bytes, 2),
    [0x48, 0x6f, 0x6c, 0x61, 0x8a, 0x41, 0x64, 0x69, 0xc2, 0x6f, 0x73]
  );
  assert.equal(field[11], 0x8f);
  assert.equal(field[STL_TEXT_FIELD_BYTES - 1], 0x8f);
});

/**
 * Previene que un cue largo se recorte en silencio y que la partición corte un carácter por la mitad.
 *
 * Un carácter acentuado son dos bytes que tienen que viajar juntos: partirlos entre dos bloques deja
 * un diacrítico sin letra al final de uno y una letra sin diacrítico al principio del otro.
 */
test("un cue que no cabe en 112 bytes se parte en bloques de extensión sin romper un carácter", () => {
  // 57 aes acentuadas son 114 bytes: caben 56 en el primer bloque y la 57 va entera al segundo.
  const long = cue(1, 1_000, 6_000, "á".repeat(57));
  const report = serializeStlWithReport([long], PAL);
  assert.equal(report.ttiBlockCount, 2);
  assert.equal(report.subtitleCount, 1);
  assert.equal(report.bytes.length, STL_GSI_BLOCK_BYTES + 2 * STL_TTI_BLOCK_BYTES);
  assert.equal(gsiText(report.bytes, 238, 5), "00002");
  assert.equal(gsiText(report.bytes, 243, 5), "00001");
  const first = textField(report.bytes, 0);
  const second = textField(report.bytes, 1);
  assert.equal(first[110], 0xc2);
  assert.equal(first[111], 0x61);
  assert.equal(second[0], 0xc2);
  assert.equal(second[1], 0x61);
  assert.equal(second[2], 0x8f);
  // EBN: los bloques de continuación se numeran y el último lleva 0xFF.
  assert.equal(tti(report.bytes, 0)[3], 0x00);
  assert.equal(tti(report.bytes, 1)[3], 0xff);
  // Los dos bloques son el mismo subtítulo: mismo SN y mismos códigos de tiempo. El EBN queda fuera
  // de la comparación a propósito, porque es justo el byte que tiene que diferir entre ellos.
  assert.deepEqual([...tti(report.bytes, 0).subarray(1, 3)], [...tti(report.bytes, 1).subarray(1, 3)]);
  assert.deepEqual([...tti(report.bytes, 0).subarray(5, 13)], [...tti(report.bytes, 1).subarray(5, 13)]);
});

/** Un cue que cabe justo lleva un solo bloque, y ése también termina con EBN 0xFF. */
test("un cue de un solo bloque lleva igualmente EBN 0xFF", () => {
  const bytes = serializeStl(CUES, PAL);
  assert.equal(tti(bytes, 0)[3], 0xff);
});

/**
 * Previene que un carácter imposible se convierta en un byte cualquiera.
 *
 * Es la regla del módulo: lo que no está en la tabla no se aproxima. Por defecto se falla, y el
 * mensaje nombra el carácter con su punto de código porque «no se puede representar €» no dice cuál
 * de los símbolos parecidos llegó.
 */
test("un carácter irrepresentable falla por defecto y nombra su punto de código", () => {
  assert.throws(
    () => serializeStl([cue(1, 1_000, 3_000, "Cuesta 10€")], PAL),
    /U\+20AC/u
  );
  assert.throws(() => encodeIso6937("漢"), /no se puede representar/u);
  assert.deepEqual(findUnrepresentableCharacters("Cuesta 10€ o 20€"), ["€", "€"]);
  assert.deepEqual(findUnrepresentableCharacters("¿Cuántos años?"), []);
});

/**
 * Previene que una sustitución llegue al archivo sin que nadie se entere.
 *
 * Sustituir sólo es aceptable si se avisa: el informe tiene que decir en qué cue y qué carácter, para
 * que quien entrega pueda decidir si arregla el subtítulo o acepta la interrogación.
 */
test("con «substitute» el carácter imposible sale como «?» y viaja en el informe", () => {
  const report = serializeStlWithReport(
    [cue(7, 1_000, 3_000, "Cuesta 10€")],
    { ...PAL, onUnrepresentable: "substitute" }
  );
  assert.deepEqual(report.substitutions, [
    { cueId: 7, character: "€", replacement: "?", reason: "unrepresentable" }
  ]);
  assert.equal(usedText(report.bytes, 0).at(-1), 0x3f);
});

/**
 * Previene que la raya de diálogo desaparezca o rompa la entrega.
 *
 * ISO 6937 no tiene la raya U+2014 y sí la barra horizontal U+2015, que es la que el formato usa para
 * el diálogo. Se traduce **y se dice**, porque una traducción callada es indistinguible de un byte
 * inventado.
 */
test("la raya y los puntos suspensivos se traducen a su equivalente y se avisan", () => {
  const report = serializeStlWithReport(
    [cue(1, 1_000, 3_000, "—Espera…"), cue(2, 3_080, 5_000, "Sin\u00a0corte")],
    PAL
  );
  assert.deepEqual(report.substitutions, [
    { cueId: 1, character: "—", replacement: "―", reason: "equivalent" },
    { cueId: 1, character: "…", replacement: "...", reason: "equivalent" },
    { cueId: 2, character: "\u00a0", replacement: " ", reason: "equivalent" }
  ]);
  const first = usedText(report.bytes, 0);
  assert.equal(first[0], 0xd0);
  assert.deepEqual(first.slice(-3), [0x2e, 0x2e, 0x2e]);
  assert.equal(usedText(report.bytes, 1)[3], 0x20);
});

/**
 * Previene que se entregue un archivo sin saber la cadencia, o con una que el formato no declara.
 *
 * Los cues están en milisegundos y el STL sólo tiene fotogramas. EBU Tech 3264 define únicamente
 * STL25.01 y STL30.01, así que 24 y 23,976 no se aproximan a 25: se rechazan, porque aproximarlas
 * desincroniza la entrega y esa decisión no es de este módulo.
 */
test("sin cadencia, o con una que el formato no declara, se falla con un mensaje claro", () => {
  // Así llega desde un contrato sin validar: el campo simplemente no viene.
  assert.throws(() => serializeStl(CUES, {} as StlOptions), /no llegó ninguna/u);
  assert.throws(() => serializeStl(CUES, { frameRate: 24 }), /25 o 30/u);
  assert.throws(() => serializeStl(CUES, { frameRate: 23.976 }), /25 o 30/u);
  assert.throws(() => serializeStl(CUES, { frameRate: 29.97 }), /25 o 30/u);
  assert.throws(() => serializeStl(CUES, { frameRate: 50 }), /25 o 30/u);
  assert.equal(gsiText(serializeStl(CUES, { frameRate: 30 }), 3, 8), "STL30.01");
});

/**
 * Previene que la cuantización a fotogramas produzca un subtítulo invisible o dos a la vez.
 *
 * El orden y la separación se exigen en milisegundos, y de ahí sale la garantía: redondeando al
 * fotograma más próximo, dos cues que no se solapan en milisegundos no pueden invertirse. Lo que sí
 * cabe es un cue más corto que medio fotograma, que quedaría con duración cero y no se vería nunca.
 */
test("un cue invertido, solapado o más corto que un fotograma se rechaza", () => {
  assert.throws(() => serializeStl([cue(1, 3_000, 1_000, "Hola")], PAL), /termina antes/u);
  assert.throws(
    () => serializeStl([cue(1, 1_000, 3_000, "Hola"), cue(2, 2_000, 4_000, "Adiós")], PAL),
    /se solapa/u
  );
  assert.throws(() => serializeStl([cue(1, 1_000, 1_010, "Hola")], PAL), /menos de un fotograma/u);
  // A 30 fps ese mismo cue tampoco llega: son 10 ms contra los 33 que dura un fotograma.
  assert.throws(() => serializeStl([cue(1, 1_000, 1_010, "Hola")], { frameRate: 30 }), /menos de un fotograma/u);
});

/**
 * Previene que los metadatos del GSI se escriban en ISO 6937.
 *
 * El GSI va en la página de códigos que él mismo declara —aquí 850—, no en la tabla de los subtítulos.
 * Confundirlas deja un título con acentos rotos en la cabecera de un archivo por lo demás correcto:
 * `ó` es 0xA2 en CP850 y dos bytes en ISO 6937.
 */
test("los títulos del GSI se codifican en la página 850, no en ISO 6937", () => {
  const bytes = serializeStl(CUES, { ...PAL, originalProgrammeTitle: "Corazón", publisher: "Sincro" });
  assert.deepEqual([...bytes.subarray(16, 23)], [0x43, 0x6f, 0x72, 0x61, 0x7a, 0xa2, 0x6e]);
  assert.equal(bytes[23], 0x20);
  assert.equal(gsiText(bytes, 277, 6), "Sincro");
  assert.throws(
    () => serializeStl(CUES, { ...PAL, originalProgrammeTitle: "Cuesta 10€" }),
    /850/u
  );
  assert.throws(
    () => serializeStl(CUES, { ...PAL, originalProgrammeTitle: "T".repeat(33) }),
    /OPT/u
  );
});

/**
 * Previene que el posicionamiento vertical deje de anclarse abajo al cambiar el número de filas.
 *
 * VP es la fila de la **primera** línea, así que un cue de dos líneas empieza una fila más arriba que
 * uno de una. Calcularlo al revés sube los subtítulos de dos líneas fuera de la zona segura.
 */
test("VP ancla la última fila abajo y sube según cuántas líneas tenga el cue", () => {
  const bytes = serializeStl(CUES, PAL);
  assert.equal(tti(bytes, 0)[13], 22);
  assert.equal(tti(bytes, 2)[13], 21);
  const raised = serializeStl(CUES, { ...PAL, bottomRow: 20 });
  assert.equal(tti(raised, 0)[13], 20);
  assert.equal(tti(raised, 2)[13], 19);
  assert.throws(() => serializeStl(CUES, { ...PAL, bottomRow: 0 }), /entre 1 y 23/u);
  assert.throws(() => serializeStl(CUES, { ...PAL, bottomRow: 24 }), /entre 1 y 23/u);
});

/** Los campos fijos del TTI: un solo grupo, sin estado acumulativo, centrado y sin comentarios. */
test("SGN, CS, JC y CF llevan los valores declarados por el módulo", () => {
  const block = tti(serializeStl(CUES, PAL), 0);
  assert.equal(block[0], 0x00);
  assert.equal(block[4], 0x00);
  assert.equal(block[14], 0x02);
  assert.equal(block[15], 0x00);
});

/** Las fechas del GSI se validan antes de escribirse: seis dígitos o nada. */
test("una fecha del GSI que no sea AAMMDD se rechaza", () => {
  assert.equal(gsiText(serializeStl(CUES, { ...PAL, creationDate: "260823" }), 224, 6), "260823");
  assert.throws(() => serializeStl(CUES, { ...PAL, creationDate: "2026-08-23" }), /AAMMDD/u);
  assert.throws(() => serializeStl(CUES, { ...PAL, revisionDate: "23ago" }), /AAMMDD/u);
  assert.throws(() => serializeStl(CUES, { ...PAL, languageCode: "es" }), /LC/u);
  assert.throws(() => serializeStl(CUES, { ...PAL, countryOfOrigin: "Ecuador" }), /CO/u);
});

/** Serializar dos veces el mismo material da el mismo archivo: la función no lee el reloj. */
test("la serialización es determinista", () => {
  assert.deepEqual([...serializeStl(CUES, PAL)], [...serializeStl(CUES, PAL)]);
});

test("una fila demasiado larga nombra el subtitulo, no un campo de cabecera", () => {
  /**
   * El campo MNC del GSI son dos digitos, asi que una fila de mas de 99 caracteres no se puede
   * declarar y el archivo no se puede escribir. Fallar es correcto; lo que no lo era es el mensaje:
   * lo lanzaba `putNumber` hablando de «el campo MNC del GSI», que no le dice nada a quien tiene que
   * arreglarlo y ni siquiera decia QUE subtitulo mirar.
   *
   * El caso llega solo: P1-14 existe justo para abrir la entrega de otra casa y medirla, y un SRT
   * ajeno con una linea larga sin partir es lo mas normal del mundo.
   */
  const error = (() => {
    try {
      serializeStl([
        { id: 1, startMs: 0, endMs: 1_000, lines: ["corta"] },
        { id: 2, startMs: 2_000, endMs: 3_000, lines: ["a".repeat(105)] }
      ], { frameRate: 25 });
      return null;
    } catch (motivo) { return motivo as Error; }
  })();
  assert.ok(error, "una fila de 105 caracteres no se puede escribir en EBU-STL");
  assert.match(error.message, /subtitulo 2|subtítulo 2/u, "tiene que decir CUAL es el subtitulo");
  assert.match(error.message, /105/u, "y cuanto mide de mas");
  assert.ok(!/MNC/u.test(error.message), "nombrar el campo de cabecera no ayuda a quien lo arregla");

  // Y 99 justos si entran: el limite es el del campo, no una redondez elegida a ojo.
  assert.doesNotThrow(() => serializeStl(
    [{ id: 1, startMs: 0, endMs: 1_000, lines: ["a".repeat(99)] }],
    { frameRate: 25 }
  ));
});

test("un subtitulo antes del inicio de programa se rechaza en vez de entregarse", () => {
  /**
   * El TCP del GSI y los codigos de tiempo de cada TTI viven en la MISMA linea de tiempo. Declarar
   * un arranque a las 10 h con el primer cue en 00:00:01:00 describe un archivo imposible: el
   * subtitulo cae diez horas antes de que empiece el programa.
   *
   * Nadie lo comprobaba. El archivo salia y la incoherencia la descubria la emisora, que es el
   * peor sitio y el mas tarde. Lo encontro la lente de especificacion del 23 de agosto de 2026.
   */
  const cues = [{ id: 1, startMs: 1_000, endMs: 3_000, lines: ["Hola"] }];
  assert.throws(
    () => serializeStl(cues, { frameRate: 25, startOfProgrammeMs: 36_000_000 }),
    /antes de que empiece/u
  );

  // Con los cues ya desplazados a esa linea, el archivo sale: es la forma correcta de entregarlo.
  assert.doesNotThrow(() => serializeStl(
    [{ id: 1, startMs: 36_001_000, endMs: 36_003_000, lines: ["Hola"] }],
    { frameRate: 25, startOfProgrammeMs: 36_000_000 }
  ));

  // Y sin declarar arranque no hay nada que comprobar: es el caso de siempre.
  assert.doesNotThrow(() => serializeStl(cues, { frameRate: 25 }));
});
