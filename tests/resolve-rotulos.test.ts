import fs from "node:fs";
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require_ = createRequire(import.meta.url);
const rotulos = require_("../plugins/shared/nle-rotulos.cjs") as {
  createTitlePlacer(registro: unknown): {
    colocarRotulos(contexto: unknown, peticion: unknown): Promise<Resultado>;
    retirarLoNuestro(timeline: unknown, opciones: { motivo: string }): Promise<unknown>;
  };
  clipInfoDeRotulo(plantilla: unknown, trackIndex: number, recordFrame: number): Record<string, unknown>;
  fotogramaDelCue(cue: { startMs: number }, inicio: number, frameRate: number): number;
  pareceNuestra(nombre: string): boolean;
  NOMBRE_DE_LA_PISTA: string;
  LOTE_DE_ROTULOS: number;
};

type Resultado = {
  ok: boolean;
  colocados: number;
  escritos: number;
  motivo?: string;
  pista?: number;
  origenDeLaPlantilla?: string;
  retiradosAntes?: number;
  fallos?: string[];
  primerFotograma?: number | null;
};

/** Cómo se comporta el doble de Resolve. Cada opción es un fallo real que hay que poder sobrevivir. */
type Comportamiento = {
  /** Fotogramas que Resolve suma a lo pedido. El caso `0` es el bueno; cualquier otro es la sonda. */
  desvio?: number;
  /** Cada clip nuevo empuja a los anteriores esta cantidad: es lo que hace un INSERT con ripple. */
  ripplePorClip?: number;
  /** El lote número N entra a medias, con esta cantidad de clips en vez de los pedidos. */
  loteACojear?: { indice: number; entran: number };
  /** Colocar hace crecer también una pista que no es la nuestra. */
  ensuciaPistaAjena?: boolean;
  /** No hay ningún Text+ del que sacar plantilla. */
  sinPlantilla?: boolean;
  /** Hay Text+ en la timeline, pero Resolve no les da origen en el Media Pool. Es el caso REAL. */
  plantillaSinOrigen?: boolean;
  /** El texto no se queda escrito al releerlo. */
  textoNoPega?: boolean;
  /**
   * El caso peligroso: el puente entrega un envoltorio NUEVO en cada llamada y la asignación se
   * queda en ese objeto, sin llegar a Fusion. Releer sobre el mismo objeto coincide siempre.
   */
  escrituraFantasma?: boolean;
  /** El puente no entrega la herramienta, pero `comp.Execute` sí escribe dentro de Fusion. */
  guionFunciona?: boolean;
  /** `Execute` falla empaquetando la vuelta, y sólo entra por la vía del archivo (`RunScript`). */
  soloPorArchivo?: boolean;
  /** La plantilla no trae Text+ dentro: o vacia, o con otras herramientas. */
  plantillaSinTexto?: "vacia" | "otrasHerramientas";
  /** `SetTrackName` no pega el nombre. */
  nombreNoPega?: boolean;
};

type ClipFalso = {
  inicio: number;
  fin: number;
  texto: string;
  esRotulo: boolean;
  GetStart(): Promise<number>;
  GetEnd(): Promise<number>;
  GetName(): Promise<string>;
  GetMediaPoolItem(): Promise<unknown>;
  GetFusionCompByIndex(indice: number): Promise<unknown>;
};

type Mundo = {
  contexto: { timeline: unknown; mediaPool: unknown };
  pistas: ClipFalso[][];
  nombres: string[];
  lineas: string[];
  clipInfosVistos: Record<string, unknown>[];
  ordenDeFusion: string[];
  textos(): string[];
  cabezalMovidoA(): unknown;
  bloqueos: string[];
};

