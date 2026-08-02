#!/usr/bin/env node
/**
 * Ejecuta el benchmark sobre una carpeta de medios y resume los resultados.
 *
 * Existe porque P0-04 pide una matriz de duraciones reales, no una ejecución suelta, y porque
 * comparar archivos entre sí es lo que revela las cosas que una sola medición esconde: cuánto pesa
 * la carga de modelos frente al audio, cómo varía el pico de memoria entre bloques, o si la
 * velocidad se mantiene al crecer la duración.
 *
 * Cada archivo corre en su propio proceso. No es un detalle de estilo: una ejecución real murió por
 * agotar la memoria del sistema, y aislar los procesos evita que un archivo arrastre al siguiente.
 * Un fallo tampoco detiene el lote —se registra y se continúa—, igual que hace la cola.
 *
 *   pnpm benchmark:corpus -- --input "D:\\curso" --output artifacts\\corpus
 */

import { spawn } from "node:child_process";
import { readdir, readFile, writeFile, mkdir } from "node:fs/promises";
import { extname, join, resolve } from "node:path";

const MEDIA_EXTENSIONS = new Set([".mp4", ".mov", ".mkv", ".m4a", ".mp3", ".wav", ".flac", ".webm"]);

interface FileOutcome {
  file: string;
  outputDirectory: string;
  ok: boolean;
  durationMinutes: number | null;
  elapsedMinutes: number | null;
  realtimeFactor: number | null;
  peakVramMiB: number | null;
  words: number | null;
  cues: number | null;
  warnings: number | null;
  wordsOutsideSpeech: number | null;
  detail: string;
}

function argumentValue(name: string): string | undefined {
  const index = process.argv.indexOf(`--${name}`);
  const value = index >= 0 ? process.argv[index + 1] : undefined;
  return value && !value.startsWith("--") ? value : undefined;
}

/** Nombre de carpeta estable: permite reanudar un lote interrumpido sin repetir lo hecho. */
function slugFor(file: string): string {
  return file
    .replace(/\.[^.]+$/u, "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, "-")
    .replace(/^-+|-+$/gu, "")
    .slice(0, 60);
}

async function runOne(input: string, outputDirectory: string): Promise<{ code: number; stderr: string }> {
  return new Promise((resolvePromise) => {
    const child = spawn(process.execPath, [
      resolve("node_modules/tsx/dist/cli.mjs"),
      resolve("apps/cli/src/index.ts"),
      "run", input,
      "--track", "0",
      "--chars", "42",
      "--output", outputDirectory
    ], { stdio: ["ignore", "ignore", "pipe"], windowsHide: true });
    let stderr = "";
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk: string) => {
      stderr += chunk;
      // El progreso se reemite tal cual: un lote de una hora sin señales parece colgado.
      const lines = chunk.trim().split(/\r?\n/u);
      const last = lines.at(-1);
      if (last?.startsWith("[local]")) process.stderr.write(`    ${last}\n`);
    });
    child.once("close", (code) => resolvePromise({ code: code ?? -1, stderr }));
  });
}

async function readOutcome(file: string, outputDirectory: string): Promise<Partial<FileOutcome>> {
  const raw = await readFile(join(outputDirectory, "benchmark.json"), "utf8").catch(() => null);
  if (!raw) return {};
  try {
    const report = JSON.parse(raw) as {
      source?: { durationSeconds?: number };
      providers?: {
        elapsedMs?: number; realtimeFactor?: number; peakVramMiB?: number;
        wordCount?: number; cueCount?: number; qaWarningCount?: number; wordsOutsideSpeech?: number;
      }[];
    };
    const provider = report.providers?.[0];
    return {
      durationMinutes: report.source?.durationSeconds ? report.source.durationSeconds / 60 : null,
      elapsedMinutes: provider?.elapsedMs ? provider.elapsedMs / 60_000 : null,
      realtimeFactor: provider?.realtimeFactor ?? null,
      peakVramMiB: provider?.peakVramMiB ?? null,
      words: provider?.wordCount ?? null,
      cues: provider?.cueCount ?? null,
      warnings: provider?.qaWarningCount ?? null,
      wordsOutsideSpeech: provider?.wordsOutsideSpeech ?? null
    };
  } catch {
    return {};
  }
}

