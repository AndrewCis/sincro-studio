"use strict";

/* ------------------------------------------------------------------------------------------------
 * Rótulos Text+: colocar cada cue como un título de Fusion en su fotograma exacto.
 *
 * **Por qué existe esta vía.** La pista de subtítulos de Resolve no acepta un fotograma de destino:
 * el cue cae donde el archivo diga y no hay forma de moverlo (D-045, D-049). Por eso el camino de
 * subtítulos acaba clonando la timeline del usuario, y por eso él pidió esto: *«que no importe nada
 * en el timeline de respaldo»*, *«sin duplicar»*. Un rótulo es un clip de vídeo normal, y para un
 * clip de vídeo `recordFrame` **sí** manda. Ésa es toda la diferencia.
 *
 * **Lo que está MEDIDO en este puente, y lo que no.** Distinguirlo es la única defensa que queda,
 * porque en este mismo puente ya salieron tres conclusiones falsas de mirar en vez de preguntar:
 *
 * - MEDIDO (D-067): la composición de Fusion llega entera al Workflow Integration. `AddTool`,
 *   `FindTool`, `FindToolByID`, `GetToolList`, `Execute`, `Lock`/`Unlock`, `StartUndo`/`EndUndo`,
 *   `UpdateViews`. Y `FindToolByID("TextPlus")` devuelve la herramienta.
 * - MEDIDO (D-068): el texto se escribe **asignando la propiedad** —`herramienta.StyledText = texto`—
 *   y se queda escrito, comprobado releyendo. `SetInput` no existe aquí; preguntar por él era
 *   preguntar mal, porque en Fusion una entrada es una propiedad y no una llamada.
 * - MEDIDO (D-056), **y acotado a lo que de verdad se midió**: un `clipInfo` de **subtítulo** con
 *   `startFrame`/`endFrame` mata a Resolve con SIGABRT siete milisegundos después. Extender esa
 *   prohibición a los clips de vídeo fue una extrapolación mía, no una medición: AutoSubs manda
 *   rango en cada rótulo y lleva años en producción (D-072). Aquí se manda, porque sin él cada
 *   rótulo dura lo que dure la plantilla y se pisan unos a otros.
 * - **NO MEDIDO, y es el corazón de este archivo:** que `AppendToTimeline` con ese `clipInfo`
 *   coloque el rótulo en el fotograma pedido **desde este puente**. Todo lo que se sabe viene de
 *   leer AutoSubs, que corre como script de Resolve, que no es este entorno. Es exactamente la
 *   clase de suposición que ya falló tres veces.
 *
 * **Así que la medición va dentro y no en una pasada aparte: el PRIMER rótulo es la sonda.** Se
 * coloca uno, se relee dónde cayó y se comprueba que ninguna otra pista creció. Si no cayó donde se
 * pidió, se retira y se para —con el número exacto en el mensaje— antes de haber tocado nada más.
 * El segundo rótulo es la segunda sonda: comprueba que el primero no se movió al llegar el
 * siguiente, que es la diferencia entre colocar y ripplear. Sólo después van los demás.
 *
 * **Y una regla de diseño que no se negocia:** los rótulos van SIEMPRE a una pista de vídeo nueva,
 * creada por nosotros y con nuestro nombre. Nunca a una pista del usuario. Eso es lo que hace cierta
 * la promesa de «no se mueve nada tuyo»: aunque `AppendToTimeline` resultara sobrescribir, sólo
 * podría sobrescribir rótulos nuestros. Y es lo que hace posible retirarlos sin adivinar cuáles son.
 * ---------------------------------------------------------------------------------------------- */

const { readFileSync, writeFileSync } = require("fs");
const { tmpdir } = require("os");
const { join: joinPath } = require("path");
const { describeValue, msToFrames } = require("./nle-core.cjs");

/**
 * Los cues de un SRT, con sus milisegundos y su texto.
 *
 * El motor de subtítulos no los necesitaba —le pasa el archivo entero a Resolve y Resolve lo
 * despieza— pero un rótulo es un clip por cue, así que aquí hay que leerlos. Se lee el SRT
 * **relativo**, el que empieza en cero, y el fotograma de cada uno se cuenta desde el punto donde
 * empieza el tramo: los tiempos absolutos ya costaron una vuelta entera (D-045).
 *
 * Deliberadamente tolerante: un cue sin texto o con un tiempo ilegible se salta en vez de tumbar la
 * pasada, porque un rótulo de menos es mejor que ninguno.
 */
function leerCuesDeSrt(ruta) {
  let crudo;
  try {
    crudo = readFileSync(ruta, "utf8");
  } catch (error) {
    log?.error("ROTULOS · no se pudo leer el SRT para los rótulos", { ruta, motivo: errorText(error) });
    return [];
  }
  const cues = [];
  // Un bloque por cue, separados por línea en blanco. `﻿` es la marca de orden de bytes.
  for (const bloque of crudo.replace(/﻿/gu, "").split(/\r?\n\r?\n/u)) {
    const lineas = bloque.split(/\r?\n/u).filter((linea) => linea.trim() !== "");
    if (lineas.length < 2) continue;
    const tiempos = lineas.find((linea) => linea.includes("-->"));
    if (!tiempos) continue;
    const [desde, hasta] = tiempos.split("-->").map((parte) => msDeTimecode(parte));
    if (desde === null) continue;
    const texto = lineas.slice(lineas.indexOf(tiempos) + 1).join("\n").trim();
    if (texto === "") continue;
    cues.push({ startMs: desde, endMs: hasta ?? desde, text: texto });
  }
  return cues;
}

/** `00:01:02,500` en milisegundos. Acepta la coma del SRT y el punto que algunas herramientas dejan. */
function msDeTimecode(texto) {
  const partes = /(\d{1,2}):(\d{2}):(\d{2})[,.](\d{1,3})/u.exec(String(texto));
  if (!partes) return null;
  return Number(partes[1]) * 3_600_000
    + Number(partes[2]) * 60_000
    + Number(partes[3]) * 1_000
    + Number(partes[4].padEnd(3, "0"));
}

/** Lo pone `createTitlePlacer`. Sin registro no hay diagnóstico, así que no hay valor por defecto. */
let log = null;

/** La pista donde caen los rótulos. El nombre ES la prueba de autoría para poder retirarlos. */
const NOMBRE_DE_LA_PISTA = "Sincro · Rótulos";

/**
 * Cuántos rótulos por llamada a `AppendToTimeline`.
 *
 * Ni uno —serían quinientas llamadas y quinientas verificaciones— ni todos —un fallo a la mitad
 * dejaría una tanda entera sin saber cuánto entró—. Veinticinco deja el peor caso en veinticinco
 * rótulos que retirar, y el progreso avanza lo bastante seguido para que no parezca colgado.
 */
const LOTE_DE_ROTULOS = 25;

/**
 * Cuánto se le perdona al fotograma de destino.
 *
 * Cero sería mentira: la cadencia de la timeline es 23,976 y los milisegundos del cue no caen en
 * fotogramas enteros. Un fotograma de margen es medio milisegundo de sonido; dos ya se ven.
 */
const TOLERANCIA_DE_FOTOGRAMAS = 1;

/**
 * Los nombres con los que Resolve marca un título de Fusion, en los idiomas en los que se instala.
 *
 * Copiados de AutoSubs, que los tiene porque el tipo del clip viene **traducido** según el idioma de
 * la interfaz. Buscar sólo «Fusion Title» funcionaría en inglés y fallaría en el Resolve en español
 * del usuario, que es justo donde tiene que funcionar.
 */
const TIPOS_DE_TITULO = [
  // `Generator` va el primero porque es lo que devuelven las versiones antiguas y muchas plantillas
  // reales; AutoSubs lo tiene en su lista por eso mismo. Sin él se descarta una plantilla válida.
  "Generator", "Título – Fusion", "Титры на стр. Fusion", "Tiêu đề Fusion", "Fusion Titles",
  "Fusion Title", "Título Fusion", "Titre Fusion", "Fusion-Titel", "Titolo Fusion",
  "Título de Fusion", "Fusion タイトル", "Fusion 标题", "Fusion 標題", "퓨전 타이틀",
  "Заголовок Fusion", "Fusion Başlık", "Tytuł Fusion",
  /**
   * Y las **composiciones** de Fusion, que es lo que de verdad sirve de plantilla.
   *
   * Medido el 20 de agosto de 2026 en la máquina del usuario: un Text+ arrastrado desde el panel de
   * efectos a una pista **no tiene `MediaPoolItem`** —el método contesta, y contesta vacío—, así que
   * no se puede repetir con `AppendToTimeline`. Lo que sí es un clip del Media Pool es una
   * composición de Fusion creada ahí dentro. D-057 tenía razón; la duda que le puse encima, no.
   */
  "Fusion Composition", "Composición Fusion", "Composición de Fusion", "Composition Fusion",
  "Fusion-Komposition", "Composizione Fusion", "Composição Fusion", "Fusion コンポジション",
  "Fusion 合成", "퓨전 컴포지션", "Композиция Fusion", "Fusion Kompozisyon", "Kompozycja Fusion"
];

