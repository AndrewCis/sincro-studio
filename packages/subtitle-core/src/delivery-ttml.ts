import { formatDeliveryTimecode, isUsableFrameRate, neutralizeQcControlCharacters } from "./index.js";
import type { QcFrameRate, SubtitleCue } from "./index.js";

/**
 * Entrega en TTML 1.0 y en iTT, el perfil de Apple (P1-16). Funciones puras: no tocan disco, red ni
 * Electron, igual que `qc-report.ts`, y por el mismo motivo — quien serializa conoce el modelo, el
 * modelo no conoce a quien serializa.
 *
 * **Qué es este módulo y qué NO es.** TTML entero es enorme: regiones múltiples, estilos anidados,
 * `<span>` con cursiva y color, ruby, animación, imágenes, perfiles IMSC. Aquí hay el **subconjunto
 * más pequeño que abre sin quejarse en una herramienta profesional**: un estilo, una región abajo,
 * un `<div>` y un `<p>` por cue con sus tiempos y sus saltos de línea. Lo que **no** se emite, dicho
 * para que nadie lea este archivo como conformidad con la especificación completa:
 *
 * - Nada de estilo por cue: ni cursiva, ni negrita, ni color, ni `<span>`. `SubtitleCue` no lleva
 *   marcas de estilo, así que emitirlas sería inventarlas. Un `<i>` que venga **dentro del texto**
 *   sale escapado como texto, que es lo correcto: el cue dice literalmente eso.
 * - Una sola región, abajo. No hay forma de subir un cue para no tapar un rótulo, porque un
 *   `SubtitleCue` no lleva posición. El día que la lleve, esto crece por ahí.
 * - Sin metadatos (`ttm:title`, `ttm:agent`, atribución de personaje), sin `dur`, sin `<div>`
 *   anidados, sin `ttp:cellResolution`, sin `tts:extent` en la raíz y sin declaración `ttp:profile`.
 * - **Sin drop-frame.** El código de tiempo en fotogramas es no drop y el documento lo declara
 *   (`ttp:dropMode="nonDrop"`). A 29,97 y 59,94 el conteo no drop se separa poco a poco del reloj de
 *   pared; quien entregue en drop-frame tiene que convertirlo. Es la misma frontera que declara el
 *   informe de control de calidad.
 * - No valida ni reordena ni recompone: escribe los cues tal y como se los dan. Quien mide es
 *   `evaluateQc`, y quien recompone es el compositor. Un cue invertido o solapado sale invertido o
 *   solapado, igual que en `serializeSrt`.
 *
 * **Nada de esto se ha abierto todavía en una herramienta profesional de verdad.** La aceptación de
 * P1-16 pide justo eso y está pendiente; lo que hay aquí son las pruebas de este repositorio.
 *
 * **Por qué dos funciones exportadas y un solo serializador.** Los bytes que salen para las mismas
 * entradas son idénticos: dentro de este subconjunto, un iTT **es** un TTML con la forma de
 * fotogramas. Lo que de verdad distingue al perfil de Apple es qué puede faltar, y eso vive mejor en
 * el tipo que en una bandera: `IttOptions` declara la cadencia y el idioma **obligatorios**, así que
 * pedir un `.itt` sin cadencia no compila en vez de reventar en tiempo de ejecución. Una bandera
 * booleana no puede cambiar qué campos son obligatorios; dos serializadores duplicarían el escapado,
 * los saltos de línea y la estructura, que es donde de verdad se falla. Si algún día se emite algo
 * que iTT prohíbe —un estilo que Apple no admite—, entonces sí se separan.
 */

/** Espacios de nombres de TTML 1.0. Se declaran los tres que este subconjunto usa, y ninguno más. */
export const TTML_NAMESPACE = "http://www.w3.org/ns/ttml";
export const TTML_STYLING_NAMESPACE = "http://www.w3.org/ns/ttml#styling";
export const TTML_PARAMETER_NAMESPACE = "http://www.w3.org/ns/ttml#parameter";

/** Extensiones de archivo de cada entrega. Van aquí para que quien cablee la exportación no las invente. */
export const TTML_FILE_EXTENSION = ".ttml";
export const ITT_FILE_EXTENSION = ".itt";

