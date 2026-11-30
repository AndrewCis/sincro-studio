# Pruebas y validación

Última ejecución completa: **26 de noviembre de 2026** (D-099).

## Resultado de la suite

```text
pnpm lint          PASS — nada que señalar, 254 archivos
pnpm check         PASS
pnpm test          PASS — 1086 TypeScript: 1085 pasan, 1 saltada
pnpm test:python   PASS — 177/177 Python (29 + 92 + 56 en tres grupos)
pnpm build         PASS
```

La ejecución completa tardó aproximadamente 25 segundos en el entorno auditado. Vite generó el bundle de producción correctamente.

Estas pruebas no equivalen a ejecutar Cohere/Qwen/Hy-MT3 completos ni a consumir Azure. La suite diaria separa lógica reproducible de validaciones caras o dependientes de hardware/cuentas.

## Cobertura TypeScript por archivo

| Archivo | Cobertura principal | Tipo de evidencia |
| --- | --- | --- |
| `fixture-ffmpeg.ts` | ayudante, no suite: separa el FFmpeg que **fabrica** los medios de prueba del que se **prueba** | Infraestructura |
| `conform-core.test.ts` | huellas, regiones conservadas, reordenamientos, cues huérfanos, lectura de SRT y supervivencia a una recodificación en AAC | Unitaria pura + audio real cortado con FFmpeg |
| `retention.test.ts` | uso por categoría, plan y confirmación, y sobre todo que nada en uso se ofrezca: trabajo vivo sin fila en la cola, artefactos de un trabajo en curso, grabación abierta y descargas de la sesión | Carpetas de datos falsas en `tmpdir()` con edades controladas |
| `resolve-plugin-harness.test.ts` | arranca el plugin de Resolve **con Electron**, sustituyendo sólo `WorkflowIntegration.node`: comprueba que la ventana abre y es visible, que el preload expone el puente, que los datos del panel salen de Resolve y no de un mock, que sin Sincro Studio abierto lo dice y desactiva el botón, y que **con una Sincro Studio anterior al plugin** —el caso de D-042, en el que la aplicación responde pero le faltan piezas— lo dice antes de gastar el render | Electron real + doble del módulo nativo |
| `resolve-placement.test.ts` | el motor de colocación entero contra un Resolve simulado, con las **seis hipótesis** de inserción (punto In, punto Out, final de pista, un fotograma fijo, el caso real del 17 de agosto —final de la timeline, 1459 fotogramas por delante del sitio pedido— y el cabezal, más H7: que Resolve honre `recordFrame` con el clipInfo COMPLETO, que es el sondeo de la puerta 3): que acabe en el sitio con cualquiera de ellas o diga con precisión por qué no pudo, que **no exista ninguna llamada capaz de escribir las marcas** del usuario, que el cabezal vuelva donde estaba, que `DeleteClips` nunca pida ripple, y que con cues del usuario delante se mida **lo colocado** y no el primero de la pista (D-041) | Doble de Resolve que crea un TimelineItem por cue |
| `qc-profiles.test.ts` | perfiles de control de calidad: severidad por perfil, que `DELIVERY_BLOCKING_WARNING_CODES` siga derivándose idéntica, escapado y neutralización de fórmulas del CSV, códigos de tiempo con y sin cadencia, y que una línea sin espacios en chino, japonés o coreano **sí** se mida | Unitaria pura |
| `qc-report-desktop.test.ts` | el almacén de perfiles —escritura atómica, archivo corrupto, archivo bloqueado—, el escapado del HTML del PDF y la validación de lo que llega por IPC | Archivos temporales reales + unitaria pura |
| `qc-report-ui.test.ts` | que los nueve idiomas tengan todas las claves, que la insignia del cue y el reporte publiquen el mismo límite y la misma severidad, y que exportar no reviente en ningún idioma | Unitaria pura |
| `ipc-wiring.test.ts` | que cada método declarado en `SincroDesktopApi` esté implementado en el puente y registrado en el proceso principal: un método declarado y no registrado es un botón que revienta al pulsarlo | Unitaria sobre las cuatro esquinas |
| `job-log.test.ts` | redacción al escribir, rotación con techo, y que un log truncado a mitad siga siendo legible | Unitaria sobre archivos temporales |
| `offline-workers.test.ts` | D-099: que los dos workers **nazcan** sin red y sin el token aunque el proceso principal lo tenga —se comprueba lo que recibe el proceso hijo, no leyendo el código—; que el automático caiga al 1.8B si el 7B no está, con su motivo verdadero, y que el perfil de calidad no lo haga; que la guarda de traducción nunca bloquee un modelo que el selector usaría, en todas las combinaciones de perfil, memoria e idioma; y que la guarda viva en `executeDesktopJob`, por donde pasa también el puente NLE | Workers falsos en Node + lectura de `main.ts` |
| `app-version.test.ts` | que se pueda saber con qué compilación pasó lo que pasó: la versión en la cabecera del registro exportado y arriba, obligatoria en la firma de `formatJobLogForExport`, salida de `app.getVersion()` y no escrita a mano, pintada al pie de Configuración junto a los dos botones de soporte, presente en el diagnóstico y con marcador `{v}` en los nueve idiomas | Archivo temporal real + lectura de las cuatro esquinas |
| `job-store-migrations.test.ts` | versión de esquema, copia previa, orden bloqueo→copia→migración, rechazo de una base más nueva e idempotencia | Bases SQLite temporales reales, no dobles |
| `translation-core.test.ts` | que la traducción abra la separación recortando el OUT y avise cuando no puede | Unitaria pura |
| `conform-job.test.ts` | el recorrido de escritorio: traslado de cues y palabras, limpieza de los PCM intermedios y coherencia al recomponer después de reconformar | Audio real cortado con FFmpeg |
| `window-security.test.ts` | política de navegación de la ventana, redacción de destinos bloqueados y recorte de la salida de error de procesos | Unitaria pura |
| `legal-notices.test.ts` | aplanado del árbol de dependencias, lectura de licencias, invocación de pnpm sin shell y cobertura de los avisos versionados | Unitaria pura + el archivo real |
| `recovery.test.ts` | bloques confirmados que sobreviven a un proceso muerto, checkpoints truncados, temporales huérfanos, cancelación y permisos | Destructiva sobre archivos y procesos reales |
| `python-runtime.test.ts` | estado del motor local, catálogo con checksum fijado, extracción real y rechazo por checksum | Unitaria pura + integración contra un servidor HTTP local |
| `model-cleanup.test.ts` | planes de reparación y borrado, confirmación obligatoria y contención de rutas | Unitaria sobre cachés temporales |
| `model-download.test.ts` | reanudación por rangos, `sha256`, servidor que ignora `Range`, cancelación y listado vacío | Integración contra un servidor HTTP local, sin red externa |
| `model-core.test.ts` | estado de la caché de modelos, manifiestos, plan de descarga y espacio en disco | Unitaria pura + clasificación de la caché real del equipo |
| `ffmpeg-license.test.ts` | detección de compilaciones GPL/nonfree, sidecar por plataforma y auditoría del binario resuelto | Unitaria pura + una comprobación sobre el binario real |
| `platform-core.test.ts` | selección `cuda/mps/cpu`, memoria unificada, umbral de memoria y rutas por plataforma | Unitaria pura, sin hardware |
| `azure-provider.test.ts` | normalización, API, clave/token, SAS, reanudación y limpieza | Integración simulada; no Azure real |
| `benchmark.test.ts` | WER, palabras fuera de VAD, comparación y gate | Unitaria/integración de archivos |
| `cli-arguments.test.ts` | argumentos Windows/pnpm | Unitaria |
| `desktop-flow.test.ts` | errores IPC, grabación, validación, cola, SQLite, modelos e i18n | Unitaria/integración |
| `desktop-translation.test.ts` | archivos traducidos y preservación de original | Integración con provider controlado |
| `diagnostics.test.ts` | secretos, URLs y rutas redactadas | Seguridad unitaria |
| `export-job.test.ts` | nombres, conflictos y combinaciones de outputs | Integración de filesystem temporal |
| `job-core.test.ts` | bloques, offsets y checkpoints | Unitaria/integración |
| `local-provider.test.ts` | VRAM, error nativo y protocolo JSONL | Worker falso; no modelos reales |
| `long-media-e2e.test.ts` | MP4 sintético de 61 min y último bloque | E2E multimedia, no ASR |
| `media-core.test.ts` | pistas, argumentos PCM, nombres y mux | Unitaria |
| `media-e2e.test.ts` | segunda pista y WAV mono sin video | E2E FFmpeg real |
| `nle-bridge.test.ts` | token loopback, offset y progreso | Integración local |
| `nle-core.test.ts` | diálogo/música/SFX y timecode/drop-frame | Unitaria |
| `resolve-placement.test.ts` · sondeo | las tres preguntas de P1-23 sin Resolve: que el clipInfo **completo** se pruebe primero y lleve rango, que sin saber la duración esas formas **no se intenten**, que un SRT enrutado a una pista de vídeo **pare la colocación en seco**, que la separación entre cues se mida en fotogramas y se denuncie un hueco de uno, y que la sonda de Fusion sea de sólo lectura | Doble de Resolve con pistas de vídeo y cues espaciables |
| `resolve-rotulos.test.ts` (19 pruebas) | el motor de rótulos Text+ contra un Resolve simulado: que el `clipInfo` lleve la duración del cue y cierre los huecos cortos; que **el primer rótulo sea la sonda** y, si cae fuera de sitio o si el segundo mueve al primero, se retire TODO; que un lote a medias no deje media tanda; que repetir la pasada no duplique; que el texto se empareje por fotograma y no por el orden de la lista; que **asignar a un envoltorio nuevo no cuente como escribir**; y que si `Execute` falla empaquetando la vuelta, el texto entre por `RunScript` | Doble con Fusion, Media Pool, pistas de vídeo, bloqueo de pistas y `SetData`/`GetData` |
| ~~`nle-rotulos.test.ts`~~ (retirada con la PoC, D-058) | la prueba de concepto de los rótulos Text+ contra un Resolve simulado: que **fuera del proyecto «Sincro test» no ejecute ni una llamada**, que caiga al title normal si no hay Fusion title, que un texto que no pega se detecte **releyendo**, que sin `MediaPoolItem` no intente colocar, que un `recordFrame` ignorado se diga con su desfase, y que **pase lo que pase nunca tumbe la colocación** | Doble con Fusion, Media Pool y pistas de vídeo |
| `nle-drt.test.ts` | el módulo DRT: ZIP propio de ida y vuelta, mover cues todo-o-nada, ambigüedad que no toca nada, y que los `Start` de vídeo/audio no se rozan aunque coincidan en número | Unitaria sobre DRT sintéticos con la estructura real medida |
| `nle-plugins.test.ts` | estructura, estilo compacto y aislamiento/restauración, y el panel ejecutado de verdad sobre un DOM falso: que **pregunte** antes de bajar la precisión y que las tres respuestas hagan cosas distintas —cancelar no transcribe nada—, que no pregunte cuando no hay nada que decidir, y que al terminar diga que terminó | Estática + el renderer real en un `vm`; no host NLE real |
| `provider-contracts.test.ts` | puntuación segura y TXT | Unitaria |
| `remote-media.test.ts` | HTTPS, redes privadas y argumentos yt-dlp | Unitaria; smoke de red separado |
| `studio.test.ts` | scrub, contain, player, zoom, imán, pausa, avisos, ranges, outputs y waveform | Unitaria/integración FFmpeg |
| `subtitle-core.test.ts` | CPS, 1/20/32/37/42/48/60/80, solapamiento, SRT y wrapping | Unitaria parametrizada |
| `subtitle-mux-e2e.test.ts` | MP4/MKV, códecs y copia subtitulada | E2E FFmpeg real |
| `translation-core.test.ts` | idiomas y recomposición larga | Unitaria |
| `translation-provider.test.ts` | perfil/VRAM, JSONL y fallback 7B→1.8B | Worker falso; no modelo real |

