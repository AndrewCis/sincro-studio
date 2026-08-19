import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);

interface RenderedEntry { filename: string; size: number; mtimeMs: number }
interface LadderRow {
  peldano: number;
  llamada: string;
  origen: string;
  devuelto: string;
  relectura: string;
  ms: number;
  msLlamada?: number;
  msRelectura?: number;
  veredicto: string;
}

interface LadderStep {
  llamada: string;
  origen: string;
  exigeWave?: boolean;
  /** Un preset de solo audio se juzga por haber cargado, no por el nombre del formato. */
  presetDeAudio?: boolean;
}
interface LadderCall { ok: boolean; value?: unknown; error?: Error | null; ms: number }

interface MarkRange { in: number; out: number }
interface PlacementPlan {
  estado: "colocado" | "reintentar" | "rendirse";
  /**
   * Dos vías: desplazar el propio SRT (hacia delante) o llevar el cabezal al sitio (hacia atrás,
   * sólo en la página Edit — el experimento de D-049). Las marcas In/Out no son vía en ningún caso:
   * son trabajo del usuario (D-044).
   */
  via?: "srt" | "cabezal";
  delta: number | null;
  cabezal?: string;
  offsetMs?: number;
  motivo?: string;
}

const {
  audioPresetCandidates,
  chooseRenderedAudio,
  chooseSubtitleTrack,
  classifyTrackName,
  climbRenderLadder,
  collectionEntries,
  describeFrameGap,
  describeMarks,
  describeValue,
  dictionaryCandidates,
  exactFrameRate,
  formatLadderReport,
  framesToMs,
  interpretTargetFrame,
  losslessContainerCandidates,
  framesToTimecode,
  isDropFrameTimecode,
  markRange,
  markState,
  marksEqual,
  msToFrames,
  planPlacementCorrection,
  presetNames,
  recommendTrackSelection,
  renderOutputVerdict,
  selectDictionaryValue,
  sanitizeTimelineName,
  subtitledTimelineName,
  timelineBaseName,
  timecodeToFrames,
  timecodeOffsetMs
} = require("../plugins/shared/nle-core.cjs") as {
  audioPresetCandidates(value: unknown): string[];
  chooseRenderedAudio(entries: RenderedEntry[], baseName: string): {
    chosen: RenderedEntry | null;
    extras: RenderedEntry[];
    lossy: RenderedEntry[];
    empty: RenderedEntry[];
    all: RenderedEntry[];
  };
  classifyTrackName(name: string): "dialogue" | "music" | "effects" | "unknown";
  climbRenderLadder(steps: LadderStep[], options: {
    runStep(step: LadderStep, index: number, total: number): Promise<LadderCall>;
    readCurrent(): Promise<LadderCall>;
    onRow?(row: LadderRow, index: number, total: number): void;
    budgetMs?: number;
    elapsed?(): number;
  }): Promise<{ accepted: { step: LadderStep; format: string; codec: string; verdict: { kind: string } } | null; rows: LadderRow[] }>;
  /** `unknown` a propósito: el punto de la función es aceptar lo que Resolve mande, sea lo que sea. */
  collectionEntries(value: unknown): Array<[string, string]>;
  describeValue(value: unknown): string;
  dictionaryCandidates(dictionary: unknown, pattern: RegExp, includeAll?: boolean): string[];
  formatLadderReport(rows: LadderRow[], separator?: string): string;
  losslessContainerCandidates(formats: unknown): string[];
  markRange(marks: unknown): { in: number; out: number } | null;
  presetNames(value: unknown): string[];
  recommendTrackSelection(tracks: Array<{ index: number; name: string; enabled: boolean; itemCount: number }>): number[];
  renderOutputVerdict(format: unknown): { kind: "wave" | "sin-perdida" | "con-perdida" | "desconocido"; id: string };
  selectDictionaryValue(dictionary: Record<string, string>, pattern: RegExp): string | null;
  sanitizeTimelineName(value: string): string;
  subtitledTimelineName(nombre: unknown): string;
  timelineBaseName(nombre: unknown): string;
  timecodeToFrames(timecode: string, frameRate: number): number;
  timecodeOffsetMs(start: string, current: string, frameRate: number): number;
  chooseSubtitleTrack(pistas: Array<{ index: number; itemCount: number }>): { index: number | null; crear: boolean; motivo: string };
  describeFrameGap(frames: number, frameRate: number): string;
  describeMarks(marks: unknown): string;
  exactFrameRate(rate: unknown): number;
  framesToMs(frames: number, frameRate: number): number;
  interpretTargetFrame(entrada: { startFrame: number; endFrame: number; offsetFrames: number }): {
    objetivo: number;
    interpretacion: string;
    alternativa: number | null;
    ambiguo: boolean;
  };
  framesToTimecode(totalFrames: number, frameRate: number, dropFrame?: boolean): string;
  isDropFrameTimecode(timecode: unknown): boolean;
  markState(marks: unknown): { video: MarkRange | null; audio: MarkRange | null; vacio: boolean };
  marksEqual(izquierda: unknown, derecha: unknown): boolean;
  msToFrames(milliseconds: number, frameRate: number): number;
  planPlacementCorrection(estado: Record<string, unknown>): PlacementPlan;
};

/**
 * Formatos de `GetRenderFormats()` en Resolve Studio 20.2.1, sobre el equipo del usuario.
 *
 * **Es un subconjunto, no la lista entera.** La medición devolvió 22 entradas y de ellas sólo se
 * anotaron textualmente estas siete; el resto no se copia porque inventarlas para que la prueba
 * quede bonita convertiría un dato medido en un adorno. Con estas siete basta para lo que se
 * comprueba: que Wave se encuentra y que hay contenedores sin pérdida a los que caer.
 */
