import type { SubtitleCue } from "./index.js";

/**
 * EBU-STL (EBU Tech 3264) como entregable — P1-16. Funciones puras: no tocan disco, red ni Electron.
 *
 * Devuelve bytes, no texto, porque el formato es binario: un bloque GSI de 1024 bytes seguido de
 * bloques TTI de 128 bytes. Se construye sobre `Uint8Array` y nunca sobre `Buffer` para que el mismo
 * módulo valga en el renderer, donde `Buffer` no existe.
 *
 * ## Lo que este módulo hace, y lo que deliberadamente NO hace
 *
 * Es un subconjunto **declarado**, no una implementación entera a medias. Fuera quedan, a propósito:
 *
 * - **Doble altura, colores, cajas y códigos de teletexto.** Por eso el DSC (código de norma de
 *   presentación) va fijo en `"0"`, que en EBU Tech 3264 es **subtitulado abierto** —y no
 *   «indefinido», que es el campo en blanco (0x20); el comentario anterior mezclaba los dos—.
 *   Subtitulado abierto es exactamente lo que este módulo produce: texto plano, sin códigos de caja.
 *   Declarar `"1"` o `"2"` sería afirmar compatibilidad con teletexto nivel 1/2, y un archivo de
 *   teletexto necesita los códigos de caja (0x84/0x85) alrededor de cada fila; sin emitirlos, ese DSC
 *   sería mentira.
 * - **Posicionamiento por cue.** Todos los subtítulos se anclan abajo: la última fila cae en
 *   `bottomRow` y VP se calcula hacia arriba. No hay forma de subir un cue concreto para no tapar un
 *   rótulo.
 * - **Justificación por cue.** Va fija en centrado, que es la convención de subtitulado.
 * - **Grupos de subtítulos y estado acumulativo.** SGN y CS van a cero: un solo grupo, sin cues
 *   acumulativos.
 * - **Las tablas de caracteres 01 a 04** (latín/cirílico, latín/árabe, latín/griego, latín/hebreo).
 *   El CCT va fijo en `"00"`, latín según ISO 6937/2.
 * - **Drop-frame.** El conteo es no-drop, igual que `formatQcTimecode`.
 *
 * ## La codificación, que es donde esto se rompe en silencio
 *
 * ISO 6937 **no** es Latin-1: los acentos son diacrítico + letra, en ese orden, así que `á` son dos
 * bytes (0xC2 0x61) y no uno. Una implementación casera que meta el byte de Latin-1 entrega basura sin
 * que nadie se entere hasta que el cliente abre el archivo.
 *
 * La tabla de aquí es un **subconjunto verificado**: sólo lleva los caracteres cuya posición se ha
 * comprobado. Lo que no está no se adivina ni se aproxima a un byte parecido —eso es exactamente el
 * fallo silencioso que este módulo existe para no cometer—: se sustituye por un equivalente
 * **declarado en `ISO6937_EQUIVALENTS`** y se avisa, o se falla. `serializeStl` falla por defecto
 * (`onUnrepresentable: "fail"`) y sólo sustituye por `?` si se le pide, y entonces cada sustitución
 * viaja en el informe de `serializeStlWithReport` con el cue y el carácter concretos.
 *
 * La raya de diálogo `—` (U+2014) es el caso que justifica los equivalentes: ISO 6937 tiene la barra
 * horizontal U+2015 en 0xD0 y no la raya, y un guion de diálogo español aparece en casi cada archivo.
 * Convertirla en `?` sería inútil y rechazarla dejaría el formato inservible, así que se traduce a su
 * equivalente tipográfico **y se dice**.
 *
 * ## La cadencia es obligatoria
 *
 * Los cues están en milisegundos y todo código de tiempo del STL está en fotogramas. EBU Tech 3264
 * define exactamente dos formatos de disco, `STL25.01` y `STL30.01`, así que la cadencia tiene que
 * ser 25 o 30 y no hay valor por defecto: sin ella se falla con un mensaje claro. 24, 23,976, 29,97 y
 * 50 se rechazan a propósito en vez de mapearse al más cercano —un archivo que declara 30 sobre
 * material a 29,97 se desincroniza casi dos segundos por hora, y esa decisión es del que entrega, no
 * de este módulo—.
 */

/** Tamaño del bloque GSI. Fijo por norma: quien lee el archivo salta 1024 bytes y empieza con los TTI. */
export const STL_GSI_BLOCK_BYTES = 1_024;

/** Tamaño de cada bloque TTI. Fijo por norma. */
export const STL_TTI_BLOCK_BYTES = 128;

/** Bytes de texto útiles dentro de un TTI: los 128 menos los 16 de cabecera. */
export const STL_TEXT_FIELD_BYTES = 112;

/** Las dos únicas cadencias que EBU Tech 3264 sabe declarar. Ver la cabecera del módulo. */
export const STL_FRAME_RATES = [25, 30] as const;

export type StlFrameRate = (typeof STL_FRAME_RATES)[number];

/** Norma de presentación declarada: **subtitulado abierto**. Ver la cabecera del módulo. */
export const STL_DISPLAY_STANDARD_CODE = "0";

/** Tabla de caracteres declarada: latín según ISO 6937/2. Las otras cuatro no están implementadas. */
export const STL_CHARACTER_CODE_TABLE = "00";

/** Página de códigos del GSI. Ver `putGsiText`: el GSI **no** va en ISO 6937. */
export const STL_CODE_PAGE_NUMBER = "850";

/** Con qué se sustituye un carácter irrepresentable cuando se pide sustituir en vez de fallar. */
export const STL_UNREPRESENTABLE_REPLACEMENT = "?";

/** Fin de fila dentro del campo de texto. */
const STL_ROW_SEPARATOR = 0x8a;

/** Relleno del campo de texto. No es un espacio: un espacio se vería como espacio. */
const STL_UNUSED_SPACE = 0x8f;

/** EBN del último bloque de un subtítulo. Un subtítulo de un solo bloque también lleva éste. */
const STL_EXTENSION_LAST = 0xff;

/** EBN máximo de un bloque de continuación; de ahí sale el tope de bloques por subtítulo. */
const STL_EXTENSION_MAX = 0xef;

/** Bloques por subtítulo: 240 de continuación (0x00–0xEF) más el final (0xFF). */
const STL_MAX_BLOCKS_PER_SUBTITLE = STL_EXTENSION_MAX + 2;