/**
 * La cadencia es exactamente el mismo dato que ya viaja al reporte de QC, así que es el mismo tipo.
 *
 * Con dos formas distintas, el mismo trabajo podría declarar 23,976 en el informe que el cliente
 * coteja y 24 en el archivo que le entrega, y las dos verdades saldrían del mismo botón. La fracción
 * sigue siendo opcional porque no siempre se conoce: `media-core` la trae exacta —24000/1001— y el
 * renderer sólo recibe el decimal.
 */
export type TtmlFrameRate = QcFrameRate;

/**
 * Lo único que hace falta de un cue para escribirlo.
 *
 * Menos que un `SubtitleCue` a propósito: sin `words` no hay material con el que recomponer desde
 * aquí, y sin `text` queda claro que **lo que se escribe son `lines`**, que son las líneas ya
 * compuestas —igual que en `serializeSrt`—. Y sin `id`: ver `xml:id` en `paragraphElement`.
 */
export type TtmlCue = Pick<SubtitleCue, "startMs" | "endMs" | "lines">;

/**
 * Cómo se escriben los tiempos. **Es la decisión central del módulo.**
 *
 * Los cues están en milisegundos y TTML admite varias formas de tiempo, así que hay que elegir una y
 * la elección depende de un dato que puede no existir: la cadencia.
 *
 * - `clock-time` es `HH:MM:SS.mmm` con `ttp:timeBase="media"`. Es **lo que se emite cuando no se
 *   conoce la cadencia**, y no se pierde nada: el milisegundo es la resolución que tienen los cues.
 * - `frames` es `HH:MM:SS:FF` con `ttp:timeBase="smpte"`, `ttp:frameRate`, `ttp:frameRateMultiplier`
 *   y `ttp:dropMode="nonDrop"`. Es **lo que se emite cuando sí se conoce**, porque una entrega a una
 *   cadencia declarada se coteja en fotogramas, y es lo único que admite iTT.
 *
 * El precio de la forma de fotogramas está dicho aquí y no escondido: convertir **redondea al
 * fotograma más próximo**, así que los tiempos del TTML no coinciden al milisegundo con los del SRT
 * del mismo trabajo —a 25 fps, 1234 ms salen como 1240—. Es lo que hace cualquier conversión a código
 * de tiempo, pero conviene que no sorprenda a nadie que compare los dos archivos.
 *
 * Se redondea y no se trunca por una razón medida: truncar rompe la separación mínima de dos
 * fotogramas que P1-18 garantiza, justo a 24 y 23,976 fps. El porqué entero está en
 * `deliveryFramesFromMs`, que es la misma función que usa el EBU-STL para que los dos formatos del
 * mismo trabajo no coloquen el mismo cue en fotogramas distintos.
 *
 * Se puede forzar: `clock-time` conociendo la cadencia es legítimo si el destino quiere milisegundos,
 * y entonces **la cadencia no se declara en la cabecera**. Es deliberado: un documento que anuncia
 * una cadencia y escribe los tiempos en otra unidad invita a interpretarla, y aquí no hay nada que
 * interpretar. `frames` sin cadencia lanza `RangeError` en vez de inventarse 25: es la misma regla
 * que `resolveMinGap`, donde no saber la cadencia se dice, no se rellena.
 */
export type TtmlTimeExpression = "clock-time" | "frames";

export interface TtmlOptions {
  /**
   * Idioma del subtítulo como etiqueta BCP-47 (`es`, `es-EC`, `zh-Hans`). Ausente emite
   * `xml:lang=""`, que es la forma estándar de decir «no determinado». **No se inventa `en`**: TTML
   * exige el atributo en `tt`, pero exigirlo no obliga a mentir sobre el contenido.
   */
  language?: string | undefined;
  /** Cadencia del material. Sin ella se escriben milisegundos; ver `TtmlTimeExpression`. */
  frameRate?: TtmlFrameRate | null | undefined;
  /** Ausente, se deduce: fotogramas si hay cadencia utilizable, milisegundos si no. */
  timeExpression?: TtmlTimeExpression | undefined;
}

/**
 * Lo que iTT pide y TTML no. Los dos campos son obligatorios **en el tipo**, que es el punto entero
 * de que exista esta interfaz: Apple exige código de tiempo con cadencia declarada y un `xml:lang`
 * no vacío, así que un `.itt` al que le falte cualquiera de los dos no debería llegar a escribirse.
 */
