# Pruebas y validación

Última ejecución completa: **1 de agosto de 2026**.

## Resultado de la suite

```text
pnpm check         PASS
pnpm test          PASS — 163/164 TypeScript (1 saltada)
pnpm test:python   PASS — 33/33 Python
pnpm build         PASS
```

La ejecución completa tardó aproximadamente 25 segundos en el entorno auditado. Vite generó el bundle de producción correctamente.

Estas pruebas no equivalen a ejecutar Cohere/Qwen/Hy-MT2 completos ni a consumir Azure. La suite diaria separa lógica reproducible de validaciones caras o dependientes de hardware/cuentas.

## Cobertura TypeScript por archivo

| Archivo | Cobertura principal | Tipo de evidencia |
| --- | --- | --- |
| `fixture-ffmpeg.ts` | ayudante, no suite: separa el FFmpeg que **fabrica** los medios de prueba del que se **prueba** | Infraestructura |
| `conform-core.test.ts` | huellas, regiones conservadas, reordenamientos, cues huérfanos y lectura de SRT | Unitaria pura + audio real cortado con FFmpeg |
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
| `nle-plugins.test.ts` | estructura, estilo compacto y aislamiento/restauración | Estática; no host NLE real |
| `provider-contracts.test.ts` | puntuación segura y TXT | Unitaria |
| `remote-media.test.ts` | HTTPS, redes privadas y argumentos yt-dlp | Unitaria; smoke de red separado |
| `studio.test.ts` | scrub, contain, player, zoom, imán, pausa, avisos, ranges, outputs y waveform | Unitaria/integración FFmpeg |
| `subtitle-core.test.ts` | CPS, 1/20/32/37/42/48/60/80, solapamiento, SRT y wrapping | Unitaria parametrizada |
| `subtitle-mux-e2e.test.ts` | MP4/MKV, códecs y copia subtitulada | E2E FFmpeg real |
| `translation-core.test.ts` | idiomas y recomposición larga | Unitaria |
| `translation-provider.test.ts` | perfil/VRAM, JSONL y fallback 7B→1.8B | Worker falso; no modelo real |

Los 99 tests incluyen casos generados/parametrizados; por eso contar sólo llamadas literales `test()` produce un número menor.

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
- cola conserva configuración individual y vuelve `running` a `pending`;
- exportación no sobrescribe y conserva códecs A/V.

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

### Traducción ES→EN, RTX 3070

```text
Hy-MT2 7B int4        6.102 MiB pico; mejor contexto/tiempo verbal en muestra
Hy-MT2 1.8B           3.452 MiB pico; funcional con pérdida menor de tiempo verbal
```

Son muestras funcionales pequeñas, no un benchmark comparable con Google Translate, ChatGPT u otros sistemas.

## Reconformado sobre voz real — 2 de agosto de 2026

Se construyó un remontaje a partir de una lección real de 8,2 minutos: cuatro bloques de 123 s
(A B C D), se elimina B y se reordena a **C A D**. Como los bloques son de duración conocida, el
resultado se compara contra la posición correcta en lugar de juzgarse a ojo.

Se probaron las dos variantes que separan el caso ideal del caso real.

```text
                            cobertura   runs   reconformados   error
remontaje sin recodificar        100 %      3       86 / 118    0 ms
remontaje con AAC (dos pasadas)  1,8 %      5        0 / 118      —
```

**Sin recodificar el resultado es exacto**, no aproximado:

```text
86 cues trasladados          error máximo 0 ms · mediana 0 ms
30 huérfanos                 todos del bloque eliminado, correctamente
 0 cues mal colocados        ninguno que debía ser huérfano acabó colocado
```

Los 2 cues restantes quedaron marcados como partidos por un corte, que es lo correcto: cruzaban una
frontera de montaje.

**Con recodificación no funciona.** Y la causa está identificada, no es un misterio: la huella
combina energía absoluta y tasa de cruces por cero, y ambas se calculan sobre las muestras exactas.
Un códec con pérdida altera la forma de onda —especialmente en agudos, que es donde vive la tasa de
cruces por cero— y los códigos dejan de coincidir. El diseño partía de que «el audio que sobrevive
es idéntico», y eso es cierto de la **línea de tiempo** pero no del **archivo exportado**.

Consecuencia práctica: hoy el reconformado sirve cuando el montador entrega audio sin pérdida
—WAV, AIFF, o un roundtrip que conserve las muestras— y no sirve con una exportación normal en AAC.
Para el caso comercial hace falta una huella robusta a compresión: energía por sub-bandas y
comparación por diferencias entre fotogramas en lugar de igualdad exacta de códigos.

## Comprobación del paquete

`pnpm verify:package` se ejecuta sobre el instalador construido y cubre lo que una VM limpia tampoco enseñaría con claridad: qué viaja dentro del paquete y dónde resuelve sus rutas una instalación sin entorno de desarrollo. Veinte comprobaciones, todas sobre el paquete real.

Deliberadamente **no** afirma haber probado una instalación limpia. Lo que queda fuera está enumerado en su propia salida y en la sección siguiente.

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
- Inglés, francés, alemán, italiano y portugués con WER.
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

