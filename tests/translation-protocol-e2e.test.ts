import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { access, mkdtemp, rm, writeFile } from "node:fs/promises";
import { constants } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";

/**
 * Que el proveedor y `worker.py` hablen el mismo protocolo.
 *
 * ## Por qué existe esta prueba
 *
 * P1-05 se entregó con 1.022 pruebas en verde y el tubo roto: el worker pone la lista por idioma
 * **dentro** de `result` y el proveedor la leía en la **raíz** del sobre. Nunca coincidían, así que
 * con dos idiomas volvía sólo el primero —y si el primero había fallado, volvía con el texto de
 * otro idioma, escrito en un archivo etiquetado con el que falló—.
 *
 * La suite no lo vio porque las tres pruebas dobles se cambiaron para hablar el protocolo **del
 * código nuevo** en vez de el del worker. Un doble que copia al código que prueba no prueba nada:
 * confirma que el código hace lo que hace. Es la misma clase de agujero por la que existen
 * `verify:installed` y `verify:glossary`.
 *
 * ## Cómo lo mide sin GPU ni modelos
 *
 * Sembrando un checkpoint completo por idioma. `translate()` recupera todo del disco y vuelve
 * **antes de importar torch**, así que la ejecución cuesta milisegundos y no descarga nada. Lo que
 * se mide es exactamente lo que se discutía: la forma del sobre, no la calidad de la traducción.
 *
 * La identidad del checkpoint se replica aquí a mano. Si alguien la cambia en el worker, esta
 * prueba deja de recuperar, el worker intenta cargar un modelo y la prueba falla por tiempo o por
 * falta de pesos: ruidoso, que es lo que se quiere. Un silencio aquí sería el defecto de vuelta.
 */

const RAIZ = process.cwd();
const PYTHON = join(RAIZ, ".venv", "Scripts", "python.exe");
const WORKER = join(RAIZ, "workers", "translator", "worker.py");
const PROVEEDOR = join(RAIZ, "packages", "providers", "src", "translation.ts");

const TEXTOS = ["Hola mundo", "Segunda linea"];
const IDIOMAS = ["en", "fr"] as const;
const MODELO = "facebook/m2m100_418M";

/** El mismo `source_digest` de `workers/translator/checkpoints.py`, replicado. */
function digestDeOrigen(textos: readonly string[], origen: string, destino: string, identidad: string): string {
  const codificado = JSON.stringify({
    texts: textos,
    source_language: origen,
    target_language: destino,
    model: identidad
  });
  return createHash("sha256").update(Buffer.from(codificado, "utf8")).digest("hex");
}

async function hay(path: string): Promise<boolean> {
  return access(path, constants.R_OK).then(() => true).catch(() => false);
}

interface Sobre {
  type: string;
  result?: { results?: Array<{ targetLanguage?: string }> };
  results?: unknown;
}

async function correrWorker(directorio: string): Promise<Sobre | null> {
  const peticion = {
    type: "translate",
    texts: TEXTOS,
    protected_terms: [],
    source_language: "es",
    target_languages: [...IDIOMAS],
    output_dir: directorio,
    model: MODELO,
    backend: "m2m100",
    compute_backend: "cpu",
    quantization: "none",
    profile: "compatibility",
    batch_size: 4,
    context_cue_count: 8,
    max_context_characters: 6_000
  };

  return new Promise((resolvePromise, reject) => {
    const hijo = spawn(PYTHON, [WORKER], { windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
    let salida = "";
    // Se lee como bytes y se decodifica tolerante: el worker escribe el nombre del modelo y algún
    // aviso de `transformers` en la consola del sistema, que en Windows no es UTF-8.
    hijo.stdout.on("data", (trozo: Buffer) => { salida += trozo.toString("utf8"); });
    hijo.stderr.on("data", () => undefined);
    hijo.once("error", reject);
    hijo.once("close", () => {
      let ultimo: Sobre | null = null;
      for (const linea of salida.split("\n")) {
        try {
          const mensaje = JSON.parse(linea) as Sobre;
          if (mensaje.type === "result") ultimo = mensaje;
        } catch {
          // Las líneas que no son JSONL son ruido de las bibliotecas; no dicen nada del protocolo.
        }
      }
      resolvePromise(ultimo);
    });
    hijo.stdin.end(JSON.stringify(peticion));
  });
}

test("el proveedor lee la lista por idioma donde el worker de verdad la pone", async (context) => {
  if (!(await hay(PYTHON))) {
    context.skip("No hay entorno de Python en este equipo: `./scripts/setup-local-worker.ps1`.");
    return;
  }

  const directorio = await mkdtemp(join(tmpdir(), "sincro-protocolo-"));
  try {
    for (const idioma of IDIOMAS) {
      // La identidad de m2m100 es el identificador del modelo a secas. Ver `translate` en el worker.
      const digest = digestDeOrigen(TEXTOS, "es", idioma, MODELO);
      await writeFile(
        join(directorio, `translation-checkpoint.${idioma}.json`),
        JSON.stringify({
          source_digest: digest,
          translations: TEXTOS.map((texto) => `[${idioma}] ${texto}`)
        }),
        "utf8"
      );
    }

    const sobre = await correrWorker(resolve(directorio));
    assert.ok(sobre, "el worker no emitió ningún sobre de resultado");

    /**
     * La afirmación que importa: la lista por idioma viaja **dentro de `result`**.
     *
     * Si alguien la mueve a la raíz, esto se cae y hay que mover también el lector del proveedor.
     * Que las dos cosas se caigan juntas es todo el propósito de esta prueba.
     */
    const dentro = sobre.result?.results;
    assert.ok(Array.isArray(dentro), "el worker ya no pone `results` dentro de `result`");
    assert.deepEqual(dentro.map((entrada) => entrada.targetLanguage), [...IDIOMAS]);

    // Y que el proveedor mira ahí. Se lee su código porque el tubo real ya quedó comprobado arriba:
    // lo que puede volver a divergir es el lado que lee.
    const proveedor = await import("node:fs/promises").then((fs) => fs.readFile(PROVEEDOR, "utf8"));
    assert.match(
      proveedor,
      /message\.result\?\.results/u,
      "el proveedor no busca la lista dentro de `result`, que es donde el worker la pone"
    );
  } finally {
    await rm(directorio, { recursive: true, force: true });
  }
});
