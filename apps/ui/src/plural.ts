import type { UiLanguage } from "./i18n.js";

/**
 * Un número y su sustantivo, sin que la concordancia falle.
 *
 * ## Por qué existe
 *
 * «1 subtítulos», «1 ediciones manuales», «1 puntos para revisar». El mismo defecto apareció tres
 * veces seguidas en tres sitios distintos, así que el problema no era el descuido: era que pegar un
 * número a un sustantivo en plural **compilaba**. Con `CountedText` ya no: un texto contado no es una
 * cadena, y ponerlo directamente en el JSX es un error de tipos. La forma correcta deja de depender
 * de que alguien se acuerde.
 *
 * ## Por qué no vale `n === 1`
 *
 * Porque es falso en dos de los nueve idiomas de la interfaz. Medido con `Intl.PluralRules`:
 *
 * | idioma | 0 | 1 | 2 |
 * | --- | --- | --- | --- |
 * | en · es · de · it | plural | singular | plural |
 * | **fr · pt** | **singular** | singular | plural |
 * | ja · ko · zh | no distinguen | | |
 *
 * En francés se escribe «0 sous-titre» y en portugués «0 legenda», en singular. El ternario
 * `=== 1` que había en la cabecera de la cola se equivocaba justo ahí, y nadie lo iba a ver porque
 * esa tarjeta no aparece con cero archivos. Preguntarle a `Intl` cuesta lo mismo y no se equivoca.
 *
 * ## Los idiomas que no distinguen
 *
 * Japonés, coreano y chino escriben lo mismo con uno que con mil, así que sus dos formas son
 * idénticas. Se escriben las dos igualmente en vez de dejar `one` vacío: un texto a medias es un
 * texto que alguien va a rellenar mal, y duplicarlo cuesta una línea.
 */

/** Las dos formas de un texto que acompaña a un número. */
export interface CountedText {
  /** La forma que el idioma usa para la cantidad singular. En ja/ko/zh, la misma que `other`. */
  one: string;
  other: string;
}

/**
 * `Intl.PluralRules` es caro de construir y esto se llama en cada render de la tarjeta de salud.
 * Una por idioma basta: no tienen estado.
 */
const REGLAS = new Map<UiLanguage, Intl.PluralRules>();

function reglas(language: UiLanguage): Intl.PluralRules {
  const existente = REGLAS.get(language);
  if (existente) return existente;
  const nuevas = new Intl.PluralRules(language);
  REGLAS.set(language, nuevas);
  return nuevas;
}

/**
 * La forma que le toca a este número en este idioma.
 *
 * Sólo se distinguen `one` y `other` porque son las únicas categorías que usan los nueve idiomas de
 * la interfaz. Si algún día entra ruso, polaco o árabe —que tienen `few`, `many` y `two`—, esto
 * tendrá que crecer, y el sitio donde crecerá es éste y no cada pantalla.
 */
export function counted(language: UiLanguage, count: number, text: CountedText): string {
  return reglas(language).select(count) === "one" ? text.one : text.other;
}
