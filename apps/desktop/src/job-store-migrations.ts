import { existsSync, rmSync } from "node:fs";
import type { DatabaseSync } from "node:sqlite";
import { redactDiagnosticString } from "./diagnostics.js";

/**
 * Una migración describe el paso de `version - 1` a `version`. El corredor la envuelve
 * en su propia transacción, así que `apply` no debe abrir, confirmar ni revertir nada:
 * si lo hiciera, un fallo posterior ya no se podría deshacer y perderíamos la cola del
 * usuario, que es justamente lo que este módulo existe para evitar.
 */
export interface JobStoreMigration {
  readonly version: number;
  readonly description: string;
  apply(database: DatabaseSync): void;
}

/**
 * Tabla que delata a una base creada antes de que existiera el versionado. Si está
 * presente con `user_version = 0`, la base ya tiene el esquema 1 y volver a crearla
 * desde cero borraría trabajos y resultados reales.
 */
const LEGACY_SCHEMA_TABLE = "queue_items";
const LEGACY_SCHEMA_VERSION = 1;

/**
 * Cuántos nombres se prueban antes de rendirse al buscar sitio para la copia. El sello
 * de tiempo llega al milisegundo, así que llegar al límite significa que algo va mal de
 * verdad —una carpeta llena de copias de la misma milésima— y conviene decirlo en vez
 * de seguir adelante sin copia.
 */
const MAXIMUM_BACKUP_NAME_ATTEMPTS = 100;

/**
 * Registro ordenado. Añadir una migración es añadir una entrada al final con el número
 * siguiente; nunca editar una que ya se publicó, porque en la máquina del usuario ya
 * corrió y su efecto no se repite.
 */
export const JOB_STORE_MIGRATIONS: readonly JobStoreMigration[] = [
  {
    version: 1,
    description: "Cola de trabajos: tabla queue_items e índice por posición",
    apply(database) {
      // `IF NOT EXISTS` a propósito: si alguna base antigua se escapa de la adopción
      // por versión, esta migración debe ser inofensiva en vez de destructiva.
      database.exec(`
        CREATE TABLE IF NOT EXISTS queue_items (
          id TEXT PRIMARY KEY NOT NULL,
          position INTEGER NOT NULL,
          inspection_json TEXT NOT NULL,
          request_json TEXT NOT NULL,
          status TEXT NOT NULL CHECK (status IN ('pending', 'running', 'completed', 'failed')),
          result_json TEXT,
          error TEXT NOT NULL DEFAULT '',
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS queue_items_position ON queue_items(position);
      `);
    }
  },
  {
    version: 2,
    description: "Cola de trabajos: el estado admite «paused» (P1-01)",
    apply(database) {
      /**
       * **La tabla se reconstruye porque SQLite no sabe alterar un `CHECK`.** No hay
       * `ALTER TABLE … ALTER CONSTRAINT`: la única forma admitida es crear la tabla nueva, copiar,
       * borrar la vieja y renombrar. Es el procedimiento que documenta el propio SQLite.
       *
       * Lo delicado no es la copia sino **el orden**: el índice se recrea al final, porque
       * `DROP TABLE` se lleva por delante los índices de la tabla que borra y dejarlo antes daría un
       * índice que apunta a una tabla que ya no existe.
       *
       * La copia es explícita columna a columna y no `SELECT *`: si mañana se añade una columna en
       * otra migración, un `*` la copiaría en un orden que la tabla nueva no declara, y SQLite lo
       * aceptaría en silencio poniendo cada valor en la columna de al lado.
       *
       * Se apoya en la maquinaria de siempre: la migración corre dentro de la transacción y con la
       * copia de seguridad que `migrateJobStore` hace antes de tocar nada, así que una interrupción
       * a mitad deja la base anterior intacta.
       */
      database.exec(`
        CREATE TABLE queue_items_v2 (
          id TEXT PRIMARY KEY NOT NULL,
          position INTEGER NOT NULL,
          inspection_json TEXT NOT NULL,
          request_json TEXT NOT NULL,
          status TEXT NOT NULL CHECK (status IN ('pending', 'running', 'paused', 'completed', 'failed')),
          result_json TEXT,
          error TEXT NOT NULL DEFAULT '',
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        INSERT INTO queue_items_v2 (
          id, position, inspection_json, request_json, status, result_json, error, created_at, updated_at
        )
        SELECT id, position, inspection_json, request_json, status, result_json, error, created_at, updated_at
        FROM queue_items;
        DROP TABLE queue_items;
        ALTER TABLE queue_items_v2 RENAME TO queue_items;
        CREATE INDEX IF NOT EXISTS queue_items_position ON queue_items(position);
      `);
    }
  }
];