const FORMATOS_MEDIDOS = {
  AVI: "avi",
  MKV: "mkv",
  MP4: "mp4",
  "MXF OP1A": "mxf_op1a",
  QuickTime: "mov",
  "TIFF Sequence": "tif",
  Wave: "wav"
} as const;

test("clasifica diálogo, música y efectos por nombres habituales de NLE", () => {
  assert.equal(classifyTrackName("A1 · Diálogo Boom"), "dialogue");
  assert.equal(classifyTrackName("VO Narración"), "dialogue");
  assert.equal(classifyTrackName("MÚSICA / SCORE"), "music");
  assert.equal(classifyTrackName("SFX y Foley"), "effects");
  assert.equal(classifyTrackName("Audio 4"), "unknown");
});

test("recomienda voz habilitada y evita música, efectos y pistas vacías", () => {
  const selected = recommendTrackSelection([
    { index: 1, name: "Música", enabled: true, itemCount: 10 },
    { index: 2, name: "Diálogo", enabled: true, itemCount: 8 },
    { index: 3, name: "VO", enabled: false, itemCount: 5 },
    { index: 4, name: "SFX", enabled: true, itemCount: 12 },
    { index: 5, name: "Boom vacío", enabled: true, itemCount: 0 }
  ]);
  assert.deepEqual(selected, [2]);
});

test("el nombre del clon no acumula sufijos por muchas tandas que se hagan", () => {
  /**
   * El primer clon del usuario se llamó «ruta-b-1d5da5b4-474a-4d38-892b-ad9b7e66408e subtitulada»,
   * porque `ImportTimelineFromFile` **ignora** el nombre pedido y usa el del ARCHIVO. Al arreglarlo
   * apareció el riesgo que él mismo anticipó: subtitular un clon daría «· subtitulada · subtitulada».
   */
  assert.equal(subtitledTimelineName("Patio tuerca"), "Patio tuerca · subtitulada");
  assert.equal(subtitledTimelineName("Patio tuerca · subtitulada"), "Patio tuerca · subtitulada");
  // Tres tandas seguidas siguen dando el mismo nombre, no una escalera de sufijos.
  assert.equal(
    subtitledTimelineName(subtitledTimelineName(subtitledTimelineName("Timeline 4"))),
    "Timeline 4 · subtitulada"
  );
  // Y un proyecto que ya venía con dos pegados de una versión anterior vuelve a su nombre real.
  assert.equal(timelineBaseName("Timeline 4 · subtitulada · subtitulada"), "Timeline 4");
  // Sin nombre no se inventa nada raro: queda uno usable.
  assert.equal(subtitledTimelineName(""), "Timeline · subtitulada");
  assert.equal(subtitledTimelineName(null), "Timeline · subtitulada");
  // Y el nombre viaja a un ARCHIVO, así que tiene que sobrevivir al saneado sin perder el sufijo.
  assert.equal(sanitizeTimelineName(subtitledTimelineName("3. La Revolución: Cacao?")), "3. La Revolución- Cacao- · subtitulada");
});

test("conserva nombres editoriales y elimina caracteres inseguros", () => {
  assert.equal(sanitizeTimelineName("3. La Revolución: Cacao?"), "3. La Revolución- Cacao-");
});

test("usa el identificador interno de formato y códec que exige Resolve", () => {
  assert.equal(selectDictionaryValue({ Wave: "wav", QuickTime: "mov" }, /wav|wave/iu), "wav");
  assert.equal(selectDictionaryValue({ "Linear PCM": "LinearPCM" }, /pcm|linear/iu), "LinearPCM");
});

test("calcula la posición del cabezal con timecode normal y drop-frame", () => {
  assert.equal(timecodeToFrames("01:00:10:12", 24) - timecodeToFrames("01:00:00:00", 24), 252);
  assert.equal(timecodeOffsetMs("01:00:00:00", "01:00:10:12", 24), 10_500);
  assert.equal(timecodeToFrames("01:00:00;00", 29.97), 107_892);
  assert.equal(timecodeOffsetMs("01:00:00;00", "01:01:00;02", 29.97), 60_060);
});

test("las colecciones de Resolve se recorren venga como venga la forma", () => {
  // Éste es el fallo real del 15 de agosto de 2026, y el motivo de que la lectura sea tolerante:
  // «No se pudo configurar la salida WAV» **sin un solo intento listado**. `Object.entries` sobre
  // cualquier cosa que no sea un objeto plano devuelve la lista vacía SIN LANZAR, así que una
  // colección con otra forma era indistinguible de «Resolve no tiene WAV». Resolve 20.1 pasó a APIs
  // asíncronas y su registro de cambios menciona haber tocado el manejo de colecciones, así que en
  // vez de apostar por una forma se aceptan las plausibles.
  const esperado = [["Wave", "wav"], ["QuickTime", "mov"]];

  assert.deepEqual(collectionEntries({ Wave: "wav", QuickTime: "mov" }), esperado);
  assert.deepEqual(collectionEntries(new Map([["Wave", "wav"], ["QuickTime", "mov"]])), esperado);
  assert.deepEqual(collectionEntries([["Wave", "wav"], ["QuickTime", "mov"]]), esperado);
  // Una lista de cadenas sueltas no trae nombre: el índice hace de clave y el valor es el
  // identificador, que es lo único que necesita `SetCurrentRenderFormatAndCodec`.
  assert.deepEqual(collectionEntries(["wav", "mov"]), [["0", "wav"], ["1", "mov"]]);
  // Un objeto del puente nativo puede heredar sus claves en vez de tenerlas propias.
  assert.deepEqual(collectionEntries(Object.create({ Wave: "wav" })), [["Wave", "wav"]]);

  for (const vacio of [null, undefined, 42, "wav"]) {
    assert.deepEqual(collectionEntries(vacio), [], String(vacio));
  }
});