El recuento incluye casos generados y parametrizados; por eso contar sólo llamadas literales `test()` produce un número menor.

## Cobertura Python

### Dispositivos compartidos — 11 pruebas

- backends disponibles y preferencia cuda > mps > cpu;
- una petición de backend no disponible cae al mejor disponible y **siempre** se reporta;
- cadenas de dispositivo aceptadas por torch;
- pico de memoria sólo para CUDA; la memoria unificada devuelve 0 en vez de una cifra comparable por error;
- liberación con la API de cada backend, sin fallar en CPU.

### Worker ASR — 9 pruebas

- prefijos compatibles de checkpoints Cohere/Qwen;
- agrupación hacia objetivo y límite máximo;
- diferencias de perfiles VAD;
- rechazo de más de cinco minutos y corte de voz continua;
- mapeo de variantes regionales;
- rechazo de idioma sin alineador;
- protocolo JSONL/Unicode seguro.

### Traductor — 7 pruebas

- digest cambia con idioma/texto;
- recuperación sólo de prefijo compatible;
- contexto adyacente correcto;
- límites por cues/caracteres;
- parser conserva cardinalidad, orden y Unicode;
- prompt con contexto e IDs;
- checkpoint completo evita cargar el modelo.

### Sin red — D-099

- `workers/shared/tests/test_hub.py`: reconoce un modelo ausente por la clase de la causa y no por el texto; un `OSError` cualquiera —un peso corrupto, un disco que no deja leer— **no** es un modelo ausente; la causa, que habla de «disk cache», no se confunde con falta de memoria; y una prueba que carga `transformers` de verdad en un subproceso sin red sobre una caché vacía, que es la que vería romperse el reconocimiento con una versión nueva de la biblioteca.
- `workers/local-asr/tests/test_worker_offline.py`: con el motor falso, un modelo de transcripción ausente sale con `model_not_downloaded` sin pasar por la escalera de memoria, y un alineador ausente **conserva la transcripción** entera en su checkpoint (invariante 10).
- `workers/translator/tests/test_worker_offline.py`: el `worker.py` real sobre una caché vacía contesta `model_not_downloaded` y no baja nada. Es la prueba que destapó que `M2M100Tokenizer` no avisa por su cuenta y revienta abriendo `None`.
- En `model-download.test.ts`: un token guardado y rechazado nombra caducidad y condiciones en vez de pedir que se pegue uno, y un token de sesión se reconoce. En `nle-bridge.test.ts`: el panel recibe el texto del error sin la etiqueta `[sincro:…]`.

