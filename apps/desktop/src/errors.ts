/**
 * Errores que el usuario lee, con un código que la interfaz puede traducir (P1-07).
 *
 * ## El problema: sólo sobrevive el mensaje
 *
 * Un error lanzado dentro de `ipcMain.handle` cruza el puente **serializado**: el renderer recibe un
 * `Error` corriente cuyo texto es `Error invoking remote method 'x': Error: …` y **ninguna propiedad
 * propia sobrevive**. Un `error.code` puesto en el proceso principal no llega. La prueba de que esto
 * es así lleva tiempo en el repositorio: `friendlyErrorMessage` existe justamente para quitar ese
 * envoltorio.
 *
 * Así que el código viaja **dentro del mensaje**, en una etiqueta al principio. No es bonito, y la
 * alternativa —devolver un sobre `{ ok, error }` en cada canal— obligaba a tocar los sesenta
 * manejadores, el preload entero y cada llamada del renderer para arreglar un texto.
 *
 * ## Qué se traduce y qué no
 *
 * **Los errores que una persona encuentra usando el programa**: no hay motor, la GPU se quedó sin
 * memoria, el enlace no es descargable, Azure sin configurar, ya hay un trabajo en curso. Ésos
 * llevan código.
 *
 * **Los errores de validación del puente no lo llevan.** «El identificador de la cola no es válido»
 * sólo puede salir si el renderer manda algo imposible, o sea si hay un defecto. Son unos doscientos
 * mensajes; traducirlos a nueve idiomas es escribir mil ochocientos textos para pantallas que nadie
 * debería ver nunca, y que cuando se vean lo que hace falta es el registro, no el idioma. Se quedan
 * en español y el usuario ve el texto tal cual, que es lo que pasaba antes con todos.
 *
 * ## La etiqueta nunca se ve
 *
 * `readErrorCode` la quita siempre, tenga traducción o no. Un mensaje sin código conocido se enseña
 * entero: **el peor caso es lo que había antes**, nunca un `[sincro:…]` en pantalla.
 */

/**
 * Los códigos, con lo que significa cada uno.
 *
 * Son parte del contrato con la interfaz igual que cualquier otro tipo de `contracts.ts`: añadir uno
 * obliga a traducirlo, y hay una prueba que lo comprueba en los nueve idiomas.
 */
export const DESKTOP_ERROR_CODES = [
  /** No hay motor local instalado en este equipo. */
  "engine_missing",
  /**
   * Falta en disco un modelo que el trabajo necesita (D-099).
   *
   * Lo nombran igual los dos workers y la guarda previa del proceso principal: el mismo vocabulario
   * en los tres sitios, que es la regla de D-027. Hasta D-099 no existía porque un modelo ausente
   * se bajaba solo dentro del worker; ahora los workers no salen a la red.
   */
  "model_not_downloaded",
  /** El acelerador se quedó sin memoria transcribiendo, después de reducir el fragmento. */
  "gpu_memory_exhausted",
  /** El acelerador se quedó sin memoria alineando; reducir el fragmento no ayuda. */
  "alignment_memory_exhausted",
  /** Fue la RAM del equipo la que se agotó, no la del acelerador. */
  "host_memory_exhausted",
  /** El acelerador se quedó sin memoria traduciendo. */
  "translation_oom",
  /** El modelo de traducción cuantizado necesita una GPU que este equipo no tiene. */
  "quantization_unavailable",
  /** Azure elegido sin cuenta conectada. */
  "azure_account_missing",
  /** Azure elegido sin configuración probada. */
  "azure_not_configured",
  /** El sistema no ofrece almacenamiento seguro para guardar credenciales. */
  "secure_storage_unavailable",
  /** Lo pegado no es un enlace HTTPS de video. */
  "link_not_https",
  /** El enlace lleva usuario y contraseña dentro. */
  "link_has_credentials",
  /** El dominio del enlace no se pudo resolver. */
  "link_unresolvable",
  /** El enlace apunta a una dirección de red privada. */
  "link_private_network",
  /** La descarga terminó sin producir un archivo multimedia. */
  "link_no_media",
  /** Ya se está ejecutando un trabajo pesado. */
  "job_already_running",
  /** No se marcó ningún entregable. */
  "no_deliverable_selected",
  /** Se pidieron formatos profesionales sin SRT, que es de donde se escriben. */
  "professional_needs_srt",
  /** El trabajo terminado no entrega SRT, así que no hay de dónde escribir los formatos. */
  "professional_without_srt",
  /** El medio de origen cambió mientras se exportaba. */
  "source_changed_during_export",
  /** Se eligió como corte nuevo el mismo archivo que se está revisando. */
  "conform_same_file",
  /** No hay subtítulos que trasladar al corte nuevo. */
  "conform_no_cues",
  /** El corte es demasiado largo para compararlo entero. */
  "conform_too_long",
  /** Se pidieron los cortes de plano de un medio que no tiene pista de video. */
  "shots_no_video",
  /** FFmpeg no pudo analizar los cambios de plano del video. */
  "shots_analysis_failed",
  /**
   * El usuario paró la detección de cortes de plano antes de que terminara.
   *
   * No es un fallo, y aun así está en esta lista: `DesktopShotResult.failure` sólo entiende códigos
   * de aquí, y la interfaz tiene que poder decir «no hay cortes porque lo paraste» sin que se
   * confunda con «no hay cortes porque este video no tiene». Son dos pantallas distintas.
   */
  "shots_cancelled",
  /**
   * El video produjo más cortes de los que puede haber en uno real.
   *
   * Tiene código propio y no cae en `shots_analysis_failed` porque el texto de aquél aconseja
   * reintentar, y esto es determinista: el mismo archivo con el mismo umbral vuelve a desbordar
   * siempre. Decirle a alguien que reintente algo que no puede funcionar es peor que no decir nada.
   */
  "shots_too_many",
  /**
   * Ya hay una detección corriendo sobre esta revisión.
   *
   * Está aquí, y no entre las validaciones sin código del puente, porque **no hace falta un defecto
   * para verlo**: reconformar mientras se analiza remonta el estudio con el botón otra vez
   * habilitado, y eso son dos clics normales. La regla de D-091 es que lleva código lo que una
   * persona encuentra usando el programa.
   */
  "shots_already_running"
] as const;

