import assert from "node:assert/strict";
import test from "node:test";
import {
  escapeXmlAttribute,
  escapeXmlText,
  formatTtmlClockTime,
  ITT_FILE_EXTENSION,
  resolveTtmlFrameRate,
  serializeItt,
  serializeTtml,
  TTML_FILE_EXTENSION,
  TTML_NAMESPACE
} from "../packages/subtitle-core/src/delivery-ttml.js";
import type { TtmlCue } from "../packages/subtitle-core/src/delivery-ttml.js";
import type { SubtitleCue } from "../packages/subtitle-core/src/index.js";

/**
 * Comprobador propio de buena formación. **Sin librerías**: el proyecto no instala dependencias, y
 * un XML mal formado es justo el fallo que una implementación casera de TTML entrega sin enterarse.
 *
 * Sólo entiende lo que este módulo escribe —declaración, etiquetas con atributos entre comillas
 * dobles y texto—, y eso es deliberado: cualquier construcción que aparezca por sorpresa (un
 * comentario, una sección CDATA, una instrucción de proceso) hace fallar la prueba en vez de pasar
 * de largo. Devuelve los nombres de los elementos en el orden en que se abren.
 */
const XML_DECLARATION = "<?xml version=\"1.0\" encoding=\"UTF-8\"?>";
const TAG = /^<(\/?)([A-Za-z_][\w.:-]*)((?:\s+[A-Za-z_][\w.:-]*="[^"<]*")*)\s*(\/?)>/u;
const ENTITY = /^&(?:amp|lt|gt|quot|apos|#\d+|#x[0-9A-Fa-f]+);/u;
const CONTROL_CHARACTERS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u;
const LONE_SURROGATE = /[\uD800-\uDFFF]/u;

/** Un `&` que no abre una referencia conocida no es XML: rompe el archivo entero, no ese cue. */
function assertEntitiesOnly(fragment: string, where: string): void {
  for (let index = fragment.indexOf("&"); index >= 0; index = fragment.indexOf("&", index + 1)) {
    assert.ok(ENTITY.test(fragment.slice(index)), `& sin entidad en ${where}: ${fragment.slice(index, index + 20)}`);
  }
}

function assertWellFormedXml(xml: string): string[] {
  assert.ok(xml.startsWith(XML_DECLARATION), "el documento no empieza por la declaración XML");
  assert.ok(!CONTROL_CHARACTERS.test(xml), "hay caracteres de control, que no son caracteres XML válidos");
  assert.ok(!LONE_SURROGATE.test(xml), "hay sustitutos sueltos, que no son caracteres XML válidos");
  const opened: string[] = [];
  const elements: string[] = [];
  let index = XML_DECLARATION.length;
  let roots = 0;
  while (index < xml.length) {
    if (xml.startsWith("<", index)) {
      const match = TAG.exec(xml.slice(index));
      assert.ok(match, `etiqueta mal formada en ${index}: ${xml.slice(index, index + 60)}`);
      const closing = match[1] ?? "";
      const name = match[2] ?? "";
      const attributes = match[3] ?? "";
      const selfClosing = match[4] ?? "";
      for (const attribute of attributes.matchAll(/="([^"]*)"/gu)) {
        assertEntitiesOnly(attribute[1] ?? "", `un atributo de <${name}>`);
      }
      if (closing === "/") {
        assert.equal(opened.pop(), name, `</${name}> no cierra la etiqueta abierta`);
      } else {
        elements.push(name);
        if (opened.length === 0) roots += 1;
        if (selfClosing !== "/") opened.push(name);
      }
      index += match[0].length;
      continue;
    }
    const next = xml.indexOf("<", index);
    const text = next < 0 ? xml.slice(index) : xml.slice(index, next);
    assertEntitiesOnly(text, "un nodo de texto");
    assert.ok(!text.includes("]]>"), "]]> no puede aparecer crudo en un nodo de texto");
    if (opened.length === 0) assert.equal(text.trim(), "", "hay texto fuera del elemento raíz");
    index = next < 0 ? xml.length : next;
  }
  assert.deepEqual(opened, [], "quedaron etiquetas sin cerrar");
  assert.equal(roots, 1, "un documento XML tiene exactamente un elemento raíz");
  return elements;
}

/** El contenido de cada `<p>`, sin escapar. Es lo que ve el reproductor. */
function paragraphContents(xml: string): string[] {
  return [...xml.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gu)].map((match) => match[1] ?? "");
}

