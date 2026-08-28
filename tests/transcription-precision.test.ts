import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";

const repositoryRoot = resolve(import.meta.dirname, "..");
import {
  canReuseTranscribedPrecision,
  DEFAULT_TRANSCRIPTION_PRECISION,
  isTranscriptionPrecision,
  LOCAL_ENGINE_ALIGNMENT_MINIMUM_FREE_MEMORY_MIB,
  LOCAL_ENGINE_OBSERVED_RUNNING_FLOOR_MIB,
  LOCAL_ENGINE_RUNNING_FLOOR_EVIDENCE,
  QUANTIZED_FALLBACK_PRECISION,
  TRANSCRIPTION_PRECISION_CATALOG,
  TRANSCRIPTION_PRECISION_IDS,
  transcriptionPrecisionMeasuredPeakMiB,
  transcriptionPrecisionRequirementMiB,
  type TranscriptionPrecision,
  type TranscriptionResult
} from "../packages/provider-contracts/src/index.js";
import { MODEL_CATALOG } from "../packages/model-core/src/index.js";
import { selectComputeCapabilities, type ComputeProbe } from "../packages/platform-core/src/index.js";
import {
  LocalAsrProvider,
  LocalWorkerError,
  localEngineMemoryMessage,
  localEngineMemoryReport
} from "../packages/providers/src/local.js";
import {
  blockPrecisionIsReusable,
  readCompletedBlock,
  transcriptionPrecisionUsage,
  writeCompletedBlock
} from "../packages/job-core/src/index.js";
import {
  writeTranscriptionQaReport,
  type TranscriptionQaDocument
} from "../apps/desktop/src/qa-report.js";
import { validateStartLocalJobRequest } from "../apps/desktop/src/validation.js";
import { localEngineOptionsForJob } from "../apps/desktop/src/local-job.js";
import { NleBridge } from "../apps/desktop/src/nle-bridge.js";
import { readStudioSource, saveEditedStudioOutputs } from "../apps/desktop/src/studio.js";
import type { DesktopJobResult } from "../apps/desktop/src/contracts.js";
import { PRECISION_UI_COPY, fillPrecisionSentence } from "../apps/ui/src/precision-i18n.js";
import { UI_LANGUAGE_OPTIONS } from "../apps/ui/src/i18n.js";
import { precisionFacts, transcriptionPrecisionNote } from "../apps/ui/src/presentation.js";

/**
 * La RTX 3070 de 8 GiB de la máquina donde se midió todo esto, con la memoria libre que informaba
 * `nvidia-smi` en cada momento que importa.
 */
function gpu(freeMiB: number): ReturnType<typeof selectComputeCapabilities> {
  const probe: ComputeProbe = {
    platform: "win32",
    arch: "x64",
    cuda: { name: "NVIDIA GeForce RTX 3070", totalMiB: 8_192, usedMiB: 8_192 - freeMiB, freeMiB },
    metalAvailable: false,
    hostMemoryMiB: 32_768
  };
  return selectComputeCapabilities(probe);
}

/* ------------------------------------------------------------------------------------------------
 * 1. El umbral depende de la precisión (invariante 14).
 * ---------------------------------------------------------------------------------------------- */

test("cada precisión pide su propia memoria y la cuantizada pide menos que la máxima", () => {
  const maximum = transcriptionPrecisionRequirementMiB("float16");
  const eight = transcriptionPrecisionRequirementMiB("int8");
  const four = transcriptionPrecisionRequirementMiB("nf4");
  // El orden es lo que importa y es el que se midió: menos bits, menos memoria.
  assert.ok(four < eight, `${four} debería pedir menos que ${eight}`);
  assert.ok(eight < maximum, `${eight} debería pedir menos que ${maximum}`);
  // Y la de fábrica sigue siendo exactamente la que ya estaba, medida sobre 189 minutos.
  assert.equal(maximum, 5_900);
});

test("el umbral nunca baja del suelo que impone el alineador, que no se cuantiza", () => {
  // La transcripción cuantizada ocupa menos, pero el trabajo carga después el alineador en float16
  // y la invariante 3 impide tenerlos a la vez: el requisito real es el mayor de los dos. Sin esto,
  // un modelo de transcripción muy pequeño dejaría pasar trabajos que mueren al alinear.
  for (const precision of TRANSCRIPTION_PRECISION_IDS) {
    assert.ok(
      transcriptionPrecisionRequirementMiB(precision) >= LOCAL_ENGINE_ALIGNMENT_MINIMUM_FREE_MEMORY_MIB,
      precision
    );
  }
  assert.equal(
    MODEL_CATALOG.find((model) => model.purpose === "alignment")?.minimumFreeMemoryMiB,
    LOCAL_ENGINE_ALIGNMENT_MINIMUM_FREE_MEMORY_MIB
  );
});

test("el catálogo de modelos y el de precisión no pueden decir cifras distintas", () => {
  // Eran dos números sueltos con el mismo valor escrito dos veces. La pantalla de modelos enseña
  // uno y el preflight usaba el otro: en cuanto uno se moviera, el usuario leería un requisito con
  // el que nadie comprueba nada.
  assert.equal(
    MODEL_CATALOG.find((model) => model.purpose === "transcription")?.minimumFreeMemoryMiB,
    TRANSCRIPTION_PRECISION_CATALOG.float16.minimumFreeMemoryMiB
  );
});

test("el requisito de una precisión nunca es menor que lo que se midió que gasta", () => {
  // Un umbral por debajo del pico observado no protege de nada: deja pasar el trabajo y lo mata a
  // mitad, que es el peor resultado posible y el motivo por el que este umbral subió una vez ya.
  for (const profile of Object.values(TRANSCRIPTION_PRECISION_CATALOG)) {
    assert.ok(
      profile.minimumFreeMemoryMiB > profile.measuredPeakReservedMiB,
      `${profile.id}: ${profile.minimumFreeMemoryMiB} MiB de umbral sobre ${profile.measuredPeakReservedMiB} MiB medidos`
    );
  }
});

test("LAS CIFRAS DEL CATÁLOGO, ESCRITAS A MANO AQUÍ: si se mueve una, esto se pone en rojo", () => {
  // Por qué a mano y no leídas del catálogo: una prueba que compara el catálogo consigo mismo se
  // mueve con él y no protege nada. Se comprobó bajando int8 de 3.700 a 2.950 MiB —rompe la
  // extrapolación documentada pero mantiene el orden— y las 604 pruebas seguían verdes. Es la misma
  // razón por la que `READING_SPEED_WARNING_MARGIN` se fija con un literal.
  //
  // Cambiar cualquiera de estos números **es cambiar lo que el usuario lee y lo que el motor deja
  // arrancar**: la cifra sale del catálogo hasta el diálogo, el ajuste y el mensaje de falta de
  // memoria. Si hay una medición nueva que los mueva, se cambia aquí a la vez, con su fecha.
  assert.equal(TRANSCRIPTION_PRECISION_CATALOG.float16.minimumFreeMemoryMiB, 5_900);
  assert.equal(TRANSCRIPTION_PRECISION_CATALOG.int8.minimumFreeMemoryMiB, 3_700);
  assert.equal(TRANSCRIPTION_PRECISION_CATALOG.nf4.minimumFreeMemoryMiB, 2_900);
  assert.equal(LOCAL_ENGINE_ALIGNMENT_MINIMUM_FREE_MEMORY_MIB, 2_000);

  // Los picos observados, que son de donde salen los umbrales. 5.854 MiB es del 2 de agosto de 2026
  // sobre 189 minutos; los otros dos son del 16 de agosto sobre un fragmento de 120 s y 24 minutos.
  assert.equal(TRANSCRIPTION_PRECISION_CATALOG.float16.measuredPeakReservedMiB, 5_854);
  assert.equal(TRANSCRIPTION_PRECISION_CATALOG.float16.measuredOverMinutes, 189);
  assert.equal(TRANSCRIPTION_PRECISION_CATALOG.int8.measuredPeakReservedMiB, 2_758);
  assert.equal(TRANSCRIPTION_PRECISION_CATALOG.int8.measuredOverMinutes, 2);
  assert.equal(TRANSCRIPTION_PRECISION_CATALOG.nf4.measuredPeakReservedMiB, 2_328);
  assert.equal(TRANSCRIPTION_PRECISION_CATALOG.nf4.measuredOverMinutes, 24);

  // Y lo que se le enseña al usuario para que elija: 3,80/2,88 y 1,09/2,88 sobre el mismo fragmento
  // de 120 s, y la divergencia sobre 1.481 palabras.
  assert.equal(TRANSCRIPTION_PRECISION_CATALOG.int8.relativeGenerationTime, 1.32);
  assert.equal(TRANSCRIPTION_PRECISION_CATALOG.nf4.relativeGenerationTime, 0.38);
  assert.equal(TRANSCRIPTION_PRECISION_CATALOG.int8.divergenceFromFloat16Percent, 0);
  assert.equal(TRANSCRIPTION_PRECISION_CATALOG.nf4.divergenceFromFloat16Percent, 0.34);
  for (const profile of Object.values(TRANSCRIPTION_PRECISION_CATALOG)) {
    assert.equal(profile.divergenceSampleWords, 1_481, profile.id);
  }
});