Las cuatro piezas centrales se comprobaron además por mutación: quitando `HF_HUB_OFFLINE`, el reintento por modelo ausente, la limpieza de la etiqueta en el puente o la distinción del token guardado, la suite falla (3, 1, 1 y 1 pruebas).

## Regresiones de interfaz protegidas

La suite contiene casos específicos para errores ya encontrados durante el desarrollo:

- ventana/editor no vuelve a usar controles HTML nativos;
- video usa `contain` y no queda cortado;
- byte ranges permiten scrub sin volver a cero;
- clic/cabezal usa el tiempo correcto;
- zoom se ancla al mouse;
- cues no se solapan al mover/redimensionar con imán;
- botón del cue pausa si ya reproduce ese cue;
- avisos explican medida, límite y solución;
- fullscreen tiene contrato IPC y control propio;
- compositor de preview coincide con el real;
- 1 carácter por línea no rompe palabras indivisibles;
- la comprobación de caracteres por línea se aplica en chino, japonés y coreano, donde ninguna línea lleva espacios;
- un cue sin líneas, o con líneas que no dicen lo que dice su texto, se rechaza en vez de medirse como si cumpliera;
- los juegos cerrados del validador no aceptan lo que heredan de `Object.prototype`;
- el reporte no publica ningún límite que no mida sin declararlo;
- cola conserva configuración individual y vuelve `running` a `pending`;
- exportación no sobrescribe y conserva códecs A/V;
- la ventana del plugin **encoge** además de crecer: mutar la medida a `scrollHeight` reproduce el síntoma que reportó el usuario y pone la prueba en rojo;
- el lanzador de Windows **reenvía sus argumentos**, sin lo cual `--nle-engine` se pierde y se abre la aplicación entera;
- todo icono que el código pueda elegir para la bandeja **existe en el disco**: la primera versión de esta guardia sólo miraba el fuente y sobrevivía a la mutación.

