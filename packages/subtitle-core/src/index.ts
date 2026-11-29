import type { WordTiming } from "../../provider-contracts/src/index.js";

export interface SubtitleConfig {
  maxCharactersPerLine: number;
  maxLines: number;
  minDurationMs: number;
  maxDurationMs: number;
  maxCharactersPerSecond: number;
  pauseBreakMs: number;
  /**
   * Separación mínima entre el final de un cue y el inicio del siguiente, en milisegundos.
   *
   * Por debajo de dos fotogramas el ojo lee los dos cues como un solo bloque —no ve el parpadeo que
   * le dice que el texto cambió— y las casas de subtitulado rechazan la entrega. Se respeta
   * **recortando el final del cue anterior**, nunca retrasando el inicio del siguiente: el inicio
   * está anclado al habla y moverlo desincroniza la lectura respecto a lo que se oye. Ver D-029.
   */
  minGapMs: number;
  mediaDurationMs?: number;
}

export const DEFAULT_SUBTITLE_CONFIG: SubtitleConfig = {
  maxCharactersPerLine: 42,
  maxLines: 2,
  minDurationMs: 1_000,
  maxDurationMs: 7_000,
  maxCharactersPerSecond: 17,
  pauseBreakMs: 650,
  // Dos fotogramas a 25 fps. Es el mínimo que piden las normas de entrega habituales.
  minGapMs: 80
};

/**
 * Rango admitido para `minGapMs`, compartido por la CLI, la interfaz y el proceso principal.
 *
 * Medio segundo ya no es separación sino un silencio deliberado, y forzarlo comería la duración de
 * casi cualquier cue con habla continua.
 */
export const MIN_GAP_RANGE_MS = { minimum: 0, maximum: 500 } as const;

/**
 * Fotogramas de separación que piden las normas de entrega habituales. Ver D-029 y D-030.
 *
 * Es una constante y no un parámetro porque «dos fotogramas» es la regla; lo que cambia entre
 * proyectos es cuánto dura un fotograma, y eso es la cadencia.
 */
export const SEPARATION_FRAMES = 2;

/**
 * Cadencias sobre las que este programa está dispuesto a derivar una separación.
 *
 * El techo no es un capricho: `r_frame_rate` de un Matroska con base de tiempos en milisegundos
 * reporta 1000, y eso no es una cadencia sino un artefacto de la base de tiempos. Aceptarlo daría
 * 2 ms de separación, que es peor que no saber nada. Por arriba, 480 cubre hasta la cámara lenta
 * extrema; por abajo, menos de 1 fps no es material de video.
 */
export const FRAME_RATE_RANGE = { minimum: 1, maximum: 480 } as const;

/** Cadencias que la interfaz ofrece como atajo. Se guardan exactas: 23,976 es 24000/1001. */
export const COMMON_FRAME_RATES: readonly number[] = [
  24_000 / 1_001,
  24,
  25,
  30_000 / 1_001,
  30,
  50,
  60_000 / 1_001,
  60
];

/** Si un número sirve como cadencia de proyecto. Lo dudoso se descarta, no se ajusta en silencio. */
export function isUsableFrameRate(value: unknown): value is number {
  return typeof value === "number"
    && Number.isFinite(value)
    && value >= FRAME_RATE_RANGE.minimum
    && value <= FRAME_RATE_RANGE.maximum;
}

/**
 * Separación equivalente a dos fotogramas de esa cadencia, en milisegundos enteros. Función pura.
 *
 * Es la razón de ser de todo esto: 80 ms son dos fotogramas a 25 fps, pero a 24 fps dos fotogramas
 * son 83,3 ms, así que entregar a 24 con 80 deja la separación por debajo del mínimo y la casa de
 * subtitulado devuelve el archivo por 3 ms. La tabla que sale de aquí: 24 → 83, 25 → 80, 30 → 67,
 * 23,976 → 83, 50 → 40, 60 → 33.
 *
 * Se redondea al milisegundo porque el SRT no admite más resolución. Redondear al alza sería más
 * seguro para pasar una verificación, pero también comería duración de cue sin que nadie lo pidiera;
 * el redondeo normal deja 23,976 y 24 en el mismo 83, que es lo que hace cualquier herramienta del
 * gremio. Por eso 24000/1001 no necesita convertirse a 24 para funcionar, y por eso se conserva
 * exacto: aquí coinciden, pero el valor exacto es el que se enseña al usuario y el que serviría a
 * una regla futura que sí distinga.
 */
export function minGapForFrameRate(fps: number): number {
  if (!isUsableFrameRate(fps)) {
    throw new RangeError(
      `La cadencia debe estar entre ${FRAME_RATE_RANGE.minimum} y ${FRAME_RATE_RANGE.maximum} fotogramas por segundo.`
    );
  }
  const exact = SEPARATION_FRAMES * 1_000 / fps;
  return Math.min(MIN_GAP_RANGE_MS.maximum, Math.max(MIN_GAP_RANGE_MS.minimum, Math.round(exact)));
}

/** Cómo se decide la separación. El usuario elige uno; `minGapMs` sigue siendo la verdad de bajo nivel. */
export type MinGapMode = "automatic" | "project-frame-rate" | "manual";

/** De dónde salió de verdad el valor. La interfaz lo necesita para no fingir que sabe la cadencia. */
export type MinGapSource = "media-frame-rate" | "project-frame-rate" | "manual" | "default";

export interface MinGapInput {
  /** Modo elegido. Ausente significa «cliente o trabajo anterior a los modos»; ver `resolveMinGap`. */
  mode?: MinGapMode | undefined;
  /** Cadencia que el usuario fija para el proyecto, independiente de lo que traiga el medio. */
  projectFrameRate?: number | null | undefined;
  /** Milisegundos a mano. Es lo que ya existía y sigue mandando cuando se elige. */
  minGapMs?: number | null | undefined;
  /** Cadencia leída del medio; null cuando es sólo audio o el contenedor no la declara. */
  mediaFrameRate?: number | null | undefined;
}

export interface MinGapResolution {
  minGapMs: number;
  /** Modo efectivo, ya resuelto el caso de la petición que no declara ninguno. */
  mode: MinGapMode;
  source: MinGapSource;
  /** Cadencia que produjo el valor; null cuando no intervino ninguna. */
  frameRate: number | null;
}

function usableMinGapMs(value: unknown): number | null {
  // Se exige entero dentro de rango porque es lo que acepta el compositor. Un valor fuera de rango
  // se trata como ausente y no se recorta: quien valida la petición ya lo rechaza con un mensaje
  // claro, y ajustarlo aquí en silencio escondería el error justo donde importa.
  if (typeof value !== "number" || !Number.isInteger(value)) return null;
  return value >= MIN_GAP_RANGE_MS.minimum && value <= MIN_GAP_RANGE_MS.maximum ? value : null;
}

/**
 * Resuelve la separación a partir de los tres modos. Función pura: no toca archivos ni ffprobe.
 *
 * Precedencia declarada, de más fuerte a más débil: **milisegundos a mano**, **cadencia de proyecto
 * forzada** y, de base, **cadencia del medio**. El modo lo elige el usuario y manda; la precedencia
 * decide cuando la petición no declara modo.
 *
 * Y ahí está la única excepción, que es el punto entero de la compatibilidad: **sin modo declarado
 * la cadencia del medio no se consulta jamás.** Un trabajo que quedó en la cola antes de esto lleva
 * `minGapMs` y nada más, y tiene que volver a componerse con esos milisegundos; uno anterior incluso
 * a P1-18 no lleva nada y tiene que componerse con los 80 ms del compositor. Si el modo ausente
 * significara «automático», abrir la cola después de actualizar recompondría a 83 ms un trabajo
 * entregado a 80 sin que nadie lo hubiera pedido. Automático es el valor por defecto de la interfaz
 * para un proyecto nuevo, no el de un contrato que llega sin el campo.
 *
 * Cuando el modo pedido no puede cumplirse —automático sin cadencia legible, cadencia de proyecto
 * sin cadencia válida— se degrada al siguiente que sí puede y lo declara en `source`. `source:
 * "default"` significa literalmente «no se conoce la cadencia, esto son los 80 ms de siempre», y
 * quien lo reciba debe decirlo: fingir que se conoce la cadencia es peor que admitir que no.
 */
export function resolveMinGap(input: MinGapInput = {}): MinGapResolution {
  const manualMs = usableMinGapMs(input.minGapMs);
  const projectFrameRate = isUsableFrameRate(input.projectFrameRate) ? input.projectFrameRate : null;
  const mediaFrameRate = isUsableFrameRate(input.mediaFrameRate) ? input.mediaFrameRate : null;
  // Sin modo declarado se aplica la precedencia: primero los milisegundos, luego la cadencia
  // forzada. Y el caso en que no hay ninguno de los dos también cae en "manual", no en automático:
  // es la petición de un cliente viejo y tiene que componer con el valor por defecto de siempre.
  const mode: MinGapMode = input.mode
    ?? (manualMs !== null ? "manual" : projectFrameRate !== null ? "project-frame-rate" : "manual");

  if (mode === "manual") {
    return manualMs === null
      ? { minGapMs: DEFAULT_SUBTITLE_CONFIG.minGapMs, mode, source: "default", frameRate: null }
      : { minGapMs: manualMs, mode, source: "manual", frameRate: null };
  }
  if (mode === "project-frame-rate" && projectFrameRate !== null) {
    return {
      minGapMs: minGapForFrameRate(projectFrameRate),
      mode,
      source: "project-frame-rate",
      frameRate: projectFrameRate
    };
  }
  if (mediaFrameRate !== null) {
    return {
      minGapMs: minGapForFrameRate(mediaFrameRate),
      mode,
      source: "media-frame-rate",
      frameRate: mediaFrameRate
    };
  }
  return { minGapMs: DEFAULT_SUBTITLE_CONFIG.minGapMs, mode, source: "default", frameRate: null };
}

/** Valida el modo que llega por un contrato, sin confiar en que el emisor lo haya escrito bien. */
export function isMinGapMode(value: unknown): value is MinGapMode {
  return value === "automatic" || value === "project-frame-rate" || value === "manual";
}

/** Avoids flagging harmless rounding-level deviations above the editorial target. */
export const READING_SPEED_WARNING_MARGIN = 1;

/**
 * Techo de la duración de un cue, en milisegundos.
 *
 * El intervalo sólo exigía que el máximo no fuera menor que el mínimo, así que un perfil con once
 * días de duración máxima se guardaba sin protestar: el código `duration` dejaba de poder saltar por
 * arriba y el reporte seguía publicando ese número entre sus límites, como si midiera algo. Un
 * minuto ya es varias veces el cue más largo que admite cualquier norma de entrega, así que el techo
 * no estorba a nadie y cierra el hueco.
 */
export const MAX_CUE_DURATION_MS = 60_000;

/**
 * Los códigos de aviso. **Se derivan de `QC_WARNING_CODES`, que es la única lista.**
 *
 * Antes eran dos listas escritas a mano —esta unión y aquella enumeración— y sólo una de las dos
 * rompía la compilación al olvidarse: añadir un código a la unión dejaba la enumeración corta, y con
 * ella `DELIVERY_BLOCKING_WARNING_CODES`, que es exactamente la ceguera que D-029 prohíbe. Derivarla
 * deja un solo sitio donde añadir un código, y añadirlo ahí rompe lo que falte por mapear.
 */
