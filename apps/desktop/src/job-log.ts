import {
  appendFileSync,
  closeSync,
  mkdirSync,
  openSync,
  readFileSync,
  readSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync
} from "node:fs";
import { join, resolve } from "node:path";
import { redactDiagnosticData, redactDiagnosticString } from "./diagnostics.js";

/**
 * Registro estructurado por trabajo (P1-12).
 *
 * Por qué existe: cuando a alguien le falla un trabajo de una hora, el informe de diagnóstico
 * retrata el estado del equipo *ahora*, no lo que pasó durante el trabajo. Sin historia, cada
 * fallo reportado empieza por «prueba otra vez y cuéntame», que es pedirle al usuario que vuelva a
 * gastar una hora de GPU para reproducir algo que ya ocurrió.
 *
 * Tres decisiones gobiernan todo lo demás en este archivo:
 *
 * 1. **Se redacta al escribir, no al leer.** El log contiene rutas con el nombre del usuario y
 *    mensajes crudos de FFmpeg y de Azure. Si la redacción viviera en el visor o en la
 *    exportación, el archivo del disco sería una filtración esperando a que alguien lo abra con el
 *    Bloc de notas o lo adjunte a un correo. La invariante 8 se cumple en el disco.
 * 2. **Es observación y nunca puede tumbar el trabajo.** Cualquier fallo de escritura se traga y
 *    se cuenta; tras unos cuantos el registro se apaga solo. Un trabajo de noventa minutos no se
 *    puede perder porque el disco de logs esté lleno.
 * 3. **Una línea JSON completa por evento, escrita de forma síncrona.** Si el proceso muere a
 *    mitad, lo anterior ya está en el sistema de archivos y sigue siendo legible; como mucho queda
 *    una última línea a medias, y el lector la descarta sin perder el resto.
 */

/** Versión del formato de línea. Viaja en el evento de apertura, no en una cabecera aparte. */
export const JOB_LOG_FORMAT_VERSION = 1;

/**
 * Tope por segmento. Al alcanzarlo se **rota**, no se trunca.
 *
 * Por qué rotar y no dejar de escribir: lo que se necesita de un log es siempre el final —el fallo
 * está ahí—, así que un tope que descarta lo nuevo tira exactamente la parte útil. Al rotar, el
 * final está garantizado y lo que se pierde es la historia más antigua, que en un trabajo largo es
 * la parte rutinaria.
 *
 * Por qué medio mega: una línea típica ocupa unos 200 bytes, así que un segmento entran unas 2.500
 * entradas. Un trabajo de 90 minutos escribe unos cientos, de modo que el tope sólo actúa ante una
 * tormenta de reintentos, que es justo el caso en el que hay que impedir que el registro se coma
 * el disco.
 */
export const JOB_LOG_SEGMENT_MAX_BYTES = 512 * 1024;

/**
 * Cuántos segmentos sobreviven: el actual y el anterior. El techo por trabajo es por tanto el
 * doble del tope de segmento. Con uno solo, rotar dejaría el archivo casi vacío justo después de
 * rotar y el usuario perdería el contexto inmediato del fallo.
 */
export const JOB_LOG_SEGMENTS = 2;

/**
 * Tope de una línea suelta. Un `stderr` de FFmpeg o una traza de Azure pueden ser enormes, y una
 * línea más larga que el segmento entero haría que rotar no liberara nada: el bucle de rotación
 * nunca avanzaría. Se recorta con marca visible para que nadie crea que ése era el texto completo.
 */
export const JOB_LOG_MAX_LINE_BYTES = 8 * 1024;

/**
 * Cuántos trabajos conservan registro. Es un anillo: al abrir el registro de un trabajo nuevo se
 * borran los más antiguos que sobren.
 *
 * Sin tope, la carpeta crece para siempre; con un tope pequeño, el usuario abre el visor a
 * reportar un fallo de ayer y ya no está. Cincuenta trabajos son varias semanas de uso real y, con
 * el techo de arriba, como mucho 50 MiB en el peor caso imaginable.
 */
