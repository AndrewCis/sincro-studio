# Traspaso integral del proyecto Sincro Studio

Última auditoría del código: **1 de agosto de 2026**  
Versión declarada: `0.0.1`  
Plataforma implementada actual: Windows x64  
Segunda plataforma planificada: macOS Apple Silicon arm64  
Repositorio: `G:\Claude\SincroStudio`

## 1. Propósito del producto

Sincro Studio convierte audio o video en transcripciones y subtítulos profesionales. El usuario puede escoger pista y canal, motor, idioma, reglas de composición, traducción y entregables. El recorrido pretende funcionar con material de una hora o más, conservar el progreso y permitir corregir el resultado sin volver a transcribir.

El producto tiene dos rutas de transcripción:

- **Local privada:** Silero VAD en CPU → Cohere Transcribe en GPU → Qwen3 Forced Aligner en GPU.
- **Azure opcional:** Azure Speech Batch con la cuenta, clave, almacenamiento y coste del usuario.

Ambas rutas terminan en el mismo contrato normalizado y el mismo compositor determinista de subtítulos.

## 2. Lectura honesta del estado

Sincro Studio ya es una aplicación de desarrollo funcional, no sólo un prototipo visual. El núcleo, la cola, el editor, la traducción y gran parte de las integraciones existen. Sin embargo, aún **no es un producto instalable de forma autónoma** ni ha completado la validación del blueprint para un primer lanzamiento.

**No existe todavía una versión de Mac.** MAC-0, la portabilidad estructural, está completa: hay un contrato `cuda/mps/cpu`, ningún componente consulta ya `nvidia-smi` fuera de `platform-core` y la interfaz no ofrece un motor incompatible. Pero nada se ha ejecutado en hardware Apple, MPS no está medido y no hay empaquetado arm64.

macOS Apple Silicon se incorporó como carril temprano de portabilidad, no como una recreación posterior. El plan mantiene Windows como referencia actual, elimina desde ahora nuevos supuestos exclusivos de CUDA/Windows, realiza un spike temprano del shell/Azure/media en un Mac real y porta los modelos a MPS cuando los contratos estén estables. Ver `MACOS_APPLE_SILICON_PLAN.md`.

La diferencia importante es:

- **Funciona en el equipo de desarrollo:** sí, especialmente la ruta local en español.
- **Tiene pruebas automatizadas amplias:** sí.
- **Está validado en todos los idiomas, duraciones y fallos prometidos:** no.
- **Se puede entregar a otra persona sin Node, Python, FFmpeg ni el repositorio:** no.
- **Tiene instalador firmado, actualización y desinstalación:** no.

## 3. Estado por fase del blueprint

| Fase | Estado | Evidencia | Brecha para cerrar la fase |
| --- | --- | --- | --- |
| 0. Banco de pruebas | Parcial | Corte real de 10 min en español y MP4 sintético de 61 min. Métricas de tiempo/VRAM/QA. | Faltan muestras reales 2/60/90 min, referencia humana, comparación Azure real y matriz VAD. La puerta pedía una hora real sin OOM. |
| 1. Núcleo sin interfaz | Muy avanzado | Contratos, ffprobe/FFmpeg, CLI, bloques/checkpoints, SQLite, compositor, QA y exportación. | Completar escenarios de fallo y confirmar reanudación end-to-end al matar el proceso. |
| 2. Azure completo | Implementado, no validado en producción | Configuración segura, Batch, polling, reanudación, coste, normalización y limpieza con pruebas simuladas. | Prueba real con cuenta del usuario, >1 h, cierre/reanudación, caducidad SAS y auditoría de limpieza/coste. |
| 3. Local completo | Implementado, parcialmente validado | VAD/Cohere/Qwen secuenciales, checkpoints, 10 min reales en RTX 3070, gestor de modelos con descarga reanudable y verificación. | Recuperación automática de OOM, 60–90 min reales, comparación contra referencia/Azure. |
| 4. Escritorio | Implementado como build de desarrollo | Electron seguro, React, cola, ajustes, temas, i18n, errores y flujos de entrada. | Onboarding, auditoría completa de teclado/WCAG, pruebas UI/Electron y distribución autónoma. |
| 5. Editor y exportación | Avanzado | Reproductor, waveform, timeline editable, QA, recomposición no destructiva, SRT/TXT/VTT/JSON, TTML/ITT/STL/ASS, pista de audio original, glosario en transcripción y traducción, y proyecto persistente con versiones. | Confianza/silencio mejor integrados, marcar «revisado» (P1-03) y pruebas con proyectos largos reales. |
| 6. Empaquetado y beta | Inicial | Diagnóstico redactado, icono y lanzador local. | Instalador firmado, runtimes incluidos, modelos postinstalación, updater, desinstalación, clean-machine E2E y beta. |

## 4. Funciones implementadas

### 4.1 Entradas

- Selector nativo de uno o varios archivos.
- Arrastrar y soltar archivos sobre la aplicación.
- Inspección con ffprobe: duración, tamaño, contenedor, pistas, códec, idioma, canales, pista predeterminada y **cadencia** del medio, guardada como fracción exacta (24000/1001 no se redondea a 24). Un archivo de sólo audio no tiene cadencia y eso no es un error.
- Selección de pista de audio por ordinal.
- Selección de mezcla completa o canal individual para pistas multicanal.
- Enlace HTTPS público:
  - valida DNS y rechaza localhost, redes privadas/reservadas y credenciales embebidas;
  - limita a un elemento, no playlists;
  - descarga la mejor pista de audio con yt-dlp;
  - limita el archivo a 2 GB;
  - no elude DRM, autenticación ni cifrado.
- Grabación de micrófono con MediaRecorder, escritura por fragmentos y cierre mediante FFmpeg.
- Después de grabar, elección independiente de SRT con tiempo, TXT sin tiempo o ambos.

Límites actuales:

- Un trabajo admite una fuente y una pista/canal; la cola permite muchos archivos.
- No hay importación de carpetas recursiva ni vigilancia automática de carpetas.
- El enlace se convierte en audio local temporal; por eso no se puede devolver un video subtitulado del enlace.
- No existe detección automática de idioma.

### 4.2 Duración, bloques y reanudación

- Solicitudes entre 1 segundo y 24 horas.
- División del intervalo completo en bloques deterministas de 10 minutos.
- Extracción por bloque a WAV PCM s16le, mono, 16 kHz, con `-vn -sn -dn`.
- Checkpoint completo por bloque para las rutas local y Azure.
- En local, checkpoint adicional por fragmento de Cohere y por fragmento de Qwen.
- Huella de reanudación basada en fuente, tamaño, modificación, proveedor, pista, canal, idioma e inicio.
- La cola persistente devuelve un trabajo que quedó `running` a `pending` al iniciar.
- Cancelar detiene el proceso activo y conserva checkpoints ya escritos.

Límites actuales:

