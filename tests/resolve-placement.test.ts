import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);

/**
 * El motor de colocación de subtítulos, ejecutado de verdad contra un DaVinci Resolve simulado.
 *
 * **Por qué existe este archivo.** Nadie puede probar contra Resolve salvo el usuario, abriendo el
 * plugin y pulsando un botón; cada vuelta le cuesta una sesión entera y ya ha gastado tres en esto.
 * Hasta ahora el código de colocación no lo ejercitaba nada: las pruebas miraban el texto del
 * archivo, y un `undefined` en mitad del bucle habría pasado con la suite en verde.
 *
 * El doble de aquí abajo no adivina qué hace Resolve: **implementa las tres hipótesis que encajan
 * con los números medidos** el 16 de agosto de 2026 y comprueba que el algoritmo acabe en el sitio
 * correcto con cualquiera de ellas, o que diga con precisión por qué no pudo.
 *
 *   H1 · inserta en el punto In de las marcas.
 *   H2 · inserta en el punto Out.
 *   H3 · «append» literal: al final del contenido de la pista destino (cero si está vacía).
 *   H4 · un fotograma fijo que no depende de nada (el final del contenido de una pista de vídeo,
 *        que es lo que reporta el foro de Blackmagic). Aquí el algoritmo no siempre puede ganar, y
 *        lo que se exige es que no deje basura y que lo diga.
 *   H5 · el final de la TIMELINE, que es lo medido el 17 de agosto: la timeline acaba en 287315 y
 *        el bloque cayó en 287316. Tampoco se puede ganar, y se exige lo mismo.
 *   H6 · el cabezal. Es la única palanca que le queda al plugin, porque las marcas In/Out son
 *        trabajo del usuario y **aquí no hay ninguna llamada que las escriba**.
 *
 * En todas ellas se comprueba, además, que no se llama ni a `SetMarkInOut` ni a `ClearMarkInOut`.
 */
const { createSubtitlePlacer } = require("../plugins/shared/nle-placement.cjs") as {
  createSubtitlePlacer(log: FakeLog): { colocarSrt(contexto: unknown, peticion: unknown): Promise<PlacementResult> };
};

interface FakeLog { info(mensaje: string, datos?: unknown): void; error(mensaje: string, datos?: unknown): void }

interface PlacementResult {
  imported: boolean;
  subtitleTrackReady: boolean;
  placed: boolean;
  trackIndex: number | null;
  trackCreated: boolean;
  placedCueCount?: number;
  targetFrame?: number;
  landedFrame?: number | null;
  deltaFrames?: number | null;
  removedMisplaced?: number;
  placementIssue: string;
  marksRestored: boolean;
  marksNote: string;
}

/** 23,976 declarados; el motor usa 24000/1001 al convertir. */
const FRAME_RATE = 23.976;
/** Los números reales del usuario: In 285857, Out 287314, tramo de 1458 fotogramas (60,8 s). */
const MARCA_IN = 285_857;
const MARCA_OUT = 287_314;
/** Dónde empieza el primer cue dentro del SRT relativo: 240 ms, seis fotogramas. */
const PRIMER_CUE_MS = 240;

/** El cabezal llega como timecode; el doble lo necesita en fotogramas. Tasa nominal, como Resolve. */
function timecodeAFotogramas(timecode: string): number {
  const partes = /^(\d{2,}):([0-5]\d):([0-5]\d):(\d{2})$/u.exec(timecode);
  if (!partes) throw new Error(`timecode que el doble no entiende: ${timecode}`);
  const nominal = Math.round(FRAME_RATE);
  return ((Number(partes[1]) * 60 + Number(partes[2])) * 60 + Number(partes[3])) * nominal + Number(partes[4]);
}

type Hipotesis = "punto-in" | "punto-out" | "final-de-pista" | "fijo" | "cabezal";