export type SubtitleWarningCode = (typeof QC_WARNING_CODES)[number];

export interface SubtitleWarning {
  code: SubtitleWarningCode;
  cueId: number;
  message: string;
}

/**
 * Severidad de un código bajo un perfil de QC (P1-14).
 *
 * `blocking` es incumplimiento —la casa de subtitulado devuelve el archivo—, `advisory` es consejo
 * editorial —se entrega y se discute con el cliente— y `off` es «este perfil no lo comprueba».
 *
 * Es **por perfil** y no una lista global porque la frontera entre consejo e incumplimiento la pone
 * el contrato de entrega, no el programa: hay normas donde la velocidad de lectura es contractual y
 * devuelven el archivo por ella, y otras donde es orientativa. Con una sola lista global sólo se
 * podía tener razón en una de las dos.
 */
export type QcSeverity = "blocking" | "advisory" | "off";

/** Severidad con la que una incidencia puede llegar al reporte. `off` no produce incidencias. */
export type QcIssueSeverity = Exclude<QcSeverity, "off">;

/**
 * Los códigos que **el compositor** avisa, en el orden en que se enumeran en un reporte: primero lo
 * estructural, después lo editorial. **Es la única lista**: `SubtitleWarningCode` sale de aquí, así
 * que éste es el único sitio donde se puede añadir uno y no hay ninguno donde olvidarlo.
 *
 * Añadirlo aquí rompe la compilación de todo lo que tiene que mapearlo —`QcSeverityMap` es un
 * `Record` completo y el `switch` de `subtitleWarningMessage` es exhaustivo—, y la lista derivada de
 * códigos que invalidan una entrega, las filas `check` del reporte y el guardián de tipo salen ya
 * con el nuevo, en este mismo orden.
 */
export const QC_WARNING_CODES = [
  "overlap",
  "empty",
  "past_media",
  "line_too_long",
  "short_gap",
  "duration",
  "reading_speed"
] as const;

/**
 * Códigos que **sólo existen en el reporte de QC**: el perfil les pone severidad y el documento les
 * dedica su fila `check` como a los demás, pero `validateCues` no los emite jamás.
 *
 * Son dos juegos y no uno por lo que cuelga del primero: los avisos del compositor los cuenta media
 * aplicación —la cola, el estudio, el `.qa.json` y `DELIVERY_BLOCKING_WARNING_CODES`, con el que
 * `benchmark-core` decide si una entrega pasa—, así que meter aquí un código nuevo cambiaría de
 * golpe lo que todo eso considera un defecto. Y no haría falta: `too_many_lines` no es un aviso de
 * composición —`wrapWords` nunca produce un cue con más líneas de las que le piden— sino una medida
 * de conformidad sobre el archivo tal y como está, que es justo lo que el reporte existe para hacer.
 *
 * `too_many_lines` cuenta las líneas del cue contra `QcLimits.maxLines`. Se mide porque un perfil de
 * entrega que publica «límite: 2 líneas» y devuelve cero incidencias sobre un archivo ajeno de seis
 * líneas es un aval falso, y porque un cue de tres líneas donde la especificación dice dos es un
 * rechazo de entrega, no un detalle estético.
 */
export const QC_REPORT_ONLY_CODES = ["too_many_lines"] as const;

/** Un código que sólo vive en el reporte. Ver `QC_REPORT_ONLY_CODES`. */
export type QcReportOnlyCode = (typeof QC_REPORT_ONLY_CODES)[number];

/** Todo lo que un perfil puntúa: los avisos del compositor más los códigos propios del reporte. */
export type QcCode = SubtitleWarningCode | QcReportOnlyCode;

/**
 * Todos los códigos del reporte, en su orden estable. Los del compositor van delante porque su lista
 * es la que fija `SubtitleWarningCode`: intercalarlos obligaría a escribir una tercera lista a mano,
 * que es exactamente lo que estas dos existen para no tener.
 */
export const QC_CODES: readonly QcCode[] = [...QC_WARNING_CODES, ...QC_REPORT_ONLY_CODES];

export type QcSeverityMap = Readonly<Record<QcCode, QcSeverity>>;

/**
 * Separación estructural mínima entre dos cues, en milisegundos.
 *
 * No es criterio editorial: dos cues que comparten un milisegundo se solapan para cualquier
 * reproductor. Por eso un perfil con `minGapMs: 0` sigue reportando `overlap` a partir de aquí.
 */
export const STRUCTURAL_GAP_MS = 1;

/**
 * Los límites que un perfil declara. Son sólo números; medir es aplicarlos en sólo lectura.
 */
export interface QcLimits {
  maxCharactersPerLine: number;
  /**
   * Líneas por cue. Sirve para dos cosas a la vez y por eso se declara aquí: es el límite con el que
   * **recompone** el compositor y el que el reporte **mide**, con el código `too_many_lines`.
   *
   * Se mide desde fuera del compositor —ver `QC_REPORT_ONLY_CODES`— porque ahí el cue ya está
   * escrito: el archivo puede venir de `parseSrt`, de otra casa o de una edición a mano del estudio,
   * y entonces las líneas son las que son. Publicarlo como límite sin contarlas era un aval falso:
   * un archivo ajeno de seis líneas —el caso de uso entero de `factory-structural`— salía con cero
   * incidencias bajo una fila que decía «límite: 2 líneas».
   */
  maxLines: number;
  minDurationMs: number;
  maxDurationMs: number;
  maxCharactersPerSecond: number;
  minGapMs: number;
}

/**
 * Un perfil de QC: un nombre, unos límites y qué severidad tiene cada código bajo ellos.
 *
 * **Un perfil MIDE, no RECOMPONE.** Cambiar de perfil vuelve a evaluar los cues tal y como están y
 * no reescribe ni uno. El motivo es que el reporte es un instrumento de medida: si elegir un perfil
 * más estricto reenvolviera las líneas en silencio, el documento diría «0 incidencias» sobre un
 * archivo distinto del que el usuario ya entregó, y estaría mintiendo. Recomponer hacia un perfil es
 * una acción aparte y explícita; su único puente es `subtitleConfigFromQcProfile`.
 */
export interface QcProfile {
  /**
   * Identificador estable. Es lo que se persiste entre sesiones y lo que la interfaz usa para
   * traducir el nombre de un perfil de fábrica, así que no cambia aunque cambie el nombre.
   */
  id: string;
  /**
   * Nombre visible. Los de fábrica se llaman por sus límites a propósito, para que nadie los lea
   * como un sello de conformidad; los del usuario los escribe el usuario. La interfaz puede
   * sustituirlo por su traducción antes de exportar: lo que no cambia es el `id`.
   */
  name: string;
  origin: "factory" | "user";
  limits: QcLimits;
  severity: QcSeverityMap;
}

/** Severidad de fábrica: exactamente la que estaba escrita a mano antes de que hubiera perfiles. */
const DEFAULT_QC_SEVERITY: QcSeverityMap = {
  overlap: "blocking",
  empty: "blocking",
  past_media: "blocking",
  line_too_long: "blocking",
  short_gap: "blocking",
  // Criterio editorial: un cue rápido o corto se entrega y se discute, no devuelve el archivo.
  duration: "advisory",
  reading_speed: "advisory",
  // Y las líneas de más no: una tercera línea donde la especificación dice dos tapa imagen y la casa
  // de subtitulado devuelve el archivo, igual que una línea demasiado larga. Ver `QC_REPORT_ONLY_CODES`.
  too_many_lines: "blocking"
};

/** El perfil con el que se mide cuando el usuario no ha elegido ninguno. */
export const DEFAULT_QC_PROFILE_ID = "factory-default";

/**
 * Perfiles de fábrica: éste y los dos de `FACTORY_QC_PROFILES`, que se declaran justo debajo.
 *
 * **De dónde sale cada número, y qué no son estos perfiles.** Ninguno reproduce la norma de una
 * plataforma ni de una casa de subtitulado concreta, y este programa no puede afirmar que lo haga:
 * esas hojas de especificación son documentos privados que cambian por cliente, por contrato y por
 * idioma. Están nombrados por sus límites a propósito, para que nadie los lea como un sello de
 * conformidad. **Antes de entregar, contrasta cada número con la hoja de especificación de tu
 * cliente**; si no coincide, crea un perfil propio, que para eso existen los del usuario.
 *
 * **Los nombres enumeran sólo parte de lo que el reporte mide, nunca más.** Se quedaron sin el «× 2»
 * de las líneas por cue cuando el reporte no las comprobaba; ahora sí las cuenta —ver
 * `QcLimits.maxLines`— y el nombre sigue sin decirlo, que es el lado seguro: un nombre corto no
 * promete nada, y la lista completa de lo comprobado está en las filas `check` del documento. La
 * velocidad de lectura se mide con la tolerancia que el propio reporte declara en la fila
 * `limit,reading_speed_tolerance`.
 *
 * - `factory-default` reproduce exactamente `DEFAULT_SUBTITLE_CONFIG` —los límites con los que este
 *   programa lleva componiendo desde el principio— y la severidad de siempre. Sus 80 ms son dos
 *   fotogramas a 25 fps (D-029, D-030).
 * - `factory-strict` es el predeterminado apretado por una regla declarada, no por una norma
 *   externa: línea más corta —37 caracteres es el ancho conservador que el subtitulado europeo
 *   heredó de la línea de teletexto de 40 columnas menos márgenes—, lectura más lenta, un segundo
 *   menos de duración máxima y 100 ms de separación, que son dos fotogramas y medio a 25 fps y
 *   siguen bastando si el material acaba entregándose a 24. Además mide **la velocidad de lectura y
 *   la duración como incumplimiento**: es el caso que justifica que la severidad sea por perfil.
 * - `factory-structural` sirve para revisar un archivo ajeno: comprueba sólo lo que hace que se
 *   rechace por formato y **apaga a propósito** la velocidad de lectura y la duración. El reporte
 *   enumera lo apagado, que es lo que permite que `off` exista sin convertir el documento en un aval
 *   falso.
 */
export const DEFAULT_QC_PROFILE: QcProfile = {
  id: DEFAULT_QC_PROFILE_ID,
  name: "Predeterminado · 42 caracteres · 17 cps · 80 ms",
  origin: "factory",
  limits: qcLimitsFromSubtitleConfig(DEFAULT_SUBTITLE_CONFIG),
  severity: DEFAULT_QC_SEVERITY
};

/** Ver `DEFAULT_QC_PROFILE`: los tres perfiles de fábrica, en el orden en que se ofrecen. */
export const FACTORY_QC_PROFILES: readonly QcProfile[] = [
  DEFAULT_QC_PROFILE,
  {
    id: "factory-strict",
    name: "Estricto · 37 caracteres · 15 cps · 100 ms",
    origin: "factory",
    limits: {
      maxCharactersPerLine: 37,
      maxLines: 2,
      minDurationMs: 1_000,
      maxDurationMs: 6_000,
      maxCharactersPerSecond: 15,
      minGapMs: 100
    },
    severity: { ...DEFAULT_QC_SEVERITY, duration: "blocking", reading_speed: "blocking" }
  },
  {
    id: "factory-structural",
    name: "Sólo estructura · 42 caracteres · 80 ms",
    origin: "factory",
    limits: qcLimitsFromSubtitleConfig(DEFAULT_SUBTITLE_CONFIG),
    severity: { ...DEFAULT_QC_SEVERITY, duration: "off", reading_speed: "off" }
  }
];

