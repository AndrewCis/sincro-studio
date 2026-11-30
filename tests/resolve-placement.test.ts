import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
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
 *        el bloque cayó en 287316. Si tampoco el cabezal en Edit lo mueve, no se puede ganar, y lo
 *        que se exige es que los cues queden donde no estorban con las instrucciones de cuatro teclas.
 *   H6 · la inserción sigue al CABEZAL. Es el experimento de D-049: las 14 mediciones que enterraron
 *        esta palanca fueron todas desde la página Deliver, y en Edit nadie la ha medido. El motor la
 *        prueba una vez, sólo en Edit, y la restaura.
 *
 * En todas ellas se comprueba, además, que `ClearMarkInOut` no se llama nunca —es la que lanza en el
 * equipo real—, que las marcas que la colocación borra se devuelven exactas, y que el cabezal, si se
 * movió, vuelve a su sitio.
 */
const { escribirZip, iniciosDeSubtitulos } = require("../plugins/shared/nle-drt.cjs") as {
  escribirZip(entradas: Array<{ nombre: string; datos: Buffer }>): Buffer;
  iniciosDeSubtitulos(drt: Buffer): number[];
};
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
  landedAtEnd?: boolean;
  landedInClone?: boolean;
  cloneName?: string;
  backupName?: string;
  backupClean?: boolean;
  titlesPending?: boolean;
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
  /** «Cómo colocar» del panel. Con «titles» no se toca la timeline mientras los rótulos no existan. */
  modo?: "subtitles" | "titles";
  /** La timeline no tiene ninguna pista de subtítulos: el plugin tendrá que crear una. */
  sinPistaDeSubtitulos?: boolean;
  /** Ya existe una timeline con el nombre de respaldo: hay que buscar el siguiente. */
  respaldoOcupado?: boolean;
  /** Resolve no deja que el clon tome el nombre de la original: hay que deshacer el cambio. */
  clonNoAceptaNombre?: boolean;
  /** `SetInput` existe pero el texto no se queda: es el caso que no se puede ver sin releer. */
  textoNoPega?: boolean;
  /** El proyecto se llama «Sincro test»: ahí la sonda SÍ intenta escribir en un rótulo. */
  proyectoDePruebas?: boolean;
  /** Distancia entre los cues del SRT, para poder medir separaciones apretadas. */
  espaciadoMs?: number;
  /** Cuántos fotogramas dura cada cue colocado. Con el espaciado decide el hueco resultante. */
  duracionDeCue?: number;
  /** Siembra un clip en la pista de vídeo 1, con o sin la API de Fusion, para la sonda de viabilidad. */
  clipDeVideo?: "conFusion" | "sinFusion" | "sinMetodos" | "resolveDiceQueNo";
  /** Trozos de montaje en la pista 1, más un rótulo en la 2: la forma real de una timeline. */
  clipsDeRelleno?: number;
  /** Si el Text+ del doble trae plantilla en el Media Pool: decide la vía entera de colocación. */
  conPlantilla?: boolean;
  /** Por dónde deja escribir el Text+ del doble. En la máquina real, `SetInput` NO está. */
  comoSeEscribe?: "setInput" | "propiedad" | "execute" | "ninguno";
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
  /** Último fotograma de la timeline. El del usuario acababa en 287315. */
  finDeTimeline?: number;
  /** Página abierta durante la colocación. El experimento del cabezal sólo corre en "edit". */
  pagina?: string;
  /** Resolve no deja mover el cabezal: se detecta releyendo, no por el valor de retorno. */
  cabezalNoSeDeja?: boolean;
  /** Activa la Ruta B con una carpeta temporal real. */
  conRutaB?: boolean;
  /** Export devuelve true pero no deja archivo, como haría una versión con otra numeración. */
  exportFalla?: boolean;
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
    const espaciado = opciones.espaciadoMs ?? 15_000;
    cuesDelSrt.set(ruta, [0, 1, 2, 3].map((indice) => PRIMER_CUE_MS + indice * espaciado + offsetMs));
  };
  registrarSrt("relativo.srt", 0);

  const pistas: FakeItem[][] = opciones.sinPistaDeSubtitulos ? [] : [[]];
  for (let indice = 0; indice < (opciones.cuesExistentes ?? 0); indice += 1) {
    pistas[0]!.push(crearItem(indice * 100, indice * 100 + 50, `cue del usuario ${indice}`));
  }
  /** Pistas de vídeo del doble: existen para que la sonda de Fusion tenga a quién preguntar. */
  const pistasDeVideo: FakeItem[][] = [[]];
  /** Lo que el Text+ del doble tiene escrito. La sonda lo cambia sólo en el proyecto de pruebas. */
  let textoDelRotulo = "lo que había antes";
  /** Qué se le pidió a la composición, en orden: sin Lock/Unlock la vista de Resolve se desfasa. */
  const llamadasDeFusion: string[] = [];
  /**
   * **Por dónde deja escribir la herramienta.** Cuatro dobles, porque la máquina del usuario dio el
   * caso que no estaba cubierto: la Text+ real llega **sin `SetInput`** —enumerada sólo enseña
   * `UpdateWordAnimation`— y sin embargo la composición trae `Execute`, `AddTool` y `FindToolByID`.
   * Que un camino esté cerrado no cierra los otros dos, y la sonda tiene que probarlos todos.
   */
  const comoSeEscribe = opciones.comoSeEscribe ?? "setInput";
  const herramientaDeTexto: Record<string, unknown> = {
    GetInput: async () => textoDelRotulo,
    UpdateWordAnimation: async () => true
  };
  if (comoSeEscribe === "setInput") {
    herramientaDeTexto.SetInput = async (_clave: string, valor: string) => {
      if (opciones.textoNoPega) return false;
      textoDelRotulo = valor;
      return true;
    };
  }
  if (comoSeEscribe === "propiedad") {
    // Fusion expone las entradas como propiedades; asignar es una vía distinta de llamar.
    Object.defineProperty(herramientaDeTexto, "StyledText", {
      get: () => textoDelRotulo,
      set: (valor: string) => { textoDelRotulo = valor; },
      configurable: true
    });
  }
  if (opciones.clipDeVideo) {
    const base = crearItem(0, 100, "clip de vídeo del usuario");
    /**
     * Tres dobles, porque son tres respuestas distintas y la sonda las confundía:
     *
     * - `conFusion`: el clip tiene composición. Es el caso que buscamos.
     * - `sinFusion`: los métodos ESTÁN y contestan que no hay composición. Respuesta válida.
     * - `sinMetodos`: el puente no trae los métodos. Eso NO es «no hay composición», es «no sé»,
     *   y es lo que pasa de verdad en el Workflow Integration.
     */
    if (opciones.clipDeVideo === "conFusion") {
      pistasDeVideo[0]!.push(Object.assign(base, {
        GetMediaPoolItem: async () => (opciones.conPlantilla
          ? { GetName: async () => "Text+ plantilla" }
          : null),
        GetFusionCompCount: async () => 1,
        GetFusionCompByIndex: async () => ({
          FindToolByID: async (id: string) => (id === "TextPlus" ? herramientaDeTexto : null),
          AddTool: async () => null,
          Lock: async () => { llamadasDeFusion.push("Lock"); return true; },
          Unlock: async () => { llamadasDeFusion.push("Unlock"); return true; },
          StartUndo: async () => { llamadasDeFusion.push("StartUndo"); return true; },
          EndUndo: async () => { llamadasDeFusion.push("EndUndo"); return true; },
          UpdateViews: async () => { llamadasDeFusion.push("UpdateViews"); return true; },
          // `Execute` mete un guion dentro de Fusion: el tercer camino, y el que la máquina sí trae.
          Execute: async (guion: string) => {
            if (comoSeEscribe !== "execute") return false;
            const entre = /StyledText = '([^']*)'/u.exec(guion);
            if (entre) textoDelRotulo = entre[1]!;
            return true;
          }
        })
      }));
    } else if (opciones.clipDeVideo === "sinFusion") {
      pistasDeVideo[0]!.push(Object.assign(base, {
        GetFusionCompCount: async () => 0,
        GetFusionCompByIndex: async () => null
      }));
    } else if (opciones.clipDeVideo === "resolveDiceQueNo") {
      /**
       * Lo que hace el puente de verdad, medido el 20 de agosto de 2026 en la timeline del usuario:
       * el método existe y **lanza** con el error de Resolve `errorCode:6`. No es un método ausente.
       */
      pistasDeVideo[0]!.push(Object.assign(base, {
        GetFusionCompCount: async () => 0,
        GetFusionCompByIndex: async () => {
          throw new Error("Error response (errorStr:Unable to get Fusion compositions for item) (errorCode:6)");
        }
      }));
    } else {
      pistasDeVideo[0]!.push(base);
    }
  }
  if (opciones.clipsDeRelleno) {
    // El montaje del usuario: muchos trozos que contestan todos lo mismo y tapan lo interesante.
    for (let i = 0; i < opciones.clipsDeRelleno; i += 1) {
      pistasDeVideo[0]!.push(Object.assign(crearItem(i * 10, i * 10 + 9, `C38${i}.MP4`), {
        GetFusionCompCount: async () => 0,
        GetFusionCompByIndex: async () => null
      }));
    }
    pistasDeVideo.push([Object.assign(crearItem(500, 560, "el rótulo de arriba"), {
      GetFusionCompCount: async () => 0,
      GetFusionCompByIndex: async () => null
    })]);
  }
  const textoActual = () => textoDelRotulo;
  /** Qué timeline es la activa del proyecto. Importar el clon la cambia; limpiar exige volver. */
  let timelineActiva: unknown = null;
  /**
   * Los nombres de timeline son ÚNICOS en un proyecto de Resolve, y `SetName` devuelve false si el
   * nombre está cogido. Sin esta regla, el doble aceptaría un intercambio que en la máquina falla.
   */
  let nombreDeLaTimeline = "Timeline 4";
  const nombresUsados = new Set<string>([nombreDeLaTimeline]);
  if (opciones.respaldoOcupado) nombresUsados.add("Timeline 4 · respaldo 2026-08-19 02-40");
  const renombrar = (antes: string, despues: string) => {
    if (nombresUsados.has(despues)) return false;
    nombresUsados.delete(antes);
    nombresUsados.add(despues);
    return true;
  };
  /** El Media Pool del doble: carpetas con nombre y la lista de lo que hay dentro. */
  const carpetas = new Map<string, string[]>();
  const itemDeLaTimeline = { GetName: async () => nombreDeLaTimeline };
  let marcas: Record<string, { in: number; out: number }> = {};
  if (opciones.marcasIniciales) marcas = JSON.parse(JSON.stringify(opciones.marcasIniciales));
  const referenciaDeMarcas: Record<string, { in: number; out: number }> = JSON.parse(JSON.stringify(marcas));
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
    // La referencia es el punto ORIGINAL, no la marca viva: la colocación borra las marcas
    // —medido, D-046— y una hipótesis que se quedara sin referencia al primer intento degeneraría
    // en «al principio de la timeline», que es otra hipótesis distinta.
    const rango = referenciaDeMarcas.audio ?? referenciaDeMarcas.video;
    if (!rango) return 0;
    return opciones.hipotesis === "punto-in" ? rango.in : rango.out;
  }

  // El cabezal empieza donde lo dejó el usuario. En el equipo real estaba parado al final, que es
  // justo el sitio donde Resolve pega el bloque, y por eso las dos hipótesis se confundían.
  let cabezal = opciones.cabezalInicial ?? "03:19:50:00";
  const timeline = {
    GetCurrentPage: async () => opciones.pagina ?? "edit",
    GetName: async () => nombreDeLaTimeline,
    SetName: async (nuevo: string) => {
      if (!renombrar(nombreDeLaTimeline, nuevo)) return false;
      nombreDeLaTimeline = nuevo;
      return true;
    },
    GetMediaPoolItem: async () => itemDeLaTimeline,
    GetCurrentTimecode: async () => cabezal,
    // Existe para poder exigir que NO se llame: mover el cabezal desde la página Deliver le borró
    // las marcas In/Out al usuario, y encima no movía el punto de inserción.
    SetCurrentTimecode: async (valor: string) => {
      llamadas.push(`SetCurrentTimecode(${valor})`);
      if (!opciones.cabezalNoSeDeja) cabezal = valor;
      return true; // Como la API real: el booleano no es prueba de nada; la prueba es releer.
    },
    /**
     * Exporta un DRT de verdad —construido con el mismo módulo que luego lo lee— con el estado
     * ACTUAL de la pista. Así la Ruta B se ejercita entera: exportar, mover dentro del ZIP,
     * reimportar y verificar, sin ningún atajo que esconda un fallo del formato.
     */
    Export: async (ruta: string, tipo: number) => {
      llamadas.push(`Export(${tipo})`);
      if (opciones.exportFalla) return true;
      const cues = (pistas[0] ?? []).map((item) => `     <Element>
      <Sm2TiGenerator DbId="x">
       <PrettyType>Subtitle</PrettyType>
       <Name>${item.nombre.replace(/&/gu, "&amp;").replace(/</gu, "&lt;")}</Name>
       <Start>${item.start}</Start>
       <Duration>${item.end - item.start}</Duration>
      </Sm2TiGenerator>
     </Element>`).join("\n");
      const xml = `<?xml version="1.0"?>\n<SmSequenceContainer>\n <SubtitleTrackVec>\n  <Element>\n   <Sm2TiTrack>\n    <Items>\n${cues}\n    </Items>\n   </Sm2TiTrack>\n  </Element>\n </SubtitleTrackVec>\n</SmSequenceContainer>\n`;
      writeFileSync(ruta, escribirZip([
        { nombre: "project.xml", datos: Buffer.from("<project/>", "utf8") },
        { nombre: "SeqContainer/seq.xml", datos: Buffer.from(xml, "utf8") }
      ]));
      return true;
    },
    GetTrackCount: async (tipo: string) => (tipo === "subtitle" ? pistas.length : tipo === "video" ? pistasDeVideo.length : 0),
    AddTrack: async (tipo: string) => {
      if (tipo !== "subtitle") return false;
      pistas.push([]);
      return true;
    },
    DeleteTrack: async (tipo: string, indice: number) => {
      llamadas.push(`DeleteTrack(${tipo},${indice})`);
      if (tipo !== "subtitle") return false;
      const dentro = pistas[indice - 1];
      if (!dentro || dentro.length > 0) return false;
      pistas.splice(indice - 1, 1);
      return true;
    },
    // Copia, como hace Resolve: devuelve una lista nueva en cada llamada. Con la lista viva, borrar
    // mientras se recorre se salta la mitad de los elementos, y esa trampa la puso este doble en su
    // primera versión.
    GetItemListInTrack: async (tipo: string, indice: number) => {
      if (tipo === "subtitle") return [...(pistas[indice - 1] ?? [])];
      if (tipo === "video") return [...(pistasDeVideo[indice - 1] ?? [])];
      return [];
    },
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
      // Con otra secuencia activa, Resolve devuelve false y no borra nada: ése era el defecto.
      if (timelineActiva !== timeline) return false;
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

  /** El último clon importado, para que la prueba pueda inspeccionarlo. */
  let clonImportado: { nombre: string; inicios: number[] } | null = null;

  const raizDelPool = {
    GetName: async () => "Master",
    GetSubFolderList: async () => [...carpetas.keys()].map((nombre) => crearCarpeta(nombre)),
    GetClipList: async () => []
  };
  function crearCarpeta(nombre: string) {
    return {
      GetName: async () => nombre,
      GetClipList: async () => (carpetas.get(nombre) ?? []).map((clip) => ({ GetName: async () => clip }))
    };
  }

  const mediaPool = {
    GetRootFolder: async () => raizDelPool,
    AddSubFolder: async (_padre: unknown, nombre: string) => {
      llamadas.push(`AddSubFolder(${nombre})`);
      if (!carpetas.has(nombre)) carpetas.set(nombre, []);
      return crearCarpeta(nombre);
    },
    MoveClips: async (clips: Array<{ GetName(): Promise<string> }>, destino: { GetName(): Promise<string> }) => {
      const nombreDestino = await destino.GetName();
      llamadas.push(`MoveClips(${clips.length},${nombreDestino})`);
      const dentro = carpetas.get(nombreDestino) ?? [];
      for (const clip of clips) dentro.push(await clip.GetName());
      carpetas.set(nombreDestino, dentro);
      return true;
    },
    ImportMedia: async ([ruta]: string[]) => [{ ruta, GetClipProperty: async () => ({ Start: "0", Frames: "1458" }) }],
    /** Importa el DRT de verdad: lo que enseña el clon sale del archivo, no de la memoria del doble. */
    ImportTimelineFromFile: async (ruta: string, opts: { timelineName?: string } = {}) => {
      llamadas.push("ImportTimelineFromFile");
      const inicios = iniciosDeSubtitulos(readFileSync(ruta));
      clonImportado = { nombre: opts.timelineName ?? "Clon", inicios };
      nombresUsados.add(clonImportado.nombre);
      const objetoDelClon = {
        GetName: async () => clonImportado!.nombre,
        SetName: async (nuevo: string) => {
          if (opciones.clonNoAceptaNombre) return false;
          if (!renombrar(clonImportado!.nombre, nuevo)) return false;
          clonImportado!.nombre = nuevo;
          return true;
        },
        GetTrackCount: async (tipo: string) => (tipo === "subtitle" ? 1 : 0),
        GetItemListInTrack: async (tipo: string) => (tipo === "subtitle"
          ? clonImportado!.inicios.map((inicio) => crearItem(inicio, inicio + 20, "cue del clon"))
          : [])
      };
      // **Importar cambia la secuencia activa.** Medido el 19 de agosto de 2026: después de esto,
      // `DeleteClips` sobre la original devolvía `false` sin borrar nada y `SetCurrentTimecode`
      // lanzaba «No timeline sequence found». Sin esto en el doble, la prueba afirmaba que el
      // original quedaba limpio mientras al usuario se le llenaba de cues sueltos en cada pasada.
      timelineActiva = objetoDelClon;
      return objetoDelClon;
    },
    AppendToTimeline: async (lista: Array<{ mediaPoolItem?: { ruta: string }; trackIndex?: number }>) => {
      const entrada = lista[0]!;
      const item = entrada.mediaPoolItem ?? (entrada as unknown as { ruta: string });
      const trackIndex = entrada.trackIndex ?? 1;
      llamadas.push(`AppendToTimeline(${item.ruta},pista ${trackIndex})`);
      const tiempos = cuesDelSrt.get(item.ruta);
      if (!tiempos) throw new Error(`el doble no conoce el SRT ${item.ruta}`);
      const punto = puntoDeInsercion(trackIndex);
      // **Colocar borra las marcas In/Out.** Medido el 18 de agosto: a las 04:46:23 estaban puestas y
      // en la pasada siguiente el render salió con `SelectAllFrames: true` y sin `MarkIn`. Entre
      // medias sólo hubo `ImportMedia` y `AppendToTimeline`. Sin esto en el doble, las pruebas
      // afirmaban que las marcas sobrevivían a una operación que en el equipo real se las lleva.
      marcas = {};
      const nuevos = tiempos.map((ms) => {
        const inicio = punto + Math.round(ms * (24_000 / 1_001) / 1_000);
        return crearItem(inicio, inicio + (opciones.duracionDeCue ?? 40), "cue nuevo");
      });
      (pistas[trackIndex - 1] ??= []).push(...nuevos);
      // Como Resolve: devuelve UN elemento aunque haya creado varios.
      return [nuevos[0]];
    }
  };

  timelineActiva = timeline;
  const proyecto = {
    carpetas: () => carpetas,
    textoDelRotulo: textoActual,
    GetName: async () => (opciones.proyectoDePruebas ? "Sincro test" : "Doble"),
    SetCurrentTimeline: async (cual: unknown) => {
      llamadas.push("SetCurrentTimeline");
      timelineActiva = cual;
      return true;
    },
    GetCurrentTimeline: async () => timelineActiva
  };

  return {
    contexto: { resolve: timeline, timeline, mediaPool, project: proyecto },
    timelineActiva: () => timelineActiva,
    objetoDeLaTimeline: timeline,
    llamadas,
    pistas,
    pistasDeVideo,
    llamadasDeFusion,
    marcasActuales: () => marcas,
    cabezalActual: () => cabezal,
    clon: () => clonImportado,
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
    placementMode: opciones.modo ?? "subtitles",
    // El reloj entra por la petición: una prueba que dependa de la hora a la que se corra no sirve.
    ahora: () => new Date(2026, 7, 19, 2, 40),
    srtRelativo: "relativo.srt",
    primerCueMs: PRIMER_CUE_MS,
    placement: {
      frameRate: FRAME_RATE,
      startTimecode: "00:00:00:00",
      startFrame: 0,
      endFrame: opciones.finDeTimeline ?? 288_000,
      startFrameCrudo: "0",
      endFrameCrudo: String(opciones.finDeTimeline ?? 288_000),
      offsetFrames: MARCA_IN,
      targetFrame: MARCA_IN,
      targetFrameInterpretacion: "coinciden",
      targetFrameAmbiguo: false,
      rangeSource: "in-out",
      rangeDurationFrames: MARCA_OUT - MARCA_IN + 1
    },
    rutaB: opciones.conRutaB || opciones.exportFalla
      ? { carpeta: mkdtempSync(join(tmpdir(), "sincro-rutab-")), jobId: "prueba", timelineName: "Timeline 4" }
      : null,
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
  // Colocar le borra las marcas al usuario --lo hace Resolve-- y el plugin se las devuelve. Lo
  // unico que se escribe es EXACTAMENTE lo que el tenia, y nunca se llama a la que lanza.
  assert.deepEqual(llamadas.filter((linea) => /MarkInOut/u.test(linea)), [`SetMarkInOut(${MARCA_IN},${MARCA_OUT},all)`]);
  assert.equal(resultado.marksRestored, true);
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
    !llamadas.some((linea) => linea.startsWith("ClearMarkInOut")),
    `la llamada que lanza no se usa nunca: ${llamadas.join(" | ")}`
  );
});

