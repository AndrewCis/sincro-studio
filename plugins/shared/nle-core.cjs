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

const api = {
  classifyTrackName,
  recommendTrackSelection,
  sanitizeTimelineName,
  trackRoleLabel,
  selectDictionaryValue,
  timecodeToFrames,
  timecodeOffsetMs
};

if (typeof module !== "undefined" && module.exports) module.exports = api;
else globalThis.SincroNleCore = api;
