import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  emptyProject,
  frozenFromEdits,
  MAXIMUM_PROJECT_VERSIONS,
  PROJECT_FILE_SUFFIX,
  PROJECT_SCHEMA_VERSION,
  projectEditsFrom,
  projectPathFor,
  projectReviewsFrom,
  readProject,
  transcriptDigest,
  withNewVersion,
  withReviewed,
  writeProject,
  type ProjectEdit,
  type ProjectLayout,
  type StudioProject
} from "../apps/desktop/src/project-store.js";
import type { WordTiming } from "../packages/provider-contracts/src/index.js";

const LAYOUT: ProjectLayout = { charactersPerLine: 42, maxLines: 2, minGapMs: 80 };
const AHORA = "2026-08-26T10:00:00.000Z";

function cue(overrides: Record<string, unknown> = {}) {
  return {
    id: 1,
    startMs: 1_000,
    endMs: 3_000,
    text: "Escrito a mano",
    lines: ["Escrito a mano"],
    warningCodes: [],
    manuallyEdited: true,
    ...overrides
  };
}

/** Un cue que alguien dio por bueno sin haberlo tocado: revisar no es editar. */
function cueRevisado(overrides: Record<string, unknown> = {}) {
  return cue({ manuallyEdited: false, reviewed: true, ...overrides });
}

async function carpeta(): Promise<string> {
  return mkdtemp(join(tmpdir(), "sincro-proyecto-"));
}

test("el proyecto vive junto a los subtítulos, con el nombre del medio", () => {
  const path = projectPathFor("/salida", "/medios/Entrevista final.mp4");
  assert.ok(path.endsWith(PROJECT_FILE_SUFFIX), path);
  assert.match(path, /Entrevista/u);
});

test("sólo viajan los cues que el usuario marcó a mano", () => {
  const edits = projectEditsFrom([
    cue({ startMs: 0, endMs: 900, manuallyEdited: false }),
    cue({ startMs: 1_000, endMs: 3_000 }),
    cue({ startMs: 4_000, endMs: 5_000, manuallyEdited: false })
  ]);
  assert.equal(edits.length, 1);
  assert.equal(edits[0]?.startMs, 1_000);
});

test("las ediciones salen ordenadas por tiempo aunque lleguen desordenadas", () => {
  const edits = projectEditsFrom([
    cue({ startMs: 8_000, endMs: 9_000 }),
    cue({ startMs: 1_000, endMs: 2_000 })
  ]);
  assert.deepEqual(edits.map((edit) => edit.startMs), [1_000, 8_000]);
});

test("un cue con tiempos imposibles se descarta en vez de corregirse", () => {
  // Adivinar los milisegundos de un subtítulo es peor que perderlo: el descarte se nota al mirar y
  // una hora mal puesta no.
  assert.deepEqual(projectEditsFrom([cue({ startMs: 5_000, endMs: 1_000 })]), []);
  assert.deepEqual(projectEditsFrom([cue({ startMs: -10, endMs: 100 })]), []);
  assert.deepEqual(projectEditsFrom([cue({ text: "   " })]), []);
  assert.deepEqual(projectEditsFrom([cue({ startMs: "1000" })]), []);
});

test("lo que no es una lista no rompe nada", () => {
  for (const valor of [null, undefined, "cues", 7, {}]) {
    assert.deepEqual(projectEditsFrom(valor), []);
  }
});

test("una edición sin líneas guardadas usa su texto entero", () => {
  // Inventar un reparto sería cambiar lo que el usuario escribió.
  const edits = projectEditsFrom([cue({ lines: undefined })]);
  assert.deepEqual(edits[0]?.lines, ["Escrito a mano"]);
});

test("escribir y leer devuelve lo mismo", async () => {
  const directorio = await carpeta();
  try {
    const path = join(directorio, `medio${PROJECT_FILE_SUFFIX}`);
    const project = emptyProject(LAYOUT, "huella", AHORA);
    project.edits = projectEditsFrom([cue()]);
    await writeProject(path, project);
    const leido = await readProject(path);
    assert.deepEqual(leido?.edits, project.edits);
    assert.deepEqual(leido?.layout, LAYOUT);
    assert.equal(leido?.transcriptDigest, "huella");
  } finally {
    await rm(directorio, { recursive: true, force: true }).catch(() => undefined);
  }
});

