import assert from "node:assert/strict";
import test from "node:test";
import { buildMuxSoftSubtitlesArgs, buildPrepareAudioArgs, parseFfprobe, parseFrameRateFraction, sanitizeBaseName, selectAudioChannel, selectAudioTrack, selectStreamFrameRate } from "../packages/media-core/src/index.js";

test("adapta nombres seguros del separador de pistas", () => {
  assert.equal(sanitizeBaseName("  clase: 01 / demo?.mp4  "), "clase- 01 - demo-");
  assert.equal(sanitizeBaseName(".mp4"), "archivo");
});

test("ffprobe asigna ordinales de audio y respeta la pista predeterminada", () => {
  const inspection = parseFfprobe({
    format: { format_name: "matroska", duration: "600.25" },
    streams: [
      { index: 0, codec_type: "video", codec_name: "h264" },
      { index: 2, codec_type: "audio", codec_name: "aac", channels: 2, sample_rate: "48000", tags: { language: "eng" } },
      { index: 5, codec_type: "audio", codec_name: "opus", channels: 1, sample_rate: "48000", tags: { language: "spa" }, disposition: { default: 1 } }
    ]
  }, "G:\\muestra.mkv", 1234);
  assert.deepEqual(inspection.audioTracks.map((track) => [track.audioOrdinal, track.streamIndex]), [[0, 2], [1, 5]]);
  assert.equal(selectAudioTrack(inspection).audioOrdinal, 1);
  assert.equal(selectAudioTrack(inspection, 0).language, "eng");
});

test("lee la cadencia como fracción y descarta lo que no es una fracción", () => {
  assert.deepEqual(parseFrameRateFraction("25/1"), { numerator: 25, denominator: 1, fps: 25 });
  assert.equal(parseFrameRateFraction("24000/1001")?.fps, 24_000 / 1_001);
  // "0/0" es lo que escriben varios contenedores cuando no saben la cadencia: es «no lo sé», no
  // «cero fotogramas por segundo». Confundirlos es cómo se acaba derivando una separación absurda.
  assert.equal(parseFrameRateFraction("0/0"), null);
  assert.equal(parseFrameRateFraction("25/0"), null);
  assert.equal(parseFrameRateFraction("0/1"), null);
  assert.equal(parseFrameRateFraction("N/A"), null);
  assert.equal(parseFrameRateFraction(""), null);
  assert.equal(parseFrameRateFraction(undefined), null);
  assert.equal(parseFrameRateFraction(25), null);
});

test("prefiere avg_frame_rate y sólo cae a r_frame_rate cuando el primero no dice nada", () => {
  // Material entrelazado de PAL: `r_frame_rate` reporta la frecuencia de campo (50) y la entrega es
  // a 25. Preferir avg evita derivar 40 ms donde tocan 80.
  const entrelazado = selectStreamFrameRate({ avg_frame_rate: "25/1", r_frame_rate: "50/1" });
  assert.equal(entrelazado?.fps, 25);
  assert.equal(entrelazado?.field, "avg_frame_rate");
  // Contenedor sin conteo de fotogramas: avg viene "0/0" y el respaldo es lo único que hay.
  const respaldo = selectStreamFrameRate({ avg_frame_rate: "0/0", r_frame_rate: "24000/1001" });
  assert.equal(respaldo?.fps, 24_000 / 1_001);
  assert.equal(respaldo?.field, "r_frame_rate");
  assert.equal(selectStreamFrameRate({ avg_frame_rate: "0/0", r_frame_rate: "0/0" }), null);
  assert.equal(selectStreamFrameRate({}), null);
});

test("la inspección captura la cadencia del video sin redondearla", () => {
  const inspection = parseFfprobe({
    format: { format_name: "mov,mp4", duration: "120" },
    streams: [
      { index: 0, codec_type: "video", codec_name: "h264", avg_frame_rate: "24000/1001", r_frame_rate: "24000/1001" },
      { index: 1, codec_type: "audio", codec_name: "aac", channels: 2 }
    ]
  }, "G:\\muestra.mp4", 2_048);
  // 23,976023976…, no 24: el valor exacto es el que se enseña y con el que se deriva.
  assert.equal(inspection.frameRate?.fps, 24_000 / 1_001);
  assert.equal(inspection.frameRate?.numerator, 24_000);
  assert.equal(inspection.frameRate?.denominator, 1_001);
});

