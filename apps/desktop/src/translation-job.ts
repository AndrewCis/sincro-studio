import { errorCodeFromWorker } from "./errors.js";
import { constants } from "node:fs";
import { copyFile, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  findPythonExecutable,
  huggingFaceCacheDirectory,
  workerScriptPath
} from "../../../packages/platform-core/src/index.js";
import {
  LocalTranslationProvider,
  type LocalTranslationLanguageResult,
  type LocalTranslationResult,
  type TranslationProgress
} from "../../../packages/providers/src/index.js";
import type { CompositionResult, SubtitleConfig } from "../../../packages/subtitle-core/src/index.js";
import {
  composeTranslatedSubtitles,
  transcriptionLocaleToTranslationLanguage,
  type LocalTranslationProfile,
  type TranslationLanguage
} from "../../../packages/translation-core/src/index.js";
import type { OutputFormat } from "./contracts.js";
import type { TranslationOutcome } from "./translation-targets.js";

/**
 * Traducir un trabajo a los N idiomas que pidió el usuario (P1-05).
 *
 * ## La regla que ordena este archivo
 *
 * **Fallar un idioma no borra los demás.** Es el criterio de aceptación de la tanda, y significa que
 * aquí no se lanza por un idioma: su motivo vuelve en `TranslationOutcome.failure`, atado a él, y el
 * resto sigue. Quien pase por aquí después va a tener el instinto de propagar la excepción —es lo que
 * hacía este archivo hasta P1-05— y con eso un OOM en el cuarto idioma se llevaría por delante la
 * transcripción y los tres que ya estaban escritos en el disco.
 *
 * Sólo suben dos cosas: la **cancelación**, porque el usuario paró el trabajo entero y no hay nada
 * que entregar, y los errores de programación, que no son un resultado.
 *
 * ## Un proceso para todos los idiomas
 *
 * El modelo no depende del idioma de destino, así que una sola carga sirve para N: se le pasa la
 * lista al proveedor y él hace el bucle dentro. Hasta P1-05 eran N procesos y N cargas de un modelo
 * de 7B. De ahí que la carpeta de artefactos sea **una para todos** —el worker separa los checkpoints
 * por nombre dentro de ella— y de ahí `adoptarCheckpointsAntiguos`.
 */

/** Lo que dejó un idioma: lo que va al resultado del trabajo, y lo que sólo mira quien lo lanzó. */
export interface DesktopTranslationOutcome {
  /**
   * Tal como entra en `DesktopJobResult.translations`, sin conversiones por el camino.
   *
   * Va anidado y no aplanado a propósito: lo que el contrato promete son estos siete campos, y las
   * métricas de al lado —VRAM, avisos, glosario— son del trabajo que lanzó la traducción y no viajan
   * al renderer. Con todo en el mismo nivel, la primera prisa las metería en el contrato.
   */
  translation: TranslationOutcome;
  /** Cuántos términos del glosario se protegieron y cuántos cues hubo que rehacer sin marcas. */
  protectedTerms: number;
  retriedCues: number;
  peakVramMiB: number | null;
  cueCount: number;
  warningCount: number;
  resumedItems: number;
  /**
   * El texto del fallo, o `null`. **No cruza el puente**: al renderer va el código de `failure`, que
   * es lo que se puede traducir a los nueve idiomas.
   *
   * Existe porque el código solo no basta para diagnosticar: `translation_failed` dice «no salió» y
   * este texto dice qué contestó el motor. Acaba en el `run.json` del trabajo, junto al resto de lo
   * que hizo falta para producir esos archivos.
   */
  failureDetail: string | null;
}

export interface RunDesktopTranslationOptions {
  providerName: "local" | "azure";
  locale: string;
  /**
   * Los idiomas pedidos, en el orden en que los eligió el usuario y **ya normalizados** por
   * `translationTargetsOf`. Una lista vacía es «no se pidió traducción».
   *
   * Llega en plural y sólo en plural: cuál de las dos formas de la petición manda se decide en una
   * única función, y aceptar aquí también el singular la convertiría en dos.
   */
  targetLanguages: readonly TranslationLanguage[];
  translationProfile?: LocalTranslationProfile;
  sourceComposition: CompositionResult;
  subtitleConfig: SubtitleConfig;
  /**
   * Los términos del glosario que no se traducen. Vienen ya derivados —el `to` de cada entrada— para
   * que este módulo no tenga que saber cómo está escrito un glosario. Ver `glossaryTranslationTerms`.
   */
  protectedTerms?: string[];
  outputFormat: OutputFormat;
  forceSrt?: boolean;
  outputDirectory: string;
  workDirectory: string;
  signal?: AbortSignal;
  onProgress: (event: TranslationProgress) => void;
}

