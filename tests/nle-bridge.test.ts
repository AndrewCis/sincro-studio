import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { firstCueStartMs, NleBridge, offsetSrtTimestamps } from "../apps/desktop/src/nle-bridge.js";
import type { DesktopJobResult } from "../apps/desktop/src/contracts.js";
import { sincroError } from "../apps/desktop/src/errors.js";
import type { LocalEngineMemoryReport } from "../packages/providers/src/index.js";

/**
 * Un informe de memoria cualquiera para los dobles: lo que se prueba aquí es el transporte, no la
 * aritmética. La aritmética vive en `local-provider.test.ts`, que es donde tiene que estar.
 */
const INFORME_DE_MEMORIA: LocalEngineMemoryReport = {
  deviceName: "GPU de prueba",
  freeMiB: 2_669,
  verified: true,
  requested: { precision: "float16", requiredMiB: 5_900, outcome: "below-evidence", missingMiB: 3_231 },
  precisions: [],
  offered: { precision: "nf4", requiredMiB: 2_900, outcome: "below-requirement", missingMiB: 231 }
};

interface BridgeSnapshot {
  state: string;
  result: { srtPath: string; relativeSrtPath: string; firstCueMs: number; placementOffsetMs: number } | null;
  error?: string | null;
}

/** Un resultado de trabajo con lo mínimo que el puente mira. Lo demás no participa en esto. */
function resultadoMinimo(directory: string, srtPath: string): DesktopJobResult {
  return {
    jobId: "desktop-job",
    provider: "local",
    artifactDirectory: directory,
    outputDirectory: directory,
    outputFormat: "srt",
    srtPath,
    textPath: null,
    normalizedPath: join(directory, "normalized.json"),
    translatedSrtPath: null,
    translatedTextPath: null,
    embeddedVideoPath: null,
    translationTarget: null,
    translationElapsedMs: 0,
    durationSeconds: 1,
    elapsedMs: 20,
    peakVramMiB: 100,
    wordCount: 1,
    cueCount: 1,
    warningCount: 0,
    wordsOutsideSpeech: 0,
    estimatedCostUsd: 0
  };
}

/**
 * Sondea como sondea el plugin, y comprueba en cada vuelta que «complete» traiga resultado.
 *
 * Esa comprobación no es decorativa: la primera versión de este cambio leía el primer cue del SRT
 * **dentro** del literal del resultado, es decir con un `await` entre `state = "complete"` y la
 * asignación de `result`. El plugin sondea en bucle y ahí veía un trabajo terminado con `result:
 * null`, que del otro lado es un `TypeError` en mitad de la colocación. Lo cazó esta prueba.
 */
async function esperarTrabajo(
  discovery: { endpoint: string },
  headers: Record<string, string>,
  id: string
): Promise<BridgeSnapshot> {
  for (let intento = 0; intento < 40; intento += 1) {
    const response = await fetch(`${discovery.endpoint}/v1/jobs/${id}`, { headers });
    const snapshot = await response.json() as BridgeSnapshot;
    assert.ok(
      snapshot.state !== "complete" || snapshot.result !== null,
      "un trabajo en «complete» sin resultado le explota al plugin en la mano"
    );
    if (snapshot.state === "complete" || snapshot.state === "error") return snapshot;
    await new Promise((done) => setTimeout(done, 10));
  }
  throw new Error("el trabajo del puente no terminó");
}

test("desplaza timestamps SRT sin modificar texto o duración", () => {
  const source = "1\r\n00:00:01,250 --> 00:00:03,750\r\nHora citada 00:00:01,250.\r\n";
  assert.equal(
    offsetSrtTimestamps(source, 61_000),
    "1\r\n00:01:02,250 --> 00:01:04,750\r\nHora citada 00:00:01,250.\r\n"
  );
});

