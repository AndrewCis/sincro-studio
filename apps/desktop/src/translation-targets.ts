import {
  isLocalTranslationProfile,
  isTranslationLanguage,
  type LocalTranslationProfile,
  type TranslationLanguage
} from "../../../packages/translation-core/src/index.js";

/**
 * Los idiomas de un trabajo y lo que salió de cada uno, en un solo sitio (P1-05).
 *
 * ## Por qué existe este archivo
 *
 * Un trabajo encolado ayer tiene que seguir corriendo hoy, y un resultado guardado ayer tiene que
 * seguir viéndose (invariante 10). La cola guarda la petición y el resultado como JSON —`job-store`
 * hace `JSON.parse(row.request_json)`—, así que **la compatibilidad no vive en una migración de
 * SQLite sino aquí**, en la lectura: lo que se guardó ayer con un solo idioma se lee hoy como una
 * lista de uno, y lo que se guarde hoy con cinco se sigue leyendo mañana.
 *
 * La regla es la misma que este repositorio ya aplica con `minGapMode` («ausente significa el
 * comportamiento anterior a los modos»):
 *
 * - **Los campos en singular se quedan y significan lo de siempre.** No se borran ni se renombran.
 * - **Los nuevos van en plural y son opcionales.** Ausente significa «lo que diga el singular».
 * - **Una única función normaliza** las dos formas. Si hubiera dos sitios que deciden esto, un día
 *   darían respuestas distintas y el trabajo se ejecutaría con unos idiomas y se mostraría con
 *   otros.
 */

/**
 * Cuántos idiomas se admiten en un mismo trabajo.
 *
 * No es un capricho: cada idioma es una pasada completa del modelo sobre todos los cues, así que un
 * video de noventa minutos por ocho idiomas ya es una noche entera de acelerador. Sin tope, la
 * interfaz deja pedir algo que parece gratis y no lo es.
 *
 * El recorte es **por el final**: los primeros de la lista son los que el usuario puso primero, o
 * sea los que más le importan, y son los que sobreviven.
 */
export const MAXIMUM_TRANSLATION_TARGETS = 8;

/**
 * Los idiomas de un trabajo, vengan en la forma que vengan. **Función pura y única.**
 *
 * Acepta la forma nueva (`translationTargets`) y la vieja (`translationTarget`), quita repetidos
 * conservando el orden en que los pidió el usuario, y recorta al tope.
 *
 * ## Las decisiones que toma, y por qué
 *
 * **Con las dos formas presentes manda la nueva.** Quien escribe la lista sabe de la lista; el
 * singular que la acompaña es el compatible que se rellena solo.
 *
 * **Una lista vacía da un resultado vacío: no cae al singular.** «Ausente» y «vacía» son cosas
 * distintas y el código tiene que distinguirlas. Ausente es «no me consta», que es lo que trae un
 * trabajo encolado antes de P1-05 y por eso ahí sí manda el singular. Vacía es una decisión
 * explícita de no traducir, y si cayera al singular habría trabajos que traducen a un idioma que la
 * persona quitó de la lista.
 *
 * **Una lista que no es lista —un texto, un número, un objeto— se trata como ausente, no como
 * vacía.** Un valor corrupto no es una decisión de nadie, y entre perder el singular y conservarlo,
 * lo que no puede pasar es perder trabajo.
 *
 * **El orden lo pone el usuario y se respeta**: se traduce en el orden en que eligió los idiomas,
 * así que si cancela a la mitad se lleva hechos los que más le importaban. Nada de alfabético ni de
 * dejar que un `Set` decida el orden.
 *
 * **Un idioma que no existe se cae fuera, sin lanzar.** Un trabajo encolado por una versión futura
 * —o un JSON tocado a mano— no puede tumbar la cola de nadie al leerse.
 */