/** Códigos que el perfil trata como incumplimiento, en el orden de `QC_CODES`. */
export function qcBlockingCodes(profile: QcProfile): QcCode[] {
  return QC_CODES.filter((code) => profile.severity[code] === "blocking");
}

/**
 * Códigos que invalidan una entrega de SRT **con el perfil predeterminado**.
 *
 * Vive aquí y no en cada consumidor porque D-029 pide que «cualquier consumidor que enumere códigos»
 * contemple los nuevos: con la lista repartida a mano, añadir un código dejaba el QA propio ciego
 * justo a la regla recién añadida. Desde P1-14 se **deriva** del perfil predeterminado en vez de
 * escribirse a mano, de modo que quien no elige perfil obtiene exactamente el veredicto de antes y
 * la severidad deja de tener dos verdades. Quien sí tiene un perfil a mano debe usar
 * `qcBlockingCodes(perfil)`: esta constante ya no habla por él.
 *
 * **Se filtra a los códigos que el compositor puede emitir de verdad**, y ese filtro es la mitad del
 * contrato. Quien la consume compara contra los avisos de `validateCues` —`benchmark-core` hace
 * `warnings.some(...)`—, así que un código que sólo existe en el reporte nunca podría aparecer ahí:
 * dejarlo entrar no cambiaría un veredicto, pero convertiría la lista en una promesa de comprobar
 * algo que por esa vía no se comprueba. Ver `QC_REPORT_ONLY_CODES`.
 */
export const DELIVERY_BLOCKING_WARNING_CODES: readonly SubtitleWarningCode[] =
  qcBlockingCodes(DEFAULT_QC_PROFILE).filter(isSubtitleWarningCode);

export interface SubtitleCue {
  id: number;
  startMs: number;
  endMs: number;
  lines: string[];
  text: string;
  words: WordTiming[];
}

export interface CompositionResult {
  cues: SubtitleCue[];
  warnings: SubtitleWarning[];
  srt: string;
}

export function readingCharacterCount(text: string): number {
  return [...text].filter((character) => /[\p{L}\p{N}]/u.test(character)).length;
}

export function subtitleReadingSpeed(text: string, durationMs: number): number {
  if (!Number.isFinite(durationMs) || durationMs <= 0) return Number.POSITIVE_INFINITY;
  return readingCharacterCount(text) / (durationMs / 1_000);
}

function isSentenceEnd(text: string): boolean {
  return /[.!?…][”’"')\]]?$/.test(text);
}

function lineLength(tokens: string[]): number {
  // Se mide la línea tal y como se va a escribir, no la suma con espacios: en chino y en japonés los
  // tokens se pegan, y contar un espacio que nunca se escribe hacía caber menos texto del que cabe.
  // Ver `joinTokens`, junto a la detección de escrituras que ya usaba el control de calidad.
  return joinTokens(tokens).length;
}

/** Deterministic line breaking: minimize raggedness and prefer punctuation at a line end. */
export function wrapWords(tokens: string[], maxCharacters: number, maxLines = 2): string[] | null {
  if (tokens.length === 0) return [];
  const memo = new Map<string, { lines: string[]; score: number } | null>();

  function visit(index: number, remainingLines: number): { lines: string[]; score: number } | null {
    const key = `${index}:${remainingLines}`;
    if (memo.has(key)) return memo.get(key) ?? null;
    if (index === tokens.length) return { lines: [], score: 0 };
    if (remainingLines === 0) return null;

    let best: { lines: string[]; score: number } | null = null;
    for (let end = index + 1; end <= tokens.length; end += 1) {
      const slice = tokens.slice(index, end);
      const length = lineLength(slice);
      const indivisible = slice.length === 1 && length > maxCharacters;
      if (length > maxCharacters && !indivisible) break;
      const tail = visit(end, remainingLines - 1);
      if (!tail) continue;
      const unused = Math.max(0, maxCharacters - Math.min(length, maxCharacters));
      const punctuationBonus = isSentenceEnd(slice.at(-1) ?? "") ? -Math.floor(maxCharacters * 0.35) : 0;
      const score = unused * unused + punctuationBonus + tail.score;
      if (!best || score < best.score) best = { lines: [joinTokens(slice), ...tail.lines], score };
    }
    memo.set(key, best);
    return best;
  }

  return visit(0, maxLines)?.lines ?? null;
}

function validateConfig(config: SubtitleConfig): void {
  if (!Number.isInteger(config.maxCharactersPerLine) || config.maxCharactersPerLine < 1 || config.maxCharactersPerLine > 80) {
    throw new RangeError("Los caracteres por línea deben ser un entero entre 1 y 80.");
  }
  if (!Number.isInteger(config.maxLines) || config.maxLines < 1 || config.maxLines > 4) {
    throw new RangeError("El máximo de líneas debe ser un entero entre 1 y 4.");
  }
  if (config.minDurationMs < 1 || config.maxDurationMs < config.minDurationMs) {
    throw new RangeError("El intervalo de duración de cues no es válido.");
  }
  if (config.maxDurationMs > MAX_CUE_DURATION_MS) {
    throw new RangeError(
      `La duración máxima de un cue no puede pasar de ${MAX_CUE_DURATION_MS} milisegundos.`
    );
  }
  if (
    !Number.isInteger(config.minGapMs)
    || config.minGapMs < MIN_GAP_RANGE_MS.minimum
    || config.minGapMs > MIN_GAP_RANGE_MS.maximum
  ) {
    throw new RangeError(
      `La separación mínima entre cues debe ser un entero entre ${MIN_GAP_RANGE_MS.minimum} y ${MIN_GAP_RANGE_MS.maximum} milisegundos.`
    );
  }
}

/**
 * Separación que el compositor abre de verdad entre dos cues.
 *
 * El suelo estructural es 1 ms porque dos cues que comparten un milisegundo se solapan para
 * cualquier reproductor y para `validateCues`. Por eso `minGapMs: 0` no significa «pegados» sino
 * «sin exigencia editorial», y reproduce exactamente la salida anterior a P1-18, igual que 1.
 */
function requiredGapMs(config: SubtitleConfig): number {
  return Math.max(STRUCTURAL_GAP_MS, config.minGapMs);
}

function shouldBreakBefore(current: WordTiming[], next: WordTiming, config: SubtitleConfig): boolean {
  if (current.length === 0) return false;
  const first = current[0];
  const previous = current.at(-1);
  if (!first || !previous) return false;
  const candidate = [...current, next];
  if (!wrapWords(candidate.map((word) => word.text), config.maxCharactersPerLine, config.maxLines)) return true;
  if (next.endMs - first.startMs > config.maxDurationMs) return true;
  const currentDuration = previous.endMs - first.startMs;
  const pause = next.startMs - previous.endMs;
  if (pause >= config.pauseBreakMs && currentDuration >= config.minDurationMs) return true;
  // La capacidad gastada se mide como se va a escribir: sin los espacios inventados, un cue chino
  // llegaba al 58 % de la capacidad mucho antes de tiempo y se cerraba con menos texto del que cabía.
  const used = joinTokens(current.map((word) => word.text)).length;
  const capacity = config.maxCharactersPerLine * config.maxLines;
  return isSentenceEnd(previous.text) && currentDuration >= config.minDurationMs && (pause >= 250 || used >= capacity * 0.58);
}

function toRawGroups(words: WordTiming[], config: SubtitleConfig): WordTiming[][] {
  const groups: WordTiming[][] = [];
  let current: WordTiming[] = [];
  for (const word of words) {
    if (shouldBreakBefore(current, word, config)) {
      groups.push(current);
      current = [];
    }
    current.push(word);
  }
  if (current.length > 0) groups.push(current);
  return groups;
}

/**
 * Coloca cada grupo en el tiempo.
 *
 * El inicio sale del habla y no se toca. Todo el ajuste ocurre en el final: es el único extremo que
 * se puede mover sin desincronizar la lectura, porque un cue puede desaparecer antes de que acabe la
 * frase sin que el ojo lo note, mientras que aparecer tarde sí se nota.
 */
function buildCues(groups: WordTiming[][], config: SubtitleConfig): SubtitleCue[] {
  const cues: SubtitleCue[] = [];
  const gap = requiredGapMs(config);
  for (let index = 0; index < groups.length; index += 1) {
    const words = groups[index] ?? [];
    const first = words[0];
    const last = words.at(-1);
    if (!first || !last) continue;
    const nextFirst = groups[index + 1]?.[0];
    const previous = cues.at(-1);
    const startMs = Math.max(first.startMs, previous ? previous.endMs + 1 : 0);
    // Techo estructural: no solapar el cue siguiente y no pasarse del medio ni de la duración máxima.
    const structuralEnd = Math.min(
      startMs + config.maxDurationMs,
      nextFirst ? nextFirst.startMs - 1 : (config.mediaDurationMs ?? Number.POSITIVE_INFINITY)
    );
    // Techo editorial: el recorte que abre la separación pedida con el cue siguiente.
    const separatedEnd = Math.min(
      structuralEnd,
      nextFirst ? nextFirst.startMs - gap : Number.POSITIVE_INFINITY
    );
    // Recortar por debajo de la duración legible sería peor que la separación corta: el usuario
    // acabaría con un cue que no da tiempo a leer. Cuando no caben las dos cosas se conserva la
    // duración mínima y `validateCues` reporta `short_gap` para que la decisión quede a la vista.
    const readableEnd = Math.min(structuralEnd, startMs + config.minDurationMs);
    const maximumEnd = Math.max(separatedEnd, readableEnd);
    const desiredEnd = Math.max(last.endMs, startMs + config.minDurationMs);
    const endMs = Math.max(startMs + 1, Math.min(desiredEnd, maximumEnd));
    const tokens = words.map((word) => word.text);
    // El texto del cue se une con la misma regla que sus líneas: si no, el cue entero llevaría unos
    // espacios que ninguna línea escribe, y es el texto lo que mide el control de calidad y lo que
    // acaba en el informe que el usuario le manda a su cliente.
    const lines = wrapWords(tokens, config.maxCharactersPerLine, config.maxLines) ?? [joinTokens(tokens)];
    cues.push({ id: cues.length + 1, startMs, endMs, lines, text: joinTokens(tokens), words });
  }
  return cues;
}

/**
 * Los avisos de siempre, en español, para la cola, el estudio y el QA propio.
 *
 * Desde P1-14 la medida no se calcula aquí: sale de `measureCues`, que es la misma que produce el
 * reporte de QC. Con dos implementaciones, el estudio y el documento que el usuario entrega a su
 * cliente podían acabar discrepando sobre el mismo archivo, y la que se corrigiera primero sería la
 * que decidiera quién tiene razón. El texto sí se queda aquí, porque es lo único que este contrato
 * añade: la interfaz no lo lee, traduce por código y medida.
 */
export function validateCues(cues: SubtitleCue[], config: SubtitleConfig): SubtitleWarning[] {
  const warnings: SubtitleWarning[] = [];
  // Sin los códigos que sólo existen en el reporte: éste es el aviso que cuentan la cola, el estudio
  // y el QA propio, y añadir uno aquí cambiaría de golpe lo que toda la aplicación llama defecto.
  // El descarte por tipo es la red por si alguna vez se miden con `reportOnly` activo por error.
  for (const measurement of measureCues(cues, qcLimitsFromSubtitleConfig(config), config.mediaDurationMs, false)) {
    const code = measurement.code;
    if (!isSubtitleWarningCode(code)) continue;
    warnings.push({ code, cueId: measurement.cueId, message: subtitleWarningMessage(code, measurement) });
  }
  return warnings;
}

function pad(value: number, width: number): string {
  return Math.trunc(value).toString().padStart(width, "0");
}

export function formatSrtTimestamp(milliseconds: number): string {
  const safe = Math.max(0, Math.round(milliseconds));
  const hours = Math.floor(safe / 3_600_000);
  const minutes = Math.floor((safe % 3_600_000) / 60_000);
  const seconds = Math.floor((safe % 60_000) / 1_000);
  const millis = safe % 1_000;
  return `${pad(hours, 2)}:${pad(minutes, 2)}:${pad(seconds, 2)},${pad(millis, 3)}`;
}

/**
 * Lee un SRT ya escrito.
 *
 * Tolera lo que el formato admite en la práctica: BOM, saltos CRLF o LF, numeración ausente o
 * desordenada y líneas en blanco de más. No corrige tiempos ni reordena: si un archivo viene mal,
 * conviene que se note al usarlo y no que se arregle en silencio.
 */
export function parseSrt(content: string): SubtitleCue[] {
  const normalized = content.replace(/^﻿/u, "").replace(/\r\n?/gu, "\n");
  const cues: SubtitleCue[] = [];
  for (const block of normalized.split(/\n{2,}/u)) {
    const lines = block.split("\n").filter((line) => line.trim().length > 0);
    if (lines.length === 0) continue;
    // La numeración es opcional: hay exportadores que la omiten.
    const timingIndex = lines.findIndex((line) => line.includes("-->"));
    if (timingIndex < 0) continue;
    const match = /(\d+):(\d{2}):(\d{2})[,.](\d{1,3})\s*-->\s*(\d+):(\d{2}):(\d{2})[,.](\d{1,3})/u
      .exec(lines[timingIndex]!);
    if (!match) continue;
    const toMs = (h: string, m: string, s: string, ms: string): number =>
      Number(h) * 3_600_000 + Number(m) * 60_000 + Number(s) * 1_000 + Number(ms.padEnd(3, "0"));
    const startMs = toMs(match[1]!, match[2]!, match[3]!, match[4]!);
    const endMs = toMs(match[5]!, match[6]!, match[7]!, match[8]!);
    const textLines = lines.slice(timingIndex + 1).map((line) => line.trim()).filter(Boolean);
    if (textLines.length === 0) continue;
    cues.push({
      id: cues.length + 1,
      startMs,
      endMs,
      lines: textLines,
      // Las líneas se conservan carácter a carácter; el texto se reconstruye con la misma regla con
      // la que se compone, porque si no un cue japonés releído gana un espacio entre sus dos líneas
      // que el archivo no tiene, y ese espacio inventado viaja al informe y al NLE.
      text: joinTokens(textLines),
      // Un SRT no lleva marcas por palabra; recuperarlas exige el normalizado del trabajo.
      words: []
    });
  }
  return cues;
}

export function serializeSrt(cues: SubtitleCue[]): string {
  const blocks = cues.map((cue) => [
    String(cue.id),
    `${formatSrtTimestamp(cue.startMs)} --> ${formatSrtTimestamp(cue.endMs)}`,
    ...cue.lines
  ].join("\r\n"));
  return `${blocks.join("\r\n\r\n")}\r\n`;
}

export function composeSubtitles(words: WordTiming[], overrides: Partial<SubtitleConfig> = {}): CompositionResult {
  const config: SubtitleConfig = { ...DEFAULT_SUBTITLE_CONFIG, ...overrides };
  validateConfig(config);
  const normalized = words
    .map((word) => ({ ...word, text: word.text.trim(), startMs: Math.max(0, Math.round(word.startMs)), endMs: Math.round(word.endMs) }))
    .filter((word) => word.text.length > 0 && word.endMs > word.startMs)
    .sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs);
  const cues = buildCues(toRawGroups(normalized, config), config);
  const warnings = validateCues(cues, config);
  return { cues, warnings, srt: serializeSrt(cues) };
}

