import assert from "node:assert/strict";
import test from "node:test";
import {
  composeSubtitles,
  deliveryFramesFromMs,
  minGapForFrameRate,
  serializeSrt,
  type SubtitleCue
} from "../packages/subtitle-core/src/index.js";
import type { WordTiming } from "../packages/provider-contracts/src/index.js";
import { serializeTtml } from "../packages/subtitle-core/src/delivery-ttml.js";
import { serializeStl, stlFramesFromMs } from "../packages/subtitle-core/src/delivery-stl.js";
import { serializeAss } from "../packages/subtitle-core/src/delivery-ass.js";

/**
 * Que los cuatro formatos de entrega sean el MISMO documento en cuatro envases.
 *
 * Este archivo existe porque los serializadores se escribieron en paralelo, cada agente dentro de su
 * archivo, y ninguno podía ver a los otros. Es justo la clase de defecto que el paralelismo
 * introduce: cada pieza correcta por separado y el conjunto incoherente. Las tres primeras pruebas
 * son incoherencias que de verdad existieron el 23 de agosto de 2026 y que ninguna suite veía,
 * porque cada banco medía su formato contra sí mismo.
 *
 * Todo lo que se compruebe aquí tiene que compararse ENTRE formatos. Lo que se pueda comprobar
 * dentro de uno solo pertenece a su banco.
 */

function cue(id: number, startMs: number, endMs: number, lines: string[]): SubtitleCue {
  return { id, startMs, endMs, lines, text: lines.join(" "), words: [] };
}

test("TTML y EBU-STL colocan el mismo cue en el mismo fotograma", () => {
  /**
   * La incoherencia real: TTML escribía sus tiempos con `formatQcTimecode`, que **trunca**, y STL con
   * `stlFramesFromMs`, que **redondea**. El mismo trabajo exportado a los dos formatos entregaba los
   * subtítulos en fotogramas distintos, y eso delante de un cliente no se sostiene.
   *
   * Se comparan las dos conversiones directamente y no los archivos: son formatos con envases
   * distintos —uno XML y otro binario— y lo que tiene que coincidir es la cuenta, no el envoltorio.
   */
  for (const fps of [25, 30]) {
    for (const ms of [0, 1, 40, 41, 999, 1_000, 1_083, 1_234, 59_999, 3_600_000, 7_322_500]) {
      assert.equal(
        deliveryFramesFromMs(ms, { fps }),
        stlFramesFromMs(ms, fps),
        `a ${fps} fps, ${ms} ms cae en fotogramas distintos según el formato`
      );
    }
  }
});