/** La etiqueta de apertura de cada `<p>`, con sus atributos. */
function paragraphTags(xml: string): string[] {
  return [...xml.matchAll(/<p\b[^>]*>/gu)].map((match) => match[0]);
}

function rootTag(xml: string): string {
  const match = /<tt\b[^>]*>/u.exec(xml);
  assert.ok(match, "no hay elemento raíz <tt>");
  return match[0];
}

function cue(startMs: number, endMs: number, ...lines: string[]): TtmlCue {
  return { startMs, endMs, lines };
}

const HELLO: TtmlCue[] = [cue(1_000, 3_000, "Buenas tardes."), cue(4_000, 6_000, "Hasta luego.")];

test("el archivo empieza por la declaración XML, sin BOM delante", () => {
  // Un BOM antes de la declaración es lo que hace que algunos parsers estrictos se nieguen a abrir el
  // archivo, y no se ve al mirarlo. Se comprueba por punto de código, no por la cadena.
  const xml = serializeTtml(HELLO, { language: "es" });
  assert.equal(xml.codePointAt(0), 0x3c);
  assert.ok(xml.startsWith(XML_DECLARATION));
  assert.ok(xml.endsWith("\n"), "el archivo termina con un salto de línea");
});

test("el documento está bien formado y tiene la estructura mínima de TTML", () => {
  // Es la prueba que sostiene a todas las demás: sin ella, cualquier arreglo de escapado podría
  // dejar el archivo roto de otra forma y las comprobaciones por subcadena seguirían pasando.
  const xml = serializeTtml(HELLO, { language: "es-EC" });
  const elements = assertWellFormedXml(xml);
  assert.deepEqual(elements, ["tt", "head", "styling", "style", "layout", "region", "body", "div", "p", "p"]);
  assert.ok(rootTag(xml).includes(`xmlns="${TTML_NAMESPACE}"`), "falta el espacio de nombres de TTML");
  assert.ok(rootTag(xml).includes(`xml:lang="es-EC"`), "falta el idioma pedido");
});

test("escapa los cuatro caracteres del texto y no interpreta el marcado que venga dentro de un cue", () => {
  // El fallo clásico de una implementación casera: un cue con `<i>` literal sale como marcado y el
  // archivo deja de ser válido, o peor, se abre con una cursiva que nadie pidió.
  const xml = serializeTtml([cue(0, 1_000, "<i>Ana</i> & \"Pepe\" > 'Luis'")], { language: "es" });
  assertWellFormedXml(xml);
  const [content] = paragraphContents(xml);
  assert.equal(content, "&lt;i&gt;Ana&lt;/i&gt; &amp; \"Pepe\" &gt; 'Luis'");
  assert.ok(!xml.includes("<i>"), "el marcado del texto no puede salir interpretado");
});

test("el escapado de atributos añade las dos comillas y no escapa dos veces el ampersand", () => {
  // `&` tiene que ir primero: al revés, el `&` de un `&lt;` recién puesto se volvería a escapar y el
  // archivo entregado diría `&amp;lt;`. Y el atributo necesita las comillas aunque hoy ningún texto
  // del usuario llegue a uno, porque el día que llegue el escapado ya tiene que estar puesto.
  assert.equal(escapeXmlText("a & <b> c"), "a &amp; &lt;b&gt; c");
  assert.equal(escapeXmlAttribute("dice \"hola\" & 'adiós' <ya>"), "dice &quot;hola&quot; &amp; &apos;adiós&apos; &lt;ya&gt;");
  assert.equal(escapeXmlText("&amp;"), "&amp;amp;", "el ampersand no se escapa dos veces");
});

test("las líneas de un cue salen como <br/> y nunca como saltos reales", () => {
  // Un salto real dentro de un `<p>` no lo pinta ningún reproductor —TTML colapsa el espacio en
  // blanco—, así que el cue saldría en una sola línea sin que nada avisara.
  const xml = serializeTtml([cue(0, 2_000, "Primera línea", "Segunda línea")], { language: "es" });
  assertWellFormedXml(xml);
  const [content] = paragraphContents(xml);
  assert.equal(content, "Primera línea<br/>Segunda línea");
  assert.ok(!(content ?? "").includes("\n"), "no puede haber un salto real dentro del párrafo");
});

