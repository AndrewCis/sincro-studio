"use strict";

const path = require("path");
const { mkdir, readFile: leerArchivo, stat: medirArchivo, writeFile: escribirArchivo } = require("fs/promises");
const { iniciosDeSubtitulos, moverCuesEnDrt } = require("./nle-drt.cjs");
const {
  chooseSubtitleTrack,
  collectionEntries,
  describeFrameGap,
  describeMarks,
  describeValue,
  framesToTimecode,
  isDropFrameTimecode,
  markState,
  marksEqual,
  msToFrames,
  planPlacementCorrection,
  sanitizeTimelineName,
  subtitledTimelineName,
  timecodeToFrames
} = require("./nle-core.cjs");

/**
 * Un error tal y como se escribe en el registro. Mismo criterio que en el plugin: lo que importa
 * es el mensaje, y que un error sin mensaje no se convierta en una línea vacía.
 */
function errorText(error) {
  return String(error?.message ?? error ?? "error sin mensaje");
}

/** Lo pone `createSubtitlePlacer`. Sin registro no hay diagnóstico, así que no hay valor por defecto. */
let log = null;

/* ------------------------------------------------------------------------------------------------
 * Colocar el SRT en la pista de subtítulos, en el sitio correcto y sin perder nada por el camino.
 *
 * **Lo que se sabe, medido el 16 de agosto de 2026 sobre Resolve Studio 20.2.1 y leído en el
 * registro del plugin. No es deducción:**
 *
 * - Colocar funciona: la pista pasó de 481 a 497 elementos en una sola llamada. Resolve crea **un
 *   TimelineItem por cue** y devuelve uno solo, así que su valor de retorno no dice ni cuántos son
 *   ni cuáles.
 * - Cayó en el fotograma 573173 con las marcas en 285857-287314 y `recordFrame: 0`: `recordFrame`
 *   se ignoró, y lo que sobra coincide con los tiempos que el propio archivo llevaba dentro.
 * - `ClearMarkInOut("all")` no devolvió `false`: **lanzó** «Error response (errorStr:Clearing marks
 *   failed) (errorCode:3)». El `limpiado:false` del registro salía del `.catch()`, no de Resolve.
 *
 * **La causa de fondo era el archivo, no la llamada.** El SRT que se colocaba llevaba tiempos
 * absolutos de la timeline, así que el clip que Resolve construye con él va del fotograma cero al
 * último cue: más de tres horas, con tres horas de vacío delante. Insertado en cualquier punto que
 * no sea el principio exacto, sale desplazado justo por ese punto. Ahora se coloca el SRT
 * **relativo** —cues desde cero, el bloque dura lo que dura el tramo— y el punto de inserción deja
 * de sumarse a los tiempos del archivo.
 *
 * **Lo que la API no permite, para que nadie lo vuelva a buscar:** no hay forma de mover un elemento
 * ya colocado. `TimelineItem` expone `GetStart`, `GetEnd`, `GetDuration`, `GetLeftOffset`… y ningún
 * setter, y las claves que acepta `SetProperty` son todas de transformación (Pan, Tilt, ZoomX,
 * Crop…). Borrar sí se puede: `Timeline.DeleteClips([items], Bool)`, línea 346 del README instalado.
 * Y automatizar el arrastre con el ratón está prohibido por el invariante 12.
 *
 * Así que la estrategia es colocar, **medir dónde cayó de verdad** y corregir con la diferencia;
 * `planPlacementCorrection` en nle-core explica cada corrección y se prueba sin Resolve.
 * ---------------------------------------------------------------------------------------------- */

/** Cuántas veces se intenta colocar antes de rendirse diciendo por qué. */
const MAXIMOS_INTENTOS_DE_COLOCACION = 3;
/**
 * Cuántos cues seguidos se miden para comprobar la separación. Cada uno son dos llamadas —`GetStart`
 * y `GetEnd`—, así que la muestra es corta a propósito: once separaciones seguidas bastan para ver si
 * la rejilla de fotogramas se comió un hueco, y medir los 481 costaría casi mil viajes a Resolve.
 */
const MUESTRA_DE_SEPARACIONES = 12;

/**
 * La separación que el compositor promete, en fotogramas.
 *
 * Es el mismo 2 de `minGapForFrameRate` en `packages/subtitle-core`: la separación profesional no se
 * expresa en milisegundos sino en DOS FOTOGRAMAS de la cadencia (25 → 80 ms, 24 → 83, 30 → 67). Aquí
 * se comprueba lo único que aquel cálculo no puede garantizar solo: que después de que Resolve
 * convierta los milisegundos del SRT a la rejilla, la distancia siga siendo dos fotogramas. A 25 y 50
 * la cuenta es exacta; a 24, 23,976, 29,97, 30 y 60 un fotograma no cae en un número entero de
 * milisegundos y el redondeo puede costar uno. La duda la puso el usuario y ésta es su medida.
 */
const SEPARACION_ESPERADA_FOTOGRAMAS = 2;

/** Tope de lecturas de `GetStart()` por intento: cada una es un viaje de ida y vuelta a Resolve. */
const MUESTRA_DE_INICIOS = 32;

/**
 * Una llamada a Resolve que distingue «lanzó» de «devolvió algo falso».
 *
 * Esa diferencia costó una vuelta entera del usuario: el registro anotaba `limpiado: false` tanto si
 * Resolve decía que no como si la llamada reventaba, y eran cosas distintas —reventó—.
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

/** Todas las pistas de subtítulos con sus elementos. `itemCount: -1` es «no se pudo leer». */
async function subtitleTracks(timeline) {
  const total = Number((await llamarResolve(timeline, "GetTrackCount", "subtitle")).valor) || 0;
  const pistas = [];
  for (let index = 1; index <= total; index += 1) {
    const lectura = await llamarResolve(timeline, "GetItemListInTrack", "subtitle", index);
    const items = Array.isArray(lectura.valor) ? lectura.valor : null;
    pistas.push({ index, items: items || [], itemCount: items ? items.length : -1 });
  }
  return pistas;
}

/**
 * Qué hay ya en las pistas de subtítulos del usuario, para que lo decida él.
 *
 * **No se borra nada de aquí, nunca.** 481 cues en una timeline de más de tres horas son
 * perfectamente compatibles con su trabajo real, y distinguirlos de la basura de un intento
 * anterior por posición o por nombre sería adivinar. Lo único defendible es dejar constancia
 * —cuántos, dónde empiezan y acaban los de los bordes, cómo se llaman— y que decida una persona.
 * Se anota sólo cuando hace falta crear una pista, que es cuando la pregunta surge.
 */
async function volcarInventarioDeSubtitulos(pistas) {
  for (const pista of pistas) {
    if (pista.itemCount <= 0) continue;
    const bordes = [...pista.items.slice(0, 2), ...pista.items.slice(-2)];
    const filas = [];
    for (const item of bordes) {
      const inicio = (await llamarResolve(item, "GetStart")).valor;
      const fin = (await llamarResolve(item, "GetEnd")).valor;
      const nombre = String((await llamarResolve(item, "GetName")).valor ?? "");
      filas.push(`${describeValue(inicio)}-${describeValue(fin)} «${nombre.slice(0, 40)}»`);
    }
    log.info(`la pista de subtítulos ${pista.index} ya tiene ${pista.itemCount} cues y NO se toca`, { bordes: filas });
  }
}

async function leerMarcas(timeline) {
  const lectura = await llamarResolve(timeline, "GetMarkInOut");
  return { ok: lectura.ok, marcas: lectura.ok ? lectura.valor : null, error: lectura.error };
}