/**
 * Unidad de una medida. Va como dato y no dentro del texto porque la interfaz lo traduce a nueve
 * idiomas y el CSV necesita el número en una columna, no dentro de una frase en español.
 *
 * Sólo están las unidades que una incidencia puede llevar de verdad. Las filas del CSV que no son
 * incidencias —los límites del perfil, los recuentos, la cadencia— llevan además otras etiquetas en
 * esa misma columna; ver `qcReportRows`.
 */
export type QcMeasurementUnit = "characters" | "lines" | "characters-per-second" | "milliseconds" | "none";

/**
 * Lo único que la evaluación mira de un cue.
 *
 * Es deliberadamente menos que un `SubtitleCue`: sin las palabras temporizadas, medir no puede
 * recomponer aunque alguien lo intente, y un cue editado a mano en el estudio —que ya no tiene
 * palabras que lo respalden— se mide igual que uno recién compuesto.
 */
export type QcMeasurableCue = Pick<SubtitleCue, "id" | "startMs" | "endMs" | "lines" | "text">;

/** Una medida contra un límite, todavía sin la severidad que le pone el perfil. */
export interface QcMeasurement {
  code: QcCode;
  cueId: number;
  startMs: number;
  endMs: number;
  text: string;
  /** Lo medido. `null` cuando el incumplimiento no es una magnitud: un cue vacío no tiene medida. */
  measured: number | null;
  /** El límite del perfil contra el que se comparó, en la misma unidad. */
  limit: number | null;
  unit: QcMeasurementUnit;
}

/** Una incidencia del reporte: la medida más la severidad efectiva bajo el perfil aplicado. */
export interface QcIssue extends QcMeasurement {
  severity: QcIssueSeverity;
}

/**
 * Escrituras que se parten **dentro de la línea sin necesidad de un espacio**.
 *
 * Existen porque la exención de `line_too_long` se probaba con «no lleva espacios», y esa pregunta no
 * es la que hay que hacer. Lo que exime a una línea larga es no poder arreglarla: un token único e
 * irrompible —una URL, un compuesto alemán— más largo que el límite no se parte por un espacio que no
 * existe, y acusarlo es ruido sobre el que el usuario no puede actuar. Pero en chino y en japonés no
 * hay espacios **entre palabras** y la línea se parte casi en cualquier punto, así que con la prueba
 * vieja una entrega en CJK no se comprobaba jamás: 90 caracteres chinos bajo un perfil de 42 salían
 * limpios. Es el aval falso que este módulo existe para no firmar, y desde P1-14 el perfil además
 * **publica** ese 42 dentro del documento que el usuario le manda a su cliente.
 *
 * - Han, hiragana, katakana y hangul: la escritura del este de Asia no separa palabras con espacios y
 *   el salto de línea cae entre caracteres. Es el caso que motivó el arreglo.
 * - Tailandés, lao, jemer y birmano: tampoco separan palabras con espacios. Aquí este programa no
 *   sabe dónde está el corte —haría falta un diccionario—, pero quien subtitula sí, y el aviso le
 *   dice algo sobre lo que puede actuar. Que el compositor no sepa partirlo no lo convierte en
 *   irrompible; son dos preguntas distintas.
 *
 * Se comprueba por escritura y no por «tiene puntuación»: el guion, la barra y el punto son justo lo
 * que lleva dentro una URL larga, que es el caso legítimo de la exención. Se usa `Script=` y no
 * `Script_Extensions=` a propósito: con las extensiones, U+00B7 —el punto medio catalán y el que
 * separa los nombres de los perfiles de fábrica— cuenta como han y le quitaría la exención a una
 * línea latina sin espacios. Añadir una escritura más es añadirla a esta lista; el criterio para
 * hacerlo es que la escritura parta entre caracteres, no que sea difícil de leer.
 */
const INTRA_LINE_BREAKING_SCRIPTS =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;

/**
 * Escrituras que **sí separan las palabras con espacio** aunque partan la línea entre caracteres.
 *
 * Es una excepción declarada sobre `INTRA_LINE_BREAKING_SCRIPTS`, no una segunda detección: la lista
 * de escrituras sigue siendo una sola, y añadir una allí la cubre aquí también. Existe porque son dos
 * preguntas distintas y aquella lista sólo contesta la primera. «¿Se puede partir esta línea sin que
 * haya un espacio?» es cierta para el hangul —el coreano parte entre sílabas, y por eso está allí—,
 * pero «¿se escriben dos palabras seguidas, sin espacio?» es falsa: el coreano tiene 띄어쓰기 y separa
 * sus palabras con espacio como el español. Pegar sus tokens escribiría mal el idioma, así que la
 * corrección que arregla el chino y el japonés habría roto el tercero de los tres idiomas afectados.
 */
const SPACED_WORD_SCRIPTS = /\p{Script=Hangul}/u;

/**
 * Caracteres que no declaran ninguna escritura: puntuación, cifras, signos y marcas heredadas.
 *
 * Se saltan al mirar el borde de un token porque no dicen de qué idioma es lo que tienen al lado. El
 * caso que obliga a esto no es la puntuación sino **la prolongación katakana ー**: es letra (`Lm`),
 * así que buscar «la última letra» la encontraría, pero su escritura es `Common`, y entonces
 * «コーヒー» dejaría de parecer japonés y el espacio volvería en la palabra katakana más corriente que
 * existe. Con el punto ideográfico 。 y el corchete 」 pasa lo mismo por el mismo motivo.
 */
const SCRIPTLESS_CHARACTER = /[\p{Script=Common}\p{Script=Inherited}]/u;

/** Un carácter de una escritura que escribe sus palabras seguidas, sin espacio entre ellas. */
function isSpacelessScriptCharacter(character: string): boolean {
  return INTRA_LINE_BREAKING_SCRIPTS.test(character) && !SPACED_WORD_SCRIPTS.test(character);
}

/**
 * El carácter del borde de un token que sí declara escritura, saltando lo que no declara ninguna.
 *
 * Se recorre por puntos de código y no por unidades UTF-16: partir un par sustituto daría media letra
 * y buena parte del han extendido vive fuera del plano básico. Un token que no declara escritura por
 * ninguna parte —un guion de diálogo, una cifra suelta— devuelve `undefined`, y entonces se une con
 * espacio, que es el comportamiento de siempre y el lado conservador.
 */
function scriptEdgeCharacter(token: string, edge: "start" | "end"): string | undefined {
  const characters = [...token];
  if (edge === "end") characters.reverse();
  return characters.find((character) => !SCRIPTLESS_CHARACTER.test(character));
}

/**
 * Si dos tokens contiguos se escriben pegados. Sólo cuando **las dos** escrituras escriben seguido.
 *
 * La frontera mixta conserva el espacio, y es una decisión, no un descuido: con
 * `["Hola", "世界", "otra", "vez"]` sale «Hola 世界 otra vez». La tipografía japonesa fina mete un
 * cuarto de cuadratín entre el latino y el ideograma, pero eso es un ancho y un SRT no expresa
 * anchos —U+2009 no lo dibujan todos los reproductores y U+3000 es demasiado—, y quitar el espacio
 * del todo pegaría dos palabras de idiomas distintos: «世界otra» no es una palabra en ninguna de las
 * dos escrituras. El espacio corriente no pierde información y es lo que hace el gremio.
 */
