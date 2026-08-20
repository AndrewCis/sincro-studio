"use strict";

const DIALOGUE_PATTERNS = [
  /\b(?:dialog|dialogue|di[aá]logo|dx)\b/iu,
  /\b(?:voice|voz|vo|voiceover|locuci[oó]n|narraci[oó]n|narration)\b/iu,
  /\b(?:boom|lav|lavalier|mic|micro|entrevista|interview|speech)\b/iu
];

const MUSIC_PATTERNS = [
  /\b(?:music|m[uú]sica|mx|score|song|tema|banda|soundtrack)\b/iu
];

const EFFECT_PATTERNS = [
  /\b(?:sfx|fx|efecto|effects?|foley|ambience|ambiente|room tone|wild track)\b/iu
];

function classifyTrackName(name) {
  const normalized = String(name || "").trim();
  if (DIALOGUE_PATTERNS.some((pattern) => pattern.test(normalized))) return "dialogue";
  if (MUSIC_PATTERNS.some((pattern) => pattern.test(normalized))) return "music";
  if (EFFECT_PATTERNS.some((pattern) => pattern.test(normalized))) return "effects";
  return "unknown";
}

function recommendTrackSelection(tracks) {
  const available = tracks.filter((track) => track.enabled !== false && Number(track.itemCount || 0) > 0);
  const dialogue = available.filter((track) => classifyTrackName(track.name) === "dialogue");
  if (dialogue.length > 0) return dialogue.map((track) => track.index);
  const neutral = available.filter((track) => classifyTrackName(track.name) === "unknown");
  if (neutral.length > 0) return neutral.map((track) => track.index);
  return available.slice(0, 1).map((track) => track.index);
}

/** El sufijo que este plugin le pone a una timeline clonada. Un solo sitio, para poder quitarlo. */
const SUFIJO_SUBTITULADA = " · subtitulada";

/**
 * La carpeta del Media Pool donde se guardan las timelines que quedan de respaldo.
 *
 * Una sola para todas, pedido por el usuario: subtitular varias veces no puede llenarle la raíz del
 * Media Pool de timelines viejas. Se crea la primera vez y después se reutiliza.
 */
const CARPETA_DE_RESPALDOS = "Respaldos de timelines";

/**
 * El sello de fecha y hora del respaldo: `2026-08-19 02-40`.
 *
 * Ordena solo —año, mes, día, hora— y no lleva dos puntos, que en un nombre de timeline se leen
 * como timecode y confunden. Se pasa la fecha por parámetro para que esto sea una función pura y
 * la prueba no dependa del reloj de quien la corra.
 */
function backupStamp(fecha) {
  const dos = (numero) => String(numero).padStart(2, "0");
  const cuando = fecha instanceof Date && !Number.isNaN(fecha.getTime()) ? fecha : new Date(0);
  return `${cuando.getFullYear()}-${dos(cuando.getMonth() + 1)}-${dos(cuando.getDate())}`
    + ` ${dos(cuando.getHours())}-${dos(cuando.getMinutes())}`;
}

/**
 * Cómo se llama la timeline ORIGINAL cuando el clon le quita el nombre.
 *
 * El clon nace con los cues en su fotograma y la original queda de respaldo. Intercambiar los
 * nombres es lo que hace que, para el usuario, sea **su** timeline la que acabó subtitulada: la
 * pestaña se llama igual que antes. La original no se borra ni se toca por dentro; cambia de nombre
 * —con la fecha y la hora, para saber cuál es cuál cuando haya varios— y se guarda en su carpeta.
 *
 * `SetName` de Resolve **exige que el nombre sea único** y devuelve false si no lo es. Con fecha y
 * hora el choque es improbable, pero dos pasadas en el mismo minuto lo consiguen, así que queda el
 * contador: quien decide si un nombre está libre es el llamante, que es quien puede preguntar.
 */
function backupTimelineName(nombre, fecha, intento = 1) {
  const base = `${timelineBaseName(nombre)} · respaldo ${backupStamp(fecha)}`;
  return intento <= 1 ? base : `${base} (${intento})`;
}

/**
 * El nombre base de una timeline, sin los sufijos que este plugin le haya puesto antes.
 *
 * Sin esto, subtitular un clon daría «Patio tuerca · subtitulada · subtitulada», y a la tercera
 * tanda el nombre sería impresentable. El usuario lo anticipó antes de que ocurriera.
 *
 * Se quitan **todos** los sufijos acumulados, no sólo el último: un proyecto que ya venía con dos
 * pegados —de una versión anterior que no los limpiaba— tiene que poder volver a su nombre real.
 */
function timelineBaseName(nombre) {
  let base = String(nombre ?? "").trim();
  while (base.toLowerCase().endsWith(SUFIJO_SUBTITULADA.toLowerCase())) {
    base = base.slice(0, -SUFIJO_SUBTITULADA.length).trim();
  }
  return base || "Timeline";
}

/** Cómo se llamará el clon de una timeline. Un solo sitio: el archivo y la timeline usan lo mismo. */
function subtitledTimelineName(nombre) {
  return `${timelineBaseName(nombre)}${SUFIJO_SUBTITULADA}`;
}

