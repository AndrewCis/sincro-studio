import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  frozenFromEdits,
  projectEditsFrom,
  projectPathFor,
  readProject,
  transcriptDigest,
  writeProject,
  emptyProject,
  type ProjectLayout
} from "../apps/desktop/src/project-store.js";
import { readStudioSource, recomposeStudioSource } from "../apps/desktop/src/studio.js";
import type { DesktopStudioCue } from "../apps/desktop/src/contracts.js";

/**
 * El criterio de aceptación de P1-04, de punta a punta: **reabrir conserva las ediciones y las
 * recomposiciones no destruyen trabajo manual.**
 *
 * Se prueba contra los módulos de verdad —el lector del resultado normalizado y el almacén de
 * proyectos— y no contra dobles, porque lo que puede romperse aquí es justamente la costura entre
 * los dos: el proyecto guarda tramos de tiempo y el estudio compone desde palabras.
 */

const PALABRAS = Array.from({ length: 24 }, (_valor, indice) => ({
  text: `palabra${indice}`,
  startMs: indice * 500,
  endMs: indice * 500 + 460
}));

const LAYOUT: ProjectLayout = { charactersPerLine: 30, maxLines: 2, minGapMs: 80 };
const DURACION = 14_000;

async function proyecto(): Promise<{ root: string; normalizedPath: string; projectPath: string }> {
  const root = await mkdtemp(join(tmpdir(), "sincro-p104-"));
  const normalizedPath = join(root, "local.normalized.json");
  await writeFile(normalizedPath, `${JSON.stringify({ provider: "local", words: PALABRAS })}\n`, "utf8");
  return { root, normalizedPath, projectPath: projectPathFor(root, join(root, "entrevista.mp4")) };
}

/** Lo que hace el usuario al reescribir un cue en el estudio. */
function editar(cues: DesktopStudioCue[], indice: number, texto: string): DesktopStudioCue[] {
  return cues.map((cue, posicion) => posicion === indice
    ? { ...cue, text: texto, lines: [texto], manuallyEdited: true }
    : cue);
}

test("reabrir conserva las ediciones manuales", async () => {
  const { root, normalizedPath, projectPath } = await proyecto();
  try {
    // Sesión uno: abrir, reescribir un cue, guardar el proyecto.
    const primera = await readStudioSource(normalizedPath, LAYOUT.charactersPerLine, LAYOUT.maxLines, DURACION, LAYOUT.minGapMs);
    assert.equal(primera.preserved, 0, "un proyecto nuevo no congela nada");
    const editados = editar(primera.cues, 1, "Esto lo escribí yo");
    const original = primera.cues[1]!;

    const guardado = emptyProject(LAYOUT, transcriptDigest(primera.words), "2026-08-26T10:00:00.000Z");
    guardado.edits = projectEditsFrom(editados);
    await writeProject(projectPath, guardado);

    // Sesión dos: la aplicación se cerró y se vuelve a abrir.
    const leido = await readProject(projectPath);
    assert.ok(leido);
    const segunda = await readStudioSource(
      normalizedPath,
      LAYOUT.charactersPerLine,
      LAYOUT.maxLines,
      DURACION,
      LAYOUT.minGapMs,
      frozenFromEdits(leido.edits)
    );

    const recuperado = segunda.cues.find((cue) => cue.text === "Esto lo escribí yo");
    assert.ok(recuperado, "la edición tiene que volver");
    assert.equal(recuperado.startMs, original.startMs);
    assert.equal(recuperado.endMs, original.endMs);
    assert.equal(recuperado.manuallyEdited, true, "y tiene que seguir marcada como manual");
    assert.equal(segunda.preserved, 1);
  } finally {
    await rm(root, { recursive: true, force: true }).catch(() => undefined);
  }
});

test("cambiar caracteres por línea no destruye el trabajo manual", async () => {
  const { root, normalizedPath } = await proyecto();
  try {
    const abierto = await readStudioSource(normalizedPath, LAYOUT.charactersPerLine, LAYOUT.maxLines, DURACION, LAYOUT.minGapMs);
    const editados = editar(abierto.cues, 2, "Texto a mano que no se toca");
    const congelados = frozenFromEdits(projectEditsFrom(editados));

    for (const ancho of [12, 20, 42, 70]) {
      const recompuesto = recomposeStudioSource(abierto.words, ancho, 2, DURACION, LAYOUT.minGapMs, congelados);
      const mantenido = recompuesto.cues.find((cue) => cue.text === "Texto a mano que no se toca");
      assert.ok(mantenido, `con ${ancho} caracteres por línea la edición desapareció`);
      assert.equal(mantenido.manuallyEdited, true);
      assert.deepEqual(mantenido.lines, ["Texto a mano que no se toca"], "ni se vuelve a partir");
      assert.equal(recompuesto.preserved, 1);
      // Y el resto sí obedece al parámetro: si no, no se estaría recomponiendo nada.
      assert.ok(recompuesto.cues.length > 1);
    }
  } finally {
    await rm(root, { recursive: true, force: true }).catch(() => undefined);
  }
});