/** Cómo se llama la plantilla que este plugin busca o deja preparada en el Media Pool. */
const NOMBRE_DE_LA_PLANTILLA = "Sincro · Rótulo";

/**
 * ¿Este clip del Media Pool se llama como nuestra plantilla?
 *
 * **Se compara con la manga ancha, y a propósito.** El nombre de fábrica lleva punto medio y tilde
 * —«Sincro · Rótulo»— y pedirle al usuario que lo teclee igual es pedirle que acierte un carácter
 * que no está en el teclado. Un fallo de tecleo ahí sale como «no encontré plantilla», que es
 * exactamente el mensaje que ya le hizo perder dos pasadas.
 *
 * Así que basta con que empiece por «sincro», sin tildes y sin importar mayúsculas: «Sincro Rotulo»,
 * «sincro rótulo», «SINCRO» valen todos. El riesgo de confundirse con otro clip suyo es mínimo, y si
 * pasara, sería un clip que él mismo llamó Sincro.
 */
function pareceNuestra(nombre) {
  return String(nombre)
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .trim()
    .toLowerCase()
    .startsWith("sincro");
}

/* ------------------------------------------------------------------------------------------------
 * Hablar con Resolve sin que una versión distinta tumbe el plugin.
 * ---------------------------------------------------------------------------------------------- */

function errorText(error) {
  return String(error?.message ?? error ?? "error sin mensaje");
}

/**
 * Llamar comprobando antes que el método existe. Es lo correcto en producción: una versión vieja de
 * Resolve que no traiga el método da un fallo explicable en vez de una excepción a media faena.
 */
async function llamarResolve(objeto, metodo, ...argumentos) {
  if (!objeto || typeof objeto[metodo] !== "function") {
    return { ok: false, valor: undefined, error: new Error(`${metodo} no existe en esta versión de Resolve`) };
  }
  try {
    return { ok: true, valor: await objeto[metodo](...argumentos), error: null };
  } catch (error) {
    return { ok: false, valor: undefined, error };
  }
}

/**
 * Llamar sin mirar antes. **Para lo que el puente no deja ver pero sí responde.**
 *
 * Existe por una lección cara: `SetInput` parecía no existir sobre la herramienta Text+ —enumerada
 * sólo enseña `UpdateWordAnimation`— y de ahí salió tres veces la conclusión de que la vía estaba
 * muerta. Lo que pasaba es que en Fusion la entrada es una **propiedad**. Donde haga falta medir, se
 * llama y se recoge lo que salga; comprobar antes es no haber preguntado.
 */
async function llamarSinMirar(objeto, metodo, ...argumentos) {
  try {
    return { ok: true, valor: await objeto[metodo](...argumentos), error: null };
  } catch (error) {
    return { ok: false, valor: undefined, error };
  }
}

/** Un número que sirve, o `null`. Evita que un `NaN` viaje disfrazado de fotograma. */
function numeroDe(valor) {
  const numero = Number(valor);
  return Number.isFinite(numero) ? numero : null;
}

/* ------------------------------------------------------------------------------------------------
 * Mirar la timeline sin tocarla.
 * ---------------------------------------------------------------------------------------------- */

/**
 * Cuántos clips y en qué fotogramas está cada pista de vídeo. **La foto que prueba que no se movió
 * nada del usuario.**
 *
 * Se toma antes de colocar y después de cada lote. Comparar dos fotos es la única verificación que
 * vale: el valor que devuelve `AppendToTimeline` ya mintió una vez —devolvió un elemento mientras la
 * pista subía dieciséis— y desde entonces no se le cree a ninguna llamada sin releer.
 */
async function fotoDeLasPistas(timeline) {
  const cuantas = numeroDe((await llamarResolve(timeline, "GetTrackCount", "video")).valor) ?? 0;
  const pistas = [];
  for (let indice = 1; indice <= cuantas; indice += 1) {
    const lectura = await llamarResolve(timeline, "GetItemListInTrack", "video", indice);
    const items = Array.isArray(lectura.valor) ? lectura.valor : [];
    const bordes = [];
    for (const item of items) {
      bordes.push({
        inicio: numeroDe((await llamarResolve(item, "GetStart")).valor),
        fin: numeroDe((await llamarResolve(item, "GetEnd")).valor)
      });
    }
    pistas.push({ indice, cuantos: items.length, bordes });
  }
  return { cuantas, pistas };
}

/**
 * Qué pistas cambiaron entre dos fotos, y cuáles de esos cambios son nuestros.
 *
 * Una pista que crece y no es la nuestra es motivo de parada inmediata: significa que
 * `AppendToTimeline` no respetó el `trackIndex`, y de ahí a estropearle el montaje hay un paso.
 */
function queCambio(antes, despues, pistaNuestra) {
  const ajenas = [];
  let crecimientoNuestro = 0;
  for (const pista of despues.pistas) {
    const previa = antes.pistas.find((otra) => otra.indice === pista.indice);
    const crecimiento = pista.cuantos - (previa?.cuantos ?? 0);
    if (pista.indice === pistaNuestra) {
      crecimientoNuestro = crecimiento;
      continue;
    }
    // Que una pista ajena crezca es grave; que sus clips se muevan, también.
    const movidos = (previa?.bordes ?? []).some((borde, i) => {
      const ahora = pista.bordes[i];
      return !ahora || ahora.inicio !== borde.inicio || ahora.fin !== borde.fin;
    });
    if (crecimiento !== 0 || movidos) {
      ajenas.push(`pista ${pista.indice}: ${crecimiento >= 0 ? "+" : ""}${crecimiento} clip(s)${movidos ? " y algo se movió" : ""}`);
    }
  }
  return { crecimientoNuestro, ajenas };
}

/* ------------------------------------------------------------------------------------------------
 * La plantilla: de dónde sale un Text+ que se pueda repetir.
 * ---------------------------------------------------------------------------------------------- */

/**
 * Busca en el Media Pool un clip que sirva de plantilla de rótulo.
 *
 * Dos criterios, en orden: el nombre que este plugin usa, y el **tipo** traducido de «título de
 * Fusion». Sólo lectura: recorrer carpetas no cambia nada.
 */
async function buscarPlantillaEnMediaPool(mediaPool) {
  const raiz = (await llamarResolve(mediaPool, "GetRootFolder")).valor;
  if (!raiz) return null;
  const porVisitar = [raiz];
  let porNombre = null;
  let porTipo = null;
  // Qué tipos de clip tiene de verdad. Sin esto, «no encontré plantilla» no se puede diagnosticar.
  const tiposVistos = new Set();
  // Tope de carpetas: un Media Pool real puede ser enorme y esto corre en cada pasada.
  for (let vueltas = 0; porVisitar.length > 0 && vueltas < 200; vueltas += 1) {
    const carpeta = porVisitar.shift();
    const clips = (await llamarResolve(carpeta, "GetClipList")).valor;
    for (const clip of Array.isArray(clips) ? clips : []) {
      const propiedades = (await llamarResolve(clip, "GetClipProperty")).valor;
      const nombre = String(propiedades?.["Clip Name"] ?? "");
      const tipo = String(propiedades?.Type ?? "");
      if (tipo !== "") tiposVistos.add(tipo);
      if (pareceNuestra(nombre)) porNombre = porNombre ?? clip;
      if (TIPOS_DE_TITULO.includes(tipo)) porTipo = porTipo ?? clip;
    }
    const hijas = (await llamarResolve(carpeta, "GetSubFolderList")).valor;
    for (const hija of Array.isArray(hijas) ? hijas : []) porVisitar.push(hija);
  }
  log.info("ROTULOS · qué hay en el Media Pool que pueda servir de plantilla", {
    porNombre: Boolean(porNombre),
    porTipo: Boolean(porTipo),
    tiposVistos: [...tiposVistos].slice(0, 12).join(", ") || "(ninguno)",
    loQueSeBusca: "un clip que sea composición o título de Fusion: es lo único que tiene MediaPoolItem"
  });
  return porNombre ?? porTipo;
}

