/**
 * Qué puede hacer la ventana de la aplicación, decidido sin depender de Electron.
 *
 * El motivo de que esto viva aparte y no dentro de `main.ts` es poder probarlo: `main.ts` importa
 * `electron` y no se puede cargar en la suite. Una regla de seguridad que no se puede ejecutar en
 * una prueba se rompe sin que nadie se entere.
 *
 * La regla de fondo: **el preload se ejecuta otra vez en cada navegación del mismo `webContents`.**
 * Una navegación a un sitio ajeno no mostraría sólo contenido ajeno, le entregaría el puente IPC
 * completo —cola, credenciales de Azure, rutas aprobadas, sistema de archivos por interpósita
 * persona—. Por eso la política es una lista de lo permitido, y lo permitido es una sola página.
 */

export interface InterfaceOrigin {
  /** Origen del servidor de desarrollo cuando la interfaz se sirve desde Vite. */
  developmentUrl?: string | undefined;
  /** Ruta en disco del `index.html` compilado que se carga en producción. */
  bundledIndexPath: string;
}

/** Convierte una ruta de Windows o POSIX en la parte de ruta de una URL `file:`. */
function fileUrlPathname(path: string): string {
  const normalized = path.replace(/\\/gu, "/");
  return encodeURI(normalized.startsWith("/") ? normalized : `/${normalized}`);
}

/**
 * Si una URL es la propia interfaz de la aplicación.
 *
 * En desarrollo basta con el origen, porque Vite sirve rutas propias —el cliente de recarga, los
 * módulos— bajo ese mismo origen. En producción se exige el archivo exacto: permitir cualquier
 * `file:` dejaría navegar a cualquier HTML del disco, que es justo el caso que se quiere impedir.
 */
export function isOwnInterface(value: string, origin: InterfaceOrigin): boolean {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (origin.developmentUrl) {
    try {
      return url.origin === new URL(origin.developmentUrl).origin;
    } catch {
      return false;
    }
  }
  if (url.protocol !== "file:") return false;
  // Windows no distingue mayúsculas en rutas y Electron puede entregar la unidad en otra caja.
  return decodeURI(url.pathname).toLowerCase()
    === decodeURI(fileUrlPathname(origin.bundledIndexPath)).toLowerCase();
}

/**
 * Cómo se nombra un destino bloqueado en el registro.
 *
 * Nunca incluye la ruta de un `file:`: lleva el nombre del usuario, y los registros están sujetos a
 * la misma regla que los diagnósticos (invariante 8). Tampoco lleva la consulta de una URL, que es
 * donde suelen viajar los tokens.
 */
export function describeNavigationTarget(value: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return "destino ilegible";
  }
  if (url.protocol === "file:") return "file:";
  return url.host ? `${url.protocol}//${url.host}` : url.protocol;
}
