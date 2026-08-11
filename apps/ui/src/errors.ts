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