test("el formato WAV se encuentra en las cuatro formas, no sólo en un objeto plano", () => {
  // La consecuencia de lo anterior sobre el caso que importa: dar con el identificador de WAV.
  for (const formatos of [
    { Wave: "wav", QuickTime: "mov" },
    new Map([["Wave", "wav"], ["QuickTime", "mov"]]),
    [["Wave", "wav"], ["QuickTime", "mov"]],
    ["wav", "mov"]
  ]) {
    assert.ok(dictionaryCandidates(formatos, /wav|wave/iu).includes("wav"), JSON.stringify(String(formatos)));
  }
  // Y no se inventa un formato cuando de verdad no hay ninguno: eso volvería a esconder el fallo.
  assert.deepEqual(dictionaryCandidates({ QuickTime: "mov" }, /wav|wave/iu), []);
});

test("los nombres de preset se leen venga la lista como venga, y nunca se inventan", () => {
  // `GetRenderPresetList()` está documentada como «a list of presets and their information», que no
  // dice si son cadenas o registros. Y el nombre NO se puede deducir: el único ejemplo oficial de
  // Blackmagic carga «FCP - Final Cut Pro X», que no coincide con el identificador interno del
  // binario («fcp_final cut pro x») ni con lo que se ve en la interfaz. Hay que preguntarlo.
  assert.deepEqual(presetNames(["Audio Only", "H.264 Master"]), ["Audio Only", "H.264 Master"]);
  assert.deepEqual(presetNames([{ Name: "Audio Only" }, { name: "Reel" }]), ["Audio Only", "Reel"]);
  assert.deepEqual(presetNames({ "Audio Only": { format: "wav" }, Reel: { format: "mp4" } }), ["Audio Only", "Reel"]);
  assert.deepEqual(presetNames(new Map([["0", "Audio Only"]])), ["Audio Only"]);
  // Un objeto del puente nativo puede heredar sus claves en vez de tenerlas propias.
  assert.deepEqual(presetNames(Object.create({ "Audio Only": {} })), ["Audio Only"]);

  for (const vacio of [null, undefined, 42, "Audio Only"]) {
    assert.deepEqual(presetNames(vacio), [], String(vacio));
  }
});

test("el preset de sólo audio se elige por parecido, del más literal al más dudoso", () => {
  // En Resolve.exe 20.2.1 de este equipo están los dos literales: `AudioOnly` en la tabla de presets
  // de fábrica de Deliver y el par `Audio Only`/`audio only`. No se sabe cuál acepta
  // `LoadRenderPreset`, así que se prueban en orden de parecido en vez de apostar por uno.
  assert.deepEqual(
    audioPresetCandidates(["H.264 Master", "Mezcla de audio final", "AudioOnly", "Audio Only"]),
    ["AudioOnly", "Audio Only", "Mezcla de audio final"]
  );
  // Sin nada que suene a audio no se devuelve un preset cualquiera: cargar uno de vídeo sería peor
  // que no cargar ninguno.
  assert.deepEqual(audioPresetCandidates(["H.264 Master", "ProRes 422 HQ"]), []);
});

test("una salida con pérdida se rechaza aunque Resolve la acepte, y una caja sin pérdida vale", () => {
  // Invariante 2: la mezcla que pide el plugin no es el medio original, pero si sale en AAC ya se
  // perdió información antes de transcribir.
  assert.equal(renderOutputVerdict("Wave").kind, "wave");
  assert.equal(renderOutputVerdict("wav").kind, "wave");
  assert.equal(renderOutputVerdict("MP4").kind, "con-perdida");
  assert.equal(renderOutputVerdict("mp3").kind, "con-perdida");
  assert.equal(renderOutputVerdict("QuickTime").kind, "sin-perdida");
  // El guion bajo no puede esconder el contenedor: `mxf_op1a` y `MXF OP1A` son el mismo.
  assert.equal(renderOutputVerdict("mxf_op1a").kind, "sin-perdida");
  assert.equal(renderOutputVerdict("MXF OP1A").kind, "sin-perdida");
  // Lo que no se reconoce se rechaza: no se puede afirmar que no comprima.
  assert.equal(renderOutputVerdict("TIFF Sequence").kind, "desconocido");
  assert.equal(renderOutputVerdict("").kind, "desconocido");
  assert.equal(renderOutputVerdict(null).kind, "desconocido");
});

test("el respaldo elige contenedores sin pérdida y deja MP4 fuera", () => {
  const contenedores = losslessContainerCandidates(FORMATOS_MEDIDOS);
  // QuickTime primero: en este equipo hay 8 trabajos de render reales de sólo audio en .mov con
  // subtipo lpcm, así que es la combinación que Resolve ya escribió aquí.
  assert.equal(contenedores[0], "mov");
  assert.deepEqual(contenedores, ["mov", "mxf_op1a", "avi", "mkv"]);
  assert.ok(!contenedores.includes("mp4"), "MP4 en Resolve es AAC: rompería el invariante 2");
  assert.ok(!contenedores.includes("tif"), "una secuencia de imágenes no lleva audio");
  assert.deepEqual(losslessContainerCandidates({ MP4: "mp4" }), []);
});

test("Wave se sigue encontrando en la lista real de formatos medida en Resolve 20.2.1", () => {
  assert.ok(dictionaryCandidates(FORMATOS_MEDIDOS, /wav|wave/iu).includes("wav"));
});

