import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { TranscriptionResult, VadInterval, WordTiming } from "../../provider-contracts/src/index.js";
import {
  DELIVERY_BLOCKING_WARNING_CODES,
  type CompositionResult,
  type SubtitleConfig
} from "../../subtitle-core/src/index.js";

export interface WerResult {
  wer: number;
  substitutions: number;
  deletions: number;
  insertions: number;
  referenceWords: number;
}

interface EditCell {
  cost: number;
  substitutions: number;
  deletions: number;
  insertions: number;
}

export function tokenizeForQuality(text: string): string[] {
  return text.normalize("NFKC").toLocaleLowerCase("es").match(/[\p{L}\p{N}]+/gu) ?? [];
}

export function wordErrorRate(reference: string, hypothesis: string): WerResult {
  const expected = tokenizeForQuality(reference);
  const actual = tokenizeForQuality(hypothesis);
  const rows: EditCell[][] = Array.from({ length: expected.length + 1 }, () => []);
  rows[0]![0] = { cost: 0, substitutions: 0, deletions: 0, insertions: 0 };
  for (let row = 1; row <= expected.length; row += 1) {
    rows[row]![0] = { cost: row, substitutions: 0, deletions: row, insertions: 0 };
  }
  for (let column = 1; column <= actual.length; column += 1) {
    rows[0]![column] = { cost: column, substitutions: 0, deletions: 0, insertions: column };
  }
  for (let row = 1; row <= expected.length; row += 1) {
    for (let column = 1; column <= actual.length; column += 1) {
      const same = expected[row - 1] === actual[column - 1];
      const diagonal = rows[row - 1]![column - 1]!;
      const deletion = rows[row - 1]![column]!;
      const insertion = rows[row]![column - 1]!;
      const options: EditCell[] = [
        same ? { ...diagonal } : { ...diagonal, cost: diagonal.cost + 1, substitutions: diagonal.substitutions + 1 },
        { ...deletion, cost: deletion.cost + 1, deletions: deletion.deletions + 1 },
        { ...insertion, cost: insertion.cost + 1, insertions: insertion.insertions + 1 }
      ];
      rows[row]![column] = options.sort((a, b) => a.cost - b.cost || a.substitutions - b.substitutions)[0]!;
    }
  }
  const final = rows[expected.length]![actual.length]!;
  return { ...final, wer: expected.length === 0 ? (actual.length === 0 ? 0 : 1) : final.cost / expected.length, referenceWords: expected.length };
}

function overlapsSpeech(word: WordTiming, interval: VadInterval, toleranceMs: number): boolean {
  return word.endMs >= interval.startMs - toleranceMs && word.startMs <= interval.endMs + toleranceMs;
}

/**
 * Cuánto puede alejarse una palabra del habla detectada antes de contarla fuera.
 *
 * Se exporta porque hay un segundo consumidor —las pistas editoriales de P1-03— y con el número
 * escrito dos veces bastaba con que alguien afinara uno para que el banco de pruebas y el estudio
 * dieran respuestas distintas a la misma pregunta sobre el mismo archivo.
 */
export const SPEECH_TOLERANCE_MS = 150;

export function wordsOutsideSpeech(
  words: WordTiming[],
  intervals: VadInterval[],
  toleranceMs = SPEECH_TOLERANCE_MS
): WordTiming[] {
  return words.filter((word) => !intervals.some((interval) => overlapsSpeech(word, interval, toleranceMs)));
}

export function meanMatchingWordStartDeviation(first: WordTiming[], second: WordTiming[]): number | null {
  const queues = new Map<string, WordTiming[]>();
  for (const word of second) {
    const token = tokenizeForQuality(word.text)[0];
    if (!token) continue;
    const queue = queues.get(token) ?? [];
    queue.push(word);
    queues.set(token, queue);
  }
  const deviations: number[] = [];
  for (const word of first) {
    const token = tokenizeForQuality(word.text)[0];
    if (!token) continue;
    const queue = queues.get(token);
    const match = queue?.shift();
    if (match) deviations.push(Math.abs(word.startMs - match.startMs));
  }
  return deviations.length > 0 ? deviations.reduce((sum, value) => sum + value, 0) / deviations.length : null;
}