- No hay una acción de **Pausar** distinta de cancelar y reanudar.
- El worker local usa fragmentos de voz de 90 s objetivo y 120 s máximo. Desde el 9 de agosto de 2026 **sí** reduce el tamaño tras un OOM de VRAM al transcribir, con límite duro de reintentos; un OOM al alinear no reduce nada, porque la transcripción de ese tamaño ya está completa y reducir invalidaría su checkpoint; el proveedor sí impide iniciar cuando detecta menos de 5.900 MiB de VRAM libre o menos de 3.500 MiB de RAM del sistema.
- La reanudación conserva trabajo terminado, pero falta una prueba de instalación real que mate Electron/Python a mitad de una hora y confirme el recorrido completo.
- No hay preflight de espacio libre ni estimación de temporales antes de empezar.

### 4.3 Motor local

Modelos por defecto, compartidos entre runtime e interfaz:

```text
VAD:            Silero VAD
Transcripción:  CohereLabs/cohere-transcribe-03-2026
Alineación:     Qwen/Qwen3-ForcedAligner-0.6B-hf
```

Comportamiento:

1. Silero ejecuta VAD conservador en CPU.
2. Los intervalos de voz se agrupan y se materializan en fragmentos WAV.
3. El modelo de transcripción se carga en el dispositivo resuelto (`cuda:0`, `mps` o error explícito en CPU), transcribe lote 1 y guarda cada fragmento.
4. Se registra el pico de memoria, se destruye el modelo y se libera la caché del backend.
5. El alineador se carga en el mismo dispositivo, alinea cada palabra y guarda cada fragmento.
6. Qwen se destruye antes de cualquier traducción.
7. La puntuación del texto de Cohere se transfiere a los tokens alineados sólo cuando los tokens léxicos coinciden; no se fuerza si hay discrepancias.

**Los modelos se cargan del disco, sin red y sin credenciales** (D-099, 26 de noviembre de 2026). Los workers de transcripción y traducción se lanzan con `HF_HUB_OFFLINE=1` y sin `HF_TOKEN`. Hasta entonces consultaban Hugging Face en cada carga, y un token de sesión caducado —de los que deja el inicio de sesión con el navegador, con 30 días de vida— tumbó los cinco modelos a la vez: el Hub rechaza ese token incluso en los modelos públicos. **Probado con material real**: 30 s del corte de prueba dieron los mismos 9 cues de D-079 y una traducción con Hy-MT2 1.8B salió bien, las dos con el token caducado todavía en la caché. Cargar sin red se comprobó también sobre la caché que deja **nuestro** descargador, que es la de una instalación. Un modelo ausente falla con `model_not_downloaded` y su nombre; si es el alineador, la transcripción ya hecha se conserva.

Idiomas expuestos porque ambos modelos los comparten:

- Español: `es-EC`, `es-ES`, `es-MX`.
- Inglés: `en-US`.
- Francés: `fr-FR`.
- Alemán: `de-DE`.
- Italiano: `it-IT`.
- Portugués: `pt-BR`.
- Japonés: `ja-JP`.
- Coreano: `ko-KR`.
- Chino mandarín: `zh-CN`.

Compatibilidad del modelo no equivale a validación propia. El español ecuatoriano tiene prueba real documentada y el inglés una primera medición corta sin referencia humana (5 de agosto de 2026; ver §5); el resto de idiomas, ninguna.

### 4.4 Azure Speech

Azure está oculto como opción utilizable hasta configurar y probar la conexión. Admite:

- clave del recurso Azure Speech; o
- Microsoft Entra mediante device-code flow, endpoint personalizado, tenant y client ID.

También requiere una SAS de contenedor temporal. El recorrido:

1. Extrae la pista/canal/rango elegido.
2. Sube el WAV temporal.
3. Crea una Batch Transcription con API `2025-10-15`.
4. Persiste un checkpoint no secreto del trabajo remoto.
5. Consulta con espera progresiva y reanuda el mismo trabajo cuando es compatible.
6. Normaliza palabras, puntuación, confianza, tiempo y coste estimado.
7. Elimina trabajo y blob remotos después de recuperar el resultado o confirmar un fallo terminal.

Seguridad:

- En Windows, clave y SAS van a Credential Manager bajo `SincroStudio.AzureSpeech`.
- El renderer sólo recibe indicadores públicos, nunca secretos.
- El token Entra vive en memoria y se vuelve a solicitar tras reiniciar.
- Diagnósticos y checkpoints redactan queries, tokens y credenciales.

Limitación crítica: las pruebas automatizadas usan dobles del servicio. La cuenta real puede generar coste y debe probarse sólo con autorización expresa.

### 4.5 Modelo común, puntuación y TXT

Cada proveedor devuelve:

- texto;
- palabras con inicio/fin y confianza opcional;
- segmentos con palabras y confianza opcional;
- intervalos de voz opcionales;
- etapas, tiempo, VRAM, coste y metadatos.

El TXT limpio prefiere el texto puntuado de segmentos. Si no existe, usa el texto normalizado o las palabras. La salida termina en salto de línea y no incluye códigos de tiempo.

### 4.6 Compositor y QA

Configuración actual:

- 1–80 caracteres por línea; valor recomendado 42.
- 1–4 líneas por cue; valor recomendado 2.
- 1–7 segundos por cue.
- objetivo 17 caracteres de lectura por segundo, con margen de 1 CPS antes de advertir.
- corte preferente por capacidad, pausa real y puntuación.
- palabra indivisible más larga que el límite permitida completa.
- tiempos ordenados, mínimo 1 ms entre cues y precisión de milisegundos.
- SRT UTF-8 con CRLF.

Advertencias del compositor:

- línea demasiado larga;
- velocidad de lectura;
- duración fuera del rango;
- solapamiento;
- cue vacío;
- cue después del final del medio.

El benchmark también puede contar palabras fuera de intervalos VAD y calcular WER si recibe referencia humana. No inventa WER cuando no existe referencia.

Límites de QA:

- La confianza existe en el contrato, pero todavía no se presenta como una regla integral de baja confianza en el editor.
- “Texto en silencio” se calcula en benchmark, pero no es un diagnóstico semántico ni está completamente integrado en cada cue del editor.
- **Sí hay glosario y sí hay proyecto** desde el 26 de agosto de 2026. El glosario vive en Configuración → General (una línea por término, `de → a`) y se aplica sobre las palabras con sus tiempos antes de componer. El proyecto de revisión se guarda junto a los subtítulos y conserva las ediciones manuales al reabrir; recomponer respeta lo editado a mano en vez de reemplazarlo. Ver D-086, D-087 y D-088.
- El mínimo de 1 ms entre cues se produce literalmente cuando el habla es continua, y el estándar profesional de entrega son ~80 ms (dos fotogramas a 25 fps). Medido sobre la primera muestra real en inglés: 43 de 78 pares consecutivos por debajo, invisibles para el QA propio porque cumplen el contrato. Ver P1-18.

### 4.7 Traducción

La traducción ocurre después de transcribir, alinear y liberar los modelos de ASR. Siempre conserva el original.

