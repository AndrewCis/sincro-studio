# Arquitectura de Sincro Studio

Estado auditado: **1 de agosto de 2026**.

## 1. Vista general

```mermaid
flowchart LR
  UI["React renderer"] --> PRE["Preload tipado"]
  PRE --> MAIN["Electron main / orquestador"]
  MAIN --> DB["SQLite y checkpoints"]
  MAIN --> MEDIA["FFmpeg / ffprobe / yt-dlp"]
  MAIN --> AZ["Azure Speech Batch"]
  MAIN --> LOCAL["Worker Python local por JSONL"]
  LOCAL --> VAD["Silero VAD CPU"]
  LOCAL --> CO["Cohere ASR GPU"]
  CO --> QW["Qwen aligner GPU"]
  AZ --> NORMAL["Contrato normalizado"]
  QW --> NORMAL
  NORMAL --> SUB["Compositor y QA comunes"]
  SUB --> TR["Traductor local opcional"]
  SUB --> EXP["Exportación"]
  TR --> EXP
  NORMAL --> STUDIO["Estudio de revisión"]
  NLE["Resolve / Premiere"] --> BRIDGE["Puente 127.0.0.1"]
  BRIDGE --> MAIN
```

Principio: React nunca ejecuta FFmpeg, accede a SQLite, abre rutas arbitrarias ni carga modelos. El proceso main valida, orquesta y delimita todos los recursos.

## 2. Mapa del repositorio

```text
apps/
  cli/src/index.ts                 CLI de preflight, inspección, benchmark, demo y recomposición
  desktop/src/
    main.ts                        ciclo Electron, IPC, allowlists, sesiones, NLE bridge
    preload.cts                    API mínima expuesta al renderer
    contracts.ts                   contratos desktop/renderer
    validation.ts                  validación de solicitudes de trabajo
    local-job.ts                   orquestador de bloques locales
    azure-job.ts                   orquestador de bloques Azure
    translation-job.ts             traducción posterior al ASR
    export-job.ts                  plan y finalización no destructiva
    job-store.ts                   cola SQLite
    job-store-migrations.ts        registro de migraciones, copia previa y versionado
    retention.ts                   uso de disco por categoría, planes de limpieza y caducidad
    azure-*.ts                     configuración, sesión y runtime Azure
    remote-media.ts                URL segura + yt-dlp
    recording-store.ts             grabación por fragmentos
    studio.ts                      apertura, recomposición, guardado y waveform
    media-preview.ts               byte ranges para Chromium
    nle-bridge.ts                  puente local autenticado
    diagnostics.ts                 diagnóstico redactado
  ui/src/
    App.tsx                        flujo principal, ajustes, cola y modales
    Studio.tsx                     editor sincronizado
    *-i18n.ts                      textos por subsistema
    studio-timeline.ts             matemática pura de scrub/zoom/edición
    studio-warnings.ts             explicaciones de QA
    storage.ts                     orden, etiquetas y marcadores de la pantalla de disco
    styles.css                     temas y layout

packages/
  platform-core/                   backend cuda/mps/cpu, memoria y resolución de runtimes
  conform-core/                    huellas de audio, mapa de tiempos y reconformado de cues
  model-core/                      catálogo de modelos, estado de la caché, descarga reanudable, limpieza y preflight de disco
  python-runtime/                  descarga, verificación e instalación del motor local en una instalación limpia
  media-core/                      ffprobe, pista/canal, PCM, mux sin recodificar
  job-core/                        bloques y checkpoints completos
  provider-contracts/              resultado normalizado y restauración de puntuación
  providers/                       Azure, local y traducción
  subtitle-core/                   composición, validación y SRT
  translation-core/                idiomas y recomposición de traducción
  benchmark-core/                  WER, VAD, comparación y reportes
  design-system/                   tokens reutilizables

workers/
  shared/devices.py                selección de backend, memoria y liberación por dispositivo
  local-asr/                       Python: VAD, transcripción, alineación y checkpoints
  translator/                      Python: Hy-MT2/M2M100, contexto y checkpoints

plugins/
  resolve/                         Workflow Integration
  premiere/                        UXP Manifest v5
  shared/nle-core.cjs              detección de diálogo, timecode y nombres de timeline
  shared/nle-placement.cjs         colocar, medir por identidad, clonar o retirar
  shared/nle-rotulos.cjs           rótulos Text+ en su fotograma, sin clonar la timeline
  shared/nle-drt.cjs               lectura y cirugía del DRT (ZIP + XML) sin dependencias
  shared/nle-log.cjs               registro redactado del plugin

scripts/                           setup, credenciales, plugins, smoke y lanzador
tests/                             pruebas TypeScript unitarias/integración/E2E
docs/                              especificación operativa y traspaso
assets/                            icono del lanzador
artifacts/                         resultados de desarrollo; ignorados salvo .gitkeep
```

## 3. Procesos y límites

### Renderer React

Responsabilidades:

- estado visual y preferencias no sensibles en `localStorage`;
- selección de ajustes;
- visualización de cola/progreso/resultado: desde D-101 en **dos pantallas** —el Inicio, que es la cola agrupada por estado (`exportQueueGroups`) con «Ahora mismo» (`RunningCard`) arriba, y «Nuevo proyecto», el asistente— bajo una barra común. `screen` decide cuál se ve; la máquina de estados del trabajo (`view`) no cambió. Lo que se pinta con datos del avance sale de los campos opcionales de D-100 y calla cuando faltan;
- captura de audio del micrófono con permiso limitado;
- interacción del estudio. Desde D-102 sus colores son variables `--st-*` declaradas con los valores oscuros en `.studio-shell` **y** en las tres piezas de la columna izquierda; el tema claro sólo las cambia en `.studio-shell`, así que la izquierda no puede aclararse por accidente. Los cps y caracteres por línea de cada fila salen de `subtitleReadingSpeed` y `line.length`, las mismas cuentas que el control de calidad.

No recibe secretos Azure. Las rutas que recibe son datos de inspección o resultados aprobados; abrir/servir/guardar se vuelve a validar en main.

### Preload

`preload.cts` usa `contextBridge` y expone `window.sincro`. No expone `ipcRenderer` ni Node en general. Todo método corresponde a un canal IPC explícito definido en `SincroDesktopApi`.

### Electron main

Responsabilidades:

- validar todas las solicitudes;
- resolver rutas y binarios;
- iniciar/cancelar procesos y mantener un único controlador pesado;
- persistir cola, configuración y checkpoints;
- delimitar artefactos aprobados;
- emitir progreso, con el bloque en curso y los guardados, los recuperados, la memoria del motor y una estimación de restante y velocidad que se calcula **aquí y sólo aquí**, en el `observedProgress` de `executeDesktopJob`, para que la ventana y el panel de Resolve enseñen el mismo número (D-100);
- decir cuántos bloques guardados tiene un trabajo en pausa sin arrancarlo (`job:recoverable`), con la misma validación que la reanudación (D-100);
- crear exportaciones;
- servir previews con tokens;
- iniciar el puente NLE.

Configuración de BrowserWindow:

```text
contextIsolation = true
nodeIntegration  = false
sandbox          = true
```

### Workers Python

Cada worker recibe una solicitud JSON Lines por stdin y devuelve progreso/resultado/error por stdout. stderr se reserva para diagnóstico. No abre un puerto de red.

**Y no sale a la red, ni lleva credenciales** (D-099). Los dos workers se lanzan con el entorno de `workerEnvironment()` en `packages/providers/src/worker-environment.ts`: `HF_HUB_OFFLINE=1`, `TRANSFORMERS_OFFLINE=1` —el nombre antiguo, porque el motor admite un rango de `transformers` y no una versión fija— y sin `HF_TOKEN` ni `HUGGING_FACE_HUB_TOKEN`. Los pesos los descarga y verifica la aplicación con `model-core`; un worker que además consultara Hugging Face al cargar sólo podía añadir fallos, y los tres se vieron: un token de sesión caducado tumbaba los cinco modelos a la vez —el Hub lo rechaza incluso en los públicos—, sin conexión no se transcribía, y la traducción se bajaba a escondidas el modelo que faltara. Con la red cortada se comprobó que cargan del disco las dos disposiciones de caché que existen: la que deja Hugging Face (`blobs/` con enlaces) y la que deja nuestro descargador (archivos directos en `snapshots/`, más `refs/main`).

Un modelo ausente sale con `code: "model_not_downloaded"` y su nombre, no con el `OSError` en inglés de `transformers`: lo convierte `workers/shared/hub.py`, que reconoce `LocalEntryNotFoundError` en la cadena de causas **por el nombre de la clase**. Las clases `Auto…` la lanzan solas; `M2M100Tokenizer`, que es concreta, no —da por opcionales los archivos que no encuentra y revienta abriendo `None`—, y por eso el traductor llama antes a `locate_on_disk`, que consulta la caché sin red con `snapshot_download(local_files_only=True)`.

El worker ASR atiende una solicitud por proceso. Esto ayuda a liberar memoria al terminar incluso si una biblioteca retiene referencias internas.