/** Tope de los campos del GSI que son de dos dígitos, como MNC y MNR. */
const MAX_GSI_TWO_DIGIT = 99;

/** SN es un entero de 16 bits, así que no caben más subtítulos que éstos. */
const STL_MAX_SUBTITLES = 65_536;

/** Justificación centrada. Fija; ver la cabecera del módulo. */
const STL_JUSTIFICATION_CENTRED = 0x02;

/** Filas de la pantalla de teletexto, que es la rejilla sobre la que STL cuenta VP. */
const STL_ROW_COUNT = 23;

/**
 * Fila donde se apoya la última línea de un subtítulo.
 *
 * Es convención, no norma: 23 es la última fila de la rejilla y la práctica habitual deja libre esa
 * franja. Se puede cambiar con `bottomRow`, y es lo más parecido a posicionar que ofrece este módulo.
 */
const STL_DEFAULT_BOTTOM_ROW = 22;

/** Extensión del archivo. Vive aquí para que quien cablee la exportación no la invente. */
export const STL_FILE_EXTENSION = ".stl";

/**
 * Lo único que hace falta de un cue para serializarlo.
 *
 * Menos que un `SubtitleCue` a propósito, igual que `QcMeasurableCue`: sin las palabras temporizadas
 * este módulo no puede recomponer aunque alguien lo intente, y un cue editado a mano en el estudio se
 * entrega igual que uno recién compuesto. `text` tampoco entra: lo que se escribe son las **líneas**,
 * porque la partición ya la decidió el compositor y el TF de un TTI es una lista de filas.
 */
export type StlSerializableCue = Pick<SubtitleCue, "id" | "startMs" | "endMs" | "lines">;

/** Qué hacer con un carácter que no está en la tabla. Falla por defecto; ver la cabecera del módulo. */
export type StlUnrepresentableMode = "fail" | "substitute";

/**
 * Un carácter que no salió tal cual. **`equivalent` no es un fallo** —es la traducción declarada de
 * `ISO6937_EQUIVALENTS`, y ahí está la raya de diálogo—; `unrepresentable` sí lo es, y sólo aparece
 * con `onUnrepresentable: "substitute"`.
 */
export interface StlTextSubstitution {
  cueId: number;
  character: string;
  replacement: string;
  reason: "equivalent" | "unrepresentable";
}

export interface StlOptions {
  /** Obligatoria y sin valor por defecto: 25 o 30. Ver la cabecera del módulo. */
  frameRate: number;
  onUnrepresentable?: StlUnrepresentableMode | undefined;
  /** LC del GSI: dos dígitos hexadecimales del anexo de EBU Tech 3264. `"0A"` es español. */
  languageCode?: string | undefined;
  /** CO del GSI: país de origen en tres letras ISO 3166. Ausente deja el campo en blanco. */
  countryOfOrigin?: string | undefined;
  originalProgrammeTitle?: string | undefined;
  originalEpisodeTitle?: string | undefined;
  translatedProgrammeTitle?: string | undefined;
  translatedEpisodeTitle?: string | undefined;
  translatorName?: string | undefined;
  translatorContactDetails?: string | undefined;
  subtitleListReference?: string | undefined;
  publisher?: string | undefined;
  editorName?: string | undefined;
  editorContactDetails?: string | undefined;
  /**
   * CD y RD del GSI, en `AAMMDD`.
   *
   * Entran como parámetro y no se leen del reloj porque esta función es pura y porque una entrega
   * tiene que poder reproducirse byte a byte —el mismo motivo por el que `evaluateQc` recibe
   * `generatedAt`—. Ausentes se dejan en blanco: no saber la fecha es honesto, inventarla no.
   */
  creationDate?: string | undefined;
  revisionDate?: string | undefined;
  revisionNumber?: number | undefined;
  /**
   * TCP: código de tiempo de inicio de programa. Cero por defecto.
   *
   * **Los tiempos de los cues son absolutos sobre esta misma línea de tiempo**, no relativos a ella.
   * Es lo que significan en EBU Tech 3264, y por eso no se les suma nada: un cue en 1.000 ms sigue
   * escribiéndose en 00:00:01:00 aunque el programa empiece a las 10 h. Se dice aquí porque lo
   * natural es suponer lo contrario, y suponerlo produce un archivo que declara que el programa
   * empieza a las 10 h con todos los subtítulos diez horas antes.
   *
   * Quien tenga los cues relativos al medio y quiera entregarlos sobre el arranque de emisión, los
   * desplaza **antes** de llamar aquí; este módulo no lo hace por su cuenta porque no puede saber
   * cuál de las dos cosas le están dando, y adivinarlo desplazaría dos veces una entrega ya correcta.
   */
  startOfProgrammeMs?: number | undefined;
  /** MNC. Ausente se mide sobre el propio archivo, que es lo que el campo dice ser. */
  maxCharactersPerRow?: number | undefined;
  /** MNR. Ausente se mide sobre el propio archivo. */
  maxRows?: number | undefined;
  /** Fila de la última línea de cada subtítulo, de 1 a 23. Ver `STL_DEFAULT_BOTTOM_ROW`. */
  bottomRow?: number | undefined;
}

export interface StlSerializationReport {
  bytes: Uint8Array;
  /** Bloques TTI escritos. Es mayor que `subtitleCount` cuando algún cue no cupo en 112 bytes. */
  ttiBlockCount: number;
  subtitleCount: number;
  /** Todo lo que no salió tal cual, en orden de aparición. Ver `StlTextSubstitution`. */
  substitutions: StlTextSubstitution[];
}

/**
 * Mitad alta de ISO 6937, **sólo las posiciones verificadas**.
 *
 * Lo que no está aquí no se adivina: se declara irrepresentable y el informe lo dice. Es la decisión
 * de fondo de este módulo —ver la cabecera— y por eso faltan a propósito las posiciones que no se han
 * podido comprobar con la norma delante.
 */
