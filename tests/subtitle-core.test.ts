import assert from "node:assert/strict";
import test from "node:test";
import {
  composeSubtitles,
  DEFAULT_SUBTITLE_CONFIG,
  formatSrtTimestamp,
  FRAME_RATE_RANGE,
  isMinGapMode,
  isUsableFrameRate,
  joinTokens,
  MIN_GAP_RANGE_MS,
  minGapForFrameRate,
  parseSrt,
  readingCharacterCount,
  resolveMinGap,
  serializeSrt,
  subtitleReadingSpeed,
  validateCues,
  wrapWords
} from "../packages/subtitle-core/src/index.js";
import type { SubtitleCue } from "../packages/subtitle-core/src/index.js";
import type { WordTiming } from "../packages/provider-contracts/src/index.js";

const text = "La Ing. María compró 12,5 kg de café ecuatoriano para la demostración final del sistema.";
const words: WordTiming[] = text.split(" ").map((token, index) => ({
  text: token,
  startMs: index * 420,
  endMs: index * 420 + 340
}));

/** Palabras pegadas unas a otras: el caso en el que el compositor tenía que abrir el hueco a mano. */
const CONTINUOUS_TOKENS = ["hoy", "el", "taller", "abre", "a", "las", "ocho"];
const continuousSpeech: WordTiming[] = Array.from({ length: 35 }, (_, index) => ({
  text: CONTINUOUS_TOKENS[index % CONTINUOUS_TOKENS.length]!,
  startMs: index * 400,
  endMs: index * 400 + 400
}));
const CONTINUOUS_CONFIG = { minDurationMs: 1_000, maxDurationMs: 3_000, mediaDurationMs: 20_000 };

/** Habla tan apretada que ni siquiera se llega a la duración mínima: el peor caso posible. */
const dense: WordTiming[] = Array.from({ length: 30 }, (_, index) => ({
  text: `palabra${index}`,
  startMs: index * 120,
  endMs: index * 120 + 300
}));
const DENSE_CONFIG = { maxCharactersPerLine: 20, minDurationMs: 500, mediaDurationMs: 10_000 };

/**
 * Cadencia al filo: cada cue dura 1150 ms contra una duración mínima de 1000.
 *
 * Con 80 ms el recorte cabe por poco —queda en 1070 ms— y con 320 ya no cabe. Es el único material
 * que distingue «recortar todo lo que se pueda» de «recortar sólo cuando sobra tiempo»: en los
 * materiales holgados, un techo legible con margen de más pasa desapercibido.
 */
const tightCadence: WordTiming[] = Array.from({ length: 8 }, (_, index) => ({
  text: `palabra${index}`,
  startMs: index * 1_150,
  endMs: index * 1_150 + 1_100
}));
const TIGHT_CADENCE_CONFIG = {
  maxCharactersPerLine: 1,
  maxLines: 1,
  minDurationMs: 1_000,
  maxDurationMs: 3_000,
  mediaDurationMs: 12_000
};

function cueGaps(cues: readonly SubtitleCue[]): number[] {
  return cues.slice(1).map((cue, index) => cue.startMs - cues[index]!.endMs);
}

function cueStarts(cues: readonly SubtitleCue[]): number[] {
  return cues.map((cue) => cue.startMs);
}

test("la velocidad de lectura ignora espacios y puntuación", () => {
  assert.equal(readingCharacterCount("Hola, mundo!"), 9);
  assert.equal(subtitleReadingSpeed("Hola, mundo!", 1_000), 9);
});

test("tolera desviaciones mínimas sobre el objetivo de lectura", () => {
  const warnings = validateCues([{
    id: 1,
    startMs: 0,
    endMs: 1_000,
    text: "abcdefghijklmnopqr",
    lines: ["abcdefghijklmnopqr"],
    words: []
  }], DEFAULT_SUBTITLE_CONFIG);
  assert.equal(warnings.some((warning) => warning.code === "reading_speed"), false);
});

for (const maxCharactersPerLine of [1, 20, 32, 37, 42, 48, 60, 80]) {
  test(`respeta ${maxCharactersPerLine} caracteres por línea`, () => {
    const result = composeSubtitles(words, { maxCharactersPerLine, mediaDurationMs: 20_000 });
    assert.ok(result.cues.length > 0);
    for (const cue of result.cues) {
      assert.ok(cue.lines.length <= 2);
      for (const line of cue.lines) {
        assert.ok(line.length <= maxCharactersPerLine || !line.includes(" "), line);
      }
    }
    assert.equal(result.warnings.some((warning) => warning.code === "line_too_long"), false);
  });
}

test("no solapa cues ni cuando la separación pedida no cabe", () => {
  const result = composeSubtitles(dense, DENSE_CONFIG);
  for (let index = 1; index < result.cues.length; index += 1) {
    assert.ok(result.cues[index]!.startMs > result.cues[index - 1]!.endMs);
  }
  assert.equal(result.warnings.some((warning) => warning.code === "overlap"), false);
});

test("avisa también cuando una edición queda por debajo de la duración mínima", () => {
  const warnings = validateCues([{
    id: 1,
    startMs: 0,
    endMs: 500,
    text: "Muy breve",
    lines: ["Muy breve"],
    words: []
  }], DEFAULT_SUBTITLE_CONFIG);
  assert.equal(warnings.some((warning) => warning.code === "duration"), true);
});

test("serializa SRT con milisegundos y CRLF de Windows", () => {
  const result = composeSubtitles(words, { mediaDurationMs: 20_000 });
  assert.match(result.srt, /^1\r\n00:00:00,000 --> /);
  assert.equal(result.srt.endsWith("\r\n"), true);
  assert.equal(formatSrtTimestamp(3_726_045), "01:02:06,045");
});

