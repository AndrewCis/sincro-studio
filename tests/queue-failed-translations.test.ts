import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import {
  createExportQueueItem,
  hasFailedTranslations,
  queueItemsWithFailedTranslations,
  requeueFailedTranslations,
  type ExportQueueItem
} from "../apps/ui/src/queue.js";
import type { DesktopJobResult, DesktopMediaInspection, StartLocalJobRequest } from "../apps/desktop/src/contracts.js";

/**
 * Un trabajo terminado al que le faltan traducciones.
 *
 * ## Qué se decide aquí, y por qué no es un estado de la cola
 *
 * Cuando la transcripción sale y las traducciones no, el trabajo **está completo**: el SRT del
 * original se escribió y se puede abrir y revisar. Hacerlo fallar habría sido peor de lo que parece
 * —la exportación corre después del trabajo, así que un fallo deja la carpeta vacía— y le quitaría
 * al usuario el archivo por el que esperó una hora.
 *
 * Pero el mismo check verde que un trabajo sin incidencias esconde la noticia, y «Quitar
 * completados» la borraba antes de que nadie la leyera. La distinción se **deriva** del resultado en
 * vez de guardarse en un sexto valor de `DesktopQueueStatus`, que costaría nueve archivos, dos
 * invariantes del almacén y una puerta de ida: una fila con el valor nuevo desaparecería en silencio
 * al leerla una versión anterior. Ver D-096.
 */

const INSPECCION = {
  path: "C:/medios/entrevista.mp4",
  filename: "entrevista.mp4",
  durationMs: 60_000,
  sizeBytes: 1_024,
  audioTracks: [],
  frameRate: null
} as unknown as DesktopMediaInspection;

const PETICION = { provider: "local", locale: "es" } as unknown as StartLocalJobRequest;

function resultado(traducciones: Array<{ targetLanguage: string; failure: string | null }>): DesktopJobResult {
  return {
    translations: traducciones.map((entrada) => ({
      targetLanguage: entrada.targetLanguage,
      srtPath: entrada.failure === null ? `C:/salida/entrevista.${entrada.targetLanguage}.srt` : null,
      textPath: null,
      elapsedMs: 100,
      model: "modelo",
      profile: null,
      fallbackReason: null,
      failure: entrada.failure
    }))
  } as unknown as DesktopJobResult;
}

function completado(id: string, result: DesktopJobResult | null): ExportQueueItem {
  return { ...createExportQueueItem(id, INSPECCION, PETICION), status: "completed", result };
}

test("un trabajo sin traducciones pedidas no cuenta como incompleto", () => {
  // Es el caso más común de todos: transcribir y nada más. Marcarlo con un aviso convertiría la cola
  // entera en una pantalla de alarmas que nadie leería.
  assert.equal(hasFailedTranslations(null), false);
  assert.equal(hasFailedTranslations(resultado([])), false);
});

test("un trabajo con todas sus traducciones no lleva aviso", () => {
  assert.equal(hasFailedTranslations(resultado([
    { targetLanguage: "en", failure: null },
    { targetLanguage: "fr", failure: null }
  ])), false);
});

test("basta con que falte una para que la fila lo diga", () => {
  // Y esto importa: con «dos de tres» el usuario tiene entrega parcial, que no es lo mismo que una
  // entrega completa aunque tenga archivos en la carpeta.
  assert.equal(hasFailedTranslations(resultado([
    { targetLanguage: "en", failure: null },
    { targetLanguage: "fr", failure: "translation_oom" },
    { targetLanguage: "de", failure: null }
  ])), true);
});

test("sólo se miran las filas completadas", () => {
  /**
   * Una fila que aún no ha corrido no puede tener traducciones fallidas, y una fallida ya lo dice
   * por su estado. Contarlas aquí duplicaría el aviso en la que falló y lo inventaría en la que no
   * ha empezado.
   */
  const items: ExportQueueItem[] = [
    { ...completado("a", resultado([{ targetLanguage: "en", failure: "translation_oom" }])), status: "pending" },
    { ...completado("b", resultado([{ targetLanguage: "en", failure: "translation_oom" }])), status: "failed" },
    completado("c", resultado([{ targetLanguage: "en", failure: "translation_oom" }]))
  ];
  assert.deepEqual(queueItemsWithFailedTranslations(items).map((item) => item.id), ["c"]);
});

