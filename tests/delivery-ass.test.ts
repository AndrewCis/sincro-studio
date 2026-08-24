import assert from "node:assert/strict";
import test from "node:test";
import {
  ASS_DEFAULT_STYLE_NAME,
  ASS_EVENT_FIELD_NAMES,
  ASS_LINE_BREAK,
  formatAssTimestamp,
  serializeAss
} from "../packages/subtitle-core/src/delivery-ass.js";
import { formatSrtTimestamp } from "../packages/subtitle-core/src/index.js";
import type { SubtitleCue } from "../packages/subtitle-core/src/index.js";

function cue(id: number, startMs: number, endMs: number, lines: string[]): SubtitleCue {
  return { id, startMs, endMs, lines, text: lines.join(" "), words: [] };
}

/** El documento partido en líneas físicas. Un evento de ASS ocupa exactamente una. */
function documentLines(document: string): string[] {
  return document.split("\r\n");
}

function dialogueLines(document: string): string[] {
  return documentLines(document).filter((line) => line.startsWith("Dialogue: "));
}

/**
 * Lee un evento como lo hace un reproductor: parte por las nueve primeras comas y **todo lo que
 * queda es el texto**. Se escribe aquí a propósito, en vez de reutilizar nada del módulo, para que la
 * prueba compruebe el formato de verdad y no la misma idea que tuvo quien lo serializó.
 */
function eventTextField(dialogue: string): string {
  const campos = dialogue.replace(/^Dialogue: /u, "").split(",");
  return campos.slice(ASS_EVENT_FIELD_NAMES.length - 1).join(",");
}

/** Los nueve campos de cabecera del evento, sin el texto. */
function eventHeaderFields(dialogue: string): string[] {
  return dialogue.replace(/^Dialogue: /u, "").split(",").slice(0, ASS_EVENT_FIELD_NAMES.length - 1);
}

function firstDialogue(document: string): string {
  const dialogue = dialogueLines(document)[0];
  assert.ok(dialogue, "El documento debería tener al menos un evento.");
  return dialogue;
}

/**
 * Previene el fallo que parte casi todos los cues en español: escribir el texto como un campo más de
 * la lista que se une con comas.
 *
 * En ASS el texto es el último campo y **no admite escape**: quien lee corta por las nueve primeras
 * comas y el resto es texto. Si el serializador une el texto con los demás, la primera coma de la
 * frase pasa a leerse como separador y todo lo que va detrás se pierde. Con frases de prueba cortas
 * en inglés no se nota; en español la coma está en casi todas.
 */
test("un cue con varias comas conserva el texto entero detrás del noveno campo", () => {
  const texto = "Sí, María, la Ing. llegó a las ocho, con el informe, y se fue";
  const document = serializeAss([cue(1, 1_000, 3_000, [texto])]);
  const dialogue = firstDialogue(document);
  assert.equal(eventTextField(dialogue), texto);
  assert.equal(eventHeaderFields(dialogue).length, 9);
  // Y el texto no se tocó por el camino: ni una coma escapada ni un carácter de más.
  assert.ok(dialogue.endsWith(`,${texto}`));
});

/**
 * Previene que un cue de dos líneas se entregue como una sola.
 *
 * El salto dentro de un cue es `\N` —ene mayúscula—, nunca un salto real: cada evento es UNA línea
 * física y un salto real dejaría la segunda mitad del texto suelta, sin `Dialogue:` delante, de modo
 * que el reproductor la descarta y media frase desaparece sin ningún aviso.
 */
test("un cue multilínea viaja con \\N y ocupa una sola línea física", () => {
  const document = serializeAss([cue(1, 0, 2_000, ["Primera línea", "Segunda línea"])]);
  const dialogue = firstDialogue(document);
  assert.equal(eventTextField(dialogue), `Primera línea${ASS_LINE_BREAK}Segunda línea`);
  assert.equal(ASS_LINE_BREAK, "\\N");
  assert.equal(dialogueLines(document).length, 1);
  assert.ok(!dialogue.includes("\n"));
});

/**
 * Previene que un salto real colado dentro de una línea del cue rompa el archivo entero.
 *
 * No es hipotético: el estudio deja editar el texto a mano y `parseSrt` conserva lo que traiga el
 * archivo de origen. Con tres cues, un salto sin convertir daría cuatro líneas de eventos y la de más
 * no empieza por `Dialogue:`.
 */
