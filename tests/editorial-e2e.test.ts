import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import {
  emptyProject,
  frozenFromEdits,
  projectPathFor,
  projectReviewsFrom,
  readProject,
  transcriptDigest,
  withReviewed,
  writeProject,
  type ProjectLayout
} from "../apps/desktop/src/project-store.js";
import { readStudioSource, recomposeStudioSource } from "../apps/desktop/src/studio.js";
import type { DesktopStudioCue } from "../apps/desktop/src/contracts.js";
import {
  EDITORIAL_HINT_KINDS,
  type EditorialHintKind
} from "../packages/subtitle-core/src/editorial.js";
import {
  DELIVERY_BLOCKING_WARNING_CODES,
  QC_CODES
} from "../packages/subtitle-core/src/index.js";
import { filterStudioCues, nextFilteredCue } from "../apps/ui/src/studio-filter.js";
import { studioDocumentWarnings } from "../apps/ui/src/studio-warnings.js";

/**
 * P1-03 de punta a punta: **cero falsos «errores» presentados como definitivos, y ningún parte de
 * buena salud falso.**
 *
 * Se prueba contra los módulos de verdad —el lector del resultado normalizado, el almacén de
 * proyectos, el filtro y el mismo evaluador de QC que usa el panel— y contra los dos ficheros reales
 * del repositorio. No hay dobles a propósito: lo que puede romperse aquí no es ninguna de esas
 * piezas por separado, sino la costura entre ellas. El núcleo puede devolver `not-measured`
 * perfectamente y bastaría con que una capa de arriba rellenara el hueco con un valor por defecto
 * para que la pantalla acabara diciendo «limpio» sobre algo que nadie midió.
 *
 * Los dos ficheros de `tests/fixtures` son la razón de que esto no sea un caso raro: el motor local
 * trae `speechIntervals` y **ni una sola** confianza; Azure trae las confianzas y **ningún**
 * intervalo de habla. O sea que en cualquier revisión real uno de los dos carriles está en
 * `not-measured`, y confundirlo con `clean` sería la mentira de todos los días, no la de un caso
 * límite.
 */

const LOCAL = resolve("tests/fixtures/local.normalized.json");
const AZURE = resolve("tests/fixtures/azure.normalized.json");

/** Una duración de sobra: aquí no se está midiendo el recorte contra el final del medio. */
const DURACION = 600_000;
const LAYOUT: ProjectLayout = { charactersPerLine: 42, maxLines: 2, minGapMs: 80 };

function abrir(normalizedPath: string, charactersPerLine = LAYOUT.charactersPerLine, frozen: Parameters<typeof readStudioSource>[5] = []) {
  return readStudioSource(normalizedPath, charactersPerLine, LAYOUT.maxLines, DURACION, LAYOUT.minGapMs, frozen);
}

/** Lo que hace la interfaz al pulsar el botón de revisado: la marca viaja dentro del cue. */
function marcar(cues: readonly DesktopStudioCue[], indices: readonly number[]): DesktopStudioCue[] {
  return cues.map((cue, posicion) => ({ ...cue, reviewed: indices.includes(posicion) }));
}

function carril(lanes: readonly { kind: string; state: string; cues: number }[], kind: EditorialHintKind) {
  const encontrado = lanes.find((entrada) => entrada.kind === kind);
  assert.ok(encontrado, `el carril ${kind} tiene que estar siempre, aunque no se haya podido medir`);
  return encontrado;
}

/** Todos los objetos que hay dentro de un valor, a cualquier profundidad. */
function* objetos(valor: unknown): Generator<Record<string, unknown>> {
  if (Array.isArray(valor)) {
    for (const elemento of valor as readonly unknown[]) yield* objetos(elemento);
    return;
  }
  if (typeof valor === "object" && valor !== null) {
    const objeto = valor as Record<string, unknown>;
    yield objeto;
    for (const elemento of Object.values(objeto)) yield* objetos(elemento);
  }
}

/**
 * Recorre el documento entero y exige que **todo** lo que hable de este carril diga `not-measured`.
 *
 * No basta con mirar `lanes[i].state`: la afirmación de la tanda es que en ninguna parte de lo que
 * cruza el puente aparece ese carril como limpio, y un documento tiene más sitios donde decirlo que
 * el que uno recuerda al escribir la prueba. Una pista de ese tipo también falla aquí —no tiene
 * `state`, así que no puede valer `not-measured`— y eso es exactamente lo que se quiere: si el carril
 * no se midió, no puede haber salido ni una sospecha de él.
 *
 * Devuelve cuántas veces apareció, porque un recorrido que no encuentra nada pasa igual y no prueba
 * nada: quien llama comprueba el número.
 */
