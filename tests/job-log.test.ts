import assert from "node:assert/strict";
import { appendFileSync, existsSync, mkdirSync, readFileSync, statSync, truncateSync, writeFileSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  JOB_LOG_MAX_LINE_BYTES,
  JobLog,
  formatJobLogForExport,
  isJobLogId,
  listJobLogs,
  parseJobLogLines,
  pruneJobLogs,
  readJobLog,
  readJobLogText
} from "../apps/desktop/src/job-log.js";

// Archivos reales en todas las pruebas: lo que este módulo promete es sobre el disco —que lo
// escrito sobreviva a una muerte del proceso, que el tope se respete, que el secreto no esté
// dentro—, y un doble en memoria sólo demostraría que el doble hace lo que le pedimos.

const RUTA_DEL_USUARIO = "C:\\Users\\rocio.andrade\\Videos\\programa final.mp4";
// Un perfil con espacio y una ruta de macOS: las dos salían intactas del patrón anterior, que
// cortaba en el primer espacio y sólo reconocía la forma `C:\Users\`. Van aquí además de en
// `diagnostics.test.ts` porque esto se escribe en el disco, que es donde vive la invariante 8.
const RUTA_CON_ESPACIO = "C:\\Users\\Juan Cisneros\\Videos\\entrevista.mov";
const RUTA_POSIX = "/Users/tamara/Movies/clip.mov";
const SAS = "https://cuenta.blob.core.windows.net/audio/clip.wav?sig=FIRMA-SECRETA-9f3&se=2026";
/** Lo que no puede aparecer ni en el archivo del disco ni en lo exportado. */
const SECRETOS = [
  "rocio.andrade",
  "Cisneros",
  "tamara",
  "clave-de-azure-real",
  "FIRMA-SECRETA-9f3",
  "eyJhbGciOi.PAYLOAD.FIRMA",
  "otro-secreto"
];

async function carpeta(nombre: string): Promise<string> {
  return mkdtemp(join(tmpdir(), `sincro-joblog-${nombre}-`));
}

function segmento(root: string, jobId: string, indice = 0): string {
  return join(root, jobId, indice === 0 ? "job.jsonl" : `job.${indice}.jsonl`);
}

