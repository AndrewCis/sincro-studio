import assert from "node:assert/strict";
import test from "node:test";
import {
  huggingFaceCacheDirectory,
  meetsFreeMemoryRequirement,
  parseNvidiaComputeAppsMiB,
  parseNvidiaGpuMemory,
  selectComputeCapabilities,
  virtualEnvironmentPython,
  ytDlpFallbackExecutable,
  type ComputeProbe
} from "../packages/platform-core/src/index.js";

function probe(overrides: Partial<ComputeProbe> = {}): ComputeProbe {
  return {
    platform: "win32",
    arch: "x64",
    cuda: null,
    metalAvailable: false,
    hostMemoryMiB: 32_768,
    ...overrides
  };
}

const RTX_3070 = { name: "NVIDIA GeForce RTX 3070", totalMiB: 8_192, usedMiB: 4_290, freeMiB: 3_728 };

test("interpreta la memoria disponible reportada por NVIDIA", () => {
  assert.deepEqual(parseNvidiaGpuMemory("NVIDIA GeForce RTX 3070, 8192, 4290, 3728\r\n"), RTX_3070);
  assert.equal(parseNvidiaGpuMemory("salida no compatible"), null);
  assert.equal(parseNvidiaComputeAppsMiB("1024\r\n2048\r\n"), 2_048);
  assert.equal(parseNvidiaComputeAppsMiB(""), 0);
});

test("elige CUDA cuando hay una GPU NVIDIA fuera de macOS", () => {
  const capabilities = selectComputeCapabilities(probe({ cuda: RTX_3070 }));
  assert.equal(capabilities.backend, "cuda");
  assert.equal(capabilities.reason, "cuda_device");
  assert.equal(capabilities.unifiedMemory, false);
  assert.deepEqual(capabilities.memory, { totalMiB: 8_192, freeMiB: 3_728 });
});

test("elige MPS en Apple Silicon y declara memoria unificada sin inventar memoria libre", () => {
  const capabilities = selectComputeCapabilities(
    probe({ platform: "darwin", arch: "arm64", metalAvailable: true, hostMemoryMiB: 16_384 })
  );
  assert.equal(capabilities.backend, "mps");
  assert.equal(capabilities.reason, "apple_metal");
  assert.equal(capabilities.unifiedMemory, true);
  assert.equal(capabilities.memory.totalMiB, 16_384);
  // Un número inventado de "VRAM libre" se compararía por error contra medidas de CUDA.
  assert.equal(capabilities.memory.freeMiB, null);
});

test("un Mac Intel cae a CPU porque queda fuera del primer port", () => {
  const capabilities = selectComputeCapabilities(probe({ platform: "darwin", arch: "x64" }));
  assert.equal(capabilities.backend, "cpu");
  assert.equal(capabilities.reason, "apple_metal_unsupported");
});

test("sin acelerador compatible el backend es CPU", () => {
  assert.equal(selectComputeCapabilities(probe()).backend, "cpu");
  assert.equal(selectComputeCapabilities(probe({ platform: "linux" })).reason, "no_accelerator");
});

test("nunca elige CUDA en macOS aunque se observe una GPU NVIDIA", () => {
  const capabilities = selectComputeCapabilities(
    probe({ platform: "darwin", arch: "arm64", metalAvailable: true, cuda: RTX_3070 })
  );
  assert.equal(capabilities.backend, "mps");
});

test("el umbral de memoria bloquea sólo cuando puede demostrarse que falta", () => {
  const cuda = selectComputeCapabilities(probe({ cuda: RTX_3070 }));
  const insufficient = meetsFreeMemoryRequirement(cuda, 4_800);
  assert.equal(insufficient.ok, false);
  assert.equal(insufficient.verified, true);
  assert.equal(insufficient.missingMiB, 1_072);

  const sufficient = meetsFreeMemoryRequirement(cuda, 3_000);
  assert.equal(sufficient.ok, true);
  assert.equal(sufficient.missingMiB, 0);
});

test("una plataforma que no reporta memoria libre no impide iniciar, pero no lo presenta como garantía", () => {
  const mps = selectComputeCapabilities(
    probe({ platform: "darwin", arch: "arm64", metalAvailable: true })
  );
  const verdict = meetsFreeMemoryRequirement(mps, 4_800);
  assert.equal(verdict.ok, true);
  assert.equal(verdict.verified, false);
});

test("resuelve rutas de runtime según la plataforma y no según el host actual", () => {
  assert.match(virtualEnvironmentPython("/repo", "darwin"), /\.venv[\\/]bin[\\/]python$/u);
  assert.match(virtualEnvironmentPython("C:\\repo", "win32"), /\.venv[\\/]Scripts[\\/]python\.exe$/u);
  assert.equal(ytDlpFallbackExecutable("darwin"), "yt-dlp");
  assert.equal(ytDlpFallbackExecutable("win32"), "yt-dlp.exe");
  assert.match(huggingFaceCacheDirectory("/repo"), /workers[\\/]local-asr[\\/]\.cache[\\/]huggingface$/u);
});
