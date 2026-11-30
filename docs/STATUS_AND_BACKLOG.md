# Estado y backlog completo

Corte del estado: **23 de agosto de 2026**, auditado contra el código y no contra el recuerdo (D-054). Este documento es la lista de control para continuar el proyecto.

## 1. Leyenda

- ✅ **Implementado:** recorrido presente y coherente.
- 🧪 **Parcial/por validar:** código presente, pero falta evidencia real, cobertura o acabado de producción.
- ⬜ **Pendiente:** no existe un recorrido completo.
- ⛔ **Bloqueado externamente:** depende de una API, servicio, licencia, hardware o decisión externa.
- ➖ **Fuera de alcance actual:** posible futuro, no requisito del primer lanzamiento.

“Implementado” no significa automáticamente “listo para distribuir”.

## 2. Matriz funcional

### Repositorio y calidad de ingeniería

| Elemento | Estado | Observación |
| --- | --- | --- |
| Repositorio Git inicializado | ✅ | Línea base `baseline-0.0.1` creada el 1 de agosto de 2026 con la suite en verde. |
| Lockfile y versiones Node | ✅ | pnpm lock, Node >=22, pnpm 10.12.4. |
| TypeScript estricto | ✅ | `strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`. |
| Pruebas TypeScript | ✅ | 1.125 pruebas el 30 de noviembre de 2026, 1.124 en verde y 1 saltada donde el sistema de archivos ignora `chmod`. |
| Pruebas Python | ✅ | 183 pruebas el 30 de noviembre de 2026, repartidas en los tres bancos que ejecuta `pnpm test:python` (30 + 92 + 61). |
| Build Electron/React de desarrollo | ✅ | `pnpm build` y `pnpm desktop:start`. |
| CI en GitHub/otro proveedor | 🧪 | `.github/workflows/ci.yml` desde el 28 de agosto de 2026. Corre en Windows lo mismo que se corre a mano, menos las diez pruebas del sidecar, que se saltan porque el binario no está versionado. Ver D-097. |
| Lint/format automatizado | ➖ | **Decidido no tenerlo**: exigiría dependencias nuevas y el árbol pequeño es una propiedad del producto. En su lugar, `pnpm lint` comprueba las reglas escritas de la casa sin instalar nada. Ver D-097 y la fila de «Reglas de la casa comprobadas». |
| Versionado/release notes | 🧪 | Hay `CHANGELOG.md` poblado desde el historial real y `docs/RELEASING.md` con la regla mínima, desde el 28 de agosto de 2026. La versión sigue en 0.0.1 y no hay tags de publicación, que es lo correcto mientras el instalador no esté firmado. Desde el 23 de agosto la versión se enseña y viaja en lo que sale de la máquina (D-081). |
| Fixtures/corpus versionado legalmente | 🧪 | Hay pruebas generadas y evidencia local, no corpus humano completo. |

### Multimedia e inputs

| Elemento | Estado | Observación |
| --- | --- | --- |
| Inspección ffprobe | ✅ | Duración, formato, pistas, códec, idioma y canales. |
| Selector de pista | ✅ | Por ordinal de audio. |
| Selector de canal independiente | ✅ | Mezcla o canal específico. |
| Arrastrar y soltar | ✅ | Uno o varios archivos. |
| Selector nativo múltiple | ✅ | Puede poblar la cola. |
| Enlace HTTPS público | ✅ | yt-dlp, un item, 2 GB, protección de redes privadas. |
| Grabación de micrófono | ✅ | Fragmentos, finalización y elección SRT/TXT. |
| Archivos hasta 24 h por contrato | 🧪 | Validación y bloques existen; no se ha inferido material real de 24 h. |
| Muestras reales 35 min | ✅ | Curso de chocolatería, español ecuatoriano, cuatro bloques con consolidación verificada. |
| Muestras reales 60/90 min | ⬜ | El E2E de 61 min es sintético; el material real más largo dura 35 min. |
| MP4/MKV E2E | ✅ | Extracción/mux verificados con FFmpeg. |
| MOV/WebM/MP3/M4A/FLAC E2E | ⬜ | El código es genérico, pero faltan fixtures específicas. |
| Preflight de lectura/escritura/espacio | ⬜ | El blueprint lo pide antes de crear el trabajo. |
| Huella criptográfica completa del medio | 🧪 | Reanudación usa identidad/ruta, tamaño y fecha; no hashea todo archivo largo. |
| Exportar pista de audio original | ⬜ | Blueprint lo prevé como acción secundaria. |
| Importar carpetas/watch folder | ➖ | No requerido para primer lanzamiento. |

### Transcripción local

| Elemento | Estado | Observación |
| --- | --- | --- |
| Silero VAD CPU | ✅ | Perfil conservador por defecto. |
| Cohere Transcribe GPU | ✅ | Modelo gated y checkpoints por fragmento. |
| Liberación de Cohere antes de Qwen | ✅ | Invariante implementada. |
| Qwen3 Forced Aligner GPU | ✅ | Timestamps por palabra. |
| Restauración segura de puntuación | ✅ | Sólo si tokens léxicos coinciden. |
| Bloques de 10 min | ✅ | Consolidación con offsets absolutos. |
| Checkpoints locales | ✅ | Bloque, Cohere y Qwen. |
| Cancelar conservando progreso | ✅ | AbortController + checkpoints escritos. |
| Pausa/reanudación explícita | ✅ | Estado `paused` propio en la cola y en SQLite desde el 26 de agosto de 2026: sobrevive a cerrar la aplicación y reanuda desde sus checkpoints. Ver P1-01 y D-085. |
| Umbral de VRAM previo | ✅ | 5.900 MiB libres, elevado desde 4.800 tras medir un pico real de 5.854 MiB sobre 189 minutos. El valor anterior habría dejado arrancar un trabajo condenado a fallar. |
| Umbral de RAM previo | ✅ | 3.500 MiB libres. Añadido tras un fallo real: la ejecución murió por memoria del sistema con la VRAM a un cuarto de su capacidad. |
| Reducción automática tras OOM | ✅ | El 9 de agosto de 2026: el ASR distingue el agotamiento de VRAM del de RAM del equipo —son fallos distintos y darles la misma respuesta produce reintentos inútiles—, y sólo sobre el primero reduce el fragmento y reintenta, con límite duro. Un OOM al **alinear** no reduce nada: la transcripción de ese tamaño ya está completa y tirarla convertiría un fallo ruidoso en uno caro. Ver P1-02 y D-027. |
| Cuantización/offload de Cohere | ⬜ | Blueprint lo propone como fallback. |
| Catálogo y estado de modelos | ✅ | `packages/model-core`: catálogo con tamaños medidos, propósito y licencia; estado listo/incompleto/ausente por modelo. |
| Verificación de integridad de modelos | ✅ | Pesos ausentes, descargas a medias, tamaños que no coinciden con el manifiesto y `sha256` de cada archivo LFS al descargarlo. |
| Preflight de espacio en disco | ✅ | `pnpm preflight` informa espacio requerido, libre y faltante, con margen. Un volumen que no reporta espacio no bloquea, pero se marca como no verificado. |
| Descarga reanudable de modelos | ✅ | Reanuda por rangos HTTP, verifica `sha256` de los pesos, cancela sin perder lo bajado y detecta un servidor que ignora `Range`. Origen configurable: Hugging Face, espejo o alojamiento propio. |
| Reparar y eliminar modelos | ✅ | Plan y ejecución separados: sin `--confirm` no se borra nada, se conserva lo sano y una ruta fuera de la caché invalida el plan entero. `pnpm models`. |
| UI de descarga, progreso y espacio | ✅ | Configuración → Modelos: estado por modelo, ubicación, espacio libre, descarga con progreso y cancelación, reparar y eliminar con confirmación. Traducida a los nueve idiomas. |
| Bloqueo de trabajo sin modelos o sin espacio | ✅ | Se comprueba en main, no sólo en la interfaz: un trabajo puede arrancar desde la cola o desde el puente NLE. **Desde el 26 de noviembre de 2026 es verdad para el puente NLE**: la guarda vivía en el canal de la interfaz y el panel de Resolve se la saltaba. Ahora vive en `executeDesktopJob` y cubre también los modelos de traducción, antes de transcribir y también con Azure. Ver D-099. |
| Carga de modelos sin red | ✅ | Los workers se lanzan con `HF_HUB_OFFLINE=1` y sin credenciales. Un token de sesión caducado tumbaba los cinco modelos, públicos incluidos. Probado con material real —transcripción y traducción con el token caducado en su sitio— y sobre la caché de nuestro descargador, que es la de una instalación. Ver D-099. |
| Instalar el motor local desde la aplicación | ✅ | Configuración › Modelos descarga CPython y las dependencias del worker con progreso por línea de pip, elige la variante de CUDA según el controlador y falla explícito si ninguna entra. Sólo puede reemplazar lo que instaló el motor (`sincro-runtime.json`). Medido con la red real el 21 de agosto de 2026: 3,80 GB, `cu130`, PyTorch importado de verdad al terminar. Ver D-076, D-077 y D-078. |
| Token de Hugging Face en la interfaz | ✅ | El modelo de transcripción es un repositorio restringido y la descarga era siempre anónima. Campo en Configuración › Modelos guardado en Credential Manager, que nunca vuelve al renderer. Ver D-080. Sólo sirve para descargar: los workers no lo reciben (D-099). Un token rechazado ya no pide «pega un token», y uno de sesión se rechaza al pegarlo diciendo que caduca. **Propuesto, sin hacer:** comprobarlo contra el servidor al guardarlo, que atraparía uno de lectura caducado o revocado; es decisión de producto porque D-080 eligió no validar en red. |
| Benchmark real RTX 3070 10 min | ✅ | 4.614 MiB pico, 59 s. |
| Benchmark real 35 min | ✅ | 2 de agosto de 2026: 434 cues, pico 5.234 MiB, SRT válido, ~7× tiempo real. Ver `TESTING_AND_VALIDATION.md`. |
| Benchmark real 60–90 min | ⬜ | El material disponible llega a 35 min; la puerta de Fase 3 sigue abierta. |

### Azure Speech

| Elemento | Estado | Observación |
| --- | --- | --- |
| Configuración por API key | ✅ | UI, validación y almacenamiento seguro. |
| Conexión Entra device code | ✅ | Token sólo en memoria. |
| SAS de contenedor | ✅ | Tratada como secreto. |
| Batch API 2025-10-15 | ✅ | Contrato aislado. |
| Timestamps/puntuación/confianza | ✅ | Normalización cubierta por tests. |
| Coste estimado configurable | ✅ | No es factura. |
| Checkpoint de trabajo remoto | ✅ | Evita segunda carga/trabajo compatible. |
| Limpieza blob/trabajo | ✅ | Cubierta con simulaciones. |
| Prueba de conexión real desde UI | 🧪 | La función existe; depende de cuenta del usuario. |
| E2E real de 10/60/90 min | ⬜ | Puede generar gasto; requiere permiso y evidencia. |
| Recuperación real tras cierre/red/SAS | ⬜ | Automatizada con dobles, no validada contra Azure real. |
| Auditoría de coste facturado vs estimado | ⬜ | Requiere datos reales de Azure. |

### Idiomas, calidad y QA

| Elemento | Estado | Observación |
| --- | --- | --- |
| Español EC/ES/MX | 🧪 | Compatible; validación real sólo EC y sin referencia humana. |
| Inglés | 🧪 | Primera medición real el 5 de agosto de 2026: 6,5 min en `en-US`, 8,35× tiempo real, pico 4.972 MiB, 0 palabras fuera de VAD, ~1 % de error de palabra en revisión manual con la puntuación como defecto dominante. Sin referencia humana ni audio difícil. Ver `TESTING_AND_VALIDATION.md`. |
| Francés, alemán, italiano, portugués | 🧪 | Modelos compatibles, sin benchmark propio. |
| Japonés, coreano, chino | 🧪 | Modelos compatibles; requieren CER además de WER. |
| WER | ✅ | Cálculo existe; falta corpus de referencia. |
| Palabras fuera de VAD | ✅ | Benchmark local. |
| Desviación temporal entre proveedores | ✅ | Cuando hay dos resultados comparables. |
| Avisos de línea/CPS/duración/overlap | ✅ | Compositor y editor. |
| Baja confianza en editor | 🧪 | Confianza se conserva, pero falta una regla/editorial completa. |
| Texto en silencio por cue | 🧪 | Métrica existe, integración visual parcial. |
| Diccionario de proyecto | ⬜ | Pedido por blueprint. |
| Glosario/terminología | ⬜ | Útil tanto para revisión como traducción. |
| QA humano validado por idioma | ⬜ | Matriz aún sin ejecutar. |
| Diarización y hablantes | ➖ | El producto actual se optimiza para un hablante. **Atado a la elección de vertical:** si el vertical es documental (entrevistas multihablante) o si se persigue SDH como requisito legal, esto deja de ser opcional. Ver `PRODUCT_STRATEGY.md` §1.3. |
| Reconformado a nueva versión del corte | 🧪 | **Completo de extremo a extremo: núcleo medido, interfaz en el estudio.** El 2 de agosto de 2026 sobre voz real: sin recodificar 85 de 88 cues con 0 ms de error; con AAC en dos pasadas 86 de 88, mediana 8 ms y máximo 16 ms. Ninguno mal colocado en ninguno de los dos casos. Falta un remontaje hecho en DaVinci por el usuario con sus ajustes reales. Ver P1-13. |
| Detección de cambios de plano y snap | ✅ | Cerrado el 26 de agosto de 2026 (D-093). `scdet` sobre el sidecar que se distribuye —la receta de manual no sirve: ese binario no tiene codificador de video—, caché por medio en `studio-cache`, marcas en la línea de tiempo y los cortes sumados a los candidatos del imán, con tolerancia en fotogramas. Falta validarlo con material real del usuario. Ver P1-15. |
| Detección automática de idioma | ➖ | Cohere requiere idioma explícito. |

### Compositor y editor

| Elemento | Estado | Observación |
| --- | --- | --- |
| 1–80 caracteres por línea | ✅ | Palabra indivisible se conserva completa. |
| 1–4 líneas | ✅ | Previsualización real. |
| Compositor común | ✅ | Azure/local/traducción. |
| Recomposición sin ASR/coste | ✅ | CLI y estudio. |
| Reproductor custom y contain | ✅ | Sin controles HTML nativos. |
| Scrub y clic en cue | ✅ | Busca correctamente. |
| Play/pausa y feedback animado | ✅ | Video y botón del cue. |
| Waveform | ✅ | Pista/canal/rango correctos. |
| Zoom anclado al mouse | ✅ | Timeline. |
| Mover/redimensionar + imán | ✅ | Sin solapamientos. |
| Texto e IN/OUT editables | ✅ | Con validación. |
| Dividir/unir/repetir | ✅ | Herramientas rápidas. |
| Buscar/reemplazar | ✅ | Global. |
| Desplazar todos los tiempos | ✅ | Con límites. |
| Undo/redo | ✅ | Hasta 100 estados. |
| Explicación clara de avisos | ✅ | Medida, límite y recomendación. |
| Separación mínima profesional entre cues | ✅ | Cerrado el 9 de agosto de 2026. Es un tercer parámetro de recomposición junto a caracteres por línea y líneas por cue, con 80 ms de fábrica, y se abre recortando el final del cue anterior y nunca retrasando el inicio del siguiente. Antes: 43 de 78 pares clavados en 1 ms en la muestra real en inglés, invisibles para el QA propio. Con `--gap 1` la salida reproduce byte a byte lo ya entregado. Ver P1-18, P1-19 y D-029. |
| Marcar cue como revisado | ✅ | Desde el 26 de agosto de 2026 (D-094). Se marca por cue y vive en el archivo de proyecto, que sube a esquema 2, anclado a tiempos como las ediciones. Al recomponer sobrevive sólo si el intervalo sigue existiendo igual, y cuando se pierde se avisa. Ver P1-03. |
| Pistas editoriales por cue | ✅ | Baja confianza y texto sobre silencio, con **tres** estados por carril: medido y limpio, medido con hallazgos, y **no se pudo medir**. El tercero es el caso normal —cada motor da una de las dos señales y ninguno las dos— y no se enseña como limpio. Una pista no tiene severidad: no es un fallo, es una sospecha. Ver P1-03 y D-094. |
| Filtrar y navegar la revisión | ✅ | Cuatro filtros y salto circular a la siguiente coincidencia. El filtro **atenúa, no oculta**: esconder cues rompe la noción de qué va antes y después de qué. |
| Edición por palabra | ➖ | No requisito inicial. |
| Proyecto persistente/versiones | ✅ | `<medio>.sincro-proyecto.json` junto a los subtítulos desde el 26 de agosto de 2026, con las últimas veinte versiones y su configuración de entonces. Guarda las decisiones, no el resultado, y por eso recomponer ya no destruye lo editado a mano. Ver P1-04 y D-088. |
| Atajos configurables | ➖ | Sólo atajos fijos. |

