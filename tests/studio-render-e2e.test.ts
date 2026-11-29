import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type {
  DesktopConformResult,
  DesktopEditorialLane,
  DesktopStudioCue,
  DesktopStudioDocument,
  SincroDesktopApi
} from "../apps/desktop/src/contracts.js";
import { FACTORY_QC_PROFILES, subtitleReadingSpeed, type QcProfile } from "../packages/subtitle-core/src/index.js";
import { EDITORIAL_UI_COPY } from "../apps/ui/src/editorial-i18n.js";
import { UI_LANGUAGE_OPTIONS, type UiLanguage } from "../apps/ui/src/i18n.js";
import { Icon } from "../apps/ui/src/icons.js";
import { counted } from "../apps/ui/src/plural.js";
import { QC_UI_COPY } from "../apps/ui/src/qc-i18n.js";
import { SHOTS_UI_COPY } from "../apps/ui/src/shots-i18n.js";
import { STUDIO_UI_COPY } from "../apps/ui/src/studio-i18n.js";
import { SubtitleStudio } from "../apps/ui/src/Studio.js";

/**
 * El estudio de revisión montado de verdad, sin navegador (P1-08).
 *
 * `renderToStaticMarkup` ejecuta el componente real —`apps/ui/src/Studio.tsx`, importado, nunca
 * copiado— contra un puente falso y comprueba el marcado que sale. `react-dom` ya es dependencia de
 * producción, así que esto no añade ninguna: no hay Playwright, ni jsdom, ni falta ninguno.
 *
 * ## Lo que esto SÍ sujeta
 *
 * La clase de fallo que más ha aparecido en estas pantallas: un campo que falta en el resultado, un
 * `toFixed` sobre `undefined`, un texto que se queda en inglés en los otros ocho idiomas. Se monta la
 * pantalla entera —cues, insignias de QC, pistas editoriales, carriles, panel de cortes, resumen del
 * reconformado— en los nueve idiomas y se lee lo que quedó escrito.
 *
 * ## Lo que esto NO cubre, y hay que decirlo
 *
 * **Esto no es un usuario haciendo clic.** No hay DOM vivo, así que:
 *
 * - **No corre ningún efecto.** `renderToStaticMarkup` no ejecuta `useEffect` ni `useLayoutEffect`,
 *   así que todo lo que sólo aparece después de uno queda fuera: el reporte de QC medido —vive en un
 *   efecto con retardo y una llamada al proceso principal—, el aviso de `transcriptChanged`, el de
 *   ediciones recuperadas, y el desplazamiento automático del cue activo.
 * - **No se puede arrastrar, ni pulsar, ni teclear.** Del arrastre se prueba lo que vive fuera del
 *   componente —`editStudioCueTiming` y el imán, en `studio.test.ts` y `shots-snap.test.ts`—, pero
 *   **partir, unir, reemplazar todo, desplazar y deshacer/rehacer siguen sin ninguna prueba**: son
 *   funciones locales de `Studio.tsx` y no hay forma de llamarlas sin un DOM vivo. Está medido, no
 *   supuesto: nada en `tests/` nombra `splitCue` ni `mergePrevious`. Lo que se mide aquí es que la
 *   pantalla se pinta, no lo que hacen esos botones.
 * - **Tres de los cuatro estados del panel de cortes son inalcanzables desde aquí**, y no por
 *   descuido: «analizando», «con cortes» y «sin cortes» viven en `useState` dentro del componente y
 *   sólo los cambia el clic que llama a `detectShots`. Sin un DOM vivo no hay clic, y el componente no
 *   acepta esos datos por prop. Lo único que se puede montar de verdad es el estado inicial, que es lo
 *   que se hace abajo —incluyendo que no afirme nada que no ha medido—. Sus textos están en
 *   `shots-i18n.test.ts` y su lógica en `shots-core.test.ts` y `shots-snap.test.ts`.
 * - **Nada de la ventana de Electron**: tamaño, pantalla completa, foco entre ventanas, menús.
 * - **Ni CSS ni maquetación.** Aquí no hay estilos aplicados: que un texto esté en el marcado no dice
 *   que se vea. El anillo de foco, los nombres accesibles y el tamaño de los objetivos se miden en
 *   `accessibility.test.ts`, leyendo el CSS y la fuente.
 * - **Los dos temas tampoco.** El tema lo pone `App.tsx` en la raíz del documento; el estudio no
 *   escribe nada suyo, así que aquí no hay dos temas que distinguir.
 * - **La cola no se monta aquí.** Vive dentro de `App.tsx` y su lista nace de un efecto, así que le
 *   toca a la prueba de la aplicación.
 *
 * Por todo eso P1-08 queda 🧪 y no ✅.
 */

const IDIOMAS: readonly UiLanguage[] = UI_LANGUAGE_OPTIONS.map((opcion) => opcion.value);

/**
 * Un manejador que no debería llegar a llamarse.
 *
 * Ninguno de los callbacks del estudio se dispara al renderizar marcado estático. Si alguno se
 * llamara sería que el componente empezó a hacer trabajo durante el render, y eso hay que verlo
 * reventando aquí y no descubrirlo en la aplicación.
 */
