import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, readFile, rm, stat, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { DesktopJobStore } from "../apps/desktop/src/job-store.js";
import {
  activeWorkOf,
  ActiveWorkRegistry,
  buildQueueReferences,
  DEFAULT_RETENTION_POLICY,
  EMPTY_QUEUE_REFERENCES,
  entryIsInUse,
  executeStorageCleanupPlan,
  isInsideCategory,
  jobCheckpointName,
  mergeActiveWork,
  NO_ACTIVE_WORK,
  normalizeRetentionPolicy,
  planAutomaticRetention,
  planStorageCleanup,
  readRetentionPolicy,
  RetentionRefusedError,
  scanStorage,
  storagePlanPayload,
  storageUsagePayload,
  writeRetentionPolicy,
  type StorageCategory,
  type StorageCleanupPlan,
  type StorageLiveGuard
} from "../apps/desktop/src/retention.js";
import type { DesktopJobResult, DesktopMediaInspection, DesktopQueueItemRecord, StartLocalJobRequest } from "../apps/desktop/src/contracts.js";
import { UI_LANGUAGE_OPTIONS } from "../apps/ui/src/i18n.js";
import { STORAGE_UI_COPY } from "../apps/ui/src/storage-i18n.js";
import {
  fillStorageSentence,
  PROTECTED_RETENTION_CATEGORIES,
  STORAGE_CATEGORY_ORDER,
  storageCategoryHint,
  storageCategoryLabel,
  withRetentionDays
} from "../apps/ui/src/storage.js";

const DAY_MS = 24 * 60 * 60 * 1_000;

/**
 * Relectura de «qué está en uso» para las pruebas en las que no hay nada vivo.
 *
 * El ejecutor la exige sin valor por omisión, así que escribirla es obligatorio: una prueba que se
 * olvidara de pasarla no compilaría, en vez de pasar en verde con la protección apagada.
 */
const sinNadaVivo = (): StorageLiveGuard => ({ active: NO_ACTIVE_WORK, queue: EMPTY_QUEUE_REFERENCES });

function request(overrides: Partial<StartLocalJobRequest> = {}): StartLocalJobRequest {
  return {
    provider: "local",
    sourcePath: "G:\\media\\programa.mp4",
    sourceUrl: null,
    trackOrdinal: 0,
    channelIndex: null,
    locale: "es-EC",
    durationSeconds: 600,
    charactersPerLine: 42,
    maxLines: 2,
    outputFormat: "srt",
    translationTarget: null,
    exportSettings: { destination: "sincro-folder", embedSubtitles: false },
    ...overrides
  };
}

function inspection(overrides: Partial<DesktopMediaInspection> = {}): DesktopMediaInspection {
  return {
    path: "G:\\media\\programa.mp4",
    filename: "programa.mp4",
    sizeBytes: 1_000,
    durationMs: 600_000,
    formatName: "mov,mp4",
    audioTracks: [{ audioOrdinal: 0, codec: "aac", channels: 2, channelLayout: "stereo", sampleRate: 48_000, language: "es", title: "", isDefault: true }],
    sourceType: "file",
    sourceUrl: null,
    frameRate: 25,
    ...overrides
  };
}

function result(artifactDirectory: string): DesktopJobResult {
  return {
    jobId: "job-1",
    provider: "local",
    artifactDirectory,
    outputDirectory: "G:\\salida",
    outputFormat: "srt",
    srtPath: null,
    textPath: null,
    normalizedPath: join(artifactDirectory, "normalized.json"),
    translatedSrtPath: null,
    translatedTextPath: null,
    embeddedVideoPath: null,
    translationTarget: null,
    translationElapsedMs: 0,
    durationSeconds: 600,
    elapsedMs: 1_000,
    peakVramMiB: null,
    wordCount: 10,
    cueCount: 2,
    warningCount: 0,
    wordsOutsideSpeech: null,
    estimatedCostUsd: 0
  };
}

function queueItem(overrides: Partial<DesktopQueueItemRecord> = {}): DesktopQueueItemRecord {
  return {
    id: "cola-1",
    inspection: inspection(),
    request: request(),
    status: "pending",
    result: null,
    error: "",
    ...overrides
  };
}

interface DataRootOptions {
  /** Entradas por categoría: nombre → antigüedad en días. */
  jobs?: Record<string, number>;
  artifacts?: Record<string, number>;
  recordings?: Record<string, number>;
  linkCache?: Record<string, number>;
  studioCache?: Record<string, number>;
  queueBytes?: number;
}

/** Construye una carpeta de datos de mentira con edades controladas. */
async function buildDataRoot(options: DataRootOptions = {}): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "sincro-retencion-"));
  const now = Date.now();
  const write = async (category: string, name: string, ageDays: number, asDirectory: boolean) => {
    const entryPath = join(root, category, name);
    const when = new Date(now - ageDays * DAY_MS);
    if (asDirectory) {
      await mkdir(entryPath, { recursive: true });
      const inner = join(entryPath, "contenido.bin");
      await writeFile(inner, Buffer.alloc(1_000, 7));
      await utimes(inner, when, when);
      // También la carpeta: la edad de una entrada es la de lo más reciente que haya dentro **y** la
      // suya propia, así que dejarla recién creada la haría parecer de hoy.
      await utimes(entryPath, when, when);
    } else {
      await mkdir(join(root, category), { recursive: true });
      await writeFile(entryPath, Buffer.alloc(1_000, 7));
      await utimes(entryPath, when, when);
    }
  };
  for (const [name, age] of Object.entries(options.jobs ?? {})) await write("jobs", name, age, true);
  for (const [name, age] of Object.entries(options.artifacts ?? {})) await write("artifacts", name, age, true);
  for (const [name, age] of Object.entries(options.recordings ?? {})) await write("recordings", name, age, false);
  for (const [name, age] of Object.entries(options.linkCache ?? {})) await write("link-cache", name, age, true);
  for (const [name, age] of Object.entries(options.studioCache ?? {})) await write("studio-cache", name, age, false);
  if (options.queueBytes !== undefined) {
    await writeFile(join(root, "sincro-studio.sqlite"), Buffer.alloc(options.queueBytes, 1));
  }
  return root;
}

