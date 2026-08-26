import assert from "node:assert/strict";
import { existsSync, readdirSync, writeFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import type { DesktopJobResult, DesktopMediaInspection, DesktopQueueItemRecord } from "../apps/desktop/src/contracts.js";
import { redactDiagnosticString } from "../apps/desktop/src/diagnostics.js";
import { DesktopJobStore, type DesktopJobStoreOptions } from "../apps/desktop/src/job-store.js";
import {
  JOB_STORE_MIGRATIONS,
  JOB_STORE_SCHEMA_VERSION,
  JobStoreBackupError,
  JobStoreLockError,
  JobStoreMigrationError,
  JobStoreVersionError,
  describeJobStoreFailure,
  migrateJobStore,
  type JobStoreMigration
} from "../apps/desktop/src/job-store-migrations.js";

// Bases temporales reales en todas las pruebas: el punto de este módulo es que SQLite
// se comporte de verdad —transacciones, PRAGMA user_version, VACUUM INTO—, y un doble
// sólo demostraría que el doble hace lo que le pedimos.

const baseRequest = {
  provider: "local" as const,
  sourcePath: "G:\\media\\programa.mp4",
  sourceUrl: null,
  trackOrdinal: 0,
  channelIndex: null,
  locale: "es-EC" as const,
  durationSeconds: 600,
  charactersPerLine: 42,
  maxLines: 2,
  outputFormat: "both" as const,
  translationTarget: null,
  exportSettings: {
    destination: "sincro-folder" as const,
    embedSubtitles: false
  }
};

interface Escenario {
  readonly root: string;
  readonly databasePath: string;
  readonly options: DesktopJobStoreOptions;
  readonly records: DesktopQueueItemRecord[];
}

async function crearEscenario(nombre: string): Promise<Escenario> {
  const root = await mkdtemp(join(tmpdir(), `sincro-migraciones-${nombre}-`));
  const outputDirectory = join(root, "output");
  const artifactDirectory = join(root, "artifacts", "job-completo");
  const inspectionFor = (id: string): DesktopMediaInspection => ({
    path: join(root, `${id}.mp4`),
    filename: `${id}.mp4`,
    sizeBytes: 2_048,
    durationMs: 600_000,
    formatName: "mp4",
    audioTracks: [{
      audioOrdinal: 0,
      codec: "aac",
      channels: 2,
      channelLayout: "stereo",
      sampleRate: 48_000,
      language: "es",
      title: "Dialogo",
      isDefault: true
    }],
    sourceType: "file",
    sourceUrl: null,
    frameRate: 25
  });
  const result: DesktopJobResult = {
    jobId: "job-completo",
    provider: "local",
    artifactDirectory,
    outputDirectory,
    outputFormat: "both",
    srtPath: join(outputDirectory, "completo.srt"),
    textPath: join(outputDirectory, "completo.txt"),
    normalizedPath: join(artifactDirectory, "normalized.json"),
    translatedSrtPath: null,
    translatedTextPath: null,
    embeddedVideoPath: null,
    translationTarget: null,
    translationElapsedMs: 0,
    durationSeconds: 600,
    elapsedMs: 12_345,
    peakVramMiB: 1_814,
    wordCount: 1_200,
    cueCount: 180,
    warningCount: 2,
    wordsOutsideSpeech: 0,
    estimatedCostUsd: 0
  };
  const completo = inspectionFor("completo");
  const pendiente = inspectionFor("pendiente");
  return {
    root,
    databasePath: join(root, "queue.sqlite"),
    options: { artifactRoot: join(root, "artifacts"), fallbackOutputRoot: outputDirectory },
    records: [{
      id: "completo",
      inspection: completo,
      request: { ...baseRequest, sourcePath: completo.path },
      status: "completed",
      result,
      error: ""
    }, {
      id: "pendiente",
      inspection: pendiente,
      request: { ...baseRequest, sourcePath: pendiente.path, locale: "en-US" },
      status: "pending",
      result: null,
      error: ""
    }]
  };
}

function versionEnDisco(path: string): number {
  const database = new DatabaseSync(path, { readOnly: true });
  try {
    const row = database.prepare("PRAGMA user_version").get() as Record<string, unknown> | undefined;
    return Number(row?.user_version ?? 0);
  } finally {
    database.close();
  }
}

function tablas(path: string): string[] {
  const database = new DatabaseSync(path, { readOnly: true });
  try {
    return (database.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as Array<Record<string, unknown>>)
      .map((row) => String(row.name));
  } finally {
    database.close();
  }
}

function columnas(path: string, tabla: string): string[] {
  const database = new DatabaseSync(path, { readOnly: true });
  try {
    return (database.prepare(`PRAGMA table_info(${tabla})`).all() as Array<Record<string, unknown>>)
      .map((row) => String(row.name));
  } finally {
    database.close();
  }
}

function indices(path: string, tabla: string): string[] {
  const database = new DatabaseSync(path, { readOnly: true });
  try {
    return (database.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = ?").all(tabla) as Array<Record<string, unknown>>)
      .map((row) => String(row.name));
  } finally {
    database.close();
  }
}

/**
 * La ruta que SQLite considera suya, que es la que usa el corredor para nombrar la
 * copia. Se pregunta en vez de reconstruirla para que la prueba no dependa de cómo
 * normalice Windows el directorio temporal.
 */
function archivoDeLaBase(path: string): string {
  const database = new DatabaseSync(path, { readOnly: true });
  try {
    const rows = database.prepare("PRAGMA database_list").all() as Array<Record<string, unknown>>;
    return String(rows.find((row) => row.name === "main")?.file ?? "");
  } finally {
    database.close();
  }
}

function idsGuardados(path: string): string[] {
  const database = new DatabaseSync(path, { readOnly: true });
  try {
    return (database.prepare("SELECT id FROM queue_items ORDER BY position ASC").all() as Array<Record<string, unknown>>)
      .map((row) => String(row.id));
  } finally {
    database.close();
  }
}

/**
 * Las migraciones sintéticas van SIEMPRE detrás de la última real, calculadas y no escritas a mano.
 *
 * Escritas a mano, chocaban con el registro de verdad en cuanto éste crecía: al añadir la migración
 * 2 del estado `paused` (P1-01), la sintética «versión 2» pasó a ser un duplicado y catorce pruebas
 * de mecánica de migraciones se cayeron a la vez por algo que no tenía nada que ver con ellas.
 *
 * Lo que estas pruebas miden es el MECANISMO —copia previa, orden, bloqueo, idempotencia—, no un
 * número concreto de esquema, así que el número no debería aparecer en ninguna de ellas.
 */
const PRIMERA_SINTETICA = JOB_STORE_SCHEMA_VERSION + 1;
const SEGUNDA_SINTETICA = JOB_STORE_SCHEMA_VERSION + 2;

/** Migración 2 de mentira, pero con SQL real: añade una columna sin tocar las filas. */
const migracionDosBuena: JobStoreMigration = {
  version: PRIMERA_SINTETICA,
  description: "Prioridad por trabajo",
  apply(database) {
    database.exec("ALTER TABLE queue_items ADD COLUMN priority INTEGER NOT NULL DEFAULT 0");
  }
};

/** Migración 2 que hace algo válido y después revienta: prueba el rollback parcial. */
const migracionDosRota: JobStoreMigration = {
  version: PRIMERA_SINTETICA,
  description: "Prioridad por trabajo",
  apply(database) {
    database.exec("ALTER TABLE queue_items ADD COLUMN priority INTEGER NOT NULL DEFAULT 0");
    database.exec("CREATE TABLE migracion_a_medias (x TEXT)");
    database.exec("INSERT INTO tabla_que_no_existe (x) VALUES ('boom')");
  }
};

/** Migración 3 que revienta después de una 2 que sí funciona. */
const migracionTresRota: JobStoreMigration = {
  version: SEGUNDA_SINTETICA,
  description: "Índice por prioridad",
  apply(database) {
    database.exec("CREATE INDEX queue_items_priority ON queue_items(priority)");
    database.exec("INSERT INTO tabla_que_no_existe (x) VALUES ('boom')");
  }
};

const REGISTRO_V2 = [...JOB_STORE_MIGRATIONS, migracionDosBuena];
const REGISTRO_V2_ROTO = [...JOB_STORE_MIGRATIONS, migracionDosRota];
const REGISTRO_V3_ROTO = [...JOB_STORE_MIGRATIONS, migracionDosBuena, migracionTresRota];

test("una base recién creada queda en la versión actual del esquema", async () => {
  const escenario = await crearEscenario("nueva");
  try {
    const store = new DesktopJobStore(escenario.databasePath, escenario.options);
    assert.deepEqual(store.migration, {
      fromVersion: 0,
      toVersion: JOB_STORE_SCHEMA_VERSION,
      applied: JOB_STORE_MIGRATIONS.map((migracion) => migracion.version),
      backupPath: null,
      adoptedLegacySchema: false
    });
    assert.deepEqual(store.loadQueue(), []);
    store.close();

    assert.equal(versionEnDisco(escenario.databasePath), JOB_STORE_SCHEMA_VERSION);
    assert.ok(tablas(escenario.databasePath).includes("queue_items"));
  } finally {
    // El borrado se perdona: si una asercion revienta antes de cerrar el almacen, Windows retiene el
    // .sqlite y el EBUSY sustituiria al error de verdad, que es el que hay que leer.
    await rm(escenario.root, { recursive: true, force: true }).catch(() => undefined);
  }
});

test("migrar desde la versión 1 conserva la cola y los resultados", async () => {
  const escenario = await crearEscenario("upgrade");
  try {
    const primera = new DesktopJobStore(escenario.databasePath, escenario.options);
    primera.saveQueue(escenario.records);
    primera.close();
    assert.equal(versionEnDisco(escenario.databasePath), JOB_STORE_SCHEMA_VERSION);

    const segunda = new DesktopJobStore(escenario.databasePath, { ...escenario.options, migrations: REGISTRO_V2 });
    assert.equal(segunda.migration.fromVersion, JOB_STORE_SCHEMA_VERSION);
    assert.equal(segunda.migration.toVersion, PRIMERA_SINTETICA);
    assert.deepEqual(segunda.migration.applied, [PRIMERA_SINTETICA]);

    // La copia de seguridad existe antes de que la migración toque nada. El nombre lleva
    // la versión de origen porque el usuario tiene que poder identificar a qué punto
    // vuelve si algo sale mal.
    const copia = segunda.migration.backupPath;
    assert.ok(copia !== null && existsSync(copia), "la migración debe dejar una copia en disco");
    assert.ok(copia.startsWith(`${escenario.databasePath}.v${JOB_STORE_SCHEMA_VERSION}-`) && copia.endsWith(".backup"), copia);
    assert.equal(versionEnDisco(copia), JOB_STORE_SCHEMA_VERSION, "la copia conserva el esquema anterior");
    assert.deepEqual(idsGuardados(copia), ["completo", "pendiente"]);

    const restaurada = segunda.loadQueue();
    assert.deepEqual(restaurada.map((item) => item.id), ["completo", "pendiente"]);
    assert.equal(restaurada[0]?.status, "completed");
    assert.equal(restaurada[0]?.result?.elapsedMs, 12_345);
    assert.equal(restaurada[0]?.result?.cueCount, 180);
    assert.equal(restaurada[0]?.result?.srtPath, escenario.records[0]?.result?.srtPath);
    assert.equal(restaurada[1]?.request.locale, "en-US");

    // Y la cola migrada sigue siendo escribible: conservar los datos no vale de nada si
    // el primer guardado posterior falla contra el esquema nuevo.
    segunda.saveQueue([...restaurada].reverse());
    assert.deepEqual(segunda.loadQueue().map((item) => item.id), ["pendiente", "completo"]);
    segunda.close();

    assert.equal(versionEnDisco(escenario.databasePath), PRIMERA_SINTETICA);
    assert.ok(columnas(escenario.databasePath, "queue_items").includes("priority"));
  } finally {
    // El borrado se perdona: si una asercion revienta antes de cerrar el almacen, Windows retiene el
    // .sqlite y el EBUSY sustituiria al error de verdad, que es el que hay que leer.
    await rm(escenario.root, { recursive: true, force: true }).catch(() => undefined);
  }
});

test("una migración que falla deja la base intacta y dice dónde está la copia", async () => {
  const escenario = await crearEscenario("fallo");
  try {
    const primera = new DesktopJobStore(escenario.databasePath, escenario.options);
    primera.saveQueue(escenario.records);
    primera.close();

    let copia: string | null = null;
    assert.throws(
      () => new DesktopJobStore(escenario.databasePath, { ...escenario.options, migrations: REGISTRO_V2_ROTO }),
      (error: unknown) => {
        assert.ok(error instanceof JobStoreMigrationError);
        assert.equal(error.version, PRIMERA_SINTETICA);
        copia = error.backupPath;
        assert.ok(copia !== null, "una base con datos siempre se respalda antes de migrar");
        // El mensaje tiene que llevar la ruta —sin ella el usuario no recupera nada— pero
        // redactada: es el texto que acaba en la interfaz y en el registro (invariante 8).
        assert.ok(error.message.includes(redactDiagnosticString(copia)), "el error debe nombrar la copia de seguridad");
        return true;
      }
    );

    // La base quedó exactamente como estaba: versión anterior, sin la columna nueva y
    // sin la tabla que la migración alcanzó a crear antes de reventar.
    assert.equal(versionEnDisco(escenario.databasePath), JOB_STORE_SCHEMA_VERSION);
    assert.equal(columnas(escenario.databasePath, "queue_items").includes("priority"), false);
    assert.equal(tablas(escenario.databasePath).includes("migracion_a_medias"), false);

    // Y sigue abriéndose y sirviendo la cola con el código de siempre.
    const recuperada = new DesktopJobStore(escenario.databasePath, escenario.options);
    const items = recuperada.loadQueue();
    assert.deepEqual(items.map((item) => item.id), ["completo", "pendiente"]);
    assert.equal(items[0]?.result?.elapsedMs, 12_345);
    recuperada.close();

    // La copia es localizable y utilizable, no un archivo vacío.
    assert.ok(copia !== null && existsSync(copia));
    assert.equal(versionEnDisco(copia), JOB_STORE_SCHEMA_VERSION);
    assert.deepEqual(idsGuardados(copia), ["completo", "pendiente"]);
  } finally {
    // El borrado se perdona: si una asercion revienta antes de cerrar el almacen, Windows retiene el
    // .sqlite y el EBUSY sustituiria al error de verdad, que es el que hay que leer.
    await rm(escenario.root, { recursive: true, force: true }).catch(() => undefined);
  }
});

test("si falla la segunda de dos migraciones, la copia sigue siendo el camino de vuelta", async () => {
  const escenario = await crearEscenario("fallo-encadenado");
  try {
    const primera = new DesktopJobStore(escenario.databasePath, escenario.options);
    primera.saveQueue(escenario.records);
    primera.close();

    let copia: string | null = null;
    assert.throws(
      () => new DesktopJobStore(escenario.databasePath, { ...escenario.options, migrations: REGISTRO_V3_ROTO }),
      (error: unknown) => {
        assert.ok(error instanceof JobStoreMigrationError);
        assert.equal(error.version, SEGUNDA_SINTETICA, "debe señalar la migración que falló, no la primera");
        copia = error.backupPath;
        assert.ok(copia !== null && error.message.includes(redactDiagnosticString(copia)));
        return true;
      }
    );

    // Cada migración va en su propia transacción: la 2 se quedó aplicada y la 3 no dejó
    // rastro. La base queda en un estado coherente que el código sabe leer, y la copia
    // —tomada antes de todo— es lo que devuelve al punto de partida si hiciera falta.
    assert.equal(versionEnDisco(escenario.databasePath), PRIMERA_SINTETICA);
    assert.ok(columnas(escenario.databasePath, "queue_items").includes("priority"));
    assert.equal(indices(escenario.databasePath, "queue_items").includes("queue_items_priority"), false);
    assert.deepEqual(idsGuardados(escenario.databasePath), ["completo", "pendiente"]);

    const reabierta = new DesktopJobStore(escenario.databasePath, { ...escenario.options, migrations: REGISTRO_V2 });
    assert.deepEqual(reabierta.migration.applied, [], "la 2 ya estaba aplicada y no se repite");
    const items = reabierta.loadQueue();
    assert.deepEqual(items.map((item) => item.id), ["completo", "pendiente"]);
    assert.equal(items[0]?.result?.elapsedMs, 12_345);
    reabierta.close();

    assert.ok(copia !== null && existsSync(copia));
    assert.equal(versionEnDisco(copia), JOB_STORE_SCHEMA_VERSION);
    assert.deepEqual(idsGuardados(copia), ["completo", "pendiente"]);
  } finally {
    // El borrado se perdona: si una asercion revienta antes de cerrar el almacen, Windows retiene el
    // .sqlite y el EBUSY sustituiria al error de verdad, que es el que hay que leer.
    await rm(escenario.root, { recursive: true, force: true }).catch(() => undefined);
  }
});

test("si no se puede guardar la copia, no se migra nada", async () => {
  const escenario = await crearEscenario("sin-copia");
  try {
    const primera = new DesktopJobStore(escenario.databasePath, escenario.options);
    primera.saveQueue(escenario.records);
    primera.close();

    // Se ocupan todos los nombres que el buscador puede probar con ese reloj: es la
    // forma reproducible de que la copia sea imposible. El caso real es otro —disco
    // lleno, carpeta sin permiso—, pero el corredor debe reaccionar igual.
    const instante = new Date("2026-08-08T12:00:00.000Z");
    const base = `${archivoDeLaBase(escenario.databasePath)}.v${JOB_STORE_SCHEMA_VERSION}-${instante.toISOString().replace(/[:.]/gu, "-")}`;
    for (let attempt = 1; attempt <= 100; attempt += 1) {
      writeFileSync(attempt === 1 ? `${base}.backup` : `${base}-${attempt}.backup`, "ocupado");
    }
    const copiasAntes = readdirSync(escenario.root).filter((nombre) => nombre.endsWith(".backup")).length;

    assert.throws(
      () => new DesktopJobStore(escenario.databasePath, {
        ...escenario.options,
        migrations: REGISTRO_V2,
        now: () => instante
      }),
      (error: unknown) => {
        assert.ok(error instanceof JobStoreBackupError);
        assert.equal(error.fromVersion, JOB_STORE_SCHEMA_VERSION);
        assert.ok(
          error.message.includes(redactDiagnosticString(error.backupPath)),
          "el error debe decir dónde se intentó copiar"
        );
        assert.match(error.message, /No se migró nada/u);
        return true;
      }
    );

    // Ni esquema tocado, ni copia a medias, ni cola perdida.
    assert.equal(versionEnDisco(escenario.databasePath), JOB_STORE_SCHEMA_VERSION);
    assert.equal(columnas(escenario.databasePath, "queue_items").includes("priority"), false);
    assert.equal(readdirSync(escenario.root).filter((nombre) => nombre.endsWith(".backup")).length, copiasAntes);

    const recuperada = new DesktopJobStore(escenario.databasePath, escenario.options);
    assert.deepEqual(recuperada.loadQueue().map((item) => item.id), ["completo", "pendiente"]);
    recuperada.close();
  } finally {
    // El borrado se perdona: si una asercion revienta antes de cerrar el almacen, Windows retiene el
    // .sqlite y el EBUSY sustituiria al error de verdad, que es el que hay que leer.
    await rm(escenario.root, { recursive: true, force: true }).catch(() => undefined);
  }
});

test("con la base bloqueada por otra instancia no se migra ni se deja copia suelta", async () => {
  const escenario = await crearEscenario("bloqueada");
  try {
    const primera = new DesktopJobStore(escenario.databasePath, escenario.options);
    primera.saveQueue(escenario.records);
    primera.close();

    // Otra ventana de Sincro Studio, un visor SQLite o una copia de seguridad del sistema
    // con la escritura tomada. No es un caso de laboratorio: basta un doble clic de más en
    // el lanzador.
    const otraInstancia = new DatabaseSync(escenario.databasePath);
    // El reloj sólo se consulta para nombrar la copia. Que no llegue a consultarse es la
    // prueba de que el bloqueo se comprueba antes de tocar el disco: sin ese orden, el
    // corredor escribe una copia entera de la cola y sólo después descubre que no puede
    // migrar.
    let relojConsultado = false;
    const reloj = (): Date => {
      relojConsultado = true;
      return new Date();
    };
    const opcionesBloqueadas = { ...escenario.options, migrations: REGISTRO_V2, now: reloj };
    try {
      otraInstancia.exec("BEGIN IMMEDIATE");

      assert.throws(
        () => new DesktopJobStore(escenario.databasePath, opcionesBloqueadas),
        (error: unknown) => {
          // Sin este contrato el usuario recibe un «database is locked» pelado que no dice
          // en qué versión quedó su cola ni si hay algo que recuperar.
          assert.ok(error instanceof JobStoreLockError, `debe ser un error del módulo y no el crudo de SQLite: ${String(error)}`);
          assert.equal(error.fromVersion, JOB_STORE_SCHEMA_VERSION);
          assert.equal(error.backupPath, null, "no se llegó a copiar nada, así que no hay copia que nombrar");
          assert.match(error.message, /No se migró nada/u);
          return true;
        }
      );

      assert.equal(relojConsultado, false, "con la base bloqueada no se llega ni a nombrar la copia");

      // Y esto es lo que compra tomar el bloqueo antes de copiar: reintentar no siembra la
      // carpeta del usuario de copias enteras de su cola, una por intento.
      for (let intento = 0; intento < 3; intento += 1) {
        assert.throws(() => new DesktopJobStore(escenario.databasePath, opcionesBloqueadas));
      }
      assert.deepEqual(readdirSync(escenario.root).filter((nombre) => nombre.endsWith(".backup")), []);
      assert.equal(versionEnDisco(escenario.databasePath), JOB_STORE_SCHEMA_VERSION);
      assert.equal(columnas(escenario.databasePath, "queue_items").includes("priority"), false);
    } finally {
      try {
        otraInstancia.exec("ROLLBACK");
      } catch {
        // La transacción pudo abortarse sola; lo que importa es cerrar el handle.
      }
      otraInstancia.close();
    }

    // Soltado el bloqueo, la migración normal ocurre: el rechazo era del momento, no del
    // código. Sin esta parte, la prueba pasaría también con un corredor que nunca migra.
    const segunda = new DesktopJobStore(escenario.databasePath, { ...escenario.options, migrations: REGISTRO_V2 });
    assert.deepEqual(segunda.migration.applied, [PRIMERA_SINTETICA]);
    assert.ok(segunda.migration.backupPath !== null && existsSync(segunda.migration.backupPath));
    assert.deepEqual(segunda.loadQueue().map((item) => item.id), ["completo", "pendiente"]);
    segunda.close();
  } finally {
    // El borrado se perdona: si una asercion revienta antes de cerrar el almacen, Windows retiene el
    // .sqlite y el EBUSY sustituiria al error de verdad, que es el que hay que leer.
    await rm(escenario.root, { recursive: true, force: true }).catch(() => undefined);
  }
});

test("perder el bloqueo después de copiar descarta la copia en vez de dejarla huérfana", async () => {
  const escenario = await crearEscenario("bloqueo-tardio");
  try {
    const primera = new DesktopJobStore(escenario.databasePath, escenario.options);
    primera.saveQueue(escenario.records);
    primera.close();

    const instante = new Date("2026-08-08T12:00:00.000Z");
    const copiaEsperada = `${archivoDeLaBase(escenario.databasePath)}.v${JOB_STORE_SCHEMA_VERSION}-${instante.toISOString().replace(/[:.]/gu, "-")}.backup`;
    const otraInstancia = new DatabaseSync(escenario.databasePath);
    try {
      // El reloj se consulta para nombrar la copia, o sea exactamente entre el sondeo del
      // bloqueo y el bucle de migraciones. `VACUUM INTO` no puede correr dentro de una
      // transacción, así que esa rendija existe de verdad; se abre aquí a propósito para
      // comprobar que el corredor la limpia.
      const relojQueBloquea = (): Date => {
        otraInstancia.exec("BEGIN IMMEDIATE");
        return instante;
      };

      assert.throws(
        () => new DesktopJobStore(escenario.databasePath, {
          ...escenario.options,
          migrations: REGISTRO_V2,
          now: relojQueBloquea
        }),
        (error: unknown) => {
          assert.ok(error instanceof JobStoreLockError, `debe ser un error del módulo: ${String(error)}`);
          assert.equal(error.backupPath, null, "ninguna migración corrió: esa copia no respalda nada");
          return true;
        }
      );

      // La copia llegó a escribirse —si no, el error habría sido JobStoreBackupError— y el
      // corredor la borró. Dejarla ahí sería peor que no tenerla: el usuario encontraría un
      // respaldo sin saber si su cola migró.
      assert.equal(existsSync(copiaEsperada), false, "la copia que no respalda nada debe desaparecer");
      assert.deepEqual(readdirSync(escenario.root).filter((nombre) => nombre.endsWith(".backup")), []);
    } finally {
      try {
        otraInstancia.exec("ROLLBACK");
      } catch {
        // Igual que arriba: lo que importa es soltar el archivo.
      }
      otraInstancia.close();
    }

    assert.equal(versionEnDisco(escenario.databasePath), JOB_STORE_SCHEMA_VERSION);
    const recuperada = new DesktopJobStore(escenario.databasePath, escenario.options);
    assert.deepEqual(recuperada.loadQueue().map((item) => item.id), ["completo", "pendiente"]);
    recuperada.close();
  } finally {
    // El borrado se perdona: si una asercion revienta antes de cerrar el almacen, Windows retiene el
    // .sqlite y el EBUSY sustituiria al error de verdad, que es el que hay que leer.
    await rm(escenario.root, { recursive: true, force: true }).catch(() => undefined);
  }
});

test("si la escritura de la copia falla, el error crudo de SQLite no escapa", async () => {
  const escenario = await crearEscenario("copia-imposible");
  try {
    const primera = new DesktopJobStore(escenario.databasePath, escenario.options);
    primera.saveQueue(escenario.records);
    primera.close();

    // Un sello con separador manda la copia a una carpeta que no existe. Es la forma
    // portable y reproducible de que `VACUUM INTO` falle de verdad, que es lo que pasa en
    // la máquina del usuario con el disco lleno, la carpeta sin permiso o el antivirus
    // encima; agotar los cien nombres candidatos, que es lo que hace la otra prueba, ni
    // siquiera llega a intentar la escritura.
    const relojImposible = (): Date => {
      const fecha = new Date("2026-08-08T12:00:00.000Z");
      fecha.toISOString = () => "2026-08-08T12-00-00-000Z/carpeta-que-no-existe";
      return fecha;
    };

    assert.throws(
      () => new DesktopJobStore(escenario.databasePath, {
        ...escenario.options,
        migrations: REGISTRO_V2,
        now: relojImposible
      }),
      (error: unknown) => {
        assert.ok(error instanceof JobStoreBackupError, `el error de SQLite no debe escapar sin envolver: ${String(error)}`);
        assert.equal(error.fromVersion, JOB_STORE_SCHEMA_VERSION);
        assert.match(error.message, /No se migró nada/u);
        assert.ok(error.cause instanceof Error, "la causa original se conserva para diagnosticar");
        return true;
      }
    );

    // Sin copia no se migra: esquema intacto, nada a medias en la carpeta y cola legible.
    assert.equal(versionEnDisco(escenario.databasePath), JOB_STORE_SCHEMA_VERSION);
    assert.equal(columnas(escenario.databasePath, "queue_items").includes("priority"), false);
    assert.deepEqual(readdirSync(escenario.root).filter((nombre) => nombre.endsWith(".backup")), []);
    const recuperada = new DesktopJobStore(escenario.databasePath, escenario.options);
    assert.deepEqual(recuperada.loadQueue().map((item) => item.id), ["completo", "pendiente"]);
    recuperada.close();
  } finally {
    // El borrado se perdona: si una asercion revienta antes de cerrar el almacen, Windows retiene el
    // .sqlite y el EBUSY sustituiria al error de verdad, que es el que hay que leer.
    await rm(escenario.root, { recursive: true, force: true }).catch(() => undefined);
  }
});

test("una cabecera con user_version imposible se cura sola en vez de matar el arranque", async () => {
  const escenario = await crearEscenario("cabecera-rota");
  try {
    const primera = new DesktopJobStore(escenario.databasePath, escenario.options);
    primera.saveQueue(escenario.records);
    primera.close();

    const cruda = new DatabaseSync(escenario.databasePath);
    cruda.exec("PRAGMA user_version = -1");
    cruda.close();

    // Un número negativo no es una versión, es cabecera dañada. Con la cola entera detrás,
    // negarse a abrir sería el peor resultado posible: se trata como «sin versionar» y la
    // adopción de legado hace el resto sin recrear ni una fila.
    const adoptada = new DesktopJobStore(escenario.databasePath, escenario.options);
    assert.equal(adoptada.migration.fromVersion, 1);
    assert.equal(adoptada.migration.adoptedLegacySchema, true);
    assert.deepEqual(
      adoptada.migration.applied,
      JOB_STORE_MIGRATIONS.filter((migracion) => migracion.version > 1).map((migracion) => migracion.version),
      "tras adoptar como 1 corren las migraciones reales que falten"
    );
    const items = adoptada.loadQueue();
    assert.deepEqual(items.map((item) => item.id), ["completo", "pendiente"]);
    assert.equal(items[0]?.result?.elapsedMs, 12_345, "los resultados no se recrean desde cero");
    adoptada.close();

    // Y la cabecera queda arreglada, no rota otra vez para el siguiente arranque.
    assert.equal(versionEnDisco(escenario.databasePath), JOB_STORE_SCHEMA_VERSION);
  } finally {
    // El borrado se perdona: si una asercion revienta antes de cerrar el almacen, Windows retiene el
    // .sqlite y el EBUSY sustituiria al error de verdad, que es el que hay que leer.
    await rm(escenario.root, { recursive: true, force: true }).catch(() => undefined);
  }
});

test("los mensajes de estos errores no publican el nombre del usuario", () => {
  const ruta = "C:\\Users\\juanito\\AppData\\Roaming\\Sincro Studio\\sincro-studio.sqlite.v1-2026-08-08T12-00-00-000Z.backup";
  const errores = [
    new JobStoreBackupError(ruta, 1, new Error("disk I/O error")),
    new JobStoreMigrationError(2, "Prioridad por trabajo", ruta, new Error("boom")),
    new JobStoreLockError(1, ruta, new Error("database is locked"))
  ];
  for (const error of errores) {
    // Mismo criterio que diagnostics.ts: se sustituye el nombre del usuario y el resto de
    // la ruta se conserva —incluido el `Users` que le da forma— porque sin ella el usuario
    // no encuentra su copia.
    assert.doesNotMatch(error.message, /juanito/u, `${error.name} publica el nombre del usuario`);
    assert.match(error.message, /C:\\Users\\\[USUARIO\]\\AppData\\Roaming\\Sincro Studio\\/u, error.name);
    // La ruta real sigue disponible para el proceso principal, que sí puede actuar sobre
    // el archivo. Lo que no puede es enseñarla.
    assert.equal(error.backupPath, ruta);
  }

  // La causa la trae SQLite y suele llevar la ruta entera, así que registrar el error
  // completo a pelo también la publicaría: por eso existe una única forma de escribirlo.
  const conCausa = new JobStoreBackupError(ruta, 1, new Error(`unable to open database: ${ruta}`));
  assert.match(String(conCausa.cause), /juanito/u, "la causa cruda sí lleva el nombre: ese es el riesgo");
  const registrable = describeJobStoreFailure(conCausa);
  assert.doesNotMatch(registrable, /juanito/u);
  assert.match(registrable, /JobStoreBackupError/u);
  assert.match(registrable, /Causa: unable to open database/u);
});

test("una base más nueva que el código se rechaza sin degradarla", async () => {
  const escenario = await crearEscenario("nueva-version");
  try {
    const futura = new DesktopJobStore(escenario.databasePath, { ...escenario.options, migrations: REGISTRO_V2 });
    futura.saveQueue(escenario.records);
    futura.close();
    assert.equal(versionEnDisco(escenario.databasePath), PRIMERA_SINTETICA);

    assert.throws(
      () => new DesktopJobStore(escenario.databasePath, escenario.options),
      (error: unknown) => {
        assert.ok(error instanceof JobStoreVersionError);
        assert.equal(error.storedVersion, PRIMERA_SINTETICA);
        assert.equal(error.supportedVersion, JOB_STORE_SCHEMA_VERSION);
        assert.match(error.message, /más nuevo/u);
        return true;
      }
    );

    // Rechazar significa no tocar: ni versión degradada, ni columnas perdidas, ni cola
    // vaciada. Y el archivo no quedó bloqueado por un handle abierto al fallar.
    assert.equal(versionEnDisco(escenario.databasePath), PRIMERA_SINTETICA);
    assert.ok(columnas(escenario.databasePath, "queue_items").includes("priority"));
    const otraVez = new DesktopJobStore(escenario.databasePath, { ...escenario.options, migrations: REGISTRO_V2 });
    assert.deepEqual(otraVez.loadQueue().map((item) => item.id), ["completo", "pendiente"]);
    otraVez.close();
  } finally {
    // El borrado se perdona: si una asercion revienta antes de cerrar el almacen, Windows retiene el
    // .sqlite y el EBUSY sustituiria al error de verdad, que es el que hay que leer.
    await rm(escenario.root, { recursive: true, force: true }).catch(() => undefined);
  }
});

test("migrar dos veces es idempotente y no vuelve a copiar", async () => {
  const escenario = await crearEscenario("idempotente");
  try {
    const primera = new DesktopJobStore(escenario.databasePath, escenario.options);
    primera.saveQueue(escenario.records);
    primera.close();

    const segunda = new DesktopJobStore(escenario.databasePath, { ...escenario.options, migrations: REGISTRO_V2 });
    assert.deepEqual(segunda.migration.applied, [PRIMERA_SINTETICA]);
    const copia = segunda.migration.backupPath;
    segunda.close();

    const tercera = new DesktopJobStore(escenario.databasePath, { ...escenario.options, migrations: REGISTRO_V2 });
    assert.deepEqual(tercera.migration, {
      fromVersion: PRIMERA_SINTETICA,
      toVersion: PRIMERA_SINTETICA,
      applied: [],
      backupPath: null,
      adoptedLegacySchema: false
    });
    assert.deepEqual(tercera.loadQueue().map((item) => item.id), ["completo", "pendiente"]);
    tercera.close();

    assert.equal(versionEnDisco(escenario.databasePath), PRIMERA_SINTETICA);
    assert.ok(copia !== null && existsSync(copia), "la copia de la primera migración no se borra sola");
  } finally {
    // El borrado se perdona: si una asercion revienta antes de cerrar el almacen, Windows retiene el
    // .sqlite y el EBUSY sustituiria al error de verdad, que es el que hay que leer.
    await rm(escenario.root, { recursive: true, force: true }).catch(() => undefined);
  }
});

test("una base sin user_version se adopta como versión 1 en vez de recrearse", async () => {
  const escenario = await crearEscenario("legado");
  try {
    const primera = new DesktopJobStore(escenario.databasePath, escenario.options);
    primera.saveQueue(escenario.records);
    primera.close();

    // Así era una base anterior al versionado: el esquema puesto y el PRAGMA en cero.
    const cruda = new DatabaseSync(escenario.databasePath);
    cruda.exec("PRAGMA user_version = 0");
    cruda.close();

    /**
     * **Se adopta como 1 y a partir de ahí corren las migraciones reales que falten**, que hoy es la
     * 2. Antes no faltaba ninguna y el informe salía vacío; ahora hay trabajo detrás de la adopción y
     * eso trae dos consecuencias visibles que conviene fijar: se hace **copia de seguridad** —hay
     * datos del usuario y se va a tocar el esquema— y `toVersion` es la del código, no la adoptada.
     */
    const adoptada = new DesktopJobStore(escenario.databasePath, escenario.options);
    const pendientesTrasAdoptar = JOB_STORE_MIGRATIONS
      .filter((migracion) => migracion.version > 1)
      .map((migracion) => migracion.version);
    assert.deepEqual(
      { ...adoptada.migration, backupPath: adoptada.migration.backupPath === null ? null : "(hay copia)" },
      {
        fromVersion: 1,
        toVersion: JOB_STORE_SCHEMA_VERSION,
        applied: pendientesTrasAdoptar,
        backupPath: pendientesTrasAdoptar.length > 0 ? "(hay copia)" : null,
        adoptedLegacySchema: true
      }
    );
    const items = adoptada.loadQueue();
    assert.deepEqual(items.map((item) => item.id), ["completo", "pendiente"]);
    assert.equal(items[0]?.result?.elapsedMs, 12_345, "los resultados no se recrean desde cero");
    adoptada.close();

    // La adopción queda escrita para no volver a deducirla en cada arranque.
    assert.equal(versionEnDisco(escenario.databasePath), JOB_STORE_SCHEMA_VERSION);
  } finally {
    // El borrado se perdona: si una asercion revienta antes de cerrar el almacen, Windows retiene el
    // .sqlite y el EBUSY sustituiria al error de verdad, que es el que hay que leer.
    await rm(escenario.root, { recursive: true, force: true }).catch(() => undefined);
  }
});

test("una base sin user_version migra sobre sus datos, no sobre una tabla nueva", async () => {
  const escenario = await crearEscenario("legado-upgrade");
  try {
    const primera = new DesktopJobStore(escenario.databasePath, escenario.options);
    primera.saveQueue(escenario.records);
    primera.close();

    const cruda = new DatabaseSync(escenario.databasePath);
    cruda.exec("PRAGMA user_version = 0");
    cruda.close();

    const segunda = new DesktopJobStore(escenario.databasePath, { ...escenario.options, migrations: REGISTRO_V2 });
    assert.equal(segunda.migration.fromVersion, 1, "una base sin versionar se adopta como 1");
    assert.equal(segunda.migration.adoptedLegacySchema, true);
    // Tras adoptar como 1 corre TODO lo que falte: las migraciones reales por encima de la 1 y
    // además la sintética de esta prueba. Enumerarlas derivándolas evita que la siguiente migración
    // real vuelva a tumbar esto.
    assert.deepEqual(segunda.migration.applied, [
      ...JOB_STORE_MIGRATIONS.filter((migracion) => migracion.version > 1).map((migracion) => migracion.version),
      PRIMERA_SINTETICA
    ]);
    assert.deepEqual(segunda.loadQueue().map((item) => item.id), ["completo", "pendiente"]);
    assert.ok(segunda.migration.backupPath !== null && existsSync(segunda.migration.backupPath));
    segunda.close();

    assert.equal(versionEnDisco(escenario.databasePath), PRIMERA_SINTETICA);
  } finally {
    // El borrado se perdona: si una asercion revienta antes de cerrar el almacen, Windows retiene el
    // .sqlite y el EBUSY sustituiria al error de verdad, que es el que hay que leer.
    await rm(escenario.root, { recursive: true, force: true }).catch(() => undefined);
  }
});

test("una base vacía que falla al migrar no inventa una copia de seguridad", async () => {
  const escenario = await crearEscenario("vacia-fallo");
  try {
    const registroRoto: readonly JobStoreMigration[] = [{
      version: 1,
      description: "Cola de trabajos: tabla queue_items e índice por posición",
      apply(database) {
        database.exec("INSERT INTO tabla_que_no_existe (x) VALUES ('boom')");
      }
    }];
    assert.throws(
      () => new DesktopJobStore(escenario.databasePath, { ...escenario.options, migrations: registroRoto }),
      (error: unknown) => {
        assert.ok(error instanceof JobStoreMigrationError);
        assert.equal(error.backupPath, null, "una base sin datos no tiene nada que respaldar");
        assert.match(error.message, /todavía no tenía datos/u);
        return true;
      }
    );
    assert.equal(versionEnDisco(escenario.databasePath), 0);
    assert.deepEqual(tablas(escenario.databasePath), []);
  } finally {
    // El borrado se perdona: si una asercion revienta antes de cerrar el almacen, Windows retiene el
    // .sqlite y el EBUSY sustituiria al error de verdad, que es el que hay que leer.
    await rm(escenario.root, { recursive: true, force: true }).catch(() => undefined);
  }
});

test("una base en memoria migra sin intentar copiarse a disco", () => {
  const store = new DesktopJobStore(":memory:");
  assert.deepEqual(store.migration.applied, JOB_STORE_MIGRATIONS.map((migracion) => migracion.version));
  assert.equal(store.migration.backupPath, null);
  assert.deepEqual(store.loadQueue(), []);
  store.close();
});

test("el registro rechaza huecos, repetidos y listas vacías", () => {
  const database = new DatabaseSync(":memory:");
  try {
    const conHueco: readonly JobStoreMigration[] = [
      JOB_STORE_MIGRATIONS[0]!,
      { ...migracionDosBuena, version: 3 }
    ];
    const repetida: readonly JobStoreMigration[] = [JOB_STORE_MIGRATIONS[0]!, { ...migracionDosBuena, version: 1 }];
    assert.throws(() => migrateJobStore(database, { migrations: [] }), /no puede estar vacío/u);
    assert.throws(() => migrateJobStore(database, { migrations: conHueco }), /debería ser la 2/u);
    assert.throws(() => migrateJobStore(database, { migrations: repetida }), /debería ser la 2/u);
  } finally {
    database.close();
  }
});