test("los dos umbrales extrapolados salen de su método, no de un número elegido a ojo", () => {
  // Marcarlos como `extrapolated` no basta: sin esto, cambiar 3.700 por cualquier otra cifra deja el
  // campo diciendo «extrapolado» sobre una extrapolación que ya no cuadra con nada. Escribir aquí la
  // aritmética obliga a que mover el umbral sea mover también el método que lo justifica.
  //
  // Los dos factores salen de float16, que es de quien hay tres puntos de medida.
  const DE_UN_FRAGMENTO_A_24_MINUTOS = 4_840 / 4_400;
  const DE_24_MINUTOS_A_189 = 5_854 / 4_840;
  const alSiguienteCien = (miB: number) => Math.ceil(miB / 100) * 100;

  // int8 sólo tiene medido un fragmento de 120 s: le tocan los dos saltos.
  assert.equal(
    TRANSCRIPTION_PRECISION_CATALOG.int8.minimumFreeMemoryMiB,
    alSiguienteCien(2_758 * DE_UN_FRAGMENTO_A_24_MINUTOS * DE_24_MINUTOS_A_189)
  );
  // nf4 tiene medidos 24 minutos: sólo le toca el segundo.
  assert.equal(
    TRANSCRIPTION_PRECISION_CATALOG.nf4.minimumFreeMemoryMiB,
    alSiguienteCien(2_328 * DE_24_MINUTOS_A_189)
  );
  // Y float16 no se extrapola: su umbral es la medición larga redondeada, sin factores.
  assert.equal(
    TRANSCRIPTION_PRECISION_CATALOG.float16.minimumFreeMemoryMiB,
    alSiguienteCien(5_854)
  );
});

test("EL SUELO DE EVIDENCIA ES 2.559 MiB Y ES DE UNA SOLA TARJETA", () => {
  // La cifra que decide si el motor se NIEGA A ARRANCAR. Se comprobó bajándola a 1.500 MiB: las 604
  // pruebas seguían verdes, porque las dos que la vigilaban la usaban como referencia de sí misma.
  assert.equal(LOCAL_ENGINE_OBSERVED_RUNNING_FLOOR_MIB, 2_559);
  // Y de dónde sale, que es la mitad del dato: una RTX 3070 de 8 GiB con WDDM, cuyo desalojo de
  // memoria a la RAM del equipo es justo lo que permitió que float16 sobreviviera ahí. En Linux, en
  // TCC o en una tarjeta más pequeña el número no significa lo mismo. Si mañana esto pasa a ser un
  // parámetro del motor, este aserto pasa a describir su valor por defecto, no una verdad universal.
  assert.deepEqual(LOCAL_ENGINE_RUNNING_FLOOR_EVIDENCE, {
    freeMiB: 2_559,
    gpu: "NVIDIA GeForce RTX 3070",
    gpuTotalMiB: 8_192,
    platform: "win32",
    driverModel: "WDDM",
    measuredOn: "2026-08-16"
  });
});

test("el catálogo distingue lo medido de lo extrapolado", () => {
  // La honestidad de esta tabla es su única razón de ser: sólo float16 tiene una medición de
  // trabajo largo. Marcar las otras dos como medidas sería convertir una extrapolación en un dato.
  assert.equal(TRANSCRIPTION_PRECISION_CATALOG.float16.requirementBasis, "measured");
  assert.equal(TRANSCRIPTION_PRECISION_CATALOG.int8.requirementBasis, "extrapolated");
  assert.equal(TRANSCRIPTION_PRECISION_CATALOG.nf4.requirementBasis, "extrapolated");
  // Y float16 es la referencia de la divergencia, así que no puede declarar divergencia contra sí
  // misma: null significa «es el patrón», y un 0 significaría «se midió y salió igual».
  assert.equal(TRANSCRIPTION_PRECISION_CATALOG.float16.divergenceFromFloat16Percent, null);
});

test("isTranscriptionPrecision no acepta nada que el motor no sepa cargar", () => {
  for (const precision of TRANSCRIPTION_PRECISION_IDS) assert.ok(isTranscriptionPrecision(precision));
  for (const value of ["fp8", "int4", "", null, undefined, 4, {}]) {
    assert.equal(isTranscriptionPrecision(value), false, String(value));
  }
});

/* ------------------------------------------------------------------------------------------------
 * 2. El veredicto de memoria: qué se bloquea, qué se ofrece y qué se deja pasar.
 * ---------------------------------------------------------------------------------------------- */

test("con memoria de sobra no hay nada que preguntar", () => {
  const report = localEngineMemoryReport(gpu(7_000), "float16");
  assert.equal(report.requested.outcome, "sufficient");
  assert.equal(report.requested.missingMiB, 0);
  assert.equal(report.offered, null);
});

test("EL CASO DEL USUARIO: con 2.669 MiB libres el motor ya no se niega a arrancar", () => {
  // Es la cifra exacta del error que vio el 16 de agosto de 2026 con Resolve abierto. La medición
  // de ese mismo día demostró que float16 carga y transcribe con 2.559 MiB libres —MENOS que
  // éstos—, así que rechazarlo era un falso negativo, no una protección.
  const report = localEngineMemoryReport(gpu(2_669), "float16");
  assert.equal(report.requested.outcome, "below-requirement");
  assert.equal(report.requested.missingMiB, 5_900 - 2_669);
  // Y hay algo que ofrecerle, que es de lo que se trata: la alternativa pide menos memoria.
  assert.equal(report.offered?.precision, QUANTIZED_FALLBACK_PRECISION);
  assert.ok(report.offered!.requiredMiB < report.requested.requiredMiB);
});

test("por debajo de donde se midió, el motor sí se detiene y lo dice sin prometer nada", () => {
  // Las dos fronteras con el número a mano y no con `LOCAL_ENGINE_OBSERVED_RUNNING_FLOOR_MIB ± 1`:
  // escrito así, el aserto se movía con la constante y bajar el suelo a 1.500 MiB no rompía nada.
  // Aquí el corte es 2.558/2.559 y punto; si el suelo cambia, esta prueba se entera.
  assert.equal(localEngineMemoryReport(gpu(2_558), "float16").requested.outcome, "below-evidence");
  // Justo en el punto medido todavía hay evidencia: el límite es «por debajo», no «hasta».
  assert.equal(localEngineMemoryReport(gpu(2_559), "float16").requested.outcome, "below-requirement");
});

test("una plataforma que no reporta memoria libre no bloquea ni promete", () => {
  const apple = selectComputeCapabilities({
    platform: "darwin",
    arch: "arm64",
    cuda: null,
    metalAvailable: true,
    hostMemoryMiB: 16_384
  });
  const report = localEngineMemoryReport(apple, "float16");
  assert.equal(report.requested.outcome, "sufficient");
  assert.equal(report.verified, false);
  assert.equal(report.freeMiB, null);
});

test("pedir ya la precisión reducida no ofrece bajar a la misma que se pidió", () => {
  const report = localEngineMemoryReport(gpu(2_700), QUANTIZED_FALLBACK_PRECISION);
  assert.notEqual(report.requested.outcome, "sufficient");
  assert.equal(report.offered, null, "no hay nada por debajo que ofrecer");
});

/* ------------------------------------------------------------------------------------------------
 * 3. El mensaje: lo que lee una persona, y lo que NO puede pedirle.
 * ---------------------------------------------------------------------------------------------- */

test("el mensaje dice cuánto falta, qué alternativa hay y qué cuesta", () => {
  // Con 2.000 MiB se detiene de verdad —está por debajo del pico medido de las tres precisiones— y
  // es ahí donde el mensaje habla de lo que falta. Con 2.669 el trabajo arranca y el texto es otro;
  // eso se comprueba en «por debajo del requisito se avisa».
  const message = localEngineMemoryMessage(localEngineMemoryReport(gpu(2_000), "float16"), "app");
  assert.match(message, /2000 MiB libres/u);
  assert.match(message, /5900 MiB/u);
  assert.match(message, /seguirá guardado en la cola/u);
  // Aquí NO se nombra nf4 como salida, y es deliberado: con 2.000 MiB tampoco arrancaría, así que
  // ofrecerla sería mandar al usuario a un segundo fallo. Lo que sí se explica es por qué no la hay.
  assert.match(message, /Bajar la precisión tampoco arrancaría/u);

  // El coste dicho en las cifras medidas, no en adjetivos, y cada una diciendo lo que midió: el 2,6
  // es `generate()` sobre un fragmento y el 2,07 es el trabajo entero sobre 24 minutos. Se comprueba
  // sobre el caso con oferta —2.669— porque es el único donde nombrar la alternativa tiene sentido:
  // más abajo tampoco arrancaría y ofrecerla sería mandar al usuario a otro fallo.
  const conOferta = localEngineMemoryMessage(localEngineMemoryReport(gpu(2_669), "float16"), "app");
  assert.match(conOferta, /2,6 veces más rápido sobre un fragmento de 120 s/u);
  assert.match(conOferta, /2,07 veces menos/u);
  assert.match(conOferta, /0,34 % de las palabras/u);
  assert.match(conOferta, /1481 medidas/u);
  // Una sola coma decimal para todas. La frase decía «2,6 veces más rápida y cambió 0.34 %».
  assert.doesNotMatch(conOferta, /\d\.\d/u);
});