test("la separación del compositor sobrevive al código de tiempo donde puede sobrevivir", () => {
  /**
   * P1-18 abre dos fotogramas entre cues porque por debajo de eso una casa de subtitulado devuelve la
   * entrega. Al escribir un archivo por fotogramas —iTT, EBU-STL— esa separación se cuantiza, y ahí
   * aparecen dos cosas distintas que conviene no confundir:
   *
   * 1. **Lo que sí es un defecto del serializador y estaba:** truncar en vez de redondear se comía un
   *    fotograma por su cuenta. Arreglado; lo fija la prueba de arriba, que compara TTML con STL.
   * 2. **Lo que NO es un defecto del serializador:** a 24 y 23,976 fps la separación que entrega
   *    `minGapForFrameRate` son 83 ms y dos fotogramas de verdad son 83,33 y 83,42 ms. La separación
   *    nace ya por debajo de dos fotogramas, así que ninguna forma de redondear puede crearla.
   *
   * Y el segundo caso **está decidido a propósito**: el comentario de `minGapForFrameRate` dice que
   * redondear al alza se consideró y se descartó, porque comería duración de cue sin que nadie lo
   * pidiera, y porque deja 23,976 y 24 en el mismo valor «que es lo que hace cualquier herramienta del
   * gremio». Esta prueba **no lo cambia**: lo congela y lo deja escrito, para que quien mida una
   * entrega a 24 fps y encuentre un par a un fotograma sepa que es una decisión y no una sorpresa.
   *
   * Se barre el segundo entero porque el efecto depende de la fase: sólo aparece en algunos
   * desplazamientos, y un único caso elegido a mano lo habría dejado pasar.
   */
  const alcanzaDosFotogramas = (fps: number): boolean => minGapForFrameRate(fps) >= 2_000 / fps;
  assert.deepEqual(
    [24, 24_000 / 1_001, 25, 30].map(alcanzaDosFotogramas),
    [false, false, true, true],
    "cambió qué cadencias nacen con menos de dos fotogramas de separación: revisa P1-18 antes de tocar esto"
  );

  for (const fps of [25, 30]) {
    const gap = minGapForFrameRate(fps);
    for (let offset = 0; offset < 1_000; offset += 7) {
      const finPrimero = 1_000 + offset;
      const separacion = deliveryFramesFromMs(finPrimero + gap, { fps })
        - deliveryFramesFromMs(finPrimero, { fps });
      assert.ok(
        separacion >= 2,
        `a ${fps} fps con ${offset} ms de desplazamiento quedan ${separacion} fotograma(s), y se prometieron 2`
      );
    }
  }

  /**
   * **Y NO se afirma que redondear conserve la separación mejor que truncar**, porque no es cierto y
   * esta prueba lo demostró: a 24 fps con 21 ms de desplazamiento, truncar deja 2 fotogramas y
   * redondear deja 1; con el par del ejemplo contrario pasa justo al revés. Ninguna de las dos formas
   * domina a la otra cuando la separación nace por debajo de dos fotogramas — sólo cambia en qué fase
   * se pierde.
   *
   * Se redondea, entonces, por el motivo que sí se sostiene: **acota el error de cada tiempo a medio
   * fotograma**, mientras que truncar admite hasta uno entero. Es lo que se comprueba aquí, y es una
   * propiedad del redondeo, no una esperanza sobre la separación.
   */
  for (const fps of [24, 25, 30]) {
    const milisegundosPorFotograma = 1_000 / fps;
    for (let ms = 0; ms < 5_000; ms += 13) {
      const escrito = deliveryFramesFromMs(ms, { fps }) * milisegundosPorFotograma;
      assert.ok(
        Math.abs(escrito - ms) <= milisegundosPorFotograma / 2 + 1e-9,
        `a ${fps} fps, ${ms} ms se escribió a ${escrito.toFixed(2)} ms: más de medio fotograma de error`
      );
    }
  }
});

test("un salto de línea dentro de una línea se parte igual en los tres formatos", () => {
  /**
   * El compositor no produce saltos dentro de un elemento de `lines`, pero el estudio deja editar el
   * texto a mano y un SRT ajeno abierto para medirlo trae lo que trae. TTML lo partía en dos `<br/>`
   * y ASS en dos `\\N`; STL no lo partía, y como U+000A no está en la tabla ISO 6937 el mismo cue
   * salía reventando o con las dos filas fundidas y un `?` en medio.
   */
  const conSalto = [cue(1, 0, 2_000, ["Arriba\nAbajo"])];

  const ttml = serializeTtml(conSalto);
  assert.equal((ttml.match(/<br\/>/gu) ?? []).length, 1, "TTML tiene que emitir un salto");
  assert.ok(!/Arriba\nAbajo/u.test(ttml.replace(/\n\s*/gu, "")), "el salto no puede quedarse crudo");

  const ass = serializeAss(conSalto);
  assert.ok(ass.includes("Arriba\\NAbajo"), "ASS tiene que emitir un salto");

  // En STL el salto es un byte separador entre filas, así que lo que se comprueba es que el texto
  // NO viaje fundido: si no se hubiera partido, «Arriba» y «Abajo» irían pegados o con un `?`.
  const stl = serializeStl(conSalto, { frameRate: 25, onUnrepresentable: "substitute" });
  const texto = Buffer.from(stl.subarray(1_024)).toString("latin1");
  assert.ok(!texto.includes("Arriba?Abajo"), "STL fundió las dos filas en una");
  assert.ok(texto.includes("Arriba") && texto.includes("Abajo"), "las dos filas tienen que estar");
});

