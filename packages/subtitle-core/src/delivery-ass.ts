import { neutralizeQcControlCharacters, qcDocumentLabel } from "./index.js";
import type { SubtitleCue } from "./index.js";

/**
 * Serialización a ASS/SSA —Advanced SubStation Alpha— **sin estilos avanzados** (P1-16). Función
 * pura: no toca disco, red ni Electron.
 *
 * Vive fuera de `index.ts` por lo mismo que `qc-report.ts`: quien serializa conoce el modelo y el
 * modelo no conoce a quien serializa, así que componer no arrastra nunca los formatos de entrega.
 *
 * **Qué es «sin estilos avanzados» aquí**: un único estilo `Default` legible y nada más. Ni karaoke,
 * ni `\pos`, ni animaciones, ni un estilo por hablante. No es una limitación temporal sino la forma
 * correcta de una entrega: el cliente aplica su propia hoja de estilo, y un archivo que llega con
 * posicionamiento dentro obliga a deshacerlo cue por cue.
 *
 * **Lo que sí decide este módulo** son las tres cosas que un ASS mal escrito rompe en silencio: cómo
 * se separan los campos de un evento, qué pasa con los saltos de línea y qué pasa con las llaves.
 * Cada una está justificada donde se implementa.
 */

/**
 * Fin de línea del documento.
 *
 * CRLF, igual que `serializeSrt`. El formato nació en Windows y las herramientas del gremio lo
 * escriben así; además el consumidor típico en este proyecto es un NLE de Windows.
 */
const CRLF = "\r\n";

/** Declara la variante V4+ del formato, que es la que entiende cualquier reproductor moderno. */
export const ASS_SCRIPT_TYPE = "v4.00+";

/** Único estilo declarado. Los eventos apuntan a éste y a ningún otro. */
export const ASS_DEFAULT_STYLE_NAME = "Default";

/**
 * Salto de línea dentro de un cue: barra invertida y **ene mayúscula**.
 *
 * La minúscula `\n` no vale: sólo parte con `WrapStyle: 2`, y con cualquier otro el reproductor la
 * trata como un espacio, de modo que un cue de dos líneas se entregaría como una sola sin que nada
 * lo avisara.
 */
export const ASS_LINE_BREAK = "\\N";

/**
 * Resolución de referencia que declara `[Script Info]`.
 *
 * Va porque el tamaño de fuente y los márgenes del estilo son **relativos a ella**: sin `PlayResX` /
 * `PlayResY` el reproductor asume 384×288, que es la herencia de SSA, y el mismo `Fontsize: 54` pasa
 * de ser un subtítulo normal a tapar la pantalla entera.
 */
export const ASS_PLAY_RES = { x: 1_920, y: 1_080 } as const;

/**
 * Los campos de un evento, **en el orden del `Format:` que se emite**, y de aquí sale esa cabecera.
 *
 * Es una sola lista a propósito: el `Format:` y los campos que escribe cada `Dialogue:` no pueden
 * discrepar porque salen del mismo sitio, y añadir o quitar un campo rompe la comprobación de
 * `assEventLine` en vez de producir un archivo que un reproductor lee desplazado un campo.
 *
 * **`Text` es el último, y eso es el contrato entero del formato**: quien lee un evento parte por las
 * nueve primeras comas y **todo lo que queda es el texto**. Ver `assEventLine`.
 */
export const ASS_EVENT_FIELD_NAMES = [
  "Layer",
  "Start",
  "End",
  "Style",
  "Name",
  "MarginL",
  "MarginR",
  "MarginV",
  "Effect",
  "Text"
] as const;

/**
 * El estilo `Default`, como pares nombre/valor.
 *
 * Son pares y no dos listas sueltas porque el `Format:` de `[V4+ Styles]` sale de los nombres y la
 * línea `Style:` de los valores: con dos listas, añadir un campo a una y olvidarlo en la otra da un
 * estilo desplazado —el color de contorno leído como negrita, por ejemplo— y el archivo abre igual,
 * simplemente se ve mal.
 *
 * De dónde salen los valores, para los que no son evidentes:
 *
 * - `Arial` porque tiene que existir en la máquina del cliente. Una fuente que el sistema sustituye
 *   cambia el ancho de la línea, y con él el reparto de caracteres por línea que el compositor ya
 *   había decidido.
 * - Colores en `&HAABBGGRR` —alfa, azul, verde, rojo—, que es el orden invertido del formato y la
 *   confusión habitual: `&H00FFFFFF` es blanco opaco y `&H000000FF` es rojo, no azul.
 * - `Alignment: 2` es abajo y centrado en la numeración de ASS. La de SSA antiguo era otra, y ahí es
 *   donde un subtítulo acaba en mitad de la pantalla.
 * - `Encoding: 1` deja que el sistema elija el juego de la fuente; `0` fuerza ANSI y con algunas
 *   fuentes se lleva por delante las tildes, que es justo lo que no puede pasar en español.
 * - Márgenes y cuerpo son el 5 % de `ASS_PLAY_RES`, que es la zona segura habitual de entrega.
 */