interface Opciones {
  hipotesis: Hipotesis;
  /** Cues que ya tiene la pista 1, como los 481 del usuario. */
  cuesExistentes?: number;
  puntoFijo?: number;
  /** Simula el fallo medido: ClearMarkInOut lanza «Clearing marks failed». */
  clearFalla?: boolean;
  marcasIniciales?: { video?: { in: number; out: number }; audio?: { in: number; out: number } } | null;
  /** El puente no sabe dar SRT desplazados (versión anterior del motor). */
  sinDesplazador?: boolean;
  /** Dónde está el cabezal al empezar. El del equipo real estaba al final de la timeline. */
  cabezalInicial?: string;
  /** Resolve no deja mover el cabezal: se comprueba leyendo, no por el valor de retorno. */
  cabezalNoSeDeja?: boolean;
}

interface FakeItem {
  start: number;
  end: number;
  nombre: string;
  GetStart(): Promise<number>;
  GetEnd(): Promise<number>;
  GetName(): Promise<string>;
}

/**
 * El doble. Cada cue del SRT es un TimelineItem, como hace Resolve de verdad: la medición mostró la
 * pista subiendo 16 elementos mientras `AppendToTimeline` devolvía uno solo.
 */
function crearResolveFalso(opciones: Opciones) {
  const cuesDelSrt = new Map<string, number[]>();
  /** Cada SRT es una lista de milisegundos de inicio; el relativo empieza en 240 ms. */
  const registrarSrt = (ruta: string, offsetMs: number) => {
    cuesDelSrt.set(ruta, [0, 1, 2, 3].map((indice) => PRIMER_CUE_MS + indice * 15_000 + offsetMs));
  };
  registrarSrt("relativo.srt", 0);

  const pistas: FakeItem[][] = [[]];
  for (let indice = 0; indice < (opciones.cuesExistentes ?? 0); indice += 1) {
    pistas[0]!.push(crearItem(indice * 100, indice * 100 + 50, `cue del usuario ${indice}`));
  }
  let marcas: Record<string, { in: number; out: number }> = {};
  if (opciones.marcasIniciales) marcas = JSON.parse(JSON.stringify(opciones.marcasIniciales));
  const llamadas: string[] = [];

  function crearItem(start: number, end: number, nombre: string): FakeItem {
    return {
      start,
      end,
      nombre,
      GetStart: async () => start,
      GetEnd: async () => end,
      GetName: async () => nombre
    };
  }

  function puntoDeInsercion(trackIndex: number): number {
    if (opciones.hipotesis === "cabezal") return timecodeAFotogramas(cabezal);
    if (opciones.hipotesis === "fijo") return opciones.puntoFijo ?? 0;
    if (opciones.hipotesis === "final-de-pista") {
      const items = pistas[trackIndex - 1] ?? [];
      return items.reduce((maximo, item) => Math.max(maximo, item.end), 0);
    }
    const rango = marcas.audio ?? marcas.video;
    if (!rango) return 0;
    return opciones.hipotesis === "punto-in" ? rango.in : rango.out;
  }

  // El cabezal empieza donde lo dejó el usuario. En el equipo real estaba parado al final, que es
  // justo el sitio donde Resolve pega el bloque, y por eso las dos hipótesis se confundían.
  let cabezal = opciones.cabezalInicial ?? "03:19:50:00";
  const timeline = {
    GetCurrentPage: async () => "edit",
    GetCurrentTimecode: async () => cabezal,
    SetCurrentTimecode: async (valor: string) => {
      llamadas.push(`SetCurrentTimecode(${valor})`);
      if (opciones.cabezalNoSeDeja) return false;
      cabezal = valor;
      return true;
    },
    GetTrackCount: async (tipo: string) => (tipo === "subtitle" ? pistas.length : 0),
    AddTrack: async (tipo: string) => {
      if (tipo !== "subtitle") return false;
      pistas.push([]);
      return true;
    },
    // Copia, como hace Resolve: devuelve una lista nueva en cada llamada. Con la lista viva, borrar
    // mientras se recorre se salta la mitad de los elementos, y esa trampa la puso este doble en su
    // primera versión.
    GetItemListInTrack: async (tipo: string, indice: number) => (tipo === "subtitle" ? [...(pistas[indice - 1] ?? [])] : []),
    GetMarkInOut: async () => JSON.parse(JSON.stringify(marcas)),
    SetMarkInOut: async (entrada: number, salida: number, tipo: string) => {
      llamadas.push(`SetMarkInOut(${entrada},${salida},${tipo})`);
      if (tipo === "all" || tipo === "video") marcas.video = { in: entrada, out: salida };
      if (tipo === "all" || tipo === "audio") marcas.audio = { in: entrada, out: salida };
      return true;
    },
    ClearMarkInOut: async (tipo?: string) => {
      llamadas.push(`ClearMarkInOut(${tipo ?? ""})`);
      // El fallo medido: lanza en vez de devolver false, y las marcas se quedan puestas.
      if (opciones.clearFalla) throw new Error("ClearMarkInOut: Error response (errorStr:Clearing marks failed) (errorCode:3)");
      if (!tipo || tipo === "all") marcas = {};
      else delete marcas[tipo];
      return true;
    },
    DeleteClips: async (items: FakeItem[], ripple: boolean) => {
      llamadas.push(`DeleteClips(${items.length},${ripple})`);
      // Si esto fuera `true`, Resolve desplazaría la timeline entera del usuario.
      assert.equal(ripple, false, "DeleteClips NUNCA puede pedir ripple delete");
      for (const pista of pistas) {
        for (const item of items) {
          const posicion = pista.indexOf(item);
          if (posicion >= 0) pista.splice(posicion, 1);
        }
      }
      return true;
    }
  };

  const mediaPool = {
    ImportMedia: async ([ruta]: string[]) => [{ ruta, GetClipProperty: async () => ({ Start: "0", Frames: "1458" }) }],
    AppendToTimeline: async (lista: Array<{ mediaPoolItem?: { ruta: string }; trackIndex?: number }>) => {
      const entrada = lista[0]!;
      const item = entrada.mediaPoolItem ?? (entrada as unknown as { ruta: string });
      const trackIndex = entrada.trackIndex ?? 1;
      llamadas.push(`AppendToTimeline(${item.ruta},pista ${trackIndex})`);
      const tiempos = cuesDelSrt.get(item.ruta);
      if (!tiempos) throw new Error(`el doble no conoce el SRT ${item.ruta}`);
      const punto = puntoDeInsercion(trackIndex);
      const nuevos = tiempos.map((ms) => {
        const inicio = punto + Math.round(ms * (24_000 / 1_001) / 1_000);
        return crearItem(inicio, inicio + 40, "cue nuevo");
      });
      (pistas[trackIndex - 1] ??= []).push(...nuevos);
      // Como Resolve: devuelve UN elemento aunque haya creado varios.
      return [nuevos[0]];
    }
  };

  return {
    contexto: { resolve: timeline, timeline, mediaPool },
    llamadas,
    pistas,
    marcasActuales: () => marcas,
    cabezalActual: () => cabezal,
    registrarSrt
  };
}