const ISO6937_UPPER_HALF: ReadonlyArray<readonly [string, number]> = [
  ["¡", 0xa1],
  ["¢", 0xa2],
  ["£", 0xa3],
  ["¥", 0xa5],
  ["§", 0xa7],
  ["‘", 0xa9],
  ["“", 0xaa],
  ["«", 0xab],
  ["°", 0xb0],
  ["±", 0xb1],
  ["²", 0xb2],
  ["³", 0xb3],
  ["×", 0xb4],
  ["µ", 0xb5],
  ["¶", 0xb6],
  ["·", 0xb7],
  ["÷", 0xb8],
  ["’", 0xb9],
  ["”", 0xba],
  ["»", 0xbb],
  ["¼", 0xbc],
  ["½", 0xbd],
  ["¾", 0xbe],
  ["¿", 0xbf],
  // Barra horizontal (U+2015), que es la raya de diálogo del formato. La raya tipográfica U+2014 no
  // está en ISO 6937 y llega aquí por `ISO6937_EQUIVALENTS`.
  ["―", 0xd0],
  ["¹", 0xd1],
  ["®", 0xd2],
  ["©", 0xd3],
  ["™", 0xd4],
  // Nota musical: la marca de canción de medio gremio del subtitulado.
  ["♪", 0xd5],
  ["¬", 0xd6],
  ["¦", 0xd7],
  ["Æ", 0xe1],
  // La misma posición sirve para la D con trazo y para la eth mayúscula: comparten glifo en la tabla.
  ["Đ", 0xe2],
  ["Ð", 0xe2],
  ["ª", 0xe3],
  ["Ł", 0xe8],
  ["Ø", 0xe9],
  ["Œ", 0xea],
  ["º", 0xeb],
  ["Þ", 0xec],
  ["æ", 0xf1],
  ["đ", 0xf2],
  ["ð", 0xf3],
  ["ı", 0xf5],
  ["ł", 0xf8],
  ["ø", 0xf9],
  ["œ", 0xfa],
  ["ß", 0xfb],
  ["þ", 0xfc]
];

/**
 * Diacríticos de ISO 6937: byte prefijo, marca combinante Unicode y letras base admitidas.
 *
 * Las bases se enumeran porque la norma **no** permite cualquier combinación, y emitir una que el
 * decodificador no tiene en su tabla produce un glifo cualquiera. Aquí lo que no está en la lista sale
 * por el camino de siempre: irrepresentable y avisado.
 */
const ISO6937_DIACRITICS: ReadonlyArray<readonly [number, string, string]> = [
  // Las marcas van escapadas y no escritas tal cual: son caracteres invisibles y en el editor se
  // pegan al carácter anterior, así que en el código fuente no se distingue una de otra.
  [0xc1, "\u0300", "AEIOUaeiou"],
  [0xc2, "\u0301", "ACEILNORSUYZacegilnorsuyz"],
  [0xc3, "\u0302", "ACEGHIJOSUWYaceghijosuwy"],
  [0xc4, "\u0303", "AINOUainou"],
  [0xc5, "\u0304", "AEIOUaeiou"],
  [0xc6, "\u0306", "AGUagu"],
  [0xc7, "\u0307", "CEGIZcegz"],
  [0xc8, "\u0308", "AEIOUYaeiouy"],
  [0xca, "\u030a", "AUau"],
  [0xcb, "\u0327", "CGKLNRSTcgklnrst"],
  [0xcd, "\u030b", "OUou"],
  [0xce, "\u0328", "AEIUaeiu"],
  [0xcf, "\u030c", "CDELNRSTZcdelnrstz"]
];

/**
 * Traducciones declaradas hacia caracteres que ISO 6937 sí tiene.
 *
 * No son «casi lo mismo, cuela»: cada una está aquí porque el original no existe en la tabla y su
 * destino es el carácter que la propia tipografía del formato usa para eso. La raya U+2014 va a la
 * barra horizontal U+2015 —ver `ISO6937_UPPER_HALF`—, los puntos suspensivos se despliegan y los
 * espacios que no se pueden cortar se convierten en espacio normal, porque un STL no tiene noción de
 * espacio irrompible y el corte de fila ya lo decidió el compositor.
 *
 * Se aplican siempre y **siempre se avisan** en el informe, con `reason: "equivalent"`. Quien no
 * quiera ninguna traducción tiene la lista aquí para leerla antes de entregar.
 */
const ISO6937_EQUIVALENTS: ReadonlyMap<string, string> = new Map([
  ["—", "―"],
  ["–", "-"],
  ["‐", "-"],
  ["‑", "-"],
  ["…", "..."],
  ["\u00a0", " "],
  ["\u202f", " "],
  ["\u2009", " "],
  ["ʼ", "'"]
]);

/**
 * Carácter Unicode a bytes ISO 6937. Se construye una vez y de una sola fuente.
 *
 * Las formas precompuestas salen de combinar `ISO6937_DIACRITICS`, no de una segunda lista escrita a
 * mano: con dos listas, añadir una base a una y olvidarla en la otra da un archivo que codifica `ǵ`
 * pero no `ǵ` según por dónde entre, y ese desacuerdo no lo ve nadie hasta que el cliente abre el
 * archivo.
 */
const ISO6937_ENCODE: ReadonlyMap<string, readonly number[]> = buildIso6937Table();

/** Marca combinante a prefijo y bases, para el texto que llega descompuesto y sin forma precompuesta. */
const ISO6937_MARKS: ReadonlyMap<string, { prefix: number; bases: string }> = buildIso6937Marks();

function buildIso6937Table(): Map<string, readonly number[]> {
  const table = new Map<string, readonly number[]>();
  // El juego primario de ISO 6937 es ASCII imprimible. La única posición discutida es 0x24, que la
  // revisión de 1992 fijó en `$`; se emite `$` porque es lo que hace toda herramienta del gremio.
  for (let byte = 0x20; byte <= 0x7e; byte += 1) table.set(String.fromCharCode(byte), [byte]);
  for (const [character, byte] of ISO6937_UPPER_HALF) table.set(character, [byte]);
  for (const [prefix, mark, bases] of ISO6937_DIACRITICS) {
    for (const base of bases) {
      const precomposed = (base + mark).normalize("NFC");
      // Sin forma precompuesta en Unicode no hay nada que indexar aquí; ese texto llega descompuesto
      // y lo resuelve `ISO6937_MARKS`.
      if ([...precomposed].length !== 1) continue;
      table.set(precomposed, [prefix, base.charCodeAt(0)]);
    }
  }
  return table;
}

function buildIso6937Marks(): Map<string, { prefix: number; bases: string }> {
  const marks = new Map<string, { prefix: number; bases: string }>();
  for (const [prefix, mark, bases] of ISO6937_DIACRITICS) marks.set(mark, { prefix, bases });
  return marks;
}

