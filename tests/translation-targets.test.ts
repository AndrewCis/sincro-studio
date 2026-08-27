import assert from "node:assert/strict";
import test from "node:test";
import type { DesktopJobResult } from "../apps/desktop/src/contracts.js";
import {
  firstSuccessfulTranslation,
  MAXIMUM_TRANSLATION_TARGETS,
  singularTranslationFields,
  translationOutcomesOf,
  translationTargetsOf,
  type TranslationOutcome
} from "../apps/desktop/src/translation-targets.js";

/**
 * Lo que se prueba aquí no es que la función ordene una lista: es que **un trabajo encolado ayer
 * siga corriendo hoy y un resultado guardado ayer siga viéndose** (invariante 10). La cola guarda
 * petición y resultado como JSON, así que todo lo que llega a estas funciones puede venir de una
 * versión anterior —o de una posterior, o de un archivo tocado a mano— y nada de eso puede tumbar
 * la cola de nadie.
 */

/** Un resultado por idioma completo, para que cada prueba escriba sólo lo que le importa. */
function outcome(partial: Partial<TranslationOutcome> & Pick<TranslationOutcome, "targetLanguage">): TranslationOutcome {
  return {
    srtPath: `salida.${partial.targetLanguage}.srt`,
    textPath: `salida.${partial.targetLanguage}.txt`,
    elapsedMs: 1_000,
    model: "modelo-de-prueba",
    profile: "quality",
    fallbackReason: null,
    failure: null,
    ...partial
  };
}

test("con las dos formas presentes manda la nueva", () => {
  assert.deepEqual(
    translationTargetsOf({ translationTarget: "en", translationTargets: ["fr", "de"] }),
    ["fr", "de"]
  );
});

test("una lista vacía es no traducir, y no cae al singular", () => {
  // «Ausente» es «no me consta» y «vacía» es una decisión: si cayera al singular, un trabajo
  // traduciría a un idioma que la persona quitó de la lista.
  assert.deepEqual(translationTargetsOf({ translationTarget: "en", translationTargets: [] }), []);
});

test("un trabajo encolado antes de P1-05 sigue traduciendo a su idioma", () => {
  assert.deepEqual(translationTargetsOf({ translationTarget: "en" }), ["en"]);
  assert.deepEqual(translationTargetsOf({ translationTarget: "en", translationTargets: undefined }), ["en"]);
  assert.deepEqual(translationTargetsOf({ translationTarget: null }), []);
  assert.deepEqual(translationTargetsOf({}), []);
});

test("los repetidos se van conservando el orden que pidió el usuario", () => {
  // Ni alfabético ni el que le dé la gana a un Set: se traduce en el orden en que los eligió, para
  // que cancelar a la mitad deje hechos los que más le importaban.
  assert.deepEqual(
    translationTargetsOf({ translationTargets: ["pt", "es", "pt", "en", "es"] }),
    ["pt", "es", "en"]
  );
});

test("un idioma que no existe se cae fuera sin lanzar", () => {
  // Un trabajo encolado por una versión futura no puede tumbar la cola al leerse.
  assert.deepEqual(
    translationTargetsOf({ translationTargets: ["es", "klingon", "xx", "fr"] }),
    ["es", "fr"]
  );
  assert.deepEqual(translationTargetsOf({ translationTarget: "klingon" }), []);
});

test("el tope recorta por el final y los repetidos no gastan plaza", () => {
  const pedidos = ["es", "en", "fr", "de", "it", "pt", "ja", "ko", "zh"];
  const recortado = translationTargetsOf({ translationTargets: pedidos });
  assert.equal(recortado.length, MAXIMUM_TRANSLATION_TARGETS);
  assert.deepEqual(recortado, pedidos.slice(0, MAXIMUM_TRANSLATION_TARGETS));
  assert.deepEqual(
    translationTargetsOf({ translationTargets: ["es", "es", "es", "en"] }),
    ["es", "en"]
  );
});