/**
 * El Text+ que el usuario ya tenga puesto en una pista de vídeo, si es que su clip sabe de dónde
 * vino. **Es el camino que no le pide preparar nada.**
 *
 * D-057 concluyó que un rótulo insertado no tiene `MediaPoolItem`, pero esa conclusión es de las que
 * salieron de mirar y no de llamar, así que aquí se pregunta de verdad. Si contesta, tenemos
 * plantilla sin que el usuario haga nada; si no contesta, se le dice qué le falta.
 */
/**
 * Cuántos Text+ hay ya puestos en las pistas de vídeo, tengan o no origen en el Media Pool.
 *
 * Se cuenta para no pedirle al usuario lo que ya ha hecho. El 20 de agosto de 2026 el panel le dijo
 * «arrastra un Text+ a una pista de vídeo» **teniendo él uno puesto en la pista 3**, porque el motivo
 * del fallo era otro —ese rótulo no tiene `MediaPoolItem`— y el mensaje no los distinguía. Pedirle
 * dos veces lo que ya hizo es peor que no decirle nada: le hace dudar de que lo hiciera bien.
 */
async function cuantosRotulosHayPuestos(timeline) {
  const cuantas = numeroDe((await llamarResolve(timeline, "GetTrackCount", "video")).valor) ?? 0;
  let cuantos = 0;
  for (let indice = 1; indice <= cuantas; indice += 1) {
    const lectura = await llamarResolve(timeline, "GetItemListInTrack", "video", indice);
    for (const item of Array.isArray(lectura.valor) ? lectura.valor : []) {
      const comp = await llamarSinMirar(item, "GetFusionCompByIndex", 1);
      if (comp.ok && comp.valor) cuantos += 1;
    }
  }
  return cuantos;
}

async function plantillaDeUnRotuloYaPuesto(timeline) {
  const cuantas = numeroDe((await llamarResolve(timeline, "GetTrackCount", "video")).valor) ?? 0;
  for (let indice = 1; indice <= cuantas; indice += 1) {
    const lectura = await llamarResolve(timeline, "GetItemListInTrack", "video", indice);
    for (const item of Array.isArray(lectura.valor) ? lectura.valor : []) {
      const comps = await llamarSinMirar(item, "GetFusionCompByIndex", 1);
      if (!comps.ok || !comps.valor) continue;
      const enElMediaPool = await llamarSinMirar(item, "GetMediaPoolItem");
      if (enElMediaPool.ok && enElMediaPool.valor) {
        log.info("ROTULOS · plantilla tomada de un rótulo que ya estaba en la timeline", {
          pista: indice,
          clip: describeValue((await llamarResolve(item, "GetName")).valor),
          porQue: "así el usuario no tiene que preparar nada en el Media Pool"
        });
        return enElMediaPool.valor;
      }
    }
  }
  return null;
}

/** La plantilla, por los dos caminos, y un motivo claro si no hay ninguna. */
async function asegurarPlantilla(mediaPool, timeline) {
  const delMediaPool = await buscarPlantillaEnMediaPool(mediaPool);
  if (delMediaPool) {
    log.info("ROTULOS · plantilla encontrada en el Media Pool", {
      nombre: describeValue((await llamarResolve(delMediaPool, "GetName")).valor)
    });
    return { plantilla: delMediaPool, origen: "media pool" };
  }
  const deLaTimeline = await plantillaDeUnRotuloYaPuesto(timeline);
  if (deLaTimeline) return { plantilla: deLaTimeline, origen: "un rótulo de la timeline" };

  /**
   * Dos fallos distintos con dos mensajes distintos, porque piden cosas opuestas.
   *
   * Si NO hay ningún rótulo, basta con arrastrar uno. Si lo hay —y lo había— arrastrar otro no
   * arregla nada: el problema es que un Text+ puesto a mano no es un clip del Media Pool, y para
   * repetirlo N veces hace falta uno que sí lo sea.
   */
  const yaPuestos = await cuantosRotulosHayPuestos(timeline);
  log.info("ROTULOS · no hay plantilla", {
    rotulosEnLaTimeline: yaPuestos,
    porQue: yaPuestos > 0
      ? "los hay, pero un Text+ arrastrado no tiene MediaPoolItem y no se puede repetir"
      : "no hay ninguno del que copiar"
  });
  return {
    plantilla: null,
    origen: "(ninguna)",
    motivo: yaPuestos > 0
      ? `Tienes ${yaPuestos} Text+ en la timeline, pero Resolve no les da origen en el Media Pool, y sin `
        + "eso no se pueden repetir. Hace falta una plantilla que SÍ sea un clip: en el Media Pool, "
        + "clic derecho > New Fusion Composition, ponle de nombre «Sincro · Rótulo», ábrela y mete "
        + "dentro un Text+. Con eso hecho una vez, ya no hay que volver a tocarlo."
      : "No hay ningún Text+ que repetir. En el Media Pool, clic derecho > New Fusion Composition, "
        + "ponle de nombre «Sincro · Rótulo» y mete dentro un Text+; con eso hecho una vez ya vale "
        + "para siempre."
  };
}

/* ------------------------------------------------------------------------------------------------
 * La pista donde caen: nuestra, nueva y con nuestro nombre.
 * ---------------------------------------------------------------------------------------------- */

/** El índice de nuestra pista, si ya existe. Se busca por nombre y releyendo, nunca por memoria. */
async function buscarNuestraPista(timeline) {
  const cuantas = numeroDe((await llamarResolve(timeline, "GetTrackCount", "video")).valor) ?? 0;
  for (let indice = 1; indice <= cuantas; indice += 1) {
    const nombre = describeValue((await llamarResolve(timeline, "GetTrackName", "video", indice)).valor);
    if (nombre === NOMBRE_DE_LA_PISTA) return indice;
  }
  return null;
}

/**
 * Crea la pista de rótulos y le pone nuestro nombre.
 *
 * El nombre no es cosmético: es lo que permite reconocerla en la pasada siguiente para retirar lo
 * anterior, y lo que permite borrarla sin adivinar. Si no se le puede poner, se sigue —colocar vale
 * más que la etiqueta— pero se anota, porque la retirada pasa a ser menos segura.
 */
async function prepararPistaDeRotulos(timeline) {
  const yaEsta = await buscarNuestraPista(timeline);
  if (yaEsta !== null) return { indice: yaEsta, laCreamos: false, nombrePuesto: true };

  const antes = numeroDe((await llamarResolve(timeline, "GetTrackCount", "video")).valor) ?? 0;
  log.info("ROTULOS · ahora va AddTrack(video) para la pista de rótulos", { pistasAntes: antes });
  const creada = await llamarResolve(timeline, "AddTrack", "video");
  const despues = numeroDe((await llamarResolve(timeline, "GetTrackCount", "video")).valor) ?? 0;
  if (despues <= antes) {
    return { indice: null, laCreamos: false, nombrePuesto: false, motivo: "Resolve no dejó crear la pista de vídeo para los rótulos" };
  }
  const indice = despues;
  const puesto = await llamarResolve(timeline, "SetTrackName", "video", indice, NOMBRE_DE_LA_PISTA);
  const releido = describeValue((await llamarResolve(timeline, "GetTrackName", "video", indice)).valor);
  const nombrePuesto = releido === NOMBRE_DE_LA_PISTA;
  log.info("ROTULOS · pista de rótulos lista", {
    indice,
    devueltoAddTrack: creada.ok ? describeValue(creada.valor) : `lanzó (${errorText(creada.error)})`,
    devueltoSetTrackName: puesto.ok ? describeValue(puesto.valor) : `lanzó (${errorText(puesto.error)})`,
    nombreReleido: releido,
    nombrePuesto,
    consecuencia: nombrePuesto ? "se podrá reconocer y retirar" : "OJO: sin nombre, la retirada depende de recordar el índice"
  });
  return { indice, laCreamos: true, nombrePuesto };
}

/* ------------------------------------------------------------------------------------------------
 * Colocar.
 * ---------------------------------------------------------------------------------------------- */