Perfiles:

| Perfil | Motor | Selección |
| --- | --- | --- |
| Automático | Hy-MT3 7B int4 o Hy-MT3 1.8B | 7B si hay al menos ~7.500 MiB totales y ~6.000 MiB libres; 1.8B en caso contrario. |
| Calidad | `tencent/Hy-MT3-7B` int4 | Fuerza el modelo grande. |
| Rápido | `tencent/Hy-MT3-1.8B` | Menor consumo. |
| Compatibilidad | `facebook/m2m100_418M` | Pares que no se mandan a Hy-MT3 o elección explícita. |

**Hy-MT3 desde el 30 de noviembre de 2026 (D-106).** Elegido midiendo los cuatro modelos sobre 139 cues reales: traduce el sentido mejor que Hy-MT2, y el 7B de Hy-MT2 cuantizado ponía en cuatro cues el texto de otro. El backend se sigue llamando `hy-mt2` porque nombra el formato del pedido, no el modelo. Admite 102 idiomas, pero se le mandan los 33 de antes. **Al medir salió que el 7B no se usaba desde D-099**: la comprobación de disco tomaba por ausente un modelo al que sólo le faltaban la ficha y `train/`, y el automático traducía con el 1.8B. Arreglado en `workers/shared/hub.py`.

Detalles de integridad:

- Traduce hasta ocho cues por bloque con contexto adyacente.
- Exige JSON con los mismos IDs.
- Si la estructura falla, divide el bloque y reintenta.
- Un cue que queda suelto se traduce **sin contexto**, se limpia y se comprueba; si lo que vuelve no es creíble, el idioma falla con su motivo en vez de entregar frases de otros cues. Con contexto, Hy-MT2 —el 1.8B: el 7B no llegó a cargarse, ver D-106— copiaba o traducía a los vecinos: 542 cues para 139 en una prueba real; sin él, 139 correctos (D-105).
- Guarda checkpoints compatibles con modelo, idiomas y estrategia.
- Recompone traducciones largas dentro del intervalo original.
- Registra modelo, perfil, fallback, tiempo, VRAM y avisos.
- El perfil automático baja de 7B a 1.8B ante OOM, cuantización no disponible **o un 7B que no está descargado** (D-099). Con el perfil de calidad elegido a mano no baja.
- **El modelo de traducción tiene que estar descargado antes de empezar** (D-099). Hasta el 26 de noviembre de 2026 el worker se bajaba solo el que faltara, dentro del trabajo y sin barra; ahora el trabajo no arranca y dice qué descargar, también si la transcripción es de Azure, para no pagar una hora de nube y descubrir al final que no se puede traducir. **Es un cambio de comportamiento** para quien traducía sin haber descargado el modelo.

Medida con Hy-MT3 (D-106), 139 cues reales español→inglés en RTX 3070 con Resolve abierto: Hy-MT3 7B int4, 231 s y 7.379 MiB de pico de la tarjeta; Hy-MT3 1.8B, 151 s y 6.144 MiB.

Prueba real pequeña español→inglés en RTX 3070, con Hy-MT2 (julio de 2026):

- Hy-MT2 7B int4: 6.102 MiB pico; mejor conservación contextual/temporal.
- Hy-MT2 1.8B: 3.452 MiB pico; funcional, con una pérdida menor de tiempo verbal en la muestra.

Límites actuales:

- Un único idioma destino por trabajo.
- La lista amplia de M2M100 expresa compatibilidad técnica, no calidad validada.
- **El glosario del proyecto sí llega al traductor** desde el 26 de agosto de 2026: sus términos se esconden tras una marca antes de traducir y vuelven después, y un cue cuya marca se pierda se traduce otra vez sin marcas (D-087). Verificado con los modelos reales en los dos motores: sin proteger, un nombre propio con forma de palabra común sobrevive entre el 0 % y el 86 % según motor e idioma; con glosario, el 100 %. Lo que sigue faltando: memoria de traducción, traducción por nube y comparación automática con referencia.
- La edición de una traducción terminada no está enlazada bidireccionalmente con el original.

### 4.8 Cola

- SQLite de Node en modo WAL, `synchronous=NORMAL` y foreign keys activas.
- Esquema versión 1 con tabla `queue_items`.
- Hasta 1.000 elementos y 10 MiB máximos por JSON serializado.
- Estados: `pending`, `running`, `paused`, `completed`, `failed`.
- **En el Inicio (D-101) la cola se agrupa por estado**: Esperando (pendientes y en pausa), No terminaron (fallidos) y Terminados (completados, con y sin traducciones caídas). Lo que corre va aparte, en «Ahora mismo». Los pausados y fallidos de la ruta local dicen cuántos bloques tienen guardados (`job:recoverable`, D-100).
- Procesamiento secuencial; un trabajo pesado a la vez.
- Continúa con el siguiente si uno falla.
- Se puede detener la cola; el activo se cancela y lo pendiente permanece.
- Se puede eliminar o editar un elemento cuando la cola no está ejecutándose.
- Cada archivo conserva motor, idioma, pista/canal, traducción, entregables, composición y destino propios.
- Los resultados completados se validan al volver a cargar la cola y se pueden reabrir en el estudio.

Límites actuales:

- Guardar la cola reemplaza su tabla completa dentro de una transacción; no hay historial de operaciones.
- Hay corredor de migraciones con versión de esquema y copia previa desde el 9 de agosto de 2026: el orden es bloqueo de escritura, copia, migración, y si no se llega a migrar la copia se descarta en vez de quedar huérfana. El log estructurado por trabajo existe desde el 10 de agosto de 2026, redactado al escribir y con techo propio.
- No hay prioridad, programación por horario, concurrencia CPU separada ni agrupaciones/proyectos.

### 4.9 Interfaz de escritorio