function soloComoNoMedido(documento: unknown, kind: EditorialHintKind): number {
  let vistos = 0;
  for (const objeto of objetos(documento)) {
    if (objeto.kind !== kind) continue;
    vistos += 1;
    assert.equal(
      objeto.state,
      "not-measured",
      `el carril ${kind} aparece en el documento como ${JSON.stringify(objeto.state)}: este resultado no trae esa señal, así que decir otra cosa es afirmar algo que nadie comprobó`
    );
  }
  return vistos;
}

/* ------------------------------------------------------------------------------------------------
 * a) y b) — los dos ficheros reales, cada uno con su carril ciego.
 * ---------------------------------------------------------------------------------------------- */

test("motor local: el carril de la confianza no dice «limpio» en ninguna parte del documento", async () => {
  const documento = await abrir(LOCAL);

  // El ancla de todo lo demás: el fichero no trae ni una confianza. Si algún día la trajera, esta
  // prueba tiene que fallar aquí y no más abajo, porque entonces estaría midiendo otra cosa.
  assert.equal(documento.words.length, 19);
  assert.equal(documento.words.filter((palabra) => palabra.confidence !== undefined).length, 0);
  assert.ok(documento.speechIntervals, "el motor local sí entrega el habla detectada");

  assert.equal(carril(documento.lanes, "low_confidence").state, "not-measured");
  assert.equal(carril(documento.lanes, "low_confidence").cues, 0);
  // Y el otro carril sí se midió y salió limpio: eso es una afirmación con algo detrás, y sin ella
  // la prueba no distinguiría «no se midió» de «este documento no dice nada de nadie».
  assert.equal(carril(documento.lanes, "over_silence").state, "clean");
  assert.deepEqual(documento.hints, [[], []]);

  assert.equal(soloComoNoMedido(documento, "low_confidence"), 1);

  // Y no se cae por el camino: recomponer vuelve a repartir las palabras y a recalcular los carriles,
  // que es donde un valor por defecto se colaría sin que nadie lo notara.
  for (const ancho of [12, 24, 70]) {
    const recompuesto = recomposeStudioSource(
      documento.words,
      ancho,
      LAYOUT.maxLines,
      DURACION,
      LAYOUT.minGapMs,
      [],
      documento.speechIntervals
    );
    assert.equal(
      soloComoNoMedido(recompuesto, "low_confidence"),
      1,
      `con ${ancho} caracteres por línea el carril de confianza dejó de decir «no se midió»`
    );
  }
});

test("motor Azure: el carril del silencio no dice «limpio» en ninguna parte del documento", async () => {
  const documento = await abrir(AZURE);

  assert.equal(documento.words.length, 19);
  assert.equal(documento.words.filter((palabra) => palabra.confidence !== undefined).length, 19);
  assert.equal(documento.speechIntervals, null, "Azure no entrega intervalos de habla");

  assert.equal(carril(documento.lanes, "over_silence").state, "not-measured");
  assert.equal(carril(documento.lanes, "over_silence").cues, 0);
  // Las 19 confianzas están muy por encima del umbral de fábrica, así que aquí «limpio» sí se ganó.
  assert.equal(carril(documento.lanes, "low_confidence").state, "clean");
  assert.deepEqual(documento.hints, [[], []]);

  assert.equal(soloComoNoMedido(documento, "over_silence"), 1);

  for (const ancho of [12, 24, 70]) {
    const recompuesto = recomposeStudioSource(
      documento.words,
      ancho,
      LAYOUT.maxLines,
      DURACION,
      LAYOUT.minGapMs,
      [],
      documento.speechIntervals
    );
    assert.equal(
      soloComoNoMedido(recompuesto, "over_silence"),
      1,
      `con ${ancho} caracteres por línea el carril del silencio dejó de decir «no se midió»`
    );
  }
});

/* ------------------------------------------------------------------------------------------------
 * La otra mitad de la aceptación: una sospecha no puede acabar contada como un fallo.
 * ---------------------------------------------------------------------------------------------- */