/**
 * **La forma del `clipInfo` de un rótulo, copiada de AutoSubs.**
 *
 * Y sí, lleva `startFrame`/`endFrame`, que es justo lo que D-056 prohibió. La prohibición sigue en
 * pie **para lo que se midió**: un clipInfo de **subtítulo** con rango mata a Resolve con SIGABRT.
 * Lo que AutoSubs manda —y lleva años en producción con miles de usuarios— es un clip de **vídeo**
 * con `mediaType: 1` y una plantilla del Media Pool detrás. No es el mismo caso, y generalizar de
 * uno a otro fue una extrapolación mía, no una medición.
 *
 * Importa porque sin `endFrame` cada rótulo dura lo que dure la plantilla —cinco segundos— y se
 * pisan unos a otros. El rango ES la duración de cada subtítulo.
 *
 * `startFrame`/`endFrame` son coordenadas **de la fuente**, no de la timeline: por eso el llamante
 * convierte la duración a fotogramas de la plantilla antes de llegar aquí (ver `duracionDelCue`).
 */
function clipInfoDeRotulo(plantilla, trackIndex, recordFrame, endFrame) {
  return { mediaPoolItem: plantilla, mediaType: 1, startFrame: 0, endFrame, recordFrame, trackIndex };
}

/** El fotograma de la timeline donde tiene que empezar un cue. */
function fotogramaDelCue(cue, inicioDeLaTimeline, frameRate) {
  return inicioDeLaTimeline + Math.round(msToFrames(Number(cue.startMs) || 0, frameRate));
}

/**
 * Cuánto dura un rótulo, **en fotogramas de la plantilla**.
 *
 * Dos ideas robadas de AutoSubs, y las dos importan:
 *
 * 1. **Los huecos cortos se cierran.** Si al siguiente subtítulo le faltan menos de `frameRate`
 *    fotogramas —un segundo— el rótulo se estira hasta pegarse a él. Sin esto, entre cue y cue
 *    aparece un parpadeo de rótulo que entra y sale; con esto el texto se sustituye limpio. Los
 *    huecos de más de un segundo se respetan: ahí el rótulo debe desaparecer de verdad.
 * 2. **La conversión a fotogramas de la plantilla.** `endFrame` cuenta sobre la fuente, no sobre
 *    la timeline, así que una plantilla a 24 fps en una timeline a 23,976 descuadraría sin esto.
 */
function duracionDelCue(cues, indice, frameRate, fpsDeLaPlantilla) {
  const cue = cues[indice];
  const desde = msToFrames(Number(cue.startMs) || 0, frameRate);
  const hasta = msToFrames(Number(cue.endMs) || 0, frameRate);
  let dura = Math.max(hasta - desde, 1);
  const siguiente = cues[indice + 1];
  if (siguiente) {
    const huecoHastaElSiguiente = msToFrames(Number(siguiente.startMs) || 0, frameRate) - (desde + dura);
    if (huecoHastaElSiguiente < frameRate) dura += huecoHastaElSiguiente + 1;
  }
  return Math.max(Math.round((dura / frameRate) * fpsDeLaPlantilla), 1);
}

/** La cadencia de la plantilla, que no tiene por qué ser la de la timeline. */
async function fpsDeLaPlantilla(plantilla, porDefecto) {
  const propiedades = (await llamarResolve(plantilla, "GetClipProperty")).valor;
  const fps = Number(propiedades?.FPS);
  return Number.isFinite(fps) && fps > 0 ? fps : porDefecto;
}

/**
 * Coloca un lote y **verifica releyendo**, que es lo único que cuenta.
 *
 * Devuelve los elementos nuevos de nuestra pista, no lo que dijo Resolve: `AppendToTimeline` ya
 * devolvió un solo elemento mientras la pista subía dieciséis, así que su valor de retorno sirve
 * para el registro y para nada más.
 */
async function colocarLote({
  mediaPool, timeline, plantilla, indicePista, cues, todosLosCues, desdeElIndice,
  inicioDeLaTimeline, frameRate, fpsPlantilla, detallado
}) {
  const antes = await fotoDeLasPistas(timeline);
  const lote = cues.map((cue, i) => clipInfoDeRotulo(
    plantilla,
    indicePista,
    fotogramaDelCue(cue, inicioDeLaTimeline, frameRate),
    duracionDelCue(todosLosCues, desdeElIndice + i, frameRate, fpsPlantilla)
  ));
  if (detallado) {
    log.info("ROTULOS · ahora va AppendToTimeline", {
      cuantos: lote.length,
      pista: indicePista,
      primerFotograma: lote[0]?.recordFrame,
      ultimoFotograma: lote[lote.length - 1]?.recordFrame,
      duraciones: lote.map((clipInfo) => clipInfo.endFrame).join(", "),
      ojo: "este clipInfo SÍ lleva rango, como el de AutoSubs. D-056 midió el SIGABRT con un clip "
        + "de SUBTÍTULO; éste es de vídeo con plantilla. Si Resolve muere, muere aquí."
    });
  }

  /**
   * **Desbloquear la pista antes de colocar, y volver a bloquearla después.** Robado de AutoSubs.
   *
   * Su comentario lo dice mejor que ninguna medición nuestra: `AppendToTimeline` devuelve una tabla
   * vacía **en silencio** si la pista de destino está bloqueada. Sin esto, un usuario con la pista
   * bloqueada vería «no se colocó nada» sin ninguna pista de por qué.
   */
  const estabaBloqueada = (await llamarSinMirar(timeline, "GetIsTrackLocked", "video", indicePista)).valor === true;
  if (estabaBloqueada) {
    log.info("ROTULOS · la pista estaba bloqueada; se desbloquea para colocar", { pista: indicePista });
    await llamarSinMirar(timeline, "SetTrackLock", "video", indicePista, false);
  }
  const salida = await llamarResolve(mediaPool, "AppendToTimeline", lote);
  if (estabaBloqueada) await llamarSinMirar(timeline, "SetTrackLock", "video", indicePista, true);

  const despues = await fotoDeLasPistas(timeline);
  const cambio = queCambio(antes, despues, indicePista);

  /**
   * **Los elementos que devuelve `AppendToTimeline`, si vienen todos.**
   *
   * AutoSubs los usa directamente para emparejar cada cue con su rótulo, y es mejor que releer la
   * pista: el orden es el de la lista que se mandó, sin depender de cómo Resolve ordene la pista.
   * Pero sólo se usan si vienen **tantos como se pidieron**: con un clip de subtítulo esta misma
   * llamada devolvió UN elemento mientras la pista subía dieciséis, así que si el número no cuadra
   * se cae a releer, que nunca ha mentido.
   */
  const devueltos = Array.isArray(salida.valor) ? salida.valor : [];
  const lectura = await llamarResolve(timeline, "GetItemListInTrack", "video", indicePista);
  const deLaPista = Array.isArray(lectura.valor) ? lectura.valor : [];
  return {
    ok: cambio.crecimientoNuestro === lote.length && cambio.ajenas.length === 0,
    pedidos: lote.length,
    crecimiento: cambio.crecimientoNuestro,
    ajenas: cambio.ajenas,
    devuelto: salida.ok ? describeValue(salida.valor) : `lanzó (${errorText(salida.error)})`,
    items: deLaPista,
    nuevos: devueltos.length === lote.length ? devueltos : null,
    fotogramasPedidos: lote.map((clipInfo) => clipInfo.recordFrame)
  };
}

/** Dónde cayó de verdad cada elemento de nuestra pista. */
async function dondeCayeron(items) {
  const sitios = [];
  for (const item of items) {
    sitios.push({
      item,
      inicio: numeroDe((await llamarResolve(item, "GetStart")).valor),
      fin: numeroDe((await llamarResolve(item, "GetEnd")).valor)
    });
  }
  sitios.sort((izquierda, derecha) => (izquierda.inicio ?? 0) - (derecha.inicio ?? 0));
  return sitios;
}

/* ------------------------------------------------------------------------------------------------
 * Escribir el texto.
 * ---------------------------------------------------------------------------------------------- */

/**
 * Escribe el texto de UN rótulo, entre `Lock` y `Unlock`.
 *
 * **El `finally` va dentro del bucle, nunca alrededor.** Un `Lock` sin su `Unlock` deja la
 * composición congelada en el proyecto del usuario, y si algo revienta a la mitad de quinientos, un
 * `finally` que envuelva el bucle entero deja bloqueadas las cuatrocientas anteriores.
 *
 * Y el envoltorio no es adorno: sin él, la interfaz de Resolve repinta sobre un estado que ya no es,
 * y el usuario ve su timeline *aparentemente* desplazada con el cabezal desfasado del ratón la misma
 * cantidad (D-069). Nada se había movido; se había quedado vieja la vista.
 */