test("H5 · el caso medido: ni el cabezal en Edit lo mueve, y los cues QUEDAN al final con instrucciones", async () => {
  /**
   * Los números exactos del 17 de agosto, más el experimento de D-049 encima.
   *
   * La timeline acaba en 287315 y el bloque cae en 287316. Ahora, antes de rendirse, el motor lleva
   * el cabezal al sitio pedido —está en Edit— y vuelve a colocar. Aquí se simula que tampoco eso
   * mueve la inserción: lo que se exige es que el experimento se haga de verdad, que la conclusión
   * salga de él, que los cues del intento final se QUEDEN detrás de todo con las instrucciones, que
   * el cabezal vuelva a su sitio y que las marcas que la colocación borró se devuelvan.
   */
  const FIN_DE_TIMELINE = 287_316;
  const { resultado, pistas, llamadas, marcasActuales, cabezalActual } = await colocar({
    hipotesis: "fijo",
    puntoFijo: FIN_DE_TIMELINE,
    finDeTimeline: FIN_DE_TIMELINE - 1,
    cabezalInicial: "03:19:50:00",
    cuesExistentes: 481,
    marcasIniciales: { video: { in: MARCA_IN, out: MARCA_OUT }, audio: { in: MARCA_IN, out: MARCA_OUT } }
  });

  assert.equal(resultado.placed, false, "no está donde se pidió, y eso no se puede decir de otra manera");
  assert.equal(resultado.landedAtEnd, true);
  assert.equal(resultado.landedFrame, FIN_DE_TIMELINE);
  // El experimento se hizo: cabezal al sitio, segundo intento, y conclusión medida.
  assert.deepEqual(
    llamadas.filter((linea) => linea.startsWith("SetCurrentTimecode")),
    ["SetCurrentTimecode(03:18:30:17)", "SetCurrentTimecode(03:19:50:00)"],
    "se lleva al objetivo y se devuelve al sitio del usuario"
  );
  assert.equal(llamadas.filter((linea) => linea.startsWith("AppendToTimeline")).length, 2, "dos intentos, no más");
  assert.equal(cabezalActual(), "03:19:50:00", "el cabezal del usuario, donde estaba");
  // El intento fallido se retiró; el final se queda detrás de todo, que es donde no estorba.
  assert.equal(resultado.removedMisplaced, 4, "lo del primer intento no puede quedarse duplicado");
  assert.equal(pistas[0]!.length, 481 + 4, "sus 481 más los 4 del intento que se queda");
  assert.match(resultado.placementIssue, /final de la timeline/u);
  assert.match(resultado.placementIssue, /Ctrl\+X/u);
  // Y nada suyo distinto: marcas devueltas, sin la llamada que lanza.
  assert.deepEqual(marcasActuales(), { video: { in: MARCA_IN, out: MARCA_OUT }, audio: { in: MARCA_IN, out: MARCA_OUT } });
  assert.equal(resultado.marksRestored, true);
  assert.ok(!llamadas.some((linea) => linea.startsWith("ClearMarkInOut")));
});