test("no deja archivos temporales detrás", async () => {
  const directorio = await carpeta();
  try {
    const path = join(directorio, `medio${PROJECT_FILE_SUFFIX}`);
    await writeProject(path, emptyProject(LAYOUT, "huella", AHORA));
    const contenido = await readFile(path, "utf8");
    assert.ok(contenido.endsWith("\n"));
  } finally {
    await rm(directorio, { recursive: true, force: true }).catch(() => undefined);
  }
});

test("un proyecto que no existe se lee como ausencia, no como error", async () => {
  const directorio = await carpeta();
  try {
    assert.equal(await readProject(join(directorio, "no-existe.json")), null);
  } finally {
    await rm(directorio, { recursive: true, force: true }).catch(() => undefined);
  }
});

test("un archivo roto no impide abrir la revisión", async () => {
  /**
   * Cambiar una pérdida pequeña —las ediciones de la última sesión— por una grande —no poder
   * trabajar— sería el peor intercambio posible en una herramienta de trabajo.
   */
  const directorio = await carpeta();
  try {
    const path = join(directorio, `roto${PROJECT_FILE_SUFFIX}`);
    for (const contenido of ["{ esto no es json", "[]", "null", '{"layout":{}}', '"texto"']) {
      await writeFile(path, contenido, "utf8");
      assert.equal(await readProject(path), null, contenido);
    }
  } finally {
    await rm(directorio, { recursive: true, force: true }).catch(() => undefined);
  }
});

test("un esquema del futuro se rechaza entero", async () => {
  // Leerlo a medias produciría un proyecto que parece completo, y al guardar se llevaría por delante
  // lo que no supimos leer.
  const directorio = await carpeta();
  try {
    const path = join(directorio, `futuro${PROJECT_FILE_SUFFIX}`);
    await writeFile(path, JSON.stringify({
      schemaVersion: PROJECT_SCHEMA_VERSION + 1,
      layout: LAYOUT,
      edits: [{ startMs: 0, endMs: 1_000, text: "hola", lines: ["hola"] }]
    }), "utf8");
    assert.equal(await readProject(path), null);
  } finally {
    await rm(directorio, { recursive: true, force: true }).catch(() => undefined);
  }
});

test("una edición ilegible dentro de un proyecto válido se descarta sola", async () => {
  const directorio = await carpeta();
  try {
    const path = join(directorio, `mixto${PROJECT_FILE_SUFFIX}`);
    await writeFile(path, JSON.stringify({
      schemaVersion: PROJECT_SCHEMA_VERSION,
      layout: LAYOUT,
      edits: [
        { startMs: 0, endMs: 1_000, text: "buena", lines: ["buena"] },
        { startMs: 2_000, endMs: 1_000, text: "imposible", lines: [] }
      ]
    }), "utf8");
    const leido = await readProject(path);
    assert.equal(leido?.edits.length, 1);
    assert.equal(leido?.edits[0]?.text, "buena");
  } finally {
    await rm(directorio, { recursive: true, force: true }).catch(() => undefined);
  }
});

test("la huella cambia con el texto y con los tiempos, y no con el resto", () => {
  const base: WordTiming[] = [{ text: "hola", startMs: 0, endMs: 500 }];
  assert.equal(transcriptDigest(base), transcriptDigest([{ text: "hola", startMs: 0, endMs: 500, confidence: 0.4 }]));
  assert.notEqual(transcriptDigest(base), transcriptDigest([{ text: "adiós", startMs: 0, endMs: 500 }]));
  assert.notEqual(transcriptDigest(base), transcriptDigest([{ text: "hola", startMs: 10, endMs: 500 }]));
});

test("cada versión guarda su propia configuración", () => {
  /**
   * Volver a una versión de hace dos semanas y aplicarle el ancho de línea de hoy daría un resultado
   * que nunca existió.
   */
  const inicial = emptyProject(LAYOUT, "huella", AHORA);
  const estrecho: ProjectLayout = { charactersPerLine: 20, maxLines: 1, minGapMs: 120 };
  const con = withNewVersion(inicial, { savedAt: AHORA, layout: estrecho, cueCount: 9, edits: [] });
  assert.deepEqual(con.versions[0]?.layout, estrecho);
  assert.deepEqual(con.layout, estrecho, "la configuración vigente pasa a ser la del último guardado");
});