async function escribirTexto(item, texto) {
  const comp = (await llamarSinMirar(item, "GetFusionCompByIndex", 1)).valor;
  if (!comp) return { ok: false, motivo: "el rótulo no trae composición de Fusion" };

  /**
   * **Dos caminos para escribir, y el segundo no necesita que el puente nos dé la herramienta.**
   *
   * Puesto el 20 de agosto de 2026, después de que dieciséis rótulos se colocaran perfectos y
   * salieran sin texto. El usuario preguntó lo correcto: *«¿qué va a cambiar ahora, si el Text+ ya
   * estaba?»*. Buscar mejor la herramienta sólo diagnostica mejor; si el puente no la entrega, no
   * la va a entregar por pedírsela de cuatro maneras.
   *
   * Así que hay un segundo camino: `comp.Execute`, que mete un guion **dentro** de Fusion. Ahí el
   * Text+ es local y no hay puente de por medio. Es lo que quedaba sin probar de la sonda de ayer.
   *
   * Sin `Lock`/`Unlock` ni `StartUndo`/`EndUndo`: AutoSubs no los usa en su camino de colocación
   * —cero ocurrencias en sus 2333 líneas— y son cinco llamadas por rótulo.
   */
  const encontrada = await buscarHerramientaDeTexto(comp);
  const intentos = [];

  // Camino 1 · la entrada como propiedad. Es lo que midió D-068, con la salvedad de más abajo.
  if (encontrada.herramienta) {
    try {
      encontrada.herramienta.StyledText = texto;
      intentos.push(`propiedad sobre ${encontrada.comoSeEncontro}`);
    } catch (error) {
      intentos.push(`propiedad lanzó (${errorText(error)})`);
    }
    /**
     * Y `SetInput` sobre **esta** herramienta, aunque la sonda de ayer dijera que no existe.
     *
     * Aquella la sacó `FindToolByID`; ésta puede venir de `FindTool("Text1")`, y en este puente ya
     * quedó demostrado dos veces que dos objetos que representan lo mismo no exponen lo mismo. Se
     * llama sin mirar: si no está, la llamada falla y no cuesta nada.
     */
    const porSetInput = await llamarSinMirar(encontrada.herramienta, "SetInput", "StyledText", texto);
    intentos.push(porSetInput.ok
      ? `SetInput devolvió ${describeValue(porSetInput.valor)}`
      : `SetInput lanzó (${errorText(porSetInput.error)})`);
    /**
     * **Se relee sobre un objeto RECIÉN pedido, no sobre el mismo al que se escribió.**
     *
     * Corrección a mi propia medición. Releer sobre el mismo objeto no prueba nada: si el puente
     * devuelve un envoltorio de JavaScript, asignarle una propiedad y volver a leerla **siempre**
     * coincide, haya llegado a Fusion o no. Ésa era la forma del «SE PUEDE ESCRIBIR» de D-068.
     */
    if (await leerDeFusion(comp) === texto) {
      await llamarSinMirar(item, "SetClipColor", "Green");
      return { ok: true, porDonde: "propiedad" };
    }
  } else {
    intentos.push(encontrada.motivo);
  }

  // Camino 2 · dentro de Fusion, donde el puente no estorba.
  const guion = await escribirConGuion(comp, texto);
  intentos.push(guion.nota);
  if (guion.ok) {
    await llamarSinMirar(item, "SetClipColor", "Green");
    return { ok: true, porDonde: "comp.Execute" };
  }

  return { ok: false, motivo: `el texto no llegó a Fusion por ninguna vía · ${intentos.join(" · ")}` };
}

/** Lo que la herramienta de texto tiene escrito, pedida de nuevo a la composición. */
async function leerDeFusion(comp) {
  const otraVez = await buscarHerramientaDeTexto(comp);
  if (!otraVez.herramienta) return undefined;
  const porGet = await llamarSinMirar(otraVez.herramienta, "GetInput", "StyledText");
  if (porGet.ok && porGet.valor !== null && porGet.valor !== undefined) return porGet.valor;
  try {
    return otraVez.herramienta.StyledText;
  } catch {
    return undefined;
  }
}

/**
 * Escribe el texto ejecutando un guion **dentro** de Fusion, y lo comprueba releyendo.
 *
 * `comp.Execute` está en la lista de métodos que la composición expone (D-067) y nunca se ha
 * llamado en este puente, así que la primera vez deja su línea en el registro **antes**: si Resolve
 * muere aquí, se sabrá que murió aquí.
 */
/** Dónde deja el guion la relectura, para poder recogerla desde fuera. */
const CLAVE_DE_RELECTURA = "SincroTextoLeido";

let yaSeAvisoDelGuion = false;
async function escribirConGuion(comp, texto) {
  if (!yaSeAvisoDelGuion) {
    log.info("ROTULOS · ahora va comp.Execute con un guion de Fusion (nunca probado en este puente)");
    yaSeAvisoDelGuion = true;
    /**
     * **¿Funciona el canal por el que comprobamos? Una vez por pasada.**
     *
     * Puesto el 20 de agosto de 2026, y tapa un agujero de mi propio razonamiento. Las tres vías del
     * guion —`Execute`, `RunScript`, `ExecuteFile`— fallan con el MISMO error, y siempre al devolver
     * el resultado. De ahí saqué que el guion no llega a ejecutarse: si se hubiera ejecutado, su
     * `SetData` habría dejado el texto y `GetData` lo habría traído.
     *
     * Pero eso da por bueno que `GetData` funciona, y **eso no lo ha medido nadie**. Si `GetData`
     * tampoco sabe devolver su valor, el guion podría estar corriendo perfectamente y yo estaría
     * leyendo por un canal roto — que es exactamente la clase de suposición que ya me ha costado
     * tres conclusiones falsas en este mismo puente.
     *
     * Escribir y releer una clave nuestra lo decide en dos llamadas y no toca nada del usuario.
     */
    const testigo = "sincro-canal-abierto";
    const puesto = await llamarSinMirar(comp, "SetData", "SincroPrueba", testigo);
    const traido = await llamarSinMirar(comp, "GetData", "SincroPrueba");
    log.info("ROTULOS · ¿sirve SetData/GetData para comprobar nada?", {
      SetData: puesto.ok ? describeValue(puesto.valor) : `lanzó (${errorText(puesto.error)})`,
      GetData: traido.ok ? describeValue(traido.valor) : `lanzó (${errorText(traido.error)})`,
      vaYVuelve: traido.valor === testigo,
      lectura: traido.valor === testigo
        ? "el canal funciona: si el guion no deja el texto ahí, es que el guion NO se ejecuta"
        : "OJO: el canal NO funciona, así que «el guion no se ejecutó» era una conclusión sin base"
    });

    /**
     * **Y qué es `StyledText` de verdad cuando el puente lo entrega.**
     *
     * En Fusion una entrada no es un valor: es un objeto `Input` con su propia vida —fuente,
     * fotogramas clave, expresiones—. Asignarle una cadena encima puede estar reemplazando el objeto
     * en nuestro lado y no tocando nada del suyo, que encajaría con todo lo medido. Si al pedirlo
     * llega un objeto, la vía no es asignar sino hablarle a ese objeto; si llega una cadena o nada,
     * esa puerta tampoco existe.
     */
    const laEntrada = (await buscarHerramientaDeTexto(comp)).herramienta;
    let queEs = "(no hay herramienta)";
    if (laEntrada) {
      try {
        const valor = laEntrada.StyledText;
        queEs = valor === null || valor === undefined
          ? "no devuelve nada"
          : `${typeof valor}${typeof valor === "object" ? ` · expone: ${clavesDeTodo(valor).join(", ").slice(0, 300)}` : ` · ${describeValue(valor).slice(0, 80)}`}`;
      } catch (error) {
        queEs = `lanzó (${errorText(error)})`;
      }
    }
    log.info("ROTULOS · ¿qué es StyledText al pedirlo?", {
      queEs,
      lectura: "si es un objeto Input, la vía es hablarle a él y no asignarle una cadena encima"
    });
  }
  /**
   * **El guion escribe y además deja la relectura donde podamos recogerla.**
   *
   * Si el puente no nos entrega la herramienta, tampoco podemos releer por ella: la comprobación
   * tiene que volver desde dentro de Fusion. `SetData`/`GetData` están en la lista de métodos que la
   * composición expone (D-067), así que el propio guion relee `StyledText` y lo deja ahí guardado.
   * Es la única forma de que «escribió» signifique algo cuando el objeto no llega hasta aquí.
   */
  /**
   * **El guion termina devolviendo una cadena, y eso no es cosmético.**
   *
   * Medido el 20 de agosto de 2026: la primera versión acababa en `comp:SetData(…)`, o sea que el
   * trozo de Lua no devolvía nada, y el puente contestó
   * `Execute: Parse - Unknown object type detected for key:result (type:-1)`. El error no es de
   * ejecutar el guion: es de **traer de vuelta su resultado**, que era `nil` y no se puede marshalar.
   * Devolver una cadena le da algo que sí sabe empaquetar.
   */
  const guion = [
    "local t = comp:FindToolByID('TextPlus')",
    "if t == nil then t = comp:FindTool('Text1') end",
    "if t == nil then t = comp:FindTool('Template') end",
    `if t ~= nil then t.StyledText = ${cadenaDeLua(texto)} end`,
    `comp:SetData('${CLAVE_DE_RELECTURA}', t ~= nil and t.StyledText or '')`,
    "return t ~= nil and 'escrito' or 'sin herramienta'"
  ].join(" ");
  /**
   * **Tres maneras de meterle el guion a Fusion, y dos van por archivo.**
   *
   * `Execute` manda el guion como cadena y devuelve su resultado: ahí es donde falló, empaquetando
   * la vuelta. `RunScript` y `ExecuteFile` toman una **ruta**, así que no hay cadena que marshalar en
   * ninguno de los dos sentidos — y los dos están en la lista de métodos que la composición expone
   * (D-067). Es la diferencia entre pasar un paquete por la ventanilla y decir dónde está.
   *
   * Se prueban en orden y se para en cuanto el texto quede escrito. El archivo es uno solo y se
   * reescribe: quinientos rótulos no dejan quinientos archivos.
   */
  const notas = [];
  const rutaDelGuion = await dejarGuionEnDisco(guion);
  const maneras = [
    { metodo: "Execute", argumento: guion },
    ...(rutaDelGuion ? [
      { metodo: "RunScript", argumento: rutaDelGuion },
      { metodo: "ExecuteFile", argumento: rutaDelGuion }
    ] : [])
  ];

  for (const manera of maneras) {
    const salida = await llamarSinMirar(comp, manera.metodo, manera.argumento);
    const porLaHerramienta = await leerDeFusion(comp);
    const porLosDatos = (await llamarSinMirar(comp, "GetData", CLAVE_DE_RELECTURA)).valor;
    const releido = porLaHerramienta === undefined ? porLosDatos : porLaHerramienta;
    notas.push(salida.ok
      ? `comp.${manera.metodo} devolvió ${describeValue(salida.valor)} y el texto ${releido === texto ? "SÍ" : "no"} quedó`
      : `comp.${manera.metodo} lanzó (${errorText(salida.error)})`);
    if (releido === texto) return { ok: true, nota: notas.join(" · ") };
  }

  if (!rutaDelGuion) notas.push("no se pudo dejar el guion en disco, así que RunScript no se intentó");
  return { ok: false, nota: notas.join(" · ") };
}

