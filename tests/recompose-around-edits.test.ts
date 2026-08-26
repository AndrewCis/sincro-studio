import assert from "node:assert/strict";
import test from "node:test";
import {
  composeSubtitles,
  DEFAULT_SUBTITLE_CONFIG,
  type SubtitleConfig
} from "../packages/subtitle-core/src/index.js";
import {
  recomposeAroundEdits,
  type FrozenCue
} from "../packages/subtitle-core/src/recompose.js";
import type { WordTiming } from "../packages/provider-contracts/src/index.js";

/** Palabras de medio segundo, seguidas, que es lo que devuelve el alineador con habla continua. */
function words(texts: readonly string[], startMs = 0, stepMs = 500): WordTiming[] {
  return texts.map((text, index) => ({
    text,
    startMs: startMs + index * stepMs,
    endMs: startMs + index * stepMs + stepMs - 20
  }));
}

const FRASE = words([
  "Vamos", "a", "grabar", "en", "la", "casa", "grande", "esta", "semana",
  "y", "el", "lunes", "seguimos", "en", "el", "faro", "hasta", "tarde"
]);

const CONFIG: Partial<SubtitleConfig> = { mediaDurationMs: 20_000, maxCharactersPerLine: 42, maxLines: 2 };

test("sin nada congelado es indistinguible de componer y ya está", () => {
  // Es la garantía de que esta ruta no cambia lo que sale de un trabajo que nadie ha tocado.
  const directa = composeSubtitles([...FRASE], CONFIG);
  const alrededor = recomposeAroundEdits(FRASE, [], CONFIG);
  assert.deepEqual(
    alrededor.cues.map((cue) => ({ id: cue.id, startMs: cue.startMs, endMs: cue.endMs, text: cue.text })),
    directa.cues.map((cue) => ({ id: cue.id, startMs: cue.startMs, endMs: cue.endMs, text: cue.text }))
  );
  assert.equal(alrededor.preserved, 0);
  assert.deepEqual(alrededor.warnings, directa.warnings);
});

test("un cue editado a mano sale con su texto y sus tiempos exactos", () => {
  const congelado: FrozenCue = {
    startMs: 3_000,
    endMs: 5_500,
    text: "en la Casa Grande esta semana",
    lines: ["en la Casa Grande esta semana"]
  };
  const resultado = recomposeAroundEdits(FRASE, [congelado], CONFIG);
  const encontrado = resultado.cues.find((cue) => cue.startMs === congelado.startMs);
  assert.ok(encontrado, "el cue congelado tiene que estar en el resultado");
  assert.equal(encontrado.endMs, congelado.endMs);
  assert.equal(encontrado.text, congelado.text);
  assert.equal(resultado.preserved, 1);
});

test("cambiar caracteres por línea recompone lo demás y no toca lo editado", () => {
  const congelado: FrozenCue = { startMs: 3_000, endMs: 5_500, text: "TEXTO A MANO", lines: ["TEXTO A MANO"] };
  const ancho = recomposeAroundEdits(FRASE, [congelado], { ...CONFIG, maxCharactersPerLine: 60 });
  const estrecho = recomposeAroundEdits(FRASE, [congelado], { ...CONFIG, maxCharactersPerLine: 20 });

  const editadoAncho = ancho.cues.find((cue) => cue.text === "TEXTO A MANO");
  const editadoEstrecho = estrecho.cues.find((cue) => cue.text === "TEXTO A MANO");
  assert.ok(editadoAncho && editadoEstrecho);
  assert.equal(editadoAncho.startMs, editadoEstrecho.startMs);
  assert.equal(editadoAncho.endMs, editadoEstrecho.endMs);

  // Y lo que no se tocó sí responde al parámetro. Se compara el reparto en líneas y no el texto:
  // con tramos cortos la agrupación no cambia, y afirmar que sí sería una prueba que pasa por
  // casualidad con otra frase de ejemplo.
  assert.notEqual(ancho.recomposed, 0);
  assert.notDeepEqual(
    ancho.cues.filter((cue) => cue.words.length > 0).map((cue) => cue.lines),
    estrecho.cues.filter((cue) => cue.words.length > 0).map((cue) => cue.lines)
  );
});