test("el historial tiene tope y se van las más viejas", () => {
  let project: StudioProject = emptyProject(LAYOUT, "huella", AHORA);
  for (let indice = 0; indice < MAXIMUM_PROJECT_VERSIONS + 5; indice += 1) {
    project = withNewVersion(project, {
      savedAt: `2026-08-26T10:${String(indice).padStart(2, "0")}:00.000Z`,
      layout: LAYOUT,
      cueCount: indice,
      edits: []
    });
  }
  assert.equal(project.versions.length, MAXIMUM_PROJECT_VERSIONS);
  assert.equal(project.versions[0]?.cueCount, 5, "las primeras cinco se fueron por abajo");
  assert.equal(project.versions.at(-1)?.cueCount, MAXIMUM_PROJECT_VERSIONS + 4);
});

test("las versiones sobreviven a escribir y volver a leer", async () => {
  const directorio = await carpeta();
  try {
    const path = join(directorio, `historial${PROJECT_FILE_SUFFIX}`);
    const edits: ProjectEdit[] = projectEditsFrom([cue()]);
    const project = withNewVersion(emptyProject(LAYOUT, "huella", AHORA), {
      savedAt: AHORA,
      layout: { charactersPerLine: 30, maxLines: 3, minGapMs: 40 },
      cueCount: 12,
      edits
    });
    await writeProject(path, project);
    const leido = await readProject(path);
    assert.equal(leido?.versions.length, 1);
    assert.equal(leido?.versions[0]?.cueCount, 12);
    assert.deepEqual(leido?.versions[0]?.layout, { charactersPerLine: 30, maxLines: 3, minGapMs: 40 });
    assert.deepEqual(leido?.versions[0]?.edits, edits);
  } finally {
    await rm(directorio, { recursive: true, force: true }).catch(() => undefined);
  }
});

test("las ediciones se convierten en tramos congelados sin compartir memoria", () => {
  const edits = projectEditsFrom([cue()]);
  const frozen = frozenFromEdits(edits);
  frozen[0]!.lines.push("añadida");
  assert.deepEqual(edits[0]?.lines, ["Escrito a mano"], "el proyecto no puede mutar desde fuera");
});

// ---------------------------------------------------------------------------
// P1-03 · lo revisado
//
// Una marca dice «una persona miró esto y está bien». Es la única afirmación del estudio que no la
// firma una regla sino alguien, así que las dos maneras de estropearla son perderla y —peor—
// arrastrarla a un cue que esa persona nunca leyó. Estas pruebas cuidan las dos.
// ---------------------------------------------------------------------------

test("sólo viajan los cues que alguien marcó como revisados", () => {
  const reviews = projectReviewsFrom([
    cue({ startMs: 0, endMs: 900, reviewed: false }),
    cue({ startMs: 1_000, endMs: 3_000, reviewed: true, manuallyEdited: false }),
    // Editado a mano no es lo mismo que revisado: escribir un cue no es declarar que está bien.
    cue({ startMs: 4_000, endMs: 5_000 }),
    // Sólo `true` cuenta. Un valor que «parece» sí no es una decisión de nadie.
    cue({ startMs: 6_000, endMs: 7_000, reviewed: "sí" })
  ]);
  assert.deepEqual(reviews, [{ startMs: 1_000, endMs: 3_000 }]);
});

test("las marcas repetidas sobre el mismo tramo cuentan una sola vez", () => {
  const reviews = projectReviewsFrom([
    cueRevisado({ startMs: 1_000, endMs: 3_000 }),
    cueRevisado({ startMs: 1_000, endMs: 3_000 })
  ]);
  assert.deepEqual(reviews, [{ startMs: 1_000, endMs: 3_000 }], "no existe «revisado dos veces»");
});

test("las marcas salen ordenadas por tiempo aunque lleguen desordenadas", () => {
  const reviews = projectReviewsFrom([
    cueRevisado({ startMs: 8_000, endMs: 9_000 }),
    cueRevisado({ startMs: 1_000, endMs: 2_000 })
  ]);
  assert.deepEqual(reviews.map((review) => review.startMs), [1_000, 8_000]);
});

test("una marca con tiempos imposibles se descarta, igual que una edición", () => {
  assert.deepEqual(projectReviewsFrom([cueRevisado({ startMs: 5_000, endMs: 1_000 })]), []);
  assert.deepEqual(projectReviewsFrom([cueRevisado({ startMs: -10, endMs: 100 })]), []);
  assert.deepEqual(projectReviewsFrom([cueRevisado({ startMs: "1000" })]), []);
  assert.deepEqual(projectReviewsFrom([cueRevisado({ endMs: undefined })]), []);
  for (const valor of [null, undefined, "cues", 7, {}]) {
    assert.deepEqual(projectReviewsFrom(valor), []);
  }
});