test("una pista no entra en el vocabulario del fallo por ninguna puerta", async () => {
  for (const kind of EDITORIAL_HINT_KINDS) {
    assert.equal(
      (QC_CODES as readonly string[]).includes(kind),
      false,
      `${kind} se coló en QC_CODES: desde ahí el perfil le pondría severidad y una sospecha se enseñaría como un incumplimiento medido`
    );
    assert.equal((DELIVERY_BLOCKING_WARNING_CODES as readonly string[]).includes(kind), false);
  }

  // Y sobre material señalado de verdad, no sólo en las listas: un documento con cuatro cues bajo
  // sospecha tiene que seguir teniendo tres de ellos sin ni un aviso.
  const { raiz, ruta } = await documentoConHablaRecortada();
  try {
    const documento = await abrir(ruta, 12);
    const avisos = studioDocumentWarnings(documento.cues, 12, LAYOUT.minGapMs, DURACION, "es");
    assert.equal(documento.hints.filter((pistas) => pistas.length > 0).length, 4);

    documento.cues.forEach((cue, indice) => {
      for (const codigo of cue.warningCodes) {
        assert.equal(
          (EDITORIAL_HINT_KINDS as readonly string[]).includes(codigo),
          false,
          `el cue ${indice + 1} lleva ${codigo} entre sus avisos, y eso es una sospecha vestida de hecho`
        );
      }
      for (const detalle of avisos[indice] ?? []) {
        assert.equal((EDITORIAL_HINT_KINDS as readonly string[]).includes(detalle.code), false);
      }
      // Una pista no tiene severidad y no puede tenerla: ver `editorial.ts`.
      for (const pista of documento.hints[indice] ?? []) {
        assert.equal("severity" in pista, false, "una pista no lleva severidad, y no es un campo que falte");
      }
    });

    // El caso concreto que la aceptación describe: cues con sospecha y sin ningún incumplimiento.
    for (const indice of [3, 4, 5]) {
      assert.equal(documento.hints[indice]?.length, 1, `el cue ${indice + 1} tenía que traer una sospecha`);
      assert.equal(avisos[indice]?.length, 0, `y no puede traer ningún aviso: el cue ${indice + 1} cumple las reglas`);
    }
  } finally {
    await rm(raiz, { recursive: true, force: true }).catch(() => undefined);
  }
});

/* ------------------------------------------------------------------------------------------------
 * c) Marcar, guardar y volver a abrir.
 * ---------------------------------------------------------------------------------------------- */

async function carpeta(prefijo: string): Promise<string> {
  return mkdtemp(join(tmpdir(), prefijo));
}

test("marcar revisado, guardar el proyecto y reabrir: las marcas siguen ahí", async () => {
  const raiz = await carpeta("sincro-p103-marcas-");
  try {
    const rutaProyecto = projectPathFor(raiz, join(raiz, "entrevista.mp4"));

    // Sesión uno: se abre, se da por bueno el primer cue y se guarda.
    const primera = await abrir(LOCAL);
    assert.deepEqual(primera.cues.map((cue) => cue.reviewed), [false, false], "recién compuesto no lo ha mirado nadie");
    const marcados = marcar(primera.cues, [0]);

    // Es el mismo camino que `studio:persist`: las marcas salen de los cues que manda la interfaz.
    const proyecto = {
      ...emptyProject(LAYOUT, transcriptDigest(primera.words), "2026-08-26T10:00:00.000Z"),
      reviews: projectReviewsFrom(marcados)
    };
    assert.deepEqual(proyecto.reviews, [{ startMs: 520, endMs: 2980 }]);
    await writeProject(rutaProyecto, proyecto);

    // Está en el disco, con el número de esquema nuevo y no sólo en memoria.
    const enDisco = JSON.parse(await readFile(rutaProyecto, "utf8")) as Record<string, unknown>;
    assert.equal(enDisco.schemaVersion, 2);
    assert.deepEqual(enDisco.reviews, [{ startMs: 520, endMs: 2980 }]);

    // Sesión dos: la aplicación se cerró y se vuelve a abrir.
    const leido = await readProject(rutaProyecto);
    assert.ok(leido);
    const segunda = withReviewed((await abrir(LOCAL)).cues, leido.reviews);
    assert.deepEqual(segunda.map((cue) => cue.reviewed), [true, false]);
    assert.equal(segunda[0]?.text, primera.cues[0]?.text, "y la marca sigue puesta sobre el mismo texto");
  } finally {
    await rm(raiz, { recursive: true, force: true }).catch(() => undefined);
  }
});