test("ni el archivo ni la exportación conservan un secreto o el nombre del usuario", async () => {
  const root = await carpeta("redaccion");
  try {
    const log = new JobLog(root, "trabajo-uno");
    log.record({
      stage: "starting",
      event: "job_started",
      detail: `No se pudo abrir ${RUTA_DEL_USUARIO}`,
      data: {
        sourcePath: RUTA_DEL_USUARIO,
        sourcePathConEspacio: RUTA_CON_ESPACIO,
        sourcePathMac: RUTA_POSIX,
        speechKey: "clave-de-azure-real",
        endpoint: SAS,
        ffmpeg: `ffmpeg: cannot open ${RUTA_DEL_USUARIO}: Permission denied`,
        azure: "Authorization: Bearer eyJhbGciOi.PAYLOAD.FIRMA apiKey=otro-secreto"
      }
    });

    // 1. El archivo del disco. Es lo que alguien puede abrir con el Bloc de notas o adjuntar sin
    //    pasar por la aplicación, así que la redacción tiene que haber ocurrido al escribir.
    const enDisco = readFileSync(segmento(root, "trabajo-uno"), "utf8");
    for (const secreto of SECRETOS) {
      assert.equal(enDisco.includes(secreto), false, `el archivo conserva «${secreto}»: ${enDisco}`);
    }
    assert.match(enDisco, /USUARIO/u);
    assert.match(enDisco, /REDACTADO/u);
    // El resto de la ruta sí sigue ahí: una ruta sin nombre de usuario todavía dice dónde estaba
    // el medio, y redactarla entera convertiría el registro en un archivo que no explica nada.
    assert.match(enDisco, /Videos/u);

    // 2. La exportación. Es lo que acaba en un correo, y si divergiera del archivo tendríamos dos
    //    versiones del mismo registro con dos niveles de redacción distintos.
    const exportado = formatJobLogForExport(readJobLog(root, "trabajo-uno"), "0.0.1");
    for (const secreto of SECRETOS) {
      assert.equal(exportado.includes(secreto), false, `la exportación conserva «${secreto}»`);
    }
    assert.match(exportado, /Registro de trabajo de Sincro Studio/u);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("el visor y la exportación redactan aunque la línea llegara sin redactar al archivo", async () => {
  // Segunda capa a propósito, y no simbólica: la primera versión redactaba el JSON ya serializado,
  // donde `C:\Users\...` está escrito `C:\\Users\\...` y el patrón de rutas —que busca una sola
  // barra— no lo reconocía. Se redacta el valor, nunca el texto serializado.
  const root = await carpeta("redaccion-doble");
  try {
    mkdirSync(join(root, "trabajo-crudo"), { recursive: true });
    writeFileSync(
      segmento(root, "trabajo-crudo"),
      `${JSON.stringify({
        seq: 1,
        ts: "2026-08-10T10:00:00.000Z",
        stage: "failed",
        event: "job_failed",
        detail: `ffmpeg no pudo leer ${RUTA_DEL_USUARIO}`,
        data: { endpoint: SAS, sourcePath: RUTA_DEL_USUARIO, sourcePathConEspacio: RUTA_CON_ESPACIO }
      })}\n`,
      "utf8"
    );
    // Puerta 1: lo que ve el visor.
    const documento = readJobLog(root, "trabajo-crudo");
    const visto = JSON.stringify(documento.entries);
    assert.equal(visto.includes("rocio.andrade"), false, visto);
    assert.equal(visto.includes("Cisneros"), false, visto);
    assert.equal(visto.includes("FIRMA-SECRETA-9f3"), false, visto);
    // Puerta 2: lo que acaba en un correo.
    const exportado = formatJobLogForExport(documento, "0.0.1");
    assert.equal(exportado.includes("rocio.andrade"), false, exportado);
    assert.equal(exportado.includes("Cisneros"), false, exportado);
    assert.equal(exportado.includes("FIRMA-SECRETA-9f3"), false, exportado);
    assert.match(exportado, /USUARIO/u);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("un registro cortado a mitad de línea sigue siendo legible", async () => {
  const root = await carpeta("corte");
  try {
    const log = new JobLog(root, "trabajo-cortado");
    for (let indice = 0; indice < 6; indice += 1) {
      log.record({ stage: "transcribing", event: "block_completed", data: { blockIndex: indice } });
    }
    const ruta = segmento(root, "trabajo-cortado");
    const completo = readFileSync(ruta, "utf8");
    const ultimaLinea = completo.trimEnd().split("\n").at(-1)!;
    // Muerte del proceso a mitad de escritura: la última línea queda sin cerrar y sin salto.
    truncateSync(ruta, statSync(ruta).size - Math.round(ultimaLinea.length / 2) - 1);

    const documento = readJobLog(root, "trabajo-cortado");
    // Siete entradas completas —la apertura más seis bloques— menos la que quedó a medias.
    assert.equal(documento.entries.length, 6, JSON.stringify(documento.entries));
    assert.equal(documento.unreadableLines, 1);
    assert.equal(documento.entries[0]!.event, "log_opened");
    assert.equal(documento.entries.at(-1)!.data!.blockIndex, 4);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("una línea corrupta en medio no se lleva por delante el resto del registro", () => {
  const { entries, unreadableLines } = parseJobLogLines([
    JSON.stringify({ seq: 1, ts: "2026-08-10T10:00:00.000Z", stage: "vad", event: "job_started" }),
    "{esto no es JSON",
    JSON.stringify({ seq: 3, ts: "2026-08-10T10:05:00.000Z", stage: "failed", event: "job_failed" })
  ].join("\n"));
  assert.equal(entries.length, 2);
  assert.equal(unreadableLines, 1);
  assert.equal(entries.at(-1)!.event, "job_failed");
});

test("alcanzar el tope conserva el final, que es donde está el fallo", async () => {
  const root = await carpeta("tope");
  try {
    const topeSegmento = 2_000;
    const log = new JobLog(root, "trabajo-largo", { segmentMaxBytes: topeSegmento });
    // Muchas más entradas de las que caben: sin rotación esto ocuparía unos 12 KiB.
    for (let indice = 0; indice < 100; indice += 1) {
      log.record({ stage: "transcribing", event: "block_completed", data: { blockIndex: indice } });
    }
    log.record({ stage: "failed", event: "job_failed", detail: "El acelerador se quedó sin memoria." });

    const documento = readJobLog(root, "trabajo-largo");
    // Lo que se vino a buscar: el final está.
    assert.equal(documento.entries.at(-1)!.event, "job_failed");
    assert.equal(documento.entries.at(-1)!.detail, "El acelerador se quedó sin memoria.");
    // Y el registro dice que perdió historia en vez de fingir que está entero.
    assert.equal(documento.rotated, true);
    assert.ok(
      documento.entries.some((entry) => entry.event === "log_rotated"),
      "la rotación tiene que dejar constancia"
    );
    // El techo de disco se respeta: dos segmentos, no cien entradas sueltas.
    assert.ok(
      documento.sizeBytes <= 2 * topeSegmento + JOB_LOG_MAX_LINE_BYTES,
      `el registro creció sin tope: ${documento.sizeBytes} bytes`
    );
    assert.ok(documento.entries.length < 100, `no se descartó nada: ${documento.entries.length}`);

    // Y aquí la otra mitad, que faltaba: todo lo de arriba es cota superior, y un `#rotate` que
    // borrase el segmento vivo en vez de moverlo a historia las cumple todas —el registro sería
    // más pequeño y tendría menos entradas— dejando al usuario con dos líneas el día que le falle
    // un trabajo de una hora. Rotar es *conservar* el segmento anterior, así que eso es lo que
    // hay que comprobar.
    const historia = segmento(root, "trabajo-largo", 1);
    assert.ok(existsSync(historia), "rotar tiene que dejar el segmento anterior en disco, no borrarlo");
    const bytesHistoria = statSync(historia).size;
    // El segmento se rota lleno: como mucho le falta una línea para llegar al tope. Un segmento
    // anterior medio vacío significaría que se rotó por otra razón.
    assert.ok(
      bytesHistoria > topeSegmento / 2 && bytesHistoria <= topeSegmento,
      `el segmento rotado no es el que estaba lleno: ${bytesHistoria} bytes`
    );
    // Cota inferior de contenido: sobrevive más de un segmento entero, es decir, historia *y*
    // vivo. Con sólo el vivo esto son unos cientos de bytes.
    assert.ok(
      documento.sizeBytes > topeSegmento,
      `la rotación no conservó la historia: ${documento.sizeBytes} bytes, menos de un segmento`
    );
    // Y en entradas, que es como lo mira quien abre el visor: en 2.000 bytes caben unas dieciséis
    // de estas líneas, así que pedir diez deja margen de sobra si la línea cambia de tamaño y
    // sigue siendo imposible de cumplir si la rotación tira la historia.
    assert.ok(
      documento.entries.length >= 10,
      `la rotación se llevó por delante la historia inmediata: ${documento.entries.length} entradas`
    );
    // La costura entre los dos segmentos no pierde ni desordena nada: los correlativos que se leen
    // —historia primero, vivo después— son consecutivos, incluida la marca de rotación, que va
    // antes de la entrada que la provocó y no después.
    const correlativos = documento.entries.map((entrada) => entrada.seq);
    for (let indice = 1; indice < correlativos.length; indice += 1) {
      assert.equal(
        correlativos[indice],
        correlativos[indice - 1]! + 1,
        `hueco o desorden en la costura de los segmentos: ${correlativos.join(",")}`
      );
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("una entrada desmesurada se recorta en vez de reventar el tope del segmento", async () => {
  const root = await carpeta("linea-larga");
  try {
    const log = new JobLog(root, "trabajo-verboso", { segmentMaxBytes: 20_000 });
    // La redacción ya recorta cada cadena suelta, así que un solo campo enorme no basta para
    // desbordar: hace falta un objeto con muchos campos grandes, que es exactamente la forma de
    // las métricas de un fallo con reintentos. Sin tope de línea, una sola entrada podría dejar el
    // segmento muy por encima de su techo, y con ella el registro entero del trabajo.
    const metricas = Object.fromEntries(
      Array.from({ length: 20 }, (_, indice) => [`intento_${indice}`, "y".repeat(5_000)])
    );
    log.record({
      stage: "transcribing",
      event: "block_failed",
      detail: "x".repeat(50_000),
      data: metricas
    });
    log.record({ stage: "failed", event: "job_failed", detail: "final" });
    const documento = readJobLog(root, "trabajo-verboso");
    assert.equal(documento.entries.at(-1)!.detail, "final");
    assert.ok(
      documento.entries.some((entrada) => (entrada.detail ?? "").includes("recortada por tamaño")),
      "la entrada desmesurada tiene que decir que se recortó, no fingir que era así de corta"
    );
    for (const entrada of documento.entries) {
      assert.ok(
        Buffer.byteLength(JSON.stringify(entrada), "utf8") <= JOB_LOG_MAX_LINE_BYTES,
        "ninguna línea puede superar el tope de línea"
      );
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("un disco que no deja escribir apaga el registro pero no lanza", async () => {
  const root = await carpeta("disco-roto");
  try {
    // Un archivo donde debería ir la carpeta del registro: cualquier `mkdir` o `append` fallará.
    writeFileSync(join(root, "raiz"), "no soy una carpeta", "utf8");
    const log = new JobLog(join(root, "raiz"), "trabajo-sin-disco");
    for (let indice = 0; indice < 10; indice += 1) {
      // Ni una sola de estas llamadas puede propagar un error: el registro es observación y un
      // trabajo de noventa minutos no se pierde porque no haya sitio donde anotarlo.
      log.record({ stage: "transcribing", event: "block_completed", data: { blockIndex: indice } });
    }
    assert.equal(log.disabled, true, "tras varios fallos seguidos el registro deja de intentarlo");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("el identificador se valida antes de componer ninguna ruta", async () => {
  const root = await carpeta("traversal");
  try {
    assert.equal(isJobLogId("9f1c0b6e-1a2b-4c3d-8e9f-000000000001"), true);
    for (const malo of ["..", "../otro", "..\\..\\Windows", "con/barra", "con\\barra", "", "a".repeat(80)]) {
      assert.equal(isJobLogId(malo), false, `«${malo}» no debería admitirse`);
      assert.throws(() => new JobLog(root, malo), /no es válido/u);
      assert.throws(() => readJobLog(root, malo), /no es válido/u);
      assert.throws(() => readJobLogText(root, malo), /no es válido/u);
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("el anillo conserva los registros recientes y descarta los antiguos", async () => {
  const root = await carpeta("anillo");
  try {
    for (let indice = 0; indice < 5; indice += 1) {
      const log = new JobLog(root, `trabajo-${indice}`, {
        maxJobs: 3,
        now: () => new Date(Date.UTC(2026, 7, 10, 10, indice))
      });
      log.record({ stage: "complete", event: "job_finished" });
    }
    const disponibles = listJobLogs(root).map((resumen) => resumen.jobId);
    assert.deepEqual(disponibles, ["trabajo-4", "trabajo-3", "trabajo-2"]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("la poda y el visor coinciden en la antigüedad, también con un registro que ya rotó", async () => {
  const root = await carpeta("anillo-rotado");
  try {
    // Podar corre al abrir cada trabajo, así que lee sólo la cabecera del segmento más antiguo:
    // leer los cincuenta registros enteros —hasta 1 MiB cada uno— sería medio segundo de proceso
    // principal bloqueado justo cuando el usuario acaba de darle a empezar. Pero esa cabecera
    // tiene que dar la misma antigüedad que el visor, que sí lee el registro entero; si
    // divergieran, el visor podría enseñar como más reciente justo lo que la poda acaba de borrar.
    let minuto = 0;
    const rotado = new JobLog(root, "trabajo-rotado", {
      maxJobs: 10,
      segmentMaxBytes: 700,
      now: () => new Date(Date.UTC(2026, 7, 10, 9, minuto++))
    });
    for (let indice = 0; indice < 30; indice += 1) {
      rotado.record({ stage: "transcribing", event: "block_completed", data: { blockIndex: indice } });
    }
    // Un registro que rotó ya no conserva su primera línea: la más antigua que le queda es la
    // marca de rotación del segmento de historia, que es anterior a la del segmento vivo.
    const masAntigua = readJobLog(root, "trabajo-rotado").entries[0]!.ts;
    const primeraDelVivo = parseJobLogLines(
      readFileSync(segmento(root, "trabajo-rotado"), "utf8")
    ).entries[0]!.ts;
    assert.notEqual(masAntigua, primeraDelVivo, "sin dos instantes distintos la prueba no distingue nada");

    // El trabajo nuevo cae justo entre esas dos marcas: es más reciente que la historia del otro y
    // más antiguo que su segmento vivo, así que mirar el segmento equivocado invierte el orden.
    const entreMedias = new Date((Date.parse(masAntigua) + Date.parse(primeraDelVivo)) / 2);
    const nuevo = new JobLog(root, "trabajo-nuevo", { maxJobs: 10, now: () => entreMedias });
    nuevo.record({ stage: "complete", event: "job_finished" });

    assert.deepEqual(
      listJobLogs(root).map((resumen) => resumen.jobId),
      ["trabajo-nuevo", "trabajo-rotado"],
      "el visor ordena por la primera línea que sobrevive"
    );
    pruneJobLogs(root, 1);
    assert.deepEqual(
      listJobLogs(root).map((resumen) => resumen.jobId),
      ["trabajo-nuevo"],
      "la poda borró el que el visor enseñaba como más reciente"
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("el resumen nombra el medio, el motor y el desenlace de cada trabajo", async () => {
  const root = await carpeta("resumen");
  try {
    const terminado = new JobLog(root, "trabajo-ok", { now: () => new Date("2026-08-10T09:00:00.000Z") });
    terminado.record({
      stage: "starting",
      event: "job_started",
      data: { provider: "local", sourceName: "programa final.mp4" }
    });
    terminado.record({ stage: "complete", event: "job_finished" });

    const roto = new JobLog(root, "trabajo-fallido", { now: () => new Date("2026-08-10T11:00:00.000Z") });
    roto.record({
      stage: "starting",
      event: "job_started",
      data: { provider: "azure", sourceName: "entrevista.mov" }
    });
    roto.record({ stage: "failed", event: "job_failed", detail: "sin memoria" });

    const enCurso = new JobLog(root, "trabajo-vivo", { now: () => new Date("2026-08-10T12:00:00.000Z") });
    enCurso.record({ stage: "starting", event: "job_started", data: { provider: "local", sourceName: "vivo.mp4" } });

    const resumenes = listJobLogs(root);
    assert.deepEqual(resumenes.map((item) => item.jobId), ["trabajo-vivo", "trabajo-fallido", "trabajo-ok"]);
    assert.equal(resumenes[1]!.outcome, "failed");
    assert.equal(resumenes[1]!.provider, "azure");
    assert.equal(resumenes[1]!.sourceName, "entrevista.mov");
    assert.equal(resumenes[2]!.outcome, "completed");
    assert.equal(resumenes[0]!.outcome, "running");
    assert.ok(resumenes[0]!.sizeBytes > 0);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

/**
 * Estas dos pruebas leen el código, y es a propósito.
 *
 * El punto que pueden romper no se ejercita de otra forma: correr un trabajo de verdad pide GPU
 * con el worker de Python o una cuenta de Azure pagada, y `main.ts` no se puede importar sin
 * Electron. Lo que fijan es la conexión —que los eventos se emitan desde donde ocurren los hechos—,
 * que es justo lo que un refactor puede dejar suelto dejando la suite entera en verde y al usuario
 * con un registro vacío el día que le falle un trabajo de una hora. Mismo criterio que la prueba
 * equivalente de D-030 en `desktop-flow.test.ts`.
 */
function codigoSinComentarios(fuente: string): string {
  return fuente
    .replace(/\/\*[\s\S]*?\*\//gu, " ")
    .replace(/\/\/[^\n]*/gu, " ");
}

test("las dos rutas de trabajo registran bloques, checkpoints y fallos", async () => {
  for (const archivo of ["local-job.ts", "azure-job.ts"]) {
    const codigo = codigoSinComentarios(
      await readFile(new URL(`../apps/desktop/src/${archivo}`, import.meta.url), "utf8")
    );
    for (const evento of [
      "block_started",
      "block_restored",
      "block_completed",
      "checkpoint_written",
      "block_failed"
    ]) {
      assert.match(codigo, new RegExp(evento, "u"), `${archivo} dejó de registrar «${evento}»`);
    }
  }
  // Sólo la ruta local tiene política de memoria, y su código y sus métricas son lo único que
  // distingue «se agotó la escalera de fragmentos» de «se quedó sin RAM el equipo».
  const local = codigoSinComentarios(
    await readFile(new URL("../apps/desktop/src/local-job.ts", import.meta.url), "utf8")
  );
  assert.match(local, /memory_retry/u, "los reintentos de la política de memoria no se registran");
  assert.match(local, /memory_policy_failed/u, "el fallo de la política de memoria no se registra");
  assert.match(local, /workerMetrics/u, "las métricas de la política no llegan al registro");
});

/**
 * Todos los nombres de evento que un archivo escribe, incluidos los que elige una condición.
 *
 * `event:` no siempre lleva una cadena pegada: dos sitios deciden el nombre con un ternario —según
 * el código que devuelve el worker, o según si el usuario canceló—. Por eso se recorta el trozo que
 * va de `event:` hasta la siguiente propiedad del objeto y se sacan de ahí las cadenas que son el
 * valor: la que abre el trozo y las que van detrás de un `?` o de un `:`. Las que aparecen tras un
 * `===` son códigos del worker que se están comparando, no nombres de evento.
 */
function nombresDeEvento(codigo: string): string[] {
  const nombres: string[] = [];
  for (const bloque of codigo.matchAll(/\bevent:\s*([\s\S]*?)(?=\n\s*(?:detail|data|stage)\s*:|\n\s*\}\)?)/gu)) {
    for (const literal of (bloque[1] ?? "").matchAll(/(?:^\s*|[?:]\s*)"([a-z_]+)"/gu)) nombres.push(literal[1]!);
  }
  return nombres;
}

test("el vocabulario declarado incluye todo lo que la aplicación escribe de verdad", async () => {
  // `JobLogEventName` no es exhaustivo por contrato y por eso mismo es fácil que mienta: su comentario
  // afirma que están todos y los tres peldaños de la política de memoria se emitían sin estar. Como
  // `JobLogEventInput.event` acepta cualquier cadena, el compilador nunca se iba a quejar.
  const declaracion = codigoSinComentarios(
    await readFile(new URL("../apps/desktop/src/job-log.ts", import.meta.url), "utf8")
  );
  const union = declaracion.slice(declaracion.indexOf("export type JobLogEventName"));
  const declarados = new Set(
    (union.slice(0, union.indexOf(";")).match(/"[a-z_]+"/gu) ?? []).map((item) => item.replaceAll("\"", ""))
  );
  assert.ok(declarados.size >= 10, "no se pudo leer la unión de nombres");
  for (const archivo of ["local-job.ts", "azure-job.ts", "main.ts"]) {
    const emitidos = nombresDeEvento(codigoSinComentarios(
      await readFile(new URL(`../apps/desktop/src/${archivo}`, import.meta.url), "utf8")
    ));
    assert.ok(emitidos.length > 0, `${archivo}: no se pudo leer ningún evento`);
    for (const evento of emitidos) {
      assert.ok(declarados.has(evento), `${archivo} escribe «${evento}» y JobLogEventName no lo declara`);
    }
  }
  // Los que escribe el propio registro y los tres peldaños de la política de memoria, que son los
  // que este vocabulario existe para que el visor sepa explicar.
  for (const evento of [
    "log_opened",
    "log_rotated",
    "memory_retry",
    "precision_reduced",
    "memory_below_requirement"
  ]) {
    assert.ok(declarados.has(evento), `falta «${evento}» en JobLogEventName`);
  }
});

test("el proceso principal abre un registro por trabajo y anota principio, etapas y final", async () => {
  const codigo = codigoSinComentarios(
    await readFile(new URL("../apps/desktop/src/main.ts", import.meta.url), "utf8")
  );
  assert.match(codigo, /new JobLog\s*\(/u, "ningún trabajo abre registro");
  for (const evento of ["job_started", "job_finished", "job_failed", "job_canceled", "stage_changed"]) {
    assert.match(codigo, new RegExp(evento, "u"), `el proceso principal dejó de registrar «${evento}»`);
  }
  // Y el registro se le pasa a las dos rutas de trabajo: sin eso queda un registro con el principio
  // y el final pero sin nada de lo que pasó en medio, que es donde está la causa.
  assert.ok(
    (codigo.match(/controller\.signal,\s*log/gu) ?? []).length >= 2,
    "alguna ruta de trabajo dejó de recibir el registro"
  );
  // El identificador del registro llega del renderer; sin validarlo, el visor lee cualquier archivo.
  assert.ok(
    (codigo.match(/isJobLogId\s*\(/gu) ?? []).length >= 2,
    "los canales del visor y de la exportación tienen que validar el identificador"
  );
});

test("el visor y su exportación existen en la interfaz y no traducen el vocabulario del archivo", async () => {
  const codigo = codigoSinComentarios(
    await readFile(new URL("../apps/ui/src/App.tsx", import.meta.url), "utf8")
  );
  for (const canal of ["listJobLogs", "readJobLog", "exportJobLog"]) {
    assert.match(codigo, new RegExp(`sincro\\.${canal}\\s*\\(`, "u"), `la interfaz no usa «${canal}»`);
  }
  // El nombre del evento se enseña tal cual. Traducirlo daría nueve vocabularios distintos para un
  // archivo que sólo tiene uno, y quien buscara «checkpoint_written» en el registro exportado no
  // encontraría lo que vio en pantalla.
  assert.match(codigo, /<code>\{entry\.event\}<\/code>/u, "el visor dejó de enseñar el evento del archivo");

  const traducciones = codigoSinComentarios(
    await readFile(new URL("../apps/ui/src/job-log-i18n.ts", import.meta.url), "utf8")
  );
  for (const evento of ["job_started", "job_failed", "checkpoint_written", "memory_retry"]) {
    assert.equal(
      traducciones.includes(evento),
      false,
      `«${evento}» no puede tener traducción: es vocabulario del archivo`
    );
  }
});

test("una carpeta ajena dentro del directorio de registros no confunde al listado", async () => {
  const root = await carpeta("intrusos");
  try {
    const log = new JobLog(root, "trabajo-real");
    log.record({ stage: "complete", event: "job_finished" });
    mkdirSync(join(root, "sin.entradas"), { recursive: true });
    appendFileSync(join(root, "suelto.txt"), "ruido", "utf8");
    assert.deepEqual(listJobLogs(root).map((item) => item.jobId), ["trabajo-real"]);
    // Y podar tampoco se lleva por delante lo que no reconoce.
    pruneJobLogs(root, 1);
    assert.equal(readFileSync(join(root, "suelto.txt"), "utf8"), "ruido");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
