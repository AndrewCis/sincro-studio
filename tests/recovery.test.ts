import assert from "node:assert/strict";
import { chmod, mkdir, mkdtemp, readFile, rm, stat, truncate, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  mergeTranscriptionBlocks,
  planTranscriptionBlocks,
  readCompletedBlock,
  writeCompletedBlock,
  type TranscriptionBlock
} from "../packages/job-core/src/index.js";
import { LocalAsrProvider } from "../packages/providers/src/local.js";
import type { TranscriptionResult } from "../packages/provider-contracts/src/index.js";

/**
 * Escenarios de fallo de producción.
 *
 * La regla que comparten todos: un trabajo puede morir en cualquier momento, y lo que ya estaba
 * confirmado tiene que sobrevivir intacto mientras que lo que quedó a medias no puede colarse como
 * bueno. Un checkpoint aceptado a medias es peor que ninguno, porque produce un subtítulo
 * silenciosamente incompleto en vez de un error.
 */

function resultFor(block: TranscriptionBlock, text: string): TranscriptionResult {
  return {
    provider: "local",
    language: "es-EC",
    text,
    words: [{ text, startMs: 0, endMs: 500 }],
    segments: [{ text, startMs: 0, endMs: 500, words: [{ text, startMs: 0, endMs: 500 }] }],
    speechIntervals: [{ startMs: 0, endMs: 500 }],
    metrics: { elapsedMs: 10, peakVramMiB: 1, estimatedCostUsd: 0, stages: [] },
    metadata: { block: block.index }
  };
}

async function workspace(): Promise<string> {
  return mkdtemp(join(tmpdir(), "sincro-recuperacion-"));
}