function tokensJoinWithoutSpace(left: string, right: string): boolean {
  const end = scriptEdgeCharacter(left, "end");
  const start = scriptEdgeCharacter(right, "start");
  if (end === undefined || start === undefined) return false;
  return isSpacelessScriptCharacter(end) && isSpacelessScriptCharacter(start);
}

/**
 * Un token que no declara escritura propia hereda la del texto que lo rodea.
 *
 * **La puntuación del este de Asia es `Script=Common`**: `。`, `、`, `，`, `「` y `」` no pertenecen a
 * ninguna escritura, exactamente igual que la coma latina. Mientras el alineador la devuelva pegada a
 * su palabra no hay problema, pero en cuanto llega como token suelto —y llega— la regla de arriba no
 * encuentra escritura en ninguno de sus dos lados y cae al espacio: `こんにちは 。 元気`. Es el mismo
 * defecto que P1-20 elimina, en el mismo idioma, entrando por la puerta de al lado.
 *
 * Heredar del contexto lo resuelve sin listar puntuación signo a signo —una lista así se queda corta
 * el día que aparezca un signo nuevo— y **no toca el latino**: allí lo que rodea también es latino,
 * que se escribe con espacios, así que `Hola , mundo` sigue saliendo como salía. Lo que cambia es
 * sólo lo que ya se escribía seguido.
 */
function scriptOfTokenOr(token: string, heredada: string | undefined): string | undefined {
  return scriptEdgeCharacter(token, "start") === undefined ? heredada : scriptEdgeCharacter(token, "end");
}

/**
 * Une los tokens de una línea. **Sustituye a `join(" ")` en todo el compositor** (P1-20).
 *
 * El alineador devuelve tokens y el compositor los pegaba siempre con un espacio, así que un cue
 * chino salía «字 字 字 字». No es cosmético: es ortografía incorrecta —un cliente japonés devuelve la
 * entrega antes de leerla— y además infla la longitud de la línea, de modo que el corte por ancho
 * dejaba fuera texto que cabía y el propio recuento del programa medía caracteres que nunca se
 * escriben. Afectaba a tres de los nueve idiomas de la interfaz.
 *
 * **Por qué esto no lleva bandera de compatibilidad y P1-18 sí.** Aquel cambio movía TIEMPOS que una
 * entrega ya había fijado, y el valor viejo seguía siendo una opción editorial legítima —`--gap 1` es
 * «sin exigencia editorial»—, así que reproducir una entrega anterior costaba un parámetro que ya
 * existía. Aquí lo que cambia es el TEXTO, y el texto viejo está mal escrito en su idioma: una
 * bandera para volver a él sería una opción de configuración para producir un defecto, y no hay hoja
 * de especificación que la pida. Tampoco hace falta para reproducir nada, que es el punto: un SRT ya
 * entregado se lee y se reescribe carácter a carácter —`parseSrt` conserva las líneas del archivo y
 * `serializeSrt` las escribe tal cual—, así que ningún archivo existente cambia; lo que cambia es lo
 * que sale de una composición nueva. Y en latino la salida es idéntica: esta función sólo se aparta
 * de `join(" ")` cuando las dos escrituras de la frontera escriben seguido.
 *
 * Se exporta —es la pareja de `wrapWords`— porque la regla no puede vivir en dos sitios: cualquier
 * camino que vuelva a unir tokens o líneas fuera de este paquete tiene que unirlos igual, o el mismo
 * cue acabará escrito de dos maneras según por dónde haya pasado.
 */
export function joinTokens(tokens: readonly string[]): string {
  const [first, ...rest] = tokens;
  if (first === undefined) return "";
  let joined = first;
  /**
   * Se arrastra la última escritura CONOCIDA, no el último token: un token de pura puntuación no
   * declara ninguna, y sin esta memoria la decisión caería al espacio a los dos lados del signo. Ver
   * `scriptOfTokenOr`.
   *
   * Y si el primer token tampoco la declara se mira hacia adelante, porque el caso no es raro: en
   * japonés un diálogo empieza por `「`, y sin esto el cue saldría con un espacio detrás de la
   * comilla de apertura.
   */
  let escrituraPrevia = scriptEdgeCharacter(first, "end")
    ?? tokens.map((token) => scriptEdgeCharacter(token, "start")).find((escritura) => escritura !== undefined);
  for (const token of rest) {
    const inicio = scriptEdgeCharacter(token, "start") ?? escrituraPrevia;
    const pegan = inicio !== undefined
      && escrituraPrevia !== undefined
      && isSpacelessScriptCharacter(escrituraPrevia)
      && isSpacelessScriptCharacter(inicio);
    joined += pegan ? token : ` ${token}`;
    escrituraPrevia = scriptOfTokenOr(token, escrituraPrevia);
  }
  return joined;
}

/**
 * Separadores que ofrecen un corte, además del espacio corriente.
 *
 * No se usa `\s`, y ésa es la razón de que esto sea una lista y no una clase: `\s` incluye U+00A0 y
 * U+202F, que existen **precisamente para prohibir el corte**, así que tomarlos por una oportunidad
 * de partir sería justo la confusión que este arreglo deshace. Entran en cambio los espacios
 * tipográficos —U+2000 a U+200A, U+3000— y U+200B, que es literalmente un punto de corte sin ancho y
 * es lo que un SRT tailandés o jemer bien preparado trae dentro.
 */
const LINE_BREAK_OPPORTUNITIES = /[   -​ 　]/u;

/**
 * Si una línea admite algún corte, que es lo único que hace accionable el aviso `line_too_long`.
 *
 * Ver `INTRA_LINE_BREAKING_SCRIPTS` para el otro camino: una escritura que parte entre caracteres no
 * necesita ningún separador.
 */
export function isBreakableSubtitleLine(line: string): boolean {
  return LINE_BREAK_OPPORTUNITIES.test(line) || INTRA_LINE_BREAKING_SCRIPTS.test(line);
}

/**
 * Mide un documento contra unos límites. **Es la única implementación de qué cuenta como
 * incidencia**: de aquí salen tanto los avisos de `validateCues` como el reporte de QC.
 *
 * Sólo lee. No reordena, no recompone, no toca un cue ni devuelve uno. El orden de salida es el de
 * siempre —por cue, y dentro del cue vacío, duración, solape o separación, líneas largas, líneas de
 * más, velocidad y fuera del medio— porque es el que ya veía el usuario en el estudio.
 *
 * `reportOnly` decide si se miden además los códigos que sólo existen en el reporte. Es un parámetro
 * y no dos funciones para que siga habiendo **una sola implementación de qué cuenta como
 * incidencia**; y no es siempre `true` porque `validateCues` alimenta la cola, el estudio y el QA
 * propio, y ahí un código nuevo cambiaría lo que media aplicación cuenta como defecto. Ver
 * `QC_REPORT_ONLY_CODES`.
 */
function measureCues(
  cues: readonly QcMeasurableCue[],
  limits: QcLimits,
  mediaDurationMs: number | null | undefined,
  reportOnly: boolean
): QcMeasurement[] {
  const media = usableQcMediaDurationMs(mediaDurationMs);
  const measurements: QcMeasurement[] = [];
  for (let index = 0; index < cues.length; index += 1) {
    const cue = cues[index];
    if (!cue) continue;
    const add = (
      code: QcCode,
      measured: number | null,
      limit: number | null,
      unit: QcMeasurementUnit
    ): void => {
      measurements.push({
        code,
        cueId: cue.id,
        startMs: cue.startMs,
        endMs: cue.endMs,
        text: cue.text,
        measured,
        limit,
        unit
      });
    };
    if (!cue.text.trim()) add("empty", null, null, "none");
    const durationMs = cue.endMs - cue.startMs;
    if (cue.endMs <= cue.startMs || durationMs < limits.minDurationMs || durationMs > limits.maxDurationMs) {
      // El límite que se reporta es el que se rompió, no el intervalo entero: una columna «límite»
      // con «1000–7000» dentro obligaría a partir la cadena para compararla, que es justo lo que
      // este modelo existe para no hacer.
      const broken = durationMs > limits.maxDurationMs ? limits.maxDurationMs : limits.minDurationMs;
      add("duration", durationMs, broken, "milliseconds");
    }
    const previous = cues[index - 1];
    const gapMs = previous ? cue.startMs - previous.endMs : Number.POSITIVE_INFINITY;
    if (previous && gapMs <= 0) {
      add("overlap", gapMs, STRUCTURAL_GAP_MS, "milliseconds");
    } else if (previous && gapMs < limits.minGapMs) {
      // Se avisa en el cue de la derecha, igual que el solape, porque es el par lo que falla. La
      // corrección siempre es recortar el OUT del anterior: mover este IN desincronizaría la lectura.
      add("short_gap", gapMs, limits.minGapMs, "milliseconds");
    }
    for (const line of cue.lines) {
      if (line.length > limits.maxCharactersPerLine && isBreakableSubtitleLine(line)) {
        // Una incidencia por línea larga y no una por cue: si un cue rompe el límite dos veces, el
        // documento tiene que enseñar las dos medidas.
        add("line_too_long", line.length, limits.maxCharactersPerLine, "characters");
      }
    }
    // Y aquí sí una sola por cue: lo que se mide es el cue entero contra el límite del perfil, y no
    // hay nada que enseñar dos veces. Cuenta las líneas tal y como vienen —`parseSrt` conserva las
    // del bloque y el estudio las del usuario—, sin normalizar ni descartar las vacías: una línea en
    // blanco de más ocupa pantalla igual y la casa de subtitulado la cuenta.
    if (reportOnly && cue.lines.length > limits.maxLines) {
      add("too_many_lines", cue.lines.length, limits.maxLines, "lines");
    }
    const cps = subtitleReadingSpeed(cue.text, durationMs);
    if (cps > limits.maxCharactersPerSecond + READING_SPEED_WARNING_MARGIN) {
      // Se reporta el límite declarado del perfil, no el límite más la tolerancia: la tolerancia no
      // mueve el número que el cliente contrató. Pero sí desplaza el disparo —con 17 el primer cue
      // marcado está en 18,01—, así que el reporte la publica en su propia fila y en el caveat
      // `reading-speed-tolerance`. Antes no la declaraba en ninguna parte, y entonces el documento
      // contaba una cosa en `blocking_issues` y otra a quien filtrara sus filas por `measured`.
      add("reading_speed", cps, limits.maxCharactersPerSecond, "characters-per-second");
    }
    if (media !== null && cue.endMs > media) {
      add("past_media", cue.endMs, media, "milliseconds");
    }
  }
  return measurements;
}

/**
 * Los mensajes en español de siempre. Ver `validateCues`.
 *
 * El código va aparte de la medida —y no se lee de `measurement.code`— para que el `switch` siga
 * siendo exhaustivo sobre los códigos del compositor: con el tipo ancho, olvidar un mensaje dejaría
 * de romper la compilación, que es lo único que garantiza que no salga `undefined` en un aviso.
 */
