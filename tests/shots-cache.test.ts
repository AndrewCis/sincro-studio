import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, readFile, rm, stat, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import test from "node:test";
import {
  SHOT_CACHE_SCHEMA_VERSION,
  readShotCache,
  shotCacheDirectory,
  shotCacheFingerprint,
  shotCachePath,
  sweepShotCacheTemporaries,
  writeShotCache
} from "../apps/desktop/src/shot-cache.js";
import type { ShotDetection } from "../packages/media-core/src/shots.js";

/**
 * La caché de cortes de plano (P1-15).
 *
 * Lo que se prueba aquí no es «guardar y leer»: es **cuándo la caché tiene prohibido contestar**. Un
 * acierto de caché que no le corresponde al video que se está viendo mueve los cues a sitios que no
 * son el corte, y lo hace en silencio; por eso hay una prueba por cada cosa que cambia la identidad
 * del análisis, y por cada forma que tiene un archivo derivado de estar roto.
 *
 * Todo ocurre en un directorio temporal con `mkdtemp`: la caché de verdad vive en `%APPDATA%` y una
 * prueba no tiene por qué escribir en los datos de nadie.
 */

const DETECCION: ShotDetection = {
  shots: [
    { atMs: 4_000, frame: 100, score: 91.2 },
    { atMs: 2_000, frame: 50, score: 85.5 },
    // Repetido a propósito: dos cortes en el mismo milisegundo no cambian a qué se imanta el cue.
    { atMs: 2_000, frame: 50, score: 85.5 }
  ],
  fps: 25,
  threshold: 10,
  durationMs: 6_000
};

/** Una raíz de datos y un «medio» dentro de ella, con contenido para que tenga tamaño y fecha. */
async function entorno(): Promise<{ root: string; media: string }> {
  const root = await mkdtemp(join(tmpdir(), "sincro-p115-"));
  const media = join(root, "entrevista.mp4");
  await writeFile(media, "no es un video, pero pesa y tiene fecha", "utf8");
  return { root, media };
}

async function ruta(root: string, media: string, threshold = 10): Promise<string> {
  const path = await shotCachePath(root, media, threshold);
  assert.ok(path, "el medio existe, así que tiene que haber ruta de caché");
  return path;
}