/** Un doble de Resolve entero: timeline con pistas de vídeo, media pool, y clips con Fusion dentro. */
function crearMundo(comportamiento: Comportamiento = {}): Mundo {
  const lineas: string[] = [];
  const clipInfosVistos: Record<string, unknown>[] = [];
  const ordenDeFusion: string[] = [];
  let lotesVistos = 0;

  const plantilla = { GetName: async () => "Text+ plantilla" };

  function crearClip(inicio: number, fin: number, nombre: string, esRotulo: boolean): ClipFalso {
    const clip: ClipFalso = {
      inicio,
      fin,
      texto: "",
      esRotulo,
      GetStart: async () => clip.inicio,
      GetEnd: async () => clip.fin,
      GetName: async () => nombre,
      GetMediaPoolItem: async () => (esRotulo && !comportamiento.plantillaSinOrigen ? plantilla : null),
      GetFusionCompByIndex: async () => (esRotulo ? comp(clip) : null)
    };
    return clip;
  }

  /** La composición de Fusion del rótulo, con su herramienta de texto detrás de una PROPIEDAD. */
  /** Los datos que la composición guarda, que es por donde vuelve la relectura del guion. */
  const datos = new Map<string, unknown>();
  function comp(clip: ClipFalso) {
    /** Saca el literal de Lua del guion y lo escribe, como haría Fusion de verdad. */
    const aplicarGuion = (guion: string) => {
      if (!comportamiento.guionFunciona && !comportamiento.soloPorArchivo) return false;
      const entre = /StyledText = \[(=*)\[([\s\S]*?)\]\1\]/u.exec(guion);
      if (!entre) return false;
      clip.texto = entre[2]!;
      datos.set("SincroTextoLeido", clip.texto);
      return true;
    };
    const herramienta = {
      // Igual que en la máquina real: `SetInput` NO existe; la entrada es una propiedad.
      GetInput: async (clave: string) => (clave === "StyledText" ? clip.texto : null),
      UpdateWordAnimation: async () => true
    };
    Object.defineProperty(herramienta, "StyledText", {
      get: () => clip.texto,
      set: (valor: string) => { if (!comportamiento.textoNoPega) clip.texto = valor; },
      configurable: true
    });
    const vacia = comportamiento.plantillaSinTexto === "vacia";
    const otras = comportamiento.plantillaSinTexto === "otrasHerramientas";
    return {
      FindTool: async () => null,
      // El filtro se honra: sin esto el doble devolvía el MediaOut como si fuera el Text+.
      GetToolList: async (_seleccionadas?: boolean, filtro?: string) => {
        if (vacia) return {};
        if (otras) {
          return filtro === "TextPlus"
            ? {}
            : { 1: { GetAttrs: async () => ({ TOOLS_RegID: "MediaOut", TOOLS_Name: "MediaOut1" }) } };
        }
        return filtro === "TextPlus" ? { 1: herramienta } : { 1: herramienta };
      },
      FindToolByID: async (id: string) => {
        if (id !== "TextPlus" || vacia || otras) return null;
        // Envoltorio nuevo en cada llamada: lo que se le asigne no sobrevive a volver a pedirlo.
        return comportamiento.escrituraFantasma ? { GetInput: async () => null } : herramienta;
      },
      /**
       * `Execute` mete el guion DENTRO de Fusion: ahí no hay puente y la herramienta es local. El
       * doble lo simula sacando el literal de Lua entre corchetes largos y escribiéndolo.
       */
      // Los datos de la composición: por ahí vuelve la relectura cuando el puente no da la herramienta.
      SetData: async (clave: string, valor: unknown) => { datos.set(clave, valor); return true; },
      GetData: async (clave: string) => datos.get(clave),
      // Las dos vías por ruta: no marshalan cadena, y son las que quedan si `Execute` falla.
      RunScript: async (ruta: string) => aplicarGuion(fs.readFileSync(ruta, "utf8")),
      ExecuteFile: async (ruta: string) => aplicarGuion(fs.readFileSync(ruta, "utf8")),
      Execute: async (guion: string) => {
        if (comportamiento.soloPorArchivo) throw new Error("Execute: Parse - Unknown object type");
        if (!comportamiento.guionFunciona) return false;
        const entre = /StyledText = \[(=*)\[([\s\S]*?)\]\1\]/u.exec(guion);
        if (!entre) return false;
        clip.texto = entre[2]!;
        // El guion de verdad relee y deja el valor guardado con SetData; el doble hace lo mismo.
        datos.set("SincroTextoLeido", clip.texto);
        return true;
      },
      Lock: async () => { ordenDeFusion.push("Lock"); return true; },
      Unlock: async () => { ordenDeFusion.push("Unlock"); return true; },
      StartUndo: async () => { ordenDeFusion.push("StartUndo"); return true; },
      EndUndo: async () => { ordenDeFusion.push("EndUndo"); return true; },
      UpdateViews: async () => { ordenDeFusion.push("UpdateViews"); return true; }
    };
  }

  // Pista 1: el montaje del usuario. Pista 2: un Text+ suyo, que sirve de plantilla.
  const pistas: ClipFalso[][] = [
    [crearClip(1_000, 2_000, "C3823.MP4", false)],
    comportamiento.sinPlantilla ? [] : [crearClip(1_200, 1_320, "Text+", true)]
  ];
  const nombres = ["Video 1", "Video 2"];

  let cabezal: unknown = null;
  const bloqueos: string[] = [];
  const timeline = {
    GetStartFrame: async () => 0,
    SetCurrentTimecode: async (donde: unknown) => { cabezal = donde; return true; },
    GetIsTrackLocked: async () => false,
    SetTrackLock: async (_t: string, i: number, v: boolean) => { bloqueos.push(`${i}:${v}`); return true; },
    GetTrackCount: async (tipo: string) => (tipo === "video" ? pistas.length : 0),
    GetItemListInTrack: async (tipo: string, indice: number) =>
      (tipo === "video" ? [...(pistas[indice - 1] ?? [])] : []),
    GetTrackName: async (_tipo: string, indice: number) => nombres[indice - 1] ?? "",
    SetTrackName: async (_tipo: string, indice: number, nombre: string) => {
      if (comportamiento.nombreNoPega) return false;
      nombres[indice - 1] = nombre;
      return true;
    },
    AddTrack: async () => { pistas.push([]); nombres.push(`Video ${pistas.length}`); return true; },
    DeleteTrack: async (_tipo: string, indice: number) => {
      pistas.splice(indice - 1, 1);
      nombres.splice(indice - 1, 1);
      return true;
    },
    DeleteClips: async (items: ClipFalso[]) => {
      for (const pista of pistas) {
        for (const item of items) {
          const donde = pista.indexOf(item);
          if (donde >= 0) pista.splice(donde, 1);
        }
      }
      return true;
    }
  };

  const mediaPool = {
    GetRootFolder: async () => ({
      GetClipList: async () => [],
      GetSubFolderList: async () => []
    }),
    AppendToTimeline: async (lote: Record<string, unknown>[]) => {
      lotesVistos += 1;
      clipInfosVistos.push(...lote);
      const cojea = comportamiento.loteACojear?.indice === lotesVistos;
      const cuantos = cojea ? comportamiento.loteACojear!.entran : lote.length;
      for (let i = 0; i < cuantos; i += 1) {
        const clipInfo = lote[i]!;
        const pista = pistas[(clipInfo.trackIndex as number) - 1];
        if (!pista) continue;
        const donde = (clipInfo.recordFrame as number) + (comportamiento.desvio ?? 0);
        // Un INSERT con ripple empuja a todo lo que ya estaba en la pista.
        if (comportamiento.ripplePorClip) {
          for (const previo of pista) {
            previo.inicio += comportamiento.ripplePorClip;
            previo.fin += comportamiento.ripplePorClip;
          }
        }
        pista.push(crearClip(donde, donde + 120, "Text+", true));
        if (comportamiento.ensuciaPistaAjena) {
          pistas[0]!.push(crearClip(9_000, 9_100, "intruso", false));
        }
      }
      return cuantos > 0 ? {} : false;
    }
  };

  return {
    contexto: { timeline, mediaPool },
    pistas,
    nombres,
    lineas,
    clipInfosVistos,
    ordenDeFusion,
    cabezalMovidoA: () => cabezal,
    bloqueos,
    textos: () => pistas.flat().filter((clip) => clip.esRotulo && clip.texto !== "").map((clip) => clip.texto)
  };

  function anotar(nivel: string, mensaje: unknown, detalle?: unknown) {
    lineas.push(`${nivel} ${String(mensaje)}${detalle === undefined ? "" : ` ${JSON.stringify(detalle)}`}`);
  }
  // `anotar` se usa desde el registro que se inyecta abajo; queda declarada por elevación.
}

