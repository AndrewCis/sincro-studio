import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  LocalAsrProvider,
  LocalWorkerError,
  localWorkerExitMessage,
  parseNvidiaGpuMemory
} from "../packages/providers/src/local.js";

test("interpreta la memoria disponible reportada por NVIDIA", () => {
  assert.deepEqual(
    parseNvidiaGpuMemory("NVIDIA GeForce RTX 3070, 8192, 4290, 3728\r\n"),
    {
      name: "NVIDIA GeForce RTX 3070",
      totalMiB: 8192,
      usedMiB: 4290,
      freeMiB: 3728
    }
  );
  assert.equal(parseNvidiaGpuMemory("salida no compatible"), null);
});

test("traduce el acceso inválido nativo a una acción comprensible, con lo que dijo el motor", () => {
  const message = localWorkerExitMessage(3221225477);
  assert.match(message, /0xC0000005/u);
  assert.match(message, /DaVinci Resolve/u);
  assert.match(message, /permanece en la cola/u);

  /**
   * **Y lo último que imprimió el motor, que es lo único que permite diagnosticarlo.**
   *
   * Esta rama calculaba el detalle y lo tiraba. El usuario tuvo tres caídas seguidas con la
   * precisión ya en nf4 —VRAM de sobra— y no había ni una pista de la causa: un fallo nativo no se
   * diagnostica por su código, sino por lo que el proceso dijo antes de morirse.
   */
  const conCausa = localWorkerExitMessage(3221225477, [
    "cargando el modelo",
    "CUDA error: an illegal memory access was encountered"
  ].join("\n"));
  assert.match(conCausa, /CUDA error: an illegal memory access/u, "la causa viaja en el mensaje");
  assert.match(conCausa, /Lo último que dijo el motor/u, "y se dice qué es ese texto");

  // Se conserva el FINAL, que es donde está la causa, no el principio.
  const largo = `${"ruido ".repeat(400)}CUDA error al final`;
  const recortado = localWorkerExitMessage(3221225477, largo);
  assert.match(recortado, /CUDA error al final/u, "el final sobrevive al recorte");
  assert.ok(recortado.length < largo.length, "y el mensaje no arrastra toda la salida");
});