function subtitleWarningMessage(code: SubtitleWarningCode, measurement: QcMeasurement): string {
  switch (code) {
    case "empty":
      return "El cue está vacío.";
    case "duration":
      return "La duración del cue está fuera del intervalo permitido.";
    case "overlap":
      return "El cue se solapa con el anterior.";
    case "short_gap":
      return `Sólo hay ${measurement.measured} ms de separación con el cue anterior; el mínimo es ${measurement.limit} ms.`;
    case "line_too_long":
      return `Una línea supera ${measurement.limit} caracteres.`;
    case "reading_speed":
      return `Velocidad de lectura ${(measurement.measured ?? 0).toFixed(1)} cps.`;
    case "past_media":
      return "El cue termina después del medio.";
  }
}

/**
 * Cadencia con la que se emiten los códigos de tiempo del reporte.
 *
 * La fracción es opcional porque no siempre se conoce: `media-core` la trae exacta —24000/1001— y el
 * renderer sólo recibe el decimal (ver `DesktopMediaInspection.frameRate`). Se usa la fracción
 * cuando está y el decimal cuando no, y nunca se inventa una fracción a partir del decimal:
 * declarar 24/1 sobre un material a 23,976 es mentir sobre el material.
 */
export interface QcFrameRate {
  fps: number;
  numerator?: number | undefined;
  denominator?: number | undefined;
}

/**
 * Lo que el reporte advierte sobre sí mismo, como códigos estables que la interfaz traduce.
 *
 * Viajan dentro del documento a propósito. Un reporte que sólo enseña «0 incidencias» sin decir qué
 * no comprobó es un aval falso, y el cliente que lo recibe no tiene forma de saberlo.
 */
export type QcReportCaveat =
  /** Los límites son un punto de partida, no un contrato: hay que contrastarlos con el cliente. */
  | "limits-not-contractual"
  /**
   * La velocidad de lectura no se marca en el límite exacto sino a partir de él más
   * `READING_SPEED_WARNING_MARGIN`, y el reporte publica el límite contratado. Sin declararlo, un
   * cliente que filtrara el CSV por `measured > limit` obtendría un veredicto distinto del que
   * cuentan `blocking_issues` y `advisory_issues` sobre el mismo archivo.
   */
  | "reading-speed-tolerance"
  /** El perfil apagó códigos: este reporte no los comprobó. Ver `uncheckedCodes`. */
  | "checks-disabled"
  /** El perfil los pedía pero faltaba el dato para medirlos. Ver `unverifiableCodes`. */
  | "checks-unverifiable"
  /** Sin cadencia: los tiempos van en milisegundos, no en fotogramas. */
  | "frame-rate-unknown";

export interface QcEvaluationInput {
  cues: readonly QcMeasurableCue[];
  profile: QcProfile;
  /**
   * Duración del medio. Ausente —o cero, o no finita: ver `usableQcMediaDurationMs`— significa que no
   * se conoce, y entonces `past_media` no se puede comprobar: el reporte lo declara en vez de dar
   * por bueno lo que no midió.
   */
  mediaDurationMs?: number | undefined;
  frameRate?: QcFrameRate | null | undefined;
  /** Nombre del documento medido, sin ruta. Se recorta igualmente aquí; ver `qcDocumentLabel`. */
  documentName?: string | undefined;
  /**
   * Momento de la medida en ISO-8601. Entra como parámetro porque esta función es pura y porque un
   * reporte tiene que poder reproducirse: leer el reloj aquí haría que dos ejecuciones del mismo
   * documento no coincidieran nunca.
   */
  generatedAt?: string | undefined;
}

export interface QcReport {
  /** El perfil aplicado, entero y copiado, para que el documento se pueda verificar sin la aplicación. */
  profile: QcProfile;
  documentName: string;
  generatedAt: string | null;
  /** Cues examinados. «Sin incidencias» sobre cero cues no dice lo mismo que sobre ochocientos. */
  cueCount: number;
  mediaDurationMs: number | null;
  frameRate: QcFrameRate | null;
  /**
   * Sólo hay código de tiempo en fotogramas cuando se conoce la cadencia. `smpte-nondrop-hfr` es el
   * mismo conteo con el campo de fotogramas de **tres** dígitos, que es lo que obliga una cadencia de
   * más de 99 fps; se declara aparte porque un guion del cliente que parsee `HH:MM:SS:FF` se rompe
   * con él, y afirmar `smpte-nondrop` sobre `00:00:01:000` sería afirmar una convención que no se
   * cumple. Ver `formatQcTimecode`.
   */
  timecodeFormat: "smpte-nondrop" | "smpte-nondrop-hfr" | "milliseconds";
  issues: QcIssue[];
  counts: Record<QcIssueSeverity, number>;
  /** Códigos que el perfil apagó: lo que este reporte **no** comprobó. */
  uncheckedCodes: QcCode[];
  /** Códigos que el perfil pedía y no se pudieron medir por falta de datos. */
  unverifiableCodes: QcCode[];
  caveats: QcReportCaveat[];
}

/**
 * Evalúa un documento contra un perfil. Función pura y de **sólo lectura**.
 *
 * Cambiar de perfil es volver a llamar aquí con los mismos cues: no vuelve a transcribir, no vuelve
 * a componer y no toca un solo cue. Es la decisión de fondo de P1-14 y está escrita en el tipo: la
 * entrada es `QcMeasurableCue`, que no lleva palabras temporizadas, así que ni siquiera hay material
 * con el que recomponer desde aquí.
 */
export function evaluateQc(input: QcEvaluationInput): QcReport {
  // Medir con un perfil malformado no da un reporte peor: da uno que se contradice a sí mismo. Una
  // severidad ausente no suma en ningún recuento, así que la cabecera dice «0 incumplimientos, 0
  // consejos» sobre una tabla que lista incidencias con la columna de severidad vacía. Es el aval
  // falso que este módulo existe para no firmar, y por eso se valida aquí y no en quien llama:
  // `composeSubtitles` valida su configuración por el mismo motivo, y al otro lado del puente IPC el
  // perfil llega como `unknown`.
  validateQcProfile(input.profile);
  const profile = cloneQcProfile(input.profile);
  const mediaDurationMs = usableQcMediaDurationMs(input.mediaDurationMs);
  const issues: QcIssue[] = [];
  const counts: Record<QcIssueSeverity, number> = { blocking: 0, advisory: 0 };
  // Con los códigos del reporte: aquí sí se cuentan las líneas por cue. Ver `QC_REPORT_ONLY_CODES`.
  for (const measurement of measureCues(input.cues, profile.limits, mediaDurationMs, true)) {
    const severity = profile.severity[measurement.code];
    if (severity === "off") continue;
    // Una velocidad de lectura sobre un cue de duración cero sale infinita. En el aviso de siempre
    // eso se imprime tal cual y se sigue imprimiendo; en un documento que se envía a un cliente,
    // «Infinity» no es una medida. Y dejar sólo la celda vacía junto a un límite tampoco valía: era
    // una acusación sin cifra, indistinguible de un dato que falta. Así que la incidencia pasa
    // entera a la forma documentada de «esto no tiene magnitud» —medida, límite y unidad—, que es la
    // misma con la que se reporta un cue vacío. La duración inválida se reporta por su propio código.
    const measured = finiteOrNull(measurement.measured);
    const immeasurable = measurement.measured !== null && measured === null;
    issues.push({
      code: measurement.code,
      severity,
      cueId: measurement.cueId,
      startMs: measurement.startMs,
      endMs: measurement.endMs,
      measured,
      limit: immeasurable ? null : measurement.limit,
      unit: immeasurable ? "none" : measurement.unit,
      text: measurement.text
    });
    counts[severity] += 1;
  }
  const frameRate = usableQcFrameRate(input.frameRate);
  const declarations = qcReportDeclarations(profile, mediaDurationMs, frameRate);
  return {
    profile,
    documentName: qcDocumentLabel(input.documentName ?? ""),
    generatedAt: input.generatedAt ?? null,
    cueCount: input.cues.length,
    mediaDurationMs,
    frameRate,
    timecodeFormat: qcTimecodeFormat(frameRate),
    issues,
    counts,
    uncheckedCodes: declarations.uncheckedCodes,
    unverifiableCodes: declarations.unverifiableCodes,
    caveats: declarations.caveats
  };
}

/**
 * Lo que un informe declara **sobre sí mismo**: qué no comprobó, qué no pudo comprobar y de qué
 * advierte. Se deriva entero de tres datos —el perfil, la duración utilizable del medio y la
 * cadencia—, así que no hay forma de que el documento afirme más de lo que midió.
 *
 * Está fuera de `evaluateQc` porque tiene **dos** llamadores y no puede haber dos verdades sobre
 * cuándo advertir: el que mide y el que valida un informe que vuelve del renderer para exportarlo.
 * Ese segundo camino ya derivaba `uncheckedCodes` del perfil, pero aceptaba `unverifiableCodes` y las
 * advertencias condicionales tal y como se las mandaran, así que una carga con las dos listas vacías
 * sobre un informe sin duración de medio y con `past_media` encendido exportaba un documento que
 * declaraba comprobado lo que nadie pudo medir. Lo que cruza el puente IPC llega como `unknown`, y un
 * informe puede además haberse editado entre que se vio y que se exportó.
 *
 * El orden de las advertencias es parte del contrato: dos exportaciones del mismo documento tienen
 * que salir idénticas, y una de ellas puede venir de aquí y la otra de `evaluateQc`.
 */
export function qcReportDeclarations(
  profile: QcProfile,
  mediaDurationMs: number | null | undefined,
  frameRate: QcFrameRate | null | undefined
): Pick<QcReport, "uncheckedCodes" | "unverifiableCodes" | "caveats"> {
  const uncheckedCodes = QC_CODES.filter((code) => profile.severity[code] === "off");
  const unverifiableCodes: QcCode[] = [];
  // Hoy sólo hay un código que dependa de un dato externo al documento. Si mañana hay otro, va aquí y
  // los dos caminos se enteran a la vez.
  if (usableQcMediaDurationMs(mediaDurationMs) === null && profile.severity.past_media !== "off") {
    unverifiableCodes.push("past_media");
  }
  const caveats: QcReportCaveat[] = ["limits-not-contractual"];
  if (profile.severity.reading_speed !== "off") caveats.push("reading-speed-tolerance");
  if (uncheckedCodes.length > 0) caveats.push("checks-disabled");
  if (unverifiableCodes.length > 0) caveats.push("checks-unverifiable");
  if (!usableQcFrameRate(frameRate)) caveats.push("frame-rate-unknown");
  return { uncheckedCodes, unverifiableCodes, caveats };
}

function finiteOrNull(value: number | null): number | null {
  return value !== null && Number.isFinite(value) ? value : null;
}

/**
 * Duración del medio con la que se puede comprobar `past_media`. `null` significa «no se conoce».
 *
 * Ausente no es la única forma de no saberla, y la comprobación débil daba justo el aval falso que
 * este módulo persigue: un `NaN` —o un `Infinity`— comparaba falso contra todos los cues, así que no
 * marcaba ninguno y el reporte emitía el código como **comprobado**; un `0`, que es lo que devuelve
 * la inspección cuando el contenedor no declara duración, marcaba el documento entero. Ninguno de
 * los dos es una medida. Es la misma exigencia que `usableQcFrameRate` le hace a la cadencia.
 *
 * Se exporta para que el validador del proceso principal aplique **esta** regla y no una parecida:
 * ahí llega la duración de un informe que ya cruzó el puente, y con dos reglas distintas el mismo
 * documento podía declarar `past_media` comprobado en un lado y no medible en el otro.
 */