export const JOB_LOG_MAX_JOBS = 50;

/** Cuántos fallos seguidos de escritura hacen falta para que el registro se apague solo. */
const JOB_LOG_FAILURE_BUDGET = 5;

/**
 * Identificadores admitidos. Los genera `randomUUID`, pero el visor y la exportación reciben el
 * identificador desde el renderer, así que se valida antes de componer ninguna ruta: sin esto,
 * `..\\..\\` convertiría el lector del log en un lector de archivos arbitrarios.
 */
const JOB_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/u;

export function isJobLogId(value: unknown): value is string {
  return typeof value === "string" && JOB_ID_PATTERN.test(value);
}

/** Una entrada tal como se escribe y tal como se lee. */
export interface JobLogEntry {
  /** Correlativo dentro del registro. Un salto delata líneas perdidas o descartadas. */
  seq: number;
  /** Marca de tiempo ISO en UTC. */
  ts: string;
  /** Etapa del trabajo cuando ocurrió el evento. */
  stage: string;
  /** Qué pasó, con vocabulario estable. Ver `JobLogEventName`. */
  event: string;
  /** Texto para leer. Ya redactado. */
  detail?: string;
  /** Datos estructurados. Ya redactados. */
  data?: Record<string, unknown>;
}

/**
 * Vocabulario de eventos. No es exhaustivo por contrato —`record` acepta cualquier cadena— pero
 * estos son los que la aplicación emite y los que el visor sabe explicar.
 *
 * Que la lista se quede corta no rompe nada —el visor pinta el nombre crudo— y por eso mismo es
 * fácil que mienta: los tres peldaños de la política de memoria se emitían sin estar aquí. La regla
 * es que un `event:` nuevo en `local-job.ts`, `azure-job.ts` o `main.ts` se añade a esta unión en el
 * mismo cambio, y hay una prueba que compara la unión con lo que esos archivos escriben de verdad.
 */
export type JobLogEventName =
  | "log_opened"
  | "log_rotated"
  | "job_started"
  | "job_finished"
  | "job_failed"
  | "job_canceled"
  | "stage_changed"
  | "blocks_planned"
  | "block_started"
  | "block_restored"
  | "block_completed"
  | "block_failed"
  | "checkpoint_written"
  // El glosario del usuario, uno por termino aplicado (P1-04). Va al registro porque la invariante 6
  // prohibe reescrituras automaticas: un glosario es lo contrario --una lista suya, determinista--
  // pero solo si se puede ver que hizo. Un reemplazo que no deja rastro es indistinguible de un
  // modelo opinando por su cuenta.
  | "glossary_applied"
  | "glossary_protected"
  | "memory_retry"
  // Los dos peldaños que no son reintentos: bajar los bits cambia el texto que se entrega, y
  // arrancar con menos memoria de la que pide la precisión explica por qué el trabajo tardó el
  // doble. Meterlos en `memory_retry` obligaría a leer el `code` para saber cuál de los tres pasó.
  | "precision_reduced"
  | "memory_below_requirement"
  // Tirar trabajo ya confirmado porque se hizo con menos bits de los que se piden ahora no es un
  // reintento por memoria, y registrarlo como tal escondía la única señal de que se repitió una
  // transcripción que ya estaba hecha.
  | "precision_checkpoint_discarded"
  | "memory_policy_failed";

/**
 * Del código que emite el motor al nombre con el que se registra.
 *
 * Es un mapa y no una cadena de ternarios porque el ternario nombraba dos códigos y mandaba todo lo
 * demás a `memory_retry`: un código nuevo se disfrazaba del más parecido en vez de notarse. Con el
 * mapa, lo que no esté aquí cae al respaldo de forma visible y con un solo sitio que corregir.
 */