const DEFAULT_STYLE_FIELDS: ReadonlyArray<readonly [name: string, value: string]> = [
  ["Name", ASS_DEFAULT_STYLE_NAME],
  ["Fontname", "Arial"],
  ["Fontsize", "54"],
  ["PrimaryColour", "&H00FFFFFF"],
  ["SecondaryColour", "&H000000FF"],
  ["OutlineColour", "&H00000000"],
  ["BackColour", "&H80000000"],
  ["Bold", "0"],
  ["Italic", "0"],
  ["Underline", "0"],
  ["StrikeOut", "0"],
  ["ScaleX", "100"],
  ["ScaleY", "100"],
  ["Spacing", "0"],
  ["Angle", "0"],
  ["BorderStyle", "1"],
  ["Outline", "3"],
  ["Shadow", "0"],
  ["Alignment", "2"],
  ["MarginL", "96"],
  ["MarginR", "96"],
  ["MarginV", "54"],
  ["Encoding", "1"]
];

/** Extensión del archivo. Vive aquí para que quien cablee la exportación no la invente. */
export const ASS_FILE_EXTENSION = ".ass";

export interface AssSerializationOptions {
  /**
   * Título del documento, para `Title:` en `[Script Info]`.
   *
   * Se limpia con `qcDocumentLabel` y no se escribe crudo. Dos motivos, los dos con consecuencias:
   * este archivo se **entrega a un cliente**, así que una ruta con el nombre real del usuario dentro
   * viola el invariante 8 —y lo natural es que quien llame pase el nombre del medio, que muchas veces
   * llega con ruta—; y un salto de línea dentro del título partiría la cabecera en dos, dejando media
   * línea suelta que ningún reproductor sabe leer.
   *
   * El precio es que un título con barras se recorta por la última: «Reunión 12/07» queda en «07».
   * Se acepta a sabiendas, porque filtrarle a un tercero `C:\Users\<nombre>` es peor, y quien quiera
   * la fecha entera la escribe sin barras.
   *
   * Sin título no se emite la línea. `Title:` es opcional en el formato, e inventar uno —«Default
   * Aegisub file», que es lo que ponen algunas herramientas— sería meter en la entrega un dato falso.
   */
  title?: string | undefined;
}

/**
 * Código de tiempo de ASS: `H:MM:SS.cc`, con centésimas y **una sola cifra de hora**.
 *
 * Dos decisiones que desplazan subtítulos si se hacen mal:
 *
 * 1. **Se redondea una sola vez, sobre el total en centésimas**, y las cuatro cifras salen de ahí por
 *    división entera. Redondear campo a campo es lo que produce `0:00:59.100` —una centésima de tres
 *    cifras que no existe— o un segundo que se pierde al truncar por separado. Con el total, 9.995 ms
 *    suben a `0:00:10.00` arrastrando el acarreo hasta la hora si hace falta.
 * 2. **La hora no se rellena a dos cifras, pero tampoco se recorta.** El formato usa una cifra, así
 *    que diez horas se escriben `10:00:00.00`: recortarlas para que «quepan» dejaría el archivo diez
 *    horas por delante, que es el peor fallo posible en un entregable largo.
 *
 * El redondeo es monótono, así que dos cues que ya no se solapaban en milisegundos tampoco pueden
 * invertirse aquí; lo más que puede pasar es que compartan la misma centésima y queden pegados, que
 * es lo que cualquier reproductor entiende como «uno detrás de otro».
 *
 * Un tiempo negativo se ancla en cero, igual que `formatSrtTimestamp`. Uno no finito también, y no se
 * deja pasar: escribir `NaN:NaN:NaN.NaN` produce un archivo que el reproductor rechaza entero sin
 * decir por qué, mientras que un cue en `0:00:00.00` se ve, se localiza y no se lleva por delante el
 * resto de la entrega.
 */
export function formatAssTimestamp(milliseconds: number): string {
  const safe = Number.isFinite(milliseconds) ? milliseconds : 0;
  const totalCentiseconds = Math.max(0, Math.round(safe / 10));
  const centiseconds = totalCentiseconds % 100;
  const totalSeconds = (totalCentiseconds - centiseconds) / 100;
  const seconds = totalSeconds % 60;
  const minutes = Math.floor(totalSeconds / 60) % 60;
  const hours = Math.floor(totalSeconds / 3_600);
  return `${hours}:${padTwo(minutes)}:${padTwo(seconds)}.${padTwo(centiseconds)}`;
}