export function usableQcMediaDurationMs(value: number | null | undefined): number | null {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : null;
}

/** La cadencia sólo cuenta si se puede actuar sobre ella; el resto se trata como «no se sabe». */
function usableQcFrameRate(frameRate: QcFrameRate | null | undefined): QcFrameRate | null {
  if (!frameRate || !isUsableFrameRate(frameRate.fps)) return null;
  const exact = typeof frameRate.numerator === "number"
    && typeof frameRate.denominator === "number"
    && Number.isFinite(frameRate.numerator)
    && Number.isFinite(frameRate.denominator)
    && frameRate.numerator > 0
    && frameRate.denominator > 0;
  return exact
    ? { fps: frameRate.fps, numerator: frameRate.numerator, denominator: frameRate.denominator }
    : { fps: frameRate.fps };
}

/**
 * Código de tiempo del reporte: `HH:MM:SS:FF` cuando se conoce la cadencia y `HH:MM:SS,mmm` cuando
 * no.
 *
 * El reporte es lo que el cliente coteja contra su copia, y su copia está en fotogramas. Sin
 * cadencia se emiten milisegundos en vez de fingir una: es lo mismo que hace `resolveMinGap` con la
 * separación, y por el mismo motivo.
 *
 * **No es drop-frame.** A 29,97 y 59,94 el código no drop se separa poco a poco del reloj de pared;
 * quien entregue en drop-frame tiene que convertirlo. Se dice aquí y en el reporte —`timecodeFormat`
 * vale `smpte-nondrop`, o `smpte-nondrop-hfr` cuando la cadencia obliga a tres dígitos de
 * fotograma— porque un código de tiempo que no declara su convención no se puede cotejar. El conteo
 * usa la fracción exacta cuando está —24000/1001, no 24— y el denominador nominal para el campo de
 * fotogramas, que es como cuenta cualquier código de tiempo no drop.
 */
export function formatQcTimecode(milliseconds: number, frameRate?: QcFrameRate | null): string {
  const usable = usableQcFrameRate(frameRate);
  if (!usable) return formatSrtTimestamp(milliseconds);
  const safe = Math.max(0, Math.round(milliseconds));
  const numerator = usable.numerator ?? usable.fps;
  const denominator = usable.denominator ?? 1;
  const nominal = nominalFrameRate(usable.fps);
  const totalFrames = Math.floor(safe * numerator / (denominator * 1_000));
  const totalSeconds = Math.floor(totalFrames / nominal);
  const frames = totalFrames % nominal;
  const hours = Math.floor(totalSeconds / 3_600);
  const minutes = Math.floor((totalSeconds % 3_600) / 60);
  const seconds = totalSeconds % 60;
  return `${pad(hours, 2)}:${pad(minutes, 2)}:${pad(seconds, 2)}:${pad(frames, qcFrameFieldWidth(usable.fps))}`;
}

function nominalFrameRate(fps: number): number {
  return Math.max(1, Math.round(fps));
}

/**
 * En qué fotograma cae un milisegundo **en un archivo que se entrega**. Redondea al más próximo.
 *
 * Es distinta de `formatQcTimecode`, que trunca, y la diferencia no es un descuido de ninguna de las
 * dos: sirven para cosas distintas.
 *
 * - El informe de control de calidad **nombra el fotograma en el que estás**, para que quien lo lea
 *   escriba ese código en su montador y caiga encima del cue. Ahí truncar es lo correcto.
 * - Un archivo entregado **coloca** el cue, y ahí lo que importa es no perder por el camino lo que el
 *   compositor prometió.
 *
 * Y prometió algo concreto: P1-18 garantiza una separación mínima de dos fotogramas entre cues,
 * porque por debajo de eso una casa de subtitulado devuelve la entrega. Con truncamiento esa promesa
 * se rompe sola en las cadencias de cine. Medido a 24 fps, con la separación de 83 ms que da
 * `minGapForFrameRate(24)`:
 *
 * ```text
 * fin 1000 ms, inicio 1083 ms
 * truncando:  24 y 25  → 1 fotograma de separación   ← la promesa rota, en el archivo entregado
 * redondeando: 24 y 26 → 2 fotogramas                ← lo prometido
 * ```
 *
 * Lo cazó la lente de consistencia de la tanda del 23 de agosto de 2026: TTML truncaba y EBU-STL
 * redondeaba, así que el **mismo** trabajo exportado a los dos formatos colocaba los subtítulos en
 * fotogramas distintos. Eso es indefendible delante de un cliente, y por eso los formatos de entrega
 * comparten ahora esta función y no cada uno la suya.
 */
export function deliveryFramesFromMs(milliseconds: number, frameRate: QcFrameRate): number {
  const usable = usableQcFrameRate(frameRate);
  if (!usable) {
    throw new RangeError(`Una entrega por fotogramas necesita una cadencia utilizable, y llegó ${String(frameRate?.fps)}.`);
  }
  const safe = Math.max(0, milliseconds);
  const numerator = usable.numerator ?? usable.fps;
  const denominator = usable.denominator ?? 1;
  return Math.round(safe * numerator / (denominator * 1_000));
}

/**
 * `HH:MM:SS:FF` para un archivo que se entrega, con el conteo no drop que pide `ttp:timeBase="smpte"`.
 *
 * El ancho del campo de fotogramas sigue el mismo criterio que el informe: dos dígitos, y tres por
 * encima de 99 fps, porque recortarlos daría un número falso.
 */
export function formatDeliveryTimecode(milliseconds: number, frameRate: QcFrameRate): string {
  const usable = usableQcFrameRate(frameRate);
  if (!usable) {
    throw new RangeError(`Una entrega por fotogramas necesita una cadencia utilizable, y llegó ${String(frameRate?.fps)}.`);
  }
  const nominal = nominalFrameRate(usable.fps);
  const totalFrames = deliveryFramesFromMs(milliseconds, usable);
  const totalSeconds = Math.floor(totalFrames / nominal);
  const frames = totalFrames % nominal;
  return `${pad(Math.floor(totalSeconds / 3_600), 2)}:${pad(Math.floor((totalSeconds % 3_600) / 60), 2)}`
    + `:${pad(totalSeconds % 60, 2)}:${pad(frames, qcFrameFieldWidth(usable.fps))}`;
}

/**
 * Ancho del campo de fotogramas. Dos dígitos es lo que un cliente espera de `HH:MM:SS:FF`; por
 * encima de 99 fps —que `FRAME_RATE_RANGE` admite hasta 480— no caben, y recortarlos daría un número
 * falso, así que se ensancha y el reporte lo declara. Ver `QcReport.timecodeFormat`.
 */
function qcFrameFieldWidth(fps: number): number {
  return Math.max(2, String(nominalFrameRate(fps) - 1).length);
}

/** Qué convención emitió de verdad `formatQcTimecode` con esa cadencia. */
export function qcTimecodeFormat(frameRate: QcFrameRate | null): QcReport["timecodeFormat"] {
  if (!frameRate) return "milliseconds";
  return qcFrameFieldWidth(frameRate.fps) > 2 ? "smpte-nondrop-hfr" : "smpte-nondrop";
}

/**
 * Caracteres de control que no significan nada dentro de un informe: los C0 menos el tabulador, el
 * salto de línea y el retorno —que sí aparecen en un cue de dos líneas y son válidos donde acaban—,
 * más el DEL. Es el mismo juego que neutralizan `qcText` en el proceso principal y `escapeHtml` al
 * pintar el PDF.
 */
const QC_CONTROL_CHARACTERS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/gu;

/**
 * Un texto que va a entrar en el informe, con los caracteres de control ya neutralizados.
 *
 * Se sustituyen uno a uno por U+FFFD y no se borran: el informe publica medidas al lado del texto, y
 * quitar caracteres dejaría una fila que dice una longitud y un texto que tiene otra, es decir, dos
 * verdades dentro del mismo documento.
 *
 * Vive aquí, y no sólo en el validador del proceso principal, porque las etiquetas que el propio
 * núcleo compone —el nombre del documento y el del perfil— nunca pasan por él y acababan crudas en el
 * CSV. El PDF se salvaba porque `escapeHtml` los sustituye; el CSV es el otro archivo, y es justo el
 * que el usuario **envía a su cliente**: un NUL crudo basta para que varias herramientas lo traten
 * como binario y se nieguen a abrirlo.
 */
export function neutralizeQcControlCharacters(value: string): string {
  return value.replace(QC_CONTROL_CHARACTERS, "\uFFFD");
}

/**
 * Etiqueta del documento en el reporte: sólo el nombre, jamás una ruta.
 *
 * Invariante 8. El reporte es un archivo que el usuario **envía a su cliente**, y una ruta de
 * `C:\Users\<nombre>\…` dentro de él filtra su nombre real a un tercero. Se recorta aquí, y no en
 * quien llama, porque aquí es donde no se puede olvidar. Y por lo mismo se neutralizan aquí sus
 * caracteres de control: el nombre viene del sistema de archivos o del renderer y va entero a la fila
 * `summary,document` del CSV, que no los escapa. Sustituir, no borrar: ver
 * `neutralizeQcControlCharacters`.
 */
export function qcDocumentLabel(value: string): string {
  // El prefijo de unidad se quita aparte porque `C:entrega.srt` es una ruta relativa a la unidad y
  // no lleva separador: sin esto pasaba entera.
  const withoutDirectories = (value.split(/[\\/]/u).at(-1) ?? "").replace(/^[A-Za-z]:/u, "");
  return neutralizeQcControlCharacters(withoutDirectories).replace(/\s+/gu, " ").trim().slice(0, 120);
}

/** Los límites que un `SubtitleConfig` ya lleva dentro. */
export function qcLimitsFromSubtitleConfig(config: SubtitleConfig): QcLimits {
  return {
    maxCharactersPerLine: config.maxCharactersPerLine,
    maxLines: config.maxLines,
    minDurationMs: config.minDurationMs,
    maxDurationMs: config.maxDurationMs,
    maxCharactersPerSecond: config.maxCharactersPerSecond,
    minGapMs: config.minGapMs
  };
}

/**
 * Los límites de un perfil como configuración del compositor.
 *
 * **Éste es el único puente entre medir y recomponer, y existe para que recomponer hacia un perfil
 * tenga que escribirse.** Evaluar no lo llama jamás: un perfil mide y no recompone. Quien quiera
 * reenvolver un documento hacia un perfil pasa por aquí, y entonces es una acción explícita del
 * usuario —con su aviso de que los tiempos van a cambiar— y no un efecto secundario de elegir un
 * nombre en una lista.
 *
 * `pauseBreakMs` no viaja en el perfil porque no es un límite de entrega sino un criterio de corte
 * del compositor; se hereda del valor por defecto.
 */
export function subtitleConfigFromQcProfile(profile: QcProfile, mediaDurationMs?: number): SubtitleConfig {
  const config: SubtitleConfig = { ...DEFAULT_SUBTITLE_CONFIG, ...profile.limits };
  return mediaDurationMs === undefined ? config : { ...config, mediaDurationMs };
}

/** Copia profunda. El reporte guarda su propio perfil: mutarlo no puede alterar el de fábrica. */
export function cloneQcProfile(profile: QcProfile): QcProfile {
  return {
    id: profile.id,
    name: profile.name,
    origin: profile.origin,
    limits: { ...profile.limits },
    severity: { ...profile.severity }
  };
}

