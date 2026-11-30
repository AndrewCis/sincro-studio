"use strict";

const path = require("path");
const { mkdir, readFile: leerArchivo, stat: medirArchivo, writeFile: escribirArchivo } = require("fs/promises");
const { iniciosDeSubtitulos, moverCuesEnDrt } = require("./nle-drt.cjs");
const { createTitlePlacer, leerCuesDeSrt, NOMBRE_DE_LA_PISTA } = require("./nle-rotulos.cjs");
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
  backupTimelineName,
  CARPETA_DE_RESPALDOS,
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
 * **NUNCA se llama a `Insert…IntoTimeline`: hacen un INSERT con RIPPLE y mueven el montaje.**
 *
 * Medido en «Sincro test» el 19 de agosto de 2026. La prueba de concepto de los rótulos insertaba un
 * Text+ con `InsertFusionTitleIntoTimeline` y **el medio del usuario se corría un minuto a la
 * derecha en cada pasada**, exactamente la duración del tramo marcado:
 *
 * ```text
 * pasada A  marcas 5958-7415 · audio 1: de 5958 a 7416   ← marcas y medio, clavados
 * pasada B  marcas 7416-8873 · audio 1: de 7416 a 8874   ← todo +1458 fotogramas
 * ```
 *
 * Y explica entero el síntoma que reportó el usuario —«los subtítulos salen un minuto antes del
 * audio»—: dentro de una misma pasada, el rótulo se insertaba con ripple **antes** de colocar, el
 * medio se iba un minuto a la derecha, y los cues caían en el punto In de un audio que ya no estaba
 * ahí. No era un desajuste de coordenadas: el mapa demostró que el origen es 00:00:00:00 y que las
 * marcas coinciden con el medio al fotograma. Era esta llamada.
 *
 * `AppendToTimeline` con `recordFrame` **no** ripplea —es lo que usa AutoSubs— pero necesita un
 * `MediaPoolItem`, y un Text+ insertado no tiene ninguno. Si algún día se retoma la vía de los
 * rótulos, es por ahí: plantilla empaquetada al Media Pool. Por aquí no.
 */

/**
 * **Quitar la pista de subtítulos que creó el plugin, para que el respaldo quede como estaba.**
 *
 * Pedido por el usuario: un respaldo con algo nuevo dentro no es un respaldo. Cuando los cues acaban
 * en el clon, lo que el plugin metió en la original tiene que desaparecer entero — los cues ya se
 * retiran uno a uno por identidad, y esto se lleva lo único que quedaba: la pista vacía que se creó
 * al principio porque la timeline no tenía ninguna.
 *
 * **Sólo se borra si la creamos nosotros Y está vacía.** Una pista del usuario no se toca aunque
 * quede sin cues, y una pista con algo dentro tampoco: podría ser suyo. Se verifica releyendo el
 * número de pistas, porque el booleano de `DeleteTrack` no prueba nada.
 */
async function quitarLaPistaQueCreamos(timeline, indicePista, laCreamos) {
  if (!laCreamos) return { quitada: false, motivo: "la pista ya existía: no es nuestra" };
  const antes = await subtitleTracks(timeline);
  const destino = antes.find((pista) => pista.index === indicePista);
  if (!destino) return { quitada: false, motivo: "no se pudo leer la pista" };
  if (destino.itemCount !== 0) {
    return { quitada: false, motivo: `la pista tiene ${destino.itemCount} elemento(s): no se toca` };
  }
  const borrada = await llamarResolve(timeline, "DeleteTrack", "subtitle", indicePista);
  const despues = await subtitleTracks(timeline);
  const quitada = despues.length < antes.length;
  log.info("la pista de subtítulos que creó el plugin se retira", {
    pista: indicePista,
    pistasAntes: antes.length,
    pistasDespues: despues.length,
    quitada,
    devuelto: borrada.ok ? describeValue(borrada.valor) : `lanzó (${errorText(borrada.error)})`,
    porque: "un respaldo con algo nuevo dentro no es un respaldo"
  });
  return { quitada, motivo: quitada ? "" : "Resolve no la quitó" };
}

/** Cuántos «(2)», «(3)» se prueban antes de rendirse con el nombre del respaldo. */
const INTENTOS_DE_NOMBRE = 6;

/**
 * **Guardar la timeline vieja en su carpeta del Media Pool**, una sola para todas.
 *
 * Pedido por el usuario: subtitular varias veces no puede dejarle la raíz del Media Pool llena de
 * timelines viejas. La carpeta se crea la primera vez y después se reutiliza, y el movimiento se
 * comprueba releyendo el contenido de la carpeta —`MoveClips` devuelve un booleano que, como todos
 * los de Resolve, no prueba nada—.
 *
 * Si algo falla no pasa nada grave: la timeline se queda donde estaba, con su nombre de respaldo, y
 * queda dicho en el registro. Mover es orden, no seguridad.
 */