- React 19 + TypeScript + Vite dentro de Electron.
- Preload con API tipada; `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`.
- Temas claro y oscuro persistidos localmente.
- Interfaz localizada en español, inglés, alemán, francés, italiano, portugués, japonés, coreano y chino.
- El idioma de la interfaz es independiente del audio.
- El campo de idioma conserva la ayuda bilingüe pedida: por ejemplo `Lenguaje / Language` o `Sprache / Language`.
- Selector de motor con los nombres técnicos pequeños de modelos.
- Ajustes avanzados y entregables fuera del recorrido principal para no abrumar.
- Presets generales de exportación y estado “Personalizado” al alterar casillas.
- Vista previa con texto editable que usa el compositor real.
- Progreso por etapas y errores normalizados para quitar envoltorios IPC técnicos.
- El indicador redundante “Motor local listo” fue retirado de la cabecera, y **sigue fuera desde el rediseño** (D-101): la barra enseña el motor sólo cuando falta.
- **Desde el 29 de noviembre de 2026 (D-101) la pantalla principal es el Inicio**: una columna con la cola agrupada por estado, «Ahora mismo» con el trabajo en marcha —bloque, tiempo restante, bloques guardados y, en la barra, velocidad y memoria del motor, todo de D-100 y vacío cuando no se sabe—, «Acaba de terminar» con el resultado, y el aviso de «antes de transcribir» cuando faltan motor o modelos. El asistente de cuatro pasos pasa a «Nuevo proyecto», sin carril.
- **Glosario del proyecto en Configuración › General**: una línea por término, `de → a`, con `→`, `->` o `=>` como separadores (`=` queda fuera a propósito). Se guarda entre sesiones, enseña cuántos términos entendió y qué líneas no, y trae una vista previa en vivo para probar una frase antes de gastar un trabajo. Se aplica **a la transcripción y a la traducción**, con dos significados distintos: allí reemplaza, aquí protege. Un nombre se protege sin cambiarlo escribiéndolo a los dos lados. Ver D-086 y D-087.
- **La versión se lee al pie de Configuración › General**, junto a los dos botones de soporte, y se puede seleccionar y copiar. Sale de `app.getVersion()` por el canal `app:version`, nunca escrita a mano. También viaja en la cabecera del registro exportado y en el informe de diagnóstico, que son los dos archivos que salen de la máquina cuando alguien reporta un fallo. Hasta el 23 de agosto de 2026 no aparecía en ninguna parte y un informe de fallo no se podía atar a una compilación (ver D-081).

Pendiente de producto:

- onboarding del primer uso;
- comprobación visual y por teclado de todo el recorrido;
- auditoría WCAG AA y `prefers-reduced-motion` completa;
- tests automatizados de interacción/render de Electron;
- ayuda integrada más allá de tooltips y documentos externos.

### 4.10 Estudio de revisión

**Desde el 29 de noviembre de 2026 (D-102)** el estudio tiene dos columnas: a la izquierda, oscura en los dos temas, el monitor, la línea de tiempo y las herramientas; a la derecha, entera y con el tema de la aplicación, la hoja de subtítulos. Cada fila se lee a tamaño normal (texto a 16,5 px), dice sus cps y sus caracteres por línea con las cuentas y el perfil del control de calidad, se tiñe con un incumplimiento y lo explica debajo del texto, y dice «edición manual» si alguien la tocó. La barra lleva «Inicio» con texto y el nombre del archivo como título.

Recorrido implementado:

- abre resultados actuales o completados de la cola;
- valida que medio, normalizado y carpeta pertenezcan a un trabajo aprobado;
- sirve el medio mediante `sincro-media://` con token en memoria y soporte de byte ranges;
- genera/cacha waveform de la pista, canal y rango transcritos;
- video con `object-fit: contain`, controles propios y pantalla completa;
- clic en video o espacio alterna reproducción con animación play/pausa;
- barra de progreso compacta e inmutable bajo el video;
- scrub por la barra, waveform o timeline;
- clic en cue busca su tiempo y el botón del cue reproduce/pausa correctamente;
- zoom de timeline con rueda anclado al instante bajo el mouse;
- mover y ampliar/reducir cues con imán configurable y sin solapamientos;
- detectar los cambios de plano del video y imantar los bordes de cue a ellos (P1-15, D-093);
- pistas editoriales por cue —baja confianza y texto sobre silencio—, separadas de los incumplimientos y con un estado propio para «no se pudo medir» (P1-03, D-094);
- traducir a varios idiomas en un mismo trabajo (hasta ocho), con una sola carga del modelo para los que comparten motor, un checkpoint por idioma y un sidecar y una pista por idioma; fallar uno no borra los demás (P1-05, D-095);
- marcar cues como revisados, con la marca guardada en el proyecto, y filtrar y saltar por la revisión;
- texto e IN/OUT editables;
- dividir, unir, repetir, buscar/reemplazar y desplazar todo;
- recomponer caracteres/líneas sin transcribir;
- **reconformar a otra versión del corte**: se elige el medio del corte nuevo, se compara el audio de las dos versiones y los subtítulos —con sus ediciones manuales— se trasladan a su nueva posición sin volver a transcribir. El estudio pasa a reproducir el corte nuevo con su forma de onda, y los subtítulos que no pudieron colocarse quedan enumerados en el panel lateral con el motivo. Ver P1-13 y D-026;
- hasta 100 estados de deshacer/rehacer;
- avisos con medida, límite, explicación y recomendación;
- salida editada SRT, TXT, WebVTT y JSON temporizado, más QA;
- nunca sobrescribe; crea `- editado`, `- editado (2)`, etc.

Límites actuales:

- No hay edición visual de palabras individuales ni ajuste de alineación palabra a palabra.
- No hay estilos ASS/SSA, posicionamiento, color, karaoke o regiones WebVTT.
- No hay diccionario de proyecto ni flujo de “marcar advertencia como revisada”.
- Reconformar descarta el historial de deshacer, a propósito: ese historial guarda tiempos del corte anterior y aplicarlos sobre el nuevo colocaría subtítulos de una versión que ya no existe.
- Los subtítulos huérfanos se enumeran, pero no se pueden recolocar desde el propio resumen: hay que buscarlos en la lista y ajustarlos a mano.
- Las ediciones viven en la sesión hasta guardar; no existe entidad persistente de proyecto con versiones nombradas.

### 4.11 Entregables y exportación

Desde un trabajo:

- SRT;
- TXT limpio;
- ambos;
- copia del medio con subtítulos blandos integrados, cuando la fuente local contiene video.

Desde el estudio también:

- WebVTT;
- JSON temporizado;
- QA de la edición.

**Formatos profesionales** (P1-16, D-081 y D-082), que se piden con una casilla en Configuración › Exportación:

- **TTML 1.0**, **iTT** (el perfil de Apple), **EBU-STL** (binario, con tabla ISO 6937) y **ASS/SSA** sin estilos avanzados.
- Se escriben **a partir del SRT entregado**, de modo que llevan exactamente los mismos cues: el SRT es la única fuente de verdad, y por eso pedirlos exige marcar también el SRT.
- Las casillas que la cadencia no admite salen **apagadas con el motivo escrito**, antes de transcribir: EBU-STL sólo existe a 25 y 30 fps, y el iTT necesita una cadencia que se pueda escribir como código de tiempo.
- **O sale la entrega entera o no sale ninguna**: si un formato falla, se borra todo lo escrito, incluido el SRT. Un juego incompleto parece completo, y ése es el fallo caro.
- Cada uno declara en su cabecera qué subconjunto de la especificación cubre. **Ninguno se ha abierto todavía en una herramienta profesional de verdad**, que es lo que pide la aceptación de P1-16.

**La pista de audio original** (P1-06, D-083), con su casilla en el mismo sitio que el resto. Copia la pista elegida **sin recodificar**, así que el códec original se conserva intacto. Y cuando hay un canal suelto elegido el aviso **cambia**: extraer un canal obliga a rehacer el audio, sale un archivo nuevo en PCM y eso se dice antes, no después. Se puede pedir sola: no sale de la transcripción sino del medio.

Destino:

- junto al archivo fuente, usando exactamente su nombre base; o
- `Documentos\Sincro Studio\Subtítulos\<archivo-fecha>`.

Protecciones:

- busca un nombre libre y agrega `(2)`, `(3)`, etc.;
- copia con exclusión para no sobrescribir;
- comprueba tamaño y fecha del original antes/después;
- si falla una exportación compuesta, elimina sólo los archivos nuevos de esa tentativa;
- para integrar subtítulos usa `-c copy`, conserva streams, metadatos y capítulos;
- MP4/M4V → MP4, MOV → MOV, MKV → MKV y otros contenedores → MKV;
- puede integrar la pista original y una traducción como tracks separados en la misma copia.

No implementado:

- exportar la pista de audio original como entregable separado;
- elegir códec/estilo/fuente de subtítulos quemados;
- quemar subtítulos en imagen (requeriría recodificar video y contradice el recorrido principal);
- múltiples traducciones destino en un solo trabajo/archivo;
- un archivo MKS/TTML/IMSC o paquete multilingüe dedicado.

### 4.12 Integraciones NLE

Arquitectura:

- panel delgado dentro del NLE;
- detecta secuencia/timeline y pistas;
- recomienda diálogo por nombres como VO, Narración, Boom, Lav o Mic;
- evita recomendar música, SFX, foley y ambiente;
- guarda estados, aísla las pistas elegidas, renderiza WAV y restaura la mezcla en `finally`;
- habla con Sincro Studio por HTTP sólo en `127.0.0.1` con token aleatorio de sesión;
- captura el cabezal, transcribe desde ese offset, crea `*.aligned.srt` e importa el SRT al proyecto.

DaVinci Resolve Studio:

- plugin Workflow Integration instalable con script; **requiere DaVinci Resolve Studio**, no la versión gratuita;
- panel compacto y oscuro, en una ventana normal de Electron;
- **no se recarga a mitad de un trabajo**: releer el contexto al recuperar el foco reactivaba el botón, borraba el mensaje —incluido el error que explicaba un fallo— y podía cambiar las pistas marcadas mientras se usaban (ver D-062);
- **devuelve la página Deliver como estaba**, preset incluido: carga «Audio Only» para el WAV y al terminar recarga los ajustes del usuario desde un preset temporal, porque no hay API que lea el preset actual (ver D-062);
- escribe su propio registro en `%APPDATA%\Sincro Studio\logs\resolve-plugin.log`, redactado, porque Resolve no muestra la salida del plugin en ninguna parte (ver D-037);
- **transcribe el tramo In→Out** cuando hay marcas, y del cabezal al final cuando no las hay; el panel dice cuál de los dos va a usar y cuánto dura (ver D-038);
- **arranca sólo el motor**, no la aplicación entera: con la ruta que el instalador dejó en `engine.json` lanza el ejecutable con `--nle-engine`, que levanta puente, cola e IPC **sin crear ninguna ventana** y deja únicamente un icono en la bandeja; el motor se apaga al cerrarse Resolve, esperando antes a que termine el trabajo en curso (invariante 10), y una sola instancia manda: abrir la aplicación completa con el motor vivo muestra la ventana de ese mismo proceso. Sin `engine.json` lo pide a mano en vez de inventarse una ruta, y un `engine.json` ilegible **queda registrado** en vez de fallar en silencio, que es lo que llevaba días pasando con el BOM de PowerShell (ver D-052 D1/D2 y D-053);
- **coloca los cues en la pista de subtítulos**, y está medido sobre Resolve Studio 20.2.1: la pista pasó de 481 a 497 elementos en una sola llamada. La afirmación anterior de este documento —«la API no permite colocarlos desde un plugin»— era falsa; lo que la API no permite es *elegir* dónde caen. `AppendToTimeline` ignora `trackIndex` y `recordFrame` para un clip de subtítulo, así que la posición se consigue con el SRT **relativo** y, si aun así cae mal, desplazando el propio archivo y reintentando (ver D-039);
- **coloca sobre la pista 1 aunque tenga trabajo del usuario**, porque es la única que Resolve usa y exigirla vacía equivalía a no colocar nunca en un proyecto real. Lo que lo hace seguro no es la pista vacía sino poder deshacerlo: se toma una foto por identidad (`GetUniqueId`) antes de colocar, y lo que se mide y lo que se retira son **sólo los cues que aparecieron** (ver D-041);
- **pasa por la misma guarda que la aplicación**: motor, modelos y, si se pide, traducción, antes de empezar. Hasta el 26 de noviembre de 2026 no pasaba —la guarda vivía en el canal de la interfaz y el puente llama directo a `executeDesktopJob`— y un trabajo del panel sin modelos moría dentro del worker. Y un error le llega al panel **como texto, sin la etiqueta `[sincro:…]`**, que hasta entonces se veía en pantalla (ver D-099);
- **comprueba que la aplicación abierta sea suficientemente nueva** antes de renderizar nada, comparando `contract` de `/v1/status` con lo que el plugin necesita; una aplicación anterior se dice en una frase en vez de degradar en silencio hasta un resultado incorrecto (ver D-042);
- **no escribe las marcas In/Out para colocar**, pero **colocar las borra** —lo hace Resolve, no el plugin— y por eso las devuelve al terminar: escribe exactamente las que había, sólo cuando ya no están, y lo verifica releyendo. `ClearMarkInOut` no se usa nunca. Perderlas encadenaba el desastre entero: sin marcas la pasada siguiente renderiza la timeline completa y transcribe un trozo que nadie pidió (ver D-044 y D-046);
- **el motor local se instala desde la aplicación**, en Configuración › Modelos: descarga un CPython autónomo, sus componentes y la variante de PyTorch que admita la tarjeta, con progreso real y cancelación. Antes las funciones existían y **no las llamaba nadie**, y el mensaje de error mandaba a esa pestaña, donde no había nada que lo instalara (ver D-076). **Verificado de punta a punta con la red de verdad el 21 de agosto de 2026** (`pnpm verify:engine`, D-078): 3 min 33 s, 3,80 GB en disco, variante `cu130` sin descartar ninguna, y `torch.cuda.is_available()` en `True`, que es lo único que demuestra que la tarjeta se usa. Esa pasada cazó el fallo que ningún doble veía: la ruta del intérprete se adivinaba por convención y apuntaba a un `.venv` inexistente, así que el botón habría muerto en la primera llamada a pip. **Sigue sin probarse** con conexión lenta o cortada, en un equipo sin tarjeta NVIDIA y con un controlador viejo que obligue a bajar a `cu118`. Al terminar de instalar **se importa PyTorch de verdad y se le pregunta por la tarjeta**, en vez de dar por bueno lo que `find_spec` encuentra sin cargar ninguna DLL: eso caza pip a medias, una variante de CUDA que no habla con el controlador, y el redistribuible de Visual C++ ausente —que no viene con Windows y que en un equipo de desarrollo lleva años puesto por otra herramienta— (ver D-079);
- **el modelo de transcripción es un repositorio restringido de Hugging Face**, así que hay un campo de token en Configuración › Modelos, guardado en Credential Manager como el de Azure y que **nunca vuelve al renderer**: la interfaz sólo recibe si hay uno o no. Antes la descarga era siempre anónima y no había dónde poner una credencial, de modo que **nadie que instalara la aplicación podía transcribir**. El 401 llega al primer archivo de pesos —la revisión y el listado sí contestan sin credencial—, así que se explica como lo que es en vez de como un fallo de red (ver D-080). **Ese token sólo sirve para descargar**: los workers no lo reciben y cargan sin red (D-099). Con un token guardado y rechazado, el mensaje nombra las dos causas —caducó o se revocó, o la cuenta no aceptó las condiciones— en vez de pedir que se pegue uno; y un token de sesión (`hf_oauth_…`) se rechaza al pegarlo diciendo que caduca a los 30 días;
- **y una instalación puede transcribir, medido y no supuesto** (`pnpm verify:installed`, D-079): con la disposición empaquetada, el motor descargado y el `worker.py` del paquete, 30 s de audio dieron 9 cues en 61 s. **Corregido el 26 de noviembre de 2026 (D-099): la medición tomaba prestada la caché de desarrollo con el token del desarrollador dentro, y una instalación de verdad no lo tiene.** Sin token, cargar Cohere daba «gated repo» con los pesos en disco, así que ninguna instalación limpia podía transcribir. D-099 lo arregla —los workers cargan sin red— y `verify:installed` ya no presta el token; **un instalador construido antes de D-099 sigue fallando**. Hasta el 23 de agosto de 2026 no podía: el intérprete y el script del worker se resolvían contra `process.cwd()`, que sólo cuadra ejecutando desde el repositorio;
- **el plugin se instala desde la aplicación**, en Configuración › General. Antes no viajaba en el paquete —ni sus módulos ni su instalador— así que la integración con Resolve era inalcanzable para quien no tuviera el repositorio. No se instala durante la instalación de Sincro Studio a propósito: el script exige el SDK de Resolve y reventaría en un equipo sin Resolve (ver D-075);
- **hay una segunda vía de colocación, «Rótulos Text+», y está a medias.** Se elige en el panel. Cada cue va como un título de Fusion en una pista de vídeo **nueva** llamada `Sincro · Rótulos`, sin clonar la timeline y sin mover nada del usuario. Lo que está **medido en máquina**: la colocación cae en el fotograma pedido con desvío cero, no ripplea, no toca ninguna otra pista, y el primer rótulo de cada pasada actúa de sonda —si se desvía, se retira todo y se para—. Lo que **todavía no funciona**: escribirle el texto a cada rótulo. Ninguna de las seis vías probadas —propiedad, `SetInput`, y guion por `Execute`/`RunScript`/`ExecuteFile`— ha conseguido que el texto llegue a Fusion desde el Workflow Integration. Los rótulos salen colocados y vacíos. Motor en `plugins/shared/nle-rotulos.cjs`, 19 pruebas en `tests/resolve-rotulos.test.ts`, decisiones D-070 a D-073;
- **no devuelve al usuario a la página Deliver.** El render la abre para sacar el audio, así que «la página que tenía» venía contaminada y cada pasada le dejaba en la pantalla de exportar, con sus subtítulos recién puestos en una timeline que no estaba viendo. Deliver se trata como paso interno y no se restaura; cualquier otra página suya sí (ver D-073);
- **avisa cuando no hay marcas In/Out.** Sin ellas el tramo arranca en el cabezal, así que los rótulos aparecen más tarde de lo esperado y lo anterior no se transcribe. Pasó en una sesión real y se leyó como un fallo de los rótulos cuando habían caído exactos (ver D-073);
- el rótulo del botón sale del contexto —«el tramo In→Out» o «desde el cabezal»— y el contexto se relee al recuperar el foco, porque las marcas se ponen en Resolve y no en el panel;
- **pregunta antes de bajar la precisión** en vez de contarlo al terminar: el puente responde con el mismo cálculo que la aplicación y el panel ofrece continuar con la reducida, insistir con la pedida o cancelar sin tocar nada. Sólo pregunta cuando de verdad hay algo que decidir (ver D-047);
- al terminar **dice que terminó** —«Transcripción completada · N subtítulos»— y el botón pasa a «Transcribir otra vez»: antes la pantalla final era indistinguible de la inicial y parecía que faltaba algo (ver D-048);
- **no puede elegir en qué fotograma caen, y eso está cerrado midiendo** (D-045): `AppendToTimeline` los pega al final de la timeline —`finDeLaPista: 273714` frente a `finDeLaTimeline: 287315`, inserción en `287316`— y las cinco palancas posibles se descartaron una a una. Tampoco escribe el cabezal: no movía el punto de inserción y borraba las marcas del usuario;
- cuando caen **detrás de todo el contenido** los deja puestos y dice cómo moverlos en cuatro teclas (seleccionar, `Ctrl+X`, cabezal al punto In, `Ctrl+V`); si cayeran dentro del montaje los retira, porque ahí sí estorban;
- **el clon toma el nombre de la timeline original y ésta pasa a «… · respaldo AAAA-MM-DD HH-MM», guardada en la carpeta «Respaldos de timelines» del Media Pool** (D-060): para el usuario, su timeline es la que acabó subtitulada. El orden importa —`SetName` exige nombre único— y si el clon no puede tomar el nombre, el cambio se deshace entero;
- **al terminar el clonado deja al usuario dentro del clon**, y antes de limpiar vuelve a poner la original como secuencia activa: importar el clon la cambia, y con otra activa `DeleteClips` devuelve `false` sin borrar nada (ver D-059);
- **cuando los cues caen al final —lo inevitable con esta API— clona la timeline por archivo con los cues ya en su sitio** (D-050/D-051): exporta el DRT, mueve los `<Start>` dentro del ZIP con `nle-drt.cjs` (todo o nada), importa el clon, lo verifica por la API y sólo entonces limpia el original, que queda de respaldo. El panel anuncia la timeline nueva por su nombre;
- **coloca desde la página Edit y, si el bloque cae tarde, prueba una vez la palanca del cabezal** —el experimento de D-049: las mediciones de D-045 eran todas desde Deliver—; el cabezal se verifica releyendo y se devuelve en el `finally`, y en la misma pasada se exportan muestras DRT/FCPXML de la timeline para la Ruta B de P1-21;
- si no puede confirmar dónde cayó, **no retira nada** y lo dice: podrían estar bien, y borrarlos sería tocar el montaje del usuario;
- **lleva las opciones de subtítulos dentro del panel** —caracteres por línea, líneas por cue y separación mínima, plegadas para no engordarlo— y viajan por el contrato 4 del puente al **mismo compositor** que usa la aplicación (invariante 4); un valor fuera de rango no se recorta en silencio: se queda fuera de la petición y manda el de fábrica, porque recortarlo daría subtítulos que nadie pidió (ver D-052 E);
- **la ventana se ajusta al contenido en las dos direcciones.** Mide la caja del `<main>` y no `scrollHeight`, que nunca baja de lo que mide la ventana y por eso la primera versión crecía y no encogía nunca; la lista de pistas es la única zona con desplazamiento propio, para que veinte pistas de audio no estiren la ventana fuera de la pantalla;
- **tres momentos desde el 29 de noviembre de 2026 (D-103)**: antes de pulsar (ficha, tres garantías, pistas, configuración, traducir), mientras corre (tiempo restante, bloque, velocidad y memoria del motor —sólo cuando llegan—, configuración de sólo lectura y **Detener**) y terminado (cuántos y dónde quedaron, traducciones, puntos para revisar, el archivo). **Traduce** y **se puede detener** por el contrato 5 del puente, probados con el motor real (D-104), y el panel visto dentro de Resolve Studio en sus tres estados, con una transcripción real colocada en su sitio. Lo que la maqueta tenía y sería falso desde Resolve —«puedes cerrar, sigue donde quedó», «Abrir la app», «Revisar en Sincro Studio»— no se pintó; ver D-103;
- sin la aplicación de escritorio abierta el panel lo dice y se desactiva: **nunca simula datos ni transcripciones**;
- ejercido de verdad por `tests/resolve-plugin-harness.test.ts`, que arranca el plugin con Electron sustituyendo sólo el módulo nativo de Resolve, y por `tests/resolve-placement.test.ts`, que ejecuta el motor de colocación completo contra un Resolve simulado con las **seis** hipótesis de inserción medidas, y por `tests/nle-drt.test.ts`, que hace la cirugía del DRT de ida y vuelta sobre archivos con la estructura real.