### Traducción

| Elemento | Estado | Observación |
| --- | --- | --- |
| Hy-MT3 7B int4 | ✅ | Perfil calidad/auto desde D-106. Medido con 139 cues reales y por el proveedor real con el motor instalado. |
| Hy-MT3 1.8B | ✅ | Perfil rápido/fallback desde D-106. Misma evidencia. |
| Cue repetido al cruzar frases | 🧪 | Hy-MT3 completa la frase partida entre dos cues y el siguiente sale repetido: 1 de 139 con cada tamaño (D-106). Pendiente medir el pedido con «información de fondo» de su ficha. |
| Idiomas nuevos de Hy-MT3 | ⬜ | Admite 102; se le mandan los 33 de Hy-MT2. Los otros 64 siguen en M2M100 hasta probarlos. |
| M2M100 418M | 🧪 | Compatibilidad amplia por contrato, pero **sus pesos nunca se descargaron en el equipo de desarrollo**: sólo hay vocabulario y configuración. El perfil de compatibilidad no se ha ejecutado de verdad. Detectado por `model-core` el 2 de agosto de 2026. |
| Selección por VRAM | ✅ | Total/libre y fallback de 7B. |
| Contexto de cues | ✅ | Bloques de hasta 8 con adyacentes. |
| IDs y reintento estructural | ✅ | Evita pérdida/reordenamiento. |
| Checkpoints de traducción | ✅ | Modelo/estrategia compatibles. |
| Original preservado | ✅ | Nunca sustituido. |
| Recomposición del texto traducido | ✅ | Dentro del tiempo fuente. |
| Un destino por trabajo | 🧪 | Funciona, pero no múltiples destinos simultáneos. |
| Múltiples pistas traducidas en un contenedor | 🧪 | Original + una traducción; no lote multilingüe. |
| Evaluación humana de traducción | ⬜ | Sólo prueba funcional pequeña ES→EN. |
| Glosario y nombres propios | ⬜ | No existe UI/contrato. |
| Memoria de traducción | ➖ | Futuro. |
| Proveedor nube alternativo | ➖ | No solicitado como requisito; local es la decisión actual. |

### Cola y persistencia

| Elemento | Estado | Observación |
| --- | --- | --- |
| SQLite WAL | ✅ | Esquema v1. |
| Riesgo de `node:sqlite` | 🧪 | La condición «evaluar antes de empaquetar» ya no aplica: se empaquetó igual y el NSIS lleva la cola dentro. Node 24.18 ya no emite `ExperimentalWarning` al cargarlo, comprobado el 23 de agosto de 2026; queda por comprobar el Node de Electron y sigue sin haber alternativa decidida si la API cambia. |
| Restauración de running→pending | ✅ | Al abrir. |
| Un trabajo a la vez | ✅ | Política GPU. |
| Continúa tras un error | ✅ | Cola secuencial. |
| Editar configuración por archivo | ✅ | Motor, pista/canal, idioma, traducción, outputs y layout. |
| Pausar la cola | ✅ | Desde P1-01 conserva el estado; desde D-101 se pausa desde «Ahora mismo», y los pausados dicen cuántos bloques tienen guardados. |
| Reintentar fallo | 🧪 | Se puede devolver/editar a pendiente; falta UX dedicada de retry. |
| Migraciones futuras | ✅ | Versión de esquema, migraciones en orden y copia previa desde el 9 de agosto de 2026; el orden es bloqueo → copia → migración, y una copia que no llega a migrarse se descarta en vez de quedar huérfana. Ver P1-12 y D-031. |
| Historial/log por trabajo | ✅ | Desde el 10 de agosto de 2026 cada trabajo escribe líneas JSON con sus etapas, checkpoints, reintentos de la política de memoria y el fallo final, con visor y exportación en Configuración › General y techo propio (1 MiB por trabajo, anillo de 50). Ver P1-12. |
| Prioridades/agendamiento | ➖ | No requerido. |

### Exportación

| Elemento | Estado | Observación |
| --- | --- | --- |
| SRT | ✅ | Principal. |
| TXT | ✅ | Sin timestamps y puntuado. |
| SRT + TXT | ✅ | Casillas/presets. |
| WebVTT | 🧪 | Disponible al guardar desde el estudio, no como entregable inicial. |
| JSON temporizado | 🧪 | Disponible desde el estudio; normalizado siempre queda interno. |
| Junto al original | ✅ | Mismo nombre base y conflictos seguros. |
| Carpeta Sincro | ✅ | Destino predeterminado. |
| Subtítulos blandos en copia | ✅ | Sin recodificar A/V. |
| Original + traducción en copia | ✅ | Dos tracks cuando hay una traducción. |
| Exportar audio original | ✅ | P1-06 completo (D-083): casilla en Configuración › Exportación, copia sin recodificar, y cuando hay un canal elegido el aviso **cambia** para decir que ese archivo es nuevo y no conserva el códec. |
| Múltiples idiomas en un trabajo | ✅ | Hasta ocho por trabajo desde el 27 de agosto de 2026 (D-095), con una sola carga del modelo para los que compartan motor, un checkpoint por idioma y N sidecars y N pistas. Fallar un idioma no borra los demás. Lo encolado antes sigue corriendo: los campos en singular se conservan y una sola función normaliza las dos formas. Ver P1-05. |
| TTML/iTT y EBU-STL | 🧪 | Escritos, probados y **cableados a la exportación** (D-081, D-082): se piden con una casilla y salen del SRT entregado. Falta abrirlos en una herramienta profesional de verdad, que es lo que pide la aceptación de P1-16. |
| ASS/SSA | 🧪 | Escrito, probado y cableado, sin estilos avanzados (D-081, D-082). Falta abrirlo en un reproductor de referencia. |
| MKS/IMSC | ➖ | Evaluar según usuarios/NLE. |
| Subtítulos quemados | ➖ | Contradice “sin recodificar”; sólo como modo explícitamente separado, nunca por defecto. |
| Perfiles de QC con nombre y reporte exportable | ✅ | Tres perfiles de fábrica, perfiles propios editables y persistentes, severidad por perfil, y reporte en CSV, JSON y PDF. Ver P1-14 y D-034. |

### Interfaz, accesibilidad e i18n

| Elemento | Estado | Observación |
| --- | --- | --- |
| UI de escritorio completa | ✅ | Importar→configurar→cola→resultado→revisar. Desde el 29 de noviembre de 2026 el Inicio es la cola agrupada por estado y el asistente vive en «Nuevo proyecto» (D-101), y el estudio de revisión tiene los instrumentos a la izquierda —oscuros en los dos temas— y la hoja de subtítulos a la derecha, con el tema (D-102). |
| Temas claro/oscuro | ✅ | Persistidos. |
| 9 idiomas de interfaz | ✅ | Separados del idioma de audio. Y completos desde el 26 de agosto de 2026: hasta ese día 348 textos del estudio, el registro y el diagnóstico caían al inglés en silencio. `pnpm i18n:gaps` da cero y hay pruebas que lo mantienen. Ver D-089 y D-090. |
| Etiqueta nativa / Language | ✅ | Pedido específico implementado. |
| Ajustes avanzados plegados | ✅ | Reduce carga visual. |
| Presets y Personalizado | ✅ | Entregables. |
| Modelos técnicos visibles | ✅ | Texto secundario. |
| Versión visible | ✅ | Al pie de Configuración › General, junto a los dos botones de soporte, seleccionable. También en la cabecera del registro exportado y en el diagnóstico. Ver D-081. |
| Onboarding primer uso | ⬜ | Falta flujo guiado para modelos/HF/GPU. **Lo mínimo sí existe desde D-101**: con la cola vacía el Inicio enseña cómo empezar y, si faltan motor o modelos, un aviso que abre Configuración › Modelos. No es el onboarding: es que la pantalla no quede en blanco. Es lo único de P1-07 que no es una corrección sino una función nueva, y sus preguntas son de producto: espera decisión del usuario. |
| Accesibilidad completa | 🧪 | Auditada y corregida en la aplicación viva el 26 de agosto de 2026 (D-092): contraste AA en los dos temas, anillo de foco en toda la aplicación, los ocho diálogos atrapan el foco y lo devuelven, y ningún objetivo por debajo de 24×24. **Falta un repaso con lector de pantalla de verdad** —NVDA o Narrador—, que es otra cosa que tener puestos los roles. |
| Reduced motion | 🧪 | Universal desde el 26 de agosto de 2026; antes cubría una animación de trece. Falta encender la preferencia en el sistema y mirar: desde el navegador de pruebas no se puede forzar. |
| UI E2E automatizada | 🧪 | Desde el 28 de agosto de 2026 (D-097): los componentes de verdad se montan con `renderToStaticMarkup` —que ya está, porque `react-dom` es dependencia de producción— en los nueve idiomas y los dos temas. Cubre que las pantallas se pintan sin reventar y que ningún texto cae al inglés; **no** cubre arrastrar y soltar, clics reales ni la ventana de Electron. Ver P1-08. |
| Reglas de la casa comprobadas | ✅ | `pnpm lint` (`scripts/house-rules.ts`). No es un linter: comprueba las reglas escritas de este repositorio —mojibake, finales de línea, `test.only`, `outline: 0`, y que toda prueba esté registrada— sin instalar nada. Encontró seis cosas reales el primer día. |
| Integración continua | 🧪 | `.github/workflows/ci.yml`: Windows, Node 22, Python 3.12, con `check`, `lint`, `test`, `test:python` y `build`. **Las diez pruebas que corren contra el FFmpeg que se distribuye se saltan**, porque el binario no está versionado: CI no protege contra la clase de fallo de D-093. |
| Localización de errores backend | ✅ | Desde el 26 de agosto de 2026 el código viaja dentro del mensaje —es lo único que sobrevive al puente de Electron— y la interfaz lo traduce. Llevan código los 22 errores que una persona encuentra usando el programa; los 227 de validación del puente no, porque sólo salen cuando hay un defecto. Ver D-091. Hoy son 28 —los de cortes de plano llegaron después de D-091—, el último `model_not_downloaded` (D-099), y la guarda de arranque usa ya `engine_missing` y éste en vez de texto sin código. El panel de Resolve recibe el texto sin la etiqueta, que antes se veía. |

### NLE

| Elemento | Estado | Observación |
| --- | --- | --- |
| Bridge loopback autenticado | ✅ | Token por sesión. |
| Detección/recomendación de diálogo | ✅ | Compartida. |
| Restaurar pistas tras fallo | ✅ | `finally`. |
| Offset desde cabezal | ✅ | Incluye drop-frame en Resolve. |
| Resolve Workflow Integration | 🧪 | Desde el 29 de noviembre de 2026 el panel tiene tres momentos —antes, mientras corre, terminado—, traduce y se puede detener (contrato 5, D-103). Probado con el motor real por el puente —traducir y detener al 34 %— y el plugin real en Electron contra la aplicación real (D-104), y **visto dentro de Resolve Studio en sus tres estados**, transcribiendo un minuto de voz real (D-103). La traducción local con Hy-MT2-7B entregaba un SRT roto —542 cues para 139, los vecinos colados en el texto—; arreglado y medido con el modelo real en D-105. Instalable y validado. Desde el 20 de agosto de 2026 **viaja dentro del instalador** y se instala desde Configuración › General —no durante la instalación, porque el script exige el SDK de Resolve—; antes la integración entera era inalcanzable sin el repositorio (D-075). Necesita prueba editorial final repetible. |
| Colocar el SRT en la pista de subtítulos | 🧪 | Colocación medida sobre Resolve Studio 20.2.1 y probada contra un doble en las seis hipótesis de inserción; coloca sobre la pista 1 aunque tenga trabajo del usuario y retira sólo lo suyo por identidad (D-039, D-041). Las marcas In/Out no se escriben nunca (D-044). **Elegir el fotograma es imposible con esta API** y está cerrado midiendo (D-045): caen al final de la timeline, y por eso existe el clon: cuando caen ahí, el plugin **clona la timeline con los cues ya en su sitio** editando el DRT y verificando cue por cue antes de limpiar el original, que queda de respaldo (D-050/D-051). Falta la pasada editorial repetible. |
| Contrato de versión del puente NLE | ✅ | El plugin comprueba `contract` antes de renderizar; una app anterior se dice en una frase (D-042). |
| Ventana ligada a Resolve | ✅ | No queda sobre otras apps; se ajusta al contenido en las dos direcciones y sólo la lista de pistas se desliza. |
| Motor sin ventana para el plugin | 🧪 | `--nle-engine` levanta puente, cola e IPC sin `BrowserWindow`; icono en la bandeja, instancia única y apagado al cerrarse Resolve respetando el trabajo en curso (D-052 D2, D-053). Verificado arrancándolo: proceso sin ventana, contrato 4 respondiendo y `preflight` con la GPU real. Falta que el usuario vea el icono y cierre Resolve. |
| Opciones de subtítulos en el panel | ✅ | Caracteres por línea, líneas por cue y separación mínima por el contrato 4, al mismo compositor que usa la aplicación; fuera de rango no se recorta en silencio (D-052 E). |
| Precisión decidida desde el panel | ✅ | Desplegable más casilla de bajar la precisión, con la pregunta previa del `preflight` cuando de verdad hay algo que decidir (D-047, D-052 A). |
| Premiere UXP 25.6+ | 🧪 | Bundle/validación estática; falta cargarlo en Premiere real. |
| Insertar cues automáticamente | 🧪 | En Resolve sí: `AppendToTimeline` con el SRT crea un TimelineItem por cue (medido, 481 → 497). Lo que la API **no** permite es elegir dónde cae **un clip de subtítulo** —ignora `trackIndex` y `recordFrame`— ni mover un elemento ya colocado, así que caen al final. La posición exacta de los cues nativos se consigue **clonando la timeline** con ellos movidos dentro del DRT (D-050/D-051), no con otra llamada de la API. La prohibición no vale para un clip de **vídeo**: con un rótulo Text+ `recordFrame` sí manda desde este mismo puente, medido con desvío cero y sin ripple (D-072, D-073). Ver P1-23. En Premiere sigue siendo importar al bin. |
| Final Cut Pro/FCPXML | ➖ | Requiere macOS. |
| Avid | ➖ | Empezar por SRT/AAF si se prioriza. |

### Distribución, operación y seguridad

| Elemento | Estado | Observación |
| --- | --- | --- |
| Icono | ✅ | ICO y lanzador. |
| FFmpeg distribuible (LGPL) | ✅ | Los binarios existen: FFmpeg y ffprobe `n7.1.1` compilados desde fuente en `sidecars/ffmpeg/win32-x64/`, con `--disable-gpl --disable-version3 --disable-nonfree` y enlazado estático, comprobado el 23 de agosto de 2026 sobre el propio binario. `resolveMediaBinary` los prioriza y el paquete no lleva `ffmpeg-static`. Falta la variante `darwin-arm64`, que espera a MAC-1. Ver P0-09 y D-025. |
| Lanzador local | 🧪 | Depende del repo/build/dependencias. |
| Instalador autónomo | 🧪 | `pnpm package` produce `Sincro Studio Setup 0.0.1.exe`, 113 MB. Desde el 23 de agosto de 2026 una instalación **puede transcribir**, y antes no (D-079, D-080). Falta la firma y el recorrido pulsado a mano en un Windows limpio de verdad. Ver P0-02. |
| Firma de código | ⬜ | Bloqueador de confianza en Windows: hace falta un certificado. Hasta entonces SmartScreen avisa. |
| Python/FFmpeg incluidos | 🧪 | FFmpeg y ffprobe viajan dentro del instalador como sidecars. Python **no**: con torch serían casi 4 GB, así que se descarga desde Configuración › Modelos después de instalar. El usuario final ya no necesita entorno de desarrollo, pero sí una descarga inicial de unos 10 GB —3,8 de motor y ~6 de modelos obligatorios— y quedan sin medir la conexión cortada, el equipo sin tarjeta NVIDIA y el controlador viejo que obligue a bajar a `cu118`. |
| Modelos descargables postinstalación | ✅ | Es el producto actual, no el diseño del blueprint: Configuración › Modelos con estado por modelo, descarga reanudable con `sha256`, cancelación, reparar, eliminar y campo para el token de Hugging Face. Ver P0-03 y D-080. |
| Updater | ⬜ | Falta. No hay `autoUpdater` ni canal de publicación. |
| Desinstalador/limpieza seleccionable | 🧪 | El NSIS instala y desinstala por usuario, sin pedir administrador, y `deleteAppDataOnUninstall: false` conserva subtítulos, cola y modelos a propósito. Lo que no existe es la limpieza **seleccionable al desinstalar**: la selección vive dentro de la aplicación, en Configuración › Disco (P1-11), y quien desinstala no pasa por ahí. |
| Diagnóstico redactado | ✅ | Exportable JSON. |
| Logs estructurados/visor | ✅ | Registro JSONL por trabajo, redactado al escribir, con visor y exportación en Configuración › General desde el 10 de agosto de 2026. La cabecera de lo exportado lleva la versión (D-081). Ver P1-12. |
| Crash reporting opt-in | ➖ | No existe; decidir con política de privacidad. |
| Telemetría | ➖ | No existe; no añadir sin consentimiento/diseño. |
| Clean-machine E2E | 🧪 | Puerta de salida Fase 6, con la parte automatizable ya hecha: `pnpm verify:package` da 20/20 sobre el paquete construido. No es una instalación limpia completa —el propio informe enumera lo que no cubre— y sigue faltando la VM sin Node, Python ni FFmpeg. Ver P0-06 y D-075. |
| CSP/dependency audit/SBOM | ✅ | Auditoría cerrada el 2 de agosto de 2026: control de navegación en `window-security.ts`, CSP con `base-uri` y `form-action` declarados, `pnpm audit --prod` sin vulnerabilidades y `pnpm legal` generando `dist-legal/sbom.json` y `THIRD-PARTY-NOTICES.md` desde el árbol real de producción, que viaja dentro del instalador. Ver P0-07. |
| Política y UI de limpieza de caché | ✅ | Configuración › Disco con uso por categoría, plan previo con recuento y bytes, confirmación explícita y caducidad automática apagada de fábrica. Lo que está en uso por un trabajo vivo no se ofrece ni marcando la casilla. Ver P1-11 y D-032/D-033. |
| Windows x64 | 🧪 | Es la plataforma de desarrollo y ya tiene instalador; lo que falta es la firma y una instalación limpia pulsada a mano de punta a punta. |
| macOS Apple Silicon | 🧪 | **No hay versión de Mac todavía.** MAC-0 (portabilidad estructural) está completo y ningún contrato asume ya CUDA, pero nada se ha ejecutado en hardware Apple: MPS no está medido y no existe empaquetado arm64. Es un carril planificado, no una versión parcial: portabilidad estructural ahora, spike temprano y motor MPS después de estabilizar contratos. Ver `MACOS_APPLE_SILICON_PLAN.md`. |
| Intel Mac/Linux | ➖ | No son objetivos del primer port. |