test("expone un puente local autenticado, alinea al cabezal y conserva el progreso", async () => {
  const directory = await mkdtemp(join(tmpdir(), "sincro-nle-bridge-"));
  const discoveryPath = join(directory, "nle-bridge.json");
  const audioPath = join(directory, "timeline.wav");
  const srtPath = join(directory, "timeline.srt");
  await Promise.all([
    writeFile(audioPath, Buffer.alloc(64, 1)),
    writeFile(srtPath, "1\r\n00:00:00,000 --> 00:00:01,000\r\nHola.\r\n", "utf8")
  ]);
  const result: DesktopJobResult = {
    jobId: "desktop-job",
    provider: "local",
    artifactDirectory: directory,
    outputDirectory: directory,
    outputFormat: "srt",
    srtPath,
    textPath: null,
    normalizedPath: join(directory, "normalized.json"),
    translatedSrtPath: null,
    translatedTextPath: null,
    embeddedVideoPath: null,
    translationTarget: null,
    translationElapsedMs: 0,
    durationSeconds: 1,
    elapsedMs: 20,
    peakVramMiB: 100,
    wordCount: 1,
    cueCount: 1,
    warningCount: 0,
    wordsOutsideSpeech: 0,
    estimatedCostUsd: 0
  };
  const bridge = new NleBridge({
    discoveryPath,
    status: () => ({ azureReady: false, busy: false }),
    // El informe de memoria es obligatorio en el contrato 3: el panel del NLE pregunta antes de
    // bajar la precisión, así que un puente sin esto no puede servir a un plugin al día.
    memoryReport: async () => INFORME_DE_MEMORIA,
    startJob: async (_request, onProgress) => {
      onProgress({ jobId: "desktop-job", stage: "transcribing", fraction: 0.5, detail: "Prueba", elapsedMs: 10 });
      return result;
    }
  });
  try {
    const discovery = await bridge.start();
    assert.match(await readFile(discoveryPath, "utf8"), /127\.0\.0\.1/);
    const unauthorized = await fetch(`${discovery.endpoint}/v1/status`);
    assert.equal(unauthorized.status, 401);
    const headers = { Authorization: `Bearer ${discovery.token}`, "Content-Type": "application/json" };
    const status = await fetch(`${discovery.endpoint}/v1/status`, { headers });
    assert.equal((await status.json() as { name: string }).name, "Sincro Studio");
    const started = await fetch(`${discovery.endpoint}/v1/jobs`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        host: "davinci-resolve",
        audioPath,
        timelineName: "Timeline 1",
        provider: "local",
        locale: "es-EC",
        placementOffsetMs: 5_000
      })
    });
    assert.equal(started.status, 202);
    const { id } = await started.json() as { id: string };
    type Snapshot = { state: string; result: { srtPath: string; relativeSrtPath: string; placementOffsetMs: number; mediaPoolClipName: string } | null };
    let snapshot: Snapshot | null = null;
    for (let attempt = 0; attempt < 20; attempt += 1) {
      const response = await fetch(`${discovery.endpoint}/v1/jobs/${id}`, { headers });
      snapshot = await response.json() as Snapshot;
      if (snapshot?.state === "complete") break;
      await new Promise((resolvePromise) => setTimeout(resolvePromise, 10));
    }
    assert.equal(snapshot?.state, "complete");
    assert.equal(snapshot?.result?.placementOffsetMs, 5_000);
    // El nombre sale de la timeline: el clip se llamaba «local» y era imposible de encontrar.
    assert.match(snapshot?.result?.srtPath ?? "", /subtitulos\.srt$/u);
    assert.match(snapshot?.result?.mediaPoolClipName ?? "", /subtitulos$/u);
    assert.match(await readFile(snapshot!.result!.srtPath, "utf8"), /00:00:05,000 --> 00:00:06,000/u);
    // El original del motor ya no está donde lo dejó: se renombró para que el clip del Media Pool
    // tenga un nombre reconocible. Lo que se comprueba es que el relativo conserva sus tiempos.
    assert.match(await readFile(snapshot!.result!.relativeSrtPath, "utf8"), /00:00:00,000 --> 00:00:01,000/u);
  } finally {
    bridge.disposeSync();
    await rm(directory, { recursive: true, force: true });
  }
});