/* ------------------------------------------------------------------------------------------------
 * d) Recomponer: las dos mitades de la regla del tramo idéntico.
 * ---------------------------------------------------------------------------------------------- */

test("recomponer: la marca sobrevive donde el tramo no cambió y se pierde donde sí", async () => {
  const documento = await abrir(LOCAL);
  assert.deepEqual(
    documento.cues.map((cue) => `${cue.startMs}-${cue.endMs}`),
    ["520-2980", "3920-8080"],
    "si el compositor cambia, esta prueba mide otra cosa y hay que volver a elegir los anchos"
  );
  const marcados = marcar(documento.cues, [0, 1]);

  // A 24 caracteres por línea el primer cue sale idéntico y el segundo se parte en dos. Es el caso
  // que hace falta para ver las dos mitades de la regla en la misma recomposición, y sale del
  // material real: no hay nada preparado aquí.
  const recompuesto = recomposeStudioSource(
    documento.words,
    24,
    LAYOUT.maxLines,
    DURACION,
    LAYOUT.minGapMs,
    [],
    documento.speechIntervals
  );
  assert.deepEqual(
    recompuesto.cues.map((cue) => `${cue.startMs}-${cue.endMs}`),
    ["520-2980", "3920-6540", "6620-8080"]
  );

  // El mismo camino que `studio:recompose`: las marcas salen de los cues que trae la interfaz.
  const conMarcas = withReviewed(recompuesto.cues, projectReviewsFrom(marcados));
  assert.deepEqual(
    conMarcas.map((cue) => cue.reviewed),
    [true, false, false],
    "el tramo intacto conserva la marca; los dos trozos del que se partió no son el texto que alguien leyó"
  );

  /**
   * Y la pérdida es de verdad: volver al ancho de antes **no** la resucita.
   *
   * Podría parecer que sí, porque el cue vuelve a tener los bordes de antes; pero la marca ya no
   * viaja en la lista de cues, y aquí las marcas salen de esa lista. Eso es lo correcto: si volviera
   * sola, la aplicación estaría recordando que alguien aprobó un texto que en algún momento dejó de
   * existir, y afirmarlo es justo lo que P1-03 prohíbe.
   */
  const vuelta = recomposeStudioSource(
    documento.words,
    LAYOUT.charactersPerLine,
    LAYOUT.maxLines,
    DURACION,
    LAYOUT.minGapMs,
    [],
    documento.speechIntervals
  );
  assert.deepEqual(withReviewed(vuelta.cues, projectReviewsFrom(conMarcas)).map((cue) => cue.reviewed), [true, false]);
});

test("la marca que se pierde al recomponer sigue en el proyecto hasta el siguiente guardado", async () => {
  /**
   * La consecuencia práctica del punto anterior, que conviene tener escrita: recomponer no escribe
   * nada. Lo que se cayó de la lista de cues sigue en el archivo, así que reabrir con el ancho de
   * entonces lo recupera; el siguiente guardado, en cambio, se lleva por delante lo que ya no está
   * marcado. No es una contradicción con la regla del tramo idéntico: la regla decide qué se enseña
   * como revisado, y el archivo guarda lo que alguien aprobó mientras nadie lo sustituya.
   */
  const raiz = await carpeta("sincro-p103-persistencia-");
  try {
    const rutaProyecto = projectPathFor(raiz, join(raiz, "entrevista.mp4"));
    const documento = await abrir(LOCAL);
    const proyecto = {
      ...emptyProject(LAYOUT, transcriptDigest(documento.words), "2026-08-26T10:00:00.000Z"),
      reviews: projectReviewsFrom(marcar(documento.cues, [0, 1]))
    };
    await writeProject(rutaProyecto, proyecto);

    const guardado = await readProject(rutaProyecto);
    assert.ok(guardado);
    assert.equal(guardado.reviews.length, 2);

    const estrecho = recomposeStudioSource(documento.words, 24, LAYOUT.maxLines, DURACION, LAYOUT.minGapMs, [], documento.speechIntervals);
    assert.deepEqual(withReviewed(estrecho.cues, guardado.reviews).map((cue) => cue.reviewed), [true, false, false]);
    // Y al volver al ancho de antes las dos marcas guardadas vuelven a encajar.
    assert.deepEqual(withReviewed(documento.cues, guardado.reviews).map((cue) => cue.reviewed), [true, true]);
  } finally {
    await rm(raiz, { recursive: true, force: true }).catch(() => undefined);
  }
});