async function guardarEnCarpetaDeRespaldos(mediaPool, original) {
  if (!mediaPool || !original) return { ok: false, motivo: "sin Media Pool o sin timeline" };
  const item = (await llamarResolve(original, "GetMediaPoolItem")).valor;
  if (!item) return { ok: false, motivo: "la timeline no tiene elemento en el Media Pool" };

  const raizDelPool = (await llamarResolve(mediaPool, "GetRootFolder")).valor;
  if (!raizDelPool) return { ok: false, motivo: "no se pudo leer la raíz del Media Pool" };
  const subcarpetas = (await llamarResolve(raizDelPool, "GetSubFolderList")).valor;
  let carpeta = null;
  for (const candidata of Array.isArray(subcarpetas) ? subcarpetas : []) {
    const nombre = describeValue((await llamarResolve(candidata, "GetName")).valor);
    if (nombre === CARPETA_DE_RESPALDOS) { carpeta = candidata; break; }
  }
  if (!carpeta) {
    carpeta = (await llamarResolve(mediaPool, "AddSubFolder", raizDelPool, CARPETA_DE_RESPALDOS)).valor;
    log.info("carpeta de respaldos creada", { carpeta: CARPETA_DE_RESPALDOS, creada: Boolean(carpeta) });
  }
  if (!carpeta) return { ok: false, motivo: "no se pudo crear la carpeta de respaldos" };

  const movido = await llamarResolve(mediaPool, "MoveClips", [item], carpeta);
  const dentro = (await llamarResolve(carpeta, "GetClipList")).valor;
  const nombreDelItem = describeValue((await llamarResolve(item, "GetName")).valor);
  const nombresDentro = [];
  for (const clip of Array.isArray(dentro) ? dentro : []) {
    nombresDentro.push(describeValue((await llamarResolve(clip, "GetName")).valor));
  }
  const ok = nombresDentro.includes(nombreDelItem);
  log.info("timeline vieja guardada en su carpeta", {
    carpeta: CARPETA_DE_RESPALDOS,
    timeline: nombreDelItem,
    ok,
    dentro: nombresDentro.join(", ") || "(vacía)",
    devuelto: movido.ok ? describeValue(movido.valor) : `lanzó (${errorText(movido.error)})`
  });
  return { ok, motivo: ok ? "" : "Resolve no la movió a la carpeta" };
}

/**
 * **Intercambiar los nombres: el clon se queda con el de tu timeline y la original pasa a respaldo.**
 *
 * Es lo que convierte «te hemos hecho otra timeline» en «tu timeline ya tiene los subtítulos». El
 * montaje del clon es copia exacta del original y los cues están en su fotograma; lo único que
 * delataba que era otra cosa era el nombre de la pestaña.
 *
 * **El orden importa y no es intercambiable:** `SetName` exige nombre único, así que primero la
 * original libera el nombre y sólo entonces el clon puede tomarlo. Si la segunda mitad falla, se
 * deshace la primera: dejar la original renombrada y el clon con el nombre viejo sería el peor de
 * los mundos —dos timelines que no se llaman como ninguna de las dos debería—.
 *
 * Cada paso se verifica **releyendo el nombre**, porque el booleano de Resolve no prueba nada.
 */
async function intercambiarNombres({ proyecto, mediaPool, original, clon, nombreOriginal, ahora }) {
  if (!original || !clon || !nombreOriginal) return { ok: false, motivo: "faltan la timeline o su nombre" };
  let respaldo = "";
  for (let intento = 1; intento <= INTENTOS_DE_NOMBRE; intento += 1) {
    const candidato = backupTimelineName(nombreOriginal, ahora(), intento);
    await llamarResolve(original, "SetName", candidato);
    const quedo = describeValue((await llamarResolve(original, "GetName")).valor);
    if (quedo === candidato) { respaldo = candidato; break; }
  }
  if (!respaldo) {
    log.error("no se pudo renombrar la original", { nombreOriginal, consecuencia: "los nombres se quedan como estaban" });
    return { ok: false, motivo: "Resolve no aceptó renombrar la timeline original" };
  }

  await llamarResolve(clon, "SetName", nombreOriginal);
  const quedoElClon = describeValue((await llamarResolve(clon, "GetName")).valor);
  if (quedoElClon !== nombreOriginal) {
    // Vuelta atrás: la original recupera su nombre y nadie se queda a medias.
    await llamarResolve(original, "SetName", nombreOriginal);
    const vuelta = describeValue((await llamarResolve(original, "GetName")).valor);
    log.error("el clon no pudo tomar el nombre; se deshace el cambio", {
      pedido: nombreOriginal,
      quedoElClon,
      originalVuelveASer: vuelta
    });
    return { ok: false, motivo: "Resolve no dejó que el clon tomara el nombre de tu timeline" };
  }

  await guardarEnCarpetaDeRespaldos(mediaPool, original);
  log.info("nombres intercambiados", {
    tuTimelineAhoraEs: nombreOriginal,
    respaldo,
    lectura: "para el usuario, su timeline es la que quedó subtitulada; la de antes está debajo, intacta"
  });
  return { ok: true, nombre: nombreOriginal, respaldo };
}

/**
 * Poner una timeline como la activa del proyecto, y **comprobarlo releyendo el nombre**.
 *
 * Hace falta porque `ImportTimelineFromFile` deja la secuencia activa donde le parece —medido: tras
 * importar el clon, `DeleteClips` sobre la original devolvía `false` sin tocar nada y
 * `SetCurrentTimecode` lanzaba «No timeline sequence found»—. Sin volver a la original, la limpieza
 * de los cues mal colocados **no ocurría**, y cada pasada dejaba otros quince en el montaje.
 *
 * El booleano de Resolve no cuenta como prueba, así que se relee el nombre de la timeline activa.
 */
async function ponerTimelineActiva(proyecto, objetivo, motivo) {
  if (!proyecto || !objetivo) return { ok: false, motivo: "no hay proyecto o timeline a la que volver" };
  const pedida = describeValue((await llamarResolve(objetivo, "GetName")).valor);
  const puesta = await llamarResolve(proyecto, "SetCurrentTimeline", objetivo);
  const activa = (await llamarResolve(proyecto, "GetCurrentTimeline")).valor;
  const quedo = describeValue((await llamarResolve(activa, "GetName")).valor);
  const ok = quedo === pedida;
  log.info(`timeline activa · ${motivo}`, {
    pedida,
    quedo,
    ok,
    devuelto: puesta.ok ? describeValue(puesta.valor) : `lanzó (${errorText(puesta.error)})`
  });
  return { ok, pedida, quedo };
}