test("ningún cue recompuesto invade el tramo congelado", () => {
  // El compositor estira el último cue hasta la duración legible mínima; sin techo por tramo, ese
  // estirón se comería el principio del texto escrito a mano.
  const congelado: FrozenCue = { startMs: 4_000, endMs: 6_000, text: "A MANO", lines: ["A MANO"] };
  const resultado = recomposeAroundEdits(FRASE, [congelado], CONFIG);
  for (const cue of resultado.cues) {
    if (cue.text === "A MANO") continue;
    const solapa = cue.startMs <= congelado.endMs && cue.endMs >= congelado.startMs;
    assert.equal(solapa, false, `el cue ${cue.id} (${cue.startMs}-${cue.endMs}) invade lo editado`);
  }
});

test("una palabra a caballo del borde va a un solo lado", () => {
  // Con cualquier criterio de solape se contaría dos veces y saldría repetida en pantalla.
  const congelado: FrozenCue = { startMs: 3_200, endMs: 5_000, text: "A MANO", lines: ["A MANO"] };
  const resultado = recomposeAroundEdits(FRASE, [congelado], CONFIG);
  const recompuesto = resultado.cues.filter((cue) => cue.words.length > 0);
  const todas = recompuesto.flatMap((cue) => cue.words.map((word) => `${word.startMs}:${word.text}`));
  assert.equal(new Set(todas).size, todas.length, "una palabra aparece en dos cues");
});

test("los cues salen ordenados y numerados de corrido", () => {
  const congelados: FrozenCue[] = [
    { startMs: 3_000, endMs: 4_500, text: "UNO", lines: ["UNO"] },
    { startMs: 7_000, endMs: 8_500, text: "DOS", lines: ["DOS"] }
  ];
  const resultado = recomposeAroundEdits(FRASE, congelados, CONFIG);
  assert.equal(resultado.preserved, 2);
  resultado.cues.forEach((cue, index) => {
    assert.equal(cue.id, index + 1);
    if (index > 0) {
      assert.ok(cue.startMs > resultado.cues[index - 1]!.endMs, `el cue ${cue.id} se solapa con el anterior`);
    }
  });
});

test("dos tramos congelados que se solapan no producen cues cruzados", () => {
  // El estudio lo impide, pero esto también lee de un archivo que pudo escribirse a mano.
  const congelados: FrozenCue[] = [
    { startMs: 3_000, endMs: 6_000, text: "UNO", lines: ["UNO"] },
    { startMs: 5_000, endMs: 7_000, text: "DOS", lines: ["DOS"] }
  ];
  const resultado = recomposeAroundEdits(FRASE, congelados, CONFIG);
  assert.equal(resultado.preserved, 1, "el segundo tramo se descarta en vez de romper la composición");
  assert.ok(resultado.cues.some((cue) => cue.text === "UNO"));
});

test("un cue editado que cubre todo el material deja el resultado sólo con él", () => {
  const congelado: FrozenCue = { startMs: 0, endMs: 20_000, text: "TODO A MANO", lines: ["TODO A MANO"] };
  const resultado = recomposeAroundEdits(FRASE, [congelado], CONFIG);
  assert.equal(resultado.cues.length, 1);
  assert.equal(resultado.recomposed, 0);
  assert.equal(resultado.cues[0]?.text, "TODO A MANO");
});

test("un cue congelado no se mueve para abrir la separación, y el aviso queda a la vista", () => {
  /**
   * D-029 abre el hueco recortando el final del cue anterior. Cuando ese anterior es trabajo manual
   * no se recorta: se deja el hueco corto y `validateCues` lo reporta. Preferir el aviso a tocar lo
   * que escribió una persona es justamente la promesa de esta función.
   */
  const congelado: FrozenCue = { startMs: 0, endMs: 2_980, text: "A MANO", lines: ["A MANO"] };
  const resultado = recomposeAroundEdits(FRASE, [congelado], { ...CONFIG, minGapMs: 80 });
  const editado = resultado.cues.find((cue) => cue.text === "A MANO");
  assert.equal(editado?.endMs, 2_980, "el cue editado conserva su final exacto");
  const siguiente = resultado.cues.find((cue) => cue.startMs > 2_980);
  assert.ok(siguiente);
  assert.ok(siguiente.startMs - 2_980 <= 80, "el caso de prueba no reproduce el hueco corto");
  assert.ok(
    resultado.warnings.some((warning) => warning.code === "short_gap"),
    "el hueco corto tiene que reportarse"
  );
});

