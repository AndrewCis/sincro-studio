import assert from "node:assert/strict";
import { access, readdir } from "node:fs/promises";
import { constants } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import {
  checkDiskSpace,
  deriveModelStatus,
  inspectModelCatalog,
  isWeightFile,
  MODEL_CATALOG,
  missingRequiredModels,
  parseCacheManifest,
  planModelDownloads,
  repositoryCacheDirectory,
  type ModelDescriptor,
  type ModelInspection
} from "../packages/model-core/src/index.js";

const DESCRIPTOR: ModelDescriptor = {
  id: "prueba",
  repository: "org/modelo",
  purpose: "transcription",
  approximateBytes: 1_000,
  neededFor: "probar",
  requirement: "required",
  minimumFreeMemoryMiB: 100,
  license: "Apache-2.0"
};

function inspection(overrides: Partial<ModelInspection> = {}): ModelInspection {
  return { snapshot: null, manifest: null, revision: "abc", incompleteBlobs: 0, ...overrides };
}

test("un modelo sin carpeta está ausente", () => {
  const state = deriveModelStatus(DESCRIPTOR, inspection());
  assert.equal(state.status, "missing");
  assert.equal(state.presentBytes, 0);
});

test("sin archivo de pesos el modelo está incompleto aunque haya configuración", () => {
  const state = deriveModelStatus(DESCRIPTOR, inspection({
    snapshot: [
      { name: "config.json", sizeBytes: 500 },
      { name: "tokenizer_config.json", sizeBytes: 200 }
    ]
  }));
  assert.equal(state.status, "incomplete");
  assert.match(state.detail, /pesos/u);
  assert.equal(state.presentBytes, 700);
});

test("una descarga a medias deja el modelo incompleto y se anuncia como reanudable", () => {
  const state = deriveModelStatus(DESCRIPTOR, inspection({
    snapshot: [{ name: "model.safetensors", sizeBytes: 900 }],
    incompleteBlobs: 1
  }));
  assert.equal(state.status, "incomplete");
  assert.match(state.detail, /reanudar/u);
});

test("un peso con tamaño distinto del manifiesto se considera corrupto", () => {
  const state = deriveModelStatus(DESCRIPTOR, inspection({
    snapshot: [{ name: "model.safetensors", sizeBytes: 900 }],
    manifest: { files: { "model.safetensors": { size: 1_000 } } }
  }));
  assert.equal(state.status, "incomplete");
  assert.deepEqual([...state.corruptedFiles], ["model.safetensors"]);
});

test("faltar documentación no invalida un modelo sano", () => {
  // transformers no descarga README ni LICENSE, así que exigir el manifiesto completo marcaría
  // como rotos modelos que funcionan. Medido sobre una caché real.
  const state = deriveModelStatus(DESCRIPTOR, inspection({
    snapshot: [
      { name: "model.safetensors", sizeBytes: 1_000 },
      { name: "config.json", sizeBytes: 50 }
    ],
    manifest: {
      files: {
        "model.safetensors": { size: 1_000 },
        "config.json": { size: 50 },
        "README.md": { size: 9_000 },
        "LICENSE.txt": { size: 1_100 }
      }
    }
  }));
  assert.equal(state.status, "ready");
});

test("reconoce las extensiones que contienen pesos", () => {
  for (const name of ["model.safetensors", "pytorch_model.bin", "m.pt", "m.onnx", "m.gguf"]) {
    assert.equal(isWeightFile(name), true, name);
  }
  for (const name of ["config.json", "README.md", "vocab.txt"]) {
    assert.equal(isWeightFile(name), false, name);
  }
});

test("lee un manifiesto de Hugging Face y descarta uno inservible", () => {
  const manifest = parseCacheManifest({
    format_version: 1,
    files: { "model.safetensors": { size: 1_835_545_960, blob_id: "f47a" } }
  });
  assert.equal(manifest?.files["model.safetensors"]?.size, 1_835_545_960);
  assert.equal(parseCacheManifest({ files: {} }), null);
  assert.equal(parseCacheManifest(null), null);
  assert.equal(parseCacheManifest({ archivos: {} }), null);
});

test("el plan de descarga omite lo que ya está listo y suma el resto", () => {
  const states = [
    deriveModelStatus({ ...DESCRIPTOR, id: "a", approximateBytes: 100 }, inspection({
      snapshot: [{ name: "model.safetensors", sizeBytes: 100 }]
    })),
    deriveModelStatus({ ...DESCRIPTOR, id: "b", approximateBytes: 200 }, inspection()),
    deriveModelStatus({ ...DESCRIPTOR, id: "c", approximateBytes: 300 }, inspection())
  ];
  const plan = planModelDownloads(states, ["a", "b"]);
  assert.deepEqual(plan.models.map((state) => state.descriptor.id), ["b"]);
  assert.equal(plan.totalBytes, 200);
});