test("lanzado desde Resolve, el mensaje no pide cerrar Resolve", () => {
  // El problema entero en una frase: «Cierra DaVinci Resolve» dirigido a alguien que acaba de
  // pulsar Transcribir dentro de DaVinci Resolve. Es el caso de uso, no un descuido del usuario.
  const report = localEngineMemoryReport(gpu(2_669), "float16");
  const fromResolve = localEngineMemoryMessage(report, "davinci-resolve");
  assert.doesNotMatch(fromResolve, /Cierra DaVinci Resolve/u);
  assert.match(fromResolve, /No hace falta que cierres DaVinci Resolve/u);
  // Y ofrece la salida que sí existe desde ahí: el panel de Resolve tiene el desplegable.
  assert.match(fromResolve, /elige la precisión nf4 en el panel/u);

  const fromPremiere = localEngineMemoryMessage(report, "adobe-premiere-pro");
  assert.match(fromPremiere, /No hace falta que cierres Premiere Pro/u);

  // Desde la aplicación sí tiene sentido pedirlo: ahí Resolve es otra ventana, no el origen.
  // Y se comprueba sobre el caso que se detiene: cuando sólo se avisa, el trabajo ya está en marcha
  // y mandar cerrar programas sería pedirle que cancele algo que está funcionando.
  assert.match(
    localEngineMemoryMessage(localEngineMemoryReport(gpu(2_000), "float16"), "app"),
    /Cierra DaVinci Resolve/u
  );
});

/* ------------------------------------------------------------------------------------------------
 * 4. La elección viaja hasta el worker. Es la lección de P1-19: lo que no se prueba donde el valor
 *    LLEGA no está probado.
 * ---------------------------------------------------------------------------------------------- */

async function echoWorker(directory: string, echo: string): Promise<string> {
  const worker = join(directory, "worker-eco.mjs");
  await writeFile(worker, `
    import { writeFileSync } from "node:fs";
    process.stdin.setEncoding("utf8");
    let input = "";
    process.stdin.on("data", chunk => input += chunk);
    process.stdin.on("end", () => {
      const request = JSON.parse(input.trim());
      writeFileSync(${JSON.stringify(echo)}, JSON.stringify(request));
      process.stdout.write(JSON.stringify({type:"result",result:{
        provider:"local",language:request.locale,text:"",words:[],segments:[],speechIntervals:[],
        metrics:{elapsedMs:1,peakVramMiB:0,estimatedCostUsd:0,stages:[]},
        metadata:{
          transcriptionPrecisionRequested: request.transcription_precision,
          transcriptionPrecisions: [request.transcription_precision],
          transcriptionFragmentsWithoutPrecision: 0
        }
      }}) + "\\n");
    });
  `, "utf8");
  return worker;
}

