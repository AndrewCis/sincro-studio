import { randomUUID } from "node:crypto";
import { join } from "node:path";
import type { QcReport } from "../../../packages/subtitle-core/src/index.js";
import { redactDiagnosticString } from "./diagnostics.js";
import { qcReportHtml } from "./qc-report-html.js";

/**
 * Cómo se imprime el informe de QC, decidido sin depender de Electron (P1-14).
 *
 * Vive aparte de `qc-pdf.ts` por el mismo motivo por el que `window-security.ts` vive aparte de
 * `main.ts`: lo que importa `electron` no se puede cargar en la suite, y una regla de seguridad que
 * no se puede ejecutar en una prueba se rompe sin que nadie se entere. Pasó: cuatro mutaciones
 * sobrevivieron con la suite en verde —abrir la ventana con JavaScript, no borrar el HTML temporal,
 * no destruir la ventana y no redactar la ruta del fallo de carga—. Aquí están esas cuatro
 * decisiones **y la secuencia que las aplica**; `qc-pdf.ts` sólo pone la ventana de verdad y el
 * disco de verdad. Extraer únicamente las constantes habría dejado sin probar lo que importa, que es
 * el orden: escribir, imprimir, destruir y borrar pase lo que pase.
 */

/**
 * Cuánto se espera a componer y a imprimir.
 *
 * Sin tope, una ventana que no termina de cargar deja el proceso principal esperando para siempre y
 * con el HTML del usuario en el disco. Imprimir admite mucho más que cargar porque un informe de
 * miles de filas sí tarda, mientras que cargar un archivo local que no responde en veinte segundos
 * ya no va a responder.
 */
export const QC_PDF_LOAD_TIMEOUT_MS = 20_000;
export const QC_PDF_PRINT_TIMEOUT_MS = 120_000;

export interface QcPdfRequest {
  report: QcReport;
  /** Idioma de la interfaz; el PDF es el documento legible y traducido. */
  language: string;
  /** Carpeta de trabajo para el HTML temporal. Dentro de `userData`, nunca junto a la entrega. */
  temporaryDirectory: string;
}

/** Las opciones con las que nace la ventana del informe. Los tipos son los de Electron, sin importarlo. */
export interface QcPdfWindowOptions {
  show: boolean;
  width: number;
  height: number;
  webPreferences: {
    sandbox: boolean;
    contextIsolation: boolean;
    nodeIntegration: boolean;
    nodeIntegrationInWorker: boolean;
    webviewTag: boolean;
    javascript: boolean;
    images: boolean;
    spellcheck: boolean;
    devTools: boolean;
    webSecurity: boolean;
  };
}

export interface QcPdfPrintOptions {
  preferCSSPageSize: boolean;
  printBackground: boolean;
  displayHeaderFooter: boolean;
  headerTemplate: string;
  footerTemplate: string;
}

/**
 * Con qué permisos se abre la ventana del informe.
 *
 * - **No es la interfaz propia.** Las guardas de `main.ts` se instalan sobre `web-contents-created`,
 *   así que ésta las hereda: `isOwnInterface` es falso para el HTML del informe, de modo que
 *   cualquier navegación que saliera de él queda bloqueada y `setWindowOpenHandler` deniega toda
 *   ventana nueva. No hace falta relajar nada —cargar un archivo desde el proceso principal con
 *   `loadFile` no emite `will-navigate`, que sólo cubre lo que inicia la propia página—, y relajarlo
 *   habría abierto también la ventana de verdad.
 * - Sin preload, sin Node, aislada y en sandbox: no tiene puente al que llamar aunque algo del
 *   documento se ejecutara.
 * - **Sin JavaScript ni imágenes.** Un informe no necesita ninguna de las dos cosas, y apagarlas
 *   convierte un fallo del escapado en un `<script>` inerte y en un `<img>` que no puede llamar a
 *   ninguna parte. Es la segunda barrera; la CSP del documento es la tercera.
 *
 * Devuelve un objeto nuevo en cada llamada: si fuera una constante compartida, quien la recibiera
 * podría cambiar con qué permisos nace la siguiente ventana.
 */
export function qcReportWindowOptions(): QcPdfWindowOptions {
  return {
    show: false,
    // Tamaño de una A4 a 96 ppp. No decide la maquetación —la decide `@page` con
    // `preferCSSPageSize`— pero evita que la ventana nazca con un ancho absurdo mientras compone.
    width: 794,
    height: 1_123,
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      nodeIntegrationInWorker: false,
      webviewTag: false,
      javascript: false,
      images: false,
      spellcheck: false,
      devTools: false,
      webSecurity: true
    }
  };
}