test("un salto real dentro de una línea del cue se convierte y no parte el evento", () => {
  const document = serializeAss([
    cue(1, 0, 1_000, ["Antes\ndespués"]),
    cue(2, 2_000, 3_000, ["Con CRLF\r\nintruso"]),
    cue(3, 4_000, 5_000, ["Con CR suelto\rintruso"])
  ]);
  const eventos = dialogueLines(document);
  assert.equal(eventos.length, 3);
  assert.deepEqual(eventos.map(eventTextField), [
    `Antes${ASS_LINE_BREAK}después`,
    `Con CRLF${ASS_LINE_BREAK}intruso`,
    `Con CR suelto${ASS_LINE_BREAK}intruso`
  ]);
});

/**
 * Previene que un redondeo mal hecho desplace los subtítulos.
 *
 * Los casos que importan: el cero, el redondeo de centésimas con acarreo —9.995 ms son 10 segundos
 * clavados, no 9,99—, el salto de minuto y de hora, y sobre todo que la hora **no se recorte** a una
 * cifra: diez horas escritas como `0:00:00.00` dejarían la entrega diez horas por delante.
 */
test("los códigos de tiempo cubren el cero, el acarreo de centésimas y las horas largas", () => {
  const casos: ReadonlyArray<readonly [number, string]> = [
    [0, "0:00:00.00"],
    [-50, "0:00:00.00"],
    [4, "0:00:00.00"],
    [5, "0:00:00.01"],
    [1_004, "0:00:01.00"],
    [1_005, "0:00:01.01"],
    [1_995, "0:00:02.00"],
    [9_995, "0:00:10.00"],
    [59_999, "0:01:00.00"],
    [3_599_999, "1:00:00.00"],
    [3_661_234, "1:01:01.23"],
    [36_000_000, "10:00:00.00"]
  ];
  for (const [milliseconds, expected] of casos) {
    assert.equal(formatAssTimestamp(milliseconds), expected, `Con ${milliseconds} ms`);
  }
  // Un tiempo no finito sólo puede venir de un fallo aguas arriba, pero escribir «NaN» dentro del
  // archivo lo volvería ilegible entero en vez de dejar un cue localizable.
  assert.equal(formatAssTimestamp(Number.NaN), "0:00:00.00");
});

/**
 * Previene que la entrega en ASS se desincronice respecto al SRT ya entregado del mismo trabajo.
 *
 * Es el criterio de aceptación de P1-16: los tiempos tienen que coincidir con el SRT dentro de la
 * precisión del formato. ASS llega a la centésima y el SRT al milisegundo, así que el margen es media
 * centésima —5 ms— y ni uno más. Un redondeo por truncamiento pasaría esta comprobación por poco en
 * casi todos los cues y la rompería justo en los que caen por encima de la mitad, que es la clase de
 * fallo que sólo aparece en la entrega larga.
 */
test("los tiempos coinciden con el SRT dentro de la precisión del formato", () => {
  const assAMilisegundos = (timestamp: string): number => {
    const match = /^(\d+):(\d{2}):(\d{2})\.(\d{2})$/u.exec(timestamp);
    assert.ok(match, `Código de tiempo con forma inesperada: ${timestamp}`);
    return Number(match[1]) * 3_600_000 + Number(match[2]) * 60_000 + Number(match[3]) * 1_000
      + Number(match[4]) * 10;
  };
  const srtAMilisegundos = (timestamp: string): number => {
    const match = /^(\d{2}):(\d{2}):(\d{2}),(\d{3})$/u.exec(timestamp);
    assert.ok(match, `Código de tiempo con forma inesperada: ${timestamp}`);
    return Number(match[1]) * 3_600_000 + Number(match[2]) * 60_000 + Number(match[3]) * 1_000
      + Number(match[4]);
  };
  for (const milliseconds of [0, 1, 7, 999, 1_004, 1_005, 59_994, 3_599_999, 3_661_234, 36_000_000]) {
    const desvio = Math.abs(
      assAMilisegundos(formatAssTimestamp(milliseconds)) - srtAMilisegundos(formatSrtTimestamp(milliseconds))
    );
    assert.ok(desvio <= 5, `Con ${milliseconds} ms el ASS se desvía ${desvio} ms del SRT`);
  }
});

