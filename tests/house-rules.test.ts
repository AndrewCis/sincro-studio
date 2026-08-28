import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  CONSOLE_LOG_ACEPTADOS,
  type Hallazgo,
  archivosDeTexto,
  excepcionesSinUso,
  formatear,
  pruebasDelScript,
  revisar,
  revisarArchivo,
  revisarRegistroDePruebas
} from "../scripts/house-rules.js";

/**
 * El comprobador de las reglas de la casa, comprobado.
 *
 * Sin esto sería una opinión: un archivo que dice cazar seis cosas y no hay forma de saber si caza
 * alguna. Cada regla se mide sobre archivos de mentira en una carpeta temporal —contenido escrito
 * aquí, con el defecto y sin él— porque lo que hay que probar no es que el repositorio esté limpio
 * hoy, sino que **mañana se vea sucio si alguien lo ensucia**.
 *
 * Dos reglas sí se miden contra el repositorio de verdad, y a propósito: la lista de `console.log`
 * aceptados sólo vale si sigue apuntando a las líneas que existen, y el recorrido sólo vale si de
 * verdad se salta lo que pesa. Ésas fallan cuando el código cambia, que es justo lo que se les pide.
 */

const RAIZ = fileURLToPath(new URL("../", import.meta.url));

/**
 * El `.only` de mentira se arma en dos trozos, y el mojibake con escapes.
 *
 * Este archivo vive en `tests/`, así que el comprobador también lo lee a él. Escribir los literales
 * enteros haría que se cazara a sí mismo en cada ejecución, y un informe con dos hallazgos falsos
 * fijos es un informe que en dos días ya nadie mira.
 */
function solo(funcion: string): string {
  return `${funcion}.only`;
}

/** Una carpeta temporal con los archivos que se le pidan, creando las subcarpetas que hagan falta. */
async function arbolDeMentira(archivos: Record<string, string>): Promise<string> {
  const raiz = await mkdtemp(join(tmpdir(), "sincro-reglas-"));
  for (const [ruta, contenido] of Object.entries(archivos)) {
    const destino = join(raiz, ...ruta.split("/"));
    await mkdir(dirname(destino), { recursive: true });
    await writeFile(destino, contenido, "utf8");
  }
  return raiz;
}

function reglas(hallazgos: readonly Hallazgo[]): string[] {
  return hallazgos.map((hallazgo) => hallazgo.regla);
}

/** Un solo hallazgo, ya desenvuelto: con `noUncheckedIndexedAccess` el índice 0 puede ser `undefined`. */
function unico(hallazgos: readonly Hallazgo[]): Hallazgo {
  assert.equal(hallazgos.length, 1, `esperaba un hallazgo y hay ${hallazgos.length}: ${reglas(hallazgos).join(", ")}`);
  const primero = hallazgos[0];
  assert.ok(primero);
  return primero;
}

test("el mojibake se caza por el par, no por la letra suelta", () => {
  /**
   * La `A` con tilde es una letra de verdad y `packages/subtitle-core/src/delivery-stl.ts` la tiene
   * bien puesta en su tabla de CP850. Una regla que buscara ese carácter a secas señalaría una tabla
   * correcta, y a la tercera vez que eso pasa el informe se ignora entero. Lo que delata al mojibake
   * es la pareja: cabeza más lo que era un byte de continuación.
   */
  const roto = revisarArchivo("docs/prueba.md", `La transcripci\u00c3\u00b3n falla.\n`);
  const hallazgo = unico(roto);
  assert.equal(hallazgo.regla, "mojibake");
  assert.equal(hallazgo.linea, 1);
  assert.match(hallazgo.detalle, /U\+00C3 U\+00B3/u);

  const tabla = revisarArchivo("packages/subtitle-core/src/delivery-stl.ts", `  ["ã", 0xc6], ["Ã", 0xc7],\n`);
  assert.deepEqual(tabla, [], "una tabla de página de códigos no es mojibake");
});

test("el carácter de reemplazo no tiene lectura inocente", () => {
  // U+FFFD es lo que queda cuando el texto ya se perdió al decodificar: no hay tabla ni idioma en
  // el que eso sea un carácter querido.
  const hallazgo = unico(revisarArchivo("workers/local-asr/worker.py", `# ca\ufffdda\n`));
  assert.equal(hallazgo.regla, "mojibake");
});

