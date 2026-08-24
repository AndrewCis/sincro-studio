import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { AUDIO_CHANNEL_EXPORT_CODEC, buildAudioExportPlan, buildMuxSoftSubtitlesArgs, buildPrepareAudioArgs, containerExtensionForAudioCodec, exportAudioTrack, inspectMedia, parseFfprobe, parseFrameRateFraction, runCommand, sanitizeBaseName, selectAudioChannel, selectAudioTrack, selectStreamFrameRate } from "../packages/media-core/src/index.js";
import { resolveFixtureFfmpeg } from "./fixture-ffmpeg.js";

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

// Cualquier `-c:a` que no sea `copy` significa que el audio se rehízo. La lista está escrita a mano
// porque lo que se comprueba es justo lo contrario de lo que se espera encontrar: si mañana alguien
// mete un codificador nuevo en la copia, esta prueba tiene que caerse.
const CODIFICADORES = ["pcm_s16le", "pcm_s24le", "pcm_f32le", "aac", "libmp3lame", "libopus", "flac", "alac", "ac3"];

test("la copia de la pista completa no lleva ningún codificador ni filtro", () => {
  const plan = buildAudioExportPlan({ inputPath: "programa.mkv", outputPath: "programa - audio.mka", audioOrdinal: 1 });
  assert.equal(plan.mode, "stream-copy");
  assert.equal(plan.reencoded, false, "copiar streams no toca el audio: la interfaz puede prometer el original");
  assert.deepEqual(plan.args.slice(plan.args.indexOf("-map"), plan.args.indexOf("-map") + 5), ["-map", "0:a:1", "-vn", "-sn", "-dn"]);
  assert.equal(plan.args[plan.args.indexOf("-c:a") + 1], "copy");
  assert.deepEqual(plan.args.filter((argumento) => CODIFICADORES.includes(argumento)), []);
  // `-af`, `-ac` y `-ar` obligan a decodificar; con cualquiera de ellos esto ya no sería la pista
  // original aunque el valor de retorno siguiera diciendo que sí.
  for (const prohibido of ["-af", "-filter_complex", "-ac", "-ar"]) {
    assert.ok(!plan.args.includes(prohibido), `la copia no admite ${prohibido}`);
  }
  // Invariante 7: ni el original ni una exportación previa se sobrescriben.
  assert.ok(plan.args.includes("-n") && !plan.args.includes("-y"));
  assert.throws(() => buildAudioExportPlan({ inputPath: "a.mkv", outputPath: "a.mkv", audioOrdinal: 0 }), /reemplazar el medio original/u);
  assert.throws(() => buildAudioExportPlan({ inputPath: "a.mkv", outputPath: "b.mka", audioOrdinal: -1 }), /ordinal/u);
});

test("extraer un solo canal se declara recodificado, porque lo es", () => {
  const plan = buildAudioExportPlan({ inputPath: "programa.mkv", outputPath: "canal.wav", audioOrdinal: 0, channelIndex: 3 });
  assert.equal(plan.mode, "channel-extract");
  // El punto central de P1-06: quedarse con un canal rehace el audio, y el valor de retorno tiene
  // que decirlo para que la interfaz avise en vez de afirmar que se conservó el original.
  assert.equal(plan.reencoded, true);
  assert.deepEqual(
    plan.mode === "channel-extract" ? { codec: plan.codec, reason: plan.reason, channelIndex: plan.channelIndex } : null,
    { codec: AUDIO_CHANNEL_EXPORT_CODEC, reason: "single-channel", channelIndex: 3 }
  );
  assert.deepEqual(plan.args.slice(plan.args.indexOf("-af"), plan.args.indexOf("-af") + 2), ["-af", "pan=mono|c0=c3"]);
  assert.ok(!plan.args.includes("copy"), "aquí no hay nada que copiar");
  // Sin `-ar`: esto es material para escuchar o entregar, no el WAV de 16 kHz del transcriptor.
  assert.ok(!plan.args.includes("-ar"));
  assert.throws(() => buildAudioExportPlan({ inputPath: "a.mkv", outputPath: "b.wav", audioOrdinal: 0, channelIndex: 64 }), /canal/u);
});