test("un salto de línea metido dentro de una sola línea también se convierte en <br/>", () => {
  // Pasa cuando el texto viene de una edición a mano en el estudio: `lines` tiene un elemento y
  // dentro lleva un CRLF. Sin partirlo, las dos líneas se pintaban pegadas.
  const xml = serializeTtml([cue(0, 2_000, "Arriba\r\nAbajo\nDel todo")], { language: "es" });
  assertWellFormedXml(xml);
  assert.deepEqual(paragraphContents(xml), ["Arriba<br/>Abajo<br/>Del todo"]);
});

test("un cue en CJK pasa entero y sin escapar", () => {
  // La escritura del este de Asia no lleva nada que XML tenga que escapar, así que lo que hay que
  // comprobar es que no se rompe por el camino: un escapado que trabajara sobre unidades UTF-16 en
  // vez de sobre puntos de código partiría los caracteres y entregaría basura.
  const texto = "字幕は正しく出力される。这是中文字幕。";
  const xml = serializeTtml([cue(0, 2_000, texto)], { language: "ja" });
  assertWellFormedXml(xml);
  assert.deepEqual(paragraphContents(xml), [texto]);
});

test("los tiempos de más de una hora salen completos en las dos formas", () => {
  // Un formateador que use el resto de la hora sin acumularla pierde las horas enteras, y el error
  // sólo aparece en material largo, que es justo el que se entrega en TTML.
  const largo = [cue(3_723_456, 3_725_000, "Pasada la hora")];
  assert.equal(formatTtmlClockTime(3_723_456), "01:02:03.456");
  const reloj = serializeTtml(largo, { language: "es" });
  assert.ok(reloj.includes(`begin="01:02:03.456"`), reloj);
  const fotogramas = serializeTtml(largo, { language: "es", frameRate: { fps: 25 } });
  assert.ok(fotogramas.includes(`begin="01:02:03:11"`), fotogramas);
});

test("sin cadencia se escriben milisegundos y con cadencia, fotogramas", () => {
  // Es la decisión central del módulo. Si alguien la invierte o la deja fija en una de las dos, esta
  // prueba lo dice: el archivo seguiría siendo XML válido y sólo estarían mal los tiempos.
  const sin = serializeTtml(HELLO, { language: "es" });
  assert.ok(rootTag(sin).includes(`ttp:timeBase="media"`), rootTag(sin));
  assert.ok(sin.includes(`begin="00:00:01.000" end="00:00:03.000"`), sin);
  assert.ok(!sin.includes("ttp:frameRate"), "sin cadencia no se declara ninguna");

  const con = serializeTtml(HELLO, { language: "es", frameRate: { fps: 25 } });
  assert.ok(con.includes(`begin="00:00:01:00" end="00:00:03:00"`), con);
});

test("la forma de fotogramas redondea al más próximo, y se puede forzar la de reloj", () => {
  /**
   * El precio declarado de convertir a código de tiempo: 1234 ms a 25 fps son 1240, y 2999 son 3000.
   * Se prueba para que nadie lo tome por un fallo al comparar el TTML con el SRT del mismo trabajo.
   *
   * **Esta prueba fijaba el truncamiento y ahora fija el redondeo**, y el cambio no es un capricho:
   * este módulo y el de EBU-STL convertían de formas distintas, así que el mismo trabajo exportado a
   * los dos colocaba el mismo cue en fotogramas distintos. Lo cazó la lente de consistencia del 23 de
   * agosto de 2026. Los dos comparten ahora `deliveryFramesFromMs`, que redondea porque así el error
   * de cada tiempo queda acotado a medio fotograma en vez de a uno entero — y **no** porque conserve
   * mejor la separación entre cues, que es lo que parecía y resultó ser falso: ninguna de las dos
   * formas domina a la otra en eso. El razonamiento entero está en `deliveryFramesFromMs`.
   */
  const raro = [cue(1_234, 2_999, "Entre fotogramas")];
  const fotogramas = serializeTtml(raro, { language: "es", frameRate: { fps: 25 } });
  assert.ok(fotogramas.includes(`begin="00:00:01:06" end="00:00:03:00"`), fotogramas);
  // Y forzando reloj con la cadencia conocida no se declara la cadencia: el documento no anuncia una
  // unidad que no usa.
  const reloj = serializeTtml(raro, { language: "es", frameRate: { fps: 25 }, timeExpression: "clock-time" });
  assert.ok(reloj.includes(`begin="00:00:01.234"`), reloj);
  assert.ok(!reloj.includes("ttp:frameRate"), "en forma de reloj no se declara la cadencia");
  assert.ok(rootTag(reloj).includes(`ttp:timeBase="media"`), rootTag(reloj));
});