const NO_SE_LLAMA = "el marcado estático no ejecuta manejadores: si esto se llamó, el componente hace trabajo durante el render";

/**
 * Lo que el estudio necesita del puente, y sólo eso.
 *
 * Está escrito como un `Pick` del contrato real para que cambiarle la firma a cualquiera de los cinco
 * rompa aquí, en vez de dejar un doble que habla un protocolo que ya no existe —el defecto de P1-05—.
 * Es deliberadamente pequeño: al renderizar marcado estático el componente sólo **mira si el puente
 * está** (para habilitar el botón de detectar y para decirle al panel de QC que hay escritorio); los
 * cinco métodos se llaman desde efectos y manejadores, que aquí no corren.
 *
 * Si el agente de la aplicación deja un `tests/fake-bridge.ts` completo, esto se sustituye por él.
 */
type PuenteDeEstudio = Pick<
  SincroDesktopApi,
  "detectShots" | "cancelShots" | "onShotProgress" | "setWindowFullscreen" | "onWindowFullscreenChange"
>;

function puenteDeEstudio(): PuenteDeEstudio {
  return {
    detectShots: async () => { throw new Error(NO_SE_LLAMA); },
    cancelShots: async () => { throw new Error(NO_SE_LLAMA); },
    onShotProgress: () => () => undefined,
    setWindowFullscreen: async () => { throw new Error(NO_SE_LLAMA); },
    onWindowFullscreenChange: () => () => undefined
  };
}

/**
 * El mínimo de `window` que hace falta para montar el estudio.
 *
 * El componente lee `window.sincro` **durante el render**, así que sin esto la pantalla ni siquiera
 * se pinta. Va en la prueba y nunca en el producto: el estudio corre dentro de Electron, donde
 * `window` es el de verdad.
 */
function conVentana(conPuente: boolean): void {
  Reflect.set(globalThis, "window", conPuente ? { sincro: puenteDeEstudio() } : {});
}

const BASE: DesktopStudioDocument = {
  sessionId: "sesion-de-prueba",
  mediaUrl: "sincro-media://sesion-de-prueba",
  waveformDataUrl: "data:image/png;base64,iVBORw0KGgo=",
  durationMs: 60_000,
  sourceStartMs: 0,
  trackOrdinal: 0,
  charactersPerLine: 42,
  maxLines: 2,
  minGapMs: 80,
  cues: [],
  warningCount: 0,
  hints: [],
  lanes: [],
  restoredEdits: 0,
  transcriptChanged: false,
  versions: []
};

function cue(
  id: number,
  startMs: number,
  endMs: number,
  texto: string,
  extra: Partial<DesktopStudioCue> = {}
): DesktopStudioCue {
  return {
    id,
    startMs,
    endMs,
    text: texto,
    lines: texto.split("\n"),
    warningCodes: [],
    manuallyEdited: false,
    reviewed: false,
    ...extra
  };
}

function carril(kind: string, state: DesktopEditorialLane["state"], extra: Partial<DesktopEditorialLane> = {}): DesktopEditorialLane {
  return { kind, state, cues: 0, skipped: 0, unplaced: 0, ...extra };
}

interface Escenario {
  idioma?: UiLanguage;
  documento?: Partial<DesktopStudioDocument>;
  conform?: DesktopConformResult;
  perfiles?: readonly QcProfile[];
  perfilElegido?: string;
  /** `undefined` deja 25 fps; `null` es «el medio no la declara». */
  cadencia?: number | null;
  /** `false` monta la pantalla como si no hubiera proceso principal detrás. */
  puente?: boolean;
  /** La etiqueta del botón de vuelta que pasa la ventana (D-102); sin ella, el estudio suelto. */
  inicio?: string;
}

/**
 * Monta el estudio y **falla si React se quejó al pintarlo**.
 *
 * La red la tenía sólo la prueba de la ventana principal, y aquí hacía más falta: `Studio.tsx` es el
 * componente grande y el que está lleno de `.map()`, o sea el que más fácilmente se queda sin `key`.
 * Medido: quitarle la `key` a la lista de carriles editoriales dejaba estas ocho pruebas en verde y
 * las cuarenta y cuatro de alrededor también, con React protestando seis veces por la consola sin
 * que nada lo mirara.
 *
 * Lo que sí atrapa, medido contra React 19: una lista sin `key` y una propiedad de DOM que no existe.
 * Lo que no: el anidado inválido, que React 19 movió a la hidratación.
 */
function montar(escenario: Escenario = {}): string {
  conVentana(escenario.puente !== false);
  const quejas: string[] = [];
  const anterior = { error: console.error, warn: console.warn };
  console.error = (...partes: unknown[]) => void quejas.push(partes.map(String).join(" "));
  console.warn = (...partes: unknown[]) => void quejas.push(partes.map(String).join(" "));
  try {
    const marcado = montarSinRed(escenario);
    assert.deepEqual(quejas, [], "React se quejó al pintar el estudio");
    return marcado;
  } finally {
    console.error = anterior.error;
    console.warn = anterior.warn;
  }
}

