import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueueList } from "../apps/ui/src/QueueList.js";
import { QUEUE_UI_COPY } from "../apps/ui/src/queue-i18n.js";
import { HOME_UI_COPY } from "../apps/ui/src/home-i18n.js";
import { PRECISION_UI_COPY } from "../apps/ui/src/precision-i18n.js";
import { STUDIO_UI_COPY } from "../apps/ui/src/studio-i18n.js";
import { AUDIO_CHANNEL_UI_COPY } from "../apps/ui/src/audio-channel-i18n.js";
import { QC_UI_COPY } from "../apps/ui/src/qc-i18n.js";
import { RECORDING_UI_COPY } from "../apps/ui/src/recording-i18n.js";
import { SOURCE_UI_COPY } from "../apps/ui/src/source-i18n.js";
import { UI_COPY, UI_LANGUAGE_OPTIONS, type UiLanguage } from "../apps/ui/src/i18n.js";
import { fillQcSentence, qcStoreStatusText } from "../apps/ui/src/qc.js";
import {
  createFakeBridge,
  fakeQcProfilesSnapshot,
  fakeQueue,
  fakeStudioCues,
  installRendererGlobals
} from "./fake-bridge.js";

/**
 * P1-08 — la interfaz montada de verdad, sin navegador.
 *
 * `react-dom` es dependencia de producción, así que `renderToStaticMarkup` está aquí sin instalar
 * nada. Estas pruebas montan los componentes **reales** contra el puente falso de `fake-bridge.ts` y
 * miran el marcado que sale.
 *
 * ## Qué cubre
 *
 * Que las pantallas **se construyen sin reventar** en los nueve idiomas y con los dos temas
 * guardados, y que los textos que salen son los del idioma pedido. Es la clase de fallo que más ha
 * aparecido en este proyecto: un campo que falta en el resultado y un `toFixed` sobre `undefined`
 * que se lleva por delante el árbol entero de React, no sólo la línea que lo pide. También cubre lo
 * que la interfaz lee de `localStorage` al construirse —idioma, tema, idiomas de traducción— incluso
 * cuando lo que hay guardado está corrupto, que es el otro camino por el que una pantalla no llega
 * a pintarse.
 *
 * ## Qué NO cubre, y va escrito aquí para que nadie lea esto como más de lo que es
 *
 * - **Arrastrar y soltar.** No hay `DataTransfer` ni eventos.
 * - **Clics reales.** Ningún `onClick` se dispara: lo que se comprueba es el marcado, no el manejador.
 * - **La ventana de Electron.** No hay proceso principal, ni menús, ni pantalla completa, ni IPC.
 * - **El recorrido con el teclado en un DOM vivo.** El atrapado de foco de los diálogos (D-092) lo
 *   sigue midiendo `accessibility.test.ts` leyendo el fuente, y eso no es lo mismo que probarlo.
 * - **El diseño.** Aquí no hay CSS: que una fila se pinte ámbar y no verde lo comprueba
 *   `queue-failed-translations.test.ts` contra `styles.css`.
 *
 * Por eso **P1-08 se queda en 🧪 y no en ✅.**
 *
 * ## El límite que hay que conocer antes de ampliar esto
 *
 * `renderToStaticMarkup` **no ejecuta `useEffect`** —medido: un `useEffect` que pone el estado en 7
 * deja el marcado con el 0—. Sólo corre el cuerpo del componente y los inicializadores de
 * `useState`. Todo lo que `App` recibe por un efecto queda fuera de alcance desde aquí: la cola
 * (`loadExportQueue`), los modelos, el disco, Azure, el estado del motor y el tema, que viaja a
 * `document.documentElement` en un efecto y no al marcado.
 *
 * En concreto, **las filas de la cola no se pueden montar por este camino**: `App` las pide en un
 * efecto y las guarda en su propio estado, así que un puente que devuelva seis filas produce
 * exactamente el mismo marcado que uno que devuelva cero. Los seis estados —pendiente, corriendo,
 * pausado, completado, fallido y completado con traducciones caídas— están construidos en
 * `fake-bridge.ts` (`fakeQueue`) y aquí se comprueba que **cruzan el contrato** enteros, que es lo
 * único que se puede afirmar sin mentir. Para montarlos de verdad hacen falta una de dos cosas, y
 * ninguna cabe en un archivo de pruebas: que la lista de la cola salga de `App.tsx` como un
 * componente con props, o un DOM vivo. Fabricar un DOM a mano aquí sería un doble del navegador
 * —justo lo que la regla de la casa prohíbe— y haría que esta prueba afirmara cosas sobre clics que
 * en realidad inventa.
 */