Un `{"type":"error"}` puede llevar además `code` y `metrics`. `code` es una cadena estable para que quien invoca distinga qué pasó sin analizar texto en español; `metrics` describe la política de memoria que se aplicó. `LocalWorkerError` en `packages/providers/src/local.ts` los expone como `code` y `workerMetrics`. Códigos vigentes:

| `code` | Significado | Qué se conserva |
| --- | --- | --- |
| `gpu_memory_exhausted` | Faltó VRAM al transcribir con todos los tamaños de fragmento de la escalera. | Los checkpoints de transcripción de cada tamaño probado. |
| `alignment_memory_exhausted` | Faltó VRAM al alinear. El fragmento **no** se reduce: la transcripción de ese tamaño ya está completa. | La transcripción entera del bloque y lo que la alineación llevara hecho. |
| `host_memory_exhausted` | Faltó RAM del equipo. Reducir el fragmento no lo arregla porque el fragmento se procesa en el acelerador. | Igual que el anterior; el trabajo se detiene sin reintentar. |
| `model_not_downloaded` | Un modelo que hace falta no está en disco (D-099). No pasa por la escalera de memoria: fragmentos más cortos no lo arreglan. | Si falta el alineador, la transcripción entera; reanudar tras descargarlo repite sólo la alineación (invariante 10). |

## 3.1 Capacidades de cómputo

`packages/platform-core` es el único lugar que puede observar el hardware. Nada fuera de él consulta `nvidia-smi` ni presupone CUDA.

La detección está partida en dos capas a propósito:

- `ComputeProbe` guarda observaciones crudas del equipo: plataforma, arquitectura, dispositivo NVIDIA si lo hay, presencia de Metal y memoria del host.
- `selectComputeCapabilities` es pura, así que la elección `cuda | mps | cpu` se prueba sin hardware.

```text
ComputeCapabilities
  backend         cuda | mps | cpu
  deviceName      nombre legible del dispositivo
  memory          totalMiB y freeMiB, ambos anulables
  unifiedMemory   true en Apple Silicon
  reason          motivo legible por máquina, apto para diagnóstico
```

Reglas que no deben romperse:

- **La memoria libre desconocida no bloquea un trabajo.** `meetsFreeMemoryRequirement` devuelve `verified: false` en vez de inventar una cifra. Negarse a arrancar porque falta un número dejaría el motor inutilizable en memoria unificada.
- **La memoria unificada no reporta “VRAM libre”.** Un número ahí se compararía por error contra medidas de CUDA.
- **CPU nunca se ofrece como motor local.** Convertiría minutos en horas sin avisar; la interfaz deshabilita la tarjeta y el worker falla con un mensaje explícito.
- **Una degradación de backend siempre se reporta.** `backend_notice` en `workers/shared/devices.py` acompaña al resultado cuando el backend resuelto no es el pedido.

El equivalente en Python vive en `workers/shared/devices.py` y lo comparten los dos workers. La resolución de Python, yt-dlp y la caché de Hugging Face también está centralizada en `platform-core`, para que ninguna ruta nueva vuelva a asumir `Scripts\python.exe`.

## 3.2 Disposición en desarrollo y una vez instalada

`RuntimeLayout` distingue los dos escenarios y lo hace antes de tocar el disco. La distinción no es cosmética:

- **Instalada**, el directorio de la aplicación está en Archivos de Programa y **no es escribible**. La caché de modelos va a los datos del usuario; dejarla junto a la aplicación haría fallar la primera descarga.
- `process.cwd()` depende de desde dónde se lanzó el ejecutable, así que no sirve para localizar nada.
- **En desarrollo** todo se queda donde está hoy, para no obligar a mover decenas de gigabytes de caché.

```text
                    desarrollo                     instalada
recursos            raíz del repositorio           resources/ (sólo lectura)
datos del usuario   raíz del repositorio           %APPDATA%\Sincro Studio
caché de modelos    workers/local-asr/.cache       <datos>/models
sidecars            sidecars/ffmpeg/<plataforma>   resources/sidecars/ffmpeg/<plataforma>
Python              .venv                          resources/python o <datos>/python
```

Python admite los dos sitios a propósito: incluirlo en el instalador o descargarlo después es una decisión de empaquetado, no de código, y `pythonRuntimeCandidates` contempla ambos sin rediseñar nada.

`media-core` no puede importar `platform-core` sin crear un ciclo, así que el proceso main le comunica la ubicación de los sidecars por `SINCRO_FFMPEG` y `SINCRO_FFPROBE`, que ya respeta.

## 4. Contrato de trabajo

`StartLocalJobRequest` es compartido por local y Azure. Campos principales:

```text
provider              local | azure
sourcePath            ruta local aprobada
sourceUrl             HTTPS original o null
trackOrdinal          ordinal de audio ffprobe
channelIndex          canal individual o null para mezcla
locale                una de las 11 variantes regionales admitidas
startSeconds          offset opcional, usado también por NLE
durationSeconds       1..86400
charactersPerLine     1..80
maxLines              1..4
outputFormat          srt | text | both
translationTarget     idioma o null
translationProfile    auto | quality | fast | compatibility
exportSettings        destino, SRT, TXT e integración blanda
```

La validación ocurre en main, no sólo en los controles HTML.

`TranscriptionResult` es el contrato neutral:

```text
provider, language, text
words[]: text, startMs, endMs, confidence?
segments[]: text, startMs, endMs, words[], confidence?
speechIntervals[]?
metrics: elapsedMs, peakVramMiB, estimatedCostUsd, stages[]
metadata
```

Agregar un proveedor nuevo exige devolver este contrato y no introducir lógica específica en el compositor.

## 5. Flujo local completo

```mermaid
sequenceDiagram
  participant UI as React
  participant M as Electron main
  participant F as FFmpeg/ffprobe
  participant P as Worker Python
  participant D as Disco/checkpoints
  UI->>M: startLocalJob(request)
  M->>F: inspeccionar fuente y seleccionar pista/canal
  M->>D: calcular workDirectory reanudable
  loop cada bloque de hasta 10 minutos
    M->>D: validar block.complete.json
    alt bloque válido
      D-->>M: resultado normalizado del bloque
    else bloque pendiente
      M->>F: extraer PCM mono/16 kHz
      M->>P: solicitud JSONL
      P->>P: Silero VAD CPU
      P->>D: cohere-checkpoint.json por fragmento
      P->>P: descargar Cohere y vaciar CUDA
      P->>D: qwen-checkpoint.json por fragmento
      P-->>M: resultado y métricas
      M->>D: block.complete.json atómico
    end
  end
  M->>M: consolidar offsets y restaurar puntuación
  M->>M: componer y validar
  M->>P: traducción opcional, después de liberar ASR
  M->>D: normalizado, QA, benchmark y run.json
  M->>F: exportar/copiar/mux opcional
  M-->>UI: DesktopJobResult
```

### Identidad reanudable

La carpeta de trabajo usa SHA-256 sobre:

- identidad de fuente, tamaño y modificación;
- proveedor;
- pista y canal;
- locale;
- offset inicial.

La duración y las reglas de subtítulo no forman parte de esa huella: los checkpoints por bloque validan su propio índice/inicio/duración/proveedor/idioma, y la composición puede cambiarse sin repetir ASR.

### Checkpoints locales

- `jobs/<huella>/local/block-0000/block.complete.json` — bloque normalizado final.
- Dentro del provider de cada bloque:
  - `cohere-checkpoint.json` — prefijo contiguo de fragmentos transcritos compatibles.
  - `qwen-checkpoint.json` — prefijo contiguo de fragmentos alineados compatibles.
  - `cohere-checkpoint-r1.json`, `qwen-checkpoint-r1.json`, `-r2`… — los mismos, para cada tamaño de fragmento probado tras un OOM de VRAM. El primer intento conserva los nombres históricos a propósito: renombrarlos dejaría huérfano el progreso reanudable de los trabajos que ya están en disco.
  - `chunk-0000.wav`, `chunk-r1-0000.wav`… — audio de cada fragmento. **El audio de un intento que falló se borra**; el checkpoint no. El directorio es permanente y nadie más lo recoge, y el checkpoint sigue siendo válido sin sus WAV porque cada intento los reescribe desde el PCM del bloque antes de usarlos.
- Escritura atómica para no aceptar JSON parcial.
- Un checkpoint incompatible se ignora; nunca se mezcla silenciosamente.

### Política de memoria del motor local

Un OOM del acelerador **al transcribir** reduce el tamaño de fragmento y reintenta, siguiendo una escalera finita calculada de antemano (por defecto tres planes; suelo y número de reintentos son parámetros del motor, no constantes). Cada reducción escribe su propio juego de artefactos.

Un OOM del acelerador **al alinear** no reduce nada. La geometría de los fragmentos es la que valida los checkpoints, así que reducirla descartaría una transcripción ya completa y obligaría a repetir la etapa cara por un fallo de la barata. El alineador se reintenta solo, sobre los mismos fragmentos y su propio checkpoint, con el acelerador ya liberado; el presupuesto de reintentos se agota en cuanto una pasada deja de avanzar. Si aun así no cabe, el trabajo se detiene con `alignment_memory_exhausted` y reanudarlo repite sólo la alineación.