test("un modelo a medias cuenta entero en el espacio requerido", () => {
  // Reanudar puede ahorrar tiempo, pero prometer menos espacio y quedarse sin disco es peor.
  const partial = deriveModelStatus({ ...DESCRIPTOR, approximateBytes: 1_000 }, inspection({
    snapshot: [{ name: "model.safetensors", sizeBytes: 400 }],
    incompleteBlobs: 1
  }));
  assert.equal(planModelDownloads([partial], ["prueba"]).totalBytes, 1_000);
});

test("el espacio en disco incluye margen y explica cuánto falta", () => {
  const insufficient = checkDiskSpace(10, 5, 3);
  assert.equal(insufficient.ok, false);
  assert.equal(insufficient.requiredBytes, 13);
  assert.equal(insufficient.shortfallBytes, 8);
  assert.equal(checkDiskSpace(10, 20, 3).ok, true);
});

test("señala los modelos obligatorios que impiden usar la ruta local", () => {
  const states = MODEL_CATALOG.map((descriptor) => deriveModelStatus(descriptor, inspection()));
  const missing = missingRequiredModels(states);
  assert.equal(missing.length, 2);
  assert.deepEqual(
    missing.map((state) => state.descriptor.purpose).sort(),
    ["alignment", "transcription"]
  );
});

test("el catálogo declara todo lo que la interfaz necesita mostrar", () => {
  for (const descriptor of MODEL_CATALOG) {
    assert.ok(descriptor.neededFor.length > 10, `${descriptor.id} sin explicación`);
    assert.ok(descriptor.approximateBytes > 0, `${descriptor.id} sin tamaño`);
    assert.ok(descriptor.license.length > 0, `${descriptor.id} sin licencia`);
  }
  const identifiers = MODEL_CATALOG.map((descriptor) => descriptor.id);
  assert.equal(new Set(identifiers).size, identifiers.length, "identificadores duplicados");
});

test("construye la ruta de caché con el formato de Hugging Face", () => {
  assert.match(
    repositoryCacheDirectory("/cache", "CohereLabs/cohere-transcribe-03-2026"),
    /hub[\\/]models--CohereLabs--cohere-transcribe-03-2026$/u
  );
});

test("clasifica correctamente la caché real de este equipo", async (context) => {
  const cacheRoot = join(process.cwd(), "workers", "local-asr", ".cache", "huggingface");
  try {
    await access(join(cacheRoot, "hub"), constants.R_OK);
  } catch {
    context.skip("No hay caché de modelos en este equipo.");
    return;
  }
  const states = await inspectModelCatalog(cacheRoot);
  assert.ok(states.length > 0, "el catálogo no puede estar vacío");

  /**
   * Lo que se comprueba es que el veredicto **coincida con el disco**, no cuál es.
   *
   * Antes esta prueba afirmaba que a M2M100 le faltaban los pesos, que era verdad el día que se
   * escribió y dejó de serlo en cuanto alguien los descargó. Un hecho del entorno cambia sin que
   * cambie el código: convertirlo en aserción sólo garantiza un rojo que no significa nada.
   */
  for (const state of states) {
    if (state.status === "missing") continue;
    const snapshot = join(repositoryCacheDirectory(cacheRoot, state.descriptor.repository), "snapshots");
    let weights = false;
    try {
      for (const revision of await readdir(snapshot)) {
        const files = await readdir(join(snapshot, revision));
        if (files.some((name) => isWeightFile(name))) weights = true;
      }
    } catch {
      weights = false;
    }
    if (state.status === "ready") {
      assert.ok(weights, `${state.descriptor.id} se declara listo sin un archivo de pesos en disco`);
    } else {
      assert.ok(!weights, `${state.descriptor.id} se declara incompleto teniendo pesos`);
      // Incompleto sin decir qué falta es lo mismo que no decir nada.
      assert.notEqual((state.detail ?? "").trim(), "", `${state.descriptor.id} no explica qué le falta`);
    }
  }
});

test("el catálogo descarga los mismos traductores que usa el proveedor", async () => {
  // Son dos listas en dos paquetes. Si se separan, Configuración → Modelos descarga un traductor y
  // el trabajo pide otro: el modelo sale «listo» y la traducción falla con «no está descargado».
  // Al cambiar de Hy-MT2 a Hy-MT3 (D-106) hubo que tocar las dos.
  const { HY_MT_FAST_MODEL, HY_MT_QUALITY_MODEL, M2M100_COMPATIBILITY_MODEL } = await import(
    "../packages/providers/src/translation.js"
  );
  const repositorio = (id: string) => MODEL_CATALOG.find((model) => model.id === id)?.repository;
  assert.equal(repositorio("translation-fast"), HY_MT_FAST_MODEL);
  assert.equal(repositorio("translation-quality"), HY_MT_QUALITY_MODEL);
  assert.equal(repositorio("translation-compatibility"), M2M100_COMPATIBILITY_MODEL);
});