test("H6 · si en Edit la inserción sigue al cabezal, la segunda pasada clava el fotograma", async () => {
  /**
   * El premio del experimento de D-049, simulado: la inserción sigue al cabezal. El primer intento
   * cae donde estaba mirando el usuario, se retira, el cabezal viaja al sitio pedido y el segundo
   * intento aterriza EXACTO. Es la única vía que cumple el objetivo del usuario entero: misma
   * timeline, nada suyo se mueve —cabezal y marcas vuelven—, sólo aparecen los subtítulos.
   */
  const { resultado, pistas, llamadas, marcasActuales, cabezalActual } = await colocar({
    hipotesis: "cabezal",
    cabezalInicial: "03:19:50:00",
    cuesExistentes: 481,
    marcasIniciales: { video: { in: MARCA_IN, out: MARCA_OUT }, audio: { in: MARCA_IN, out: MARCA_OUT } }
  });

  assert.equal(resultado.placed, true, "con el cabezal en el sitio, el bloque cae donde va");
  assert.equal(resultado.deltaFrames, 0);
  assert.ok(llamadas.some((linea) => linea === "SetCurrentTimecode(03:18:30:17)"), llamadas.join(" | "));
  assert.equal(cabezalActual(), "03:19:50:00", "se movió prestado y volvió");
  assert.ok(pistas[0]!.length >= 481 + 4, "sus cues más los nuestros, colocados");
  assert.deepEqual(marcasActuales(), { video: { in: MARCA_IN, out: MARCA_OUT }, audio: { in: MARCA_IN, out: MARCA_OUT } });
  assert.equal(resultado.marksRestored, true);
});