test("relanzar deja pendientes sólo las afectadas, y no toca a las demás", () => {
  const items: ExportQueueItem[] = [
    completado("buena", resultado([{ targetLanguage: "en", failure: null }])),
    completado("coja", resultado([{ targetLanguage: "en", failure: "translation_oom" }])),
    { ...completado("corriendo", null), status: "running" },
    completado("sin-traduccion", resultado([]))
  ];
  const despues = requeueFailedTranslations(items);
  assert.deepEqual(despues.map((item) => item.status), ["completed", "pending", "running", "completed"]);
  // Las que no se tocan conservan su resultado, o sea sus botones de carpeta y de revisar.
  assert.ok(despues[0]?.result, "la fila buena no pierde su resultado");
  assert.ok(despues[3]?.result, "la que no pidió traducción tampoco");
});

test("la fila relanzada suelta su resultado, porque el almacén no admite otra cosa", () => {
  /**
   * `job-store.ts` valida que **sólo un trabajo completado tenga resultado**. Dejarlo puesto en una
   * fila que vuelve a `pending` haría que el guardado de la cola lanzara y la fila se perdiera.
   *
   * No es una pérdida real: los archivos siguen en el disco y lo que desaparece hasta que vuelva a
   * correr son los atajos de «abrir carpeta» y «Revisar» de esa fila. Es lo que significa volver a
   * encolar algo.
   */
  const [fila] = requeueFailedTranslations([
    completado("coja", resultado([{ targetLanguage: "en", failure: "translation_oom" }]))
  ]);
  assert.equal(fila?.status, "pending");
  assert.equal(fila?.result, null);
  assert.equal(fila?.error, "");
  assert.equal(fila?.progress, null);
});

test("«Quitar completados» ya no se lleva la fila que se dejó traducciones", async () => {
  /**
   * Ésta es la mitad del problema que la tanda resolvía, y por eso se comprueba leyendo el código:
   * el filtro vive dentro del componente y montarlo entero para esto costaría mucha más maquinaria
   * que leer la condición.
   *
   * Si alguien vuelve a `item.status !== "completed"` a secas, el aviso desaparece con un clic en un
   * botón que dice llevarse sólo lo terminado.
   */
  const fuente = await readFile(join(process.cwd(), "apps", "ui", "src", "App.tsx"), "utf8");
  const filtro = fuente.match(/function clearCompletedQueueItems\(\): void \{[\s\S]*?\n {2}\}/u);
  assert.ok(filtro, "no encuentro el limpiado de completados");
  assert.match(
    filtro[0],
    /hasFailedTranslations\(item\.result\)/u,
    "el limpiado volvió a llevarse las filas a las que les faltan traducciones"
  );
});

test("la fila incompleta se pinta distinta del exito y del fallo, en los dos temas", async () => {
  /**
   * Medido en el navegador con el CSS real, y hace falta porque el icono NO bastaba:
   * `.queue-item.completed .queue-state` es blanco sobre verde, asi que un triangulo de aviso salia
   * blanco sobre el circulo del exito. La clase de la fila mandaba sobre el icono.
   *
   * Con la clase `incomplete` el circulo es ambar: 5,9:1 en claro y 8,37:1 en oscuro, por encima del
   * 4,5:1 de AA. El icono sigue siendo el check porque el trabajo esta hecho, y quien cuenta lo que
   * falta es el texto de al lado, no el color (WCAG 1.4.1).
   */
  const css = await readFile(join(process.cwd(), "apps", "ui", "src", "styles.css"), "utf8");
  assert.match(
    css,
    /\.queue-item\.completed\.incomplete \.queue-state \{[^}]*background: #f8eeda/u,
    "la fila incompleta perdió su fondo propio y vuelve a pintarse como un éxito"
  );
  assert.match(
    css,
    /\[data-theme="dark"\] \.queue-item\.completed\.incomplete \.queue-state/u,
    "la fila incompleta no tiene regla en tema oscuro"
  );
  // Y la que destapó la medición: en oscuro, «completado» caía al neutro y quedaba idéntico a un
  // pendiente, así que la insignia no distinguía lo hecho de lo que ni ha empezado.
  assert.match(
    css,
    /\[data-theme="dark"\] \.queue-item\.completed \.queue-state/u,
    "en tema oscuro, completado vuelve a parecerse a pendiente"
  );
});
