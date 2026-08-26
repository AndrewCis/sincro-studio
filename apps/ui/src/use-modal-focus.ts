import { useEffect, type RefObject } from "react";

/**
 * Lo que hace falta para que un diálogo se pueda usar sin ratón (P1-07).
 *
 * ## Lo que estaba pasando
 *
 * Los diálogos ya declaraban `role="dialog"`, `aria-modal="true"` y su etiqueta, así que un lector de
 * pantalla los anunciaba bien. Pero medido en la aplicación viva, al abrir Configuración: **el foco
 * se quedaba en el botón de detrás**, cinco controles del fondo seguían alcanzables tabulando y
 * **Escape no cerraba**. `aria-modal` le dice al lector que lo de detrás no cuenta; no impide que el
 * teclado se vaya allí. Eso lo tiene que hacer la aplicación.
 *
 * ## Las tres cosas, y por qué las tres
 *
 * - **Entrar.** Al abrir, el foco va al primer control de dentro. Sin esto, la primera pulsación de
 *   Tab lleva a un sitio que ni siquiera se ve.
 * - **Quedarse.** Tab en el último control vuelve al primero, y Shift+Tab en el primero va al último.
 *   Un diálogo del que el foco se escapa es peor que no tener diálogo: el usuario cree que está
 *   escribiendo en él.
 * - **Salir.** Escape cierra, y el foco **vuelve al botón que lo abrió**. Devolver el foco es la
 *   mitad que se olvida siempre, y sin ella el recorrido con teclado empieza otra vez desde arriba.
 *
 * ## Un detalle que no es evidente
 *
 * La lista de elementos enfocables se calcula **en cada Tab**, no una vez al abrir. El contenido de
 * estos diálogos cambia mientras están abiertos —pestañas de Configuración, campos que aparecen al
 * marcar una casilla— y una lista congelada dejaría el foco atrapado en controles que ya no existen.
 */

const ENFOCABLES = [
  "button:not([disabled])",
  "a[href]",
  'input:not([disabled]):not([type="hidden"])',
  "select:not([disabled])",
  "textarea:not([disabled])",
  "summary",
  '[tabindex]:not([tabindex="-1"])'
].join(", ");

function enfocables(contenedor: HTMLElement): HTMLElement[] {
  return [...contenedor.querySelectorAll<HTMLElement>(ENFOCABLES)].filter((el) => {
    const caja = el.getBoundingClientRect();
    return caja.width > 0 && caja.height > 0 && getComputedStyle(el).visibility !== "hidden";
  });
}

export interface ModalFocusOptions {
  /** Qué hacer con Escape. Omitido: Escape no cierra, pero el foco sigue atrapado. */
  onClose?: () => void;
  /**
   * Si el diálogo está montado. Se pasa en vez de montar y desmontar el hook porque las reglas de
   * los hooks no permiten llamarlo condicionalmente.
   */
  active?: boolean;
}

export function useModalFocus(
  ref: RefObject<HTMLElement | null>,
  { onClose, active = true }: ModalFocusOptions = {}
): void {
  useEffect(() => {
    const contenedor = ref.current;
    if (!active || !contenedor) return undefined;

    // Quién tenía el foco antes, para devolvérselo al cerrar.
    const anterior = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const primeros = enfocables(contenedor);
    (primeros[0] ?? contenedor).focus({ preventScroll: true });

    const alPulsar = (evento: KeyboardEvent): void => {
      if (evento.key === "Escape" && onClose) {
        evento.stopPropagation();
        onClose();
        return;
      }
      if (evento.key !== "Tab") return;
      const lista = enfocables(contenedor);
      if (lista.length === 0) {
        evento.preventDefault();
        return;
      }
      const primero = lista[0]!;
      const ultimo = lista[lista.length - 1]!;
      const activo = document.activeElement;
      // Si el foco se fue fuera —por un clic, o porque el elemento que lo tenía desapareció— se
      // trae de vuelta en vez de dejarlo escapar.
      if (!(activo instanceof HTMLElement) || !contenedor.contains(activo)) {
        evento.preventDefault();
        (evento.shiftKey ? ultimo : primero).focus({ preventScroll: true });
        return;
      }
      if (!evento.shiftKey && activo === ultimo) {
        evento.preventDefault();
        primero.focus({ preventScroll: true });
      } else if (evento.shiftKey && activo === primero) {
        evento.preventDefault();
        ultimo.focus({ preventScroll: true });
      }
    };

    // En captura: así llega antes que los manejadores del contenido, que podrían detenerlo.
    document.addEventListener("keydown", alPulsar, true);
    return () => {
      document.removeEventListener("keydown", alPulsar, true);
      /**
       * Se devuelve el foco salvo que el usuario ya se lo haya llevado a otro control: arrastrarlo
       * de vuelta sería quitarle el mando.
       *
       * `document.body` cuenta como «sigue siendo nuestro». Al desmontarse el diálogo, el elemento
       * que tenía el foco desaparece y el navegador lo deja en `body`; sin este caso, la restitución
       * no ocurría nunca, que es justo lo que midió la comprobación en vivo.
       */
      const activo = document.activeElement;
      const sigueSiendoNuestro = !(activo instanceof HTMLElement)
        || activo === document.body
        || contenedor.contains(activo);
      if (anterior && anterior.isConnected && sigueSiendoNuestro) {
        anterior.focus({ preventScroll: true });
      }
    };
  }, [active, onClose, ref]);
}