async function main(): Promise<number> {
  const input = argumentValue("input");
  const outputRoot = resolve(argumentValue("output") ?? join("artifacts", "corpus"));
  if (!input) {
    console.error("Uso: benchmark:corpus -- --input <carpeta> [--output <carpeta>]");
    return 1;
  }

  const directory = resolve(input);
  const files = (await readdir(directory))
    .filter((name) => MEDIA_EXTENSIONS.has(extname(name).toLowerCase()))
    .sort((left, right) => left.localeCompare(right, "es", { numeric: true }));
  if (files.length === 0) {
    console.error(`No hay medios reconocibles en ${directory}`);
    return 1;
  }

  await mkdir(outputRoot, { recursive: true });
  console.log(`${files.length} archivo(s) en ${directory}\n`);

  const outcomes: FileOutcome[] = [];
  for (const [index, file] of files.entries()) {
    const outputDirectory = join(outputRoot, `${String(index + 1).padStart(2, "0")}-${slugFor(file)}`);
    console.log(`[${index + 1}/${files.length}] ${file}`);
    const started = Date.now();
    const { code, stderr } = await runOne(join(directory, file), outputDirectory);
    const metrics = await readOutcome(file, outputDirectory);
    const ok = code === 0 && metrics.cues !== undefined && metrics.cues !== null;
    outcomes.push({
      file,
      outputDirectory,
      ok,
      durationMinutes: metrics.durationMinutes ?? null,
      elapsedMinutes: metrics.elapsedMinutes ?? null,
      realtimeFactor: metrics.realtimeFactor ?? null,
      peakVramMiB: metrics.peakVramMiB ?? null,
      words: metrics.words ?? null,
      cues: metrics.cues ?? null,
      warnings: metrics.warnings ?? null,
      wordsOutsideSpeech: metrics.wordsOutsideSpeech ?? null,
      // Sólo se guarda la última línea del error: el stderr completo puede traer rutas del usuario.
      detail: ok
        ? "correcto"
        : (stderr.trim().split(/\r?\n/u).filter(Boolean).at(-1) ?? `código ${code}`).slice(0, 200)
    });
    const wall = ((Date.now() - started) / 60_000).toFixed(1);
    console.log(ok
      ? `    ok · ${metrics.cues} cues · pico ${metrics.peakVramMiB} MiB · ${wall} min de reloj\n`
      : `    FALLÓ · ${outcomes.at(-1)?.detail}\n`);
  }

  const done = outcomes.filter((outcome) => outcome.ok);
  const totalAudio = done.reduce((sum, outcome) => sum + (outcome.durationMinutes ?? 0), 0);
  const totalWork = done.reduce((sum, outcome) => sum + (outcome.elapsedMinutes ?? 0), 0);
  const summary = {
    createdAt: new Date().toISOString(),
    directory,
    files: files.length,
    completed: done.length,
    failed: outcomes.length - done.length,
    totalAudioMinutes: Number(totalAudio.toFixed(1)),
    totalProcessingMinutes: Number(totalWork.toFixed(1)),
    aggregateRealtimeFactor: totalWork > 0 ? Number((totalAudio / totalWork).toFixed(2)) : null,
    peakVramMiB: Math.max(0, ...done.map((outcome) => outcome.peakVramMiB ?? 0)),
    totalCues: done.reduce((sum, outcome) => sum + (outcome.cues ?? 0), 0),
    totalWords: done.reduce((sum, outcome) => sum + (outcome.words ?? 0), 0),
    outcomes
  };
  await writeFile(join(outputRoot, "corpus-summary.json"), `${JSON.stringify(summary, null, 2)}\n`, "utf8");

  console.log("─".repeat(78));
  console.log(`${done.length}/${files.length} completados · ${summary.totalAudioMinutes} min de audio `
    + `en ${summary.totalProcessingMinutes} min · ${summary.aggregateRealtimeFactor}× tiempo real`);
  console.log(`pico global ${summary.peakVramMiB} MiB · ${summary.totalCues} cues · ${summary.totalWords} palabras`);
  console.log(`resumen: ${join(outputRoot, "corpus-summary.json")}`);
  for (const outcome of outcomes.filter((item) => !item.ok)) {
    console.log(`  falló ${outcome.file}: ${outcome.detail}`);
  }
  return 0;
}

main().then((code) => { process.exitCode = code; }).catch((error: unknown) => {
  console.error(error instanceof Error ? error.stack ?? error.message : String(error));
  process.exitCode = 1;
});