function usageOf(usage: readonly { category: StorageCategory; bytes: number }[], category: StorageCategory): number {
  return usage.find((entry) => entry.category === category)?.bytes ?? 0;
}

test("mide el uso por categoría y no se inventa las que no existen", async () => {
  const root = await buildDataRoot({
    jobs: { huella1: 1, huella2: 100 },
    artifacts: { "job-a": 5 },
    linkCache: { descarga: 40 },
    queueBytes: 4_096
  });
  try {
    const scan = await scanStorage(root, EMPTY_QUEUE_REFERENCES, NO_ACTIVE_WORK);
    assert.equal(usageOf(scan.usage, "jobs"), 2_000);
    assert.equal(usageOf(scan.usage, "artifacts"), 1_000);
    assert.equal(usageOf(scan.usage, "link-cache"), 1_000);
    assert.equal(usageOf(scan.usage, "queue"), 4_096);
    // `recordings/` no existe en este equipo y eso no es un error: sale en cero, no ausente.
    assert.equal(usageOf(scan.usage, "recordings"), 0);
    assert.equal(scan.totalBytes, 8_096);
    assert.equal(scan.partial, false);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("el tope de entradas se declara en vez de mentir sobre el total", async () => {
  const root = await buildDataRoot({ jobs: { a: 1, b: 1, c: 1 } });
  try {
    const scan = await scanStorage(root, EMPTY_QUEUE_REFERENCES, NO_ACTIVE_WORK, { maximumEntries: 2 });
    const jobs = scan.usage.find((entry) => entry.category === "jobs");
    assert.equal(jobs?.entries, 2);
    assert.equal(jobs?.partial, true);
    assert.equal(scan.partial, true);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("la huella del checkpoint distingue lo que cambia el trabajo", async () => {
  const source = { sizeBytes: 1_000, modifiedMs: 1_700_000_000_000 };
  const base = jobCheckpointName(request(), source);
  assert.equal(jobCheckpointName(request(), source), base, "la misma entrada debe dar la misma huella");
  assert.notEqual(jobCheckpointName(request({ locale: "en-US" }), source), base);
  assert.notEqual(jobCheckpointName(request({ trackOrdinal: 1 }), source), base);
  assert.notEqual(jobCheckpointName(request({ channelIndex: 0 }), source), base);
  assert.notEqual(jobCheckpointName(request({ provider: "azure" }), source), base);
  assert.notEqual(jobCheckpointName(request({ startSeconds: 30 }), source), base);
  assert.notEqual(jobCheckpointName(request(), { ...source, sizeBytes: 1_001 }), base);
  assert.notEqual(jobCheckpointName(request(), { ...source, modifiedMs: source.modifiedMs + 1_000 }), base);
  // Un enlace se identifica por la URL: el archivo descargado cambia de fecha en cada descarga y si
  // pesara en la huella el trabajo nunca reanudaría.
  const link = { sourceUrl: "https://ejemplo.test/v", sourcePath: "C:\\cache\\v.mp4" };
  assert.equal(
    jobCheckpointName(request(link), source),
    jobCheckpointName(request(link), { ...source, modifiedMs: source.modifiedMs + 90_000 })
  );
});

test("un checkpoint de un trabajo de la cola no entra en el plan", async () => {
  const media = await mkdtemp(join(tmpdir(), "sincro-medio-"));
  const mediaPath = join(media, "programa.mp4");
  await writeFile(mediaPath, Buffer.alloc(2_048, 3));
  const info = await stat(mediaPath);
  const vivo = jobCheckpointName(request({ sourcePath: mediaPath }), {
    sizeBytes: info.size,
    modifiedMs: info.mtimeMs
  });
  const root = await buildDataRoot({ jobs: { [vivo]: 90, huerfano: 90 } });
  try {
    const references = await buildQueueReferences(
      [queueItem({ request: request({ sourcePath: mediaPath }), inspection: inspection({ path: mediaPath }) })],
      async (path) => {
        const found = await stat(path).catch(() => null);
        return found ? { sizeBytes: found.size, modifiedMs: found.mtimeMs } : null;
      }
    );
    assert.equal(references.jobDirectoriesComplete, true);
    assert.deepEqual([...references.jobDirectories], [vivo]);

    const scan = await scanStorage(root, references, NO_ACTIVE_WORK);
    const plan = planStorageCleanup(scan, "jobs");
    assert.deepEqual(plan.items.map((item) => item.name), ["huerfano"]);
    assert.deepEqual(plan.keptReferenced.map((item) => item.name), [vivo]);
    assert.equal(plan.includesReferenced, false);

    await executeStorageCleanupPlan(root, plan, { confirmed: true, live: sinNadaVivo });
    // El checkpoint del trabajo vivo sigue en su sitio: reanudarlo cuesta cero.
    assert.ok((await stat(join(root, "jobs", vivo))).isDirectory());
    assert.deepEqual(await readdir(join(root, "jobs")), [vivo]);
  } finally {
    await rm(root, { recursive: true, force: true });
    await rm(media, { recursive: true, force: true });
  }
});

test("los artefactos de un trabajo completado de la cola quedan protegidos", async () => {
  const root = await buildDataRoot({ artifacts: { "job-vivo": 200, "job-viejo": 200 } });
  try {
    const references = await buildQueueReferences(
      [queueItem({ status: "completed", result: result(join(root, "artifacts", "job-vivo")) })],
      async () => null
    );
    const scan = await scanStorage(root, references, NO_ACTIVE_WORK);
    const plan = planStorageCleanup(scan, "artifacts");
    assert.deepEqual(plan.items.map((item) => item.name), ["job-viejo"]);
    assert.deepEqual(plan.keptReferenced.map((item) => item.name), ["job-vivo"]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("una grabación y una descarga que la cola usa no se ofrecen como basura", async () => {
  const root = await buildDataRoot({
    recordings: { "grabacion-usada.webm": 30, "grabacion-suelta.webm": 30 },
    linkCache: { "uuid-usado": 30, "uuid-suelto": 30 }
  });
  try {
    const references = await buildQueueReferences([
      queueItem({
        id: "cola-grabacion",
        inspection: inspection({ path: join(root, "recordings", "grabacion-usada.webm"), sourceType: "recording" }),
        request: request({ sourcePath: join(root, "recordings", "grabacion-usada.webm") })
      }),
      queueItem({
        id: "cola-enlace",
        // La descarga vive una carpeta más adentro: proteger sólo el archivo dejaría borrar su carpeta.
        inspection: inspection({
          path: join(root, "link-cache", "uuid-usado", "video.mp4"),
          sourceType: "url",
          sourceUrl: "https://ejemplo.test/v"
        }),
        request: request({ sourcePath: join(root, "link-cache", "uuid-usado", "video.mp4"), sourceUrl: "https://ejemplo.test/v" })
      })
    ], async () => null);

    const scan = await scanStorage(root, references, NO_ACTIVE_WORK);
    assert.deepEqual(planStorageCleanup(scan, "recordings").items.map((item) => item.name), ["grabacion-suelta.webm"]);
    assert.deepEqual(planStorageCleanup(scan, "link-cache").items.map((item) => item.name), ["uuid-suelto"]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("si un trabajo sin terminar no se puede situar, ningún checkpoint se declara sobrante", async () => {
  const root = await buildDataRoot({ jobs: { cualquiera: 300 } });
  try {
    const references = await buildQueueReferences([queueItem({ status: "failed" })], async () => null);
    assert.equal(references.jobDirectoriesComplete, false);
    assert.equal(references.unresolvedJobs, 1);
    const scan = await scanStorage(root, references, NO_ACTIVE_WORK);
    const plan = planStorageCleanup(scan, "jobs");
    assert.equal(plan.items.length, 0);
    assert.equal(plan.keptReferenced.length, 1);

    // Un trabajo ya terminado cuyo medio se movió es normal y no bloquea la categoría entera.
    const terminado = await buildQueueReferences(
      [queueItem({ status: "completed", result: result(join(root, "artifacts", "x")) })],
      async () => null
    );
    assert.equal(terminado.jobDirectoriesComplete, true);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("un trabajo EN CURSO conserva sus artefactos, que su fila de la cola no puede nombrar", async () => {
  const root = await buildDataRoot({ artifacts: { "job-en-curso": 200, "job-viejo": 200 } });
  const store = new DesktopJobStore(join(root, "sincro-studio.sqlite"), {
    artifactRoot: join(root, "artifacts"),
    fallbackOutputRoot: join(root, "salida")
  });
  try {
    // No es que la prueba no rellene el resultado: la cola tiene prohibido guardarlo mientras el
    // trabajo no esté terminado, y el resultado es de donde sale la carpeta de artefactos. Por muy
    // bien que se mire la cola, la carpeta de un trabajo en curso no aparece en ella.
    assert.throws(
      () => store.saveQueue([queueItem({ status: "running", result: result(join(root, "artifacts", "job-en-curso")) })]),
      /Solo un trabajo completado puede tener resultado/u
    );
    store.saveQueue([queueItem({ status: "running" })]);
    const fila = store.listQueue()[0];
    assert.equal(fila?.status, "running");
    assert.equal(fila?.result, null);

    const references = await buildQueueReferences(store.listQueue(), async () => null);
    assert.equal(references.artifactDirectories.size, 0, "la cola no puede nombrar la carpeta del trabajo en curso");

    // Quien sí lo sabe es el proceso principal, porque es el que creó esa carpeta al arrancarlo.
    const trabajos = new ActiveWorkRegistry();
    trabajos.begin("job-en-curso").use(join(root, "artifacts", "job-en-curso"));

    const scan = await scanStorage(root, references, trabajos.snapshot());
    const plan = planStorageCleanup(scan, "artifacts");
    assert.deepEqual(plan.items.map((item) => item.name), ["job-viejo"]);
    assert.deepEqual(plan.keptReferenced.map((item) => item.name), ["job-en-curso"]);
    // Y la pantalla lo cuenta como en uso en vez de enseñarlo como espacio recuperable.
    assert.equal(scan.usage.find((entry) => entry.category === "artifacts")?.referencedEntries, 1);

    // Ni siquiera marcando la casilla de incluir lo que está en uso: eso vale para trabajo pasado
    // que el usuario quiera tirar, no para la carpeta que el trabajo de ahora tiene abierta.
    const forzado = planStorageCleanup(scan, "artifacts", { includeReferenced: true });
    assert.deepEqual(forzado.items.map((item) => item.name), ["job-viejo"]);

    await executeStorageCleanupPlan(root, plan, {
      confirmed: true,
      live: () => ({ active: trabajos.snapshot(), queue: references })
    });
    assert.deepEqual(await readdir(join(root, "artifacts")), ["job-en-curso"]);
  } finally {
    store.close();
    await rm(root, { recursive: true, force: true });
  }
});

test("un trabajo lanzado sin fila en la cola conserva su checkpoint y sus artefactos", async () => {
  // La interfaz llama a `startLocalJob` directamente y el puente NLE también: ninguno de los dos
  // escribe fila. Para esos trabajos `listQueue()` devuelve vacío, así que no hay trabajo sin
  // situar, `jobDirectoriesComplete` es cierto y ni siquiera se dispara la regla de la duda.
  const media = await mkdtemp(join(tmpdir(), "sincro-medio-"));
  const mediaPath = join(media, "programa.mp4");
  await writeFile(mediaPath, Buffer.alloc(2_048, 3));
  const info = await stat(mediaPath);
  const huella = jobCheckpointName(request({ sourcePath: mediaPath }), {
    sizeBytes: info.size,
    modifiedMs: info.mtimeMs
  });
  const root = await buildDataRoot({
    jobs: { [huella]: 3, huerfano: 3 },
    artifacts: { "job-vivo": 3, "job-viejo": 3 }
  });
  try {
    const references = await buildQueueReferences([], async () => null);
    assert.equal(references.unresolvedJobs, 0);
    assert.equal(references.jobDirectoriesComplete, true, "con la cola vacía nada haría dudar a la limpieza");

    const trabajos = new ActiveWorkRegistry();
    // Las mismas tres rutas que apunta `main.ts`: el checkpoint reanudable —donde Azure guarda
    // además el `azure-checkpoint.json` de un trabajo remoto ya pagado—, los artefactos de esta
    // ejecución y el medio de origen.
    trabajos.begin("trabajo-sin-fila").use(
      join(root, "jobs", huella),
      join(root, "artifacts", "job-vivo"),
      mediaPath
    );

    const scan = await scanStorage(root, references, trabajos.snapshot());
    assert.deepEqual(planStorageCleanup(scan, "jobs").items.map((item) => item.name), ["huerfano"]);
    assert.deepEqual(planStorageCleanup(scan, "artifacts").items.map((item) => item.name), ["job-viejo"]);

    // Tampoco la política automática, que es la que corre sin nadie delante para confirmar.
    const automatica = planAutomaticRetention(scan, {
      enabled: true,
      days: { jobs: 1, artifacts: 1, recordings: 1, "link-cache": 1, "studio-cache": 1 }
    }, Date.now());
    assert.deepEqual(automatica.items.map((item) => item.name).sort(), ["huerfano", "job-viejo"]);

    await executeStorageCleanupPlan(root, automatica, {
      confirmed: true,
      live: () => ({ active: trabajos.snapshot(), queue: references })
    });
    assert.deepEqual(await readdir(join(root, "jobs")), [huella]);
    assert.deepEqual(await readdir(join(root, "artifacts")), ["job-vivo"]);
  } finally {
    await rm(root, { recursive: true, force: true });
    await rm(media, { recursive: true, force: true });
  }
});

test("el permiso se abre antes de saber las rutas y se suelta pase lo que pase", () => {
  const trabajos = new ActiveWorkRegistry();
  assert.equal(trabajos.snapshot().complete, true);
  assert.equal(entryIsInUse("G:\\datos\\jobs\\huella", trabajos.snapshot()), false);

  // Entre «este trabajo arrancó» y «estas son sus carpetas» hay un stat del medio, y el checkpoint
  // que va a reanudar ya está en disco. Un permiso sin rutas declara esa duda, y con la duda no se
  // puede afirmar de ninguna entrada que sobre.
  const permiso = trabajos.begin("trabajo-1");
  assert.equal(trabajos.snapshot().complete, false);
  assert.equal(entryIsInUse("G:\\datos\\jobs\\lo-que-sea", trabajos.snapshot()), true);

  permiso.use("G:\\datos\\jobs\\huella");
  assert.equal(trabajos.snapshot().complete, true);
  assert.equal(entryIsInUse("G:\\datos\\jobs\\huella", trabajos.snapshot()), true);
  // Windows no distingue mayúsculas y mezcla los dos separadores; comparar el texto crudo dejaría
  // pasar como libre justo la carpeta que el trabajo tiene abierta.
  assert.equal(entryIsInUse("g:/datos/JOBS/huella", trabajos.snapshot()), true);
  // Y protege en las dos direcciones: el medio de un enlace vive dentro de `link-cache/<uuid>`.
  assert.equal(entryIsInUse("G:\\datos\\jobs", trabajos.snapshot()), true);
  assert.equal(entryIsInUse("G:\\datos\\jobs\\otra", trabajos.snapshot()), false);

  permiso.release();
  assert.equal(trabajos.size, 0);
  permiso.release();
  assert.equal(trabajos.size, 0, "soltar dos veces no puede fallar: el finally puede repetirse");

  // Una declaración tardía no resucita el permiso. Una entrada que nadie suelta queda marcada como
  // en uso hasta que se cierre la aplicación, y el usuario no tendría manera de limpiarla.
  permiso.use("G:\\datos\\artifacts\\zombi");
  assert.equal(trabajos.size, 0);
  assert.equal(entryIsInUse("G:\\datos\\artifacts\\zombi", trabajos.snapshot()), false);

  // Los tres desenlaces del trabajo sueltan igual, que es lo que hace el `finally` de `main.ts`.
  for (const desenlace of ["termina", "falla", "lo cancelan"]) {
    const suyo = trabajos.begin(`trabajo-${desenlace}`);
    try {
      suyo.use("G:\\datos\\artifacts\\x");
      if (desenlace !== "termina") throw new Error(desenlace);
    } catch {
      // El trabajo murió; lo que importa es que el permiso no sobreviva.
    } finally {
      suyo.release();
    }
  }
  assert.equal(trabajos.size, 0);
});

test("entre el plan y el borrado se vuelve a preguntar quién usa qué", async () => {
  const root = await buildDataRoot({ artifacts: { "job-a": 5, "job-b": 5 } });
  try {
    // El plan nace cuando no hay nada vivo ni encolado: las dos carpetas sobran, y sus banderas lo
    // dicen. Volver a mirar esas banderas en el borrado es preguntarle al plan por el plan.
    const scan = await scanStorage(root, EMPTY_QUEUE_REFERENCES, NO_ACTIVE_WORK);
    const plan = planStorageCleanup(scan, "artifacts");
    assert.deepEqual(plan.items.map((item) => item.name).sort(), ["job-a", "job-b"]);
    assert.equal(plan.items.every((item) => !item.referenced && !item.inUse), true);

    // Mientras el usuario lee la confirmación arranca un trabajo que usa `job-a`.
    const trabajos = new ActiveWorkRegistry();
    trabajos.begin("vivo").use(join(root, "artifacts", "job-a"));
    await assert.rejects(
      executeStorageCleanupPlan(root, plan, {
        confirmed: true,
        live: () => ({ active: trabajos.snapshot(), queue: EMPTY_QUEUE_REFERENCES })
      }),
      (error: unknown) => error instanceof RetentionRefusedError && error.code === "in_use"
    );
    assert.deepEqual((await readdir(join(root, "artifacts"))).sort(), ["job-a", "job-b"]);

    // Y lo mismo si lo que cambió fue la cola: un trabajo encolado en ese mismo hueco.
    const references = await buildQueueReferences(
      [queueItem({ status: "completed", result: result(join(root, "artifacts", "job-b")) })],
      async () => null
    );
    await assert.rejects(
      executeStorageCleanupPlan(root, plan, {
        confirmed: true,
        live: () => ({ active: NO_ACTIVE_WORK, queue: references })
      }),
      (error: unknown) => error instanceof RetentionRefusedError && error.code === "referenced_by_queue"
    );
    assert.deepEqual((await readdir(join(root, "artifacts"))).sort(), ["job-a", "job-b"]);

    // Sin cambios, el mismo plan se aplica: la relectura protege, no bloquea.
    const hecho = await executeStorageCleanupPlan(root, plan, { confirmed: true, live: sinNadaVivo });
    assert.equal(hecho.removedItems, 2);
    assert.deepEqual(await readdir(join(root, "artifacts")), []);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("la política automática no lista siquiera una categoría cuyo único caducado está en uso", async () => {
  const root = await buildDataRoot({ studioCache: { "onda-en-uso.png": 90 }, linkCache: { suelta: 90 } });
  try {
    const trabajos = new ActiveWorkRegistry();
    trabajos.begin("vivo").use(join(root, "studio-cache", "onda-en-uso.png"));
    const scan = await scanStorage(root, EMPTY_QUEUE_REFERENCES, trabajos.snapshot());
    const plan = planAutomaticRetention(scan, { ...DEFAULT_RETENTION_POLICY, enabled: true }, Date.now());
    assert.deepEqual(plan.items.map((item) => item.name), ["suelta"]);
    // Lo que está en uso no llega ni a candidato: `studio-cache` desaparece del plan entero. Si
    // apareciera, el resumen le diría al usuario que se limpió una categoría que sigue igual, y su
    // única entrada caducada acabaría en `keptReferenced` como si fuera una decisión pendiente.
    assert.deepEqual(plan.categories, ["link-cache"]);
    assert.equal(plan.keptReferenced.length, 0);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("una grabación abierta y una descarga de esta sesión tampoco son basura", async () => {
  const root = await buildDataRoot({
    recordings: { "grabacion-abierta.partial.webm": 0, "grabacion-suelta.webm": 40 },
    linkCache: { "uuid-descargado": 0, "uuid-suelto": 40 }
  });
  try {
    // Ninguna de las dos tiene fila en la cola: la grabación se está escribiendo ahora y el video
    // descargado todavía no se ha encolado. Las dos las conoce el proceso principal.
    const active = mergeActiveWork(new ActiveWorkRegistry().snapshot(), activeWorkOf([
      join(root, "recordings", "grabacion-abierta.partial.webm"),
      join(root, "link-cache", "uuid-descargado")
    ]));
    const scan = await scanStorage(root, EMPTY_QUEUE_REFERENCES, active);
    assert.deepEqual(planStorageCleanup(scan, "recordings").items.map((item) => item.name), ["grabacion-suelta.webm"]);
    assert.deepEqual(planStorageCleanup(scan, "link-cache").items.map((item) => item.name), ["uuid-suelto"]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("incluir lo referido exige pedirlo, y entonces sí se borra", async () => {
  const root = await buildDataRoot({ artifacts: { "job-vivo": 10 } });
  try {
    const references = await buildQueueReferences(
      [queueItem({ status: "completed", result: result(join(root, "artifacts", "job-vivo")) })],
      async () => null
    );
    const scan = await scanStorage(root, references, NO_ACTIVE_WORK);
    const plan = planStorageCleanup(scan, "artifacts", { includeReferenced: true });
    assert.equal(plan.items.length, 1);
    assert.equal(plan.includesReferenced, true);
    await executeStorageCleanupPlan(root, plan, { confirmed: true, live: sinNadaVivo });
    assert.deepEqual(await readdir(join(root, "artifacts")), []);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("sin confirmación explícita no se borra nada", async () => {
  const root = await buildDataRoot({ artifacts: { suelto: 400 } });
  try {
    const scan = await scanStorage(root, EMPTY_QUEUE_REFERENCES, NO_ACTIVE_WORK);
    const plan = planStorageCleanup(scan, "artifacts");
    assert.equal(plan.items.length, 1);
    await assert.rejects(
      executeStorageCleanupPlan(root, plan, { confirmed: false, live: sinNadaVivo }),
      (error: unknown) => error instanceof RetentionRefusedError && error.code === "not_confirmed"
    );
    assert.deepEqual(await readdir(join(root, "artifacts")), ["suelto"]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("un plan que incluye algo de la cola sin haberlo pedido se descarta entero", async () => {
  const root = await buildDataRoot({ artifacts: { "job-vivo": 10, suelto: 10 } });
  try {
    const references = await buildQueueReferences(
      [queueItem({ status: "completed", result: result(join(root, "artifacts", "job-vivo")) })],
      async () => null
    );
    const scan = await scanStorage(root, references, NO_ACTIVE_WORK);
    // Plan manipulado: alguien mete la entrada referida en `items` sin marcar `includesReferenced`.
    const manipulado: StorageCleanupPlan = {
      mode: "manual",
      categories: ["artifacts"],
      items: scan.entriesByCategory.artifacts,
      keptReferenced: [],
      freedBytes: 2_000,
      keptReferencedBytes: 0,
      includesReferenced: false
    };
    await assert.rejects(
      executeStorageCleanupPlan(root, manipulado, { confirmed: true, live: sinNadaVivo }),
      (error: unknown) => error instanceof RetentionRefusedError && error.code === "referenced_by_queue"
    );
    // Se comprueba el plan entero antes de tocar nada: tampoco desapareció el que sí sobraba.
    assert.deepEqual((await readdir(join(root, "artifacts"))).sort(), ["job-vivo", "suelto"]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("una ruta fuera de la carpeta de datos descarta el plan entero", async () => {
  const root = await buildDataRoot({});
  const fuera = await mkdtemp(join(tmpdir(), "sincro-fuera-"));
  const victima = join(fuera, "importante.txt");
  await writeFile(victima, "no debe borrarse");
  try {
    assert.equal(isInsideCategory(root, { category: "artifacts", path: join(root, "artifacts", "x") }), true);
    assert.equal(isInsideCategory(root, { category: "artifacts", path: join(root, "jobs", "x") }), false);
    assert.equal(isInsideCategory(root, { category: "artifacts", path: victima }), false);
    await assert.rejects(
      executeStorageCleanupPlan(root, {
        mode: "manual",
        categories: ["artifacts"],
        items: [{ category: "artifacts", name: "importante.txt", path: victima, bytes: 16, fileCount: 1, modifiedMs: 1, referenced: false, inUse: false }],
        keptReferenced: [],
        freedBytes: 16,
        keptReferencedBytes: 0,
        includesReferenced: false
      }, { confirmed: true, live: sinNadaVivo }),
      (error: unknown) => error instanceof RetentionRefusedError && error.code === "outside_data_root"
    );
    assert.ok((await stat(victima)).size > 0);
  } finally {
    await rm(root, { recursive: true, force: true });
    await rm(fuera, { recursive: true, force: true });
  }
});

test("la cola nunca se borra desde el mantenimiento de disco", async () => {
  const root = await buildDataRoot({ queueBytes: 2_048 });
  try {
    const scan = await scanStorage(root, EMPTY_QUEUE_REFERENCES, NO_ACTIVE_WORK);
    await assert.rejects(
      executeStorageCleanupPlan(root, {
        mode: "manual",
        categories: [],
        items: scan.entriesByCategory.queue,
        keptReferenced: [],
        freedBytes: 2_048,
        keptReferencedBytes: 0,
        includesReferenced: true
      }, { confirmed: true, live: sinNadaVivo }),
      (error: unknown) => error instanceof RetentionRefusedError
    );
    assert.ok((await stat(join(root, "sincro-studio.sqlite"))).size > 0);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("consultar la cola para medir el disco no cancela el trabajo en curso", async () => {
  const root = await mkdtemp(join(tmpdir(), "sincro-cola-"));
  const store = new DesktopJobStore(join(root, "cola.sqlite"), {
    artifactRoot: join(root, "artifacts"),
    fallbackOutputRoot: join(root, "salida")
  });
  try {
    store.saveQueue([queueItem({ id: "encurso", status: "running" })]);
    // Medir el disco consulta la cola cada vez que se abre la pantalla. Con `loadQueue` cada
    // consulta devolvería a pendiente el trabajo que se está ejecutando en ese momento.
    assert.equal(store.listQueue()[0]?.status, "running");
    assert.equal(store.listQueue()[0]?.status, "running");
    // Al arrancar sí corresponde recuperarlo: eso lo sigue haciendo `loadQueue`.
    assert.equal(store.loadQueue()[0]?.status, "pending");
  } finally {
    store.close();
    await rm(root, { recursive: true, force: true });
  }
});

test("lo que cruza el IPC no lleva ni una ruta del usuario", async () => {
  const root = await buildDataRoot({
    jobs: { huella: 3 },
    artifacts: { "job-a": 3 },
    recordings: { "grabacion.webm": 3 },
    queueBytes: 1_024
  });
  try {
    const references = await buildQueueReferences([queueItem({ status: "failed" })], async () => null);
    const scan = await scanStorage(root, references, NO_ACTIVE_WORK);
    const usage = JSON.stringify(storageUsagePayload(scan, references, 1_700_000_000_000));
    const plan = JSON.stringify(storagePlanPayload("artifacts", planStorageCleanup(scan, "artifacts")));

    // Ni la carpeta de datos, ni sus separadores, ni el nombre de una entrada concreta: el renderer
    // recibe categorías y tamaños. Una ruta de `%APPDATA%` lleva el nombre del usuario.
    for (const payload of [usage, plan]) {
      assert.equal(payload.includes(root), false, "el payload lleva la carpeta de datos");
      assert.equal(payload.includes(tmpdir()), false, "el payload lleva una ruta del sistema");
      assert.equal(payload.includes("grabacion.webm"), false, "el payload lleva el nombre de un archivo del usuario");
      assert.equal(payload.includes("job-a"), false, "el payload lleva el identificador de un artefacto");
    }
    // Y lo que sí lleva sirve para decidir.
    assert.match(usage, /"category":"artifacts"/u);
    assert.match(usage, /"unresolvedQueueJobs":1/u);
    assert.match(plan, /"keptReferencedItems":0/u);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("la carpeta reanudable del trabajo se nombra con la misma función que decide si sobra", async () => {
  // Es lógica de una línea dentro de `main.ts`, que no se puede ejercitar sin Electron. Si alguien
  // vuelve a escribir el hash allí a mano, esta suite seguiría en verde y la limpieza dejaría de
  // reconocer los checkpoints vivos: exactamente el fallo que P1-11 existe para evitar.
  const codigo = await readFile(new URL("../apps/desktop/src/main.ts", import.meta.url), "utf8");
  assert.match(codigo, /jobCheckpointName\s*\(/u, "main.ts ya no usa la huella compartida");
  assert.equal(
    /createHash\("sha256"\)[\s\S]{0,200}sourceIdentity/u.test(codigo),
    false,
    "main.ts volvió a calcular la huella del checkpoint por su cuenta"
  );
  // Y la medición consulta la cola sin tocarla.
  assert.match(codigo, /jobStore\.listQueue\(\)/u, "la medición dejó de leer la cola en modo lectura");
});

test("main.ts apunta lo que el trabajo vivo usa y lo suelta junto al controlador", async () => {
  // El ciclo de vida vive dentro de `executeDesktopJob`, que no se puede ejercitar sin Electron. Lo
  // que esta prueba fija son los cuatro puntos que lo rompen en silencio: que el permiso se abra,
  // que se declaren las rutas, que se suelte pase lo que pase, y que la retención lo consulte.
  const codigo = await readFile(new URL("../apps/desktop/src/main.ts", import.meta.url), "utf8");
  assert.match(codigo, /activeWork\.begin\(jobId\)/u, "el trabajo ya no abre permiso de uso");
  assert.match(
    codigo,
    /lease\.use\(workDirectory, artifactDirectory, request\.sourcePath\)/u,
    "el trabajo dejó de declarar alguna de sus tres rutas"
  );
  assert.match(
    codigo,
    /controllers\.delete\(jobId\);\s*lease\.release\(\);/u,
    "el permiso ya no se suelta en el mismo finally que el controlador"
  );
  assert.match(
    codigo,
    /scanStorage\(app\.getPath\("userData"\), references, activeWorkNow\(\)\)/u,
    "medir el disco dejó de mirar lo que está vivo"
  );
  // El borrado vuelve a preguntar en vez de fiarse de las banderas que trajo el plan.
  assert.equal(
    (codigo.match(/live: storageLiveGuard/gu) ?? []).length,
    2,
    "algún borrado dejó de releer quién usa qué justo antes de tocar el disco"
  );
  // La grabación abierta y la descarga de la sesión entran en lo vivo: tampoco tienen fila.
  assert.match(codigo, /recordingStore\.activePaths\(\)/u, "la grabación abierta salió de lo vivo");
  assert.match(codigo, /remoteMedia\.activePaths\(\)/u, "la descarga de la sesión salió de lo vivo");
});

test("la pantalla de disco pide el plan sin incluir lo que la cola usa", async () => {
  // La interfaz no se puede ejercitar sin montar React, así que se fija leyendo el código los dos
  // puntos que la pueden romper en silencio: que el panel siga conectado, y que el botón de limpiar
  // pida el plan con `false`. Con `true`, la primera confirmación que ve el usuario ya estaría
  // proponiendo borrar sus checkpoints, y ninguna prueba de las de arriba se enteraría.
  const codigo = await readFile(new URL("../apps/ui/src/App.tsx", import.meta.url), "utf8");
  for (const metodo of ["getStorageUsage", "planStorageCleanup", "applyStorageCleanup", "getRetentionPolicy", "saveRetentionPolicy"]) {
    assert.match(codigo, new RegExp(`${metodo}\\(`, "u"), `la interfaz dejó de usar ${metodo}`);
  }
  assert.match(
    codigo,
    /requestStorageCleanup\(category,\s*false\)/u,
    "el botón de limpiar ya no pide el plan que respeta lo que la cola usa"
  );
  // Y la confirmación aplica lo que el usuario aceptó, no un valor fijo.
  assert.equal(
    /applyStorageCleanup\([^)]*,\s*true\s*\)/u.test(codigo),
    false,
    "la confirmación fuerza incluir lo referido en vez de respetar la casilla"
  );
});

test("el mantenimiento de disco está traducido en los nueve idiomas", () => {
  const referencia = Object.keys(STORAGE_UI_COPY.es).sort();
  assert.equal(UI_LANGUAGE_OPTIONS.length, 9);
  for (const opcion of UI_LANGUAGE_OPTIONS) {
    const copia = STORAGE_UI_COPY[opcion.value];
    assert.ok(copia, `falta el idioma ${opcion.value}`);
    assert.deepEqual(Object.keys(copia).sort(), referencia, `claves distintas en ${opcion.value}`);
    for (const [clave, texto] of Object.entries(copia)) {
      assert.ok(texto.trim().length > 0, `${opcion.value}.${clave} vacío`);
    }
    // Las frases con marcador tienen que conservarlo: sin el `{n}` el usuario lee una advertencia a
    // la que le falta justo el número de elementos que va a perder.
    for (const clave of ["entries", "inUse", "unresolved"] as const) {
      assert.ok(copia[clave].includes("{n}"), `${opcion.value}.${clave} sin {n}`);
    }
    for (const clave of ["confirmFrees", "confirmKeeps"] as const) {
      assert.ok(copia[clave].includes("{n}"), `${opcion.value}.${clave} sin {n}`);
      assert.ok(copia[clave].includes("{size}"), `${opcion.value}.${clave} sin {size}`);
    }
  }
  // Un texto sin traducir es peor que uno ausente: parece correcto y no lo es.
  assert.notEqual(STORAGE_UI_COPY.ja.clean, STORAGE_UI_COPY.en.clean);
  assert.notEqual(STORAGE_UI_COPY.es.confirm, STORAGE_UI_COPY.en.confirm);
  assert.notEqual(STORAGE_UI_COPY.de.policyTitle, STORAGE_UI_COPY.en.policyTitle);

  // Cada categoría tiene nombre y explicación en todos los idiomas, incluida la que no se limpia.
  for (const opcion of UI_LANGUAGE_OPTIONS) {
    for (const categoria of STORAGE_CATEGORY_ORDER) {
      assert.ok(storageCategoryLabel(STORAGE_UI_COPY[opcion.value], categoria).trim().length > 0);
      assert.ok(storageCategoryHint(STORAGE_UI_COPY[opcion.value], categoria).trim().length > 0);
    }
  }
});

test("los marcadores se rellenan con los números de verdad", () => {
  assert.equal(
    fillStorageSentence(STORAGE_UI_COPY.es.confirmFrees, { n: 3, size: "1,20 GB" }),
    "Libera 1,20 GB en 3 elemento(s)."
  );
  // El japonés coloca el tamaño detrás del recuento; por eso las frases llevan marcador y no se
  // arman concatenando trozos con el orden del inglés.
  assert.equal(
    fillStorageSentence(STORAGE_UI_COPY.ja.confirmFrees, { n: 3, size: "1.20 GB" }),
    "3 件で 1.20 GB を解放します。"
  );
  assert.equal(withRetentionDays(DEFAULT_RETENTION_POLICY, "jobs", 400).days.jobs, 365);
  assert.equal(withRetentionDays(DEFAULT_RETENTION_POLICY, "jobs", -3).days.jobs, 0);
  // Las tres categorías que son trabajo del usuario se marcan para que activarlas cueste una
  // decisión consciente.
  assert.deepEqual([...PROTECTED_RETENTION_CATEGORIES].sort(), ["artifacts", "jobs", "recordings"]);
});

test("la política llega apagada y sin caducidad para el trabajo del usuario", () => {
  assert.equal(DEFAULT_RETENTION_POLICY.enabled, false);
  assert.equal(DEFAULT_RETENTION_POLICY.days.jobs, 0);
  assert.equal(DEFAULT_RETENTION_POLICY.days.artifacts, 0);
  assert.equal(DEFAULT_RETENTION_POLICY.days.recordings, 0);
  assert.ok(DEFAULT_RETENTION_POLICY.days["link-cache"] > 0);
  assert.ok(DEFAULT_RETENTION_POLICY.days["studio-cache"] > 0);
});

test("apagada, la política automática no propone nada aunque todo esté caducado", async () => {
  const root = await buildDataRoot({ linkCache: { antigua: 400 }, studioCache: { "onda.png": 400 } });
  try {
    const scan = await scanStorage(root, EMPTY_QUEUE_REFERENCES, NO_ACTIVE_WORK);
    const plan = planAutomaticRetention(scan, { ...DEFAULT_RETENTION_POLICY, enabled: false }, Date.now());
    assert.equal(plan.items.length, 0);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("encendida, caduca sólo lo regenerable y sólo lo que pasó de la edad", async () => {
  const root = await buildDataRoot({
    linkCache: { vieja: 30, reciente: 1 },
    studioCache: { "onda-vieja.png": 60, "onda-nueva.png": 2 },
    jobs: { checkpoint: 400 },
    artifacts: { artefacto: 400 },
    recordings: { "grabacion.webm": 400 }
  });
  try {
    const scan = await scanStorage(root, EMPTY_QUEUE_REFERENCES, NO_ACTIVE_WORK);
    const plan = planAutomaticRetention(scan, { ...DEFAULT_RETENTION_POLICY, enabled: true }, Date.now());
    assert.deepEqual(plan.items.map((item) => item.name).sort(), ["onda-vieja.png", "vieja"]);
    // Con los días en cero, `jobs/`, `artifacts/` y `recordings/` no se tocan por muy viejos que sean.
    assert.equal(plan.items.some((item) => item.category === "jobs"), false);
    assert.equal(plan.items.some((item) => item.category === "artifacts"), false);
    assert.equal(plan.items.some((item) => item.category === "recordings"), false);

    await executeStorageCleanupPlan(root, plan, { confirmed: true, live: sinNadaVivo });
    assert.deepEqual(await readdir(join(root, "link-cache")), ["reciente"]);
    assert.deepEqual(await readdir(join(root, "studio-cache")), ["onda-nueva.png"]);
    assert.deepEqual(await readdir(join(root, "jobs")), ["checkpoint"]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("la política automática jamás toca lo que la cola usa, aunque el usuario la active para jobs", async () => {
  const root = await buildDataRoot({ jobs: { vivo: 400, muerto: 400 }, artifacts: { "solo-vivo": 400 } });
  try {
    const references = {
      ...EMPTY_QUEUE_REFERENCES,
      jobDirectories: new Set(["vivo"]),
      artifactDirectories: new Set(["solo-vivo"])
    };
    const scan = await scanStorage(root, references, NO_ACTIVE_WORK);
    const plan = planAutomaticRetention(
      scan,
      { enabled: true, days: { ...DEFAULT_RETENTION_POLICY.days, jobs: 1, artifacts: 1 } },
      Date.now()
    );
    assert.deepEqual(plan.items.map((item) => item.name), ["muerto"]);
    assert.equal(plan.includesReferenced, false);
    // `artifacts/` no aparece siquiera entre las categorías tocadas: lo único caducado que tenía lo
    // usa la cola, así que para la política automática esa categoría no existe. Un plan que la
    // listara le diría al usuario que se limpió algo que sigue ahí.
    assert.deepEqual(plan.categories, ["jobs"]);
    assert.equal(plan.keptReferenced.length, 0);

    // Y si alguien construyera a mano un plan automático con lo referido dentro, se rechaza.
    await assert.rejects(
      executeStorageCleanupPlan(root, {
        ...plan,
        items: scan.entriesByCategory.jobs,
        includesReferenced: true
      }, { confirmed: true, live: sinNadaVivo }),
      (error: unknown) => error instanceof RetentionRefusedError && error.code === "referenced_by_queue"
    );
    assert.deepEqual((await readdir(join(root, "jobs"))).sort(), ["muerto", "vivo"]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("la política se normaliza al leerla, venga de donde venga", () => {
  assert.deepEqual(normalizeRetentionPolicy(null), DEFAULT_RETENTION_POLICY_WITH_ZEROS());
  assert.equal(normalizeRetentionPolicy({ enabled: "sí" }).enabled, false);
  assert.equal(normalizeRetentionPolicy({ days: { jobs: -5 } }).days.jobs, 0);
  assert.equal(normalizeRetentionPolicy({ days: { jobs: 10_000 } }).days.jobs, 365);
  assert.equal(normalizeRetentionPolicy({ days: { jobs: 3.6 } }).days.jobs, 4);
  assert.equal(normalizeRetentionPolicy({ days: { jobs: "muchos" } }).days.jobs, 0);
});

function DEFAULT_RETENTION_POLICY_WITH_ZEROS() {
  return { enabled: false, days: { jobs: 0, artifacts: 0, recordings: 0, "link-cache": 0, "studio-cache": 0 } };
}

test("la política sobrevive al disco y un archivo roto no rompe el arranque", async () => {
  const root = await mkdtemp(join(tmpdir(), "sincro-politica-"));
  const path = join(root, "retention.json");
  try {
    assert.deepEqual(await readRetentionPolicy(path), DEFAULT_RETENTION_POLICY);
    const guardada = await writeRetentionPolicy(path, {
      enabled: true,
      days: { ...DEFAULT_RETENTION_POLICY.days, "link-cache": 3 }
    });
    assert.equal(guardada.days["link-cache"], 3);
    assert.deepEqual(await readRetentionPolicy(path), guardada);

    await writeFile(path, "{ esto no es json");
    assert.deepEqual(await readRetentionPolicy(path), DEFAULT_RETENTION_POLICY);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