test("permite 1–80 y conserva palabras indivisibles completas", () => {
  const oneCharacter = composeSubtitles(words, { maxCharactersPerLine: 1, maxLines: 1, mediaDurationMs: 20_000 });
  assert.equal(oneCharacter.cues[0]?.lines[0], "La");
  assert.equal(oneCharacter.cues.every((cue) => cue.lines.length === 1), true);
  assert.throws(() => composeSubtitles(words, { maxCharactersPerLine: 0 }), /1 y 80/);
  assert.throws(() => composeSubtitles(words, { maxCharactersPerLine: 81 }), /1 y 80/);
});

/**
 * Qué se acusa y qué se exime por línea larga, fila a fila.
 *
 * La exención se probaba con «no lleva espacios», y en chino, japonés y coreano no hay espacios entre
 * palabras: 90 caracteres bajo el perfil de 42 no se marcaban jamás, ni aquí ni en el informe que el
 * usuario le manda a su cliente. Lo que exime a una línea es **no poder partirla**, que no es lo
 * mismo. Cada fila lleva el motivo por el que está.
 */
const LINEAS_LARGAS: ReadonlyArray<readonly [string, string, boolean]> = [
  // El este de Asia parte entre caracteres: la línea es larga y se puede arreglar, así que se acusa.
  ["chino", "中文字幕行".repeat(18), true],
  ["japonés", "日本語の字幕".repeat(15), true],
  ["coreano", "한국어자막".repeat(18), true],
  // El coreano sí usa espacios entre palabras; estaba cubierto por la prueba vieja y tiene que seguir.
  ["coreano con espacios", "한국어 자막 줄이 ".repeat(9).trim(), true],
  ["tailandés", "คำบรรยายไทย".repeat(9), true],
  // Y lo que de verdad no se puede partir sigue exento: acusarlo es ruido sobre el que nadie actúa.
  ["latino sin espacios", "a".repeat(90), false],
  ["URL", "https://ejemplo.com/temporada-1/episodio-12/entrega-final-revisada.html", false],
  ["compuesto alemán", "Donaudampfschifffahrtsgesellschaftskapitaenswitwenversicherung", false],
  // Con espacios se acusa desde siempre; es el control de que el arreglo no cambió lo que ya medía.
  ["latino con espacios", "palabra ".repeat(15).trim(), true]
];

test("una línea larga sólo se exime cuando de verdad no se puede partir", () => {
  for (const [etiqueta, linea, acusada] of LINEAS_LARGAS) {
    // Sin esto, una fila exenta pasaría por buena sólo porque su línea cabía en el límite.
    assert.ok(linea.length > DEFAULT_SUBTITLE_CONFIG.maxCharactersPerLine, `${etiqueta}: ${linea.length}`);
    const warnings = validateCues([{
      id: 1,
      startMs: 0,
      endMs: 5_000,
      text: linea,
      lines: [linea],
      words: []
    }], DEFAULT_SUBTITLE_CONFIG);
    assert.equal(
      warnings.some((warning) => warning.code === "line_too_long"),
      acusada,
      `${etiqueta}, ${linea.length} caracteres`
    );
  }
});

test("el corte de línea es determinista", () => {
  const tokens = ["uno", "dos", "tres", "cuatro", "cinco", "seis"];
  assert.deepEqual(wrapWords(tokens, 15, 2), wrapWords(tokens, 15, 2));
});

// ---------------------------------------------------------------------------
// P1-18 · separación mínima entre cues
//
// La regla es de entrega, no de reproducción: por debajo de dos fotogramas el ojo no ve el
// parpadeo que le dice que el texto cambió y lee dos cues como uno solo. Sin estas pruebas la
// regla se rompe en la primera refactorización del compositor y nadie se entera hasta que una
// agencia rechaza el archivo.
// ---------------------------------------------------------------------------

test("con el valor por defecto ningún par consecutivo baja del umbral profesional", () => {
  // El 80 va escrito a mano a propósito: comparar contra `DEFAULT_SUBTITLE_CONFIG` dejaría pasar
  // que alguien bajara el valor por defecto, que es justo el cambio que rompe la entrega.
  assert.equal(DEFAULT_SUBTITLE_CONFIG.minGapMs, 80, "dos fotogramas a 25 fps");
  const result = composeSubtitles(continuousSpeech, CONTINUOUS_CONFIG);
  assert.ok(result.cues.length >= 3, "el material de prueba debe producir varios cues");
  for (const gap of cueGaps(result.cues)) {
    assert.ok(gap >= DEFAULT_SUBTITLE_CONFIG.minGapMs, `separación de ${gap} ms`);
  }
  assert.equal(result.warnings.some((warning) => warning.code === "short_gap"), false);
  assert.equal(result.warnings.some((warning) => warning.code === "overlap"), false);
});

test("ningún inicio de cue se mueve con ningún valor de separación", () => {
  const materials = [
    { label: "frase", words, overrides: { mediaDurationMs: 20_000 } },
    { label: "habla continua", words: continuousSpeech, overrides: CONTINUOUS_CONFIG },
    { label: "habla apretada", words: dense, overrides: DENSE_CONFIG }
  ];
  for (const material of materials) {
    // La referencia es la salida anterior a P1-18: si algún inicio cambia, la lectura se
    // desincroniza respecto a lo que se oye, y eso no lo arregla ningún ajuste posterior.
    const reference = composeSubtitles(material.words, { ...material.overrides, minGapMs: 1 });
    for (const minGapMs of [MIN_GAP_RANGE_MS.minimum, 1, 20, 80, 160, 320, MIN_GAP_RANGE_MS.maximum]) {
      const result = composeSubtitles(material.words, { ...material.overrides, minGapMs });
      assert.deepEqual(
        cueStarts(result.cues),
        cueStarts(reference.cues),
        `${material.label} con ${minGapMs} ms movió algún inicio`
      );
      for (const cue of result.cues) {
        assert.equal(cue.startMs, cue.words[0]?.startMs, `${material.label}: el inicio se soltó del habla`);
      }
    }
  }
});