## 3. Backlog priorizado

### P0 — Necesario antes de una beta distribuible

#### P0-00 — Base multiplataforma para Apple Silicon — ✅ completado el 1 de agosto de 2026

**Entregado:** `packages/platform-core` con el contrato `ComputeCapabilities` y selección pura `cuda/mps/cpu`; `workers/shared/devices.py` compartido por ambos workers; `nvidia-smi` eliminado de proveedores, CLI y desktop; resolución única de Python, yt-dlp y caché de Hugging Face; nombres de modelo genéricos (`transcriptionModel`/`alignmentModel`) con umbral de memoria y tamaño de fragmento como parámetros del motor; capacidades expuestas por IPC para que la interfaz no ofrezca un motor incompatible; diagnóstico con backend real. Suite: 99 tests TypeScript y 27 Python.  
**Pendiente asociado:** MAC-1 requiere hardware Apple Silicon; la ruta MPS no está medida.

**Motivo:** esperar hasta terminar Windows obligaría a descubrir demasiado tarde supuestos de CUDA, `nvidia-smi`, rutas y empaquetado.  
**Acciones:** completar MAC-0 del plan Apple Silicon: contrato de capacidades `cuda/mps/cpu`, resolución de runtimes por plataforma, métricas desacopladas de NVIDIA y tests de selección sin duplicar UI/pipeline. Aprovechar el mismo paso para dejar genérico el nombrado del modelo —`cohereModel`/`qwenModel` y las claves JSONL pasan a `transcriptionModel`/`alignmentModel`— y para que el umbral de VRAM y el tamaño de fragmento sean parámetros del motor y no constantes de Cohere. Es la mitad del trabajo de sustitución de modelo y aquí no cuesta extra (D-024).  
**Aceptación:** Windows no retrocede, ningún contrato nuevo presupone CUDA/PowerShell, ningún nombre de modelo concreto aparece fuera de `workers/local-asr/worker.py` y su catálogo, los checkpoints existentes siguen siendo válidos o se invalidan de forma explícita, y el spike MAC-1 puede empezar sin refactor estructural.  
**Documento:** `MACOS_APPLE_SILICON_PLAN.md`.

#### P0-01 — Crear una línea base Git recuperable — ✅ completado el 1 de agosto de 2026

**Hecho:** commit inicial con la suite en verde, etiquetado `baseline-0.0.1`. Para volver a ese punto: `git checkout baseline-0.0.1`. Ningún modelo, secreto ni artefacto pesado quedó versionado.

**Motivo:** hoy no hay historial ni commit al cual volver.  
**Acciones:** revisar secretos/artefactos, verificar `.gitignore`, ejecutar suite, añadir archivos intencionalmente y crear commit/tag inicial con autorización del usuario.  
**Aceptación:** `git status` limpio, ningún modelo/secreto/artefacto pesado versionado, tag de baseline y comandos de restauración documentados.  
**No hacer automáticamente:** commit/push sin petición expresa.

#### P0-02 — Instalador Windows autónomo — 🧪 instalador, arranque de Python y motor con CUDA hechos y medidos; falta la firma

**Hecho el 2 de agosto de 2026:** `RuntimeLayout` separa recursos de sólo lectura y datos del usuario, y estando instalada la caché de modelos va a `%APPDATA%` en vez de junto a la aplicación, que no es escribible. Se admiten un Python incluido y uno descargado después sin rediseñar nada. En desarrollo no cambia ninguna ruta. 7 tests cubren la selección, incluido que la caché nunca caiga en la carpeta de instalación.

**Hecho también el 2 de agosto de 2026:** electron-builder 26.15.3 con NSIS. `pnpm package` produce `Sincro Studio Setup 0.0.1.exe`, **113 MB**, 410 MB desempaquetado. La aplicación empaquetada arranca y abre su ventana. Verificado sobre el paquete: no se coló ningún binario GPL, los sidecars LGPL viajan con su `COPYING.LGPLv2.1`, los 11 archivos de los workers de Python están como archivos reales fuera del asar, y ni `.venv`, ni la caché de modelos, ni `artifacts`, ni `docs`, ni `tests` entraron.

Decisiones registradas en `electron-builder.yml`: `files` es lista de inclusión y no de exclusión, porque con exclusiones cualquier dependencia nueva se cuela sin que nadie lo note —y `ffmpeg-static` es GPL-3.0, así que habría deshecho P0-09 en silencio—; instalación por usuario, sin pedir administrador; y `deleteAppDataOnUninstall: false`, para que desinstalar no se lleve subtítulos, cola ni modelos.

**Arranque de Python hecho el 2 de agosto de 2026:** `packages/python-runtime` descarga CPython 3.12.13 autónomo (46 MB, `sha256` fijado tras verificarlo porque el proyecto no publica checksum), lo extrae y instala las dependencias del worker. Verificado de extremo a extremo contra la URL real: descarga, extracción, detección del intérprete, `pip` y una instalación de dependencias que cambia el estado de `incomplete` a menos componentes ausentes.

Dos fallos reales que sólo aparecieron al ejecutarlo:

