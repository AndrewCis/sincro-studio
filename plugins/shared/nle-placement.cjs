"use strict";

const path = require("path");
const {
  chooseSubtitleTrack,
  collectionEntries,
  describeFrameGap,
  describeMarks,
  describeValue,
  markClearAttempts,
  markRange,
  markState,
  marksEqual,
  msToFrames,
  planMarkRestore,
  planPlacementCorrection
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
 * Quita las marcas probando las formas documentadas, y **comprueba leyendo** cuál funcionó.
 *
 * El valor de retorno no vale como prueba —ya se midió que esta misma llamada lanza en vez de
 * devolver `false`—, así que la única fuente de verdad es releer `GetMarkInOut()` después de cada
 * intento. Si la primera forma ya deja la timeline sin marcas no se prueban las demás.
 */
async function limpiarMarcas(timeline) {
  const intentos = [];
  for (const variante of markClearAttempts()) {
    const llamada = await llamarResolve(timeline, "ClearMarkInOut", ...variante.argumentos);
    const despues = await leerMarcas(timeline);
    intentos.push(
      `${variante.etiqueta} → ${llamada.ok ? describeValue(llamada.valor) : `lanzó (${errorText(llamada.error)})`}`
      + ` · quedó ${despues.ok ? describeMarks(despues.marcas) : `sin poder leer (${errorText(despues.error)})`}`
    );
    if (despues.ok && markState(despues.marcas).vacio) return { limpio: true, intentos };
  }
  return { limpio: false, intentos };
}

async function ponerMarcas(timeline, rango, tipo = "all") {
  const llamada = await llamarResolve(timeline, "SetMarkInOut", rango.in, rango.out, tipo);
  const despues = await leerMarcas(timeline);
  log.info("marcas puestas por el plugin", {
    pedido: `${tipo} ${rango.in}-${rango.out}`,
    devuelto: llamada.ok ? describeValue(llamada.valor) : `lanzó (${errorText(llamada.error)})`,
    quedo: despues.ok ? describeMarks(despues.marcas) : `sin poder leer (${errorText(despues.error)})`
  });
  return { ok: llamada.ok, marcas: despues.marcas };
}

/**
 * Devuelve las marcas exactamente como estaban, y dice si lo consiguió.
 *
 * El tramo lo marcó el usuario a mano: perderlo por una operación nuestra es peor que no colocar el
 * subtítulo. Y como quitar marcas puede fallar de verdad —está medido—, la comprobación final es
 * releer y comparar, no el booleano de `SetMarkInOut`, que ya devolvió `true` mientras el usuario
 * veía desaparecer sus marcas.
 */
async function restaurarMarcas(timeline, previo) {
  const pasos = [];
  for (const paso of planMarkRestore(previo)) {
    if (paso.accion === "clear") {
      const limpieza = await limpiarMarcas(timeline);
      pasos.push(`clear → ${limpieza.limpio ? "sin marcas" : "NO se pudo"}`, ...limpieza.intentos.map((linea) => `  ${linea}`));
      continue;
    }
    const puesta = await llamarResolve(timeline, "SetMarkInOut", paso.in, paso.out, paso.tipo);
    pasos.push(`set ${paso.tipo} ${paso.in}-${paso.out} → ${puesta.ok ? describeValue(puesta.valor) : `lanzó (${errorText(puesta.error)})`}`);
  }
  const final = await leerMarcas(timeline);
  const igual = final.ok && marksEqual(final.marcas, previo);
  log.info("marcas In/Out tras restaurar", {
    antes: describeMarks(previo),
    ahora: final.ok ? describeMarks(final.marcas) : `no se pudo leer (${errorText(final.error)})`,
    igual,
    pasos
  });
  return { igual, marcas: final.marcas };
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
async function colocarSrt(contexto, peticion) {
  const { srtAbsoluto, srtRelativo, primerCueMs = 0, placement, pedirSrtDesplazado = null } = peticion;
  const { resolve, timeline, mediaPool } = contexto;
  const frameRate = Number(placement?.frameRate) || 24;

  const pagina = describeValue((await llamarResolve(resolve, "GetCurrentPage")).valor);
  const lecturaInicial = await leerMarcas(timeline);
  const marcasIniciales = lecturaInicial.marcas;
  /**
   * ¿Se pueden mover las marcas del usuario, sabiendo que hay que devolverlas exactamente?
   *
   * La versión anterior contestaba que **no, nunca**, y era demasiado gruesa. El fallo medido es
   * concreto: `ClearMarkInOut` lanza «Clearing marks failed» en este equipo. Escribir marcas sí
   * funciona —`SetMarkInOut` devolvió `true` y la relectura lo confirmó—. Así que la pregunta no es
   * si tocarlas, sino si **restaurarlas necesita borrarlas**, y eso lo contesta `planMarkRestore`
   * sin adivinar nada: con marcas puestas y el mismo rango en vídeo y audio —el caso del usuario—
   * la restauración es un solo `SetMarkInOut` con los valores originales, y no hay ningún borrado
   * por medio. Sin marcas previas, en cambio, devolver la timeline a como estaba exige borrarlas, y
   * ahí se sigue sin tocar nada.
   *
   * Importa porque era el único mecanismo que quedaba para mover el punto de inserción. Con esto
   * apagado, la corrección por marcas se planificaba y no se ejecutaba: el intento siguiente repetía
   * exactamente el anterior, el plugin lo leía como «insertó igual con marcas distintas» —que era
   * falso, las marcas nunca cambiaron— y concluía en firme algo que no había comprobado, después de
   * colocar y retirar dieciséis cues por segunda vez para nada.
   */
  const restauracionPrevista = planMarkRestore(marcasIniciales);
  const puedeTocarMarcas = lecturaInicial.ok && !restauracionPrevista.some((paso) => paso.accion === "clear");
  log.info(
    puedeTocarMarcas
      ? "las marcas del usuario se pueden mover: devolverlas no necesita ClearMarkInOut"
      : "las marcas In/Out no se tocan: devolverlas exigiría ClearMarkInOut, que falla en este equipo",
    {
      marcasDetectadas: describeMarks(marcasIniciales),
      lecturaOk: lecturaInicial.ok,
      restauracion: restauracionPrevista.map((paso) => paso.accion).join(" + ")
    }
  );
  const objetivo = Number(placement?.targetFrame);
  log.info("estado antes de colocar", {
    pagina,
    marcas: describeMarks(marcasIniciales),
    marcasLegibles: puedeTocarMarcas,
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

  // Las marcas se piensan en el espacio de `GetMarkInOut()`, y el objetivo en el de `GetStart()`.
  // Los dos pueden diferir en el fotograma de inicio de la timeline; una RESTA entre fotogramas vale
  // igual en los dos, que es lo único que necesita la corrección.
  const duracion = Number(placement?.rangeDurationFrames) > 0
    ? Number(placement.rangeDurationFrames)
    : Math.max(1, msToFrames(5_000, frameRate));
  const marcasObjetivo = { in: Number(placement?.offsetFrames) || 0, out: (Number(placement?.offsetFrames) || 0) + duracion - 1 };
  const minimoDeMarca = placement?.targetFrameInterpretacion === "absoluta" ? Number(placement?.startFrame) || 0 : 0;
  const formas = FORMAS_DE_COLOCAR.filter((forma) => forma.usaPista || pistas.length <= 1);

  let rutaActual = srtRelativo || srtAbsoluto;
  let offsetActual = 0;
  let marcasActuales = markRange(marcasIniciales);
  let puntoInsercionPrevio = null;
  /** Sólo se restaura lo que se tocó: cada escritura sobre las marcas es una ocasión de perderlas. */
  let marcasTocadas = false;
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
    placementIssue: "",
    marksRestored: true,
    marksNote: ""
  };

  try {
    for (let intento = 1; intento <= MAXIMOS_INTENTOS_DE_COLOCACION; intento += 1) {
      // Foto de la pista ANTES de tocar nada. Es lo que permite retirar exactamente lo que este
      // intento añada sin rozar los cues del usuario, incluso en una pista con trabajo suyo dentro.
      const clavesPrevias = await clavesDePista(timeline, indicePista);
      // 1. Las marcas donde va el subtítulo. Si el usuario ya las tenía ahí no se tocan: cada
      //    escritura es una oportunidad de perderlas, y la suya ya está en el sitio correcto.
      if (!marcasActuales || marcasActuales.in !== marcasObjetivo.in || marcasActuales.out !== marcasObjetivo.out) {
        if (puedeTocarMarcas) {
          marcasTocadas = true;
          const puestas = await ponerMarcas(timeline, marcasObjetivo);
          marcasActuales = markRange(puestas.marcas) || marcasObjetivo;
        } else {
          log.info("las marcas se quedan donde están: no se podrían devolver a como estaban", {
            restauracion: restauracionPrevista.map((paso) => paso.accion).join(" + "),
            error: lecturaInicial.ok ? undefined : errorText(lecturaInicial.error)
          });
        }
      } else {
        log.info("las marcas del usuario ya están donde va el subtítulo; no se tocan", {
          rango: `${marcasActuales.in}-${marcasActuales.out}`
        });
      }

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
      resultado.imported = resultado.imported || Boolean(item);
      if (!item) {
        resultado.placementIssue = "Resolve no pudo importar el SRT al Media Pool.";
        break;
      }

      // 3. Colocar y contar.
      const colocacion = await anadirALaTimeline({
        timeline, mediaPool, item, indicePista, recordFrame: objetivo, formas
      });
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
        marcas: marcasActuales ? `${marcasActuales.in}-${marcasActuales.out}` : "sin marcas"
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
        marcas: marcasActuales,
        puedeMoverMarcas: puedeTocarMarcas,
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

      // 5. Mal colocado: se retira en el acto. Dejarlo puesto es lo que llena la timeline de basura.
      const retirada = await borrarLoColocado(timeline, indicePista, plan.motivo, nuestros);
      resultado.removedMisplaced += retirada.borrados;
      resultado.deltaLabel = describeFrameGap(plan.delta, frameRate);
      resultado.placementIssue = `Resolve dejó los subtítulos en el fotograma ${primerFotograma} en vez del `
        + `${objetivo} (${resultado.deltaLabel} ${plan.delta > 0 ? "más tarde" : "antes"}). ${plan.motivo}.`
        + (retirada.limpio ? " Se han quitado para no dejarlos mal puestos." : " No se pudieron quitar del todo.");

      if (plan.estado !== "reintentar" || !retirada.limpio) break;

      puntoInsercionPrevio = puntoInsercion;
      if (plan.via === "marcas") {
        marcasObjetivo.in = plan.marcas.in;
        marcasObjetivo.out = plan.marcas.out;
        marcasActuales = null; // Fuerza la escritura en la vuelta siguiente.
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
    // Pase lo que pase: las marcas vuelven a como estaban, o se dice que no se pudo. Y si no se
    // tocaron —el caso normal, porque el usuario ya las tenía donde va el subtítulo— no se escribe
    // nada: la mejor forma de no perderlas es no haberlas movido.
    const restauracion = marcasTocadas
      ? await restaurarMarcas(timeline, marcasIniciales)
      : { igual: true, marcas: marcasIniciales };
    if (!marcasTocadas) log.info("las marcas In/Out no se tocaron en ningún momento");
    resultado.marksRestored = restauracion.igual;
    if (!restauracion.igual) {
      resultado.marksNote = markState(marcasIniciales).vacio
        ? "El plugin puso marcas In/Out para colocar el subtítulo y Resolve no dejó quitarlas: bórralas tú con "
          + "Alt+I y Alt+O."
        : `Las marcas In/Out no volvieron a como estaban (${describeMarks(marcasIniciales)}). Vuelve a marcarlas.`;
    }
  }

  // Si no se pudo colocar, el que sirve para arrastrar a mano es el ABSOLUTO: soltado al principio
  // de la timeline, cada cue cae donde le toca.
  if (!resultado.placed && srtAbsoluto && srtAbsoluto !== rutaActual) {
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