/**
 * Previene que los tiempos correctos se escriban en el campo equivocado del evento.
 *
 * `Start` y `End` son el segundo y el tercer campo; un desplazamiento de uno los dejaría en `Layer` y
 * `Start`, y el archivo seguiría abriendo, sólo que con los subtítulos donde no van.
 */
test("los tiempos del cue caen en los campos Start y End del evento", () => {
  const document = serializeAss([cue(1, 0, 3_661_234, ["Único"])]);
  const campos = eventHeaderFields(firstDialogue(document));
  assert.equal(campos[1], "0:00:00.00");
  assert.equal(campos[2], "1:01:01.23");
  assert.equal(ASS_EVENT_FIELD_NAMES[1], "Start");
  assert.equal(ASS_EVENT_FIELD_NAMES[2], "End");
});

/**
 * Previene que un texto con llaves desaparezca de la pantalla.
 *
 * Las llaves abren y cierran los bloques de etiquetas de estilo de ASS. Medido con libass el 23 de
 * agosto de 2026: `{música}` sin escapar deja el fotograma **vacío** —el texto entero se pierde— y
 * `\{música\}` lo pinta con sus llaves. El caso grave es el cue que **empieza** por llave, porque se
 * lleva por delante todo hasta la primera de cierre.
 */
test("las llaves del texto se escapan en vez de convertirse en etiquetas de estilo", () => {
  const document = serializeAss([
    cue(1, 0, 1_000, ["{música} de fondo"]),
    cue(2, 2_000, 3_000, ["El símbolo } sin pareja"]),
    cue(3, 4_000, 5_000, ["Conjunto {a, b} y coma"])
  ]);
  const textos = dialogueLines(document).map(eventTextField);
  assert.deepEqual(textos, [
    "\\{música\\} de fondo",
    "El símbolo \\} sin pareja",
    // La coma de dentro sigue siendo texto: escapar llaves no puede tocar el reparto de campos.
    "Conjunto \\{a, b\\} y coma"
  ]);
  const primero = dialogueLines(document)[0];
  assert.ok(primero?.endsWith(",\\{música\\} de fondo"));
});

/**
 * Previene que alguien «arregle» la barra invertida y lo empeore.
 *
 * Delante de `N`, `n` o `h` el reproductor se la come como escape, y el formato no ofrece forma de
 * escribir una barra literal ahí: medido, duplicarla pinta una barra **y sigue partiendo la línea**,
 * y el bloque vacío `{}` acaba pintando `{}` porque la barra se come la llave. La decisión es dejar
 * el carácter tal cual, de modo que el archivo diga exactamente lo que compuso el usuario.
 */
test("la barra invertida del texto se entrega tal cual, sin duplicar", () => {
  const document = serializeAss([cue(1, 0, 1_000, ["Ruta C:\\Nombre del proyecto"])]);
  assert.equal(eventTextField(firstDialogue(document)), "Ruta C:\\Nombre del proyecto");
});

/**
 * Previene un archivo que sólo se lee bien por casualidad.
 *
 * Las tres secciones van en orden —`ScriptType` tiene que estar leído antes de interpretar nada y los
 * estilos antes que los eventos que los referencian— y las dos secciones de datos llevan su `Format:`
 * inmediatamente detrás de la cabecera: es la línea que dice qué significa cada columna, y sin ella
 * el lector tiene que adivinar el orden.
 */
test("las tres secciones aparecen en orden y con sus cabeceras Format", () => {
  const document = serializeAss([cue(1, 0, 1_000, ["Texto"])]);
  const lineas = documentLines(document);
  const scriptInfo = lineas.indexOf("[Script Info]");
  const styles = lineas.indexOf("[V4+ Styles]");
  const events = lineas.indexOf("[Events]");
  assert.equal(scriptInfo, 0);
  assert.ok(styles > scriptInfo);
  assert.ok(events > styles);
  assert.ok(lineas.some((line) => line === "ScriptType: v4.00+"));
  assert.equal(lineas[styles + 1]?.startsWith("Format: Name, Fontname, Fontsize,"), true);
  assert.equal(lineas[events + 1], `Format: ${ASS_EVENT_FIELD_NAMES.join(", ")}`);
  // El texto es el último campo declarado: es lo que permite que lleve comas sin escapar.
  assert.equal(ASS_EVENT_FIELD_NAMES.at(-1), "Text");
});