test("la ida y la vuelta conservan la detección, ya ordenada y sin repetidos", async () => {
  const { root, media } = await entorno();
  try {
    const path = await ruta(root, media);
    assert.equal(await writeShotCache(path, DETECCION), true);

    const leido = await readShotCache(path);
    assert.ok(leido, "lo que se acaba de escribir tiene que volver");
    assert.equal(leido.fps, 25);
    assert.equal(leido.threshold, 10);
    assert.equal(leido.durationMs, 6_000);
    assert.deepEqual(leido.shots.map((shot) => shot.atMs), [2_000, 4_000]);
    assert.equal(leido.shots[0]?.frame, 50);
    assert.equal(leido.shots[0]?.score, 85.5);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("la caché vive suelta en studio-cache, no en una subcarpeta suya", async () => {
  /**
   * La distinción no es cosmética. `scanCleanableCategory` lista **sólo el primer nivel** de la
   * categoría, y `measureEntry` le pone a una carpeta la fecha de su hijo más nuevo. Dentro de
   * `shots/`, analizar algo hoy habría mantenido vivas todas las cachés del año pasado, y el día que
   * caducaran se habrían ido todas juntas. Sueltas, cada una caduca sola —igual que las formas de
   * onda de al lado— y Disco enseña una entrada por medio en vez de una por la carpeta entera.
   */
  const { root, media } = await entorno();
  try {
    const path = await ruta(root, media);
    assert.equal(dirname(path), shotCacheDirectory(root));
    assert.equal(dirname(path), join(root, "studio-cache"));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

/** ¿Sigue ahí? Se pregunta por `stat` porque `readdir` no distingue un borrado de un fallo. */
async function acceso(path: string): Promise<boolean> {
  return stat(path).then(() => true).catch(() => false);
}

test("un archivo enorme se rechaza sin cargarlo en memoria", async () => {
  /**
   * El techo estaba escrito, pero se comprobaba **después** de `readFile`: el archivo entero ya
   * estaba en memoria justo en el caso que el tope existe para no pagar. Se comprueba que el rechazo
   * ocurre, y la forma —`stat` primero— es lo que lo hace barato.
   */
  const { root, media } = await entorno();
  try {
    const path = await ruta(root, media);
    await mkdir(dirname(path), { recursive: true });
    // Diecisiete megas de JSON válido: pasa el parseo si llega a él, y no debe llegar.
    const relleno = JSON.stringify({
      schemaVersion: 1,
      threshold: 10,
      fps: 25,
      durationMs: 1_000,
      shots: [],
      basura: "x".repeat(17 * 1024 * 1024)
    });
    await writeFile(path, relleno, "utf8");
    assert.equal(await readShotCache(path), null, "por encima del techo no se lee");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("los temporales de una escritura interrumpida se barren, y los recientes no", async () => {
  /**
   * El `catch` de `writeShotCache` cubre el error, no el corte de luz: si el proceso muere entre
   * escribir y renombrar, el `.tmp` queda y nadie vuelve a mirarlo. Se barre al arrancar.
   *
   * Los recientes se respetan porque pueden ser de una escritura viva en otra ventana de la misma
   * instalación, y borrárselos convertiría un guardado bueno en uno perdido.
   */
  const { root } = await entorno();
  try {
    const directorio = shotCacheDirectory(root);
    await mkdir(directorio, { recursive: true });
    const viejo = join(directorio, "shots-aaaa.json.1234.abcdef.tmp");
    const nuevo = join(directorio, "shots-bbbb.json.5678.fedcba.tmp");
    const ajeno = join(directorio, "otra-cosa.tmp");
    const definitivo = join(directorio, "shots-cccc.json");
    for (const archivo of [viejo, nuevo, ajeno, definitivo]) await writeFile(archivo, "{}", "utf8");
    const haceDosDias = new Date(Date.now() - 2 * 24 * 60 * 60 * 1_000);
    await utimes(viejo, haceDosDias, haceDosDias);

    assert.equal(await sweepShotCacheTemporaries(root), 1, "sólo el temporal viejo");
    assert.equal(await acceso(viejo), false, "el viejo se fue");
    assert.equal(await acceso(nuevo), true, "el reciente puede ser de una escritura viva");
    assert.equal(await acceso(ajeno), true, "no se toca lo que no es de esta caché");
    assert.equal(await acceso(definitivo), true, "y mucho menos una caché de verdad");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("barrer una carpeta que no existe no es un error", async () => {
  // Corre al arrancar, antes de que nadie haya analizado nada. Lanzar aquí impediría abrir.
  const { root } = await entorno();
  try {
    assert.equal(await sweepShotCacheTemporaries(root), 0);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("el nombre del archivo es una huella, nunca el nombre del medio (invariante 8)", async () => {
  const { root, media } = await entorno();
  try {
    const path = await ruta(root, media);
    const nombre = basename(path);
    assert.match(nombre, /^shots-[0-9a-f]{64}\.json$/, "el prefijo y un sha256 en hexadecimal, nada más");
    assert.ok(!nombre.includes("entrevista"), "el nombre del medio no puede aparecer");

    // Y tampoco por dentro: lo que no se escribe no se puede filtrar luego a un registro.
    await writeShotCache(path, DETECCION);
    const crudo = await readFile(path, "utf8");
    assert.ok(!crudo.includes("entrevista"), "la ruta del medio no se guarda dentro del archivo");
    assert.ok(!crudo.includes(root), "ni la carpeta, que en producción lleva el nombre del usuario");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("cambiar el umbral da otra huella: las dos detecciones conviven", async () => {
  const { root, media } = await entorno();
  try {
    const conDiez = await ruta(root, media, 10);
    const conVeinte = await ruta(root, media, 20);
    assert.notEqual(conDiez, conVeinte, "otro umbral es otra respuesta legítima, no la misma");

    await writeShotCache(conDiez, DETECCION);
    assert.ok(await readShotCache(conDiez));
    assert.equal(await readShotCache(conVeinte), null, "y no se contesta con la del otro umbral");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("cambiar la fecha de modificación del medio da otra huella", async () => {
  const { root, media } = await entorno();
  try {
    const antes = await ruta(root, media);
    await writeShotCache(antes, DETECCION);

    // Lo que pasa de verdad: se vuelve a rendir el montaje encima del mismo nombre de archivo.
    const original = await stat(media);
    const nueva = new Date(original.mtimeMs + 90_000);
    await utimes(media, nueva, nueva);
    assert.notEqual(Math.round((await stat(media)).mtimeMs), Math.round(original.mtimeMs));

    const despues = await ruta(root, media);
    assert.notEqual(despues, antes, "otro archivo, otra caché");
    assert.equal(await readShotCache(despues), null, "y nada que contestar todavía");
    assert.ok(await readShotCache(antes), "la vieja sigue ahí hasta que la retención la caduque");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("cambiar el tamaño o la ruta del medio también cambia la huella", async () => {
  const identidad = { mediaPath: "D:/cine/toma.mp4", sizeBytes: 1_000, modifiedMs: 5_000, threshold: 10 };
  const base = shotCacheFingerprint(identidad);

  assert.equal(shotCacheFingerprint({ ...identidad }), base, "la misma identidad, la misma huella");
  assert.notEqual(shotCacheFingerprint({ ...identidad, sizeBytes: 1_001 }), base);
  assert.notEqual(shotCacheFingerprint({ ...identidad, mediaPath: "D:/cine/otra.mp4" }), base);
  // En Windows la caja de la ruta no distingue archivos, y dos huellas serían analizar dos veces.
  assert.equal(shotCacheFingerprint({ ...identidad, mediaPath: "D:/CINE/Toma.MP4" }), base);
});

test("un archivo roto devuelve null y no lanza", async () => {
  const { root, media } = await entorno();
  try {
    const path = await ruta(root, media);
    assert.equal(await readShotCache(path), null, "todavía no hay nada escrito");

    await writeShotCache(path, DETECCION);
    const bueno = await readFile(path, "utf8");

    for (const contenido of [
      "",
      "no soy json",
      bueno.slice(0, Math.floor(bueno.length / 2)),
      "[1,2,3]",
      "null",
      JSON.stringify({ schemaVersion: 1, threshold: 10, durationMs: 6_000 }),
      JSON.stringify({ schemaVersion: 1, threshold: 10, durationMs: 6_000, shots: "dos" }),
      JSON.stringify({ threshold: 10, durationMs: 6_000, shots: [] })
    ]) {
      await writeFile(path, contenido, "utf8");
      assert.equal(await readShotCache(path), null, `debería rechazar: ${contenido.slice(0, 40)}`);
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("un esquema del futuro se rechaza entero en vez de leerse a medias", async () => {
  const { root, media } = await entorno();
  try {
    const path = await ruta(root, media);
    await mkdir(shotCacheDirectory(root), { recursive: true });
    await writeFile(path, JSON.stringify({
      schemaVersion: SHOT_CACHE_SCHEMA_VERSION + 1,
      threshold: 10,
      fps: 25,
      durationMs: 6_000,
      shots: [{ atMs: 2_000, frame: 50, score: 85.5 }],
      loQueVengaDespues: { cortesPorCapitulo: true }
    }), "utf8");

    assert.equal(await readShotCache(path), null, "media lista de cortes imanta a sitios que no son");

    // Y la de esta versión, que es la misma menos el número, sí se lee: la que se rechaza es la
    // versión, no el contenido.
    await writeFile(path, JSON.stringify({
      schemaVersion: SHOT_CACHE_SCHEMA_VERSION,
      threshold: 10,
      fps: 25,
      durationMs: 6_000,
      shots: [{ atMs: 2_000, frame: 50, score: 85.5 }]
    }), "utf8");
    assert.equal((await readShotCache(path))?.shots.length, 1);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("un video sin cortes es un resultado válido, no un archivo roto", async () => {
  const { root, media } = await entorno();
  try {
    const path = await ruta(root, media);
    await writeShotCache(path, { shots: [], fps: null, threshold: 10, durationMs: 6_000 });

    const leido = await readShotCache(path);
    assert.ok(leido, "si no se cachea, un plano secuencia se vuelve a analizar entero cada vez");
    assert.deepEqual(leido.shots, []);
    assert.equal(leido.fps, null, "sin cadencia declarada no se inventa una");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("los cortes rotos se descartan uno a uno sin tumbar el archivo entero", async () => {
  const { root, media } = await entorno();
  try {
    const path = await ruta(root, media);
    await mkdir(shotCacheDirectory(root), { recursive: true });
    await writeFile(path, JSON.stringify({
      schemaVersion: SHOT_CACHE_SCHEMA_VERSION,
      threshold: 10,
      fps: 25,
      durationMs: 6_000,
      shots: [
        { atMs: 2_000, frame: 50, score: 85.5 },
        { atMs: -1, frame: 0, score: 90 },
        { atMs: "tres mil", frame: 75, score: 90 },
        null,
        // Sin cadencia conocida no hay fotograma, y eso no invalida el corte.
        { atMs: 4_000, frame: null }
      ]
    }), "utf8");

    const leido = await readShotCache(path);
    assert.ok(leido);
    assert.deepEqual(leido.shots.map((shot) => shot.atMs), [2_000, 4_000]);
    assert.equal(leido.shots[1]?.frame, null);
    assert.equal(leido.shots[1]?.score, 0, "sin puntuación no se pierde el corte, se pierde el porqué");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("la escritura es atómica: ni temporales sueltos ni JSON a medias", async () => {
  const { root, media } = await entorno();
  try {
    const path = await ruta(root, media);
    const largo = (cortes: number): ShotDetection => ({
      shots: Array.from({ length: cortes }, (_valor, indice) => ({
        atMs: indice * 40,
        frame: indice,
        score: 80 + (indice % 20)
      })),
      fps: 25,
      threshold: 10,
      durationMs: cortes * 40
    });

    // Dos escrituras a la vez sobre el mismo archivo, que es lo que pasa cuando alguien pide la
    // detección dos veces seguidas. Con un temporal compartido una escribiría dentro de la otra.
    const [uno, dos] = await Promise.all([
      writeShotCache(path, largo(5_000)),
      writeShotCache(path, largo(9_000))
    ]);
    assert.ok(uno || dos, "al menos una tiene que haber quedado guardada");

    const quedan = await readdir(shotCacheDirectory(root));
    assert.deepEqual(quedan, [basename(path)], "nada de .tmp abandonados ocupando disco");

    const leido = await readShotCache(path);
    assert.ok(leido, "lo que quedó en disco tiene que ser JSON completo, nunca truncado");
    assert.ok(
      leido.shots.length === 5_000 || leido.shots.length === 9_000,
      `quedó una detección a medias: ${leido.shots.length} cortes`
    );
    assert.equal(leido.durationMs, leido.shots.length * 40, "y coherente consigo misma");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("sin medio no hay ruta de caché, y guardar donde no se puede no lanza", async () => {
  const { root, media } = await entorno();
  try {
    assert.equal(await shotCachePath(root, join(root, "no-existe.mp4"), 10), null);
    assert.equal(await shotCachePath(root, root, 10), null, "una carpeta no es un medio");

    // El disco lleno, el permiso denegado: la detección ya está hecha y no se pierde por esto.
    const imposible = join(media, "dentro-de-un-archivo", "caché.json");
    assert.equal(await writeShotCache(imposible, DETECCION), false);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