function montarSinRed(escenario: Escenario): string {
  return renderToStaticMarkup(createElement(SubtitleStudio, {
    document: { ...BASE, ...escenario.documento },
    filename: "pelicula.mkv",
    language: escenario.idioma ?? "es",
    onClose: () => undefined,
    ...(escenario.inicio === undefined ? {} : { homeLabel: escenario.inicio }),
    onRecompose: async () => { throw new Error(NO_SE_LLAMA); },
    onPersist: async () => { throw new Error(NO_SE_LLAMA); },
    onRestoreVersion: async () => { throw new Error(NO_SE_LLAMA); },
    onSave: async () => { throw new Error(NO_SE_LLAMA); },
    onPickRevisedCut: async () => { throw new Error(NO_SE_LLAMA); },
    onConform: async () => { throw new Error(NO_SE_LLAMA); },
    conform: escenario.conform ?? null,
    onDismissConform: () => undefined,
    onOpenFolder: () => undefined,
    qcProfiles: escenario.perfiles ?? [],
    qcSelectedProfileId: escenario.perfilElegido ?? "",
    onSelectQcProfile: () => undefined,
    onEvaluateQc: async () => { throw new Error(NO_SE_LLAMA); },
    onExportQcReport: async () => { throw new Error(NO_SE_LLAMA); },
    frameRate: escenario.cadencia === undefined ? 25 : escenario.cadencia
  }));
}

/**
 * El mismo texto tal como React lo escribe dentro del marcado.
 *
 * Sin esto, ninguna frase francesa con apóstrofo —«n'a pas»— se encontraría nunca, y la prueba de que
 * no se cae al inglés pasaría en verde sin comprobar nada. React escapa estos cinco caracteres.
 */
function comoLoEscribeReact(texto: string): string {
  return texto
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#x27;");
}

function contiene(marcado: string, texto: string): boolean {
  return marcado.includes(comoLoEscribeReact(texto));
}

/** El trozo del marcado que va de una etiqueta de apertura a su cierre, o `""` si no está. */
function bloque(marcado: string, apertura: string, cierre: string): string {
  const inicio = marcado.indexOf(apertura);
  if (inicio < 0) return "";
  const fin = marcado.indexOf(cierre, inicio);
  return fin < 0 ? marcado.slice(inicio) : marcado.slice(inicio, fin + cierre.length);
}

const LISTA_DE_CARRILES = '<ul class="studio-editorial-lanes">';
const PANEL_DE_CORTES = '<div class="studio-shots">';
const LANZADOR_DE_RECONFORMADO = '<div class="studio-conform-launch">';
const TARJETA_DE_SALUD = '<div class="studio-health">';

/** El icono real, renderizado con el mismo componente que usa la pantalla. */
function icono(nombre: "search" | "check" | "help"): string {
  return renderToStaticMarkup(createElement(Icon, { name: nombre }));
}

/** Una línea larguísima: dispara `line_too_long` con cualquier perfil. */
const LINEA_LARGA = "Una sola línea que se pasa de largo a propósito para que el control de calidad la señale sin discusión posible.";

const CUES: DesktopStudioCue[] = [
  cue(1, 1_000, 3_000, "La industria del cacao."),
  cue(2, 3_200, 6_000, LINEA_LARGA),
  cue(3, 6_100, 8_000, "Crece localmente.", { reviewed: true })
];

const PISTAS = [
  [],
  [{ kind: "low_confidence", words: 2, worst: 0.41, sample: ["industria", "cacao"] }],
  []
];

const CARRILES: DesktopEditorialLane[] = [
  carril("low_confidence", "flagged", { cues: 1 }),
  carril("over_silence", "not-measured")
];

const DOCUMENTO_LLENO: Partial<DesktopStudioDocument> = {
  cues: CUES,
  hints: PISTAS,
  lanes: CARRILES,
  warningCount: 1,
  versions: [
    { savedAt: "2026-08-20T10:00:00.000Z", cueCount: 3, editCount: 1, charactersPerLine: 42, maxLines: 2, minGapMs: 80 },
    { savedAt: "2026-08-21T11:30:00.000Z", cueCount: 3, editCount: 2, charactersPerLine: 42, maxLines: 2, minGapMs: 80 }
  ]
};