test("de la carpeta del render sale un archivo, y varios son un error en voz alta", () => {
  const base = "Secuencia";
  const uno = chooseRenderedAudio([
    { filename: "Secuencia.mov", size: 2_048, mtimeMs: 20 },
    { filename: "otra cosa.txt", size: 10, mtimeMs: 30 }
  ], base);
  // Ya no se exige `.wav`: aguas abajo se reextrae con FFmpeg y da igual la caja.
  assert.equal(uno.chosen?.filename, "Secuencia.mov");
  assert.deepEqual(uno.extras, []);

  // El caso que antes se transcribía a medias en silencio: modo «Individual clips», un archivo por
  // corte. Quien llama tiene que poder fallar en vez de quedarse con el primero.
  const varios = chooseRenderedAudio([
    { filename: "Secuencia_01.wav", size: 2_048, mtimeMs: 10 },
    { filename: "Secuencia_02.wav", size: 2_048, mtimeMs: 20 }
  ], base);
  assert.equal(varios.extras.length, 1);

  // Un WAV de 44 bytes es sólo la cabecera: ni una muestra dentro.
  const vacio = chooseRenderedAudio([{ filename: "Secuencia.wav", size: 20, mtimeMs: 10 }], base);
  assert.equal(vacio.chosen, null);
  assert.equal(vacio.empty.length, 1);

  // Y si lo único que hay está comprimido con pérdida, se ve como tal y no como «no hay nada».
  const conPerdida = chooseRenderedAudio([{ filename: "Secuencia.mp4", size: 9_000, mtimeMs: 10 }], base);
  assert.equal(conPerdida.chosen, null);
  assert.equal(conPerdida.lossy.length, 1);

  assert.equal(chooseRenderedAudio([], base).chosen, null);
});

/** Un doble de Resolve para la escalera: se le dice qué formato queda puesto tras cada peldaño. */
function escaleraDePrueba(resultados: Array<{ devuelto: unknown; queda: { format: string; codec: string } | null }>) {
  const intentados: string[] = [];
  let paso = -1;
  return {
    intentados,
    runStep: async (step: LadderStep): Promise<LadderCall> => {
      paso += 1;
      intentados.push(step.llamada);
      return { ok: true, value: resultados[paso]?.devuelto, error: null, ms: 5 };
    },
    readCurrent: async (): Promise<LadderCall> => ({
      ok: true,
      value: resultados[paso]?.queda ?? { format: "MP4", codec: "H.264" },
      error: null,
      ms: 3
    })
  };
}

const PELDANO_WAVE: LadderStep = { llamada: 'SetCurrentRenderFormatAndCodec("wav", "lpcm")', origen: "ejemplo-real", exigeWave: true };
const PELDANO_PRESET: LadderStep = { llamada: 'LoadRenderPreset("Audio Only")', origen: "ejemplo-real", exigeWave: true };
const PELDANO_CONTENEDOR: LadderStep = { llamada: "SetCurrentRenderFormatAndCodec(<contenedor sin pérdida>)", origen: "conjetura", exigeWave: false };

test("la escalera no se cree el valor de retorno: manda lo que dice la relectura", async () => {
  // Éste es EL fallo medido: la llamada devolvió sin lanzar y el formato no se aplicó. Un peldaño que
  // dice «true» y deja MP4 puesto tiene que quedar rechazado.
  const doble = escaleraDePrueba([{ devuelto: true, queda: { format: "MP4", codec: "H.264" } }]);
  const resultado = await climbRenderLadder([PELDANO_WAVE], doble);

  assert.equal(resultado.accepted, null, "un true mentiroso no puede dar el peldaño por bueno");
  assert.match(resultado.rows[0]!.devuelto, /true/u);
  assert.match(resultado.rows[0]!.relectura, /MP4/u);
  assert.match(resultado.rows[0]!.veredicto, /rechazado/u);

  // Los dos tiempos van separados a propósito: la medición dejó un hueco de 10,5 s sin explicar y
  // sumarlos volvería a esconder cuál de las dos llamadas se lo comió.
  assert.equal(resultado.rows[0]!.msLlamada, 5);
  assert.equal(resultado.rows[0]!.msRelectura, 3);
  assert.equal(resultado.rows[0]!.ms, 8);
});

test("la escalera acepta el primer peldaño que deja WAV puesto y no sigue subiendo", async () => {
  const doble = escaleraDePrueba([
    { devuelto: false, queda: { format: "MP4", codec: "H.264" } },
    { devuelto: true, queda: { format: "Wave", codec: "" } }
  ]);
  const resultado = await climbRenderLadder([PELDANO_PRESET, PELDANO_WAVE, PELDANO_CONTENEDOR], doble);

  assert.equal(resultado.accepted?.format, "Wave");
  assert.equal(resultado.accepted?.step, PELDANO_WAVE);
  assert.equal(resultado.rows.length, 2, "el tercer peldaño ya no hacía falta");
  assert.deepEqual(doble.intentados, [PELDANO_PRESET.llamada, PELDANO_WAVE.llamada]);
});

test("sólo el último peldaño puede renunciar al WAV, y jamás a costa del invariante 2", async () => {
  // Un contenedor sin pérdida sirve: dentro va la misma PCM y el motor la reextrae igual. Pero un
  // peldaño que exige WAV no puede darse por bueno con un .mov, o el respaldo dejaría de ser el
  // último recurso y se usaría sin que nadie lo decidiera.
  const conWave = await climbRenderLadder([PELDANO_WAVE], escaleraDePrueba([
    { devuelto: true, queda: { format: "QuickTime", codec: "Apple ProRes 422 HQ" } }
  ]));
  assert.equal(conWave.accepted, null);

  const conRespaldo = await climbRenderLadder([PELDANO_CONTENEDOR], escaleraDePrueba([
    { devuelto: true, queda: { format: "QuickTime", codec: "Apple ProRes 422 HQ" } }
  ]));
  assert.equal(conRespaldo.accepted?.verdict.kind, "sin-perdida");

  // Y con pérdida no se acepta ni en el último peldaño, por mucho que Resolve lo hubiera aceptado.
  const conPerdida = await climbRenderLadder([PELDANO_CONTENEDOR], escaleraDePrueba([
    { devuelto: true, queda: { format: "MP4", codec: "H.264" } }
  ]));
  assert.equal(conPerdida.accepted, null);
  assert.match(conPerdida.rows[0]!.veredicto, /invariante 2/u);
});