/** Versión de esquema que entiende este código. */
export const JOB_STORE_SCHEMA_VERSION = JOB_STORE_MIGRATIONS[JOB_STORE_MIGRATIONS.length - 1]!.version;

export interface JobStoreMigrationReport {
  /** Versión detectada al abrir, ya resuelta la adopción de una base sin versionar. */
  readonly fromVersion: number;
  readonly toVersion: number;
  /** Números de las migraciones que se aplicaron en esta apertura. */
  readonly applied: readonly number[];
  /**
   * Ruta de la copia de seguridad, o `null` si no hacía falta ninguna. Es la ruta real,
   * con el nombre del usuario dentro: sirve para actuar sobre el archivo desde el proceso
   * principal, no para enseñarla. Antes de que llegue a un log, al renderer o a un
   * diagnóstico hay que pasarla por `redactDiagnosticString` (invariante 8).
   */
  readonly backupPath: string | null;
  /** `true` cuando la base existía sin `user_version` y se reconoció como versión 1. */
  readonly adoptedLegacySchema: boolean;
}

export interface MigrateJobStoreOptions {
  readonly migrations?: readonly JobStoreMigration[] | undefined;
  /** Reloj inyectable para que las pruebas puedan nombrar la copia sin depender de la hora. */
  readonly now?: (() => Date) | undefined;
}

/**
 * Ruta lista para incrustar en el mensaje de un error. Mismo criterio que
 * `diagnostics.ts`: `C:\Users\juan\AppData\...` se convierte en `C:\Users\[USUARIO]\AppData\...`.
 *
 * Por qué así y no la ruta cruda: el mensaje de estas excepciones es exactamente lo que
 * acaba en la interfaz y en el registro, y la invariante 8 prohíbe publicar ahí el nombre
 * del usuario. La forma redactada le sigue sirviendo para encontrar el archivo —conoce su
 * propia carpeta, y `%APPDATA%\Sincro Studio` la abre igual—, mientras que la ruta real
 * queda en la propiedad `backupPath` del error, que vive en el proceso principal y sí
 * puede actuar sobre ella sin enseñarla.
 */
function pathForMessage(path: string): string {
  return redactDiagnosticString(path);
}

/** La base es de una versión más nueva que este programa. Degradarla perdería datos. */
export class JobStoreVersionError extends Error {
  readonly storedVersion: number;
  readonly supportedVersion: number;

  constructor(storedVersion: number, supportedVersion: number) {
    super(
      `La cola de Sincro Studio usa un esquema más nuevo (versión ${storedVersion}) que este programa `
      + `(versión ${supportedVersion}). Actualiza Sincro Studio: degradar la base borraría trabajos.`
    );
    this.name = "JobStoreVersionError";
    this.storedVersion = storedVersion;
    this.supportedVersion = supportedVersion;
  }
}

/**
 * No se pudo dejar la copia de seguridad, así que no se migra nada. Es deliberado que
 * esto sea fatal: migrar sin copia es exactamente el escenario que este módulo existe
 * para impedir, y la base queda intacta y utilizable por la versión anterior.
 */
export class JobStoreBackupError extends Error {
  readonly backupPath: string;
  readonly fromVersion: number;

  constructor(backupPath: string, fromVersion: number, cause: unknown) {
    super(
      `No se pudo guardar la copia de seguridad de la cola de Sincro Studio en ${pathForMessage(backupPath)}. `
      + `No se migró nada: la base sigue en la versión ${fromVersion} con sus trabajos intactos. `
      + `Libera espacio o permisos en esa carpeta y vuelve a abrir Sincro Studio.`,
      { cause }
    );
    this.name = "JobStoreBackupError";
    this.backupPath = backupPath;
    this.fromVersion = fromVersion;
  }
}