/**
 * Subconjunto latino de CP850 para los campos de texto del GSI.
 *
 * El GSI **no va en ISO 6937**: sus campos alfanuméricos van en la página de códigos que declara el
 * propio CPN, y aquí es 850. Confundirlo es fácil y el resultado es un título con acentos rotos en la
 * cabecera de un archivo por lo demás correcto.
 *
 * Sólo están las letras latinas y la puntuación: son lo que puede aparecer en un título, un nombre o
 * unos datos de contacto, y son las posiciones verificadas. El dibujo de cajas de CP850 no se necesita
 * para escribir, y lo que no está aquí se rechaza con un mensaje que nombra el campo.
 */
const CP850_UPPER_HALF: ReadonlyArray<readonly [string, number]> = [
  ["Ç", 0x80], ["ü", 0x81], ["é", 0x82], ["â", 0x83], ["ä", 0x84], ["à", 0x85], ["å", 0x86], ["ç", 0x87],
  ["ê", 0x88], ["ë", 0x89], ["è", 0x8a], ["ï", 0x8b], ["î", 0x8c], ["ì", 0x8d], ["Ä", 0x8e], ["Å", 0x8f],
  ["É", 0x90], ["æ", 0x91], ["Æ", 0x92], ["ô", 0x93], ["ö", 0x94], ["ò", 0x95], ["û", 0x96], ["ù", 0x97],
  ["ÿ", 0x98], ["Ö", 0x99], ["Ü", 0x9a], ["ø", 0x9b], ["£", 0x9c], ["Ø", 0x9d], ["×", 0x9e],
  ["á", 0xa0], ["í", 0xa1], ["ó", 0xa2], ["ú", 0xa3], ["ñ", 0xa4], ["Ñ", 0xa5], ["ª", 0xa6], ["º", 0xa7],
  ["¿", 0xa8], ["®", 0xa9], ["¬", 0xaa], ["½", 0xab], ["¼", 0xac], ["¡", 0xad], ["«", 0xae], ["»", 0xaf],
  ["Á", 0xb5], ["Â", 0xb6], ["À", 0xb7], ["©", 0xb8], ["¢", 0xbd], ["¥", 0xbe],
  ["ã", 0xc6], ["Ã", 0xc7],
  ["ð", 0xd0], ["Ð", 0xd1], ["Ê", 0xd2], ["Ë", 0xd3], ["È", 0xd4], ["ı", 0xd5], ["Í", 0xd6], ["Î", 0xd7],
  ["Ï", 0xd8], ["¦", 0xdd], ["Ì", 0xde],
  ["Ó", 0xe0], ["ß", 0xe1], ["Ô", 0xe2], ["Ò", 0xe3], ["õ", 0xe4], ["Õ", 0xe5], ["µ", 0xe6], ["þ", 0xe7],
  ["Þ", 0xe8], ["Ú", 0xe9], ["Û", 0xea], ["Ù", 0xeb], ["ý", 0xec], ["Ý", 0xed],
  ["±", 0xf1], ["¾", 0xf3], ["¶", 0xf4], ["§", 0xf5], ["÷", 0xf6], ["°", 0xf8], ["¨", 0xf9], ["·", 0xfa],
  ["¹", 0xfb], ["³", 0xfc], ["²", 0xfd]
];

const CP850_ENCODE: ReadonlyMap<string, number> = buildCp850Table();

function buildCp850Table(): Map<string, number> {
  const table = new Map<string, number>();
  for (let byte = 0x20; byte <= 0x7e; byte += 1) table.set(String.fromCharCode(byte), byte);
  for (const [character, byte] of CP850_UPPER_HALF) table.set(character, byte);
  return table;
}

/** `U+00E1` en el mensaje de error, porque «no se puede representar á» no dice cuál de las dos á es. */
function describeCharacter(character: string): string {
  const point = character.codePointAt(0) ?? 0;
  return `«${character}» (U+${point.toString(16).toUpperCase().padStart(4, "0")})`;
}

/**
 * La cadencia, validada. No hay valor por defecto ni aproximación al más cercano.
 *
 * Se valida en su propia función porque el mensaje es la mitad del contrato: quien recibe «la cadencia
 * debe ser 25 o 30» sabe qué hacer, y quien recibe un archivo desincronizado no.
 */
export function assertStlFrameRate(frameRate: unknown): StlFrameRate {
  if (frameRate === 25 || frameRate === 30) return frameRate;
  const received = frameRate === undefined || frameRate === null
    ? "no llegó ninguna"
    : `llegó ${String(frameRate)}`;
  throw new RangeError(
    `EBU-STL sólo define STL25.01 y STL30.01: la cadencia debe ser 25 o 30 fotogramas por segundo, y ${received}. `
    + "24, 23,976, 29,97 y 50 no se convierten al valor más cercano a propósito: esa decisión es de quien entrega."
  );
}

/**
 * Milisegundos a fotogramas, al más próximo.
 *
 * Al más próximo y no truncando: truncar adelanta siempre hasta un fotograma, y sobre el TCI eso
 * acerca el cue al anterior justo donde P1-18 abrió la separación. `formatQcTimecode` sí trunca
 * porque cotejar un informe contra una copia pide el fotograma en el que el tiempo ya ha entrado; aquí
 * lo que se escribe es la entrega.
 */
export function stlFramesFromMs(milliseconds: number, frameRate: number): number {
  const fps = assertStlFrameRate(frameRate);
  if (!Number.isFinite(milliseconds) || milliseconds < 0) {
    throw new RangeError(`Un tiempo de EBU-STL debe ser un número finito y no negativo, y llegó ${String(milliseconds)}.`);
  }
  return Math.round(milliseconds * fps / 1_000);
}

/** Fotogramas a milisegundos. La vuelta de `stlFramesFromMs`; a 30 fps un fotograma no son 33 ms justos. */
export function stlMsFromFrames(frames: number, frameRate: number): number {
  const fps = assertStlFrameRate(frameRate);
  if (!Number.isInteger(frames) || frames < 0) {
    throw new RangeError(`Los fotogramas deben ser un entero no negativo, y llegó ${String(frames)}.`);
  }
  return Math.round(frames * 1_000 / fps);
}

export interface StlTimecode {
  hours: number;
  minutes: number;
  seconds: number;
  frames: number;
}

/**
 * Un tiempo como los cuatro campos del código de tiempo. No es drop-frame; ver la cabecera del módulo.
 *
 * Se para en 99 horas porque el TCP y el TCF del GSI son ocho dígitos `HHMMSSFF` y un desbordamiento
 * silencioso ahí corre todo lo que va detrás del campo.
 */