test("sólo se renuncia a la separación cuando el cue anterior ya no da más de sí", () => {
  // Las demás pruebas fijan «cuando se rinde, avisa»; ésta fija «sólo se rinde si no queda otra».
  // Sin ella, añadir margen de seguridad al techo legible haría que el compositor abandonara la
  // separación antes de tiempo y reintrodujera pares por debajo del umbral con la suite en verde.
  const materials = [
    { label: "frase", words, overrides: { mediaDurationMs: 20_000 } },
    { label: "habla continua", words: continuousSpeech, overrides: CONTINUOUS_CONFIG },
    { label: "habla apretada", words: dense, overrides: DENSE_CONFIG },
    { label: "cadencia al filo", words: tightCadence, overrides: TIGHT_CADENCE_CONFIG }
  ];
  for (const material of materials) {
    for (const minGapMs of [40, 80, 160, 320, MIN_GAP_RANGE_MS.maximum]) {
      const config = { ...DEFAULT_SUBTITLE_CONFIG, ...material.overrides, minGapMs };
      const result = composeSubtitles(material.words, config);
      result.cues.slice(1).forEach((cue, index) => {
        const previous = result.cues[index]!;
        const gap = cue.startMs - previous.endMs;
        if (gap >= minGapMs) return;
        // La única excusa admitida: recortar más dejaría al cue anterior por debajo de lo legible.
        assert.ok(
          previous.endMs - previous.startMs <= config.minDurationMs,
          `${material.label} con ${minGapMs} ms: ${gap} ms de separación y el cue ${previous.id} `
          + `dura ${previous.endMs - previous.startMs} ms, de sobra para recortar`
        );
        // Y la renuncia queda reportada en el cue de la derecha.
        assert.ok(
          result.warnings.some((warning) => warning.code === "short_gap" && warning.cueId === cue.id),
          `${material.label} con ${minGapMs} ms: la separación corta del cue ${cue.id} quedó sin avisar`
        );
      });
    }
  }
});

test("avisa en vez de forzar un cue ilegible cuando el anterior ya está en su duración mínima", () => {
  // Dos palabras sueltas separadas por 150 ms. Con 1 carácter por línea cada palabra es su propio
  // cue, y el primero necesita sus 1000 ms completos: recortar 80 ms lo dejaría por debajo de la
  // duración legible, así que se conserva la duración y se reporta el par.
  const tight: WordTiming[] = [
    { text: "uno", startMs: 0, endMs: 900 },
    { text: "dos", startMs: 1_050, endMs: 1_900 }
  ];
  const result = composeSubtitles(tight, {
    maxCharactersPerLine: 1,
    maxLines: 1,
    minDurationMs: 1_000,
    mediaDurationMs: 5_000
  });
  assert.equal(result.cues.length, 2);
  assert.equal(result.cues[0]!.endMs - result.cues[0]!.startMs, 1_000, "no se recorta por debajo de lo legible");
  assert.equal(result.cues[1]!.startMs, 1_050, "el inicio del segundo cue sigue anclado al habla");
  assert.equal(result.warnings.some((warning) => warning.code === "duration"), false);
  const shortGap = result.warnings.find((warning) => warning.code === "short_gap");
  assert.ok(shortGap, "la imposibilidad tiene que quedar reportada, no silenciada");
  assert.equal(shortGap.cueId, 2);
  assert.match(shortGap.message, /50 ms/);
  assert.match(shortGap.message, /80 ms/);
});

test("el valor antiguo de un milisegundo reproduce la salida anterior a P1-18", () => {
  // Tiempos capturados con el compositor de `baseline-0.0.1`, antes de que existiera `minGapMs`.
  // Si alguna vez dejan de coincidir es que se rompió la compatibilidad con salidas ya entregadas.
  const antes = [[0, 2_799], [2_800, 5_599], [5_600, 8_399], [8_400, 11_199], [11_200, 14_000]];
  const result = composeSubtitles(continuousSpeech, { ...CONTINUOUS_CONFIG, minGapMs: 1 });
  assert.deepEqual(result.cues.map((cue) => [cue.startMs, cue.endMs]), antes);
  assert.deepEqual(cueGaps(result.cues), [1, 1, 1, 1]);
  // Con 1 ms el par cumple lo pedido: no hay nada que avisar.
  assert.equal(result.warnings.some((warning) => warning.code === "short_gap"), false);
});

test("recomponer con otra separación no altera las palabras normalizadas", () => {
  // Invariante 5 de CLAUDE.md: este parámetro recompone, no vuelve a transcribir. Lo único que
  // puede cambiar entre dos valores es el final de cada cue.
  const entrada = continuousSpeech.map((word) => ({ ...word }));
  const reference = composeSubtitles(entrada, { ...CONTINUOUS_CONFIG, minGapMs: 1 });
  for (const minGapMs of [0, 40, 80, 250, 500]) {
    const result = composeSubtitles(entrada, { ...CONTINUOUS_CONFIG, minGapMs });
    assert.deepEqual(result.cues.map((cue) => cue.words), reference.cues.map((cue) => cue.words));
    assert.deepEqual(result.cues.map((cue) => cue.text), reference.cues.map((cue) => cue.text));
    assert.deepEqual(result.cues.map((cue) => cue.lines), reference.cues.map((cue) => cue.lines));
  }
  assert.deepEqual(entrada, continuousSpeech, "componer no puede tocar las palabras que recibe");
});