function crearRegistro(): { log: FakeLog; lineas: string[] } {
  const lineas: string[] = [];
  return {
    lineas,
    log: {
      info: (mensaje, datos) => lineas.push(`INFO ${mensaje} ${datos ? JSON.stringify(datos) : ""}`),
      error: (mensaje, datos) => lineas.push(`ERROR ${mensaje} ${datos ? String(datos) : ""}`)
    }
  };
}

async function colocar(opciones: Opciones) {
  const falso = crearResolveFalso(opciones);
  const { log, lineas } = crearRegistro();
  const placer = createSubtitlePlacer(log);
  let desplazamientosPedidos: number[] = [];
  const resultado = await placer.colocarSrt(falso.contexto, {
    srtAbsoluto: "absoluto.srt",
    srtRelativo: "relativo.srt",
    primerCueMs: PRIMER_CUE_MS,
    placement: {
      frameRate: FRAME_RATE,
      startTimecode: "00:00:00:00",
      startFrame: 0,
      endFrame: 288_000,
      startFrameCrudo: "0",
      endFrameCrudo: "288000",
      offsetFrames: MARCA_IN,
      targetFrame: MARCA_IN,
      targetFrameInterpretacion: "coinciden",
      targetFrameAmbiguo: false,
      rangeSource: "in-out",
      rangeDurationFrames: MARCA_OUT - MARCA_IN + 1
    },
    pedirSrtDesplazado: opciones.sinDesplazador
      ? null
      : async (offsetMs: number) => {
        desplazamientosPedidos.push(offsetMs);
        const ruta = `desplazado-${offsetMs}.srt`;
        falso.registrarSrt(ruta, offsetMs);
        return { srtPath: ruta };
      }
  });
  return { resultado, ...falso, lineas, desplazamientosPedidos };
}