function padTwo(value: number): string {
  return value.toString().padStart(2, "0");
}

/**
 * El texto de un cue tal y como entra en el campo `Text` de un evento.
 *
 * Una sola pasada por caracteres, con tres sustituciones y ninguna más:
 *
 * - **Salto de línea → `\N`.** Un salto real rompe el archivo entero, no sólo ese cue: cada evento es
 *   UNA línea, así que la mitad de abajo del texto aparecería como una línea suelta que no empieza
 *   por `Dialogue:` y el reproductor la descarta —y con ella, sin avisar, media frase—. Se normaliza
 *   antes CRLF y CR sueltos, porque un cue editado a mano en el estudio puede traer cualquiera de los
 *   tres.
 * - **`{` → `\{` y `}` → `\}`.** Las llaves delimitan los bloques de etiquetas de estilo de ASS, así
 *   que sin escapar **el texto de dentro desaparece**. No es una suposición: medido el 23 de agosto
 *   de 2026 con libass —el motor de VLC, mpv y del filtro `subtitles` de FFmpeg— renderizando sobre
 *   negro y contando píxeles con tinta, `{música}` dejó el fotograma **completamente vacío**, cero
 *   píxeles, y `\{música\}` pintó el texto con sus dos llaves. Un cue que empieza por `{` es el caso
 *   grave, porque se lo lleva todo hasta la primera llave de cierre o hasta el final de la línea.
 *   La alternativa era sustituir las llaves por otro carácter, y eso cambia el texto que el cliente
 *   contrató y las longitudes que el QC ya midió; escapar conserva las dos cosas.
 *
 * **Lo que NO se toca, y por qué**: la barra invertida. Delante de `N`, `n` o `h` el reproductor la
 * lee como escape —`C:\Nombre` se ve en dos líneas, «C:» y «ombre», con la barra y la ene comidas—,
 * pero el formato no ofrece ninguna forma de escribir una barra literal en esa posición, y las dos
 * salidas que parecen obvias fueron medidas y son peores: duplicarla (`C:\\Nombre`) pinta una barra
 * **y sigue partiendo la línea**, y el bloque vacío `{}` como separador tampoco sirve porque la barra
 * se come la llave como `\{` y acaba pintando `{}` en pantalla. Así que se deja el carácter tal cual
 * —el archivo dice exactamente lo que compuso el usuario— y queda escrito aquí para que nadie lo
 * «arregle» empeorándolo. Un texto con rutas de Windows se corrige editando el cue, no inventando un
 * escape que el formato no tiene.
 *
 * Los caracteres de control se neutralizan con la misma función que el reporte de QC: un NUL crudo
 * basta para que varias herramientas traten el archivo como binario y se nieguen a abrirlo. Se
 * sustituyen, no se borran, por lo mismo que allí.
 */
function assEventText(lines: readonly string[]): string {
  const normalized = neutralizeQcControlCharacters(lines.join("\n")).replace(/\r\n?/gu, "\n");
  let escaped = "";
  for (const character of normalized) {
    if (character === "\n") escaped += ASS_LINE_BREAK;
    else if (character === "{") escaped += "\\{";
    else if (character === "}") escaped += "\\}";
    else escaped += character;
  }
  return escaped;
}

/**
 * Escribe un evento: los nueve campos de cabecera y, detrás, el texto.
 *
 * **Aquí está la única coma que separa la cabecera del texto, y ése es el punto.** El texto no entra
 * jamás en el `join`, ni como último elemento del array ni de ninguna otra forma; se pega después. Es
 * la manera de que sea imposible equivocarse: quien lee un ASS parte el evento por las nueve primeras
 * comas y **todo lo que queda es el texto**, así que una coma dentro del texto no se escapa ni se
 * puede escapar. Un serializador que metiera el texto en el mismo `join` funcionaría con cualquier
 * frase de prueba en inglés y partiría en dos casi todos los cues en español, donde la coma está por
 * todas partes: el texto que va detrás de la primera coma aparecería como el campo siguiente, es
 * decir, se perdería.
 *
 * Las dos comprobaciones no pueden saltar hoy —los nueve valores son constantes y dos códigos de
 * tiempo— y existen precisamente para mañana: el día que alguien quiera poner el nombre del hablante
 * en `Name` o un efecto en `Effect` con datos del usuario, esto falla en voz alta en vez de entregar
 * archivos con cues truncados por una coma que nadie vio.
 */
