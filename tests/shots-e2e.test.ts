import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { constants } from "node:fs";
import { access, mkdtemp, rm, stat, unlink, utimes } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import test, { type TestContext } from "node:test";
import {
  inspectMedia,
  inspectMediaStreams,
  runCommand,
  sidecarBinaryPath
} from "../packages/media-core/src/index.js";
import {
  SHOT_DETECTION_THRESHOLD,
  buildShotDetectionArgs,
  detectShotChanges
} from "../packages/media-core/src/shots.js";
import type { ShotDetection } from "../packages/media-core/src/shots.js";
import { readShotCache, shotCachePath, writeShotCache } from "../apps/desktop/src/shot-cache.js";
import { resolveFixtureFfmpeg } from "./fixture-ffmpeg.js";

/**
 * Detección de cortes de plano contra **el FFmpeg que se distribuye** (P1-15).
 *
 * ## Por qué esta prueba existe aparte de `shots-core.test.ts`
 *
 * Aquélla prueba las funciones puras contra una salida dorada copiada a mano. Ésta ejecuta el
 * binario de verdad, y es la única que se entera de que el sidecar no sabe hacer algo. La lección
 * es del 23 de agosto de 2026 (D-079): la aplicación **instalada** no podía transcribir en absoluto
 * y ninguna prueba se enteró, porque toda la suite corría desde el repositorio, donde siempre había
 * otro binario y otro directorio de trabajo a mano.
 *
 * Aquí el peligro concreto es el mismo con otra cara. El sidecar de `sidecars/ffmpeg/win32-x64/` se
 * compila sólo con los codificadores que el producto invoca —de video lleva uno: `png`, D-002— así
 * que el remate natural de cualquier análisis, `-f null -`, **falla** con él y funciona de sobra con
 * el `ffmpeg-static` de desarrollo. Alguien que «limpie» la receta con `ffmpeg-static` en el PATH
 * vería todo verde y rompería la función en la máquina del usuario. Por eso:
 *
 * - Todo lo que analiza corre con `ffmpegPath` apuntando al sidecar, explícito y no por resolución.
 * - Hay una prueba que ejecuta `-f null -` contra el sidecar y **exige que falle**.
 *
 * ## Por qué los medios se fabrican con otro FFmpeg
 *
 * Justamente porque el sidecar no trae `lavfi`, `mpeg4` ni `aac`: no puede sintetizar un video. Eso
 * es infraestructura del banco de pruebas y usa `resolveFixtureFfmpeg`; lo que se **mide** corre
 * contra el binario que viaja con el instalador, que es lo que interesa verificar.
 */

const FFMPEG_SIDECAR = sidecarBinaryPath("ffmpeg");
const FFPROBE_SIDECAR = sidecarBinaryPath("ffprobe");

/** Un fotograma a 25 fps. La tolerancia con la que se compara un corte contra donde se sabe que está. */
const UN_FOTOGRAMA_MS = 40;