/**
 * Deja el guion en un archivo temporal para las vías que toman ruta en vez de cadena.
 *
 * Siempre el mismo archivo, reescrito: una tanda de quinientos rótulos no puede dejar quinientos
 * ficheros por ahí. Si no se puede escribir —disco lleno, permisos— se devuelve `null` y esas dos
 * vías simplemente no se intentan; un fallo al escribir un temporal no puede tumbar la pasada.
 */
async function dejarGuionEnDisco(guion) {
  try {
    const ruta = joinPath(tmpdir(), "sincro-rotulo.lua");
    writeFileSync(ruta, guion, "utf8");
    return ruta;
  } catch (error) {
    log.error("ROTULOS · no se pudo dejar el guion en disco", { motivo: errorText(error) });
    return null;
  }
}

/**
 * Un texto como literal de Lua, **sin escapar nada**.
 *
 * Los corchetes largos de Lua —`[==[ … ]==]`— se tragan comillas, apóstrofos y barras invertidas
 * tal cual, que es justo lo que hace falta cuando el texto viene de una transcripción real. El
 * nivel de iguales se sube hasta que el cierre no aparezca dentro del propio texto, y si empieza
 * por salto de línea se le añade otro: Lua se come el primero que va pegado a la apertura.
 */
function cadenaDeLua(texto) {
  let nivel = 0;
  while (texto.includes(`]${"=".repeat(nivel)}]`)) nivel += 1;
  const iguales = "=".repeat(nivel);
  const cuerpo = texto.startsWith("\n") ? `\n${texto}` : texto;
  return `[${iguales}[${cuerpo}]${iguales}]`;
}

/**
 * La herramienta de texto de una composición, por los cuatro caminos, **y diciendo qué hay dentro
 * cuando no la encuentra.**
 *
 * Corregido el 20 de agosto de 2026. La versión anterior devolvía «dentro de la composición no hay
 * ninguna herramienta de texto», que es una **conclusión**, no una medición: no distinguía una
 * composición vacía de una donde los métodos de búsqueda no contestan, ni decía qué había realmente.
 * Dieciséis rótulos salieron sin texto y el registro no permitía saber por qué sin otra pasada.
 *
 * Ahora, si falla, el motivo lleva el inventario de lo que sí hay dentro —`MediaIn1`, `MediaOut1`,
 * `Text1`…—, que responde la pregunta de una vez: si la composición está vacía se ve, y si la
 * herramienta está pero con otro nombre, también.
 */
async function buscarHerramientaDeTexto(comp) {
  /**
   * Por nombre primero, y con los nombres que la gente tiene de verdad.
   *
   * `Template` es el de una plantilla preparada, como las de AutoSubs. `Text1` es el que Fusion pone
   * solo al arrastrar un Text+, y por tanto el que tiene cualquier plantilla hecha a mano.
   */
  for (const comoSeLlama of ["Template", "Text1", "Text", "Texto"]) {
    const porNombre = (await llamarSinMirar(comp, "FindTool", comoSeLlama)).valor;
    if (porNombre) return { herramienta: porNombre, comoSeEncontro: `FindTool("${comoSeLlama}")` };
  }

  const porTipo = (await llamarSinMirar(comp, "FindToolByID", "TextPlus")).valor;
  if (porTipo) return { herramienta: porTipo, comoSeEncontro: "FindToolByID(\"TextPlus\")" };

  const filtrada = primeraDe((await llamarSinMirar(comp, "GetToolList", false, "TextPlus")).valor);
  if (filtrada) return { herramienta: filtrada, comoSeEncontro: "GetToolList(false, \"TextPlus\")" };

  /**
   * Cuarto camino: **todas** las herramientas, y se elige por lo que son, no por cómo se llaman.
   * Una plantilla hecha a mano puede tener el Text+ con cualquier nombre —`Text1`, `Titulo`, lo que
   * el usuario escribiera— y los tres caminos de arriba dependen de un nombre o de un filtro.
   *
   * Se pide de las dos formas —con argumento y sin él— porque una función de Lua acepta que le
   * falten argumentos y este puente no tiene por qué: si `GetToolList(false)` no marshala bien,
   * `GetToolList()` puede. Adivinar cuál es la buena cuesta una pasada del usuario; probar las dos,
   * nada.
   */
  const todas = [];
  const tabla = (await llamarSinMirar(comp, "GetToolList", false)).valor
    ?? (await llamarSinMirar(comp, "GetToolList")).valor;
  if (tabla && typeof tabla === "object") {
    for (const clave of Object.keys(tabla)) todas.push(tabla[clave]);
  }
  const inventario = [];
  for (const utensilio of todas) {
    const atributos = (await llamarSinMirar(utensilio, "GetAttrs")).valor;
    const identificador = String(atributos?.TOOLS_RegID ?? "");
    const comoSeLlama = String(atributos?.TOOLS_Name ?? "");
    inventario.push(`${comoSeLlama || "(sin nombre)"}${identificador ? ` (${identificador})` : ""}`);
    if (identificador === "TextPlus") {
      return { herramienta: utensilio, comoSeEncontro: `GetToolList sin filtro · ${comoSeLlama}` };
    }
  }

  return {
    herramienta: null,
    motivo: todas.length === 0
      ? "la composición de la plantilla no devolvió ninguna herramienta: o está vacía, o no tiene "
        + "ningún Text+ dentro. Ábrela en la página Fusion y comprueba que hay un Text+ conectado al "
        + "MediaOut."
      : `dentro de la plantilla no hay ningún Text+. Lo que hay: ${inventario.join(", ")}`
  };
}

