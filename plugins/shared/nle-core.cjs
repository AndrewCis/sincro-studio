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

const api = {
  classifyTrackName,
  collectionEntries,
  describeCollection,
  dictionaryCandidates,
  markRange,
  recommendTrackSelection,
  sanitizeTimelineName,
  trackRoleLabel,
  selectDictionaryValue,
  timecodeToFrames,
  timecodeOffsetMs
};

if (typeof module !== "undefined" && module.exports) module.exports = api;
else globalThis.SincroNleCore = api;