async function existe(path: string): Promise<boolean> {
  try {
    await access(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/**
 * Sin sidecar esta prueba no prueba nada, así que se salta en vez de correr.
 *
 * `resolveMediaBinary` cae hacia `node_modules/ffmpeg-static` cuando el sidecar no está, y ése es un
 * binario GPL completo que no se puede distribuir (D-025) y que sabe hacer cosas que el del producto
 * no. Dejar que la prueba siga por ese camino sería medir un programa que nadie va a instalar.
 *
 * Antes esto se plantaba con `assert.ok`, y como `sidecars/ffmpeg/*` está en `.gitignore`, un clon
 * recién hecho abría con las cinco pruebas de este archivo en rojo sin que hubiera ningún defecto
 * que enseñar. Un rojo que no señala nada enseña a ignorar los rojos. Saltarse **no** afloja nada:
 * en el equipo donde el binario está —que es donde esto importa— no cambia una sola afirmación, y
 * el mensaje dice qué falta y cómo conseguirlo.
 *
 * El precio hay que decirlo en voz alta: donde se salta, nadie está cazando la clase de fallo de
 * D-093 —una receta que funciona con un FFmpeg completo y muere con el nuestro—. Eso sigue
 * dependiendo de correr la suite en un equipo con los sidecars compilados.
 */
async function saltarSinSidecar(context: TestContext): Promise<boolean> {
  for (const binario of [FFMPEG_SIDECAR, FFPROBE_SIDECAR]) {
    if (await existe(binario)) continue;
    context.skip(
      `Falta ${basename(binario)}, el binario que se distribuye: compílalo con "pnpm ffmpeg:build". Sin él esto correría contra otro FFmpeg que el de la aplicación instalada, que es justo lo que esta prueba existe para medir.`
    );
    return true;
  }
  return false;
}

/**
 * Tres planos de dos segundos: negro, blanco y rojo. Cortes exactos en 2000 ms y 4000 ms.
 *
 * **Los colores están medidos, no elegidos por bonitos.** Con rojo/verde/azul —lo primero que uno
 * escribe— la transición de rojo a verde puntúa por debajo de 10 y `scdet` **no la marca**: sale un
 * solo corte y la prueba estaría midiendo la mitad de lo que cree. Negro→blanco puntúa 85,547 y
 * blanco→rojo 60,156, que son además las cifras de la salida dorada de `shots-core.test.ts`: los dos
 * bancos miran el mismo material.
 *
 * Lleva pista de audio porque `inspectMedia` —de donde sale la cadencia— rechaza los archivos que no
 * la tienen, y aquí interesa recorrer el camino normal y no el del video mudo.
 */
async function fabricarTresPlanos(directory: string): Promise<string> {
  const video = join(directory, "tres-planos.mp4");
  const ffmpeg = await resolveFixtureFfmpeg();
  const generado = await runCommand(ffmpeg, [
    "-hide_banner", "-loglevel", "error", "-y",
    "-f", "lavfi", "-i", "color=c=black:s=320x180:r=25:d=2",
    "-f", "lavfi", "-i", "color=c=white:s=320x180:r=25:d=2",
    "-f", "lavfi", "-i", "color=c=red:s=320x180:r=25:d=2",
    "-f", "lavfi", "-i", "sine=frequency=440:duration=6",
    "-filter_complex", "[0:v][1:v][2:v]concat=n=3:v=1:a=0[v]",
    "-map", "[v]", "-map", "3:a:0",
    "-c:v", "mpeg4", "-c:a", "aac", "-pix_fmt", "yuv420p",
    video
  ]);
  assert.equal(generado.exitCode, 0, generado.stderr);
  return video;
}

test("los cortes salen donde se sabe que están, y con el FFmpeg que se distribuye", { timeout: 120_000 }, async (context) => {
  if (await saltarSinSidecar(context)) return;
  const directory = await mkdtemp(join(tmpdir(), "sincro-planos-e2e-"));
  try {
    const video = await fabricarTresPlanos(directory);
    // La cadencia se lee del archivo, no se da por sabida: es la que le va a llegar al producto desde
    // `inspectMedia`, y de ella depende que el fotograma que se enseña sea el del NLE y no otro.
    const inspection = await inspectMedia(video, FFPROBE_SIDECAR);
    assert.equal(inspection.frameRate?.fps, 25);
    const manifest = await inspectMediaStreams(video, FFPROBE_SIDECAR);
    assert.equal(manifest.durationMs, 6_000);

    const avisos: number[] = [];
    const detection = await detectShotChanges({
      inputPath: video,
      fps: inspection.frameRate?.fps ?? null,
      durationMs: manifest.durationMs,
      ffmpegPath: FFMPEG_SIDECAR,
      ffprobePath: FFPROBE_SIDECAR,
      onProgress: (fraction) => avisos.push(fraction)
    });

    assert.equal(detection.shots.length, 2, `se esperaban dos cortes y salieron ${detection.shots.length}`);
    const [primero, segundo] = detection.shots;
    assert.ok(primero && segundo);
    // Tolerancia de un fotograma: el corte está *en* el primer fotograma del plano nuevo, y a 25 fps
    // eso son 2000 y 4000 clavados; el margen existe para que un contenedor con otra base de tiempos
    // no rompa la prueba por un milisegundo de redondeo.
    assert.ok(Math.abs(primero.atMs - 2_000) <= UN_FOTOGRAMA_MS, `el primer corte cayó en ${primero.atMs} ms`);
    assert.ok(Math.abs(segundo.atMs - 4_000) <= UN_FOTOGRAMA_MS, `el segundo corte cayó en ${segundo.atMs} ms`);
    // El fotograma no se deriva de `frame:N` de la cabecera —ése numera cortes, no fotogramas— sino
    // del tiempo. A 25 fps el segundo de vídeo número dos es el fotograma 50, y el cuatro el 100.
    assert.equal(primero.frame, 50);
    assert.equal(segundo.frame, 100);
    // La puntuación se conserva para poder explicar por qué se marcó, y tiene que superar el umbral
    // con el que se pidió: si no, es que se coló un corte que `scdet` no marcó.
    assert.ok(primero.score > SHOT_DETECTION_THRESHOLD, `puntuación ${primero.score}`);
    assert.ok(segundo.score > SHOT_DETECTION_THRESHOLD, `puntuación ${segundo.score}`);

    assert.equal(detection.fps, 25);
    assert.equal(detection.threshold, SHOT_DETECTION_THRESHOLD);
    assert.equal(detection.durationMs, 6_000);
    // El último aviso siempre es 1: la interfaz apaga la barra con él, y sin ese cierre se quedaría
    // girando para siempre en el material que no llega a producir ningún aviso intermedio.
    assert.equal(avisos.at(-1), 1);
    assert.ok(avisos.every((fraction) => fraction >= 0 && fraction <= 1), JSON.stringify(avisos));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("la receta natural `-f null -` no funciona con el binario que se distribuye", { timeout: 120_000 }, async (context) => {
  if (await saltarSinSidecar(context)) return;
  const directory = await mkdtemp(join(tmpdir(), "sincro-planos-null-"));
  try {
    const video = await fabricarTresPlanos(directory);
    const receta = buildShotDetectionArgs({ inputPath: video });
    // Se afirma el remate actual antes de sustituirlo, para que esta prueba no siga «funcionando»
    // sobre una receta que ya no es la que corre en producción.
    assert.deepEqual(receta.slice(-5), ["-c:v", "png", "-f", "image2pipe", "-"]);

    const natural = await runCommand(FFMPEG_SIDECAR, [...receta.slice(0, -5), "-f", "null", "-"]);
    assert.notEqual(natural.exitCode, 0, "si `-f null -` empieza a funcionar, el sidecar dejó de estar aderezado y hay que revisar D-002");
    // El motivo importa: no es que el filtro esté mal, es que el formato `null` pide el codificador
    // `wrapped_avframe`, que este binario no lleva compilado.
    assert.match(natural.stderr, /Default encoder for format null|wrapped_avframe/u);

    // Y la receta de verdad, con el mismo binario y el mismo archivo, sí termina bien.
    const buena = await runCommand(FFMPEG_SIDECAR, receta);
    assert.equal(buena.exitCode, 0, buena.stderr);
    assert.equal(buena.stdout.match(/^frame:/gmu)?.length, 2, buena.stdout);
    // `metadata=select` es lo que hace esto barato: si alguien lo quita, aquí aparecerían 452 líneas
    // de cabecera en vez de 2, y en una película serían decenas de megabytes de texto.
    assert.ok(buena.stdout.length < 1_000, `la salida creció a ${buena.stdout.length} caracteres`);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("un medio sin pista de video se ataja antes, y si igual se analiza falla diciendo por qué", { timeout: 120_000 }, async (context) => {
  if (await saltarSinSidecar(context)) return;
  const directory = await mkdtemp(join(tmpdir(), "sincro-planos-audio-"));
  try {
    const audio = join(directory, "dialogo.wav");
    const ffmpeg = await resolveFixtureFfmpeg();
    const generado = await runCommand(ffmpeg, [
      "-hide_banner", "-loglevel", "error", "-y",
      "-f", "lavfi", "-i", "sine=frequency=440:duration=2",
      "-c:a", "pcm_s16le", audio
    ]);
    assert.equal(generado.exitCode, 0, generado.stderr);

    // 1. La guarda que corre en producción: `main.ts` mira los codecs de video antes de decodificar
    //    nada y contesta `shots_no_video` sin arrancar FFmpeg. Esto es lo que ve el usuario.
    const manifest = await inspectMediaStreams(audio, FFPROBE_SIDECAR);
    assert.deepEqual(manifest.videoCodecs, []);
    assert.equal(manifest.audioCodecs.length, 1);

    // 2. Y si alguien quita esa guarda, el análisis tiene que fallar con su motivo puesto y no
    //    colgarse ni devolver una lista vacía que se leería como «este video no tiene cortes».
    await assert.rejects(
      detectShotChanges({
        inputPath: audio,
        fps: null,
        durationMs: manifest.durationMs,
        ffmpegPath: FFMPEG_SIDECAR,
        ffprobePath: FFPROBE_SIDECAR
      }),
      (error: unknown) => {
        assert.ok(error instanceof Error);
        assert.match(error.message, /no pudo analizar los cambios de plano/u);
        // El detalle de FFmpeg viaja dentro: sin él, el registro diría que algo falló y nadie sabría
        // que el archivo simplemente no tiene video.
        assert.match(error.message, /matches no streams/u);
        return true;
      }
    );

    // Y nada quedó agarrado al archivo: en Windows esto falla con EBUSY mientras un proceso lo lee.
    await unlink(audio);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

/**
 * Los `ffmpeg` que este proceso de pruebas tiene colgando ahora mismo, por PID.
 *
 * Se pregunta por los hijos de **este** proceso y no por todos los FFmpeg de la máquina: el runner
 * de Node lanza cada archivo de prueba en su propio proceso, y los demás archivos de la suite
 * también ejecutan FFmpeg. Contarlos todos convertiría esta comprobación en una fuente de fallos
 * intermitentes que no dicen nada.
 *
 * Es específico de Windows —es la única plataforma en la que el producto se instala hoy— y por eso
 * quien lo usa comprueba primero que el instrumento ve un proceso que sabemos vivo. Una comprobación
 * que nunca puede fallar no comprueba nada.
 *
 * El día que la suite corra en macOS (MAC-1), esto pide una rama con `pgrep -P`, no que se borre la
 * comprobación: un FFmpeg huérfano decodificando una película se lleva la máquina por delante y no
 * hay nadie que lo note.
 */
async function ffmpegVivos(): Promise<string[]> {
  const consulta = await runCommand("powershell.exe", [
    "-NoProfile", "-NonInteractive", "-Command",
    `@(Get-CimInstance Win32_Process -Filter "ParentProcessId=${process.pid}" | Where-Object { $_.Name -like 'ffmpeg*' } | Select-Object -ExpandProperty ProcessId) -join ","`
  ]);
  assert.equal(consulta.exitCode, 0, consulta.stderr);
  const texto = consulta.stdout.trim();
  return texto === "" ? [] : texto.split(",");
}

/** Reintenta una comprobación hasta que se cumpla, o se planta con su propio mensaje. */
async function esperarA(condicion: () => Promise<boolean>, mensaje: string, limiteMs = 5_000): Promise<void> {
  const limite = Date.now() + limiteMs;
  for (;;) {
    if (await condicion()) return;
    if (Date.now() > limite) assert.fail(mensaje);
    await new Promise((resolveEspera) => { setTimeout(resolveEspera, 50); });
  }
}

test("cancelar corta el análisis de verdad y no deja ningún FFmpeg vivo", { timeout: 180_000 }, async (context) => {
  if (await saltarSinSidecar(context)) return;
  const directory = await mkdtemp(join(tmpdir(), "sincro-planos-cancelar-"));
  try {
    const ffmpeg = await resolveFixtureFfmpeg();
    const corto = await fabricarTresPlanos(directory);

    /**
     * Un medio que tarda de verdad, porque cancelar algo que dura 40 ms no demuestra nada.
     *
     * Se fabrica en dos pasos a propósito: un segundo de negro y otro de blanco a 1080p, y luego
     * doscientas copias **sin recodificar** (`-c copy`). Encodear cuatrocientos segundos costaría
     * más que la prueba entera; copiarlos cuesta un par de décimas.
     */
    const base = join(directory, "base.mp4");
    const generadoBase = await runCommand(ffmpeg, [
      "-hide_banner", "-loglevel", "error", "-y",
      "-f", "lavfi", "-i", "color=c=black:s=1920x1080:r=25:d=1",
      "-f", "lavfi", "-i", "color=c=white:s=1920x1080:r=25:d=1",
      "-filter_complex", "[0:v][1:v]concat=n=2:v=1:a=0[v]",
      "-map", "[v]", "-c:v", "mpeg4", "-pix_fmt", "yuv420p", base
    ]);
    assert.equal(generadoBase.exitCode, 0, generadoBase.stderr);
    const largo = join(directory, "largo.mp4");
    const copiado = await runCommand(ffmpeg, [
      "-hide_banner", "-loglevel", "error", "-y",
      "-stream_loop", "199", "-i", base, "-c", "copy", largo
    ]);
    assert.equal(copiado.exitCode, 0, copiado.stderr);
    const manifest = await inspectMediaStreams(largo, FFPROBE_SIDECAR);
    assert.ok(manifest.durationMs > 300_000, `el medio largo quedó en ${manifest.durationMs} ms`);

    // Primero, el instrumento. Se lanza un FFmpeg propio con `-re`, que lee a tiempo real y por eso
    // sigue vivo los seis segundos que dura el clip corto: si el contador no lo ve, no sabe mirar y
    // todo lo que venga después sería una comprobación vacía.
    const testigo = spawn(FFMPEG_SIDECAR, ["-re", ...buildShotDetectionArgs({ inputPath: corto })], {
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"]
    });
    testigo.stdout.resume();
    testigo.stderr.resume();
    const muerteDelTestigo = new Promise<void>((resolveMuerte) => { testigo.once("close", () => resolveMuerte()); });
    try {
      assert.ok(
        (await ffmpegVivos()).includes(String(testigo.pid)),
        "el contador de procesos no ve un FFmpeg que está corriendo: no sirve para comprobar nada"
      );
    } finally {
      testigo.kill();
      await muerteDelTestigo;
    }
    assert.ok(!(await ffmpegVivos()).includes(String(testigo.pid)), "el testigo siguió vivo después de matarlo");

    // Cuánto tarda el análisis entero. Se mide aquí, en esta máquina, en vez de escribir un número:
    // un umbral fijo se vuelve mentira en cuanto la prueba corre en un equipo más rápido o más lento.
    const inicioCompleto = Date.now();
    const completo = await detectShotChanges({
      inputPath: largo,
      fps: 25,
      durationMs: manifest.durationMs,
      ffmpegPath: FFMPEG_SIDECAR,
      ffprobePath: FFPROBE_SIDECAR
    });
    const duracionCompleta = Date.now() - inicioCompleto;
    assert.ok(completo.shots.length > 50, `sólo salieron ${completo.shots.length} cortes del medio largo`);
    // Si el análisis entero se vuelve instantáneo, cancelarlo deja de distinguirse de esperarlo, y
    // esta prueba pasaría a decir que sí sin haber comprobado nada. Antes de que eso ocurra, que se
    // ponga roja con la instrucción puesta.
    assert.ok(
      duracionCompleta > 500,
      `esta máquina analiza ${Math.round(manifest.durationMs / 1_000)} s de video en ${duracionCompleta} ms: sube el "-stream_loop" de arriba o cancelar deja de ser medible`
    );

    // Y ahora el mismo análisis, cortado antes de que termine. El momento del corte se deriva de lo
    // que se acaba de medir, no de un número escrito a mano.
    const espera = Math.min(300, Math.max(30, Math.round(duracionCompleta / 6)));
    const controller = new AbortController();
    const motivo = new Error("Se canceló la detección de cortes de plano.");
    const inicioCancelado = Date.now();
    const analisis = detectShotChanges({
      inputPath: largo,
      fps: 25,
      durationMs: manifest.durationMs,
      ffmpegPath: FFMPEG_SIDECAR,
      ffprobePath: FFPROBE_SIDECAR,
      signal: controller.signal
    });
    // Que la promesa no quede sin manejar mientras se espera: el rechazo llega antes del `await`.
    analisis.catch(() => undefined);
    await new Promise((resolveEspera) => { setTimeout(resolveEspera, espera); });
    // Prueba de que en este instante hay un FFmpeg leyendo el archivo: Windows no deja borrar lo que
    // otro proceso tiene abierto. Si esto no fallara, estaríamos cancelando algo que ya terminó.
    const bloqueado = await unlink(largo).then(
      () => null,
      (error: NodeJS.ErrnoException) => error.code ?? null
    );
    assert.equal(
      bloqueado,
      "EBUSY",
      "se pudo borrar el medio que se está analizando: o el análisis ya había terminado —y entonces no se está cancelando nada— o esto corre fuera de Windows, donde este instrumento no vale"
    );
    controller.abort(motivo);

    // El motivo llega tal cual, no el `AbortError` genérico de Node: es lo que el registro va a
    // guardar, y «lo paró el usuario» y «se rompió algo» no se atienden igual.
    await assert.rejects(analisis, (error: unknown) => error === motivo);
    const duracionCancelada = Date.now() - inicioCancelado;
    assert.ok(
      duracionCancelada < duracionCompleta / 2,
      `cancelar tardó ${duracionCancelada} ms y el análisis entero ${duracionCompleta} ms: no se cortó, se esperó a que terminara`
    );

    // Nada quedó agarrado al medio y ningún FFmpeg sobrevivió. El proceso muere unos milisegundos
    // después del rechazo, así que se reintenta un rato antes de darlo por vivo.
    await esperarA(async () => {
      try {
        await unlink(largo);
        return true;
      } catch {
        return false;
      }
    }, "el medio siguió abierto después de cancelar");
    assert.deepEqual(await ffmpegVivos(), [], "quedó un FFmpeg vivo después de cancelar");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

/**
 * El camino de `detectStudioShots` en `main.ts`, en el mismo orden: mirar la caché, analizar sólo si
 * no hay, y guardar lo analizado.
 *
 * Se copia aquí porque `main.ts` importa Electron y no se puede cargar desde la suite. El orden es
 * lo único que se copia, y es justo lo que se está probando: mirar la caché **antes** de decodificar.
 */
async function analizarConCache(
  root: string,
  media: string,
  ffmpegPath: string,
  cuenta: { analisis: number }
): Promise<{ detection: ShotDetection; cached: boolean }> {
  const cachePath = await shotCachePath(root, media, SHOT_DETECTION_THRESHOLD);
  assert.ok(cachePath !== null, "sin ruta de caché no hay nada que medir");
  const cached = await readShotCache(cachePath);
  if (cached) return { detection: cached, cached: true };

  cuenta.analisis += 1;
  const manifest = await inspectMediaStreams(media, FFPROBE_SIDECAR);
  const inspection = await inspectMedia(media, FFPROBE_SIDECAR).catch(() => null);
  const detection = await detectShotChanges({
    inputPath: media,
    threshold: SHOT_DETECTION_THRESHOLD,
    fps: inspection?.frameRate?.fps ?? null,
    durationMs: manifest.durationMs,
    ffmpegPath,
    ffprobePath: FFPROBE_SIDECAR
  });
  await writeShotCache(cachePath, detection);
  return { detection, cached: false };
}

test("la segunda vez sale de la caché sin volver a analizar, y un medio cambiado no la reutiliza", { timeout: 120_000 }, async (context) => {
  if (await saltarSinSidecar(context)) return;
  const directory = await mkdtemp(join(tmpdir(), "sincro-planos-cache-"));
  try {
    const video = await fabricarTresPlanos(directory);
    const root = join(directory, "datos-de-la-aplicacion");
    const cuenta = { analisis: 0 };

    const primera = await analizarConCache(root, video, FFMPEG_SIDECAR, cuenta);
    assert.equal(primera.cached, false);
    assert.equal(cuenta.analisis, 1);
    assert.equal(primera.detection.shots.length, 2);

    const cachePath = await shotCachePath(root, video, SHOT_DETECTION_THRESHOLD);
    assert.ok(cachePath !== null);
    assert.ok((await stat(cachePath)).isFile(), "la primera vez tenía que dejar el archivo escrito");
    // El nombre es la huella y nada más. Un nombre de archivo se enseña en Configuración › Disco y se
    // escribe en los planes de limpieza: con el nombre del medio dentro, la ruta del usuario saldría
    // a la vista por la puerta de atrás (invariante 8).
    assert.match(basename(cachePath), /^shots-[0-9a-f]{64}\.json$/u);
    assert.ok(!basename(cachePath).includes("tres-planos"));

    /**
     * La segunda vez se pide con un FFmpeg que **no existe**.
     *
     * Es la única forma honesta de afirmar «no se volvió a analizar»: si el camino tocara FFmpeg,
     * reventaría aquí. Un contador de llamadas sólo demuestra que nuestra propia función no se llamó.
     */
    const inexistente = join(directory, "ffmpeg-que-no-existe.exe");
    const segunda = await analizarConCache(root, video, inexistente, cuenta);
    assert.equal(segunda.cached, true);
    assert.equal(cuenta.analisis, 1, "se volvió a analizar teniendo la caché delante");
    assert.deepEqual(segunda.detection, primera.detection, "la ida y la vuelta por el disco cambiaron el resultado");

    /**
     * Y el control que le da valor a lo anterior: se toca la fecha del medio —lo que pasa cuando se
     * vuelve a rendir el montaje con otro corte— y la caché deja de valer. Con el mismo FFmpeg
     * inexistente, ahora sí tiene que fallar: si contestara, estaría sirviendo los cortes de un
     * archivo que ya no es el que se está viendo, y el imán llevaría los cues a sitios inventados.
     */
    const antes = await stat(video);
    const despues = new Date(antes.mtimeMs + 5_000);
    await utimes(video, despues, despues);
    const otraRuta = await shotCachePath(root, video, SHOT_DETECTION_THRESHOLD);
    assert.notEqual(otraRuta, cachePath, "cambiar el medio tiene que cambiar la huella");
    await assert.rejects(
      analizarConCache(root, video, inexistente, cuenta),
      /No se encontró ffmpeg/u
    );
    assert.equal(cuenta.analisis, 2, "con la caché caducada había que volver a analizar");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
