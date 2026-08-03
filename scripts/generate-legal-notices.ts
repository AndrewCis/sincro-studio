/**
 * Genera el inventario de terceros que viaja dentro del producto.
 *
 * Produce dos archivos con propósitos distintos:
 *
 * - `dist-legal/sbom.json`, para auditoría: qué versión exacta de qué componente se distribuyó.
 * - `THIRD-PARTY-NOTICES.md`, para el usuario: los avisos que muchas licencias obligan a incluir
 *   con el binario. Sin él, distribuir react, tslib o el propio Electron incumple sus términos.
 *
 * Se enumeran **sólo las dependencias de producción**, porque son las únicas que electron-builder
 * empaqueta. Las de desarrollo no se distribuyen y meterlas aquí daría una imagen falsa de lo que
 * el usuario recibe. Lo que no vive en `node_modules` —los sidecars de FFmpeg, CPython, los modelos
 * y los paquetes de Python del worker— se declara aparte, porque llega por otras vías y su omisión
 * sería justo el error que este archivo existe para evitar.
 *
 * Uso: `pnpm legal`
 */

import { readdir, readFile, mkdir, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { runCommand } from "../packages/media-core/src/index.js";

const repositoryRoot = fileURLToPath(new URL("../", import.meta.url));

interface PnpmNode {
  version?: string;
  path?: string;
  dependencies?: Record<string, PnpmNode>;
}

export interface BundledPackage {
  name: string;
  version: string;
  license: string;
  /** Texto de licencia encontrado junto al paquete, cuando lo publica. */
  licenseFile: string | null;
  homepage: string;
}

/** Aplana el árbol de pnpm a un conjunto de paquetes únicos por nombre y versión. */
export function flattenDependencyTree(roots: readonly PnpmNode[]): Map<string, string> {
  const found = new Map<string, string>();
  const walk = (dependencies: Record<string, PnpmNode> | undefined): void => {
    for (const [name, node] of Object.entries(dependencies ?? {})) {
      if (!node.version || !node.path) continue;
      const key = `${name}@${node.version}`;
      if (found.has(key)) continue;
      found.set(key, node.path);
      walk(node.dependencies);
    }
  };
  for (const root of roots) walk(root.dependencies);
  return found;
}

/** Normaliza el campo de licencia, que npm permite escribir de varias formas. */
export function readLicenseField(manifest: Record<string, unknown>): string {
  const license = manifest.license;
  if (typeof license === "string" && license.trim()) return license.trim();
  if (license && typeof license === "object" && typeof (license as { type?: unknown }).type === "string") {
    return (license as { type: string }).type;
  }
  const legacy = manifest.licenses;
  if (Array.isArray(legacy)) {
    const types = legacy
      .map((entry) => (entry && typeof entry === "object" ? (entry as { type?: unknown }).type : entry))
      .filter((type): type is string => typeof type === "string");
    if (types.length > 0) return types.join(" OR ");
  }
  // Se marca en vez de asumir: un paquete sin licencia declarada es un problema legal, no un detalle.
  return "SIN DECLARAR";
}

const LICENSE_FILENAMES = /^(licen[cs]e|copying|notice)(\.(md|txt|markdown))?$/iu;

async function findLicenseText(directory: string): Promise<string | null> {
  const entries = await readdir(directory).catch(() => [] as string[]);
  const match = entries.find((entry) => LICENSE_FILENAMES.test(entry));
  if (!match) return null;
  const text = await readFile(join(directory, match), "utf8").catch(() => null);
  return text ? text.trim() : null;
}

/**
 * Componentes que se distribuyen pero no viven en `node_modules`.
 *
 * Electron se lista aquí y no como dependencia porque es de desarrollo en `package.json`: su runtime
 * sí viaja dentro del instalador, así que omitirlo por seguir la lista de npm sería un error.
 */
const EXTERNAL_COMPONENTS: readonly BundledPackage[] = [
  {
    name: "Electron",
    version: "43.x",
    license: "MIT (con Chromium y Node.js bajo sus propias licencias)",
    licenseFile: null,
    homepage: "https://github.com/electron/electron/blob/main/LICENSE"
  },
  {
    name: "FFmpeg y ffprobe (sidecars)",
    version: "compilación propia LGPL",
    license: "LGPL-2.1-or-later",
    licenseFile: null,
    homepage: "sidecars/ffmpeg/COPYING.LGPLv2.1"
  }
];

function renderNotices(packages: readonly BundledPackage[]): string {
  const lines: string[] = [
    "# Avisos de terceros",
    "",
    "Sincro Studio incorpora software de terceros. Este archivo reúne sus avisos de licencia, que",
    "en muchos casos son condición para poder distribuir el binario.",
    "",
    "Generado con `pnpm legal` a partir de las dependencias de producción reales. No editar a mano.",
    "",
    "Sin fecha a propósito: un sello que cambia cada día ensucia el árbol en cada regeneración, y un",
    "diff falso acaba enseñando a ignorar los de verdad. Cuándo cambió esto lo dice el historial.",
    "",
    "Lo que se descarga **después** de instalar —el runtime de Python, sus paquetes y los modelos—",
    "no se distribuye con el producto y tiene su propio inventario en",
    "`docs/MODEL_AND_BINARY_LICENSES.md`.",
    "",
    "## Resumen por licencia",
    ""
  ];

  const byLicense = new Map<string, string[]>();
  for (const item of packages) {
    const list = byLicense.get(item.license) ?? [];
    list.push(`${item.name} ${item.version}`);
    byLicense.set(item.license, list);
  }
  for (const [license, names] of [...byLicense.entries()].sort()) {
    lines.push(`- **${license}** — ${names.length} componente(s): ${names.join(", ")}`);
  }

  lines.push("", "## Textos de licencia", "");
  for (const item of packages) {
    lines.push(`### ${item.name} ${item.version}`, "", `Licencia: ${item.license}`, "");
    if (item.homepage) lines.push(`Origen: ${item.homepage}`, "");
    if (item.licenseFile) {
      lines.push("```text", item.licenseFile, "```", "");
    } else {
      lines.push("_El paquete no publica un archivo de licencia; ver el origen._", "");
    }
  }
  return `${lines.join("\n")}\n`;
}

/**
 * Formas de invocar a pnpm, en orden de preferencia.
 *
 * Ejecutado con `pnpm legal`, el propio pnpm deja la ruta de su entrada JavaScript en
 * `npm_execpath`, y lanzarla con node evita depender del `PATH` —que en este proyecto no siempre la
 * tiene, porque se trabaja con un Node portátil—.
 *
 * En Windows **no** se prueba `pnpm.cmd`: desde la mitigación de CVE-2024-27980, `spawn` rechaza
 * con `EINVAL` cualquier `.cmd` o `.bat` sin shell, así que ese camino no existe. La alternativa es
 * corepack, que viaja con Node y cuya entrada también es JavaScript.
 */
export function pnpmCandidates(
  execPath: string | undefined,
  platform: NodeJS.Platform,
  nodePath: string
): { executable: string; prefix: string[] }[] {
  const candidates: { executable: string; prefix: string[] }[] = [];
  if (/\.[cm]?js$/u.test(execPath ?? "")) {
    candidates.push({ executable: nodePath, prefix: [execPath!] });
  } else if (execPath) {
    candidates.push({ executable: execPath, prefix: [] });
  }
  const corepackJs = join(dirname(nodePath), "node_modules", "corepack", "dist", "corepack.js");
  candidates.push({ executable: nodePath, prefix: [corepackJs, "pnpm"] });
  if (platform !== "win32") {
    candidates.push({ executable: "pnpm", prefix: [] });
    candidates.push({ executable: "corepack", prefix: ["pnpm"] });
  }
  return candidates;
}

export async function collectBundledPackages(): Promise<BundledPackage[]> {
  const listArgs = ["list", "--prod", "--depth", "Infinity", "--json"];
  let listed: Awaited<ReturnType<typeof runCommand>> | null = null;
  const failures: string[] = [];
  for (const { executable, prefix } of pnpmCandidates(process.env.npm_execpath, process.platform, process.execPath)) {
    const attempt = await runCommand(executable, [...prefix, ...listArgs])
      .catch((error: unknown) => { failures.push(`${executable}: ${error instanceof Error ? error.message : String(error)}`); return null; });
    if (attempt && attempt.exitCode === 0) { listed = attempt; break; }
    if (attempt) failures.push(`${executable}: salió con ${attempt.exitCode}`);
  }
  if (!listed) throw new Error(`No se pudo ejecutar pnpm. Intentos: ${failures.join(" · ")}`);
  if (listed.exitCode !== 0) {
    throw new Error(`No se pudo enumerar las dependencias de producción: ${listed.stderr.trim()}`);
  }
  const tree = JSON.parse(listed.stdout) as PnpmNode[];
  const flattened = flattenDependencyTree(tree);

  const packages: BundledPackage[] = [];
  for (const [key, directory] of flattened) {
    const at = key.lastIndexOf("@");
    const manifestRaw = await readFile(join(directory, "package.json"), "utf8").catch(() => null);
    const manifest = manifestRaw ? JSON.parse(manifestRaw) as Record<string, unknown> : {};
    packages.push({
      name: key.slice(0, at),
      version: key.slice(at + 1),
      license: readLicenseField(manifest),
      licenseFile: await findLicenseText(directory),
      homepage: typeof manifest.homepage === "string" ? manifest.homepage : ""
    });
  }
  packages.sort((left, right) => left.name.localeCompare(right.name));
  return [...packages, ...EXTERNAL_COMPONENTS];
}

async function main(): Promise<void> {
  const generatedAt = new Date().toISOString().slice(0, 10);
  const packages = await collectBundledPackages();
  const undeclared = packages.filter((item) => item.license === "SIN DECLARAR");

  const outputDirectory = resolve(repositoryRoot, "dist-legal");
  await mkdir(outputDirectory, { recursive: true });
  await writeFile(join(outputDirectory, "sbom.json"), `${JSON.stringify({
    bomFormat: "CycloneDX",
    specVersion: "1.5",
    metadata: { timestamp: generatedAt, component: { type: "application", name: "Sincro Studio" } },
    components: packages.map((item) => ({
      type: "library",
      name: item.name,
      version: item.version,
      licenses: [{ license: { name: item.license } }]
    }))
  }, null, 2)}\n`, "utf8");
  await writeFile(
    resolve(repositoryRoot, "THIRD-PARTY-NOTICES.md"),
    renderNotices(packages),
    "utf8"
  );

  console.log(`Componentes distribuidos: ${packages.length}`);
  console.log(`Sin texto de licencia junto al paquete: ${packages.filter((item) => !item.licenseFile).length}`);
  if (undeclared.length > 0) {
    console.error(`Sin licencia declarada: ${undeclared.map((item) => `${item.name}@${item.version}`).join(", ")}`);
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1].replace(/\\/gu, "/")}`).href) {
  await main();
}