/** Instalar los globales **antes** de importar la interfaz: `App` los lee al construirse. */
const globales = installRendererGlobals();
const { App } = await import("../apps/ui/src/App.js");
const { QcProfilesPanel } = await import("../apps/ui/src/QcProfiles.js");

test.after(() => globales.restore());

const IDIOMAS: readonly UiLanguage[] = UI_LANGUAGE_OPTIONS.map((option) => option.value);

/**
 * Escapa lo mismo que escapa React al escribir texto.
 *
 * Se escapa **lo que se espera**, no lo que salió: interpretar el marcado pediría un analizador de
 * HTML, y ése sí sería un doble del navegador. Así la comparación sigue siendo una búsqueda de
 * texto y las comillas tipográficas —que React no toca— pasan tal cual.
 */
function comoLoEscribeReact(texto: string): string {
  return texto
    .replace(/&/gu, "&amp;")
    .replace(/</gu, "&lt;")
    .replace(/>/gu, "&gt;")
    .replace(/"/gu, "&quot;")
    .replace(/'/gu, "&#x27;");
}

/** Deja el almacén con un idioma, un tema y nada más. Cada prueba parte del mismo sitio. */
function prepararAlmacen(entradas: Record<string, string>): void {
  globales.storage.clear();
  for (const [clave, valor] of Object.entries(entradas)) globales.storage.set(clave, valor);
}

/**
 * Pinta y **falla si React se quejó**.
 *
 * Hace falta porque React no lanza por casi nada de lo que avisa: sale por `console.error`, el
 * marcado se produce igual y una prueba que sólo mirara que no hubo excepción daría la pantalla por
 * buena. Medido contra React 19 el 27 de agosto de 2026, esto sí lo atrapa: una lista sin `key` y
 * una propiedad de DOM que no existe (`class` por `className`).
 *
 * **Lo que no atrapa, y conviene saberlo:** el anidado inválido —un `<div>` dentro de un `<p>`— ya
 * no lo comprueba el renderizador de servidor de React 19, sino la hidratación en el navegador.
 * Medido igual, con un `<div>` dentro de un `<p>`: no dice nada.
 */
function pintar(etiqueta: string, elemento: Parameters<typeof renderToStaticMarkup>[0]): string {
  const quejas: string[] = [];
  const anterior = { error: console.error, warn: console.warn };
  console.error = (...partes: unknown[]) => void quejas.push(partes.map(String).join(" "));
  console.warn = (...partes: unknown[]) => void quejas.push(partes.map(String).join(" "));
  try {
    const marcado = renderToStaticMarkup(elemento);
    assert.deepEqual(quejas, [], `${etiqueta}: React se quejó al pintar`);
    return marcado;
  } finally {
    console.error = anterior.error;
    console.warn = anterior.warn;
  }
}

function pintarApp(etiqueta: string): string {
  return pintar(etiqueta, createElement(App));
}

test("la pantalla principal se pinta en los nueve idiomas y con los dos temas", () => {
  const puente = createFakeBridge({ queue: fakeQueue() });
  globales.setBridge(puente);
  for (const idioma of IDIOMAS) {
    for (const tema of ["light", "dark"] as const) {
      prepararAlmacen({ "sincro.interfaceLanguage": idioma, "sincro.theme": tema });
      // El tema se pinta con CSS: viaja a `document.documentElement` en un efecto, así que en el
      // marcado no se ve. Lo que se comprueba pasando por los dos es que el valor guardado no rompa
      // la construcción de la pantalla; el CSS de cada tema lo miden `accessibility.test.ts` y
      // `queue-failed-translations.test.ts` contra `styles.css`.
      const marcado = pintarApp(`${idioma}/${tema}`);
      const copia = UI_COPY[idioma];
      const fuente = SOURCE_UI_COPY[idioma];
      const grabacion = RECORDING_UI_COPY[idioma];
      // Que no lance ya es la mitad de lo que se quiere, pero un componente que devuelve la cadena
      // vacía tampoco lanza: hay que ver que salió una pantalla.
      assert.ok(marcado.length > 1_000, `${idioma}/${tema}: el marcado sale demasiado corto`);
      for (const texto of [
        copia.newProject,
        copia.heroTitle,
        copia.heroIntro,
        copia.settings,
        copia.chooseMedia,
        copia.privateByDesign,
        copia.audioStaysLocal,
        fuente.localFile,
        fuente.videoLink,
        grabacion.recordAudio
      ]) {
        assert.ok(
          marcado.includes(comoLoEscribeReact(texto)),
          `${idioma}/${tema}: falta en pantalla el texto «${texto}»`
        );
      }
    }
  }
});

test("cada idioma pinta el suyo y no cae al inglés", () => {
  globales.setBridge(createFakeBridge());
  for (const idioma of IDIOMAS) {
    if (idioma === "en") continue;
    prepararAlmacen({ "sincro.interfaceLanguage": idioma });
    const marcado = pintarApp(idioma);
    /**
     * Lo que se comprueba aquí es que **la pantalla** usa el diccionario del idioma elegido, no que
     * el texto exista traducido en un archivo que nadie lee.
     *
     * **El `continue` de abajo es un hueco declarado, no una cobertura prestada.** Un comentario
     * anterior decía que `i18n-coverage.test.ts` ya vigilaba que ningún diccionario se quedara en
     * inglés; es falso para éste: esa prueba cubre `studio-i18n`, `job-log-i18n` y
     * `diagnostics-i18n`, y `i18n.ts` —el diccionario grande— no está en su lista. Así que si
     * alguien dejara `fr.heroTitle` igual que el inglés, aquí no saltaría nada.
     *
     * Se salta igualmente porque hay coincidencias legítimas —hoy 21 cadenas de `i18n.ts` son
     * idénticas al inglés en otro idioma, varias a propósito— y distinguirlas pide una lista de
     * identidades aceptadas como la de `i18n-accepted-identities.ts`. Hoy ninguna de las tres claves
     * que se miran está saltada, o sea que la prueba no es vacua; el hueco es que podría volverse
     * vacua sin avisar.
     */
    for (const clave of ["heroTitle", "heroIntro", "newProject"] as const) {
      const propio = UI_COPY[idioma][clave];
      const ingles = UI_COPY.en[clave];
      if (propio === ingles) continue;
      assert.ok(marcado.includes(comoLoEscribeReact(propio)), `${idioma}: no salió su ${clave}`);
      assert.ok(
        !marcado.includes(comoLoEscribeReact(ingles)),
        `${idioma}: la pantalla se quedó con el ${clave} en inglés`
      );
    }
  }
});

test("sin idioma guardado manda el del sistema, y uno que no existe cae al español", () => {
  globales.setBridge(createFakeBridge());
  prepararAlmacen({});
  globales.setSystemLanguage("ko-KR");
  assert.ok(
    pintarApp("sistema en coreano").includes(comoLoEscribeReact(UI_COPY.ko.heroTitle)),
    "el primer arranque ignoró el idioma del sistema"
  );
  // El sistema en un idioma que la interfaz no habla no puede dejar la pantalla en blanco ni en un
  // idioma a medias: cae al español, que es el idioma de la casa.
  globales.setSystemLanguage("sv-SE");
  assert.ok(
    pintarApp("sistema en sueco").includes(comoLoEscribeReact(UI_COPY.es.heroTitle)),
    "un idioma del sistema desconocido no cayó al español"
  );
  globales.setSystemLanguage("es-EC");
});

test("lo guardado entre sesiones no puede impedir que la aplicación arranque", () => {
  globales.setBridge(createFakeBridge());
  /**
   * `localStorage` lo pudo tocar cualquiera —una versión anterior, una extensión, un dedo— y todo
   * esto se lee **dentro de los inicializadores de `useState`**: un fallo aquí no rompe un control,
   * deja la ventana en blanco antes de pintar nada. Por eso los casos raros se prueban juntos.
   */
  const casos: Array<[string, Record<string, string>]> = [
    ["lista de idiomas con JSON roto", { "sincro.translationTargets": "{esto no es json" }],
    ["lista de idiomas que no es lista", { "sincro.translationTargets": "\"fr\"" }],
    ["idioma de traducción inventado", { "sincro.translationTargets": "[\"xx\",\"zz\"]" }],
    ["sólo la clave vieja de antes de P1-05", { "sincro.translationTarget": "fr" }],
    ["ocho idiomas: el tope de traducción", {
      "sincro.translationTargets": "[\"fr\",\"de\",\"it\",\"pt\",\"ja\",\"ko\",\"zh\",\"ru\"]"
    }],
    ["idioma de interfaz que no existe", { "sincro.interfaceLanguage": "kl" }],
    ["idioma de audio que no existe", { "sincro.transcriptionLocale": "xx-YY" }],
    ["precisión inventada", { "sincro.precision": "float64" }],
    ["perfil de traducción inventado", { "sincro.translationProfile": "turbo" }],
    ["preajuste de exportación inventado", { "sincro.exportPreset": "todo-y-mas" }],
    ["glosario a medio escribir", { "sincro.glossary": "cacao =>" }],
    ["todo vacío", {} ]
  ];
  for (const [nombre, entradas] of casos) {
    prepararAlmacen({ "sincro.interfaceLanguage": "es", ...entradas });
    const marcado = pintarApp(nombre);
    assert.ok(marcado.length > 1_000, `${nombre}: la pantalla no llegó a pintarse`);
  }
});

test("la vista previa sin Electron se pinta igual: `window.sincro` puede no existir", () => {
  prepararAlmacen({ "sincro.interfaceLanguage": "es" });
  globales.setBridge(null);
  const sinPuente = pintarApp("sin puente");
  globales.setBridge(createFakeBridge());
  const conPuente = pintarApp("con puente");
  // La vista previa web existe y el propio componente la contempla (`desktopAvailable`). Si un día
  // alguien lee `window.sincro.algo` sin la interrogación, esto se pone rojo antes que un usuario.
  assert.ok(
    sinPuente.includes(comoLoEscribeReact(UI_COPY.es.heroTitle)),
    "sin puente la pantalla no llegó a pintarse"
  );
  assert.ok(sinPuente.length > 1_000, "sin puente la pantalla se queda a medias");
  assert.ok(conPuente.length > 1_000, "con puente la pantalla se queda a medias");
});

test("montar la pantalla no llama al proceso principal", () => {
  /**
   * Todo lo que `App` pide al puente lo pide desde un efecto, y los efectos no corren aquí. Se
   * afirma porque es lo que sostiene la advertencia de la cabecera: si algún día esta lista deja de
   * estar vacía, es que hay una llamada durante el render —y entonces la cola sí se podría montar
   * por este camino, y esta prueba habrá que ampliarla en vez de creerse la advertencia.
   */
  const puente = createFakeBridge({ queue: fakeQueue() });
  globales.setBridge(puente);
  prepararAlmacen({ "sincro.interfaceLanguage": "es" });
  pintarApp("sin llamadas");
  assert.deepEqual(puente.calls, []);
});

test("los seis estados de la cola cruzan el contrato enteros", () => {
  /**
   * Lo que se puede afirmar sin un DOM: que las seis filas existen con la forma que el contrato
   * declara y con el resultado que corresponde a cada estado. Montarlas es otra cosa y no cabe
   * aquí; ver la cabecera.
   *
   * El caso que importa es el último: **completado y con un idioma caído no es un estado nuevo**,
   * es un completado del que se deriva el aviso mirando el resultado (D-096). Un doble que se
   * saltara esto probaría la interfaz contra una cola que el proceso principal nunca escribe.
   */
  const filas = fakeQueue();
  assert.deepEqual(
    filas.map((fila) => fila.status),
    ["pending", "running", "paused", "completed", "failed", "completed"]
  );
  // La pausada es la fila vieja: sin lista de idiomas ni separación, como la escribía un cliente
  // anterior a P1-05 y a P1-18. Si el doble la «modernizara», la compatibilidad hacia atrás del
  // contrato dejaría de tener quien la mire.
  const pausada = filas[2];
  assert.equal(pausada?.request.translationTargets, undefined);
  assert.equal(pausada?.request.minGapMs, undefined);
  assert.equal(pausada?.request.translationTarget, "fr");
  for (const fila of filas) {
    assert.ok(fila.inspection.audioTracks.length > 0, `${fila.id}: sin pistas de audio`);
    assert.equal(typeof fila.request.durationSeconds, "number");
    // El almacén sólo deja que un trabajo completado tenga resultado.
    if (fila.status === "completed") assert.ok(fila.result, `${fila.id}: completado sin resultado`);
    else assert.equal(fila.result, null, `${fila.id}: sin completar y con resultado`);
  }
  const fallida = filas.find((fila) => fila.status === "failed");
  assert.ok(fallida && fallida.error.length > 0, "la fila fallida no dice por qué falló");
  const incompleta = filas.at(-1);
  assert.ok(incompleta?.result, "falta la fila completada con traducciones caídas");
  const traducciones = incompleta.result.translations ?? [];
  assert.equal(traducciones.filter((salida) => salida.failure !== null).length, 1);
  // Y el singular sigue relleno con la primera que sí salió: es lo que lee todo lo anterior a P1-05.
  assert.equal(incompleta.result.translationTarget, "fr");
  assert.equal(incompleta.result.translatedSrtPath, traducciones[0]?.srtPath);
});

test("el puente falso responde de verdad, y el reporte de QC sale del núcleo real", async () => {
  /**
   * Los métodos del doble no los llama nadie desde aquí —los efectos no corren—, así que sin esta
   * prueba serían sesenta y siete funciones que nunca se ejecutan y que envejecerían rotas
   * esperando al primero que monte una pantalla con un DOM. Se ejercitan las tres que sí tienen
   * lógica dentro: la cola que se le pasa, la selección de perfil y la evaluación.
   */
  const puente = createFakeBridge({ queue: fakeQueue() });
  assert.equal((await puente.loadExportQueue()).length, 6);
  assert.deepEqual(puente.calls, ["loadExportQueue"]);

  const perfiles = await puente.selectQcProfile("factory-strict");
  assert.equal(perfiles.selectedProfileId, "factory-strict");

  // El reporte lo produce `evaluateQc`, el núcleo de verdad, no una copia: el cue largo del doble
  // incumple de verdad contra el perfil estricto y ese incumplimiento llega hasta la interfaz.
  const reporte = await puente.evaluateQcDocument({
    profileId: "factory-strict",
    cues: fakeStudioCues(),
    mediaDurationMs: 785_076,
    documentName: "revisión.srt"
  });
  assert.ok(
    reporte.issues.some((incidencia) => incidencia.code === "line_too_long"),
    "el doble devolvió un reporte que no midió el cue que se pasa de largo"
  );
});

test("el puente falso implementa el contrato entero, método por método", async () => {
  /**
   * Un puente a medias es lo que ha hecho reventar estas pantallas antes, así que la completitud no
   * se confía a la vista: se lee `contracts.ts` y se compara. Los comentarios se quitan primero
   * porque explican los métodos nombrándolos, y sin eso la lista saldría con nombres inventados.
   */
  const fuente = await readFile(join(process.cwd(), "apps", "desktop", "src", "contracts.ts"), "utf8");
  const sinComentarios = fuente.replace(/\/\*[\s\S]*?\*\//gu, " ").replace(/\/\/[^\n]*/gu, " ");
  const bloque = /export interface SincroDesktopApi \{([\s\S]*?)\n\}/u.exec(sinComentarios)?.[1];
  assert.ok(bloque, "no encuentro la interfaz SincroDesktopApi en contracts.ts");
  const declarados: string[] = [];
  for (const coincidencia of bloque.matchAll(/^ {2}([A-Za-z][A-Za-z0-9_]*)\s*\(/gmu)) {
    const nombre = coincidencia[1];
    if (nombre !== undefined) declarados.push(nombre);
  }
  // Si la extracción se rompe, el resto de la prueba pasaría por no tener nada que comprobar.
  assert.ok(declarados.length > 60, `sólo salieron ${declarados.length} métodos del contrato`);

  const puente = createFakeBridge();
  const faltan = declarados.filter((nombre) => typeof (puente as unknown as Record<string, unknown>)[nombre] !== "function");
  assert.deepEqual(faltan, [], `el puente falso no implementa: ${faltan.join(", ")}`);

  // Y al revés: un método que el contrato ya no declara es peso muerto que finge cobertura. `calls`
  // y los `emit*` son del doble y no del contrato, así que se descuentan.
  const sobran = Object.entries(puente)
    .filter(([nombre, valor]) => typeof valor === "function" && !nombre.startsWith("emit"))
    .map(([nombre]) => nombre)
    .filter((nombre) => !declarados.includes(nombre));
  assert.deepEqual(sobran, [], `el puente falso implementa métodos que el contrato no declara: ${sobran.join(", ")}`);
});

test("los perfiles de QC de Configuración se pintan en los nueve idiomas", () => {
  /**
   * Este panel vive dentro de Configuración, que arranca cerrada, así que montando `App` no se llega
   * a él ni con el puente puesto. Como recibe todo por props, se monta directo: es la parte de la
   * ventana principal donde hay números —límites, velocidad de lectura, separación— y donde un campo
   * ausente se convertiría en la pantalla en blanco de siempre.
   */
  for (const idioma of IDIOMAS) {
    const copia = QC_UI_COPY[idioma];
    const marcado = pintar(idioma, createElement(QcProfilesPanel, {
      language: idioma,
      snapshot: fakeQcProfilesSnapshot(),
      desktopAvailable: true,
      busy: false,
      error: "",
      onSelect: () => undefined,
      onSave: async () => true,
      onDelete: () => undefined
    }));
    assert.ok(marcado.includes(comoLoEscribeReact(copia.title)), `${idioma}: sin título del panel`);
    assert.ok(marcado.includes(comoLoEscribeReact(copia.intro)), `${idioma}: sin introducción`);
    // La frase que dice que esto NO es un sello de conformidad no puede perderse en ninguna
    // traducción: es lo que separa una medida de un aval.
    assert.ok(marcado.includes(comoLoEscribeReact(copia.notContractual)), `${idioma}: sin la advertencia`);
    assert.ok(marcado.includes(comoLoEscribeReact("Canal público · 39 caracteres")), `${idioma}: sin el perfil del usuario`);
  }
});

test("un archivo de perfiles roto se cuenta, y no se calla ni se confunde con uno bloqueado", () => {
  /**
   * `corrupt` y `unavailable` piden cosas distintas —uno se arregla y el otro se espera— y con
   * `unavailable` los perfiles del usuario **siguen existiendo**: enseñar la lista corta como si los
   * hubiera perdido le haría rehacerlos encima de los que ya tiene.
   */
  const copia = QC_UI_COPY.es;
  for (const estado of ["ok", "corrupt", "unavailable"] as const) {
    const marcado = pintar(`perfiles ${estado}`, createElement(QcProfilesPanel, {
      language: "es",
      snapshot: fakeQcProfilesSnapshot({ storeStatus: estado, discardedProfileCount: estado === "corrupt" ? 2 : 0 }),
      desktopAvailable: true,
      busy: false,
      error: "",
      onSelect: () => undefined,
      onSave: async () => true,
      onDelete: () => undefined
    }));
    const aviso = qcStoreStatusText(copia, estado);
    if (aviso === null) assert.ok(marcado.length > 500, "el panel sano no se pintó");
    else assert.ok(marcado.includes(comoLoEscribeReact(aviso)), `el estado ${estado} no se dice en pantalla`);
    // Y los descartados se cuentan en pantalla: un perfil que el usuario guardó y desaparece de la
    // lista sin explicación es pérdida silenciosa de datos suyos.
    if (estado === "corrupt") {
      assert.ok(
        marcado.includes(comoLoEscribeReact(fillQcSentence(copia.discarded, { n: 2 }))),
        "los perfiles descartados no se cuentan en pantalla"
      );
    }
  }
  // Sin instantánea todavía —la primera pasada, antes de que responda el proceso principal— el panel
  // se pinta igual: no puede quedarse en blanco esperando.
  const sinDatos = pintar("perfiles sin instantánea", createElement(QcProfilesPanel, {
    language: "es",
    snapshot: null,
    desktopAvailable: false,
    busy: true,
    error: "no se pudo leer",
    onSelect: () => undefined,
    onSave: async () => true,
    onDelete: () => undefined
  }));
  assert.ok(sinDatos.includes(comoLoEscribeReact(copia.unavailable)), "sin Electron el panel no lo dice");
  assert.ok(sinDatos.includes("no se pudo leer"), "el error del panel no llega a la pantalla");
});

test("las seis filas de la cola se pintan de verdad, en los nueve idiomas", () => {
  /**
   * Esto es lo que la extracción de `QueueList` compró.
   *
   * Dentro de `App` estas filas eran inalcanzables: `renderToStaticMarkup` no ejecuta efectos y la
   * cola se pide en un `useEffect`, así que un puente con seis filas producía el mismo marcado que
   * uno con cero. Lo único que se podía afirmar era que el fixture tenía la forma del contrato, que
   * es vigilar un fixture contra sí mismo.
   *
   * Ahora se monta el componente que la ventana usa —el mismo, sin copiarlo— con las seis filas.
   */
  for (const { value: idioma } of UI_LANGUAGE_OPTIONS) {
    const marcado = pintar(`cola/${idioma}`, createElement(QueueList, {
      items: fakeQueue().map((registro) => ({ ...registro, progress: null })),
      copy: UI_COPY[idioma],
      queueCopy: QUEUE_UI_COPY[idioma],
      reviewLabel: STUDIO_UI_COPY[idioma].review,
      channelLabel: AUDIO_CHANNEL_UI_COPY[idioma].channel,
      precisionCopy: PRECISION_UI_COPY[idioma],
      homeCopy: HOME_UI_COPY[idioma],
      language: idioma,
      // La fila en pausa con bloques guardados (D-100): el número tiene que verse junto a su estado.
      savedBlocks: { "cola-paused": 9 },
      busy: false,
      queueRunning: false,
      onOpenFolder: () => undefined,
      onReview: () => undefined,
      onRetry: () => undefined,
      onEdit: () => undefined,
      onRemove: () => undefined
    }));

    // Las seis filas, cada una con su clase de estado.
    assert.equal((marcado.match(/class="queue-item /gu) ?? []).length, 6, `${idioma}: no salen las seis filas`);
    for (const estado of ["pending", "running", "paused", "completed", "failed"]) {
      assert.ok(marcado.includes(`queue-item ${estado}`), `${idioma}: falta la fila ${estado}`);
    }

    /**
     * La fila que más importa: completada **y** con un idioma caído.
     *
     * Lleva `incomplete` porque sin clase propia `.queue-item.completed .queue-state` la pintaba
     * blanco sobre verde y el aviso se leía como éxito (D-096). Y lleva el texto de «hecho, sin
     * algunas traducciones», que es lo que hace que la distinción no dependa sólo del color.
     */
    assert.ok(marcado.includes("queue-item completed incomplete"), `${idioma}: la fila incompleta no se marca`);
    assert.ok(
      marcado.includes(escaparHtml(QUEUE_UI_COPY[idioma].completedWithFailures)),
      `${idioma}: la fila incompleta no dice que le faltan traducciones`
    );
    // Y una completa y limpia sigue diciendo «completado» a secas, o la distinción no distingue.
    assert.ok(marcado.includes(escaparHtml(QUEUE_UI_COPY[idioma].completed)), `${idioma}: falta el texto de completado`);

    /**
     * Los bloques guardados de la fila en pausa (D-100, D-101). Es la frase que vuelve creíble «puedes
     * cerrar el programa»: sin ella, «En pausa» no dice si al reanudar se empieza de cero.
     */
    assert.ok(
      marcado.includes(escaparHtml(`${QUEUE_UI_COPY[idioma].paused} · 9`)),
      `${idioma}: la fila en pausa no dice cuántos bloques tiene guardados`
    );
    // Y sólo esa: una pendiente sin dato no puede salir con un «0 guardados» inventado.
    assert.equal((marcado.match(/ · 9 /gu) ?? []).length, 1, `${idioma}: el recuento aparece donde no se pidió`);
  }
});

/** Como React escribe un texto dentro del marcado: escapa las comillas y los signos de menor. */
function escaparHtml(texto: string): string {
  return texto.replace(/&/gu, "&amp;").replace(/</gu, "&lt;").replace(/>/gu, "&gt;").replace(/"/gu, "&quot;");
}