test("pedir fotogramas sin cadencia se rechaza en vez de inventarse 25", () => {
  // La regla de `resolveMinGap` aplicada aquí: no saber la cadencia se dice, no se rellena. Con un
  // valor por defecto, la entrega se desplazaría y el archivo declararía una cadencia falsa.
  assert.throws(() => serializeTtml(HELLO, { language: "es", timeExpression: "frames" }), RangeError);
  assert.throws(() => serializeTtml(HELLO, { language: "es", timeExpression: "frames", frameRate: null }), RangeError);
});

test("el iTT declara base smpte, cadencia, multiplicador y modo no drop", () => {
  // Sin estos cuatro parámetros, Apple no acepta el archivo y un `HH:MM:SS:FF` sin cadencia
  // declarada no se puede interpretar: cada reproductor elegiría una.
  const xml = serializeItt(HELLO, { language: "es", frameRate: { fps: 25 } });
  assertWellFormedXml(xml);
  const raiz = rootTag(xml);
  assert.ok(raiz.includes(`ttp:timeBase="smpte"`), raiz);
  assert.ok(raiz.includes(`ttp:frameRate="25"`), raiz);
  assert.ok(raiz.includes(`ttp:frameRateMultiplier="1 1"`), raiz);
  assert.ok(raiz.includes(`ttp:dropMode="nonDrop"`), raiz);
  assert.ok(raiz.includes(`xml:lang="es"`), raiz);
});

test("el iTT y el TTML en forma de fotogramas producen exactamente el mismo archivo", () => {
  // Documenta la decisión de que haya un solo serializador: si algún día divergen, es porque alguien
  // añadió algo a un perfil y no al otro, y eso tiene que verse aquí y no en la entrega del cliente.
  const opciones = { language: "es", frameRate: { fps: 24 } } as const;
  assert.equal(serializeItt(HELLO, opciones), serializeTtml(HELLO, { ...opciones, timeExpression: "frames" }));
});

test("un iTT sin idioma se rechaza aunque el tipo lo dé por puesto", () => {
  // El tipo exige `language: string` y una cadena vacía lo cumple. iTT no admite `xml:lang` vacío, y
  // al otro lado del puente IPC esto llega como `unknown` y el tipo no protege nada.
  assert.throws(() => serializeItt(HELLO, { language: "  ", frameRate: { fps: 25 } }), RangeError);
});

test("la cadencia de la familia 1001 se declara con su multiplicador", () => {
  // Declarar 24 sobre material a 23,976 desplaza la entrega 3,6 segundos por hora: el cliente la
  // devuelve. El multiplicador se calcula a partir de la fracción, y se deriva del decimal sólo para
  // esta familia, que es la única cadencia fraccionaria del vídeo profesional.
  const exacta = serializeItt(HELLO, { language: "es", frameRate: { fps: 24_000 / 1_001, numerator: 24_000, denominator: 1_001 } });
  assert.ok(rootTag(exacta).includes(`ttp:frameRate="24" ttp:frameRateMultiplier="1000 1001"`), rootTag(exacta));
  const decimal = serializeItt(HELLO, { language: "es", frameRate: { fps: 23.976 } });
  assert.ok(rootTag(decimal).includes(`ttp:frameRate="24" ttp:frameRateMultiplier="1000 1001"`), rootTag(decimal));
  const ntsc = serializeItt(HELLO, { language: "es", frameRate: { fps: 30_000 / 1_001, numerator: 30_000, denominator: 1_001 } });
  assert.ok(rootTag(ntsc).includes(`ttp:frameRate="30" ttp:frameRateMultiplier="1000 1001"`), rootTag(ntsc));
});

