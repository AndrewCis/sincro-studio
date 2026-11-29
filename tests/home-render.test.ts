import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { DesktopJobProgress } from "../apps/desktop/src/contracts.js";
import { HOME_UI_COPY, fillHomeText } from "../apps/ui/src/home-i18n.js";
import { UI_LANGUAGE_OPTIONS, type UiLanguage } from "../apps/ui/src/i18n.js";
import { counted } from "../apps/ui/src/plural.js";
import { exportQueueGroups, type ExportQueueItem } from "../apps/ui/src/queue.js";
import { RunningCard, runningMetrics } from "../apps/ui/src/RunningCard.js";
import { fakeQueue } from "./fake-bridge.js";

/**
 * El Inicio del rediseño de noviembre de 2026 (D-101): los grupos de la cola y la tarjeta de lo que
 * está corriendo.
 *
 * La regla que se sujeta es la de D-100 vista desde la pantalla: **lo que no llega no se pinta.** Un
 * aviso de Azure no trae bloque, uno recién arrancado no trae estimación, y en los dos casos la
 * tarjeta tiene que callar en vez de rellenar. Y en los nueve idiomas, porque un texto con su hueco
 * mal escrito en uno solo enseñaría «{time}» a quien lo lea.
 */

const IDIOMAS: readonly UiLanguage[] = UI_LANGUAGE_OPTIONS.map((option) => option.value);