export interface IttOptions {
  language: string;
  frameRate: TtmlFrameRate;
}

/** Identificadores del estilo y de la región únicos del documento. Son NCName y no llevan datos del usuario. */
const SUBTITLE_STYLE_ID = "normal";
const SUBTITLE_REGION_ID = "bottom";

const XML_DECLARATION = "<?xml version=\"1.0\" encoding=\"UTF-8\"?>";

/**
 * Etiqueta de idioma admitida: `idioma` más subetiquetas, que es la forma de BCP-47 que se entrega.
 *
 * Es conservador a propósito y deja fuera el uso privado (`x-…`): una entrega declara un idioma real.
 * Se **rechaza** en vez de corregirse porque un idioma corregido en silencio es un documento que dice
 * otra cosa que el trabajo, y `xml:lang` es de lo poco que un reproductor mira para elegir la pista.
 */
const LANGUAGE_TAG = /^[A-Za-z]{2,8}(?:-[A-Za-z0-9]{1,8})*$/u;

/**
 * Cadencia nominal más alta que cabe en el campo de fotogramas.
 *
 * `HH:MM:SS:FF` tiene dos dígitos: a 100 fps los fotogramas van de 00 a 99 y todavía caben; por
 * encima no, y `formatQcTimecode` ensancha el campo a tres dígitos —lo declara como
 * `smpte-nondrop-hfr`— que es correcto para un informe y no lo parsea ningún consumidor de TTML. Se
 * rechaza en vez de recortar el número, que daría un código de tiempo falso.
 */
const MAX_TIMECODE_FRAME_RATE = 100;

/**
 * Tolerancia con la que la fracción exacta tiene que coincidir con el decimal, en relativo.
 *
 * No es cosmética: tiene que **rechazar** que a un decimal se le cuelgue la fracción de su propio
 * entero nominal —fps 24 con 24000/1001, que se diferencian en un 0,1 %— porque ahí el emisor tiene
 * dos verdades sobre el material y el archivo entregado se desplazaría 3,6 segundos por hora. Y tiene
 * que **aceptar** un decimal redondeado a dos cifras (23,98 contra 23,976023…), que es lo que llega
 * cuando la cadencia pasa por una interfaz. 5·10⁻⁴ deja las dos cosas donde toca.
 */
const FRAME_RATE_AGREEMENT = 5e-4;

/** Margen con el que un decimal se reconoce como miembro de la familia 1001. Ver `resolveTtmlFrameRate`. */
const NTSC_TOLERANCE = 0.02;

/**
 * Sustitutos sueltos, que **no son caracteres XML válidos**.
 *
 * Salen de un emoji cortado por la mitad —un texto truncado a N unidades UTF-16— y bastan para que el
 * archivo no sea XML bien formado: no se pierde ese cue, se pierde la entrega entera, porque el
 * parser aborta. Con la bandera `u` no hacen falta lookarounds: en modo unicode un par bien formado
 * se lee como un solo punto de código y no cae en el rango, así que sólo puede casar un sustituto
 * suelto, que es justo lo que hay que neutralizar.
 */
const LONE_SURROGATE = /[\uD800-\uDFFF]/gu;

/**
 * Los **no-caracteres** que XML 1.0 tampoco admite, y que no son controles ni sustitutos.
 *
 * La producción `Char` de XML deja fuera `#xFFFE` y `#xFFFF` de cada plano, y un parser estricto
 * aborta el documento entero al encontrarlos: no se pierde ese cue, se pierde la entrega. Llegan por
 * la misma puerta que un sustituto suelto —texto recortado a mitad de un carácter, un pegado desde
 * un editor que no valida— así que se neutralizan por el mismo sitio.
 *
 * Se listan sólo los del plano básico y los `FFFE`/`FFFF` de los planos altos; el bloque
 * `FDD0–FDEF` también es no-carácter y entra igual, que es una expresión más y ningún riesgo.
 */
const XML_NONCHARACTER = /[﷐-﷯￾￿]|[\uD800-\uDBFF][\uDFFE\uDFFF]/gu;