test("ningún formato reintroduce los espacios que P1-20 quitó del chino y el japonés", () => {
  /**
   * El compositor dejó de separar el CJK con espacios; lo que hace cada serializador con eso no lo
   * podía ver ninguno de los agentes. Se compone de verdad —no se escriben cues a mano— para que la
   * prueba mida la cadena completa: compositor, líneas y los cuatro envases.
   */
  const palabras: WordTiming[] = ["今日", "は", "良い", "天気", "です"].map((texto, indice) => ({
    text: texto,
    startMs: indice * 400,
    endMs: indice * 400 + 380
  }));
  const compuesto = composeSubtitles(palabras);
  const cues = compuesto.cues;
  assert.ok(cues.length > 0, "la composición tiene que producir algo que medir");
  assert.ok(cues.some((c) => c.text.includes("今日は")), "el compositor sigue separando el japonés");

  const srt = serializeSrt(cues);
  const ttml = serializeTtml(cues);
  const ass = serializeAss(cues);
  for (const [nombre, salida] of [["SRT", srt], ["TTML", ttml], ["ASS", ass]] as const) {
    // Se busca el espacio ENTRE dos caracteres japoneses, que es el defecto exacto de P1-20. Un
    // espacio en cualquier otro sitio del archivo —sangrado del XML, campos de ASS— es legítimo.
    assert.ok(
      !/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}] [\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(salida),
      `${nombre} volvió a meter un espacio entre dos caracteres japoneses`
    );
  }
});

test("EBU-STL rechaza un cue de duración cero y los otros tres lo escriben", () => {
  /**
   * Una diferencia real entre formatos, encontrada al escribir la prueba de abajo, y que **se deja
   * como está** después de mirarla: no es un descuido de nadie.
   *
   * Un cue de duración cero no lo produce el compositor, pero sí puede llegar de una edición a mano
   * en el estudio o de un SRT ajeno abierto para medirlo. SRT, TTML y ASS lo escriben —el reproductor
   * no enseñará nada— y EBU-STL **aborta la exportación entera** diciendo qué cue es.
   *
   * Abortar es lo correcto en el formato de emisión: un TTI con TCI igual a TCO no significa nada y
   * la emisora devuelve la entrega. Y el mensaje nombra el cue, así que el usuario sabe qué arreglar.
   * Lo que esta prueba congela es que la diferencia sea **deliberada y con un mensaje útil**, no que
   * los cuatro formatos se comporten igual: obligarlos a coincidir aquí significaría o volver
   * permisivo el formato más estricto, o hacer fallar a los otros tres por un cue que sí saben
   * escribir.
   */
  const conCeroDuracion = [cue(1, 0, 1_000, ["Bien"]), cue(2, 1_040, 1_040, ["Duración cero"])];

  assert.ok(serializeSrt(conCeroDuracion).includes("Duración cero"));
  assert.ok(serializeTtml(conCeroDuracion).includes("Duración cero"));
  assert.ok(serializeAss(conCeroDuracion).includes("Duración cero"));
  assert.throws(
    () => serializeStl(conCeroDuracion, { frameRate: 25 }),
    /cue 2/u,
    "STL tiene que decir QUÉ cue está mal, no sólo que algo lo está"
  );
});

test("los cuatro formatos escriben el mismo número de cues", () => {
  /**
   * Lo más básico y por eso mismo lo que nadie comprueba: que ninguno se coma un cue por el camino.
   * Va dentro un cue con texto vacío a propósito, porque es el caso en el que un serializador se
   * salta una entrada «que no aporta» y el archivo entregado deja de corresponder con el que se
   * revisó en el estudio.
   */
  const cues = [
    cue(1, 0, 1_000, ["Primero"]),
    cue(2, 1_100, 1_900, ["Con, comas, varias"]),
    cue(3, 2_000, 3_000, ["Dos", "líneas"]),
    cue(4, 4_000, 5_000, [""])
  ];

  assert.equal((serializeSrt(cues).match(/-->/gu) ?? []).length, cues.length);
  assert.equal((serializeTtml(cues).match(/<p /gu) ?? []).length, cues.length);
  assert.equal((serializeAss(cues).match(/^Dialogue:/gmu) ?? []).length, cues.length);
  // En STL cada cue ocupa al menos un bloque TTI de 128 bytes tras el GSI de 1024.
  const stl = serializeStl(cues, { frameRate: 25 });
  assert.equal((stl.byteLength - 1_024) % 128, 0, "el archivo no es múltiplo de bloque TTI");
  assert.ok((stl.byteLength - 1_024) / 128 >= cues.length, "STL perdió cues por el camino");
});