/** El registro que el motor exige. Sin él no hay diagnóstico, así que el motor no trae uno por defecto. */
function registroQueApunta(lineas: string[]) {
  const escribir = (nivel: string) => (mensaje: unknown, detalle?: unknown) => {
    lineas.push(`${nivel} ${String(mensaje)}${detalle === undefined ? "" : ` ${JSON.stringify(detalle)}`}`);
  };
  return { info: escribir("INFO"), error: escribir("ERROR"), warn: escribir("WARN") };
}

function cuesDePrueba(cuantos: number) {
  return Array.from({ length: cuantos }, (_, i) => ({
    startMs: i * 2_000,
    endMs: i * 2_000 + 1_500,
    text: `cue ${i + 1}`
  }));
}

async function colocar(cuantosCues: number, comportamiento: Comportamiento = {}) {
  const mundo = crearMundo(comportamiento);
  const motor = rotulos.createTitlePlacer(registroQueApunta(mundo.lineas));
  const avisos: string[] = [];
  const resultado = await motor.colocarRotulos(mundo.contexto, {
    cues: cuesDePrueba(cuantosCues),
    frameRate: 24,
    avisar: (_fraccion: number, texto: string) => avisos.push(texto)
  });
  return { ...mundo, resultado, avisos, motor };
}