/** Cualquier fin de línea, venga como venga. Dentro de un cue se convierte en `<br/>`, nunca en un salto real. */
const ANY_LINE_BREAK = /\r\n?|\n/u;

/**
 * Texto listo para entrar en el documento.
 *
 * Reutiliza `neutralizeQcControlCharacters` en vez de repetir la lista porque la pregunta es la
 * misma —qué caracteres no significan nada dentro de un archivo que el usuario **entrega**— y dos
 * listas acabarían discrepando. Se sustituye por U+FFFD y no se borra, igual que allí: quitar
 * caracteres cambiaría la longitud de una línea que el informe de QC ya midió, y el mismo trabajo
 * publicaría dos longitudes distintas para el mismo cue.
 */
function xmlSafeText(value: string): string {
  // U+FFFD escrito como escape y no como el carácter: el reemplazo tiene que sobrevivir a que este
  // archivo pase por una herramienta que no respete UTF-8, que es como nacen los mojibake del proyecto.
  return neutralizeQcControlCharacters(value)
    .replace(LONE_SURROGATE, "\uFFFD")
    .replace(XML_NONCHARACTER, "\uFFFD");
}

/**
 * Escapa un nodo de texto. `&` primero, siempre: al revés, el `&` de un `&lt;` recién puesto se
 * volvería a escapar y saldría `&amp;lt;` en el archivo entregado.
 *
 * El `>` no lo exige XML fuera de `]]>`, pero se escapa igual: cuesta tres caracteres y evita tener
 * que razonar sobre dónde estaba la secuencia.
 */
export function escapeXmlText(value: string): string {
  return xmlSafeText(value)
    .replace(/&/gu, "&amp;")
    .replace(/</gu, "&lt;")
    .replace(/>/gu, "&gt;");
}

/**
 * Escapa un valor de atributo: lo del texto más **las dos comillas**.
 *
 * Hoy ningún texto del usuario llega a un atributo —los tiempos y los identificadores los escribe
 * este módulo y el idioma pasa por `LANGUAGE_TAG`—, y ésa es una propiedad de este subconjunto, no
 * una garantía para el futuro. Por eso todo atributo que no sea una constante literal pasa por aquí:
 * el día que un atributo lleve texto ajeno, el escapado ya está puesto. Se escapa la comilla simple
 * aunque el delimitador sea la doble, para que cambiar el delimitador no abra un agujero.
 */