export type DesktopErrorCode = (typeof DESKTOP_ERROR_CODES)[number];

const PREFIX = "sincro";
const ETIQUETA = /^\[sincro:([a-z_]+)\]\s*/u;

/**
 * Un error con código, cuyo mensaje sigue siendo legible.
 *
 * El texto en español se conserva entero detrás de la etiqueta: es lo que acaba en el registro del
 * trabajo y en el informe de diagnóstico, que es donde lo va a leer quien dé soporte, y es también
 * el respaldo si el código no tuviera traducción.
 */
export function sincroError(code: DesktopErrorCode, message: string): Error {
  return new Error(`[${PREFIX}:${code}] ${message}`);
}

/** Si un código es de los declarados. Lo que llega por el puente no se cree sin comprobar. */
export function isDesktopErrorCode(value: unknown): value is DesktopErrorCode {
  return typeof value === "string" && (DESKTOP_ERROR_CODES as readonly string[]).includes(value);
}

export interface CodedErrorMessage {
  /** `null` cuando el mensaje no traía etiqueta, o traía una que no reconocemos. */
  code: DesktopErrorCode | null;
  /** El mensaje sin la etiqueta. Nunca vacío: si no hubiera nada más, se devuelve tal cual llegó. */
  message: string;
}

/**
 * Separa el código del texto.
 *
 * **La etiqueta se quita siempre**, incluso si el código no está declarado. Un código que este
 * ejecutable no conoce sólo puede venir de una versión distinta, y ahí lo correcto es enseñar el
 * texto —que sigue siendo cierto— y no un corchete con una palabra en inglés dentro.
 */
export function readErrorCode(message: string): CodedErrorMessage {
  const encontrado = message.match(ETIQUETA);
  if (!encontrado) return { code: null, message };
  const resto = message.slice(encontrado[0].length);
  return {
    code: isDesktopErrorCode(encontrado[1]) ? encontrado[1] : null,
    message: resto.length > 0 ? resto : message
  };
}

/**
 * El código que corresponde a un error del worker local, si lo hay.
 *
 * Los workers ya nombraban sus fallos —`gpu_memory_exhausted` y compañía— para decidir la política
 * de reintento por memoria (D-027). Aquí se reutilizan esos mismos nombres en vez de inventar otros:
 * dos vocabularios para la misma cosa terminan divergiendo, y el del worker es el que ya está
 * escrito en los checkpoints y en el registro.
 */
export function errorCodeFromWorker(code: string | null | undefined): DesktopErrorCode | null {
  return isDesktopErrorCode(code) ? code : null;
}
