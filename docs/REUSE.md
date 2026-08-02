# Reutilización desde `G:\Claude\Downloaders`

Los proyectos de origen se consultaron en modo lectura y no fueron modificados.

- De `media-track-splitter/public/media-core.mjs`: selección explícita de pistas, nombres seguros, progreso por etapas y verificación de que una operación multimedia no cambia el flujo equivocado. En este repositorio la inspección se implementa con ffprobe para archivos de escritorio y la extracción exige `-map 0:a:n -vn`.
- De `media-track-splitter/tests/core.test.mjs`: pruebas de nombres y del contrato de selección/códec.
- De `course-media-engine/core/job-store.js`: idea de serializar operaciones y persistir checkpoints; el vertical slice conserva la URI de Azure atómicamente.
- De `course-media-engine/offscreen/processor.js`: mensajes de progreso pequeños, cancelación mediante proceso hijo y errores accionables.
- De `course-media-engine/core/url.js` y `core/source-selector.js`: validación de enlaces web, nombres seguros, una sola fuente por solicitud y rechazo explícito de medios no aptos. SincroStudio aplica esas reglas antes de invocar `yt-dlp`.

No se modificó ningún proyecto de `G:\Claude\Downloaders` ni se copiaron sus integraciones de navegador, scraping, HLS o almacenamiento de Chrome. La descarga genérica por enlace es una implementación nueva, aislada en la caché de SincroStudio.
