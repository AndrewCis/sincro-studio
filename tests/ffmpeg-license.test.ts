import assert from "node:assert/strict";
import test from "node:test";
import {
  inspectMediaBinaryBuild,
  parseFfmpegBuild,
  resolveMediaBinary,
  sidecarBinaryPath
} from "../packages/media-core/src/index.js";

/** Salida real del binario que `ffmpeg-static` instala hoy en este repositorio. */
const GPL_BUILD_OUTPUT = `ffmpeg version 6.1.1-essentials_build-www.gyan.dev Copyright (c) 2000-2023 the FFmpeg developers
built with gcc 12.2.0 (Rev10, Built by MSYS2 project)
configuration: --enable-gpl --enable-version3 --enable-static --enable-libx264 --enable-libx265 --enable-libxvid --enable-libmp3lame
libavutil      58. 29.100 / 58. 29.100`;

const LGPL_BUILD_OUTPUT = `ffmpeg version n7.1 Copyright (c) 2000-2024 the FFmpeg developers
built with gcc 14.2.0
configuration: --disable-static --enable-shared --enable-libopus --enable-libvorbis --enable-zlib
libavutil      59. 39.100 / 59. 39.100`;

test("detecta que la compilación actual de ffmpeg-static no es distribuible", () => {
  const build = parseFfmpegBuild(GPL_BUILD_OUTPUT);
  assert.equal(build.version, "6.1.1-essentials_build-www.gyan.dev");
  assert.equal(build.redistributable, false);
  assert.deepEqual([...build.restrictedFlags], ["--enable-gpl", "--enable-version3"]);
});

test("acepta una compilación LGPL sin codificadores GPL", () => {
  const build = parseFfmpegBuild(LGPL_BUILD_OUTPUT);
  assert.equal(build.version, "n7.1");
  assert.equal(build.redistributable, true);
  assert.deepEqual([...build.restrictedFlags], []);
});

test("marca --enable-nonfree como no distribuible", () => {
  const build = parseFfmpegBuild("ffmpeg version x\nconfiguration: --enable-nonfree --enable-libfdk-aac\n");
  assert.equal(build.redistributable, false);
  assert.deepEqual([...build.restrictedFlags], ["--enable-nonfree"]);
});

test("una configuración ilegible nunca se aprueba por silencio", () => {
  // Sin línea de configuración no hay evidencia de que la compilación sea apta.
  const build = parseFfmpegBuild("ffmpeg version 7.0\nbuilt with gcc\n");
  assert.equal(build.redistributable, false);
  assert.deepEqual([...build.configuration], []);
});

test("el sidecar se busca por plataforma y arquitectura", () => {
  const path = sidecarBinaryPath("ffmpeg", "/repo");
  assert.match(path, /sidecars[\\/]ffmpeg[\\/]\w+-\w+[\\/]ffmpeg(\.exe)?$/u);
});

/**
 * El único salto de este archivo, y **no** mira el sidecar. Está medido, no supuesto.
 *
 * Las otras dos pruebas que tocan un binario —`shots-e2e` y `translation-multi-e2e`— se saltan sin
 * el FFmpeg que se distribuye porque miden lo que ese binario concreto sabe y no sabe hacer. Ésta
 * no: audita el que la aplicación vaya a resolver, sea el sidecar o el `ffmpeg-static` de
 * desarrollo, y esa pregunta tiene respuesta en las dos situaciones. Medido el 27 de agosto de 2026
 * escondiendo el sidecar: este archivo pasaba igual, 6 de 6. Ponerle aquí la guarda del sidecar
 * apagaría en un clon justo la comprobación de licencia, que es de lo que trata el archivo.
 *
 * Lo que sí puede faltar de verdad es FFmpeg entero: `ffmpeg-static` y `ffprobe-static` son
 * dependencias **opcionales** en `package.json`, así que un `pnpm install --no-optional`, una
 * plataforma sin binario publicado o una descarga fallida dejan a `resolveMediaBinary` sin nada que
 * devolver y sin nada que auditar. Ése, y sólo ése, es el caso que se salta.
 */
test("el binario realmente resuelto se puede auditar en cualquier momento", async (context) => {
  const binario = await resolveMediaBinary("ffmpeg").catch(() => null);
  if (binario === null) {
    context.skip(
      'No hay ningún FFmpeg que auditar en este equipo: compila el que se distribuye con "pnpm ffmpeg:build", instala las dependencias opcionales o define SINCRO_FFMPEG.'
    );
    return;
  }
  // No afirma que la compilación actual sea apta —hoy no lo es— sino que su estado es medible.
  const build = await inspectMediaBinaryBuild(binario);
  assert.equal(typeof build.redistributable, "boolean");
  assert.ok(build.version.length > 0);
});
