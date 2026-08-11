"use strict";

/**
 * Registro en disco de un plugin NLE.
 *
 * Existe porque un plugin de Workflow Integration es **ciego**: Resolve lo lanza como una aplicación
 * Electron aparte y no muestra su salida en ninguna parte. Se comprobó sobre este equipo: los
 * `ResolveDebug*.txt` sólo llevan el registro de Resolve, y el `davinci_resolve.log` únicamente
 * anota «Unloaded plugin». Un `console.error` dentro del plugin no lo lee nadie nunca, así que
 * cualquier fallo —el módulo nativo que no carga, el puente caído, una excepción al crear la
 * ventana— se manifiesta como «no funciona» sin una sola pista.
 *
 * Va a un archivo y no a la consola por ese motivo, y vive en `plugins/shared` porque el plugin de
 * Premiere tiene exactamente el mismo problema.
 */

const { appendFileSync, mkdirSync, renameSync, statSync, unlinkSync } = require("fs");
const os = require("os");
const path = require("path");

/** Un plugin no puede dejar el disco lleno: al pasarse se conserva una vuelta anterior y nada más. */
const MAXIMUM_BYTES = 512 * 1024;

/**
 * Rutas que llevan el nombre real del usuario (invariante 8).
 *
 * El registro se escribe para poder pegarlo en un informe de soporte, así que se redacta **al
 * escribir** y no al leerlo: lo que no llega al archivo no se puede filtrar después. Cubre las tres
 * formas en que una ruta de perfil aparece en Windows, más la de macOS por el plugin que vendrá.
 */
const USER_PATH_PATTERNS = [
  /([A-Za-z]:[\\/]+Users[\\/]+)[^\\/\r\n]+/gu,
  /(\\\\[^\\/\r\n]+\\Users\\)[^\\/\r\n]+/gu,
  /(\/Users\/)[^/\r\n]+/gu,
  /(\/home\/)[^/\r\n]+/gu
];

function redact(value) {
  let text = typeof value === "string" ? value : String(value);
  for (const pattern of USER_PATH_PATTERNS) {
    text = text.replace(pattern, (_match, prefix) => `${prefix}<usuario>`);
  }
  return text;
}

function describe(value) {
  if (value instanceof Error) return `${value.name}: ${value.message}\n${value.stack || ""}`;
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

function rotate(filePath) {
  try {
    if (statSync(filePath).size < MAXIMUM_BYTES) return;
  } catch {
    return;
  }
  const previous = `${filePath}.1`;
  try { unlinkSync(previous); } catch { /* No existía; es el caso normal. */ }
  try { renameSync(filePath, previous); } catch { /* Si Windows lo tiene abierto, se sigue escribiendo. */ }
}

/**
 * Abre el registro de un plugin. Nunca lanza: un plugin que muere **por culpa de su propio
 * registro** sería peor que el problema que este archivo existe para diagnosticar, así que cada
 * escritura falla en silencio y el plugin sigue.
 */
function createPluginLog(pluginName, options = {}) {
  const directory = options.directory
    ?? path.join(process.env.APPDATA || os.homedir(), "Sincro Studio", "logs");
  const filePath = path.join(directory, `${pluginName}.log`);
  let usable = true;
  try {
    mkdirSync(directory, { recursive: true });
  } catch {
    usable = false;
  }

  function write(level, message, detail) {
    if (!usable) return;
    const stamp = new Date().toISOString();
    const suffix = detail === undefined ? "" : ` · ${describe(detail)}`;
    const line = redact(`${stamp} ${level} ${describe(message)}${suffix}`).replace(/\r?\n/gu, "\n  ");
    try {
      rotate(filePath);
      appendFileSync(filePath, `${line}\n`, "utf8");
    } catch {
      usable = false;
    }
  }

  return {
    filePath,
    info: (message, detail) => write("INFO ", message, detail),
    error: (message, detail) => write("ERROR", message, detail),
    /**
     * Envuelve un manejador IPC para que una excepción quede escrita antes de cruzar el puente.
     *
     * Sin esto, un fallo en el proceso principal llega al panel como un mensaje suelto y se pierde
     * en cuanto el usuario pulsa cualquier otra cosa; que es exactamente lo que hacía imposible
     * saber por qué «no funciona».
     */
    guard: (name, handler) => async (...args) => {
      try {
        const result = await handler(...args);
        write("INFO ", `${name} ok`);
        return result;
      } catch (error) {
        write("ERROR", `${name} falló`, error);
        throw error;
      }
    }
  };
}

module.exports = { createPluginLog, redactPluginLogValue: redact, PLUGIN_LOG_MAXIMUM_BYTES: MAXIMUM_BYTES };