## Evidencia manual/real

### ASR español, 10 minutos, RTX 3070

```text
VAD                  48 intervalos / 8 fragmentos
Palabras             1.422
Cues                  139
Tiempo total          59,0 s
Pico VRAM             4.614 MiB
Solapamientos         0
Palabras fuera VAD    0
Avisos CPS            52
WER                   no medido: no había referencia humana
```

Esta prueba valida funcionamiento y memoria, no precisión lingüística cuantitativa.

### Corpus completo: 13 archivos, 189 minutos — 2 de agosto de 2026

Curso de chocolatería en español ecuatoriano, un hablante, e-learning. Ejecutado con
`pnpm benchmark:corpus`, un proceso por archivo.

```text
Archivos            13 de 13 completados, ningún fallo
Audio              189,0 min
Proceso             18,9 min   →  10,02× tiempo real
Cues                 2.544
Palabras            27.842
Pico VRAM        5.854 MiB   ← máximo global
Solapamientos            0
Palabras fuera VAD       8   (0,03 %)
Avisos QA              208   (8,2 % de los cues: 206 de velocidad, 2 de duración)
WER              no medido   sin transcripción humana de referencia
```

**El pico de memoria depende del material.** Va de 4.278 MiB en los archivos cortos a 5.854 en el
más denso. Esto obligó a subir el umbral de arranque de 4.800 a 5.900 MiB: el anterior habría
dejado empezar un trabajo condenado a morir por falta de memoria.

**Los avisos correlacionan con la velocidad del hablante**, y eso los hace útiles como estimación
del trabajo manual que exigirá cada archivo:

```text
73–158 palabras/min   →   0–10 % de cues con aviso
188 palabras/min      →   22 %
```

El archivo con 22 % es una demostración en vivo narrada mientras se trabaja, en ráfagas cortas y
densas. El compositor no puede alargar un cue más allá del habla, así que avisa en lugar de
inventar tiempo: son consejos editoriales, no errores.

