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

function timecodeOffsetMs(startTimecode, currentTimecode, frameRate) {
  const fps = Number(frameRate);
  const frameOffset = timecodeToFrames(currentTimecode, fps) - timecodeToFrames(startTimecode, fps);
  return Math.max(0, Math.round(frameOffset / fps * 1000));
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
  classifyTrackName,
  climbRenderLadder,
  collectionEntries,
  describeCollection,
  describeValue,
  dictionaryCandidates,
  formatLadderReport,
  losslessContainerCandidates,
  markRange,
  normalizeRenderId,
  presetNames,
  recommendTrackSelection,
  renderOutputVerdict,
  sanitizeTimelineName,
  trackRoleLabel,
  selectDictionaryValue,
  timecodeToFrames,
  timecodeOffsetMs
};

if (typeof module !== "undefined" && module.exports) module.exports = api;
else globalThis.SincroNleCore = api;