test("el texto congelado se respeta aunque no quepa en los caracteres por línea", () => {
  // Recortarlo o volver a partirlo sería reescribir lo que decidió una persona.
  const largo = "Una línea escrita a mano que pasa holgadamente del ancho configurado en el proyecto";
  const congelado: FrozenCue = { startMs: 3_000, endMs: 6_000, text: largo, lines: [largo] };
  const resultado = recomposeAroundEdits(FRASE, [congelado], { ...CONFIG, maxCharactersPerLine: 20 });
  const editado = resultado.cues.find((cue) => cue.startMs === 3_000);
  assert.equal(editado?.text, largo);
  assert.deepEqual(editado?.lines, [largo]);
});

test("respeta la duración del medio como techo del último tramo", () => {
  const congelado: FrozenCue = { startMs: 1_000, endMs: 2_000, text: "A MANO", lines: ["A MANO"] };
  const resultado = recomposeAroundEdits(FRASE, [congelado], { ...CONFIG, mediaDurationMs: 9_500 });
  for (const cue of resultado.cues) {
    assert.ok(cue.endMs <= 9_500, `el cue ${cue.id} termina en ${cue.endMs}, después del medio`);
  }
});

test("una separación distinta recompone lo libre sin tocar lo congelado", () => {
  const congelado: FrozenCue = { startMs: 3_000, endMs: 5_500, text: "A MANO", lines: ["A MANO"] };
  const sinHueco = recomposeAroundEdits(FRASE, [congelado], { ...CONFIG, minGapMs: 1 });
  const conHueco = recomposeAroundEdits(FRASE, [congelado], { ...CONFIG, minGapMs: 200 });
  for (const resultado of [sinHueco, conHueco]) {
    const editado = resultado.cues.find((cue) => cue.text === "A MANO");
    assert.equal(editado?.startMs, 3_000);
    assert.equal(editado?.endMs, 5_500);
  }
});

test("el compositor por defecto no se ve afectado por esta ruta", () => {
  // `DEFAULT_SUBTITLE_CONFIG` se comparte por referencia en varios sitios: mutarlo aquí saldría muy
  // lejos de este archivo.
  const antes = JSON.stringify(DEFAULT_SUBTITLE_CONFIG);
  recomposeAroundEdits(FRASE, [{ startMs: 1_000, endMs: 2_000, text: "X", lines: ["X"] }], CONFIG);
  assert.equal(JSON.stringify(DEFAULT_SUBTITLE_CONFIG), antes);
});

test("ningún cue termina en el milisegundo en que empieza el congelado", () => {
  /**
   * Regresión: el tramo libre acababa **en** el inicio del congelado, así que un cue recompuesto
   * podía terminar justo donde empezaba el editado. No se ve en pantalla, pero el SRT, el estudio y
   * el control de calidad exigen que un cue empiece después de que acabe el anterior, y la prueba
   * de aceptación de P1-04 se caía por eso con dos ediciones a la vez.
   */
  const congelados: FrozenCue[] = [
    { startMs: 2_000, endMs: 3_500, text: "UNO", lines: ["UNO"] },
    { startMs: 6_000, endMs: 7_500, text: "DOS", lines: ["DOS"] }
  ];
  for (const ancho of [8, 14, 25, 42, 70]) {
    const resultado = recomposeAroundEdits(FRASE, congelados, { ...CONFIG, maxCharactersPerLine: ancho });
    resultado.cues.forEach((cue, indice) => {
      if (indice === 0) return;
      const anterior = resultado.cues[indice - 1]!;
      assert.ok(
        cue.startMs > anterior.endMs,
        `con ${ancho}: el cue ${cue.id} empieza en ${cue.startMs} y el anterior acaba en ${anterior.endMs}`
      );
    });
  }
});