export function qcReportPrintOptions(): QcPdfPrintOptions {
  return {
    // La maquetación la manda el `@page` del documento: márgenes en milímetros y A4. Sin esto
    // Chromium impone los suyos y las tablas se recortan por la derecha.
    preferCSSPageSize: true,
    // Sin fondos impresos, la insignia negra del incumplimiento sale en blanco. La distinción no
    // depende sólo de ella —hay símbolo, palabra y regla— pero se pierde de un vistazo.
    printBackground: true,
    displayHeaderFooter: true,
    headerTemplate: "<span></span>",
    // Sólo dígitos: cualquier texto aquí lo dibuja Chromium con su propia fuente y fuera del
    // documento, así que no puede traducirse ni escaparse con el resto.
    footerTemplate: "<div style=\"width:100%;font-size:7pt;text-align:center;color:#000;\">"
      + "<span class=\"pageNumber\"></span> / <span class=\"totalPages\"></span></div>"
  };
}

/** La ventana oculta que compone el informe, vista desde aquí: cuatro operaciones y ninguna más. */
export interface QcPdfWindow {
  loadFile(path: string): Promise<void>;
  printToPdf(options: QcPdfPrintOptions): Promise<Buffer>;
  isDestroyed(): boolean;
  destroy(): void;
}

/**
 * Lo que hace falta de fuera: el disco y la ventana.
 *
 * Es la costura por la que la suite entra sin Electron. No es una abstracción por gusto: sin ella,
 * «el temporal se borra pase lo que pase» es una frase de un comentario en vez de una prueba.
 */
export interface QcPdfHost {
  prepareDirectory(path: string): Promise<void>;
  writeHtml(path: string, contents: string): Promise<void>;
  removeFile(path: string): Promise<void>;
  openWindow(options: QcPdfWindowOptions): QcPdfWindow;
}

/** Nombre del HTML temporal. Único porque dos informes pueden imprimirse a la vez. */
export function qcReportHtmlPath(directory: string): string {
  return join(directory, `informe-${randomUUID()}.html`);
}

async function withTimeout<T>(work: Promise<T>, milliseconds: number, message: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error(message)), milliseconds);
      })
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Escribe el informe, lo imprime y devuelve los bytes del PDF.
 *
 * El HTML temporal se borra pase lo que pase y la ventana se destruye pase lo que pase: una ventana
 * viva impide que la aplicación termine al cerrarla, y el temporal lleva dentro los subtítulos del
 * usuario, que no tienen por qué quedarse en el disco después de imprimir. Los dos `finally` están
 * anidados a propósito: el de dentro cubre desde que la ventana existe y el de fuera desde que el
 * archivo existe, así que ni una ventana que no se puede abrir deja el HTML detrás.
 */
export async function renderQcReportPdfWith(host: QcPdfHost, request: QcPdfRequest): Promise<Buffer> {
  await host.prepareDirectory(request.temporaryDirectory);
  const htmlPath = qcReportHtmlPath(request.temporaryDirectory);
  await host.writeHtml(htmlPath, qcReportHtml(request.report, request.language));
  try {
    const window = host.openWindow(qcReportWindowOptions());
    try {
      // El temporal vive en `userData`, o sea dentro de `C:\Users\<nombre>\…`, y un fallo de carga
      // trae esa ruta dentro del mensaje. Este error cruza el puente hasta la interfaz, así que se
      // redacta antes de salir de aquí (invariante 8), igual que `describeJobStoreFailure`.
      await withTimeout(
        window.loadFile(htmlPath).catch((error: unknown) => {
          const detail = error instanceof Error ? error.message : String(error);
          throw new Error(`No se pudo componer el informe: ${redactDiagnosticString(detail)}`);
        }),
        QC_PDF_LOAD_TIMEOUT_MS,
        "El informe tardó demasiado en componerse."
      );
      return await withTimeout(
        window.printToPdf(qcReportPrintOptions()),
        QC_PDF_PRINT_TIMEOUT_MS,
        "El informe tardó demasiado en imprimirse."
      );
    } finally {
      if (!window.isDestroyed()) window.destroy();
    }
  } finally {
    await host.removeFile(htmlPath).catch(() => undefined);
  }
}