test("la precisión pedida llega al worker, y la bajada sólo si alguien la autorizó", async () => {
  const directory = await mkdtemp(join(tmpdir(), "sincro-precision-eco-"));
  try {
    const echo = join(directory, "solicitud.json");
    const workerPath = await echoWorker(directory, echo);
    const base = { pythonPath: process.execPath, workerPath, computeCapabilities: null };
    const request = {
      audioPath: join(directory, "audio.wav"),
      durationMs: 1_000,
      locale: "es-EC" as const,
      artifactDirectory: directory
    };

    await new LocalAsrProvider(base).transcribe(request);
    const porDefecto = JSON.parse(await readFile(echo, "utf8")) as Record<string, unknown>;
    // La precisión viaja SIEMPRE, aunque sea la de fábrica: el archivo entregado tiene que poder
    // decir con cuál se pidió, y un campo ausente sería un «no se sabe».
    assert.equal(porDefecto.transcription_precision, DEFAULT_TRANSCRIPTION_PRECISION);
    // La bajada no: sin permiso explícito el motor no cambia los bits de una entrega.
    assert.equal("transcription_fallback_precision" in porDefecto, false);

    await new LocalAsrProvider({ ...base, precision: "nf4", fallbackPrecision: "nf4" }).transcribe(request);
    const cuantizado = JSON.parse(await readFile(echo, "utf8")) as Record<string, unknown>;
    assert.equal(cuantizado.transcription_precision, "nf4");

    await new LocalAsrProvider({ ...base, precision: "float16", fallbackPrecision: "nf4" }).transcribe(request);
    const conBajada = JSON.parse(await readFile(echo, "utf8")) as Record<string, unknown>;
    assert.equal(conBajada.transcription_precision, "float16");
    assert.equal(conBajada.transcription_fallback_precision, "nf4");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("por debajo de la evidencia el proveedor falla con código, sin lanzar el worker", async () => {
  const directory = await mkdtemp(join(tmpdir(), "sincro-precision-puerta-"));
  try {
    const echo = join(directory, "solicitud.json");
    const workerPath = await echoWorker(directory, echo);
    const provider = new LocalAsrProvider({
      pythonPath: process.execPath,
      workerPath,
      computeCapabilities: gpu(1_000),
      launchedFrom: "davinci-resolve"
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
        // Código estable: quien invoca distingue «no cabe» de «el worker se rompió» sin leer texto.
        assert.equal(error.code, "local_memory_gate");
        assert.match(error.message, /No hace falta que cierres DaVinci Resolve/u);
        return true;
      }
    );
    // Y no se llegó a arrancar nada: el eco no existe.
    await assert.rejects(readFile(echo, "utf8"));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("entre la evidencia y el requisito se transcribe, avisando con un código que va al registro", async () => {
  const directory = await mkdtemp(join(tmpdir(), "sincro-precision-aviso-"));
  try {
    const echo = join(directory, "solicitud.json");
    const workerPath = await echoWorker(directory, echo);
    const codes: Array<string | undefined> = [];
    const provider = new LocalAsrProvider({
      pythonPath: process.execPath,
      workerPath,
      computeCapabilities: gpu(2_669)
    });
    await provider.transcribe({
      audioPath: join(directory, "audio.wav"),
      durationMs: 1_000,
      locale: "es-EC",
      artifactDirectory: directory,
      onProgress: (event) => codes.push(event.code)
    });
    assert.deepEqual(codes, ["local_memory_below_requirement"]);
    // Lo importante: el trabajo se hizo. Con esta misma memoria el motor no arrancaba.
    assert.equal(
      (JSON.parse(await readFile(echo, "utf8")) as Record<string, unknown>).transcription_precision,
      "float16"
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

/* ------------------------------------------------------------------------------------------------
 * 5. La elección llega al archivo entregado.
 * ---------------------------------------------------------------------------------------------- */

function blockResult(metadata: Record<string, unknown>): TranscriptionResult {
  return {
    provider: "local",
    language: "es-EC",
    text: "hola",
    words: [{ text: "hola", startMs: 0, endMs: 500 }],
    segments: [],
    metrics: { elapsedMs: 1, peakVramMiB: 1, estimatedCostUsd: 0, stages: [] },
    metadata
  };
}

test("las precisiones de cada bloque se consolidan sin perder ninguna", () => {
  // Un trabajo largo son varios bloques y basta con que la GPU se llenara en uno para que ese salga
  // con otros bits. Quedarse con la del último afirmaría sobre el archivo entero algo que sólo vale
  // para su final.
  const merged = blockResult({
    longForm: {
      blocks: [
        {
          metadata: {
            transcriptionPrecisionRequested: "float16",
            transcriptionPrecisions: ["float16"],
            transcriptionFragmentsWithoutPrecision: 0
          }
        },
        {
          metadata: {
            transcriptionPrecisionRequested: "float16",
            transcriptionPrecisions: ["float16", "nf4"],
            transcriptionFragmentsWithoutPrecision: 2
          }
        }
      ]
    }
  });
  assert.deepEqual(transcriptionPrecisionUsage(merged), {
    used: ["float16", "nf4"],
    // Se pidió una sola y no se duplica; lo que cambió es lo que salió, no lo que se pidió.
    requested: ["float16"],
    fragmentsWithoutPrecision: 2
  });
});

test("lo pedido se recupera de los bloques, que es donde el worker lo deja", () => {
  // Consolidar mete la metadata de cada bloque dentro de `longForm`, así que leer el campo suelto
  // del nivel superior daba `null` en un archivo que sí sabía la respuesta. Le pasaba a la CLI y se
  // vio en una ejecución real con audio del usuario antes de que ninguna prueba lo tocara.
  assert.deepEqual(
    transcriptionPrecisionUsage(blockResult({
      longForm: { blocks: [{ metadata: { transcriptionPrecisionRequested: "nf4", transcriptionPrecisions: ["nf4"] } }] }
    })).requested,
    ["nf4"]
  );
});

test("un resultado de un solo bloque también declara su precisión", () => {
  assert.deepEqual(
    transcriptionPrecisionUsage(blockResult({
      transcriptionPrecisionRequested: "nf4",
      transcriptionPrecisions: ["nf4"]
    })),
    { used: ["nf4"], requested: ["nf4"], fragmentsWithoutPrecision: 0 }
  );
});

test("un resultado sin el campo no se rellena con suposiciones", () => {
  // Un trabajo de Azure, o uno de una versión anterior. Devolver «float16» aquí sería escribir en el
  // archivo entregado una afirmación que nadie comprobó.
  assert.deepEqual(transcriptionPrecisionUsage(blockResult({})), {
    used: [],
    requested: [],
    fragmentsWithoutPrecision: 0
  });
});

test("una precisión que no se reconoce se CUENTA, en vez de desaparecer de la contabilidad", () => {
  // Antes se filtraba en silencio: un fragmento con la precisión corrupta se perdía de la cuenta y
  // el `.qa.json` afirmaba que todo había salido con las precisiones que sí reconoció. Es justo la
  // afirmación inventada que este bloque existe para no hacer. Exige un checkpoint editado a mano o
  // dañado, pero la honestidad del dato es su único motivo de ser.
  assert.deepEqual(
    transcriptionPrecisionUsage(blockResult({
      transcriptionPrecisions: ["fp8", 4, null],
      transcriptionPrecisionRequested: "fp8"
    })),
    { used: [], requested: [], fragmentsWithoutPrecision: 3 }
  );
  // Y lo reconocido sigue contándose como reconocido: no se descarta el bloque entero por una
  // entrada mala.
  assert.deepEqual(
    transcriptionPrecisionUsage(blockResult({
      transcriptionPrecisions: ["float16", "fp8"],
      transcriptionFragmentsWithoutPrecision: 1
    })),
    { used: ["float16"], requested: [], fragmentsWithoutPrecision: 2 }
  );
});

/* ------------------------------------------------------------------------------------------------
 * 5 bis. EL CHECKPOINT ENTRE EJECUCIONES. Un checkpoint sirve si es el MISMO trabajo, y con otra
 *        precisión no lo es.
 * ---------------------------------------------------------------------------------------------- */

test("la regla de reutilización: nunca hacia abajo, siempre hacia arriba", () => {
  // El orden de fidelidad, escrito a mano. float16 es la referencia; 8 bits no cambió ni un carácter
  // en 1.481 palabras; nf4 cambió el 0,34 %. Si alguien reordena `TRANSCRIPTION_PRECISION_IDS` esto
  // se pone en rojo, que es lo que tiene que pasar: de ese orden depende qué checkpoints se aceptan.
  assert.equal(canReuseTranscribedPrecision("float16", "float16"), true);
  assert.equal(canReuseTranscribedPrecision("float16", "nf4"), true, "más bits de los pedidos: vale");
  assert.equal(canReuseTranscribedPrecision("int8", "nf4"), true);
  assert.equal(canReuseTranscribedPrecision("nf4", "float16"), false, "menos bits de los pedidos: no");
  assert.equal(canReuseTranscribedPrecision("int8", "float16"), false);
  assert.equal(canReuseTranscribedPrecision("nf4", "int8"), false);
});

test("EL CASO BLOQUEANTE: un bloque hecho en nf4 no se reutiliza para un trabajo en float16", async () => {
  // Transcribió en nf4 porque no le cabía, canceló, y relanza el mismo trabajo en «calidad máxima»
  // para entregárselo a un cliente. Antes se le devolvía el bloque de nf4 y el archivo salía
  // mezclado; se demostró con este mismo código llamando a `readCompletedBlock` como lo hace el
  // trabajo de escritorio.
  const directory = await mkdtemp(join(tmpdir(), "sincro-precision-bloque-"));
  try {
    const path = join(directory, "block.complete.json");
    const block = { index: 0, startMs: 0, durationMs: 600_000 };
    await writeCompletedBlock(path, block, blockResult({
      transcriptionPrecisionRequested: "nf4",
      transcriptionPrecisions: ["nf4"]
    }));

    assert.equal(await readCompletedBlock(path, block, "local", "es-EC", "float16"), null);
    // Al revés sí: el que pidió nf4 recibe el bloque de float16, que es mejor que lo que pidió.
    assert.ok(await readCompletedBlock(path, block, "local", "es-EC", "nf4"));
    // Y el archivo NO se ha borrado: sigue ahí para el trabajo que lo escribió (invariante 10).
    assert.ok(JSON.parse(await readFile(path, "utf8")));

    const enMaxima = join(directory, "maxima.complete.json");
    await writeCompletedBlock(enMaxima, block, blockResult({
      transcriptionPrecisionRequested: "float16",
      transcriptionPrecisions: ["float16"]
    }));
    assert.ok(await readCompletedBlock(enMaxima, block, "local", "es-EC", "float16"));
    assert.ok(await readCompletedBlock(enMaxima, block, "local", "es-EC", "nf4"));

    // Un bloque MEZCLADO —lo que deja la escalera cuando baja los bits a mitad— tampoco vale para
    // quien pide la máxima: basta con que uno solo de sus fragmentos tenga menos bits.
    const mezclado = join(directory, "mezclado.complete.json");
    await writeCompletedBlock(mezclado, block, blockResult({
      transcriptionPrecisionRequested: "float16",
      transcriptionPrecisions: ["float16", "nf4"]
    }));
    assert.equal(await readCompletedBlock(mezclado, block, "local", "es-EC", "float16"), null);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("un bloque de antes de este campo, o de Azure, se sigue reutilizando", async () => {
  // Cuando se escribió, el motor sólo sabía cargar float16: no puede ser menos fiel que lo que hoy
  // se pide. Invalidarlo convertiría una actualización en horas de GPU repetidas.
  const directory = await mkdtemp(join(tmpdir(), "sincro-precision-bloque-viejo-"));
  try {
    const path = join(directory, "block.complete.json");
    const block = { index: 0, startMs: 0, durationMs: 600_000 };
    await writeCompletedBlock(path, block, blockResult({}));
    assert.ok(await readCompletedBlock(path, block, "local", "es-EC", "float16"));
    assert.ok(blockPrecisionIsReusable(blockResult({}), "float16"));
    // Y sin pedir precisión —la ruta de Azure, que no tiene ninguna— nada cambia.
    assert.ok(await readCompletedBlock(path, block, "local", "es-EC", null));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("la ruta de escritorio no puede reutilizar un bloque hecho con otra precisión", async () => {
  // El hueco entre la regla y el trabajo real es la llamada de `local-job.ts`: si no le dice al
  // guardián con qué precisión va este trabajo, el guardián existe y no protege de nada. Se lee el
  // código, como ya hace la prueba del escritor de `.qa.json`, porque ejecutar el trabajo entero
  // exige GPU, modelos y FFmpeg.
  //
  // Valen las dos soluciones y la prueba no elige por nadie: o la llamada lleva la precisión, o la
  // huella de la carpeta reanudable la incluye y entonces un trabajo con otra precisión ni siquiera
  // mira ahí. Lo que no vale es ninguna de las dos, que es reutilizar en silencio.
  const ROOT = new URL("..", import.meta.url);
  const localJob = await readFile(new URL("apps/desktop/src/local-job.ts", ROOT), "utf8");
  const laLlamadaLlevaLaPrecision = /readCompletedBlock\([^)]*precision[^)]*\)/su.test(localJob);
  const retention = await readFile(new URL("apps/desktop/src/retention.ts", ROOT), "utf8");
  const laHuellaLlevaLaPrecision = /export function jobCheckpointName\b[\s\S]*?digest\("hex"\)/u
    .exec(retention)?.[0]
    .includes("precision") === true;
  assert.ok(
    laLlamadaLlevaLaPrecision || laHuellaLlevaLaPrecision,
    "apps/desktop/src/local-job.ts debe pasar `precision` a readCompletedBlock (quinto argumento), "
      + "o `jobCheckpointName` debe incluirla en la huella de la carpeta reanudable. Sin una de las "
      + "dos, pedir «calidad máxima» sobre un trabajo reanudado devuelve los bloques de nf4."
  );
});

test("la precisión elegida acaba escrita en el archivo que acompaña la entrega", async () => {
  // El requisito de producto en una prueba: un subtítulo entregado tiene que poder decir con qué se
  // hizo. Se lee del disco, no del objeto en memoria, porque lo que se entrega es el archivo.
  const directory = await mkdtemp(join(tmpdir(), "sincro-precision-qa-"));
  try {
    const path = join(directory, "local.qa.json");
    await writeTranscriptionQaReport({
      path,
      provider: "local",
      requestedPrecision: "float16",
      result: blockResult({
        longForm: {
          blocks: [
            { metadata: { transcriptionPrecisions: ["float16"] } },
            { metadata: { transcriptionPrecisions: ["float16", "nf4"] } }
          ]
        }
      }),
      // El trabajo sabe qué pidió y eso manda; abajo hay otra prueba para cuando no lo sabe.
      composition: { cues: [1, 2, 3], warnings: [] }
    });
    const saved = JSON.parse(await readFile(path, "utf8")) as TranscriptionQaDocument;
    assert.equal(saved.cues, 3);
    assert.equal(saved.transcription.engine, "local");
    assert.equal(saved.transcription.precisionRequested, "float16");
    // Lo que de verdad ocurrió, con la bajada incluida: si el archivo dijera sólo «float16» estaría
    // afirmando sobre la entrega algo que no es cierto para el segundo bloque.
    assert.deepEqual(saved.transcription.precisionUsed, ["float16", "nf4"]);
    assert.equal("fragmentsWithoutRecordedPrecision" in saved.transcription, false);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("el archivo declara los fragmentos cuya precisión no consta, en vez de darlos por buenos", async () => {
  const directory = await mkdtemp(join(tmpdir(), "sincro-precision-qa-viejo-"));
  try {
    const path = join(directory, "local.qa.json");
    await writeTranscriptionQaReport({
      path,
      provider: "local",
      requestedPrecision: "nf4",
      result: blockResult({ transcriptionPrecisions: ["nf4"], transcriptionFragmentsWithoutPrecision: 3 }),
      composition: { cues: [1], warnings: ["cps"] }
    });
    const saved = JSON.parse(await readFile(path, "utf8")) as TranscriptionQaDocument;
    assert.equal(saved.transcription.fragmentsWithoutRecordedPrecision, 3);
    assert.deepEqual(saved.warnings, ["cps"]);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("sin la petición a mano, la precisión pedida se recupera del propio resultado", async () => {
  // Es el caso de la CLI, donde el escritor no recibe la solicitud. Escribir `null` ahí dejaba un
  // archivo entregado diciendo «no se sabe» sobre un dato que el worker había guardado.
  const directory = await mkdtemp(join(tmpdir(), "sincro-precision-qa-derivada-"));
  try {
    const path = join(directory, "local.qa.json");
    await writeTranscriptionQaReport({
      path,
      provider: "local",
      result: blockResult({
        longForm: { blocks: [{ metadata: { transcriptionPrecisionRequested: "nf4", transcriptionPrecisions: ["nf4"] } }] }
      }),
      composition: { cues: [1], warnings: [] }
    });
    const saved = JSON.parse(await readFile(path, "utf8")) as TranscriptionQaDocument;
    assert.equal(saved.transcription.precisionRequested, "nf4");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("Azure no se inventa una precisión que no tiene", async () => {
  const directory = await mkdtemp(join(tmpdir(), "sincro-precision-qa-azure-"));
  try {
    const path = join(directory, "azure.qa.json");
    await writeTranscriptionQaReport({
      path,
      provider: "azure",
      result: blockResult({}),
      composition: { cues: [1], warnings: [] }
    });
    const saved = JSON.parse(await readFile(path, "utf8")) as TranscriptionQaDocument;
    assert.deepEqual(saved.transcription, { engine: "azure" });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("los dos trabajos escriben su `.qa.json` con este escritor y no a mano", async () => {
  // El hueco que queda entre la prueba de arriba y el trabajo real son las tres líneas que llaman
  // al escritor, y ese hueco es justo por donde se colaría un `JSON.stringify` propio que se olvide
  // de la precisión. Se lee el código, como ya hace la prueba del cableado IPC, porque ejecutar el
  // trabajo entero exige GPU, modelos y FFmpeg.
  const ROOT = new URL("..", import.meta.url);
  for (const file of ["apps/desktop/src/local-job.ts", "apps/desktop/src/azure-job.ts"]) {
    const source = await readFile(new URL(file, ROOT), "utf8");
    assert.match(source, /writeTranscriptionQaReport\(\{/u, file);
    assert.doesNotMatch(source, /"[a-z]+\.qa\.json"\), `\$\{JSON\.stringify/u, file);
  }
  const local = await readFile(new URL("apps/desktop/src/local-job.ts", ROOT), "utf8");
  // Y lo hace con la precisión del trabajo, no con una constante.
  assert.match(local, /requestedPrecision: precision/u);
});

/* ------------------------------------------------------------------------------------------------
 * 6. El contrato del trabajo y la interfaz.
 * ---------------------------------------------------------------------------------------------- */

const validRequest = {
  provider: "local" as const,
  sourcePath: "C:/medios/entrevista.mp4",
  sourceUrl: null,
  trackOrdinal: 0,
  channelIndex: null,
  locale: "es-EC" as const,
  durationSeconds: 120,
  charactersPerLine: 42,
  maxLines: 2,
  outputFormat: "srt" as const,
  translationTarget: null,
  exportSettings: { destination: "sincro-folder" as const, embedSubtitles: false }
};

test("el trabajo acepta la precisión, la rechaza si no existe y admite no traerla", () => {
  // Ausente es «encolado antes de que esto existiera»: se reanuda con la de fábrica en vez de
  // fallar la validación y convertir una actualización en una cola rota.
  assert.equal(validateStartLocalJobRequest(validRequest).precision, undefined);
  assert.equal(validateStartLocalJobRequest({ ...validRequest, precision: "nf4" }).precision, "nf4");
  assert.equal(
    validateStartLocalJobRequest({ ...validRequest, precisionFallback: true }).precisionFallback,
    true
  );
  assert.throws(() => validateStartLocalJobRequest({ ...validRequest, precision: "fp8" }), /precisión/u);
  assert.throws(() => validateStartLocalJobRequest({ ...validRequest, precisionFallback: "sí" }), /precisión/u);
  assert.throws(() => validateStartLocalJobRequest({ ...validRequest, launchedFrom: "vegas" }), /origen/u);
  assert.equal(
    validateStartLocalJobRequest({ ...validRequest, launchedFrom: "davinci-resolve" }).launchedFrom,
    "davinci-resolve"
  );
});

test("los nueve idiomas tienen exactamente las claves de 'en'", () => {
  // Contra 'en' y con las claves comparadas ENTERAS, no recorriendo una lista de referencia: así
  // falla también el idioma que tiene una clave de más —una que se quedó de un cambio anterior y
  // que nadie pinta— y no sólo el que tiene una de menos. Añadir un texto nuevo obliga a los nueve.
  const reference = Object.keys(PRECISION_UI_COPY.en).sort();
  for (const { value } of UI_LANGUAGE_OPTIONS) {
    const copy = PRECISION_UI_COPY[value];
    assert.ok(copy, `falta ${value}`);
    assert.deepEqual(Object.keys(copy).sort(), reference, `claves distintas en ${value}`);
    for (const key of reference as Array<keyof typeof PRECISION_UI_COPY.en>) {
      assert.equal(typeof copy[key], "string", `${value}.${String(key)}`);
      assert.ok(copy[key].trim().length > 0, `${value}.${String(key)} vacío`);
    }
  }
});

test("la frase que justifica bajar la precisión no promete lo que el archivo entregado no dice", () => {
  // Decía «queda anotado en el archivo entregado», y era falso en los nueve idiomas: el único
  // archivo que lo anota es el `*.qa.json` de artefactos, que no se entrega. Pedir permiso con un
  // argumento que no se cumple es justo lo que este trabajo quita, así que la frase ahora dice
  // dónde queda de verdad —al terminar y en el informe del trabajo— y dice también dónde NO.
  assert.match(PRECISION_UI_COPY.es.fallbackHint, /el archivo entregado no lo dice/u);
  assert.match(PRECISION_UI_COPY.en.fallbackHint, /delivered subtitle file does not say it/u);
  for (const { value } of UI_LANGUAGE_OPTIONS) {
    // Ningún idioma puede volver a prometer que el archivo que se entrega lo lleva escrito.
    assert.doesNotMatch(
      PRECISION_UI_COPY[value].fallbackHint,
      /written down in the delivered file|anotado en el archivo entregado|in der gelieferten Datei|consigné dans le fichier livré|annotato nel file consegnato|registado no ficheiro entregue|納品ファイルに記録されます|납품 파일에 기록됩니다|会写进交付文件里/u,
      value
    );
  }
});

test("cada precisión declara si su cifra de memoria está medida o estimada, y la interfaz lo dice", () => {
  // El catálogo lo distinguía con `requirementBasis` y la interfaz enseñaba «Necesita 2900 MiB» con
  // el mismo tono que los 5900 medidos sobre 189 minutos. Ahora nf4 arrastra su aviso y float16 no.
  assert.equal(precisionFacts("nf4", "es").estimated, true);
  assert.equal(precisionFacts("float16", "es").estimated, false);
  for (const { value } of UI_LANGUAGE_OPTIONS) {
    assert.ok(PRECISION_UI_COPY[value].estimatedRequirement.trim().length > 0, value);
  }
});

test("ninguna traducción escribe una cifra medida a mano", () => {
  // Si «2,6» o «0,34» estuvieran dentro del texto traducido, volver a medir sobre el corpus real
  // obligaría a corregir nueve idiomas y el que se olvidara publicaría una medición falsa.
  for (const { value } of UI_LANGUAGE_OPTIONS) {
    const copy = PRECISION_UI_COPY[value];
    assert.match(copy.fitHint, /\{speed\}/u, value);
    assert.match(copy.fitHint, /\{divergence\}/u, value);
    assert.match(copy.fitHint, /\{words\}/u, value);
    assert.match(copy.maximumHint, /\{required\}/u, value);
    assert.doesNotMatch(copy.fitHint, /2[.,]6|0[.,]34|1\.?481/u, value);
  }
});

test("las cifras que rellenan las frases son las del catálogo y llevan el separador del idioma", () => {
  const facts = precisionFacts(QUANTIZED_FALLBACK_PRECISION, "es");
  assert.equal(facts.requiredMiB, transcriptionPrecisionRequirementMiB(QUANTIZED_FALLBACK_PRECISION));
  // 1 / 0,38 = 2,6 veces más rápido generando. Medido, no estimado.
  assert.equal(facts.values.speed, "2,6");
  assert.equal(facts.values.divergence, "0,34");
  assert.equal(facts.values.words, "1481");
  const sentence = fillPrecisionSentence(PRECISION_UI_COPY.es.fitHint, facts.values);
  // Un solo separador decimal en toda la frase: convivían «2.6 veces» y «0.34 %» dentro de un texto
  // en español que escribe con coma el resto de sus números.
  assert.match(sentence, /genera 2,6 veces más rápido sobre un fragmento de 120 s/u);
  assert.match(sentence, /0,34 % de las palabras/u);
  assert.doesNotMatch(sentence, /\d\.\d/u, "quedó un decimal con punto en una frase en español");
  assert.doesNotMatch(sentence, /\{/u, "quedó un marcador sin rellenar");

  // Y en inglés el mismo dato se escribe como lo escribe el inglés, desde el mismo sitio.
  const english = precisionFacts(QUANTIZED_FALLBACK_PRECISION, "en");
  assert.equal(english.values.speed, "2.6");
  assert.equal(english.values.divergence, "0.34");
  assert.match(
    fillPrecisionSentence(PRECISION_UI_COPY.en.fitHint, english.values),
    /generates 2\.6× faster on a 120 s fragment/u
  );

  // La cifra del TRABAJO (2,07× sobre 24 minutos) no es ésta y la frase no puede insinuarlo: lo que
  // se midió aquí es `generate()` sobre un fragmento, y así se nombra en los nueve idiomas.
  assert.equal(TRANSCRIPTION_PRECISION_CATALOG.nf4.relativeGenerationTime, 0.38);
  for (const { value } of UI_LANGUAGE_OPTIONS) {
    assert.match(PRECISION_UI_COPY[value].fitHint, /120/u, `${value} no dice sobre qué se midió la velocidad`);
  }
});

test("un marcador sin valor se deja visible en vez de dejar un hueco", () => {
  assert.equal(fillPrecisionSentence("necesita {required} MiB", {}), "necesita {required} MiB");
});

test("el resumen de precisión distingue «no se bajó nada» de «no consta»", () => {
  // Los dos casos se veían igual: el bloque de la pantalla de resultado sólo se pintaba con la
  // lista llena, así que un trabajo sin ninguna precisión declarada —un fallo aguas arriba— se leía
  // como que todo salió con lo pedido. Un dato ausente no puede parecerse a un «todo bien».
  const local = { provider: "local" as const, transcriptionPrecision: "float16" as const };
  assert.deepEqual(transcriptionPrecisionNote({ ...local, transcriptionPrecisionsUsed: [] }), {
    missing: true, differs: false, used: "", requested: "float16", unknownFragments: 0
  });
  assert.deepEqual(transcriptionPrecisionNote({ ...local, transcriptionPrecisionsUsed: ["float16"] }), {
    missing: false, differs: false, used: "float16", requested: "float16", unknownFragments: 0
  });
  assert.deepEqual(
    transcriptionPrecisionNote({
      ...local,
      transcriptionPrecisionsUsed: ["float16", "nf4"],
      transcriptionFragmentsWithoutPrecision: 2
    }),
    { missing: false, differs: true, used: "float16 + nf4", requested: "float16", unknownFragments: 2 }
  );
  // Azure no declara precisión y no se le inventa una: no hay nada que pintar.
  assert.equal(transcriptionPrecisionNote({ provider: "azure" }), null);
  // Un trabajo anterior a este campo se compara contra la de fábrica, que es con la que se hizo.
  assert.equal(
    transcriptionPrecisionNote({ provider: "local", transcriptionPrecisionsUsed: ["float16"] })?.differs,
    false
  );
});

test("la cola enseña la precisión de cada elemento terminado, no sólo la pantalla de resultado", async () => {
  // `runQueue` hace `setResult(null)`, así que el aviso de la tarjeta de resultado no existe en modo
  // cola: una tanda de diez archivos podía salir entera en nf4 sin que la interfaz lo dijera una
  // sola vez. Lo que se exige aquí es que la fila de la cola use el MISMO resumen que la tarjeta.
  /**
   * Se leen los DOS archivos porque la fila de la cola salió de `App.tsx` a `QueueList.tsx`.
   *
   * La mudanza fue para poder montar las filas en una prueba —`renderToStaticMarkup` no ejecuta
   * efectos, así que dentro de `App` la cola siempre sale vacía— y no cambió nada de lo que esta
   * prueba protege: el resumen sigue siendo el mismo en la tarjeta y en la fila. Sumar los dos
   * archivos, en vez de mirar sólo uno, es lo que mantiene la exigencia intacta después de mover
   * código: si mañana alguien escribe un segundo resumen en cualquiera de los dos, el total sube.
   */
  const app = await readFile(new URL("../apps/ui/src/App.tsx", import.meta.url), "utf8");
  const lista = await readFile(new URL("../apps/ui/src/QueueList.tsx", import.meta.url), "utf8");
  const ambos = `${app}\n${lista}`;
  assert.equal(
    ambos.match(/transcriptionPrecisionNote\(/gu)?.length,
    2,
    "el resumen tiene que usarse en los dos sitios: la tarjeta de resultado y la fila de la cola"
  );
  assert.match(lista, /transcriptionPrecisionNote\(item\.result\)/u, "la fila de la cola mira el resultado");
  assert.match(app, /transcriptionPrecisionNote\(result\)/u, "la tarjeta mira el resultado del trabajo suelto");
  // Y lo pinta como aviso cuando difiere o cuando falta, no sólo cuando difiere.
  assert.equal(ambos.match(/note\.differs \|\| note\.missing/gu)?.length, 2);
});

/* ------------------------------------------------------------------------------------------------
 * 7. EL CABLEADO: dónde la elección del usuario se convierte en un parámetro del motor.
 *
 * Las pruebas de arriba tocan el proveedor por un lado y el escritor del `.qa.json` por el otro. Lo
 * que no tocaba nada era el tramo de en medio, el del trabajo de escritorio: borrar `precision` de
 * las opciones del proveedor —la aplicación transcribiendo SIEMPRE en float16 aunque el usuario
 * pidiera «que quepa», y el `.qa.json` afirmando que fue nf4— dejaba las 604 pruebas en verde, y
 * dejar la bajada automática encendida ignorando la casilla, también. Es la lección de P1-19 por
 * cuarta vez: lo que no se prueba donde el valor LLEGA no está probado.
 * ---------------------------------------------------------------------------------------------- */

/** Nunca se ejecuta: estas tres pruebas miran el objeto que se construye, no lo que arranca. */
const PYTHON_PATH = "C:/no-existe/python.exe";

test("la precisión del trabajo llega a los parámetros del motor", () => {
  // Ausente es «encolado antes de que esto existiera»: la de fábrica, no un hueco.
  assert.equal(localEngineOptionsForJob({}, PYTHON_PATH).precision, DEFAULT_TRANSCRIPTION_PRECISION);
  assert.equal(localEngineOptionsForJob({ precision: "nf4" }, PYTHON_PATH).precision, "nf4");
  assert.equal(localEngineOptionsForJob({ precision: "int8" }, PYTHON_PATH).precision, "int8");
  assert.equal(localEngineOptionsForJob({ precision: "nf4" }, PYTHON_PATH).pythonPath, PYTHON_PATH);
});

test("la bajada automática sólo se activa con el permiso del usuario", () => {
  assert.equal(
    "fallbackPrecision" in localEngineOptionsForJob({ precision: "float16" }, PYTHON_PATH),
    false,
    "sin casilla el motor no puede cambiar los bits de una entrega"
  );
  assert.equal(
    "fallbackPrecision" in localEngineOptionsForJob({ precision: "float16", precisionFallback: false }, PYTHON_PATH),
    false
  );
  assert.equal(
    localEngineOptionsForJob({ precision: "float16", precisionFallback: true }, PYTHON_PATH).fallbackPrecision,
    QUANTIZED_FALLBACK_PRECISION
  );
  // Pedir ya la reducida con la casilla puesta no inventa un peldaño hacia sí misma.
  assert.equal(
    "fallbackPrecision" in localEngineOptionsForJob(
      { precision: QUANTIZED_FALLBACK_PRECISION, precisionFallback: true },
      PYTHON_PATH
    ),
    false
  );
});

test("el origen del trabajo viaja al motor para que el consejo sea posible", () => {
  assert.equal(
    localEngineOptionsForJob({ launchedFrom: "davinci-resolve" }, PYTHON_PATH).launchedFrom,
    "davinci-resolve"
  );
  assert.equal("launchedFrom" in localEngineOptionsForJob({}, PYTHON_PATH), false);
});

test("lo que decide el trabajo es lo que recibe el worker, sin copias por el camino", async () => {
  const directory = await mkdtemp(join(tmpdir(), "sincro-precision-cableado-"));
  try {
    const echo = join(directory, "solicitud.json");
    const workerPath = await echoWorker(directory, echo);
    const sent = async (job: Parameters<typeof localEngineOptionsForJob>[0]) => {
      const options = localEngineOptionsForJob(job, process.execPath);
      await new LocalAsrProvider({ ...options, workerPath, computeCapabilities: null }).transcribe({
        audioPath: join(directory, "audio.wav"),
        durationMs: 1_000,
        locale: "es-EC",
        artifactDirectory: directory
      });
      return JSON.parse(await readFile(echo, "utf8")) as Record<string, unknown>;
    };

    const fit = await sent({ precision: "nf4" });
    assert.equal(fit.transcription_precision, "nf4");
    assert.equal("transcription_fallback_precision" in fit, false);

    const maximum = await sent({ precision: "float16", precisionFallback: true });
    assert.equal(maximum.transcription_precision, "float16");
    assert.equal(maximum.transcription_fallback_precision, QUANTIZED_FALLBACK_PRECISION);

    const strict = await sent({ precision: "float16" });
    assert.equal(strict.transcription_precision, "float16");
    assert.equal("transcription_fallback_precision" in strict, false);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("el trabajo de escritorio construye el motor con esa función y no con un objeto suelto", async () => {
  // El hueco que queda entre la función de arriba y el trabajo real es la línea que la llama. Se lee
  // el código, igual que la prueba del `.qa.json` y la del cableado IPC, porque ejecutar
  // `runLocalDesktopJob` entero exige GPU, modelos y FFmpeg.
  const source = await readFile(new URL("../apps/desktop/src/local-job.ts", import.meta.url), "utf8");
  assert.equal(
    (source.match(/new LocalAsrProvider\(/gu) ?? []).length,
    1,
    "el proveedor local se construye en un solo sitio, que es el que está probado"
  );
  assert.match(source, /const engineOptions = localEngineOptionsForJob\(request, pythonPath\)/u);
  assert.match(source, /new LocalAsrProvider\(engineOptions\)/u);
  // Y lo que se escribe en el archivo entregado sale del mismo objeto que recibió el motor.
  assert.match(source, /const precision = engineOptions\.precision/u);

  // El tramo del NLE al trabajo tampoco se puede ejecutar aquí —`main.ts` no se importa sin
  // Electron— y es donde se pierde el origen: sin `launchedFrom`, el mensaje de falta de memoria le
  // pide a un montajista que cierre el programa desde el que acaba de pulsar Transcribir.
  const main = await readFile(new URL("../apps/desktop/src/main.ts", import.meta.url), "utf8");
  assert.match(main, /launchedFrom: request\.host/u);
  assert.match(main, /\.\.\.\(request\.precision \? \{ precision: request\.precision \} : \{\}\)/u);
  assert.match(main, /\.\.\.\(request\.precisionFallback === true \? \{ precisionFallback: true \} : \{\}\)/u);
});

/* ------------------------------------------------------------------------------------------------
 * 8. La oferta que acompaña al bloqueo tiene que poder aceptarse.
 * ---------------------------------------------------------------------------------------------- */

test("no se ofrece una precisión que el motor va a rechazar igual", () => {
  // El suelo de evidencia es uno solo para las tres precisiones, así que en cuanto la pedida cae por
  // debajo la reducida también. Ofrecerla era mandar al usuario a repetir el camino que acababa de
  // fallar: de los tres botones del diálogo, dos llevaban al mismo rechazo.
  const report = localEngineMemoryReport(gpu(2_000), "float16");
  assert.equal(report.requested.outcome, "below-evidence");
  assert.equal(report.precisions.every((item) => item.outcome === "below-evidence"), true);
  assert.equal(report.offered, null);
  const message = localEngineMemoryMessage(report, "app");
  assert.doesNotMatch(message, /nf4/u, "no se nombra una salida que no existe");
  assert.match(message, /Bajar la precisión tampoco arrancaría/u);
});

test("y lo que sí se ofrece arranca de verdad", async () => {
  // Las dos mitades de la misma promesa, contra el proveedor real y no contra su descripción.
  const directory = await mkdtemp(join(tmpdir(), "sincro-precision-oferta-"));
  try {
    const echo = join(directory, "solicitud.json");
    const workerPath = await echoWorker(directory, echo);
    const request = {
      audioPath: join(directory, "audio.wav"),
      durationMs: 1_000,
      locale: "es-EC" as const,
      artifactDirectory: directory
    };

    // Donde no se ofrece nada, la reducida efectivamente tampoco arranca.
    await assert.rejects(
      new LocalAsrProvider({
        pythonPath: process.execPath,
        workerPath,
        computeCapabilities: gpu(2_000),
        precision: QUANTIZED_FALLBACK_PRECISION
      }).transcribe(request),
      (error: unknown) => error instanceof LocalWorkerError && error.code === "local_memory_gate"
    );

    // Y donde se ofrece, aceptarla lanza el worker con esa precisión.
    const offered = localEngineMemoryReport(gpu(2_669), "float16").offered;
    assert.equal(offered?.precision, QUANTIZED_FALLBACK_PRECISION);
    await new LocalAsrProvider({
      pythonPath: process.execPath,
      workerPath,
      computeCapabilities: gpu(2_669),
      precision: offered!.precision
    }).transcribe(request);
    assert.equal(
      (JSON.parse(await readFile(echo, "utf8")) as Record<string, unknown>).transcription_precision,
      QUANTIZED_FALLBACK_PRECISION
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("a Premiere no se le manda a un desplegable que su panel no tiene", () => {
  // Es el mismo defecto que este trabajo vino a eliminar, reproducido en el otro plugin: el panel de
  // Premiere sólo tiene Idioma y Motor.
  const report = localEngineMemoryReport(gpu(2_669), "float16");
  const premiere = localEngineMemoryMessage(report, "adobe-premiere-pro");
  assert.doesNotMatch(premiere, /en el panel/u);
  assert.match(premiere, /El panel de Premiere Pro no puede elegir la precisión/u);
  assert.match(premiere, /desde Sincro Studio/u);
  // Y el panel que sí lo tiene sigue recibiendo el consejo que puede cumplir.
  assert.match(localEngineMemoryMessage(report, "davinci-resolve"), /elige la precisión nf4 en el panel/u);
});

test("sin alternativa viable no se manda a nadie al desplegable", () => {
  const message = localEngineMemoryMessage(localEngineMemoryReport(gpu(2_000), "float16"), "davinci-resolve");
  assert.doesNotMatch(message, /en el panel/u);
  assert.match(message, /No hace falta que cierres DaVinci Resolve/u);
});

/* ------------------------------------------------------------------------------------------------
 * 9. Que se sepa con qué se transcribió allí donde el usuario mira: el NLE y el archivo entregado.
 * ---------------------------------------------------------------------------------------------- */

test("desde el NLE vuelve con qué se transcribió", async () => {
  const directory = await mkdtemp(join(tmpdir(), "sincro-precision-puente-"));
  const discoveryPath = join(directory, "nle-bridge.json");
  const audioPath = join(directory, "timeline.wav");
  const srtPath = join(directory, "timeline.srt");
  await writeFile(audioPath, Buffer.alloc(64, 1));
  await writeFile(srtPath, "1\r\n00:00:00,000 --> 00:00:01,000\r\nHola.\r\n", "utf8");
  const jobResult: DesktopJobResult = {
    jobId: "trabajo-nle",
    provider: "local",
    artifactDirectory: directory,
    outputDirectory: directory,
    outputFormat: "srt",
    srtPath,
    textPath: null,
    normalizedPath: join(directory, "local.normalized.json"),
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
    estimatedCostUsd: 0,
    // Lo pedido y lo que de verdad salió: el trabajo bajó de bits a mitad por falta de memoria.
    transcriptionPrecision: "float16",
    transcriptionPrecisionsUsed: ["float16", "nf4"]
  };
  let received: { precision?: unknown; precisionFallback?: unknown } | null = null;
  const bridge = new NleBridge({
    discoveryPath,
    status: () => ({ azureReady: false, busy: false }),
    // Obligatorio desde el contrato 3: el panel pregunta antes de bajar la precisión. Aquí no se
    // ejercita, así que basta con que exista y devuelva algo coherente.
    memoryReport: async (precision) => ({
      deviceName: "GPU de prueba",
      freeMiB: 2_669,
      verified: true,
      requested: { precision, requiredMiB: 5_900, outcome: "below-evidence" as const, missingMiB: 3_231 },
      precisions: [],
      offered: null
    }),
    startJob: async (bridgeRequest) => {
      received = bridgeRequest;
      return jobResult;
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
        placementOffsetMs: 0,
        precision: "float16",
        precisionFallback: true
      })
    });
    assert.equal(started.status, 202);
    const { id } = await started.json() as { id: string };
    type Snapshot = {
      state: string;
      result: { transcriptionPrecision: string | null; transcriptionPrecisionsUsed: string[] } | null;
    };
    let snapshot: Snapshot | null = null;
    for (let attempt = 0; attempt < 40; attempt += 1) {
      snapshot = await (await fetch(`${discovery.endpoint}/v1/jobs/${id}`, { headers })).json() as Snapshot;
      if (snapshot.state === "complete" || snapshot.state === "error") break;
      await new Promise((wait) => setTimeout(wait, 10));
    }
    assert.equal(snapshot?.state, "complete");
    // La elección del panel llega al trabajo…
    assert.equal((received as { precision?: unknown } | null)?.precision, "float16");
    assert.equal((received as { precisionFallback?: unknown } | null)?.precisionFallback, true);
    // …y el resultado vuelve diciendo con qué se transcribió, que es lo que el plugin no podía saber.
    assert.equal(snapshot?.result?.transcriptionPrecision, "float16");
    assert.deepEqual(snapshot?.result?.transcriptionPrecisionsUsed, ["float16", "nf4"]);
  } finally {
    bridge.disposeSync();
    await rm(directory, { recursive: true, force: true });
  }
});

test("el `.qa.json` que viaja junto al archivo entregado también dice con qué se transcribió", async () => {
  // El del trabajo se queda en `artifacts`, dentro de la aplicación, y encima caduca con la política
  // de retención. El del estudio de revisión es el único que acaba en la carpeta del usuario, al
  // lado del SRT, y era justo el que callaba el dato.
  const directory = await mkdtemp(join(tmpdir(), "sincro-precision-estudio-"));
  try {
    const normalizedPath = join(directory, "local.normalized.json");
    await writeFile(normalizedPath, `${JSON.stringify({
      provider: "local",
      words: [{ text: "Hola", startMs: 0, endMs: 500 }],
      metadata: {
        longForm: {
          blocks: [
            { metadata: { transcriptionPrecisionRequested: "float16", transcriptionPrecisions: ["float16"] } },
            { metadata: { transcriptionPrecisions: ["nf4"] } }
          ]
        }
      }
    })}\n`, "utf8");
    const opened = await readStudioSource(normalizedPath, 42, 2, 2_000, 80);
    assert.deepEqual(opened.transcription, {
      engine: "local",
      precisionRequested: "float16",
      precisionUsed: ["float16", "nf4"]
    });

    const saved = await saveEditedStudioOutputs({
      outputDirectory: directory,
      sourcePath: join(directory, "entrevista.mp4"),
      cues: [{ startMs: 0, endMs: 900, text: "Hola." }],
      charactersPerLine: 42,
      maxLines: 2,
      mediaDurationMs: 2_000,
      minGapMs: 80,
      transcription: opened.transcription!
    });
    const qa = JSON.parse(await readFile(saved.qaPath, "utf8")) as { transcription?: unknown };
    assert.deepEqual(qa.transcription, {
      engine: "local",
      precisionRequested: "float16",
      precisionUsed: ["float16", "nf4"]
    });

    // Y un resultado que no declara motor —una entrega anterior a este campo— no se rellena solo.
    const antiguo = join(directory, "viejo.normalized.json");
    await writeFile(antiguo, `${JSON.stringify({ words: [{ text: "Hola", startMs: 0, endMs: 500 }] })}\n`, "utf8");
    const sinMotor = await readStudioSource(antiguo, 42, 2, 2_000, 80);
    assert.equal(sinMotor.transcription, null);
    const guardado = await saveEditedStudioOutputs({
      outputDirectory: directory,
      sourcePath: join(directory, "otra.mp4"),
      cues: [{ startMs: 0, endMs: 900, text: "Hola." }],
      charactersPerLine: 42,
      maxLines: 2,
      mediaDurationMs: 2_000,
      minGapMs: 80
    });
    assert.equal(
      "transcription" in (JSON.parse(await readFile(guardado.qaPath, "utf8")) as Record<string, unknown>),
      false
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("los tres escritores de `.qa.json` usan el mismo constructor del bloque", async () => {
  // La CLI tenía un tercer `JSON.stringify` hecho a mano con el bloque duplicado, que es exactamente
  // lo que la prueba de más arriba existe para impedir; sólo que aquella lista no la miraba.
  const ROOT = new URL("..", import.meta.url);
  const cli = await readFile(new URL("apps/cli/src/index.ts", ROOT), "utf8");
  assert.match(cli, /writeTranscriptionQaReport\(\{/u);
  assert.doesNotMatch(cli, /\.qa\.json`\), `\$\{JSON\.stringify/u);
  // El estudio escribe otro documento —el de la revisión— pero el bloque lo arma el mismo sitio.
  const studio = await readFile(new URL("apps/desktop/src/studio.ts", ROOT), "utf8");
  assert.match(studio, /transcriptionQaFacts\(/u);
});

test("ningún camino puede leer un checkpoint sin declarar con cuántos bits transcribe", async () => {
  // El parámetro de precisión de `readCompletedBlock` tenía valor por defecto —`= null`, o sea «no
  // compruebes»— y así fue como la CLI se quedó sin el guardián: quien lo añadió lo cableó en la ruta
  // de escritorio y el valor por defecto dejó el otro camino intacto **y la suite en verde**. Al
  // hacerlo obligatorio aparecieron cuatro llamadas más que también se lo saltaban.
  //
  // Un guardián que se puede omitir olvidando un argumento no es un guardián, y esta prueba existe
  // para que el valor por defecto no vuelva.
  const firma = await readFile(resolve(repositoryRoot, "packages/job-core/src/index.ts"), "utf8");
  assert.match(firma, /requestedPrecision: TranscriptionPrecision \| null\r?\n\): Promise/u);
  assert.doesNotMatch(firma, /requestedPrecision: TranscriptionPrecision \| null = /u, "sin valor por defecto");

  // Y los cuatro caminos que leen checkpoints lo pasan de verdad. `null` es legítimo —Azure no es un
  // motor de este equipo y no tiene bits que comparar— pero hay que escribirlo.
  for (const [archivo, esperado] of [
    ["apps/desktop/src/local-job.ts", /readCompletedBlock\([^)]*precision\)/u],
    ["apps/desktop/src/azure-job.ts", /readCompletedBlock\([^)]*"azure", request\.locale, null\)/u],
    ["apps/cli/src/index.ts", /provider\.id === "local"[^;]*DEFAULT_TRANSCRIPTION_PRECISION : null/u]
  ] as const) {
    assert.match(await readFile(resolve(repositoryRoot, archivo), "utf8"), esperado, archivo);
  }
});

test("por debajo del requisito se avisa; sólo por debajo de lo medido se detiene", () => {
  // El caso real del 16 de agosto de 2026: RTX 3070 con Resolve abierto y 2.669 MiB libres. El
  // motor se negaba a arrancar por un requisito de 5.900 MiB **extrapolado a 189 minutos**, cuando
  // la medición demostró que float16 transcribe con 2.559 libres. Al integrar la cuantización el
  // mismo falso negativo se reprodujo a menor escala: nf4 pedía 2.900 y quedaba bloqueado con 2.669,
  // teniendo un pico medido de 2.328.
  //
  // La regla separa lo que se sabe de lo que se proyecta: por debajo del pico MEDIDO se detiene,
  // porque hay evidencia de que hace falta; entre el pico medido y el requisito extrapolado se
  // arranca y se avisa, porque negar un trabajo que va a funcionar es peor que advertir.
  const tarjeta = (freeMiB: number) => ({
    backend: "cuda" as const, deviceName: "RTX 3070", memory: { totalMiB: 8_192, freeMiB }
  });
  const estado = (freeMiB: number, precision: TranscriptionPrecision) =>
    localEngineMemoryReport(tarjeta(freeMiB) as never, precision).requested.outcome;

  // El caso de Juan: las dos precisiones arrancan.
  assert.equal(estado(2_669, "float16"), "below-requirement");
  assert.equal(estado(2_669, "nf4"), "below-requirement");
  // Justo en el suelo medido de nf4 todavía arranca; un MiB por debajo, no.
  assert.equal(estado(2_328, "nf4"), "below-requirement");
  assert.equal(estado(2_327, "nf4"), "below-evidence");
  // Con memoria de sobra nada cambia respecto a antes de la cuantización.
  assert.equal(estado(6_500, "float16"), "sufficient");

  // Y el mensaje tiene que decir lo que de verdad va a pasar: un aviso escrito como si fuera un
  // fallo hace que el usuario cierre programas y reintente algo que estaba funcionando.
  const aviso = localEngineMemoryMessage(localEngineMemoryReport(tarjeta(2_669) as never, "nf4"), "davinci-resolve");
  assert.match(aviso, /va a arrancar igual/u);
  assert.doesNotMatch(aviso, /seguirá guardado en la cola/u, "eso describe un bloqueo que ya no ocurre");
  assert.doesNotMatch(aviso, /\*\*/u, "el mensaje es texto plano, no Markdown");

  const bloqueo = localEngineMemoryMessage(localEngineMemoryReport(tarjeta(1_500) as never, "nf4"), "davinci-resolve");
  assert.match(bloqueo, /seguirá guardado en la cola/u);
  assert.doesNotMatch(bloqueo, /va a arrancar igual/u);
});

test("el pico medido y el requisito son dos números distintos, y confundirlos costó dos falsos negativos", () => {
  // `minimumFreeMemoryMiB` es el requisito —extrapolado a material muy largo para las precisiones
  // que no se midieron enteras— y `measuredPeakReservedMiB` es lo que se vio consumir de verdad.
  // Usar el requisito como puerta de entrada bloqueó dos veces trabajos que caben: float16 con 5.900
  // sobre una tarjeta donde transcribió con 2.559 libres, y después nf4 con 2.900 sobre los 2.669
  // del caso real. Escritos a mano aquí para que mover uno obligue a mover la prueba.
  assert.equal(transcriptionPrecisionRequirementMiB("float16"), 5_900);
  assert.equal(transcriptionPrecisionRequirementMiB("int8"), 3_700);
  assert.equal(transcriptionPrecisionRequirementMiB("nf4"), 2_900);

  assert.equal(transcriptionPrecisionMeasuredPeakMiB("float16"), 5_854);
  assert.equal(transcriptionPrecisionMeasuredPeakMiB("nf4"), 2_328);
  // int8 midió 2.758, por encima del suelo del alineador, así que el máximo lo decide su propio pico.
  assert.equal(transcriptionPrecisionMeasuredPeakMiB("int8"), 2_758);

  // El pico nunca puede quedar por encima del requisito: significaría exigir menos de lo que se vio
  // consumir, que es la puerta abierta a morir a mitad del trabajo.
  for (const precision of TRANSCRIPTION_PRECISION_IDS) {
    assert.ok(
      transcriptionPrecisionMeasuredPeakMiB(precision) <= transcriptionPrecisionRequirementMiB(precision),
      `${precision}: el pico medido no puede superar el requisito`
    );
  }
});
