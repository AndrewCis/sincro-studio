import { mkdir, open, unlink } from "node:fs/promises";
import { BrowserWindow } from "electron";
import {
  renderQcReportPdfWith,
  type QcPdfHost,
  type QcPdfRequest,
  type QcPdfWindow,
  type QcPdfWindowOptions
} from "./qc-pdf-plan.js";

/**
 * El informe de QC como PDF (P1-14), imprimiendo un HTML en una ventana oculta.
 *
 * **Por qué así y no escribiendo el PDF a mano.** Un PDF con las catorce fuentes base es viable para
 * una tabla, pero esas fuentes no tienen japonés, coreano ni chino, y este programa habla nueve
 * idiomas —y el texto de un cue puede estar en cualquiera de ellos aunque la interfaz esté en
 * español—. `printToPDF` usa el motor de Chromium y las fuentes del sistema, así que resuelve el CJK
 * y el salto de línea que el CJK necesita. El coste es tener que abrir una ventana, y la disciplina
 * de que esa ventana no se convierta en un agujero ni en una fuga está en `qc-pdf-plan.ts`, que no
 * importa `electron` y por eso sí se puede probar.
 *
 * **Aquí no se decide nada.** Este archivo es sólo el enchufe: la ventana de verdad y el disco de
 * verdad. Todo lo que se pueda equivocar —los permisos de la ventana, las opciones de impresión, el
 * orden de la limpieza— vive en el módulo de al lado justamente para que una prueba lo sujete.
 *
 * La única excepción es limpiar un `writeHtml` que falló a medias, y no puede ser de otra manera:
 * sólo quien abre el archivo sabe si llegó a existir. Al de al lado le queda prohibido adivinarlo,
 * porque con `wx` un fallo también significa «ya hay otro informe con este nombre imprimiéndose» y
 * un borrado a ciegas se llevaría por delante el temporal del otro. Se paga en cobertura: este
 * módulo importa `electron` y la suite no lo puede cargar.
 */

const electronHost: QcPdfHost = {
  async prepareDirectory(path: string): Promise<void> {
    await mkdir(path, { recursive: true });
  },
  async writeHtml(path: string, contents: string): Promise<void> {
    // `wx` falla si el archivo ya existe: el nombre lleva un UUID, así que un choque significaría
    // que se está pisando otro informe en marcha y es mejor no escribir encima.
    const handle = await open(path, "wx");
    let complete = false;
    try {
      await handle.writeFile(contents, "utf8");
      await handle.close();
      complete = true;
    } finally {
      // **Desde el `open` el archivo ya existe en el disco.** Si lo que falla es el volcado o el
      // cierre —disco lleno, antivirus, error de E/S—, `renderQcReportPdfWith` no lo va a borrar:
      // su `finally` sólo cubre desde que `writeHtml` terminó bien. Ahí quedaría un HTML con los
      // subtítulos del usuario dentro hasta el siguiente arranque, y lo que este bloque promete es
      // que el temporal no sobrevive a la impresión. Es el mismo arreglo que
      // `writeQcProfileStoreAtomically`: el huérfano se marca justo después del `open`, no después
      // del volcado. El borrado lleva su propio `catch` para no tapar el error original: lo que se
      // relanza es lo que falló de verdad, no un fallo al limpiar.
      if (!complete) {
        await handle.close().catch(() => undefined);
        await unlink(path).catch(() => undefined);
      }
    }
  },
  async removeFile(path: string): Promise<void> {
    await unlink(path);
  },
  openWindow(options: QcPdfWindowOptions): QcPdfWindow {
    const window = new BrowserWindow(options);
    return {
      loadFile: (path) => window.loadFile(path),
      printToPdf: (printOptions) => window.webContents.printToPDF(printOptions),
      isDestroyed: () => window.isDestroyed(),
      destroy: () => window.destroy()
    };
  }
};

/** Imprime el informe y devuelve los bytes del PDF. */
export async function renderQcReportPdf(request: QcPdfRequest): Promise<Buffer> {
  return renderQcReportPdfWith(electronHost, request);
}