/**
 * **El mapa de coordenadas de la timeline. Sólo lectura.**
 *
 * Existe por el desajuste medido el 19 de agosto de 2026 en «Sincro test»: el usuario marcó sobre
 * el audio, la transcripción salió llena de texto —o sea que el render capturó el audio de verdad—
 * y sin embargo los cues aparecieron **un minuto antes**, pegados justo delante del clip. Con las
 * marcas que devuelve la API cuadrando con donde caen los cues, el que sobra es el origen: no hay
 * ninguna garantía de que `GetMarkInOut`, `GetStart` de un item y el `<Start>` del DRT cuenten los
 * fotogramas desde el mismo cero.
 *
 * Así que se dejan de suponer y se anotan todos juntos: el timecode de inicio, el primer y último
 * fotograma que declara la timeline, las marcas crudas, y **dónde empieza de verdad el medio** en
 * cada pista. Si el clip de audio empieza en un fotograma y la marca dice otro, la diferencia es
 * exactamente el error, y deja de ser una teoría.
 */
async function mapaDeCoordenadas(timeline) {
  const leer = async (metodo, ...argumentos) => describeValue((await llamarResolve(timeline, metodo, ...argumentos)).valor);
  const medios = [];
  for (const tipo of ["video", "audio"]) {
    const cuantas = Number((await llamarResolve(timeline, "GetTrackCount", tipo)).valor);
    if (!Number.isFinite(cuantas)) continue;
    for (let indice = 1; indice <= cuantas; indice += 1) {
      const lista = await llamarResolve(timeline, "GetItemListInTrack", tipo, indice);
      const items = Array.isArray(lista.valor) ? lista.valor : [];
      if (items.length === 0) continue;
      const primero = items[0];
      const ultimo = items[items.length - 1];
      medios.push(`${tipo} ${indice}: ${items.length} clip(s), de `
        + `${describeValue((await llamarResolve(primero, "GetStart")).valor)} a `
        + `${describeValue((await llamarResolve(ultimo, "GetEnd")).valor)}`);
    }
  }
  return {
    inicioTimecode: await leer("GetStartTimecode"),
    inicioFotograma: await leer("GetStartFrame"),
    finFotograma: await leer("GetEndFrame"),
    cadencia: await leer("GetSetting", "timelineFrameRate"),
    cabezal: await leer("GetCurrentTimecode"),
    marcasCrudas: describeValue((await llamarResolve(timeline, "GetMarkInOut")).valor),
    dondeEstaElMedio: medios.join(" · ") || "(ninguna pista con clips)",
    paraQue: "si el medio empieza en un fotograma y la marca dice otro, esa diferencia ES el error"
  };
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
/**
 * **¿Da el plugin acceso a la API de Fusion entera, por `resolve.Fusion()`?** Sólo lectura.
 *
 * Es la puerta que se nos había pasado. El README del scripting lo dice en la clase Resolve:
 * «Fusion() --> Fusion # Returns the Fusion object. Starting point for Fusion scripts», y más
 * arriba: «a notable scriptable object above is fusion — it allows access to all existing Fusion
 * scripting functionality». Si ese objeto llega hasta aquí, `SetInput` llega con él, y la vía de los
 * rótulos no necesita ningún script aparte: se hace desde el propio panel.
 *
 * Lo medido hasta ahora es que la herramienta que sale de `GetFusionCompByIndex(1)` **no** expone
 * `SetInput`. Puede que por ahí llegue recortada y por `Fusion()` llegue entera; puede que no. Esto
 * lo pregunta sin crear ni modificar nada: pide el objeto y enumera lo que trae.
 */
async function sondearFusionCompleta(resolve) {
  const fusion = (await llamarResolve(resolve, "Fusion")).valor;
  if (!fusion) return { alcanzable: false, nota: "resolve.Fusion() no devolvió nada desde el plugin" };
  /**
   * **Enumerar no es preguntar.** Corregido el 20 de agosto de 2026.
   *
   * La primera versión de esta sonda sólo listaba claves, vio `IFusion_CreateComp` y se dio por
   * satisfecha. Pero los objetos del puente son intermediarios: lo que exponen al enumerar no tiene
   * por qué ser lo que responden al llamar, ni al revés. La lista que salió —`AskQuit`, `ShowConsole`,
   * `NewScript`, `__Login`— es la de la **aplicación** Fusion, no la del objeto de scripting que trae
   * `GetCurrentComp`. Así que aquí se llama de verdad, y sólo a cosas que no crean nada.
   */
  const intentos = {};
  for (const metodo of ["GetCurrentComp", "GetCompList", "GetVersion", "GetAttrs"]) {
    const salida = await llamarResolve(fusion, metodo);
    intentos[metodo] = salida.ok
      ? (salida.valor ? `contesta · ${describeValue(salida.valor).slice(0, 120)}` : "contesta vacío")
      : `NO CONTESTA (${errorText(salida.error)})`;
  }
  /**
   * **`IResolve_GetAppScriptObject`, con el registro escrito por delante.**
   *
   * Es el nombre que más promete de toda la lista: «dame el objeto de scripting de la aplicación».
   * Si de ahí sale el `fusion` de verdad —el que trae `GetCurrentComp`—, la vía de los rótulos se
   * hace desde el panel y no hace falta ningún script aparte.
   *
   * Va con la línea escrita ANTES de llamar porque es una llamada nativa que nadie ha probado, y ya
   * hubo dos SIGABRT en este mismo puente (D-056). Si Resolve se cae aquí, el registro dirá dónde.
   */
  log.info("SONDA · ahora se llama a IResolve_GetAppScriptObject (nunca probada)");
  const app = await llamarResolve(fusion, "IResolve_GetAppScriptObject");
  const delObjeto = {};
  if (app.ok && app.valor) {
    delObjeto.metodos = clavesDe(app.valor).join(", ").slice(0, 900);
    for (const metodo of ["GetCurrentComp", "GetCompList"]) {
      const salida = await llamarResolve(app.valor, metodo);
      delObjeto[metodo] = salida.ok
        ? (salida.valor ? `contesta · ${describeValue(salida.valor).slice(0, 120)}` : "contesta vacío")
        : `NO CONTESTA (${errorText(salida.error)})`;
    }
  } else {
    delObjeto.nota = app.ok ? "contesta vacío" : `NO CONTESTA (${errorText(app.error)})`;
  }
  log.info("SONDA · IResolve_GetAppScriptObject sobrevivió", delObjeto);

  return {
    alcanzable: true,
    llamadas: intentos,
    objetoDeScripting: delObjeto,
    metodos: clavesDe(fusion).join(", ").slice(0, 1_400) || "(no expone nada enumerable)",
    lectura: "lo que vale es `llamadas` y `objetoDeScripting`: si alguno trae GetCurrentComp, la API"
      + " de composiciones llega al panel y los rótulos son construibles sin script aparte"
  };
}

async function sondearFusion(timeline, proyecto) {
  /**
   * **Se pregunta clip por clip y se apunta qué contestó cada uno.** Corregido el 20 de agosto de 2026.
   *
   * La versión anterior filtraba por `GetFusionCompCount() > 0` y, si nadie pasaba el filtro, decía
   * «ningún clip con composición de Fusion». Eso mezclaba dos respuestas **opuestas**: que el clip no
   * tenga composición, y que el puente no traiga el método —`llamarResolve` devuelve entonces un error
   * y `Number(undefined)` es `NaN`, que tampoco es `> 0`—. El usuario puso un Text+ en la pista de
   * vídeo 2, el registro lo vio («video 2: 1 clip(s)») y la sonda siguió diciendo que no había a quién
   * preguntar. Una sonda que confunde «no hay» con «no sé» no es una sonda.
   *
   * Ahora se pide la composición **siempre**, sin filtrar por la cuenta, y el inventario dice de cada
   * clip qué respondió cada método. Sigue siendo sólo lectura: no inserta, no mueve y no borra nada.
   */
  const TOPE_DE_CLIPS = 60;
  const cuantas = Number((await llamarResolve(timeline, "GetTrackCount", "video")).valor);
  /**
   * **El inventario se agrupa por respuesta, y las pistas de arriba van enteras.**
   *
   * La primera versión listaba los doce primeros clips y los cortaba ahí. En la timeline del usuario
   * la pista 1 tiene veintisiete trozos del mismo montaje que contestan todos lo mismo, así que los
   * doce se gastaban en repetir la misma línea y **el único clip interesante —el de la pista 2— se
   * quedaba fuera del recorte**. Justo el que había que mirar. Ahora las respuestas iguales se juntan
   * con su cuenta, y todo lo que no está en la pista 1 se lista aparte y sin recortar: los rótulos
   * caen arriba, nunca en la pista del montaje.
   */
  const porRespuesta = new Map();
  const pistasDeArriba = [];
  let conFusion = null;
  let comp = null;
  let dondeEstaba = 0;
  let mirados = 0;

  for (let indice = 1; indice <= (Number.isFinite(cuantas) ? cuantas : 0); indice += 1) {
    const lista = await llamarResolve(timeline, "GetItemListInTrack", "video", indice);
    for (const item of Array.isArray(lista.valor) ? lista.valor : []) {
      if (mirados >= TOPE_DE_CLIPS) break;
      mirados += 1;
      const nombre = describeValue((await llamarResolve(item, "GetName")).valor).slice(0, 40);
      const cuenta = await llamarResolve(item, "GetFusionCompCount");
      const porIndice = await llamarResolve(item, "GetFusionCompByIndex", 1);
      const respuesta = `cuenta ${leerRespuesta(cuenta)} · comp ${leerRespuesta(porIndice)}`;
      const grupo = porRespuesta.get(respuesta) ?? { cuantos: 0, pistas: new Set(), ejemplos: [] };
      grupo.cuantos += 1;
      grupo.pistas.add(indice);
      if (grupo.ejemplos.length < 3) grupo.ejemplos.push(nombre);
      porRespuesta.set(respuesta, grupo);
      if (indice > 1) pistasDeArriba.push(`pista ${indice} · «${nombre}» · ${respuesta}`);
      if (!conFusion && porIndice.ok && porIndice.valor) {
        conFusion = item;
        comp = porIndice.valor;
        dondeEstaba = indice;
      }
    }
  }

  const inventario = [...porRespuesta.entries()].map(([respuesta, grupo]) => ({
    respuesta,
    cuantos: grupo.cuantos,
    pistas: [...grupo.pistas].join(","),
    ejemplos: grupo.ejemplos.join(" · ")
  }));

  if (!conFusion) {
    return {
      alcanzable: null,
      clipsMirados: mirados,
      // Distingue tres cosas que la primera versión mezclaba: no hay, no sé, y Resolve dice que no.
      inventario,
      // Donde caerían los rótulos. Sin recortar, porque aquí es donde está la respuesta.
      pistasPorEncimaDeLa1: pistasDeArriba.length > 0 ? pistasDeArriba : "(vacías: no hay nada encima del montaje)",
      lectura: mirados === 0
        ? "no hay ni un clip en las pistas de vídeo: la sonda no tenía a quién preguntar"
        : "MÉTODO AUSENTE significa que el puente no trae Fusion y la vía está cerrada; «Resolve dice"
          + " que no» o «contesta vacío» significan que el método SÍ está y que ese clip no es un"
          + " rótulo: falta poner un Text+ en una pista de vídeo"
    };
  }

  // La herramienta, por los dos caminos que da Fusion: por identificador y por lista filtrada.
  const porId = await llamarResolve(comp, "FindToolByID", "TextPlus");
  const porLista = await llamarResolve(comp, "GetToolList", false, "TextPlus");
  const herramienta = porId.valor || primeraDe(porLista.valor);
  const informe = {
    alcanzable: true,
    pista: dondeEstaba,
    clipsMirados: mirados,
    clip: describeValue((await llamarResolve(conFusion, "GetName")).valor),
    metodosDeLaComposicion: clavesDeTodo(comp).join(", ").slice(0, 1_200),
    FindToolByID: porId.ok ? (porId.valor ? "devuelve herramienta" : "contesta vacío") : `NO CONTESTA (${errorText(porId.error)})`,
    GetToolList: porLista.ok ? (primeraDe(porLista.valor) ? "devuelve herramienta" : "contesta vacío") : `NO CONTESTA (${errorText(porLista.error)})`,
    herramienta: Boolean(herramienta),
    // Lo que el objeto expone DE VERDAD, que es la pregunta entera: no se adivinan nombres.
    // La cadena ENTERA de prototipos: la Text+ sólo enseña `UpdateWordAnimation` en el primer escalón.
    metodosDeLaHerramienta: herramienta ? clavesDeTodo(herramienta).join(", ").slice(0, 800) : "(no hay herramienta)",
    tieneSetInput: Boolean(herramienta && typeof herramienta.SetInput === "function")
  };

  /**
   * **Y en el proyecto de pruebas, se INTENTA escribir.** Es la única pregunta que queda para que los
   * rótulos existan, y responderla mirando no basta: `SetInput` puede estar y no pegar. Sólo en
   * «Sincro test», porque esto cambia el texto de un rótulo que ya existe, y en el proyecto real del
   * usuario eso sería trabajo suyo.
   *
   * Se intenta **aunque `tieneSetInput` sea falso**: enumerar no es preguntar, y un objeto del puente
   * puede responder a un método que no aparece al enumerarlo. La única prueba es llamar y releer.
   */
  /**
   * **¿Tiene el Text+ un `MediaPoolItem`? Re-medido, y esta vez llamando.**
   *
   * D-057 concluyó que no lo tiene. Pero esa conclusión salió del mismo método que dio por muerto a
   * `SetInput`: mirar si algo existe en vez de pedírselo. Y esta respuesta decide la vía entera — con
   * `MediaPoolItem` los quinientos cues van en una sola llamada a `AppendToTimeline`, y sin él hay
   * que insertarlos uno a uno con un método que ripplea el montaje (D-058).
   *
   * Sólo lectura: preguntar por el origen de un clip no mueve nada.
   */
  const enElMediaPool = await llamarSinMirar(conFusion, "GetMediaPoolItem");
  informe.plantilla = {
    GetMediaPoolItem: enElMediaPool.ok
      ? (enElMediaPool.valor ? "DEVUELVE elemento del Media Pool" : "contesta vacío")
      : `no contesta (${errorText(enElMediaPool.error)})`,
    nombre: enElMediaPool.valor
      ? describeValue((await llamarSinMirar(enElMediaPool.valor, "GetName")).valor)
      : "(no hay)",
    metodosDelClip: clavesDeTodo(conFusion).join(", ").slice(0, 600),
    lectura: enElMediaPool.valor
      ? "CON plantilla: los cues se colocan en UNA llamada a AppendToTimeline, que no ripplea"
      : "sin plantilla hay que insertarlos de uno en uno, y ese método mueve el montaje (D-058)"
  };

  const nombreDelProyecto = describeValue((await llamarResolve(proyecto, "GetName")).valor);
  if (herramienta && nombreDelProyecto.trim().toLowerCase() === "sincro test") {
    // Sin tildes ni comillas: el texto viaja dentro de un guion de Fusion en uno de los tres caminos.
    informe.escribir = await intentarEscribir(comp, herramienta, "Sincro prueba de escritura");
  }
  return informe;
}

/**
 * La sonda, en una frase para el panel. Se dice **qué falta**, no cómo se midió.
 */
function notaDeLaSonda(sonda) {
  if (!sonda || sonda.alcanzable === true) {
    return sonda?.escribir?.pego
      ? "Y buenas noticias: el texto del rótulo SE PUEDE escribir desde el panel."
      : "Encontré un rótulo con composición de Fusion, pero el texto todavía no se le queda escrito.";
  }
  if (sonda.clipsMirados === 0) return "No hay ningún clip en las pistas de vídeo a quien preguntar.";
  const texto = JSON.stringify(sonda.inventario ?? "");
  if (texto.includes("MÉTODO AUSENTE")) {
    return "Y ya lo sé seguro: este puente no trae la API de Fusion, así que los rótulos no se pueden "
      + "construir desde el panel.";
  }
  return `Miré los ${sonda.clipsMirados} clips de tus pistas de vídeo y ninguno es un rótulo. Para que `
    + "pueda medir lo que falta, arrastra un Text+ (Effects > Titles > Text+) a una pista de vídeo y "
    + "vuelve a darle.";
}

/**
 * **Llama sin comprobar antes que el método se vea.**
 *
 * `llamarResolve` rechaza lo que no sea `typeof === "function"`, y eso está bien para el código de
 * producción: evita reventar contra versiones viejas de Resolve. Pero para medir es justo lo que no
 * se puede hacer, porque el 20 de agosto de 2026 quedó demostrado que en este puente **enumerar no
 * es preguntar**: la herramienta Text+ sólo deja ver `UpdateWordAnimation` al enumerarla, y de ahí
 * no se sigue que `SetInput` no responda. La única prueba es llamar y ver qué pasa.
 */
async function llamarSinMirar(objeto, metodo, ...argumentos) {
  try {
    return { ok: true, valor: await objeto[metodo](...argumentos), error: null };
  } catch (error) {
    return { ok: false, valor: undefined, error };
  }
}

/** Las claves de un objeto y de TODA su cadena de prototipos, no sólo el primer escalón. */
function clavesDeTodo(objeto) {
  const nombres = new Set();
  try {
    for (const clave in objeto) nombres.add(clave);
    let capa = objeto;
    while (capa && capa !== Object.prototype) {
      for (const clave of Object.getOwnPropertyNames(capa)) nombres.add(clave);
      capa = Object.getPrototypeOf(capa);
    }
  } catch {
    return ["(no se pudo enumerar)"];
  }
  nombres.delete("constructor");
  return [...nombres].sort();
}

/**
 * **Las tres maneras de escribirle el texto a un Text+, probadas una a una y releyendo.**
 *
 * Medido el 20 de agosto de 2026: la composición de Fusion llega entera al plugin —`AddTool`,
 * `FindTool`, `FindToolByID`, `Execute`, `GetToolList`…— y `FindToolByID("TextPlus")` devuelve la
 * herramienta. Lo que no llega es `SetInput` sobre ella: enumerada sólo enseña
 * `UpdateWordAnimation`. Así que se intenta por los tres caminos que Fusion ofrece, del más suave
 * al más bruto, y cada uno se comprueba **releyendo**, porque un booleano de Resolve no prueba nada.
 *
 * Cada intento deja su línea en el registro **antes** de ejecutarse: `Execute` mete un script dentro
 * de Fusion y en este puente ya hubo dos SIGABRT (D-056). Si Resolve se cae, se sabrá en cuál.
 */
async function intentarEscribir(comp, herramienta, texto) {
  const leer = async () => {
    const porGet = await llamarSinMirar(herramienta, "GetInput", "StyledText");
    if (porGet.ok && porGet.valor !== null && porGet.valor !== undefined) return describeValue(porGet.valor);
    try {
      const directo = herramienta.StyledText;
      return directo === null || directo === undefined ? "(no se pudo leer)" : describeValue(directo);
    } catch {
      return "(no se pudo leer)";
    }
  };

  const antes = await leer();
  const intentos = [];
  const guionDeFusion = "local t = comp:FindToolByID('TextPlus') if t then t.StyledText = '" + texto + "' end";
  const caminos = [
    { nombre: "SetInput sobre la herramienta", hacer: () => herramienta.SetInput("StyledText", texto) },
    { nombre: "la entrada como propiedad", hacer: () => { herramienta.StyledText = texto; return true; } },
    { nombre: "comp.Execute con un guion de Fusion", hacer: () => comp.Execute(guionDeFusion) }
  ];

  /**
   * **`Lock` y `Unlock` alrededor de todo, que es como Fusion pide que se le toque desde fuera.**
   *
   * Puesto el 20 de agosto de 2026 con el síntoma del usuario en la mano: después de una pasada, su
   * timeline **parecía** desplazada y el cabezal caía desfasado del ratón exactamente esa misma
   * cantidad; al cambiar de timeline y volver, ni una cosa ni la otra. Y el registro lo confirma:
   * las posiciones del medio son idénticas fotograma a fotograma en las seis pasadas. **No se movió
   * nada**: lo que se quedó viejo fue la vista.
   *
   * Cambiarle una entrada a una composición sin avisar deja a la interfaz repintando sobre un estado
   * que ya no es. `Lock()` es justo para eso —congela el repintado mientras dura el cambio— y
   * `Unlock()` lo devuelve; entre medias, `StartUndo`/`EndUndo` dejan el cambio como UN paso de
   * deshacer en vez de como un salto sin retorno. Es lo que hace AutoSubs y lo que documenta Fusion.
   *
   * El `Unlock` va en `finally`: dejar la composición bloqueada sería mucho peor que el desfase que
   * esto viene a arreglar.
   */
  await llamarSinMirar(comp, "Lock");
  await llamarSinMirar(comp, "StartUndo", "Sincro · sonda de escritura");
  try {
    for (const camino of caminos) {
      log.info(`SONDA · ahora se intenta escribir por «${camino.nombre}»`);
      let devuelto;
      try {
        devuelto = describeValue(await camino.hacer());
      } catch (error) {
        devuelto = `lanzó (${errorText(error)})`;
      }
      const despues = await leer();
      const pego = despues === texto;
      intentos.push({ camino: camino.nombre, devuelto, despues, pego });
      log.info("SONDA · ese intento sobrevivió", intentos[intentos.length - 1]);
      if (pego) break;
    }
  } finally {
    await llamarSinMirar(comp, "EndUndo", true);
    await llamarSinMirar(comp, "Unlock");
    // Y se le pide a Fusion que repinte, que es la mitad que faltaba del desfase.
    await llamarSinMirar(comp, "UpdateViews");
  }

  const acertado = intentos.find((intento) => intento.pego);
  return {
    antes,
    intentos,
    pego: Boolean(acertado),
    porDonde: acertado ? acertado.camino : "(ninguno)",
    lectura: acertado
      ? `SE PUEDE ESCRIBIR por «${acertado.camino}»: la vía de los rótulos es construible desde el panel`
      : "ninguno de los tres caminos escribió: sin esto los rótulos saldrían vacíos"
  };
}

/**
 * Cómo se lee lo que devolvió una llamada del puente. **Son tres respuestas, no dos.**
 *
 * Medido el 20 de agosto de 2026: `GetFusionCompByIndex` SÍ existe en el Workflow Integration, y
 * para un clip de vídeo normal contesta `Error response (errorStr:Unable to get Fusion compositions
 * for item) (errorCode:6)`. Eso no es que falte el método —el método contestó—: es Resolve diciendo
 * que ese clip no tiene composición. Llamarlo «no contesta» habría cerrado en falso la vía de los
 * rótulos justo cuando la medición decía que está abierta.
 */
function leerRespuesta(salida) {
  // `0` es una respuesta, no un vacío: `GetFusionCompCount` contesta cero para un clip normal y eso
  // es información. Sólo `null`/`undefined` son «no vino nada».
  if (salida.ok) {
    return salida.valor === null || salida.valor === undefined
      ? "contesta vacío"
      : describeValue(salida.valor).slice(0, 40);
  }
  const texto = errorText(salida.error);
  return texto.includes("no existe en esta versión")
    ? "MÉTODO AUSENTE en el puente"
    : `Resolve dice que no · ${texto.slice(0, 90)}`;
}

/** El primer valor de lo que Fusion devuelve como tabla: llega como objeto con claves «1», «2»… */
function primeraDe(tabla) {
  if (!tabla || typeof tabla !== "object") return null;
  for (const clave of Object.keys(tabla)) return tabla[clave];
  return null;
}

/** Lo que un objeto del puente expone de verdad, propias y heredadas. */
function clavesDe(objeto) {
  const nombres = new Set();
  try {
    for (const clave in objeto) nombres.add(clave);
    for (const clave of Object.getOwnPropertyNames(Object.getPrototypeOf(objeto) ?? {})) nombres.add(clave);
  } catch {
    return ["(no se pudo enumerar)"];
  }
  nombres.delete("constructor");
  return [...nombres].sort();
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
  return { ok: true, nombre: nombreReal === "undefined" ? nombreDelClon : nombreReal, primerFotograma: objetivos[0], timeline: clon };
}

async function colocarSrt(contexto, peticion) {
  const {
    srtAbsoluto,
    srtRelativo,
    primerCueMs = 0,
    placement,
    pedirSrtDesplazado = null,
    rutaB = null,
    placementMode = "subtitles"
  } = peticion;
  const { resolve, timeline, mediaPool, project: proyecto = null } = contexto;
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

  // Las sondas van ANTES de cualquier salida temprana: el modo rótulos es justo el que necesita
  // saber si Fusion deja escribir, y era el único que no lo medía por salir antes de preguntarlo.
  // Viabilidad de la vía de los rótulos Text+, medida sin insertar nada (ver `sondearFusion`).
  log.info("MAPA · de dónde sale cada fotograma", await mapaDeCoordenadas(timeline));
  const sondaDeFusion = await sondearFusion(timeline, proyecto);
  log.info("SONDA · ¿se alcanza Fusion desde el plugin?", sondaDeFusion);
  log.info("SONDA · ¿y la API de Fusion ENTERA, por resolve.Fusion()?", await sondearFusionCompleta(resolve));

  /**
   * **Modo rótulos: no se toca la timeline.**
   *
   * El usuario eligió rótulos Text+ precisamente para que **no se duplique** su timeline. Colocar
   * como subtítulos «mientras tanto» hace lo contrario de lo que pidió: le clona la timeline, le
   * cambia los nombres y le mueve la pestaña. Así que mientras los rótulos no estén, esta vía
   * entrega el SRT al Media Pool y **deja el montaje exactamente como estaba**.
   *
   * Lo que falta para que los rótulos existan está medido y es una sola cosa: escribir el texto de
   * cada uno. Ver D-061 y la sonda de Fusion.
   */
  if (placementMode === "titles") {
    const item = mediaPool ? await importarAlMediaPool(mediaPool, srtAbsoluto) : null;

    /**
     * **Los rótulos se colocan de verdad, y la medición va dentro.**
     *
     * Hasta el 20 de agosto de 2026 esta rama sólo medía y salía sin tocar nada, porque faltaba
     * saber si al Text+ se le podía escribir el texto. Ya está medido que sí (D-068), así que
     * ahora coloca. Lo que NO está medido es que `AppendToTimeline` con `recordFrame` respete el
     * fotograma **desde este puente** —eso sólo está leído de AutoSubs, que corre en otro
     * contexto—, y por eso el motor coloca el primero, relee dónde cayó, y si falla lo retira y
     * para. La sonda no es una pasada aparte: es el primer rótulo de la pasada buena.
     *
     * Si no se puede colocar, se cae al comportamiento de antes: el SRT queda en el Media Pool,
     * la timeline intacta, y el panel dice qué faltó. Nunca se coloca «mientras tanto» en la pista
     * de subtítulos: eso clonaría su timeline, que es justo lo que eligió evitar.
     */
    const cuesDeLosRotulos = leerCuesDeSrt(srtRelativo || srtAbsoluto);
    const rotulos = await colocadorDeRotulos.colocarRotulos({ timeline, mediaPool }, {
      cues: cuesDeLosRotulos,
      frameRate,
      desdeElFotograma: Number.isFinite(Number(placement?.targetFrame)) ? Number(placement.targetFrame) : null,
      avisar: typeof peticion.avisar === "function" ? peticion.avisar : null
    });
    if (rotulos.ok) {
      log.info("modo rótulos: colocados en su fotograma, sin clonar y sin mover nada", {
        colocados: rotulos.colocados,
        escritos: rotulos.escritos,
        pista: rotulos.pista,
        primerFotograma: rotulos.primerFotograma,
        plantilla: rotulos.origenDeLaPlantilla
      });
      return {
        imported: Boolean(item),
        subtitleTrackReady: false,
        placed: true,
        titlesPlaced: rotulos.colocados,
        titlesWritten: rotulos.escritos,
        titlesTrackName: NOMBRE_DE_LA_PISTA,
        titlesFailures: rotulos.fallos,
        trackIndex: rotulos.pista,
        trackCreated: true,
        targetFrame: rotulos.primerFotograma,
        requestedMode: "titles",
        /**
         * **Sin marcas In/Out, el punto de partida es el cabezal — y eso hay que decirlo.**
         *
         * Puesto el 20 de agosto de 2026 con el caso del usuario delante: una pasada suya salió sin
         * marcas, así que el tramo empezó en el fotograma 8174 —donde tenía el cabezal— y su material
         * empieza en el 7416. Los rótulos cayeron exactos, pero setecientos cincuenta fotogramas
         * después del principio, y el trozo de antes no llegó a transcribirse. Él lo describió como
         * «aparece con un delay al inicio» y «partes del inicio no se generan», y se pasó una pasada
         * creyendo que el fallo era de los rótulos.
         *
         * El plugin no puede adivinar si eso es lo que quería. Lo que sí puede es no callárselo.
         */
        sinMarcas: Boolean(markState(marcasIniciales)?.vacio),
        titlesPending: false,
        placementIssue: "",
        marksRestored: true,
        marksNote: ""
      };
    }

    log.info("modo rótulos: no se pudo colocar; la timeline queda intacta", {
      motivo: rotulos.motivo,
      cues: cuesDeLosRotulos.length,
      srtEnElMediaPool: Boolean(item)
    });
    return {
      imported: Boolean(item),
      subtitleTrackReady: false,
      placed: false,
      trackIndex: null,
      trackCreated: false,
      requestedMode: "titles",
      titlesPending: true,
      /**
       * **Lo que la sonda averiguó, dicho en el panel.** Puesto el 20 de agosto de 2026.
       *
       * El veredicto vivía sólo en el registro, así que cada pasada del usuario terminaba igual —«no
       * se colocó nada»— tanto si faltaba un Text+ que poner como si la vía estaba cerrada del todo.
       * Dos situaciones opuestas con la misma pantalla: una se arregla arrastrando un rótulo y la
       * otra no se arregla. Ahora lo dice el panel y no hace falta abrir ningún archivo.
       */
      /**
       * Lo que dijo el motor manda **si llegó a intentarlo**; si no había ni un cue que colocar, el
       * motor no midió nada y su motivo —«no hay ningún subtítulo que colocar»— taparía lo que sí
       * averiguó la sonda. Un mensaje que llega antes no es un mensaje mejor.
       */
      titlesProbeNote: (cuesDeLosRotulos.length > 0 && rotulos.motivo) || notaDeLaSonda(sondaDeFusion),
      placementIssue: "",
      marksRestored: true,
      marksNote: ""
    };
  }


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
    /**
     * Qué pidió el usuario en «Cómo colocar». Se devuelve para poder decirle, al terminar, que los
     * rótulos todavía no están —y no dejarle creyendo que los tiene—.
     */
    requestedMode: placementMode,
    /** Cómo quedó la original tras el intercambio de nombres. Vacío si no se intercambiaron. */
    backupName: "",
    /** Si el respaldo quedó **exactamente como estaba**: sin cues nuestros y sin pistas nuestras. */
    backupClean: false,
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
          /**
           * **Volver a la original antes de limpiar.** Importar el clon cambia la secuencia activa,
           * y con otra activa `DeleteClips` devuelve `false` y no borra nada: así se quedaron quince
           * cues sueltos en la timeline del usuario en cada pasada del 19 de agosto de 2026.
           */
          await ponerTimelineActiva(proyecto, timeline, "para limpiar los cues mal colocados");
          const limpieza = await borrarLoColocado(
            timeline, indicePista, "los cues ya están en su sitio en la timeline clonada", nuestros
          );
          if (!limpieza.limpio) {
            log.error("la limpieza del original no quedó completa", {
              pedidos: nuestros.length,
              borrados: limpieza.borrados,
              consecuencia: "quedan cues sueltos en la timeline original; se dice en el panel"
            });
            resultado.placementIssue = `Los subtítulos están en «${clon.nombre}». En la original quedaron `
              + `${nuestros.length - limpieza.borrados} cues sueltos al final que no se pudieron retirar: `
              + "bórralos tú o deshaz con Ctrl+Z.";
          }
          // Y lo último que el plugin metió en la original: la pista que creó al empezar.
          const pista = await quitarLaPistaQueCreamos(timeline, indicePista, pistaCreada);
          resultado.backupClean = limpieza.limpio && (pista.quitada || !pistaCreada);

          /**
           * Y los nombres se intercambian: el clon pasa a llamarse como su timeline y la original
           * queda como respaldo. Pedido por el usuario el 19 de agosto de 2026 con el clon ya
           * funcionando: lo único que delataba que era «otra» timeline era el nombre.
           */
          const nombres = await intercambiarNombres({
            proyecto,
            mediaPool,
            original: timeline,
            clon: clon.timeline,
            nombreOriginal: rutaB?.timelineName,
            ahora: peticion?.ahora ?? (() => new Date())
          });
          if (nombres.ok) {
            resultado.cloneName = nombres.nombre;
            resultado.backupName = nombres.respaldo;
          }
          // Y se le deja donde están los subtítulos, que es a lo que venía.
          if (clon.timeline) await ponerTimelineActiva(proyecto, clon.timeline, "el usuario acaba en el clon");
          resultado.removedMisplaced += limpieza.borrados;
          resultado.landedInClone = true;
          /**
           * El nombre que tiene la copia AHORA. Con los nombres intercambiados es el de la timeline
           * del usuario; aquí se pisaba con el de antes del intercambio y el panel decía «Es tu
           * timeline» nombrando «… · subtitulada», una timeline que ya no existe con ese nombre.
           * Visto dentro de Resolve el 29 de noviembre de 2026.
           */
          resultado.cloneName = nombres.ok ? nombres.nombre : clon.nombre;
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
/** El motor de rótulos, con el mismo registro. Se instancia en `createSubtitlePlacer`. */
let colocadorDeRotulos = null;

function createSubtitlePlacer(registro) {
  log = registro;
  colocadorDeRotulos = createTitlePlacer(registro);
  return { colocarSrt };
}

module.exports = { createSubtitlePlacer, FORMAS_DE_COLOCAR, MAXIMOS_INTENTOS_DE_COLOCACION };