export function isQcSeverity(value: unknown): value is QcSeverity {
  return value === "blocking" || value === "advisory" || value === "off";
}

export function isSubtitleWarningCode(value: unknown): value is SubtitleWarningCode {
  return typeof value === "string" && (QC_WARNING_CODES as readonly string[]).includes(value);
}

/**
 * Un código del reporte, que es un juego más ancho que el del compositor.
 *
 * Existen los dos guardianes porque las dos preguntas son distintas y confundirlas fue el hueco: el
 * del compositor decide qué puede llevar un `SubtitleWarning`, éste decide qué puede llevar una fila
 * del documento que se entrega. Ver `QC_REPORT_ONLY_CODES`.
 */
export function isQcCode(value: unknown): value is QcCode {
  return typeof value === "string" && (QC_CODES as readonly string[]).includes(value);
}

/** Busca un perfil por id entre los de fábrica y los del usuario. `null` es «ya no existe». */
export function findQcProfile(id: string, userProfiles: readonly QcProfile[] = []): QcProfile | null {
  return [...FACTORY_QC_PROFILES, ...userProfiles].find((profile) => profile.id === id) ?? null;
}

/**
 * Comprueba un perfil antes de guardarlo o de medir con él. Lanza `RangeError` con el motivo.
 *
 * Los límites se validan con las mismas reglas que el compositor —`subtitleConfigFromQcProfile` más
 * `validateConfig`— porque un perfil con el que no se puede recomponer no es un perfil: sería una
 * lista que mide bien y revienta el día que alguien pulsa «recomponer con este perfil».
 */
export function validateQcProfile(profile: QcProfile): void {
  // El tipo se comprueba aparte y **antes** que el patrón: `RegExp.test` coacciona su argumento a
  // cadena, así que `test(undefined)` probaba el literal «undefined», encajaba con el patrón y un
  // perfil sin identificador entraba entero. Y el identificador no es decorativo: es lo que se
  // persiste, lo que resuelve el perfil con el que se mide y lo que sale en la última columna de
  // todas las filas del CSV que se entrega. Al otro lado del puente IPC esto llega como `unknown`.
  if (typeof profile.id !== "string" || !QC_PROFILE_ID_PATTERN.test(profile.id)) {
    throw new RangeError("El identificador de perfil sólo admite letras, dígitos, punto, guion y guion bajo.");
  }
  if (profile.name.trim().length === 0 || profile.name.length > 80) {
    throw new RangeError("El nombre del perfil debe tener entre 1 y 80 caracteres.");
  }
  if (QC_PROFILE_PATH_LIKE_PATTERNS.some((pattern) => pattern.test(profile.name))) {
    throw new RangeError("El nombre del perfil no admite rutas: una ruta dentro de él acabaría en el reporte.");
  }
  // El nombre sale en la fila `summary,profile_name` del CSV que se entrega, y ese archivo no escapa
  // los caracteres de control: un NUL dentro del nombre hacía que varias herramientas trataran el
  // informe entero como binario. Se rechaza en vez de sustituirse, igual que con las rutas, porque un
  // nombre corregido en silencio ya no es el que el usuario escribió y aquí no hay nada que salvar.
  if (neutralizeQcControlCharacters(profile.name) !== profile.name) {
    throw new RangeError("El nombre del perfil no admite caracteres de control.");
  }
  if (
    !Number.isFinite(profile.limits.maxCharactersPerSecond)
    || profile.limits.maxCharactersPerSecond < 1
    || profile.limits.maxCharactersPerSecond > 100
  ) {
    throw new RangeError("La velocidad de lectura máxima debe estar entre 1 y 100 caracteres por segundo.");
  }
  for (const code of QC_CODES) {
    if (!isQcSeverity(profile.severity[code])) {
      throw new RangeError(`La severidad del código ${code} no es válida.`);
    }
  }
  validateConfig(subtitleConfigFromQcProfile(profile));
}

/**
 * Identificadores admitidos. Es un juego pequeño a propósito: el id acaba en un archivo de ajustes y
 * puede acabar en el nombre de un archivo exportado, y ahí un identificador aburrido no sorprende.
 */
const QC_PROFILE_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/u;

/**
 * Nombres de perfil con **forma de ruta**, que son los que la invariante 8 prohíbe.
 *
 * El nombre del perfil viaja al reporte que el usuario **envía a su cliente** —fila
 * `summary,profile_name`—, así que una ruta dentro de él filtra su nombre real a un tercero. Lo que
 * hay que rechazar es eso, una ruta, y no cualquier barra: la barra es un carácter de texto normal
 * en la unidad de velocidad de lectura de media Europa y de todo el este de Asia —`Z/s`, `c/s`,
 * `文字/秒`, `자/초`, `字符/秒`—, y la interfaz compone el nombre del perfil de fábrica con ella. Con
 * la prohibición general, exportar el informe reventaba en cinco de los nueve idiomas justo con los
 * dos perfiles más usados, y ni el CSV ni el PDF salían. Un nombre con barras no es una fuga; lo que
 * filtra una ruta es su forma: prefijo de unidad, raíz UNC, un tramo de perfil de usuario, un tramo
 * relativo `..` o una variable de entorno que resuelve a la carpeta del usuario. Las tres últimas se
 * añadieron después: no llevan unidad ni raíz, así que ninguna de las primeras las veía, y el nombre
 * real de quien entrega viaja igual dentro de `..\..\juani\norma` que de `C:\Users\juani\norma`.
 *
 * Se rechaza en vez de recortarse: un nombre recortado en silencio ya no es el que el usuario
 * escribió, y aquí no hay ninguna ruta legítima que salvar.
 */
const QC_PROFILE_PATH_LIKE_PATTERNS: readonly RegExp[] = [
  // `C:\entrega` y `C:/entrega`, en cualquier posición: un prefijo de unidad con separador detrás no
  // aparece en un nombre que no sea una ruta.
  /[A-Za-z]:[\\/]/u,
  // `C:entrega`, relativa a la unidad, que no lleva separador. Sólo al principio: en medio de una
  // frase, «a:b» es cualquier otra cosa.
  /^[A-Za-z]:[^\\/\s]/u,
  // Raíz UNC —`\\servidor\privado`— y su forma con barras normales.
  /(?:^|\s)\\\\[^\\/\s]/u,
  /^\/\/[^/\s]/u,
  // Un tramo de perfil de usuario: es el que lleva dentro el nombre real de quien entrega.
  /(?:^|[\\/])(?:Users|Usuarios|home|Documents and Settings)[\\/]/iu,
  // Y las formas en las que el propio sistema escribe esa carpeta sin nombrarla.
  /%USERPROFILE%|%HOMEPATH%|\$HOME|^~[\\/]/iu,
  // Una ruta **relativa**: `..\..\juani\norma` no lleva unidad, ni raíz, ni carpeta de perfil, así
  // que ninguno de los patrones de arriba la veía, y lleva el nombre del usuario dentro igual. Se
  // pide separador detrás del `..` para no confundirlo con unos puntos suspensivos, y separador o
  // espacio delante para que un `x...y` cualquiera no cuente como tramo.
  /(?:^|[\s\\/])\.\.[\\/]/u,
  // Cualquier variable de entorno de Windows con separador detrás —`%APPDATA%\Sincro\juani`—: la
  // variable esconde la carpeta del usuario, pero el tramo que va después es justo su nombre. Se
  // exige que el contenido sea un identificador y que traiga separador, porque «entre 10% y 20%»
  // es un nombre legítimo y no una ruta.
  /%[A-Za-z_][A-Za-z0-9_()]*%[\\/]/u,
  // La forma de PowerShell de leer esas mismas variables, con llaves o sin ellas: `$env:USERPROFILE`
  // y `${env:APPDATA}`. Es la que escribe quien copia una ruta desde una consola.
  /\$\{?env:/iu
];

export interface QcProfileDraft {
  id: string;
  name: string;
  limits: QcLimits;
  /** Sólo lo que se aparta del perfil predeterminado; el resto se hereda de él. */
  severity?: Partial<Record<QcCode, QcSeverity>> | undefined;
}

/** Construye un perfil del usuario, validado. Lanza `RangeError` si algo no cuadra. */
export function createUserQcProfile(draft: QcProfileDraft): QcProfile {
  const profile: QcProfile = {
    id: draft.id,
    name: draft.name.trim(),
    origin: "user",
    limits: { ...draft.limits },
    severity: { ...DEFAULT_QC_SEVERITY, ...draft.severity }
  };
  validateQcProfile(profile);
  return profile;
}

/**
 * Lee un perfil del usuario que viene de disco. Devuelve `null` cuando no se puede confiar en él.
 *
 * Dos reglas que no son simetría gratuita:
 *
 * - **Un límite ilegible invalida el perfil entero**, no se sustituye por el de fábrica. Un número
 *   equivocado no da un reporte peor: da un reporte que mide otra cosa y no lo dice.
 * - **Una severidad que falta se hereda del perfil predeterminado.** Ese es el caso de un perfil
 *   guardado antes de que existiera un código, y ahí sí hay una respuesta correcta. Una severidad
 *   presente pero inválida no es un archivo viejo, es un archivo corrupto, y también invalida.
 *
 * El origen se fuerza a `user` pase lo que pase: un archivo del usuario no puede hacerse pasar por
 * un perfil de fábrica ni quedarse con su identificador.
 */
export function normalizeUserQcProfile(value: unknown): QcProfile | null {
  if (typeof value !== "object" || value === null) return null;
  const source = value as Partial<Record<keyof QcProfile, unknown>>;
  const limits = source.limits;
  if (typeof source.id !== "string" || typeof source.name !== "string") return null;
  if (FACTORY_QC_PROFILES.some((factory) => factory.id === source.id)) return null;
  if (typeof limits !== "object" || limits === null) return null;
  const numbers = limits as Partial<Record<keyof QcLimits, unknown>>;
  const read = (key: keyof QcLimits): number | null => {
    const raw = numbers[key];
    return typeof raw === "number" && Number.isFinite(raw) ? raw : null;
  };
  const maxCharactersPerLine = read("maxCharactersPerLine");
  const maxLines = read("maxLines");
  const minDurationMs = read("minDurationMs");
  const maxDurationMs = read("maxDurationMs");
  const maxCharactersPerSecond = read("maxCharactersPerSecond");
  const minGapMs = read("minGapMs");
  if (
    maxCharactersPerLine === null
    || maxLines === null
    || minDurationMs === null
    || maxDurationMs === null
    || maxCharactersPerSecond === null
    || minGapMs === null
  ) {
    return null;
  }
  const severity: Record<QcCode, QcSeverity> = { ...DEFAULT_QC_SEVERITY };
  const storedSeverity = typeof source.severity === "object" && source.severity !== null
    ? source.severity as Partial<Record<string, unknown>>
    : {};
  for (const code of QC_CODES) {
    const stored = storedSeverity[code];
    if (stored === undefined) continue;
    if (!isQcSeverity(stored)) return null;
    severity[code] = stored;
  }
  const profile: QcProfile = {
    id: source.id,
    name: source.name.trim(),
    origin: "user",
    limits: {
      maxCharactersPerLine,
      maxLines,
      minDurationMs,
      maxDurationMs,
      maxCharactersPerSecond,
      minGapMs
    },
    severity
  };
  try {
    validateQcProfile(profile);
  } catch {
    return null;
  }
  return profile;
}