/**
 * El puente entrega los DOS caminos, y cada uno tiene su papel.
 *
 * El absoluto es el que se entrega: fuera de Resolve es el único que sirve, porque lleva escrito
 * dónde va cada cue dentro del programa montado. El relativo es sólo para colocar: el absoluto,
 * metido en la timeline, produce un clip que va del fotograma cero al último cue —tres horas, con
 * tres horas de vacío delante— y colocado en cualquier punto que no sea el principio exacto sale
 * desplazado justo por ese punto. Ése era el fallo del 16 de agosto de 2026.
 */
test("el puente devuelve el SRT absoluto para entregar y el relativo para colocar", async () => {
  const directory = await mkdtemp(join(tmpdir(), "sincro-nle-bridge-dos-"));
  const audioPath = join(directory, "timeline.wav");
  const srtPath = join(directory, "timeline.srt");
  await Promise.all([
    writeFile(audioPath, Buffer.alloc(64, 1)),
    // El primer cue NO empieza en cero a propósito: es el hueco que hay que restar para comprobar
    // una colocación, y por eso el puente lo declara.
    writeFile(srtPath, "1\r\n00:00:00,240 --> 00:00:01,000\r\nHola.\r\n", "utf8")
  ]);
  const bridge = new NleBridge({
    discoveryPath: join(directory, "nle-bridge.json"),
    status: () => ({ azureReady: false, busy: false }),
    // El informe de memoria es obligatorio en el contrato 3: el panel del NLE pregunta antes de
    // bajar la precisión, así que un puente sin esto no puede servir a un plugin al día.
    memoryReport: async () => INFORME_DE_MEMORIA,
    startJob: async () => ({ ...resultadoMinimo(directory, srtPath) })
  });
  try {
    const discovery = await bridge.start();
    const headers = { Authorization: `Bearer ${discovery.token}`, "Content-Type": "application/json" };
    const started = await fetch(`${discovery.endpoint}/v1/jobs`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        host: "davinci-resolve",
        audioPath,
        timelineName: "Timeline 4",
        provider: "local",
        locale: "es-EC",
        placementOffsetMs: 11_922_619
      })
    });
    const { id } = await started.json() as { id: string };
    const snapshot = await esperarTrabajo(discovery, headers, id);

    // Lo que distingue al entregable no es su nombre sino su contenido: tiempos absolutos.
    assert.match(snapshot.result!.srtPath, /subtitulos\.srt$/u, "el entregable lleva el nombre de la timeline");
    assert.notEqual(snapshot.result!.relativeSrtPath, snapshot.result!.srtPath, "son dos archivos distintos");
    assert.match(snapshot.result!.relativeSrtPath, /\(sin alinear\)\.srt$/u, "y el relativo dice que lo es");
    assert.equal(snapshot.result!.firstCueMs, 240);
    assert.match(await readFile(snapshot.result!.srtPath, "utf8"), /03:18:42,859 --> 03:18:43,619/u);
    assert.match(await readFile(snapshot.result!.relativeSrtPath, "utf8"), /00:00:00,240 --> 00:00:01,000/u);

    // Y el SRT corregido: el plugin mide dónde cayó de verdad y pide el desplazamiento que falta.
    // Se parte SIEMPRE del relativo, porque encadenar sobre uno ya desplazado sumaría dos veces.
    const corregido = await fetch(`${discovery.endpoint}/v1/jobs/${id}/srt?offsetMs=61000`, { headers });
    assert.equal(corregido.status, 200);
    const { srtPath: desplazado } = await corregido.json() as { srtPath: string };
    assert.match(await readFile(desplazado, "utf8"), /00:01:01,240 --> 00:01:02,000/u);

    // Un desplazamiento de cero no escribe nada nuevo: devuelve el relativo tal cual, ya renombrado.
    const cero = await fetch(`${discovery.endpoint}/v1/jobs/${id}/srt?offsetMs=0`, { headers });
    assert.equal((await cero.json() as { srtPath: string }).srtPath, snapshot.result!.relativeSrtPath);

    // Lo que no es un desplazamiento válido se rechaza aquí y no escribiendo un archivo raro.
    for (const malo of ["-1", "abc", "999999999"]) {
      const respuesta = await fetch(`${discovery.endpoint}/v1/jobs/${id}/srt?offsetMs=${malo}`, { headers });
      assert.equal(respuesta.status, 400, malo);
    }
    const inexistente = await fetch(`${discovery.endpoint}/v1/jobs/00000000-0000-4000-8000-000000000000/srt?offsetMs=10`, { headers });
    assert.equal(inexistente.status, 404);
    const sinToken = await fetch(`${discovery.endpoint}/v1/jobs/${id}/srt?offsetMs=10`);
    assert.equal(sinToken.status, 401, "el SRT del trabajo no se sirve sin token");
  } finally {
    bridge.disposeSync();
    await rm(directory, { recursive: true, force: true });
  }
});