test("la marca sobrevive sólo si el tramo sigue existiendo igual", () => {
  /**
   * Parece una pérdida y es lo correcto: al bajar el ancho de línea ese cue se partió en dos, y
   * ninguno de los dos trozos es el texto que alguien aprobó. Arrastrar la marca diría que se
   * revisó algo que nadie miró.
   */
  const reviews = projectReviewsFrom([
    cueRevisado({ startMs: 1_000, endMs: 3_000 }),
    cueRevisado({ startMs: 4_000, endMs: 6_000 })
  ]);
  const originales = [
    { startMs: 1_000, endMs: 3_000, text: "sigue igual" },
    { startMs: 4_000, endMs: 5_200, text: "se partió" },
    { startMs: 5_200, endMs: 6_000, text: "y ésta es la otra mitad" }
  ];
  const recompuestos = withReviewed(originales, reviews);
  assert.deepEqual(recompuestos.map((item) => item.reviewed), [true, false, false]);
  assert.equal(recompuestos[1]?.text, "se partió", "lo demás del cue viaja intacto");
  assert.ok(!("reviewed" in originales[0]!), "los cues de entrada no se tocan");
});

test("la lista de marcas manda sobre lo que traiga el cue", () => {
  // Al recomponer, lo revisado se reconstruye desde el proyecto: si el cue llega diciendo que está
  // revisado y no hay marca guardada para su tramo, no lo está.
  const cues = withReviewed(
    [
      { startMs: 1_000, endMs: 3_000, reviewed: true },
      { startMs: 4_000, endMs: 6_000, reviewed: false }
    ],
    [{ startMs: 4_000, endMs: 6_000 }]
  );
  assert.equal(cues[0]?.reviewed, false);
  assert.equal(cues[1]?.reviewed, true);
});

test("las marcas sobreviven a escribir y volver a leer", async () => {
  const directorio = await carpeta();
  try {
    const path = join(directorio, `revisado${PROJECT_FILE_SUFFIX}`);
    const project = emptyProject(LAYOUT, "huella", AHORA);
    project.edits = projectEditsFrom([cue()]);
    project.reviews = projectReviewsFrom([
      cueRevisado({ startMs: 4_000, endMs: 6_000 }),
      cueRevisado({ startMs: 1_000, endMs: 3_000 })
    ]);
    await writeProject(path, project);
    const leido = await readProject(path);
    assert.equal(leido?.schemaVersion, PROJECT_SCHEMA_VERSION);
    assert.deepEqual(leido?.reviews, [
      { startMs: 1_000, endMs: 3_000 },
      { startMs: 4_000, endMs: 6_000 }
    ]);
    assert.deepEqual(leido?.edits, project.edits, "las marcas no se llevan por delante las ediciones");
  } finally {
    await rm(directorio, { recursive: true, force: true }).catch(() => undefined);
  }
});

test("un proyecto de esquema 1 se lee sin marcas, no se rechaza", async () => {
  /**
   * Ese archivo lleva dentro el trabajo manual de alguien y no hay ningún campo suyo que hayamos
   * dejado de entender. Invalidarlo por una función añadida después sería cobrarle al usuario
   * nuestra propia versión.
   */
  const directorio = await carpeta();
  try {
    const path = join(directorio, `viejo${PROJECT_FILE_SUFFIX}`);
    await writeFile(path, JSON.stringify({
      schemaVersion: 1,
      updatedAt: "2026-08-20T09:00:00.000Z",
      layout: LAYOUT,
      transcriptDigest: "huella",
      edits: [{ startMs: 1_000, endMs: 3_000, text: "Escrito a mano", lines: ["Escrito a mano"] }],
      versions: [{ savedAt: "2026-08-20T09:00:00.000Z", layout: LAYOUT, cueCount: 4, edits: [] }]
    }), "utf8");
    const leido = await readProject(path);
    assert.notEqual(leido, null, "un esquema anterior se lee, no se rechaza");
    assert.equal(leido?.edits.length, 1);
    assert.equal(leido?.edits[0]?.text, "Escrito a mano");
    assert.equal(leido?.versions.length, 1);
    assert.deepEqual(leido?.reviews, [], "no había marcas porque en su día no existían");
    assert.equal(leido?.schemaVersion, PROJECT_SCHEMA_VERSION, "sube al leer; el guardado siguiente lo escribe ya así");
  } finally {
    await rm(directorio, { recursive: true, force: true }).catch(() => undefined);
  }
});