/**
 * Previene un estilo desplazado, que abre igual y se ve mal.
 *
 * Si `Format:` y `Style:` no declaran el mismo número de columnas, el reproductor lee el color de
 * contorno como negrita o el margen como alineación. Y si los eventos apuntan a un estilo que no está
 * declarado, cada reproductor inventa uno distinto.
 */
test("el estilo declara tantos valores como columnas y es el que usan los eventos", () => {
  const document = serializeAss([cue(1, 0, 1_000, ["Texto"])]);
  const lineas = documentLines(document);
  const formato = lineas.find((line) => line.startsWith("Format: Name, Fontname,"));
  const estilo = lineas.find((line) => line.startsWith("Style: "));
  assert.ok(formato && estilo);
  const columnas = formato.replace(/^Format: /u, "").split(",").map((name) => name.trim());
  const valores = estilo.replace(/^Style: /u, "").split(",");
  assert.equal(valores.length, columnas.length);
  assert.equal(columnas[0], "Name");
  assert.equal(valores[0], ASS_DEFAULT_STYLE_NAME);
  // Cuarto campo del evento: el estilo al que apunta.
  assert.equal(eventHeaderFields(firstDialogue(document))[3], ASS_DEFAULT_STYLE_NAME);
  assert.equal(ASS_EVENT_FIELD_NAMES[3], "Style");
});

/**
 * Previene que una ruta del usuario acabe dentro de un archivo que se le entrega a un tercero
 * (invariante 8) y que un título con salto de línea parta la cabecera en dos.
 *
 * Lo natural es que quien llame pase el nombre del medio, y ése llega con ruta muchas veces.
 */
test("el título se sanea y sin título no se emite la línea", () => {
  const conRuta = serializeAss([], { title: "C:\\Users\\Juan Cisneros\\Videos\\entrega final.mp4" });
  assert.ok(conRuta.includes("Title: entrega final.mp4"));
  assert.ok(!conRuta.includes("Juan Cisneros"));

  const conSalto = serializeAss([], { title: "Reunión\r\ndel lunes" });
  assert.ok(conSalto.includes("Title: Reunión del lunes"));

  const sinTitulo = serializeAss([]);
  assert.ok(!sinTitulo.includes("Title:"));
});

/**
 * Previene que un documento sin cues salga inservible.
 *
 * Un ASS con cero eventos es válido y tiene que conservar sus tres secciones: es lo que abre una
 * herramienta externa cuando el usuario exporta antes de tener nada, y un archivo truncado ahí se
 * confunde con un fallo del programa.
 */
test("sin cues el documento conserva las tres secciones y ningún evento", () => {
  const document = serializeAss([]);
  assert.ok(document.includes("[Script Info]"));
  assert.ok(document.includes("[V4+ Styles]"));
  assert.ok(document.includes("[Events]"));
  assert.equal(dialogueLines(document).length, 0);
});

/**
 * Previene que el serializador decida por su cuenta qué se entrega.
 *
 * Un cue vacío sale como un evento con el campo de texto vacío, igual que `serializeSrt` escribe su
 * bloque. Quien decide si eso se entrega es el QC —que ya lo marca como `empty`—, no el serializador:
 * descartarlo aquí en silencio dejaría un archivo con menos cues de los que el usuario revisó.
 */
test("un cue sin texto sale como evento con el campo de texto vacío", () => {
  const document = serializeAss([cue(1, 0, 1_000, [])]);
  const dialogue = firstDialogue(document);
  assert.equal(eventTextField(dialogue), "");
  assert.ok(dialogue.endsWith(",,"));
});

/**
 * Previene un archivo con finales de línea mezclados o sin salto final.
 *
 * ASS es un formato de Windows y las herramientas del gremio lo escriben con CRLF; un último evento
 * sin salto final se lo comen algunos lectores por línea.
 */
test("el documento va en CRLF y termina con un salto", () => {
  const document = serializeAss([cue(1, 0, 1_000, ["Texto"])]);
  assert.ok(document.endsWith("\r\n"));
  // Ningún LF suelto: todos los saltos son CRLF.
  assert.equal(document.replace(/\r\n/gu, "").includes("\n"), false);
});