export interface ProviderBenchmark {
  provider: string;
  elapsedMs: number;
  realtimeFactor: number;
  peakVramMiB: number | null;
  estimatedCostUsd: number;
  wordCount: number;
  cueCount: number;
  qaWarningCount: number;
  wordsOutsideSpeech: number | null;
  wer: WerResult | null;
  stages: TranscriptionResult["metrics"]["stages"];
}

export interface BenchmarkReport {
  schemaVersion: 1;
  createdAt: string;
  source: {
    path: string;
    audioTrackOrdinal: number;
    audioChannelIndex: number | null;
    startSeconds: number;
    durationSeconds: number;
    locale: string;
  };
  /**
   * Retrato de los parámetros con los que se compuso.
   *
   * Incluye `minGapMs` porque dos ejecuciones con separaciones distintas producen SRT distintos: sin
   * él, el informe dejaba de describir el archivo que lo acompaña y dos informes eran indistinguibles.
   */
  subtitleConfig: Pick<SubtitleConfig, "maxCharactersPerLine" | "maxLines" | "minDurationMs" | "maxDurationMs" | "maxCharactersPerSecond" | "minGapMs">;
  referenceProvided: boolean;
  providers: ProviderBenchmark[];
  comparison: {
    transcriptAgreementWer: number | null;
    meanMatchingWordStartDeviationMs: number | null;
  };
  gate: {
    tenMinuteSliceCompleted: boolean;
    longFormCompleted: boolean;
    allSrtValid: boolean;
    localUnder7500MiB: boolean | null;
  };
}

export interface BenchmarkInput {
  sourcePath: string;
  audioTrackOrdinal: number;
  audioChannelIndex?: number | null;
  startSeconds: number;
  durationSeconds: number;
  locale: string;
  subtitleConfig: SubtitleConfig;
  referenceText?: string;
  entries: Array<{ result: TranscriptionResult; composition: CompositionResult }>;
}

export function buildBenchmarkReport(input: BenchmarkInput): BenchmarkReport {
  const speechIntervals = input.entries.find((entry) => entry.result.provider === "local")?.result.speechIntervals;
  const providers = input.entries.map(({ result, composition }): ProviderBenchmark => ({
    provider: result.provider,
    elapsedMs: result.metrics.elapsedMs,
    realtimeFactor: result.metrics.elapsedMs > 0 ? input.durationSeconds * 1_000 / result.metrics.elapsedMs : 0,
    peakVramMiB: result.metrics.peakVramMiB,
    estimatedCostUsd: result.metrics.estimatedCostUsd,
    wordCount: result.words.length,
    cueCount: composition.cues.length,
    qaWarningCount: composition.warnings.length,
    wordsOutsideSpeech: speechIntervals ? wordsOutsideSpeech(result.words, speechIntervals).length : null,
    wer: input.referenceText === undefined ? null : wordErrorRate(input.referenceText, result.text),
    stages: result.metrics.stages
  }));
  const first = input.entries[0]?.result;
  const second = input.entries[1]?.result;
  const local = providers.find((provider) => provider.provider === "local");
  return {
    schemaVersion: 1,
    createdAt: new Date().toISOString(),
    source: {
      path: input.sourcePath,
      audioTrackOrdinal: input.audioTrackOrdinal,
      audioChannelIndex: input.audioChannelIndex ?? null,
      startSeconds: input.startSeconds,
      durationSeconds: input.durationSeconds,
      locale: input.locale
    },
    subtitleConfig: {
      maxCharactersPerLine: input.subtitleConfig.maxCharactersPerLine,
      maxLines: input.subtitleConfig.maxLines,
      minDurationMs: input.subtitleConfig.minDurationMs,
      maxDurationMs: input.subtitleConfig.maxDurationMs,
      maxCharactersPerSecond: input.subtitleConfig.maxCharactersPerSecond,
      minGapMs: input.subtitleConfig.minGapMs
    },
    referenceProvided: input.referenceText !== undefined,
    providers,
    comparison: {
      transcriptAgreementWer: first && second ? wordErrorRate(first.text, second.text).wer : null,
      meanMatchingWordStartDeviationMs: first && second ? meanMatchingWordStartDeviation(first.words, second.words) : null
    },
    gate: {
      tenMinuteSliceCompleted: input.durationSeconds === 600 && providers.length >= 1,
      longFormCompleted: input.durationSeconds >= 3_600 && providers.length >= 1,
      // La lista vive en `subtitle-core`: enumerarla aquí a mano fue lo que dejó al QA propio ciego a
      // `short_gap`, o sea justo a la regla que este informe debía vigilar.
      allSrtValid: input.entries.every((entry) =>
        !entry.composition.warnings.some((warning) => DELIVERY_BLOCKING_WARNING_CODES.includes(warning.code))
      ),
      localUnder7500MiB: local?.peakVramMiB === null || local?.peakVramMiB === undefined ? null : local.peakVramMiB < 7_500
    }
  };
}