/**
 * Comprueba si las marcas In/Out siguen **exactamente** donde el usuario las dejó.
 *
 * El plugin no las escribe para colocar —eso se decidió y se mantiene—, pero **Resolve sí se las
 * lleva por delante al colocar**, así que comprobar no basta: hay que mirar y, si faltan,
 * devolverlas. Ver `devolverMarcas`.
 */
async function comprobarMarcasIntactas(timeline, previo) {
  const final = await leerMarcas(timeline);
  const igual = final.ok && marksEqual(final.marcas, previo);
  log.info("marcas In/Out al terminar", {
    antes: describeMarks(previo),
    ahora: final.ok ? describeMarks(final.marcas) : `no se pudo leer (${errorText(final.error)})`,
    igual
  });
  return { igual, marcas: final.marcas };
}

/**
 * Devuelve las marcas del usuario después de que **Resolve** se las lleve por delante.
 *
 * Colocar borra las marcas In/Out. Está medido, y el diagnóstico anterior era mío y estaba mal: se
 * culpó a `SetCurrentTimecode` porque la pasada de las 19:40 había terminado con
 * `marksRestored: true`, pero ese valor **nunca se midió** — el código de entonces devolvía
 * `{ igual: true }` sin releer cuando no había tocado las marcas. Un dato que se afirma sin mirar
 * no es evidencia, y aquí costó una vuelta y las marcas del usuario.
 *
 * Lo que sí muestra el registro del 18 de agosto: a las 04:46:23 las marcas estaban puestas; a las
 * 04:46:51, en la pasada siguiente, el render salió con `SelectAllFrames: true` y sin `MarkIn`. Entre
 * medias sólo hubo `ImportMedia` y `AppendToTimeline`. Y eso encadenaba el desastre entero: sin
 * marcas, la pasada siguiente renderiza la timeline completa, el panel cae a «desde el cabezal» y el
 * motor transcribe un trozo que nadie pidió.
 *
 * **Y restaurarlas ahora sí se puede, sin `ClearMarkInOut`.** Esa llamada hacía falta cuando el
 * plugin AÑADÍA marcas y tenía que quitarlas; aquí se parte de una timeline sin ninguna, así que
 * basta escribir las que había, por tipo. El usuario lo autorizó con esa condición exacta: «si tiene
 * que quitar y luego los puede volver a poner, sería equivalente a no quitarlos».
 */
async function devolverMarcas(timeline, previo, ahora) {
  const queHabia = markState(previo);
  if (queHabia.vacio) return { igual: true, pasos: [] };
  const pasos = [];
  const mismoRango = queHabia.video && queHabia.audio && marksEqual(
    { video: queHabia.video, audio: queHabia.audio },
    { video: queHabia.video, audio: queHabia.video }
  );
  const escrituras = mismoRango
    ? [{ tipo: "all", rango: queHabia.video }]
    : [
      queHabia.video ? { tipo: "video", rango: queHabia.video } : null,
      queHabia.audio ? { tipo: "audio", rango: queHabia.audio } : null
    ].filter(Boolean);
  for (const escritura of escrituras) {
    const puesta = await llamarResolve(timeline, "SetMarkInOut", escritura.rango.in, escritura.rango.out, escritura.tipo);
    pasos.push(`set ${escritura.tipo} ${escritura.rango.in}-${escritura.rango.out} → `
      + `${puesta.ok ? describeValue(puesta.valor) : `lanzó (${errorText(puesta.error)})`}`);
  }
  // La prueba es releer, nunca el valor de retorno: ya se midió que miente en esta misma API.
  const final = await leerMarcas(timeline);
  const igual = final.ok && marksEqual(final.marcas, previo);
  log.info("las marcas del usuario se devuelven a su sitio", {
    lasBorro: describeMarks(ahora),
    seRestauran: describeMarks(previo),
    quedaron: final.ok ? describeMarks(final.marcas) : `no se pudo leer (${errorText(final.error)})`,
    igual,
    pasos
  });
  return { igual, pasos };
}

/** Dónde empieza cada elemento colocado, con tope de llamadas. */
async function leerIniciosDeItems(items) {
  const muestra = items.slice(0, MUESTRA_DE_INICIOS);
  const inicios = [];
  for (const item of muestra) {
    const lectura = await llamarResolve(item, "GetStart");
    const valor = Number(lectura.valor);
    inicios.push(Number.isFinite(valor) ? valor : Number.NaN);
  }
  return { inicios, completa: muestra.length === items.length };
}

/**
 * Identidad de un cue, para distinguir los nuestros de los del usuario.
 *
 * `GetUniqueId()` es lo correcto cuando existe; el respaldo por inicio/fin/nombre basta porque lo
 * único que se compara son dos fotos de la MISMA pista separadas por una llamada.
 */
async function claveDeItem(item) {
  const unico = await llamarResolve(item, "GetUniqueId");
  if (unico.ok && unico.valor) return `id:${String(unico.valor)}`;
  const [inicio, fin, nombre] = await Promise.all([
    llamarResolve(item, "GetStart"),
    llamarResolve(item, "GetEnd"),
    llamarResolve(item, "GetName")
  ]);
  return `pos:${describeValue(inicio.valor)}-${describeValue(fin.valor)}:${describeValue(nombre.valor)}`;
}

async function clavesDePista(timeline, indicePista) {
  const destino = (await subtitleTracks(timeline)).find((pista) => pista.index === indicePista);
  if (!destino || !Array.isArray(destino.items)) return null;
  return new Map(await Promise.all(destino.items.map(async (item) => [await claveDeItem(item), item])));
}

/**
 * Cuáles de los cues que hay ahora en la pista los acaba de poner este intento.
 *
 * Dos cues que aparecen entre dos lecturas separadas por una sola llamada son **demostrablemente
 * nuestros**: nadie más está editando esa timeline en ese instante. Comparar por identidad es lo
 * que permite trabajar sobre una pista con trabajo del usuario dentro sin tocar nada suyo.
 *
 * Es la pieza de la que dependen las **dos** cosas que se hacen después —medir dónde cayeron y, si
 * cayeron mal, retirarlos—, y por eso se calcula una sola vez: cada clave cuesta una llamada a
 * Resolve por elemento, y la pista del usuario puede tener centenares.
 *
 * Devuelve `null` cuando no se puede saber. No es lo mismo que «no añadió nada»: con `null` no se
 * mide ni se borra, porque las dos operaciones necesitan saber exactamente cuáles son los nuestros.
 */
async function itemsAnadidos(timeline, indicePista, clavesPrevias) {
  if (!clavesPrevias) return null;
  const ahora = await clavesDePista(timeline, indicePista);
  if (!ahora) {
    log.error("no se pudo releer la pista para distinguir lo nuestro", { pista: indicePista });
    return null;
  }
  const nuestros = [...ahora.entries()].filter(([clave]) => !clavesPrevias.has(clave)).map(([, item]) => item);
  log.info("cues que este intento añadió", {
    pista: indicePista,
    antes: clavesPrevias.size,
    ahora: ahora.size,
    nuestros: nuestros.length
  });
  return nuestros;
}

/**
 * Retira la lista que se le da, que es exactamente lo que puso este intento.
 *
 * No decide nada por su cuenta: quién es «lo nuestro» ya lo resolvió `itemsAnadidos` comparando por
 * identidad. Con la lista vacía no llama a Resolve siquiera, porque un `DeleteClips` sin elementos
 * sobre una pista ajena es justo el tipo de llamada que no conviene hacer «por si acaso».
 *
 * El segundo argumento va en `false` **explícito**: con `true`, `DeleteClips` hace ripple delete y
 * le desplaza al usuario la timeline entera.
 */