function sanitizeTimelineName(value) {
  const cleaned = String(value || "Timeline")
    .replace(/[<>:"/\\|?*\u0000-\u001f]/gu, "-")
    .replace(/\s+/gu, " ")
    .replace(/[ .]+$/gu, "")
    .trim();
  return (cleaned || "Timeline").slice(0, 120);
}

function trackRoleLabel(role, language) {
  const labels = {
    es: { dialogue: "Voz", music: "Música", effects: "Efectos", unknown: "Audio" },
    en: { dialogue: "Voice", music: "Music", effects: "Effects", unknown: "Audio" }
  };
  return (labels[language] || labels.es)[role] || labels.es.unknown;
}

function selectDictionaryValue(dictionary, pattern) {
  const entry = Object.entries(dictionary || {}).find(([key, value]) =>
    pattern.test(String(key)) || pattern.test(String(value))
  );
  return entry ? String(entry[1]) : null;
}

function timecodeToFrames(timecode, frameRate) {
  const match = /^(\d{2,}):([0-5]\d):([0-5]\d)([:;])(\d{2})$/u.exec(String(timecode || ""));
  const fps = Number(frameRate);
  if (!match || !Number.isFinite(fps) || fps <= 0) throw new Error("Timecode o frame rate no válido.");
  const nominalFps = Math.round(fps);
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  const seconds = Number(match[3]);
  const frames = Number(match[5]);
  if (frames >= nominalFps) throw new Error("El frame del timecode supera el frame rate.");
  let totalFrames = ((hours * 60 + minutes) * 60 + seconds) * nominalFps + frames;
  if (match[4] === ";") {
    const isDropFrameRate = Math.abs(fps - 29.97) < 0.02 || Math.abs(fps - 59.94) < 0.02;
    if (!isDropFrameRate) throw new Error("El timecode drop-frame no coincide con el frame rate.");
    const dropFrames = Math.round(nominalFps * 0.066666);
    const totalMinutes = hours * 60 + minutes;
    totalFrames -= dropFrames * (totalMinutes - Math.floor(totalMinutes / 10));
  }
  return totalFrames;
}

/**
 * El inverso exacto de `timecodeToFrames`, para poder decirle a Resolve dónde poner el cabezal.
 *
 * `SetCurrentTimecode` acepta un timecode, no un número de fotograma, así que hace falta el camino
 * de vuelta. Y tiene que ser el inverso **exacto**: un fotograma de diferencia al convertir es un
 * fotograma de diferencia en el subtítulo, y toda la corrección se juega ahí. La prueba que lo
 * defiende es de ida y vuelta sobre miles de valores, incluidas las tasas drop-frame, donde el
 * redondeo ingenuo se desvía y no se nota hasta pasada una hora de timeline.
 */
function framesToTimecode(totalFrames, frameRate, dropFrame = false) {
  const fps = Number(frameRate);
  const numero = Math.round(Number(totalFrames));
  if (!Number.isFinite(fps) || fps <= 0 || !Number.isFinite(numero) || numero < 0) {
    throw new Error("Fotograma o frame rate no válido.");
  }
  const nominalFps = Math.round(fps);
  let frames = numero;
  if (dropFrame) {
    const esTasaDrop = Math.abs(fps - 29.97) < 0.02 || Math.abs(fps - 59.94) < 0.02;
    if (!esTasaDrop) throw new Error("El timecode drop-frame no coincide con el frame rate.");
    // Se deshace el descuento sumando los fotogramas que la numeración drop-frame se salta: nueve
    // minutos de cada diez llevan `dropFrames` menos, y el décimo no lleva ninguno.
    const dropFrames = Math.round(nominalFps * 0.066666);
    const porDiezMinutos = nominalFps * 600 - 9 * dropFrames;
    const porMinuto = nominalFps * 60 - dropFrames;
    const decenas = Math.floor(numero / porDiezMinutos);
    const resto = numero % porDiezMinutos;
    frames = numero + dropFrames * 9 * decenas
      + (resto >= dropFrames ? dropFrames * Math.floor((resto - dropFrames) / porMinuto) : 0);
  }
  const fotograma = frames % nominalFps;
  const totalSegundos = Math.floor(frames / nominalFps);
  const segundos = totalSegundos % 60;
  const minutos = Math.floor(totalSegundos / 60) % 60;
  const horas = Math.floor(totalSegundos / 3600);
  const dosDigitos = (valor) => String(valor).padStart(2, "0");
  return `${dosDigitos(horas)}:${dosDigitos(minutos)}:${dosDigitos(segundos)}${dropFrame ? ";" : ":"}${dosDigitos(fotograma)}`;
}

/** ¿Este timecode está escrito en drop-frame? Lo dice el separador antes de los fotogramas. */
function isDropFrameTimecode(timecode) {
  return /^\d{2,}:[0-5]\d:[0-5]\d;\d{2}$/u.test(String(timecode || ""));
}

/* ------------------------------------------------------------------------------------------------
 * La tasa exacta. Es un error pequeño, y se dice de qué tamaño es exactamente.
 *
 * `GetSetting("timelineFrameRate")` devuelve la cadena «23.976», pero Resolve trabaja a 24000/1001 =
 * 23,976023976… Dividir por la cadena redondeada arrastra un error proporcional a la posición:
 *
 *     285857 fotogramas ÷ 23.976      → 11 922 631 ms
 *     285857 fotogramas ÷ 24000/1001  → 11 922 619 ms
 *
 * **12 ms —0,29 fotogramas— en un punto de entrada a 3 h 18 min.** Ni de lejos explica el subtítulo
 * que aparecía a 6 h 38 min; esa causa era otra (ver `importSrt`). Queda escrito con su tamaño real
 * porque el informe que motivó el arreglo decía «casi 6 fotogramas», y sale de dividir mal: 11 922
 * 865 ms no es 285857/23,976. Se corrige igualmente —cuesta cero y crece con la duración— pero un
 * arreglo no puede venderse por más de lo que es.
 *
 * Sólo se corrigen las tasas NTSC, y sólo cuando la diferencia es menor que 0,01: 24 dista 0,024 de
 * 23,976, así que una timeline a 24 exactos no se toca. `timecodeToFrames` sigue usando la tasa
 * NOMINAL redondeada a propósito —el timecode cuenta fotogramas enteros, no tiempo— y por eso no
 * comparte esta función.
 * ---------------------------------------------------------------------------------------------- */

/** Nominales cuyas variantes NTSC existen: 23,976 · 29,97 · 47,952 · 59,94 · 119,88. */
const NTSC_NOMINAL_RATES = [24, 30, 48, 60, 120];

function exactFrameRate(rate) {
  const valor = Number(rate);
  if (!Number.isFinite(valor) || valor <= 0) return Number.NaN;
  for (const nominal of NTSC_NOMINAL_RATES) {
    const exacta = nominal * 1000 / 1001;
    if (Math.abs(valor - exacta) < 0.01) return exacta;
  }
  return valor;
}

function framesToMs(frames, frameRate) {
  const fps = exactFrameRate(frameRate);
  const total = Number(frames);
  if (!Number.isFinite(fps) || fps <= 0 || !Number.isFinite(total)) throw new Error("Frame rate o fotograma no válido.");
  return Math.round(total * 1_000 / fps);
}

function msToFrames(milliseconds, frameRate) {
  const fps = exactFrameRate(frameRate);
  const total = Number(milliseconds);
  if (!Number.isFinite(fps) || fps <= 0 || !Number.isFinite(total)) throw new Error("Frame rate o milisegundos no válidos.");
  return Math.round(total * fps / 1_000);
}

function timecodeOffsetMs(startTimecode, currentTimecode, frameRate) {
  const frameOffset = timecodeToFrames(currentTimecode, frameRate) - timecodeToFrames(startTimecode, frameRate);
  return Math.max(0, framesToMs(frameOffset, frameRate));
}

/**
 * Convierte en pares clave/valor lo que devuelva Resolve, **sea lo que sea**.
 *
 * `Object.entries` era la única lectura, y sobre cualquier cosa que no sea un objeto plano devuelve
 * la lista vacía **sin lanzar**. Ése es exactamente el fallo observado: «No se pudo configurar la
 * salida WAV» sin un solo intento listado, es decir, la colección de formatos no se pudo recorrer y
 * el código lo interpretó como «Resolve no tiene WAV».
 *
 * No es una hipótesis gratuita: Resolve 20.1 cambió a APIs asíncronas basadas en promesas y su
 * registro de cambios menciona «improved handling of large lists and data collections», así que la
 * forma de estas colecciones es justo lo que esa versión tocó. En vez de apostar por una, se
 * aceptan las cuatro plausibles —objeto, `Map`, lista de pares y lista de cadenas— porque el coste
 * de admitirlas todas es menor que el de acertar.
 */
function collectionEntries(value) {
  if (!value) return [];
  if (value instanceof Map) return [...value.entries()].map(([key, item]) => [String(key), String(item)]);
  if (Array.isArray(value)) {
    return value.map((item, index) => (
      Array.isArray(item) && item.length >= 2
        ? [String(item[0]), String(item[1])]
        : [String(index), String(item)]
    ));
  }
  if (typeof value === "object") {
    const own = Object.entries(value);
    if (own.length > 0) return own.map(([key, item]) => [String(key), String(item)]);
    // Un objeto envuelto por el puente nativo puede no tener propiedades propias enumerables y sí
    // heredarlas; `Object.entries` las ignora y `for...in` no.
    const inherited = [];
    for (const key in value) {
      const item = value[key];
      if (typeof item !== "function") inherited.push([String(key), String(item)]);
    }
    return inherited;
  }
  return [];
}

/** Qué llegó, para el registro: sin esto un fallo de forma es indistinguible de una lista vacía. */
function describeCollection(value) {
  if (value === null || value === undefined) return String(value);
  if (value instanceof Map) return `Map(${value.size})`;
  if (Array.isArray(value)) return `Array(${value.length})`;
  return `${typeof value}:${value?.constructor?.name ?? "sin constructor"}`;
}

function dictionaryCandidates(dictionary, pattern, includeAll = false) {
  const entries = collectionEntries(dictionary);
  const matching = entries.filter(([key, value]) => pattern.test(String(key)) || pattern.test(String(value)));
  const selected = matching.length > 0 ? matching : (includeAll ? entries : []);
  return [...new Set(selected.flatMap(([key, value]) => [String(value), String(key)]))];
}

/**
 * El rango In/Out de una timeline de Resolve, o null si no hay marcas utilizables.
 *
 * `GetMarkInOut()` agrupa por tipo y **omite las claves que no están puestas**:
 * `{video: {in: 0, out: 134}, audio: {in: 0, out: 134}}`, o `{}` si no hay ninguna. Se prefiere la
 * de audio porque lo que se va a renderizar son pistas de diálogo; si sólo hay marca de vídeo se usa
 * ésa, que es la que el usuario ve en pantalla y la que espera que mande.
 *
 * Un rango invertido o vacío se descarta en vez de corregirse: renderizar un tramo que el usuario no
 * marcó es peor que caer al comportamiento del cabezal, y arreglarlo en silencio escondería una
 * marca mal puesta.
 */
function markRange(marks) {
  if (!marks || typeof marks !== "object") return null;
  for (const tipo of ["audio", "video"]) {
    const rango = marks[tipo];
    if (!rango || typeof rango !== "object") continue;
    const entrada = Number(rango.in);
    const salida = Number(rango.out);
    if (!Number.isInteger(entrada) || !Number.isInteger(salida)) continue;
    if (entrada < 0 || salida <= entrada) continue;
    return { in: entrada, out: salida };
  }
  return null;
}

/* ------------------------------------------------------------------------------------------------
 * Las marcas In/Out son trabajo del usuario. Todo lo de aquí existe para devolverlas EXACTAMENTE
 * como estaban, y para saber cuándo no se pudo.
 *
 * **Medido el 16 de agosto de 2026 en el registro del plugin, no deducido:** `ClearMarkInOut("all")`
 * no devolvió `false`; **lanzó**:
 *
 *     Error: ClearMarkInOut: Error response (errorStr:Clearing marks failed) (errorCode:3)
 *
 * El `limpiado:false` del registro salía del `.catch()`, no de Resolve. Es decir: quitar las marcas
 * puede fallar de verdad, y un plugin que las quita para trabajar tiene que contar con no poder
 * devolver el estado «sin marcas». Por eso `markState` conserva los dos tipos por separado en vez de
 * colapsarlos como hace `markRange`: restaurar bien exige saber si había marca de vídeo, de audio o
 * de las dos.
 * ---------------------------------------------------------------------------------------------- */

/** El diccionario de `GetMarkInOut()` normalizado, sin juzgar si el rango es utilizable. */
function markState(marks) {
  const leer = (valor) => {
    if (!valor || typeof valor !== "object") return null;
    const entrada = Number(valor.in);
    const salida = Number(valor.out);
    if (!Number.isInteger(entrada) || !Number.isInteger(salida)) return null;
    return { in: entrada, out: salida };
  };
  const fuente = marks && typeof marks === "object" ? marks : {};
  const video = leer(fuente.video);
  const audio = leer(fuente.audio);
  return { video, audio, vacio: !video && !audio };
}

function sameRange(izquierda, derecha) {
  if (!izquierda || !derecha) return izquierda === derecha || (!izquierda && !derecha);
  return izquierda.in === derecha.in && izquierda.out === derecha.out;
}

/** ¿Están las marcas como estaban? Se usa para comprobar la restauración leyendo, no creyendo. */
function marksEqual(izquierda, derecha) {
  const a = markState(izquierda);
  const b = markState(derecha);
  return sameRange(a.video, b.video) && sameRange(a.audio, b.audio);
}

/** Las marcas, para el registro. Un `{}` y un fallo de lectura no pueden parecer lo mismo. */
function describeMarks(marks) {
  if (marks === null || marks === undefined) return describeValue(marks);
  const estado = markState(marks);
  if (estado.vacio) return "sin marcas";
  return [
    estado.video ? `vídeo ${estado.video.in}-${estado.video.out}` : null,
    estado.audio ? `audio ${estado.audio.in}-${estado.audio.out}` : null
  ].filter(Boolean).join(" · ");
}

/**
 * **Aquí no hay nada para escribir marcas, y es a propósito.**
 *
 * Hubo un `planMarkRestore` y un `markClearAttempts`: el plugin ponía marcas para colocar el
 * subtítulo y las devolvía después. Se midió que `ClearMarkInOut` **lanza** en el equipo real
 * —«Error response (errorStr:Clearing marks failed) (errorCode:3)»—, así que la devolución podía
 * fallar y dejarle al usuario unas marcas que él nunca puso. Y el tramo marcado es trabajo suyo.
 *
 * Lo zanjó él: las marcas se quedan donde las dejó, en todos los casos, y siguen siendo la
 * referencia de qué tramo se transcribe. Las dos funciones se borraron en vez de dejarse sin usar,
 * porque un ayudante que sabe escribir marcas es una invitación a volver a hacerlo. Lo que mueve el
 * punto de inserción ahora es el cabezal, que no le pertenece a nadie. Ver D-044.
 */

/* ------------------------------------------------------------------------------------------------
 * Colocar el SRT: elegir pista, medir dónde cayó y decidir el siguiente movimiento.
 * ---------------------------------------------------------------------------------------------- */

/**
 * En qué pista de subtítulos se puede colocar sin arriesgar el trabajo del usuario.
 *
 * **Sólo una pista vacía.** No es prudencia genérica: la timeline del usuario tiene 481 cues en su
 * pista de subtítulos, y nadie ha comprobado qué hace `AppendToTimeline` cuando el sitio ya está
 * ocupado —puede reemplazar—. Además, en una pista vacía **todo lo que haya después de colocar es
 * nuestro**, así que un intento fallido se puede deshacer entero sin adivinar cuál era de quién. Con
 * 481 elementos ajenos delante, identificar los propios cuesta mil llamadas y una conjetura sobre el
 * orden de `GetItemListInTrack`; con la pista vacía, cero.
 *
 * `itemCount` negativo significa «no se pudo leer», y eso NO es una pista vacía.
 *
 * **Lo que cuesta:** una pista nueva por transcripción, porque la anterior deja de estar vacía. Es
 * visible y el panel lo dice, que es mejor que lo invisible: reutilizar una pista con cues exigiría
 * comprobar que el tramo nuevo no pisa a los que ya están, y eso son cientos de llamadas y una
 * conjetura sobre el orden de `GetItemListInTrack`. Si algún día molesta, la vía es recordar dentro
 * de la sesión qué pistas creó el plugin y en qué tramos, no adivinar sobre las del usuario.
 */
function chooseSubtitleTrack(pistas) {
  const lista = Array.isArray(pistas) ? pistas : [];
  if (lista.length === 0) return { index: 1, crear: true, motivo: "no hay ninguna pista de subtítulos" };

  /**
   * **Sólo la pista 1, o ninguna.** Y no es una preferencia: es lo único que Resolve permite.
   *
   * Medido el 16 de agosto de 2026 sobre Resolve Studio 20.2.1. Se creó una pista 2 vacía y se pidió
   * colocar ahí con `trackIndex: 2`; el registro dice literalmente
   * `{"pistaDestino":2, "crecimiento":"pista 1: +16, pista 2: +0"}`. **`trackIndex` se ignora para un
   * clip de subtítulo**, igual que `recordFrame`: los 16 cues fueron a parar a la pista 1.
   *
   * Por eso crear una pista vacía más abajo no sirve de nada: se queda vacía y el subtítulo cae
   * igualmente en la primera.
   */
  const primera = lista.reduce((menor, pista) => (Number(pista.index) < Number(menor.index) ? pista : menor), lista[0]);
  // «No se pudo leer» no es «vacía»: sin saber qué hay dentro no se coloca, porque tampoco se podría
  // distinguir después lo nuestro para retirarlo.
  if (Number(primera.itemCount) < 0) {
    return { index: null, crear: false, motivo: `no se pudo leer el contenido de la pista de subtítulos ${primera.index}` };
  }
  /**
   * Se usa la primera pista **aunque tenga cues del usuario**, y eso cambió a propósito.
   *
   * La versión anterior se negaba, y era demasiado prudente en la dirección equivocada: como Resolve
   * coloca siempre en la primera, negarse ahí equivale a no colocar nunca en un proyecto real, que
   * es justo lo que el usuario pide. Lo que hacía falta no era rehusar sino **poder deshacer**: se
   * toma una foto de la pista antes, y si el subtítulo cae mal se retiran sólo los cues que
   * aparecieron —identificados uno a uno—, sin rozar los suyos. Ver `borrarLoColocado`.
   */
  return {
    index: Number(primera.index),
    crear: false,
    motivo: Number(primera.itemCount) === 0
      ? `la pista de subtítulos ${primera.index} está vacía`
      : `la pista de subtítulos ${primera.index} tiene ${primera.itemCount} cues tuyos; se coloca ahí porque `
        + "Resolve no deja elegir otra, y lo que se añada se retira solo si cae mal"
  };
}

/**
 * Cómo interpretar el fotograma objetivo cuando la timeline no empieza en cero.
 *
 * `GetMarkInOut()` devuelve fotogramas y `GetStart()` de un TimelineItem también, pero **nadie ha
 * comprobado que sea la misma numeración**: una timeline que empieza en 01:00:00:00 numera desde
 * 90.000 a 25 fps, y las marcas podrían venir relativas al inicio o absolutas. En el equipo del
 * usuario `GetStartFrame()` devolvió 0, así que las dos coinciden y el caso no se distingue; aquí se
 * elige la que caiga dentro de la timeline y se avisa cuando las dos caben.
 *
 * No es un problema fatal aunque se acierte mal: la colocación se mide después y la corrección lo
 * arregla. Lo que no se puede hacer es callarlo.
 */
function interpretTargetFrame({ startFrame, endFrame, offsetFrames }) {
  const inicio = Number(startFrame) || 0;
  const fin = Number(endFrame);
  const desplazamiento = Number(offsetFrames) || 0;
  const relativa = inicio + desplazamiento;
  const absoluta = desplazamiento;
  if (inicio === 0) return { objetivo: relativa, interpretacion: "coinciden", alternativa: null, ambiguo: false };
  const dentro = (fotograma) => fotograma >= inicio && (!Number.isFinite(fin) || fin <= 0 || fotograma <= fin);
  if (dentro(relativa) && !dentro(absoluta)) return { objetivo: relativa, interpretacion: "relativa", alternativa: absoluta, ambiguo: false };
  if (dentro(absoluta) && !dentro(relativa)) return { objetivo: absoluta, interpretacion: "absoluta", alternativa: relativa, ambiguo: false };
  return { objetivo: relativa, interpretacion: "relativa", alternativa: absoluta, ambiguo: true };
}

/** Margen aceptable entre lo pedido y lo colocado. Dos fotogramas son 83 ms a 24 fps. */
const PLACEMENT_TOLERANCE_FRAMES = 2;

/**
 * Qué hacer con lo que se acaba de medir: darlo por bueno, reintentar de otra forma, o rendirse
 * diciendo por qué.
 *
 * **Por qué esto es una corrección y no una apuesta.** Nadie sabe qué decide el punto de inserción de
 * `AppendToTimeline` —el README documenta que `recordFrame` existe y nada más, y no hay un solo
 * ejemplo oficial que coloque en una posición concreta—. Hay tres hipótesis vivas y las tres encajan
 * con los números medidos: el punto In, el punto Out, y el final del contenido de la pista. En vez de
 * elegir una, se coloca, **se mide dónde cayó de verdad** y se corrige con la diferencia:
 *
 * - Cayó DESPUÉS de lo pedido → sólo se puede corregir tirando de las marcas hacia atrás. Si el punto
 *   de inserción depende de ellas, el siguiente intento cae exacto; si no depende, el siguiente
 *   intento cae en el mismo sitio y **eso mismo lo demuestra** y se deja de insistir.
 * - Cayó ANTES → se empuja el propio SRT ese tanto. Funciona valga lo que valga el punto de
 *   inserción, porque los tiempos del archivo son lo único que Resolve no puede ignorar.
 * - Cayó antes de lo pedido y ya no queda margen, o el punto de inserción no se mueve → se dice.
 *
 * Todo en fotogramas de la numeración de `GetStart()`.
 */
function planPlacementCorrection(estado) {
  const {
    intento = 1,
    maximoIntentos = 3,
    frameRate,
    objetivo,
    aterrizaje,
    offsetSrtMs = 0,
    puntoInsercion,
    puntoInsercionPrevio = null,
    /** El timecode al que llevar el cabezal, ya calculado por quien llama. */
    cabezalObjetivo = null,
    /**
     * Si en ESTE contexto tiene sentido probar el cabezal. Lo decide `colocarSrt`, y hoy sólo es
     * verdad en la página Edit: las 14 mediciones que enterraron esta palanca (D-045) se hicieron
     * todas desde Deliver, donde nunca movió nada. Ver D-049.
     */
    puedeMoverCabezal = false,
    tolerancia = PLACEMENT_TOLERANCE_FRAMES
  } = estado || {};

  const delta = Math.round(Number(aterrizaje) - Number(objetivo));
  if (!Number.isFinite(delta)) {
    return { estado: "rendirse", delta: null, motivo: "no se pudo leer dónde quedó el subtítulo" };
  }
  if (Math.abs(delta) <= tolerancia) return { estado: "colocado", delta };

  if (intento >= maximoIntentos) {
    return { estado: "rendirse", delta, motivo: `se agotaron los ${maximoIntentos} intentos de colocación` };
  }
  if (puntoInsercionPrevio !== null && Number(puntoInsercion) === Number(puntoInsercionPrevio)) {
    return {
      estado: "rendirse",
      delta,
      motivo: "Resolve volvió a insertar en el mismo fotograma después de corregir, así que el punto de "
        + "inserción no se mueve con nada de lo que el plugin controla"
    };
  }

  if (delta < 0) {
    // Cayó antes: se empuja el archivo. `offsetSrtMs` es lo que ya llevaba aplicado, así que se suma.
    return {
      estado: "reintentar",
      via: "srt",
      delta,
      offsetMs: Math.max(0, Math.round(Number(offsetSrtMs) + framesToMs(-delta, frameRate))),
      motivo: `cayó ${-delta} fotogramas antes de lo pedido; se desplaza el propio SRT`
    };
  }

  /**
   * Cayó **por delante** del sitio pedido. El SRT no sirve —empujarlo lo aleja más y no existen los
   * tiempos negativos— y D-045 midió que ni `recordFrame`, ni `trackIndex`, ni las marcas, ni el
   * cabezal DESDE DELIVER mueven el punto de inserción.
   *
   * Queda exactamente un experimento sin hacer, y esta rama es ese experimento: las 14 mediciones se
   * hicieron todas con la página Deliver abierta, y en Edit la semántica de inserción de Resolve es
   * otra en la interfaz. Si `colocarSrt` dice que está en Edit y sabe a qué timecode llevar el
   * cabezal, se prueba UNA vez; el candado de «insertó en el mismo fotograma» de más arriba impide
   * insistir si tampoco ahí depende del cabezal.
   */
  if (!puedeMoverCabezal || !cabezalObjetivo) {
    return {
      estado: "rendirse",
      delta,
      motivo: `cayó ${delta} fotogramas después de lo pedido, y ahí no hay corrección posible: el punto de `
        + "inserción es el final de la timeline y desde el plugin no se puede mover"
    };
  }
  return {
    estado: "reintentar",
    via: "cabezal",
    delta,
    cabezal: cabezalObjetivo,
    motivo: `cayó ${delta} fotogramas después de lo pedido; se lleva el cabezal al sitio (página Edit) y se `
      + "prueba otra vez"
  };
}

/**
 * Un desfase en fotogramas dicho en tiempo, para que quepa en una frase del panel.
 *
 * El usuario no piensa en fotogramas: «4 min 00 s más tarde» le dice de un vistazo lo que «287.316
 * fotogramas» no le dice nunca.
 */
function describeFrameGap(frames, frameRate) {
  const total = Math.abs(Math.round(Number(frames)));
  if (!Number.isFinite(total)) return "una diferencia que no se pudo calcular";
  let segundos;
  try {
    segundos = Math.abs(framesToMs(total, frameRate)) / 1_000;
  } catch {
    return `${total} fotogramas`;
  }
  const horas = Math.floor(segundos / 3_600);
  const minutos = Math.floor(segundos % 3_600 / 60);
  const resto = segundos % 60;
  const partes = [];
  if (horas > 0) partes.push(`${horas} h`);
  if (minutos > 0) partes.push(`${minutos} min`);
  partes.push(`${resto.toFixed(resto < 10 && horas === 0 && minutos === 0 ? 2 : 0)} s`);
  return `${total} fotogramas (${partes.join(" ")})`;
}

/* ------------------------------------------------------------------------------------------------
 * Salida de render de Resolve: elegir preset, juzgar lo que quedó puesto y elegir el archivo.
 *
 * Todo lo de aquí abajo es lógica pura a propósito. Vive en este archivo y no en
 * `plugins/resolve/main.js` porque `main.js` requiere `electron` y la suite no puede cargarlo: ésa
 * es exactamente la razón de que el fallo del render de audio llevara tanto tiempo sin que ninguna
 * prueba lo tocara. Lo que se pueda decidir sin hablar con Resolve, se decide aquí y se prueba.
 * ---------------------------------------------------------------------------------------------- */

/** Deja un identificador comparable: `mxf_op1a`, `MXF OP1A` y `MXF-OP1A` son el mismo contenedor. */
function normalizeRenderId(value) {
  return String(value ?? "").toLowerCase().replace(/[^a-z0-9]+/gu, " ").trim();
}

function uniqueStrings(values) {
  return [...new Set(values.map((value) => String(value)).filter((value) => value.trim().length > 0))];
}

/**
 * Un valor cualquiera de la API de Resolve, escrito para que quepa en una línea de registro.
 *
 * Importa porque el dato que faltaba en el fallo medido era justo éste: `SetCurrentRenderFormatAndCodec`
 * **no lanzó** y **no aplicó**, así que lo único que lo habría delatado era ver su valor de retorno
 * junto a la relectura. Un `undefined` y un `false` tienen que distinguirse en el registro.
 */
function describeValue(value) {
  if (value === null) return "null";
  if (value === undefined) return "undefined";
  if (typeof value === "string") return value.length > 0 ? value : "(cadena vacía)";
  if (typeof value === "boolean" || typeof value === "number") return String(value);
  try {
    return JSON.stringify(value) ?? String(value);
  } catch {
    return String(value);
  }
}

/**
 * Nombres de preset tal y como los enumeró Resolve, venga la lista como venga.
 *
 * **Nunca se escribe a mano el nombre de un preset.** No es prudencia genérica: el único ejemplo
 * oficial de Blackmagic que carga uno pasa «FCP - Final Cut Pro X», que no coincide ni con el
 * identificador interno que lleva el binario de Resolve («fcp_final cut pro x», leído en
 * `Resolve.exe` de este equipo) ni con lo que se ve en la interfaz. O sea que el literal no se puede
 * deducir: hay que preguntarlo con `GetRenderPresetList()`. Y cargar un preset inexistente es un
 * riesgo real —el proyecto StoryToolkitAI lo documenta como «might crash»—, así que sólo se intenta
 * con nombres que Resolve acaba de enumerar.
 *
 * La documentación dice «Returns a list of presets and their information», que no aclara si son
 * cadenas o registros; por eso se aceptan las dos formas y también el diccionario que devuelve la
 * `GetRenderPresets()` obsoleta.
 */
function presetNames(value) {
  const nombres = [];
  const empuja = (item) => {
    if (typeof item === "string") {
      if (item.trim().length > 0) nombres.push(item);
      return true;
    }
    if (item && typeof item === "object") {
      const nombre = item.Name ?? item.name ?? item.PresetName ?? item.presetName;
      if (typeof nombre === "string" && nombre.trim().length > 0) {
        nombres.push(nombre);
        return true;
      }
    }
    return false;
  };

  if (!value || typeof value !== "object") return [];
  if (value instanceof Map) {
    for (const [clave, item] of value.entries()) {
      if (!empuja(item)) empuja(String(clave));
    }
    return uniqueStrings(nombres);
  }
  if (Array.isArray(value)) {
    for (const item of value) empuja(item);
    return uniqueStrings(nombres);
  }
  // Diccionario `{nombre: información}`, y también el objeto del puente nativo cuyas claves pueden
  // estar heredadas en vez de ser propias: `for...in` ve las dos, `Object.entries` sólo las propias.
  for (const clave in value) {
    const item = value[clave];
    if (typeof item === "function") continue;
    if (!empuja(item)) empuja(clave);
  }
  return uniqueStrings(nombres);
}

/**
 * Presets que parecen ser de sólo audio, del más literal al más dudoso.
 *
 * En `Resolve.exe` 20.2.1 de este equipo están los literales `AudioOnly` (en la tabla de presets de
 * fábrica de Deliver, entre `pro tools` y `H.264 Master`) y el par `Audio Only`/`audio only`. No se
 * sabe cuál de los dos acepta `LoadRenderPreset`, así que se ordena por parecido y se prueban en ese
 * orden. Un preset del usuario llamado «Audio + Vídeo» entraría el último, y si carga algo que no
 * sirve lo descarta la relectura, no esta función.
 */
function audioPresetCandidates(value) {
  const puntuar = (nombre) => {
    const limpio = normalizeRenderId(nombre);
    if (/^audio ?only$/u.test(limpio)) return 4;
    if (/audio ?only/u.test(limpio)) return 3;
    if (/^audio$/u.test(limpio)) return 2;
    if (/\baudio\b/u.test(limpio)) return 1;
    return 0;
  };
  return presetNames(value)
    .map((nombre, orden) => ({ nombre, orden, puntos: puntuar(nombre) }))
    .filter((entrada) => entrada.puntos > 0)
    .sort((izquierda, derecha) => derecha.puntos - izquierda.puntos || izquierda.orden - derecha.orden)
    .map((entrada) => entrada.nombre);
}

const WAVE_PATTERN = /\b(?:wav|wave|bwf|bwav|rf64|w64)\b/u;
const LOSSY_PATTERN = /\b(?:mp4|m4a|mp3|aac|ac3|eac3|dts|ogg|opus|webm|wmv|wma|mts|m2ts|3gp)\b/u;
const LOSSLESS_CONTAINER_PATTERN = /\b(?:mov|quicktime|mxf|avi|mkv|matroska|aif|aiff|flac|caf)\b/u;

/**
 * ¿Sirve lo que quedó puesto en Deliver? Y sobre todo: ¿respeta el invariante 2?
 *
 * El invariante dice que no se mete una generación con pérdida en la ruta que produce el transcript.
 * Una mezcla que Resolve genera a petición no es el medio original —ése no se toca—, pero si sale en
 * AAC ya se perdió información antes de transcribir, así que un contenedor con pérdida se rechaza
 * aunque Resolve lo hubiera aceptado encantado.
 *
 * `wave` es lo que se busca; `sin-perdida` (QuickTime, MXF, AVI, MKV con PCM dentro) sirve igual
 * porque aguas abajo `buildPrepareAudioArgs` reextrae a PCM 16 kHz mono con FFmpeg y le da lo mismo
 * la caja; `desconocido` se rechaza porque no se puede afirmar que no comprima.
 */
function renderOutputVerdict(format) {
  const id = normalizeRenderId(format);
  if (id.length === 0) return { kind: "desconocido", id: "" };
  if (WAVE_PATTERN.test(id)) return { kind: "wave", id };
  if (LOSSY_PATTERN.test(id)) return { kind: "con-perdida", id };
  if (LOSSLESS_CONTAINER_PATTERN.test(id)) return { kind: "sin-perdida", id };
  return { kind: "desconocido", id };
}

/**
 * Contenedores sin pérdida que Resolve ofrezca, en orden de preferencia.
 *
 * Es el respaldo para cuando el formato Wave no se deja seleccionar. QuickTime va primero porque en
 * este equipo hay 8 trabajos de render reales de **sólo audio** en `.mov` con subtipo `lpcm`: no es
 * una combinación inventada, es una que Resolve ya escribió aquí.
 */
function losslessContainerCandidates(formats) {
  const entradas = collectionEntries(formats).map(([clave, valor]) => ({
    valor: String(valor),
    texto: `${normalizeRenderId(clave)} ${normalizeRenderId(valor)}`
  }));
  const preferencia = [
    /\b(?:mov|quicktime)\b/u,
    /\bmxf\b/u,
    /\bavi\b/u,
    /\b(?:mkv|matroska)\b/u,
    /\b(?:aif|aiff)\b/u
  ];
  const ids = [];
  for (const patron of preferencia) {
    for (const entrada of entradas) {
      if (patron.test(entrada.texto) && !LOSSY_PATTERN.test(entrada.texto)) ids.push(entrada.valor);
    }
  }
  return uniqueStrings(ids);
}

const RENDERED_AUDIO_EXTENSION = /\.(?:wav|bwf|w64|rf64|aif|aiff|flac|caf|mov|mxf|mka|mkv|avi)$/iu;
const RENDERED_LOSSY_EXTENSION = /\.(?:mp3|m4a|mp4|aac|ogg|opus|webm|wma|ac3)$/iu;

/**
 * Cuál de los archivos que dejó Resolve es el audio, y si dejó más de uno.
 *
 * **Dos defectos que esto tapa.** El primero: el filtro anterior era `/\.wav$/`, así que cualquier
 * respaldo que no fuera WAV se veía como «Resolve no produjo nada» aunque el archivo estuviera ahí.
 * El segundo, peor: la versión anterior ordenaba y devolvía **uno**, y si el modo de render hubiera
 * quedado en «Individual clips» Resolve escribe un archivo por corte y se habría transcrito un
 * fragmento sin que nadie se enterara. Aquí se devuelven los sobrantes para que quien llame pueda
 * fallar en voz alta en vez de elegir al azar.
 *
 * `entries` son `{filename, size, mtimeMs}`; se pasan ya leídos para que esta función siga siendo
 * pura y comprobable sin tocar el disco.
 */
function chooseRenderedAudio(entries, baseName) {
  const prefijo = String(baseName ?? "").toLowerCase();
  const lista = (entries || []).map((entrada) => ({
    filename: String(entrada.filename ?? ""),
    size: Number(entrada.size ?? 0),
    mtimeMs: Number(entrada.mtimeMs ?? 0)
  }));
  // 44 bytes es la cabecera de un WAV vacío: por debajo de eso no hay ni una muestra.
  const utiles = lista.filter((entrada) => RENDERED_AUDIO_EXTENSION.test(entrada.filename) && entrada.size >= 44);
  const vacios = lista.filter((entrada) => RENDERED_AUDIO_EXTENSION.test(entrada.filename) && entrada.size < 44);
  const conPerdida = lista.filter((entrada) => RENDERED_LOSSY_EXTENSION.test(entrada.filename));
  const ordenados = [...utiles].sort((izquierda, derecha) =>
    Number(derecha.filename.toLowerCase().startsWith(prefijo)) - Number(izquierda.filename.toLowerCase().startsWith(prefijo))
    || derecha.mtimeMs - izquierda.mtimeMs
    || izquierda.filename.localeCompare(derecha.filename));
  return {
    chosen: ordenados[0] ?? null,
    extras: ordenados.slice(1),
    lossy: conPerdida,
    empty: vacios,
    all: lista
  };
}

/**
 * Sube la escalera de estrategias y devuelve el primer peldaño que **de verdad** dejó puesto algo
 * utilizable, más la tabla completa de todo lo intentado.
 *
 * **Por qué esta función vive aquí y no en `plugins/resolve/main.js`.** `main.js` requiere `electron`
 * y la suite no puede cargarlo; ésa es literalmente la razón de que el render de audio llevara meses
 * roto sin que ninguna prueba lo tocara. Así que la parte que decide —el orden, el veredicto, cuándo
 * se acepta, cuándo se corta por tiempo y qué se anota— está aquí, y `main.js` sólo aporta las dos
 * funciones que hablan con Resolve. Se pueden falsear, y se falsean en `tests/nle-core.test.ts`.
 *
 * **No se cree el valor de retorno de ningún peldaño.** Está medido que
 * `SetCurrentRenderFormatAndCodec` puede no lanzar y no aplicar; el booleano ni siquiera se miraba
 * antes. La única fuente de verdad es `readCurrent()`, o sea `GetCurrentRenderFormatAndCodec()`,
 * después de cada intento.
 *
 * `runStep` y `readCurrent` devuelven `{ok, value, error, ms}`: quien llama decide cómo cronometra y
 * con qué tope, porque eso sí depende de Resolve.
 */
async function climbRenderLadder(steps, options) {
  const ajustes = options || {};
  const onRow = ajustes.onRow ?? (() => {});
  const budgetMs = Number.isFinite(ajustes.budgetMs) ? ajustes.budgetMs : Number.POSITIVE_INFINITY;
  const arranque = Date.now();
  const transcurrido = ajustes.elapsed ?? (() => Date.now() - arranque);
  const lista = steps || [];
  const rows = [];

  for (const [indice, step] of lista.entries()) {
    if (transcurrido() > budgetMs) {
      // No se cuela un peldaño más «por si acaso»: el panel lleva ya minutos y el usuario merece la
      // tabla de lo que sí se intentó antes que una espera indefinida.
      const saltado = {
        peldano: indice + 1,
        llamada: step.llamada,
        origen: step.origen,
        devuelto: "(no se intentó)",
        relectura: "(no se leyó)",
        ms: 0,
        veredicto: `saltado: la escalera pasó de ${Math.round(budgetMs / 1_000)} s`
      };
      rows.push(saltado);
      onRow(saltado, indice, lista.length);
      continue;
    }

    const intento = await ajustes.runStep(step, indice, lista.length);
    const relectura = await ajustes.readCurrent(step, indice, lista.length);
    const format = String(relectura.value?.format ?? "");
    const codec = String(relectura.value?.codec ?? "");
    const verdict = renderOutputVerdict(format);
    /**
     * Un preset de sólo audio **no deja nombre de formato**, y exigirlo tiraba el único que funciona.
     *
     * Medido el 16 de agosto sobre Resolve Studio 20.2.1: antes de la escalera el estado era
     * `mp4/H264_NVIDIA`; después de `LoadRenderPreset("Audio Only")` —que devolvió `true`— quedó
     * `unknown` **sin códec**. Es coherente: un render de sólo audio no tiene formato de vídeo que
     * declarar. La escalera lo rechazaba porque pedía que el nombre dijera «wav», y con eso
     * descartaba el peldaño bueno para acabar aceptando un `mov/ProRes422` que después hacía fallar
     * los ajustes.
     *
     * Se acepta por la conjunción de tres cosas, no por el «unknown» suelto: el preset **cargó**, la
     * relectura **no trae códec** —lo que descarta que haya quedado un formato de vídeo puesto— y el
     * formato no es de los que comprimen con pérdida. Y aun así no es la última palabra: los ajustes
     * tienen que aceptarse después, y el archivo producido lo valida `chooseRenderedAudio`.
     */
    const soloAudio = Boolean(step.presetDeAudio)
      && intento.ok
      && Boolean(intento.value)
      && codec.length === 0
      && verdict.kind !== "con-perdida";
    const aceptado = Boolean(relectura.ok)
      && (verdict.kind === "wave" || soloAudio || (!step.exigeWave && verdict.kind === "sin-perdida"));

    const fila = {
      peldano: indice + 1,
      llamada: step.llamada,
      origen: step.origen,
      devuelto: intento.ok ? describeValue(intento.value) : `lanzó (${describeValue(intento.error?.message ?? intento.error)})`,
      relectura: relectura.ok
        ? `${format || "(vacío)"}/${codec || "(sin códec)"}`
        : `no se pudo releer (${describeValue(relectura.error?.message ?? relectura.error)})`,
      ms: Math.round(Number(intento.ms || 0) + Number(relectura.ms || 0)),
      // Los dos tiempos también por separado, y no es un lujo: la medición del 16 de agosto dejó un
      // hueco de 10,5 s entre dos registros y nadie sabe si lo gastó el `Set` o la relectura. Con
      // esta separación, la próxima pulsación lo dice sin discusión. Y si el primer peldaño tarda y
      // los siguientes no, apunta a que la página Deliver se estaba montando todavía; si tardan
      // todos, a que cada cambio de formato vuelve a sondear los codificadores. Las dos son
      // hipótesis: aquí sólo se recoge el dato que las distingue.
      msLlamada: Math.round(Number(intento.ms || 0)),
      msRelectura: Math.round(Number(relectura.ms || 0)),
      veredicto: aceptado
        ? `aceptado (${soloAudio ? "sólo-audio" : verdict.kind})`
        : !relectura.ok
          ? "rechazado: no se pudo comprobar qué quedó puesto"
          : verdict.kind === "con-perdida"
            ? "rechazado: comprime con pérdida, rompería el invariante 2"
            : `rechazado: quedó «${format || "vacío"}», que no es WAV`
    };
    rows.push(fila);
    onRow(fila, indice, lista.length);

    if (aceptado) return { accepted: { step, format, codec, verdict }, rows };
  }

  return { accepted: null, rows };
}

/**
 * La tabla de lo intentado, para el registro y para el mensaje de error.
 *
 * El mensaje anterior decía «Intentos: wav/(sin códec)» y se callaba **qué quedó puesto después**,
 * que era justo el dato que faltaba: la llamada no lanzaba y no aplicaba, así que sin la relectura
 * al lado el intento parecía correcto. Cada fila lleva ahora los cinco datos que hacen falta para
 * decidir sin volver a pedirle al usuario que abra Resolve: qué se llamó, de dónde salió la idea,
 * qué devolvió, qué quedó puesto al releer y cuánto tardó.
 */
function formatLadderReport(rows, separator = "\n") {
  return (rows || []).map((fila) => [
    `${fila.peldano}. ${fila.llamada}`,
    `origen=${fila.origen}`,
    `devolvió=${fila.devuelto}`,
    `quedó=${fila.relectura}`,
    `${fila.ms} ms`,
    fila.veredicto
  ].join(" · ")).join(separator);
}

const api = {
  audioPresetCandidates,
  chooseRenderedAudio,
  chooseSubtitleTrack,
  classifyTrackName,
  climbRenderLadder,
  collectionEntries,
  describeCollection,
  describeFrameGap,
  describeMarks,
  describeValue,
  dictionaryCandidates,
  exactFrameRate,
  formatLadderReport,
  framesToMs,
  interpretTargetFrame,
  losslessContainerCandidates,
  isDropFrameTimecode,
  framesToTimecode,
  markRange,
  markState,
  marksEqual,
  msToFrames,
  normalizeRenderId,
  planPlacementCorrection,
  presetNames,
  recommendTrackSelection,
  renderOutputVerdict,
  sanitizeTimelineName,
  backupStamp,
  backupTimelineName,
  CARPETA_DE_RESPALDOS,
  subtitledTimelineName,
  timelineBaseName,
  trackRoleLabel,
  selectDictionaryValue,
  timecodeToFrames,
  timecodeOffsetMs,
  PLACEMENT_TOLERANCE_FRAMES
};

if (typeof module !== "undefined" && module.exports) module.exports = api;
else globalThis.SincroNleCore = api;