test("sin desplazamiento, entregar y colocar son el mismo archivo", async () => {
  // Con el cabezal al principio no hay nada que desplazar, y fingir dos archivos distintos sería
  // inventar trabajo. El plugin lo entiende igual: coloca lo que le den en `relativeSrtPath`.
  const directory = await mkdtemp(join(tmpdir(), "sincro-nle-bridge-cero-"));
  const audioPath = join(directory, "timeline.wav");
  const srtPath = join(directory, "timeline.srt");
  await Promise.all([
    writeFile(audioPath, Buffer.alloc(64, 1)),
    writeFile(srtPath, "1\r\n00:00:00,000 --> 00:00:01,000\r\nHola.\r\n", "utf8")
  ]);
  const bridge = new NleBridge({
    discoveryPath: join(directory, "nle-bridge.json"),
    status: () => ({ azureReady: false, busy: false }),
    // El informe de memoria es obligatorio en el contrato 3: el panel del NLE pregunta antes de
    // bajar la precisión, así que un puente sin esto no puede servir a un plugin al día.
    memoryReport: async () => INFORME_DE_MEMORIA,
    startJob: async () => ({ ...resultadoMinimo(directory, srtPath) })
  });
  try {
    const discovery = await bridge.start();
    const headers = { Authorization: `Bearer ${discovery.token}`, "Content-Type": "application/json" };
    const started = await fetch(`${discovery.endpoint}/v1/jobs`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        host: "davinci-resolve",
        audioPath,
        timelineName: "Timeline 4",
        provider: "local",
        locale: "es-EC",
        placementOffsetMs: 0
      })
    });
    const { id } = await started.json() as { id: string };
    const snapshot = await esperarTrabajo(discovery, headers, id);
    // Sin desplazamiento no hay dos archivos: es el mismo, y **renombrado igual**. El nombre viene
    // de la timeline y no del proveedor, porque un clip llamado «local» en el Media Pool no se puede
    // encontrar entre el material del usuario.
    assert.match(snapshot.result!.srtPath, /subtitulos\.srt$/u);
    assert.equal(snapshot.result!.relativeSrtPath, snapshot.result!.srtPath, "el mismo archivo");
    assert.notEqual(snapshot.result!.srtPath, srtPath, "ya no se llama como lo escribió el motor");
    assert.equal(snapshot.result!.firstCueMs, 0);
  } finally {
    bridge.disposeSync();
    await rm(directory, { recursive: true, force: true });
  }
});

test("el primer cue se lee del SRT, y un SRT sin cues no tumba nada", () => {
  assert.equal(firstCueStartMs("1\r\n00:00:02,500 --> 00:00:04,000\r\nHola.\r\n"), 2_500);
  // La segunda línea de tiempos no manda: lo que importa es dónde empieza el bloque.
  assert.equal(firstCueStartMs("1\n00:01:00,000 --> 00:01:01,000\nA\n\n2\n00:02:00,000 --> 00:02:01,000\nB\n"), 60_000);
  // Cero es «no consta», y es lo correcto: perder el trabajo entero por no poder leer un timestamp
  // de apoyo sería absurdo cuando lo único que se pierde es precisión en la comprobación.
  assert.equal(firstCueStartMs("sin cues"), 0);
  assert.equal(firstCueStartMs(""), 0);
});