test("rechaza separaciones fuera del rango admitido", () => {
  assert.throws(() => composeSubtitles(words, { minGapMs: -1 }), /separación mínima entre cues/);
  assert.throws(() => composeSubtitles(words, { minGapMs: MIN_GAP_RANGE_MS.maximum + 1 }), /separación mínima entre cues/);
  assert.throws(() => composeSubtitles(words, { minGapMs: 80.5 }), /separación mínima entre cues/);
});

test("valida la separación en un archivo ya compuesto", () => {
  // El caso real: un SRT entregado antes de P1-18, releído para revisarlo.
  const antiguo = composeSubtitles(continuousSpeech, { ...CONTINUOUS_CONFIG, minGapMs: 1 });
  const warnings = validateCues(parseSrt(antiguo.srt), { ...DEFAULT_SUBTITLE_CONFIG, ...CONTINUOUS_CONFIG });
  const shortGaps = warnings.filter((warning) => warning.code === "short_gap");
  assert.equal(shortGaps.length, 4);
  assert.deepEqual(shortGaps.map((warning) => warning.cueId), [2, 3, 4, 5]);
  assert.equal(warnings.some((warning) => warning.code === "overlap"), false);
});

test("deriva la separación de la cadencia: dos fotogramas redondeados al milisegundo", () => {
  // La tabla que motiva todo esto. 80 ms son correctos a 25 fps y quedan cortos a 24, que es
  // exactamente por lo que una casa de subtitulado devuelve una entrega por 3 ms.
  assert.equal(minGapForFrameRate(24), 83);
  assert.equal(minGapForFrameRate(25), 80);
  assert.equal(minGapForFrameRate(30), 67);
  assert.equal(minGapForFrameRate(50), 40);
  assert.equal(minGapForFrameRate(60), 33);
  assert.equal(minGapForFrameRate(48), 42);
});

test("las cadencias fraccionarias no se redondean a la entera antes de derivar", () => {
  // La afirmación que de verdad protege la regla. Con 23,976 y 29,97 esta prueba no distinguía
  // nada: redondeadas o no, dan el mismo milisegundo, así que cambiar la derivación a
  // `2000 / Math.round(fps)` la dejaba en verde. Hace falta una cadencia donde el redondeo SÍ mueva
  // el resultado: a 12,5 fps dos fotogramas son 160 ms, y redondeando la cadencia a 13 saldrían 154.
  for (const [fps, esperado] of [[12.5, 160], [6.25, 320], [7.5, 267]] as const) {
    assert.equal(minGapForFrameRate(fps), esperado, `${fps} fps`);
    // Y esto deja escrito por qué sirven estos casos y no 23,976: aquí redondear cambia el número.
    assert.notEqual(esperado, Math.round(2_000 / Math.round(fps)), `${fps} fps no distingue el redondeo`);
  }
  // 24000/1001 es 23,976023976… y llega así desde ffprobe. Aquí 23,976 y 24 coinciden en 83 ms,
  // pero la derivación parte del valor exacto, no de una cadencia entera inventada.
  assert.equal(minGapForFrameRate(24_000 / 1_001), 83);
  assert.equal(minGapForFrameRate(30_000 / 1_001), 67);
  assert.equal(minGapForFrameRate(60_000 / 1_001), 33);
  assert.equal(minGapForFrameRate(24_000 / 1_001), minGapForFrameRate(24));
  assert.equal(minGapForFrameRate(30_000 / 1_001), minGapForFrameRate(30));
  // El resultado siempre es entero: el SRT no admite más resolución que el milisegundo.
  for (const fps of [23.976, 24, 25, 29.97, 30, 47.952, 50, 59.94, 60, 120]) {
    assert.ok(Number.isInteger(minGapForFrameRate(fps)), `${fps} fps no dio un entero`);
  }
});

test("rechaza cadencias que no son cadencias", () => {
  // 1000 es lo que reporta `r_frame_rate` de un Matroska con base de tiempos en milisegundos.
  // Aceptarlo daría 2 ms de separación, que es peor que admitir que no se conoce la cadencia.
  assert.equal(isUsableFrameRate(1_000), false);
  assert.equal(isUsableFrameRate(0), false);
  assert.equal(isUsableFrameRate(-25), false);
  assert.equal(isUsableFrameRate(Number.NaN), false);
  assert.equal(isUsableFrameRate(Number.POSITIVE_INFINITY), false);
  assert.equal(isUsableFrameRate(null), false);
  assert.equal(isUsableFrameRate("25"), false);
  assert.equal(isUsableFrameRate(FRAME_RATE_RANGE.maximum), true);
  assert.equal(isUsableFrameRate(24_000 / 1_001), true);
  assert.throws(() => minGapForFrameRate(0), /cadencia/);
  assert.throws(() => minGapForFrameRate(1_000), /cadencia/);
});