test("el estudio se pinta entero —cues, avisos, pistas y panel de cortes— en los nueve idiomas", () => {
  for (const idioma of IDIOMAS) {
    const marcado = montar({ idioma, documento: DOCUMENTO_LLENO, perfiles: FACTORY_QC_PROFILES, perfilElegido: FACTORY_QC_PROFILES[0]!.id });
    const copy = STUDIO_UI_COPY[idioma];
    const editorial = EDITORIAL_UI_COPY[idioma];
    const cortes = SHOTS_UI_COPY[idioma];

    assert.ok(marcado.includes('class="studio-shell"'), `${idioma}: no se montó la pantalla`);
    assert.ok(contiene(marcado, copy.title), `${idioma}: falta el título`);
    assert.ok(marcado.includes("pelicula.mkv"), `${idioma}: falta el nombre del archivo`);

    // Los tres cues, con su texto y su número.
    for (const uno of CUES) {
      assert.ok(contiene(marcado, uno.text), `${idioma}: falta el texto del cue ${uno.id}`);
    }
    // Los dos sitios donde se dice cuántos hay, y se comprueban por separado porque dicen cosas
    // distintas: la tarjeta de salud cuenta el documento y el navegador del filtro cuenta lo que pasa.
    assert.ok(
      bloque(marcado, TARJETA_DE_SALUD, "</div>").includes(`<strong>3</strong> ${counted(idioma, 3, copy.cues)}`),
      `${idioma}: la tarjeta de salud no cuenta los cues`
    );
    assert.ok(
      marcado.includes(`<span>3 ${comoLoEscribeReact(counted(idioma, 3, copy.cues))}</span>`),
      `${idioma}: el navegador del filtro no dice cuántos cues pasan`
    );

    // El aviso de QC: la insignia y el nombre del hallazgo, el mismo que usa el reporte.
    assert.ok(marcado.includes("studio-warning-trigger"), `${idioma}: no se pintó ninguna insignia de aviso`);
    assert.ok(
      contiene(marcado, QC_UI_COPY[idioma].findingNames.line_too_long),
      `${idioma}: la insignia no nombra el hallazgo`
    );

    // La pista editorial del segundo cue, con las palabras de las que habla.
    assert.ok(marcado.includes('<ul class="studio-cue-hints">'), `${idioma}: no se pintó la pista del cue`);
    assert.ok(contiene(marcado, editorial.lowConfidence), `${idioma}: la pista no dice de qué carril es`);
    assert.ok(contiene(marcado, "industria cacao"), `${idioma}: la pista no enseña las palabras señaladas`);
    assert.ok(
      contiene(marcado, `2 ${counted(idioma, 2, editorial.hintedWords)}`),
      `${idioma}: la pista no dice cuántas palabras señala`
    );

    // Los dos carriles y los cuatro filtros.
    assert.ok(marcado.includes(LISTA_DE_CARRILES), `${idioma}: falta la lista de carriles`);
    for (const etiqueta of [editorial.filterAll, editorial.filterUnreviewed, editorial.filterIssues, editorial.filterHints]) {
      assert.ok(contiene(marcado, etiqueta), `${idioma}: falta el filtro «${etiqueta}»`);
    }
    assert.ok(
      contiene(marcado, `1 ${counted(idioma, 1, editorial.reviewedCount)}`),
      `${idioma}: no se dice cuántos cues están revisados`
    );

    // El panel de cortes de plano, en el único estado que se puede montar sin clic.
    assert.ok(marcado.includes(PANEL_DE_CORTES), `${idioma}: falta el panel de cortes`);
    assert.ok(contiene(marcado, cortes.detectShots), `${idioma}: falta el botón de detectar`);
    assert.ok(contiene(marcado, cortes.detectionCost), `${idioma}: no se avisa de lo que cuesta detectar`);

    // Las versiones guardadas se ofrecen, con su número.
    assert.ok(contiene(marcado, `${copy.projectVersions}: 2`), `${idioma}: no se ofrecen las versiones guardadas`);

    // El perfil de QC elegido sale nombrado en su idioma dentro del selector.
    assert.ok(marcado.includes('class="studio-qc-profile"'), `${idioma}: falta el selector de perfil de QC`);

    // La clase de fallo que tumbó estas pantallas antes: un campo que falta y sale escrito.
    assert.ok(!marcado.includes("NaN"), `${idioma}: hay un NaN en el marcado`);
    assert.ok(!marcado.includes("undefined"), `${idioma}: hay un undefined en el marcado`);
    assert.ok(!marcado.includes("[object Object]"), `${idioma}: hay un objeto sin formatear en el marcado`);
  }
});