/**
 * Con qué se nombra un fallo de traducción que el motor no supo nombrar.
 *
 * **No está en `DESKTOP_ERROR_CODES`, y no por descuido.** `ErrorUiCopy` es un `Record` sobre esa
 * lista, así que declarar un código obliga a escribir su texto en los nueve idiomas en el mismo
 * cambio, y ese archivo es de la interfaz. Mientras tanto viaja como lo que ya es: una cadena que
 * significa «este idioma no salió», y la interfaz tiene que darle el mismo trato que a un código de
 * otra versión —enseñar algo, nunca una pantalla vacía—, que es una red que necesita de todos modos.
 * En cuanto la interfaz tenga sus nueve textos, esto se declara y deja de ser un caso aparte.
 */
export const TRANSLATION_FAILURE = "translation_failed";

/** Lo que se enseña de un idioma que no salió: ningún archivo, ningún tiempo y su motivo. */
function fallo(
  targetLanguage: TranslationLanguage,
  failure: string,
  detail: string | null
): DesktopTranslationOutcome {
  return {
    translation: {
      targetLanguage,
      srtPath: null,
      textPath: null,
      // Cero y no el tiempo gastado en intentarlo: el campo dice cuánto tardó la traducción que se
      // entrega, y aquí no se entrega ninguna.
      elapsedMs: 0,
      model: null,
      profile: null,
      fallbackReason: null,
      failure
    },
    protectedTerms: 0,
    retriedCues: 0,
    peakVramMiB: null,
    cueCount: 0,
    warningCount: 0,
    resumedItems: 0,
    failureDetail: detail
  };
}

/**
 * El código con el que se nombra un fallo de traducción.
 *
 * Los que el worker ya nombró se reutilizan tal cual —`translation_oom`,
 * `quantization_unavailable`—, que es la regla de D-027: dos vocabularios para la misma cosa acaban
 * divergiendo. Lo que no traiga nombre cae en `TRANSLATION_FAILURE`, y no en el más parecido: un
 * fallo desconocido disfrazado de falta de memoria manda a la persona a liberar una GPU que no tiene
 * nada que ver.
 */
function codigoDeFallo(code: string | null | undefined): string {
  return errorCodeFromWorker(code) ?? TRANSLATION_FAILURE;
}

/**
 * El checkpoint de un trabajo anterior a P1-05, adoptado en la carpeta compartida.
 *
 * Hasta P1-05 cada idioma tenía su propia carpeta —`translation/local.en`— porque cada idioma era un
 * proceso. Ahora los N idiomas comparten proceso y por tanto comparten carpeta: el worker separa los
 * checkpoints por nombre dentro de ella (`translation-checkpoint.<idioma>.json`). Su respaldo por
 * nombre no alcanza a esto, porque mira dentro de la carpeta nueva y lo de ayer está en la vieja.
 *
 * Sin esto, quien tenga a medias la traducción de una película la perdería justo al actualizar, con
 * la carpeta anterior llena y nadie mirándola. Invariante 10.
 *
 * Se **copia** y no se mueve, para que volver a la versión anterior siga encontrando su trabajo donde
 * ella lo busca; y con `COPYFILE_EXCL`, para no pisar jamás un checkpoint más nuevo. Que no haya nada
 * que adoptar es lo normal y por eso el fallo se ignora entero: es un intento, no un requisito.
 */
async function adoptarCheckpointsAntiguos(
  options: RunDesktopTranslationOptions,
  artifactDirectory: string
): Promise<void> {
  await Promise.all(options.targetLanguages.map(async (language) => {
    const anterior = join(
      options.workDirectory,
      "translation",
      `${options.providerName}.${language}`,
      "translation-checkpoint.json"
    );
    const adoptado = join(artifactDirectory, `translation-checkpoint.${language}.json`);
    try {
      await copyFile(anterior, adoptado, constants.COPYFILE_EXCL);
    } catch {
      // No había checkpoint anterior, o ya hay uno de esta versión. Las dos son normales.
    }
  }));
}

/**
 * Escribe lo que salió de un idioma: su SRT, su TXT y el archivo que acompaña la entrega.
 *
 * Los nombres no cambian con respecto a un solo idioma —`<motor>.<idioma>.srt`— porque son los que
 * `candidatePlan` espera al exportar; con N idiomas son N archivos con el mismo patrón.
 */