test("la separación derivada nunca sale del rango que acepta el compositor", () => {
  // A 1 fps dos fotogramas son 2 000 ms, que el compositor rechazaría. Se recorta al tope en vez
  // de producir una configuración que revienta más adelante.
  assert.equal(minGapForFrameRate(FRAME_RATE_RANGE.minimum), MIN_GAP_RANGE_MS.maximum);
  for (const fps of [1, 4, 24, 25, 30, 480]) {
    const derived = minGapForFrameRate(fps);
    assert.ok(derived >= MIN_GAP_RANGE_MS.minimum && derived <= MIN_GAP_RANGE_MS.maximum);
    assert.doesNotThrow(() => composeSubtitles(words, { minGapMs: derived }));
  }
});

test("precedencia de los tres modos: manual gana a cadencia forzada y ésta a la del medio", () => {
  const todo = { minGapMs: 120, projectFrameRate: 24, mediaFrameRate: 25 };
  // Con los tres datos presentes, cada modo elige el suyo y sólo el suyo.
  assert.deepEqual(
    resolveMinGap({ mode: "manual", ...todo }),
    { minGapMs: 120, mode: "manual", source: "manual", frameRate: null }
  );
  assert.deepEqual(
    resolveMinGap({ mode: "project-frame-rate", ...todo }),
    { minGapMs: 83, mode: "project-frame-rate", source: "project-frame-rate", frameRate: 24 }
  );
  assert.deepEqual(
    resolveMinGap({ mode: "automatic", ...todo }),
    { minGapMs: 80, mode: "automatic", source: "media-frame-rate", frameRate: 25 }
  );
  // Sin modo declarado manda el dato más fuerte presente: milisegundos, luego cadencia forzada.
  assert.equal(resolveMinGap(todo).source, "manual");
  assert.equal(resolveMinGap({ projectFrameRate: 24, mediaFrameRate: 25 }).source, "project-frame-rate");
});

test("automático usa la cadencia del medio y la cadencia forzada la ignora", () => {
  assert.equal(resolveMinGap({ mode: "automatic", mediaFrameRate: 24 }).minGapMs, 83);
  assert.equal(resolveMinGap({ mode: "automatic", mediaFrameRate: 24_000 / 1_001 }).minGapMs, 83);
  assert.equal(resolveMinGap({ mode: "automatic", mediaFrameRate: 30 }).minGapMs, 67);
  // Un medio a 25 con el proyecto forzado a 24: manda el proyecto, que es para lo que existe.
  const forzado = resolveMinGap({ mode: "project-frame-rate", projectFrameRate: 24, mediaFrameRate: 25 });
  assert.equal(forzado.minGapMs, 83);
  assert.equal(forzado.frameRate, 24);
});

test("sin cadencia legible cae a los 80 ms de siempre y lo declara", () => {
  // Éste es el caso del archivo de sólo audio y el de un contenedor que no declara cadencia.
  for (const mediaFrameRate of [null, undefined, 0, 1_000, Number.NaN]) {
    const resolution = resolveMinGap({ mode: "automatic", mediaFrameRate });
    assert.equal(resolution.minGapMs, DEFAULT_SUBTITLE_CONFIG.minGapMs);
    // `source: "default"` es lo que permite a la interfaz decir que no conoce la cadencia en vez
    // de enseñar 80 ms como si los hubiera derivado de algo.
    assert.equal(resolution.source, "default");
    assert.equal(resolution.frameRate, null);
  }
  // La cadencia de proyecto sin valor válido se degrada a la del medio antes que al valor por defecto.
  assert.equal(resolveMinGap({ mode: "project-frame-rate", projectFrameRate: null, mediaFrameRate: 24 }).source, "media-frame-rate");
  assert.equal(resolveMinGap({ mode: "project-frame-rate", projectFrameRate: 900, mediaFrameRate: null }).source, "default");
});

test("un trabajo guardado sin información de cadencia compone exactamente como antes", () => {
  // El contrato de la cola: sin `minGapMode` la cadencia del medio NO se consulta jamás. Si el modo
  // ausente significara «automático», abrir la cola tras actualizar recompondría a 83 ms un trabajo
  // entregado a 80, y el usuario revisaría un archivo distinto del que entregó.
  const anteriorAP118 = resolveMinGap({ mediaFrameRate: 24 });
  assert.equal(anteriorAP118.minGapMs, DEFAULT_SUBTITLE_CONFIG.minGapMs);
  assert.equal(anteriorAP118.source, "default");
  const guardadoConSeparacion = resolveMinGap({ minGapMs: 80, mediaFrameRate: 24 });
  assert.equal(guardadoConSeparacion.minGapMs, 80);
  assert.equal(guardadoConSeparacion.source, "manual");
  // El 1 ms con el que se reproducen entregas anteriores a P1-18 tampoco se toca.
  assert.equal(resolveMinGap({ minGapMs: 1, mediaFrameRate: 24 }).minGapMs, 1);
  assert.equal(resolveMinGap({ minGapMs: 0, mediaFrameRate: 24 }).minGapMs, 0, "0 es un valor elegido, no un hueco");
  // La prueba de verdad: la composición sale idéntica a la de un compositor sin modos.
  const sinModos = composeSubtitles(continuousSpeech, { ...CONTINUOUS_CONFIG, minGapMs: 80 });
  const conModos = composeSubtitles(continuousSpeech, {
    ...CONTINUOUS_CONFIG,
    minGapMs: resolveMinGap({ minGapMs: 80, mediaFrameRate: 24 }).minGapMs
  });
  assert.equal(conModos.srt, sinModos.srt);
});