test("matar el proceso a mitad conserva los bloques ya confirmados", async () => {
  const directory = await workspace();
  try {
    const blocks = planTranscriptionBlocks(25 * 60 * 1_000);
    assert.equal(blocks.length, 3);

    // Se confirman los dos primeros y el proceso "muere" antes del tercero.
    for (const block of blocks.slice(0, 2)) {
      await writeCompletedBlock(
        join(directory, `block-${block.index}.json`),
        block,
        resultFor(block, `bloque ${block.index}`)
      );
    }

    const recovered = [];
    for (const block of blocks) {
      const result = await readCompletedBlock(join(directory, `block-${block.index}.json`), block, "local", "es-EC", null);
      if (result) recovered.push({ block, result });
    }
    assert.equal(recovered.length, 2, "los bloques confirmados deben sobrevivir");
    assert.equal(
      await readCompletedBlock(join(directory, "block-2.json"), blocks[2]!, "local", "es-EC", null),
      null,
      "el bloque que no llegó a confirmarse no puede aparecer"
    );

    // Lo recuperado se consolida con offsets absolutos y sin inventar el bloque que falta.
    const merged = mergeTranscriptionBlocks(recovered);
    assert.match(merged.text, /bloque 0/u);
    assert.match(merged.text, /bloque 1/u);
    assert.doesNotMatch(merged.text, /bloque 2/u);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("un checkpoint truncado se descarta en vez de mezclarse a medias", async () => {
  const directory = await workspace();
  try {
    const [block] = planTranscriptionBlocks(60_000);
    const path = join(directory, "block.json");
    await writeCompletedBlock(path, block!, resultFor(block!, "texto completo"));

    // Un corte de luz durante la escritura deja exactamente esto.
    const size = (await stat(path)).size;
    await truncate(path, Math.floor(size / 2));

    assert.equal(
      await readCompletedBlock(path, block!, "local", "es-EC", null),
      null,
      "un JSON a medias no puede aceptarse como bloque confirmado"
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("un temporal de una escritura interrumpida no se confunde con un checkpoint", async () => {
  const directory = await workspace();
  try {
    const [block] = planTranscriptionBlocks(60_000);
    const path = join(directory, "block.complete.json");
    // La escritura es atómica: primero el temporal, después el rename. Si el proceso muere entre
    // ambos pasos queda el temporal y ningún archivo final.
    await writeFile(`${path}.9999.tmp`, JSON.stringify({ schemaVersion: 1, result: {} }), "utf8");
    assert.equal(await readCompletedBlock(path, block!, "local", "es-EC", null), null);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("un checkpoint de otro idioma o proveedor nunca se reutiliza", async () => {
  const directory = await workspace();
  try {
    const [block] = planTranscriptionBlocks(60_000);
    const path = join(directory, "block.json");
    await writeCompletedBlock(path, block!, resultFor(block!, "hola"));

    // Cambiar el idioma del trabajo invalida lo transcrito con otro: reutilizarlo produciría
    // subtítulos en un idioma distinto del pedido sin avisar.
    assert.equal(await readCompletedBlock(path, block!, "local", "en-US", null), null);
    assert.equal(await readCompletedBlock(path, block!, "azure", "es-EC", null), null);
    assert.ok(await readCompletedBlock(path, block!, "local", "es-EC", null));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("un checkpoint de otro rango temporal no se acepta para este bloque", async () => {
  const directory = await workspace();
  try {
    const blocks = planTranscriptionBlocks(25 * 60 * 1_000);
    const path = join(directory, "block.json");
    await writeCompletedBlock(path, blocks[0]!, resultFor(blocks[0]!, "primer bloque"));
    // Aceptarlo desplazaría diez minutos de subtítulos sin que nada lo delatara.
    assert.equal(await readCompletedBlock(path, blocks[1]!, "local", "es-EC", null), null);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("cancelar a mitad conserva lo que el worker ya escribió", async () => {
  const directory = await workspace();
  try {
    // Worker falso que escribe su checkpoint y luego se queda colgado, como uno real esperando
    // a la GPU. Se cancela mientras espera.
    const worker = join(directory, "worker-lento.mjs");
    const checkpoint = join(directory, "cohere-checkpoint.json");
    await writeFile(worker, `
      import { writeFileSync } from "node:fs";
      process.stdin.on("data", () => {
        writeFileSync(${JSON.stringify(checkpoint)}, JSON.stringify([{ index: 0, start_ms: 0, end_ms: 1000, text: "fragmento confirmado" }]));
        process.stdout.write(JSON.stringify({ type: "progress", stage: "transcription", fraction: 0.5 }) + "\\n");
        setInterval(() => {}, 1000);
      });
    `, "utf8");

    const controller = new AbortController();
    const provider = new LocalAsrProvider({
      pythonPath: process.execPath,
      workerPath: worker,
      computeCapabilities: null
    });
    const running = provider.transcribe({
      audioPath: join(directory, "audio.wav"),
      durationMs: 1_000,
      locale: "es-EC",
      artifactDirectory: directory,
      signal: controller.signal,
      onProgress: () => controller.abort()
    });

    await assert.rejects(running, "cancelar debe propagarse como error, no terminar en silencio");

    // Lo escrito antes de cancelar sigue en disco y es legible: es lo que evita repetir el trabajo.
    const saved = JSON.parse(await readFile(checkpoint, "utf8")) as { text: string }[];
    assert.equal(saved[0]?.text, "fragmento confirmado");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("un worker que muere sin resultado se reporta con su código y no como éxito vacío", async () => {
  const directory = await workspace();
  try {
    const worker = join(directory, "worker-muerto.mjs");
    await writeFile(worker, "process.exit(3221225477);", "utf8");
    const provider = new LocalAsrProvider({
      pythonPath: process.execPath,
      workerPath: worker,
      computeCapabilities: null
    });
    await assert.rejects(
      provider.transcribe({
        audioPath: join(directory, "audio.wav"),
        durationMs: 1_000,
        locale: "es-EC",
        artifactDirectory: directory
      }),
      // El acceso inválido nativo de Windows tiene que llegar traducido a una acción concreta.
      (error: unknown) => error instanceof Error && /0xC0000005|permanece en la cola/u.test(error.message)
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("un destino sin permiso de escritura falla al escribir y no deja un archivo a medias", async (context) => {
  const directory = await workspace();
  try {
    const locked = join(directory, "solo-lectura");
    await mkdir(locked, { recursive: true });
    await chmod(locked, 0o444);

    const target = join(locked, "sub", "block.json");
    const [block] = planTranscriptionBlocks(60_000);
    let failed = false;
    try {
      await writeCompletedBlock(target, block!, resultFor(block!, "texto"));
    } catch {
      failed = true;
    }
    if (!failed) {
      // Windows ignora chmod en directorios; la prueba no puede fingir que comprobó algo.
      context.skip("El sistema de archivos no aplica el permiso de sólo lectura.");
      return;
    }
    await assert.rejects(stat(target), "no puede quedar un checkpoint parcial en el destino");
  } finally {
    await chmod(join(directory, "solo-lectura"), 0o755).catch(() => undefined);
    await rm(directory, { recursive: true, force: true });
  }
});