export function stlTimecode(milliseconds: number, frameRate: number): StlTimecode {
  const fps = assertStlFrameRate(frameRate);
  const totalFrames = stlFramesFromMs(milliseconds, fps);
  const totalSeconds = Math.floor(totalFrames / fps);
  const hours = Math.floor(totalSeconds / 3_600);
  if (hours > 99) {
    throw new RangeError(`Un código de tiempo de EBU-STL no pasa de 99 horas, y ${String(milliseconds)} ms las pasa.`);
  }
  return {
    hours,
    minutes: Math.floor((totalSeconds % 3_600) / 60),
    seconds: totalSeconds % 60,
    frames: totalFrames % fps
  };
}

/** El código de tiempo tal y como lo escriben el TCP y el TCF del GSI: ocho dígitos, sin separadores. */
export function formatStlTimecode(milliseconds: number, frameRate: number): string {
  const { hours, minutes, seconds, frames } = stlTimecode(milliseconds, frameRate);
  return [hours, minutes, seconds, frames].map((value) => String(value).padStart(2, "0")).join("");
}

interface EncodedRow {
  /** Átomos indivisibles: cada uno es un carácter ya codificado, de uno o dos bytes. */
  atoms: number[][];
  /** Caracteres mostrables de la fila, ya aplicados los equivalentes. Es lo que mide el MNC. */
  characterCount: number;
  substitutions: Array<Omit<StlTextSubstitution, "cueId">>;
}

function encodeRow(row: string, mode: StlUnrepresentableMode): EncodedRow {
  const atoms: number[][] = [];
  const substitutions: Array<Omit<StlTextSubstitution, "cueId">> = [];
  let characterCount = 0;
  // Se normaliza a NFC para que `á` precompuesta y `a` + acento entren por el mismo sitio y salgan con
  // los mismos bytes. Un SRT ajeno puede traer cualquiera de las dos y no hay forma de saber cuál.
  const points = [...row.normalize("NFC")];
  let index = 0;
  const push = (bytes: readonly number[]): void => {
    atoms.push([...bytes]);
    characterCount += 1;
  };
  while (index < points.length) {
    const point = points[index]!;
    const next = points[index + 1];
    // La marca combinante se mira **antes** que la tabla directa: si no, la letra base saldría sola y
    // el acento se quedaría huérfano detrás de ella.
    const mark = next === undefined ? undefined : ISO6937_MARKS.get(next);
    if (mark && mark.bases.includes(point) && point.charCodeAt(0) <= 0x7e) {
      atoms.push([mark.prefix, point.charCodeAt(0)]);
      characterCount += 1;
      index += 2;
      continue;
    }
    const direct = ISO6937_ENCODE.get(point);
    if (direct) {
      push(direct);
      index += 1;
      continue;
    }
    const equivalent = ISO6937_EQUIVALENTS.get(point);
    if (equivalent !== undefined) {
      for (const replacementPoint of [...equivalent]) {
        const bytes = ISO6937_ENCODE.get(replacementPoint);
        // No puede pasar con la tabla actual, pero un equivalente que apunte a un carácter que no está
        // sería justo el byte inventado que este módulo no escribe.
        if (!bytes) {
          throw new RangeError(
            `El equivalente ${describeCharacter(replacementPoint)} de ${describeCharacter(point)} no está en la tabla ISO 6937.`
          );
        }
        push(bytes);
      }
      substitutions.push({ character: point, replacement: equivalent, reason: "equivalent" });
      index += 1;
      continue;
    }
    if (mode === "fail") {
      throw new RangeError(
        `El carácter ${describeCharacter(point)} no se puede representar en ISO 6937 y no tiene equivalente declarado. `
        + "Cámbialo en el subtítulo o serializa con «onUnrepresentable: \"substitute\"», que lo sustituye por «?» y lo avisa."
      );
    }
    push([0x3f]);
    substitutions.push({ character: point, replacement: STL_UNREPRESENTABLE_REPLACEMENT, reason: "unrepresentable" });
    index += 1;
  }
  return { atoms, characterCount, substitutions };
}

/**
 * Texto en ISO 6937. Falla ante lo que no tiene forma de escribirse **y no tiene equivalente**.
 *
 * La distinción importa y el comentario anterior la borraba: decía «estricto: falla ante lo que no
 * está en la tabla», y no es cierto. Los equivalentes de `ISO6937_EQUIVALENTS` **sí** se aplican —la
 * raya de diálogo `—` sale como la barra horizontal 0xD0, que es lo correcto y lo que hace que el
 * formato sea utilizable en español— y sólo se falla cuando no hay ni forma directa ni equivalente.
 *
 * Lo que esta función **no** devuelve es el informe de esas traducciones, así que quien necesite
 * saber cuáles se aplicaron tiene que usar `serializeStlWithReport`. Se dice aquí porque la cabecera
 * del módulo promete que los equivalentes «siempre se avisan», y ésta es la única puerta por la que
 * salen callados.
 *
 * Se exporta suelta porque es lo que permite avisar **antes** de escribir el archivo —la interfaz
 * puede recorrer los cues y enseñar cuáles no se pueden entregar— y porque es lo único de aquí que se
 * puede comprobar byte a byte contra la norma sin montar un STL entero.
 */
export function encodeIso6937(text: string): Uint8Array {
  const encoded = encodeRow(text, "fail");
  const bytes: number[] = [];
  for (const atom of encoded.atoms) bytes.push(...atom);
  return Uint8Array.from(bytes);
}

/** Los caracteres de un texto que no se pueden entregar en ISO 6937, sin equivalente declarado. */
export function findUnrepresentableCharacters(text: string): string[] {
  const encoded = encodeRow(text, "substitute");
  return encoded.substitutions
    .filter((substitution) => substitution.reason === "unrepresentable")
    .map((substitution) => substitution.character);
}

/** Escribe bytes ya codificados en un campo de longitud fija y rellena el resto. */
function putBytes(block: Uint8Array, offset: number, length: number, bytes: readonly number[], fill: number): void {
  for (let index = 0; index < length; index += 1) block[offset + index] = bytes[index] ?? fill;
}