test("el multiplicador se reduce y una cadencia entera declara 1 1", () => {
  // Se calcula, no se elige de una tabla: una fracción sin reducir —50/2 para 25 fps— tiene que
  // salir igualmente como `1 1`, y una cadencia que nadie previó tiene que salir bien sin tocar nada.
  assert.deepEqual(resolveTtmlFrameRate({ fps: 25, numerator: 50, denominator: 2 }).multiplier, [1, 1]);
  assert.deepEqual(resolveTtmlFrameRate({ fps: 30 }).multiplier, [1, 1]);
  assert.equal(resolveTtmlFrameRate({ fps: 23.976 }).nominal, 24);
});

test("una fracción que no concuerda con su decimal se rechaza", () => {
  // Colgarle 24000/1001 a un decimal de 24 son dos verdades sobre el mismo material, y se
  // diferencian justo en el 0,1 % que desplaza la entrega. Un decimal redondeado a dos cifras sí vale.
  assert.throws(() => resolveTtmlFrameRate({ fps: 24, numerator: 24_000, denominator: 1_001 }), RangeError);
  assert.equal(resolveTtmlFrameRate({ fps: 23.98, numerator: 24_000, denominator: 1_001 }).nominal, 24);
});

test("una cadencia decimal desconocida se rechaza en vez de adivinarla", () => {
  // 23,5 no es entera ni de la familia 1001: no hay forma honesta de declararla, y adivinar la
  // fracción sería inventar el material.
  assert.throws(() => resolveTtmlFrameRate({ fps: 23.5 }), RangeError);
  assert.throws(() => resolveTtmlFrameRate(null), RangeError);
  assert.throws(() => resolveTtmlFrameRate({ fps: Number.NaN }), RangeError);
});

test("una cadencia que no cabe en dos dígitos de fotograma se rechaza", () => {
  // Por encima de 100 fps el campo `FF` se ensancharía a tres dígitos: es correcto para el informe de
  // QC y no lo parsea ningún consumidor de TTML, así que el archivo entregado no abriría.
  assert.throws(() => serializeItt(HELLO, { language: "es", frameRate: { fps: 120 } }), RangeError);
  assert.equal(resolveTtmlFrameRate({ fps: 100 }).nominal, 100);
});

test("sin idioma se declara xml:lang vacío y un idioma con forma rara se rechaza", () => {
  // Inventar `en` es peor que admitir que no se sabe, y es lo que un reproductor mira para elegir la
  // pista. Un valor con forma rara se rechaza en vez de corregirse: corregido diría otra cosa que el
  // trabajo, y además es lo único del documento que podría llevar texto ajeno a un atributo.
  const xml = serializeTtml(HELLO);
  assert.ok(rootTag(xml).includes(`xml:lang=""`), rootTag(xml));
  assertWellFormedXml(xml);
  assert.throws(() => serializeTtml(HELLO, { language: "es_EC" }), RangeError);
  assert.throws(() => serializeTtml(HELLO, { language: "es\" onload=\"x" }), RangeError);
});

test("los identificadores de párrafo son únicos aunque los cues repitan su número", () => {
  // `xml:id` tiene que ser único en el documento y el `id` de un cue no lo garantiza: el estudio deja
  // editarlos a mano. Con ids repetidos, una herramienta estricta rechaza el archivo entero.
  const repetidos: SubtitleCue[] = [
    { id: 7, startMs: 0, endMs: 1_000, lines: ["Uno"], text: "Uno", words: [] },
    { id: 7, startMs: 2_000, endMs: 3_000, lines: ["Dos"], text: "Dos", words: [] }
  ];
  const xml = serializeTtml(repetidos, { language: "es" });
  assertWellFormedXml(xml);
  const identificadores = paragraphTags(xml).map((tag) => /xml:id="([^"]*)"/u.exec(tag)?.[1] ?? "");
  assert.deepEqual(identificadores, ["p1", "p2"]);
});

test("los caracteres de control y los sustitutos sueltos se neutralizan sin perder longitud", () => {
  // Un NUL o media pareja de sustitutos —un emoji cortado— no rompen ese cue: rompen la entrega
  // entera, porque el parser aborta el archivo. Se sustituyen y no se borran, para que la longitud
  // de la línea siga siendo la que ya midió el informe de QC.
  const sucio = `Antes\u0000Después\uD83D`;
  const xml = serializeTtml([cue(0, 1_000, sucio)], { language: "es" });
  assertWellFormedXml(xml);
  assert.deepEqual(paragraphContents(xml), ["Antes\uFFFDDespués\uFFFD"]);
  assert.equal(escapeXmlText(sucio).length, sucio.length);
});