test("camino feliz: los rótulos caen en su fotograma, en una pista nueva nuestra, y con su texto", async () => {
  const { resultado, pistas, nombres, textos, avisos } = await colocar(5);

  assert.equal(resultado.ok, true, resultado.motivo ?? "");
  assert.equal(resultado.colocados, 5, "los cinco cues son cinco rótulos");
  assert.equal(resultado.escritos, 5, "y los cinco llevan su texto");
  assert.equal(nombres.at(-1), rotulos.NOMBRE_DE_LA_PISTA, "la pista lleva nuestro nombre, que es lo que permite retirarla");
  assert.equal(pistas[0]!.length, 1, "el montaje del usuario sigue con su único clip");
  assert.deepEqual(textos(), ["cue 1", "cue 2", "cue 3", "cue 4", "cue 5"]);
  assert.ok(avisos.length > 0, "y se va avisando, que si no el panel parece colgado");
});

test("el clipInfo lleva la duración de cada cue, y los huecos cortos se cierran", async () => {
  /**
   * **Rectificado el 20 de agosto de 2026 leyendo el `autosubs_core.lua`.**
   *
   * La regla anterior decía «nunca mandar rango», extrapolando del SIGABRT de D-056. Pero aquel se
   * midió con un clipInfo de **subtítulo**; lo que AutoSubs manda —y lleva años en producción— es un
   * clip de **vídeo** con plantilla, `startFrame = 0` y `endFrame` = duración. Generalizar de uno a
   * otro fue una extrapolación mía, no una medición.
   *
   * Y sin rango cada rótulo dura lo que dure la plantilla —cinco segundos— y se pisan unos a otros:
   * el rango ES la duración de cada subtítulo.
   */
  const { clipInfosVistos } = await colocar(4);
  assert.ok(clipInfosVistos.length >= 4, "hubo clipInfos que mirar");
  for (const clipInfo of clipInfosVistos) {
    assert.equal(clipInfo.startFrame, 0, "la fuente se lee desde su primer fotograma");
    assert.ok(Number(clipInfo.endFrame) > 0, "y hasta la duración del cue, no hasta la de la plantilla");
    assert.equal(clipInfo.mediaType, 1, "como clip de vídeo, que es lo que hace que recordFrame mande");
  }

  /**
   * Los cues de prueba van cada 2 s y duran 1,5 s: quedan 0,5 s de hueco, menos del segundo que
   * AutoSubs usa de umbral, así que el rótulo se estira hasta pegarse al siguiente. Sin esto, entre
   * cue y cue aparece un parpadeo de rótulo que entra y sale.
   */
  const primero = Number(clipInfosVistos[0]!.endFrame);
  assert.equal(primero, 49, "1,5 s son 36 fotogramas a 24 fps, más los 12 del hueco y el de pegado");
});

