import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createServer, type Server } from "node:http";
import { mkdtemp, readFile, rm, stat, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AddressInfo } from "node:net";
import test from "node:test";
import {
  downloadModel,
  fetchModel,
  fileUrl,
  listingUrl,
  looksLikeHuggingFaceSessionToken,
  looksLikeHuggingFaceToken,
  ModelDownloadError,
  parseRemoteListing,
  resumeDecision,
  type ModelDescriptor
} from "../packages/model-core/src/index.js";

const DESCRIPTOR: ModelDescriptor = {
  id: "prueba",
  repository: "org/modelo",
  purpose: "transcription",
  approximateBytes: 1_024,
  neededFor: "probar la descarga",
  requirement: "required",
  minimumFreeMemoryMiB: null,
  license: "Apache-2.0"
};

const REVISION = "abc123";
const WEIGHTS = Buffer.from("pesos-del-modelo-".repeat(64), "utf8");
const WEIGHTS_SHA = createHash("sha256").update(WEIGHTS).digest("hex");
const CONFIG = Buffer.from('{"arquitectura":"prueba"}', "utf8");

interface ServerOptions {
  /** Ignora la cabecera Range y responde 200 con el archivo entero. */
  ignoreRange?: boolean;
  /** Corta la conexión tras enviar estos bytes, para simular una descarga interrumpida. */
  truncateAfter?: number;
  /** Sirve contenido distinto del anunciado, para probar la verificación. */
  corrupt?: boolean;
  /**
   * Imita un repositorio restringido de Hugging Face **tal como se comporta de verdad**: medido el
   * 23 de agosto de 2026 contra `CohereLabs/cohere-transcribe-03-2026` (`gated: "auto"`), la
   * revisión y el listado contestan 200 sin credencial, y el 401 sólo llega al pedir los pesos.
   * Imitarlo al revés —cerrando el listado— habría dejado sin probar justo el camino que se recorre.
   */
  gated?: boolean;
}

async function startServer(options: ServerOptions = {}): Promise<{ server: Server; baseUrl: string }> {
  const server = createServer((request, response) => {
    const url = request.url ?? "";
    if (url.includes("/revision/")) {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ sha: REVISION }));
      return;
    }
    if (url.includes("/api/models/")) {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify([
        { type: "directory", path: "carpeta" },
        { type: "file", path: "config.json", size: CONFIG.byteLength, oid: "sha1-irrelevante" },
        {
          type: "file",
          path: "model.safetensors",
          size: WEIGHTS.byteLength,
          lfs: { oid: `sha256:${WEIGHTS_SHA}`, size: WEIGHTS.byteLength }
        }
      ]));
      return;
    }

    if (options.gated && request.headers.authorization !== "Bearer hf_tokendepruebaparalaslistas") {
      response.writeHead(401, { "content-type": "application/json" });
      response.end('{"error":"Access to model org/modelo is restricted."}');
      return;
    }

    const body = url.endsWith("config.json")
      ? CONFIG
      : options.corrupt
        ? Buffer.alloc(WEIGHTS.byteLength, 0x41)
        : WEIGHTS;

    const range = options.ignoreRange ? undefined : request.headers.range;
    const offset = range ? Number(/bytes=(\d+)-/u.exec(range)?.[1] ?? 0) : 0;
    const slice = body.subarray(offset);
    response.writeHead(offset > 0 ? 206 : 200, { "content-length": String(slice.byteLength) });

    if (options.truncateAfter !== undefined && slice.byteLength > options.truncateAfter) {
      // Se corta en un tick posterior a propósito: destruir el socket en el mismo tick que la
      // escritura descarta los bytes y simula "el servidor nunca respondió", no "la conexión se
      // cayó a mitad", que es el caso que la reanudación tiene que cubrir.
      response.write(slice.subarray(0, options.truncateAfter), () => {
        setTimeout(() => response.destroy(), 10);
      });
      return;
    }
    response.end(slice);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return { server, baseUrl: `http://127.0.0.1:${port}` };
}

