import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  CleanupRefusedError,
  executeCleanupPlan,
  inspectModel,
  isInsideCache,
  planModelRemoval,
  planModelRepair,
  summarisePlan,
  type ModelDescriptor
} from "../packages/model-core/src/index.js";

const REVISION = "rev1";

const REQUIRED: ModelDescriptor = {
  id: "obligatorio",
  repository: "org/obligatorio",
  purpose: "transcription",
  approximateBytes: 4_000,
  neededFor: "Transcribir en este equipo.",
  requirement: "required",
  minimumFreeMemoryMiB: 4_800,
  license: "Apache-2.0"
};

const OPTIONAL: ModelDescriptor = { ...REQUIRED, id: "opcional", repository: "org/opcional", requirement: "optional" };

async function buildCache(descriptor: ModelDescriptor, options: {
  weightBytes?: number;
  manifestWeightSize?: number;
  incompleteBlob?: boolean;
} = {}): Promise<string> {
  const cacheRoot = await mkdtemp(join(tmpdir(), "sincro-limpieza-"));
  const root = join(cacheRoot, "hub", `models--${descriptor.repository.replace("/", "--")}`);
  const snapshot = join(root, "snapshots", REVISION);
  await mkdir(snapshot, { recursive: true });
  await mkdir(join(root, "refs"), { recursive: true });
  await mkdir(join(root, "blobs"), { recursive: true });
  await mkdir(join(root, "trees"), { recursive: true });
  await writeFile(join(root, "refs", "main"), REVISION);
  await writeFile(join(snapshot, "config.json"), "{}");
  await writeFile(join(snapshot, "model.safetensors"), Buffer.alloc(options.weightBytes ?? 1_000, 1));
  if (options.manifestWeightSize !== undefined) {
    await writeFile(join(root, "trees", `${REVISION}.json`), JSON.stringify({
      format_version: 1,
      files: {
        "config.json": { size: 2 },
        "model.safetensors": { size: options.manifestWeightSize }
      }
    }));
  }
  if (options.incompleteBlob) {
    await writeFile(join(root, "blobs", "abc123.incomplete"), Buffer.alloc(500, 2));
  }
  return cacheRoot;
}

test("sólo acepta rutas dentro de la caché", () => {
  assert.equal(isInsideCache("/cache", "/cache/hub/modelo/archivo"), true);
  assert.equal(isInsideCache("/cache", "/cache"), false);
  assert.equal(isInsideCache("/cache", "/otro/sitio"), false);
  assert.equal(isInsideCache("/cache", "/cache/../fuera"), false);
  assert.equal(isInsideCache("/cache", "/cache/hub/../../fuera"), false);
});

test("resume un plan en lenguaje comprensible", () => {
  const summary = summarisePlan([
    { path: "a", sizeBytes: 100, reason: "incomplete-download" },
    { path: "b", sizeBytes: 200, reason: "corrupted-weight" }
  ]);
  assert.equal(summary.freedBytes, 300);
  assert.match(summary.detail, /descarga\(s\) sin terminar/u);
  assert.match(summary.detail, /pesos dañados/u);
  assert.equal(summarisePlan([]).detail, "No hay nada que eliminar.");
});

test("reparar elimina las descargas a medias y conserva lo sano", async () => {
  const cacheRoot = await buildCache(REQUIRED, { incompleteBlob: true });
  try {
    const plan = await planModelRepair(cacheRoot, REQUIRED);
    assert.equal(plan.items.length, 1);
    assert.equal(plan.items[0]?.reason, "incomplete-download");
    assert.equal(plan.freedBytes, 500);
    assert.equal(plan.removesRequiredModel, false);

    await executeCleanupPlan(cacheRoot, plan, { confirmed: true });
    // El peso sano sigue ahí: reparar un modelo grande no debe costar volver a bajarlo entero.
    const snapshot = join(cacheRoot, "hub", "models--org--obligatorio", "snapshots", REVISION);
    assert.ok((await stat(join(snapshot, "model.safetensors"))).size > 0);
  } finally {
    await rm(cacheRoot, { recursive: true, force: true });
  }
});