test("un peldaño que no se puede releer se rechaza, no se da por bueno", async () => {
  const resultado = await climbRenderLadder([PELDANO_WAVE], {
    runStep: async () => ({ ok: true, value: true, error: null, ms: 1 }),
    readCurrent: async () => ({ ok: false, value: undefined, error: new Error("no respondió en 20 s"), ms: 20_000 })
  });
  assert.equal(resultado.accepted, null);
  assert.match(resultado.rows[0]!.relectura, /no respondió en 20 s/u);
  assert.match(resultado.rows[0]!.veredicto, /no se pudo comprobar/u);
});

test("un peldaño que lanza no rompe la escalera: se anota y se sigue", async () => {
  let leido = 0;
  const resultado = await climbRenderLadder([PELDANO_WAVE, PELDANO_CONTENEDOR], {
    runStep: async (step) => step === PELDANO_WAVE
      ? { ok: false, value: undefined, error: new Error("Resolve dijo que no"), ms: 7 }
      : { ok: true, value: "Set(mov,ProRes)=true", error: null, ms: 9 },
    readCurrent: async () => {
      leido += 1;
      return { ok: true, value: leido === 1 ? { format: "MP4", codec: "H.264" } : { format: "QuickTime", codec: "ProRes" }, error: null, ms: 2 };
    }
  });
  assert.match(resultado.rows[0]!.devuelto, /lanzó \(Resolve dijo que no\)/u);
  assert.equal(resultado.accepted?.format, "QuickTime");
});

test("el tope de tiempo corta la escalera y deja escrito qué peldaños no se llegaron a probar", async () => {
  // Con una llamada que tardó 10,5 s medidos, ocho peldaños pueden dejar el panel mudo más de un
  // minuto. Lo que no se intentó tiene que salir en la tabla como «saltado», no desaparecer.
  let reloj = 0;
  const resultado = await climbRenderLadder([PELDANO_PRESET, PELDANO_WAVE, PELDANO_CONTENEDOR], {
    budgetMs: 30_000,
    elapsed: () => reloj,
    runStep: async () => {
      reloj += 25_000;
      return { ok: true, value: true, error: null, ms: 25_000 };
    },
    readCurrent: async () => ({ ok: true, value: { format: "MP4", codec: "H.264" }, error: null, ms: 10 })
  });

  assert.equal(resultado.accepted, null);
  assert.equal(resultado.rows.length, 3, "los saltados también son información");
  assert.match(resultado.rows[0]!.veredicto, /rechazado/u);
  assert.match(resultado.rows[2]!.veredicto, /saltado/u);
  assert.equal(resultado.rows[2]!.relectura, "(no se leyó)");
});

test("cada fila se entrega en cuanto ocurre, para que un cuelgue no se lleve lo aprendido", async () => {
  const entregadas: number[] = [];
  await climbRenderLadder([PELDANO_WAVE, PELDANO_CONTENEDOR], {
    ...escaleraDePrueba([
      { devuelto: true, queda: { format: "MP4", codec: "H.264" } },
      { devuelto: true, queda: { format: "MP4", codec: "H.264" } }
    ]),
    onRow: (fila) => entregadas.push(fila.peldano)
  });
  assert.deepEqual(entregadas, [1, 2]);
});

test("la tabla de intentos dice qué quedó puesto, que es el dato que faltaba", () => {
  // El mensaje anterior era «Intentos: wav/(sin códec)» y se callaba la relectura, justo cuando el
  // fallo medido consistía en que la llamada no lanzaba y no aplicaba.
  const informe = formatLadderReport([
    {
      peldano: 1,
      llamada: 'SetCurrentRenderFormatAndCodec("wav", "lpcm")',
      origen: "ejemplo-real",
      devuelto: "false",
      relectura: "MP4/H.264",
      ms: 10_500,
      veredicto: "rechazado: quedó «MP4», que no es WAV"
    }
  ], " | ");
  assert.match(informe, /SetCurrentRenderFormatAndCodec\("wav", "lpcm"\)/u);
  assert.match(informe, /origen=ejemplo-real/u);
  assert.match(informe, /devolvió=false/u);
  assert.match(informe, /quedó=MP4\/H\.264/u, "sin la relectura la tabla no sirve de nada");
  assert.match(informe, /10500 ms/u, "los tiempos importan: hay una llamada que tarda 10,5 s");
  assert.equal(formatLadderReport([]), "");
});

test("un false, un undefined y una cadena vacía no pueden parecer lo mismo en el registro", () => {
  // El síntoma medido fue exactamente éste: la llamada devolvía algo que nadie miraba.
  assert.equal(describeValue(false), "false");
  assert.equal(describeValue(undefined), "undefined");
  assert.equal(describeValue(null), "null");
  assert.equal(describeValue(""), "(cadena vacía)");
  assert.equal(describeValue({ format: "wav", codec: "" }), '{"format":"wav","codec":""}');
});

test("el rango In/Out manda sobre el cabezal, y una marca imposible se descarta", () => {
  // Forma real de `GetMarkInOut()` según el SDK de Resolve 20.2, con las claves omitidas cuando no
  // hay marca. Se prefiere la de audio porque lo que se renderiza son pistas de diálogo.
  assert.deepEqual(markRange({ video: { in: 0, out: 134 }, audio: { in: 48, out: 240 } }), { in: 48, out: 240 });
  assert.deepEqual(markRange({ video: { in: 10, out: 99 } }), { in: 10, out: 99 });

  // Sin marcas se cae al cabezal, que es el comportamiento anterior y el que ya usaban los trabajos
  // hechos: null significa «no hay rango», no «rango vacío».
  for (const sinRango of [{}, null, undefined, { audio: {} }, "in-out", 42]) {
    assert.equal(markRange(sinRango), null, JSON.stringify(sinRango) ?? String(sinRango));
  }

  // Una marca imposible se descarta en vez de corregirse: renderizar un tramo que el usuario no
  // marcó es peor que caer al cabezal, y arreglarlo en silencio escondería la marca mal puesta.
  assert.equal(markRange({ audio: { in: 300, out: 100 } }), null, "invertida");
  assert.equal(markRange({ audio: { in: 50, out: 50 } }), null, "de duración cero");
  assert.equal(markRange({ audio: { in: -5, out: 100 } }), null, "antes del inicio");
  assert.equal(markRange({ audio: { in: 1.5, out: 100 } }), null, "fotograma fraccionario");
});