**Vocabulario técnico correcto** sobre 27.842 palabras: `conchado` 23, `descascarillado` 6,
`temperado` 34, `manteca de cacao` 34, `trinitario` y `forastero` (variedades de cacao). Tildes y
`ñ` presentes; SRT en UTF-8 con CRLF.

Lo que esto **no** demuestra: precisión medida. Sin transcripción humana de referencia no hay WER,
y «se lee bien» no es una métrica.

### ASR español, 35 minutos, RTX 3070 — 2 de agosto de 2026

Material autorizado del curso de chocolatería (español ecuatoriano, un hablante, e-learning). Es la
ejecución real más larga del proyecto: **3,5 veces** la evidencia anterior de 10 minutos.

```text
Duración              34,9 min  (cuatro bloques de 10 min)
Cues                       434
Palabras                 3.958
Pico VRAM            5.234 MiB   ← por encima de los 4.614 medidos con 10 min
Palabras fuera VAD           4
Avisos QA                   28   (6,4 % de los cues)
Último cue            00:34:48   coincide con la duración del medio
SRT válido                  sí   sin solapamientos, todos los tiempos ordenados
WER                no medido    sin transcripción humana de referencia
```

Pico por etapa y bloque, que muestra la variación real entre bloques:

```text
bloque 1   transcripción 33,8 s / 4.618 MiB    alineación 14,4 s / 2.990 MiB
bloque 2   transcripción 22,4 s / 5.234 MiB    alineación  9,5 s / 3.290 MiB
bloque 3   transcripción  0,0 s / recuperado   alineación  9,0 s / 3.466 MiB
bloque 4   transcripción 17,3 s / 4.584 MiB    alineación  8,6 s / 4.256 MiB
```

Velocidad: unas **7 veces el tiempo real** contando ambas ejecuciones (35 min de audio en ~5,2 min
de proceso). El archivo corto de 1,4 min dio 0,92× porque la carga de los modelos domina; el coste
fijo se amortiza con la duración.

### Fallo real y recuperación verificada

La primera ejecución **murió sola** en el bloque 3 de 4, sin provocarlo:

```text
Unable to allocate 5.34 MiB for an array with shape (1, 1400704, 1)
```

No fue VRAM —había 6 GiB libres de 8— sino **memoria del sistema**, agotada por otras aplicaciones
abiertas. Es el escenario que el backlog daba por no verificado.

Al repetir, la recuperación funcionó a los dos niveles:

```text
bloque 1/4 recuperado.
bloque 2/4 recuperado.
transcription 100% · bloque 3/4 · 7 fragmentos recuperados
alignment 57% · bloque 3/4 · 4 fragmentos recuperados
```

Bloques enteros por `block.complete.json` y, **dentro del bloque que falló**, los siete fragmentos
transcritos y cuatro de los siete alineados. Terminó en 1,6 min en lugar de repetir 35.

### ASR español, 1,4 minutos, RTX 3070 — 2 de agosto de 2026

```text
Duración      86,5 s     Palabras   210     Cues  19
Pico VRAM  4.278 MiB     Fuera VAD    0     Avisos QA  1
```

Confirma además que el refactor de esta sesión —backend `cuda/mps/cpu`, nombres genéricos de
modelo y etapas renombradas— no rompió la ruta real, que hasta entonces sólo estaba cubierta con
workers falsos.

### ASR inglés, primera medición real — 5 de agosto de 2026

Charla divulgativa en inglés estadounidense (22 min en total, un hablante, audio de estudio).
Material de terceros usado sólo como prueba interna: no sirve para portafolio ni marketing, y el
archivo vive fuera del repositorio. Dos cortes con la CLI:

```powershell
pnpm benchmark -- "<medio>" --locale en-US --start 45 --duration 90 --output artifacts/prueba-ingles-01
pnpm benchmark -- "<medio>" --locale en-US --start 180 --duration 300 --output artifacts/prueba-ingles-02
```

```text
                        muestra 1      muestra 2
Corte                   45 s + 90 s    180 s + 300 s
Tiempo de proceso       87,0 s         35,9 s
Velocidad               1,03×          8,35×
Pico VRAM               4.262 MiB      4.972 MiB
Cues / palabras         22 / 272       79 / 1.042
Palabras fuera VAD      0              0
Avisos QA               4              17  (todos de velocidad de lectura)
WER                     no medido: sin referencia humana
```

La diferencia de velocidad entre muestras es la carga de los modelos, que en la corta domina el
total. El número que sirve para presupuestar es el de la muestra larga, coherente con el ~7×
medido en español sobre 35 min.

Calidad, en revisión manual parcial (~1.300 palabras leídas, sin referencia):