test("reparar elimina un peso cuyo tamaño no coincide con el manifiesto", async () => {
  const cacheRoot = await buildCache(REQUIRED, { weightBytes: 900, manifestWeightSize: 1_000 });
  try {
    const state = await inspectModel(cacheRoot, REQUIRED);
    assert.equal(state.status, "incomplete");

    const plan = await planModelRepair(cacheRoot, REQUIRED, state);
    assert.deepEqual(plan.items.map((item) => item.reason), ["corrupted-weight"]);

    await executeCleanupPlan(cacheRoot, plan, { confirmed: true });
    const snapshot = join(cacheRoot, "hub", "models--org--obligatorio", "snapshots", REVISION);
    await assert.rejects(stat(join(snapshot, "model.safetensors")));
    // La configuración sana no se toca.
    assert.ok((await stat(join(snapshot, "config.json"))).size >= 0);
  } finally {
    await rm(cacheRoot, { recursive: true, force: true });
  }
});

test("un modelo sano no genera plan de reparación", async () => {
  const cacheRoot = await buildCache(REQUIRED, { weightBytes: 1_000, manifestWeightSize: 1_000 });
  try {
    const plan = await planModelRepair(cacheRoot, REQUIRED);
    assert.equal(plan.items.length, 0);
    assert.equal(plan.freedBytes, 0);
    assert.match(plan.detail, /No hay restos/u);
  } finally {
    await rm(cacheRoot, { recursive: true, force: true });
  }
});

test("eliminar un modelo obligatorio se anuncia como tal", async () => {
  const cacheRoot = await buildCache(REQUIRED);
  try {
    const plan = await planModelRemoval(cacheRoot, REQUIRED);
    assert.equal(plan.removesRequiredModel, true);
    assert.match(plan.detail, /volver a descargarlo/u);
    assert.ok(plan.freedBytes > 0);
  } finally {
    await rm(cacheRoot, { recursive: true, force: true });
  }
});

test("eliminar un modelo opcional no se anuncia como bloqueante", async () => {
  const cacheRoot = await buildCache(OPTIONAL);
  try {
    const plan = await planModelRemoval(cacheRoot, OPTIONAL);
    assert.equal(plan.removesRequiredModel, false);
  } finally {
    await rm(cacheRoot, { recursive: true, force: true });
  }
});

test("la eliminación completa deja la carpeta del modelo sin rastro", async () => {
  const cacheRoot = await buildCache(OPTIONAL, { incompleteBlob: true });
  try {
    const plan = await planModelRemoval(cacheRoot, OPTIONAL);
    const result = await executeCleanupPlan(cacheRoot, plan, { confirmed: true });
    assert.ok(result.removedItems >= 3);
    await assert.rejects(stat(join(cacheRoot, "hub", "models--org--opcional")));
    // La caché en sí sobrevive: se limpia un modelo, no todo.
    assert.ok((await readdir(join(cacheRoot, "hub"))).length >= 0);
  } finally {
    await rm(cacheRoot, { recursive: true, force: true });
  }
});

test("sin confirmación explícita no se borra nada", async () => {
  const cacheRoot = await buildCache(REQUIRED, { incompleteBlob: true });
  try {
    const plan = await planModelRepair(cacheRoot, REQUIRED);
    await assert.rejects(
      executeCleanupPlan(cacheRoot, plan, { confirmed: false }),
      (error: unknown) => error instanceof CleanupRefusedError && error.code === "not_confirmed"
    );
    const blobs = await readdir(join(cacheRoot, "hub", "models--org--obligatorio", "blobs"));
    assert.deepEqual(blobs, ["abc123.incomplete"], "el archivo debía seguir intacto");
  } finally {
    await rm(cacheRoot, { recursive: true, force: true });
  }
});

test("un plan con una ruta fuera de la caché se rechaza entero", async () => {
  const cacheRoot = await mkdtemp(join(tmpdir(), "sincro-limpieza-"));
  const outside = await mkdtemp(join(tmpdir(), "sincro-fuera-"));
  const victim = join(outside, "importante.txt");
  await writeFile(victim, "no debe borrarse");
  try {
    await assert.rejects(
      executeCleanupPlan(cacheRoot, {
        modelId: "x",
        repository: "org/x",
        items: [{ path: victim, sizeBytes: 10, reason: "full-removal" }],
        freedBytes: 10,
        removesRequiredModel: false,
        detail: "plan manipulado"
      }, { confirmed: true }),
      (error: unknown) => error instanceof CleanupRefusedError && error.code === "outside_cache"
    );
    // Se comprueba el plan entero antes de tocar nada, así que el archivo sigue existiendo.
    assert.ok((await stat(victim)).size > 0);
  } finally {
    await rm(cacheRoot, { recursive: true, force: true });
    await rm(outside, { recursive: true, force: true });
  }
});