test("desde cualquier página que no sea Edit, el cabezal ni se toca", async () => {
  // La puerta del experimento: las 14 mediciones desde Deliver ya dijeron que ahí no sirve, y desde
  // Deliver el rango In/Out ES el rango de render.
  const { resultado, llamadas } = await colocar({
    hipotesis: "fijo",
    puntoFijo: 287_316,
    finDeTimeline: 287_315,
    pagina: "deliver",
    cuesExistentes: 481,
    marcasIniciales: { video: { in: MARCA_IN, out: MARCA_OUT }, audio: { in: MARCA_IN, out: MARCA_OUT } }
  });

  assert.equal(resultado.landedAtEnd, true, "el desenlace es el de siempre");
  assert.ok(!llamadas.some((linea) => linea.startsWith("SetCurrentTimecode")), llamadas.join(" | "));
  assert.equal(llamadas.filter((linea) => linea.startsWith("AppendToTimeline")).length, 1, "sin palanca no hay reintento");
});

test("si el cabezal no se deja llevar, se dice y no se insiste", async () => {
  // El booleano de retorno no es prueba —ya mintió en esta API—: la verdad es releer. Si el cabezal
  // no llegó al sitio, el experimento no existe y repetir la colocación sólo gasta al usuario.
  const { resultado, llamadas } = await colocar({
    hipotesis: "fijo",
    puntoFijo: 287_000,
    cabezalNoSeDeja: true,
    cuesExistentes: 481,
    marcasIniciales: { video: { in: MARCA_IN, out: MARCA_OUT }, audio: { in: MARCA_IN, out: MARCA_OUT } }
  });

  assert.equal(resultado.placed, false);
  assert.match(resultado.placementIssue, /no se dejó llevar/u);
  assert.equal(llamadas.filter((linea) => linea.startsWith("AppendToTimeline")).length, 1, "no se repite a ciegas");
});