export const JOB_LOG_EVENT_BY_CODE: Record<string, JobLogEventName> = {
  precision_reduced: "precision_reduced",
  local_memory_below_requirement: "memory_below_requirement",
  precision_checkpoint_discarded: "precision_checkpoint_discarded"
};

export interface JobLogEventInput {
  stage: string;
  event: JobLogEventName | string;
  detail?: string | undefined;
  data?: Record<string, unknown> | undefined;
}

/**
 * Lo mínimo que necesitan las rutas de trabajo. Existe para que `local-job.ts` y `azure-job.ts`
 * dependan de una interfaz y no del escritor: en pruebas se les pasa un recolector en memoria, y
 * en producción da igual que el registro esté apagado.
 */
export interface JobLogSink {
  record(event: JobLogEventInput): void;
}

/** Sumidero que no escribe nada. Evita que cada llamada tenga que preguntarse si hay registro. */
export const NULL_JOB_LOG: JobLogSink = { record: () => undefined };

export interface JobLogSummary {
  jobId: string;
  /** Instante del primer evento del registro, en ISO. */
  startedAt: string;
  /** Instante del último evento legible. */
  updatedAt: string;
  /** Nombre del medio, sin ruta. Redactado como todo lo demás. */
  sourceName: string;
  /** `local`, `azure` o vacío si el registro murió antes de saberlo. */
  provider: string;
  /** Último desenlace conocido: `running`, `completed`, `failed` o `canceled`. */
  outcome: "running" | "completed" | "failed" | "canceled";
  entryCount: number;
  sizeBytes: number;
}

export interface JobLogDocument extends JobLogSummary {
  entries: JobLogEntry[];
  /**
   * Líneas que el lector no pudo interpretar: una última línea a medias por un cierre abrupto, o
   * basura de un disco con problemas. Se cuentan en vez de callarlas porque un log que dice
   * «faltan 3 líneas» es honesto y uno que las esconde no.
   */
  unreadableLines: number;
  /** `true` cuando hubo rotación y por tanto la historia más antigua ya no está. */
  rotated: boolean;
}

function segmentPath(root: string, jobId: string, index: number): string {
  // El segmento 0 es el que se está escribiendo; los demás son historia.
  return join(root, jobId, index === 0 ? "job.jsonl" : `job.${index}.jsonl`);
}

function jobDirectory(root: string, jobId: string): string {
  return join(root, jobId);
}

/**
 * Convierte cualquier valor en algo publicable.
 *
 * `redactDiagnosticData` es la misma función que usa el informe de diagnóstico, y se reutiliza a
 * propósito: dos juegos de reglas de redacción garantizan que uno se quede atrás, y el que se
 * quede atrás será el que filtre.
 */
function redactData(value: Record<string, unknown> | undefined): Record<string, unknown> | undefined {
  if (!value) return undefined;
  const redacted = redactDiagnosticData(value);
  return redacted && typeof redacted === "object" && !Array.isArray(redacted)
    ? redacted as Record<string, unknown>
    : undefined;
}

function redactText(value: string | undefined, maximum = 4_000): string | undefined {
  if (typeof value !== "string" || value.length === 0) return undefined;
  return redactDiagnosticString(value).slice(0, maximum);
}

/**
 * Deja una entrada publicable. Es el único sitio por el que pasa todo lo que sale de este módulo:
 * lo que se escribe, lo que ve el visor y lo que se exporta.
 *
 * **Se redacta sobre el valor, nunca sobre el JSON ya serializado.** Dentro de una cadena JSON las
 * barras invertidas van dobladas, así que `C:\Users\...` se guarda como `C:\\Users\\...` y el
 * patrón de rutas de `diagnostics.ts` —que busca una sola barra— no lo reconoce. Redactar el texto
 * serializado parecía una red de seguridad barata y en realidad dejaba pasar justo el caso que la
 * invariante 8 nombra primero: la ruta con el nombre del usuario.
 */