/** El primer cue tiene que caer en el objetivo más su propio hueco dentro del archivo. */
const PRIMER_CUE_ESPERADO = MARCA_IN + Math.round(PRIMER_CUE_MS * (24_000 / 1_001) / 1_000);

test("H1 · si Resolve inserta en el punto In, el SRT relativo cae exacto a la primera", async () => {
  // Es la hipótesis principal y el caso normal del usuario: ya tiene las marcas donde va el
  // subtítulo, así que **no se le tocan** y el bloque relativo entra donde debe.
  const { resultado, pistas, llamadas } = await colocar({
    hipotesis: "punto-in",
    // Pista 1 vacía: es el único caso en que la colocación llega a ocurrir, porque Resolve
    // ignora `trackIndex` y siempre usa la primera. Con cues del usuario delante se rehúsa.
    cuesExistentes: 0,
    marcasIniciales: { video: { in: MARCA_IN, out: MARCA_OUT }, audio: { in: MARCA_IN, out: MARCA_OUT } }
  });

  assert.equal(resultado.placed, true);
  assert.equal(resultado.placementIssue, "");
  assert.equal(resultado.deltaFrames, 0);
  assert.equal(pistas[0]![0]!.start, PRIMER_CUE_ESPERADO);
  // La colocacion va a la PRIMERA pista, que es la unica que Resolve usa.
  // Sin cues previos, la pista queda con lo colocado y nada mas.
  assert.equal(resultado.trackIndex, 1);
  assert.equal(resultado.trackCreated, false, "la pista 1 ya estaba y vacia");
  // Y las marcas ni se escriben ni se borran: la mejor forma de no perderlas.
  assert.deepEqual(llamadas.filter((linea) => /MarkInOut/u.test(linea)), []);
  assert.equal(resultado.marksRestored, true);
});

test("H6 · si el punto de inserción sigue al cabezal, llevarlo al sitio lo arregla", async () => {
  /**
   * La única palanca que le queda al plugin, y por qué es ésta y no las marcas.
   *
   * Está medido que Resolve pega el bloque **por delante** del sitio pedido. Desplazar el SRT sólo
   * empuja hacia delante —no existen los tiempos negativos—, así que hace falta algo que traiga el
   * punto de inserción hacia atrás. Las marcas In/Out lo harían, pero son trabajo del usuario y él
   * decidió que no se tocan en ningún caso; el cabezal no es trabajo de nadie, se lee y se escribe
   * con llamadas que funcionan, y se devuelve donde estaba al terminar.
   */
  const { resultado, pistas, llamadas, marcasActuales, cabezalActual } = await colocar({
    hipotesis: "cabezal",
    cabezalInicial: "03:19:50:00",
    cuesExistentes: 481,
    marcasIniciales: { video: { in: MARCA_IN, out: MARCA_OUT }, audio: { in: MARCA_IN, out: MARCA_OUT } }
  });

  assert.equal(resultado.placed, true, "con el cabezal en el sitio, el bloque cae donde va");
  assert.equal(resultado.deltaFrames, 0);
  assert.ok(llamadas.some((linea) => linea === "SetCurrentTimecode(03:18:30:17)"), `${llamadas.join(" | ")}`);
  // Y el cabezal vuelve donde estaba: se movió prestado, no se quedó.
  assert.equal(cabezalActual(), "03:19:50:00");
  assert.ok(pistas[0]!.length >= 481, "ni un cue suyo perdido");
});

