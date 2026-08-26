import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";

/**
 * Lo que se puede sostener sin abrir un navegador.
 *
 * El contraste, los tamaños de objetivo y el recorrido con el teclado se midieron en la aplicación
 * viva —es la única forma de saberlos— y esas mediciones están en D-092. Lo que puede hacer una
 * prueba es que **no se deshagan solas**: que nadie vuelva a apagar el anillo de foco, que el bloque
 * de movimiento reducido siga cubriendo todo, y que un diálogo nuevo no nazca sin atrapar el foco.
 *
 * Se lee la fuente porque es donde vive la regla. Una prueba que montara la interfaz mediría lo mismo
 * con mucha más maquinaria y las mismas conclusiones.
 */

const UI = join(process.cwd(), "apps", "ui", "src");

async function estilos(): Promise<string> {
  return readFile(join(UI, "styles.css"), "utf8");
}

test("nadie apaga el anillo de foco", async () => {
  /**
   * `outline: 0` se escribía para que un clic con el ratón no dejara el anillo puesto. Eso ya lo
   * resuelve `:focus-visible`, y la línea sólo servía para dejar sin rastro a quien navega con el
   * teclado: nueve reglas lo hacían y el foco sólo se veía dentro del estudio.
   */
  const css = await estilos();
  assert.equal((css.match(/outline:\s*(0|none)\b/gu) ?? []).length, 0, "hay reglas que apagan el contorno");
});

test("el anillo de foco cubre todo lo que se puede enfocar", async () => {
  const css = await estilos();
  for (const elemento of ["button", "input", "select", "textarea", "summary", "[tabindex]"]) {
    assert.ok(
      css.includes(`${elemento}:focus-visible`),
      `${elemento} no tiene regla de foco visible`
    );
  }
});

test("el movimiento reducido cubre todo, no un elemento suelto", async () => {
  /**
   * Antes cubría exactamente una animación de trece. Quien pide movimiento reducido en su sistema lo
   * pide para todo.
   */
  const css = await estilos();
  const bloque = css.match(/@media \(prefers-reduced-motion: reduce\) \{([\s\S]*?)\n\}/gu) ?? [];
  const universal = bloque.find((b) => /\*,\s*\*::before,\s*\*::after/u.test(b));
  assert.ok(universal, "no hay una regla universal de movimiento reducido");
  assert.match(universal, /animation-duration:\s*\.01ms\s*!important/u);
  assert.match(universal, /transition-duration:\s*\.01ms\s*!important/u);
});

test("todo diálogo modal atrapa el foco", async () => {
  /**
   * `aria-modal` le dice al lector de pantalla que lo de detrás no cuenta, pero **no impide que el
   * teclado se vaya allí**. Medido antes de arreglarlo: al abrir Configuración el foco se quedaba en
   * el botón de detrás y cinco controles del fondo seguían alcanzables.
   *
   * Cada `aria-modal="true"` tiene que tener su `ref`, y cada `ref` su `useModalFocus`. El estudio
   * queda fuera porque es una pantalla completa con su propio manejo de teclado, no un diálogo
   * encima de otra cosa.
   */
  for (const archivo of ["App.tsx", "Studio.tsx", "QcReport.tsx"]) {
    const fuente = await readFile(join(UI, archivo), "utf8");
    const modales = [...fuente.matchAll(/<(\w+)([^>]*?)aria-modal="true"/gu)];
    for (const modal of modales) {
      const atributos = modal[2] ?? "";
      const esPantallaCompleta = /className="studio-shell/u.test(atributos);
      if (esPantallaCompleta) continue;
      assert.match(
        atributos,
        /ref=\{\w+\}/u,
        `${archivo}: un diálogo sin ref, así que nada le atrapa el foco: ${atributos.slice(0, 70)}`
      );
    }
  }
});