/** El primer valor de lo que Fusion devuelve como tabla: llega como objeto con claves «1», «2»… */
function primeraDe(tabla) {
  if (!tabla || typeof tabla !== "object") return null;
  for (const clave of Object.keys(tabla)) return tabla[clave];
  return null;
}

/* ------------------------------------------------------------------------------------------------
 * Retirar: lo de antes, y lo de ahora si algo sale mal.
 * ---------------------------------------------------------------------------------------------- */

/**
 * Quita los rótulos de nuestra pista, y la pista si la creamos nosotros y quedó vacía.
 *
 * Las cuatro condiciones para borrar una pista, en este orden y todas releídas: que sea la nuestra
 * por **nombre**, que esté vacía, que la creáramos en esta pasada o lleve nuestro nombre de antes, y
 * que al releer el número de pistas haya bajado. Borrar la pista equivocada aquí no es un fallo
 * cosmético: es borrarle el montaje.
 */
async function retirarLoNuestro(timeline, { motivo }) {
  const indice = await buscarNuestraPista(timeline);
  if (indice === null) return { retirados: 0, pistaRetirada: false, nota: "no había pista de rótulos que retirar" };

  const lectura = await llamarResolve(timeline, "GetItemListInTrack", "video", indice);
  const items = Array.isArray(lectura.valor) ? lectura.valor : [];
  let retirados = 0;
  if (items.length > 0) {
    log.info("ROTULOS · ahora va DeleteClips sobre la pista de rótulos", { motivo, pista: indice, cuantos: items.length });
    const borrado = await llamarResolve(timeline, "DeleteClips", items, false);
    const quedan = await llamarResolve(timeline, "GetItemListInTrack", "video", indice);
    const restantes = Array.isArray(quedan.valor) ? quedan.valor.length : -1;
    retirados = restantes === 0 ? items.length : items.length - Math.max(restantes, 0);
    log.info("ROTULOS · rótulos retirados", {
      devuelto: borrado.ok ? describeValue(borrado.valor) : `lanzó (${errorText(borrado.error)})`,
      restantes,
      seFueronTodos: restantes === 0
    });
    if (restantes !== 0) return { retirados, pistaRetirada: false, nota: "quedaron rótulos sin retirar" };
  }

  // La pista sólo se borra si sigue siendo la nuestra por nombre, y está vacía. Se relee todo.
  const nombreAhora = describeValue((await llamarResolve(timeline, "GetTrackName", "video", indice)).valor);
  const pistasAntes = numeroDe((await llamarResolve(timeline, "GetTrackCount", "video")).valor) ?? 0;
  if (nombreAhora !== NOMBRE_DE_LA_PISTA) {
    return { retirados, pistaRetirada: false, nota: `la pista ${indice} ya no se llama como la nuestra; no se toca` };
  }
  log.info("ROTULOS · ahora va DeleteTrack sobre la pista de rótulos", { pista: indice, nombreAhora, pistasAntes });
  await llamarResolve(timeline, "DeleteTrack", "video", indice);
  const pistasDespues = numeroDe((await llamarResolve(timeline, "GetTrackCount", "video")).valor) ?? 0;
  const pistaRetirada = pistasDespues < pistasAntes;
  log.info("ROTULOS · pista retirada", { pistasAntes, pistasDespues, pistaRetirada });
  return { retirados, pistaRetirada, nota: "" };
}

/* ------------------------------------------------------------------------------------------------
 * La pasada entera.
 * ---------------------------------------------------------------------------------------------- */

/**
 * Coloca todos los cues como rótulos Text+ y les escribe su texto.
 *
 * `avisar(fraccion, texto)` es opcional y sirve para que el panel no parezca colgado: una pasada de
 * quinientos rótulos son miles de llamadas y varios minutos, y el panel no puede recargarse a mitad
 * de un trabajo (D-062), así que el silencio se lee como muerte.
 */
