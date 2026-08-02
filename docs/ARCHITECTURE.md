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
  shared/nle-core.cjs              detección de diálogo y timecode compartidos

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
- visualización de cola/progreso/resultado;
- captura de audio del micrófono con permiso limitado;
- interacción del estudio.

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
- emitir progreso;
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

El worker ASR atiende una solicitud por proceso. Esto ayuda a liberar memoria al terminar incluso si una biblioteca retiene referencias internas.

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
- Escritura atómica para no aceptar JSON parcial.
- Un checkpoint incompatible se ignora; nunca se mezcla silenciosamente.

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

El worker agrupa cues con contexto, pero la unidad de integridad son IDs. Un resultado sólo es válido si conserva exactamente esos IDs. Los bloques válidos quedan reanudables.

La traducción no hereda marcas por palabra. `translation-core` reparte una traducción larga en una o más partes dentro del intervalo del cue original, ponderadas por longitud, y vuelve a ejecutar las reglas de líneas/QA.

La salida traducida es hermana, no sustituta:

```text
local.srt
local.en.srt
```

## 8. Composición y edición

`subtitle-core` no conoce Azure, Cohere, Qwen ni la UI. Recibe palabras temporizadas y una configuración. Esto garantiza recomposición gratuita y resultados comparables.

El estudio abre el `*.normalized.json`, conserva las palabras originales y genera cues. Las ediciones manuales de texto/tiempo se manejan en React; guardar vuelve a validar y serializar desde main.

La URL `sincro-media://preview/<token>` no revela la ruta. El mapa token→ruta vive sólo durante la sesión. `media-preview.ts` implementa HTTP Range para que Chromium pueda buscar en el video.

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
PRAGMA user_version = 1;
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

Para futuras versiones: agregar migraciones incrementales por `user_version`; nunca borrar/recrear datos del usuario como sustituto de una migración.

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

El plugin es responsable de restaurar la mezcla del NLE. El bridge es responsable de transcribir, desplazar timestamps y devolver el path importable.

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
| `HF_TOKEN` | Hugging Face | Descarga/autorización gated. |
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