async function borrarLoColocado(timeline, indicePista, motivo, aBorrar) {
  if (!Array.isArray(aBorrar) || aBorrar.length === 0) return { borrados: 0, limpio: true };
  const destino = (await subtitleTracks(timeline)).find((pista) => pista.index === indicePista);
  if (!destino || destino.itemCount <= 0) return { borrados: 0, limpio: true };

  const llamada = await llamarResolve(timeline, "DeleteClips", aBorrar, false);
  const despues = await subtitleTracks(timeline);
  const quedan = despues.find((pista) => pista.index === indicePista)?.itemCount ?? -1;
  log.info("se quita lo que el plugin acababa de colocar", {
    motivo,
    pista: indicePista,
    pedidos: aBorrar.length,
    devuelto: llamada.ok ? describeValue(llamada.valor) : `lanzó (${errorText(llamada.error)})`,
    quedan
  });
  // Cuánto se quitó de verdad, medido por la diferencia de la pista y no por lo que se pidió: un
  // `DeleteClips` que borra a medias tiene que verse como tal.
  const borrados = Math.max(0, destino.itemCount - Math.max(0, quedan));
  return { borrados, limpio: borrados >= aBorrar.length };
}

/**
 * La separación real entre cues **ya colocados**, en fotogramas.
 *
 * `GetEnd()` de Resolve es exclusivo —el fotograma siguiente al último del cue—, así que la separación
 * es `inicio del siguiente − fin del anterior`, y dos fotogramas de hueco dan exactamente 2.
 *
 * No decide nada: sólo mide y lo deja escrito. Un cue que no conteste se salta, y con menos de dos
 * cues legibles se dice que no se pudo medir en vez de inventar un mínimo.
 */
async function medirSeparaciones(items, frameRate) {
  const muestra = items.slice(0, MUESTRA_DE_SEPARACIONES);
  const tramos = [];
  for (const item of muestra) {
    const inicio = Number((await llamarResolve(item, "GetStart")).valor);
    const fin = Number((await llamarResolve(item, "GetEnd")).valor);
    if (Number.isFinite(inicio) && Number.isFinite(fin)) tramos.push({ inicio, fin });
  }
  tramos.sort((izquierda, derecha) => izquierda.inicio - derecha.inicio);
  const huecos = [];
  for (let i = 1; i < tramos.length; i += 1) huecos.push(tramos[i].inicio - tramos[i - 1].fin);
  if (huecos.length === 0) return { medidas: 0, minimo: null, cortas: 0, huecos: [], frameRate };
  return {
    medidas: huecos.length,
    minimo: Math.min(...huecos),
    cortas: huecos.filter((hueco) => hueco < SEPARACION_ESPERADA_FOTOGRAMAS).length,
    huecos,
    frameRate
  };
}

/**
 * ¿Se alcanza la API de Fusion desde el Workflow Integration? **Sólo lectura.**
 *
 * Decide si la vía de los rótulos Text+ es construible desde aquí: AutoSubs pone el texto de cada cue
 * con `GetFusionCompByIndex(1)` → `FindToolByID("TextPlus")` → `SetInput("StyledText", …)`, pero corre
 * como script de Resolve, que no es este entorno. Aquí se pregunta por el primer clip que ya exista en
 * la pista de vídeo 1 y sólo se cuenta cuántos comps tiene: no inserta, no modifica y no toca nada del
 * montaje. Un 0 es respuesta válida —ese clip no tiene Fusion, pero el método SÍ contestó—; lo que se
 * mide es si el método existe al otro lado del puente.
 *
 * **Medido dos veces el 19 de agosto de 2026: `alcanzable: true`.** Los rótulos son construibles.
 */
async function sondearFusion(timeline) {
  const lista = await llamarResolve(timeline, "GetItemListInTrack", "video", 1);
  const primero = Array.isArray(lista.valor) ? lista.valor[0] : null;
  if (!primero) return { alcanzable: null, nota: "no hay ningún clip en la pista de vídeo 1 al que preguntar" };
  const comps = await llamarResolve(primero, "GetFusionCompCount");
  return {
    alcanzable: comps.ok,
    comps: describeValue(comps.valor),
    nota: comps.ok ? "el método contestó: la vía de los rótulos es construible desde el plugin" : errorText(comps.error)
  };
}

/**
 * Las formas de `AppendToTimeline`, de la más específica a la más simple.
 *
 * `recordFrame` va con el fotograma real y no con cero: el intento medido pidió cero y Resolve lo
 * ignoró, pero cero también es un valor que puede leerse como «sin pedir nada». Si esta versión lo
 * respeta, la primera forma acierta sola y no hace falta ninguna corrección.
 *
 * `usaPista` marca las que dicen explícitamente en qué pista van. Con más de una pista de
 * subtítulos, las demás no se intentan: colocar sin decir la pista podría caer en la del usuario, y
 * de ahí no se puede retirar nada sin adivinar cuál era de quién.
 */
const FORMAS_DE_COLOCAR = [
  /**
   * **NUNCA se manda `startFrame`/`endFrame` en un clipInfo de subtítulo: MATA a Resolve.**
   *
   * Medido dos veces el 19 de agosto de 2026 (D-056). El clipInfo completo era la última variante de
   * la API sin probar —lo que cerró D-045 fue un dict a medias, sin rango— y la respuesta no es que
   * se ignore: es un SIGABRT. Con el registro escrito por delante, las dos líneas quedaron pegadas:
   *
   * ```text
   * 01:11:20,830  ahora va el AppendToTimeline · startFrame 0 + endFrame 1456 + trackIndex 1 + recordFrame 285857
   * 01:11:20,837  Resolve: Caught termination signal SIGABRT
   * ```
   *
   * Siete milisegundos. Y encaja con lo demás que se midió en esa pasada: un SRT importado **no tiene
   * `Frames`** —sólo `Duration`—, o sea que no es un clip con rango propio, y el dict de `clipInfo`
   * está pensado para medios que sí lo tienen. Contar las pistas de vídeo, que era la otra sospechosa,
   * resultó inocente: 385, 179, 79, 3 y 2 elementos leídos sin despeinarse.
   *
   * La colocación exacta en la pista nativa está cerrada. Lo que queda es el clon (Ruta B) y los
   * rótulos Text+ en pista de vídeo, que sí aceptan `recordFrame` porque ahí el medio tiene rango.
   */
  {
    etiqueta: "clipInfo con pista y posición",
    usaPista: true,
    construir: (item, trackIndex, recordFrame) => [{ mediaPoolItem: item, trackIndex, recordFrame }]
  },
  {
    etiqueta: "clipInfo con pista",
    usaPista: true,
    construir: (item, trackIndex) => [{ mediaPoolItem: item, trackIndex }]
  },
  {
    etiqueta: "clipInfo con posición",
    usaPista: false,
    construir: (item, _trackIndex, recordFrame) => [{ mediaPoolItem: item, recordFrame }]
  },
  {
    etiqueta: "lista simple",
    usaPista: false,
    construir: (item) => [item]
  }
];

/**
 * Coloca y comprueba **contando por pista**, no por lo que devuelva la llamada.
 *
 * Un `AppendToTimeline` que devuelve un elemento no prueba nada: en la medición devolvió uno
 * mientras la pista subía dieciséis. Y se miran todas las pistas, no sólo la destino, porque si
 * Resolve enruta a otra hay que saberlo antes de tocar nada.
 */