test("un preset de sólo audio se acepta aunque no deje nombre de formato", async () => {
  // Medido sobre Resolve Studio 20.2.1 el 16 de agosto de 2026: antes de la escalera el estado era
  // `mp4/H264_NVIDIA`; tras `LoadRenderPreset("Audio Only")` —que devolvió true— quedó `unknown` SIN
  // CÓDEC. Un render de sólo audio no tiene formato de vídeo que declarar. La escalera exigía que el
  // nombre dijera «wav» y con eso tiraba el único peldaño que funciona, para acabar aceptando un
  // `mov/ProRes422` que después hacía fallar los ajustes de render.
  const correr = async (step: LadderStep, actual: Record<string, string>) => {
    const filas: LadderRow[] = [];
    await climbRenderLadder([step], {
      runStep: async () => ({ ok: true, value: true, ms: 1 }),
      readCurrent: async () => ({ ok: true, value: actual, ms: 1 }),
      onRow: (fila) => filas.push(fila)
    });
    return filas[0]!;
  };

  const preset = { llamada: "LoadRenderPreset", origen: "escrito-por-resolve", exigeWave: true, presetDeAudio: true };
  assert.match(String((await correr(preset, { format: "unknown", codec: "" })).veredicto), /^aceptado/u);

  // Y no es un cheque en blanco al «unknown». Con un códec puesto quedó un formato de VÍDEO, que es
  // justo lo que no se quiere; y un formato con pérdida se rechaza siempre, venga de donde venga.
  assert.match(String((await correr(preset, { format: "mov", codec: "ProRes422" })).veredicto), /^rechazado/u);
  assert.match(String((await correr(preset, { format: "mp3", codec: "" })).veredicto), /pérdida/u);

  // Un peldaño que NO es un preset de audio sigue teniendo que enseñar un formato de verdad.
  const formato = { llamada: "SetCurrentRenderFormatAndCodec(\"wav\",\"lpcm\")", origen: "conjetura", exigeWave: true };
  assert.match(String((await correr(formato, { format: "unknown", codec: "" })).veredicto), /^rechazado/u);
  assert.match(String((await correr(formato, { format: "wav", codec: "lpcm" })).veredicto), /^aceptado/u);
});

/* ------------------------------------------------------------------------------------------------
 * Colocar el SRT en la pista de subtítulos. Todo lo de aquí abajo es lógica pura y se comprueba sin
 * Resolve **a propósito**: nadie puede probar contra Resolve salvo el usuario pulsando un botón, y
 * cada vuelta le cuesta una sesión. Lo que se pueda decidir sin hablar con Resolve, se decide aquí.
 * ---------------------------------------------------------------------------------------------- */

test("la tasa NTSC exacta, y el tamaño REAL del error que corrige", () => {
  // `GetSetting("timelineFrameRate")` devuelve la cadena «23.976», pero Resolve trabaja a 24000/1001.
  // Con el In del usuario en el fotograma 285857 (3 h 18 min):
  //   285857 / 23.976     -> 11 922 631 ms  (lo que se enviaba)
  //   285857 / 24000/1001 -> 11 922 619 ms  (lo correcto)
  // Doce milisegundos, 0,29 fotogramas. El informe que motivó este arreglo decía «casi 6 fotogramas»
  // partiendo de 11 922 865 ms, que no es 285857/23,976. Se corrige igual —cuesta cero y crece con
  // la duración—, pero la prueba fija el tamaño verdadero para que nadie vuelva a atribuirle el
  // subtítulo desplazado tres horas: esa causa era otra.
  assert.equal(framesToMs(285_857, 23.976), 11_922_619);
  assert.equal(Math.round(285_857 * 1_000 / 23.976), 11_922_631, "lo que daba la tasa declarada");
  assert.equal(msToFrames(framesToMs(285_857, 23.976), 23.976), 285_857, "ida y vuelta sin deriva");
  assert.equal(Math.round((11_922_631 - 11_922_619) * (24_000 / 1_001) / 1_000 * 100) / 100, 0.29, "el error, en fotogramas");

  // Sólo se toca lo que de verdad es NTSC: 24 dista 0,024 de 23,976 y no se toca.
  assert.equal(exactFrameRate(23.976), 24_000 / 1_001);
  assert.equal(exactFrameRate(29.97), 30_000 / 1_001);
  assert.equal(exactFrameRate(59.94), 60_000 / 1_001);
  assert.equal(exactFrameRate(24), 24);
  assert.equal(exactFrameRate(25), 25);
  assert.equal(exactFrameRate(30), 30);
  assert.ok(Number.isNaN(exactFrameRate("no es una tasa")));

  // Y el timecode sigue contando fotogramas NOMINALES, que es lo correcto: un timecode no mide
  // tiempo, cuenta fotogramas enteros.
  assert.equal(timecodeToFrames("00:00:01:00", 23.976), 24);
});

