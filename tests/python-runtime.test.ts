import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import test from "node:test";
import {
  derivePythonRuntimeState,
  installPythonRuntime,
  PythonRuntimeError,
  PYTHON_RUNTIME_CATALOG,
  REQUIRED_WORKER_MODULES,
  resolveTarExecutable,
  selectPythonRuntime,
  type PythonRuntimeObservation
} from "../packages/python-runtime/src/index.js";

function observation(overrides: Partial<PythonRuntimeObservation> = {}): PythonRuntimeObservation {
  return {
    executableExists: true,
    pythonPath: "/entorno/bin/python",
    version: "3.12.13",
    presentModules: [...REQUIRED_WORKER_MODULES],
    ...overrides
  };
}

test("sin intérprete el motor local está ausente", () => {
  const state = derivePythonRuntimeState(observation({ executableExists: false }));
  assert.equal(state.status, "missing");
  assert.equal(state.pythonPath, null);
  assert.deepEqual([...state.missingModules], [...REQUIRED_WORKER_MODULES]);
});

test("un intérprete que no responde cuenta como incompleto, no como listo", () => {
  // Una descarga interrumpida deja exactamente esto. Darlo por bueno haría fallar el primer
  // trabajo en vez de durante la instalación.
  const state = derivePythonRuntimeState(observation({ presentModules: null, version: null }));
  assert.equal(state.status, "incomplete");
  assert.match(state.detail, /a medias/u);
});

test("señala exactamente qué componentes faltan", () => {
  const state = derivePythonRuntimeState(observation({ presentModules: ["numpy", "soundfile"] }));
  assert.equal(state.status, "incomplete");
  assert.deepEqual([...state.missingModules], ["torch", "torchaudio", "transformers", "silero_vad"]);
  assert.match(state.detail, /torch/u);
});

test("con todo presente el motor está listo", () => {
  const state = derivePythonRuntimeState(observation());
  assert.equal(state.status, "ready");
  assert.equal(state.version, "3.12.13");
  assert.equal(state.missingModules.length, 0);
});

test("el catálogo fija versión, tamaño y checksum verificables", () => {
  for (const descriptor of PYTHON_RUNTIME_CATALOG) {
    assert.match(descriptor.version, /^3\.\d+\.\d+$/u);
    assert.ok(descriptor.sizeBytes > 1_000_000, `${descriptor.version} sin tamaño creíble`);
    // Un checksum sin fijar convertiría la verificación en teatro.
    assert.match(descriptor.sha256, /^[0-9a-f]{64}$/u, `${descriptor.version} sin checksum fijado`);
    assert.ok(descriptor.url.startsWith("https://"), "el runtime debe descargarse por HTTPS");
  }
  assert.equal(selectPythonRuntime("win32", "x64")?.version, "3.12.13");
  assert.equal(selectPythonRuntime("sunos", "sparc"), null);
});

test("una plataforma sin runtime preparado se explica en vez de fallar oscuramente", async () => {
  const target = await mkdtemp(join(tmpdir(), "sincro-python-"));
  try {
    await assert.rejects(
      installPythonRuntime({ targetDirectory: join(target, "python"), descriptor: null }),
      (error: unknown) => error instanceof PythonRuntimeError && error.code === "unsupported_platform"
    );
  } finally {
    await rm(target, { recursive: true, force: true });
  }
});

test("descarga, verifica y extrae un entorno completo", async (context) => {
  // Se construye un tar.gz real con la misma forma que el archivo oficial: una carpeta raíz que
  // contiene el entorno. Si `tar` no existe, la prueba se salta en vez de fingir que pasó.
  try {
    execFileSync(await resolveTarExecutable(), ["--version"], { stdio: "ignore" });
  } catch {
    context.skip("tar no está disponible en este equipo.");
    return;
  }

  const workspace = await mkdtemp(join(tmpdir(), "sincro-python-"));
  try {
    const source = join(workspace, "origen", "python", "Scripts");
    await mkdir(source, { recursive: true });
    await writeFile(join(source, "python.exe"), "binario de prueba");
    const archive = join(workspace, "runtime.tar.gz");
    execFileSync(await resolveTarExecutable(), ["-czf", archive, "-C", join(workspace, "origen"), "python"]);

    const bytes = await stat(archive);
    const { readFile } = await import("node:fs/promises");
    const sha256 = createHash("sha256").update(await readFile(archive)).digest("hex");

    const server = createServer(async (_request, response) => {
      const body = await readFile(archive);
      response.writeHead(200, { "content-length": String(body.byteLength) });
      response.end(body);
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as AddressInfo;

    const target = join(workspace, "instalado");
    try {
      await installPythonRuntime({
        targetDirectory: target,
        descriptor: {
          version: "3.12.13",
          platform: process.platform,
          arch: process.arch,
          url: `http://127.0.0.1:${port}/runtime.tar.gz`,
          sizeBytes: bytes.size,
          sha256,
          archiveRoot: "python"
        }
      });
    } finally {
      server.close();
    }

    // El contenido de la carpeta raíz del archivo queda directamente en el destino.
    assert.ok((await stat(join(target, "Scripts", "python.exe"))).size > 0);
    // El material temporal no sobrevive a una instalación correcta.
    await assert.rejects(stat(`${target}.descarga`));
  } finally {
    await rm(workspace, { recursive: true, force: true });
  }
});

test("un archivo con checksum distinto no llega a extraerse", async (context) => {
  try {
    execFileSync(await resolveTarExecutable(), ["--version"], { stdio: "ignore" });
  } catch {
    context.skip("tar no está disponible en este equipo.");
    return;
  }

  const workspace = await mkdtemp(join(tmpdir(), "sincro-python-"));
  try {
    const payload = Buffer.from("contenido que no coincide con el checksum anunciado");
    const server = createServer((_request, response) => {
      response.writeHead(200, { "content-length": String(payload.byteLength) });
      response.end(payload);
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as AddressInfo;
    const target = join(workspace, "instalado");
    try {
      await assert.rejects(installPythonRuntime({
        targetDirectory: target,
        descriptor: {
          version: "3.12.13",
          platform: process.platform,
          arch: process.arch,
          url: `http://127.0.0.1:${port}/runtime.tar.gz`,
          sizeBytes: payload.byteLength,
          sha256: "0".repeat(64),
          archiveRoot: "python"
        }
      }));
    } finally {
      server.close();
    }
    // Nada debe haber llegado al destino definitivo.
    await assert.rejects(stat(target));
  } finally {
    await rm(workspace, { recursive: true, force: true });
  }
});
