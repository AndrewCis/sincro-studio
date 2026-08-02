#!/usr/bin/env node
/**
 * Verifica que un binario de FFmpeg/ffprobe pueda distribuirse con el producto y que conserve
 * todo lo que Sincro Studio usa realmente.
 *
 * Dos comprobaciones independientes, porque fallan por motivos distintos:
 *
 *   1. Licencia. Una compilación con --enable-gpl, --enable-version3 o --enable-nonfree no puede
 *      acompañar a una aplicación propietaria (D-025). Una configuración ilegible tampoco aprueba.
 *   2. Capacidades. Una compilación demasiado recortada pasa la prueba de licencia y luego rompe
 *      la exportación de un usuario. Cada capacidad de esta lista está respaldada por una llamada
 *      real del código, no por precaución.
 *
 * Uso:
 *   pnpm ffmpeg:verify
 *   pnpm ffmpeg:verify -- --ffmpeg "C:\\ruta\\ffmpeg.exe" --ffprobe "C:\\ruta\\ffprobe.exe"
 */

import {
  inspectMediaBinaryBuild,
  parseFfmpegBuild,
  resolveMediaBinary,
  runCommand
} from "../packages/media-core/src/index.js";

/** Cada entrada declara por qué existe, para que nadie la recorte sin entender qué rompe. */
const REQUIRED_CAPABILITIES = {
  muxers: [
    { name: "wav", why: "audio PCM que consumen los modelos" },
    { name: "mp4", why: "copia con subtítulos de fuentes MP4/M4V" },
    { name: "mov", why: "copia con subtítulos de fuentes MOV" },
    { name: "matroska", why: "copia con subtítulos en MKV y destino de contenedores no soportados" },
    { name: "webm", why: "cierre de grabaciones audio/webm" },
    { name: "ogg", why: "cierre de grabaciones audio/ogg" },
    { name: "ipod", why: "cierre de grabaciones audio/mp4 en .m4a" },
    { name: "image2", why: "PNG de la forma de onda del estudio" }
  ],
  encoders: [
    { name: "pcm_s16le", why: "única codificación de audio del producto: WAV mono 16 kHz" },
    { name: "png", why: "forma de onda del estudio" },
    { name: "mov_text", why: "subtítulos dentro de MP4/MOV" },
    { name: "subrip", why: "subtítulos SRT en contenedores Matroska" },
    { name: "ass", why: "compatibilidad de subtítulos en Matroska" },
    { name: "webvtt", why: "salida WebVTT del estudio" }
  ],
  filters: [
    { name: "showwavespic", why: "forma de onda del estudio" },
    { name: "pan", why: "selección de un canal individual" },
    { name: "aformat", why: "normalización a mono antes de la forma de onda" }
  ],
  demuxers: [
    { name: "mov,mp4,m4a,3gp,3g2,mj2", why: "importar MP4/MOV/M4A" },
    { name: "matroska,webm", why: "importar MKV/WebM y grabaciones" },
    { name: "mp3", why: "importar MP3" },
    { name: "flac", why: "importar FLAC" },
    { name: "wav", why: "importar WAV y releer los PCM intermedios" },
    { name: "ogg", why: "importar OGG y grabaciones" },
    { name: "srt", why: "leer el SRT que se integra en la copia" }
  ]
} as const;

type Section = keyof typeof REQUIRED_CAPABILITIES;

const SECTION_FLAG: Record<Section, string> = {
  muxers: "-muxers",
  encoders: "-encoders",
  filters: "-filters",
  demuxers: "-demuxers"
};

function argumentValue(name: string): string | undefined {
  const index = process.argv.indexOf(`--${name}`);
  const value = index >= 0 ? process.argv[index + 1] : undefined;
  return value && !value.startsWith("--") ? value : undefined;
}

async function listCapabilities(binary: string, section: Section): Promise<string> {
  const result = await runCommand(binary, ["-hide_banner", SECTION_FLAG[section]]).catch(() => null);
  return result?.exitCode === 0 ? result.stdout : "";
}

interface Finding {
  section: Section;
  name: string;
  why: string;
}

async function main(): Promise<number> {
  const problems: string[] = [];

  for (const kind of ["ffmpeg", "ffprobe"] as const) {
    const binary = await resolveMediaBinary(kind, argumentValue(kind)).catch(() => null);
    if (!binary) {
      problems.push(`No se encontró ${kind}.`);
      continue;
    }
    // Un binario que no arranca y uno mal licenciado fallan igual en la comprobación de licencia,
    // pero se arreglan de forma muy distinta. Distinguirlos ahorra el diagnóstico.
    const probe = await runCommand(binary, ["-hide_banner", "-version"]).catch(() => null);
    if (!probe || probe.exitCode !== 0 || probe.stdout.trim().length === 0) {
      console.log(`\n${kind}: ${binary}`);
      console.log("  NO SE EJECUTA");
      console.log("  causa probable: faltan bibliotecas de runtime. Un binario MinGW enlazado");
      console.log("  dinámicamente necesita DLLs de MSYS2 y muere en silencio fuera de ese entorno.");
      console.log("  solución: compilar con --extra-ldflags=-static.");
      problems.push(`${kind} no se ejecuta en este entorno; probablemente le faltan DLLs de runtime.`);
      continue;
    }

    const build = await inspectMediaBinaryBuild(binary);
    console.log(`\n${kind}: ${binary}`);
    console.log(`  versión        ${build.version}`);
    console.log(`  distribuible   ${build.redistributable ? "sí" : "NO"}`);
    if (!build.redistributable) {
      const reason = build.restrictedFlags.length > 0
        ? build.restrictedFlags.join(" ")
        : "no se pudo leer la línea configuration:";
      console.log(`  motivo         ${reason}`);
      problems.push(`${kind} no es distribuible con el producto (${reason}).`);
    }
  }

  // Las capacidades sólo se piden a ffmpeg: ffprobe únicamente inspecciona.
  const ffmpeg = await resolveMediaBinary("ffmpeg", argumentValue("ffmpeg")).catch(() => null);
  if (ffmpeg) {
    const missing: Finding[] = [];
    for (const section of Object.keys(REQUIRED_CAPABILITIES) as Section[]) {
      const listing = await listCapabilities(ffmpeg, section);
      for (const entry of REQUIRED_CAPABILITIES[section]) {
        if (!listing.includes(entry.name)) missing.push({ section, name: entry.name, why: entry.why });
      }
    }
    console.log(`\ncapacidades requeridas: ${missing.length === 0 ? "todas presentes" : `${missing.length} ausentes`}`);
    for (const item of missing) {
      console.log(`  falta ${item.section.slice(0, -1)} ${item.name} — ${item.why}`);
      problems.push(`Falta ${item.name} (${item.why}).`);
    }
  }

  if (problems.length > 0) {
    console.error(`\nNo apto para distribuir. ${problems.length} problema(s):`);
    for (const problem of problems) console.error(`  - ${problem}`);
    return 1;
  }
  console.log("\nApto para distribuir: licencia y capacidades verificadas.");
  return 0;
}

export { parseFfmpegBuild, REQUIRED_CAPABILITIES };

main().then((code) => { process.exitCode = code; }).catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