test("varias ediciones sobreviven juntas y en su sitio", async () => {
  const { root, normalizedPath } = await proyecto();
  try {
    const abierto = await readStudioSource(normalizedPath, LAYOUT.charactersPerLine, LAYOUT.maxLines, DURACION, LAYOUT.minGapMs);
    assert.ok(abierto.cues.length >= 4, "el material de prueba tiene que dar para varios cues");
    let editados = editar(abierto.cues, 0, "PRIMERO");
    editados = editar(editados, abierto.cues.length - 1, "ÚLTIMO");
    const congelados = frozenFromEdits(projectEditsFrom(editados));

    const recompuesto = recomposeStudioSource(abierto.words, 15, 2, DURACION, LAYOUT.minGapMs, congelados);
    assert.equal(recompuesto.preserved, 2);
    assert.equal(recompuesto.cues[0]?.text, "PRIMERO", "el primero sigue siendo el primero");
    assert.equal(recompuesto.cues.at(-1)?.text, "ÚLTIMO");
    // Sin solapes ni desorden después de mezclar congelados y recompuestos.
    recompuesto.cues.forEach((cue, indice) => {
      assert.equal(cue.id, indice + 1);
      if (indice > 0) assert.ok(cue.startMs > recompuesto.cues[indice - 1]!.endMs);
    });
  } finally {
    await rm(root, { recursive: true, force: true }).catch(() => undefined);
  }
});

test("un proyecto sin ediciones abre exactamente igual que si no existiera", async () => {
  const { root, normalizedPath, projectPath } = await proyecto();
  try {
    const sinProyecto = await readStudioSource(normalizedPath, LAYOUT.charactersPerLine, LAYOUT.maxLines, DURACION, LAYOUT.minGapMs);
    await writeProject(projectPath, emptyProject(LAYOUT, transcriptDigest(sinProyecto.words), "2026-08-26T10:00:00.000Z"));
    const leido = await readProject(projectPath);
    const conProyecto = await readStudioSource(
      normalizedPath,
      LAYOUT.charactersPerLine,
      LAYOUT.maxLines,
      DURACION,
      LAYOUT.minGapMs,
      frozenFromEdits(leido?.edits ?? [])
    );
    assert.deepEqual(conProyecto.cues, sinProyecto.cues);
  } finally {
    await rm(root, { recursive: true, force: true }).catch(() => undefined);
  }
});

test("la huella detecta que el material se volvió a transcribir", async () => {
  const { root, normalizedPath } = await proyecto();
  try {
    const abierto = await readStudioSource(normalizedPath, LAYOUT.charactersPerLine, LAYOUT.maxLines, DURACION, LAYOUT.minGapMs);
    const huella = transcriptDigest(abierto.words);

    // Otra transcripción del mismo material: mismas duraciones, palabras distintas.
    const otras = PALABRAS.map((palabra, indice) => ({ ...palabra, text: `distinta${indice}` }));
    await writeFile(normalizedPath, `${JSON.stringify({ provider: "local", words: otras })}\n`, "utf8");
    const reabierto = await readStudioSource(normalizedPath, LAYOUT.charactersPerLine, LAYOUT.maxLines, DURACION, LAYOUT.minGapMs);
    assert.notEqual(transcriptDigest(reabierto.words), huella);
  } finally {
    await rm(root, { recursive: true, force: true }).catch(() => undefined);
  }
});

test("las ediciones siguen valiendo sobre una transcripción nueva, porque van por tiempos", async () => {
  /**
   * Es lo que justifica que el estudio avise en vez de negarse: una edición está anclada a un tramo
   * de tiempo, y ese tramo sigue existiendo aunque las palabras de alrededor hayan cambiado.
   */
  const { root, normalizedPath } = await proyecto();
  try {
    const abierto = await readStudioSource(normalizedPath, LAYOUT.charactersPerLine, LAYOUT.maxLines, DURACION, LAYOUT.minGapMs);
    const congelados = frozenFromEdits(projectEditsFrom(editar(abierto.cues, 1, "SOBREVIVE")));

    const otras = PALABRAS.map((palabra, indice) => ({ ...palabra, text: `otra${indice}` }));
    await writeFile(normalizedPath, `${JSON.stringify({ provider: "local", words: otras })}\n`, "utf8");
    const reabierto = await readStudioSource(
      normalizedPath,
      LAYOUT.charactersPerLine,
      LAYOUT.maxLines,
      DURACION,
      LAYOUT.minGapMs,
      congelados
    );
    assert.ok(reabierto.cues.some((cue) => cue.text === "SOBREVIVE"));
    assert.equal(reabierto.preserved, 1);
  } finally {
    await rm(root, { recursive: true, force: true }).catch(() => undefined);
  }
});