function redactEntry(entry: JobLogEntry): JobLogEntry {
  const detail = redactText(entry.detail);
  const data = redactData(entry.data);
  return {
    seq: entry.seq,
    ts: entry.ts,
    stage: redactText(entry.stage, 120) ?? "",
    event: redactText(entry.event, 120) ?? "unknown",
    ...(detail === undefined ? {} : { detail }),
    ...(data === undefined ? {} : { data })
  };
}

/**
 * Serializa una entrada como una única línea.
 *
 * `JSON.stringify` escapa los saltos de línea dentro de las cadenas, así que una entrada nunca
 * puede partirse en dos líneas por su contenido: el formato de líneas independientes se sostiene
 * solo. Lo que sí puede pasar es que la entrada sea gigantesca, y para eso está el recorte.
 */
function serializeJobLogEntry(entry: JobLogEntry): string {
  let line: string;
  try {
    line = JSON.stringify(entry);
  } catch {
    // Referencias circulares o `BigInt`. Se prefiere una entrada pobre a perder el evento.
    line = JSON.stringify({ seq: entry.seq, ts: entry.ts, stage: entry.stage, event: entry.event });
  }
  if (Buffer.byteLength(line, "utf8") <= JOB_LOG_MAX_LINE_BYTES) return line;
  return JSON.stringify({
    seq: entry.seq,
    ts: entry.ts,
    stage: entry.stage,
    event: entry.event,
    detail: `${(entry.detail ?? "").slice(0, 500)} […entrada recortada por tamaño]`
  });
}

/**
 * Lee un texto JSONL descartando lo ilegible.
 *
 * Esto es lo que hace que un registro cortado a mitad siga sirviendo: cada línea se interpreta por
 * separado, y la que no se pueda interpretar —típicamente la última, escrita a medias cuando el
 * proceso murió— se cuenta y se salta. Un formato de documento único (un JSON grande, un XML) se
 * habría vuelto ilegible entero por ese mismo corte.
 */
export function parseJobLogLines(text: string): { entries: JobLogEntry[]; unreadableLines: number } {
  const entries: JobLogEntry[] = [];
  let unreadableLines = 0;
  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    if (trimmed.length === 0) continue;
    try {
      const parsed = JSON.parse(trimmed) as Partial<JobLogEntry>;
      if (
        typeof parsed !== "object"
        || parsed === null
        || typeof parsed.seq !== "number"
        || typeof parsed.ts !== "string"
        || typeof parsed.event !== "string"
      ) {
        unreadableLines += 1;
        continue;
      }
      entries.push({
        seq: parsed.seq,
        ts: parsed.ts,
        stage: typeof parsed.stage === "string" ? parsed.stage : "",
        event: parsed.event,
        ...(typeof parsed.detail === "string" ? { detail: parsed.detail } : {}),
        ...(parsed.data && typeof parsed.data === "object" && !Array.isArray(parsed.data)
          ? { data: parsed.data as Record<string, unknown> }
          : {})
      });
    } catch {
      unreadableLines += 1;
    }
  }
  return { entries, unreadableLines };
}

export interface JobLogOptions {
  /** Reloj inyectable para que las pruebas no dependan de la hora. */
  now?: (() => Date) | undefined;
  /** Tope por segmento; sólo las pruebas lo bajan para poder provocar una rotación. */
  segmentMaxBytes?: number | undefined;
  /** Cuántos trabajos conserva el anillo. */
  maxJobs?: number | undefined;
}

/**
 * Escritor de un registro por trabajo.
 *
 * Escribe síncrono a propósito. Un registro que existe para sobrevivir a una muerte del proceso no
 * puede tener eventos esperando en una cola en memoria cuando llega esa muerte, y el volumen —unos
 * cientos de líneas de 200 bytes repartidas en noventa minutos— no justifica la complejidad de una
 * cola asíncrona con su propio orden y su propio vaciado.
 */
export class JobLog implements JobLogSink {
  readonly jobId: string;
  readonly #root: string;
  readonly #now: () => Date;
  readonly #segmentMaxBytes: number;
  #sequence = 0;
  #segmentBytes = 0;
  #failures = 0;
  #disabled = false;
  #rotated = false;