async function anadirALaTimeline({ timeline, mediaPool, item, indicePista, recordFrame, formas }) {
  const antes = new Map((await subtitleTracks(timeline)).map((pista) => [pista.index, pista.itemCount]));
  for (const forma of formas) {
    const llamada = await llamarResolve(mediaPool, "AppendToTimeline", forma.construir(item, indicePista, recordFrame));
    const despues = await subtitleTracks(timeline);
    /**
     * `itemCount: -1` significa «no se pudo leer la pista», no «tiene menos elementos».
     *
     * Metido en la resta se convertía en un número cualquiera: con un conteo previo de 481, un fallo
     * transitorio de `GetItemListInTrack` daba delta −482, que no es mayor que cero y por tanto se
     * leía como «no se colocó nada». El plugin habría pasado a la siguiente forma de colocar y
     * habría metido el subtítulo **dos veces**. Un dato ilegible tiene que interrumpir la cuenta, no
     * participar en ella.
     */
    const crecimiento = despues.map((pista) => {
      const previo = antes.get(pista.index);
      const ilegible = pista.itemCount < 0 || previo === undefined || previo < 0;
      return { index: pista.index, delta: ilegible ? Number.NaN : pista.itemCount - previo, ilegible };
    });
    const ilegibles = crecimiento.filter((fila) => fila.ilegible);
    if (ilegibles.length > 0) {
      log.error("no se pudo contar alguna pista de subtítulos después de colocar", {
        pistas: ilegibles.map((fila) => fila.index).join(", "),
        consecuencia: "se detiene aquí: reintentar sin saber si entró duplicaría el subtítulo"
      });
      return { colocado: false, forma: forma.etiqueta, fuera: [], items: [], indeterminado: true };
    }
    const enDestino = crecimiento.find((fila) => fila.index === indicePista)?.delta ?? 0;
    const fuera = crecimiento.filter((fila) => fila.index !== indicePista && fila.delta > 0);
    log.info(`AppendToTimeline (${forma.etiqueta})`, {
      devuelto: Array.isArray(llamada.valor) ? `${llamada.valor.length} elemento(s)` : describeValue(llamada.valor),
      error: llamada.ok ? undefined : errorText(llamada.error),
      pistaDestino: indicePista,
      recordFrame,
      crecimiento: crecimiento.map((fila) => `pista ${fila.index}: ${fila.delta >= 0 ? "+" : ""}${fila.delta}`).join(", ") || "(sin pistas)"
    });
    if (fuera.length > 0) {
      return { colocado: false, forma: forma.etiqueta, fuera, items: [] };
    }
    if (enDestino > 0) {
      return {
        colocado: true,
        forma: forma.etiqueta,
        fuera: [],
        cuantos: enDestino,
        items: despues.find((pista) => pista.index === indicePista)?.items ?? []
      };
    }
  }
  return { colocado: false, forma: null, fuera: [], items: [] };
}

/** Importa al Media Pool y anota lo que Resolve cree que es el archivo. */
async function importarAlMediaPool(mediaPool, ruta) {
  const importado = await llamarResolve(mediaPool, "ImportMedia", [ruta]);
  const item = Array.isArray(importado.valor) ? importado.valor[0] : null;
  const propiedades = item ? await llamarResolve(item, "GetClipProperty") : { valor: null };
  log.info("SRT importado al Media Pool", {
    devuelto: Array.isArray(importado.valor) ? `${importado.valor.length} elemento(s)` : describeValue(importado.valor),
    error: importado.ok ? undefined : errorText(importado.error),
    // Dice si Resolve ve el SRT como un clip de tres horas desde cero o como uno del tamaño del
    // tramo. Es la comprobación directa de por qué el absoluto salía desplazado.
    propiedades: collectionEntries(propiedades.valor)
      .filter(([clave]) => /^(?:Start|End|Duration|Frames|Type|Format)$/u.test(clave))
      .map(([clave, valor]) => `${clave}=${valor}`)
      .join(", ") || "(no las devolvió)"
  });
  return item;
}

/**
 * Coloca el SRT del tramo en la pista de subtítulos, en su sitio, y deja la timeline como estaba si
 * no lo consigue.
 *
 * Devuelve siempre lo que de verdad pasó: dónde cayó, dónde debía caer, si hubo que retirarlo y si
 * las marcas volvieron a su sitio. Anunciar una colocación que no ocurrió haría que el usuario
 * cerrara el panel y entregara una timeline sin subtítulos —o con ellos a tres horas de distancia—.
 */
/**
 * El tipo de exportación DRT de `Timeline.Export`, medido con la sonda del 18 de agosto de 2026
 * sobre Resolve Studio 20.2.1 (D-050): el 1 produjo el ZIP al que Resolve mismo añadió `.drt`.
 * Las constantes EXPORT_* no existen en el objeto JS, así que no hay forma documentada de pedirlo
 * por nombre. Si otra versión cambia la numeración, el archivo no aparecerá y el clonado se rinde
 * diciendo por qué — nunca importa un archivo sin verificar.
 */
const TIPO_EXPORT_DRT = 1;

/**
 * La Ruta B (D-050): clona la timeline por archivo con los cues recién colocados YA en su sitio.
 *
 * Es la única vía que existe para elegir el fotograma. La API viva no puede —cinco palancas
 * medidas y muertas— pero los cues mal colocados viajan dentro del DRT como XML, y ahí moverlos es
 * cambiar un número. La importación crea una timeline NUEVA porque `ImportTimelineFromFile` no
 * sabe hacer otra cosa: no hay «reemplazar» en la API, y editar la base de datos del proyecto por
 * detrás sería arriesgar el proyecto entero del usuario.
 *
 * Todo o nada, con verificación en cada paso: el DRT exportado tiene que existir, los cues nuestros
 * tienen que encontrarse en el XML exactamente una vez cada uno, y la timeline importada se relee
 * por la API para confirmar que cada cue quedó en su fotograma antes de anunciar nada.
 */
