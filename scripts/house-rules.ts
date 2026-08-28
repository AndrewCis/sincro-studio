/**
 * Las reglas escritas de esta casa, comprobadas de una pasada.
 *
 * **No es un linter.** Un linter trae reglas generales pensadas para cualquier proyecto, y una
 * dependencia detrás. Esto comprueba las reglas concretas que ya están escritas en este repositorio
 * —en `CLAUDE.md`, en `.editorconfig`, en D-092 y en el script `test` de `package.json`— y por eso
 * cabe en un archivo y no instala nada. El árbol de dependencias diminuto es una propiedad del
 * producto; traer una herramienta de estilo para vigilarlo lo rompería.
 *
 *     pnpm lint
 *
 * Sale con código 1 y una línea por hallazgo, con archivo y línea, para poder saltar desde el editor.
 * Recorre unos 250 archivos en menos de medio segundo: puede correr antes que las pruebas.
 *
 * Ninguna de estas reglas es cuestión de gusto. Cada una viene de algo que ya pasó:
 *
 * - **mojibake**: `docs/URL_AND_TEXT_OUTPUT.md` estuvo con los acentos rotos y nadie se enteró.
 * - **finales de línea mezclados**: un archivo en CRLF al que le pegan un bloque en LF produce un
 *   diff que toca cien líneas para cambiar una.
 * - **`.only` olvidado**: apaga la suite entera **sin ponerse rojo**. Es el peor fallo posible en una
 *   comprobación, porque parece que todo pasa.
 * - **`console.log` en el producto**: el registro tiene su canal —`JobLog`, redactado— y lo que sale
 *   por la consola de un Electron empaquetado no lo lee nadie.
 * - **`outline: 0`**: D-092. Deja sin rastro a quien navega con el teclado.
 * - **prueba sin registrar**: una prueba que nadie ejecuta es peor que ninguna, porque parece
 *   cobertura. Ya pasó en esta casa.
 */

import { readFile, readdir } from "node:fs/promises";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

/** Un hallazgo. `linea` en 0 significa que la regla habla del archivo entero, no de un renglón. */
export interface Hallazgo {
  readonly archivo: string;
  readonly linea: number;
  readonly regla: string;
  readonly detalle: string;
}

/** Un `console.log` que sí puede quedarse, con el motivo por el que se queda. */
export interface ExcepcionDeRegistro {
  readonly archivo: string;
  /** Un trozo literal de la línea. Se busca por texto y no por número: mover el archivo no debe
   *  caducar la excepción, pero cambiar la línea sí tiene que volver a pasar por aquí. */
  readonly fragmento: string;
  readonly motivo: string;
}

/** Lo que es texto nuestro y se lee entero. */
const EXTENSIONES = [".ts", ".tsx", ".css", ".md", ".py"] as const;

/**
 * Lo que no se recorre.
 *
 * `dist*` y `node_modules` son producto de otra cosa y arreglarlos no significa nada. `sidecars`
 * trae binarios de terceros. `artifacts` son salidas de trabajos reales, con nombres de archivos del
 * usuario dentro. Además se saltan **todas** las carpetas que empiezan por punto: `.git`, `.venv`,
 * `.claude` y sobre todo `workers/local-asr/.cache`, que son gigas de modelos de Hugging Face y
 * convertiría medio segundo en un minuto.
 */
const CARPETAS_FUERA = new Set([
  "node_modules",
  "dist",
  "dist-installer",
  "dist-legal",
  "sidecars",
  "artifacts",
  "__pycache__"
]);

/**
 * Cómo se ve de verdad un texto UTF-8 leído como si fuera Latin-1 o CP1252.
 *
 * Buscar la `Ã` suelta no sirve: es una letra legítima —A con tilde— y `packages/subtitle-core/src/
 * delivery-stl.ts` la tiene en su tabla de CP850, donde está bien puesta. Lo que delata al mojibake
 * es el **par**: una cabeza (`Ã`, `Â`, `â`, `Ð`, `Ñ`, `Å`) seguida de lo que era un byte de
 * continuación, o sea algo del rango U+0080–U+00BF o su equivalente en CP1252 (`€`, `™`, las comillas
 * tipográficas…). Una `Ã` seguida de un tres volado es una `ó` rota; una `Ã` seguida de una vocal
 * ASCII es portugués y no le pasa nada.
 *
 * El carácter de reemplazo U+FFFD va aparte: ése no tiene lectura inocente en ningún caso.
 *
 * El par de ejemplo no se escribe aquí entero a propósito: este archivo también se revisa, y una
 * comprobación que se caza a sí misma en un comentario gasta la atención de quien lea el informe.
 */