export function escapeXmlAttribute(value: string): string {
  return escapeXmlText(value).replace(/"/gu, "&quot;").replace(/'/gu, "&apos;");
}

function pad(value: number, width: number): string {
  return Math.trunc(value).toString().padStart(width, "0");
}

/**
 * `HH:MM:SS.mmm`, la forma `clock-time` de TTML con fracción decimal.
 *
 * Se recorta a cero por abajo porque una expresión de tiempo negativa no existe en la gramática de
 * TTML: escribirla no daría un archivo con un tiempo raro, daría un archivo que no abre. Es el mismo
 * recorte que hace `formatSrtTimestamp`. Las horas se rellenan a dos dígitos y crecen si hace falta,
 * que es lo que admite la gramática.
 */
export function formatTtmlClockTime(milliseconds: number): string {
  const safe = Math.max(0, Math.round(milliseconds));
  const hours = Math.floor(safe / 3_600_000);
  const minutes = Math.floor((safe % 3_600_000) / 60_000);
  const seconds = Math.floor((safe % 60_000) / 1_000);
  const millis = safe % 1_000;
  return `${pad(hours, 2)}:${pad(minutes, 2)}:${pad(seconds, 2)}.${pad(millis, 3)}`;
}

/** La cadencia ya resuelta: lo que se declara en la cabecera y con lo que se cuentan los fotogramas. */
interface ResolvedTtmlFrameRate {
  /** Con la fracción exacta cuando se conoce o se pudo derivar; es lo que recibe `formatDeliveryTimecode`. */
  frameRate: TtmlFrameRate;
  /** El entero de `ttp:frameRate`, que es además el módulo del campo de fotogramas en no drop. */
  nominal: number;
  /** `ttp:frameRateMultiplier`, ya reducido a su fracción mínima. */
  multiplier: readonly [number, number];
}

function greatestCommonDivisor(first: number, second: number): number {
  let a = Math.abs(first);
  let b = Math.abs(second);
  while (b !== 0) [a, b] = [b, a % b];
  return a === 0 ? 1 : a;
}

/** La fracción del emisor, sólo si es utilizable **y** coincide con el decimal que la acompaña. */
function agreedFraction(frameRate: TtmlFrameRate): readonly [number, number] | null {
  const { numerator, denominator, fps } = frameRate;
  if (typeof numerator !== "number" || typeof denominator !== "number") return null;
  if (!Number.isInteger(numerator) || !Number.isInteger(denominator)) return null;
  if (numerator <= 0 || denominator <= 0) return null;
  if (Math.abs(numerator / denominator - fps) > fps * FRAME_RATE_AGREEMENT) {
    // Dos verdades sobre el mismo material. Se lanza en vez de elegir una: la fracción y el decimal
    // vienen del mismo sitio, así que discrepar es un fallo de quien llama y no un dato incompleto.
    throw new RangeError(
      `La cadencia ${fps} no concuerda con la fracción ${numerator}/${denominator} que la acompaña.`
    );
  }
  return [numerator, denominator];
}

/**
 * Cadencia lista para escribir un código de tiempo, o `RangeError` con el motivo.
 *
 * `ttp:frameRateMultiplier` se calcula, no se elige de una tabla: la cadencia efectiva es
 * `frameRate × multiplicador`, así que el multiplicador es `numerador / (denominador × nominal)`
 * reducido —24000/1001 con nominal 24 da 1000/1001, y 25/1 con nominal 25 da 1/1—. Así una cadencia
 * que nadie previó sale bien sin tocar nada.
 *
 * **El único sitio donde este módulo deriva una fracción de un decimal** es la familia 1001, y está
 * aquí porque hace falta: el renderer sólo recibe el decimal, y con 23,976 las dos alternativas eran
 * declarar 24 —que desplaza la entrega 3,6 segundos por hora— o negarse a exportar. Un decimal que no
 * es entero ni cae en esa familia sí se rechaza, porque en vídeo profesional no hay ninguna otra
 * cadencia fraccionaria y adivinarla sería inventar el material.
 *
 * Hay herramientas que escriben `999 1000` para 23,976. Aquí se escribe `1000 1001`, que es la
 * fracción de SMPTE y la que corresponde al material real; ninguna cámara graba a 23,976 exactos.
 */
/**
 * ¿Se puede escribir esta cadencia como código de tiempo, o hay que caer al reloj?
 *
 * Se responde intentándolo, y no repitiendo aquí las condiciones de `resolveTtmlFrameRate`: dos listas
 * de reglas para la misma pregunta acaban divergiendo, y la que decide se quedaría corta o larga
 * respecto a la que escribe. Que es exactamente lo que pasaba antes de que esto existiera.
 */
export function canWriteTtmlFrames(frameRate: TtmlFrameRate | null | undefined): boolean {
  try {
    resolveTtmlFrameRate(frameRate);
    return true;
  } catch {
    return false;
  }
}

export function resolveTtmlFrameRate(frameRate: TtmlFrameRate | null | undefined): ResolvedTtmlFrameRate {
  if (!frameRate || !isUsableFrameRate(frameRate.fps)) {
    throw new RangeError("El código de tiempo en fotogramas necesita una cadencia utilizable.");
  }
  const nominal = Math.round(frameRate.fps);
  if (nominal > MAX_TIMECODE_FRAME_RATE) {
    throw new RangeError(
      `El campo de fotogramas de TTML tiene dos dígitos: no admite cadencias por encima de ${MAX_TIMECODE_FRAME_RATE} fotogramas por segundo.`
    );
  }
  const fraction = agreedFraction(frameRate);
  if (fraction) {
    const [numerator, denominator] = fraction;
    const divisor = greatestCommonDivisor(numerator, denominator * nominal);
    return {
      frameRate: { fps: frameRate.fps, numerator, denominator },
      nominal,
      multiplier: [numerator / divisor, (denominator * nominal) / divisor]
    };
  }
  if (Number.isInteger(frameRate.fps)) {
    return { frameRate: { fps: frameRate.fps }, nominal, multiplier: [1, 1] };
  }
  if (Math.abs((frameRate.fps * 1_001) / 1_000 - nominal) <= NTSC_TOLERANCE) {
    return {
      frameRate: { fps: frameRate.fps, numerator: nominal * 1_000, denominator: 1_001 },
      nominal,
      multiplier: [1_000, 1_001]
    };
  }
  throw new RangeError(
    `No se puede declarar la cadencia ${frameRate.fps} sin su fracción exacta: pasa numerator y denominator.`
  );
}

/** Idioma validado. Ausente es `""`, que es «no determinado»; inválido se rechaza. Ver `LANGUAGE_TAG`. */
function resolveLanguage(language: string | undefined): string {
  const value = (language ?? "").trim();
  if (value.length === 0) return "";
  if (!LANGUAGE_TAG.test(value)) {
    throw new RangeError(`«${value}» no es una etiqueta de idioma BCP-47 que se pueda declarar en xml:lang.`);
  }
  return value;
}

/**
 * El contenido de un `<p>`: las líneas separadas por `<br/>`.
 *
 * Se parte además por cualquier fin de línea **dentro** de una línea, porque un salto real dentro del
 * texto no lo pinta ningún reproductor de TTML —el formato colapsa el espacio en blanco— y el cue
 * saldría en una sola línea sin que nada avisara. Un cue sin líneas produce un `<p>` vacío: escribir
 * lo que hay es de este módulo, decir que está vacío es de `evaluateQc`.
 */
function paragraphContent(lines: readonly string[]): string {
  return lines
    .flatMap((line) => line.split(ANY_LINE_BREAK))
    .map((line) => escapeXmlText(line))
    .join("<br/>");
}

/**
 * Un `<p>` con su identificador, su región, su estilo y sus tiempos.
 *
 * `xml:id` sale de la **posición** y no del `id` del cue a propósito: `xml:id` tiene que ser único en
 * el documento, y el `id` de un cue no lo garantiza —el estudio deja editar cues a mano y `parseSrt`
 * renumera lo que lee—, así que dos cues con el mismo número producirían un documento que una
 * herramienta estricta rechaza entero. La posición siempre es única.
 */
function paragraphElement(cue: TtmlCue, position: number, formatTime: (ms: number) => string): string {
  const begin = escapeXmlAttribute(formatTime(cue.startMs));
  const end = escapeXmlAttribute(formatTime(cue.endMs));
  const id = escapeXmlAttribute(`p${position}`);
  return `      <p xml:id="${id}" region="${SUBTITLE_REGION_ID}" style="${SUBTITLE_STYLE_ID}" begin="${begin}" end="${end}">${paragraphContent(cue.lines)}</p>`;
}

/**
 * Escribe un documento TTML 1.0. Ver `TtmlTimeExpression` para la decisión de qué tiempos se emiten.
 *
 * El archivo va en UTF-8 **sin BOM**: la declaración ya dice la codificación, y un BOM delante de ella
 * es justo lo que hace que algunos parsers estrictos se nieguen a abrir el archivo. Los saltos son
 * `\n` y no `\r\n` como en el SRT: aquí sólo son sangrado —el texto de un cue nunca lleva saltos
 * reales, van como `<br/>`— y el formato es XML, donde el sangrado no significa nada.
 */
export function serializeTtml(cues: readonly TtmlCue[], options: TtmlOptions = {}): string {
  const language = resolveLanguage(options.language);
  /**
   * **Al deducir, se pregunta si la cadencia se puede ESCRIBIR, no sólo si es utilizable.**
   *
   * Aquí se decidía con `isUsableFrameRate`, que admite de 1 a 480 fps, mientras que la rama de
   * fotogramas sólo sabe escribir hasta 100 y enteros o la familia 1001. La guarda que elegía era más
   * laxa que la que la rama exigía, así que un clip a 120 o 240 fps —cámara lenta de teléfono, que
   * `FRAME_RATE_RANGE` admite a propósito— no se podía exportar **en absoluto**: lanzaba `RangeError`
   * en vez de caer al reloj, que es TTML perfectamente válido y es justo el respaldo que este módulo
   * documenta. Lo cazó la lente de robustez el 23 de agosto de 2026.
   *
   * Pedir `frames` a mano con una cadencia que no se puede escribir SÍ sigue lanzando: ahí no hay
   * nada que deducir, alguien lo pidió, y responderle con otra cosa en silencio sería peor.
   */
  const timeExpression: TtmlTimeExpression = options.timeExpression
    ?? (canWriteTtmlFrames(options.frameRate) ? "frames" : "clock-time");
  const parameters: string[] = [];
  let formatTime: (ms: number) => string = formatTtmlClockTime;
  if (timeExpression === "frames") {
    const resolved = resolveTtmlFrameRate(options.frameRate);
    /**
     * **`formatDeliveryTimecode`, que redondea, y no `formatQcTimecode`, que trunca.**
     *
     * Aquí estaba la segunda: el argumento era que el informe de QC que el cliente coteja y el
     * archivo que recibe no discreparan en un fotograma. Es un buen argumento y pierde contra otro
     * mejor: truncar **rompe la separación mínima de dos fotogramas que P1-18 garantiza**, justo en
     * 24 y 23,976 fps, que son las cadencias de cine y las de iTT. Y además dejaba este archivo y el
     * EBU-STL del mismo trabajo colocando el mismo cue en fotogramas distintos.
     *
     * Se elige no romper la entrega. La diferencia con el informe es como mucho un fotograma y está
     * explicada en `deliveryFramesFromMs`.
     */
    formatTime = (ms: number): string => formatDeliveryTimecode(ms, resolved.frameRate);
    parameters.push(
      `ttp:timeBase="smpte"`,
      `ttp:frameRate="${resolved.nominal}"`,
      `ttp:frameRateMultiplier="${resolved.multiplier[0]} ${resolved.multiplier[1]}"`,
      `ttp:dropMode="nonDrop"`
    );
  } else {
    parameters.push(`ttp:timeBase="media"`);
  }
  const paragraphs = cues.map((cue, index) => paragraphElement(cue, index + 1, formatTime));
  return [
    XML_DECLARATION,
    `<tt xmlns="${TTML_NAMESPACE}" xmlns:tts="${TTML_STYLING_NAMESPACE}" xmlns:ttp="${TTML_PARAMETER_NAMESPACE}" xml:lang="${escapeXmlAttribute(language)}" ${parameters.join(" ")}>`,
    "  <head>",
    "    <styling>",
    `      <style xml:id="${SUBTITLE_STYLE_ID}" tts:fontFamily="sansSerif" tts:fontSize="100%" tts:color="white" tts:textAlign="center"/>`,
    "    </styling>",
    "    <layout>",
    // Región baja con un 10 % de margen por lado: es el área segura de siempre, y `displayAlign
    // ="after"` ancla el texto abajo dentro de ella, que es como crece un subtítulo de dos líneas.
    `      <region xml:id="${SUBTITLE_REGION_ID}" tts:origin="10% 10%" tts:extent="80% 80%" tts:displayAlign="after"/>`,
    "    </layout>",
    "  </head>",
    "  <body>",
    ...(paragraphs.length === 0 ? ["    <div/>"] : ["    <div>", ...paragraphs, "    </div>"]),
    "  </body>",
    "</tt>",
    ""
  ].join("\n");
}

/**
 * Escribe un iTT, el perfil de Apple. Es `serializeTtml` con la forma de fotogramas forzada.
 *
 * Lo que aporta sobre llamar a `serializeTtml` a mano es el **tipo**: aquí la cadencia y el idioma no
 * son opcionales, así que el caso que iTT no admite —código de tiempo sin cadencia declarada,
 * `xml:lang` vacío— no llega a escribirse. Ver la cabecera del módulo.
 */
export function serializeItt(cues: readonly TtmlCue[], options: IttOptions): string {
  // Lo único que el tipo no puede exigir: una cadena vacía es un `string` y `xml:lang=""` es válido
  // en TTML pero no en iTT, así que el hueco que quedaba abierto se cierra aquí. Al otro lado del
  // puente IPC esto llega además como `unknown`, y entonces el tipo no protege nada.
  if (options.language.trim().length === 0) {
    throw new RangeError("Un iTT tiene que declarar su idioma: xml:lang no puede ir vacío.");
  }
  return serializeTtml(cues, {
    language: options.language,
    frameRate: options.frameRate,
    timeExpression: "frames"
  });
}