test("el preflight dice qué va a pasar con la memoria antes de empezar", async () => {
  /**
   * Existe para que el panel del NLE pueda **preguntar** en vez de que el motor baje la precisión por
   * su cuenta y se cuente cuando el SRT ya está entregado. Bajar de float16 a cuatro bits cambia el
   * resultado que el montajista va a firmar, y enterarse después no es información.
   */
  const directory = await mkdtemp(join(tmpdir(), "sincro-preflight-"));
  const bridge = new NleBridge({
    discoveryPath: join(directory, "nle-bridge.json"),
    status: () => ({ azureReady: false, busy: false }),
    memoryReport: async () => INFORME_DE_MEMORIA,
    startJob: async () => { throw new Error("aquí no se transcribe"); }
  });
  try {
    const discovery = await bridge.start();
    const headers = { Authorization: `Bearer ${discovery.token}` };

    const ok = await fetch(`${discovery.endpoint}/v1/preflight?precision=float16`, { headers });
    assert.equal(ok.status, 200);
    const informe = await ok.json() as typeof INFORME_DE_MEMORIA;
    assert.equal(informe.requested.precision, "float16");
    assert.equal(informe.offered?.precision, "nf4", "hay algo que ofrecer, y por eso se puede preguntar");

    // Una precisión inventada no puede colarse hasta el motor.
    const mala = await fetch(`${discovery.endpoint}/v1/preflight?precision=fp8`, { headers });
    assert.equal(mala.status, 400);
    // Y sin token no se contesta, como el resto del puente.
    const sinToken = await fetch(`${discovery.endpoint}/v1/preflight?precision=float16`);
    assert.equal(sinToken.status, 401);
  } finally {
    bridge.disposeSync();
    await rm(directory, { recursive: true, force: true });
  }
});

test("el panel recibe el texto del error, nunca la etiqueta del código", async () => {
  /**
   * El panel de Resolve enseña el error tal cual, sin traducir por código. Hasta D-099 el puente le
   * mandaba el mensaje entero, etiqueta incluida: una falta de memoria salía en el panel como
   * «[sincro:gpu_memory_exhausted] …», y `errors.ts` promete que esa etiqueta no se ve nunca.
   *
   * Salió al llevar la guarda de modelos a `executeDesktopJob`: desde entonces también un modelo
   * ausente llega al panel con código, y era el momento de cerrar esta puerta para todos.
   */
  const directory = await mkdtemp(join(tmpdir(), "sincro-nle-etiqueta-"));
  const audioPath = join(directory, "timeline.wav");
  await writeFile(audioPath, Buffer.alloc(64, 1));
  const bridge = new NleBridge({
    discoveryPath: join(directory, "nle-bridge.json"),
    status: () => ({ azureReady: false, busy: false }),
    memoryReport: async () => INFORME_DE_MEMORIA,
    startJob: async () => {
      throw sincroError("model_not_downloaded", "Faltan modelos para transcribir en este equipo (org/modelo).");
    }
  });
  try {
    const discovery = await bridge.start();
    const headers = { Authorization: `Bearer ${discovery.token}`, "Content-Type": "application/json" };
    const started = await fetch(`${discovery.endpoint}/v1/jobs`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        host: "davinci-resolve",
        audioPath,
        timelineName: "Timeline 1",
        provider: "local",
        locale: "es-EC",
        placementOffsetMs: 0
      })
    });
    assert.equal(started.status, 202);
    const { id } = await started.json() as { id: string };
    const snapshot = await esperarTrabajo(discovery, headers, id);
    assert.equal(snapshot.state, "error");
    assert.equal(snapshot.error, "Faltan modelos para transcribir en este equipo (org/modelo).");
    assert.doesNotMatch(snapshot.error ?? "", /\[sincro:/u, "la etiqueta del código llegó a la pantalla del panel");
  } finally {
    bridge.disposeSync();
    await rm(directory, { recursive: true, force: true });
  }
});

/* ------------------------------------------------------------------------------------------------
 * Contrato 5 (D-103): lo que necesita el panel de Resolve en tres estados.
 * ---------------------------------------------------------------------------------------------- */