test("Ruta B · si los cues quedan al final, nace un clon con ellos en su sitio y el original queda limpio", async () => {
  /**
   * El ciclo entero de D-050, ejercitado con archivos DRT reales: colocar cae al final (medido, no
   * hay API que lo evite), se exporta la timeline, los cues se mueven DENTRO del archivo, se
   * reimporta como timeline nueva y se verifica por la API que cada cue quedó en su fotograma.
   * Sólo entonces se retiran los cues sueltos del original, que queda limpio como respaldo.
   */
  const FIN_DE_TIMELINE = 287_316;
  const { resultado, pistas, llamadas, marcasActuales, clon } = await colocar({
    hipotesis: "fijo",
    puntoFijo: FIN_DE_TIMELINE,
    finDeTimeline: FIN_DE_TIMELINE - 1,
    conRutaB: true,
    cuesExistentes: 481,
    marcasIniciales: { video: { in: MARCA_IN, out: MARCA_OUT }, audio: { in: MARCA_IN, out: MARCA_OUT } }
  });

  assert.equal(resultado.landedInClone, true, "el clon es el desenlace bueno");
  // Con el intercambio hecho, la copia se llama como la timeline del usuario, y eso es lo que se
  // dice: hasta el 29 de noviembre de 2026 se anunciaba el nombre de antes del intercambio.
  assert.equal(resultado.cloneName, "Timeline 4");
  assert.equal(resultado.cloneName, clon()!.nombre, "el nombre que se anuncia es el que tiene de verdad");
  assert.equal(resultado.landedAtEnd, false, "ya no hace falta dejar nada al final");
  assert.equal(resultado.placementIssue, "", "no hay nada que reprochar");
  assert.equal(resultado.deltaFrames, 0);
  // El DRT se pidió con el tipo medido por la sonda, y el clon se verificó leyendo el archivo.
  assert.ok(llamadas.includes("Export(1)"), llamadas.join(" | "));
  assert.ok(llamadas.includes("ImportTimelineFromFile"));
  const importado = clon();
  assert.ok(importado, "hay un clon importado");
  // Los 4 cues del doble, movidos exactamente el delta (1459) dentro del archivo. El primer cue
  // vive 6 fotogramas DENTRO del bloque (los 240 ms del SRT), y eso se conserva: mover el bloque
  // no puede comerse el hueco interno.
  assert.ok(importado!.inicios.includes(FIN_DE_TIMELINE + 6 - 1_459), "el primer cue del clon está en el sitio pedido");
  assert.ok(!importado!.inicios.some((inicio) => inicio >= FIN_DE_TIMELINE), "en el clon no queda nada al final");
  // Y el original: limpio, con sus 481 y ni un cue suelto.
  assert.equal(pistas[0]!.length, 481, "el original queda de respaldo, sin basura");
  assert.deepEqual(marcasActuales(), { video: { in: MARCA_IN, out: MARCA_OUT }, audio: { in: MARCA_IN, out: MARCA_OUT } });
  assert.equal(resultado.marksRestored, true);
});