test("consume el protocolo JSONL del worker y conserva métricas", async () => {
  const directory = await mkdtemp(join(tmpdir(), "sincro-local-test-"));
  const worker = join(directory, "fake-worker.mjs");
  await writeFile(worker, `
    process.stdin.setEncoding("utf8");
    let input = "";
    process.stdin.on("data", chunk => input += chunk);
    process.stdin.on("end", () => {
      const request = JSON.parse(input.trim());
      process.stdout.write(JSON.stringify({type:"progress",stage:"vad",fraction:1}) + "\\n");
      process.stdout.write(JSON.stringify({type:"result",result:{
        provider:"local",language:request.locale,text:"hola",words:[{text:"hola",startMs:0,endMs:500}],segments:[],speechIntervals:[{startMs:0,endMs:600}],
        metrics:{elapsedMs:1,peakVramMiB:1234,estimatedCostUsd:0,stages:[{stage:"fake",elapsedMs:1,peakVramMiB:1234}]},metadata:{fake:true}
      }}) + "\\n");
    });
  `, "utf8");
  try {
    const events: string[] = [];
    // Sin hardware declarado: el preflight de memoria mira la tarjeta de verdad y en un equipo con
    // la GPU medio ocupada añadiría un aviso de progreso que no tiene nada que ver con lo que esta
    // prueba comprueba, que es el protocolo JSONL.
    const provider = new LocalAsrProvider({
      pythonPath: process.execPath,
      workerPath: worker,
      computeCapabilities: null
    });
    const result = await provider.transcribe({
      audioPath: join(directory, "unused.wav"),
      durationMs: 1_000,
      locale: "es-EC",
      artifactDirectory: directory,
      onProgress: (event) => events.push(event.stage)
    });
    assert.equal(result.text, "hola");
    assert.equal(result.metrics.estimatedCostUsd, 0);
    assert.ok((result.metrics.peakVramMiB ?? 0) >= 1234);
    assert.deepEqual(events, ["vad"]);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

/**
 * Worker falso que responde con lo que se le indique, contando cuántas veces lo lanzaron.
 *
 * La política de memoria vive dentro del worker —un solo proceso pesado a la vez, invariante 9— y
 * estas pruebas comprueban justo eso desde fuera: el proveedor no puede añadir reintentos propios,
 * porque dos capas reintentando multiplican el tiempo perdido en vez de acotarlo.
 */
async function fakeWorker(directory: string, name: string, body: string): Promise<string> {
  const worker = join(directory, name);
  const counter = join(directory, `${name}.arranques`);
  await writeFile(worker, `
    import { appendFileSync, writeFileSync } from "node:fs";
    appendFileSync(${JSON.stringify(counter)}, "x");
    process.stdin.setEncoding("utf8");
    let input = "";
    process.stdin.on("data", chunk => input += chunk);
    process.stdin.on("end", () => {
      const request = JSON.parse(input.trim());
      ${body}
    });
  `, "utf8");
  return counter;
}

async function launches(counter: string): Promise<number> {
  try {
    return (await readFile(counter, "utf8")).length;
  } catch {
    return 0;
  }
}

test("agotada la escalera de fragmentos, el fallo llega con su código, sus métricas y sin relanzar el worker", async () => {
  const directory = await mkdtemp(join(tmpdir(), "sincro-local-oom-"));
  try {
    // Los tamaños son los de los fragmentos reales, no los objetivos de la escalera: es lo que
    // emite el worker desde P1-02 y lo único que le sirve al usuario para decidir.
    const counter = await fakeWorker(directory, "worker-sin-vram.mjs", `
      process.stdout.write(JSON.stringify({type:"progress",stage:"transcription",fraction:null,
        detail:"Sin memoria en el acelerador con fragmentos de 120 s; se reintenta con 60 s."}) + "\\n");
      process.stdout.write(JSON.stringify({type:"error",
        error:"El acelerador se quedo sin memoria con todos los tamanos de fragmento probados (120 s, 60 s y 30 s).",
        code:"gpu_memory_exhausted",
        metrics:{chunkTargetsTriedSeconds:[90,45,22],chunkLongestSecondsTried:[120,60,30],oomAttempts:3}}) + "\\n");
      process.exit(1);
    `);
    const detalles: string[] = [];
    const provider = new LocalAsrProvider({
      pythonPath: process.execPath,
      workerPath: join(directory, "worker-sin-vram.mjs"),
      computeCapabilities: null
    });
    await assert.rejects(
      provider.transcribe({
        audioPath: join(directory, "audio.wav"),
        durationMs: 1_000,
        locale: "es-EC",
        artifactDirectory: directory,
        onProgress: (event) => { if (event.detail) detalles.push(event.detail); }
      }),
      (error: unknown) => {
        assert.ok(error instanceof LocalWorkerError);
        // El mensaje tiene que decir qué tamaños se probaron: es lo que permite al usuario decidir
        // si cerrar aplicaciones y reanudar sirve de algo.
        assert.match(error.message, /120 s, 60 s y 30 s/u);
        assert.equal(error.code, "gpu_memory_exhausted");
        assert.deepEqual(error.workerMetrics?.chunkLongestSecondsTried, [120, 60, 30]);
        return true;
      }
    );
    // Un único arranque: la reducción es asunto del worker, el proveedor no reintenta encima.
    assert.equal(await launches(counter), 1);
    // Y la reducción se le contó al usuario mientras ocurría, no sólo al final.
    assert.ok(detalles.some((detail) => /se reintenta con 60 s/u.test(detail)), detalles.join(" | "));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("un OOM de RAM del equipo se distingue del de la GPU y no habla de reducir el fragmento", async () => {
  const directory = await mkdtemp(join(tmpdir(), "sincro-local-host-"));
  try {
    const counter = await fakeWorker(directory, "worker-sin-ram.mjs", `
      process.stdout.write(JSON.stringify({type:"error",
        error:"El proceso se quedo sin memoria del sistema, no del acelerador. Reducir el tamano de fragmento no lo arregla.",
        code:"host_memory_exhausted",
        metrics:{chunkTargetsTriedSeconds:[90],oomAttempts:1}}) + "\\n");
      process.exit(1);
    `);
    const provider = new LocalAsrProvider({
      pythonPath: process.execPath,
      workerPath: join(directory, "worker-sin-ram.mjs"),
      computeCapabilities: null
    });
    await assert.rejects(
      provider.transcribe({
        audioPath: join(directory, "audio.wav"),
        durationMs: 1_000,
        locale: "es-EC",
        artifactDirectory: directory
      }),
      (error: unknown) => {
        assert.ok(error instanceof LocalWorkerError);
        // Códigos distintos porque el consejo al usuario es distinto: aquí cerrar la GPU no ayuda.
        assert.equal(error.code, "host_memory_exhausted");
        assert.deepEqual(error.workerMetrics?.chunkTargetsTriedSeconds, [90]);
        return true;
      }
    );
    assert.equal(await launches(counter), 1);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("un OOM al alinear llega con su propio código y sin haber reducido el fragmento", async () => {
  const directory = await mkdtemp(join(tmpdir(), "sincro-local-alineacion-"));
  try {
    const counter = await fakeWorker(directory, "worker-sin-vram-alineando.mjs", `
      process.stdout.write(JSON.stringify({type:"error",
        error:"El acelerador se quedo sin memoria al alinear los fragmentos de 120 s. La transcripcion de este bloque ya esta completa y guardada.",
        code:"alignment_memory_exhausted",
        metrics:{chunkLongestSecondsTried:[120],oomAttempts:1,
          attempts:[{attempt:0,stage:"alignment",memory:"gpu",chunkLongestSeconds:120,alignmentPasses:2}]}}) + "\\n");
      process.exit(1);
    `);
    const provider = new LocalAsrProvider({
      pythonPath: process.execPath,
      workerPath: join(directory, "worker-sin-vram-alineando.mjs"),
      computeCapabilities: null
    });
    await assert.rejects(
      provider.transcribe({
        audioPath: join(directory, "audio.wav"),
        durationMs: 1_000,
        locale: "es-EC",
        artifactDirectory: directory
      }),
      (error: unknown) => {
        assert.ok(error instanceof LocalWorkerError);
        // Código distinto del de la escalera agotada porque el estado es distinto: aquí la
        // transcripción está intacta y reanudar sólo repite la alineación. Un único tamaño
        // probado, prueba de que no hubo reducción que tirara el trabajo hecho.
        assert.equal(error.code, "alignment_memory_exhausted");
        assert.deepEqual(error.workerMetrics?.chunkLongestSecondsTried, [120]);
        return true;
      }
    );
    assert.equal(await launches(counter), 1);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("cuando la reducción sale adelante, el resultado conserva las métricas del fallback", async () => {
  const directory = await mkdtemp(join(tmpdir(), "sincro-local-fallback-"));
  try {
    await fakeWorker(directory, "worker-reducido.mjs", `
      process.stdout.write(JSON.stringify({type:"result",result:{
        provider:"local",language:request.locale,text:"hola",words:[],segments:[],speechIntervals:[],
        metrics:{elapsedMs:1,peakVramMiB:4972,estimatedCostUsd:0,stages:[]},
        metadata:{chunkTargetSeconds:45,chunkLongestSeconds:60,oomFallbacks:1,
          oomFallback:{chunkTargetsTriedSeconds:[90],chunkLongestSecondsTried:[120],oomAttempts:1}}
      }}) + "\\n");
    `);
    const provider = new LocalAsrProvider({
      pythonPath: process.execPath,
      workerPath: join(directory, "worker-reducido.mjs"),
      computeCapabilities: null
    });
    const result = await provider.transcribe({
      audioPath: join(directory, "audio.wav"),
      durationMs: 1_000,
      locale: "es-EC",
      artifactDirectory: directory
    });
    // Un trabajo que sobrevivió reduciendo el fragmento no es idéntico a uno que fue a la primera:
    // el informe tiene que poder decirlo, y por eso las métricas del fallback viajan en metadata.
    // El tamaño real del fragmento —60 s— viaja junto al objetivo, que es 45 s y nunca existió.
    assert.equal(result.metadata.chunkTargetSeconds, 45);
    assert.equal(result.metadata.chunkLongestSeconds, 60);
    assert.equal(result.metadata.oomFallbacks, 1);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("el código de un reintento de memoria llega intacto al que escucha el progreso", async () => {
  // Sin esto, el registro por trabajo (P1-12) tendría que reconocer un reintento buscando una frase
  // en español dentro de `detail`, que es texto para leer y no contrato: cambiar una palabra del
  // aviso dejaría el registro mudo sin que ninguna prueba se pusiera roja.
  const directory = await mkdtemp(join(tmpdir(), "sincro-local-codigo-"));
  try {
    await fakeWorker(directory, "worker-reintento.mjs", `
      process.stdout.write(JSON.stringify({type:"progress",stage:"transcription",fraction:0.2,
        detail:"Transcribiendo el fragmento 2 de 7."}) + "\\n");
      process.stdout.write(JSON.stringify({type:"progress",stage:"transcription",fraction:null,
        detail:"Sin memoria en el acelerador con fragmentos de 120 s; se reintenta con 60 s.",
        code:"gpu_memory_retry"}) + "\\n");
      process.stdout.write(JSON.stringify({type:"progress",stage:"alignment",fraction:null,
        detail:"Sin memoria al alinear; se reintenta sin volver a transcribir.",
        code:"alignment_memory_retry"}) + "\\n");
      process.stdout.write(JSON.stringify({type:"result",result:{
        provider:"local",language:request.locale,text:"hola",words:[{text:"hola",startMs:0,endMs:500}],segments:[],
        metrics:{elapsedMs:1,peakVramMiB:1,estimatedCostUsd:0,stages:[]},metadata:{}
      }}) + "\\n");
    `);
    const codigos: Array<string | undefined> = [];
    const provider = new LocalAsrProvider({
      pythonPath: process.execPath,
      workerPath: join(directory, "worker-reintento.mjs"),
      computeCapabilities: null
    });
    await provider.transcribe({
      audioPath: join(directory, "audio.wav"),
      durationMs: 1_000,
      locale: "es-EC",
      artifactDirectory: directory,
      onProgress: (event) => codigos.push(event.code)
    });
    // El progreso corriente no lleva código: el registro sólo anota lo que merece anotarse, y no
    // miles de líneas de «va por el 20 %» que enterrarían justo lo que se viene a buscar.
    assert.deepEqual(codigos, [undefined, "gpu_memory_retry", "alignment_memory_retry"]);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("los parámetros de la política sólo viajan al worker cuando el motor los fija", async () => {
  const directory = await mkdtemp(join(tmpdir(), "sincro-local-parametros-"));
  try {
    const eco = join(directory, "solicitud.json");
    await fakeWorker(directory, "worker-eco.mjs", `
      writeFileSync(${JSON.stringify(eco)}, JSON.stringify(request));
      process.stdout.write(JSON.stringify({type:"result",result:{
        provider:"local",language:request.locale,text:"",words:[],segments:[],speechIntervals:[],
        metrics:{elapsedMs:1,peakVramMiB:0,estimatedCostUsd:0,stages:[]},metadata:{}
      }}) + "\\n");
    `);
    const base = {
      pythonPath: process.execPath,
      workerPath: join(directory, "worker-eco.mjs"),
      computeCapabilities: null
    };
    const request = {
      audioPath: join(directory, "audio.wav"),
      durationMs: 1_000,
      locale: "es-EC",
      artifactDirectory: directory
    };

    await new LocalAsrProvider(base).transcribe(request);
    const porDefecto = JSON.parse(await readFile(eco, "utf8")) as Record<string, unknown>;
    // Sin valor explícito no se envía nada: los de fábrica son del worker, y duplicarlos aquí
    // crearía dos fuentes de verdad para el mismo parámetro del motor.
    assert.equal("chunk_minimum_seconds" in porDefecto, false);
    assert.equal("oom_max_retries" in porDefecto, false);

    await new LocalAsrProvider({ ...base, chunkMinimumSeconds: 30, oomMaxRetries: 1 }).transcribe(request);
    const ajustado = JSON.parse(await readFile(eco, "utf8")) as Record<string, unknown>;
    assert.equal(ajustado.chunk_minimum_seconds, 30);
    assert.equal(ajustado.oom_max_retries, 1);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("antes de rendirse por memoria se ESPERA a que el acelerador la suelte", async () => {
  /**
   * La carrera medida el 18 y el 19 de agosto de 2026: el plugin de Resolve renderiza el audio y
   * arranca el motor acto seguido, con la VRAM del render todavía retenida. El registro tiene dos
   * fallos así —1276 MiB libres, 1251— con un suelo de 2328, y en los dos el usuario reintentó a
   * mano unos segundos después y funcionó. Rendirse en ese instante es decirle que no cabe un
   * trabajo que sí cabe, y encima después de haberle aceptado la pregunta de bajar la precisión.
   *
   * Se prueba con reloj y sonda falsos: la carrera entera sin hardware y sin esperar de verdad.
   */
  const { waitForLocalEngineMemory } = await import("../packages/providers/src/index.js");
  const capacidades = (freeMiB: number) => ({
    backend: "cuda" as const,
    deviceName: "GPU de prueba",
    memory: { freeMiB, totalMiB: 8_192, unified: false },
    unifiedMemory: false,
    reason: "cuda_device" as const,
    platform: "win32" as const,
    arch: "x64" as const
  });

  // La memoria sube a la tercera mirada: se espera y se sigue.
  let reloj = 0;
  const libres = [1_251, 1_400, 4_800, 4_800];
  let mirada = 0;
  const avisos: number[] = [];
  const liberada = await waitForLocalEngineMemory({
    precision: "nf4",
    observe: async () => capacidades(libres[Math.min(mirada++, libres.length - 1)]!),
    sleep: async (ms) => { reloj += ms; },
    now: () => reloj,
    onWait: ({ waitedMs }) => avisos.push(waitedMs),
    waitMs: 30_000,
    pollMs: 2_000
  });
  assert.equal(liberada.report?.requested.outcome !== "below-evidence", true, "con memoria ya se puede empezar");
  assert.equal(liberada.attempts, 3, "dos esperas y la tercera mirada buena");
  assert.deepEqual(avisos, [0, 2_000], "cada espera se cuenta, para que el panel no parezca colgado");

  // Y si no se libera nunca, se rinde: espera el tope y ni un milisegundo más.
  reloj = 0;
  mirada = 0;
  const nuncaLibera = await waitForLocalEngineMemory({
    precision: "nf4",
    observe: async () => capacidades(1_251),
    sleep: async (ms) => { reloj += ms; },
    now: () => reloj,
    waitMs: 10_000,
    pollMs: 2_000
  });
  assert.equal(nuncaLibera.report?.requested.outcome, "below-evidence", "sigue sin caber, y se dice");
  assert.equal(nuncaLibera.waitedMs, 10_000, "se respeta el tope exacto");

  // Con memoria de sobra no se espera nada: una sola mirada.
  reloj = 0;
  const cabeYa = await waitForLocalEngineMemory({
    precision: "nf4",
    observe: async () => capacidades(6_000),
    sleep: async (ms) => { reloj += ms; },
    now: () => reloj
  });
  assert.equal(cabeYa.attempts, 1);
  assert.equal(cabeYa.waitedMs, 0, "el camino feliz no puede costar ni un segundo");
});

test("morir cargando los pesos NO se confunde con quedarse sin GPU", () => {
  /**
   * Diagnosticado el 19 de agosto de 2026 reproduciéndolo fuera de Resolve: tres caídas idénticas
   * en `torch_cpu.dll`, mismo desplazamiento, y la traza de Python en `storage.__getitem__` dentro
   * de `_materialize_copy` —leyendo el archivo de pesos mapeado en memoria—. El archivo está entero
   * y el modelo carga en float16 y en nf4 en cuanto está en caché del sistema.
   *
   * O sea que el consejo de «cierra cosas de la GPU» mandaba al usuario al sitio equivocado: lo que
   * falta es RAM del sistema. Él cerró aplicaciones y bajó la precisión durante tres pasadas por
   * culpa de ese mensaje.
   */
  const cargando = localWorkerExitMessage(3221225477, "Loading weights:   0%|          | 0/2150", 1_200);
  assert.match(cargando, /LEYENDO los pesos/u, "se dice en qué murió");
  assert.match(cargando, /No es la tarjeta gráfica/u, "y que la GPU no tiene la culpa");
  assert.match(cargando, /vuelve a darle/u, "y qué hacer: reintentar");
  assert.match(cargando, /1200 MiB de RAM libres, y eso es poco/u, "con el número, y su lectura");
  assert.doesNotMatch(cargando, /usando la GPU —por ejemplo DaVinci/u, "sin el consejo equivocado");

  // Y un fallo nativo en cualquier otro punto conserva el consejo de siempre.
  const holgada = localWorkerExitMessage(3221225477, "Loading weights: 0%", 9_995);
  assert.match(holgada, /no fue falta de memoria/u, "con RAM de sobra NO se culpa a la memoria");

  const otro = localWorkerExitMessage(3221225477, "CUDA error: out of memory", 8_000);
  assert.match(otro, /usando la GPU/u);
  assert.doesNotMatch(otro, /LEYENDO los pesos/u);
});