test("una separación imposible se trata como ausente, no se recorta en silencio", () => {
  // Quien valida la petición ya la rechaza con su mensaje; ajustarla aquí escondería el error.
  assert.equal(resolveMinGap({ mode: "manual", minGapMs: 9_000 }).source, "default");
  assert.equal(resolveMinGap({ mode: "manual", minGapMs: 80.5 }).source, "default");
  assert.equal(resolveMinGap({ mode: "manual", minGapMs: -1 }).minGapMs, DEFAULT_SUBTITLE_CONFIG.minGapMs);
  assert.equal(resolveMinGap().minGapMs, DEFAULT_SUBTITLE_CONFIG.minGapMs);
});

test("valida los modos que llegan por un contrato", () => {
  assert.equal(isMinGapMode("automatic"), true);
  assert.equal(isMinGapMode("project-frame-rate"), true);
  assert.equal(isMinGapMode("manual"), true);
  assert.equal(isMinGapMode("auto"), false);
  assert.equal(isMinGapMode(undefined), false);
  assert.equal(isMinGapMode(null), false);
});

test("componer a 24 fps abre los dos fotogramas que con 80 ms se quedaban cortos", () => {
  // El defecto completo, de punta a punta: mismo material, y la diferencia de 3 ms que decide si la
  // entrega se acepta o se devuelve.
  const gap24 = resolveMinGap({ mode: "automatic", mediaFrameRate: 24 }).minGapMs;
  assert.equal(gap24, 83);
  const composicion = composeSubtitles(continuousSpeech, { ...CONTINUOUS_CONFIG, minGapMs: gap24 });
  const separaciones = composicion.cues.slice(1).map((cue, index) => cue.startMs - composicion.cues[index]!.endMs);
  assert.ok(separaciones.length > 0, "el material de prueba tiene que encadenar cues");
  assert.deepEqual(separaciones.filter((separacion) => separacion < 83), []);
  // Y con los 80 ms del valor por defecto ese mismo material sí entrega pares por debajo de 83.
  const a80 = composeSubtitles(continuousSpeech, { ...CONTINUOUS_CONFIG, minGapMs: 80 });
  const cortas = a80.cues.slice(1)
    .map((cue, index) => cue.startMs - a80.cues[index]!.endMs)
    .filter((separacion) => separacion < 83);
  assert.ok(cortas.length > 0, "sin este trabajo, entregar a 24 fps con 80 ms deja pares cortos");
});

// ---------------------------------------------------------------------------
// P1-20 · lo que se escribe seguido no se separa con espacios
//
// El alineador devuelve tokens y el compositor los unía siempre con `join(" ")`, así que un cue
// chino salía «字 字 字 字». No es cosmético: es ortografía incorrecta en tres de los nueve idiomas
// de la interfaz —un cliente japonés devuelve la entrega antes de leerla— y además inflaba la
// longitud de la línea con espacios que nunca se escriben, de modo que el corte por ancho dejaba
// fuera texto que cabía. Sin estas pruebas el defecto vuelve entero en la primera refactorización
// del compositor, y en latino nadie lo notaría porque ahí no cambia nada.
// ---------------------------------------------------------------------------

/** Chino continuo: el material donde cada frontera entre tokens se escribe pegada. */
const CHINO_TOKENS = ["今天", "天气", "很好", "我们", "一起", "去", "公园", "散步"];
const chino: WordTiming[] = Array.from({ length: 48 }, (_, index) => ({
  text: CHINO_TOKENS[index % CHINO_TOKENS.length]!,
  startMs: index * 380,
  endMs: index * 380 + 360
}));

/** Coreano: escritura que parte la línea entre sílabas pero separa las palabras con espacio. */
const COREANO_TOKENS = ["안녕하세요", "여러분", "오늘은", "날씨가", "좋습니다"];
const coreano: WordTiming[] = Array.from({ length: 30 }, (_, index) => ({
  text: COREANO_TOKENS[index % COREANO_TOKENS.length]!,
  startMs: index * 420,
  endMs: index * 420 + 400
}));

test("dos tokens chinos contiguos se escriben pegados", () => {
  assert.deepEqual(wrapWords(["今天", "天气", "很好"], 42, 2), ["今天天气很好"]);
  assert.deepEqual(wrapWords(["中文", "字幕"], 42, 1), ["中文字幕"]);
});

test("el japonés se une sin espacios y la puntuación no los devuelve", () => {
  assert.deepEqual(wrapWords(["今日", "は", "いい", "天気", "です"], 42, 2), ["今日はいい天気です"]);
  // 。 y 「」 son `Script=Common`, y la prolongación katakana ー es letra pero también `Common`:
  // mirar el último carácter a secas dejaría «世界。 今日» y «コーヒー を», que es el espacio en la
  // palabra katakana más corriente que existe. Por eso el borde salta lo que no declara escritura.
  assert.deepEqual(wrapWords(["世界。", "今日"], 42, 2), ["世界。今日"]);
  assert.deepEqual(wrapWords(["こんにちは", "「世界」"], 42, 2), ["こんにちは「世界」"]);
  assert.deepEqual(wrapWords(["コーヒー", "を", "飲む"], 42, 2), ["コーヒーを飲む"]);
});

test("el coreano conserva sus espacios: el hangul separa las palabras", () => {
  // La trampa del arreglo, y el motivo de que exista `SPACED_WORD_SCRIPTS`. El hangul está en la
  // detección de escrituras del control de calidad porque el coreano PARTE la línea entre sílabas,
  // pero sí separa sus palabras con espacio (띄어쓰기). Unir sus tokens como los chinos habría roto
  // uno de los tres idiomas que este trabajo salva, con la suite en verde.
  assert.deepEqual(wrapWords(["안녕하세요", "여러분", "오늘은"], 42, 2), ["안녕하세요 여러분 오늘은"]);
  const result = composeSubtitles(coreano, { mediaDurationMs: 20_000 });
  assert.ok(result.cues.length > 0);
  for (const cue of result.cues) {
    assert.equal(cue.text, cue.words.map((word) => word.text).join(" "), "el coreano perdió sus espacios");
    assert.equal(cue.lines.join(" "), cue.text);
  }
});