- error de palabra del orden del 1 %; términos técnicos y marcas (NTP, GPS, SIM, Ticketmaster,
  Reddit, LinkedIn) correctos, con un fallo de nombre propio («Qantas» transcrito «Quanta»);
- **el defecto dominante es la puntuación, no la palabra:** puntos que parten frases en curso
  («keeping exact. Time», «do that? Regularly»). Es coherente con el diseño de restauración
  segura, que sólo transfiere la puntuación cuando los tokens léxicos coinciden;
- ninguna palabra fuera de VAD en ninguna de las dos muestras: sin señal de alucinación.

**Hallazgo de composición.** Un control externo que aplica el estándar profesional de entrega
(~80 ms mínimos entre cues, dos fotogramas a 25 fps) encontró que 43 de los 78 pares consecutivos
de la muestra larga quedan por debajo — el contrato del compositor es 1 ms y lo produce
literalmente cuando el habla es continua. El QA propio no los marca; los 17 avisos que sí reporta
son los mismos 17 de velocidad de lectura que encontró el control externo. Ver P1-18.

Lo que esto **no** demuestra: WER medido, acentos no estadounidenses, varios hablantes, música o
ruido de fondo, duraciones largas. Es una primera medición, no una validación.

### Sin red y con un token caducado — 26 de noviembre de 2026

La caché de desarrollo conservaba un token de sesión de Hugging Face caducado el 20 de septiembre, el que había tumbado los cinco modelos (D-099). Sin tocarlo, y con los workers ya sin red:

```text
Transcripción  30 s de kakao-10m   9 cues en 39 s   «En el Ecuador tenemos un serio problema.»
Traducción     ES→EN, Hy-MT2 1.8B  2 cues en 29 s   «In Ecuador, we have a serious problem.»
```

Los 9 cues y la primera frase son los mismos que midió D-079 en agosto: el resultado no cambia por cargar del disco.

Los cinco modelos de este equipo los bajó Hugging Face, así que eso no decía nada de una instalación, cuyos modelos baja nuestro descargador con otra disposición. Se bajó con `fetchModel` un modelo público de prueba de 27 MiB y cargó sin red por las cuatro vías que usan los workers: `snapshot_download(local_files_only)`, `AutoTokenizer`, una clase concreta de tokenizador y `AutoModel` con pesos.

### Traducción ES→EN, RTX 3070

Los cuatro traductores sobre los mismos 139 cues reales, el 30 de noviembre de 2026 (D-106), con Resolve abierto:

```text
Hy-MT3 7B int4   231 s  7.379 MiB pico de la tarjeta  1 cue repetido; la mejor traducción
Hy-MT3 1.8B      151 s  6.144 MiB                     1 cue repetido; deja alguna palabra en español
Hy-MT2 7B int4   291 s  7.895 MiB                     4 cues con el texto de otro
Hy-MT2 1.8B      527 s  6.188 MiB                     ninguno; literal, con errores de sentido
```

Y `pnpm verify:glossary` con Hy-MT3 por el proveedor real, en calidad, rápido y automático, con el motor de desarrollo y con el instalado (`transformers` 5.24.1): los nombres protegidos sobreviven en los tres perfiles.

Antes, con Hy-MT2 (julio de 2026):

```text
Hy-MT2 7B int4        6.102 MiB pico; mejor contexto/tiempo verbal en muestra
Hy-MT2 1.8B           3.452 MiB pico; funcional con pérdida menor de tiempo verbal
```

Son muestras funcionales pequeñas, no un benchmark comparable con Google Translate, ChatGPT u otros sistemas.

## Reconformado sobre voz real — 2 de agosto de 2026

Se construyó un remontaje a partir de una lección real de 8,2 minutos: cuatro bloques de 123 s
(A B C D), se elimina B y se reordena a **C A D**. Como los bloques son de duración conocida, el
resultado se compara contra la posición correcta en lugar de juzgarse a ojo.

Se probaron las dos variantes que separan el caso ideal del caso real. De los 118 cues del SRT, 88
caen sobre material que sobrevive al remontaje; los otros 30 están sobre el bloque eliminado y lo
correcto es que **no** aparezcan.

```text
                            cobertura   runs   bien colocados   mal colocados   mediana / máximo
remontaje sin recodificar        100 %      3        85 / 88            0          0 ms /  0 ms
remontaje con AAC (dos pasadas)  100 %      3        86 / 88            0          8 ms / 16 ms
```