export function translationTargetsOf(
  request: { translationTarget?: unknown; translationTargets?: unknown }
): TranslationLanguage[] {
  // La petición sale de un JSON de la cola o del puente: puede llegar cualquier cosa, incluido nada.
  if (!request || typeof request !== "object") return [];
  const declared: unknown[] = Array.isArray(request.translationTargets)
    ? request.translationTargets
    : [request.translationTarget];
  const targets: TranslationLanguage[] = [];
  const seen = new Set<TranslationLanguage>();
  for (const language of declared) {
    if (!isTranslationLanguage(language) || seen.has(language)) continue;
    seen.add(language);
    targets.push(language);
    // El tope se cuenta sobre idiomas distintos: repetir «es» tres veces no gasta tres plazas.
    if (targets.length === MAXIMUM_TRANSLATION_TARGETS) break;
  }
  return targets;
}

/** Lo que salió —o no salió— de traducir a un idioma. */
export interface TranslationOutcome {
  targetLanguage: TranslationLanguage;
  srtPath: string | null;
  textPath: string | null;
  elapsedMs: number;
  model: string | null;
  profile: LocalTranslationProfile | null;
  fallbackReason: string | null;
  /**
   * Por qué este idioma no salió, con un código de `errors.ts`, o `null` si salió bien.
   *
   * Es el campo del criterio de aceptación: **fallar un idioma no puede borrar los demás**, así que
   * un fallo por idioma vuelve aquí y no como excepción del trabajo entero.
   */
  failure: string | null;
}

/**
 * Los campos en singular del resultado, tal como los lee todo lo que existía antes de P1-05.
 *
 * Se declaran aquí y no se toman de `DesktopJobResult` para no cruzar los dos archivos: `contracts`
 * ya importa de éste el tipo del plural, y hacerlo en los dos sentidos ata dos archivos que no
 * tienen por qué estarlo. Los nombres y los tipos son los mismos a propósito, así que el objeto
 * entra en el resultado con un `...` y sin conversiones.
 */
export interface SingularTranslationFields {
  translatedSrtPath: string | null;
  translatedTextPath: string | null;
  translationTarget: TranslationLanguage | null;
  translationElapsedMs: number;
  translationModel: string | null;
  translationProfile: LocalTranslationProfile | null;
  translationFallbackReason: string | null;
}

/**
 * La primera traducción que salió bien, o `null` si no salió ninguna.
 *
 * «Salió bien» es `failure === null` y nada más. No se exige que haya un `.srt`: con
 * `outputFormat: "text"` no se escribe ninguno y esa traducción está igual de completa.
 *
 * Es «la primera que salió bien», no «la primera»: con `["de" falló, "fr" bien]` el resultado es
 * `fr`. Devolver la primera a secas pondría en los campos en singular un idioma sin archivos, y
 * quien los lee —la interfaz vieja, el puente NLE, la exportación— enseñaría una traducción que no
 * existe.
 */
export function firstSuccessfulTranslation(
  outcomes: readonly TranslationOutcome[]
): TranslationOutcome | null {
  return outcomes.find((outcome) => outcome.failure === null) ?? null;
}

/**
 * Deriva los campos en singular del resultado desde la lista por idioma.
 *
 * Es la mitad de la compatibilidad que mira hacia adelante: el trabajo produce N traducciones y
 * todo lo que hoy lee `translatedSrtPath` o `translationTarget` sigue funcionando sin enterarse de
 * que hubo más de una.
 *
 * Sin ninguna traducción buena, el singular queda **vacío y no lleno con la primera fallida**: un
 * lector antiguo no sabe de fallos por idioma y un `translationTarget` con valor significa para él
 * «aquí hay una traducción». El motivo del fallo viaja en `translations[].failure`, que es donde lo
 * busca quien sí sabe leerlo.
 *
 * `translationFallbackReason` tampoco se rellena en ese caso: significa «tradujo, pero con un modelo
 * más pequeño», que es otra cosa que «no tradujo».
 */
export function singularTranslationFields(
  outcomes: readonly TranslationOutcome[]
): SingularTranslationFields {
  const chosen = firstSuccessfulTranslation(outcomes);
  if (!chosen) {
    // Los mismos valores que dejaba `local-job` cuando no se pidió traducción: cero, no el tiempo
    // gastado en los intentos. El campo dice cuánto tardó la traducción que se entrega, y no se
    // entrega ninguna.
    return {
      translatedSrtPath: null,
      translatedTextPath: null,
      translationTarget: null,
      translationElapsedMs: 0,
      translationModel: null,
      translationProfile: null,
      translationFallbackReason: null
    };
  }
  return {
    translatedSrtPath: chosen.srtPath,
    translatedTextPath: chosen.textPath,
    translationTarget: chosen.targetLanguage,
    translationElapsedMs: chosen.elapsedMs,
    translationModel: chosen.model,
    translationProfile: chosen.profile,
    translationFallbackReason: chosen.fallbackReason
  };
}