test("un archivo con dos finales de línea distintos señala la minoría", () => {
  /**
   * El caso real: un archivo en CRLF al que le pegan un bloque en LF. Se señala la línea del primer
   * intruso y se dice cuántos son, porque el arreglo es normalizar el archivo entero y no hace falta
   * un renglón por cada línea rara.
   */
  const contenido = "uno\r\ndos\r\ntres\ncuatro\r\n";
  const hallazgo = unico(revisarArchivo("packages/providers/src/local.ts", contenido));
  assert.equal(hallazgo.regla, "finales-mezclados");
  assert.equal(hallazgo.linea, 3);
  assert.match(hallazgo.detalle, /1 de 4 líneas acaban en LF: 3/u);
});

test("un archivo entero en CRLF o entero en LF no molesta a nadie", () => {
  // La regla es la mezcla dentro de un archivo, no el final de línea que se use: este repositorio se
  // trabaja en Windows y exigir LF en todas partes sería una guerra distinta y sin ganancia.
  assert.deepEqual(revisarArchivo("a.ts", "uno\r\ndos\r\n"), []);
  assert.deepEqual(revisarArchivo("b.ts", "uno\ndos\n"), []);
});

test("un `.only` olvidado en tests/ se caza, porque apaga la suite sin ponerse rojo", () => {
  for (const funcion of ["test", "describe", "it"]) {
    const fuente = `import test from "node:test";\n${solo(funcion)}("una sola", () => {});\n`;
    const hallazgo = unico(revisarArchivo("tests/algo.test.ts", fuente));
    assert.equal(hallazgo.regla, "solo-una-prueba", `${funcion} sin cazar`);
    assert.equal(hallazgo.linea, 2);
  }
});

test("fuera de tests/ ese mismo texto no significa nada", () => {
  // `.only` sólo apaga una suite dentro de una suite. En el producto sería otra cosa, y esta
  // comprobación no tiene nada que decir sobre ella.
  assert.deepEqual(revisarArchivo("packages/job-core/src/algo.ts", `${solo("test")}(1);\n`), []);
});

test("un console.log nuevo en el producto se caza", () => {
  for (const archivo of ["apps/desktop/src/main.ts", "packages/media-core/src/media.ts"]) {
    const hallazgo = unico(revisarArchivo(archivo, `function f() {\n  console.log("depurando");\n}\n`));
    assert.equal(hallazgo.regla, "console-log");
    assert.equal(hallazgo.linea, 2);
  }
});

test("dos líneas seguidas con console.log salen las dos", () => {
  /**
   * No es un caso rebuscado: es la trampa de `lastIndex`. Una expresión regular con `g` usada con
   * `test()` se guarda dónde se quedó, así que la segunda línea consecutiva se escapaba en silencio.
   * Estaba escrito así y esta prueba es la que lo destapó.
   */
  const fuente = `console.log("uno");\nconsole.log("dos");\n`;
  const hallazgos = revisarArchivo("packages/job-core/src/algo.ts", fuente);
  assert.deepEqual(reglas(hallazgos), ["console-log", "console-log"]);
  assert.deepEqual(hallazgos.map((hallazgo) => hallazgo.linea), [1, 2]);
});

test("en las pruebas y en los scripts la consola es la salida, no un descuido", () => {
  assert.deepEqual(revisarArchivo("tests/algo.test.ts", `console.log("resultado");\n`), []);
  assert.deepEqual(revisarArchivo("scripts/informe.ts", `console.log("resultado");\n`), []);
  assert.deepEqual(revisarArchivo("apps/ui/src/App.tsx", `console.log("x");\n`), []);
});

test("las tres excepciones enumeradas siguen apuntando a líneas que existen", async () => {
  /**
   * Se lee el `main.ts` de verdad. Es la única forma de que la lista no se pudra: si alguien mueve o
   * borra una de esas tres líneas, o añade un cuarto `console.log`, esta prueba se pone roja y
   * obliga a escribir el motivo en vez de dejar la excepción tapando algo que ya no está.
   */
  const archivo = "apps/desktop/src/main.ts";
  const contenido = await readFile(join(RAIZ, archivo), "utf8");
  const usadas = new Set<string>();
  const hallazgos = revisarArchivo(archivo, contenido, usadas);

  assert.deepEqual(
    hallazgos.filter((hallazgo) => hallazgo.regla === "console-log"),
    [],
    "hay un console.log en el proceso principal que nadie ha justificado"
  );
  assert.equal(usadas.size, CONSOLE_LOG_ACEPTADOS.length, "alguna excepción ya no tapa nada");
  assert.deepEqual(excepcionesSinUso(usadas, [archivo]), []);
});