test("las marcas se leen enteras: quién tiene marca de vídeo y quién de audio", () => {
  // `markRange` colapsa las dos en una para elegir el tramo; para RESTAURAR hace falta saber cuál
  // había, porque dejar puesta la que el plugin añadió cambia el estado del usuario igual que
  // perderle la suya.
  const soloVideo = markState({ video: { in: 10, out: 99 } });
  assert.deepEqual(soloVideo.video, { in: 10, out: 99 });
  assert.equal(soloVideo.audio, null);
  assert.equal(soloVideo.vacio, false);

  assert.equal(markState({}).vacio, true);
  assert.equal(markState(null).vacio, true);
  assert.equal(markState({ audio: { in: 1.5, out: 9 } }).audio, null, "fotograma fraccionario no es una marca");

  assert.equal(describeMarks({ video: { in: 0, out: 134 }, audio: { in: 48, out: 240 } }), "vídeo 0-134 · audio 48-240");
  assert.equal(describeMarks({}), "sin marcas");
  // Un fallo de lectura y un «no hay marcas» NO pueden parecer lo mismo en el registro.
  assert.equal(describeMarks(null), "null");
  assert.equal(describeMarks(undefined), "undefined");

  assert.equal(marksEqual({ audio: { in: 1, out: 2 } }, { audio: { in: 1, out: 2 } }), true);
  assert.equal(marksEqual({ audio: { in: 1, out: 2 } }, { video: { in: 1, out: 2 } }), false);
  assert.equal(marksEqual({}, null), true);
});

test("el timecode y el fotograma son inversos EXACTOS, drop-frame incluido", () => {
  // Hace falta porque `SetCurrentTimecode` acepta timecode y la corrección se piensa en fotogramas:
  // un fotograma perdido al convertir es un fotograma de desfase en el subtítulo. Se comprueba de
  // ida y vuelta en vez de con casos sueltos, que es lo único que descarta un redondeo que se
  // desvía lentamente y no se nota hasta pasada una hora de timeline.
  for (const fps of [24, 25, 23.976, 29.97, 59.94]) {
    for (let frame = 0; frame < 300_000; frame += 997) {
      const timecode = framesToTimecode(frame, fps);
      assert.equal(timecodeToFrames(timecode, fps), frame, `${fps} fps · fotograma ${frame} · ${timecode}`);
    }
  }
  // Drop-frame: la numeración se salta fotogramas al cambiar de minuto, salvo cada décimo.
  for (const fps of [29.97, 59.94]) {
    for (let frame = 0; frame < 300_000; frame += 991) {
      const timecode = framesToTimecode(frame, fps, true);
      assert.ok(isDropFrameTimecode(timecode), `${timecode} tiene que llevar punto y coma`);
      assert.equal(timecodeToFrames(timecode, fps), frame, `${fps} DF · fotograma ${frame} · ${timecode}`);
    }
  }

  // Los bordes exactos del descuento drop-frame a 29,97, que es donde falla el redondeo ingenuo.
  assert.equal(framesToTimecode(0, 29.97, true), "00:00:00;00");
  assert.equal(framesToTimecode(1798, 29.97, true), "00:00:59;28");
  assert.equal(framesToTimecode(1800, 29.97, true), "00:01:00;02");
  assert.equal(framesToTimecode(17_982, 29.97, true), "00:10:00;00");

  // No drop-frame lleva dos puntos, y eso es lo que lo distingue al leerlo de vuelta.
  assert.equal(framesToTimecode(1800, 30), "00:01:00:00");
  assert.equal(isDropFrameTimecode("00:01:00:00"), false);
  assert.equal(isDropFrameTimecode("01:00:00;00"), true);
  assert.equal(isDropFrameTimecode(null), false);

  // Y un disparate no se convierte en un timecode cualquiera.
  assert.throws(() => framesToTimecode(-1, 25));
  assert.throws(() => framesToTimecode(10, 0));
  assert.throws(() => framesToTimecode(10, 25, true), /drop-frame/u);
});

test("se coloca en la PRIMERA pista, con cues o sin ellos, porque Resolve no deja elegir otra", () => {
  // Medido el 16 de agosto de 2026 en Resolve Studio 20.2.1: se creó una pista 2 vacía y se pidió
  // colocar ahí con `trackIndex: 2`. El registro dice
  // `{"pistaDestino":2,"crecimiento":"pista 1: +16, pista 2: +0"}`. **`trackIndex` se ignora** para
  // un clip de subtítulo, igual que `recordFrame`: los dieciséis cues fueron a la pista 1.
  //
  // Negarse cuando la primera tiene cues era demasiado prudente en la dirección equivocada: como
  // Resolve siempre usa esa, equivalía a no colocar nunca en un proyecto real. Lo que hacía falta no
  // era rehusar sino poder DESHACER, y eso ya está: se retiran sólo los cues que aparecieron.
  assert.equal(chooseSubtitleTrack([]).crear, true);
  assert.equal(chooseSubtitleTrack([{ index: 1, itemCount: 0 }]).index, 1);

  const conTrabajo = chooseSubtitleTrack([{ index: 1, itemCount: 481 }, { index: 2, itemCount: 0 }]);
  assert.equal(conTrabajo.index, 1, "la pista 2 vacía es un espejismo: Resolve no la usa");
  assert.equal(conTrabajo.crear, false, "crear otra pista no sirve de nada");
  assert.match(conTrabajo.motivo, /481 cues tuyos/u);

  // -1 es «GetItemListInTrack no devolvió una lista». Sin saber qué hay dentro no se coloca: tampoco
  // se podría distinguir después lo nuestro para retirarlo.
  assert.equal(chooseSubtitleTrack([{ index: 1, itemCount: -1 }]).index, null);
});