/**
 * Una migración falló. La base quedó como estaba gracias a la transacción; la copia
 * previa sigue en disco por si el rollback no bastara.
 *
 * El mensaje nombra la copia porque sin ella el usuario no puede recuperar nada, pero la
 * nombra ya redactada (invariante 8). La ruta real, para el proceso principal, está en
 * `backupPath`.
 */
export class JobStoreMigrationError extends Error {
  readonly version: number;
  readonly backupPath: string | null;

  constructor(version: number, description: string, backupPath: string | null, cause: unknown) {
    const copia = backupPath === null
      ? "No hizo falta copia de seguridad porque la base todavía no tenía datos."
      : `Hay una copia de seguridad intacta en ${pathForMessage(backupPath)}`;
    super(
      `Falló la migración ${version} (${description}) de la cola de Sincro Studio. `
      + `La base se dejó como estaba. ${copia}`,
      { cause }
    );
    this.name = "JobStoreMigrationError";
    this.version = version;
    this.backupPath = backupPath;
  }
}

/**
 * No se pudo tomar el bloqueo de escritura de la base, así que ninguna migración llegó a
 * correr. Tiene clase propia y no reutiliza `JobStoreMigrationError` porque el estado en
 * el que queda el usuario es distinto y la salida también: no hay una migración concreta
 * que haya fallado, la base está byte a byte como estaba, y lo que tiene que hacer
 * —cerrar la otra ventana de Sincro Studio o el visor SQLite que la tiene abierta— no se
 * parece en nada a restaurar un respaldo.
 *
 * Antes esta situación escapaba como `Error` crudo de SQLite («database is locked»), que
 * es justo el mensaje opaco que este módulo existe para no dar.
 */
export class JobStoreLockError extends Error {
  readonly fromVersion: number;
  /**
   * Copia que quedó en disco, o `null` si no se llegó a escribir ninguna o se descartó
   * por inútil. Sólo hay copia aquí cuando el bloqueo se perdió después de aplicar al
   * menos una migración, es decir cuando la base sí cambió.
   */
  readonly backupPath: string | null;

  constructor(fromVersion: number, backupPath: string | null, cause: unknown) {
    const copia = backupPath === null
      ? "No se dejó ninguna copia de seguridad suelta."
      : `Quedó una copia de seguridad en ${pathForMessage(backupPath)}`;
    super(
      `No se pudo bloquear la cola de Sincro Studio para migrarla desde la versión ${fromVersion}: `
      + `otro programa la tiene abierta para escribir (otra ventana de Sincro Studio, un visor `
      + `SQLite o una copia de seguridad del sistema). No se migró nada y la base sigue intacta. `
      + `Ciérralos y vuelve a abrir Sincro Studio. ${copia}`,
      { cause }
    );
    this.name = "JobStoreLockError";
    this.fromVersion = fromVersion;
    this.backupPath = backupPath;
  }
}

/**
 * Único texto de estos fallos que se puede registrar o enseñar. El mensaje propio ya sale
 * redactado, pero la causa no: la trae SQLite y suele llevar la ruta entera («unable to
 * open database: C:\Users\...»), así que un `console.error(error)` a secas publicaría el
 * nombre del usuario. Todo lo que salga del corredor hacia un log, el renderer o un
 * diagnóstico pasa por aquí (invariante 8); la ruta real para actuar sigue estando en
 * `backupPath`, que no se enseña.
 */
export function describeJobStoreFailure(error: unknown): string {
  if (!(error instanceof Error)) return redactDiagnosticString(String(error));
  const cause = error.cause instanceof Error ? ` Causa: ${error.cause.message}` : "";
  return redactDiagnosticString(`${error.name}: ${error.message}${cause}`);
}

/**
 * Estos `TypeError` se quedan fuera de la taxonomía del módulo a propósito. Un registro
 * con huecos, repetidos o vacío no es una situación del usuario —su base no tiene nada
 * que ver—, es un error de programación nuestro que ninguna base puede provocar. Si se
 * envolviera en `JobStoreMigrationError`, el proceso principal le enseñaría al usuario un
 * mensaje sobre su cola por un fallo que sólo podemos arreglar nosotros; que reviente
 * ruidosamente en desarrollo es el comportamiento correcto.
 */