/* ------------------------------------------------------------------------------------------------
 * e) Un proyecto de antes de que esto existiera.
 * ---------------------------------------------------------------------------------------------- */

test("un proyecto de esquema 1 se abre sin marcas y sin perder lo escrito a mano", async () => {
  const raiz = await carpeta("sincro-p103-esquema1-");
  try {
    const rutaProyecto = projectPathFor(raiz, join(raiz, "entrevista.mp4"));
    // Escrito a mano y no con `writeProject`, porque lo que se prueba es leer un archivo que se
    // guardó cuando el campo `reviews` no existía. Con la función de hoy no se puede fabricar.
    await writeFile(rutaProyecto, `${JSON.stringify({
      schemaVersion: 1,
      updatedAt: "2026-08-01T10:00:00.000Z",
      layout: LAYOUT,
      transcriptDigest: "",
      edits: [{ startMs: 3920, endMs: 8080, text: "Esto lo escribí yo", lines: ["Esto lo escribí yo"] }],
      versions: [{ savedAt: "2026-08-01T10:00:00.000Z", layout: LAYOUT, cueCount: 2, edits: [] }]
    }, null, 2)}\n`, "utf8");

    const leido = await readProject(rutaProyecto);
    assert.ok(leido, "un esquema viejo se lee, no se rechaza: dentro está el trabajo manual de alguien");
    assert.deepEqual(leido.reviews, [], "y sale sin marcas, porque en su día no había ninguna que guardar");
    assert.equal(leido.schemaVersion, 2, "se migra hacia arriba");
    assert.equal(leido.edits.length, 1);
    assert.equal(leido.versions.length, 1);

    const documento = await abrir(LOCAL, LAYOUT.charactersPerLine, frozenFromEdits(leido.edits));
    const cues = withReviewed(documento.cues, leido.reviews);
    assert.deepEqual(cues.map((cue) => cue.reviewed), [false, false]);
    assert.equal(cues[1]?.text, "Esto lo escribí yo", "la edición manual del archivo viejo tiene que volver");
    assert.equal(cues[1]?.manuallyEdited, true);
    assert.equal(documento.preserved, 1);
    // El cue escrito a mano queda fuera del reparto de pistas, y su lista vacía dice «no se le pudo
    // mirar», no «está limpio»: quien lo dice es el carril, y aquí sigue habiendo dos.
    assert.deepEqual(documento.hints, [[], []]);
    assert.equal(documento.lanes.length, 2);
  } finally {
    await rm(raiz, { recursive: true, force: true }).catch(() => undefined);
  }
});

/* ------------------------------------------------------------------------------------------------
 * f) Filtrar y navegar sobre el documento real.
 * ---------------------------------------------------------------------------------------------- */

/**
 * El mismo material real con el habla recortada a los primeros 3,3 s.
 *
 * **El recorte es deliberado y no es una medición**: el VAD del fixture detecta habla hasta 8,5 s y
 * con eso ninguna palabra queda fuera, que es justo lo que hace falta para las pruebas de arriba y
 * lo que no sirve aquí. Un documento sin ni una sospecha no prueba nada sobre el filtro de
 * sospechas, y un «pasa» sobre una lista vacía es el mismo parte de buena salud falso visto desde
 * otro lado. Las palabras, los tiempos y el resto del archivo son los del fichero de verdad.
 */
async function documentoConHablaRecortada(): Promise<{ raiz: string; ruta: string }> {
  const raiz = await carpeta("sincro-p103-filtro-");
  const original = JSON.parse(await readFile(LOCAL, "utf8")) as Record<string, unknown>;
  const ruta = join(raiz, "local-recortado.normalized.json");
  await writeFile(ruta, `${JSON.stringify({ ...original, speechIntervals: [{ startMs: 200, endMs: 3300 }] })}\n`, "utf8");
  return { raiz, ruta };
}