Los tamaños que aparecen en mensajes y métricas son los de los **fragmentos reales** (`chunkLongestSeconds`, `chunkLongestSecondsTried`), no los objetivos de la escalera: el agrupador estira hasta el máximo cuando el habla es continua, así que con los valores de fábrica el objetivo dice 90 s y la tarjeta procesa fragmentos de 120 s.

## 6. Flujo Azure

Por cada bloque pendiente:

1. ffprobe valida la fuente y FFmpeg produce PCM.
2. `AzureBatchProvider` crea o recupera el estado remoto compatible.
3. La SAS se usa sólo en memoria para subir y dar acceso al servicio.
4. El checkpoint remoto omite secrets y conserva checksum/configuración necesaria.
5. Se normalizan ticks, frases, palabras y confianza.
6. Se escribe el checkpoint completo del bloque.
7. Se elimina blob y trabajo remoto según la política predeterminada.

La composición, traducción, benchmark y exportación son iguales a la ruta local después del resultado normalizado.

La tarifa configurada por el usuario se usa como estimación. No representa una factura ni sustituye la tabla de precios de Azure.

## 7. Traducción

`runDesktopTranslation` recibe cues ya compuestos y extrae sus textos. `LocalTranslationProvider` selecciona backend/modelo por perfil, par de idiomas y memoria de GPU.

**El modelo tiene que estar descargado antes de empezar** (D-099). Hasta entonces el worker se bajaba solo el que faltara —hasta 16 GB dentro del trabajo, sin barra, sin reanudación y sin mirar el espacio—; sin red ya no puede. Por eso `executeDesktopJob` llama a `assertJobCanRun`, que comprueba los modelos de traducción **antes de transcribir**, también en los trabajos de Azure: la traducción es local aunque la transcripción no lo sea, y descubrirlo al final sería pagar una hora de nube para entregar la mitad. Qué modelos hacen falta lo dice `translationModelChoices`, que no reimplementa la elección: pregunta a `resolveLocalTranslationRuntime` con la memoria de ahora y devuelve grupos de los que basta con tener uno. En automático, si toca el 7B, el grupo incluye el 1.8B, porque `model_not_downloaded` está entre los códigos tras los que el automático cae al pequeño; con el perfil de calidad elegido a mano no se cae, porque quien eligió el 7B eligió esa traducción.

La guarda vive en `executeDesktopJob` y no en el canal `job:start`, y eso fue parte del arreglo: el puente NLE llama a `executeDesktopJob` directamente, así que los trabajos del panel de Resolve se saltaban la comprobación de motor y modelos. Se vuelve a mirar si ya hay un trabajo después de esperar a la guarda, porque mientras se comprobaba pudo arrancar otro (invariante 9).

El worker agrupa cues con contexto, pero la unidad de integridad son IDs. Un resultado sólo es válido si conserva exactamente esos IDs. Los bloques válidos quedan reanudables.

### Términos protegidos

La petición lleva `protected_terms`: los términos del glosario que no se traducen. `glossaryTranslationTerms` los deriva del lado derecho de cada entrada —qué se protege es decisión de producto y vive en TypeScript—; el worker sólo sabe de marcas.

El mecanismo es esconder, no pedir: cada aparición se sustituye por una marca antes de traducir y vuelve después. Vale para los dos motores, y para M2M100 es la única vía porque no lee instrucciones. Tres reglas lo sostienen:

- **La marca lleva número de aparición, no de término.** Con una marca compartida, perder una de dos apariciones iguales sería indetectable.
- **Si una marca no vuelve, ese cue se traduce otra vez sin marcas.** Una marca visible en un subtítulo es peor que un término sin proteger. El reintento va **dentro del lote**, antes de escribir el checkpoint, o reanudar devolvería como buena una traducción a medio reparar.
- **Los términos entran en la identidad del checkpoint**, y sólo cuando existen. Sin eso, cambiar el glosario recuperaría una traducción hecha sin proteger; añadiéndolos siempre, los checkpoints anteriores a esta función dejarían de valer.

Qué marca se usa está medido, no elegido a ojo: ver D-087. `pnpm verify:glossary` lo comprueba con los modelos reales y no vive en la suite porque carga modelos y usa la GPU.

En `worker.py`, **`backend` es el motor de traducción y `compute_backend` el acelerador**. Compartieron nombre y el segundo pisaba al primero, con lo que M2M100 no se cargaba nunca (D-087). No volver a juntarlos.

### El proyecto de revisión

`apps/desktop/src/project-store.ts` guarda `<medio>.sincro-proyecto.json` **en la carpeta de salida del trabajo**, no en `%APPDATA%`. Contiene las ediciones manuales —tramo de tiempo y texto—, la configuración de composición, la huella de la transcripción y las últimas veinte versiones, cada una con la configuración que tenía.

`recomposeAroundEdits` (`packages/subtitle-core/src/recompose.ts`) recompone **alrededor** de esas ediciones: los tramos editados se quedan intactos y sólo se vuelve a componer el resto, tramo por tramo, cada uno con su propio techo de duración. Un cue sin palabras detrás es, por construcción, uno que escribió una persona: el compositor no puede producir uno vacío.

Reglas que no se deben romper:

- **Un cue congelado no se mueve para abrir la separación.** D-029 recorta el cue anterior; si ese anterior es trabajo manual, se deja el hueco corto y `validateCues` emite `short_gap`.
- **El tramo libre acaba un milisegundo antes del congelado**, no en su inicio: acabar en el mismo milisegundo ya es un solape para el SRT y para el control de calidad.
- **La petición de recomposición lleva los cues.** El proceso principal no guarda cuáles editó el usuario; los tiene el estudio. Es obligatorio por lo mismo que `minGapMs`: un dato así, si puede faltar, un día falta.

Ver D-088.

La traducción no hereda marcas por palabra. `translation-core` reparte una traducción larga en una o más partes dentro del intervalo del cue original, ponderadas por longitud, y vuelve a ejecutar las reglas de líneas/QA —incluida la separación mínima entre partes, con el mismo criterio que el compositor de origen: ver §8.

La salida traducida es hermana, no sustituta:

```text
local.srt
local.en.srt
```

## 8. Composición y edición

`subtitle-core` no conoce Azure, Cohere, Qwen ni la UI. Recibe palabras temporizadas y una configuración. Esto garantiza recomposición gratuita y resultados comparables.

**Separación entre cues (`minGapMs`, por defecto 80 ms).** Tercer parámetro de recomposición junto a caracteres por línea y líneas por cue: cambiarlo recompone datos normalizados y no vuelve a transcribir (invariante 5). El compositor abre la separación **recortando el final del cue anterior**; el inicio sale del habla y no se mueve nunca, con ningún valor. Cuando recortar dejaría el cue anterior por debajo de `minDurationMs`, se conserva la duración legible y `validateCues` emite el aviso `short_gap` en el cue de la derecha, igual que hace con `overlap`. El suelo estructural sigue siendo 1 ms —dos cues que comparten un milisegundo se solapan para cualquier reproductor—, así que `minGapMs: 0` significa «sin exigencia editorial» y reproduce la salida anterior a P1-18, igual que `1`. Rango admitido en `MIN_GAP_RANGE_MS`, compartido por CLI (`--gap`), interfaz y validación del proceso principal. Ver D-029 y D-030.

**De dónde salen esos milisegundos: la cadencia (`minGapMode`, `projectFrameRate`).** «Dos fotogramas» es la regla; lo que cambia entre proyectos es cuánto dura un fotograma. 80 ms son dos fotogramas a 25 fps, pero a 24 fps son 83,3 ms, así que entregar a 24 con 80 deja la separación por debajo del mínimo y una casa de subtitulado que lo verifique con herramienta devuelve el archivo por 3 ms. `minGapForFrameRate` (`subtitle-core`) es la derivación pura —`round(2000 / fps)`, recortada a `MIN_GAP_RANGE_MS`— y da 24 → 83, 25 → 80, 30 → 67, 23,976 → 83, 50 → 40, 60 → 33.

`resolveMinGap` (`subtitle-core`, también pura) resuelve los tres modos con esta precedencia, de más fuerte a más débil: **milisegundos a mano**, **cadencia de proyecto forzada** y, de base, **cadencia del medio**. Devuelve además `source`, que es lo que permite a la interfaz decir de dónde salió el número; `source: "default"` significa literalmente «no se conoce la cadencia, esto son los 80 ms de siempre» y la interfaz lo dice en vez de fingir que la conoce. **Sin modo declarado la cadencia del medio no se consulta jamás:** un trabajo que quedó en la cola lleva `minGapMs` y nada más, y tiene que volver a componerse con esos milisegundos. Si el modo ausente significara «automático», actualizar el programa recompondría a 83 ms un trabajo entregado a 80. Automático es el valor por defecto de la interfaz para un proyecto nuevo, no el de un contrato que llega sin el campo.