function assEventLine(fields: readonly string[], text: string): string {
  if (fields.length !== ASS_EVENT_FIELD_NAMES.length - 1) {
    throw new TypeError(
      `Un evento de ASS lleva ${ASS_EVENT_FIELD_NAMES.length - 1} campos antes del texto y llegaron ${fields.length}.`
    );
  }
  if (fields.some((field) => field.includes(",") || /[\r\n]/u.test(field))) {
    throw new TypeError("Ningún campo de cabecera de un evento puede llevar comas ni saltos de línea.");
  }
  return `Dialogue: ${fields.join(",")},${text}`;
}

/**
 * Un cue como evento `Dialogue:`.
 *
 * Se usan `cue.lines` y no `cue.text` porque son las líneas ya compuestas: `text` es el cue entero en
 * una sola cadena y entregarlo perdería el salto que el compositor decidió. Es lo mismo que hace
 * `serializeSrt`.
 *
 * Los tres márgenes van a `0`, que en ASS no significa «pegado al borde» sino «usa los del estilo».
 * Poner ahí números sería posicionamiento, y este entregable no lo lleva.
 *
 * `Name` queda vacío: ASS no numera los cues y el campo es el nombre del personaje, no un
 * identificador. Meter ahí el `id` del cue lo enseñaría como actor en Aegisub y en la columna que ve
 * el cliente. El orden de los eventos es el de los cues.
 */
function assDialogueLine(cue: SubtitleCue): string {
  const fields = [
    // Layer: una sola capa, porque sin posicionamiento no hay nada que superponer.
    "0",
    formatAssTimestamp(cue.startMs),
    formatAssTimestamp(cue.endMs),
    ASS_DEFAULT_STYLE_NAME,
    "",
    "0",
    "0",
    "0",
    ""
  ];
  return assEventLine(fields, assEventText(cue.lines));
}

/**
 * Serializa cues a un documento ASS completo.
 *
 * Las tres secciones van en el orden convencional —`[Script Info]`, `[V4+ Styles]`, `[Events]`— y no
 * es cosmético: un lector de una sola pasada que encuentre los eventos antes que los estilos no puede
 * resolver a qué estilo apunta `Default`, y `ScriptType` tiene que estar leído antes de interpretar
 * nada. Cada sección de datos lleva su `Format:`, que es lo que dice qué significa cada columna; sin
 * él, el archivo sólo se lee bien por casualidad, si el lector asume exactamente el mismo orden.
 *
 * No reordena, no fusiona, no descarta. Un cue sin texto sale como un evento con el campo `Text`
 * vacío —legal en el formato— igual que `serializeSrt` escribe su bloque: quien decide si eso se
 * entrega es el QC, que ya lo marca como `empty`, no el serializador.
 *
 * No emite BOM. Quien escriba el archivo debe hacerlo en UTF-8, como todo en este proyecto; devolver
 * la cadena limpia deja además que se compare y se firme byte a byte. Por lo mismo el comentario de
 * cabecera no lleva versión de la aplicación: dos entregas del mismo material tienen que salir
 * idénticas.
 */
export function serializeAss(
  cues: readonly SubtitleCue[],
  options: AssSerializationOptions = {}
): string {
  const title = options.title === undefined ? "" : qcDocumentLabel(options.title);
  const lines = [
    "[Script Info]",
    "; Generado por Sincro Studio.",
    ...(title ? [`Title: ${title}`] : []),
    `ScriptType: ${ASS_SCRIPT_TYPE}`,
    // 0 es el ajuste automático del reproductor. No afecta a los saltos que decide el compositor
    // —`\N` parte con cualquier valor—; sólo decide qué pasa con una línea que no cabe en pantalla, y
    // ahí es preferible que se reparta a que se salga del cuadro y no se lea.
    "WrapStyle: 0",
    // El contorno se escala con la resolución. Sin esto, el mismo archivo se ve con un borde distinto
    // según el tamaño del reproductor.
    "ScaledBorderAndShadow: yes",
    `PlayResX: ${ASS_PLAY_RES.x}`,
    `PlayResY: ${ASS_PLAY_RES.y}`,
    "",
    "[V4+ Styles]",
    `Format: ${DEFAULT_STYLE_FIELDS.map(([name]) => name).join(", ")}`,
    `Style: ${DEFAULT_STYLE_FIELDS.map(([, value]) => value).join(",")}`,
    "",
    "[Events]",
    `Format: ${ASS_EVENT_FIELD_NAMES.join(", ")}`,
    ...cues.map(assDialogueLine)
  ];
  return `${lines.join(CRLF)}${CRLF}`;
}