test("un archivo de sólo audio no tiene cadencia y eso no es un error", () => {
  const wav = parseFfprobe({
    format: { format_name: "wav", duration: "600" },
    streams: [{ index: 0, codec_type: "audio", codec_name: "pcm_s16le", channels: 1 }]
  }, "G:\\dialogo.wav", 1_024);
  assert.equal(wav.frameRate, null);
  assert.equal(wav.audioTracks.length, 1, "la pista de audio se sigue leyendo igual que siempre");
  assert.equal(wav.durationMs, 600_000);
});

test("la carátula incrustada de un MP3 no se confunde con la cadencia del proyecto", () => {
  // La portada viaja como stream de video y ffprobe le pone 90000/1. Sin este filtro, un archivo de
  // sólo audio acabaría declarando una cadencia que no existe y derivando 0 ms de separación.
  const mp3 = parseFfprobe({
    format: { format_name: "mp3", duration: "180" },
    streams: [
      { index: 0, codec_type: "audio", codec_name: "mp3", channels: 2 },
      { index: 1, codec_type: "video", codec_name: "mjpeg", avg_frame_rate: "90000/1", r_frame_rate: "90000/1", disposition: { attached_pic: 1 } }
    ]
  }, "G:\\podcast.mp3", 4_096);
  assert.equal(mp3.frameRate, null);
});

test("preparación limita a diez minutos y nunca crea una salida de video", () => {
  const args = buildPrepareAudioArgs({ inputPath: "muestra.mp4", outputPath: "clip.wav", audioOrdinal: 1 });
  assert.deepEqual(args.slice(args.indexOf("-map"), args.indexOf("-ac")), ["-map", "0:a:1", "-vn", "-sn", "-dn"]);
  assert.equal(args[args.indexOf("-t") + 1], "600");
  assert.equal(args[args.indexOf("-c:a") + 1], "pcm_s16le");
  const rightChannel = buildPrepareAudioArgs({ inputPath: "muestra.mp4", outputPath: "right.wav", audioOrdinal: 0, channelIndex: 1 });
  assert.deepEqual(rightChannel.slice(rightChannel.indexOf("-af"), rightChannel.indexOf("-af") + 2), ["-af", "pan=mono|c0=c1"]);
  assert.throws(() => buildPrepareAudioArgs({ inputPath: "x", outputPath: "y", audioOrdinal: 0, durationSeconds: 601 }), /600/);
  assert.equal(selectAudioChannel({ ...parseFfprobe({
    streams: [{ codec_type: "audio", channels: 2, channel_layout: "stereo" }]
  }, "stereo.wav", 1).audioTracks[0]! }, 1), 1);
  assert.throws(() => selectAudioChannel(parseFfprobe({
    streams: [{ codec_type: "audio", channels: 2, channel_layout: "stereo" }]
  }, "stereo.wav", 1).audioTracks[0]!, 2), /no existe/);
});

test("el mux conserva todas las pistas y añade subtítulos blandos sin sobrescribir", () => {
  const args = buildMuxSoftSubtitlesArgs({
    inputPath: "programa.mp4",
    outputPath: "programa - subtitulado.mp4",
    inputSubtitleCount: 1,
    subtitles: [{ path: "programa.srt", language: "spa", title: "Sincro Studio · Original" }]
  });
  assert.ok(args.includes("-n"));
  assert.deepEqual(args.slice(args.indexOf("-map"), args.indexOf("-map") + 4), ["-map", "0", "-map", "1:0"]);
  assert.equal(args[args.indexOf("-c") + 1], "copy");
  assert.equal(args[args.indexOf("-c:s:1") + 1], "mov_text");
  assert.ok(!args.includes("-y"));
});