test("H2 · si inserta en el punto Out, ya no hay nada que hacer, y se dice sin tocar las marcas", async () => {
  /**
   * Esta prueba ha cambiado de bando tres veces y ésta es la definitiva, porque la decisión ya no es
   * técnica sino del usuario.
   *
   * Antes se corregía moviendo las marcas. Luego se prohibió, al medirse que `ClearMarkInOut` lanza
   * y que por tanto devolverlas podía fallar. Luego se afinó a moverlas sólo cuando devolverlas no
   * exigía borrarlas. Y el usuario lo zanjó: **las marcas se quedan donde las dejó, en todos los
   * casos**, y siguen siendo la referencia de qué tramo se transcribe.
   *
   * Así que si el punto de inserción resultara depender de las marcas, el plugin no puede acertar.
   * Lo que se exige entonces no es acertar sino no mentir: que lo intente con la palanca que sí
   * tiene, que retire lo que dejó mal puesto y que no roce una marca.
   */
  const { resultado, pistas, llamadas, marcasActuales } = await colocar({
    hipotesis: "punto-out",
    cuesExistentes: 481,
    marcasIniciales: { video: { in: MARCA_IN, out: MARCA_OUT }, audio: { in: MARCA_IN, out: MARCA_OUT } }
  });

  assert.equal(resultado.placed, false, "no se puede acertar, y no se puede fingir que sí");
  assert.equal(pistas[0]!.length, 481, "los 481 suyos, ni uno más ni uno menos");
  assert.deepEqual(marcasActuales(), { video: { in: MARCA_IN, out: MARCA_OUT }, audio: { in: MARCA_IN, out: MARCA_OUT } });
  assert.equal(resultado.marksRestored, true);
  assert.ok(
    !llamadas.some((linea) => linea.startsWith("SetMarkInOut") || linea.startsWith("ClearMarkInOut")),
    `ninguna marca puede tocarse: ${llamadas.join(" | ")}`
  );
});

test("H5 · el caso medido: Resolve inserta al final de la timeline, y se comprueba con el cabezal", async () => {
  /**
   * Los números exactos del 17 de agosto de 2026, leídos del registro del plugin.
   *
   * La timeline acaba en el fotograma 287315 y el bloque cayó en el **287316**: uno más. Es
   * `AppendToTimeline` haciendo literalmente lo que dice su nombre, y está 1459 fotogramas **por
   * delante** del sitio pedido (285857).
   *
   * Aquí se simula que el cabezal **no** mueve ese punto, que es lo que ocurre si de verdad es el
   * final de la timeline. Lo que se exige no es acertar —no se puede— sino que el experimento se
   * haga de verdad, que la conclusión salga de él, que no quede ni un cue suelto, que el cabezal
   * vuelva a su sitio y que no se roce una marca.
   */
  const FIN_DE_TIMELINE = 287_316;
  const { resultado, pistas, llamadas, marcasActuales, cabezalActual } = await colocar({
    hipotesis: "fijo",
    puntoFijo: FIN_DE_TIMELINE,
    cabezalInicial: "03:19:50:00",
    cuesExistentes: 481,
    marcasIniciales: { video: { in: MARCA_IN, out: MARCA_OUT }, audio: { in: MARCA_IN, out: MARCA_OUT } }
  });

  assert.equal(resultado.placed, false, "no se puede acertar, y no se puede fingir que sí");
  assert.equal(resultado.landedFrame, FIN_DE_TIMELINE);
  assert.equal(resultado.deltaFrames, FIN_DE_TIMELINE - MARCA_IN, "1459 fotogramas por delante");
  // El experimento se hace: se lleva el cabezal al sitio y se vuelve a medir.
  assert.ok(llamadas.some((linea) => linea === "SetCurrentTimecode(03:18:30:17)"), `${llamadas.join(" | ")}`);
  assert.equal(llamadas.filter((linea) => linea.startsWith("AppendToTimeline")).length, 2, "dos intentos, no más");
  // Y la conclusión sale de ese experimento, no de suponerlo.
  assert.match(resultado.placementIssue, /no depende del cabezal/u);
  // Nada suelto, el cabezal donde estaba y las marcas sin rozar.
  assert.equal(pistas[0]!.length, 481, "los 481 suyos, ni uno más ni uno menos");
  assert.equal(cabezalActual(), "03:19:50:00");
  assert.deepEqual(marcasActuales(), { video: { in: MARCA_IN, out: MARCA_OUT }, audio: { in: MARCA_IN, out: MARCA_OUT } });
  assert.ok(
    !llamadas.some((linea) => linea.startsWith("SetMarkInOut") || linea.startsWith("ClearMarkInOut")),
    `ninguna marca puede tocarse: ${llamadas.join(" | ")}`
  );
});