const CABEZAS_MOJIBAKE = "\\u00c2-\\u00c3\\u00c5\\u00d0-\\u00d1\\u00e2";
const CONTINUACIONES_MOJIBAKE =
  "\\u0080-\\u00bf\\u0152\\u0153\\u0160\\u0161\\u0178\\u017d\\u017e\\u0192\\u02c6\\u02dc" +
  "\\u2013\\u2014\\u2018\\u2019\\u201a\\u201c\\u201d\\u201e\\u2020\\u2021\\u2022\\u2026" +
  "\\u2030\\u2039\\u203a\\u20ac\\u2122";
const MOJIBAKE = new RegExp(`[${CABEZAS_MOJIBAKE}][${CONTINUACIONES_MOJIBAKE}]|\\ufffd`, "gu");

/** `test.only`, `describe.only`, `it.only`: cualquiera de los tres deja fuera al resto del archivo. */
const SOLO_UNA_PRUEBA = /\b(?:test|describe|it|suite)\.only\b/gu;

/**
 * Sin `g` a propósito: esta se usa con `test()`, y una expresión global arrastra `lastIndex` de una
 * llamada a la siguiente. Con dos líneas seguidas que la cumplan, la segunda se escaparía.
 */
const LLAMADA_A_CONSOLE_LOG = /\bconsole\.log\s*\(/u;

/** La misma expresión que usa `tests/accessibility.test.ts`, para que las dos digan lo mismo. */
const FOCO_APAGADO = /outline:\s*(?:0|none)\b/gu;

/** Los archivos que el script `test` de `package.json` nombra. */
const PRUEBA_REGISTRADA = /tests\/[\w./-]+\.test\.ts/gu;

/**
 * Los `console.log` que sí pueden quedarse, uno por uno y con su motivo.
 *
 * Son tres, medidos el 27 de agosto de 2026, y los tres viven en el proceso principal de Electron,
 * donde la consola **es** el canal: pasan fuera de todo trabajo, así que no hay ningún `JobLog`
 * abierto donde anotarlos. Enumerarlos vale más que aflojar la regla, porque el cuarto que aparezca
 * tiene que pasar por aquí y explicarse.
 */
export const CONSOLE_LOG_ACEPTADOS: readonly ExcepcionDeRegistro[] = [
  {
    archivo: "apps/desktop/src/main.ts",
    fragmento: "[retención] Caducadas",
    motivo: "la caducidad automática corre al arrancar, antes de que exista ningún trabajo; si no se dice aquí cuántas entradas se borraron, no se dice en ningún sitio"
  },
  {
    archivo: "apps/desktop/src/main.ts",
    fragmento: "[planos]",
    motivo: "el análisis de planos falla sin trabajo asociado y a la interfaz sólo le llega el código; el texto en español es lo que necesita quien dé soporte, y ya viene sin nombre de archivo por el invariante 8"
  },
  {
    archivo: "apps/desktop/src/main.ts",
    fragmento: "[renderer] Interfaz e IPC listos",
    motivo: "comprobación de arranque de la ventana, hermana de los `console.error` de al lado; ocurre antes de que haya cola, así que tampoco tiene registro donde caer"
  }
];

/** Cuántos hallazgos de la misma regla y el mismo archivo se imprimen antes de resumir. */
const TOPE_POR_ARCHIVO = 12;

/** Escrito con escape a propósito: el carácter de verdad es invisible en cualquier editor. */
const BOM = "\ufeff";

function identidad(excepcion: ExcepcionDeRegistro): string {
  return `${excepcion.archivo}::${excepcion.fragmento}`;
}

/** Siempre con `/`: el informe tiene que salir igual en Windows que en el runner de CI. */
function comoRuta(raiz: string, ruta: string): string {
  return relative(raiz, ruta).split(sep).join("/");
}

/** Parte por cualquiera de los tres finales, para que el número de línea sea el que ve el editor. */
function renglones(contenido: string): string[] {
  return contenido.split(/\r\n|\n|\r/u);
}

function puntosDeCodigo(texto: string): string {
  return [...texto]
    .map((caracter) => `U+${(caracter.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, "0")}`)
    .join(" ");
}

/** Todos los archivos de texto del árbol, en rutas relativas a `raiz` y ordenadas. */
export async function archivosDeTexto(raiz: string): Promise<string[]> {
  const encontrados: string[] = [];

  async function recorrer(carpeta: string): Promise<void> {
    for (const entrada of await readdir(carpeta, { withFileTypes: true })) {
      const ruta = join(carpeta, entrada.name);
      if (entrada.isDirectory()) {
        if (entrada.name.startsWith(".") || CARPETAS_FUERA.has(entrada.name)) continue;
        await recorrer(ruta);
        continue;
      }
      if (!entrada.isFile()) continue;
      if (!EXTENSIONES.some((extension) => entrada.name.endsWith(extension))) continue;
      encontrados.push(comoRuta(raiz, ruta));
    }
  }

  await recorrer(raiz);
  return encontrados.sort();
}

/**
 * Un archivo con dos finales de línea distintos dentro.
 *
 * Se señala **la minoría**, que es la que alguien pegó sin mirar, y basta con un hallazgo por
 * archivo: el arreglo es normalizar el archivo entero, no ir renglón por renglón.
 */
function finalesMezclados(archivo: string, contenido: string): Hallazgo[] {
  const conRetorno: number[] = [];
  const sinRetorno: number[] = [];
  let linea = 1;
  for (let posicion = 0; posicion < contenido.length; posicion += 1) {
    if (contenido[posicion] !== "\n") continue;
    (contenido[posicion - 1] === "\r" ? conRetorno : sinRetorno).push(linea);
    linea += 1;
  }
  if (conRetorno.length === 0 || sinRetorno.length === 0) return [];

  const enMinoria = conRetorno.length <= sinRetorno.length;
  const minoria = enMinoria ? conRetorno : sinRetorno;
  const nombre = enMinoria ? "CRLF" : "LF";
  const primeras = minoria.slice(0, 5).join(", ");
  const resto = minoria.length > 5 ? ` y ${minoria.length - 5} más` : "";
  return [{
    archivo,
    linea: minoria[0] ?? 1,
    regla: "finales-mezclados",
    detalle: `${minoria.length} de ${conRetorno.length + sinRetorno.length} líneas acaban en ${nombre}: ${primeras}${resto}`
  }];
}

/** Lo que ejecuta el corredor de pruebas, incluidos los ayudantes: `.only` apaga desde cualquiera. */
function esPrueba(archivo: string): boolean {
  return archivo.startsWith("tests/") && (archivo.endsWith(".ts") || archivo.endsWith(".tsx"));
}

/** Lo que se distribuye. Los scripts y las pruebas escriben por consola a propósito: es su salida. */
function esProducto(archivo: string): boolean {
  return archivo.startsWith("apps/desktop/src/") || archivo.startsWith("packages/");
}

/**
 * Un archivo contra todas las reglas que le tocan.
 *
 * `excepcionesUsadas` recoge las excepciones que de verdad taparon algo, para que
 * `excepcionesSinUso` pueda avisar de las que ya no señalan a nada. Una excepción caduca es una
 * excepción que miente sobre el código.
 */
export function revisarArchivo(
  archivo: string,
  contenido: string,
  excepcionesUsadas: Set<string> = new Set()
): Hallazgo[] {
  const hallazgos: Hallazgo[] = [];
  const filas = renglones(contenido);

  if (contenido.startsWith(BOM)) {
    hallazgos.push({
      archivo,
      linea: 1,
      regla: "bom",
      detalle: "empieza por marca de orden de bytes; `.editorconfig` pide UTF-8 a secas y el BOM rompe a Python y a JSON"
    });
  }

  if (contenido.length > 0 && !contenido.endsWith("\n")) {
    hallazgos.push({
      archivo,
      linea: filas.length,
      regla: "sin-salto-final",
      detalle: "no acaba en salto de línea (`insert_final_newline` en `.editorconfig`)"
    });
  }

  hallazgos.push(...finalesMezclados(archivo, contenido));

  filas.forEach((fila, indice) => {
    for (const encontrado of fila.matchAll(MOJIBAKE)) {
      const roto = encontrado[0] ?? "";
      hallazgos.push({
        archivo,
        linea: indice + 1,
        regla: "mojibake",
        detalle: `«${roto}» (${puntosDeCodigo(roto)}): es lo que queda al leer UTF-8 como Latin-1`
      });
    }

    if (esPrueba(archivo)) {
      for (const encontrado of fila.matchAll(SOLO_UNA_PRUEBA)) {
        hallazgos.push({
          archivo,
          linea: indice + 1,
          regla: "solo-una-prueba",
          detalle: `\`${encontrado[0] ?? ""}\` deja fuera al resto del archivo y la suite sigue en verde`
        });
      }
    }

    if (esProducto(archivo) && LLAMADA_A_CONSOLE_LOG.test(fila)) {
      /**
       * La unidad es la línea y no cada llamada: la excepción se reconoce por un trozo del texto
       * —mover el archivo no debe caducarla, cambiar lo que dice esa línea sí— y quien tenga que
       * arreglarlo va a abrir la línea entera de todas formas.
       */
      const excepcion = CONSOLE_LOG_ACEPTADOS
        .find((candidata) => candidata.archivo === archivo && fila.includes(candidata.fragmento));
      if (excepcion) {
        excepcionesUsadas.add(identidad(excepcion));
      } else {
        hallazgos.push({
          archivo,
          linea: indice + 1,
          regla: "console-log",
          detalle: "el registro tiene su canal; si esta línea tiene que existir, enumérala en CONSOLE_LOG_ACEPTADOS con su motivo"
        });
      }
    }

    if (archivo.endsWith(".css")) {
      for (const encontrado of fila.matchAll(FOCO_APAGADO)) {
        hallazgos.push({
          archivo,
          linea: indice + 1,
          regla: "foco-apagado",
          detalle: `\`${encontrado[0] ?? ""}\` deja sin rastro a quien navega con el teclado (D-092); lo que se quería es \`:focus-visible\``
        });
      }
    }
  });

  return hallazgos;
}

/** Las pruebas que el script `test` nombra, en el orden en que aparecen. */
export function pruebasDelScript(scriptTest: string): string[] {
  return [...scriptTest.matchAll(PRUEBA_REGISTRADA)].map((encontrado) => encontrado[0]);
}

/**
 * Que el script `test` y la carpeta `tests/` digan lo mismo.
 *
 * La dirección que importa es la primera: un archivo de prueba que no está en el script no lo ejecuta
 * nadie, no se pone rojo nunca y **cuenta como cobertura** para quien mire la carpeta. Las otras dos
 * son baratas y evitan un script que miente por el otro lado.
 */
export function revisarRegistroDePruebas(
  scriptTest: string,
  archivosDePrueba: readonly string[]
): Hallazgo[] {
  const hallazgos: Hallazgo[] = [];
  const registradas = new Set<string>();

  for (const registrada of pruebasDelScript(scriptTest)) {
    if (registradas.has(registrada)) {
      hallazgos.push({
        archivo: "package.json",
        linea: 0,
        regla: "registro-duplicado",
        detalle: `el script "test" nombra ${registrada} dos veces`
      });
      continue;
    }
    registradas.add(registrada);
    if (archivosDePrueba.includes(registrada)) continue;
    hallazgos.push({
      archivo: "package.json",
      linea: 0,
      regla: "registro-fantasma",
      detalle: `el script "test" nombra ${registrada}, que no existe`
    });
  }

  for (const archivo of archivosDePrueba) {
    if (registradas.has(archivo)) continue;
    hallazgos.push({
      archivo,
      linea: 0,
      regla: "prueba-sin-registrar",
      detalle: 'no está en el script "test" de package.json: nadie la ejecuta y parece cobertura'
    });
  }

  return hallazgos;
}

/**
 * Las excepciones que ya no tapan nada.
 *
 * Sólo se juzgan las que apuntan a un archivo que se acaba de leer: si el árbol revisado ni siquiera
 * tiene ese archivo, la excepción no ha caducado, simplemente no venía al caso.
 */
export function excepcionesSinUso(
  usadas: ReadonlySet<string>,
  archivosVistos: readonly string[]
): Hallazgo[] {
  return CONSOLE_LOG_ACEPTADOS
    .filter((excepcion) => archivosVistos.includes(excepcion.archivo) && !usadas.has(identidad(excepcion)))
    .map((excepcion) => ({
      archivo: excepcion.archivo,
      linea: 0,
      regla: "excepcion-caduca",
      detalle: `ya no hay ningún console.log con «${excepcion.fragmento}»: bórrala de CONSOLE_LOG_ACEPTADOS`
    }));
}

/** Todo el árbol: cada archivo contra sus reglas, más las dos que miran al repositorio entero. */
export async function revisarArbol(raiz: string): Promise<{ hallazgos: Hallazgo[]; archivos: number }> {
  const archivos = await archivosDeTexto(raiz);
  const hallazgos: Hallazgo[] = [];
  const excepcionesUsadas = new Set<string>();

  for (const archivo of archivos) {
    const contenido = await readFile(join(raiz, archivo), "utf8");
    hallazgos.push(...revisarArchivo(archivo, contenido, excepcionesUsadas));
  }

  const manifiesto = JSON.parse(await readFile(join(raiz, "package.json"), "utf8")) as {
    scripts?: Record<string, string>;
  };
  hallazgos.push(...revisarRegistroDePruebas(
    manifiesto.scripts?.test ?? "",
    archivos.filter((archivo) => archivo.startsWith("tests/") && archivo.endsWith(".test.ts"))
  ));
  hallazgos.push(...excepcionesSinUso(excepcionesUsadas, archivos));

  return { hallazgos, archivos: archivos.length };
}

/** El informe, en columnas y sin inundar: de una misma regla y archivo se imprimen unos pocos. */
export function formatear(hallazgos: readonly Hallazgo[]): string {
  if (hallazgos.length === 0) return "Reglas de la casa: nada que señalar.\n";

  const mostrados: Hallazgo[] = [];
  const grupos = new Map<string, { archivo: string; regla: string; total: number }>();
  for (const hallazgo of hallazgos) {
    const clave = `${hallazgo.archivo}::${hallazgo.regla}`;
    const grupo = grupos.get(clave) ?? { archivo: hallazgo.archivo, regla: hallazgo.regla, total: 0 };
    grupo.total += 1;
    grupos.set(clave, grupo);
    if (grupo.total <= TOPE_POR_ARCHIVO) mostrados.push(hallazgo);
  }

  const etiqueta = (hallazgo: Hallazgo): string =>
    hallazgo.linea > 0 ? `${hallazgo.archivo}:${hallazgo.linea}` : hallazgo.archivo;
  const anchoRuta = Math.max(...mostrados.map((hallazgo) => etiqueta(hallazgo).length));
  const anchoRegla = Math.max(...mostrados.map((hallazgo) => hallazgo.regla.length));

  const lineas = mostrados.map((hallazgo) =>
    `${etiqueta(hallazgo).padEnd(anchoRuta)}  ${hallazgo.regla.padEnd(anchoRegla)}  ${hallazgo.detalle}`);
  for (const grupo of grupos.values()) {
    if (grupo.total <= TOPE_POR_ARCHIVO) continue;
    lineas.push(`${grupo.archivo}  …y ${grupo.total - TOPE_POR_ARCHIVO} más de ${grupo.regla}`);
  }

  const archivos = new Set(hallazgos.map((hallazgo) => hallazgo.archivo)).size;
  const cuenta = `${plural(hallazgos.length, "hallazgo")} en ${plural(archivos, "archivo")}`;
  return `${lineas.join("\n")}\n\n${cuenta}. Cada uno rompe una regla escrita.\n`;
}

/** «1 hallazgo», no «1 hallazgos»: el informe lo lee gente y una cifra mal concordada distrae. */
function plural(cuantos: number, nombre: string): string {
  return `${cuantos} ${nombre}${cuantos === 1 ? "" : "s"}`;
}

/** El informe y el código de salida, separados de quien los imprime para poder probarlos. */
export async function revisar(raiz: string): Promise<{ codigo: number; informe: string }> {
  const inicio = Date.now();
  const { hallazgos, archivos } = await revisarArbol(raiz);
  const resumen = `Revisados ${plural(archivos, "archivo")} en ${Date.now() - inicio} ms.\n`;
  return { codigo: hallazgos.length > 0 ? 1 : 0, informe: `${formatear(hallazgos)}${resumen}` };
}

const RAIZ = fileURLToPath(new URL("../", import.meta.url));

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1].replace(/\\/gu, "/")}`).href) {
  const { codigo, informe } = await revisar(RAIZ);
  process.stdout.write(informe);
  process.exitCode = codigo;
}