  constructor(root: string, jobId: string, options: JobLogOptions = {}) {
    if (!isJobLogId(jobId)) throw new TypeError("El identificador del registro no es válido.");
    this.jobId = jobId;
    this.#root = resolve(root);
    this.#now = options.now ?? (() => new Date());
    this.#segmentMaxBytes = options.segmentMaxBytes ?? JOB_LOG_SEGMENT_MAX_BYTES;
    try {
      mkdirSync(jobDirectory(this.#root, jobId), { recursive: true });
      pruneJobLogs(this.#root, options.maxJobs ?? JOB_LOG_MAX_JOBS, jobId);
      // Un segmento que ya existía cuenta desde su tamaño real. Si se contara desde cero, reabrir
      // un registro dejaría el archivo al doble del tope antes de la primera rotación.
      this.#segmentBytes = statSync(segmentPath(this.#root, jobId, 0)).size;
    } catch {
      // Sin carpeta no hay registro, pero sí trabajo; y sin segmento previo, el tamaño es cero.
      // `record` descubrirá lo primero y se apagará solo.
    }
    this.record({
      stage: "opening",
      event: "log_opened",
      data: { formatVersion: JOB_LOG_FORMAT_VERSION, jobId }
    });
  }

  /** `true` cuando el registro dejó de escribir por errores de disco. Sólo informativo. */
  get disabled(): boolean {
    return this.#disabled;
  }

  record(event: JobLogEventInput): void {
    if (this.#disabled) return;
    let entry: JobLogEntry;
    try {
      entry = redactEntry({
        // El correlativo no se asigna aquí sino al escribir: si esta entrada llena el segmento, la
        // marca `log_rotated` se lleva el número de antes y ésta el de después. Asignándolo aquí,
        // la marca quedaba grabada con un número mayor que la entrada que la provocó y el archivo
        // salía desordenado justo en la costura entre segmentos, que es donde más importa que se
        // pueda seguir el hilo. Ver `#append`.
        seq: 0,
        ts: this.#now().toISOString(),
        stage: event.stage,
        event: event.event,
        ...(event.detail === undefined ? {} : { detail: event.detail }),
        ...(event.data === undefined ? {} : { data: event.data })
      });
    } catch {
      // Ni siquiera se pudo preparar la entrada. Se pierde el evento, nunca el trabajo.
      this.#note();
      return;
    }
    this.#append(entry);
  }

  /**
   * Serializa la entrada con el correlativo que le tocaría ahora mismo. `null` cuando ni eso se
   * pudo: se pierde el evento, nunca el trabajo.
   */
  #lineFor(entry: JobLogEntry): string | null {
    try {
      return serializeJobLogEntry({ ...entry, seq: this.#sequence + 1 });
    } catch {
      this.#note();
      return null;
    }
  }

  #append(entry: JobLogEntry): void {
    let line = this.#lineFor(entry);
    if (line === null) return;
    const bytes = Buffer.byteLength(`${line}\n`, "utf8");
    // Se rota *antes* de escribir, nunca después: así el segmento vivo jamás pasa del tope y el
    // techo de disco por trabajo es exactamente `segmentos × tope`.
    if (this.#segmentBytes > 0 && this.#segmentBytes + bytes > this.#segmentMaxBytes) {
      this.#rotate();
      // Rotar pudo apagar el registro. Escribir igualmente metería una línea más en un segmento
      // que ya está lleno, que es justo el techo que el tope existe para sostener.
      if (this.#disabled) return;
      // La marca de rotación consumió el correlativo, así que esta entrada se vuelve a serializar
      // con el siguiente. Serializar dos veces sólo ocurre al rotar y cuesta menos que dejar el
      // archivo con los números cruzados.
      line = this.#lineFor(entry);
      if (line === null) return;
    }
    this.#sequence += 1;
    const payload = `${line}\n`;
    try {
      appendFileSync(segmentPath(this.#root, this.jobId, 0), payload, "utf8");
      this.#segmentBytes += Buffer.byteLength(payload, "utf8");
      this.#failures = 0;
    } catch {
      this.#note();
    }
  }

  /**
   * El segmento vivo pasa a ser historia y empieza uno nuevo.
   *
   * El primer evento del segmento nuevo dice que hubo rotación y cuántas entradas se habían
   * escrito hasta ahí, para que quien lea el registro no confunda «empieza en la entrada 3.400»
   * con «se perdieron las primeras 3.399 por un fallo».
   */
  #rotate(): void {
    try {
      // Esto asume exactamente dos segmentos: el viejo se borra y el vivo ocupa su sitio. Con tres
      // o más habría que hacer correr un puesto a cada uno —y tolerar que los de en medio todavía
      // no existan—, así que subir `JOB_LOG_SEGMENTS` obliga a tocar este método.
      const live = segmentPath(this.#root, this.jobId, 0);
      const previous = segmentPath(this.#root, this.jobId, JOB_LOG_SEGMENTS - 1);
      rmSync(previous, { force: true });
      renameSync(live, previous);
      this.#segmentBytes = 0;
      this.#rotated = true;
    } catch {
      // Si no se puede rotar, seguir escribiendo en el segmento vivo rompería el techo de disco.
      this.#note();
      this.#disabled = true;
      return;
    }
    const entriesBefore = this.#sequence;
    this.#sequence += 1;
    const marker = serializeJobLogEntry({
      seq: this.#sequence,
      ts: this.#now().toISOString(),
      stage: "logging",
      event: "log_rotated",
      detail: "El registro alcanzó su tope y siguió en un segmento nuevo; la historia más antigua ya no está.",
      data: { entriesBefore, keptSegments: JOB_LOG_SEGMENTS, segmentMaxBytes: this.#segmentMaxBytes }
    });
    try {
      const payload = `${marker}\n`;
      appendFileSync(segmentPath(this.#root, this.jobId, 0), payload, "utf8");
      this.#segmentBytes += Buffer.byteLength(payload, "utf8");
    } catch {
      this.#note();
    }
  }

  #note(): void {
    this.#failures += 1;
    // Reintentar para siempre contra un disco lleno gasta tiempo del trabajo sin conseguir nada.
    if (this.#failures >= JOB_LOG_FAILURE_BUDGET) this.#disabled = true;
  }

  /** Sólo para pruebas y para el visor en caliente: si este registro ya rotó. */
  get rotated(): boolean {
    return this.#rotated;
  }
}

/**
 * Texto completo del registro: primero la historia, después lo vivo.
 *
 * Devuelve cadena vacía cuando no hay nada. Nunca lanza por un segmento ilegible: leer medio
 * registro es infinitamente mejor que no leer ninguno, que es justo el momento en el que se acude
 * a él.
 */
export function readJobLogText(root: string, jobId: string): string {
  if (!isJobLogId(jobId)) throw new TypeError("El identificador del registro no es válido.");
  const parts: string[] = [];
  for (let index = JOB_LOG_SEGMENTS - 1; index >= 0; index -= 1) {
    try {
      parts.push(readFileSync(segmentPath(resolve(root), jobId, index), "utf8"));
    } catch {
      // Un segmento que no está —lo normal antes de la primera rotación— no es un error.
    }
  }
  return parts.join("");
}

function jobLogSizeBytes(root: string, jobId: string): number {
  let total = 0;
  for (let index = 0; index < JOB_LOG_SEGMENTS; index += 1) {
    try {
      total += statSync(segmentPath(resolve(root), jobId, index)).size;
    } catch {
      // Segmento ausente.
    }
  }
  return total;
}

function summarize(jobId: string, entries: JobLogEntry[], sizeBytes: number): JobLogSummary {
  const first = entries[0];
  const last = entries[entries.length - 1];
  const started = entries.find((entry) => entry.event === "job_started");
  const terminal = [...entries].reverse().find(
    (entry) => entry.event === "job_finished" || entry.event === "job_failed" || entry.event === "job_canceled"
  );
  const sourceName = typeof started?.data?.sourceName === "string" ? started.data.sourceName : "";
  const provider = typeof started?.data?.provider === "string" ? started.data.provider : "";
  return {
    jobId,
    startedAt: first?.ts ?? "",
    updatedAt: last?.ts ?? "",
    sourceName,
    provider,
    outcome: terminal?.event === "job_finished"
      ? "completed"
      : terminal?.event === "job_failed"
        ? "failed"
        : terminal?.event === "job_canceled"
          ? "canceled"
          : "running",
    entryCount: entries.length,
    sizeBytes
  };
}

/**
 * Registro completo de un trabajo, listo para el visor.
 *
 * Vuelve a redactar cada entrada aunque el archivo ya se escribiera redactado. No es desconfianza
 * del escritor: es que éste y `formatJobLogForExport` son las dos puertas por las que el registro
 * sale hacia el renderer y hacia un correo, y quien mira una puerta no debería tener que auditar
 * todas las rutas de escritura para saber qué la cruza. Un archivo escrito por una versión
 * anterior, o a mano, se redacta igual.
 */
export function readJobLog(root: string, jobId: string): JobLogDocument {
  const text = readJobLogText(root, jobId);
  const parsed = parseJobLogLines(text);
  const entries = parsed.entries.map((entry) => redactEntry(entry));
  return {
    ...summarize(jobId, entries, jobLogSizeBytes(root, jobId)),
    entries,
    unreadableLines: parsed.unreadableLines,
    rotated: entries.some((entry) => entry.event === "log_rotated")
  };
}

/**
 * Registros disponibles, del más reciente al más antiguo.
 *
 * Se ordena por el primer evento del propio registro y no por la fecha del archivo: la del archivo
 * la puede mover cualquier copia de seguridad o sincronización, y entonces el usuario abriría el
 * visor y no encontraría el trabajo de esta mañana donde lo espera.
 *
 * Lee cada registro entero para resumirlo. Es trabajo de más —bastarían la primera y la última
 * línea— y se acepta porque con el anillo y el tope de arriba el peor caso son unas decenas de MiB
 * leídos una vez, cuando alguien abre el visor a propósito, y no en cada arranque.
 */
export function listJobLogs(root: string, limit = JOB_LOG_MAX_JOBS): JobLogSummary[] {
  const base = resolve(root);
  let names: string[];
  try {
    names = readdirSync(base);
  } catch {
    return [];
  }
  const summaries: JobLogSummary[] = [];
  for (const name of names) {
    if (!isJobLogId(name)) continue;
    const { entries } = parseJobLogLines(readJobLogText(base, name));
    if (entries.length === 0) continue;
    summaries.push(summarize(name, entries, jobLogSizeBytes(base, name)));
  }
  return summaries
    .sort((left, right) => right.startedAt.localeCompare(left.startedAt))
    .slice(0, Math.max(0, limit));
}

/**
 * Instante del primer evento de un registro, leyendo sólo el principio del archivo.
 *
 * Existe por el coste: `pruneJobLogs` corre al abrir **cada trabajo** y lo único que necesita es
 * ordenar por antigüedad, así que leer y analizar los cincuenta registros enteros —hasta 1 MiB
 * cada uno— sería medio segundo de proceso principal bloqueado justo cuando el usuario acaba de
 * darle a empezar. Con la primera línea del segmento más antiguo basta, y una línea nunca pasa de
 * `JOB_LOG_MAX_LINE_BYTES`, así que un búfer de ese tamaño la contiene entera y el corte cae
 * siempre después del salto de línea.
 *
 * Devuelve cadena vacía cuando no hay nada legible, que es exactamente lo que se poda primero.
 */
function firstEntryTimestamp(base: string, jobId: string): string {
  for (let index = JOB_LOG_SEGMENTS - 1; index >= 0; index -= 1) {
    let handle: number;
    try {
      handle = openSync(segmentPath(base, jobId, index), "r");
    } catch {
      continue; // Segmento ausente: lo normal antes de la primera rotación.
    }
    try {
      const buffer = Buffer.alloc(JOB_LOG_MAX_LINE_BYTES + 1);
      const read = readSync(handle, buffer, 0, buffer.length, 0);
      const [line] = buffer.toString("utf8", 0, read).split("\n");
      const [entry] = parseJobLogLines(line ?? "").entries;
      if (entry) return entry.ts;
    } catch {
      // Un segmento ilegible cuenta como registro sin fecha en vez de tumbar la poda.
    } finally {
      closeSync(handle);
    }
  }
  return "";
}

/**
 * Deja como mucho `maximum` registros, conservando siempre `keep`.
 *
 * Se poda al abrir un registro nuevo y no en un mantenimiento aparte porque ése es el único
 * momento en el que la carpeta crece, y porque un borrado que ocurre sólo cuando se está creando
 * algo es fácil de razonar: nunca desaparece un registro mientras nadie trabaja.
 */
export function pruneJobLogs(root: string, maximum = JOB_LOG_MAX_JOBS, keep = ""): void {
  const base = resolve(root);
  let names: string[];
  try {
    names = readdirSync(base);
  } catch {
    return;
  }
  const candidates = names
    .filter((name) => isJobLogId(name) && name !== keep)
    .map((name) => ({ name, startedAt: firstEntryTimestamp(base, name) }))
    .sort((left, right) => right.startedAt.localeCompare(left.startedAt));
  // El registro que se está abriendo ocupa su plaza aunque todavía no tenga ni una entrada escrita.
  const allowed = Math.max(0, keep ? maximum - 1 : maximum);
  for (const stale of candidates.slice(allowed)) {
    try {
      rmSync(jobDirectory(base, stale.name), { recursive: true, force: true });
    } catch {
      // Un registro que no se puede borrar no justifica romper la apertura del siguiente trabajo.
    }
  }
}

/**
 * Texto plano del registro tal como se manda por correo.
 *
 * Redacta entrada por entrada antes de serializar, igual que `readJobLog`: esto es lo único que
 * sale de la máquina del usuario y no puede depender de que se le haya pasado un documento que ya
 * venía limpio.
 *
 * `appVersion` es obligatoria a propósito. El archivo viaja solo —se adjunta a un correo y se lee
 * en otra máquina, sin la pantalla delante—, y un registro que no dice con qué compilación se
 * produjo obliga a preguntarlo, que es justo lo que la auditoría del 23 de agosto de 2026 encontró
 * roto. Con un parámetro opcional el siguiente sitio que exporte volvería a olvidarla en silencio;
 * siendo obligatorio, olvidarla no compila.
 */
export function formatJobLogForExport(document: JobLogDocument, appVersion: string): string {
  const header = [
    "# Registro de trabajo de Sincro Studio",
    `# Versión: ${appVersion || "desconocida"}`,
    `# Trabajo: ${document.jobId}`,
    `# Inicio: ${document.startedAt || "desconocido"}`,
    `# Última actividad: ${document.updatedAt || "desconocida"}`,
    `# Desenlace: ${document.outcome}`,
    `# Entradas: ${document.entryCount}`,
    document.rotated ? "# El registro rotó: la historia más antigua no está." : null,
    document.unreadableLines > 0 ? `# Líneas ilegibles descartadas: ${document.unreadableLines}` : null,
    "# Redactado: sin claves, sin tokens, sin credenciales de enlaces y sin nombres de usuario en rutas.",
    ""
  ].filter((line) => line !== null).join("\n");
  const body = document.entries
    .map((entry) => serializeJobLogEntry(redactEntry(entry)))
    .join("\n");
  return `${redactDiagnosticString(header)}\n${body}\n`;
}