async function clonarConCuesEnSuSitio({ timeline, mediaPool, rutaB, aterrizaje, delta, cuantos }) {
  if (!rutaB?.carpeta || !rutaB?.jobId) return { ok: false, motivo: "sin configuración de clonado" };
  /**
   * **El nombre del ARCHIVO es el nombre de la timeline.** Medido el 19 de agosto de 2026:
   * `ImportTimelineFromFile` **ignora** `importOptions.timelineName` para un DRT y usa el nombre
   * del archivo. Por eso el primer clon del usuario se llamó «ruta-b-1d5da5b4-474a-… subtitulada»:
   * el nombre bonito se pedía por la opción que Resolve no mira.
   *
   * Y el nombre sale de `subtitledTimelineName`, que quita los sufijos previos: subtitular un clon
   * tiene que dar «Patio tuerca · subtitulada» otra vez, no «· subtitulada · subtitulada».
   *
   * Cada trabajo escribe en su propia subcarpeta, así que dos tandas de la misma timeline nunca se
   * pisan aunque el archivo se llame igual (invariante 7).
   */
  const nombreDelClon = sanitizeTimelineName(subtitledTimelineName(rutaB.timelineName));
  const carpetaDelTrabajo = path.join(rutaB.carpeta, rutaB.jobId);
  await mkdir(carpetaDelTrabajo, { recursive: true }).catch(() => {});

  // 1. Exportar la timeline tal cual está, con los cues nuestros dentro (al final).
  const rutaExportada = path.join(carpetaDelTrabajo, "original.drt");
  const exportada = await llamarResolve(timeline, "Export", rutaExportada, TIPO_EXPORT_DRT);
  const hueso = await medirArchivo(rutaExportada).catch(() => null);
  if (!hueso || hueso.size === 0) {
    return {
      ok: false,
      motivo: `la exportación DRT no dejó archivo (Export devolvió ${exportada.ok ? describeValue(exportada.valor) : `error: ${errorText(exportada.error)}`})`
    };
  }

  // 2. Identificar los cues nuestros DENTRO del archivo: todos los que están en el aterrizaje o
  //    después. Tiene que salir exactamente el número colocado; cualquier otra cosa es ambigüedad
  //    y con ambigüedad no se clona.
  const drt = await leerArchivo(rutaExportada);
  let inicios;
  try {
    inicios = iniciosDeSubtitulos(drt);
  } catch (error) {
    return { ok: false, motivo: `el DRT exportado no se pudo leer: ${errorText(error)}` };
  }
  const nuestrosEnXml = inicios.filter((inicio) => inicio >= aterrizaje);
  if (nuestrosEnXml.length !== cuantos) {
    return {
      ok: false,
      motivo: `en el DRT hay ${nuestrosEnXml.length} cues a partir del fotograma ${aterrizaje} y se colocaron ${cuantos}: `
        + "con esa ambigüedad no se mueve nada"
    };
  }

  // 3. Moverlos, todos o ninguno.
  const movido = moverCuesEnDrt(drt, nuestrosEnXml.map((de) => ({ de, a: de - delta })));
  if (!movido.ok) return { ok: false, motivo: movido.motivo };
  const rutaClon = path.join(carpetaDelTrabajo, `${nombreDelClon}.drt`);
  await escribirArchivo(rutaClon, movido.drt);

  // 4. Importar como timeline nueva y VERIFICAR por la API antes de anunciar nada.
  // La opción se manda igual —cuesta cero y otra versión podría empezar a mirarla—, pero el nombre
  // que de verdad manda es el del archivo.
  const importada = await llamarResolve(mediaPool, "ImportTimelineFromFile", rutaClon, { timelineName: nombreDelClon });
  const clon = importada.ok ? importada.valor : null;
  if (!clon) {
    return { ok: false, motivo: `Resolve no importó el clon (${importada.ok ? "devolvió vacío" : errorText(importada.error)})` };
  }
  const pistasDelClon = await subtitleTracks(clon);
  const iniciosDelClon = [];
  for (const pista of pistasDelClon) {
    for (const item of pista.items) {
      const lectura = await llamarResolve(item, "GetStart");
      const valor = Number(lectura.valor);
      if (Number.isFinite(valor)) iniciosDelClon.push(valor);
    }
  }
  const objetivos = nuestrosEnXml.map((de) => de - delta);
  const faltantes = objetivos.filter((objetivo) => !iniciosDelClon.includes(objetivo));
  if (faltantes.length > 0) {
    return {
      ok: false,
      motivo: `el clon se importó pero ${faltantes.length} de ${objetivos.length} cues no están en su fotograma `
        + "(el primero que falta: " + faltantes[0] + ")"
    };
  }
  const nombreReal = describeValue((await llamarResolve(clon, "GetName")).valor);
  return { ok: true, nombre: nombreReal === "undefined" ? nombreDelClon : nombreReal, primerFotograma: objetivos[0] };
}