test("si el cabezal no se deja llevar, se dice y no se insiste", async () => {
  // El valor de retorno de Resolve no vale como prueba —ya se midió con las marcas—, así que lo que
  // decide es releer el cabezal. Si no llegó al sitio, no hay experimento que hacer.
  const { resultado, llamadas } = await colocar({
    hipotesis: "fijo",
    puntoFijo: 287_316,
    cabezalNoSeDeja: true,
    cuesExistentes: 481,
    marcasIniciales: { video: { in: MARCA_IN, out: MARCA_OUT }, audio: { in: MARCA_IN, out: MARCA_OUT } }
  });

  assert.equal(resultado.placed, false);
  assert.match(resultado.placementIssue, /no se dejó llevar/u);
  assert.equal(llamadas.filter((linea) => linea.startsWith("AppendToTimeline")).length, 1, "no se repite a ciegas");
});

test("H3 · si «append» significa el final de la pista, el corregido es el propio SRT", async () => {
  // En una pista vacía el final de la pista es cero, así que el bloque cae al principio de la
  // timeline y lo que hay que empujar es el archivo. Es el caso que el SRT absoluto resolvía por
  // accidente, y aquí se resuelve midiendo en vez de por accidente.
  const { resultado, pistas, desplazamientosPedidos } = await colocar({
    hipotesis: "final-de-pista",
    // Pista 1 vacía: es el único caso en que la colocación llega a ocurrir, porque Resolve
    // ignora `trackIndex` y siempre usa la primera. Con cues del usuario delante se rehúsa.
    cuesExistentes: 0,
    marcasIniciales: { video: { in: MARCA_IN, out: MARCA_OUT }, audio: { in: MARCA_IN, out: MARCA_OUT } }
  });

  assert.equal(resultado.placed, true);
  assert.equal(pistas[0]![0]!.start, PRIMER_CUE_ESPERADO);
  assert.equal(desplazamientosPedidos.length, 1);
  // El desplazamiento pedido es el tramo entero, con la tasa exacta: 285857 fotogramas.
  assert.equal(desplazamientosPedidos[0], 11_922_619);
  // Sin cues previos, la pista queda con lo colocado y nada mas.
});

test("H4 · con un punto de inserción fijo por delante del sitio pedido, no se deja basura y se dice", async () => {
  // Es lo que describe el foro de Blackmagic: con un destino de pista de vídeo activo, los
  // subtítulos caen donde termina esa pista y ni startFrame ni recordFrame cuentan. Si ese punto
  // está POR DELANTE del sitio pedido no hay SRT posible —los tiempos negativos no existen— y lo
  // único honesto es retirarlo y explicarlo.
  const { resultado, pistas, llamadas } = await colocar({
    hipotesis: "fijo",
    puntoFijo: 573_173,
    // Pista 1 vacía: es el único caso en que la colocación llega a ocurrir, porque Resolve
    // ignora `trackIndex` y siempre usa la primera. Con cues del usuario delante se rehúsa.
    cuesExistentes: 0,
    marcasIniciales: { video: { in: MARCA_IN, out: MARCA_OUT }, audio: { in: MARCA_IN, out: MARCA_OUT } }
  });

  assert.equal(resultado.placed, false);
  assert.equal(pistas[0]!.length, 0, "no puede quedar ni un cue mal puesto");
  assert.match(resultado.placementIssue, /573179 en vez del 285857/u);
  // Y dice POR QUÉ no hay corrección posible, que es lo que convierte un «falló» en un diagnóstico:
  // se llevó el cabezal al sitio, el punto de inserción no se movió, y entonces no queda palanca.
  assert.ok(llamadas.some((linea) => linea.startsWith("SetCurrentTimecode")), "hay que intentarlo antes de decirlo");
  assert.match(resultado.placementIssue, /no depende del cabezal/u);
  assert.match(resultado.placementIssue, /Se han quitado/u);
  assert.equal(resultado.marksRestored, true);
  assert.deepEqual(llamadas.filter((linea) => /Mark/u.test(linea)), [], "ninguna marca puede tocarse");
});