La cadencia la captura `media-core` en la inspección (`MediaInspection.frameRate`, fracción y decimal). **Se prefiere `avg_frame_rate` y `r_frame_rate` es sólo el respaldo:** el primero son fotogramas partido por duración, o sea la cadencia real del material, mientras que el segundo se deduce de la base de tiempos y miente hacia arriba en dos casos habituales —material entrelazado por campos reporta 50 donde se entrega a 25, y Matroska con base de tiempos en milisegundos reporta 1000—. El respaldo existe porque `avg_frame_rate` viene `"0/0"` en contenedores sin conteo de fotogramas. La plausibilidad no se decide en media-core, que reporta lo que dice el archivo, sino en `isUsableFrameRate` (`FRAME_RATE_RANGE`, 1–480 fps). Un archivo de sólo audio no tiene cadencia y eso **no es un error**: `frameRate` es null y se compone con la separación de siempre. La carátula incrustada de un MP3 se descarta por `attached_pic`, porque viaja como stream de video con cadencias inventadas.

En la CLI, `--gap` y `--fps` conviven con `--gap` ganando siempre; sin ninguno de los dos, `run` usa la cadencia del medio y **anuncia por stderr de dónde salió la separación**. `demo` y `recompose` no tienen medio delante, así que se quedan en los 80 ms.

**Dónde se arma la configuración con la que se compone el archivo.** En escritorio, una sola función pura: `subtitleConfigForJob` (`apps/desktop/src/subtitle-config.ts`), que recibe la petición, la inspección del medio y la duración, y devuelve el `SubtitleConfig`. La usan `local-job.ts` y `azure-job.ts`, y ése es el alcance real de la invariante 4: si el compositor es el mismo pero cada ruta resolviera la separación por su cuenta, el compositor sería el mismo y compondría distinto. La cadencia sale siempre de la inspección del medio, nunca de la petición; la petición sólo puede forzar otra, y esa precedencia la decide `resolveMinGap`. En la interfaz, la misma lógica vive en `apps/ui/src/queue.ts` —`resolveRequestMinGapMs` (estudio y fila de la cola), `minGapRequestFields` (petición nueva) y `manualMinGapPatch` (editar los milisegundos fija el modo manual)— y no dentro del JSX. La razón de los dos cortes es de prueba, no estética: con el armado escrito a mano en cada sitio, revertir una línea dejaba la derivación entera sin efecto —83 ms en pantalla, 80 en el archivo— y la suite seguía en verde, porque lo probado eran las funciones puras y no el punto donde el número llega al compositor.

La regla vale para **los dos entregables**. `translation-core` parte el cue de origen en trozos y aplica el mismo criterio en cada frontera: recorta el final del trozo anterior, nunca retrasa el inicio del siguiente, y cuando el trozo ya está en su duración mínima conserva la duración y deja el aviso. Antes partía con 1 ms fijo, así que el SRT del idioma destino salía incumpliendo la norma que el del idioma origen sí respetaba.

Los códigos que invalidan una entrega viven en `DELIVERY_BLOCKING_WARNING_CODES` (`subtitle-core`), no repartidos por cada consumidor: el veredicto `allSrtValid` del informe de benchmark los lee de ahí, y `benchmark.json` guarda `minGapMs` dentro de `subtitleConfig` porque dos ejecuciones con separaciones distintas producen archivos distintos.

**Y esa lista ya no se escribe a mano: se deriva del perfil de control de calidad predeterminado** (D-035). Un `QcProfile` declara los límites y **una severidad por código** —incumplimiento, consejo o apagado—, porque la severidad depende de la casa y no del código: hay normas donde el límite de caracteres por segundo es contractual y devuelven el archivo por pasarse. `qcBlockingCodes(DEFAULT_QC_PROFILE)` filtrado a `isSubtitleWarningCode` reproduce la lista histórica con su contenido y su orden, lo que mantiene intacto el veredicto de `benchmark-core`; los códigos que sólo existen en el reporte —hoy `too_many_lines`— viven en `QC_REPORT_ONLY_CODES` y no llegan a la derivación, para no mover el suelo bajo mediciones ya tomadas.

**Una sola implementación de qué cuenta como incidencia.** `measureCues` es la función de la que salen tanto los avisos de `validateCues` como el reporte de control de calidad, con un parámetro que decide si se miden además los códigos que sólo existen en el reporte. Antes había tres —el compositor, el estudio y el reporte—, y con perfiles eso significaba que la insignia de un cue y el documento exportado podían publicar límites y severidades distintos sobre el mismo cue.

**`evaluateQc` mide y no recompone** (D-034), y está sostenido por el tipo: recibe `QcMeasurableCue`, que no lleva palabras temporizadas, así que dentro de la evaluación no hay material con el que recomponer aunque alguien quisiera. El único puente hacia el compositor es `subtitleConfigFromQcProfile`, al que la evaluación no llama nunca; recomponer hacia un perfil tiene que escribirse, y entonces es una acción explícita del usuario y no un efecto secundario de elegir un nombre en una lista.

**Qué exime del aviso de línea larga** (D-036). Una línea se exime sólo cuando de verdad no admite ningún corte: ni un separador que parta —el espacio corriente, los tipográficos y el de ancho cero; **no** los espacios duros, que existen para prohibirlo— ni una escritura que parta entre caracteres. La regla anterior era «no contiene espacio», y en chino y japonés ninguna línea lleva espacios, así que la comprobación de caracteres por línea no se hacía nunca en esos idiomas.

**Frontera de confianza del exportador.** `qc:export` recibe el informe ya medido y no los cues, así que el proceso principal no puede volver a medirlo. Lo que el informe declara **sobre sí mismo** —severidad de cada incidencia, recuentos, códigos no comprobados, formato de los códigos de tiempo— se re-deriva con `qcReportDeclarations` y `qcTimecodeFormat`, las mismas funciones que lo decidieron al medir, en vez de aceptarse; lo que el informe **mide** se acepta del renderer, que es código propio detrás de `contextIsolation` y `sandbox`.

El estudio abre el `*.normalized.json`, conserva las palabras originales y genera cues. **Recompone con la separación del trabajo, no con la del compositor**: la interfaz la vuelve a resolver con `resolveMinGap` a partir del modo del trabajo y de la cadencia guardada en su inspección, para que abrir un trabajo compuesto en automático a 83 ms no enseñe los 80 ms del campo manual. `DesktopStudioOpenRequest` la transporta, la sesión de main la recuerda y recomponer, reconformar y guardar la reutilizan; sin eso el estudio enseñaba y exportaba tiempos distintos de los entregados. El panel de recomposición la expone junto a caracteres y líneas, así que cambiarla dentro de la aplicación no repite la transcripción (invariante 5). Los topes del editor —arrastre y campos de IN/OUT— son esa misma separación, no el milisegundo estructural: el editor no debe empujar al usuario al estado que él mismo marca como defecto. Cuando la separación no cabe sin invertir el cue, el tope vuelve al estructural. Las ediciones manuales de texto/tiempo se manejan en React; guardar vuelve a validar y serializar desde main, y el `*.qa.json` deja constancia de contra qué separación se comprobó.

La URL `sincro-media://preview/<token>` no revela la ruta. El mapa token→ruta vive sólo durante la sesión. `media-preview.ts` implementa HTTP Range para que Chromium pueda buscar en el video.

## 7.1 Varios idiomas en un trabajo

**Una sola función decide qué idiomas tiene un trabajo**: `translationTargetsOf`
(`apps/desktop/src/translation-targets.ts`). Acepta la forma nueva (`translationTargets`) y la
vieja (`translationTarget`), y **ausente** significa «lo que diga el singular» mientras que una
**lista vacía** significa «no traduzcas». Son cosas distintas y el código las distingue; el
equivalente del paquete, `requestedTargetLanguages`, aplica el mismo criterio a propósito.

**No hay migración de SQLite y no debe haberla.** La cola guarda el trabajo y el resultado como
JSON, así que la compatibilidad con lo encolado vive en la validación de `job-store.ts`. Los
campos en singular del resultado se conservan y se rellenan con la primera traducción que salió
bien (`singularTranslationFields`), de modo que todo lo que ya los leía sigue funcionando.

**Los idiomas se agrupan por modelo, no se manda uno por proceso.** El modelo no depende del
idioma de destino —M2M100 lo elige con un token y Hy-MT2 con el prompt—, así que una carga sirve
para todos los que compartan modelo y el worker hace el bucle dentro. Grupos hay dos como mucho:
el de Hy-MT2 y el de los idiomas que Hy-MT2 no admite, que caen a M2M100. **Consecuencia que hay
que respetar en la interfaz: el orden de ejecución no es el de la lista**, y deducir de la
posición qué idioma está hecho da respuestas falsas.

**La fracción de avance la escala el proveedor**, que es el único que sabe cómo quedaron los
grupos: el worker informa sobre los idiomas de su grupo y el trabajo sólo recorta. Dividirla en
dos sitios la dividía dos veces.

**Un checkpoint por idioma**: `translation-checkpoint.<idioma>.json`, con respaldo de lectura al
antiguo `translation-checkpoint.json`. Su digest ya incluye el idioma de destino, así que sólo
puede coincidir con el suyo, y sin ese respaldo actualizar tiraría el progreso de un trabajo
largo a medias (invariante 10).

