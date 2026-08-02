#!/usr/bin/env node
/**
 * Comprobación de instalación limpia sobre el paquete construido.
 *
 * No sustituye a una VM recién instalada, y no pretende hacerlo. Cubre la parte que más
 * probablemente esté mal y que una VM tampoco revelaría con claridad: que el paquete no arrastre
 * nada del entorno de desarrollo, y que en un equipo sin Python ni modelos la aplicación resuelva
 * sus rutas donde debe y explique exactamente qué falta.
 *
 * Lo que queda fuera está declarado al final del informe en vez de darse por hecho.
 *
 *   pnpm verify:package
 *   pnpm verify:package -- --package "D:\\otra\\win-unpacked"
 */

import { spawn } from "node:child_process";
import { access, mkdtemp, readdir, rm, stat } from "node:fs/promises";
import { constants } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { inspectMediaBinaryBuild } from "../packages/media-core/src/index.js";
import { inspectModelCatalog, missingRequiredModels } from "../packages/model-core/src/index.js";
import {
  configureRuntimeLayout,
  huggingFaceCacheDirectory,
  pythonRuntimeCandidates,
  sidecarDirectory
} from "../packages/platform-core/src/index.js";
import { inspectPythonRuntime } from "../packages/python-runtime/src/index.js";

interface Check {
  name: string;
  ok: boolean;
  detail: string;
}

const checks: Check[] = [];

function record(name: string, ok: boolean, detail: string): void {
  checks.push({ name, ok, detail });
  console.log(`${ok ? "  ok  " : " FALLA"}  ${name}`);
  if (!ok || process.env.SINCRO_VERBOSE) console.log(`        ${detail}`);
}

async function exists(path: string): Promise<boolean> {
  try {
    await access(path, constants.F_OK);
    return true;
  } catch {
    return false;
  }
}

async function walk(root: string): Promise<string[]> {
  const entries = await readdir(root, { withFileTypes: true, recursive: true }).catch(() => null);
  if (!entries) return [];
  return entries.filter((entry) => entry.isFile()).map((entry) => {
    const parent = (entry as { parentPath?: string; path?: string }).parentPath
      ?? (entry as { path?: string }).path
      ?? root;
    return join(parent, entry.name);
  });
}

function argumentValue(name: string): string | undefined {
  const index = process.argv.indexOf(`--${name}`);
  const value = index >= 0 ? process.argv[index + 1] : undefined;
  return value && !value.startsWith("--") ? value : undefined;
}

/** Nada de esto puede viajar dentro del paquete. Cada entrada explica por qué. */
const FORBIDDEN = [
  { label: "ffmpeg-static", pattern: /ffmpeg-static/iu, why: "compilación GPL-3.0; distribuirla desharía P0-09 (D-025)" },
  { label: "ffprobe-static", pattern: /ffprobe-static/iu, why: "su binario también es GPL-3.0" },
  { label: "el entorno .venv", pattern: /[\\/]\.venv[\\/]/u, why: "entorno de desarrollo del equipo que compiló" },
  { label: "la caché de Hugging Face", pattern: /huggingface/iu, why: "son gigabytes y pertenecen al usuario" },
  { label: "artifacts de desarrollo", pattern: /[\\/]artifacts[\\/]/u, why: "resultados de desarrollo" },
  { label: "la documentación interna", pattern: /[\\/]docs[\\/].*\.md$/u, why: "documentación interna del proyecto" },
  { label: "el código de pruebas", pattern: /[\\/]dist[\\/]tests[\\/]/u, why: "código de pruebas" }
];

