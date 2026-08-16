import { writeFile } from "node:fs/promises";
import { transcriptionPrecisionUsage } from "../../../packages/job-core/src/index.js";
import type {
  ProviderId,
  TranscriptionPrecision,
  TranscriptionResult
} from "../../../packages/provider-contracts/src/index.js";

/**
 * El archivo que acompaña una entrega y responde «¿con qué se hizo esto?».
 *
 * Vive aparte de `local-job.ts` por una razón muy concreta: es lo único de la ruta de escritorio que
 * puede comprobarse de punta a punta sin GPU, sin modelos y sin FFmpeg. Construir el documento
 * dentro del trabajo dejaba la parte que de verdad importa —que la precisión elegida acabe escrita
 * en el archivo— sin ninguna prueba que la tocara, que es exactamente el agujero de P1-19.
 */
export interface TranscriptionQaTranscription {
  engine: ProviderId;
  /** Con qué precisión se pidió transcribir. Sólo la ruta local la declara. */
  precisionRequested?: TranscriptionPrecision;
  /** Las que de verdad produjeron el texto. Puede haber más de una en un trabajo largo. */
  precisionUsed?: TranscriptionPrecision[];
  /** Sólo aparece cuando lo hay: fragmentos de una versión anterior que no lo declaran. */
  fragmentsWithoutRecordedPrecision?: number;
}

export interface TranscriptionQaDocument {
  cues: number;
  warnings: unknown[];
  transcription: TranscriptionQaTranscription;
}

/**
 * Lo que el documento afirma sobre la transcripción.
 *
 * **Nada se rellena por defecto.** Azure no declara precisión porque no es un motor de este equipo,
 * y un resultado local que no traiga las precisiones —de una versión anterior a este campo— sale con
 * la lista vacía en vez de con la que se pidió: escribir «float16» sobre fragmentos que no lo dicen
 * sería inventar justo el dato que este bloque existe para no inventar.
 */
export function transcriptionQaFacts(
  provider: ProviderId,
  requestedPrecision: TranscriptionPrecision | undefined,
  result: TranscriptionResult
): TranscriptionQaTranscription {
  if (provider !== "local") return { engine: provider };
  const usage = transcriptionPrecisionUsage(result);
  // Lo que dijo quien lanzó el trabajo manda sobre lo que se lee del resultado, porque existe
  // aunque el resultado venga sin metadata. Cuando no lo hay —la CLI, que no conserva la petición
  // hasta aquí— se recupera de los bloques, que es donde el worker lo dejó escrito.
  const declared = requestedPrecision ?? usage.requested[0];
  return {
    engine: "local",
    ...(declared ? { precisionRequested: declared } : {}),
    precisionUsed: usage.used,
    ...(usage.fragmentsWithoutPrecision > 0
      ? { fragmentsWithoutRecordedPrecision: usage.fragmentsWithoutPrecision }
      : {})
  };
}

export async function writeTranscriptionQaReport(options: {
  path: string;
  provider: ProviderId;
  requestedPrecision?: TranscriptionPrecision;
  result: TranscriptionResult;
  composition: { cues: readonly unknown[]; warnings: readonly unknown[] };
}): Promise<TranscriptionQaDocument> {
  const document: TranscriptionQaDocument = {
    cues: options.composition.cues.length,
    warnings: [...options.composition.warnings],
    transcription: transcriptionQaFacts(options.provider, options.requestedPrecision, options.result)
  };
  await writeFile(options.path, `${JSON.stringify(document, null, 2)}\n`, "utf8");
  return document;
}