1. **La disposición de un CPython autónomo no es la de un entorno virtual.** En Windows el autónomo pone `python.exe` en la raíz y el virtual en `Scripts\`. Se buscaba sólo en el segundo, así que la aplicación empaquetada nunca habría encontrado su propio Python.
2. **`tar` no es siempre el mismo `tar`.** Con Git Bash o MSYS antes en el `PATH`, `tar` resuelve a GNU tar, que interpreta la `C:` de una ruta absoluta como un host remoto y falla con «Cannot connect to C: resolve failed». Ahora se usa el bsdtar de System32 explícitamente en Windows.

**Hecho el 20 de agosto de 2026** (D-075): el **plugin de DaVinci Resolve viaja dentro del paquete** —no estaba, y con él toda la integración era inalcanzable sin el repositorio— y se instala desde Configuración › General, no durante la instalación, porque el script exige el SDK de Resolve. Corregida la trampa del `engine.json`, que apuntaba al ejecutable suponiendo que está junto a los archivos: instalado no lo está. Y dos fallos en la propia comprobación de equipo limpio: `--user-data-dir` se ignoraba —así que llevaba desde el 2 de agosto ejecutando el paquete contra los datos reales del usuario— y no se leía lo que la aplicación decía al morir. `clean-machine-check` da 20/20 con la aplicación del repositorio abierta.

**Hecho el 20 de agosto de 2026** (D-076): **el motor local ya se puede instalar desde la aplicación**, en Configuración › Modelos, que es donde el mensaje de error llevaba mandando desde agosto sin que hubiera nada allí. Antes las funciones existían y no las llamaba nadie. Ahora: progreso real por línea de pip, elección de la variante de CUDA según el controlador —con reintento a la siguiente si falla—, cancelación, y fallo explícito si ninguna variante de GPU entra en vez de dejar la de CPU en silencio.

**Hecho el 21 de agosto de 2026** (D-078): **la instalación completa se ejecutó con la red de verdad**, en una carpeta temporal y con `pnpm verify:engine`. 3 min 33 s, 3,80 GB en disco, controlador 610.74 → `cu130` a la primera, y `torch: 2.10.0+cu130 13.0 True`. Cazó dos cosas que ningún doble puede ver: la ruta del intérprete se pedía con `resolvePythonExecutable(directorio)` —la disposición de un entorno virtual— cuando el CPython autónomo lo deja en la raíz, así que el botón habría muerto en la primera llamada a pip con un mensaje sin causa visible; y hay un tramo de **2 min 6 s en el que pip no imprime nada** descomprimiendo PyTorch, que ahora se avisa por adelantado en vez de parecer congelado.

**Hecho el 20 de agosto de 2026** (D-077): instalar el motor **sólo puede reemplazar lo que instaló el motor**. Deja un `sincro-runtime.json` y se niega a borrar una carpeta que no lo tenga, comprobado antes de descargar. Nació de un incidente que no llegó a pasar: en desarrollo el destino del botón era el `.venv` del repositorio, y la función borra su destino.

**Hecho el 23 de agosto de 2026** (D-079 y D-080), auditando qué le pasaría a alguien que sólo tiene el instalador. **Instalada, la aplicación no podía transcribir en absoluto**, por tres bloqueos que ninguna prueba podía ver porque todas corren desde el repositorio:

1. **El intérprete de Python se deducía del directorio de trabajo** (`resolvePythonExecutable(repositoryRoot())`), que instalada no apunta al proyecto. Ahora se busca en el disco con `findPythonExecutable()`.
2. **`worker.py` se resolvía relativo al `cwd`.** Ahora sale de `workerScriptPath()`, que cuelga de los recursos del paquete.
3. **El modelo de transcripción es un repositorio restringido de Hugging Face** y la descarga era siempre anónima, sin ningún sitio donde poner una credencial. Ahora hay un campo de token en Configuración › Modelos, guardado en Credential Manager, que nunca vuelve al renderer.

Con ellos salieron dos más: `accelerate` faltaba en los módulos obligatorios —los modelos se cargan con `device_map`—, y «motor listo» se decidía con `find_spec`, sin cargar una sola DLL; ahora se importa PyTorch de verdad al terminar de instalar, lo que además caza el redistribuible de Visual C++ ausente.

**Y hay una comprobación nueva que responde la pregunta que faltaba:** `pnpm verify:installed` transcribe de verdad con la disposición de una instalación —motor descargado, `worker.py` del paquete—. Primera ejecución: 30 s de audio → 9 cues en 61 s. **Corregido el 26 de noviembre de 2026 (D-099):** la comprobación tomaba prestada la caché de desarrollo con el token del desarrollador dentro, y sin él una instalación no podía cargar Cohere. Arreglado por D-099 y la comprobación ya no presta el token; **hay que reconstruir el instalador** para que el arreglo llegue a alguien.

**Versión `0.2.0`, el 29 de noviembre de 2026**, con el rediseño (D-100 a D-104) y el arreglo de la traducción (D-105): `Sincro Studio Setup 0.2.0.exe`, adjunto a la release privada `v0.2.0`. El plugin de Resolve que trae exige la aplicación 0.2.0 (contrato 5). **`pnpm verify:installed` pasó sobre su paquete** el 29 de noviembre: motor recién instalado (3,83 GB, cu130), 30 s de audio → 9 cues en 25 s. Las notas de la release en GitHub aún dicen que no se ejecutó. Trae Hy-MT2: el cambio a Hy-MT3 (D-106) llega con el instalador siguiente.

**Versión `0.1.0`, el 29 de noviembre de 2026.** Primera vez que el número se mueve desde la línea base (ver `RELEASING.md`), forzado por D-099: el instalador había que reconstruirlo, y sin subir el número el nuevo habría salido con el mismo nombre que el roto. `Sincro Studio Setup 0.1.0.exe`, 108,8 MiB, SHA-256 `77dec2f46a70926ffd66767e688931324bc2d4d25049e51e36960edbf203d876`, adjunto a la release privada `v0.1.0` junto con la guía de instalación de `entrega/`, puesta al día. `pnpm verify:package` 20/20, y comprobado dentro del paquete que viajan `workers/shared/hub.py` y el entorno sin red de los workers. **No se ejecutó `pnpm verify:installed`**: necesita un motor instalado como lo haría la aplicación, y no había ninguno en el equipo; instalarlo son 3,8 GB.

**Falta:** la firma de código, que necesita certificado. Y cuatro casos que siguen sin medirse: conexión lenta o cortada a la mitad, equipo **sin** tarjeta NVIDIA —debe terminar en modo CPU diciéndolo—, controlador viejo que obligue a bajar a `cu118`, y el recorrido completo pulsado a mano en un Windows limpio de verdad.

**Nota de entorno:** empaquetar exige `pnpm` en el `PATH`. electron-builder lo detecta por el lockfile y lo invoca para leer el árbol de dependencias; si no está, falla con `No JSON content found in output`, que no da ninguna pista del motivo real.


**Motivo:** el `.exe` actual no funciona fuera del repositorio.  
**Acciones:** elegir electron-builder/Forge u otra estrategia; incluir Electron, app compilada, FFmpeg/ffprobe y runtime/worker Python; resolver yt-dlp; separar modelos como descarga postinstalación; icono, accesos, desinstalador y rutas estables.  
**Aceptación:** una VM Windows limpia instala, abre, procesa una fixture local sin Node/Python/FFmpeg preinstalados y desinstala sin borrar resultados del usuario.  
**Dependencia:** decisión de redistribución/licencias de runtimes y modelos.

#### P0-03 — Gestor de modelos y preflight de recursos — ✅ completado el 2 de agosto de 2026

**Entregado:** `packages/model-core` con catálogo (tamaños medidos, propósito en lenguaje llano, licencia y memoria mínima), estado por modelo apoyado en los pesos y no en el recuento de archivos, descarga reanudable por rangos HTTP con verificación `sha256` y origen configurable, reparación que conserva lo sano, eliminación con plan y confirmación, y preflight de espacio. Interfaz en Configuración → Modelos en los nueve idiomas, y bloqueo en main de cualquier trabajo local sin los modelos obligatorios o sin espacio. `pnpm models` ofrece lo mismo desde la CLI. 35 tests nuevos.

**Pendiente asociado:** decidir el origen de descarga —Hugging Face, espejo público o alojamiento propio—; el motor lo acepta como configuración y no requiere cambios de código.


**Motivo:** el setup manual de Hugging Face no sirve para usuarios finales.  
**Acciones:** onboarding de licencia/acceso Cohere, descarga reanudable, checksum/versión, estado por modelo, VRAM/CUDA, espacio requerido, ubicación de caché, reparar y limpiar.  
**Aceptación:** instalación sin modelos explica qué falta, descarga con progreso recuperable, detecta caché incompleta y nunca empieza un trabajo largo sin espacio/memoria mínima.

#### P0-04 — Validación real larga y corpus humano

**Avance parcial (5 de agosto de 2026):** primera medición real en inglés — dos cortes (90 s y
300 s) de una charla en `en-US` con audio de estudio. 8,35× tiempo real con modelos cargados,
pico 4.972 MiB, 0 palabras fuera de VAD, ~1 % de error de palabra en revisión manual parcial con
la puntuación como defecto dominante. Sin referencia humana: no hay WER. Detalle y límites en
`TESTING_AND_VALIDATION.md`. La puerta sigue abierta — faltan referencia humana, audio difícil
(acentos, varios hablantes, ruido) y las duraciones 60/90.

**Motivo:** las puertas de Fase 0/3 siguen abiertas.  
**Acciones:** muestras autorizadas 2/10/60/90 min; transcripción humana; VAD conservative/balanced/strict; tres repeticiones de 10 min; local 60/90; Azure 10/60/90 sólo con autorización; medir WER/CER, puntuación, tiempos p50/p95, silencio, CPS, VRAM, tiempo/coste.  
**Aceptación:** reporte versionado, cero OOM en equipo objetivo, pico <7,5 GiB, reanudación demostrada y afirmaciones de marketing limitadas a datos medidos.

#### P0-05 — Recuperación y fallos de producción — 🧪 escenarios de datos cubiertos, faltan los de hardware

**Hecho el 2 de agosto de 2026:** `tests/recovery.test.ts` y las pruebas de checkpoints del worker cubren los escenarios que se pueden provocar de verdad: matar el proceso a mitad conservando los bloques confirmados y descartando el que no llegó, checkpoint truncado, temporal huérfano de una escritura interrumpida, checkpoint de otro idioma, proveedor o rango temporal, cancelación conservando lo escrito, worker que muere sin resultado, y destino sin permiso de escritura. En Python: JSON truncado, archivo ausente, JSON que no es lista, hueco en medio del prefijo, entradas de más y entrada sin texto.

**Hueco real corregido:** `assertLocalEngineReady` comprobaba modelos y disco pero no el intérprete. Con los modelos descargados y Python ausente, el trabajo moría dentro del proveedor con un `spawn ENOENT` que no le dice nada a nadie. Ahora se comprueba primero y el mensaje indica qué hacer.

**Principio que comparten todas:** un checkpoint aceptado a medias es peor que ninguno, porque produce un subtítulo silenciosamente incompleto en vez de un error. Un hueco en el prefijo detiene la recuperación en lugar de saltárselo.

**Falta:** los escenarios que dependen de hardware o de servicios reales —OOM de CUDA verdadero, disco lleno de verdad, SAS caducada contra Azure real, red caída a mitad de un trabajo largo— y matar Electron durante una transcripción real de una hora.


**Motivo:** existen checkpoints, pero faltan pruebas destructivas completas.  
**Escenarios:** matar Electron, matar Python, cancelar, apagar red, SAS caducada, disco lleno, sin permisos, archivo movido, modelo corrupto, CUDA OOM, FFmpeg fallido y cierre durante exportación.  
**Aceptación:** no se pierde un bloque confirmado, no se sobrescribe la fuente, no quedan estados `running` eternos, el error explica solución y el retry continúa cuando es seguro.

#### P0-06 — Prueba end-to-end de instalación limpia — 🧪 automatizada la parte comprobable sin VM

**Hecho el 2 de agosto de 2026:** `pnpm verify:package` ejecuta 20 comprobaciones sobre el paquete construido, no sobre la configuración. Verifica que no viaja nada del entorno de desarrollo (ni `ffmpeg-static`, ni `.venv`, ni caché de modelos, ni documentación, ni tests), que los binarios incluidos son distribuibles y llevan el texto de la LGPL, que los workers de Python van como archivos reales fuera del asar, que en un equipo limpio la caché va a datos del usuario y no al directorio de instalación, que se detecta correctamente la ausencia de motor y modelos con una explicación de para qué sirve cada uno, y que la aplicación arranca con las variables del repositorio borradas.

El propio informe termina enumerando lo que **no** cubre, para que nadie lo lea como una instalación limpia completa.

**Corregido el 20 de agosto de 2026** (D-075), y es la clase de fallo que esta comprobación existe para no tener: la propia comprobación tenía dos. `--user-data-dir` se ignoraba, así que desde el 2 de agosto llevaba ejecutando el paquete **contra los datos reales del usuario** en vez de contra un perfil vacío; y no se leía lo que la aplicación decía al morir. Con los dos arreglados da 20/20.


**Motivo:** valida la distribución, no sólo el repo.  
**Recorrido:** instalar → onboarding/modelos → importar → pista/canal → transcribir → traducir opcional → revisar → exportar → abrir SRT/copia en herramienta externa → reiniciar y reabrir cola.  
**Aceptación:** automatización o protocolo repetible en VM limpia con evidencia de versiones y artefactos.

#### P0-07 — Seguridad y cumplimiento de release — 🧪 auditoría cerrada, falta la firma

**Hecho el 2 de agosto de 2026:** auditoría completa en `docs/SECURITY_AND_RELEASE.md`, que separa lo verificado por una prueba de lo sólo revisado, porque una regla que nadie ejecuta se rompe sin que la suite se entere.

**El hallazgo que importaba:** no había ningún control de navegación en la ventana. El preload se vuelve a ejecutar en **cada** navegación del mismo `webContents`, así que navegar a un sitio ajeno no habría mostrado sólo contenido ajeno: le habría entregado el puente IPC completo —cola, estado de Azure, rutas aprobadas y, a través de ellas, el sistema de archivos—. Ahora `will-navigate`, `will-frame-navigate`, `setWindowOpenHandler` y `will-attach-webview` están cubiertos, y sólo se admite el `index.html` concreto de la aplicación: aceptar cualquier `file:` habría dejado navegar a cualquier HTML del disco. La política vive en `window-security.ts`, fuera de `main.ts`, para que la suite pueda ejecutarla.

**Además:** `base-uri` y `form-action` faltaban en la CSP y no heredan de `default-src` —un `<base>` inyectado podía redirigir cada URL relativa—; `media-src` ya no admite `file:`; la salida de error de FFmpeg se recorta antes de llegar a la interfaz y al registro; y `pnpm legal` genera SBOM y `THIRD-PARTY-NOTICES.md` desde el árbol real de producción, que viaja dentro del instalador.

**Medido:** `pnpm audit --prod` sin vulnerabilidades; 48 componentes distribuidos, ninguno copyleft fuerte, ninguno sin licencia declarada. 16 pruebas nuevas.

**Riesgos residuales declarados, no disimulados:** yt-dlp resuelve y sigue redirecciones que no pasan por el filtro de redes privadas; y no se resuelve `realpath` antes de comparar contra las rutas aprobadas.

**Falta:** el certificado de firma de código. La retención automática de checkpoints y artefactos, que aquí quedó anotada como pendiente, se cerró con P1-11 el 10 de agosto de 2026.

#### P0-08 — Licencia comercial de los modelos — ✅ completado el 1 de agosto de 2026

**Resultado:** los cinco modelos permiten uso comercial y redistribución (Apache 2.0 × 3, MIT × 2). No hace falta sustituir ninguno por motivos de licencia. El *gate* de Cohere resulta ser sólo de canal, no legal, y como Apache 2.0 permite redistribuir, los pesos pueden alojarse o incluirse y eliminar ese paso de onboarding. **El bloqueador real resultó ser otro:** el FFmpeg incluido es una compilación GPL-3.0. Ver `MODEL_AND_BINARY_LICENSES.md` y P0-09.


**Motivo:** el plan de producto contempla vender el programa. Cohere Transcribe es un modelo *gated* en Hugging Face y el permiso de descarga no equivale a permiso de uso comercial ni de redistribución. Sin esto no hay precio ni empaquetado posibles.  
**Acciones:** leer los términos de Cohere Transcribe, Qwen3 Forced Aligner, Silero VAD, Hy-MT3 y M2M100 en su versión vigente; determinar para cada uno si permiten uso comercial del usuario final, uso comercial del producto que los orquesta y redistribución dentro de un instalador; decidir en consecuencia si el modelo se empaqueta o lo descarga el usuario con su propia cuenta y aceptación; documentar el inventario de licencias.  
**Aceptación:** inventario escrito por modelo con las tres respuestas y la fecha de consulta; decisión de empaquetado justificada; si algún modelo no permite el uso previsto, existe una alternativa evaluada o el titular comercial se ajusta.  
**Bloquea:** precio, landing y cualquier afirmación de “todo local” basada en estos modelos.  
**Documento:** `PRODUCT_STRATEGY.md` §2.5.

**Ampliación por D-024.** La misma tarea produce además una lista corta de modelos candidatos, porque licencia y sustitución son la misma decisión: un modelo que no permita uso comercial obliga a cambiar de todos modos. Criterios de la lista, en este orden:

1. licencia que permita uso comercial y, si se quiere empaquetar, redistribución;
2. viabilidad en Apple Silicon, dado que el posicionamiento depende de ello (D-021);
3. marcas por palabra propias o compatibilidad con un alineador forzado;
4. cobertura de los nueve idiomas ya expuestos;
5. huella que quepa con margen en 8 GB de VRAM.

La lista corta no decide nada por sí sola: la elección final se toma con las mediciones de P0-04 y **antes** de gastar en el corpus humano. Sólo hay que evitar llegar a esa fase sin candidatos preparados.

#### P0-09 — Sustituir FFmpeg por una compilación LGPL — ✅ completado el 2 de agosto de 2026

**Hecho el 1 de agosto de 2026:** `resolveMediaBinary` ya prioriza `sidecars/ffmpeg/<plataforma>-<arquitectura>/` sobre los paquetes de desarrollo; `parseFfmpegBuild` e `inspectMediaBinaryBuild` leen la línea `configuration:` del propio binario y marcan como no distribuible cualquier compilación con `--enable-gpl`, `--enable-version3` o `--enable-nonfree` —y también una configuración ilegible, porque el silencio no es aprobación—; `pnpm preflight` lo informa por binario; 6 tests cubren la lógica, incluida la salida real de la compilación GPL actual como caso negativo. **Medido de paso:** `ffprobe-static` declara MIT en npm pero su binario (ffprobe 4.0.2) también viene con `--enable-gpl --enable-version3`.

**Resultado:** FFmpeg y ffprobe `n7.1.1` compilados desde fuente y colocados en `sidecars/ffmpeg/win32-x64/` (14,5 MB cada uno). `resolveMediaBinary` ya los prioriza y `pnpm preflight` los reporta como `redistributable: true`. La suite completa —incluidos los E2E de extracción, mux y forma de onda— pasa contra ellos.

Tres problemas encontrados y resueltos durante el build, todos de los que explotan tarde:

1. **Enlazado dinámico.** El binario necesitaba ocho DLLs de `/mingw64/bin` y moría en silencio fuera de MSYS2, es decir, en la máquina de cualquier usuario. Resuelto con `--extra-ldflags=-static`; el build ahora comprueba con `ldd` que no queden dependencias de MSYS2 y aborta si las hay.
2. **Build no reproducible.** `configure` enlazó SDL2 y libva sólo porque estaban instaladas en la máquina, así que el mismo script habría producido binarios distintos en máquinas distintas. Resuelto con `--disable-autodetect` y declarando explícitamente lo necesario.
3. **Nomenclatura de FFmpeg.** El componente de configure se llama `movtext` y el códec en ejecución `mov_text`. La verificación comprueba el segundo, que es el que usa el producto.

**Pendiente:** la variante `darwin-arm64` espera a MAC-1.


**Motivo:** el binario actual proviene de `ffmpeg-static`, que se declara `GPL-3.0-or-later` y se compiló con `--enable-gpl --enable-version3`. Distribuirlo dentro de una aplicación propietaria de pago abre la discusión de si la obra combinada queda sujeta a GPL. No es terreno donde deba apoyarse un producto que se vende.  
**Por qué es barato:** D-002 garantiza que el video nunca se recodifica, así que el producto no invoca ningún codificador GPL. x264, x265 y Xvid están en la compilación pero nunca se usan. Demuxear, decodificar audio, escribir PCM y copiar streams no requiere GPL.  
**Acciones:** compilar FFmpeg y ffprobe sin `--enable-gpl` ni `--enable-version3` y sin codificadores GPL; fijarlos como sidecars por plataforma en `sidecars/ffmpeg`; retirar `ffmpeg-static` y `ffprobe-static` de las dependencias del paquete distribuido; añadir el apartado de licencias de terceros al instalador.  
**Aceptación:** `ffmpeg -version` del binario distribuido no muestra `--enable-gpl`; la suite multimedia y de mux sigue pasando; el instalador incluye los avisos LGPL y de atribución.  
**Bloquea:** distribución comercial.  
**Documento:** `MODEL_AND_BINARY_LICENSES.md` §4.

### P1 — Completar el producto después de estabilizar distribución

#### P1-01 — Pausa real — ✅ completado el 26 de agosto de 2026

Estado `paused` en la cola y en SQLite (migración 2, D-085). Pausar no marca fallo ni descarta: el elemento queda pausado, dice que tiene trabajo hecho detrás y **sobrevive a cerrar la aplicación**; iniciar la cola lo reanuda desde sus checkpoints. El botón «Detener cola» pasó a llamarse «Pausar», que es lo que hace.

#### P1-02 — Política automática de OOM para ASR — ✅ completado el 9 de agosto de 2026

**Lo que había:** ante un OOM el ASR moría sin intentar nada, mientras la traducción sí bajaba de modelo. Y había evidencia real de que no todos los OOM son el mismo fallo: sobre 189 minutos el pico medido fue de 5.854 MiB, pero una ejecución murió por memoria **del equipo** con la VRAM a un cuarto de su capacidad.

**Lo que hay:** el worker clasifica el agotamiento antes de reaccionar, porque la respuesta correcta no es la misma:

| Código | Qué pasó | Qué se hace | Qué se conserva |
| --- | --- | --- | --- |
| `gpu_memory_exhausted` | Faltó VRAM al transcribir | Se reduce el fragmento y se reintenta, con límite duro | Los checkpoints de cada tamaño probado |
| `alignment_memory_exhausted` | Faltó VRAM al alinear | **No se reduce**: la transcripción de ese tamaño ya está completa | La transcripción entera del bloque |
| `host_memory_exhausted` | Faltó RAM del equipo | No se reintenta: reducir el fragmento no lo arregla, porque el fragmento se procesa en el acelerador | Igual que el anterior |

**El hallazgo de la verificación adversarial**, y la razón de que la segunda fila exista: en la primera versión un OOM al alinear disparaba la reducción, y reducir cambia la geometría de los fragmentos, lo que invalidaba el checkpoint y **descartaba el 100 % de la transcripción de ese intento**. Eso contradice la invariante 10, que es justo lo que hace que un fallo cueste minutos y no horas. Una política de OOM que tira el trabajo hecho no es una mejora: cambia un fallo ruidoso por uno caro.

Cubierto por `workers/local-asr/tests/test_worker_oom.py` y `tests/local-provider.test.ts`, con un motor falso: no hacen falta ni modelos ni GPU. Ver D-027.

#### P1-03 — QA editorial completo — 🧪 hecho salvo los avisos de traducción, que dependen de P1-05

Integrar baja confianza, texto sobre silencio, final del medio y avisos de traducción por cue; permitir marcar “revisado”, filtrar y navegar. Aceptación: cero falsos “errores” presentados como definitivos; distinguir consejo de fallo.

**Hecho el 26 de agosto de 2026** (D-094). Lo que decidió el diseño se midió antes de escribirlo: **cada motor da una de las dos señales y ninguno da las dos**. El local trae intervalos de habla y ni una medida de confianza; Azure trae confianza en todas las palabras y ningún intervalo. O sea que «no se pudo medir» no es el caso raro, es el normal, y de ahí salen los **tres estados** por carril.

**La separación entre hecho y sospecha es estructural, no cosmética:** una pista **no tiene campo de severidad** —lo que no existe no se puede pintar con el vocabulario del fallo— y no entra en `QC_WARNING_CODES`, ni en `DELIVERY_BLOCKING_WARNING_CODES`, ni en el reporte, ni en el `.qa.json`.

**Y aun así el parte de buena salud falso se coló dos veces por debajo del estado**, y lo cazaron los tres auditores a la vez: `clean` prometía «se midió en todo el archivo» aunque los cues escritos a mano quedaran fuera del reparto, y una palabra señalada que cae en el hueco entre dos cues se descartaba en silencio. El carril lleva ahora `skipped` y `unplaced`, que dicen **sobre cuánto** se midió sin ser una severidad. Otros dos defectos de la misma familia: un intervalo de habla ilegible hacía medir con un mapa agujereado —inventando sospechas donde no pasa nada—, y una pista sobrevivía a que el usuario reescribiera el cue, citando entre comillas las palabras que acababa de borrar.

Lo revisado vive en el proyecto, **esquema 2**, anclado a tiempos. Cuatro filtros y salto circular, con el filtro atenuando y no ocultando. Núcleo en `packages/subtitle-core/src/editorial.ts`, `apps/ui/src/studio-filter.ts` y `apps/desktop/src/project-store.ts`. Setenta y ocho pruebas nuevas.

**Lo que queda, y por qué:**

- **Los avisos de traducción por cue.** El estudio no tiene pista de traducción: no se puede revisar lo que no se abre. Los avisos ya se escriben en `<base>.translation.json`, y enseñarlos exige construir la revisión de traducciones, que es **P1-05**.
- **La confianza del motor local.** El worker no la produce. El alineador sí calcula logits y derivar un número saldría casi gratis, pero mediría **certeza de colocación en el tiempo**, no certeza del texto: venderlo como «confianza» sería la afirmación falsa que esta tanda existe para no hacer. Item propio.
- **El filtro «con incidencias» funde bloqueante y consejo.** Los dos son hechos, así que no miente, pero el único sitio donde se navega el documento no los separa.

#### P1-04 — Proyecto, diccionario y glosario — ✅ completado el 26 de agosto de 2026

**Hecho:** el glosario. Se escribe en Configuración → General, una línea por término con `→`, `->` o `=>`, se guarda entre sesiones y viaja con la petición del trabajo. Se aplica **sobre las palabras con sus tiempos, antes de componer**, así que un término de varias palabras funde su tramo y no descuadra el resto de la línea. Gana el término más largo cuando dos coinciden, un reemplazo vacío borra, y cada sustitución deja en el registro del trabajo qué cambió y cuántas veces. Una vista previa en vivo enseña el resultado antes de gastar un trabajo. Las líneas que no se entienden se listan por número en vez de descartarse en silencio.

Esto **no** viola la invariante 6 —nada de LLM reescribiendo la transcripción— y D-086 escribe las cuatro condiciones que lo separan: determinista, escrito por el usuario, nada implícito y nada silencioso.

Núcleo en `packages/subtitle-core/src/glossary.ts`, `packages/subtitle-core/src/recompose.ts`, `workers/translator/terminology.py` y `apps/desktop/src/project-store.ts`. Sesenta y cuatro pruebas entre `tests/glossary.test.ts`, `tests/recompose-around-edits.test.ts`, `tests/project-store.test.ts`, `tests/studio-project.test.ts` y `workers/translator/tests/test_terminology.py`, con textos en los nueve idiomas.

**Y en la traducción, hecho el mismo día.** Allí un término significa «no traduzcas esto», así que el worker lo esconde tras una marca antes de traducir y lo devuelve después: ningún traductor distingue un nombre propio de una palabra común. Medido con los modelos reales —sin proteger, «Casa Grande» sobrevive el 7 % hacia inglés, el 0 % hacia francés y el 0 % hacia japonés; con glosario, el 100 %—. Si una marca no vuelve, ese cue se traduce otra vez sin marcas: el peor caso es el resultado que habría salido sin la función, nunca una marca en pantalla. Se comprueba con `pnpm verify:glossary`, fuera de la suite porque carga modelos. Ver D-087.

**Y el proyecto persistente**, que es la otra mitad. El estudio guarda `<medio>.sincro-proyecto.json` **junto a los subtítulos**, no en `%APPDATA%`: esa carpeta es la que la gente mueve, respalda y le manda a un cliente, y el trabajo manual de una persona no puede depender de una política de limpieza de cachés. Se guarda solo dos segundos después de la última edición, y si no puede escribirse lo dice en vez de callarlo.

Lo que se guarda son **las decisiones, no el resultado**: qué cues fijó el usuario a mano. Esa diferencia es lo que permite recomponer sin elegir entre los parámetros nuevos y el trabajo ya hecho. **Lo editado a mano se queda; lo que no, se recompone**, y el diálogo de «vas a perder tus ediciones, ¿seguro?» desapareció junto con su texto en los nueve idiomas.

Cada guardado deja una versión con su fecha y **la configuración que tenía entonces** —volver a una de hace dos semanas con el ancho de línea de hoy daría un resultado que nunca existió—, y se conservan las últimas veinte.

El proyecto anota la huella de la transcripción. Si el material se vuelve a transcribir, las ediciones siguen valiendo porque van ancladas a tiempos, pero el estudio lo avisa en vez de aplicarlas en silencio. Ver D-088.

**Aceptación cumplida:** reabrir conserva las ediciones y las recomposiciones no destruyen trabajo manual, probado de punta a punta en `tests/studio-project.test.ts` contra los módulos de verdad.

**Fuera a propósito:** marcar un cue como «revisado» es de P1-03; el formato no lleva un hueco para eso.

#### P1-05 — Múltiples traducciones y tracks — ✅ completado el 27 de agosto de 2026

Cambiar `translationTarget` único a colección, ejecutar modelos eficientemente, checkpoints por idioma y exportar sidecars/tracks múltiples. Aceptación: original + N idiomas, nombres/language tags correctos, fallar un idioma no borra los demás.

**Hecho** (D-095). Hasta ocho idiomas por trabajo, en el orden que los elige el usuario. **Una sola carga del modelo** para los que comparten motor —el modelo no depende del idioma de destino, así que N procesos y N cargas de un 7B eran gratis de ahorrar—, un checkpoint por idioma con respaldo al nombre antiguo para no tirar el progreso de nadie, y N sidecars y N pistas con su `language` correcto.

**No hizo falta migración de SQLite**, y ésa fue la primera medición: la cola guarda el trabajo y el resultado como JSON, así que la compatibilidad vive en la validación. Los campos en singular se conservan y se rellenan con la primera traducción que salió bien.

**La tanda se entregó con el tubo roto y 1.022 pruebas en verde**, y conviene que quede escrito: el worker anida la lista por idioma dentro de `result` y el proveedor la leía en la raíz del sobre, así que con dos o más idiomas volvía sólo el primero —y podía volver con el texto de otro, escrito en un archivo etiquetado con el que falló—. La suite no lo vio porque los tres dobles se cambiaron para hablar el protocolo del código nuevo en vez de el del worker. Lo sujeta ahora `tests/translation-protocol-e2e.test.ts`, que corre el worker de verdad en 116 ms y se comprobó que se pone rojo si el arreglo se revierte.

De la misma auditoría salieron otros cinco: la fracción se dividía dos veces, el idioma iba dos veces en el texto, la lista de avance suponía un orden de ejecución que los grupos no respetan, `orderMatters` prometía dos cosas falsas en los nueve idiomas, y un worker que moría después de emitir pasaba por éxito.

**La fila de la cola, decidido el 27 de agosto de 2026** (D-096): un trabajo terminado al que le faltan traducciones se enseña con insignia ámbar y «Hecho, sin algunas traducciones», **no se lo lleva «Quitar completados»**, y hay una acción que vuelve a encolar de golpe todas las filas afectadas. No es un estado nuevo de la cola sino uno derivado del resultado: un sexto valor en `DesktopQueueStatus` costaría nueve archivos, dos invariantes del almacén y una puerta de ida —una fila con ese valor desaparecería en silencio al leerla una versión anterior—. Lo que de verdad le servía al usuario no era el icono sino no tener que tocar veinte filas a mano cuando el problema era uno solo.

**Falta:** material real largo. Lo medido son dos frases con M2M100 y checkpoints sembrados, no ocho idiomas sobre noventa minutos.

#### P1-06 — Exportar audio original — ✅ completado el 24 de agosto de 2026

Reutilizar media-core para copiar la pista elegida sin recodificar y, cuando se elige canal individual, explicar que ese canal sí requiere un nuevo archivo PCM/codec. Aceptación: códec original conservado en copia de pista completa y verificación ffprobe.

#### P1-07 — Accesibilidad, onboarding e i18n backend

**Los textos, cerrados el 26 de agosto de 2026.** Ese día se midió que treinta y siete de las setenta y tres claves del estudio, trece de las quince del registro y cuatro de las siete del diagnóstico se veían **en inglés** en siete idiomas, sin ninguna señal: los bloques hacen `...en` y heredar es silencioso. Se escribieron los 348 textos que faltaban (D-090) y la concordancia de número quedó cerrada antes (D-089).

Ahora `pnpm i18n:gaps` da cero y hay pruebas que lo mantienen así.

**Y los errores de `main` y de los workers también, desde el mismo día.** Sólo el `message` sobrevive al puente de Electron, así que el código viaja dentro del texto y la interfaz lo traduce (D-091). Llevan código los **22 errores que una persona encuentra usando el programa**; los 227 restantes —validación del puente, casi todos— no, porque sólo salen cuando hay un defecto y ahí lo que hace falta es el registro. Un error sin código se enseña con su propio texto: el peor caso es lo que había antes.

**Y la accesibilidad, el 26 de agosto de 2026** (D-092): veinte colores corregidos al mínimo que cumple AA en los dos temas, medidos en la aplicación viva; anillo de foco en toda la aplicación —había nueve reglas que lo apagaban y sólo el estudio lo devolvía—; los ocho diálogos atrapan el foco, cierran con Escape y lo devuelven al botón que los abrió; movimiento reducido universal, que antes cubría una animación de trece; y el único objetivo de puntero por debajo de 24×24 agrandado. Siete pruebas lo sostienen.

**Lo que sigue pendiente de P1-07:**

- **El primer uso**, que es la única pieza que no es una corrección sino una función nueva. Sus preguntas son de producto: si aparece siempre o sólo sin motor, si se puede saltar, cuántos pasos. Espera decisión.
- **Encender `prefers-reduced-motion` en el sistema y mirar**, que desde el navegador de pruebas no se puede forzar.
- **Un repaso con lector de pantalla de verdad.** Las etiquetas y los roles están puestos y medidos; escuchar el recorrido completo con NVDA o Narrador es otra cosa.

Recorrido sólo teclado, foco modal, lector de pantalla, contraste, reduced motion, tamaños táctiles, primer uso y traducción de errores de main/workers. Aceptación: auditoría WCAG AA y pruebas en los 9 idiomas de interfaz.

#### P1-08 — UI/Electron E2E — 🧪 cubre el pintado, no el clic

Automatizar drag/drop, cola, edición por archivo, grabación simulada, estudio, fullscreen, exportación y persistencia. No depender de modelos reales para el smoke diario; reservar una suite GPU separada.

**Hecho el 28 de agosto de 2026** (D-097), y **sin instalar nada**, que era la condición: `react-dom` ya es dependencia de producción, así que `renderToStaticMarkup` monta los componentes de verdad. Se cubre la ventana principal, el estudio de revisión, el panel de perfiles de QC y las seis filas de la cola, en los nueve idiomas y los dos temas, contra un puente falso que implementa **los 67 métodos** del contrato y se comprueba en los dos sentidos.

**Obligó a mover código, y el motivo vale la pena:** `renderToStaticMarkup` **no ejecuta efectos**, y `App` pide la cola dentro de uno, así que montando la ventana entera un puente con seis filas producía el mismo marcado que uno con cero. Las filas salieron a `apps/ui/src/QueueList.tsx` —extracción presentacional, todo por props— y con eso los seis estados se montan de verdad.

**Lo que NO cubre, y por eso esto es 🧪 y no ✅:** arrastrar y soltar, clics reales, la ventana de Electron y el teclado en un DOM vivo. Fabricar un DOM a mano habría sido un doble del navegador, y la prueba acabaría afirmando cosas sobre clics que se inventa. Para eso hace falta Playwright o equivalente, o sea una dependencia.

#### P1-09 — Azure real operativo

Con cuenta autorizada: comprobar precio/locale, más de una hora, reinicio, limpieza y diagnóstico. Añadir indicador de limpieza pendiente y recuperación manual si Azure no permite borrar.

#### P1-10 — Validación NLE real

Protocolo repetible en Resolve y Premiere: pistas diálogo/música/SFX, estados previos, playhead normal/drop-frame, error del bridge, import al bin/Media Pool y ownership de ventana. Instalar UXP Developer Tool sólo con autorización.

#### P1-11 — Caché, retención y mantenimiento — ✅ completado el 10 de agosto de 2026

**Por qué existía la deuda.** El producto se vende como «todo local» y acumulaba checkpoints, artefactos, grabaciones y formas de onda **indefinidamente**, sin decirlo ni ofrecer forma de limpiarlo. La auditoría de seguridad lo dejó anotado como lo que hay que cerrar antes de cobrar: es una contradicción que el cliente descubre solo, con el disco lleno.

**Lo que hay:** Configuración → Disco con uso por categoría, limpieza con plan previo —cuántos elementos y cuántos bytes— y confirmación explícita, más una política de caducidad automática **apagada de fábrica**. La caché de modelos no se reimplementa: se suma al total y su botón lleva a su propia pestaña.

**El criterio innegociable, y cómo se hace cumplir:** un checkpoint o una transcripción de un trabajo que sigue en la cola no se ofrece nunca como espacio recuperable. Se marca aparte y sólo entra si el usuario activa a propósito la casilla que lo incluye.

**La verificación adversarial lo devolvió INCORRECTO con dos bloqueantes**, los dos demostrados ejecutando sondas y los dos pérdida de datos. El fallo de fondo era uno solo visto desde dos sitios: **la cola de SQLite no es la fuente de verdad de lo que está en uso.**

- `runJob` y el puente NLE llaman a `startLocalJob` directamente, **sin escribir fila**. Para esos trabajos la cola está vacía, así que ni siquiera se disparaba la regla «la duda protege», y el `jobs/<huella>` con horas de checkpoints se declaraba sobrante. Con Azure se perdía además el checkpoint que identifica un trabajo remoto ya pagado.
- `job-store.ts` prohíbe que una fila no completada lleve resultado, así que los artefactos de un trabajo **en curso** no podían marcarse como referidos jamás. Limpiar durante una transcripción la mataba con `ENOENT`.

Ahora el proceso principal apunta en memoria las rutas de cada trabajo vivo, con un permiso que se abre junto al `AbortController` y se suelta en el **mismo** `finally`, de modo que termine, falle o lo cancelen se suelta igual. Un permiso abierto sin rutas todavía declaradas protege todo. Entran también la grabación abierta y las descargas de la sesión, que tampoco tienen fila hasta que se encolan. Lo marcado en uso **no se ofrece ni con la casilla**: borrarlo no pierde trabajo pasado, mata el trabajo en marcha.

El autor encontró además por su cuenta que **la segunda comprobación del ejecutor era tautológica**: revalidaba una bandera congelada al medir el disco, así que jamás podía detectar un cambio del mundo. Ahora relee de verdad justo antes de tocar el primer archivo.

Ver D-032 y D-033.

#### P1-12 — Migraciones y logs — ✅ completado el 10 de agosto de 2026

**Las migraciones, el 9 de agosto.** Versión de esquema, migraciones en orden y copia previa; el orden es bloqueo → copia → migración, y si no se llega a migrar la copia se descarta en vez de quedar huérfana. Los dos hallazgos de su verificación eran exactamente el fallo que el módulo existe para evitar.

**El registro por trabajo, el 10 de agosto.** Cuando un trabajo de una hora fallaba no quedaba rastro de qué pasó: el informe de diagnóstico retrata el estado actual, no la historia. Ahora cada trabajo escribe líneas JSON con sus etapas, checkpoints, reintentos de la política de memoria y el fallo final, con visor y exportación. Nace con techo propio —1 MiB por trabajo, anillo de 50— porque un log que crece sin límite es peor que no tenerlo.

**Y destapó un fallo que venía de P0-07 y afectaba también al informe de diagnóstico:** `WINDOWS_USER_PATTERN` cortaba en el primer espacio, de modo que un perfil con nombre y apellido dejaba escapar el apellido, y no reconocía ni las barras normales, ni las rutas UNC, ni la forma POSIX que llegará con macOS. Las pruebas de P0-07 pasaban porque sólo cubrían el caso fácil. Corregido en el código compartido, así que mejora las dos salidas.

La verificación encontró además que la prueba de rotación no medía lo que decía: reventar la rotación dejaba las 14 pruebas en verde.

Ver D-031.

#### P1-13 — Reconformado a nueva versión del corte — 🧪 completo, falta validación con material del usuario

**Hecho el 2 de agosto de 2026:** `packages/conform-core` y `pnpm conform`.

El problema: existe un SRT hecho sobre el corte v1 y el montador entrega un v2 con planos eliminados, reordenados o recortados. Volver a transcribir cuesta tiempo y GPU, y además pierde cualquier corrección editorial ya hecha.

**La huella.** Cada fotograma se resume en 32 bits, uno por par de sub-bandas contiguas, y cada bit responde a una pregunta relativa: «¿esta banda subió más que la de al lado respecto al fotograma anterior?». Al ser una diferencia de diferencias sobre logaritmos, no le afecta que el códec suba o baje el nivel general ni que atenúe una zona entera por igual. Sub-bandas espaciadas logarítmicamente entre 300 y 5.300 Hz, ventana de 128 ms y salto de 32 ms.

Dos detalles que no son opcionales, ambos descubiertos midiendo:

- **Suelo por banda relativo al fotograma.** Una banda vacía guarda restos numéricos del orden de 1e-8 frente a 1e4, y su signo cambia entre fotogramas por puro azar. Sin aplastarlos contra un suelo común, un tono puro dedicaba 30 de sus 33 bandas a generar bits aleatorios — y vaciar las bandas flojas es justamente lo que hace un códec con pérdida.
- **Cuatro fases de análisis del corte anterior.** El montador corta donde quiere, no en múltiplos del salto. Alineado exacto, dos fragmentos del mismo audio distan 0,00 bits; a medio salto de desfase, 8,6 de 32 — casi toda la tolerancia gastada antes de que el códec intervenga. Analizar el origen en cuatro fases deja el desajuste residual en unos 2 bits.

**El emparejamiento** ancla sólo en fotogramas con energía —el silencio se parece a cualquier otro silencio y produciría correspondencias falsas larguísimas—, prueba también las variantes de un bit del código para no quedarse sin anclas, y extiende la región mientras la media móvil de bits distintos se mantenga por debajo de 10 de 32. Al terminar retrocede hasta el último fotograma que por sí solo estaba bien: la media reacciona con retraso y sin ese recorte la región se comería parte del corte siguiente.

Un cue cuyos extremos caen en regiones distintas quedó partido por un corte y **se marca para revisión en lugar de colocarse a la fuerza**: situarlo produciría un subtítulo sobre un plano que no le corresponde.

**Medido con voz real el 2 de agosto de 2026** sobre un remontaje de 8 minutos (v1 = A B C D de 123 s cada uno; v2 = C A D), 118 cues, 88 de ellos sobre material que sobrevive:

```text
                            cobertura   bien colocados   mal colocados   error mediano / máximo