function normalizeMigrations(migrations: readonly JobStoreMigration[]): readonly JobStoreMigration[] {
  if (migrations.length === 0) throw new TypeError("El registro de migraciones no puede estar vacío.");
  migrations.forEach((migration, index) => {
    // Los huecos y los repetidos son errores de programación, no del usuario: si el
    // registro no es 1, 2, 3… «aplicar sólo las que faltan» deja de significar nada.
    if (migration.version !== index + 1) {
      throw new TypeError(`La migración en la posición ${index} debería ser la ${index + 1} y dice ser la ${migration.version}.`);
    }
    if (typeof migration.apply !== "function") {
      throw new TypeError(`La migración ${migration.version} no trae función que aplicar.`);
    }
  });
  return migrations;
}

/**
 * `user_version` es un entero con signo dentro de la cabecera del archivo. Un valor
 * negativo o disparatado significa cabecera dañada, no una versión real.
 *
 * Se trata como «sin versionar» en vez de lanzar: desde el 0 la adopción de legado hace
 * lo seguro por sí sola —si `queue_items` está, la base se reconoce como versión 1 y
 * nadie recrea nada; si no está, se crea el esquema—, mientras que lanzar mataría el
 * arranque y dejaría al usuario sin acceso a una cola que probablemente está entera. El
 * código anterior a este módulo se auto-curaba así, y perder esa red no compensa.
 */
function readSchemaVersion(database: DatabaseSync): number {
  const row = database.prepare("PRAGMA user_version").get() as Record<string, unknown> | undefined;
  const version = Number(row?.user_version ?? 0);
  if (!Number.isSafeInteger(version) || version < 0) return 0;
  return version;
}

function writeSchemaVersion(database: DatabaseSync, version: number): void {
  // PRAGMA no admite parámetros, así que la única defensa es comprobar el entero antes
  // de interpolarlo. Los números salen del registro, nunca de la base ni del usuario.
  if (!Number.isSafeInteger(version) || version < 0) throw new TypeError("La versión de esquema no es válida.");
  database.exec(`PRAGMA user_version = ${version}`);
}

function hasLegacySchema(database: DatabaseSync): boolean {
  const row = database
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?")
    .get(LEGACY_SCHEMA_TABLE);
  return row !== undefined;
}

/**
 * Ruta real del archivo `main`. Se la pregunta a SQLite en vez de confiar en la cadena
 * que recibió el constructor: así la copia nunca puede apuntar a otro archivo, y una
 * base en memoria devuelve `null` sola.
 */
function mainDatabaseFile(database: DatabaseSync): string | null {
  const rows = database.prepare("PRAGMA database_list").all() as Array<Record<string, unknown>>;
  const main = rows.find((row) => row.name === "main");
  const file = typeof main?.file === "string" ? main.file : "";
  return file.length > 0 ? file : null;
}

function backupPathFor(databaseFile: string, fromVersion: number, now: Date): string {
  // Los dos puntos del ISO son ilegales en nombres de archivo de Windows.
  const stamp = now.toISOString().replace(/[:.]/gu, "-");
  const base = `${databaseFile}.v${fromVersion}-${stamp}`;
  for (let attempt = 1; attempt <= MAXIMUM_BACKUP_NAME_ATTEMPTS; attempt += 1) {
    const candidate = attempt === 1 ? `${base}.backup` : `${base}-${attempt}.backup`;
    if (!existsSync(candidate)) return candidate;
  }
  // Devolver un nombre ocupado sólo serviría para que `VACUUM INTO` fallara después con
  // un mensaje peor. Sin sitio para la copia, no hay migración.
  throw new JobStoreBackupError(
    `${base}.backup`,
    fromVersion,
    new Error(`Ya existen ${MAXIMUM_BACKUP_NAME_ATTEMPTS} copias con ese nombre.`)
  );
}