test("un emoji entero sobrevive: sólo se neutraliza el sustituto suelto", () => {
  // La regla es «sustituto sin pareja», no «cualquier sustituto». Con la comprobación ingenua, todo
  // emoji del subtítulo acababa convertido en dos rombos negros en la entrega.
  const xml = serializeTtml([cue(0, 1_000, "Sale bien 😀 del todo")], { language: "es" });
  assertWellFormedXml(xml);
  assert.deepEqual(paragraphContents(xml), ["Sale bien 😀 del todo"]);
});

test("un tiempo negativo se recorta a cero", () => {
  // La gramática de TTML no admite una expresión de tiempo negativa: no daría un archivo con un
  // tiempo raro, daría uno que no abre. Es el mismo recorte que hace `formatSrtTimestamp`.
  const xml = serializeTtml([cue(-500, 1_000, "Desde antes")], { language: "es" });
  assertWellFormedXml(xml);
  assert.ok(xml.includes(`begin="00:00:00.000"`), xml);
});

test("un documento sin cues sigue siendo un TTML válido", () => {
  // Un trabajo puede quedarse sin cues —audio sin habla— y la exportación no tiene por qué reventar
  // ni escribir un `<div>` sin cerrar.
  const xml = serializeTtml([], { language: "es" });
  const elements = assertWellFormedXml(xml);
  assert.deepEqual(elements, ["tt", "head", "styling", "style", "layout", "region", "body", "div"]);
  assert.deepEqual(paragraphContents(xml), []);
});

test("cada párrafo referencia la región y el estilo declarados", () => {
  // Sin región, el texto cae en la raíz y se pinta arriba, tapando imagen. Se referencian en el
  // propio `<p>` y no por herencia del `<div>` para no depender de cómo la resuelva cada herramienta.
  const xml = serializeTtml(HELLO, { language: "es" });
  for (const tag of paragraphTags(xml)) {
    assert.ok(tag.includes(`region="bottom"`), tag);
    assert.ok(tag.includes(`style="normal"`), tag);
  }
  assert.ok(xml.includes(`<region xml:id="bottom"`), xml);
  assert.ok(xml.includes(`<style xml:id="normal"`), xml);
});

test("las extensiones de archivo de cada entrega son las del formato", () => {
  // Van en el módulo para que quien cablee la exportación no las escriba a mano y acabe entregando
  // un `.ttml` que la plataforma esperaba como `.itt`.
  assert.equal(TTML_FILE_EXTENSION, ".ttml");
  assert.equal(ITT_FILE_EXTENSION, ".itt");
});

test("los no-caracteres de XML se neutralizan, o se pierde la entrega entera", () => {
  /**
   * La produccion `Char` de XML 1.0 excluye `#xFFFE` y `#xFFFF` de cada plano, ademas del bloque
   * `FDD0-FDEF`. Un parser estricto **aborta el documento** al encontrarlos: no se pierde ese cue,
   * se pierde el archivo. Llegan por la misma puerta que un sustituto suelto —texto recortado a
   * mitad de un caracter, un pegado desde un editor que no valida— y el modulo ya neutralizaba los
   * sustitutos y los controles, pero no estos. Lo encontro la lente de robustez.
   */
  const xml = serializeTtml([{ startMs: 0, endMs: 1_000, lines: ["hola\uFFFEadios\uFFFF y \uFDD0"] }]);
  assert.ok(!/[\uFFFE\uFFFF]/u.test(xml), "U+FFFE o U+FFFF salieron crudos al archivo");
  assert.ok(!/[\uFDD0-\uFDEF]/u.test(xml), "el bloque FDD0-FDEF salio crudo al archivo");
  // Se sustituyen y no se borran, igual que los sustitutos sueltos: quitar caracteres cambiaria la
  // longitud de una linea que el informe de QC ya midio.
  assert.ok(xml.includes("\uFFFD"), "tienen que sustituirse por U+FFFD, no desaparecer");
  assert.ok(xml.includes("hola") && xml.includes("adios"), "el texto legible se conserva");
});