test("los tres estados de un carril editorial se pintan distinto en los nueve idiomas (P1-03)", () => {
  for (const idioma of IDIOMAS) {
    const copy = EDITORIAL_UI_COPY[idioma];
    const pinta = (lane: DesktopEditorialLane): string => bloque(
      montar({ idioma, documento: { cues: CUES, hints: [[], [], []], lanes: [lane] } }),
      LISTA_DE_CARRILES,
      "</ul>"
    );

    const senalado = pinta(carril("low_confidence", "flagged", { cues: 3 }));
    const limpio = pinta(carril("low_confidence", "clean"));
    const sinMedir = pinta(carril("low_confidence", "not-measured"));

    // Los tres se pintan, y ninguno se parece a otro: es el criterio de aceptación de P1-03 llevado
    // al marcado, no a una función pura.
    assert.notEqual(senalado, "", `${idioma}: no se pintó el carril señalado`);
    assert.notEqual(senalado, limpio, `${idioma}: señalado y limpio se pintan igual`);
    assert.notEqual(limpio, sinMedir, `${idioma}: limpio y sin medir se pintan igual`);
    assert.notEqual(senalado, sinMedir, `${idioma}: señalado y sin medir se pintan igual`);

    // El estado viaja al marcado, que es de donde lo toma el CSS.
    assert.ok(senalado.includes('data-state="flagged"'), `${idioma}: el carril señalado no declara su estado`);
    assert.ok(limpio.includes('data-state="clean"'), `${idioma}: el carril limpio no declara su estado`);
    assert.ok(sinMedir.includes('data-state="not-measured"'), `${idioma}: el carril sin medir no declara su estado`);

    // Señalado: dice cuántos cues y qué se observó. Nunca da un parte de buena salud.
    assert.ok(senalado.includes(`3 ${counted(idioma, 3, STUDIO_UI_COPY[idioma].cues)}`), `${idioma}: el carril señalado no cuenta sus cues`);
    assert.ok(contiene(senalado, copy.lowConfidenceWhat), `${idioma}: el carril señalado no explica qué se observó`);
    assert.ok(!contiene(senalado, copy.laneClean), `${idioma}: el carril señalado se declara limpio`);
    assert.ok(!contiene(senalado, copy.notMeasured), `${idioma}: el carril señalado se declara sin medir`);
    assert.ok(senalado.includes(icono("search")), `${idioma}: el carril señalado no lleva la lupa`);

    // Limpio: se midió y no salió nada. No puede decirlo con las palabras de «no se midió».
    assert.ok(contiene(limpio, copy.laneClean), `${idioma}: el carril limpio no dice que se midió`);
    assert.ok(!contiene(limpio, copy.notMeasured), `${idioma}: el carril limpio dice que no se midió`);
    assert.ok(!contiene(limpio, copy.notMeasuredWhy), `${idioma}: el carril limpio explica una falta de medición`);
    assert.ok(!contiene(limpio, copy.lanePartial), `${idioma}: el carril limpio se declara parcial sin serlo`);
    assert.ok(limpio.includes(icono("check")), `${idioma}: el carril limpio no lleva el visto`);

    // Sin medir: lo dice y explica por qué, y **no lleva cuenta**. Donde no hubo medición no puede
    // haber número, que es el falso parte de buena salud que P1-03 existe para no dar.
    assert.ok(contiene(sinMedir, copy.notMeasured), `${idioma}: el carril sin medir no lo dice`);
    assert.ok(contiene(sinMedir, copy.notMeasuredWhy), `${idioma}: el carril sin medir no explica por qué`);
    assert.ok(!contiene(sinMedir, copy.laneClean), `${idioma}: el carril sin medir se declara limpio`);
    assert.ok(!contiene(sinMedir, copy.lanePartial), `${idioma}: el carril sin medir se declara parcial`);
    assert.ok(!contiene(sinMedir, copy.lowConfidenceWhat), `${idioma}: el carril sin medir explica algo que no midió`);
    assert.ok(sinMedir.includes(icono("help")), `${idioma}: el carril sin medir no lleva la interrogación`);

    // Y el cuarto caso, que es el que destapó el parte de buena salud falso: limpio con cues fuera.
    const parcial = pinta(carril("low_confidence", "clean", { skipped: 2, unplaced: 4 }));
    assert.ok(contiene(parcial, copy.lanePartial), `${idioma}: un carril medido a medias no lo dice`);
    assert.ok(!contiene(parcial, copy.laneClean), `${idioma}: un carril medido a medias dice que se midió entero`);
    assert.ok(
      parcial.includes(`2 ${counted(idioma, 2, copy.skippedCues)}`),
      `${idioma}: no se dice cuántos cues quedaron fuera`
    );
    assert.ok(contiene(parcial, copy.unplacedWords), `${idioma}: no se avisa de las palabras sin fila`);
  }
});

test("el panel de cortes en su estado inicial no afirma nada que no haya medido", () => {
  for (const idioma of IDIOMAS) {
    const cortes = SHOTS_UI_COPY[idioma];
    const marcado = montar({ idioma, documento: { cues: CUES, hints: [[], [], []] } });
    const panel = bloque(marcado, PANEL_DE_CORTES, LANZADOR_DE_RECONFORMADO);

    assert.notEqual(panel, "", `${idioma}: no se pintó el panel de cortes`);
    assert.ok(contiene(panel, cortes.detectShots), `${idioma}: no se ofrece detectar`);
    assert.ok(contiene(panel, cortes.detectionCost), `${idioma}: no se dice lo que cuesta antes de pulsar`);

    // Nada de lo que todavía no se sabe: ni un resultado, ni un progreso, ni el imán de cortes.
    assert.ok(!panel.includes("studio-shots-progress"), `${idioma}: se pinta progreso sin haber empezado`);
    assert.ok(!panel.includes("studio-shots-outcome"), `${idioma}: se pinta un resultado sin haber analizado`);
    assert.ok(!panel.includes("studio-shots-snap"), `${idioma}: se ofrece el imán de cortes sin cortes`);
    assert.ok(!contiene(panel, cortes.detecting), `${idioma}: dice que está detectando`);
    assert.ok(!contiene(panel, cortes.cancelDetection), `${idioma}: ofrece cancelar una detección que no corre`);
    assert.ok(!contiene(panel, cortes.noShots), `${idioma}: afirma que no hay cortes sin haber mirado`);
    assert.ok(!contiene(panel, cortes.audioOnly), `${idioma}: afirma que no hay video sin haber mirado`);
    assert.ok(!contiene(panel, cortes.fromCache), `${idioma}: dice venir de la caché sin traer nada`);

    // Y la línea de tiempo tampoco lleva marcas: sin análisis no hay cortes que pintar.
    assert.ok(!marcado.includes("studio-shot-mark"), `${idioma}: hay marcas de corte sin haber analizado`);
  }
});

