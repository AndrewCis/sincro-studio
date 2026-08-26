/**
 * Textos que coinciden con el inglés **a propósito**.
 *
 * El detector de huecos de traducción compara por identidad de valor: si un idioma dice exactamente
 * lo mismo que el inglés, lo más probable es que nadie lo tradujera. Pero no siempre: «Zoom» se
 * escribe igual en los nueve idiomas y «WebVTT» es el nombre de un formato.
 *
 * **Cada excepción lleva su motivo escrito, y hay una prueba que lo exige**, porque una lista de
 * excepciones sin motivos es el sitio donde acaba escondiéndose lo que falta por traducir. Otra
 * prueba comprueba que ninguna sobre: una excepción que ya no hace falta deja de proteger y empieza
 * a tapar.
 *
 * La clave es `archivo:clave` cuando vale para todos los idiomas, o `archivo:clave:idioma` cuando
 * sólo vale para uno.
 *
 * Vive junto a los textos y no en `scripts/` para que la prueba pueda leerla sin ejecutar el informe.
 */
export const ACCEPTED_ENGLISH_IDENTITIES: Record<string, string> = {
  "studio-i18n.ts:zoomLevel": "«Zoom» se escribe igual en los nueve idiomas.",
  "studio-i18n.ts:saveVtt": "«WebVTT» es el nombre del formato y no se traduce.",
  "studio-i18n.ts:projectVersions:fr": "«Versions» es la palabra francesa.",
  "diagnostics-i18n.ts:appVersion:fr": "La frase francesa coincide con la inglesa; está escrita a propósito."
};

/** Si esta coincidencia con el inglés está declarada. */
export function isAcceptedEnglishIdentity(file: string, key: string, language: string): boolean {
  return `${file}:${key}` in ACCEPTED_ENGLISH_IDENTITIES
    || `${file}:${key}:${language}` in ACCEPTED_ENGLISH_IDENTITIES;
}
