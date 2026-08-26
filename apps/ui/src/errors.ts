import { readErrorCode } from "../../desktop/src/errors.js";
import { ERROR_UI_COPY } from "./error-i18n.js";
import type { UiLanguage } from "./i18n.js";

/**
 * El mensaje sin el envoltorio técnico que le pone el puente.
 *
 * El nombre de la clase entra en el patrón —`Error`, pero también `RangeError` y `TypeError`— porque
 * el núcleo valida lanzando `RangeError` y el proceso principal rechaza con `TypeError`, y con el
 * patrón escrito sólo para `Error` el usuario leía «Error invoking remote method 'qc:export':
 * RangeError: El nombre del perfil no admite barras…» tal cual, en una interfaz que existe en nueve
 * idiomas.
 */
export function friendlyErrorMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message
    .replace(/^Error invoking remote method '[^']+': [A-Za-z]*Error:\s*/u, "")
    .replace(/^[A-Za-z]*Error:\s*/u, "");
}

/**
 * El mensaje en el idioma de la interfaz.
 *
 * El proceso principal y los workers hablan español —sus textos van al registro y al diagnóstico,
 * donde un idioma fijo ayuda a quien da soporte— y lo que cruza el puente es un **código**. Aquí se
 * traduce.
 *
 * **El respaldo es el texto que venía.** Un error sin código, o con uno que este ejecutable no
 * conoce, se enseña tal cual: el peor caso es lo que había antes de que esto existiera, nunca una
 * pantalla vacía ni una etiqueta técnica. Ver `readErrorCode`.
 */
export function localizedErrorMessage(error: unknown, language: UiLanguage): string {
  const { code, message } = readErrorCode(friendlyErrorMessage(error));
  return code ? ERROR_UI_COPY[language][code] : message;
}