function snapshotPath(cacheRoot: string, file: string): string {
  return join(cacheRoot, "hub", "models--org--modelo", "snapshots", REVISION, file);
}

test("construye las URLs de listado y de archivo", () => {
  const source = { baseUrl: "https://ejemplo.test/" };
  assert.equal(
    listingUrl(source, "org/modelo", "rev"),
    "https://ejemplo.test/api/models/org/modelo/tree/rev?recursive=1"
  );
  assert.equal(
    fileUrl(source, "org/modelo", "rev", "sub carpeta/model.safetensors"),
    "https://ejemplo.test/org/modelo/resolve/rev/sub%20carpeta/model.safetensors"
  );
});

test("interpreta el listado y toma el sha256 sólo de los archivos LFS", () => {
  const files = parseRemoteListing([
    { type: "directory", path: "x" },
    { type: "file", path: "config.json", size: 10 },
    { type: "file", path: "m.safetensors", size: 20, lfs: { oid: "sha256:abcd" } },
    { type: "file", path: "sin-tamaño" }
  ]);
  assert.equal(files.length, 2);
  assert.equal(files[0]?.sha256, null);
  assert.equal(files[1]?.sha256, "abcd");
  assert.deepEqual(parseRemoteListing("no es una lista"), []);
});

test("decide desde dónde reanudar y descarta un parcial imposible", () => {
  assert.deepEqual(resumeDecision(0, 100), { complete: false, offset: 0 });
  assert.deepEqual(resumeDecision(40, 100), { complete: false, offset: 40 });
  assert.deepEqual(resumeDecision(100, 100), { complete: true, offset: 100 });
  // Más grande de lo esperado sólo puede venir de corrupción o de otra revisión.
  assert.deepEqual(resumeDecision(140, 100), { complete: false, offset: 0 });
});

test("descarga un modelo completo y verifica el checksum", async () => {
  const { server, baseUrl } = await startServer();
  const cacheRoot = await mkdtemp(join(tmpdir(), "sincro-descarga-"));
  try {
    const progress: number[] = [];
    const result = await downloadModel(DESCRIPTOR, REVISION, {
      cacheRoot,
      source: { baseUrl },
      onProgress: (event) => progress.push(event.fraction)
    });
    assert.equal(result.files, 2);
    assert.equal(result.downloadedBytes, WEIGHTS.byteLength + CONFIG.byteLength);
    assert.deepEqual(await readFile(snapshotPath(cacheRoot, "model.safetensors")), WEIGHTS);
    assert.ok(progress.length > 0);
    assert.ok(progress.at(-1)! <= 1);
  } finally {
    server.close();
    await rm(cacheRoot, { recursive: true, force: true });
  }
});

test("reanuda una descarga interrumpida sin volver a pedir lo ya recibido", async () => {
  const cacheRoot = await mkdtemp(join(tmpdir(), "sincro-descarga-"));
  try {
    // Primer intento: el servidor corta a mitad del archivo de pesos.
    const first = await startServer({ truncateAfter: 200 });
    await assert.rejects(downloadModel(DESCRIPTOR, REVISION, {
      cacheRoot,
      source: { baseUrl: first.baseUrl }
    }));
    first.server.close();

    const partial = `${snapshotPath(cacheRoot, "model.safetensors")}.incomplete`;
    const partialSize = (await stat(partial)).size;
    assert.ok(partialSize > 0 && partialSize < WEIGHTS.byteLength, `parcial de ${partialSize} bytes`);

    // Segundo intento: se reanuda y sólo se descarga lo que faltaba.
    const second = await startServer();
    const result = await downloadModel(DESCRIPTOR, REVISION, {
      cacheRoot,
      source: { baseUrl: second.baseUrl }
    });
    second.server.close();

    assert.equal(result.resumedBytes >= partialSize, true);
    assert.ok(result.downloadedBytes < WEIGHTS.byteLength + CONFIG.byteLength);
    assert.deepEqual(await readFile(snapshotPath(cacheRoot, "model.safetensors")), WEIGHTS);
  } finally {
    await rm(cacheRoot, { recursive: true, force: true });
  }
});