test("el fotograma objetivo dice de qué numeración salió, y avisa cuando no se puede saber", () => {
  // En el equipo del usuario `GetStartFrame()` devolvió 0, así que las dos numeraciones coinciden y
  // el caso no se distingue. Con una timeline que empieza en 01:00:00:00 a 25 fps sí.
  assert.deepEqual(interpretTargetFrame({ startFrame: 0, endFrame: 288_000, offsetFrames: 285_857 }), {
    objetivo: 285_857, interpretacion: "coinciden", alternativa: null, ambiguo: false
  });

  // Marca relativa: 90.000 + 250 cae dentro; 250 a secas caería antes del inicio.
  const relativa = interpretTargetFrame({ startFrame: 90_000, endFrame: 95_000, offsetFrames: 250 });
  assert.equal(relativa.objetivo, 90_250);
  assert.equal(relativa.interpretacion, "relativa");

  // Marca ya absoluta: sumarle el inicio la sacaría por el final de la timeline.
  const absoluta = interpretTargetFrame({ startFrame: 90_000, endFrame: 95_000, offsetFrames: 92_000 });
  assert.equal(absoluta.objetivo, 92_000);
  assert.equal(absoluta.interpretacion, "absoluta");

  // Y cuando las dos caben, se elige una pero se dice que es ambigua en vez de fingir certeza.
  const dudosa = interpretTargetFrame({ startFrame: 90_000, endFrame: 200_000, offsetFrames: 95_000 });
  assert.equal(dudosa.ambiguo, true);
  assert.equal(dudosa.objetivo, 185_000);
  assert.equal(dudosa.alternativa, 95_000);
});

test("la corrección de la colocación se decide con lo medido, no con la hipótesis de turno", () => {
  const base = {
    intento: 1,
    maximoIntentos: 3,
    frameRate: 23.976,
    objetivo: 285_857,
    offsetSrtMs: 0,
    inicioTimeline: 0
  };

  // Dentro del margen: se da por bueno. Dos fotogramas son 83 ms.
  assert.equal(planPlacementCorrection({ ...base, aterrizaje: 285_858, puntoInsercion: 285_858 }).estado, "colocado");
  // Fuera del margen y por DETRÁS: se corrige empujando el archivo, que es la única vía que queda.
  assert.equal(planPlacementCorrection({ ...base, aterrizaje: 285_854, puntoInsercion: 285_854 }).estado, "reintentar");
  // Fuera del margen y por DELANTE: no hay nada que probar, y decirlo es toda la respuesta.
  assert.equal(planPlacementCorrection({ ...base, aterrizaje: 285_860, puntoInsercion: 285_860 }).estado, "rendirse");

  // Cae más tarde de lo pedido y NO estamos en Edit (sin palanca): ahí se acaba, y decirlo es toda
  // la respuesta. Empujar el SRT lo alejaría más y no hay tiempos negativos. Ver D-045.
  const tarde = planPlacementCorrection({ ...base, aterrizaje: 287_314, puntoInsercion: 287_314 });
  assert.equal(tarde.estado, "rendirse");
  assert.equal(tarde.via, undefined, "sin palanca no se propone nada");
  assert.match(String(tarde.motivo), /final de la timeline/u);

  // Con la palanca de D-049 —página Edit y timecode calculado— se prueba el cabezal UNA vez.
  const conPalanca = planPlacementCorrection({
    ...base, aterrizaje: 287_314, puntoInsercion: 287_314,
    puedeMoverCabezal: true, cabezalObjetivo: "03:18:30:17"
  });
  assert.equal(conPalanca.estado, "reintentar");
  assert.equal(conPalanca.via, "cabezal");
  assert.equal(conPalanca.cabezal, "03:18:30:17");
  // Y el candado del experimento: si tras mover el cabezal la inserción sale idéntica, se concluye.
  const identico = planPlacementCorrection({
    ...base, intento: 2, aterrizaje: 287_314, puntoInsercion: 287_314, puntoInsercionPrevio: 287_314,
    puedeMoverCabezal: true, cabezalObjetivo: "03:18:30:17"
  });
  assert.equal(identico.estado, "rendirse");
  assert.match(String(identico.motivo), /no se mueve con nada/u);

  // Hipótesis «se añade al final del contenido de la pista»: en una pista vacía cae al principio, y
  // entonces lo que hay que empujar es el propio SRT. Funciona valga lo que valga el punto de
  // inserción, porque los tiempos del archivo son lo único que Resolve no puede ignorar.
  const pronto = planPlacementCorrection({ ...base, aterrizaje: 0, puntoInsercion: 0 });
  assert.equal(pronto.via, "srt");
  assert.equal(pronto.offsetMs, framesToMs(285_857, 23.976));
  // Y el offset se acumula sobre el que ya llevaba el archivo colocado, no lo reemplaza.
  const segundoEmpujon = planPlacementCorrection({
    ...base, intento: 2, aterrizaje: 285_800, puntoInsercion: 0, offsetSrtMs: 11_920_244, puntoInsercionPrevio: 12
  });
  assert.equal(segundoEmpujon.via, "srt");
  assert.equal(segundoEmpujon.offsetMs, 11_920_244 + framesToMs(57, 23.976));

  // Corregir el SRT y volver a caer en el mismo fotograma ES la respuesta: el punto de inserción no
  // se mueve con nada de lo que el plugin controla. Se dice en vez de insistir.
  const inmovil = planPlacementCorrection({
    ...base, intento: 2, aterrizaje: 100, puntoInsercion: 100, puntoInsercionPrevio: 100
  });
  assert.equal(inmovil.estado, "rendirse");
  assert.match(String(inmovil.motivo), /no se mueve con nada/u);

  // Y no se insiste para siempre.
  assert.equal(planPlacementCorrection({ ...base, intento: 3, aterrizaje: 999, puntoInsercion: 999 }).estado, "rendirse");
  // Una lectura que no se pudo hacer no se interpreta como un cero.
  assert.equal(planPlacementCorrection({ ...base, aterrizaje: Number.NaN, puntoInsercion: Number.NaN }).estado, "rendirse");
});

test("un desfase se dice en tiempo, que es como lo ve el usuario", () => {
  assert.equal(describeFrameGap(2, 23.976), "2 fotogramas (0.08 s)");
  assert.equal(describeFrameGap(-1_457, 23.976), "1457 fotogramas (1 min 1 s)");
  assert.match(describeFrameGap(287_316, 23.976), /^287316 fotogramas \(3 h 19 min \d+ s\)$/u);
});