test("H4 · con el punto fijo por DETRÁS, el desplazamiento del SRT lo arregla igual", async () => {
  // La otra mitad del caso del foro: si el contenido de la pista de vídeo termina antes del tramo
  // marcado, el punto de inserción queda por detrás y empujar el archivo sí alcanza. El algoritmo no
  // necesita saber cuál de las dos mitades está viviendo: mide y corrige.
  const { resultado, pistas, desplazamientosPedidos } = await colocar({
    hipotesis: "fijo",
    puntoFijo: 100_000,
    marcasIniciales: { audio: { in: MARCA_IN, out: MARCA_OUT } }
  });

  assert.equal(resultado.placed, true);
  assert.equal(pistas[0]![0]!.start, PRIMER_CUE_ESPERADO);
  assert.equal(desplazamientosPedidos.length, 1);
  // 285857 - 100000 = 185857 fotogramas a 24000/1001.
  assert.equal(desplazamientosPedidos[0], 7_751_786, "el hueco entre el punto fijo y el objetivo");
});

test("sin marcas previas, el plugin no inventa ninguna", async () => {
  // Antes ponía marcas donde no había para forzar el punto de inserción, y luego intentaba quitarlas
  // con una llamada que en el equipo real falla —`ClearMarkInOut` devolvió `false` el 16 de agosto—.
  // El desenlace era dejarle al usuario unas marcas que él nunca hizo y que el plugin no sabe quitar.
  const { llamadas, marcasActuales } = await colocar({ hipotesis: "punto-in", marcasIniciales: {} });

  assert.deepEqual(marcasActuales(), {}, "no había marcas y no puede haberlas después");
  assert.ok(
    !llamadas.some((linea) => linea.startsWith("SetMarkInOut")),
    `no se escriben marcas que el usuario no puso: ${llamadas.join(" | ")}`
  );
});

test("si el puente no sabe dar un SRT desplazado, se retira lo colocado y se explica", async () => {
  const { resultado, pistas } = await colocar({
    hipotesis: "final-de-pista",
    sinDesplazador: true,
    marcasIniciales: { audio: { in: MARCA_IN, out: MARCA_OUT } }
  });

  assert.equal(resultado.placed, false);
  assert.equal(pistas[0]!.length, 0, "lo mal colocado se retira igual");
  assert.match(resultado.placementIssue, /No hay forma de pedirle a Sincro Studio un SRT desplazado/u);
});

test("con una pista de subtítulos vacía se usa ésa y no se crea ninguna", async () => {
  // Crear una pista por cada transcripción sería ensuciar la timeline sin motivo.
  const { resultado, pistas } = await colocar({
    hipotesis: "punto-in",
    marcasIniciales: { audio: { in: MARCA_IN, out: MARCA_OUT } }
  });
  assert.equal(resultado.trackIndex, 1);
  assert.equal(resultado.trackCreated, false);
  assert.equal(pistas.length, 1);
  assert.equal(resultado.placed, true);
});

test("si Resolve no dice dónde quedaron, no se retiran: podrían estar bien", async () => {
  // No poder MEDIR no es lo mismo que estar mal colocado, y la diferencia decide si se borra el
  // trabajo recién hecho. Con `GetStart()` mudo, los cues pueden estar perfectamente puestos.
  const falso = crearResolveFalso({ hipotesis: "punto-in", marcasIniciales: { audio: { in: MARCA_IN, out: MARCA_OUT } } });
  const original = falso.contexto.timeline.GetItemListInTrack;
  falso.contexto.timeline.GetItemListInTrack = async (tipo: string, indice: number) => {
    const items = await original(tipo, indice);
    return items.map((item) => ({ ...item, GetStart: async () => undefined as unknown as number }));
  };
  const { log } = crearRegistro();
  const resultado = await createSubtitlePlacer(log).colocarSrt(falso.contexto, {
    srtAbsoluto: "absoluto.srt",
    srtRelativo: "relativo.srt",
    primerCueMs: PRIMER_CUE_MS,
    placement: {
      frameRate: FRAME_RATE, startFrame: 0, endFrame: 288_000, startFrameCrudo: "0", endFrameCrudo: "288000",
      offsetFrames: MARCA_IN, targetFrame: MARCA_IN, targetFrameInterpretacion: "coinciden",
      targetFrameAmbiguo: false, rangeSource: "in-out", rangeDurationFrames: MARCA_OUT - MARCA_IN + 1
    },
    pedirSrtDesplazado: async () => null
  });

  assert.equal(resultado.placed, false, "no se puede cantar victoria sin comprobarlo");
  assert.match(resultado.placementIssue, /no dijo en qué fotograma quedaron/u);
  assert.match(resultado.placementIssue, /No se han retirado/u);
  assert.equal(falso.pistas[0]!.length, 4, "y no se borra nada");
});