test("SONDA · si el primer rótulo cae fuera de sitio, se retira y NO se coloca ninguno más", async () => {
  /**
   * Que `AppendToTimeline` con `recordFrame` coloque un clip de vídeo donde se le pide está leído de
   * AutoSubs y **nunca se había llamado desde este puente**. Con un rótulo mal puesto se para a
   * tiempo; con quinientos, ya es el destrozo. Por eso el primero es la sonda.
   */
  const { resultado, pistas, lineas } = await colocar(20, { desvio: 40 });

  assert.equal(resultado.ok, false);
  assert.equal(resultado.colocados, 0, "no queda ninguno colocado");
  assert.match(resultado.motivo!, /40 fotograma/u, "y se dice cuánto se desvió, no «algo falló»");
  assert.equal(pistas.length, 2, "la pista que creamos se retira: la timeline queda como estaba");
  assert.ok(lineas.some((linea) => linea.includes("dónde cayó el primer rótulo")), "la medición queda escrita");
});

test("SONDA · si el segundo rótulo mueve al primero, esto ripplea y se retira todo", async () => {
  /**
   * La diferencia entre colocar y ripplear, que es la que le movió el montaje un minuto a la derecha
   * en la prueba de concepto anterior (D-058) y que él describió como «los subtítulos salen un minuto
   * antes que el audio».
   */
  const { resultado, pistas } = await colocar(10, { ripplePorClip: 30 });

  assert.equal(resultado.ok, false);
  assert.equal(resultado.colocados, 0);
  assert.match(resultado.motivo!, /empuja en vez de colocar/u, "se dice qué pasó, en palabras");
  assert.equal(pistas.length, 2, "y no queda pista nuestra");
});

test("si colocar hace crecer una pista que no es la nuestra, se para en el primer rótulo", async () => {
  const { resultado } = await colocar(30, { ensuciaPistaAjena: true });

  assert.equal(resultado.ok, false);
  assert.equal(resultado.colocados, 0);
  assert.match(resultado.motivo!, /movió algo que no era nuestro/u);
});

test("un lote que no entra entero retira TODA la tanda, no deja media puesta", async () => {
  /**
   * `AppendToTimeline` ya devolvió un elemento mientras la pista subía dieciséis: su valor de retorno
   * no dice cuántos entraron. Se cuenta releyendo, y media tanda es peor que ninguna, porque el
   * usuario no puede saber cuál falta.
   */
  const cuantos = rotulos.LOTE_DE_ROTULOS + 10;
  const { resultado, pistas } = await colocar(cuantos, { loteACojear: { indice: 3, entran: 2 } });

  assert.equal(resultado.ok, false);
  assert.equal(resultado.colocados, 0);
  assert.match(resultado.motivo!, /no entró entero/u);
  assert.equal(pistas.length, 2, "y la pista de rótulos se va con ellos");
});

test("sin un Text+ del que sacar plantilla, no se toca la timeline y se dice qué falta", async () => {
  const { resultado, pistas, nombres } = await colocar(6, { sinPlantilla: true });

  assert.equal(resultado.ok, false);
  assert.equal(resultado.colocados, 0);
  /**
   * El 20 de agosto de 2026 se midió por qué esto falla de verdad: un Text+ arrastrado a una pista
   * **no tiene `MediaPoolItem`**, así que no se puede repetir. La plantilla tiene que ser un clip del
   * Media Pool, y el mensaje tiene que decir cómo se crea, no «arrastra un Text+» —que es lo que el
   * usuario ya había hecho cuando el panel se lo pidió—.
   */
  assert.ok(resultado.motivo!.includes("New Fusion Composition"), "se dice cómo se crea la plantilla");
  assert.ok(!resultado.motivo!.includes("Arrastra uno a una pista"), "y no se le pide lo que ya hizo");
  assert.equal(pistas.length, 2, "y ni siquiera se crea la pista");
  assert.ok(!nombres.includes(rotulos.NOMBRE_DE_LA_PISTA));
});