test("una excepción que ya no tapa nada se denuncia sola", () => {
  // Una excepción caduca miente sobre el código: dice que ahí hay un console.log justificado cuando
  // ya no hay ninguno, y el siguiente que llegue se colará por debajo de ella.
  const caducas = excepcionesSinUso(new Set(), ["apps/desktop/src/main.ts"]);
  assert.equal(caducas.length, CONSOLE_LOG_ACEPTADOS.length);
  assert.deepEqual([...new Set(reglas(caducas))], ["excepcion-caduca"]);

  // Pero si el archivo ni siquiera está en el árbol revisado, la excepción no ha caducado: es que no
  // venía al caso. Sin esto, revisar una carpeta de mentira denunciaría las tres siempre.
  assert.deepEqual(excepcionesSinUso(new Set(), ["otro/archivo.ts"]), []);
});

test("el CSS que apaga el anillo de foco se caza en las dos formas", () => {
  const css = ".a { outline: 0; }\n.b { outline:none; }\n";
  const hallazgos = revisarArchivo("plugins/resolve/styles.css", css);
  assert.deepEqual(reglas(hallazgos), ["foco-apagado", "foco-apagado"]);
  assert.deepEqual(hallazgos.map((hallazgo) => hallazgo.linea), [1, 2]);
});

test("un contorno que se dibuja o se pinta transparente no es apagarlo", () => {
  /**
   * `outline-color: transparent` está en decenas de reglas de `apps/ui/src/styles.css` y convive con
   * `:focus-visible`; señalarlo convertiría el informe en ruido. La regla es la de D-092 y la de
   * `tests/accessibility.test.ts`: el contorno puesto a cero o a ninguno.
   */
  const css = ".a:focus-visible { outline: 2px solid #78b08b; outline-offset: 2px; }\n.b { outline-color: transparent; }\n";
  assert.deepEqual(revisarArchivo("apps/ui/src/styles.css", css), []);
});

test("un BOM y un archivo sin salto final se señalan, que es lo que pide .editorconfig", () => {
  const conBom = unico(revisarArchivo("workers/shared/devices.py", "\ufeffimport os\n"));
  assert.equal(conBom.regla, "bom");

  const sinSalto = unico(revisarArchivo("docs/algo.md", "# Título\n\nUna línea sin cerrar"));
  assert.equal(sinSalto.regla, "sin-salto-final");
  assert.equal(sinSalto.linea, 3);

  // Un archivo vacío no tiene salto final que reclamarle.
  assert.deepEqual(revisarArchivo("docs/vacio.md", ""), []);
});

test("una prueba que no está en el script test se señala: parece cobertura y no lo es", () => {
  /**
   * Es la regla que más vale de todas. Ya pasó en esta casa: alguien escribió una prueba, no pudo
   * registrarla, y la carpeta `tests/` quedó diciendo que algo estaba cubierto cuando nadie lo
   * ejecutaba nunca.
   */
  const script = "tsx --test tests/una.test.ts";
  const hallazgo = unico(revisarRegistroDePruebas(script, ["tests/una.test.ts", "tests/otra.test.ts"]));
  assert.equal(hallazgo.regla, "prueba-sin-registrar");
  assert.equal(hallazgo.archivo, "tests/otra.test.ts");
  assert.equal(hallazgo.linea, 0, "la regla habla del archivo entero, no de un renglón");
});

test("el script que nombra una prueba que ya no existe, o que la nombra dos veces, también", () => {
  // Las dos son baratas y evitan un script que miente por el otro lado: un nombre viejo tras un
  // renombrado hace que `pnpm test` reviente sin decir por qué, y un duplicado engorda la orden.
  const fantasma = unico(revisarRegistroDePruebas("tsx --test tests/borrada.test.ts", []));
  assert.equal(fantasma.regla, "registro-fantasma");
  assert.equal(fantasma.archivo, "package.json");

  const duplicada = unico(
    revisarRegistroDePruebas("tsx --test tests/una.test.ts tests/una.test.ts", ["tests/una.test.ts"])
  );
  assert.equal(duplicada.regla, "registro-duplicado");
});