async function main(): Promise<number> {
  const packageRoot = resolve(argumentValue("package") ?? join(process.cwd(), "dist-installer", "win-unpacked"));
  console.log(`Paquete: ${packageRoot}\n`);
  if (!(await exists(packageRoot))) {
    console.error("No existe el paquete. Ejecuta antes: pnpm package");
    return 1;
  }

  console.log("Contenido del paquete");
  const files = await walk(packageRoot);
  record("el paquete tiene contenido", files.length > 50, `${files.length} archivos`);

  for (const rule of FORBIDDEN) {
    const offenders = files.filter((file) => rule.pattern.test(file));
    record(
      `no viaja ${rule.label}`,
      offenders.length === 0,
      offenders.length === 0 ? rule.why : `${offenders.length} coincidencia(s): ${offenders[0]}`
    );
  }

  const resources = join(packageRoot, "resources");
  const workers = (await walk(join(resources, "workers"))).filter((file) => file.endsWith(".py"));
  record("los workers de Python van como archivos reales", workers.length >= 8,
    `${workers.length} archivos .py fuera del asar; Python no puede importar desde dentro`);
  record("el script de credenciales es ejecutable por PowerShell",
    await exists(join(resources, "scripts", "windows-credential-store.ps1")),
    "PowerShell no puede ejecutar un script empaquetado en el asar");

  console.log("\nBinarios multimedia del paquete");
  const suffix = process.platform === "win32" ? ".exe" : "";
  for (const kind of ["ffmpeg", "ffprobe"] as const) {
    const binary = join(resources, "sidecars", "ffmpeg", `${process.platform}-${process.arch}`, `${kind}${suffix}`);
    if (!(await exists(binary))) {
      record(`${kind} incluido`, false, `no se encontró en ${binary}`);
      continue;
    }
    const build = await inspectMediaBinaryBuild(binary);
    record(`${kind} es distribuible`, build.redistributable,
      build.redistributable ? `${build.version}, sin banderas restringidas` : build.restrictedFlags.join(" "));
  }
  record("el texto de la LGPL acompaña al binario",
    await exists(join(resources, "sidecars", "ffmpeg", `${process.platform}-${process.arch}`, "COPYING.LGPLv2.1")),
    "la LGPL obliga a distribuir su texto junto al binario");

  console.log("\nEquipo limpio: dónde resuelve sus rutas");
  const userData = await mkdtemp(join(tmpdir(), "sincro-limpio-"));
  try {
    configureRuntimeLayout({ packaged: true, resourcesPath: resources, userDataPath: userData });

    const cache = huggingFaceCacheDirectory();
    record("la caché de modelos va a datos del usuario", cache.startsWith(userData),
      `${cache} — el directorio de instalación no es escribible`);
    record("los sidecars se buscan dentro del paquete", sidecarDirectory().startsWith(resources),
      sidecarDirectory());
    const pythonDirs = pythonRuntimeCandidates();
    record("Python se busca en el paquete y en datos del usuario",
      pythonDirs.length === 2 && pythonDirs[0]!.startsWith(resources) && pythonDirs[1]!.startsWith(userData),
      pythonDirs.join(" · "));

    console.log("\nEquipo limpio: qué reporta que le falta");
    const runtime = await inspectPythonRuntime(pythonDirs[1]!);
    record("detecta que no hay motor local", runtime.status === "missing", runtime.detail);

    const models = await inspectModelCatalog(cache);
    const missing = missingRequiredModels(models);
    record("detecta que no hay modelos", missing.length === 2,
      `${missing.length} modelo(s) obligatorio(s) ausentes: ${missing.map((m) => m.descriptor.id).join(", ")}`);
    record("explica para qué sirve cada modelo que falta",
      missing.every((model) => model.descriptor.neededFor.length > 20),
      missing.map((model) => model.descriptor.neededFor).join(" / "));
  } finally {
    configureRuntimeLayout({ packaged: false });
    await rm(userData, { recursive: true, force: true });
  }

  console.log("\nArranque sin el entorno de desarrollo");
  const executable = join(packageRoot, "Sincro Studio.exe");
  if (await exists(executable)) {
    const isolated = await mkdtemp(join(tmpdir(), "sincro-arranque-"));
    try {
      // Se limpian las variables que apuntan al repositorio: si la aplicación necesitara alguna,
      // aquí es donde tiene que notarse y no en el equipo de un comprador.
      const environment = { ...process.env };
      for (const key of Object.keys(environment)) {
        if (key.startsWith("SINCRO_") || key === "HF_HOME") delete environment[key];
      }
      const child = spawn(executable, [`--user-data-dir=${isolated}`], {
        env: environment,
        stdio: "ignore",
        windowsHide: true
      });
      const alive = await new Promise<boolean>((resolveAlive) => {
        const timer = setTimeout(() => resolveAlive(true), 8_000);
        child.once("exit", () => { clearTimeout(timer); resolveAlive(false); });
        child.once("error", () => { clearTimeout(timer); resolveAlive(false); });
      });
      if (alive) child.kill();
      record("la aplicación arranca sin variables del repositorio", alive,
        alive ? "sigue viva a los 8 segundos" : "murió antes de 8 segundos");
    } finally {
      await rm(isolated, { recursive: true, force: true }).catch(() => undefined);
    }
  } else {
    record("ejecutable presente", false, executable);
  }

  const failed = checks.filter((check) => !check.ok);
  console.log(`\n${checks.length - failed.length}/${checks.length} comprobaciones correctas.`);
  console.log([
    "",
    "Lo que esta comprobación NO cubre y sigue pendiente de una máquina limpia real:",
    "  - descargar torch con CUDA (~2,7 GB) y ejecutar una transcripción local completa;",
    "  - el recorrido visual: importar, elegir pista, revisar en el estudio y exportar;",
    "  - instalar y desinstalar con NSIS comprobando que no se borran los resultados;",
    "  - SmartScreen y antivirus sobre un ejecutable sin firmar."
  ].join("\n"));

  if (failed.length > 0) {
    console.error(`\n${failed.length} comprobación(es) fallaron:`);
    for (const check of failed) console.error(`  - ${check.name}: ${check.detail}`);
    return 1;
  }
  return 0;
}

main().then((code) => { process.exitCode = code; }).catch((error: unknown) => {
  console.error(error instanceof Error ? error.stack ?? error.message : String(error));
  process.exitCode = 1;
});