function formatMaybe(value: number | null, digits = 2): string {
  return value === null ? "no medido" : value.toFixed(digits);
}

export function benchmarkMarkdown(report: BenchmarkReport): string {
  const rows = report.providers.map((provider) => [
    provider.provider,
    `${(provider.elapsedMs / 1_000).toFixed(1)} s`,
    `${provider.realtimeFactor.toFixed(2)}x`,
    provider.peakVramMiB === null ? "N/A" : `${provider.peakVramMiB.toFixed(0)} MiB`,
    `$${provider.estimatedCostUsd.toFixed(4)}`,
    provider.wer ? `${(provider.wer.wer * 100).toFixed(2)}%` : "no medido",
    provider.wordsOutsideSpeech === null ? "no medido" : String(provider.wordsOutsideSpeech),
    String(provider.qaWarningCount)
  ].join(" | "));
  return `# Informe de benchmark Sincro Studio

Generado: ${report.createdAt}

Pista: ${report.source.audioTrackOrdinal} · canal: ${report.source.audioChannelIndex === null ? "mezcla" : report.source.audioChannelIndex + 1} · corte: ${report.source.startSeconds}s–${report.source.startSeconds + report.source.durationSeconds}s · idioma: ${report.source.locale} · ${report.subtitleConfig.maxCharactersPerLine} caracteres/línea · separación mínima: ${report.subtitleConfig.minGapMs} ms

Motor | Tiempo | RTFx | Pico VRAM | Coste estimado | WER | Palabras fuera de voz | Avisos SRT
--- | ---: | ---: | ---: | ---: | ---: | ---: | ---:
${rows.join("\n")}

- Referencia humana: ${report.referenceProvided ? "sí" : "no; WER no medido"}.
- Acuerdo textual entre motores (WER direccional): ${formatMaybe(report.comparison.transcriptAgreementWer === null ? null : report.comparison.transcriptAgreementWer * 100)}%.
- Desviación media de inicio para palabras coincidentes: ${formatMaybe(report.comparison.meanMatchingWordStartDeviationMs, 0)} ms.
- Slice completo de diez minutos: ${report.gate.tenMinuteSliceCompleted ? "sí" : "no"}.
- Trabajo largo de una hora o más: ${report.gate.longFormCompleted ? "sí" : "no"}.
- SRT estructuralmente válidos: ${report.gate.allSrtValid ? "sí" : "no"}.
- Local por debajo de 7.5 GiB: ${report.gate.localUnder7500MiB === null ? "no medido" : report.gate.localUnder7500MiB ? "sí" : "no"}.

El coste de Azure es una estimación con tarifa configurable. “Palabras fuera de voz” usa VAD como señal de revisión, no como veredicto de alucinación.
`;
}

export async function writeBenchmarkReport(directory: string, report: BenchmarkReport): Promise<void> {
  await mkdir(directory, { recursive: true });
  await Promise.all([
    writeFile(join(directory, "benchmark.json"), `${JSON.stringify(report, null, 2)}\n`, "utf8"),
    writeFile(join(directory, "benchmark.md"), benchmarkMarkdown(report), "utf8")
  ]);
}