/**
 * `VACUUM INTO` en lugar de copiar el archivo: con `journal_mode = WAL` los cambios
 * recientes viven en el `-wal` y una copia byte a byte del `.sqlite` se llevaría una
 * base a medias. `VACUUM INTO` escribe una base completa y consistente en un solo
 * archivo, y conserva `user_version`. Además se niega a sobrescribir un archivo que ya
 * exista, que es la garantía que queremos: una copia nunca pisa a otra.
 */
function backupDatabase(database: DatabaseSync, path: string): void {
  database.prepare("VACUUM INTO ?").run(path);
}

/**
 * Borra una copia que no llegó a respaldar nada. Sólo se llama cuando la base quedó como
 * estaba, sin ninguna migración aplicada: dejarla ahí no protege de nada y confunde,
 * porque el usuario no sabría si su cola migró o no. Y como el nombre lleva sello al
 * milisegundo, ningún reintento reutiliza la anterior: dos clics de más en el lanzador
 * con otra instancia abierta sembrarían la carpeta de copias enteras de la cola.
 */
function discardUnusedBackup(path: string): void {
  try {
    rmSync(path, { force: true });
  } catch {
    // Si ni siquiera se puede borrar, mejor una copia de más que un fallo encima del
    // fallo: la base está intacta y lo que le importa al usuario es el error de verdad,
    // no por qué no se pudo limpiar un archivo que no le hace daño.
  }
}

/**
 * Toma y suelta el bloqueo de escritura antes de tocar el disco. Sirve para fallar aquí
 * —con la base intacta y sin haber escrito nada— cuando otra instancia o un visor SQLite
 * tienen la cola abierta, en vez de descubrirlo después de haber dejado una copia entera
 * y huérfana en la carpeta del usuario.
 *
 * No se puede sostener el bloqueo durante la copia porque `VACUUM INTO` se niega a correr
 * dentro de una transacción. Queda por tanto una rendija entre este sondeo y el
 * `BEGIN IMMEDIATE` de la primera migración; el bucle la cubre descartando la copia si
 * pierde el bloqueo antes de aplicar nada.
 */
function acquireWriteLockOrThrow(database: DatabaseSync, fromVersion: number): void {
  try {
    database.exec("BEGIN IMMEDIATE");
    database.exec("COMMIT");
  } catch (error) {
    rollbackQuietly(database);
    throw new JobStoreLockError(fromVersion, null, error);
  }
}

function rollbackQuietly(database: DatabaseSync): void {
  try {
    database.exec("ROLLBACK");
  } catch {
    // SQLite ya abortó la transacción por su cuenta en algunos errores y entonces
    // ROLLBACK protesta. El estado que nos importa —la base sin los cambios a medias—
    // es el mismo en los dos casos.
  }
}

/**
 * Deja por escrito el número de una base adoptada como legado. Va en su propia
 * transacción porque es una escritura como cualquier otra: si otra instancia tiene la
 * base tomada, el fallo debe salir con la taxonomía del módulo y no como el
 * «database is locked» crudo de SQLite.
 *
 * Que la escritura falle *después* de conseguir el bloqueo se traga a propósito: el
 * número deducido no cambia ni un dato, la base sigue siendo una versión 1 legible, y en
 * el siguiente arranque se vuelve a deducir igual. Tumbar el arranque por no poder
 * guardar un atajo sería peor que no guardarlo.
 */
function writeAdoptedVersion(database: DatabaseSync, version: number): void {
  try {
    database.exec("BEGIN IMMEDIATE");
  } catch (error) {
    throw new JobStoreLockError(version, null, error);
  }
  try {
    writeSchemaVersion(database, version);
    database.exec("COMMIT");
  } catch {
    rollbackQuietly(database);
  }
}

/**
 * Lleva la base a `JOB_STORE_SCHEMA_VERSION` aplicando sólo lo que falte, en orden y
 * cada migración en su propia transacción.
 *
 * El orden importa y es: comprobar el bloqueo de escritura, guardar la copia si hay algo
 * que perder, y sólo entonces migrar. Cualquier salida por error deja al usuario en un
 * estado que sabe nombrar: o la base intacta y sin copias sueltas, o la base intacta con
 * una copia cuya ruta viene en el error.
 */