test("la mezcla de latino y CJK conserva los espacios del tramo latino", () => {
  // Sólo se pegan las fronteras donde las DOS escrituras escriben seguido. Pegarlo todo daría
  // «Hola世界otra vez», que no es una palabra en ninguna de las dos escrituras; separarlo todo es el
  // defecto que este trabajo arregla. En medio, el espacio corriente: es lo que hace el gremio y lo
  // único que no pierde información, porque un SRT no sabe expresar el cuarto de cuadratín japonés.
  assert.deepEqual(wrapWords(["Hola", "世界", "otra", "vez"], 42, 2), ["Hola 世界 otra vez"]);
  assert.deepEqual(wrapWords(["世界", "Netflix", "字幕"], 42, 2), ["世界 Netflix 字幕"]);
  /**
   * **Y una cifra dentro de texto japonés ya sale pegada**, que es como se escribe: «東京2026年».
   *
   * Esto era una limitación declarada —el comentario anterior decía que salía «東京 2026 年» y lo
   * llamaba «el lado conservador»— y se cerró el 25 de agosto de 2026 sin buscarlo: al hacer que un
   * token sin escritura propia herede la del contexto para arreglar la puntuación suelta, las cifras
   * entraron por la misma regla. Se acepta a propósito en vez de añadir una excepción para los
   * dígitos: el propio comentario que se sustituye ya decía cuál era la forma correcta.
   *
   * La frontera que **sí** conserva el espacio es la de dos escrituras que existen y se escriben
   * distinto, que es la de arriba: pegar «世界otra» no es una palabra en ninguna de las dos.
   */
  assert.deepEqual(wrapWords(["東京", "2026", "年"], 42, 2), ["東京2026年"]);
  // Y la cifra entre latino y CJK sigue decidiéndose por lo que la rodea, no por sí misma.
  assert.deepEqual(wrapWords(["世界", "2026", "Netflix"], 42, 2), ["世界2026 Netflix"]);
  assert.deepEqual(wrapWords(["Hola", "2026", "世界"], 42, 2), ["Hola 2026 世界"]);
});

test("una línea china ya no cuenta los espacios que nadie escribe", () => {
  // 21 tokens de dos caracteres son exactamente los 42 del perfil predeterminado: la línea entera.
  const tokens = Array.from({ length: 21 }, () => "字幕");
  const lines = wrapWords(tokens, DEFAULT_SUBTITLE_CONFIG.maxCharactersPerLine, 2);
  assert.deepEqual(lines, ["字幕".repeat(21)]);
  assert.equal(lines?.[0]?.length, DEFAULT_SUBTITLE_CONFIG.maxCharactersPerLine);
  // Y éste es el número que medía el compositor viejo sobre los mismos tokens: 62 caracteres, 20 de
  // ellos inventados. Con él, un cue que cabe en una línea se partía en dos y el recuento que el
  // informe publica se iba casi un 50 % por encima de lo que el archivo escribe de verdad.
  assert.equal(tokens.join(" ").length, 62);
  // El corte sigue existiendo y sigue decidiéndose por ancho: 22 tokens son 44 caracteres y ya no
  // caben en una línea, así que se reparten en dos sin que ningún espacio intervenga.
  const dosLineas = wrapWords(Array.from({ length: 22 }, () => "字幕"), 42, 2);
  assert.equal(dosLineas?.length, 2);
  assert.deepEqual(dosLineas?.map((line) => line.length), [22, 22]);
  assert.equal(dosLineas?.join(""), "字幕".repeat(22));
});

test("un cue chino compuesto cabe en el límite que el informe publica", () => {
  const result = composeSubtitles(chino, { mediaDurationMs: 25_000 });
  assert.ok(result.cues.length > 0);
  for (const cue of result.cues) {
    for (const line of cue.lines) {
      assert.ok(line.length <= DEFAULT_SUBTITLE_CONFIG.maxCharactersPerLine, `línea de ${line.length}: ${line}`);
      assert.equal(line.includes(" "), false, line);
    }
    // El texto del cue se une con la misma regla que sus líneas: si no, el control de calidad y el
    // informe medirían unos espacios que ninguna línea del archivo escribe.
    assert.equal(cue.text, cue.lines.join(""));
  }
  assert.equal(result.warnings.some((warning) => warning.code === "line_too_long"), false);
});

test("el latino puro compone exactamente como antes", () => {
  // La comprobación fuerte son las pruebas de arriba: los tiempos capturados de `baseline-0.0.1` y
  // los cortes de línea ya fijados fallarían si la unión de tokens se apartara de `join(" ")` en
  // latino. Aquí queda escrita la propiedad concreta que las sostiene, para que el día que falle se
  // sepa qué se rompió y no sólo que algún número cambió.
  const result = composeSubtitles(words, { mediaDurationMs: 20_000 });
  assert.ok(result.cues.length > 0);
  for (const cue of result.cues) {
    assert.equal(cue.text, cue.words.map((word) => word.text).join(" "));
    assert.equal(cue.lines.join(" "), cue.text);
  }
  assert.deepEqual(wrapWords(["uno", "dos", "tres"], 15, 2), ["uno dos tres"]);
});