remontaje sin recodificar        100 %        85 / 88            0              0 ms /  0 ms
remontaje con AAC ×2             100 %        86 / 88            0              8 ms / 16 ms
```

Ningún cue del material eliminado se coló, y los 2 o 3 que no se trasladan salen en la lista de revisión en vez de colocarse mal. El máximo de 16 ms es medio salto de la rejilla del destino, por debajo de un fotograma de vídeo a cualquier cadencia.

La huella anterior —energía absoluta y cruces por cero sobre las muestras exactas— daba 0 de 118 con AAC. Ver D-026.

**La interfaz, hecha el 2 de agosto de 2026.** Botón *Reconformar a otro corte* en el panel de herramientas del estudio; el diálogo pide el medio de la versión nueva, propone la misma pista sobre la que se transcribió y deja elegir otra si el archivo trae varias. Durante la comparación informa de en qué va —leyendo cada corte, localizando, trasladando—. Al terminar, el estudio pasa a reproducir el corte nuevo, con su forma de onda, y un resumen en el panel lateral enumera los subtítulos que **no** se colocaron y por qué.

Tres decisiones que no son de presentación:

- **Se trasladan también las palabras, no sólo los cues.** El estudio recompone los cues desde las palabras al cambiar caracteres por línea. Si las palabras se hubieran quedado con los tiempos del corte anterior, el primer cambio de formato posterior habría devuelto los subtítulos a una versión que ya no existe, sin avisar. Cubierto por una prueba dedicada.
- **El estudio se remonta al reconformar**, y con él se descarta el historial de deshacer. Ese historial guarda tiempos del corte anterior: deshacer después del traslado colocaría subtítulos de la versión vieja sobre el video nuevo.
- **Los cues que se guardan son los trasladados, no los recompuestos.** Recomponer descartaría las ediciones manuales, que es exactamente lo que la función existe para no perder.

**Falta:** un remontaje hecho en DaVinci por el usuario, con sus ajustes reales de exportación.


Es la función diferencial del producto y también la de mayor riesgo técnico: es I+D, no una pantalla. Dado un SRT hecho sobre el corte v1 y un medio v2 con otro montaje, detectar qué segmentos sobreviven, cuáles se movieron y cuáles desaparecieron, y remapear los tiempos sin volver a transcribir. Base disponible: palabras temporizadas en `*.normalized.json`, extracción PCM y FFmpeg. Aceptación: sobre un par v1/v2 con cortes, reordenamientos y material eliminado, los cues supervivientes quedan sincronizados dentro de una tolerancia declarada, los huérfanos se marcan en lugar de colocarse a la fuerza, el original nunca se sobrescribe y el resultado es revisable en el estudio antes de guardar. Empezar por un prototipo medible en la CLI antes de tocar la interfaz.

#### P1-14 — Perfiles de QC y reporte exportable — ✅ completado el 11 de agosto de 2026

**Lo que hay:** tres perfiles de fábrica, perfiles propios editables y persistentes, severidad por perfil y el reporte en CSV, JSON y PDF, en los nueve idiomas. Cambiar de perfil revalida al vuelo y **no recompone**: ver D-034, que es la decisión de fondo de este item.

**La decisión central.** Los mismos números sirven para componer hacia una norma o para medir contra ella, y no es lo mismo. Si elegir un perfil más estricto reenvolviera las líneas en silencio, el reporte diría «0 incidencias» sobre un archivo que no es el que el usuario entregó. Está sostenido por el tipo y no sólo por la disciplina: `evaluateQc` recibe `QcMeasurableCue`, sin palabras temporizadas, así que dentro de la evaluación no hay material con el que recomponer.

**La severidad pasó a ser del perfil** (D-035). `DELIVERY_BLOCKING_WARNING_CODES` se deriva ahora del perfil predeterminado en vez de estar escrita a mano, filtrando los códigos que sólo existen en el reporte para que `benchmark-core` no cambie de veredicto sobre mediciones ya tomadas.

**Sobre los perfiles de fábrica, y es una advertencia deliberada:** se nombran por sus límites y **ninguno reproduce la norma de ninguna plataforma concreta**. La procedencia de cada número está escrita en el código, y el producto pide contrastarlos con la hoja de especificación del cliente. Inventar una cifra y presentarla como norma habría hecho que alguien entregue mal fiándose de nosotros.

**El PDF se genera con `printToPDF` sobre una ventana oculta**, y el motivo queda anotado porque tiene aspecto de rodeo: escribir el PDF a mano con las fuentes base del formato es viable para una tabla, pero esas fuentes no tienen japonés, coreano ni chino, y este programa habla nueve idiomas. Por eso la CLI emite CSV y JSON pero **no PDF**, y lo dice en su ayuda en vez de fallar por sorpresa.

**Lo que encontró la verificación adversarial**, en cuatro tandas, y es la lección de este item:

- **La comprobación de caracteres por línea nunca funcionó en chino, japonés ni coreano.** Ver D-036. Es anterior a P1-14, y P1-14 la volvió grave porque el perfil publica ese límite dentro del documento que se entrega.
- **Un cue con `lines: []` y texto largo salía limpio.** Las medidas por línea recorren `cue.lines`; sobre cero líneas no medían nada, y el documento no lo declaraba. Ahora se exige que las líneas y el texto digan las mismas palabras.
- **El perfil publicaba «2 líneas» como límite y no contaba las líneas.** La primera tanda lo tapó con una advertencia declarada; se cerró midiéndolo de verdad, con `too_many_lines` como código del reporte y no del compositor.
- **Exportar reventaba en cinco de los nueve idiomas.** La unidad de caracteres por segundo lleva barra en alemán, francés, japonés, coreano y chino, y la regla de invariante 8 prohibía cualquier barra en el nombre del perfil. Se rechaza ahora la **forma de ruta**, no la barra: lo que esa invariante protege es que el programa no filtre una ruta que conoce, y «文字/秒» no es una ruta.
- **Contaminación de prototipo en cinco juegos cerrados.** `"__proto__" in OBJETO` es `true`, así que cinco nombres heredados pasaban por valores válidos y acababan dentro del documento entregado —la unidad de una medida, el formato de exportación—. Se comprueba con `Object.hasOwn` y nunca con `in`.
- **Las pruebas nuevas no estaban en la suite.** Medido: de 21 mutaciones deliberadas, 20 dejaban `pnpm test` en verde. Es el defecto de P1-19 por otra puerta: lo escrito no protege nada hasta que se ejecuta.

**Frontera de confianza declarada:** `qc:export` recibe el informe ya medido, no los cues, así que el proceso principal no puede volver a medirlo. Lo que el informe **declara sobre sí mismo** —severidad, recuentos, códigos no comprobados, formato de los códigos de tiempo— se re-deriva y no se acepta; lo que el informe **mide** se acepta del renderer, que es código propio detrás de `contextIsolation` y `sandbox`. Cerrar también eso pediría enviar los cues junto al informe.

#### P1-15 — Detección de cambios de plano y snap — ✅ completado el 26 de agosto de 2026

Detectar cortes de plano con FFmpeg y permitir que los cues se imanten a ellos con tolerancia configurable. **Sólo lectura de video:** analizar fotogramas no viola D-002 porque no se escribe ni se recodifica nada; dejarlo explícito para que nadie lo “corrija” después. Aceptación: los cambios detectados se muestran en la timeline del estudio, el imán respeta el mínimo de separación entre cues, la detección se cachea por medio y desactivarla deja el comportamiento actual intacto.

**Hecho, y lo primero es lo que decidió el diseño:** la receta que traen todos los manuales —terminar en `-f null -`— **falla con el FFmpeg que se distribuye**, porque ese binario se compiló recortado por D-002 y trae un solo codificador de video, `png`. La cadena termina en `select=0`, que descarta todos los fotogramas para que el codificador nunca llegue a codificar. Se midió antes de escribir una línea, que es la lección del 23 de agosto, y `tests/shots-e2e.test.ts` corre contra el sidecar de verdad para que volver atrás se ponga rojo.

Detección con `scdet` (umbral 10, el de fábrica), a petición del usuario con un botón —analizar noventa minutos decodifica el video entero— cancelable y con avance. Caché por medio en `studio-cache`, **suelta y con prefijo, no en subcarpeta**: dentro de una carpeta, un análisis de hoy habría mantenido vivas todas las cachés del año pasado, porque el escaneo de Disco sólo lista el primer nivel y le pone a una carpeta la fecha de su hijo más nuevo.

El imán **no es código nuevo**: `editStudioCueTiming` ya recibía una lista de candidatos y los cortes se suman a ella, así que las cotas que ya garantizaban la separación mínima siguen mandando. La tolerancia va en fotogramas —doce de fábrica— porque quien subtitula piensa así. Con el imán apagado o sin cortes el editor se comporta **exactamente** como antes, comprobado contra los catorce casos literales de la versión anterior y un barrido de 2.222.640 combinaciones.

Núcleo en `packages/media-core/src/shots.ts` y `apps/desktop/src/shot-cache.ts`; interfaz en `apps/ui/src/shots-i18n.ts` y el panel del estudio. Sesenta y ocho pruebas entre los cinco archivos `shots-*`. Tres auditorías con lentes distintas encontraron siete defectos reales que se corrigieron después, incluidos que **cerrar el estudio no cancelaba el análisis** y que un error alcanzable con dos clics llegaba en español crudo. Ver D-093.

**Falta:** validarlo con material real del usuario. Lo medido llega a treinta minutos sintéticos, y con el umbral de fábrica ni el ruido ni el grano producen cortes falsos, pero una película de verdad sigue sin pasar por aquí.

#### P1-16 — Formatos de entrega profesionales — 🧪 escritos, probados y cableados; falta abrirlos en una herramienta profesional de verdad

Añadir TTML/iTT y EBU-STL como entregables de primera clase, y ASS/SSA sin estilos avanzados. Serializar desde cues ya validados, respetando el plan transaccional de D-014. Aceptación: cada formato se valida contra su especificación, los tiempos coinciden con el SRT dentro de la precisión del formato, y un archivo generado abre en una herramienta externa de referencia.

#### P1-17 — Licenciamiento, versión gratuita y gracia offline

Subsistema nuevo completo: activación, límite de la versión gratuita, plan por puesto y funcionamiento sin internet durante 30 días. Debe respetar el posicionamiento: una comprobación de licencia que exija conexión permanente rompe la promesa de “todo local”. Aceptación: el límite gratuito se aplica sin marca de agua ni caducidad, la gracia offline sobrevive a reinicios y cambios de fecha razonables, un fallo de licencia nunca destruye trabajo ya hecho ni bloquea el acceso a resultados existentes, y ninguna credencial de licencia llega al renderer ni a los diagnósticos.

#### P1-18 — Separación mínima profesional entre cues — ✅ completado el 9 de agosto de 2026

**El hallazgo del 5 de agosto de 2026.** El compositor separaba cues consecutivos por exactamente 1 ms con habla continua: era su contrato declarado. El estándar profesional de entrega son ~2 fotogramas (80 ms a 25 fps); por debajo, el ojo percibe los dos cues como un solo bloque y las casas de subtitulado lo rechazan. Sobre la primera muestra real en inglés, **43 de los 78 pares consecutivos estaban clavados en 1 ms** —no dispersos por debajo del umbral: clavados, porque el contrato los producía por construcción— y el QA propio no los marcaba porque cumplían ese contrato.

**Lo que hay:** la separación es un tercer parámetro de recomposición junto a caracteres por línea y líneas por cue, con el valor profesional por defecto. Se abre **recortando el final del cue anterior, nunca retrasando el inicio del siguiente**: el inicio está anclado al habla y moverlo desincroniza la lectura respecto a lo que se oye. Cuando el cue anterior ya está en su duración mínima no se fuerza nada; se emite el aviso `short_gap`. Expuesto en CLI, en la interfaz principal y en el estudio, en los nueve idiomas.

**Medido sobre material real**, y comprobado además fuera del agente que lo implementó:

```text
separación   cues   pares   por debajo de 80 ms   mínimo    inicios movidos
      1 ms     79      78            43            1 ms          —
     80 ms     79      78             0           80 ms          0