test("si el servidor ignora Range se descarta lo parcial y el archivo queda correcto", async () => {
  const cacheRoot = await mkdtemp(join(tmpdir(), "sincro-descarga-"));
  try {
    // Un parcial creíble de una descarga anterior.
    const target = snapshotPath(cacheRoot, "model.safetensors");
    await mkdir(join(cacheRoot, "hub", "models--org--modelo", "snapshots", REVISION), { recursive: true });
    await writeFile(`${target}.incomplete`, WEIGHTS.subarray(0, 300));

    const { server, baseUrl } = await startServer({ ignoreRange: true });
    const result = await downloadModel(DESCRIPTOR, REVISION, { cacheRoot, source: { baseUrl } });
    server.close();

    // Añadir la respuesta completa al parcial habría dado un archivo más grande y corrupto.
    assert.deepEqual(await readFile(target), WEIGHTS);
    assert.equal(result.downloadedBytes, WEIGHTS.byteLength + CONFIG.byteLength);
  } finally {
    await rm(cacheRoot, { recursive: true, force: true });
  }
});

test("un checksum que no coincide descarta el archivo en vez de dejarlo en su sitio", async () => {
  const { server, baseUrl } = await startServer({ corrupt: true });
  const cacheRoot = await mkdtemp(join(tmpdir(), "sincro-descarga-"));
  try {
    await assert.rejects(
      downloadModel(DESCRIPTOR, REVISION, { cacheRoot, source: { baseUrl } }),
      (error: unknown) => error instanceof ModelDownloadError && error.code === "checksum_mismatch"
    );
    // Ni el archivo final ni el parcial deben sobrevivir a una verificación fallida.
    await assert.rejects(stat(snapshotPath(cacheRoot, "model.safetensors")));
    await assert.rejects(stat(`${snapshotPath(cacheRoot, "model.safetensors")}.incomplete`));
  } finally {
    server.close();
    await rm(cacheRoot, { recursive: true, force: true });
  }
});

test("no vuelve a descargar lo que ya está completo", async () => {
  const { server, baseUrl } = await startServer();
  const cacheRoot = await mkdtemp(join(tmpdir(), "sincro-descarga-"));
  try {
    await downloadModel(DESCRIPTOR, REVISION, { cacheRoot, source: { baseUrl } });
    const second = await downloadModel(DESCRIPTOR, REVISION, { cacheRoot, source: { baseUrl } });
    assert.equal(second.downloadedBytes, 0);
    assert.equal(second.resumedBytes, WEIGHTS.byteLength + CONFIG.byteLength);
  } finally {
    server.close();
    await rm(cacheRoot, { recursive: true, force: true });
  }
});

test("cancelar deja lo descargado listo para reanudar", async () => {
  const { server, baseUrl } = await startServer();
  const cacheRoot = await mkdtemp(join(tmpdir(), "sincro-descarga-"));
  const controller = new AbortController();
  try {
    await assert.rejects(downloadModel(DESCRIPTOR, REVISION, {
      cacheRoot,
      source: { baseUrl },
      signal: controller.signal,
      onProgress: () => controller.abort()
    }));
    const result = await downloadModel(DESCRIPTOR, REVISION, { cacheRoot, source: { baseUrl } });
    assert.deepEqual(await readFile(snapshotPath(cacheRoot, "model.safetensors")), WEIGHTS);
    assert.ok(result.files === 2);
  } finally {
    server.close();
    await rm(cacheRoot, { recursive: true, force: true });
  }
});