test("el recuento de lectura da lo mismo que daba: nunca contó los espacios", () => {
  // Requisito explícito del arreglo. En latino los números no se mueven, y en CJK tampoco: es lo
  // que permite quitar los espacios sin alterar una sola velocidad de lectura ya medida ni cambiar
  // el veredicto del control de calidad sobre un archivo que ya se entregó.
  assert.equal(readingCharacterCount("Hola, mundo!"), 9);
  assert.equal(subtitleReadingSpeed("Hola, mundo!", 1_000), 9);
  assert.equal(readingCharacterCount("字 字 字 字"), readingCharacterCount("字字字字"));
  assert.equal(readingCharacterCount("字字字字"), 4);
  assert.equal(subtitleReadingSpeed("字 字 字 字", 1_000), subtitleReadingSpeed("字字字字", 1_000));
});

test("un SRT entregado antes de este cambio se relee y se reescribe carácter a carácter", () => {
  // Es la razón por la que esto NO necesita una bandera de compatibilidad como el `--gap 1` de
  // P1-18: aquel cambio movía tiempos que una entrega ya había fijado, y el valor viejo seguía
  // siendo una opción editorial legítima. Éste sólo cambia lo que se COMPONE de nuevo; un archivo
  // con los espacios viejos conserva sus líneas al pasar por el estudio, por el control de calidad
  // o por una exportación, y se mide exactamente igual que se medía.
  const antiguo = "1\r\n00:00:01,000 --> 00:00:03,000\r\n字 字 字 字\r\n";
  const cues = parseSrt(antiguo);
  assert.deepEqual(cues[0]?.lines, ["字 字 字 字"]);
  assert.equal(serializeSrt(cues), antiguo);
  assert.equal(readingCharacterCount(cues[0]!.text), 4);
  assert.equal(validateCues(cues, DEFAULT_SUBTITLE_CONFIG).some((warning) => warning.code === "line_too_long"), false);
});

test("la regla de unión es una sola y se puede usar desde fuera del paquete", () => {
  // `joinTokens` se exporta para que ningún otro camino —el estudio rehace las líneas de un cue
  // editado a mano— vuelva a unir con `join(" ")`. Si la regla se implementa dos veces, el mismo cue
  // acaba escrito de dos maneras según por dónde haya pasado, y eso no lo detecta ninguna prueba de
  // este paquete. Aquí queda fijado el contrato que ese cableado va a consumir.
  assert.equal(joinTokens([]), "");
  assert.equal(joinTokens(["solo"]), "solo");
  assert.equal(joinTokens(["uno", "dos"]), "uno dos");
  assert.equal(joinTokens(["今日", "は"]), "今日は");
  assert.equal(joinTokens(["Hola", "世界", "otra"]), "Hola 世界 otra");
  // Fuera del plano básico: se recorre por puntos de código, así que un ideograma extendido —aquí
  // U+20BB7— no se parte por la mitad ni pierde su escritura al mirarlo desde el borde.
  assert.equal(joinTokens(["𠮷野", "家"]), "𠮷野家");
});

test("un cue releído no gana un espacio que el archivo no tiene", () => {
  // Las dos líneas de un cue japonés son una frase partida por ancho, no dos palabras: unirlas con
  // un espacio metía en el informe y en el NLE un carácter que el archivo no lleva.
  const japones = parseSrt("1\r\n00:00:01,000 --> 00:00:03,000\r\n今日は\r\nいい天気です\r\n");
  assert.equal(japones[0]?.text, "今日はいい天気です");
  // Y el latino conserva el espacio entre líneas, que ahí sí separa dos palabras.
  const latino = parseSrt("1\r\n00:00:01,000 --> 00:00:03,000\r\nPrimera línea\r\nsegunda línea\r\n");
  assert.equal(latino[0]?.text, "Primera línea segunda línea");
});

test("la puntuacion del este de Asia no reintroduce los espacios que P1-20 quito", () => {
  /**
   * El mismo defecto que P1-20, en el mismo idioma, entrando por la puerta de al lado: `。`, `，` y
   * `「` son `Script=Common` —no pertenecen a ninguna escritura, igual que la coma latina—, asi que
   * en cuanto el alineador los devuelve como token SUELTO la regla no encontraba escritura a ninguno
   * de sus dos lados y caia al espacio: `こんにちは 。 元気`.
   *
   * La prueba de P1-20 cubria el punto PEGADO al token, asi que la suite no lo veia. Lo encontro la
   * lente de robustez del 23 de agosto de 2026.
   */
  assert.equal(joinTokens(["こんにちは", "。", "元気"]), "こんにちは。元気");
  assert.equal(joinTokens(["字", "，", "字"]), "字，字");
  assert.equal(joinTokens(["字", "「", "字", "」"]), "字「字」");

  // Un cue que EMPIEZA por puntuacion no tiene escritura anterior de la que heredar, asi que se
  // mira hacia adelante. El caso no es raro: en japones un dialogo empieza por `「`.
  assert.equal(joinTokens(["「", "元気", "」"]), "「元気」");

  // Y el latino NO cambia: lo que rodea a su coma tambien se escribe con espacios.
  assert.equal(joinTokens(["Hola", ",", "mundo"]), "Hola , mundo");
  assert.equal(joinTokens(["Hola", "que", "tal"]), "Hola que tal");
  // El coreano tampoco: separa palabras con espacio aunque parta lineas entre silabas.
  assert.equal(joinTokens(["안녕", ".", "하세요"]), "안녕 . 하세요");
  // Y la frontera mixta conserva su espacio, que es la decision de P1-20.
  assert.equal(joinTokens(["Hola", "世界", "otra"]), "Hola 世界 otra");
});