/** Arranca un puente con un `startJob` a medida y devuelve cómo hablarle. */
async function puenteDePrueba(
  directory: string,
  startJob: ConstructorParameters<typeof NleBridge>[0]["startJob"]
): Promise<{ bridge: NleBridge; endpoint: string; headers: Record<string, string>; audioPath: string }> {
  const audioPath = join(directory, "timeline.wav");
  await writeFile(audioPath, Buffer.alloc(64, 1));
  const bridge = new NleBridge({
    discoveryPath: join(directory, "nle-bridge.json"),
    status: () => ({ azureReady: false, busy: false }),
    memoryReport: async () => INFORME_DE_MEMORIA,
    startJob
  });
  const discovery = await bridge.start();
  return {
    bridge,
    endpoint: discovery.endpoint,
    headers: { Authorization: `Bearer ${discovery.token}`, "Content-Type": "application/json" },
    audioPath
  };
}

function peticion(audioPath: string, extra: Record<string, unknown> = {}): string {
  return JSON.stringify({
    host: "davinci-resolve",
    audioPath,
    timelineName: "Entrevista",
    provider: "local",
    locale: "es-EC",
    placementOffsetMs: 2_000,
    ...extra
  });
}

test("contrato 5: el estado declara los idiomas de traducción y el tope, sacados de la aplicación", async () => {
  const directory = await mkdtemp(join(tmpdir(), "sincro-nle-c5-estado-"));
  const puente = await puenteDePrueba(directory, async () => { throw new Error("no se llama"); });
  try {
    const estado = await (await fetch(`${puente.endpoint}/v1/status`, { headers: puente.headers })).json() as {
      contract: number; translationLanguages: string[]; maxTranslationTargets: number;
    };
    assert.equal(estado.contract, 5);
    assert.ok(estado.translationLanguages.includes("en") && estado.translationLanguages.includes("pt"));
    assert.equal(estado.maxTranslationTargets, 8);
  } finally {
    puente.bridge.disposeSync();
    await rm(directory, { recursive: true, force: true });
  }
});

test("contrato 5: los idiomas viajan al trabajo validados, y uno desconocido se rechaza", async () => {
  const directory = await mkdtemp(join(tmpdir(), "sincro-nle-c5-idiomas-"));
  const pedidos: unknown[] = [];
  const srtPath = join(directory, "timeline.srt");
  await writeFile(srtPath, "1\r\n00:00:00,000 --> 00:00:01,000\r\nHola.\r\n", "utf8");
  const puente = await puenteDePrueba(directory, async (request) => {
    pedidos.push(request.translationTargets);
    return resultadoMinimo(directory, srtPath);
  });
  try {
    // Repetidos fuera, orden del usuario intacto.
    const bien = await fetch(`${puente.endpoint}/v1/jobs`, {
      method: "POST", headers: puente.headers, body: peticion(puente.audioPath, { translationTargets: ["pt", "en", "pt"] })
    });
    assert.equal(bien.status, 202);
    await esperarTrabajo({ endpoint: puente.endpoint }, puente.headers, (await bien.json() as { id: string }).id);
    assert.deepEqual(pedidos[0], ["pt", "en"]);

    // Un idioma que no existe no se quita en silencio: el trabajo traduciría menos de lo pedido.
    const mal = await fetch(`${puente.endpoint}/v1/jobs`, {
      method: "POST", headers: puente.headers, body: peticion(puente.audioPath, { translationTargets: ["en", "klingon"] })
    });
    assert.notEqual(mal.status, 202);
    // Y nueve son más de los que admite un trabajo de la aplicación.
    const demasiados = await fetch(`${puente.endpoint}/v1/jobs`, {
      method: "POST", headers: puente.headers,
      body: peticion(puente.audioPath, { translationTargets: ["en", "pt", "fr", "de", "it", "ja", "ko", "zh", "ru"] })
    });
    assert.notEqual(demasiados.status, 202);
    assert.equal(pedidos.length, 1, "ninguna de las dos peticiones malas llegó a arrancar un trabajo");
  } finally {
    puente.bridge.disposeSync();
    await rm(directory, { recursive: true, force: true });
  }
});