test("si hay Text+ pero sin origen en el Media Pool, NO se le pide arrastrar otro", async () => {
  /**
   * El caso real, medido el 20 de agosto de 2026: el usuario tenía un Text+ en la pista 3 y el panel
   * le dijo «arrastra un Text+ a una pista de vídeo». Ya lo había hecho. El fallo era otro —un Text+
   * arrastrado no tiene `MediaPoolItem`, así que no se puede repetir— y el mensaje no los distinguía.
   *
   * Pedirle dos veces lo que ya hizo es peor que no decirle nada: le hace dudar de que lo hiciera bien.
   */
  const { resultado, pistas } = await colocar(6, { plantillaSinOrigen: true });

  assert.equal(resultado.ok, false);
  assert.ok(resultado.motivo!.includes("Tienes 1 Text+"), "se reconoce que ya hay uno puesto");
  assert.ok(resultado.motivo!.includes("New Fusion Composition"), "y se dice qué hace falta de verdad");
  assert.ok(!resultado.motivo!.includes("Arrastra uno a una pista"), "sin pedirle lo que ya hizo");
  assert.equal(pistas.length, 2, "y la timeline no se toca");
});

test("repetir la pasada NO duplica: lo anterior se retira antes de colocar lo nuevo", async () => {
  /**
   * `AppendToTimeline` no falla por duplicado y ya hay precedente medido de una timeline creciendo en
   * cada repetición (D-059). Y la retirada va ANTES, no después: si fuera al final, un fallo a la
   * mitad dejaría dos tandas encima.
   */
  const mundo = crearMundo();
  const motor = rotulos.createTitlePlacer(registroQueApunta(mundo.lineas));
  const peticion = { cues: cuesDePrueba(4), frameRate: 24 };

  const primera = await motor.colocarRotulos(mundo.contexto, peticion) as Resultado;
  assert.equal(primera.colocados, 4);

  const segunda = await motor.colocarRotulos(mundo.contexto, peticion) as Resultado;
  assert.equal(segunda.ok, true, segunda.motivo ?? "");
  assert.equal(segunda.colocados, 4, "cuatro, no ocho");
  assert.equal(segunda.retiradosAntes, 4, "y se dice cuántos se retiraron de la tanda anterior");

  const nuestra = mundo.nombres.indexOf(rotulos.NOMBRE_DE_LA_PISTA);
  assert.equal(mundo.pistas[nuestra]!.length, 4, "en la pista sólo está la tanda nueva");
});

test("cada rótulo recibe SU texto: el emparejamiento va por fotograma, no por el orden de la lista", async () => {
  /**
   * La lista de una pista no tiene por qué venir ordenada, y emparejar mal aquí le pone a cada rótulo
   * el texto del vecino — que es peor que dejarlos vacíos, porque parece que funciona.
   */
  const mundo = crearMundo();
  const motor = rotulos.createTitlePlacer(registroQueApunta(mundo.lineas));
  // Los cues llegan desordenados a propósito.
  const desordenados = [
    { startMs: 6_000, endMs: 7_000, text: "el tercero" },
    { startMs: 0, endMs: 1_000, text: "el primero" },
    { startMs: 3_000, endMs: 4_000, text: "el segundo" }
  ];
  await motor.colocarRotulos(mundo.contexto, { cues: desordenados, frameRate: 24 });

  const nuestra = mundo.nombres.indexOf(rotulos.NOMBRE_DE_LA_PISTA);
  const porFotograma = [...mundo.pistas[nuestra]!].sort((a, b) => a.inicio - b.inicio);
  assert.deepEqual(porFotograma.map((clip) => clip.texto), ["el primero", "el segundo", "el tercero"]);
});

test("no se bloquea la composición: el repintado se fuerza moviendo el cabezal, como AutoSubs", async () => {
  /**
   * **Rectificado el 20 de agosto de 2026.** El `Lock`/`Unlock` por rótulo era una hipótesis mía para
   * explicar que la timeline del usuario *pareciera* desplazada tras una pasada (D-069). Leído el
   * `autosubs_core.lua` entero: en su camino de colocación no hay ni un `Lock`, ni un `StartUndo` —el
   * grep sobre sus 2333 líneas da cero—; sólo aparecen en el render de miniaturas. Lo que sí hace
   * para refrescar la vista es mover el cabezal al primer subtítulo, con el comentario literal
   * *«Force timeline refresh by jumping to the first subtitle»*.
   *
   * Y no era gratis: cinco llamadas por rótulo son 2500 de más en una tanda de quinientos.
   */
  const { ordenDeFusion, resultado, cabezalMovidoA } = await colocar(3);
  assert.equal(resultado.escritos, 3);
  assert.deepEqual(ordenDeFusion, [], "ni un Lock, ni un StartUndo: el camino de AutoSubs no los usa");
  assert.notEqual(cabezalMovidoA(), null, "el cabezal se mueve para forzar el repintado");
});