test("sin proceso principal detrás, el estudio se pinta y desactiva lo que necesitaría el puente", () => {
  const conPuente = bloque(montar({ documento: { cues: CUES, hints: [[], [], []] } }), PANEL_DE_CORTES, LANZADOR_DE_RECONFORMADO);
  const sinPuente = bloque(
    montar({ documento: { cues: CUES, hints: [[], [], []] }, puente: false }),
    PANEL_DE_CORTES,
    LANZADOR_DE_RECONFORMADO
  );

  assert.ok(!conPuente.includes("disabled"), "con puente, detectar debería poder pulsarse");
  assert.ok(sinPuente.includes("disabled"), "sin puente, detectar tiene que quedar desactivado");
  // Y la pantalla entera sigue en pie: no reventar sin puente es la mitad de esta prueba.
  assert.notEqual(sinPuente, "", "sin puente no se pintó el panel de cortes");
});

test("un cue reescrito a mano se queda sin sus pistas editoriales", () => {
  const conPista = montar({ documento: { cues: CUES, hints: PISTAS, lanes: CARRILES } });
  const editado = montar({
    documento: {
      cues: [CUES[0]!, { ...CUES[1]!, manuallyEdited: true }, CUES[2]!],
      hints: PISTAS,
      lanes: CARRILES
    }
  });

  assert.ok(conPista.includes('<ul class="studio-cue-hints">'), "el cue medido debería enseñar su pista");
  // Reteclear el texto no mueve los bordes, así que la clave de la pista sigue casando: sin esta
  // regla la observación sobreviviría citando unas palabras que el usuario acaba de borrar.
  assert.ok(!editado.includes('<ul class="studio-cue-hints">'), "un cue editado a mano no puede conservar la pista de otro texto");
  // El carril sigue diciendo uno: la costura se ve, y es la dirección segura.
  assert.ok(
    bloque(editado, LISTA_DE_CARRILES, "</ul>").includes(`1 ${counted("es", 1, STUDIO_UI_COPY.es.cues)}`),
    "el carril no debería recalcularse con las ediciones a mano"
  );
});

/** El `<article>` de un cue por su número, tal como lo escribe la fila. */
function filaDelCue(marcado: string, numero: number): string {
  const marca = `<span class="studio-cue-number">${numero}</span>`;
  const posicion = marcado.indexOf(marca);
  assert.ok(posicion >= 0, `no encuentro la fila del cue ${numero}`);
  const inicio = marcado.lastIndexOf("<article", posicion);
  return marcado.slice(inicio, marcado.indexOf("</article>", posicion) + "</article>".length);
}

test("la fila enseña su ritmo con las mismas cuentas que el control de calidad (D-102)", () => {
  const documento: Partial<DesktopStudioDocument> = {
    ...DOCUMENTO_LLENO,
    cues: [
      CUES[0]!,
      CUES[1]!,
      { ...CUES[2]!, manuallyEdited: true },
      cue(4, 8_100, 9_000, "Dos líneas\ny la segunda.")
    ],
    hints: [...PISTAS, []]
  };
  const marcado = montar({ documento });

  for (const [numero, actual] of (documento.cues ?? []).entries()) {
    const fila = filaDelCue(marcado, numero + 1);
    // El número sale de la función del QC, no de una cuenta propia: si la fila contara distinto,
    // diría 16 cps al lado de un aviso de 18.
    const cps = Math.round(subtitleReadingSpeed(actual.text, actual.endMs - actual.startMs));
    assert.ok(fila.includes(`<strong>${cps}<!-- --> cps</strong>`) || fila.includes(`<strong>${cps} cps</strong>`),
      `cue ${numero + 1}: debería decir ${cps} cps`);
    // Una cuenta por línea, en el orden del texto.
    const cuentas = [...fila.matchAll(/<i class="(over)?">(\d+)<\/i>/gu)].map((m) => Number(m[2]));
    assert.deepEqual(cuentas, actual.text.split("\n").map((linea) => linea.length), `cue ${numero + 1}: caracteres por línea`);
  }

  // Sólo la línea que se pasa del límite del trabajo se marca, y su fila se tiñe porque el aviso
  // bloquea. Las otras no.
  const larga = filaDelCue(marcado, 2);
  assert.ok(larga.includes(`<i class="over">${LINEA_LARGA.length}</i>`), "la línea larga se marca");
  assert.match(larga.slice(0, larga.indexOf(">")), /studio-cue-warned/u, "la fila con incumplimiento se tiñe");
  // Y dice por qué en la propia fila, con el título del mismo aviso que el globo.
  const avisos = bloque(larga, '<ul class="studio-cue-issues">', "</ul>");
  assert.ok(avisos.length > 0, "la fila con incumplimiento lo dice en la fila");
  const globo = bloque(larga, '<div class="studio-warning-popover"', "</div></div>");
  const titulos = [...avisos.matchAll(/<b>([^<]+)<\/b>/gu)].map((m) => m[1]);
  assert.ok(titulos.length > 0 && titulos.every((titulo) => globo.includes(`<b>${titulo}</b>`)), "los títulos de la fila son los del globo");
  for (const numero of [1, 3, 4]) {
    const fila = filaDelCue(marcado, numero);
    assert.ok(!fila.includes('class="over"'), `cue ${numero}: ninguna línea suya pasa de 42`);
    assert.doesNotMatch(fila.slice(0, fila.indexOf(">")), /studio-cue-warned/u, `cue ${numero}: no se tiñe`);
    assert.ok(!fila.includes("studio-cue-issues"), `cue ${numero}: no tiene nada que decir`);
  }

  // «Edición manual» sólo donde una persona tocó el cue.
  assert.ok(filaDelCue(marcado, 3).includes("studio-cue-manual"), "el cue editado a mano lo dice");
  for (const numero of [1, 2, 4]) {
    assert.ok(!filaDelCue(marcado, numero).includes("studio-cue-manual"), `cue ${numero}: nadie lo tocó`);
  }
});