```

Con `--gap 1` la salida reproduce byte a byte el SRT ya entregado, así que el cambio no rompe entregas anteriores.

**La verificación adversarial encontró que el arreglo estaba a medias**, y ése es el motivo de que este item tocara tanto archivo:

- `translation-core` partía cada cue traducido con `- 1` por su cuenta y no conocía el parámetro, así que **el SRT del idioma destino conservaba íntegro el defecto**. Arreglar sólo el idioma de origen y declararlo terminado habría sido entregar el mismo problema por la otra puerta.
- El estudio no transportaba el parámetro: abrir a revisar una entrega recomponía con el valor por defecto y **guardaba tiempos distintos de los entregados, en silencio**.
- `benchmark-core` enumeraba a mano los códigos que bloquean una entrega y no contemplaba `short_gap`, de modo que el QA propio seguía ciego justo donde el item señala el origen del problema. La lista se centralizó en `subtitle-core`.
- El editor topaba el arrastre en `previous.endMs + 1`, es decir empujaba al usuario exactamente al estado que la nueva regla marca como defecto.

**Nota de producto que sigue en pie:** cambiar el valor por defecto altera la composición de salidas existentes. Ratificar los 80 ms es decisión tuya. Ver D-029.

#### P1-19 — La separación entre cues sigue la cadencia del proyecto — ✅ completado el 9 de agosto de 2026

**Por qué existe.** P1-18 dejó la separación en 80 ms, que son dos fotogramas a 25 fps. A 24 fps dos fotogramas son 83,3 ms, así que entregar a 24 fps con 80 ms deja la separación **por debajo** del mínimo profesional, y una casa de subtitulado que lo verifique con herramienta lo rechaza por 3 ms. El valor correcto no es un número: depende del material.

**Lo que faltaba:** el programa no capturaba la cadencia en ninguna parte. `media-core` sacaba duración, formato, pistas, códec, idioma y canales, pero no los fotogramas por segundo.

**Tres modos**, de más fuerte a más débil: milisegundos a mano → cadencia forzada del proyecto → cadencia del medio. Sin cadencia legible cae a 80 ms **y lo dice en la interfaz**, en lugar de fingir que la conoce.

**Tres trampas que aparecieron al construirlo**, ninguna prevista en el encargo:

- **La carátula incrustada de un MP3 viaja como stream de vídeo** con `avg_frame_rate` 90000/1. Sin filtrar `attached_pic`, un archivo de sólo audio habría declarado una cadencia inventada.
- **Se prefiere `avg_frame_rate` sobre `r_frame_rate`.** El entrelazado por campos reporta la frecuencia de campo —50 en PAL, donde se entrega a 25— y Matroska reporta 1000 según su base de tiempos. Derivar de ahí daría 40 ms o 2 ms: justo el defecto que esto arregla.
- **Sin modo declarado, la cadencia no se consulta jamás.** Si el modo ausente significara «automático», actualizar el programa recompondría a 83 ms un trabajo entregado a 80 — el mismo fallo que D-029 corrigió en el estudio.

La fracción se conserva exacta: 24000/1001 no se guarda como 24, porque la cadencia es el dato con el que un cliente verifica una entrega y redondearla es mentir sobre el material.

**Lo que encontró la verificación adversarial**, y es la lección de este item: revertir la línea que aplica la separación derivada dejaba la función **entera sin efecto** y las 259 pruebas seguían en verde. Lo probado eran las funciones puras; el punto donde el número llega al archivo que se entrega no lo estaba. Cerrado extrayendo el armado de la configuración a una función pura compartida por las rutas local y Azure —invariante 4 aplicada también a la resolución— y con 10 mutaciones, todas comprobadas en rojo.

También hubo que **relajar las guardas de cableado**: acusaban en falso a un comentario que sólo nombrara `minGapMs` y a una llamada partida en varias líneas. La primera chocaba de frente con la regla del proyecto de comentar explicando el porqué, y una prueba que acusa en falso acaba borrada por ruidosa, con lo que se pierde también lo que sí protegía. Comprobado después: comentario y reformateo en verde, revert real en rojo.

Ver D-030.

### P2 — Expansión posterior

- Actualizaciones automáticas firmadas con canal estable/beta y rollback.
- Final Cut mediante FCPXML en macOS.
- Avid mediante SRT/AAF según investigación.
- TTML/IMSC, ASS/SSA, estilos y paquetes multilingües si lo piden los usuarios.
- Diarización y speaker labels como modo separado; no activar por defecto.
- Detección automática de idioma o audio multilingüe sólo con modelos/protocolo nuevos.
- Importación de carpetas y watch folders.
- Memoria de traducción y glosarios compartidos.
- Export/import de proyectos Sincro Studio.
- Intel Mac y Linux sólo después de estabilizar Windows y Apple Silicon; no prometer paridad anticipadamente.
- Crash reporting/telemetría únicamente opt-in y con diseño de privacidad.

## 4. Orden recomendado de las próximas tareas

Sin añadir nuevas funciones visibles, el orden más seguro es:

~~1. P0-08 licencia comercial de los modelos.~~ Hecho: los modelos están limpios; apareció P0-09 en su lugar.  
~~2. P0-01 línea base Git.~~ Hecho: `baseline-0.0.1`.  
~~3. P0-00 portabilidad estructural Apple Silicon.~~ Hecho.  
~~4. P0-09 sustituir FFmpeg por una compilación LGPL.~~ Hecho el 2 de agosto de 2026: `n7.1.1` sin `--enable-gpl` en `sidecars/ffmpeg/win32-x64/`. Falta la variante `darwin-arm64`, que espera a MAC-1.  
~~5. Diseñar P0-02 y P0-03 juntos: paquete base pequeño + modelos descargables reutilizables en ambas plataformas.~~ Hecho, y en ese orden: P0-03 completo el 2 de agosto de 2026, y el instalador NSIS de 113 MB descarga después su motor (3,80 GB) y sus modelos. **De P0-02 sigue faltando la firma de código**, que no depende de diseño sino de un certificado.

El orden que queda, sin tocar prioridades:

1. Ejecutar MAC-1 en cuanto exista acceso a un Mac Apple Silicon.
2. MAC-2 motor local MPS. Es la puerta que confirma o tumba el posicionamiento comercial; no publicar el titular “nativo en Mac” antes de cerrarla.
3. P0-05 escenarios de recuperación antes de una prueba larga cara y antes de cobrar.
4. P0-04 corpus y benchmarks reales; MAC-2 usa el mismo corpus al portar modelos.
5. P0-06 clean-machine E2E y P0-07 seguridad/firma por plataforma.
6. P1-13 a P1-17, que son las funciones que definen el producto vendible.
7. Luego el resto de P1 y MAC-3 según la estabilidad y el feedback de beta.

## 5. Definición de terminado para cualquier tarea

Una tarea no se considera terminada hasta que:

1. El recorrido está implementado y maneja cancelación/error.
2. Tiene pruebas relevantes.
3. Pasa `pnpm check`, `pnpm test`, `pnpm test:python` y `pnpm build`.
4. No rompe archivos, checkpoints, privacidad ni límites de VRAM.
5. La UI está localizada cuando corresponde.
6. Se actualizaron `PROJECT_HANDOFF.md` y esta matriz.
7. Si afecta distribución, se probó fuera del árbol de desarrollo.
8. La afirmación de calidad está respaldada por evidencia real, no sólo por compatibilidad declarada del modelo.

#### P1-20 — El compositor separa los caracteres CJK con espacios — ✅ completado el 23 de agosto de 2026

**Encontrado el 11 de agosto de 2026 mientras se medía el alcance de D-036.** No es un problema de control de calidad sino de composición, y por eso queda fuera de P1-14.

`wrapWords` reparte los tokens que llegan del alineador y los une con un espacio, que es lo correcto en las escrituras que separan palabras así. En chino y japonés no se separan: un cue compuesto sale como `字 字 字 字` en vez de `字字字字`. Eso es tipografía incorrecta, infla el recuento de caracteres por línea de la propia salida y hace que un cliente japonés rechace la entrega a la primera mirada, antes de leer nada.

Tiene además un efecto colateral que conviene entender: como la salida propia sí lleva espacios, la comprobación de caracteres por línea sí se aplicaba a lo que compone Sincro. El punto ciego de D-036 mordía sólo en **SRT importados y cues editados a mano** —justo el caso que sirve P1-14, abrir la entrega de otro para medirla—, que es la razón de que llevara tanto tiempo sin verse.

**Aceptación:** un cue compuesto en chino o japonés no contiene espacios entre caracteres; el corte de línea se decide por ancho y no por espacios; una mezcla de latino y CJK en el mismo cue conserva los espacios del tramo latino; y el SRT que se entregaba antes de este cambio se puede seguir reproduciendo para no romper entregas anteriores, con el mismo criterio que `--gap 1` en P1-18.

### Anotado el 18 de agosto de 2026, a petición del usuario

Lista corta de lo que quedó pendiente mientras se arreglaba el plugin de Resolve, por orden de lo que más desbloquea. Ninguno estaba empezado ese día. Los dos primeros ya están cerrados; se dejan tachados y no borrados, porque lo que se pensó entonces explica por qué se priorizó así.

~~1. **P0-08 · Licencia comercial de los modelos.** Es leer y decidir, cuesta poco y bloquea el precio: sin saber bajo qué licencia se puede vender lo que producen Cohere y Qwen no hay tarifa ni beta. Es el único de la lista que bloquea decisiones de negocio.~~ **Ya estaba hecho al escribirse esta lista**, y ése es el aviso: P0-08 se cerró el 1 de agosto de 2026 y los cinco modelos permiten uso comercial y redistribución (`MODEL_AND_BINARY_LICENSES.md`). El bloqueador de esa familia era el FFmpeg GPL, y es P0-09, cerrado el 2 de agosto.
~~2. **Instalador autónomo.** `Sincro Studio.exe` depende de `dist`, `node_modules`, Electron y el Python del repositorio. Mientras siga así no se le puede dar a nadie, ni a un tester. Es la distancia real entre «funciona en el equipo de desarrollo» y «producto».~~ **Hecho:** `pnpm package` produce un NSIS de 113 MB que no depende del repositorio, y desde el 23 de agosto de 2026 una instalación puede transcribir de verdad (D-079, D-080). El lanzador de la raíz sigue siendo lo que era, pero ya no es el único camino. Falta la firma de código.
3. **Matriz de duraciones real (2/10/60/90 min, OOM, recuperación).** Es la puerta de la fase 0 y **sigue abierta**: no hay una hora real de punta a punta, sólo un MP4 sintético de 61 min. La lista se quedó corta al escribirse en un detalle que conviene no perder: el material real medido no son 10 min sino 35 —curso de chocolatería, 2 de agosto de 2026, 434 cues— y hay además 6,5 min reales en inglés. Lo que falta son 60 y 90 y el audio difícil, no el punto de partida.
4. ~~**P1-20 · El compositor separa los caracteres CJK con espacios** (`字 字 字`). Tipografía incorrecta en chino, japonés y coreano.~~ Hecho el 23 de agosto de 2026 (D-081). Y el coreano resultó ser la excepción: el hangul parte líneas entre sílabas pero **sí** separa palabras con espacio, así que pegarlo habría roto uno de los tres idiomas que el arreglo salvaba.
5. **Riesgo de retención de artefactos.** El SRT que entrega el plugin vive en `artifacts\<uuid>\`, una carpeta con política de caducidad. Está apagada de fábrica, pero encenderla rompería el clip que quedó en el proyecto. La Ruta B lo reduce a la mitad: los cues del **clon** van embebidos en la timeline y no dependen del archivo. Lo que sigue apuntando a `artifacts\` es el clip SRT que queda importado en el Media Pool, porque colocar exige importarlo y el plugin no lo retira.

#### P1-21 — Colocación exacta del subtítulo: plan de workaround (18 de agosto de 2026)

D-045 cerró que `AppendToTimeline` pega al final de la timeline e ignora `recordFrame`/`trackIndex`. Pero el cierre tiene un agujero medible y una salida garantizada. Plan, por orden:

**Ruta A — Colocar desde la página Edit. Un experimento, puede ganarlo todo.**

Las 14 colocaciones medidas se hicieron con la página **Deliver** abierta (el plugin abre Deliver para renderizar y coloca antes de volver). La semántica de inserción de Resolve depende de la página en la interfaz —en Edit los edits normales van al cabezal; «Append at End» es una acción aparte— y **nadie ha medido qué hace `AppendToTimeline` con un subtítulo desde Edit**. Hipótesis de baja probabilidad (la llamada se llama «append», que sugiere final incondicional) pero de coste mínimo y premio total.

Diseño del experimento, en UNA pasada del usuario:
1. Tras renderizar, volver a Edit **antes** de colocar (el plugin ya restaura la página; es reordenar).
2. Colocar y medir: ¿la inserción sigue al cabezal o sigue siendo el final de la timeline?
3. Si sigue al cabezal: retirar lo colocado, llevar el cabezal al fotograma objetivo, colocar de nuevo → colocación exacta. El cabezal se restaura; las marcas ya se devuelven siempre (D-046), así que la cadena catastrófica de antes está desactivada.
4. Si sigue siendo el final: se concluye con medición y la ruta muere. Los cues quedan al final con las instrucciones, como hoy.
5. **En la misma pasada**, exportar la timeline a DRT y FCPXML 1.10 en `artifacts/` — son los archivos de muestra que decide la Ruta B, sin gastarle otra sesión al usuario.

Requiere reintroducir `SetCurrentTimecode` con salvaguardas (sólo en Edit, restaurado en `finally`, verificado releyendo) y actualizar la prueba de fuente que hoy lo prohíbe. D-046 demostró que el asesino de marcas era la colocación, no el cabezal, y la devolución de marcas ya existe.

**Ruta B — Timeline nueva por archivo. Gana seguro; es otra función.**

`Timeline.Export(ruta, EXPORT_DRT)` exporta el formato nativo; `ImportTimelineFromFile` lo importa. El plan: exportar la timeline del usuario, inyectar la pista de subtítulos con los cues en sus timecodes absolutos, importar como **timeline nueva** («Timeline 4 · subtitulada»). La original no se toca jamás.

Decisiones pendientes de los archivos de muestra (paso 5 de la Ruta A):
- ¿El DRT es XML editable y lleva pistas de subtítulos? Si sí, es la vía sin pérdidas.
- Si no, FCPXML 1.10, que soporta `<caption>`; **por comprobar** que Resolve importe captions como pista de subtítulos y qué pierde el viaje de ida y vuelta (etalonaje, Fusion). Mitigación: la original queda intacta y se compara.

Límite honesto: el resultado es una timeline nueva a la que el usuario tiene que cambiarse, no la suya modificada en el sitio. A cambio, los cues quedan embebidos en la timeline (desaparece también el riesgo de retención de `artifacts/` sobre el clip SRT).

**Descartado con medición, para que nadie lo reabra:** `recordFrame` y `trackIndex` (se ignoran), desplazar el SRT (sólo empuja hacia delante), marcas In/Out (decisión del usuario, y la colocación las borra igual — se devuelven), cabezal desde Deliver (no mueve la inserción), automatizar el ratón (invariante 12), `ImportIntoTimeline` (sólo AAF; **medido el 30 de noviembre de 2026 en Resolve 21.0**: sí importa dentro de la timeline abierta, sin copiarla, pero el AAF que exporta Resolve no lleva ni un carácter de los subtítulos y al reimportarlo no aparece ninguno — ver D-107), `CreateSubtitlesFromAudio` (transcripción de Resolve, sin API para editar el texto de un cue).

**Recomendación:** Ruta A primero — una pasada decide, y sale con los samples de B debajo del brazo. Si A pierde, B con los archivos ya en la mano.

**Estado 18 de agosto de 2026, tras la pasada real:** Ruta A **muerta con medición** — desde Edit, cabezal verificado en el sitio, inserción idéntica en el final de la timeline. La API no permite elegir el fotograma; cerrado del todo. Ruta B (clon con respaldo) pasa a ser el único camino. La sonda corrió: DRT = Export tipo 1 (ZIP con XML editable, pista de subtítulos completa); los FCPXML no llevan captions. La importación manual del usuario CONFIRMÓ el formato (los cues aparecieron en su fotograma, texto intacto) y el ciclo quedó automatizado en el plugin (D-051): exportar DRT → mover cues dentro del ZIP → importar clon → verificar por la API → limpiar el original. La primera pasada real ocurrió esa misma tarde y **el clon nació con los cues en su sitio**: lo que falló fue el nombre del clon y una carrera de VRAM, y de ahí salieron los seis frentes de P1-22. Pendiente: una pasada más, ya con todo el pulido puesto.

#### P1-22 — Pulido del flujo del plugin de Resolve — ✅ ejecutado el 18 de agosto de 2026 (plan escrito ese mismo día y aprobado antes de tocar código)

Cuatro frentes reportados por el usuario tras la primera pasada real de la Ruta B. Los diagnósticos de abajo salen del registro y de los archivos instalados, no de suposición.

**A · Elegir «continuar con nf4» en la pregunta y estrellarse igual al arrancar.**
Diagnóstico (medido): son dos mediciones de VRAM en momentos distintos. La pregunta se contesta con la memoria de ANTES del render; el motor vuelve a medir justo después del render, cuando Resolve todavía no soltó la VRAM del trabajo (1251–1276 MiB libres en los dos fallos registrados, 09:58 y 00:31), y el suelo de evidencia de nf4 son 2328 MiB. Reintentar a mano unos segundos después funciona — que es exactamente lo que confirma la carrera.
Plan: espera activa antes de rendirse. Si al arrancar el motor local la VRAM está por debajo del suelo de la precisión pedida, sondear cada ~2 s hasta ~30 s a que suba (Resolve suelta la memoria del render en ese orden de tiempo), registrando la curva. Si no llega, el error actual tal cual. Vive en el arranque del proveedor local, parametrizado (invariante 14), con prueba unitaria del sondeo con reloj y sonda falsos. La pregunta del panel no cambia: preguntar antes de gastar el render sigue siendo correcto.

**B · El clon se llamó «ruta-b-1d5da5b4-… subtitulada» en vez de «Timeline 4 · subtitulada».**
Diagnóstico (medido): `ImportTimelineFromFile` ignora `importOptions.timelineName` para DRT y usa el NOMBRE DEL ARCHIVO. El clon se llamó exactamente como el archivo.
Plan: el archivo se llama como debe llamarse la timeline. Subcarpeta por trabajo (`timeline-clones/<jobId>/`) para no pisar nada (invariante 7), y dentro `<base> · subtitulada.drt`, donde `<base>` es el nombre de la timeline actual QUITÁNDOLE cualquier sufijo «· subtitulada» previo — sin eso, la segunda tanda sobre un clon daría «subtitulada subtitulada», que el propio usuario anticipó. Nombre saneado con `sanitizeTimelineName`. La verificación por `GetName` ya existe y se queda.

**C · La ventana del panel engorda al terminar y aparecen barras de desplazamiento.**
Plan: la ventana se ajusta sola al contenido, sin barras. `ResizeObserver` sobre el cuerpo del panel → IPC → `setContentSize` en el main, con ancho fijo, tope de alto en el área de trabajo del monitor, umbral de unos píxeles y debounce para no entrar en bucle de redimensionado. CSS con `overflow: hidden`. **Excepción pedida por el usuario:** la lista de pistas de audio es la única zona con desplazamiento propio — con muchas pistas, esa caja llega a un alto máximo y se desliza por dentro (`overflow-y: auto` sólo ahí), y la ventana se dimensiona contando la caja ya limitada. El resto del panel jamás enseña barras. El banco de Electron ya captura la ventana real: se le añade la medición de tamaño antes/después para probarlo.

**D · Sincro no arranca sola al abrir el panel + arrancar SOLO el motor, no la app completa.**
Diagnóstico (medido, y es la causa entera de la primera mitad): `engine.json` instalado **empieza con BOM UTF-8** —lo escribe PowerShell— y el `JSON.parse` del plugin lanza con BOM delante. `readEngineLauncher` se traga el error y devuelve null EN SILENCIO: en todo el registro no existe ni una sola línea «arrancando el motor». El autoarranque no falló nunca: nunca llegó a intentarse.
Plan, en dos mitades:
1. Leer `engine.json` quitando el BOM (y que el instalador lo escriba sin BOM), y **registrar** cuándo el lanzador no se puede leer — el silencio escondió esto durante días.
2. Modo motor: flag `--nle-engine` en el main de escritorio que levanta el puente NLE y la cola SIN crear la ventana principal, con icono en la bandeja del sistema («Abrir Sincro Studio», «Salir»). `engine.json` pasa a incluir el flag. Decisiones a validar con el usuario antes de construir: qué pasa al cerrar Resolve (¿el motor queda vivo hasta que lo cierre desde la bandeja?) y qué pasa si después abre la app completa (segunda instancia → activar la existente y mostrarle la ventana).

**Decisiones del usuario para D2 (18 de agosto de 2026):**
1. **Al cerrar Resolve, el motor muere.** Mecanismo propuesto: el modo motor vigila el proceso de Resolve (sondeo barato cada pocos segundos); cuando desaparece, termina — y si hay una transcripción en curso, la termina primero, la deja guardada y luego sale (invariante 10). Sólo aplica al modo `--nle-engine`: la app completa abierta por el usuario jamás se cierra sola.
2. **Una sola instancia:** abrir la app completa con el motor ya vivo muestra la ventana de esa misma instancia. Confirmado por el usuario.
3. **Sin ventana negra, garantizado.** Electron puede correr sin crear ninguna ventana, y el modo motor no creará ninguna: lo único visible será un icono en la bandeja del sistema (hace falta para poder cerrarlo a mano). El riesgo real de «ventana negra» es el destello de consola del LANZADOR: hay que verificar que `Sincro Studio.exe` esté compilado como aplicación de interfaz (subsistema GUI, no consola) y que el `spawn` del plugin use `windowsHide`; si el lanzador actual destella, se recompila con el subsistema correcto.

**E · Más opciones de subtítulos directamente en el panel del plugin** (pedido el 18 de agosto de 2026).
Hoy el panel sólo elige idioma, motor y precisión; el resto de la composición vive en la app. Plan: sección plegable «Opciones de subtítulos» en el panel —plegable para respetar el invariante 11, que exige los plugins compactos— con, como mínimo: caracteres por línea, líneas por cue, y perfil de control de calidad. Los valores por defecto son los de la app; lo elegido viaja en la petición del puente (contrato 4 del puente NLE) y llega al MISMO compositor de siempre (invariante 4). Con pruebas del panel (el banco de DOM falso ya existe) y del puente. Detalle a decidir al construir: si también velocidad de lectura (CPS) y separación mínima, o si eso queda en la app.

**Orden propuesto:** D1 (una línea, desbloquea el autoarranque hoy) → B (barato, medido) → A (carrera de VRAM) → C (ventana) → E (opciones en el panel) → D2 (modo motor, el más grande).

**Estado: EJECUTADO el 18 de agosto de 2026** (D-052). Los seis frentes implementados, con mutación comprobada en cada uno.

**Lo que vino después, el mismo día:**

- la ventana del panel **también encoge**, no sólo crece: medía `scrollHeight`, que nunca baja de lo que mide la ventana, y el usuario lo vio de inmediato;
- el modo motor se probó **arrancándolo** y aparecieron dos defectos que la suite no podía ver —el lanzador se tragaba `--nle-engine` y el icono de la bandeja no existía— (D-053);
- la casilla de bajar la precisión pasó a la segunda columna, junto a su desplegable: la sección del panel bajó de 150 px a 120 px a 390 px de ancho.

**Sin verificar todavía, y hace falta el usuario:** el icono visible en su bandeja de notificaciones, que el motor muera al cerrar él Resolve, y una pasada completa con las opciones del panel puestas.

#### P1-23 — Dos formas de colocar: subtítulos nativos y/o rótulos Text+ — 🧪 los rótulos se colocan con desvío cero y sin ripple; lo que no entra es el TEXTO

**Decidido el 18 de agosto de 2026 y ejecutado desde entonces.** Lo de abajo es el registro completo, en orden, incluidas las conclusiones que se cayeron por el camino. Para el estado de hoy sin leerlo entero, el resumen está al final.

**Lo que abrió esto:** AutoSubs, el plugin más usado del nicho ([tmoroney/auto-subs](https://github.com/tmoroney/auto-subs), MIT). Leído su `autosubs_core.lua`: **no usa la pista de subtítulos**. Coloca rótulos **Text+ en una pista de vídeo** con `mediaPool:AppendToTimeline({{ mediaPoolItem = plantilla, mediaType = 1, startFrame = 0, endFrame = dur, recordFrame = posición, trackIndex = n }})` —y ahí `recordFrame` **sí manda**— y luego inyecta el texto de cada cue por Fusion: `GetFusionCompByIndex(1)` → `FindToolByID("TextPlus")` → `SetInput("StyledText", texto)`.

**Corrección obligada a D-045:** la medición era correcta, la conclusión era demasiado ancha. El README instalado dice que `mediaType` sólo admite **1 (vídeo) y 2 (audio)**; no hay valor para subtítulo. Lo cierto es que no se puede elegir el fotograma **de un clip de subtítulo**; de un clip de vídeo sí.

**Decisión del usuario:** las dos vías conviven **como opciones del panel**, no una en lugar de la otra.

1. **Subtítulos nativos** (lo de hoy): cues de verdad en la pista de subtítulos, ligeros y exportables por el sistema de Resolve; la posición exacta cuesta el clon de la timeline.
2. **Rótulos Text+**: colocación al fotograma **en la timeline del usuario, sin clonar y sin mover nada**, estilizables; a cambio son títulos, no subtítulos, y pesan un comp de Fusion por cue.

**Sondeo hecho, respondido y retirado el 19 de agosto de 2026** (D-055, D-056). **La puerta 3 está muerta:** el `AppendToTimeline` con `startFrame`/`endFrame` **mata a Resolve con SIGABRT** —medido dos veces, la segunda con el registro por delante que lo señaló con siete milisegundos de margen—. Quedan dos datos firmes de esas pasadas: un SRT importado **no tiene `Frames`** (sólo `Duration`), o sea que no es un clip con rango propio; y **Fusion sí se alcanza desde el Workflow Integration**, con lo que la vía de los rótulos Text+ es construible desde el plugin. El código del sondeo se retiró y en su sitio quedan una lápida y una prueba que la sostiene. La primera pasada **tumbó Resolve con SIGABRT** dentro de las llamadas del propio sondeo, así que ahora vive detrás de una casilla del panel apagada de fábrica. De esa pasada quedan dos datos firmes: un SRT importado **no tiene `Frames`** —sí `Duration`—, o sea que no es un clip con rango propio; y **Fusion sí se alcanza desde el Workflow Integration**, con lo que la vía de los rótulos Text+ es construible desde el plugin. Falta saber cuál de las dos llamadas mató a Resolve, y para eso el registro ahora se escribe **antes** de llamar. Va dentro de la colocación normal: no hace falta un botón ni una pasada especial, sólo transcribir como siempre. Todo lo que mide se escribe en `%APPDATA%\Sincro Studio\logs\resolve-plugin.log` con el prefijo **`SONDA ·`**, y con eso se leen las tres respuestas:

| línea del registro | qué contesta |
| --- | --- |
| `SONDA · cuánto dura el SRT importado` | si Resolve da rango al clip, y de dónde salió el `endFrame` |
| `AppendToTimeline (clipInfo completo · …)` con su `crecimiento` | **la puerta 3**: si el dict completo colocó, y dónde |
| `SONDA · separación entre cues, ya en la timeline` | si la separación del compositor sobrevivió a la rejilla |
| `SONDA · ¿se alcanza Fusion desde el plugin?` | si los rótulos Text+ son construibles desde aquí |
| `SONDA · ¿y la API de Fusion ENTERA, por resolve.Fusion()?` | si el objeto de scripting de Fusion llega al panel |
| `SONDA · IResolve_GetAppScriptObject sobrevivió` | si de ahí sale el `fusion` de verdad, el que trae `GetCurrentComp` |

**Las tres preguntas que decide esa pasada:**

- **Puerta 3 —** ¿un `clipInfo` **completo** (`startFrame`, `endFrame`, `mediaType`, `trackIndex`, `recordFrame`) coloca el SRT en su sitio? Lo que se midió el 18 de agosto fue un dict **incompleto**, sin `startFrame`/`endFrame`/`mediaType`. Probabilidad baja —un cue no es un clip de medios— pero nunca se probó y el clon entero depende de eso.
- ¿`GetFusionCompByIndex` es alcanzable desde el **Workflow Integration**? AutoSubs corre como script de Resolve, que no es nuestro entorno.
- ¿Cuánto cuesta inyectar texto en ~500 comps de Fusion, y qué le hace eso al proyecto?

**Prueba de concepto de los rótulos: construida, corrida y RETIRADA el 19 de agosto de 2026** (D-057, D-058). Movía el medio del usuario un minuto a la derecha en cada pasada: `InsertFusionTitleIntoTimeline` hace un **INSERT con ripple**. Dejó medido que el Text+ se inserta, que trae comp de Fusion y que **no tiene `MediaPoolItem`**. Lo de que **`SetInput` no existe** hay que leerlo con pinzas: salió de **enumerar** el objeto, y el 20 de agosto quedó claro que enumerar no es preguntar en este puente (D-065). Sigue sin confirmarse por el único camino que vale, que es llamar y releer. La vía sigue viva sólo por donde va AutoSubs —plantilla empaquetada + `AppendToTimeline`, que no ripplea— y con el problema del texto por resolver. Antes: Vive en `plugins/shared/nle-rotulos.cjs` y **sólo corre en el proyecto «Sincro test»**, comprobado por nombre. Contesta cuatro preguntas en una pasada: de dónde sale un Text+ sin empaquetar plantilla, si se le puede escribir el texto por Fusion, si tiene `MediaPoolItem` —con él los 500 cues van en una llamada— y si cae en el fotograma pedido. Todo queda en el registro con el prefijo `PoC rótulos ·`.

**Selector «Cómo colocar» en el panel, hecho el 19 de agosto de 2026** (D-061): pista de subtítulos —con el aviso de que la timeline se sustituye por una copia— o rótulos Text+ *(en pruebas)*. El modo viaja en la petición y el panel dice al terminar si los rótulos no estaban disponibles. **Lo que queda para que los rótulos sean reales:** (1) confirmar que se les puede escribir el texto —la sonda del panel ya lo intenta sola en «Sincro test», y `scripts/resolve-fusion-probe.py` sigue disponible como segunda vía desde `Workspace > Scripts`—; (2) empaquetar una plantilla Text+ que se pueda importar al Media Pool, porque un rótulo insertado no tiene `MediaPoolItem`; (3) colocarlos en bloque con `AppendToTimeline` y `recordFrame`, que para un clip de vídeo sí manda.

**Estado intermedio del 20 de agosto de 2026, superado ese mismo día** —se conserva porque explica de dónde salió el motor de rótulos. El modo rótulos **transcribía y no colocaba nada**: dejaba el SRT en el Media Pool y no tocaba la timeline. El aviso del desplegable lo prometía al revés —decía «esta pasada colocará subtítulos»— y por eso el usuario lo reportó como que no transcribía; corregido, con prueba que lo sujeta (D-065). Las sondas ahora corren **antes** de la salida temprana del modo, distinguen «este clip no tiene composición» de «el puente no trae el método», y llaman en vez de enumerar. Faltaba entonces **una pasada del usuario** en «Sincro test» con un Text+ en una pista de vídeo, que era lo único que separaba la vía de estar construida o enterrada. Esa pasada se hizo: ver el cierre de este item.

**Medido el 20 de agosto de 2026** (D-066): `resolve.Fusion()` **no** es la puerta —no trae `GetCurrentComp` ni `GetCompList`—, pero `GetFusionCompCount` y `GetFusionCompByIndex` **sí existen sobre el `TimelineItem`** y contestan (cero, y el `errorCode:6` de Resolve, sobre clips que no son rótulos). Se entra por el clip, como AutoSubs, no por `Fusion()`. Con el Text+ ya puesto (D-067): la **composición de Fusion llega entera** —`AddTool`, `FindTool`, `FindToolByID`, `GetToolList`, `Execute`— y `FindToolByID("TextPlus")` devuelve la herramienta. Falla sólo el último palmo: `SetInput` no responde sobre ella. **Y el segundo camino pareció escribir** (D-068): `herramienta.StyledText = texto` daba el texto por puesto al releerlo. **Eso resultó ser un falso positivo y D-068 quedó anulado en su conclusión** (D-073): se releía **el mismo objeto** al que se acababa de escribir, y si el puente entrega un envoltorio de JavaScript eso coincide siempre, haya llegado a Fusion o no; releyendo sobre una herramienta pedida de nuevo a la composición, la escritura da negativo. Lo que sí se conserva de D-068 es el método: la entrada de Fusion es una **propiedad**, no una llamada, y preguntar por `SetInput` era preguntar mal. La vía de los rótulos Text+ es construible desde el panel, y **el motor está construido** (D-070): `plugins/shared/nle-rotulos.cjs`, con 12 pruebas propias en `tests/resolve-rotulos.test.ts`. Coloca cada cue en su fotograma sobre una pista de vídeo nueva llamada `Sincro · Rótulos`, sin copiar la timeline y sin tocar nada del usuario; el **primer rótulo es la sonda** —se relee dónde cayó y si falla se retira todo—; la tanda anterior se retira antes de poner la nueva; y el texto se intenta por la propiedad, uno por rótulo. Revisado contra el código de AutoSubs el 20 de agosto de 2026 (D-072): el `clipInfo` lleva rango —`startFrame: 0`, `endFrame` en fotogramas de la plantilla—, los huecos de menos de un segundo se cierran para que el rótulo no parpadee, la pista de destino se desbloquea antes de colocar y se vuelve a bloquear, la herramienta de texto se busca primero por el nombre `Template`, y el repintado de la timeline se fuerza moviendo el cabezal en vez de con `Lock`/`Unlock`.

**Cierre: lo medido en la máquina del usuario el 20 de agosto de 2026** (D-073). La pasada con Resolve delante ocurrió, y separa limpiamente lo que funciona de lo que no:

```text
SONDA · dónde cayó el primer rótulo · pedido: 7416 · cayoEn: 7416 · desvío: 0 · "en su sitio"
SONDA · ¿se movió el primero al llegar el segundo? · primeroSigueIgual: true
ROTULOS · todos colocados · {"colocados":57,"pedidos":57,"pista":4}
```

**La colocación está resuelta:** `recordFrame` manda desde el Workflow Integration con desvío cero, no ripplea, ninguna otra pista se movió, y el `clipInfo` **con rango** no mató a Resolve —lo que confirma que la lápida del SIGABRT valía sólo para el clip de subtítulo—. Es exactamente lo que el usuario pidió: sin clonar la timeline y sin mover nada suyo.

**Lo que sigue abierto es el texto, y hay que decirlo sin adornos: `escritos: 0` en todas las pasadas.** La herramienta se encuentra —`FindTool("Template")`, `FindToolByID("TextPlus")`— y el valor no llega a Fusion. Medidas en negativo: la propiedad `herramienta.StyledText`, `SetInput` (no existe sobre esa herramienta), `comp.Execute` (`Parse - Unknown object type detected for key:result`) y la relectura por `SetData`/`GetData`. Quedan dos puertas abiertas en el código y **sin medir todavía**, las que toman ruta de archivo en vez de cadena: `comp.RunScript` y `comp.ExecuteFile`. Que `GetData` tampoco devuelva nada apunta a que el guion muere antes de ejecutarse, y entonces ninguna de las tres serviría. **La vía que queda si las seis fallan** es la de AutoSubs: empaquetar la plantilla como `.drb` con el texto resuelto por una macro e importarla con `ImportFolderFromFile`; ellos escriben con `SetInput` porque corren como script de Resolve, que es otro contexto.

Dos correcciones de comportamiento salieron de la misma pasada: **no se devuelve al usuario a la página Deliver** —el render la abre, así que leerla como «donde estaba» se realimenta pasada a pasada— y **se avisa cuando no hay marcas In/Out**, porque una pasada suya empezó en el cabezal (fotograma 8174) con el material empezando en el 7416, los rótulos cayeron exactos setecientos cincuenta fotogramas más tarde y él lo vivió como un fallo de los rótulos.

**Resumen del estado de las dos vías:** la de subtítulos nativos coloca y consigue el fotograma clonando la timeline (P1-21); la de rótulos Text+ coloca al fotograma en la timeline del usuario sin clonar nada, **pero los rótulos salen sin texto**, así que todavía no se le puede ofrecer como forma de entregar. El selector del panel ya existe y marca esa opción *(en pruebas)*.

**Idea guardada, a revisar (pedida por el usuario):** cuando la vía sea el clon, acercarlo a «no se movió nada» con dos llamadas que la API sí tiene y el plugin hoy no usa: `Project.SetCurrentTimeline(clon)` para dejarlo dentro, y `Timeline.SetName()` para **intercambiar los nombres** —primero la original pasa a «X · sin subtítulos», que libera el nombre, y entonces el clon puede llamarse «X»—. Renombrar la timeline del usuario es meter mano en su proyecto: opcional, apagado de fábrica y anunciado. Y antes hay que comprobar qué sobrevive al viaje DRT (etalonaje, Fusion, marcadores, banderas), porque en cuanto el clon pasa a ser «la» timeline ese riesgo deja de estar amortiguado.