test("cada códec elige un contenedor que puede guardarlo sin recodificar", () => {
  // Copiar AAC a un `.wav` no existe: la extensión equivocada convierte una copia perfecta en un
  // error de FFmpeg que el usuario no puede relacionar con el formato.
  assert.equal(containerExtensionForAudioCodec("aac"), ".m4a");
  assert.equal(containerExtensionForAudioCodec("PCM_S24LE"), ".wav");
  assert.equal(containerExtensionForAudioCodec("opus"), ".opus");
  // Lo desconocido cae a Matroska, que admite casi cualquier flujo: una extensión rara es mejor que
  // una exportación que no se puede escribir.
  assert.equal(containerExtensionForAudioCodec("truehd"), ".mka");
});

test("la exportación real conserva el códec de origen y avisa cuando no puede", { timeout: 60_000 }, async () => {
  const directory = await mkdtemp(join(tmpdir(), "sincro-audio-export-"));
  try {
    // El material se fabrica con el FFmpeg de desarrollo porque el sidecar distribuido no trae
    // codificador AAC —por la invariante 2 no lo necesita—, pero la exportación que se prueba corre
    // contra el binario del producto, que es lo que interesa verificar.
    const ffmpeg = await resolveFixtureFfmpeg();
    const source = join(directory, "programa.mka");
    const generado = await runCommand(ffmpeg, [
      "-hide_banner", "-loglevel", "error", "-y",
      "-f", "lavfi", "-i", "sine=frequency=440:duration=2",
      "-f", "lavfi", "-i", "sine=frequency=660:duration=2",
      "-filter_complex", "[0:a][1:a]amerge=inputs=2[estereo]",
      "-map", "[estereo]", "-c:a", "aac", source
    ]);
    assert.equal(generado.exitCode, 0, generado.stderr);
    const original = await inspectMedia(source);
    const pista = original.audioTracks[0]!;
    assert.equal(pista.codec, "aac");
    assert.equal(pista.channels, 2);

    const copia = await exportAudioTrack({
      inputPath: source,
      outputPath: join(directory, `programa - audio${containerExtensionForAudioCodec(pista.codec)}`),
      audioOrdinal: 0
    });
    assert.equal(copia.reencoded, false);
    assert.equal(copia.codec, pista.codec);
    // Lo que de verdad prueba la invariante 2: ffprobe leyendo el archivo escrito, no lo que la
    // función dice de sí misma.
    const copiaInspeccionada = await inspectMedia(copia.outputPath);
    assert.equal(copiaInspeccionada.audioTracks.length, 1);
    assert.equal(copiaInspeccionada.audioTracks[0]?.codec, pista.codec);
    assert.equal(copiaInspeccionada.audioTracks[0]?.channels, pista.channels);
    assert.equal(copiaInspeccionada.audioTracks[0]?.sampleRate, pista.sampleRate);

    const canal = await exportAudioTrack({
      inputPath: source,
      outputPath: join(directory, "programa - canal derecho.wav"),
      audioOrdinal: 0,
      channelIndex: 1
    });
    assert.equal(canal.reencoded, true);
    assert.equal(canal.codec, AUDIO_CHANNEL_EXPORT_CODEC);
    assert.equal(canal.channels, 1);
    // El muestreo original sí se conserva: lo que se pierde al extraer un canal es el códec, no la
    // frecuencia. Si esto cambia, la exportación estaría degradando más de lo que declara.
    assert.equal(canal.sampleRate, pista.sampleRate);
    assert.deepEqual(
      canal.mode === "channel-extract" ? { sourceCodec: canal.sourceCodec, reason: canal.reason } : null,
      { sourceCodec: "aac", reason: "single-channel" }
    );

    // Invariante 7: una exportación que ya existe no se pisa, y sobre todo no se borra al limpiar
    // los restos del intento fallido.
    const existente = join(directory, "ocupado.mka");
    await writeFile(existente, "entrega anterior", "utf8");
    await assert.rejects(
      () => exportAudioTrack({ inputPath: source, outputPath: existente, audioOrdinal: 0 }),
      /Ya existe una exportación/u
    );
    assert.equal(await readFile(existente, "utf8"), "entrega anterior");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