async function escribirTraduccion(
  options: RunDesktopTranslationOptions,
  targetLanguage: TranslationLanguage,
  sourceLanguage: TranslationLanguage,
  translated: LocalTranslationResult
): Promise<DesktopTranslationOutcome> {
  const baseName = `${options.providerName}.${targetLanguage}`;
  const srtPath = options.outputFormat === "text" && !options.forceSrt
    ? null
    : join(options.outputDirectory, `${baseName}.srt`);
  const textPath = options.outputFormat === "srt" ? null : join(options.outputDirectory, `${baseName}.txt`);
  const output = composeTranslatedSubtitles(
    options.sourceComposition,
    translated.translations,
    options.subtitleConfig
  );
  const writes: Promise<void>[] = [
    writeFile(join(options.outputDirectory, `${baseName}.translation.json`), `${JSON.stringify({
      sourceLanguage,
      targetLanguage,
      model: translated.model,
      backend: translated.backend,
      profile: translated.profile,
      fallbackReason: translated.fallbackReason,
      elapsedMs: translated.elapsedMs,
      peakVramMiB: translated.peakVramMiB,
      resumedItems: translated.resumedItems,
      sourceCueCount: options.sourceComposition.cues.length,
      translatedCueCount: output.composition.cues.length,
      // El archivo que acompaña la entrega tiene que poder responder «¿se respetaron mis términos?»
      // meses después. Un reintento alto significa que en ese par de idiomas no se respetaron.
      protectedTerms: translated.protectedTerms ?? 0,
      protectedMarks: translated.protectedMarks ?? 0,
      retriedCues: translated.retriedCues ?? 0,
      warnings: output.composition.warnings
    }, null, 2)}\n`, "utf8")
  ];
  if (srtPath) writes.push(writeFile(srtPath, output.composition.srt, "utf8"));
  if (textPath) writes.push(writeFile(textPath, output.text ? `${output.text}\n` : "", "utf8"));
  await Promise.all(writes);
  return {
    translation: {
      targetLanguage,
      srtPath,
      textPath,
      elapsedMs: translated.elapsedMs,
      model: translated.model,
      profile: translated.profile,
      fallbackReason: translated.fallbackReason,
      failure: null
    },
    protectedTerms: translated.protectedTerms ?? 0,
    retriedCues: translated.retriedCues ?? 0,
    peakVramMiB: translated.peakVramMiB,
    cueCount: output.composition.cues.length,
    warningCount: output.composition.warnings.length,
    resumedItems: translated.resumedItems,
    failureDetail: null
  };
}

/**
 * Dónde va el avance de la traducción dentro de su tramo, y qué texto lo acompaña.
 *
 * Vive aquí y no dentro de cada trabajo porque `local-job` y `azure-job` lo necesitan igual, y
 * porque así se puede probar sin GPU: el reparto del tramo entre N idiomas es aritmética, y una
 * aritmética que nadie ejercita es la que enseña «93 %» durante media hora.
 *
 * **Puede retroceder, y es preferible a mentir.** Los idiomas se agrupan por modelo, así que con
 * `["en", "af", "fr"]` se traducen primero los dos que se mandan a Hy-MT3 y después el que cae a M2M100.
 * Enseñar el idioma que se está traduciendo de verdad vale más que una barra monótona que no
 * corresponde a nada.
 *
 * La escala la pone el proveedor, que es el único que sabe cómo quedaron los grupos. Aquí sólo se
 * recorta y se le pone delante el idioma cuando hay más de uno.
 */
export function translationProgressStep(
  targetLanguages: readonly TranslationLanguage[],
  event: TranslationProgress
): { fraction: number; detail: string } {
  const texto = event.detail ?? "Traduciendo subtítulos localmente";
  if (targetLanguages.length === 0) return { fraction: 1, detail: texto };
  /**
   * La fracción llega **ya en la escala del trabajo entero** y aquí sólo se recorta.
   *
   * Antes se dividía otra vez entre el número de idiomas, y eso la dividía dos veces: el worker la
   * calcula sobre todos los idiomas de su grupo y el proveedor la lleva a la escala global. Con
   * cuatro idiomas la barra se quedaba en el 25 % teniéndolo todo hecho.
   *
   * Cargar el modelo no cuenta como progreso: es lo que pasa antes del primer cue.
   */
  const dentro = event.stage === "loading" ? 0 : Math.max(0, Math.min(1, event.fraction ?? 0));
  return {
    fraction: Math.min(1, dentro),
    // El idioma delante, como el número de bloque en la transcripción: con cuatro en marcha, «cue
    // 120/900» sin decir de cuál no informa de nada. Con uno solo sobra, y la interfaz ya lo enseña.
    // Sólo se etiqueta un idioma que de verdad se pidió: colgarle el avance a uno que el usuario
    // no eligió sería inventarle un trabajo que nadie encargó.
    detail: targetLanguages.length > 1 && event.targetLanguage && targetLanguages.includes(event.targetLanguage)
      ? `${event.targetLanguage.toUpperCase()} · ${texto}`
      : texto
  };
}