test("si el texto no se queda escrito, se cuenta como fallo y se dice cuál", async () => {
  /**
   * Un booleano de Resolve no ha probado nada en todo este proyecto: el texto se relee siempre. Y los
   * rótulos colocados NO se retiran por esto — están en su sitio y el usuario puede escribirlos a
   * mano; tirarlos sería destruir trabajo bueno por un fallo parcial.
   */
  const { resultado } = await colocar(3, { textoNoPega: true });

  assert.equal(resultado.ok, true, "colocar salió bien, que es otra cosa que escribir");
  assert.equal(resultado.colocados, 3);
  assert.equal(resultado.escritos, 0, "y ninguno lleva texto");
  assert.ok(resultado.fallos!.length > 0, "se dice cuáles fallaron");
  /**
   * Y el motivo dice que el texto **no llegó a Fusion**, que es distinto de «no se escribió». La
   * comprobación vale porque se relee sobre una herramienta pedida DE NUEVO a la composición:
   * releer sobre el mismo objeto al que se escribió coincidiría siempre, haya llegado o no.
   */
  assert.match(resultado.fallos![0]!, /no llegó a Fusion por ninguna vía/u);
});

test("el fotograma de cada cue sale de su milisegundo y del inicio de la timeline", () => {
  // A 24 fps, dos segundos son 48 fotogramas; y el inicio de la timeline no tiene por qué ser cero.
  assert.equal(rotulos.fotogramaDelCue({ startMs: 2_000 }, 0, 24), 48);
  assert.equal(rotulos.fotogramaDelCue({ startMs: 2_000 }, 7_416, 24), 7_464);
  assert.equal(rotulos.fotogramaDelCue({ startMs: 0 }, 7_416, 24), 7_416);
});

test("la plantilla se reconoce por el nombre con la manga ancha, no letra por letra", () => {
  /**
   * El nombre de fábrica lleva punto medio y tilde —«Sincro · Rótulo»— y pedirle al usuario que lo
   * teclee igual es pedirle que acierte un carácter que no está en el teclado. Un fallo ahí sale como
   * «no encontré plantilla», que es justo el mensaje que ya le hizo perder dos pasadas.
   */
  for (const bueno of ["Sincro · Rótulo", "Sincro Rotulo", "sincro rótulo", "SINCRO", "  Sincro plantilla "]) {
    assert.ok(rotulos.pareceNuestra(bueno), `debería valer: ${bueno}`);
  }
  for (const ajeno of ["C3823.MP4", "Timeline 1", "JAC.mp3", ""]) {
    assert.ok(!rotulos.pareceNuestra(ajeno), `no debería valer: ${ajeno}`);
  }
});

test("si la plantilla no trae Text+, el motivo dice QUÉ hay dentro, no sólo que falta", async () => {
  /**
   * El 20 de agosto de 2026 los dieciséis rótulos se colocaron perfectos y salieron sin texto, con
   * este motivo repetido dieciséis veces: «dentro de la composición no hay ninguna herramienta de
   * texto». Eso es una conclusión, no una medición: no distingue una plantilla vacía de una donde la
   * herramienta está con otro nombre, y obliga a gastar otra pasada para averiguarlo.
   */
  const vacia = await colocar(3, { plantillaSinTexto: "vacia" });
  assert.equal(vacia.resultado.colocados, 3, "colocar sí funciona: es escribir lo que falla");
  assert.equal(vacia.resultado.escritos, 0);
  assert.ok(vacia.resultado.fallos![0]!.includes("o está vacía"), "se dice que no devolvió herramientas");
  assert.ok(vacia.resultado.fallos![0]!.includes("página Fusion"), "y qué hacer para comprobarlo");

  const otras = await colocar(3, { plantillaSinTexto: "otrasHerramientas" });
  assert.ok(otras.resultado.fallos![0]!.includes("MediaOut1 (MediaOut)"), "y si hay otras, se enumeran");
});