test("un listado vacío se reporta como fallo y no como éxito silencioso", async () => {
  const server = createServer((request, response) => {
    response.writeHead(200, { "content-type": "application/json" });
    response.end("[]");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  const cacheRoot = await mkdtemp(join(tmpdir(), "sincro-descarga-"));
  try {
    await assert.rejects(
      downloadModel(DESCRIPTOR, REVISION, { cacheRoot, source: { baseUrl: `http://127.0.0.1:${port}` } }),
      (error: unknown) => error instanceof ModelDownloadError && error.code === "listing_failed"
    );
  } finally {
    server.close();
    await rm(cacheRoot, { recursive: true, force: true });
  }
});

test("resuelve el commit real y deja la cache con la disposicion de Hugging Face", async () => {
  const { server, baseUrl } = await startServer();
  const cacheRoot = await mkdtemp(join(tmpdir(), "sincro-descarga-"));
  try {
    const result = await fetchModel(DESCRIPTOR, { cacheRoot, source: { baseUrl } });
    assert.equal(result.revision, REVISION);
    // refs/main con el commit real es lo que permite que huggingface_hub reconozca la cache y no
    // vuelva a descargar los mismos gigabytes desde Python.
    const reference = await readFile(
      join(cacheRoot, "hub", "models--org--modelo", "refs", "main"),
      "utf8"
    );
    assert.equal(reference.trim(), REVISION);
    assert.deepEqual(await readFile(snapshotPath(cacheRoot, "model.safetensors")), WEIGHTS);
  } finally {
    server.close();
    await rm(cacheRoot, { recursive: true, force: true });
  }
});

test("un modelo restringido lo dice y explica que hacer, en vez de soltar un HTTP 401", async () => {
  /**
   * El bloqueo que habria recibido cualquiera que instalara Sincro Studio, encontrado el 23 de
   * agosto de 2026 auditando el primer arranque: el modelo de transcripcion del catalogo es un
   * repositorio `gated` de Hugging Face, y la aplicacion descargaba siempre de forma anonima.
   *
   * Lo que se veia era `HTTP 401 al descargar model.safetensors`, que se lee como un fallo de red y
   * manda a reintentar para siempre. La descarga arranca y anuncia el tamano, ademas, porque la
   * revision y el listado si contestan sin credencial: el 401 no llega hasta los pesos.
   */
  const { server, baseUrl } = await startServer({ gated: true });
  const cacheRoot = await mkdtemp(join(tmpdir(), "sincro-restringido-"));
  try {
    const error = await fetchModel(DESCRIPTOR, { cacheRoot, source: { baseUrl } })
      .then(() => null, (reason: unknown) => reason);
    assert.ok(error instanceof ModelDownloadError, `se esperaba un ModelDownloadError y llego ${error}`);
    assert.equal(error.code, "access_denied", "no es un error de red y no puede llamarse igual");
    // Las tres cosas que la persona necesita para desatascarse: cual es el modelo, que hay que
    // aceptar sus condiciones, y donde se pega lo que le den.
    assert.match(error.message, /org\/modelo/u);
    assert.match(error.message, /condiciones/u);
    assert.match(error.message, /token/u);
  } finally {
    server.close();
    await rm(cacheRoot, { recursive: true, force: true });
  }
});

test("con el token guardado, el mismo modelo restringido se descarga entero", async () => {
  /**
   * La otra mitad, y la que de verdad importa: que el token **llegue** a la peticion. Sin esta
   * prueba, un campo de token en la interfaz podria guardarlo perfectamente y no usarlo nunca, que
   * es exactamente el fallo que se acaba de arreglar en `models:download`.
   */
  const { server, baseUrl } = await startServer({ gated: true });
  const cacheRoot = await mkdtemp(join(tmpdir(), "sincro-restringido-"));
  try {
    const result = await fetchModel(DESCRIPTOR, {
      cacheRoot,
      source: { baseUrl, token: "hf_tokendepruebaparalaslistas" }
    });
    assert.equal(result.revision, REVISION);
    assert.deepEqual(await readFile(snapshotPath(cacheRoot, "model.safetensors")), WEIGHTS);
  } finally {
    server.close();
    await rm(cacheRoot, { recursive: true, force: true });
  }
});

test("con un token guardado que no sirve, no se pide pegar un token: se dice por qué falló", async () => {
  /**
   * D-099. La frase de siempre —«es un modelo restringido… pega un token»— le pedía a la persona el
   * token que ya había pegado. Con uno guardado y rechazado las causas son otras: que caducó o se
   * revocó, o que su cuenta no aceptó las condiciones de **este** modelo. Cada una se arregla en un
   * sitio distinto, y el mensaje tiene que nombrar los dos.
   */
  const { server, baseUrl } = await startServer({ gated: true });
  const cacheRoot = await mkdtemp(join(tmpdir(), "sincro-token-rechazado-"));
  try {
    const error = await fetchModel(DESCRIPTOR, {
      cacheRoot,
      source: { baseUrl, token: "hf_untokenquenoeseldelservidor" }
    }).then(() => null, (reason: unknown) => reason);
    assert.ok(error instanceof ModelDownloadError, `se esperaba un ModelDownloadError y llego ${error}`);
    assert.equal(error.code, "access_denied");
    assert.match(error.message, /token guardado/u, "tiene que reconocer que ya hay un token");
    assert.match(error.message, /caduc/u, "y nombrar la caducidad");
    assert.match(error.message, /condiciones/u, "y las condiciones del modelo, que es la otra causa");
    assert.match(error.message, /settings\/tokens/u, "y dónde se crea uno nuevo");
    assert.doesNotMatch(error.message, /su autor exige/u, "ésa es la frase para quien no tiene token");
  } finally {
    server.close();
    await rm(cacheRoot, { recursive: true, force: true });
  }
});

test("un token de sesión se reconoce y se dice por qué no sirve", () => {
  /**
   * El que tumbó los cinco modelos el 26 de noviembre de 2026 era de éstos: `hf_oauth_` y un JWT,
   * lo que deja el inicio de sesión con el navegador. Caduca a los 30 días y, vencido, Hugging Face
   * lo rechaza hasta en los modelos públicos.
   *
   * `looksLikeHuggingFaceToken` ya lo rechazaba, por los puntos. Lo que faltaba era decir por qué: el
   * mensaje genérico —«los tokens de lectura empiezan por hf_»— confundía justo aquí, porque éste
   * también empieza por `hf_`.
   */
  const sesion = "hf_oauth_eyJhbGciOiJFZERTQSJ9.eyJleHAiOjE3NTgzMzg3MjR9.firma-de-mentira";
  assert.equal(looksLikeHuggingFaceSessionToken(sesion), true);
  assert.equal(looksLikeHuggingFaceSessionToken(`  ${sesion}
`), true, "pegado con espacios");
  assert.equal(looksLikeHuggingFaceToken(sesion), false, "y no se acepta como token de lectura");
  assert.equal(looksLikeHuggingFaceSessionToken("hf_abcdefghijklmnopqrstuvwx"), false, "uno de lectura no es de sesión");
});

test("un token a medias se rechaza al escribirlo, no con un 401 media hora despues", () => {
  /**
   * Un token cortado al copiar y pegar produce **exactamente el mismo 401** que no tener ninguno,
   * y con ese sintoma la persona se pone a revisar su cuenta, las condiciones del modelo y su
   * conexion, que es donde el problema no esta. Comprobarlo al escribir cuesta una expresion
   * regular; no comprobarlo cuesta una tarde de otra persona.
   */
  assert.equal(looksLikeHuggingFaceToken("hf_abcdefghijklmnopqrstuvwx"), true);

  assert.equal(looksLikeHuggingFaceToken(""), false, "vacio");
  assert.equal(looksLikeHuggingFaceToken("hf_corto"), false, "demasiado corto para ser uno");
  assert.equal(looksLikeHuggingFaceToken("abcdefghijklmnopqrstuvwx"), false, "sin el prefijo hf_");
  // Pegar desde un correo arrastra saltos de linea y espacios: se recortan los de los extremos...
  assert.equal(looksLikeHuggingFaceToken("  hf_abcdefghijklmnopqrstuvwx\n"), true);
  // ...pero uno en MEDIO significa que se copiaron dos cosas, o media linea de texto.
  assert.equal(looksLikeHuggingFaceToken("hf_abcdefghij klmnopqrstuvwx"), false);
});