/**
 * Traduce a los idiomas pedidos y devuelve **una entrada por idioma, en el orden en que se pidieron**.
 *
 * No lanza porque un idioma falle —ver la cabecera del archivo—; sí sube la cancelación. Que el
 */
export async function runDesktopTranslations(
  options: RunDesktopTranslationOptions
): Promise<DesktopTranslationOutcome[]> {
  const languages = options.targetLanguages;
  const primary = languages[0];
  // Vacío no es un caso raro: es lo que trae cualquier trabajo que sólo transcribe.
  if (!primary) return [];
  const sourceLanguage = transcriptionLocaleToTranslationLanguage(options.locale);
  // Una carpeta para los N idiomas, porque es un solo proceso: el worker separa dentro los
  // checkpoints por idioma. Ver `adoptarCheckpointsAntiguos`.
  const artifactDirectory = join(options.workDirectory, "translation", options.providerName);
  await Promise.all([
    mkdir(artifactDirectory, { recursive: true }),
    mkdir(options.outputDirectory, { recursive: true })
  ]);
  await adoptarCheckpointsAntiguos(options, artifactDirectory);

  // El mismo arreglo que en `local-job.ts`: el intérprete y el script se buscan donde están de
  // verdad, no relativos al directorio de trabajo, que instalada la aplicación no apunta al proyecto.
  const pythonPath = await findPythonExecutable();
  if (!pythonPath) {
    /**
     * Sin motor no hay traducción posible, y aun así el trabajo no muere aquí.
     *
     * El caso real es Azure: la transcripción ya está hecha y **ya se pagó**, así que tirarla porque
     * este equipo no tiene el motor local de traducción sería cobrarle al usuario una hora de nube
     * para no darle nada. Cada idioma se lleva su motivo y la entrega sigue.
     */
    return languages.map((language) => fallo(
      language,
      "engine_missing",
      "No se encontró el motor local en este equipo. Instálalo desde Configuración → Modelos."
    ));
  }
  process.env.HF_HOME ??= huggingFaceCacheDirectory();
  const provider = new LocalTranslationProvider({
    pythonPath,
    workerPath: workerScriptPath("translator")
  });

  let translated: LocalTranslationLanguageResult[];
  try {
    translated = await provider.translateAll({
      texts: options.sourceComposition.cues.map((cue) => cue.text),
      ...(options.protectedTerms?.length ? { protectedTerms: options.protectedTerms } : {}),
      sourceLanguage,
      // El singular viaja igual que en la petición del trabajo, y por lo mismo: el proveedor lo
      // sigue leyendo y sin él una llamada anterior a la lista se quedaría sin idioma ninguno.
      targetLanguage: primary,
      targetLanguages: [...languages],
      profile: options.translationProfile ?? "auto",
      artifactDirectory,
      ...(options.signal ? { signal: options.signal } : {}),
      onProgress: options.onProgress
    });
  } catch (error: unknown) {
    // Cancelar no es «falló la traducción»: el usuario paró el trabajo entero y eso sube tal cual.
    if (options.signal?.aborted) throw error;
    // Que el proveedor no pueda ni arrancar es que fallaron todos los idiomas, no que el trabajo
    // deje de valer: lo transcrito sigue entregándose y cada idioma se lleva el mismo motivo.
    const codigo = codigoDeFallo((error as { code?: string | null } | null)?.code);
    const detalle = error instanceof Error ? error.message : String(error);
    return languages.map((language) => fallo(language, codigo, detalle));
  }

  const outcomes: DesktopTranslationOutcome[] = [];
  for (const entry of translated) {
    if (!entry.result) {
      outcomes.push(fallo(entry.targetLanguage, codigoDeFallo(entry.code), entry.error));
      continue;
    }
    try {
      outcomes.push(await escribirTraduccion(options, entry.targetLanguage, sourceLanguage, entry.result));
    } catch (error: unknown) {
      if (options.signal?.aborted) throw error;
      // Escribir es lo último que pasa y también puede fallar —disco lleno, un archivo abierto por
      // otro programa—. Ese idioma se pierde; los que ya están escritos, no.
      outcomes.push(fallo(
        entry.targetLanguage,
        TRANSLATION_FAILURE,
        error instanceof Error ? error.message : String(error)
      ));
    }
  }
  return outcomes;
}
