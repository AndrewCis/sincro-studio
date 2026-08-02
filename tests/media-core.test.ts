import assert from "node:assert/strict";
import test from "node:test";
import { buildMuxSoftSubtitlesArgs, buildPrepareAudioArgs, parseFfprobe, sanitizeBaseName, selectAudioChannel, selectAudioTrack } from "../packages/media-core/src/index.js";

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