test("la línea larga de la fila se mide contra el perfil elegido, como el QC (D-102)", () => {
  // 40 caracteres con espacios: cumplen la composición (42) y no el perfil estricto (37).
  const cuarenta = "Cuarenta caracteres justos en una línea.";
  assert.equal(cuarenta.length, 40);
  // Sin espacios ni nada que permita partirla: el QC no la acusa, y la fila tampoco debe.
  const sinCorte = "x".repeat(40);
  const documento: Partial<DesktopStudioDocument> = {
    cues: [cue(1, 1_000, 5_000, cuarenta), cue(2, 5_200, 9_000, sinCorte)],
    hints: [[], []]
  };
  const estricto = FACTORY_QC_PROFILES.find((perfil) => perfil.limits.maxCharactersPerLine === 37);
  assert.ok(estricto, "el perfil de fábrica estricto existe");

  const conEstricto = montar({ documento, perfiles: FACTORY_QC_PROFILES, perfilElegido: estricto.id });
  assert.ok(filaDelCue(conEstricto, 1).includes('<i class="over">40</i>'), "con el estricto, 40 se pasan");
  assert.ok(filaDelCue(conEstricto, 1).includes("studio-cue-issues"), "y el QC lo dice en la misma fila");
  assert.ok(filaDelCue(conEstricto, 2).includes('<i class="">40</i>'), "lo que no admite corte no se marca");

  const sinPerfil = montar({ documento });
  assert.ok(filaDelCue(sinPerfil, 1).includes('<i class="">40</i>'), "contra la composición (42), 40 cumplen");
});

test("volver dice adónde se vuelve, y suelto el estudio dice «cerrar» (D-102)", () => {
  for (const idioma of IDIOMAS) {
    const conVentanaPrincipal = montar({ idioma, documento: DOCUMENTO_LLENO, inicio: "Inicio" });
    const vuelta = bloque(conVentanaPrincipal, '<button type="button" class="studio-back"', "</button>");
    assert.ok(vuelta.includes("Inicio"), `${idioma}: con la ventana detrás, el botón nombra el Inicio`);
    // El nombre del archivo es el título: es lo que se está revisando.
    assert.ok(bloque(conVentanaPrincipal, '<h1 id="studio-title">', "</h1>").includes("pelicula.mkv"), `${idioma}: el título es el archivo`);

    const suelto = montar({ idioma, documento: DOCUMENTO_LLENO });
    const vueltaSuelta = bloque(suelto, '<button type="button" class="studio-back"', "</button>");
    assert.ok(contiene(vueltaSuelta, STUDIO_UI_COPY[idioma].close), `${idioma}: sin ventana, el botón dice cerrar`);
    // La X de la esquina ya no existe: se leía como «descartar».
    assert.ok(!suelto.includes("studio-close"), `${idioma}: no queda la X`);
  }
});

test("tras reconformar mandan las pistas y los carriles del corte nuevo, no los del anterior", () => {
  const reconformado: DesktopConformResult = {
    mediaUrl: "sincro-media://corte-nuevo",
    waveformDataUrl: "data:image/png;base64,iVBORw0KGgo=",
    durationMs: 60_000,
    cues: CUES,
    hints: [[], [{ kind: "low_confidence", words: 3, worst: 0.3, sample: ["cacao"] }], []],
    // El VAD corrió sobre el corte viejo, así que este carril **no se midió** en esta línea de tiempo.
    lanes: [carril("over_silence", "not-measured"), carril("low_confidence", "flagged", { cues: 1 })],
    orphans: [{ startMs: 12_000, endMs: 14_000, text: "Queda sin sitio.", reason: "material-eliminado" }],
    warningCount: 1,
    targetCoverage: 0.92,
    runs: 2
  };
  const copy = STUDIO_UI_COPY.es;
  const marcado = montar({
    documento: {
      cues: CUES,
      // Lo que traía el documento del corte anterior: un carril limpio y una pista de otro carril.
      hints: [[], [{ kind: "over_silence", words: 9, worst: 1, sample: ["viejo"] }], []],
      lanes: [carril("over_silence", "clean"), carril("low_confidence", "clean")]
    },
    conform: reconformado
  });

  // El resumen del reconformado, con su cobertura, sus regiones y el huérfano que hay que mirar.
  assert.ok(marcado.includes("studio-conform-summary"), "falta el resumen del reconformado");
  assert.ok(contiene(marcado, copy.conformResultTitle), "el resumen no se titula");
  assert.ok(contiene(marcado, copy.conformCoverage.replace("{percent}", "92")), "no se dice cuánto del corte nuevo se reconoció");
  assert.ok(contiene(marcado, "Queda sin sitio."), "no se enseña el subtítulo que quedó huérfano");
  assert.ok(contiene(marcado, copy.conformOrphanReasons["material-eliminado"]), "no se dice por qué quedó huérfano");

  // Y la medición que se pinta es la fresca: los carriles del reconformado y su pista, no los del
  // documento anterior. Sin esto, cada pista de un documento recién reconformado quedaría colgada de
  // un cue que ya no es el suyo, y el panel daría por limpio un carril que nadie midió aquí.
  const carriles = bloque(marcado, LISTA_DE_CARRILES, "</ul>");
  assert.ok(carriles.includes('data-state="not-measured"'), "el carril del silencio debería quedar sin medir tras reconformar");
  assert.ok(!carriles.includes('data-state="clean"'), "se conservó un carril limpio del corte anterior");
  const pistas = bloque(marcado, '<ul class="studio-cue-hints">', "</ul>");
  assert.ok(contiene(pistas, EDITORIAL_UI_COPY.es.lowConfidence), "la pista pintada no es la del corte nuevo");
  assert.ok(!contiene(pistas, "viejo"), "sobrevivió una pista del corte anterior");
});