test("con cues del usuario en la pista se coloca igual, y se retira sólo lo nuestro", async () => {
  // Decisión del usuario, tomada con el caso delante: va subtitulando varias cosas seguidas en la
  // misma pista, así que exigir una pista vacía era negarle su forma de trabajar. Y tiene deshacer:
  // si algo cae encima de lo suyo, Ctrl+Z.
  //
  // Lo que hace seguro colocar ahí no es que la pista esté vacía sino **poder retirar sólo lo
  // nuestro**, comparando una foto por identidad de antes con otra de después.
  const { resultado, pistas } = await colocar({
    hipotesis: "punto-in",
    cuesExistentes: 481,
    marcasIniciales: { video: { in: MARCA_IN, out: MARCA_OUT }, audio: { in: MARCA_IN, out: MARCA_OUT } }
  });

  // No se para por tener cues delante: ése era el segundo portón, y sobrevivió a relajar el primero.
  assert.doesNotMatch(resultado.placementIssue ?? "", /dejó de estar vacía/u);
  assert.doesNotMatch(resultado.placementIssue ?? "", /no se coloca nada más/u);
  // Y los 481 del usuario siguen ahí: lo que se añada se cuenta aparte.
  assert.ok(pistas[0]!.length >= 481, "no puede perderse ni un cue suyo");
});

test("con cues del usuario delante, se mide dónde cayó LO NUESTRO y no el primero de la pista", async () => {
  /**
   * La regresión que le costó una vuelta entera, y la más cara de todas: **una colocación correcta
   * dada por mala y retirada**.
   *
   * Medir era `Math.min` sobre los elementos de la pista. Con la pista obligatoriamente vacía eso
   * era exactamente «lo que acabamos de poner», así que la prueba anterior pasaba. Al permitir
   * colocar sobre el trabajo del usuario, el mínimo pasó a ser **su primer cue**: 481 suyos
   * empezando en el fotograma 356 daban un veredicto de «cayó 285.501 fotogramas antes» sobre un
   * subtítulo que estaba en su sitio, y el plugin lo borraba. Desde su lado: «no importó nada».
   *
   * Aquí los cues del usuario empiezan en 0 —muy por delante del objetivo— justamente para que un
   * mínimo sobre la pista entera no pueda dar el número correcto ni por casualidad.
   */
  const { resultado, pistas, llamadas } = await colocar({
    hipotesis: "punto-in",
    cuesExistentes: 481,
    marcasIniciales: { video: { in: MARCA_IN, out: MARCA_OUT }, audio: { in: MARCA_IN, out: MARCA_OUT } }
  });

  assert.equal(resultado.placed, true, "cayó donde se pidió: tiene que darse por buena");
  assert.equal(resultado.placementIssue, "");
  assert.equal(resultado.deltaFrames, 0, "el desfase se mide contra lo nuestro, no contra el cue 0 del usuario");
  assert.equal(resultado.landedFrame, MARCA_IN);
  // Lo que de verdad se le rompía: no se retira nada de una colocación buena.
  assert.equal(resultado.removedMisplaced, 0);
  assert.deepEqual(llamadas.filter((linea) => linea.startsWith("DeleteClips")), []);
  assert.equal(pistas[0]!.length, 481 + 4, "sus 481 más los 4 nuestros");
});