test("filtrar sobre el documento real separa los hechos de las sospechas", async () => {
  const { raiz, ruta } = await documentoConHablaRecortada();
  try {
    const documento = await abrir(ruta, 12);
    // Los avisos salen del mismo evaluador que pinta el panel de QC, no de un recuento inventado
    // aquí: si los dos cubos se mezclaran en la aplicación, esta prueba tiene que enterarse.
    const avisos = studioDocumentWarnings(documento.cues, 12, LAYOUT.minGapMs, DURACION, "es");

    assert.equal(documento.cues.length, 6);
    assert.equal(carril(documento.lanes, "over_silence").state, "flagged");
    assert.equal(carril(documento.lanes, "over_silence").cues, 4);
    // El carril ciego sigue ciego aunque el otro tenga cosas que contar.
    assert.equal(soloComoNoMedido(documento, "low_confidence"), 1);

    assert.deepEqual(filterStudioCues(documento.cues, avisos, documento.hints, "all"), [0, 1, 2, 3, 4, 5]);
    assert.deepEqual(filterStudioCues(documento.cues, avisos, documento.hints, "unreviewed"), [0, 1, 2, 3, 4, 5]);

    const conAvisos = filterStudioCues(documento.cues, avisos, documento.hints, "issues");
    const conPistas = filterStudioCues(documento.cues, avisos, documento.hints, "hints");
    assert.deepEqual(conAvisos, [1, 2], "los incumplimientos medidos del perfil");
    assert.deepEqual(conPistas, [2, 3, 4, 5], "las sospechas del detector de habla");
    // Se cruzan en uno y no coinciden en el resto: son dos cubos distintos, y esto lo demuestra
    // mejor que compararlos entre sí. Un cue que sólo tiene sospecha no aparece entre los avisos.
    assert.equal(conAvisos.includes(3), false);
    assert.equal(conPistas.includes(1), false);

    // Y marcar revisado no borra lo medido: sólo saca al cue de «por revisar».
    const marcados = marcar(documento.cues, [0, 3]);
    assert.deepEqual(filterStudioCues(marcados, avisos, documento.hints, "unreviewed"), [1, 2, 4, 5]);
    assert.deepEqual(filterStudioCues(marcados, avisos, documento.hints, "issues"), [1, 2]);
    assert.deepEqual(filterStudioCues(marcados, avisos, documento.hints, "hints"), [2, 3, 4, 5]);
  } finally {
    await rm(raiz, { recursive: true, force: true }).catch(() => undefined);
  }
});

test("navegar da la vuelta en las dos direcciones sobre el documento real", async () => {
  const { raiz, ruta } = await documentoConHablaRecortada();
  try {
    const documento = await abrir(ruta, 12);
    const avisos = studioDocumentWarnings(documento.cues, 12, LAYOUT.minGapMs, DURACION, "es");
    const conPistas = filterStudioCues(documento.cues, avisos, documento.hints, "hints");
    assert.deepEqual(conPistas, [2, 3, 4, 5]);

    // Una pasada entera hacia adelante desde antes de la primera coincidencia, y la vuelta al final.
    const recorrido: number[] = [];
    let posicion = 0;
    for (let paso = 0; paso < 5; paso += 1) {
      const siguiente = nextFilteredCue(conPistas, posicion, 1);
      assert.ok(siguiente !== null);
      recorrido.push(siguiente);
      posicion = siguiente;
    }
    assert.deepEqual(recorrido, [2, 3, 4, 5, 2], "al llegar a la última se vuelve a la primera");

    // Y hacia atrás, incluida la vuelta por el otro extremo.
    const atras: number[] = [];
    posicion = 3;
    for (let paso = 0; paso < 3; paso += 1) {
      const anterior = nextFilteredCue(conPistas, posicion, -1);
      assert.ok(anterior !== null);
      atras.push(anterior);
      posicion = anterior;
    }
    assert.deepEqual(atras, [2, 5, 4]);

    // Con un filtro que no selecciona nada no hay a dónde ir, y eso también hay que decirlo bien:
    // ningún cue está revisado todavía, así que el filtro de «revisados» no existe; el que se queda
    // vacío aquí es el de avisos sobre un documento sin ninguno.
    const documentoLimpio = await abrir(LOCAL);
    const sinAvisos = studioDocumentWarnings(documentoLimpio.cues, LAYOUT.charactersPerLine, LAYOUT.minGapMs, DURACION, "es");
    const vacio = filterStudioCues(documentoLimpio.cues, sinAvisos, documentoLimpio.hints, "hints");
    assert.deepEqual(vacio, []);
    assert.equal(nextFilteredCue(vacio, 0, 1), null);
    assert.equal(nextFilteredCue(vacio, 0, -1), null);
  } finally {
    await rm(raiz, { recursive: true, force: true }).catch(() => undefined);
  }
});