test("Ruta B · si el clonado no se puede, los cues quedan al final y el porqué queda dicho", async () => {
  // La numeración del Export es un dato MEDIDO en este equipo, no documentado: otra versión puede
  // cambiarla y entonces el archivo no aparece. Eso no puede tumbar nada: se cae al desenlace de
  // siempre y el mensaje dice que el clonado tampoco pudo, con el motivo.
  const FIN_DE_TIMELINE = 287_316;
  const { resultado, pistas } = await colocar({
    hipotesis: "fijo",
    puntoFijo: FIN_DE_TIMELINE,
    finDeTimeline: FIN_DE_TIMELINE - 1,
    exportFalla: true,
    cuesExistentes: 481,
    marcasIniciales: { video: { in: MARCA_IN, out: MARCA_OUT }, audio: { in: MARCA_IN, out: MARCA_OUT } }
  });

  assert.equal(resultado.landedInClone, false);
  assert.equal(resultado.landedAtEnd, true, "el desenlace de siempre sigue en pie");
  assert.equal(pistas[0]!.length, 481 + 4, "los cues se quedan, que es mejor que perderlos");
  assert.match(resultado.placementIssue, /Ctrl\+X/u);
  assert.match(resultado.placementIssue, /clonado automático tampoco pudo/u);
  assert.match(resultado.placementIssue, /no dejó archivo/u);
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

test("H4 · con un punto de inserción por delante del sitio pedido, se quedan donde no estorban", async () => {
  // Es lo que describe el foro de Blackmagic: con un destino de pista de vídeo activo, los
  // subtítulos caen donde termina esa pista y ni startFrame ni recordFrame cuentan. Si ese punto
  // está POR DELANTE del sitio pedido no hay SRT posible —los tiempos negativos no existen—.
  //
  // Aquí caen en el 573179, muy por detrás del final de la timeline (288000): no se superponen a
  // nada, así que se quedan y se dice cómo moverlos. Retirarlos dejaría al usuario sin nada.
  const { resultado, pistas, llamadas } = await colocar({
    hipotesis: "fijo",
    puntoFijo: 573_173,
    // Pista 1 vacía: es el único caso en que la colocación llega a ocurrir, porque Resolve
    // ignora `trackIndex` y siempre usa la primera. Con cues del usuario delante se rehúsa.
    cuesExistentes: 0,
    marcasIniciales: { video: { in: MARCA_IN, out: MARCA_OUT }, audio: { in: MARCA_IN, out: MARCA_OUT } }
  });

  assert.equal(resultado.placed, false);
  assert.equal(resultado.landedAtEnd, true);
  assert.equal(pistas[0]!.length, 4, "se quedan puestos: detrás de todo no estorban a nadie");
  assert.match(resultado.placementIssue, /fotograma 573179/u);
  assert.match(resultado.placementIssue, /Ctrl\+X/u);
  assert.equal(resultado.marksRestored, true);
  assert.deepEqual(llamadas.filter((linea) => /Mark/u.test(linea)), [`SetMarkInOut(${MARCA_IN},${MARCA_OUT},all)`], "solo se devuelven las suyas");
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

/* ------------------------------------------------------------------------------------------------
 * Lo que quedó del sondeo de la puerta 3 (D-056).
 *
 * La puerta se cerró de la peor manera —el clipInfo completo mata a Resolve con SIGABRT—, pero dos
 * medidas de aquella pasada siguen valiendo y se quedan puestas: la separación real entre cues y si
 * la API de Fusion se alcanza desde el plugin, que es lo que hace construible la vía de los rótulos.
 * ---------------------------------------------------------------------------------------------- */

test("la puerta 3 queda cerrada: ningún clipInfo vuelve a llevar rango", async () => {
  // 19 de agosto de 2026, 01:11:20,830 nuestro registro anuncia el AppendToTimeline con
  // `startFrame 0 + endFrame 1456`; 01:11:20,837 el registro de Resolve dice SIGABRT. Siete
  // milisegundos. Esta prueba existe para que nadie —yo el primero— lo vuelva a intentar de memoria.
  const fuente = readFileSync(join(process.cwd(), "plugins", "shared", "nle-placement.cjs"), "utf8");
  // Se miran las LLAMADAS, no los comentarios: la lápida que explica el SIGABRT tiene que poder citar
  // el dict que mató a Resolve sin que la propia guardia la acuse de reabrirlo.
  const codigo = fuente.replace(/\/\*[\s\S]*?\*\//gu, " ").replace(/\/\/[^\n]*/gu, " ");
  const formas = /const FORMAS_DE_COLOCAR = \[[\s\S]*?\n\];/u.exec(codigo)?.[0] ?? "";
  assert.ok(formas, "no se encontró la lista de formas de colocar");
  assert.doesNotMatch(formas, /endFrame/u, "un clipInfo de subtítulo con endFrame tumba Resolve");
  assert.doesNotMatch(formas, /startFrame/u, "y con startFrame, lo mismo");
  assert.match(fuente, /MATA a Resolve/u, "y el porqué queda escrito donde alguien lo reabriría");
});

test("la separación se mide en fotogramas, y un hueco de uno se denuncia", async () => {
  // Cues cada 1000 ms a 23,976 fps son 24 fotogramas de distancia. Con cues de 23 fotogramas queda
  // UN fotograma de hueco: exactamente el síntoma de que la rejilla se comió la separación que el
  // compositor promete. La duda la puso el usuario; ésta es la medida que la contesta.
  const { lineas } = await colocar({ hipotesis: "punto-in", espaciadoMs: 1_000, duracionDeCue: 23 });
  const linea = lineas.find((texto) => texto.includes("separación entre cues"));
  assert.ok(linea, "la separación se mide siempre, no sólo cuando falla");
  assert.match(linea!, /"minimo":"1"/u, "el mínimo medido es de un fotograma");
  assert.match(linea!, /"porDebajo":3/u, "y las tres están por debajo de las dos esperadas");
  assert.match(linea!, /se comió separación/u, "y se dice en palabras, no sólo en números");
});

test("con dos fotogramas de hueco, la promesa del compositor sobrevive y se dice", async () => {
  const { lineas } = await colocar({ hipotesis: "punto-in", espaciadoMs: 1_000, duracionDeCue: 22 });
  const linea = lineas.find((texto) => texto.includes("separación entre cues"));
  assert.match(linea!, /"minimo":"2"/u);
  assert.match(linea!, /"porDebajo":0/u);
  assert.match(linea!, /sobrevivió al redondeo/u);
});

test("Fusion: se enumera lo que el objeto expone de verdad, y en el proyecto de pruebas se INTENTA escribir", async () => {
  // La pregunta que decide los rótulos no es «existe SetInput» sino «se queda escrito». Mirar no
  // basta, y por eso en el proyecto de pruebas la sonda escribe y RELEE. Fuera de él no toca nada:
  // el texto de un rótulo del usuario es trabajo suyo.
  const fuera = await colocar({ hipotesis: "punto-in", clipDeVideo: "conFusion" });
  const lineaFuera = fuera.lineas.find((texto) => texto.includes("¿se alcanza Fusion"))!;
  assert.match(lineaFuera, /"tieneSetInput":true/u, "se dice si el método está");
  assert.match(lineaFuera, /GetInput/u, "y se enumera lo que la herramienta expone de verdad");
  assert.doesNotMatch(lineaFuera, /"escribir"/u, "pero fuera del proyecto de pruebas NO se escribe");
  assert.equal((fuera.contexto.project as { textoDelRotulo(): string }).textoDelRotulo(), "lo que había antes");

  const dentro = await colocar({ hipotesis: "punto-in", clipDeVideo: "conFusion", proyectoDePruebas: true });
  const lineaDentro = dentro.lineas.find((texto) => texto.includes("¿se alcanza Fusion"))!;
  assert.match(lineaDentro, /"pego":true/u, "en el de pruebas se escribe y se comprueba releyendo");
  assert.match(lineaDentro, /SE PUEDE ESCRIBIR/u, "y el veredicto se dice en palabras");

  // El caso que sólo se ve releyendo: SetInput contesta pero el texto no se queda.
  const miente = await colocar({
    hipotesis: "punto-in", clipDeVideo: "conFusion", proyectoDePruebas: true, textoNoPega: true
  });
  assert.match(miente.lineas.find((texto) => texto.includes("¿se alcanza Fusion"))!, /"pego":false/u);

  const sinClips = await colocar({ hipotesis: "punto-in" });
  const lineaSinClips = sinClips.lineas.find((texto) => texto.includes("¿se alcanza Fusion"))!;
  assert.match(lineaSinClips, /"clipsMirados":0/u, "sin clips se dice que no había a quién preguntar");
  assert.match(lineaSinClips, /no tenía a quién preguntar/u, "y en palabras, no sólo en un nulo");
});

test("la sonda de Fusion NO confunde «este clip no tiene composición» con «el puente no lo trae»", async () => {
  /**
   * El defecto del 20 de agosto de 2026, y la razón de que tres pasadas seguidas no midieran nada.
   *
   * La sonda filtraba por `GetFusionCompCount() > 0`. Cuando el método no existe en el puente,
   * `llamarResolve` devuelve error, `Number(undefined)` es `NaN` y `NaN > 0` es falso: exactamente
   * el mismo camino que un clip sin composición. El usuario arrastró un Text+ a la pista de vídeo 2,
   * el registro lo vio —«video 2: 1 clip(s)»— y la sonda contestó «ningún clip con composición».
   * Las dos respuestas llevan a decisiones opuestas: una dice «pon un Text+», la otra «la vía está
   * cerrada». Confundirlas es peor que no medir.
   */
  const mudo = await colocar({ hipotesis: "punto-in", clipDeVideo: "sinMetodos" });
  const lineaMuda = mudo.lineas.find((texto) => texto.includes("¿se alcanza Fusion"))!;
  assert.match(lineaMuda, /"clipsMirados":1/u, "el clip se miró: no es que no hubiera ninguno");
  assert.match(lineaMuda, /MÉTODO AUSENTE en el puente/u, "y el método ausente se llama por su nombre");

  // Y el clip que SÍ contesta, y contesta que no tiene composición, se apunta distinto.
  const vacio = await colocar({ hipotesis: "punto-in", clipDeVideo: "sinFusion" });
  const lineaVacia = vacio.lineas.find((texto) => texto.includes("¿se alcanza Fusion"))!;
  assert.match(lineaVacia, /contesta vacío/u, "contestó, y contestó que no hay composición");
  assert.ok(!lineaVacia.includes(`"respuesta":"cuenta MÉTODO AUSENTE`), "no se le llama incomunicado");

  /**
   * Y la tercera, que es la que da la máquina de verdad: el método existe y **lanza** con el error
   * de Resolve. Contarlo como método ausente habría enterrado la vía de los rótulos justo cuando la
   * medición decía lo contrario.
   */
  const dijoQueNo = await colocar({ hipotesis: "punto-in", clipDeVideo: "resolveDiceQueNo" });
  const lineaNo = dijoQueNo.lineas.find((texto) => texto.includes("¿se alcanza Fusion"))!;
  assert.match(lineaNo, /Resolve dice que no/u, "el error de Resolve se cuenta como respuesta suya");
  assert.ok(!lineaNo.includes(`"respuesta":"cuenta MÉTODO AUSENTE`), "y NO como método que falta");
});

test("si SetInput no está, se prueban los otros dos caminos antes de rendirse", async () => {
  /**
   * Lo que dio la máquina del usuario el 20 de agosto de 2026: la composición de Fusion llega entera
   * —`AddTool`, `FindTool`, `FindToolByID`, `Execute`, `GetToolList`—, `FindToolByID("TextPlus")`
   * devuelve la herramienta… y la herramienta **no trae `SetInput`**. Enumerada sólo enseña
   * `UpdateWordAnimation`.
   *
   * Rendirse ahí habría enterrado la vía por un camino cerrado teniendo otros dos abiertos: las
   * entradas de Fusion también se escriben como propiedad, y la composición trae `Execute`.
   */
  const porPropiedad = await colocar({
    hipotesis: "punto-in", clipDeVideo: "conFusion", proyectoDePruebas: true, comoSeEscribe: "propiedad"
  });
  const lineaPropiedad = porPropiedad.lineas.find((t) => t.includes("¿se alcanza Fusion"))!;
  assert.match(lineaPropiedad, /"pego":true/u, "escribió, aunque SetInput no estuviera");
  assert.match(lineaPropiedad, /la entrada como propiedad/u, "y se dice POR DÓNDE, que es lo que hay que construir");
  assert.equal(porPropiedad.contexto.project.textoDelRotulo(), "Sincro prueba de escritura");

  const porExecute = await colocar({
    hipotesis: "punto-in", clipDeVideo: "conFusion", proyectoDePruebas: true, comoSeEscribe: "execute"
  });
  const lineaExecute = porExecute.lineas.find((t) => t.includes("¿se alcanza Fusion"))!;
  assert.match(lineaExecute, /"pego":true/u, "y por el guion de Fusion también");
  assert.match(lineaExecute, /comp\.Execute/u, "con su nombre");

  // Y si ninguno escribe, se dice que ninguno, no que uno.
  const ninguno = await colocar({
    hipotesis: "punto-in", clipDeVideo: "conFusion", proyectoDePruebas: true, comoSeEscribe: "ninguno"
  });
  const lineaNinguno = ninguno.lineas.find((t) => t.includes("¿se alcanza Fusion"))!;
  assert.match(lineaNinguno, /"pego":false/u);
  assert.match(lineaNinguno, /ninguno de los tres caminos escribió/u, "en palabras, y en plural");
  assert.equal(ninguno.contexto.project.textoDelRotulo(), "lo que había antes", "y no se toca nada");
});

test("se vuelve a preguntar por el MediaPoolItem del rótulo, y llamando, no mirando", async () => {
  /**
   * D-057 concluyó que un Text+ insertado no tiene `MediaPoolItem`, y esa conclusión salió del mismo
   * método que dio por muerto a `SetInput`: mirar en vez de pedir. La respuesta decide la vía entera
   * —con plantilla, los cues van en UNA llamada a `AppendToTimeline`, que no ripplea; sin ella hay
   * que insertarlos de uno en uno con un método que mueve el montaje—, así que se vuelve a medir.
   */
  const con = await colocar({
    hipotesis: "punto-in", clipDeVideo: "conFusion", conPlantilla: true
  });
  const lineaCon = con.lineas.find((x) => x.includes("¿se alcanza Fusion"))!;
  assert.match(lineaCon, /DEVUELVE elemento del Media Pool/u, "si la hay, se dice");
  // `includes` y no una expresión regular: el `+` de «Text+» hay que escaparlo y ya se comió una vez.
  assert.ok(lineaCon.includes("Text+ plantilla"), "y con su nombre, para poder buscarla");
  assert.match(lineaCon, /UNA llamada a AppendToTimeline/u, "con la consecuencia dicha");

  const sin = await colocar({ hipotesis: "punto-in", clipDeVideo: "conFusion" });
  const lineaSin = sin.lineas.find((x) => x.includes("¿se alcanza Fusion"))!;
  assert.match(lineaSin, /"GetMediaPoolItem":"contesta vacío"/u, "y si no la hay, también");
  assert.match(lineaSin, /mueve el montaje/u, "con la consecuencia, que es la cara");
});

test("escribir en Fusion va entre Lock y Unlock, y el Unlock se hace pase lo que pase", async () => {
  /**
   * El síntoma del usuario, 20 de agosto de 2026: después de una pasada su timeline **parecía**
   * desplazada y el cabezal caía desfasado del ratón esa misma cantidad; al cambiar de timeline y
   * volver, ni lo uno ni lo otro. El registro lo confirmó: las posiciones del medio son idénticas
   * fotograma a fotograma en seis pasadas. No se movió nada — se quedó vieja la vista.
   *
   * Cambiarle una entrada a una composición sin avisar deja a la interfaz repintando sobre un estado
   * que ya no existe. `Lock`/`Unlock` es la manera que documenta Fusion de tocarla desde fuera, y
   * `StartUndo`/`EndUndo` deja el cambio como UN paso de deshacer.
   */
  const escrito = await colocar({
    hipotesis: "punto-in", clipDeVideo: "conFusion", proyectoDePruebas: true, comoSeEscribe: "propiedad"
  });
  assert.deepEqual(escrito.llamadasDeFusion, ["Lock", "StartUndo", "EndUndo", "Unlock", "UpdateViews"],
    "se bloquea antes, se desbloquea después, y se le pide repintar");

  /**
   * Y si ningún camino escribe, el `Unlock` **también** tiene que ocurrir. Dejarle la composición
   * bloqueada al usuario sería mucho peor que el desfase que esto viene a arreglar.
   */
  const fallido = await colocar({
    hipotesis: "punto-in", clipDeVideo: "conFusion", proyectoDePruebas: true, comoSeEscribe: "ninguno"
  });
  assert.ok(fallido.llamadasDeFusion.includes("Unlock"), "el Unlock ocurre aunque no se escriba nada");
  assert.equal(fallido.llamadasDeFusion.at(-1), "UpdateViews", "y el repintado es lo último");
});

test("el modo rótulos dice en el PANEL qué le falta, no sólo en el registro", async () => {
  /**
   * Sin esto, dos situaciones opuestas daban la misma pantalla: «falta que pongas un Text+» —que se
   * arregla arrastrando uno— y «este puente no trae Fusion» —que no se arregla—. El usuario sólo lee
   * el panel; hacerle abrir un registro para distinguirlas es no habérselo dicho.
   */
  const faltaRotulo = await colocar({
    hipotesis: "punto-in", modo: "titles", clipDeVideo: "resolveDiceQueNo"
  });
  const nota = (faltaRotulo.resultado as { titlesProbeNote?: string }).titlesProbeNote ?? "";
  assert.match(nota, /ninguno es un rótulo/u, "se dice que no hay rótulo que medir");
  // Sin el `+` escapado, esta expresión pasaba comprobando «Tex» y una o más «t»: no comprobaba nada.
  assert.ok(nota.includes("Effects > Titles > Text+"), "y dónde está el que hay que poner");

  const puenteCerrado = await colocar({
    hipotesis: "punto-in", modo: "titles", clipDeVideo: "sinMetodos"
  });
  const cerrada = (puenteCerrado.resultado as { titlesProbeNote?: string }).titlesProbeNote ?? "";
  assert.match(cerrada, /no trae la API de Fusion/u, "y la vía cerrada se dice como cerrada");
  assert.doesNotMatch(cerrada, /arrastra un Text/u, "sin pedirle un gesto que no arreglaría nada");
});

test("el inventario agrupa y NUNCA recorta las pistas de encima del montaje", async () => {
  /**
   * En la timeline del usuario la pista 1 tenía veintisiete trozos que contestan todos lo mismo, y
   * el recorte a doce se los gastaba en repetir la misma línea: **el único clip interesante, el de
   * la pista 2, se quedaba fuera**. Los rótulos caen arriba, así que lo de arriba va entero.
   */
  const muchos = await colocar({ hipotesis: "punto-in", clipDeVideo: "sinFusion", clipsDeRelleno: 30 });
  const linea = muchos.lineas.find((texto) => texto.includes("¿se alcanza Fusion"))!;
  assert.match(linea, /"clipsMirados":32/u, "se miran todos, no doce");
  assert.match(linea, /"cuantos":32/u, "las 32 respuestas iguales se juntan en UNA sola línea");
  assert.match(linea, /pista 2 · «el rótulo de arriba»/u, "y el clip de la pista 2 aparece SIEMPRE");
});

test("Ruta B · se vuelve a la original para limpiar, y el usuario acaba en el clon", async () => {
  // El defecto del 19 de agosto de 2026: importar el clon cambia la secuencia activa, y con otra
  // activa `DeleteClips` devuelve false sin borrar nada. El original se quedaba con los quince cues
  // sueltos al final —cada pasada añadía otros quince— mientras el panel decía que estaba limpio.
  const { resultado, pistas, llamadas, timelineActiva, clon, objetoDeLaTimeline } = await colocar({
    hipotesis: "fijo",
    puntoFijo: 300_000,
    conRutaB: true
  });

  assert.equal(resultado.landedInClone, true, "el clon nace con los cues en su sitio");
  assert.equal(pistas[0]!.length, 0, "y el ORIGINAL queda limpio de verdad, no en el papel");
  assert.ok((resultado.removedMisplaced ?? 0) > 0, "los retirados se cuentan");

  const vueltas = llamadas.filter((linea) => linea === "SetCurrentTimeline");
  assert.equal(vueltas.length, 2, "dos: volver a la original para limpiar, y dejar al usuario en el clon");
  assert.equal(await (timelineActiva() as { GetName(): Promise<string> }).GetName(), clon()!.nombre,
    "se acaba EN el clon, que es donde están los subtítulos");
  assert.notEqual(timelineActiva(), objetoDeLaTimeline, "y no en la original, que es sólo el respaldo");
});

test("Ruta B · los nombres se intercambian y la vieja se guarda en su carpeta", async () => {
  // Pedido por el usuario el 19 de agosto de 2026 con el clon ya funcionando: el montaje del clon es
  // copia exacta y los cues están en su fotograma, así que lo único que delataba que era «otra»
  // timeline era el nombre de la pestaña. Y las viejas van juntas a una carpeta, no sueltas por ahí.
  const { resultado, clon, contexto, llamadas } = await colocar({
    hipotesis: "fijo", puntoFijo: 300_000, conRutaB: true
  });
  assert.equal(resultado.landedInClone, true);
  assert.equal(clon()!.nombre, "Timeline 4", "el clon pasa a llamarse como la timeline del usuario");
  assert.equal(resultado.cloneName, "Timeline 4", "y el panel lo nombra así, no con el nombre de antes");
  assert.equal(resultado.backupName, "Timeline 4 · respaldo 2026-08-19 02-40",
    "y la vieja lleva fecha y hora, para saber cuál es cuál cuando haya varias");
  assert.equal(await (contexto.timeline as { GetName(): Promise<string> }).GetName(), resultado.backupName);

  const carpetas = (contexto.project as { carpetas(): Map<string, string[]> }).carpetas();
  assert.deepEqual(carpetas.get("Respaldos de timelines"), [resultado.backupName],
    "la timeline vieja queda DENTRO de la carpeta de respaldos");
  assert.ok(llamadas.includes("AddSubFolder(Respaldos de timelines)"), "que se crea la primera vez");
});

test("si el nombre del respaldo ya está cogido, se busca el siguiente en vez de rendirse", async () => {
  // Dos pasadas en el mismo minuto: `SetName` exige nombre único y devuelve false si no lo es.
  const { resultado } = await colocar({
    hipotesis: "fijo", puntoFijo: 300_000, conRutaB: true, respaldoOcupado: true
  });
  assert.equal(resultado.backupName, "Timeline 4 · respaldo 2026-08-19 02-40 (2)");
});

test("si el clon no puede tomar el nombre, se DESHACE el cambio y nadie queda a medias", async () => {
  // Dejar la original renombrada y el clon con el nombre viejo sería el peor de los mundos: dos
  // timelines y ninguna llamándose como debería.
  const { resultado, contexto, clon } = await colocar({
    hipotesis: "fijo", puntoFijo: 300_000, conRutaB: true, clonNoAceptaNombre: true
  });
  assert.equal(await (contexto.timeline as { GetName(): Promise<string> }).GetName(), "Timeline 4",
    "la original recupera su nombre");
  assert.notEqual(clon()!.nombre, "Timeline 4", "y el clon se queda con el suyo");
  assert.equal(resultado.cloneName, clon()!.nombre, "y el panel nombra el que de verdad tiene");
  assert.equal(resultado.backupName, "", "no se anuncia un intercambio que no ocurrió");
  assert.equal(resultado.landedInClone, true, "pero los subtítulos siguen colocados y se dice");
});

test("el respaldo queda EXACTAMENTE como estaba: sin cues nuestros y sin la pista que creamos", async () => {
  // Pedido por el usuario: «un respaldo con algo nuevo dentro no es un respaldo». Los cues ya se
  // retiraban uno a uno por identidad; lo que quedaba era la pista de subtítulos vacía que el plugin
  // crea al empezar cuando la timeline no tiene ninguna.
  const { resultado, pistas } = await colocar({
    hipotesis: "fijo", puntoFijo: 300_000, conRutaB: true, sinPistaDeSubtitulos: true
  });
  assert.equal(resultado.landedInClone, true, "los subtítulos están en el clon");
  assert.equal(pistas.length, 0, "y la pista que creamos desaparece: el respaldo vuelve a como estaba");
  assert.equal(resultado.backupClean, true, "y se dice, porque es la garantía que se prometió");
});

test("una pista de subtítulos del usuario NO se borra, aunque quede vacía", async () => {
  // La pista sólo se retira si la creó el plugin. Una del usuario es suya aunque no tenga nada.
  const { resultado, pistas, llamadas } = await colocar({
    hipotesis: "fijo", puntoFijo: 300_000, conRutaB: true
  });
  assert.equal(resultado.landedInClone, true);
  assert.equal(pistas.length, 1, "la pista del usuario sigue ahí");
  assert.ok(!llamadas.some((linea) => linea.startsWith("DeleteTrack")), "ni se intenta borrarla");
});

test("modo rótulos: no se coloca, no se clona y NO se toca la timeline", async () => {
  // El usuario eligió rótulos Text+ **para que su timeline no se duplique**. Colocar como subtítulos
  // «mientras tanto» hace justo lo contrario de lo que pidió: le clona la timeline, le cambia los
  // nombres y le mueve la pestaña. Mientras los rótulos no existan, esta vía entrega el SRT y ya.
  const { resultado, pistas, llamadas, contexto, lineas } = await colocar({
    hipotesis: "fijo", puntoFijo: 300_000, conRutaB: true, modo: "titles"
  });

  assert.equal(resultado.titlesPending, true, "se dice que los rótulos quedaron pendientes");
  assert.equal(resultado.placed, false);
  assert.ok(!resultado.landedInClone, "NADA de clonar: es lo que pidió al elegir rótulos");
  assert.equal(resultado.imported, true, "pero el SRT sí queda en el Media Pool, que es lo entregable");
  assert.equal(pistas[0]!.length, 0, "ni un cue en la timeline");
  assert.ok(!llamadas.some((linea) => linea.startsWith("AppendToTimeline")), "ni se intenta colocar");
  assert.ok(!llamadas.includes("Export(1)"), "ni se exporta ningún DRT");
  assert.ok(!llamadas.includes("SetCurrentTimeline"), "ni se le cambia la timeline abierta");

  // Y las sondas SÍ corren: el modo rótulos es justo el que necesita saber si Fusion deja escribir,
  // y durante una tanda entera fue el único que no lo medía, porque salía antes de preguntarlo.
  assert.ok(lineas.some((linea) => linea.includes("MAPA · de dónde sale cada fotograma")), "el mapa se mide");
  assert.ok(lineas.some((linea) => linea.includes("se alcanza Fusion desde el plugin")), "y Fusion también");
  assert.equal(await (contexto.timeline as { GetName(): Promise<string> }).GetName(), "Timeline 4",
    "y su timeline conserva el nombre: no hay respaldo ni intercambio");
});