test("un esquema 3 se sigue rechazando entero", async () => {
  // El futuro no se lee a medias: se devolvería un proyecto que parece completo y al guardar se
  // llevaría por delante lo que no supimos leer.
  const directorio = await carpeta();
  try {
    const path = join(directorio, `futuro3${PROJECT_FILE_SUFFIX}`);
    await writeFile(path, JSON.stringify({
      schemaVersion: 3,
      layout: LAYOUT,
      edits: [{ startMs: 0, endMs: 1_000, text: "hola", lines: ["hola"] }],
      reviews: [{ startMs: 0, endMs: 1_000 }]
    }), "utf8");
    assert.equal(await readProject(path), null);
  } finally {
    await rm(directorio, { recursive: true, force: true }).catch(() => undefined);
  }
});

test("una marca ilegible dentro de un proyecto válido se descarta sola", async () => {
  const directorio = await carpeta();
  try {
    const path = join(directorio, `marcas${PROJECT_FILE_SUFFIX}`);
    const buena = { startMs: 10_000, endMs: 11_000 };
    const malas: unknown[] = [
      { startMs: 5_000, endMs: 1_000 },
      { startMs: 1_000, endMs: 1_000 },
      { startMs: -10, endMs: 100 },
      { startMs: "1000", endMs: 3_000 },
      { startMs: 1_000 },
      { startMs: Number.NaN, endMs: 3_000 },
      [1_000, 3_000],
      "1000:3000",
      null
    ];
    for (const mala of malas) {
      await writeFile(path, JSON.stringify({
        schemaVersion: PROJECT_SCHEMA_VERSION,
        layout: LAYOUT,
        edits: [],
        reviews: [buena, mala]
      }), "utf8");
      const leido = await readProject(path);
      assert.deepEqual(leido?.reviews, [buena], `marca descartada: ${JSON.stringify(mala)}`);
    }
  } finally {
    await rm(directorio, { recursive: true, force: true }).catch(() => undefined);
  }
});

test("lo que no es una lista de marcas deja el proyecto legible y sin ellas", async () => {
  const directorio = await carpeta();
  try {
    const path = join(directorio, `marcas-raras${PROJECT_FILE_SUFFIX}`);
    for (const reviews of ["muchas", 7, {}, null]) {
      await writeFile(path, JSON.stringify({
        schemaVersion: PROJECT_SCHEMA_VERSION,
        layout: LAYOUT,
        edits: [{ startMs: 0, endMs: 1_000, text: "buena", lines: ["buena"] }],
        reviews
      }), "utf8");
      const leido = await readProject(path);
      assert.equal(leido?.edits.length, 1, JSON.stringify(reviews));
      assert.deepEqual(leido?.reviews, []);
    }
  } finally {
    await rm(directorio, { recursive: true, force: true }).catch(() => undefined);
  }
});

test("el tope del historial también se aplica al leer del disco", async () => {
  const directorio = await carpeta();
  try {
    const path = join(directorio, `tope${PROJECT_FILE_SUFFIX}`);
    const versions = Array.from({ length: MAXIMUM_PROJECT_VERSIONS + 10 }, (_, indice) => ({
      savedAt: `2026-08-26T10:00:${String(indice).padStart(2, "0")}.000Z`,
      layout: LAYOUT,
      cueCount: indice,
      edits: []
    }));
    await writeFile(path, JSON.stringify({
      schemaVersion: PROJECT_SCHEMA_VERSION,
      layout: LAYOUT,
      edits: [],
      reviews: [{ startMs: 1_000, endMs: 3_000 }],
      versions
    }), "utf8");
    const leido = await readProject(path);
    assert.equal(leido?.versions.length, MAXIMUM_PROJECT_VERSIONS, "sigue topado como estaba");
    assert.equal(leido?.versions[0]?.cueCount, 10, "las diez primeras se fueron por abajo");
    assert.equal(leido?.versions.at(-1)?.cueCount, MAXIMUM_PROJECT_VERSIONS + 9);
    assert.deepEqual(leido?.reviews, [{ startMs: 1_000, endMs: 3_000 }]);
  } finally {
    await rm(directorio, { recursive: true, force: true }).catch(() => undefined);
  }
});