**Fallar un idioma no borra los demás.** El fallo viaja en `translations[].failure` con su código
y el trabajo no lanza. Sí lanza el proveedor cuando el worker muere con código distinto de cero
**y ningún idioma trae ya un fallo que lo explique**: ahí no hay nadie más que lo cuente.

**El protocolo con el worker está sujeto por una prueba que corre el worker de verdad**
(`tests/translation-protocol-e2e.test.ts`). Existe porque P1-05 se entregó con el sobre leído en
el sitio equivocado y 1.022 pruebas en verde: los dobles se habían cambiado para hablar el
protocolo del código nuevo. Ver D-095.

## 8.-1 QA editorial: hechos y sospechas

**`packages/subtitle-core/src/editorial.ts`.** Dos carriles —`low_confidence` y `over_silence`— con
**tres** estados cada uno: `clean`, `flagged` y `not-measured`. El tercero no es un caso de borde: los
dos motores dan señales complementarias y **ninguno da las dos**, así que en todo resultado hay un
carril sin medir. Enseñarlo como limpio sería un parte de buena salud falso, que miente igual que un
error inventado.

**Una `EditorialHint` no tiene severidad, deliberadamente.** Un `QcIssue` es un hecho verificable; una
pista es una sospecha de un detector que se equivoca. La ausencia del campo es lo que impide pintarla
con el vocabulario del fallo, y hay una prueba sobre las claves del objeto para que quien lo
«complete» tenga que leer el porqué. Las pistas no entran en `QC_WARNING_CODES`, en
`DELIVERY_BLOCKING_WARNING_CODES`, en el reporte ni en el `.qa.json`.

**`EditorialLane` lleva además `skipped` y `unplaced`**, y no son severidades: dicen **sobre cuánto** se
midió. Sin ellos, un archivo con un cue revisable y quinientos escritos a mano volvía `clean` y la
interfaz lo enseñaba como «se midió en todo el archivo y no salió nada».

**`readSpeechIntervals` es todo o nada.** Un mapa del habla con un agujero hace que todas las palabras
del tramo perdido salgan «fuera del habla»: no es media medición, es una respuesta equivocada con
aspecto de buena. La revisión se abre igual; el texto que se entrega no depende de un campo auxiliar.

**Arista de capas.** `editorial.ts` reutiliza `wordsOutsideSpeech` de `benchmark-core` —una sola
definición de «fuera del habla», compartida con el banco de pruebas, incluida su `SPEECH_TOLERANCE_MS`—
y por eso arrastra `node:fs`. **No se importa desde el renderer y no se re-exporta desde el barril de
`subtitle-core`**: las pistas viajan ya calculadas dentro de `DesktopStudioDocument`.

**Lo revisado** vive en el archivo de proyecto (esquema 2), anclado a `[startMs, endMs]` como las
ediciones. Al recomponer sobrevive sólo si el intervalo sigue existiendo igual: un cue cuyos bordes
cambiaron no es el que esa persona leyó. Ver D-094.

## 8.0 Cambios de plano y su imán

**Detección (`packages/media-core/src/shots.ts`).** Lectura de video, nunca escritura: no viola D-002
ni la invariante 2. Se usa `scdet`, el detector propio de FFmpeg, con el umbral de fábrica 10 —su
escala es de 0 a 100, no de 0 a 1 como el viejo `select='gt(scene,…)'`—.

**La cadena termina en `select=0`, y esa es la parte que no se puede tocar.** La receta habitual
—`-f null -`— **falla con el binario que se distribuye**, porque el sidecar se compiló recortado por
D-002 y trae un único codificador de video, `png`. `select=0` descarta todos los fotogramas, así que el
codificador está declarado y nunca llega a codificar nada:

```text
scdet=threshold=10,metadata=select:key=lavfi.scd.time,metadata=print:file=-,select=0
```

`metadata=select` reduce la salida a los fotogramas marcados. El avance **no** puede venir de
`-progress`, que se deriva de la salida y aquí está vacía; se deriva del propio texto de los cortes y
llega a trompicones, porque FFmpeg vacía su tubería a bloques de 32 KiB. Ver D-093.

**Caché (`apps/desktop/src/shot-cache.ts`).** `studio-cache/shots-<huella>.json`, con la huella derivada
de ruta, tamaño, fecha de modificación y umbral. **Sueltos, no en subcarpeta:** `scanCleanableCategory`
lista sólo el primer nivel de la categoría y le pone a una carpeta la fecha de su hijo más nuevo, así
que dentro de `shots/` un análisis de hoy habría mantenido vivas todas las cachés viejas y luego las
habría borrado todas juntas. Lectura tolerante y escritura atómica, como `project-store.ts`; los
temporales de una escritura interrumpida se barren al arrancar.

**El imán (`apps/ui/src/studio-timeline.ts`).** `editStudioCueTiming` ya tenía imán y ya recibía
candidatos; los cortes **se suman** a esa lista. Las cotas `studioCueStartFloor` y
`studioCueEndCeiling` siguen mandando, así que la separación mínima entre cues se respeta sin
reimplementarla. Los candidatos van en **grupos con su propia ventana** porque las dos tolerancias no
se miden igual: el borde del cue vecino con la del arrastre —píxeles, o sea depende del zoom— y el
corte con la que eligió quien subtitula, en **fotogramas** (doce de fábrica, rango 0–48). Tolerancia
cero quita el grupo entero, que no es lo mismo que dejarlo con ventana cero: un corte justo encima del
borde ganaría la carrera por distancia cero y dejaría sin imantar al vecino.

**Contrato de aceptación:** con el imán apagado o sin cortes, el editor se comporta exactamente como
antes. Tiene prueba propia contra los valores literales de la versión anterior del módulo.

## 8.1 Reconformado a otra versión del corte

`conform-core` es puro: recibe muestras PCM mono a 16 kHz y devuelve un mapa de tiempos. No toca disco, no conoce FFmpeg y no sabe qué es un trabajo, así que se prueba y se mide sin GPU ni medios reales.

Tres funciones y un contrato que respetar:

- `buildFingerprint(samples)` → 32 bits por fotograma de 32 ms. Cada bit compara dos sub-bandas contiguas entre este fotograma y el anterior, así que mide un cambio relativo y no una magnitud. Ver D-026 para el porqué y para los dos ajustes que la medición obligó a añadir.
- `buildSourcePhases(samples)` → el mismo análisis repetido en cuatro fases dentro del salto. **Es lo que hay que usar para el corte anterior**; usar `buildFingerprint` a secas gasta la mitad de la tolerancia en compensar el desfase de rejilla.
- `matchFingerprints(source, target)` → regiones conservadas, comparando por distancia de Hamming con tolerancia y no por igualdad de códigos.

**El contrato:** `Fingerprint` lleva `offsetMs` y `MatchedRun` lleva `sourceOffsetMs`. Un número de fotograma del origen **no** se traduce a milisegundos multiplicando por `frameMs`: hay que sumar el desplazamiento de su fase. Para eso están `runContaining` y `remapMs`, y ningún consumidor debería hacer esa aritmética por su cuenta.

`conformCues` marca para revisión —en vez de colocar a la fuerza— cualquier cue cuyos extremos caigan en regiones distintas: situarlo produciría un subtítulo sobre un plano que no le corresponde, que es peor que dejarlo señalado.

En el escritorio, `apps/desktop/src/conform-job.ts` extrae el audio de las dos versiones, aplica el mapa y borra siempre los PCM intermedios, que pesan como el corte entero. `studio:conform` sustituye después la sesión entera: el medio pasa a ser el corte nuevo y el tramo vuelve a cero, porque guardar o recomponer a partir de ahí tiene que hacerlo contra la versión que el usuario está viendo.

Dos reglas que el recorrido de escritorio debe respetar:

1. **Se trasladan cues y palabras con el mismo mapa.** El estudio recompone los cues desde las palabras al cambiar el formato; unas palabras con tiempos del corte anterior desharían el traslado en el primer cambio de caracteres por línea, sin avisar.
2. **Lo que se devuelve son los cues trasladados, no los recompuestos.** La recomposición sólo sirve para recalcular los avisos: reemplazar los cues por los recompuestos descartaría las ediciones manuales, que es lo que el reconformado existe para conservar.

## 9. Exportación

`finalizeDesktopExport` separa artefactos internos de entregables finales:

1. Decide destino y un stem libre.
2. Copia SRT/TXT y traducciones con `COPYFILE_EXCL`.
3. Si se pidió y la fuente local contiene video, construye una copia con tracks de subtítulos blandos.
4. Usa `-c copy` para todos los streams y conserva metadatos/capítulos.
5. Verifica códecs y cantidad de streams antes/después.
6. Si falla, borra sólo los entregables creados en esa tentativa.
7. Nunca modifica el original.

MP4/MOV requieren códec de subtítulo apropiado al contenedor; MKV y fuentes no soportadas se normalizan a MKV para la copia subtitulada.