function textOrNull(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function millisecondsOrZero(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : 0;
}

/**
 * Una entrada de la lista guardada, o `null` si no se puede leer.
 *
 * Un idioma que este programa no conoce se descarta entero: sin `targetLanguage` la entrada no dice
 * nada útil y no hay dónde poner sus archivos. El resto de campos se saneen porque vienen de un JSON
 * en disco, y un `elapsedMs` con un texto dentro no puede hacer que la cola deje de abrirse.
 */
function translationOutcomeFrom(value: unknown): TranslationOutcome | null {
  if (!value || typeof value !== "object") return null;
  const entry = value as Record<string, unknown>;
  if (!isTranslationLanguage(entry.targetLanguage)) return null;
  return {
    targetLanguage: entry.targetLanguage,
    srtPath: textOrNull(entry.srtPath),
    textPath: textOrNull(entry.textPath),
    elapsedMs: millisecondsOrZero(entry.elapsedMs),
    model: textOrNull(entry.model),
    profile: isLocalTranslationProfile(entry.profile) ? entry.profile : null,
    fallbackReason: textOrNull(entry.fallbackReason),
    // Cualquier texto cuenta como fallo, aunque el código no esté en `errors.ts`. Un código que esta
    // versión no conoce sigue significando «este idioma no salió»; tratarlo como `null` haría pasar
    // por buena una traducción que no existe y `firstSuccessfulTranslation` la elegiría.
    failure: textOrNull(entry.failure)
  };
}

/**
 * La lista por idioma de un resultado, venga en la forma que venga. **Función pura y única.**
 *
 * Es la otra mitad de la compatibilidad, la que mira hacia atrás: un resultado guardado antes de
 * P1-05 no trae la lista, y de sus campos en singular se deriva una de un solo elemento para que la
 * interfaz nueva no tenga que preguntarse de qué época es cada fila de la cola.
 *
 * Igual que en la petición, **una lista presente y vacía se respeta**: significa que ese trabajo no
 * tradujo nada, y caer al singular ahí sería inventarse una traducción.
 *
 * A esa entrada derivada se le pone `failure: null` porque antes de P1-05 un fallo de traducción
 * tumbaba el trabajo entero y no dejaba resultado que guardar: si hay un resultado viejo con idioma
 * de destino, esa traducción salió.
 *
 * Aquí **no se aplica el tope** ni se quitan repetidos. El tope limita lo que se pide, no lo que ya
 * ocurrió: recortar la lista escondería archivos que están en el disco del usuario.
 */
export function translationOutcomesOf(result: {
  translations?: unknown;
  translatedSrtPath?: unknown;
  translatedTextPath?: unknown;
  translationTarget?: unknown;
  translationElapsedMs?: unknown;
  translationModel?: unknown;
  translationProfile?: unknown;
  translationFallbackReason?: unknown;
}): TranslationOutcome[] {
  if (!result || typeof result !== "object") return [];
  if (Array.isArray(result.translations)) {
    const outcomes: TranslationOutcome[] = [];
    for (const entry of result.translations) {
      const outcome = translationOutcomeFrom(entry);
      if (outcome) outcomes.push(outcome);
    }
    return outcomes;
  }
  if (!isTranslationLanguage(result.translationTarget)) return [];
  return [{
    targetLanguage: result.translationTarget,
    srtPath: textOrNull(result.translatedSrtPath),
    textPath: textOrNull(result.translatedTextPath),
    elapsedMs: millisecondsOrZero(result.translationElapsedMs),
    model: textOrNull(result.translationModel),
    profile: isLocalTranslationProfile(result.translationProfile) ? result.translationProfile : null,
    fallbackReason: textOrNull(result.translationFallbackReason),
    failure: null
  }];
}