export function migrateJobStore(
  database: DatabaseSync,
  options: MigrateJobStoreOptions = {}
): JobStoreMigrationReport {
  const migrations = normalizeMigrations(options.migrations ?? JOB_STORE_MIGRATIONS);
  const targetVersion = migrations[migrations.length - 1]!.version;
  const storedVersion = readSchemaVersion(database);

  // Una base anterior al versionado marca 0 pero ya tiene el esquema 1. Tratarla como
  // recién creada la volvería a construir y, con `CREATE TABLE` a secas, ni siquiera
  // fallaría de forma visible: dejaría la cola del usuario en un estado que él no pidió.
  const adoptedLegacySchema = storedVersion === 0 && hasLegacySchema(database);
  const fromVersion = adoptedLegacySchema ? LEGACY_SCHEMA_VERSION : storedVersion;

  if (fromVersion > targetVersion) throw new JobStoreVersionError(fromVersion, targetVersion);

  const pending = migrations.filter((migration) => migration.version > fromVersion);

  if (pending.length === 0) {
    // Sin migraciones pendientes no hay nada que perder, así que tampoco hay copia.
    // Sólo queda dejar por escrito la versión adoptada para no volver a deducirla, y eso
    // ya es una escritura: por eso pasa por la transacción con su propio error.
    if (adoptedLegacySchema) writeAdoptedVersion(database, fromVersion);
    return { fromVersion, toVersion: fromVersion, applied: [], backupPath: null, adoptedLegacySchema };
  }

  // Primero el bloqueo, después la copia. Si otra instancia tiene la base tomada, este
  // sondeo revienta antes de que exista ningún archivo nuevo; al revés —copiar primero—
  // cada arranque fallido dejaba una copia entera que nadie reutiliza y que no dice si la
  // cola migró o no.
  acquireWriteLockOrThrow(database, fromVersion);

  const databaseFile = mainDatabaseFile(database);
  // Una base nueva y vacía (versión 0 sin esquema) no tiene nada que respaldar, y una
  // base en memoria no sobrevive al proceso. Copiar en esos casos sólo dejaría basura.
  const backupPath = fromVersion >= 1 && databaseFile !== null
    ? backupPathFor(databaseFile, fromVersion, (options.now ?? (() => new Date()))())
    : null;
  if (backupPath !== null) {
    try {
      backupDatabase(database, backupPath);
    } catch (error) {
      // Disco lleno, carpeta de sólo lectura, antivirus... El motivo da igual: sin copia
      // no se toca el esquema, y el usuario necesita saber por qué en vez de recibir el
      // error crudo de SQLite.
      throw new JobStoreBackupError(backupPath, fromVersion, error);
    }
  }

  // Escribir el número de una base adoptada sólo toca la cabecera, no los datos: si a
  // partir de aquí no se aplica ninguna migración, la base sigue siendo la misma versión
  // 1 legible que era y la copia se puede descartar sin dejar al usuario sin red.
  if (adoptedLegacySchema) {
    try {
      writeAdoptedVersion(database, fromVersion);
    } catch (error) {
      if (backupPath !== null) discardUnusedBackup(backupPath);
      throw error;
    }
  }

  const applied: number[] = [];
  for (const migration of pending) {
    try {
      database.exec("BEGIN IMMEDIATE");
    } catch (error) {
      // El bloqueo se perdió entre el sondeo y ahora. Si todavía no se aplicó ninguna
      // migración, la base está como estaba y la copia no respalda nada: se descarta para
      // no dejarla huérfana. Si ya se aplicó alguna, la copia es el camino de vuelta y no
      // se toca por nada del mundo.
      const nadaAplicado = applied.length === 0;
      if (nadaAplicado && backupPath !== null) discardUnusedBackup(backupPath);
      throw new JobStoreLockError(fromVersion, nadaAplicado ? null : backupPath, error);
    }
    try {
      migration.apply(database);
      writeSchemaVersion(database, migration.version);
      database.exec("COMMIT");
    } catch (error) {
      rollbackQuietly(database);
      throw new JobStoreMigrationError(migration.version, migration.description, backupPath, error);
    }
    applied.push(migration.version);
  }

  return { fromVersion, toVersion: targetVersion, applied, backupPath, adoptedLegacySchema };
}