Premiere Pro:

- UXP Manifest v5 para 25.6+; objetivo local Premiere 2026;
- bundle preparable por script;
- importa al bin activo;
- validación estática, porque UXP Developer Tool no está instalado en el equipo auditado.

Límite externo, **hoy sólo de Premiere**: su API UXP permite importar el SRT al bin pero no crear programáticamente los cues de una pista de captions, y eso no debe prometerse hasta que exponga una API compatible. En Resolve el límite es otro y está medido: los cues se crean sin problema, lo que no se puede es elegir el fotograma, y de ahí sale el clon de la timeline.

### 4.13 Precisión del motor local

Con cuántos bits carga el motor los pesos de transcripción es un **parámetro del trabajo**, no del programa: dos elementos de la misma cola pueden llevar decisiones distintas, y al reanudar uno viejo manda la que se guardó con él.

| precisión | requisito | pico medido | `generate()` 120 s | divergencia |
| --- | --- | --- | --- | --- |
| float16 (fábrica) | 5.900 MiB | 4.371 MiB | 2,88 s | — |
| int8 | 3.700 MiB | 2.667 MiB | 3,80 s | 0,42 % |
| nf4 (4 bits) | 2.900 MiB | 1.835 MiB | 1,09 s | 0,34 % |

**4 bits es más rápido, no más lento.** Medido el 16 de agosto de 2026 en una RTX 3070 con Resolve abierto, sobre audio real. Sobre 24 minutos de material: 31,0 s en float16 frente a 15,0 s en nf4. 8 bits es la más lenta de las tres y por eso la interfaz no la ofrece; sólo se llega a ella con `--precision` desde la CLI.

**El requisito y el pico medido deciden cosas distintas** (D-040): por debajo del pico medido el motor se detiene; entre el pico y el requisito arranca y avisa de que puede ir más lento. Antes se usaba el requisito como puerta de entrada y eso bloqueaba trabajos que funcionan.

**Nunca se degrada en silencio.** Bajar la precisión ante falta de memoria exige permiso explícito, y lo que se transcriba con la reducida queda anotado fragmento a fragmento en el resultado y en el `.qa.json`.

**Sin WER.** El 0,34 % es divergencia respecto a float16 —no error frente a una referencia humana, que este repositorio no tiene—. Y el suelo de evidencia sale de una sola tarjeta con controlador WDDM, cuyo desalojo de memoria a la RAM del equipo es lo que da el margen.

### 4.14 Perfiles de control de calidad y reporte exportable

Un **perfil** declara los límites de entrega —caracteres por línea, líneas por cue, duración, velocidad de lectura y separación— y **una severidad por código**: incumplimiento, consejo o apagado. Hay tres de fábrica y el usuario puede duplicar uno para editarlo; los suyos persisten en `%APPDATA%\Sincro Studio\qc-profiles.json`.

**Un perfil mide y no recompone** (D-034). Cambiar de perfil revalida al vuelo y vuelve a marcar; no reescribe ni un cue. Recomponer hacia un perfil es una acción aparte y explícita.

El reporte identifica cada incidencia con el cue, su entrada y salida, el texto, la medida, el límite y la severidad **bajo el perfil aplicado**, todo como números y no incrustado en una frase. Declara además lo que **no** comprobó: los códigos que el perfil apagó y los que no se pudieron medir por falta de duración del medio o de cadencia.

Se exporta en **CSV, JSON y PDF** desde la aplicación, y en CSV y JSON desde la CLI:

```powershell
pnpm exec tsx apps/cli/src/index.ts qc "entrega.srt" --profile factory-strict --format both
```

La CLI **no emite PDF** y lo dice en su ayuda: el PDF se genera con `printToPDF` sobre una ventana oculta de Electron, porque las fuentes base del formato PDF no tienen japonés, coreano ni chino.

Los perfiles de fábrica se nombran por sus límites y **ninguno reproduce la norma de una plataforma concreta**; hay que contrastarlos con la hoja de especificación del cliente antes de fiarse de ellos para una entrega.

### 4.15 CLI y banco de pruebas

Comandos:

```powershell
pnpm preflight
pnpm inspect -- "D:\medio.mp4"
pnpm benchmark -- "D:\medio.mp4" --track 0 --chars 42
pnpm recompose -- "artifacts\trabajo\local.normalized.json" --chars 37
pnpm demo
pnpm exec tsx apps/cli/src/index.ts qc "entrega.srt" --profile factory-default
```

- `preflight`: runtimes, binarios, GPU y presencia de configuración.
- `inspect`: medio y pistas.
- `benchmark`: proveedor local por defecto; puede usar Azure mediante variables de entorno y `--providers azure,local`.
- `recompose`: crea otra composición desde normalizado.
- `demo`: resultados deterministas sin servicios/modelos.
- `qc`: mide un SRT o un normalizado contra un perfil y escribe el reporte en CSV y JSON. Sin PDF, por lo dicho en 4.13.

Artefactos habituales de un trabajo:

```text
local.normalized.json / azure.normalized.json
local.srt / azure.srt
local.txt / azure.txt
local.<idioma>.srt / azure.<idioma>.srt
local.<idioma>.txt / azure.<idioma>.txt
local.qa.json / azure.qa.json
benchmark.json
benchmark.md
run.json
```

## 5. Evidencia disponible

### Material real