## 10. Cola SQLite

Archivo: `%APPDATA%\Sincro Studio\sincro-studio.sqlite`.

Configuración:

```sql
PRAGMA journal_mode = WAL;
PRAGMA synchronous = NORMAL;
PRAGMA foreign_keys = ON;
PRAGMA user_version = 1;   -- versión de esquema; la escribe el corredor de migraciones (§10.1)
```

Tabla actual `queue_items`:

- id y posición;
- inspection JSON;
- request JSON;
- status;
- result JSON opcional;
- error;
- created_at y updated_at.

Al abrir, todo `running` vuelve a `pending`. Las rutas y objetos se validan antes de exponerlos. La escritura de la colección usa una transacción.

### 10.1 Migraciones de esquema

`apps/desktop/src/job-store-migrations.ts` es el corredor; `job-store.ts` sólo lo invoca al abrir. El esquema de la tabla ya no se declara en el constructor: la versión 1 **es** la primera migración del registro, así que sólo hay una definición del esquema y no dos que puedan separarse.

Contrato:

- **Registro ordenado y consecutivo.** `JOB_STORE_MIGRATIONS` va 1, 2, 3…, sin huecos ni repetidos —el corredor lo comprueba y falla si no—, y una migración ya publicada nunca se edita: en la máquina del usuario ya corrió y su efecto no se repite. Añadir una versión es añadir una entrada al final.
- **Primero el bloqueo, después la copia, y sólo entonces migrar.** Antes de escribir nada el corredor toma y suelta el bloqueo de escritura (`BEGIN IMMEDIATE` + `COMMIT`). Si otra instancia de Sincro Studio, un visor SQLite o una copia de seguridad del sistema tienen la base tomada, falla ahí con `JobStoreLockError` sin haber creado ningún archivo. El orden inverso —copiar primero— dejaba una copia entera y huérfana por cada arranque fallido, y con el sello al milisegundo ninguna se reutilizaba.
- **Una transacción por migración.** El corredor abre `BEGIN IMMEDIATE`, aplica, escribe `user_version` y confirma. `apply` no debe abrir ni cerrar transacciones. Si falla, revierte esa migración entera —incluido el DDL, que en SQLite es transaccional— y lanza `JobStoreMigrationError` con el número, la descripción y la ruta de la copia. Si lo que falla es el `BEGIN IMMEDIATE` —el bloqueo se perdió en la rendija que el sondeo no cubre, porque `VACUUM INTO` no puede correr dentro de una transacción— sale `JobStoreLockError` y, si todavía no se había aplicado ninguna migración, **la copia se descarta**: no respalda nada y sólo dejaría al usuario sin saber en qué estado quedó su cola.
- **Copia antes de tocar nada.** Con datos que perder (versión de origen ≥ 1) se escribe `<base>.v<origen>-<sello ISO>.backup` con `VACUUM INTO`, no copiando el archivo: en `journal_mode = WAL` los cambios recientes viven en el `-wal` y una copia byte a byte se llevaría una base a medias. `VACUUM INTO` se niega a sobrescribir, así que una copia nunca pisa a otra. Si la copia no se puede escribir, **no se migra**: `JobStoreBackupError` y la base intacta, legible por la versión anterior. Una copia que sí respaldó algo —alguna migración llegó a aplicarse— no se borra nunca.
- **Base sin `user_version` = versión 1.** Una base anterior al versionado marca 0 pero ya tiene `queue_items`. Se adopta como versión 1 y se le escribe el número dentro de su propia transacción; recrearla desde cero sería el error que este módulo existe para impedir. Un `user_version` imposible (negativo o no entero) es cabecera dañada, no una versión: se trata como «sin versionar» y entra por esta misma puerta, que es la segura. Negarse a abrir dejaría al usuario sin una cola que casi siempre está entera.
- **Base más nueva que el programa.** `JobStoreVersionError` y ninguna escritura. Degradar el esquema borraría trabajos; la respuesta correcta es actualizar la aplicación.
- **Idempotencia.** Abrir dos veces no aplica nada la segunda ni genera una copia nueva.

Cuatro tipos de error y nada más: `JobStoreLockError`, `JobStoreBackupError`, `JobStoreMigrationError` y `JobStoreVersionError`. Quien invoque el corredor los captura todos; ningún error crudo de SQLite escapa. Los `TypeError` del registro de migraciones quedan fuera a propósito: son errores de programación, no situaciones del usuario, y deben reventar ruidosamente.

Los mensajes de estos errores nombran la copia con la ruta **ya redactada** (`C:\Users\[USUARIO]\AppData\…`), porque son exactamente el texto que acaba en la interfaz y en el registro (invariante 8); al usuario le sigue sirviendo para encontrar el archivo. La ruta real vive en la propiedad `backupPath`, que es para actuar sobre el archivo desde el proceso principal, no para enseñarla. La causa la trae SQLite y sí lleva la ruta entera: cualquier cosa que registre el fallo pasa por `describeJobStoreFailure`, que aplica `redactDiagnosticString` al conjunto.

`DesktopJobStore.migration` expone qué hizo la apertura —versión de origen y destino, migraciones aplicadas, copia y si hubo adopción—. Su `backupPath` también es la ruta real: redactarla antes de registrarla es obligación de quien la consuma.

### 10.2 Registro estructurado por trabajo

`apps/desktop/src/job-log.ts`. Un archivo de líneas JSON por trabajo en `%APPDATA%\Sincro Studio\logs\<jobId>\job.jsonl`, con el segmento anterior en `job.1.jsonl`. Existe porque el informe de diagnóstico retrata el estado del equipo *ahora* y no la historia del trabajo: sin ella, cada fallo reportado empieza por «prueba otra vez y cuéntame», que es pedirle al usuario que vuelva a gastar una hora de GPU para reproducir algo que ya ocurrió.

Contrato:

- **Una línea JSON completa por evento.** Campos `seq`, `ts` (ISO en UTC), `stage`, `event` y, opcionales, `detail` y `data`. `JSON.stringify` escapa los saltos de línea dentro de las cadenas, así que ninguna entrada puede partirse en dos por su contenido.
- **`seq` es consecutivo, también en la costura entre segmentos.** El correlativo se asigna al escribir y no al preparar la entrada: cuando una entrada llena el segmento, la marca `log_rotated` se lleva el número anterior y la entrada que la provocó el siguiente, así que leer historia y vivo seguidos da una serie sin huecos ni cruces. Un salto en `seq` significa lo que dice: líneas perdidas.
- **Se redacta al escribir, no al leer.** Todo pasa por `redactEntry`, que aplica `redactDiagnosticString` y `redactDiagnosticData` de `diagnostics.ts` (invariante 8). El archivo del disco es lo que alguien puede abrir con el Bloc de notas o adjuntar sin pasar por la aplicación, así que la redacción tiene que haber ocurrido antes de escribirlo. **La redacción actúa sobre el valor, nunca sobre el JSON ya serializado**: dentro de una cadena JSON las barras invertidas van dobladas y `C:\Users\…` queda escrito `C:\\Users\\…`. El patrón de rutas tolera hoy esa forma doblada, pero como red de seguridad y no como vía principal: redactar el texto ya serializado seguiría siendo apostar a que ninguna otra regla dependa del escapado.
- **`readJobLog` y `formatJobLogForExport` vuelven a redactar.** Son las dos puertas por las que el registro sale hacia el renderer y hacia un correo; quien mira una puerta no debería tener que auditar todas las rutas de escritura para saber qué la cruza.
- **Tope por rotación, no por truncado.** `JOB_LOG_SEGMENT_MAX_BYTES` = 512 KiB por segmento y dos segmentos, o sea 1 MiB por trabajo. Al llegar al tope el segmento vivo pasa a ser historia y empieza uno nuevo con un evento `log_rotated`. Dejar de escribir al llenarse tiraría el final, que es donde está el fallo. Una línea suelta se recorta a `JOB_LOG_MAX_LINE_BYTES` (8 KiB) con marca visible, porque una línea mayor que el segmento haría que rotar no liberase nada.
- **Anillo de `JOB_LOG_MAX_JOBS` trabajos** (50), podado al abrir un registro nuevo. Sin tope la carpeta crece para siempre; con un tope pequeño, el usuario abre el visor a reportar un fallo de ayer y ya no está. Podar sólo necesita ordenar por antigüedad, así que lee la primera línea del segmento más antiguo y no el registro entero: corre en el arranque de cada trabajo, y leer cincuenta registros completos ahí sería medio segundo de proceso principal bloqueado en el peor caso. El visor sí los lee enteros, porque su resumen necesita el desenlace, pero eso ocurre cuando alguien lo abre a propósito.
- **Nunca puede tumbar el trabajo.** Todas las escrituras van en `try/catch` y tras cinco fallos seguidos el registro se apaga solo en vez de gastar tiempo del trabajo contra un disco lleno. El registro es observación (invariantes 9 y 10: no toca el acelerador ni los checkpoints).
- **Escritura síncrona.** Un registro que existe para sobrevivir a una muerte del proceso no puede tener eventos esperando en una cola en memoria cuando llega esa muerte. Un lector tolerante cubre el único daño posible, la última línea escrita a medias: `parseJobLogLines` interpreta cada línea por separado, cuenta las ilegibles y sigue.
- **El identificador se valida antes de componer una ruta** (`isJobLogId`). Llega del renderer, y sin eso `..\..\` convertiría el visor en un lector de archivos arbitrarios.

Quién emite qué: `main.ts` abre el registro y anota `job_started`, `stage_changed` (sólo transiciones, nunca el progreso dentro de una etapa), `job_finished`, `job_failed` y `job_canceled`; `local-job.ts` y `azure-job.ts` anotan `blocks_planned`, `block_started`, `block_restored`, `checkpoint_written`, `block_completed` y `block_failed`; sólo la ruta local añade `memory_retry` y `memory_policy_failed` con el `code` y las `metrics` de la política de memoria (P1-02).

Para que un reintento se pueda reconocer sin analizar texto en español, `ProviderProgress` lleva un `code` opcional y el worker local lo emite en sus dos avisos de reintento: `gpu_memory_retry` y `alignment_memory_retry`. Buscar una frase dentro de `detail` ataría el registro a un texto que existe para leerse, y cambiar una palabra del aviso lo dejaría mudo sin que nada fallara.

Canales IPC: `job-log:list`, `job-log:read` y `job-log:export`. El visor vive en Configuración → General y enseña el nombre del evento **sin traducir**: es el vocabulario del archivo, y quien busque `checkpoint_written` en un registro exportado tiene que encontrar lo que vio en pantalla.

**La cabecera del registro exportado dice con qué versión se produjo** (D-081), y por eso `formatJobLogForExport(document, appVersion)` pide la versión como **parámetro obligatorio**: el archivo viaja solo en un correo y se lee sin la pantalla delante. La versión sale de `app.getVersion()` en el proceso principal, que es la única fuente; el renderer la pide por el canal `app:version` —el `package.json` no viaja al paquete de la interfaz— y la pinta al pie de Configuración › General, junto a los dos botones de soporte.

### 10.2 Uso de disco, limpieza y retención

`apps/desktop/src/retention.ts` mide lo acumulado bajo `%APPDATA%\Sincro Studio` y prepara la limpieza; `main.ts` sólo expone los cuatro canales (`storage:usage`, `storage:plan`, `storage:apply`, `storage:policy:*`) y ejecuta.

Seis categorías: `jobs`, `artifacts`, `recordings`, `link-cache`, `studio-cache` y `queue`. La última se mide para que la suma cuadre pero **no se limpia desde aquí**: la cola se vacía desde la cola, que es donde el usuario ve qué está descartando. La caché de modelos de Hugging Face no entra: tiene su propio gestor en `model-core` y la interfaz sólo suma sus bytes y remite a la pestaña Modelos.

Contrato:

- **Plan y confirmación, nunca borrado directo.** `planStorageCleanup` es pura y dice qué se eliminaría y cuánto libera; `executeStorageCleanupPlan` exige `confirmed` y vuelve a comprobar el plan entero antes de tocar el primer archivo. Es el mismo patrón que `model-core/cleanup.ts` (D-014).
- **Lo que la cola usa no es basura.** `buildQueueReferences` traduce las filas de SQLite a entradas de disco: la carpeta de `artifacts/` sale del `result`, el medio de una grabación o una descarga sale de la `inspection`, y la carpeta de `jobs/` se recalcula con `jobCheckpointName`, **la misma función que nombra el checkpoint al crearlo**. Las entradas referidas se apartan en `keptReferenced` y sólo entran si quien llama lo pide; el borrado lo vuelve a comprobar y descarta el plan entero si alguna se coló.
- **La cola no es la única fuente de verdad, y para un trabajo en marcha ni siquiera sirve** (D-033). La interfaz llama a `startLocalJob` sin escribir fila, el puente NLE tampoco escribe ninguna, y una fila que no está `completed` tiene **prohibido** llevar `result`, que es de donde sale la carpeta de `artifacts/`. Quien sabe qué está vivo es el proceso principal: `ActiveWorkRegistry` (en `retention.ts`, para poder probarlo sin Electron) apunta las rutas que cada trabajo usa y `main.ts` abre el permiso junto al `AbortController` y lo suelta en el mismo `finally`, termine, falle o lo cancelen. `activeWorkNow()` suma además la grabación abierta (`AudioRecordingStore.activePaths`) y las descargas de esta sesión (`RemoteMediaService.activePaths`), que tampoco tienen fila hasta que el usuario las encola. Lo marcado `inUse` **no se ofrece ni con la casilla**: no es trabajo pasado que el usuario pueda elegir tirar, es la carpeta que el trabajo de ahora tiene abierta, y borrarla lo mata con un ENOENT.
- **La duda protege.** Si un trabajo sin terminar no se puede situar —su medio se movió, o era un enlace cuya descarga ya se limpió—, `jobDirectoriesComplete` es falso y **ninguna** carpeta de `jobs/` se declara sobrante. La interfaz lo dice con un número en vez de callarlo. El registro de trabajos vivos aplica el mismo criterio con `ActiveWork.complete`: entre «este trabajo arrancó» y «estas son sus carpetas» hay un `stat` del medio, y mientras el permiso esté abierto sin rutas ninguna entrada se declara sobrante.
- **El ejecutor relee en vez de creerle al plan.** Las banderas `referenced` e `inUse` que trae un plan se congelaron al medir, así que volver a mirarlas sólo atrapa un plan manipulado. `executeStorageCleanupPlan` exige un `live()` —sin valor por omisión— que se invoca después de la confirmación y antes de tocar el disco, y rechaza el plan entero si algo pasó a estar en uso o encolado en ese hueco.
- **La política automática no confirma nada, así que no toca nada de la cola.** Apagada de fábrica. Encendida, caduca por edad y por categoría; `link-cache` y `studio-cache` traen días porque son derivados regenerables, y `jobs`, `artifacts` y `recordings` vienen en cero porque son trabajo del usuario. Vive en `%APPDATA%\Sincro Studio\retention.json` y se aplica una vez al arrancar, después de crear la ventana y sin bloquearla.
- **Ni una ruta cruza el IPC** (invariante 8). `storageUsagePayload` y `storagePlanPayload` construyen lo que ve el renderer: categoría, bytes, recuentos y edades. La interfaz traduce el nombre de la categoría a los nueve idiomas por su cuenta.
- **Medir no puede congelar la ventana.** `scanStorage` recorre carpeta a carpeta con `fs/promises`, cede el turno cada 256 archivos y se detiene en un tope de entradas por categoría, que declara con `partial` en vez de dar un total falso. Leer la cola usa `listQueue`, que no tiene el efecto de `loadQueue` de devolver a pendiente lo que está en curso.

## 11. Fuentes remotas y grabación

### URL

`RemoteMediaService` valida URL, resuelve DNS, ejecuta yt-dlp con parámetros de un solo elemento y límite de tamaño, muestra progreso e inspecciona el resultado. La caché intenta limpiarse al cerrar.

No ampliar protocolos más allá de HTTPS ni permitir headers/cookies arbitrarios sin un nuevo análisis de seguridad.

### Micrófono

El renderer solicita sólo audio. Cada ventana es dueña de sus sesiones. Main escribe fragmentos a un archivo parcial y, al terminar, FFmpeg regenera timestamps y copia el stream de audio a la extensión final. Destruir la ventana cancela sus sesiones abiertas.

## 12. Puente NLE

El puente crea un puerto efímero en loopback y un token aleatorio. Escribe descubrimiento en `%APPDATA%\Sincro Studio\nle-bridge.json` y lo elimina al cerrar.

Contrato NLE principal:

```text
host                 davinci-resolve | adobe-premiere-pro
audioPath            WAV renderizado por el NLE
provider             local | azure
locale
placementOffsetMs    posición del cabezal
```

Rutas:

```text
GET  /v1/status                     name, version, contract y estado del motor
POST /v1/jobs                       encola un trabajo y devuelve su id
GET  /v1/jobs/:id                   instantánea del trabajo
GET  /v1/jobs/:id/srt?offsetMs=     el SRT desplazado, siempre a partir del RELATIVO
GET  /v1/preflight?precision=       qué va a pasar con la memoria ANTES de empezar
```

**`contract` dice qué sabe hacer este puente, y el plugin lo comprueba antes de renderizar** (D-042). El plugin y la aplicación se instalan por separado y pueden desincronizarse: ya ocurrió, con una aplicación dos días más vieja que el plugin. Sin declararlo, cada campo ausente degradaba con elegancia por su cuenta y el conjunto colocaba el subtítulo tres horas más allá. Se sube `NLE_BRIDGE_CONTRACT` cada vez que el plugin pase a necesitar algo que un puente anterior no da. El **3** añadió el preflight, que es lo que permite al panel preguntar antes de bajar la precisión en vez de contarlo cuando el SRT ya está entregado (D-047). El **5** (D-103) añade la traducción —`translationTargets` en el trabajo, `translationLanguages` y `maxTranslationTargets` en el estado, `translations` en el resultado con cada SRT ya alineado— y `POST /v1/jobs/:id/cancel`, que aborta una señal atada al controlador del trabajo de la aplicación: detener desde el panel es el mismo camino que cancelar desde la ventana. El **4** añade `charactersPerLine`, `maxLines` y `minGapMs`: la composición se elige desde el propio panel y viaja al **mismo compositor** que usa la aplicación, no a uno paralelo (invariante 4, D-052 E). Un valor fuera de rango no se recorta en silencio; se queda fuera de la petición y manda el de fábrica.

El trabajo terminado devuelve **dos** SRT: `srtPath` con tiempos absolutos de la timeline —el que sirve fuera de Resolve— y `relativeSrtPath` con los cues desde cero, que es el que se coloca; más `firstCueMs`, sin el cual no se puede distinguir dónde cayó el bloque de dónde empieza su primer cue. `?offsetMs=` parte siempre del relativo: encadenar desplazamientos sobre un archivo ya desplazado sumaría el offset dos veces.

El plugin es responsable de restaurar la mezcla del NLE. El bridge es responsable de transcribir, desplazar timestamps y devolver el path importable.

**Un error llega al panel como texto, sin la etiqueta de código** (D-099). El panel no traduce por código, así que `errorMessage` quita el `[sincro:…]` con `readErrorCode` antes de mandarlo. Hasta entonces se veía: una falta de memoria salía en el panel como «[sincro:gpu_memory_exhausted] …». Los trabajos del panel pasan además por la misma guarda que los de la aplicación, porque la guarda vive en `executeDesktopJob` (ver §7).

### Modo motor (`--nle-engine`)

La misma aplicación tiene **dos formas de arrancar**. Con el flag levanta puente, cola e IPC y **no crea ninguna `BrowserWindow`**: es lo que el plugin lanza, con `windowsHide: true`, cuando el puente no responde y el `engine.json` que el instalador dejó **junto al plugin** —en ProgramData, no en `%APPDATA%`— le dice dónde está el ejecutable.

- **Icono en la bandeja, siempre.** Un proceso sin ventana y sin forma de cerrarse a mano es peor que una ventana de más. El icono se elige entre los archivos que existen de verdad en `assets/` —`.ico` primero en Windows—: pedir uno inexistente hace que `new Tray` **lance**, y con el error tragado el motor se queda invisible e inmatable (D-053).
- **Muere con Resolve.** Sondeo cada 5 s (`tasklist` en Windows, `pgrep` fuera). Si el sondeo falla se asume que Resolve **sigue vivo**, porque un error de lectura nunca debe matar un trabajo; y si hay trabajo en curso se espera a que termine antes de salir (invariante 10).
- **Una sola instancia.** Abrir la aplicación completa con el motor vivo muestra la ventana de ese mismo proceso, en vez de arrancar otro que pelearía por el puerto y por la cola.
- **Sin consola.** El lanzador de C# **reenvía sus argumentos** —si no los reenvía, el flag se pierde y se abre la aplicación entera con su ventana— y se compila con `/target:winexe`, así que no hay ventana negra ni parpadeo.

## 13. Seguridad del almacenamiento Azure

En Windows, `AzureSettingsStore` separa:

- configuración pública/no secreta;
- clave y SAS guardadas como credencial genérica mediante PowerShell/Credential Manager.

En plataformas alternativas se usa `safeStorage`, pero esas plataformas no están validadas ni empaquetadas. El token Entra no se persiste.

## 14. Variables y resolución de runtimes

| Variable | Consumidor | Uso |
| --- | --- | --- |
| `SINCRO_PYTHON` | CLI/main | Worker Python alternativo. |
| `SINCRO_FFMPEG` | media-core | Ruta de FFmpeg. |
| `SINCRO_FFPROBE` | media-core | Ruta de ffprobe. |
| `SINCRO_YTDLP` | remote-media | yt-dlp externo. |
| `SINCRO_NODE` | remote-media | Node alternativo para yt-dlp cuando corresponde. |
| `SINCRO_REPO_ROOT` | desktop | Raíz de recursos. |
| `SINCRO_UI_URL` | desktop dev | Renderer Vite. |
| `HF_HOME` | providers | Caché compartida de modelos. |
| `HF_TOKEN` | CLI de desarrollo | Sólo `pnpm preflight` lo mira. La aplicación descarga con el token de Configuración › Modelos (Credential Manager), y los workers **no lo reciben**: se lanzan sin red (D-099). |
| `HF_HUB_OFFLINE`, `TRANSFORMERS_OFFLINE` | workers | Los pone `workerEnvironment()` a `1`, siempre. No es configuración: quitarlos devuelve los tres fallos de D-099. |
| `AZURE_SPEECH_*` | CLI | Credenciales/configuración Azure para herramientas internas. |

Resolución FFmpeg/ffprobe: opción explícita → variable de entorno → **sidecar de `sidecars/ffmpeg/<plataforma>-<arquitectura>/`** → paquete estático local → PATH. El sidecar gana sobre los paquetes de desarrollo porque lo que lleve el instalador debe ser lo que se ejecute.

La licencia de un binario de FFmpeg se decide al compilarlo, no la fija el paquete que lo distribuye, así que el propio binario es la única fuente fiable. `parseFfmpegBuild` lee su línea `configuration:` y `inspectMediaBinaryBuild` la ejecuta; una compilación con `--enable-gpl`, `--enable-version3` o `--enable-nonfree` se marca como no distribuible, y **una configuración ilegible también**: el silencio no cuenta como aprobación. `pnpm preflight` lo informa por binario. Ver D-025.

## 15. Cómo extender sin romper contratos

### Agregar un idioma ASR

1. Confirmar que Cohere y Qwen admiten el idioma.
2. Añadir locale a `validation.ts` y mapeo de Qwen en `workers/local-asr/languages.py`.
3. Añadir opción y traducciones de UI.
4. Añadir pruebas TypeScript/Python.
5. Ejecutar 2 y 10 min con referencia humana antes de llamarlo validado.

### Cambiar el modelo del motor local

El coste de sustituir Cohere o Qwen está concentrado y medido. Conviene conocerlo antes de decidir cuándo hacerlo.

**Barato — el contrato ya aísla el modelo.** `TranscriptionProvider` y `TranscriptionResult` no saben qué modelo se usa (D-003). En TypeScript los puntos de contacto son: las opciones `cohereModel`/`qwenModel` de `LocalProviderOptions`, las claves `cohere_model`/`qwen_model` del JSONL, `TRANSCRIPTION_MODEL_CATALOG`, un mensaje de error y los textos de interfaz. Renombrarlos es mecánico.

**Acotado — el worker.** `workers/local-asr/worker.py` concentra la dependencia en dos funciones, `transcribe_cohere` y `align_qwen`, de unas 120 líneas juntas. Usan APIs propias de cada modelo (`CohereAsrForConditionalGeneration`, `prepare_forced_aligner_inputs`, `decode_forced_alignment`, `timestamp_token_id`), no interfaces genéricas de `transformers`. Todo lo que las rodea —VAD, agrupación, checkpoints, escritura atómica, progreso y envoltura del resultado— es independiente del modelo y se conserva.

**Lo que hay que reajustar, y suele olvidarse:**

- `chunk_target_seconds` 90 y `chunk_maximum_seconds` 120 se eligieron para Cohere.
- `DESKTOP_LOCAL_MINIMUM_FREE_VRAM_MIB` = 4.800 es la huella de Cohere.
- La restauración de puntuación asume el reparto actual: un modelo entrega texto puntuado y otro entrega tokens temporizados. Un modelo único que devuelva ambas cosas deja esa lógica sin función; otro reparto la obliga a reajustarse.
- `languages.py` mapea idiomas a la nomenclatura concreta del alineador.

**Lo caro no es el código, es la validación.** Toda la evidencia real —benchmark de 10 minutos, picos de VRAM, corpus humano y WER/CER de P0-04— pertenece al modelo con el que se midió. Cambiar de modelo después de ejecutar P0-04 obliga a repetirla entera.

De ahí la regla de calendario: **el modelo debe decidirse antes de gastar en P0-04**, no antes de la interfaz ni antes del instalador. Ver D-024.

### Agregar un proveedor ASR

1. Implementar `TranscriptionProvider`.
2. Normalizar palabras/segmentos/métricas.
3. Mantener checkpoints idempotentes.
4. Usar `subtitle-core`; no crear un compositor paralelo.
5. Añadir pruebas de cancelación, reanudación, coste y limpieza.

### Agregar un formato

1. Definir si es artefacto principal o sólo del estudio.
2. Serializar desde cues validados.
3. Planificar nombres sin sobrescritura.
4. Verificar el archivo de salida.
5. Actualizar contratos, UI, i18n, tests y docs.

### Agregar otro NLE

1. Reutilizar `plugins/shared/nle-core.cjs` y el bridge existente.
2. Detectar pistas y cabezal con API documentada.
3. Guardar/restaurar estados incluso al fallar.
4. Importar el SRT por API; no simular mouse/teclado.
5. Documentar claramente si puede o no crear cues.