test("ningún texto del estudio se cae al inglés cuando el idioma es otro", () => {
  const propios = (idioma: UiLanguage): string => [
    STUDIO_UI_COPY[idioma],
    EDITORIAL_UI_COPY[idioma],
    SHOTS_UI_COPY[idioma],
    QC_UI_COPY[idioma]
  ].map((tabla) => cadenas(tabla).join("\n")).join("\n");

  // Sólo frases: una palabra suelta como «Zoom» se escribe igual en los nueve idiomas y encontrarla
  // no prueba nada.
  const enIngles = cadenas([STUDIO_UI_COPY.en, EDITORIAL_UI_COPY.en, SHOTS_UI_COPY.en, QC_UI_COPY.en])
    .filter((texto) => texto.length >= 16);
  const enPantalla = montar({
    idioma: "en",
    documento: DOCUMENTO_LLENO,
    perfiles: FACTORY_QC_PROFILES,
    perfilElegido: FACTORY_QC_PROFILES[0]!.id
  });

  // Que la lista tenga de qué hablar. Si ninguna de estas frases llegara al marcado —porque el
  // escenario dejó de montar media pantalla, o porque el escapado cambió— la prueba pasaría en verde
  // sin comprobar nada, que es la peor forma de cobertura. Medido: 21 frases inglesas se pintan.
  const pintadas = enIngles.filter((texto) => contiene(enPantalla, texto));
  assert.ok(
    pintadas.length >= 15,
    `sólo ${pintadas.length} frases inglesas llegan al marcado: esta prueba se quedó sin qué comprobar`
  );

  for (const idioma of IDIOMAS) {
    if (idioma === "en") continue;
    const marcado = montar({ idioma, documento: DOCUMENTO_LLENO, perfiles: FACTORY_QC_PROFILES, perfilElegido: FACTORY_QC_PROFILES[0]!.id });
    const mios = propios(idioma);
    for (const texto of enIngles) {
      // Si el idioma usa esa misma cadena —o la lleva dentro de una suya— no hay nada que reprochar:
      // de las coincidencias declaradas se ocupa `i18n-coverage.test.ts`, que compara valor por valor.
      if (mios.includes(texto)) continue;
      assert.ok(!contiene(marcado, texto), `${idioma}: se pintó en inglés «${texto}»`);
    }
  }
});

test("el estudio aguanta un documento vacío sin transcripción de nada", () => {
  for (const idioma of IDIOMAS) {
    const copy = STUDIO_UI_COPY[idioma];
    const marcado = montar({
      idioma,
      documento: { cues: [], hints: [], lanes: [], waveformDataUrl: null },
      cadencia: null
    });

    assert.ok(marcado.includes('class="studio-shell"'), `${idioma}: no se montó la pantalla vacía`);
    // Sin forma de onda se dice, en vez de dejar un hueco negro que parece un fallo.
    assert.ok(contiene(marcado, copy.waveformUnavailable), `${idioma}: no se avisa de que falta la forma de onda`);
    assert.ok(contiene(marcado, EDITORIAL_UI_COPY[idioma].noMatches), `${idioma}: sin cues, el filtro debería decir que no hay ninguno`);
    assert.ok(
      bloque(marcado, TARJETA_DE_SALUD, "</div>").includes(`<strong>0</strong> ${counted(idioma, 0, copy.cues)}`),
      `${idioma}: la tarjeta de salud no cuenta cero cues`
    );
    assert.ok(!marcado.includes("NaN"), `${idioma}: hay un NaN con el documento vacío`);
    assert.ok(!marcado.includes("undefined"), `${idioma}: hay un undefined con el documento vacío`);
  }
});

/** Todas las cadenas de un objeto de textos, por hondo que esté anidado. */
function cadenas(valor: unknown, salida: string[] = []): string[] {
  if (typeof valor === "string") salida.push(valor);
  else if (valor && typeof valor === "object") {
    for (const hijo of Object.values(valor)) cadenas(hijo, salida);
  }
  return salida;
}