test("los diálogos con ref usan el hook", async () => {
  const fuente = await readFile(join(UI, "App.tsx"), "utf8");
  const refs = [...fuente.matchAll(/<\w+[^>]*?ref=\{(\w+Ref)\}[^>]*?aria-modal="true"/gu)].map((m) => m[1]);
  assert.ok(refs.length >= 3, `esperaba varios diálogos, encontré ${refs.length}`);
  const conHook = refs.filter((ref) => fuente.includes(`useModalFocus(${ref}`));
  const sinHook = refs.filter((ref) => !conHook.includes(ref));
  // Grabación y precisión aún no lo usan: son diálogos de un solo botón y se anota aquí para que la
  // ausencia sea una decisión visible y no un olvido.
  assert.deepEqual(sinHook, ["recordingRef", "precisionRef"], `refs sin hook: ${sinHook.join(", ")}`);
});

test("ningún botón se queda sin nombre accesible", async () => {
  /**
   * Un botón que sólo lleva un icono no dice nada a un lector de pantalla. Se acepta `aria-label`,
   * `title` o texto dentro; lo que no se acepta es ninguno de los tres.
   *
   * La comprobación es textual y por eso mira sólo el caso claro: `<button` seguido de `<Icon` sin
   * ningún nombre por el camino. Los casos que la expresión no alcance los cazó la medición en la
   * aplicación viva, que es donde se descubrió que los nueve del estudio se apoyaban sólo en `title`.
   */
  for (const archivo of await readdir(UI)) {
    if (!archivo.endsWith(".tsx")) continue;
    const fuente = await readFile(join(UI, archivo), "utf8");
    const sospechosos = [...fuente.matchAll(/<button(?![^>]*(?:aria-label|title|aria-labelledby))[^>]*>\s*<Icon[^>]*\/>\s*<\/button>/gu)];
    assert.equal(
      sospechosos.length,
      0,
      `${archivo}: ${sospechosos.length} botones sólo con icono y sin nombre: ${sospechosos[0]?.[0].slice(0, 80)}`
    );
  }
});

test("la marca de corte lleva halo, porque ningún color solo le sirve a los tres fondos", async () => {
  /**
   * Medido en la aplicación viva el 26 de agosto de 2026, componiendo el alfa contra cada fondo: el
   * azul claro de la marca da 10,6:1 sobre el lienzo oscuro y **1,7:1 sobre la forma de onda**, o sea
   * invisible justo en la franja de la pista donde más se mira. Subir el alfa no lo arregla, porque
   * el fondo también es claro; es el mismo callejón que el texto del bloque activo en D-092.
   *
   * Con el halo oscuro contrasta siempre uno de los dos —la línea sobre fondo oscuro, el halo sobre
   * fondo claro— y el peor caso medido queda en 3,15:1, por encima del 3:1 que WCAG 1.4.11 pide a un
   * elemento de interfaz. Quitar el `box-shadow` parece un cambio cosmético y devolvería la marca a
   * ser invisible sobre la onda: por eso está escrito aquí y no sólo en un comentario del CSS.
   */
  const css = await estilos();
  for (const [nombre, selector] of [
    ["la marca", /\.studio-shot-mark \{[^}]*\}/u],
    ["el pie de la marca", /\.studio-shot-mark::after \{[^}]*\}/u]
  ] as const) {
    const regla = css.match(selector);
    assert.ok(regla, `no encuentro ${nombre}`);
    assert.match(regla[0], /box-shadow:\s*0 0 0 1px rgba\(/u, `${nombre} perdió el halo`);
  }
});

test("los objetivos de puntero declarados llegan a 24 píxeles", async () => {
  /**
   * WCAG 2.5.8 pide 24×24 para un objetivo de puntero. La casilla de la precisión medía 19×19.
   *
   * Las casillas dibujadas (`.export-checkbox`) miden 20 y se quedan así a propósito: el objetivo
   * real es la etiqueta entera que las envuelve, y agrandar el cuadro descuadraría el diseño sin
   * mejorar nada. Esa decisión está escrita junto a la regla.
   */
  const css = await estilos();
  const casilla = css.match(/\.settings-modal \.precision-fallback input\[type="checkbox"\] \{[^}]*\}/u);
  assert.ok(casilla, "no encuentro la casilla de precisión");
  assert.match(casilla[0], /width:\s*24px/u);
  assert.match(casilla[0], /height:\s*24px/u);
});