test("asignar a un envoltorio nuevo NO cuenta como escribir: se relee pidiendo la herramienta otra vez", async () => {
  /**
   * La trampa que casi se cuela, cazada el 20 de agosto de 2026 escribiendo la prueba de al lado.
   *
   * Si el puente devuelve un envoltorio de JavaScript en cada llamada, `herramienta.StyledText = x`
   * seguido de leer `herramienta.StyledText` coincide **siempre**, haya llegado el texto a Fusion o
   * no. Ésa es exactamente la forma que tenía el «SE PUEDE ESCRIBIR» de D-068, así que aquel
   * resultado no probaba lo que yo dije que probaba.
   *
   * La comprobación buena es pedirle la herramienta OTRA VEZ a la composición: si el valor sobrevive
   * al viaje de ida y vuelta, está dentro de Fusion; si no, se quedó en un objeto nuestro.
   */
  const { resultado } = await colocar(3, { escrituraFantasma: true });
  assert.equal(resultado.colocados, 3, "colocar funciona igual");
  assert.equal(resultado.escritos, 0, "pero no se cuenta ni uno como escrito");
  assert.match(resultado.fallos![0]!, /no llegó a Fusion por ninguna vía/u, "y se dice exactamente eso");
});

test("si el puente no entrega la herramienta, el texto entra por comp.Execute", async () => {
  /**
   * El segundo camino, y la respuesta a la pregunta del usuario: *«¿qué va a cambiar ahora, si el
   * Text+ ya estaba?»*. Buscar mejor la herramienta sólo diagnostica mejor; si el puente no la
   * entrega, no la va a entregar por pedírsela de cuatro maneras. `comp.Execute` mete el guion
   * DENTRO de Fusion, donde el Text+ es local y el puente no estorba.
   */
  const { resultado, textos } = await colocar(3, { plantillaSinTexto: "vacia", guionFunciona: true });
  assert.equal(resultado.escritos, 3, "los tres reciben su texto por el guion");
  assert.deepEqual(textos(), ["cue 1", "cue 2", "cue 3"]);
});

test("el texto viaja al guion sin escapar nada: apóstrofos, comillas y saltos de línea", async () => {
  /**
   * Concatenar el texto entre comillas simples —como hacía la sonda— revienta con el primer
   * apóstrofo de una transcripción real, y además dejaría ejecutar Lua venido del audio. Los
   * corchetes largos de Lua se lo tragan todo tal cual, y el nivel de iguales sube si el propio
   * texto contiene el cierre.
   */
  const mundo = crearMundo({ plantillaSinTexto: "vacia", guionFunciona: true });
  const motor = rotulos.createTitlePlacer(registroQueApunta(mundo.lineas));
  const dificiles = [
    { startMs: 0, endMs: 1_000, text: "el nombre es O\u2019Brien y O'Connor" },
    { startMs: 2_000, endMs: 3_000, text: "dijo \"vale\" y se fue" },
    { startMs: 4_000, endMs: 5_000, text: "primera línea\nsegunda línea" }
  ];
  const salida = await motor.colocarRotulos(mundo.contexto, { cues: dificiles, frameRate: 24 });
  assert.equal(salida.escritos, 3, "ninguno se pierde por un carácter");
  assert.deepEqual(mundo.textos(), dificiles.map((cue) => cue.text));
});

test("si Execute falla empaquetando la vuelta, el texto entra por RunScript", async () => {
  /**
   * Lo que dio la máquina del usuario el 20 de agosto de 2026:
   * `Execute: Parse - Unknown object type detected for key:result (type:-1)`.
   *
   * La palabra que importa es **`result`**: el fallo es al traer de vuelta lo que el guion devuelve,
   * no al ejecutarlo. `RunScript` y `ExecuteFile` toman una **ruta de archivo**, así que no hay
   * cadena que empaquetar en ninguno de los dos sentidos — y las dos están en la lista de métodos
   * que la composición expone. Rendirse con `Execute` habría enterrado la vía teniendo dos puertas
   * al lado sin abrir.
   */
  const { resultado, textos } = await colocar(3, { plantillaSinTexto: "vacia", soloPorArchivo: true });
  assert.equal(resultado.escritos, 3, "los tres entran por la vía del archivo");
  assert.deepEqual(textos(), ["cue 1", "cue 2", "cue 3"]);
  assert.equal(resultado.fallos!.length, 0, "y no se cuenta ninguno como fallo");
});