/** Campo ASCII del GSI: los numéricos y los códigos. Lo que no sea ASCII imprimible es un error nuestro. */
function putAscii(gsi: Uint8Array, offset: number, length: number, value: string, field: string): void {
  if (value.length > length) {
    throw new RangeError(`El campo ${field} del GSI admite ${String(length)} caracteres y llegaron ${String(value.length)}.`);
  }
  const bytes: number[] = [];
  for (const character of value) {
    const byte = character.charCodeAt(0);
    if (byte < 0x20 || byte > 0x7e) {
      throw new RangeError(`El campo ${field} del GSI sólo admite ASCII imprimible, y llegó ${describeCharacter(character)}.`);
    }
    bytes.push(byte);
  }
  putBytes(gsi, offset, length, bytes, 0x20);
}

/**
 * Campo de texto del GSI, en la página de códigos que declara el CPN. Ver `CP850_UPPER_HALF`.
 *
 * Falla en vez de recortar: un título que no cabe es un dato del usuario que la interfaz puede
 * corregir, y recortarlo en silencio entrega un archivo que dice llamarse otra cosa.
 */
function putGsiText(gsi: Uint8Array, offset: number, length: number, value: string, field: string): void {
  const bytes: number[] = [];
  for (const character of value.normalize("NFC")) {
    const byte = CP850_ENCODE.get(character);
    if (byte === undefined) {
      throw new RangeError(
        `El campo ${field} del GSI va en la página de códigos ${STL_CODE_PAGE_NUMBER} y ${describeCharacter(character)} no está en ella.`
      );
    }
    bytes.push(byte);
  }
  if (bytes.length > length) {
    throw new RangeError(`El campo ${field} del GSI admite ${String(length)} caracteres y llegaron ${String(bytes.length)}.`);
  }
  putBytes(gsi, offset, length, bytes, 0x20);
}

function putNumber(gsi: Uint8Array, offset: number, length: number, value: number, field: string): void {
  if (!Number.isInteger(value) || value < 0 || value >= 10 ** length) {
    throw new RangeError(
      `El campo ${field} del GSI son ${String(length)} dígitos, así que admite de 0 a ${String(10 ** length - 1)}, y llegó ${String(value)}.`
    );
  }
  putAscii(gsi, offset, length, String(value).padStart(length, "0"), field);
}

function assertDate(value: string | undefined, field: string): string {
  if (value === undefined) return "";
  if (!/^\d{6}$/u.test(value)) {
    throw new RangeError(`El campo ${field} del GSI es una fecha AAMMDD de seis dígitos, y llegó «${value}».`);
  }
  return value;
}

/** Un cue, ya codificado y partido en los bloques TTI que necesite. */
interface EncodedCue {
  cue: StlSerializableCue;
  blocks: number[][];
  rowCount: number;
  maxCharactersPerRow: number;
  substitutions: StlTextSubstitution[];
}

/**
 * Las filas de verdad de un cue: sus `lines`, y cada una partida por los saltos que traiga dentro.
 *
 * **Un elemento de `lines` puede contener un salto**, aunque el compositor no los produzca: el
 * estudio permite editar el texto a mano y un SRT ajeno abierto para medirlo trae lo que trae. TTML
 * lo parte en dos `<br/>` y ASS en dos `\N`; aquí no se partía, y como U+000A no está en la tabla
 * ISO 6937, el mismo cue del mismo trabajo salía o reventando o con las dos filas fundidas y un `?`
 * en medio. Tres formatos, tres resultados distintos para el mismo material.
 *
 * Lo encontró la lente de consistencia de la tanda del 23 de agosto de 2026.
 */
function stlRowsOfCue(lines: readonly string[]): string[] {
  return lines.flatMap((line) => line.split(/\r\n|\r|\n/u));
}

function encodeCue(cue: StlSerializableCue, mode: StlUnrepresentableMode): EncodedCue {
  const atoms: number[][] = [];
  const substitutions: StlTextSubstitution[] = [];
  let maxCharactersPerRow = 0;
  const rows = stlRowsOfCue(cue.lines);
  for (let index = 0; index < rows.length; index += 1) {
    // El separador es su propio átomo: así nunca se parte una fila justo entre el prefijo de un
    // diacrítico y su letra, que daría dos bloques con medio carácter cada uno.
    if (index > 0) atoms.push([STL_ROW_SEPARATOR]);
    const encoded = encodeRow(rows[index] ?? "", mode);
    atoms.push(...encoded.atoms);
    maxCharactersPerRow = Math.max(maxCharactersPerRow, encoded.characterCount);
    for (const substitution of encoded.substitutions) substitutions.push({ cueId: cue.id, ...substitution });
  }
  const blocks: number[][] = [];
  let current: number[] = [];
  for (const atom of atoms) {
    if (current.length + atom.length > STL_TEXT_FIELD_BYTES) {
      blocks.push(current);
      current = [];
    }
    current.push(...atom);
  }
  blocks.push(current);
  if (blocks.length > STL_MAX_BLOCKS_PER_SUBTITLE) {
    throw new RangeError(
      `El cue ${String(cue.id)} necesita ${String(blocks.length)} bloques TTI y el EBN sólo numera ${String(STL_MAX_BLOCKS_PER_SUBTITLE)}.`
    );
  }
  // Las filas que se ESCRIBIERON, no las que traía el cue: con un salto dentro de una línea son más,
  // y de este número dependen la posición vertical y el MNR de la cabecera.
  return { cue, blocks, rowCount: rows.length, maxCharactersPerRow, substitutions };
}

/**
 * Comprueba lo que la cuantización a fotogramas **no** puede arreglar.
 *
 * El orden y la no superposición se exigen en milisegundos, y de ahí sale la garantía que importa: si
 * el final de un cue es menor que el inicio del siguiente en milisegundos, redondear ambos al
 * fotograma más próximo nunca puede invertirlos, así que un STL salido de aquí no solapa. Lo que sí
 * puede pasar es que un cue más corto que medio fotograma se quede en duración cero —invisible en el
 * reproductor y sin ninguna señal en el archivo—, y por eso se falla en vez de escribirlo.
 */