«Bien colocado» significa dentro de 100 ms de la posición correcta, calculada a partir de las
duraciones conocidas de los bloques. Los 2 o 3 cues que no se trasladan cruzaban una frontera de
montaje y salen marcados como partidos por un corte, que es lo que corresponde. **En ninguna de las
dos variantes se coló un solo cue del material eliminado**, que es el fallo que obligaría a revisar
el archivo entero y dejaría la función sin valor.

El error máximo de 16 ms con AAC es medio salto de la rejilla de análisis del corte nuevo, que no se
analiza en fases. Está por debajo de un fotograma de vídeo a cualquier cadencia (41,7 ms a 24 fps).

Esta medición es la segunda. La primera, el mismo día, dio **0 de 118 con AAC**: la huella original
usaba energía absoluta y tasa de cruces por cero sobre las muestras exactas, y un códec con pérdida
altera ambas. El rediseño está en D-026; lo que la medición obligó a añadir sobre el diseño inicial
—el suelo por banda y las cuatro fases de análisis— está documentado allí, porque ninguna de las dos
cosas era evidente antes de medirlas.

Consecuencia práctica: el reconformado ya sirve con una exportación normal en AAC, que es el caso
habitual. Queda por medir un remontaje hecho por el usuario en DaVinci con sus propios ajustes.

### Modo motor del plugin, arrancado de verdad — 18 de agosto de 2026

Compilaba y pasaba la suite, y estaba roto en dos sitios. Los dos salieron **arrancándolo**:

| comprobación | resultado |
| --- | --- |
| proceso lanzado por el plugin | `--nle-engine` presente y `MainWindowHandle = 0`: ninguna ventana |
| puente | responde `/v1/status` con `contract: 4` |
| `GET /v1/preflight?precision=` | NVIDIA GeForce RTX 3070, 6583 MiB libres |
| bandeja | `new Tray` con `assets/sincro-studio.ico` y menú de dos entradas |
| vigilancia | `tasklist` detecta `Resolve.exe` |

Los dos defectos: el lanzador de C# no recibía `string[] args` —el flag se perdía y se abría la aplicación con ventana— y el icono pedido (`assets/icon.png`) no existe, con lo que `new Tray` lanzaba y el motor habría quedado corriendo **sin ventana y sin forma de cerrarlo a mano**.

**Sin verificar todavía, y hace falta el usuario:** que el icono aparezca en su bandeja de notificaciones y que el motor muera al cerrar él Resolve. La detección está medida; el ciclo completo no.

## Comprobación del paquete

`pnpm verify:package` se ejecuta sobre el instalador construido y cubre lo que una VM limpia tampoco enseñaría con claridad: qué viaja dentro del paquete y dónde resuelve sus rutas una instalación sin entorno de desarrollo. Veinte comprobaciones, todas sobre el paquete real.

Deliberadamente **no** afirma haber probado una instalación limpia. Lo que queda fuera está enumerado en su propia salida y en la sección siguiente.

## Instalación real del motor local

`pnpm verify:engine` instala el motor de verdad —CPython autónomo, dependencias del worker y la variante de PyTorch que admita la tarjeta— **en una carpeta temporal**, nunca en el repositorio: se niega a apuntar a cualquier ruta dentro del proyecto, porque la instalación borra su carpeta destino.

Son unos 3,8 GB y varios minutos, así que no puede vivir en `pnpm test`. Cubre justo lo que ningún doble puede decir: si el checksum fijado sigue siendo el del archivo publicado, si el `tar` del sistema extrae esa compilación concreta, si el intérprete aparece donde el código lo busca, si el índice de PyTorch publica la variante que se elige por versión de controlador, y —lo único que demuestra que la tarjeta se usa— si `torch.cuda.is_available()` contesta `True`.

```powershell
pnpm verify:engine                          # completo
pnpm verify:engine -- --solo-runtime        # sólo los 46 MB del intérprete
pnpm verify:engine -- --target "D:\ruta"    # otra carpeta, siempre fuera del repositorio
```

Ejecutado el 21 de agosto de 2026 (D-078): 3 min 33 s, 3,80 GB, controlador 610.74 → `cu130` a la primera, `torch: 2.10.0+cu130 13.0 True`. **Lo que sigue sin medirse:** conexión lenta o cortada a la mitad, equipo sin tarjeta NVIDIA y controlador viejo que obligue a bajar a `cu118`.

## ¿Puede transcribir una instalación?

Las dos comprobaciones anteriores miran qué viaja en el paquete y si el motor se instala. Ninguna responde la pregunta de verdad, y esa pregunta tuvo respuesta **negativa** hasta el 23 de agosto de 2026 sin que nadie lo supiera (D-079): el intérprete y el `worker.py` se resolvían contra `process.cwd()`, que en desarrollo es el repositorio —así que aquí funcionaba siempre— y en una instalación no apunta a ninguna parte útil.