test("una petición imposible devuelve lista vacía en vez de romperse", () => {
  const imposibles: unknown[] = [
    null,
    undefined,
    "es",
    42,
    { translationTargets: "es,fr" },
    { translationTargets: 7 },
    { translationTargets: null },
    { translationTargets: { 0: "es" } },
    { translationTargets: [1, 2, 3] },
    { translationTargets: [{ code: "es" }, ["fr"], null, undefined] },
    { translationTarget: ["es"] },
    { translationTarget: 5 }
  ];
  for (const entrada of imposibles) {
    const objetivos = translationTargetsOf(entrada as { translationTarget?: unknown });
    assert.deepEqual(objetivos, [], JSON.stringify(entrada ?? null));
  }
});

test("una lista corrupta se trata como ausente y conserva el singular", () => {
  // Un valor que no es lista no es la decisión de nadie: entre perder el singular y conservarlo, lo
  // que no puede pasar es perder trabajo ya encolado.
  assert.deepEqual(translationTargetsOf({ translationTarget: "en", translationTargets: "fr" }), ["en"]);
  assert.deepEqual(translationTargetsOf({ translationTarget: "en", translationTargets: null }), ["en"]);
});

test("el singular toma la traducción que salió bien, no la primera de la lista", () => {
  const campos = singularTranslationFields([
    outcome({ targetLanguage: "de", srtPath: null, textPath: null, model: null, profile: null, failure: "translation_oom" }),
    outcome({ targetLanguage: "fr", elapsedMs: 4_200, fallbackReason: "modelo_menor" })
  ]);
  assert.equal(campos.translationTarget, "fr");
  assert.equal(campos.translatedSrtPath, "salida.fr.srt");
  assert.equal(campos.translatedTextPath, "salida.fr.txt");
  assert.equal(campos.translationElapsedMs, 4_200);
  assert.equal(campos.translationModel, "modelo-de-prueba");
  assert.equal(campos.translationProfile, "quality");
  assert.equal(campos.translationFallbackReason, "modelo_menor");
});

test("con todos los idiomas fallidos el singular queda vacío, no con el primero", () => {
  // Un lector antiguo no sabe de fallos por idioma: un `translationTarget` con valor significa para
  // él «aquí hay una traducción», y enseñaría una que no existe.
  const campos = singularTranslationFields([
    outcome({ targetLanguage: "de", srtPath: null, textPath: null, failure: "translation_oom" }),
    outcome({ targetLanguage: "fr", srtPath: null, textPath: null, failure: "worker_failed" })
  ]);
  assert.equal(campos.translationTarget, null);
  assert.equal(campos.translatedSrtPath, null);
  assert.equal(campos.translatedTextPath, null);
  assert.equal(campos.translationElapsedMs, 0);
  assert.equal(campos.translationModel, null);
  assert.equal(campos.translationProfile, null);
  assert.equal(campos.translationFallbackReason, null);
  assert.equal(firstSuccessfulTranslation([]), null);
});

/** Los campos en singular que el resultado ya tenía antes de P1-05 y que nadie puede dejar de leer. */
type CamposEnSingularDelResultado = Pick<
  DesktopJobResult,
  | "translatedSrtPath"
  | "translatedTextPath"
  | "translationTarget"
  | "translationElapsedMs"
  | "translationModel"
  | "translationProfile"
  | "translationFallbackReason"
>;

test("los campos derivados entran en el resultado sin conversiones", () => {
  // La asignación es la prueba: si alguien renombra o cambia el tipo de un campo en singular, esto
  // deja de compilar en vez de dejar el resultado a medio rellenar sin que nadie se entere.
  const campos: CamposEnSingularDelResultado = singularTranslationFields([outcome({ targetLanguage: "es" })]);
  assert.equal(campos.translationTarget, "es");
});

test("sin `.srt` la traducción sigue siendo buena", () => {
  // Con `outputFormat: "text"` no se escribe ninguno y esa traducción está completa igual.
  const solotexto = outcome({ targetLanguage: "es", srtPath: null });
  assert.equal(firstSuccessfulTranslation([solotexto]), solotexto);
  assert.equal(singularTranslationFields([solotexto]).translationTarget, "es");
});