Corte autorizado en español ecuatoriano, primeros 10 minutos:

- pista AAC estéreo a 48 kHz;
- WAV verificado PCM s16le mono/16 kHz y 600 s;
- 48 intervalos VAD y 8 fragmentos;
- 1.422 palabras y 139 cues puntuados;
- 59,0 s de extremo a extremo;
- pico de 4.614 MiB de VRAM;
- 0 solapamientos;
- 0 palabras fuera de VAD;
- 52 avisos de velocidad de lectura;
- WER no medido por falta de transcripción humana.

### Inglés real, primera medición — 5 de agosto de 2026

Charla divulgativa en inglés estadounidense, un hablante, audio de estudio. Material de terceros
usado sólo como prueba interna. Dos cortes (90 s y 300 s) con la CLI de benchmark; artefactos en
`artifacts/prueba-ingles-01` y `artifacts/prueba-ingles-02`:

- muestra larga: 8,35× tiempo real, pico 4.972 MiB, 79 cues, 1.042 palabras;
- 0 palabras fuera de VAD en ambas muestras;
- ~1 % de error de palabra en revisión manual parcial, con la puntuación como defecto dominante
  —coherente con la transferencia segura de puntuación—;
- WER no medido por falta de referencia humana; sin audio difícil todavía.

Detalle completo en `TESTING_AND_VALIDATION.md`.

### Duración sintética

Existe un E2E que genera/inspecciona un MP4 de 61 minutos y extrae correctamente el último bloque. Valida offsets y mecánica multimedia, no calidad ASR ni estabilidad de una inferencia real de una hora.

### Automatización

En la verificación del 2 de agosto de 2026 pasaron **164 pruebas TypeScript y 33 pruebas Python**. Cubren compositor, media, mux, cola, contratos, Azure simulado, local/translator JSONL, enlaces, estudio, diagnósticos y plugins. El conteo definitivo debe tomarse de la salida de `pnpm test` y `pnpm test:python`, no de documentos históricos.

## 6. Seguridad y privacidad

Protecciones presentes:

- renderer aislado y sandboxed;
- IPC tipado con validación en main;
- allowlists para medios, artefactos y carpetas que el renderer puede abrir;
- protocolo de preview con tokens sólo en memoria;
- permisos de Electron limitados a micrófono de orígenes locales confiables;
- enlaces externos limitados a HTTPS de Microsoft para el flujo Azure;
- URL remota protegida contra SSRF básico por protocolo, DNS y rangos privados;
- puente NLE limitado a loopback y token aleatorio;
- secretos Azure fuera de SQLite, renderer y resultados;
- diagnóstico con redacción recursiva;
- modelos locales y cachés ignorados por Git.

Trabajo de endurecimiento pendiente:

- revisión de Content Security Policy y dependencias antes de release;
- ACL explícita del archivo `nle-bridge.json` y temporales sensibles;
- threat model y auditoría de rutas/symlinks;
- escaneo de dependencias/SBOM/licencias;
- firma del ejecutable/instalador;
- política de retención y botón claro para borrar cachés, trabajos y grabaciones;
- pruebas de URLs hostiles, redirects encadenados y DNS rebinding;
- consentimiento/aviso legal consolidado para descargas y Azure.

No existe telemetría, subida de diagnósticos ni crash reporting automático en el código auditado.

## 7. Persistencia y rutas

```text
%APPDATA%\Sincro Studio\sincro-studio.sqlite
%APPDATA%\Sincro Studio\jobs\
%APPDATA%\Sincro Studio\artifacts\
%APPDATA%\Sincro Studio\recordings\
%APPDATA%\Sincro Studio\link-cache\
%APPDATA%\Sincro Studio\studio-cache\
%APPDATA%\Sincro Studio\nle-bridge.json
%APPDATA%\Sincro Studio\azure-settings.bin
Documentos\Sincro Studio\Subtítulos\
G:\Claude\SincroStudio\workers\local-asr\.cache\huggingface\
```

No cambiar estas ubicaciones sin migración y documentación. No borrar datos del usuario durante pruebas ordinarias.

## 8. Dependencias y licencias relevantes

- Electron 43, React 19, Vite 8, TypeScript 5.8, Node 22+.
- Python 3.12, PyTorch 2.10, torchaudio 2.10, Transformers 5.x, Accelerate, bitsandbytes 0.50, Silero VAD, soundfile/librosa y yt-dlp.
- Inventario completo verificado el 1 de agosto de 2026 en `MODEL_AND_BINARY_LICENSES.md`: los cinco modelos permiten uso comercial y redistribución (Apache 2.0 × 3, MIT × 2). El FFmpeg incluido, en cambio, es GPL-3.0 y debe sustituirse antes de vender (P0-09).
- Hy-MT3 figura como Apache 2.0 —comprobado en su README y en su `LICENSE.txt` (D-106)— y M2M100 como MIT según la documentación ya auditada.
- Cohere Transcribe es gated en Hugging Face: cada instalación debe aceptar sus condiciones y disponer de acceso.
- Antes de distribuir, generar un inventario de licencias completo. No asumir que el permiso de descarga de un modelo equivale automáticamente a permiso de redistribución dentro del instalador.
- Si el producto se vende, hace falta una respuesta más: si los términos de cada modelo permiten **uso comercial**, tanto del usuario final como del producto que los orquesta. Es distinto de la redistribución y condiciona el precio y el empaquetado. Ver P0-08 en `STATUS_AND_BACKLOG.md`.

## 9. Bloqueadores para llamar al programa “beta distribuible”

1. ~~El repositorio no tiene commit base.~~ Resuelto: `baseline-0.0.1`, 1 de agosto de 2026.
2. `Sincro Studio.exe` es sólo un lanzador dependiente del árbol de desarrollo.
3. No hay instalador, firma, updater ni desinstalación.
4. No se empaquetan Python, CUDA runtime apropiado, FFmpeg/ffprobe, yt-dlp ni dependencias/modelos.
5. ~~No hay gestor de descarga/verificación/espacio/limpieza de modelos.~~ Resuelto el 2 de agosto de 2026: `packages/model-core` y Configuración → Modelos. Queda decidir el origen de descarga, que es configuración y no código.
6. No hay prueba clean-machine sin herramientas de desarrollo.
7. Faltan inferencias reales de 60/90 min y recuperación forzada.
8. Azure no tiene E2E real autorizado.
9. El español tiene validación ASR real y el inglés sólo una primera medición corta sin referencia humana; los otros siete idiomas, ninguna. La traducción tiene una muestra pequeña.
10. Falta la auditoría de accesibilidad y seguridad de release.
11. Si además se pretende vender: el FFmpeg incluido es GPL-3.0 y debe recompilarse como LGPL (P0-09), y no existe subsistema de licenciamiento (P1-17). Las licencias de los modelos ya no bloquean. macOS, la plataforma del posicionamiento comercial, aún no se ha ejecutado en hardware real.

El backlog accionable y sus criterios están en `STATUS_AND_BACKLOG.md`.