```powershell
pnpm verify:installed
pnpm verify:installed -- --media "G:\ruta\clip.wav" --seconds 60
```

Arma la disposición de una instalación y ejecuta un trabajo completo: `resources` es el paquete construido, el intérprete es el **descargado** —se rechaza si sale del repositorio— y el `worker.py` es el que viaja dentro del paquete. Los pesos se toman prestados por `HF_HOME`, que es la vía que la propia aplicación respeta: bajarlos otra vez son 6 GB y no es lo que se prueba aquí.

Primera ejecución, 23 de agosto de 2026, sobre 30 s de audio en español:

```text
Intérprete: ...\sincro-instalada-nubPMj\python\python.exe
worker.py:  ...\win-unpacked\resources\workers\local-asr\worker.py
[24 s] vad → [48 s] transcribing → [60 s] aligning → [61 s] composing
local.srt: 9 cues
```

**Lo que NO cubre:** la descarga de los modelos con token real, el recorrido visual pulsado a mano, y la instalación con NSIS. Sigue haciendo falta un Windows limpio.

## Matriz que aún falta ejecutar

### Formatos

| Formato | Inspección genérica | E2E específico actual | Pendiente |
| --- | --- | --- | --- |
| MP4 | Sí | Sí: pistas, duración, mux | Más códecs/timestamps no cero |
| MKV | Sí | Sí: mux | Múltiples pistas/idiomas reales |
| MOV | Sí por ffprobe/FFmpeg | No específico | Agregar fixture y mux |
| WebM | Sí por ffprobe/FFmpeg | No específico | Agregar fixture |
| MP3 | Sí por ffprobe/FFmpeg | No específico | Agregar fixture |
| M4A | Sí por ffprobe/FFmpeg | No específico | Agregar fixture |
| FLAC | Sí por ffprobe/FFmpeg | No específico | Agregar fixture |
| WAV | Sí | Generado/consumido internamente | Fuente WAV multicanal/offset |

### Duraciones reales

- 2 min por idioma/acento prioritario.
- 10 min repetido tres veces.
- 60 min local completo.
- 90 min local y Azure.
- 180 min como E2E de lanzamiento.
- 24 h sólo si se desea mantener esa cifra como promesa de producto.

### Idiomas

- Español EC con referencia humana; luego ES/MX.
- Inglés: la primera medición sin referencia ya existe (arriba); falta WER con referencia humana
  y audio difícil — acentos, varios hablantes, ruido.
- Francés, alemán, italiano y portugués con WER.
- Japonés, coreano y chino con CER/segmentación adecuada.
- Puntuación, mayúsculas, cifras, nombres y terminología.

### Fallos

- proceso Electron terminado a mitad;
- worker Python terminado a mitad;
- OOM real y fragmento problemático;
- disco lleno y sin permisos;
- fuente movida/cambiada;
- caché/modelo parcial o corrupto;
- red perdida y SAS expirada;
- Azure completado pero limpieza fallida;
- cierre durante mux/exportación;
- cola de muchos archivos con mezcla de éxitos/fallos.

### Hosts/instalación

- VM Windows limpia sin Node/Python/FFmpeg.
- Resolve real con pistas, drop-frame y errores.
- Premiere 25.6+/2026 real mediante UXP Developer Tool.
- antivirus/SmartScreen con binarios firmados.
- upgrade y desinstalación conservando resultados.

## Protocolo de una nueva validación

1. Registrar commit/tag, versión y si el árbol estaba limpio.
2. Registrar permiso/origen del medio sin versionar datos privados.
3. Fijar pista, canal, locale, inicio, duración y reglas.
4. Registrar hardware, driver, runtimes y modelos exactos.
5. Usar carpeta de artefactos nueva; no sobrescribir.
6. Conservar `run.json`, `benchmark.json`, `benchmark.md`, QA y logs redactados.
7. Para WER/CER, usar referencia humana revisada.
8. Repetir para separar calentamiento de estabilidad.
9. Documentar tanto fallos como éxitos.
10. Actualizar `PROJECT_HANDOFF.md` y `STATUS_AND_BACKLOG.md` sólo con afirmaciones respaldadas.

## Gate del primer lanzamiento

No cerrar el gate hasta demostrar:

- 90 min local y Azure sin corrupción/pérdida de progreso;
- pico local seguro en 8 GB y modelos nunca simultáneos;
- SRT válido, sin solapamientos y dentro del medio;
- reanudación después de cierre forzado;
- clean-machine install→export;
- secretos ausentes de archivos/logs;
- WER/CER y calidad de traducción descritos con corpus real;
- formatos y NLE declarados realmente probados.