test("un resultado guardado antes de P1-05 se lee como una lista de un idioma", () => {
  const antiguo = {
    translatedSrtPath: "C:/salida/local.en.srt",
    translatedTextPath: "C:/salida/local.en.txt",
    translationTarget: "en",
    translationElapsedMs: 9_500,
    translationModel: "modelo-viejo",
    translationProfile: "fast",
    translationFallbackReason: null
  };
  assert.deepEqual(translationOutcomesOf(antiguo), [{
    targetLanguage: "en",
    srtPath: "C:/salida/local.en.srt",
    textPath: "C:/salida/local.en.txt",
    elapsedMs: 9_500,
    model: "modelo-viejo",
    profile: "fast",
    fallbackReason: null,
    // Antes de P1-05 un fallo tumbaba el trabajo entero y no dejaba resultado: si hay resultado con
    // idioma de destino, esa traducción salió.
    failure: null
  }]);
  // Ida y vuelta: lo que se derivó de los campos en singular vuelve a producirlos igual.
  assert.deepEqual(singularTranslationFields(translationOutcomesOf(antiguo)), {
    translatedSrtPath: "C:/salida/local.en.srt",
    translatedTextPath: "C:/salida/local.en.txt",
    translationTarget: "en",
    translationElapsedMs: 9_500,
    translationModel: "modelo-viejo",
    translationProfile: "fast",
    translationFallbackReason: null
  });
});

test("un resultado sin traducción no se inventa ninguna", () => {
  assert.deepEqual(translationOutcomesOf({ translationTarget: null, translationElapsedMs: 0 }), []);
  assert.deepEqual(translationOutcomesOf({}), []);
  assert.deepEqual(translationOutcomesOf(null as unknown as { translations?: unknown }), []);
  // Presente y vacía se respeta: ese trabajo no tradujo, y caer al singular sería inventárselo.
  assert.deepEqual(translationOutcomesOf({ translations: [], translationTarget: "en" }), []);
});

test("la lista guardada manda sobre los campos en singular y se sanea al leerla", () => {
  const guardado = {
    translationTarget: "en",
    translationElapsedMs: 9_500,
    translations: [
      { targetLanguage: "fr", srtPath: "salida.fr.srt", textPath: null, elapsedMs: 3_000, model: "m", profile: "quality", fallbackReason: null, failure: null },
      // Idioma que esta versión no conoce: se descarta la entrada entera en vez de romper la lectura.
      { targetLanguage: "klingon", srtPath: "salida.tlh.srt", failure: null },
      // Campos corruptos: un `elapsedMs` con texto dentro no puede impedir que la cola se abra.
      { targetLanguage: "de", srtPath: 12, textPath: "", elapsedMs: "mucho", model: null, profile: "inventado", fallbackReason: 0, failure: "translation_oom" },
      null,
      "de"
    ]
  };
  assert.deepEqual(translationOutcomesOf(guardado), [
    { targetLanguage: "fr", srtPath: "salida.fr.srt", textPath: null, elapsedMs: 3_000, model: "m", profile: "quality", fallbackReason: null, failure: null },
    { targetLanguage: "de", srtPath: null, textPath: null, elapsedMs: 0, model: null, profile: null, fallbackReason: null, failure: "translation_oom" }
  ]);
});

test("un código de fallo desconocido sigue contando como fallo", () => {
  // Tratarlo como «salió bien» pondría en los campos en singular un idioma sin archivos.
  const leido = translationOutcomesOf({
    translations: [{ targetLanguage: "de", srtPath: null, textPath: null, elapsedMs: 10, model: null, profile: null, fallbackReason: null, failure: "codigo_de_una_version_futura" }]
  });
  assert.equal(firstSuccessfulTranslation(leido), null);
  assert.equal(singularTranslationFields(leido).translationTarget, null);
});

test("el tope no recorta lo que ya ocurrió", () => {
  // Limita lo que se pide, no lo que está en el disco del usuario.
  const idiomas = ["es", "en", "fr", "de", "it", "pt", "ja", "ko", "zh"];
  const guardado = { translations: idiomas.map((idioma) => outcome({ targetLanguage: idioma as TranslationOutcome["targetLanguage"] })) };
  assert.equal(translationOutcomesOf(guardado).length, idiomas.length);
});