async function colocarSrt(contexto, peticion) {
  const { srtAbsoluto, srtRelativo, primerCueMs = 0, placement, pedirSrtDesplazado = null, rutaB = null } = peticion;
  const { resolve, timeline, mediaPool } = contexto;
  const frameRate = Number(placement?.frameRate) || 24;

  const pagina = describeValue((await llamarResolve(resolve, "GetCurrentPage")).valor);
  const lecturaInicial = await leerMarcas(timeline);
  const marcasIniciales = lecturaInicial.marcas;
  /**
   * El cabezal, y en qué quedó después de dos vueltas en direcciones opuestas.
   *
   * D-045 lo enterró: desde la página **Deliver** —donde se hicieron las 14 mediciones, porque el
   * plugin renderiza ahí y colocaba sin salir— mover el cabezal no cambia el punto de inserción.
   * D-049 lo desentierra a medias: en **Edit** la semántica de inserción de Resolve es otra en la
   * interfaz, y nadie la ha medido por la API. El objetivo del usuario es literal: misma timeline,
   * nada suyo se mueve, sólo aparecen los subtítulos. La única vía que puede cumplirlo entera es
   * ésta, así que se prueba UNA vez, sólo en Edit, y con las salvaguardas completas: se restaura en
   * el `finally` verificando por relectura, y las marcas —que la colocación borra, D-046— se
   * devuelven siempre.
   */
  const cabezalInicial = describeValue((await llamarResolve(timeline, "GetCurrentTimecode")).valor);
  let cabezalObjetivo = null;
  try {
    // `offsetFrames` cuenta desde el primer fotograma y el timecode no tiene por qué empezar en
    // cero: se suma sobre el de inicio. Si algo no cuadra, queda en null y no se propone mover nada.
    const inicioEnTimecode = timecodeToFrames(placement?.startTimecode, frameRate);
    cabezalObjetivo = framesToTimecode(
      inicioEnTimecode + (Number(placement?.offsetFrames) || 0),
      frameRate,
      isDropFrameTimecode(placement?.startTimecode)
    );
  } catch (error) {
    log.error("no se pudo calcular el timecode del sitio pedido; el cabezal no se moverá", error);
  }
  const puedeMoverCabezal = pagina === "edit"
    && typeof timeline?.SetCurrentTimecode === "function"
    && Boolean(cabezalObjetivo)
    && /^\d{2,}:[0-5]\d:[0-5]\d[:;]\d{2}$/u.test(cabezalInicial);
  /** Sólo se devuelve el cabezal si se llegó a mover. */
  let cabezalMovido = false;
  log.info("las marcas In/Out no se escriben para colocar; el cabezal sólo se mueve en Edit y se devuelve", {
    marcasDetectadas: describeMarks(marcasIniciales),
    lecturaOk: lecturaInicial.ok,
    pagina,
    cabezal: cabezalInicial,
    cabezalObjetivo,
    cabezalMovible: puedeMoverCabezal
  });
  const objetivo = Number(placement?.targetFrame);
  log.info("estado antes de colocar", {
    pagina,
    marcas: describeMarks(marcasIniciales),
    marcasCrudas: describeValue(marcasIniciales),
    objetivo,
    interpretacion: placement?.targetFrameInterpretacion,
    ambiguo: Boolean(placement?.targetFrameAmbiguo),
    inicioTimeline: placement?.startFrameCrudo,
    finTimeline: placement?.endFrameCrudo,
    frameRate,
    primerCueMs,
    relativo: Boolean(srtRelativo && srtRelativo !== srtAbsoluto)
  });

  // Viabilidad de la vía de los rótulos Text+, medida sin insertar nada (ver `sondearFusion`).
  log.info("¿se alcanza Fusion desde el plugin?", await sondearFusion(timeline));

  // Elegir pista: la primera, tenga o no trabajo del usuario, porque es la única que Resolve usa
  // para un clip de subtítulo. Ver `chooseSubtitleTrack`.
  let pistas = await subtitleTracks(timeline);
  let eleccion = chooseSubtitleTrack(pistas);
  let pistaCreada = false;
  if (eleccion.crear) {
    await volcarInventarioDeSubtitulos(pistas);
    const anadida = await llamarResolve(timeline, "AddTrack", "subtitle");
    pistas = await subtitleTracks(timeline);
    const nueva = pistas[pistas.length - 1];
    log.info("pista de subtítulos nueva", {
      motivo: eleccion.motivo,
      devuelto: anadida.ok ? describeValue(anadida.valor) : `lanzó (${errorText(anadida.error)})`,
      index: nueva?.index ?? null,
      elementos: nueva?.itemCount ?? null
    });
    if (nueva && nueva.itemCount === 0) {
      eleccion = { index: nueva.index, crear: false, motivo: eleccion.motivo };
      pistaCreada = true;
    }
  }

  const indicePista = eleccion.index;
  const subtitleTrackReady = Number.isInteger(indicePista) && indicePista > 0;
  if (!subtitleTrackReady || !mediaPool) {
    const item = mediaPool ? await importarAlMediaPool(mediaPool, srtAbsoluto) : null;
    log.info("no hay pista de subtítulos donde colocar sin arriesgar nada", { motivo: eleccion.motivo });
    return {
      imported: Boolean(item),
      subtitleTrackReady: false,
      placed: false,
      trackIndex: null,
      trackCreated: false,
      placementIssue: `${eleccion.motivo}. El SRT quedó en el Media Pool: arrástralo tú a la pista que `
        + "quieras, que es la única forma de decidir dónde va.",
      marksRestored: true,
      marksNote: ""
    };
  }

  // El cabezal se piensa en timecode y el objetivo en fotogramas de `GetStart()`. Una RESTA entre
  // fotogramas vale igual en las dos numeraciones, que es lo único que necesita la corrección.
  const minimoDeMarca = placement?.targetFrameInterpretacion === "absoluta" ? Number(placement?.startFrame) || 0 : 0;
  const formas = FORMAS_DE_COLOCAR.filter((forma) => forma.usaPista || pistas.length <= 1);

  let rutaActual = srtRelativo || srtAbsoluto;
  let offsetActual = 0;
  let puntoInsercionPrevio = null;
  let resultado = {
    imported: false,
    subtitleTrackReady: true,
    placed: false,
    trackIndex: indicePista,
    trackCreated: pistaCreada,
    placedCueCount: 0,
    targetFrame: objetivo,
    landedFrame: null,
    deltaFrames: null,
    deltaLabel: "",
    removedMisplaced: 0,
    /** Quedaron puestos, pero al final de la timeline en vez de en el sitio pedido. */
    landedAtEnd: false,
    /** La Ruta B ganó: hay una timeline clonada con los cues en su fotograma. */
    landedInClone: false,
    cloneName: "",
    placementIssue: "",
    marksRestored: true,
    marksNote: ""
  };

  try {
    for (let intento = 1; intento <= MAXIMOS_INTENTOS_DE_COLOCACION; intento += 1) {
      // Foto de la pista ANTES de tocar nada. Es lo que permite retirar exactamente lo que este
      // intento añada sin rozar los cues del usuario, incluso en una pista con trabajo suyo dentro.
      const clavesPrevias = await clavesDePista(timeline, indicePista);

      /**
       * 2. La pista destino **puede tener trabajo del usuario**, y eso ya no detiene nada.
       *
       * Aquí se exigía que estuviera vacía, y era una segunda compuerta —además de la de
       * `chooseSubtitleTrack`— que sobrevivió a relajar la primera. El resultado era el peor de los
       * dos mundos: el usuario veía «no se coloca nada más» sobre una pista que él mismo usa para ir
       * subtitulando varias cosas seguidas, que es su forma de trabajar.
       *
       * Lo que hace seguro colocar ahí no es que la pista esté vacía, sino **poder retirar sólo lo
       * nuestro**: la foto por identidad de `clavesPrevias` lo permite aunque haya 481 cues suyos
       * delante. Lo único que sigue deteniendo es no poder leer la pista, porque sin esa foto no se
       * podría distinguir después qué borrar.
       */
      const antesDelIntento = (await subtitleTracks(timeline)).find((pista) => pista.index === indicePista);
      if (!antesDelIntento || antesDelIntento.itemCount < 0) {
        resultado.placementIssue = `No se pudo leer el contenido de la pista de subtítulos ${indicePista}, así que `
          + "no se coloca: sin saber qué había antes tampoco se podría retirar lo que se añada.";
        break;
      }
      if (antesDelIntento.itemCount > 0) {
        log.info(`la pista ${indicePista} tiene ${antesDelIntento.itemCount} cues del usuario; se coloca igual`, {
          motivo: "se retirará sólo lo que este intento añada, identificado uno a uno"
        });
      }

      /**
       * Dónde acaba lo que ya hay en la pista, que es el dato que falta para saber QUÉ es el punto
       * de inserción.
       *
       * Medido: el bloque cayó en el fotograma 287316 y la timeline acaba en el 287315. Eso encaja
       * con «al final de la timeline» y también con «al final del contenido de la pista», porque el
       * usuario tiene subtitulado hasta el final y los dos números coinciden. Son dos hipótesis
       * distintas con consecuencias opuestas —la segunda se arregla colocando en una pista vacía, la
       * primera no se arregla— y hasta ahora nada las separaba. Una llamada las separa.
       */
      const ultimoDeLaPista = antesDelIntento.items[antesDelIntento.items.length - 1];
      const finDeLaPista = ultimoDeLaPista ? (await llamarResolve(ultimoDeLaPista, "GetEnd")).valor : null;

      const item = await importarAlMediaPool(mediaPool, rutaActual);
      // Sonda barata para saber CUÁL de las dos llamadas borra las marcas. Se sabe que se pierden
      // colocando; falta si es al importar al Media Pool o al pegar en la timeline, y sin eso el
      // arreglo es a ciegas. Son dos lecturas por intento.
      log.info("marcas tras importar al Media Pool", { marcas: describeMarks((await leerMarcas(timeline)).marcas) });
      resultado.imported = resultado.imported || Boolean(item);
      if (!item) {
        resultado.placementIssue = "Resolve no pudo importar el SRT al Media Pool.";
        break;
      }

      // 3. Colocar y contar.
      const colocacion = await anadirALaTimeline({
        timeline, mediaPool, item, indicePista, recordFrame: objetivo, formas
      });
      log.info("marcas tras AppendToTimeline", { marcas: describeMarks((await leerMarcas(timeline)).marcas) });
      if (colocacion.fuera.length > 0) {
        resultado.placementIssue = `Resolve colocó los subtítulos en la pista ${colocacion.fuera[0].index} en vez `
          + `de la ${indicePista}. No se retira nada porque ahí puede haber trabajo tuyo: míralo antes de repetir.`;
        break;
      }
      if (!colocacion.colocado) {
        resultado.placementIssue = "Ninguna forma de AppendToTimeline metió el SRT en la pista de subtítulos. "
          + "Queda en el Media Pool para arrastrarlo a mano.";
        break;
      }

      /**
       * 4. Dónde cayó DE VERDAD **lo nuestro**.
       *
       * Aquí se medía sobre `colocacion.items`, que es la pista ENTERA. Mientras la pista tuvo que
       * estar vacía para colocar, las dos cosas coincidían y nadie notó la diferencia; al permitir
       * colocar sobre el trabajo del usuario —que es como él trabaja— la medida pasó a leer sus
       * cues. Con 481 suyos empezando en el fotograma 356, el `Math.min` daba 356, el plugin
       * concluía que Resolve había dejado el subtítulo tres horas y cuarto antes de lo pedido, y
       * **retiraba una colocación que podía estar perfecta**. El usuario veía «no importó nada».
       *
       * La compuerta de pista vacía no era sólo prudencia: era el supuesto del que esta medida
       * dependía sin decirlo. Quitarla obligaba a cambiarla, y esto es ese cambio.
       */
      const nuestros = await itemsAnadidos(timeline, indicePista, clavesPrevias);
      if (!nuestros || nuestros.length === 0) {
        resultado.placementIssue = `Se colocaron ${colocacion.cuantos} subtítulos en la pista ${indicePista}, pero no `
          + "se pudo distinguir cuáles son los nuevos entre los que ya había. No se mide dónde cayeron ni se "
          + "retiran —podrían estar bien y borrarlos sería tocar tu montaje—: compruébalo en la timeline.";
        break;
      }
      const { inicios, completa } = await leerIniciosDeItems(nuestros);
      const separaciones = await medirSeparaciones(nuestros, frameRate);
      log.info("separación entre cues, ya en la timeline", {
        medidas: separaciones.medidas,
        esperado: `${SEPARACION_ESPERADA_FOTOGRAMAS} fotogramas`,
        minimo: describeValue(separaciones.minimo),
        porDebajo: separaciones.cortas,
        huecos: separaciones.huecos.join(", ") || "(no se pudo medir ninguna)",
        frameRate,
        lectura: separaciones.medidas === 0
          ? "sin datos: no se leyeron dos cues seguidos"
          : separaciones.cortas > 0
            ? "la rejilla de fotogramas se comió separación: hay que cuantizar en fotogramas antes de escribir el SRT"
            : "la separación del compositor sobrevivió al redondeo"
      });
      const validos = inicios.filter((valor) => Number.isFinite(valor));
      const primerFotograma = validos.length > 0 ? Math.min(...validos) : Number.NaN;
      // Lo que se lee es dónde empezó el primer CUE, que es el punto de inserción más el hueco que
      // ese cue tiene dentro del archivo. Restarlo es lo que convierte una lectura en una medida.
      const aterrizaje = primerFotograma - msToFrames(primerCueMs, frameRate);
      const puntoInsercion = aterrizaje - msToFrames(offsetActual, frameRate);
      log.info(`colocación · intento ${intento}`, {
        forma: colocacion.forma,
        cues: colocacion.cuantos,
        muestra: `${validos.length} de ${nuestros.length} nuestros${completa ? "" : " (muestreada)"}`,
        yaHabia: colocacion.items.length - nuestros.length,
        // Separa «al final de la timeline» de «al final del contenido de la pista». Si el punto de
        // inserción coincide con esto, es lo segundo, y entonces una pista vacía lo arregla.
        finDeLaPista: describeValue(finDeLaPista),
        finDeLaTimeline: placement?.endFrameCrudo,
        inicios: inicios.slice(0, 4).map((valor) => describeValue(valor)).join(", "),
        ultimo: describeValue(inicios[inicios.length - 1]),
        primerFotograma: describeValue(primerFotograma),
        objetivo,
        aterrizaje,
        puntoInsercion,
        offsetSrtMs: offsetActual,
        marcas: describeMarks(marcasIniciales),
        cabezal: describeValue((await llamarResolve(timeline, "GetCurrentTimecode")).valor)
      });

      const plan = planPlacementCorrection({
        intento,
        maximoIntentos: MAXIMOS_INTENTOS_DE_COLOCACION,
        frameRate,
        objetivo,
        aterrizaje,
        offsetSrtMs: offsetActual,
        puntoInsercion,
        puntoInsercionPrevio,
        puedeMoverCabezal,
        cabezalObjetivo,
        inicioTimeline: minimoDeMarca
      });
      resultado.landedFrame = Number.isFinite(aterrizaje) ? aterrizaje : null;
      resultado.deltaFrames = plan.delta;
      resultado.placedCueCount = colocacion.cuantos;
      log.info(`veredicto de la colocación · intento ${intento}`, plan);

      if (plan.estado === "colocado") {
        resultado.placed = true;
        resultado.deltaLabel = "";
        resultado.placementIssue = "";
        break;
      }

      /**
       * No poder MEDIR no es lo mismo que estar mal colocado, y aquí la diferencia decide si se
       * borra el trabajo recién hecho.
       *
       * Si `GetStart()` no contestó, los cues pueden estar perfectamente puestos. Retirarlos
       * «por si acaso» sería tirar una colocación buena por una lectura fallida, así que se dejan
       * y se dice que hay que mirarlo. Lo que no se hace es cantar victoria.
       */
      if (!Number.isFinite(aterrizaje)) {
        resultado.placementIssue = `Se colocaron ${colocacion.cuantos} subtítulos en la pista ${indicePista}, pero `
          + "Resolve no dijo en qué fotograma quedaron, así que no se puede confirmar la posición. No se han "
          + "retirado —podrían estar bien—: compruébalo en la timeline.";
        break;
      }

      /**
       * 5. Mal colocado. Retirarlo o dejarlo ya no es la misma decisión en los dos casos.
       *
       * Retirar era lo correcto mientras se podía corregir y reintentar, y sigue siéndolo cuando el
       * bloque cae **dentro** del montaje: ahí estorba, se confunde con el trabajo del usuario y
       * dejarlo es lo que fue llenando la timeline de cues sueltos.
       *
       * Pero el caso real es el otro, y ya está medido: cae al **final de la timeline**, detrás de
       * todo, donde no se superpone a nada. Ahí retirarlo deja al usuario sin nada después de
       * esperar la transcripción entera, cuando lo que tiene delante son dieciséis cues correctos a
       * los que sólo les falta la posición — y moverlos son cuatro teclas, con precisión de
       * fotograma: seleccionarlos, Ctrl+X, llevar el cabezal al punto In y Ctrl+V. Eso es un
       * entregable; una timeline vacía y un mensaje, no.
       *
       * Se deja sólo si cae detrás de todo lo que hay, que es lo que lo hace inofensivo, y el panel
       * dice exactamente dónde está y qué hacer.
       */
      const finDeTodo = Math.max(
        Number(placement?.endFrameCrudo) || 0,
        Number(finDeLaPista) || 0
      );
      const caeDetrasDeTodo = Number.isFinite(aterrizaje) && finDeTodo > 0 && aterrizaje >= finDeTodo;
      if (caeDetrasDeTodo && plan.estado === "rendirse") {
        resultado.deltaLabel = describeFrameGap(plan.delta, frameRate);
        /**
         * Antes de conformarse con las cuatro teclas, la Ruta B: clonar la timeline por archivo con
         * los cues ya en su sitio. Si el clon se verifica, los cues sueltos se retiran del original
         * —queda limpio, de respaldo— y el panel anuncia la timeline nueva. Si algo del clonado no
         * cuadra, no pasa nada: los cues se quedan al final con las instrucciones, como siempre.
         */
        const clon = await clonarConCuesEnSuSitio({
          timeline, mediaPool, rutaB, aterrizaje, delta: plan.delta, cuantos: colocacion.cuantos
        });
        if (clon.ok) {
          const limpieza = await borrarLoColocado(
            timeline, indicePista, "los cues ya están en su sitio en la timeline clonada", nuestros
          );
          resultado.removedMisplaced += limpieza.borrados;
          resultado.landedInClone = true;
          resultado.cloneName = clon.nombre;
          resultado.landedFrame = clon.primerFotograma;
          resultado.deltaFrames = 0;
          resultado.placementIssue = "";
          log.info("Ruta B completada: timeline clonada con los cues en su sitio", {
            clon: clon.nombre,
            primerFotograma: clon.primerFotograma,
            retiradosDelOriginal: limpieza.borrados
          });
          break;
        }
        log.info("el clonado no se pudo completar; los cues quedan al final con las instrucciones", {
          motivo: clon.motivo
        });
        resultado.landedAtEnd = true;
        resultado.placementIssue = `Los ${colocacion.cuantos} subtítulos están en la pista ${indicePista}, pero al `
          + `final de la timeline (fotograma ${primerFotograma}) y no en el ${objetivo}: ${resultado.deltaLabel} `
          + "más tarde. Resolve pega los subtítulos al final y no deja elegir dónde. **Se han dejado ahí, detrás "
          + "de todo, porque no estorban a nada y moverlos son cuatro teclas:** selecciónalos, Ctrl+X, lleva el "
          + "cabezal a tu punto In y Ctrl+V. Si prefieres no tenerlos, Ctrl+Z."
          + (rutaB && clon && !clon.ok ? ` (El clonado automático tampoco pudo: ${clon.motivo}.)` : "");
        log.info("se dejan colocados al final: no estorban y moverlos es cuatro teclas", {
          pista: indicePista,
          cues: colocacion.cuantos,
          aterrizaje,
          finDeTodo,
          objetivo
        });
        break;
      }

      const retirada = await borrarLoColocado(timeline, indicePista, plan.motivo, nuestros);
      resultado.removedMisplaced += retirada.borrados;
      resultado.deltaLabel = describeFrameGap(plan.delta, frameRate);
      resultado.placementIssue = `Resolve dejó los subtítulos en el fotograma ${primerFotograma} en vez del `
        + `${objetivo} (${resultado.deltaLabel} ${plan.delta > 0 ? "más tarde" : "antes"}). ${plan.motivo}.`
        + (retirada.limpio ? " Se han quitado para no dejarlos mal puestos." : " No se pudieron quitar del todo.");

      if (plan.estado !== "reintentar" || !retirada.limpio) break;

      puntoInsercionPrevio = puntoInsercion;
      if (plan.via === "cabezal") {
        // El experimento de D-049: llevar el cabezal al sitio pedido, en Edit, y volver a medir. La
        // prueba de que se movió es RELEER, nunca el valor de retorno: ya mintió en esta misma API.
        const puesto = await llamarResolve(timeline, "SetCurrentTimecode", plan.cabezal);
        const quedo = describeValue((await llamarResolve(timeline, "GetCurrentTimecode")).valor);
        cabezalMovido = true;
        log.info("se lleva el cabezal al sitio pedido para volver a probar (página Edit)", {
          pedido: plan.cabezal,
          devuelto: puesto.ok ? describeValue(puesto.valor) : `lanzó (${errorText(puesto.error)})`,
          quedo,
          coincide: quedo === plan.cabezal
        });
        if (quedo !== plan.cabezal) {
          resultado.placementIssue += " Y el cabezal no se dejó llevar al sitio pedido, así que no queda nada "
            + "más que probar desde el plugin.";
          break;
        }
      } else {
        if (typeof pedirSrtDesplazado !== "function") {
          resultado.placementIssue += " No hay forma de pedirle a Sincro Studio un SRT desplazado, así que no se "
            + "puede corregir desde aquí.";
          break;
        }
        const desplazado = await pedirSrtDesplazado(plan.offsetMs).catch((error) => {
          log.error("no se pudo pedir el SRT desplazado", error);
          return null;
        });
        if (!desplazado?.srtPath) {
          resultado.placementIssue += " Sincro Studio no pudo entregar el SRT desplazado que hacía falta.";
          break;
        }
        rutaActual = desplazado.srtPath;
        offsetActual = plan.offsetMs;
        log.info("se reintenta con el SRT desplazado", { offsetMs: plan.offsetMs, ruta: path.basename(rutaActual) });
      }
    }
  } finally {
    /**
     * Pase lo que pase, las marcas del usuario acaban donde estaban.
     *
     * El plugin no las escribe para colocar. Pero colocar las borra —lo hace Resolve, no nosotros— y
     * eso encadenaba un desastre completo en la pasada siguiente: sin marcas, el render sale con
     * `SelectAllFrames: true`, el panel cae a «desde el cabezal» y el motor transcribe un trozo que
     * nadie pidió. El usuario lo vio entero y lo describió tal cual.
     *
     * Así que se comprueba, y si faltan se devuelven. No es lo mismo que escribirlas para colocar:
     * aquí se escribe **exactamente lo que él tenía**, sólo cuando ya no está, y se verifica
     * releyendo. Es la condición que él mismo puso.
     */
    if (cabezalMovido) {
      const vuelto = await llamarResolve(timeline, "SetCurrentTimecode", cabezalInicial);
      const quedo = describeValue((await llamarResolve(timeline, "GetCurrentTimecode")).valor);
      log.info("el cabezal vuelve donde estaba", {
        pedido: cabezalInicial,
        devuelto: vuelto.ok ? describeValue(vuelto.valor) : `lanzó (${errorText(vuelto.error)})`,
        quedo,
        coincide: quedo === cabezalInicial
      });
    }
    const comprobacion = await comprobarMarcasIntactas(timeline, marcasIniciales);
    let marcasBien = comprobacion.igual;
    if (!comprobacion.igual) {
      const devolucion = await devolverMarcas(timeline, marcasIniciales, comprobacion.marcas);
      marcasBien = devolucion.igual;
    }
    resultado.marksRestored = marcasBien;
    if (!marcasBien) {
      resultado.marksNote = `Colocar el subtítulo borró tus marcas In/Out y no se pudieron devolver a `
        + `${describeMarks(marcasIniciales)}. Vuelve a marcarlas antes de la siguiente pasada: sin ellas se `
        + "transcribe desde el cabezal hasta el final, que no es lo que quieres.";
    }
  }

  // Si no se pudo colocar, el que sirve para arrastrar a mano es el ABSOLUTO: soltado al principio
  // de la timeline, cada cue cae donde le toca. No hace falta cuando los cues quedaron puestos al
  // final: ahí lo que toca es moverlos, y un segundo clip en el Media Pool sólo despista.
  if (!resultado.placed && !resultado.landedAtEnd && srtAbsoluto && srtAbsoluto !== rutaActual) {
    resultado.imported = Boolean(await importarAlMediaPool(mediaPool, srtAbsoluto)) || resultado.imported;
  }
  log.info("resultado de la colocación", resultado);
  return resultado;
}

/**
 * El motor de colocación, atado a un registro concreto.
 *
 * **Por qué esto vive aquí y no en `plugins/resolve/main.js`.** `main.js` requiere `electron` y la
 * suite no puede cargarlo: por eso el render de audio estuvo meses roto sin que ninguna prueba lo
 * tocara, y por eso la colocación llevaba tres intentos fallidos del usuario sin que nada la
 * ejercitara. Aquí dentro no se importa nada de Electron y todo lo que habla con Resolve entra por
 * parámetro, así que `tests/resolve-placement.test.ts` puede ejecutar el algoritmo entero contra un
 * doble que simula cada hipótesis de punto de inserción. `main.js` sólo aporta el contexto.
 */
function createSubtitlePlacer(registro) {
  log = registro;
  return { colocarSrt };
}

module.exports = { createSubtitlePlacer, FORMAS_DE_COLOCAR, MAXIMOS_INTENTOS_DE_COLOCACION };