/** Como React escribe un texto dentro del marcado. */
function html(texto: string): string {
  return texto.replace(/&/gu, "&amp;").replace(/</gu, "&lt;").replace(/>/gu, "&gt;").replace(/"/gu, "&quot;").replace(/'/gu, "&#x27;");
}

function cola(): ExportQueueItem[] {
  return fakeQueue().map((registro) => ({ ...registro, progress: null }));
}

const AVISO_COMPLETO: DesktopJobProgress = {
  jobId: "j",
  stage: "aligning",
  fraction: 0.62,
  detail: "Bloque 4/8 · fragmento 12/30",
  elapsedMs: 300_000,
  block: { index: 3, count: 8, saved: 3 },
  estimate: { remainingMs: 877_000, speedFactor: 8.4 },
  memory: { usedMiB: 5_214, totalMiB: 8_192 }
};

/** Lo que manda Azure, o la ruta local antes de planear bloques: nada de lo nuevo. */
const AVISO_DESNUDO: DesktopJobProgress = {
  jobId: "j", stage: "transcribing", fraction: 0.2, detail: "Transcribiendo", elapsedMs: 5_000
};

function tarjeta(idioma: UiLanguage, progress: DesktopJobProgress): string {
  return renderToStaticMarkup(createElement(RunningCard, {
    title: "Entrevista Tamara",
    meta: "1:12:44 · Pista 1 · SRT",
    progress,
    stageText: "Alineando",
    language: idioma,
    copy: HOME_UI_COPY[idioma],
    stopLabel: "Pausar",
    elapsedLabel: "transcurridos",
    onStop: () => undefined,
    onViewLog: () => undefined
  }));
}

test("los grupos del Inicio reparten la cola entera y no esconden ninguna fila", () => {
  const filas = cola();
  const corriendo = filas.find((fila) => fila.status === "running")!;
  // Con la fila de verdad corriendo arriba, sale de los grupos: está en «Ahora mismo».
  const conTarjeta = exportQueueGroups(filas, corriendo.id);
  const repartidas = conTarjeta.waiting.length + conTarjeta.failed.length + conTarjeta.finished.length;
  assert.equal(repartidas, filas.length - 1);
  assert.ok(!conTarjeta.waiting.includes(corriendo));
  // Sin tarjeta arriba, una fila «corriendo» va a Esperando en vez de desaparecer: la cabecera
  // cuenta seis archivos y en pantalla tienen que salir seis. Se vio así en la previsualización.
  const sinTarjeta = exportQueueGroups(filas, null);
  assert.equal(sinTarjeta.waiting.length + sinTarjeta.failed.length + sinTarjeta.finished.length, filas.length);
  assert.ok(sinTarjeta.waiting.includes(corriendo));
});

test("cada estado va a su grupo: lo fallido no se cuenta como terminado", () => {
  const grupos = exportQueueGroups(cola(), null);
  assert.ok(grupos.waiting.every((fila) => ["pending", "paused", "running"].includes(fila.status)));
  assert.ok(grupos.failed.every((fila) => fila.status === "failed"));
  assert.ok(grupos.finished.every((fila) => fila.status === "completed"));
  assert.equal(grupos.failed.length, 1);
  // Las dos completadas —limpia e incompleta— van juntas: el archivo del original salió en las dos.
  assert.equal(grupos.finished.length, 2);
});

test("con todos los datos, la tarjeta dice bloque, lo que queda y lo guardado, en los nueve idiomas", () => {
  for (const idioma of IDIOMAS) {
    const copia = HOME_UI_COPY[idioma];
    const marcado = tarjeta(idioma, AVISO_COMPLETO);
    assert.ok(marcado.includes(html(fillHomeText(copia.blockOf, { index: "4", count: "8" }))), `${idioma}: sin el bloque`);
    assert.ok(marcado.includes(html(fillHomeText(copia.remaining, { time: "14:37" }))), `${idioma}: sin lo que queda`);
    assert.ok(marcado.includes(html(`3 ${counted(idioma, 3, copia.savedBlocks)}`)), `${idioma}: sin los bloques guardados`);
    assert.ok(marcado.includes(html(copia.canClose)), `${idioma}: sin el «puedes cerrar»`);
  }
});

test("sin los datos nuevos la tarjeta calla: ni bloque, ni restante, ni «puedes cerrar»", () => {
  for (const idioma of IDIOMAS) {
    const copia = HOME_UI_COPY[idioma];
    const marcado = tarjeta(idioma, AVISO_DESNUDO);
    assert.ok(!marcado.includes("running-remaining"), `${idioma}: pinta un restante que no llegó`);
    assert.ok(!marcado.includes("running-saved"), `${idioma}: promete que se puede cerrar sin bloques guardados`);
    assert.ok(!marcado.includes(html(copia.canClose)), `${idioma}: dice que se puede cerrar sin nada guardado`);
    // El bloque, tampoco: la plantilla no aparece con ningún número.
    const prefijo = copia.blockOf.split("{")[0]!.trim();
    if (prefijo.length > 0) assert.ok(!marcado.includes(html(prefijo)), `${idioma}: pinta un bloque que no llegó`);
  }
});

test("con cero bloques guardados tampoco se dice que se puede cerrar", () => {
  // Al empezar el primer bloque hay bloque pero ninguno guardado: cerrar ahí sí perdería lo hecho.
  const marcado = tarjeta("es", { ...AVISO_COMPLETO, block: { index: 0, count: 8, saved: 0 } });
  assert.ok(!marcado.includes("running-saved"));
});

test("la barra de arriba sólo enseña lo que se midió", () => {
  assert.deepEqual(runningMetrics(null, "es", HOME_UI_COPY.es), []);
  assert.deepEqual(runningMetrics(AVISO_DESNUDO, "es", HOME_UI_COPY.es), []);
  const completa = runningMetrics(AVISO_COMPLETO, "es", HOME_UI_COPY.es);
  assert.equal(completa.length, 3);
  assert.ok(completa[0]!.startsWith("8,4"), `velocidad con coma decimal en español: ${completa[0]}`);
  assert.ok(completa[1]!.includes("5.214"), `memoria con separador de miles: ${completa[1]}`);
  // Memoria sin estimación: sale la memoria sola.
  // Con la capacidad medida, lo ocupado va junto a ella; es la tarjeta entera, no el motor (D-104).
  const conTotal = runningMetrics({ ...AVISO_DESNUDO, memory: { usedMiB: 4_874, totalMiB: 8_192 } }, "es", HOME_UI_COPY.es);
  assert.deepEqual(conTotal, ["Memoria de la tarjeta 4874 / 8192 MiB"].map((texto) => texto.replace("4874", (4_874).toLocaleString("es-EC")).replace("8192", (8_192).toLocaleString("es-EC"))));
  const soloMemoria = runningMetrics({ ...AVISO_DESNUDO, memory: { usedMiB: 900, totalMiB: null } }, "es", HOME_UI_COPY.es);
  assert.equal(soloMemoria.length, 1);
});

test("cada idioma conserva los huecos de sus plantillas", () => {
  for (const idioma of IDIOMAS) {
    const copia = HOME_UI_COPY[idioma];
    for (const [clave, huecos] of [
      ["remaining", ["{time}"]],
      ["speed", ["{speed}"]],
      ["blockOf", ["{index}", "{count}"]],
      ["setupBody", ["{place}"]]
    ] as const) {
      for (const hueco of huecos) {
        assert.ok(copia[clave].includes(hueco), `${idioma}.${clave} perdió ${hueco}`);
      }
    }
  }
});