test("contrato 5: cada traducción vuelve alineada y con su idioma en el nombre, y la que falló dice que falló", async () => {
  const directory = await mkdtemp(join(tmpdir(), "sincro-nle-c5-traducciones-"));
  const srtPath = join(directory, "timeline.srt");
  const inglesPath = join(directory, "timeline.en.srt");
  await Promise.all([
    writeFile(srtPath, "1\r\n00:00:00,000 --> 00:00:01,000\r\nHola.\r\n", "utf8"),
    writeFile(inglesPath, "1\r\n00:00:00,000 --> 00:00:01,000\r\nHello.\r\n", "utf8")
  ]);
  const puente = await puenteDePrueba(directory, async () => ({
    ...resultadoMinimo(directory, srtPath),
    translations: [
      { targetLanguage: "en", srtPath: inglesPath, textPath: null, elapsedMs: 5, model: null, profile: null, fallbackReason: null, failure: null },
      { targetLanguage: "pt", srtPath: null, textPath: null, elapsedMs: 0, model: null, profile: null, fallbackReason: null, failure: "translation_failed" }
    ]
  }));
  try {
    const arrancado = await fetch(`${puente.endpoint}/v1/jobs`, {
      method: "POST", headers: puente.headers, body: peticion(puente.audioPath, { translationTargets: ["en", "pt"] })
    });
    const final = await esperarTrabajo({ endpoint: puente.endpoint }, puente.headers, (await arrancado.json() as { id: string }).id);
    const traducciones = (final.result as unknown as { translations: Array<{ targetLanguage: string; srtPath: string | null; failure: string | null }> }).translations;
    assert.equal(traducciones.length, 2);
    assert.equal(traducciones[0]!.targetLanguage, "en");
    assert.match(traducciones[0]!.srtPath ?? "", /Entrevista - subtitulos\.en\.srt$/u, "el idioma va en el nombre");
    // Alineada a la timeline igual que la principal: con el cabezal a 2 s, el cue cae a los 2 s.
    assert.match(await readFile(traducciones[0]!.srtPath!, "utf8"), /00:00:02,000 --> 00:00:03,000\r\nHello\./u);
    assert.deepEqual(traducciones[1], { targetLanguage: "pt", srtPath: null, failure: "translation_failed" });
  } finally {
    puente.bridge.disposeSync();
    await rm(directory, { recursive: true, force: true });
  }
});

test("contrato 5: detener desde el panel aborta el trabajo de verdad y no se cuenta como fallo", async () => {
  const directory = await mkdtemp(join(tmpdir(), "sincro-nle-c5-detener-"));
  let senal: AbortSignal | null = null;
  const puente = await puenteDePrueba(directory, (_request, onProgress, signal) => {
    senal = signal;
    onProgress({ jobId: "desktop-job", stage: "transcribing", fraction: 0.2, detail: "Prueba", elapsedMs: 10 });
    // El trabajo sólo termina si alguien lo detiene: es lo que se prueba.
    return new Promise((_resolve, reject) => {
      signal.addEventListener("abort", () => reject(signal.reason), { once: true });
    });
  });
  try {
    const desconocido = await fetch(`${puente.endpoint}/v1/jobs/00000000-0000-0000-0000-000000000000/cancel`, {
      method: "POST", headers: puente.headers
    });
    assert.equal(desconocido.status, 404);

    const arrancado = await fetch(`${puente.endpoint}/v1/jobs`, { method: "POST", headers: puente.headers, body: peticion(puente.audioPath) });
    const { id } = await arrancado.json() as { id: string };
    await new Promise((done) => setTimeout(done, 20));
    const detenido = await fetch(`${puente.endpoint}/v1/jobs/${id}/cancel`, { method: "POST", headers: puente.headers });
    assert.equal(detenido.status, 202);
    assert.equal((senal as AbortSignal | null)?.aborted, true, "la señal que recibe la aplicación se aborta");

    const final = await esperarTrabajo({ endpoint: puente.endpoint }, puente.headers, id) as BridgeSnapshot & { cancelled?: boolean };
    assert.equal(final.state, "error");
    assert.equal(final.cancelled, true, "el panel tiene que poder distinguirlo de un fallo");
    assert.equal(final.error, "Detenido desde el panel.");

    // Detener lo que ya terminó no promete nada.
    const otraVez = await fetch(`${puente.endpoint}/v1/jobs/${id}/cancel`, { method: "POST", headers: puente.headers });
    assert.equal(otraVez.status, 409);
  } finally {
    puente.bridge.disposeSync();
    await rm(directory, { recursive: true, force: true });
  }
});