test("cuando el script y la carpeta coinciden no se dice nada", () => {
  const script = "tsx --test tests/una.test.ts tests/e2e/otra.test.ts";
  assert.deepEqual(revisarRegistroDePruebas(script, ["tests/e2e/otra.test.ts", "tests/una.test.ts"]), []);
  assert.deepEqual(pruebasDelScript(script), ["tests/una.test.ts", "tests/e2e/otra.test.ts"]);
});

test("el recorrido se salta lo que no es nuestro y devuelve rutas con barra normal", async () => {
  /**
   * `node_modules`, `dist` y las carpetas con punto —entre ellas `workers/local-asr/.cache`, que son
   * gigas de modelos— no se miran. Sin esto la comprobación tardaría minutos y nadie la correría
   * antes de las pruebas, que es cuándo sirve.
   */
  const raiz = await arbolDeMentira({
    "apps/desktop/src/main.ts": "export const a = 1;\n",
    "docs/guia.md": "# Guía\n",
    "node_modules/paquete/index.ts": "roto\n",
    "dist/apps/main.ts": "roto\n",
    "artifacts/salida/informe.md": "roto\n",
    ".cache/modelo/README.md": "roto\n",
    "apps/ui/src/logo.svg": "<svg/>\n"
  });
  try {
    assert.deepEqual(await archivosDeTexto(raiz), ["apps/desktop/src/main.ts", "docs/guia.md"]);
  } finally {
    await rm(raiz, { recursive: true, force: true });
  }
});

test("de punta a punta: sale con 1 y nombra archivo y línea", async () => {
  const raiz = await arbolDeMentira({
    "package.json": `{ "scripts": { "test": "tsx --test tests/buena.test.ts" } }\n`,
    "tests/buena.test.ts": "import test from \"node:test\";\n",
    "tests/huerfana.test.ts": "import test from \"node:test\";\n",
    "apps/ui/src/styles.css": ".a { outline: none; }\n",
    "docs/roto.md": "Transcripci\u00c3\u00b3n\n"
  });
  try {
    const { codigo, informe } = await revisar(raiz);
    assert.equal(codigo, 1);
    assert.match(informe, /tests\/huerfana\.test\.ts +prueba-sin-registrar/u);
    assert.match(informe, /apps\/ui\/src\/styles\.css:1 +foco-apagado/u);
    assert.match(informe, /docs\/roto\.md:1 +mojibake/u);
    assert.match(informe, /3 hallazgos en 3 archivos/u);
    assert.match(informe, /Revisados 4 archivos/u, "package.json no es uno de los archivos de texto que se leen");
  } finally {
    await rm(raiz, { recursive: true, force: true });
  }
});

test("de punta a punta: un árbol limpio sale con 0 y sin ruido", async () => {
  const raiz = await arbolDeMentira({
    "package.json": `{ "scripts": { "test": "tsx --test tests/buena.test.ts" } }\n`,
    "tests/buena.test.ts": "import test from \"node:test\";\n",
    "apps/desktop/src/queue.ts": "export const arranque = 1;\n"
  });
  try {
    const { codigo, informe } = await revisar(raiz);
    assert.equal(codigo, 0);
    assert.match(informe, /nada que señalar/u);
  } finally {
    await rm(raiz, { recursive: true, force: true });
  }
});

test("un archivo destrozado no inunda el informe, pero el total sigue diciendo la verdad", () => {
  /**
   * Un archivo mal decodificado tiene mojibake en cada línea. Imprimir doscientas líneas iguales
   * empuja fuera de la pantalla a los otros hallazgos, que son los que se pueden arreglar hoy.
   */
  const hallazgos: Hallazgo[] = Array.from({ length: 30 }, (_, indice) => ({
    archivo: "docs/roto.md",
    linea: indice + 1,
    regla: "mojibake",
    detalle: "roto"
  }));
  const informe = formatear(hallazgos);
  assert.equal(informe.split("\n").filter((linea) => linea.startsWith("docs/roto.md:")).length, 12);
  assert.match(informe, /y 18 más de mojibake/u);
  assert.match(informe, /30 hallazgos en 1 archivo\./u);
});