function assertOrderedCues(cues: readonly StlSerializableCue[], frameRate: StlFrameRate): void {
  let previousEndMs = Number.NEGATIVE_INFINITY;
  for (const cue of cues) {
    if (!Number.isFinite(cue.startMs) || !Number.isFinite(cue.endMs) || cue.startMs < 0) {
      throw new RangeError(`El cue ${String(cue.id)} tiene tiempos que no son números finitos y no negativos.`);
    }
    if (cue.endMs <= cue.startMs) {
      throw new RangeError(`El cue ${String(cue.id)} termina antes o a la vez que empieza.`);
    }
    if (cue.startMs < previousEndMs) {
      throw new RangeError(`El cue ${String(cue.id)} se solapa con el anterior; EBU-STL no admite dos subtítulos a la vez.`);
    }
    if (stlFramesFromMs(cue.endMs, frameRate) <= stlFramesFromMs(cue.startMs, frameRate)) {
      throw new RangeError(
        `El cue ${String(cue.id)} dura menos de un fotograma a ${String(frameRate)} fps y quedaría invisible en el archivo.`
      );
    }
    previousEndMs = cue.endMs;
  }
}

function buildTtiBlock(
  subtitleNumber: number,
  extensionBlockNumber: number,
  cue: StlSerializableCue,
  verticalPosition: number,
  text: readonly number[],
  frameRate: StlFrameRate
): Uint8Array {
  const block = new Uint8Array(STL_TTI_BLOCK_BYTES);
  const start = stlTimecode(cue.startMs, frameRate);
  const end = stlTimecode(cue.endMs, frameRate);
  // SGN: un solo grupo de subtítulos. Ver la cabecera del módulo.
  block[0] = 0x00;
  // SN va en 16 bits **little-endian**: es el único campo binario multibyte del formato y escribirlo
  // al revés hace que el subtítulo 1 se numere 256.
  block[1] = subtitleNumber & 0xff;
  block[2] = (subtitleNumber >> 8) & 0xff;
  block[3] = extensionBlockNumber;
  // CS: sin cues acumulativos.
  block[4] = 0x00;
  // TCI y TCO son cuatro bytes binarios cada uno, no ASCII y no BCD.
  block[5] = start.hours;
  block[6] = start.minutes;
  block[7] = start.seconds;
  block[8] = start.frames;
  block[9] = end.hours;
  block[10] = end.minutes;
  block[11] = end.seconds;
  block[12] = end.frames;
  block[13] = verticalPosition;
  block[14] = STL_JUSTIFICATION_CENTRED;
  // CF: esto es subtítulo, no comentario.
  block[15] = 0x00;
  putBytes(block, 16, STL_TEXT_FIELD_BYTES, text, STL_UNUSED_SPACE);
  return block;
}

/**
 * Serializa un EBU-STL y devuelve además todo lo que no salió tal cual. Función pura.
 *
 * `serializeStl` es la forma corta cuando sólo interesan los bytes; ésta es la que hay que usar para
 * entregar de verdad, porque el informe es lo que convierte una sustitución en algo que el usuario ve.
 */
export function serializeStlWithReport(
  cues: readonly StlSerializableCue[],
  options: StlOptions
): StlSerializationReport {
  const frameRate = assertStlFrameRate(options?.frameRate);
  const mode: StlUnrepresentableMode = options.onUnrepresentable ?? "fail";
  if (cues.length > STL_MAX_SUBTITLES) {
    throw new RangeError(`EBU-STL numera los subtítulos en 16 bits: caben ${String(STL_MAX_SUBTITLES)} y llegaron ${String(cues.length)}.`);
  }
  const bottomRow = options.bottomRow ?? STL_DEFAULT_BOTTOM_ROW;
  if (!Number.isInteger(bottomRow) || bottomRow < 1 || bottomRow > STL_ROW_COUNT) {
    throw new RangeError(`La fila de apoyo debe ser un entero entre 1 y ${String(STL_ROW_COUNT)}, y llegó ${String(bottomRow)}.`);
  }
  assertOrderedCues(cues, frameRate);

  const encoded = cues.map((cue) => encodeCue(cue, mode));
  const substitutions = encoded.flatMap((entry) => entry.substitutions);
  const ttiBlocks: Uint8Array[] = [];
  for (let index = 0; index < encoded.length; index += 1) {
    const entry = encoded[index]!;
    // Anclado abajo: la última fila cae en `bottomRow` y las demás suben desde ahí.
    const verticalPosition = Math.max(1, bottomRow - Math.max(0, entry.rowCount - 1));
    for (let blockIndex = 0; blockIndex < entry.blocks.length; blockIndex += 1) {
      const last = blockIndex === entry.blocks.length - 1;
      ttiBlocks.push(buildTtiBlock(
        index,
        last ? STL_EXTENSION_LAST : blockIndex,
        entry.cue,
        verticalPosition,
        entry.blocks[blockIndex] ?? [],
        frameRate
      ));
    }
  }

  const measuredCharacters = encoded.reduce((maximum, entry) => Math.max(maximum, entry.maxCharactersPerRow), 0);
  const measuredRows = encoded.reduce((maximum, entry) => Math.max(maximum, entry.rowCount), 0);

  /**
   * **El límite se comprueba aquí para poder nombrar el cue.**
   *
   * El campo MNC del GSI son dos dígitos, así que una fila de más de 99 caracteres no se puede
   * declarar y el archivo no se puede escribir. Fallar es correcto. Lo que no lo era es el mensaje:
   * lo lanzaba `putNumber` hablando de «el campo MNC del GSI», que no le dice nada a quien tiene que
   * arreglarlo y ni siquiera dice **qué** subtítulo mirar.
   *
   * Y el caso llega solo: P1-14 existe justo para abrir la entrega de otra casa y medirla, y un SRT
   * ajeno con una línea larga sin partir es lo más normal del mundo.
   */
  /**
   * **Un subtítulo no puede caer antes de que empiece el programa.**
   *
   * El TCP y los códigos de tiempo de cada TTI viven en la misma línea (ver `startOfProgrammeMs`),
   * así que declarar un arranque a las 10 h con el primer cue en 00:00:01:00 describe un archivo
   * imposible. Nadie lo comprobaba: el archivo salía, y la incoherencia la descubría la emisora.
   *
   * No se corrige desplazando, y el motivo está en la opción: este módulo no puede distinguir unos
   * cues relativos al medio de unos ya absolutos, y desplazar los segundos los rompería.
   */
  const inicioDePrograma = options.startOfProgrammeMs ?? 0;
  const primerCue = cues[0]?.startMs ?? 0;
  if (inicioDePrograma > 0 && primerCue < inicioDePrograma) {
    throw new RangeError(
      `El programa se declara empezando en ${formatStlTimecode(inicioDePrograma, frameRate)} y el primer `
      + `subtítulo cae en ${formatStlTimecode(primerCue, frameRate)}, o sea antes de que empiece. Los tiempos `
      + "de los cues son absolutos sobre esa misma línea: desplázalos antes de exportar o deja el inicio en cero."
    );
  }

  if (measuredCharacters > MAX_GSI_TWO_DIGIT) {
    const culpable = encoded.find((entry) => entry.maxCharactersPerRow === measuredCharacters);
    throw new RangeError(
      `El subtítulo ${culpable?.cue.id ?? "?"} tiene una fila de ${measuredCharacters} caracteres y EBU-STL `
      + `admite ${MAX_GSI_TWO_DIGIT} como máximo por fila. Pártela en dos líneas antes de exportar.`
    );
  }
  const gsi = buildGsi(options, frameRate, {
    ttiBlockCount: ttiBlocks.length,
    subtitleCount: cues.length,
    firstInCueMs: cues[0]?.startMs ?? 0,
    maxCharactersPerRow: options.maxCharactersPerRow ?? measuredCharacters,
    maxRows: options.maxRows ?? measuredRows
  });

  const bytes = new Uint8Array(STL_GSI_BLOCK_BYTES + ttiBlocks.length * STL_TTI_BLOCK_BYTES);
  bytes.set(gsi, 0);
  for (let index = 0; index < ttiBlocks.length; index += 1) {
    bytes.set(ttiBlocks[index]!, STL_GSI_BLOCK_BYTES + index * STL_TTI_BLOCK_BYTES);
  }
  return { bytes, ttiBlockCount: ttiBlocks.length, subtitleCount: cues.length, substitutions };
}