async function colocarRotulos(contexto, peticion) {
  const { timeline, mediaPool } = contexto;
  const { cues = [], frameRate = 24, avisar = null, desdeElFotograma = null } = peticion;
  const avisarDe = (fraccion, texto) => { if (typeof avisar === "function") avisar(fraccion, texto); };

  if (cues.length === 0) {
    return { ok: false, colocados: 0, escritos: 0, motivo: "no hay ningún subtítulo que colocar" };
  }

  /**
   * **Se ordenan una vez, aquí, y ya nadie vuelve a ordenar nada.**
   *
   * La duración de cada rótulo depende de dónde empieza el SIGUIENTE —los huecos cortos se cierran—,
   * así que un cue fuera de orden no sólo se coloca mal: le calcula mal la duración a su vecino. Y
   * el emparejamiento del texto va por el mismo orden, de punta a punta.
   */
  const enOrden = [...cues].sort((izquierda, derecha) => (Number(izquierda.startMs) || 0) - (Number(derecha.startMs) || 0));

  /**
   * Desde dónde se cuentan los cues.
   *
   * Lo manda el llamante, porque el SRT que se coloca es el **relativo** —cues desde cero— y el
   * tramo empieza donde el usuario puso el In, no donde empieza la timeline. Si no lo manda, se cae
   * al primer fotograma de la timeline, que es lo correcto cuando el tramo es la timeline entera.
   */
  const inicioDeLaTimeline = numeroDe(desdeElFotograma)
    ?? numeroDe((await llamarResolve(timeline, "GetStartFrame")).valor)
    ?? 0;

  // 1 · La plantilla. Sin ella no hay nada que repetir y no se toca la timeline.
  const { plantilla, origen, motivo: sinPlantilla } = await asegurarPlantilla(mediaPool, timeline);
  if (!plantilla) return { ok: false, colocados: 0, escritos: 0, motivo: sinPlantilla };

  /**
   * 2 · Lo de la pasada anterior se retira ANTES de colocar, no después.
   *
   * `AppendToTimeline` no falla por duplicado, y ya hay precedente medido de una timeline creciendo
   * en cada repetición (D-059). Si esto fuera al final, un fallo a la mitad dejaría dos tandas.
   */
  const limpiezaPrevia = await retirarLoNuestro(timeline, { motivo: "retirar la tanda anterior antes de colocar la nueva" });

  // 3 · La pista, nuestra y nueva.
  const pista = await prepararPistaDeRotulos(timeline);
  if (pista.indice === null) return { ok: false, colocados: 0, escritos: 0, motivo: pista.motivo };

  /**
   * La cadencia de la PLANTILLA, no la de la timeline.
   *
   * `endFrame` cuenta sobre la fuente. Una plantilla a 24 fps colocada en una timeline a 23,976
   * duraría un pelo de más en cada rótulo si se usara la cadencia de la timeline, y a lo largo de
   * quinientos eso se acumula. AutoSubs lo saca de `GetClipProperty()["FPS"]` y hace la regla de
   * tres; aquí igual.
   */
  const fpsPlantilla = await fpsDeLaPlantilla(plantilla, frameRate);
  log.info("ROTULOS · cadencias", {
    timeline: frameRate,
    plantilla: fpsPlantilla,
    iguales: fpsPlantilla === frameRate,
    paraQue: "endFrame va en fotogramas de la plantilla, no de la timeline"
  });

  const comun = {
    mediaPool, timeline, plantilla, indicePista: pista.indice,
    todosLosCues: enOrden, inicioDeLaTimeline, frameRate, fpsPlantilla
  };

  /**
   * 4 · **El primer rótulo es la sonda.** Aquí se decide todo.
   *
   * Que `AppendToTimeline` con `recordFrame` coloque un clip de vídeo en el fotograma pedido está
   * leído de AutoSubs, que corre en otro contexto, y **nunca se ha llamado desde este puente**. Así
   * que se coloca uno, se relee dónde cayó, y si no cayó donde se pidió se retira y se para: con un
   * rótulo mal puesto se para a tiempo, con quinientos ya es el destrozo.
   */
  avisarDe(0.05, "colocando el primer rótulo para comprobar dónde cae");
  const sonda = await colocarLote({ ...comun, cues: [enOrden[0]], desdeElIndice: 0, detallado: true });
  if (!sonda.ok) {
    await retirarLoNuestro(timeline, { motivo: "la sonda del primer rótulo no salió como se pedía" });
    return {
      ok: false, colocados: 0, escritos: 0,
      motivo: sonda.ajenas.length > 0
        ? `colocar el primer rótulo movió algo que no era nuestro (${sonda.ajenas.join(" · ")}). No se sigue.`
        : `el primer rótulo no llegó a la pista (Resolve devolvió ${sonda.devuelto}). No se sigue.`
    };
  }
  const primeros = await dondeCayeron(sonda.items);
  const pedido = sonda.fotogramasPedidos[0];
  const cayoEn = primeros[0]?.inicio ?? null;
  const desvio = cayoEn === null ? null : cayoEn - pedido;
  log.info("ROTULOS · SONDA · dónde cayó el primer rótulo", {
    pedido, cayoEn, desvio,
    veredicto: desvio === null ? "no se pudo leer" : Math.abs(desvio) <= TOLERANCIA_DE_FOTOGRAMAS ? "en su sitio" : "FUERA de sitio",
    porQue: "es la primera vez que se llama a AppendToTimeline con un rótulo desde este puente"
  });
  if (desvio === null || Math.abs(desvio) > TOLERANCIA_DE_FOTOGRAMAS) {
    await retirarLoNuestro(timeline, { motivo: "el primer rótulo cayó fuera de sitio" });
    return {
      ok: false, colocados: 0, escritos: 0,
      motivo: desvio === null
        ? "no se pudo leer dónde cayó el primer rótulo, así que no se colocan los demás"
        : `el primer rótulo cayó ${Math.abs(desvio)} fotograma(s) ${desvio > 0 ? "después" : "antes"} de lo pedido. `
          + "Se retiró y no se colocó ninguno más."
    };
  }

  /**
   * 5 · **El segundo rótulo es la segunda sonda:** comprueba que el primero no se mueve al llegar
   * el siguiente. Ésa es exactamente la diferencia entre colocar y ripplear, y es lo que le movió el
   * montaje un minuto a la derecha en la prueba de concepto anterior (D-058).
   */
  let colocados = 1;
  if (cues.length > 1) {
    const segundo = await colocarLote({ ...comun, cues: [enOrden[1]], desdeElIndice: 1, detallado: true });
    const ahora = await dondeCayeron(segundo.items);
    /**
     * Se busca el fotograma, **no la posición en la lista**. `dondeCayeron` ordena por inicio, así
     * que si el segundo cue es anterior al primero —y los cues no tienen por qué llegar en orden—
     * pasa a ser el elemento cero y comparar por índice daría «se movió» sin que nada se moviera.
     * Es un falso positivo que aborta una pasada buena, así que la comprobación es por valor.
     */
    const primeroSigueIgual = ahora.some((sitio) => sitio.inicio === cayoEn);
    log.info("ROTULOS · SONDA · ¿se movió el primero al llegar el segundo?", {
      primeroAntes: cayoEn,
      dondeEstanAhora: ahora.map((sitio) => sitio.inicio).join(", "),
      primeroSigueIgual,
      porQue: "si se mueve, esto ripplea y la vía no sirve"
    });
    if (!segundo.ok || !primeroSigueIgual) {
      await retirarLoNuestro(timeline, { motivo: "el segundo rótulo movió al primero" });
      return {
        ok: false, colocados: 0, escritos: 0,
        motivo: "colocar el segundo rótulo movió al primero: esto empuja en vez de colocar, así que "
          + "se retiró todo y no se siguió."
      };
    }
    colocados = 2;
  }

  // 6 · El resto, por lotes, verificando cada uno.
  for (let desde = colocados; desde < enOrden.length; desde += LOTE_DE_ROTULOS) {
    const trozo = enOrden.slice(desde, desde + LOTE_DE_ROTULOS);
    const lote = await colocarLote({ ...comun, cues: trozo, desdeElIndice: desde, detallado: false });
    if (!lote.ok) {
      log.error("ROTULOS · un lote no entró entero; se retira todo", {
        desde, pedidos: lote.pedidos, crecimiento: lote.crecimiento, ajenas: lote.ajenas, devuelto: lote.devuelto
      });
      await retirarLoNuestro(timeline, { motivo: "un lote de rótulos no entró entero" });
      return {
        ok: false, colocados: 0, escritos: 0,
        motivo: `el lote que empezaba en el rótulo ${desde + 1} no entró entero (entraron ${lote.crecimiento} de `
          + `${lote.pedidos}). Se retiró todo para no dejarte una tanda a medias.`
      };
    }
    colocados += lote.crecimiento;
    avisarDe(0.05 + 0.45 * (colocados / enOrden.length), `${colocados} de ${enOrden.length} rótulos colocados`);
  }
  log.info("ROTULOS · todos colocados", { colocados, pedidos: enOrden.length, pista: pista.indice });

  /**
   * 7 · El texto de cada uno.
   *
   * Se emparejan por **orden de fotograma**, no por el orden en que Resolve los devuelva: la lista
   * de una pista no tiene por qué venir ordenada, y emparejar mal aquí es ponerle a cada rótulo el
   * texto del vecino, que es peor que no ponerle ninguno.
   */
  const puestos = await dondeCayeron((await llamarResolve(timeline, "GetItemListInTrack", "video", pista.indice)).valor ?? []);
  let escritos = 0;
  const fallos = [];
  for (let i = 0; i < puestos.length && i < enOrden.length; i += 1) {
    const texto = String(enOrden[i].text ?? "");
    const salida = await escribirTexto(puestos[i].item, texto);
    if (salida.ok) escritos += 1;
    else if (fallos.length < 5) fallos.push(`rótulo ${i + 1}: ${salida.motivo}`);
    // El registro completo sólo en el primero, el último y los fallos: dos líneas por rótulo llenan
    // el archivo y rotarían fuera justo la línea que señalaría una caída (nle-log rota a 512 KB).
    if (i === 0 || i === puestos.length - 1 || !salida.ok) {
      log.info("ROTULOS · texto escrito", { rotulo: i + 1, de: puestos.length, ok: salida.ok, motivo: salida.motivo ?? "" });
    }
    if (i % 10 === 0) avisarDe(0.5 + 0.5 * (i / puestos.length), `${i} de ${puestos.length} rótulos escritos`);
  }

  /**
   * **Mover el cabezal al primer rótulo, para que Resolve repinte.** Robado de AutoSubs, cuyo
   * comentario es literal: *«Force timeline refresh by jumping to the first subtitle»*.
   *
   * Es la respuesta de quien lleva años en producción al síntoma que describió el usuario: la
   * timeline *parecía* desplazada y el cabezal caía desfasado del ratón, y al cambiar de timeline y
   * volver se arreglaba. No se había movido nada; se había quedado vieja la vista.
   */
  if (puestos[0]) {
    const primerTimecode = describeValue((await llamarSinMirar(puestos[0].item, "GetStart")).valor);
    const saltado = await llamarSinMirar(timeline, "SetCurrentTimecode", primerTimecode);
    log.info("ROTULOS · se mueve el cabezal para forzar el repintado", {
      a: primerTimecode,
      devuelto: saltado.ok ? describeValue(saltado.valor) : `no contesta (${errorText(saltado.error)})`
    });
  }

  log.info("ROTULOS · pasada terminada", {
    colocados, escritos, pedidos: enOrden.length, pista: pista.indice, origenDeLaPlantilla: origen,
    retiradosDeLaTandaAnterior: limpiezaPrevia.retirados, fallos: fallos.length
  });

  return {
    ok: true,
    colocados,
    escritos,
    pista: pista.indice,
    nombreDeLaPista: NOMBRE_DE_LA_PISTA,
    origenDeLaPlantilla: origen,
    retiradosAntes: limpiezaPrevia.retirados,
    fallos,
    primerFotograma: cayoEn
  };
}

function createTitlePlacer(registro) {
  log = registro;
  return { colocarRotulos, retirarLoNuestro };
}

module.exports = {
  createTitlePlacer,
  pareceNuestra,
  leerCuesDeSrt,
  msDeTimecode,
  clipInfoDeRotulo,
  fotogramaDelCue,
  queCambio,
  NOMBRE_DE_LA_PISTA,
  NOMBRE_DE_LA_PLANTILLA,
  TIPOS_DE_TITULO,
  LOTE_DE_ROTULOS,
  TOLERANCIA_DE_FOTOGRAMAS
};