/** Lo que el GSI sólo puede saber una vez recorridos todos los cues. */
interface GsiTotals {
  ttiBlockCount: number;
  subtitleCount: number;
  firstInCueMs: number;
  maxCharactersPerRow: number;
  maxRows: number;
}

/**
 * El bloque GSI, 1024 bytes con los campos en su desplazamiento exacto.
 *
 * Las longitudes son fijas y el relleno es espacio. No es un detalle de estilo: un campo escrito con
 * un carácter de más corre todos los que van detrás, y el lector no se entera —lee basura en el
 * siguiente campo y sigue—, así que aquí todo pasa por `putAscii`, `putGsiText` o `putNumber`, que
 * fallan antes que desalinear.
 */
function buildGsi(options: StlOptions, frameRate: StlFrameRate, totals: GsiTotals): Uint8Array {
  const gsi = new Uint8Array(STL_GSI_BLOCK_BYTES).fill(0x20);
  putAscii(gsi, 0, 3, STL_CODE_PAGE_NUMBER, "CPN");
  putAscii(gsi, 3, 8, frameRate === 25 ? "STL25.01" : "STL30.01", "DFC");
  putAscii(gsi, 11, 1, STL_DISPLAY_STANDARD_CODE, "DSC");
  putAscii(gsi, 12, 2, STL_CHARACTER_CODE_TABLE, "CCT");
  const languageCode = options.languageCode ?? "00";
  if (!/^[0-9A-F]{2}$/u.test(languageCode)) {
    throw new RangeError(`El campo LC del GSI son dos dígitos hexadecimales en mayúscula, y llegó «${languageCode}».`);
  }
  putAscii(gsi, 14, 2, languageCode, "LC");
  putGsiText(gsi, 16, 32, options.originalProgrammeTitle ?? "", "OPT");
  putGsiText(gsi, 48, 32, options.originalEpisodeTitle ?? "", "OET");
  putGsiText(gsi, 80, 32, options.translatedProgrammeTitle ?? "", "TPT");
  putGsiText(gsi, 112, 32, options.translatedEpisodeTitle ?? "", "TET");
  putGsiText(gsi, 144, 32, options.translatorName ?? "", "TN");
  putGsiText(gsi, 176, 32, options.translatorContactDetails ?? "", "TCD");
  putGsiText(gsi, 208, 16, options.subtitleListReference ?? "", "SLR");
  putAscii(gsi, 224, 6, assertDate(options.creationDate, "CD"), "CD");
  putAscii(gsi, 230, 6, assertDate(options.revisionDate, "RD"), "RD");
  putNumber(gsi, 236, 2, options.revisionNumber ?? 0, "RN");
  putNumber(gsi, 238, 5, totals.ttiBlockCount, "TNB");
  putNumber(gsi, 243, 5, totals.subtitleCount, "TNS");
  // TNG: un solo grupo, coherente con el SGN a cero de cada TTI.
  putNumber(gsi, 248, 3, 1, "TNG");
  putNumber(gsi, 251, 2, totals.maxCharactersPerRow, "MNC");
  putNumber(gsi, 253, 2, totals.maxRows, "MNR");
  // TCS: los códigos de tiempo de este archivo están pensados para usarse.
  putAscii(gsi, 255, 1, "1", "TCS");
  putAscii(gsi, 256, 8, formatStlTimecode(options.startOfProgrammeMs ?? 0, frameRate), "TCP");
  putAscii(gsi, 264, 8, formatStlTimecode(totals.firstInCueMs, frameRate), "TCF");
  putAscii(gsi, 272, 1, "1", "TND");
  putAscii(gsi, 273, 1, "1", "DSN");
  const countryOfOrigin = options.countryOfOrigin ?? "";
  if (countryOfOrigin !== "" && !/^[A-Z]{3}$/u.test(countryOfOrigin)) {
    throw new RangeError(`El campo CO del GSI son tres letras ISO 3166 en mayúscula, y llegó «${countryOfOrigin}».`);
  }
  putAscii(gsi, 274, 3, countryOfOrigin, "CO");
  putGsiText(gsi, 277, 32, options.publisher ?? "", "PUB");
  putGsiText(gsi, 309, 32, options.editorName ?? "", "EN");
  putGsiText(gsi, 341, 32, options.editorContactDetails ?? "", "ECD");
  // 373..447 reservado y 448..1023 área de usuario: los dos quedan en espacios, que es el relleno inicial.
  return gsi;
}

/**
 * Serializa un EBU-STL. La forma corta de `serializeStlWithReport`, para cuando sólo se quieren bytes.
 *
 * Con la opción por defecto no puede haber sustituciones que se pierdan —falla antes—, así que
 * descartar el informe aquí no esconde nada. Con `onUnrepresentable: "substitute"` sí las hay, y
 * entonces esta forma no vale para entregar: usar la larga.
 */
export function serializeStl(cues: readonly StlSerializableCue[], options: StlOptions): Uint8Array {
  return serializeStlWithReport(cues, options).bytes;
}
