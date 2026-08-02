# Blueprint de producto: aplicación de transcripción y subtitulado

## 1. Resultado que vamos a construir

Una aplicación de escritorio, inicialmente para Windows, que permita arrastrar un archivo de audio o video, elegir la pista de audio, transcribirla y obtener subtítulos SRT precisos sin recodificar el video.

Tendrá dos motores intercambiables:

- **Azure Speech — recomendado:** máxima sencillez y precisión, coste estimado antes de comenzar y tiempos por palabra proporcionados por Azure.
- **Local privado:** Silero VAD → Cohere Transcribe → Qwen3 Forced Aligner, procesado en la RTX 3070 sin enviar el audio a servicios externos.

El programa estará orientado a grabaciones en español, de un solo hablante y de una hora o más. No será sólo un conversor: incluirá cola reanudable, revisión sincronizada, corrección rápida y exportación profesional.

Nombre de trabajo: **Sincro Studio**. El nombre y la identidad final pueden decidirse antes de diseñar el instalador.

## 2. Principios del producto

1. **Un resultado correcto en pocos clics.** La configuración recomendada debe venir seleccionada.
2. **Sin recodificar el video.** El video nunca se decodifica ni vuelve a comprimirse. Sólo se lee o extrae la pista de audio elegida.
3. **Privacidad explícita.** La interfaz debe decir con claridad si el audio permanece local o se envía a Azure.
4. **Trabajos recuperables.** Cerrar el programa, perder internet o cancelar no debe obligar a empezar desde cero.
5. **Subtítulos legibles, no sólo timestamps.** El SRT debe respetar duración, longitud, saltos de línea y ausencia de solapamientos.
6. **Nada de correcciones inventadas.** No se usará un LLM para reescribir automáticamente la transcripción. Las correcciones editoriales serán trazables y reversibles.
7. **Errores comprensibles.** Cada fallo debe indicar qué ocurrió y cómo resolverlo.

## 3. Qué se reutiliza de `G:\Claude\Downloaders`

### Reutilización directa o adaptada

| Componente existente | Qué aporta al programa nuevo |
| --- | --- |
| `media-track-splitter/public/media-core.mjs` | Inspección de contenedores, selección de pista, nombres seguros, copia de paquetes sin recodificación y verificación del archivo resultante. |
| `media-track-splitter/public/app.js` | Patrones de arrastrar/soltar, cancelación, progreso por etapas y elección de carpeta. |
| `media-track-splitter/tests/core.test.mjs` | Base de pruebas para garantizar que el códec original no cambia y que la salida tiene la pista correcta. |
| `course-media-engine/core/job-store.js` | Concepto de cola persistente, transacciones serializadas y recuperación de trabajos. |
| `course-media-engine/offscreen/processor.js` | Patrón de un único proceso multimedia pesado, progreso granular, límites y diagnósticos. |
| Diseño claro/oscuro de Course Media Engine | Base editorial cálida que puede evolucionar hacia un estudio de subtitulado de escritorio. |

### Lo que no se reutiliza

- Descarga de HLS, lógica de proveedores, scraping de plataformas y permisos de extensiones.
- Procesamiento enteramente en memoria para archivos grandes.
- Almacenamiento en `chrome.storage.local` como implementación final; la aplicación de escritorio usará SQLite.
- La interfaz estrecha de popup. Se mantendrá su lenguaje visual, pero se diseñará una interfaz de escritorio.

### Decisión multimedia

La separación sin recodificación seguirá disponible como función opcional. Para transcribir, FFmpeg leerá únicamente la pista de audio seleccionada y producirá PCM mono a 16 kHz por fragmentos. Esto decodifica el audio porque los modelos lo necesitan, pero **no decodifica ni recodifica el video**.

## 4. Arquitectura propuesta

```mermaid
flowchart LR
    UI["Interfaz React + TypeScript"] --> ORQ["Orquestador Electron/Node"]
    ORQ --> MEDIA["Media Core: Mediabunny + FFmpeg/ffprobe"]
    ORQ --> DB["SQLite: trabajos, fragmentos y ajustes"]
    ORQ --> AZ["Proveedor Azure Speech"]
    ORQ --> PY["Worker local Python por JSONL"]
    PY --> VAD["Silero VAD en CPU"]
    PY --> CO["Cohere Transcribe en GPU"]
    PY --> QW["Qwen Forced Aligner en GPU"]
    AZ --> NORM["Modelo común de palabras y segmentos"]
    QW --> NORM
    NORM --> SRT["Compositor y validador SRT"]
    SRT --> EDIT["Editor sincronizado"]
    EDIT --> EXPORT["SRT · VTT · TXT · JSON"]
```

### Stack

- **Shell de escritorio:** Electron.
- **Interfaz:** React, TypeScript y Vite.
- **Estado visual:** Zustand o Redux Toolkit; la cola persistente no dependerá del estado de React.
- **Orquestación:** Node.js con procesos hijos controlados.
- **Inferencia local:** Python, PyTorch, Transformers, Silero VAD y `qwen-asr`.
- **Multimedia:** FFmpeg/ffprobe empacados como sidecars y el núcleo Mediabunny ya validado.
- **Persistencia:** SQLite con migraciones de esquema.
- **Comunicación con Python:** mensajes JSON Lines por entrada/salida estándar; no se abrirá un servidor accesible en red.
- **Secretos:** Windows Credential Manager. La clave de Azure nunca se guardará en SQLite ni en logs.
- **Empaquetado:** instalador Windows x64 firmado; modelos locales descargables después de instalar.

Electron se elige porque permite reutilizar el código JavaScript existente y simplifica la integración con archivos, FFmpeg y procesos Python. El tamaño adicional de Electron es poco relevante frente a los varios gigabytes de los modelos.

## 5. Pipeline de ejecución de un trabajo

### 5.1 Preflight

1. Calcular huella del archivo y crear el trabajo persistente.
2. Comprobar permisos de lectura/escritura y espacio libre.
3. Ejecutar `ffprobe` y mostrar duración, pistas, códec, idioma y canales.
4. Elegir automáticamente la pista de audio predeterminada, permitiendo cambiarla.
5. Validar el motor:
   - Azure: clave, región, conectividad y coste estimado.
   - Local: CUDA, VRAM, modelos instalados y aceptación de la licencia de Cohere.
6. Guardar todas las decisiones antes de iniciar.

### 5.2 Preparación del audio

1. Leer exclusivamente la pista seleccionada con `-map 0:a:n -vn`.
2. Para exportar la pista original: copiar paquetes con `-c:a copy` o mediante Media Core.
3. Para transcripción: decodificar por flujo a mono, 16 kHz, sin crear un WAV gigante cuando no sea necesario.
4. Crear una forma de onda de baja resolución para la interfaz.
5. Conservar una tabla exacta entre tiempo original y tiempo de cada fragmento.

### 5.3 Ruta Azure

1. Presentar coste estimado: duración facturable × tarifa configurada.
2. Enviar el audio a Batch Transcription, con idioma `es-EC` por defecto y alternativa `es-ES`/`es-MX`.
3. Solicitar puntuación, marcas por palabra y diarización desactivada para un único hablante.
4. Persistir el identificador remoto y consultar el estado con espera progresiva.
5. Descargar el resultado bruto y convertirlo al modelo interno.
6. Reanudar desde el identificador remoto si se cierra la aplicación.
7. Borrar el blob temporal remoto según la política seleccionada y confirmar su eliminación.

Azure no necesita Qwen: utilizar otro alineador sobre tiempos ya generados añade complejidad sin corregir el texto.

### 5.4 Ruta local

1. Ejecutar Silero VAD en CPU con configuración conservadora y márgenes al principio/final de cada intervención.
2. Agrupar voz en fragmentos de 60–120 segundos; nunca superar cinco minutos.
3. Cargar Cohere en GPU con lote 1 y FP16/BF16.
4. Transcribir cada fragmento en español y guardar inmediatamente texto, offset y checksum.
5. Descargar Cohere de GPU y liberar caché de CUDA.
6. Cargar Qwen3 Forced Aligner y alinear el texto de cada fragmento con su audio.
7. Convertir los tiempos locales a tiempos absolutos.
8. Descargar Qwen y finalizar el trabajo.

Si Cohere no cabe con margen suficiente en 8 GB, el programa reducirá automáticamente el fragmento; después ofrecerá cuantización u offload parcial a RAM como alternativas. Nunca cargará Cohere y Qwen simultáneamente en la RTX 3070.

### 5.5 Composición de subtítulos

El compositor será común a ambos motores y completamente determinista:

- Cortar preferentemente en puntuación y pausas reales.
- **Cantidad de caracteres por línea elegida por el usuario**, con 42 como valor recomendado, presets de 32/37/42/48 y campo numérico para valores entre 20 y 80.
- Máximo de dos líneas por cue de forma predeterminada, configurable por separado en ajustes avanzados.
- Duración objetivo de 1 a 7 segundos.
- Velocidad de lectura objetivo de hasta 17 caracteres por segundo, con advertencia visual si se supera.
- Evitar cues de una sola palabra salvo que exista una pausa clara.
- No solapar tiempos; mantener al menos 1 ms de separación.
- No partir nombres, cifras, abreviaturas o unidades cuando pueda evitarse.
- Guardar internamente precisión de milisegundos.
- Exportar UTF-8 y finales de línea compatibles con Windows.

### 5.6 QA automático

Antes de declarar el trabajo terminado:

1. Validar estructura SRT, numeración y orden temporal.
2. Comprobar tiempos negativos, cues vacíos, solapamientos y duraciones imposibles.
3. Marcar intervalos de silencio que contengan texto como posibles alucinaciones.
4. Marcar palabras de baja confianza cuando el proveedor entregue confianza.
5. Comprobar que la duración final no supera la del medio.
6. Producir un informe breve: cantidad de cues, avisos y zonas que conviene revisar.

## 6. Experiencia de usuario

### Pantalla 1: Inicio y cola

- Gran zona para arrastrar archivos y botón **Elegir archivos**.
- Trabajos recientes con estado, duración, motor y fecha.
- Posibilidad de añadir varios archivos; un trabajo de GPU se procesa a la vez.
- Acción principal única: **Crear subtítulos**.

### Pantalla 2: Preparación

- Resumen del archivo y selector de pista.
- Selector grande de motor:
  - **Azure — precisión recomendada**.
  - **Este equipo — privado y sin coste por minuto**.
- Idioma y variante regional.
- Control visible **Caracteres por línea**, con valor recomendado de 42, presets y entrada numérica. A su lado se mostrará una frase de ejemplo partida exactamente como quedaría en el SRT.
- Estimación antes de iniciar: coste, espacio y recorrido de privacidad.
- Ajustes avanzados plegados para no abrumar.

### Pantalla 3: Procesamiento

- Una línea de etapas: Analizando → Preparando audio → Transcribiendo → Alineando → Creando SRT → Verificando.
- Porcentaje global y detalle de la etapa actual.
- Tiempo transcurrido, fragmentos completados y consumo aproximado.
- Botones **Pausar** y **Cancelar**, con explicación de qué progreso se conservará.

### Pantalla 4: Estudio de revisión

- Reproductor de video/audio con atajos de teclado.
- Forma de onda y bloques de subtítulos sincronizados.
- Lista editable de cues con tiempo inicial, final y texto.
- Resaltado discreto de posibles errores, no una interfaz llena de alertas.
- Buscar/reemplazar global, diccionario del proyecto y deshacer/rehacer.
- Acciones rápidas: dividir cue, unir, desplazar tiempo y repetir dos segundos.
- Panel de salud del SRT: solapamientos, velocidad de lectura y silencios sospechosos.
- El valor de caracteres por línea podrá cambiarse aquí y **recomponer los cues localmente**, sin repetir la transcripción, volver a usar Azure ni cargar los modelos. Si ya existen ediciones manuales, se pedirá confirmación y se conservará una versión recuperable mediante deshacer.

### Pantalla 5: Exportación

- SRT como formato principal.
- Opcionales: WebVTT, TXT limpio y JSON con palabras/timestamps.
- Nombre sugerido seguro y carpeta recordada.
- Exportar la pista de audio original sin recodificar como acción secundaria.
- Botón para abrir la carpeta de destino.

## 7. Dirección visual

El lenguaje visual partirá del aspecto editorial de Course Media Engine, ampliado a una aplicación de estudio:

- **Tema oscuro principal:** grafito profundo, superficies ligeramente cálidas y contraste cómodo para revisar video.
- **Tema claro:** marfil suave, no blanco puro.
- **Color de acción:** azul cobalto; ámbar para avisos y verde sólo para estados correctos.
- **Tipografía:** sans serif muy legible para controles y una serif editorial sólo en títulos de producto.
- **Forma de onda:** el elemento visual central; los cues se representan como bloques claros y manipulables.
- **Movimiento:** transiciones de 150–200 ms y progreso fluido, respetando `prefers-reduced-motion`.
- **Accesibilidad:** contraste WCAG AA, foco visible, navegación completa por teclado y tamaño mínimo de controles de 40 px.

No se usarán tarjetas dentro de tarjetas ni grandes cantidades de bordes. La jerarquía se construirá con espacio, tipografía y divisores finos.

## 8. Modelo de datos mínimo

### Trabajo

- Identificador, archivo original, checksum, duración y pista elegida.
- Motor, idioma, configuración y estimación de coste.
- Reglas de subtitulado del proyecto: caracteres por línea, líneas máximas, duración y velocidad de lectura.
- Estado y etapa actual.
- Identificador remoto de Azure cuando corresponda.
- Rutas de artefactos y fechas.

### Fragmento

- Índice, inicio/fin absoluto y márgenes VAD.
- Estado, intentos, texto bruto y resultado del alineador.
- Checksum para detectar archivos temporales incorrectos.

### Cue

- Inicio, fin, texto, palabras asociadas y origen.
- Confianza/avisos.
- Indicador de edición manual para no sobrescribir correcciones al regenerar.

## 9. Estructura del repositorio

```text
sincro-studio/
  apps/
    desktop/              # Electron main/preload
    ui/                   # React + TypeScript
  packages/
    media-core/           # adaptación del separador de pistas
    job-core/             # estados, cola y reanudación
    subtitle-core/        # composición y validación SRT/VTT
    provider-contracts/   # interfaces Azure/local
    design-system/        # componentes, tokens y temas
  workers/
    local-asr/            # Python: VAD, Cohere y Qwen
  sidecars/
    ffmpeg/
  tests/
    fixtures/
    golden/
    e2e/
  docs/
```

## 10. Fases de construcción

### Fase 0 — Banco de pruebas y decisiones bloqueantes

- Crear un repositorio nuevo sin modificar los downloaders existentes.
- Preparar muestras autorizadas de 2, 10, 60 y 90 minutos.
- Medir Cohere y Qwen en la RTX 3070: VRAM máxima, velocidad y estabilidad.
- Comparar dos o tres configuraciones VAD con silencios, ruido y música.
- Confirmar la variante de español de Azure con mejor resultado para el material real.

**Puerta de salida:** una hora se procesa sin OOM, se conocen tiempos reales y existe una configuración segura de fragmentos.

### Fase 1 — Núcleo sin interfaz

- Contrato común de proveedores.
- Inspección de archivos y selección de pista.
- Cola SQLite y máquina de estados.
- Compositor/validador SRT.
- CLI interna para ejecutar un trabajo completo.

**Puerta de salida:** un comando produce un SRT válido y reanuda un trabajo interrumpido.

### Fase 2 — Motor Azure completo

- Configuración segura de credenciales.
- Carga temporal, creación del trabajo Batch, polling y recuperación.
- Conversión de palabras/segmentos al formato común.
- Estimación y registro del coste.
- Limpieza remota y local.

**Puerta de salida:** archivos de más de una hora generan SRT y se recuperan tras cerrar la aplicación.

### Fase 3 — Motor local completo

- Instalador/gestor de modelos y comprobación CUDA.
- VAD, Cohere y Qwen secuenciales.
- Checkpoints por fragmento y recuperación.
- Política automática para OOM.
- Comparación de calidad contra Azure.

**Puerta de salida:** el equipo objetivo completa 60–90 minutos sin superar 8 GB ni perder progreso.

### Fase 4 — Interfaz de escritorio

- Flujo de importación, preparación, progreso y cola.
- Temas claro/oscuro y sistema de diseño.
- Estados vacíos, errores y onboarding.
- Integración segura mediante preload; sin acceso directo de React a Node.

**Puerta de salida:** una persona nueva puede crear su primer SRT sin documentación externa.

### Fase 5 — Editor y exportación

- Reproductor, waveform, timeline y edición de cues.
- Atajos, búsqueda, división/unión y deshacer/rehacer.
- QA visual y exportación SRT/VTT/TXT/JSON.

**Puerta de salida:** se puede revisar y corregir un SRT largo sin salir de la aplicación.

### Fase 6 — Empaquetado y beta

- Instalador firmado, actualizaciones y desinstalación limpia.
- Diagnóstico exportable con secretos redactados.
- Pruebas en instalaciones Windows limpias y sin herramientas de desarrollo.
- Manual breve integrado y recorrido inicial.

**Puerta de salida:** instalación de un clic y tasa de trabajos completados estable en el grupo beta.

## 11. Estrategia de pruebas

### Unitarias

- Selección de pista, nombres, offsets y normalización temporal.
- Estados y transiciones de la cola.
- Segmentación SRT con puntuación, cifras, abreviaturas y textos largos.
- Segmentación parametrizada con 20, 32, 37, 42, 48, 60 y 80 caracteres por línea, comprobando que ninguna línea exceda el valor elegido salvo una palabra indivisible.
- Conversión de resultados Azure/Qwen al contrato común.

### Integración

- MP4, MOV, MKV, WebM, MP3, M4A, FLAC y WAV.
- Múltiples pistas de audio y timestamps no iniciados en cero.
- Cancelación, cierre, pérdida de internet, falta de disco y OOM.
- Credenciales inválidas y modelos incompletos.

### Calidad lingüística

- Corpus en español con transcripción humana de referencia.
- Acentos de Ecuador, México y España; nombres, números y tecnicismos.
- Silencios largos, ruido ambiente, música y audio de baja calidad.
- Métricas: WER, palabras insertadas en silencio, desviación temporal y cues que incumplen legibilidad.

### End-to-end

- Instalación limpia → importar → transcribir → corregir → exportar → abrir el SRT en un reproductor externo.
- Trabajos de 60, 90 y 180 minutos.
- Reanudación después de terminar el proceso de la aplicación a mitad del trabajo.

## 12. Criterios de aceptación del primer lanzamiento

- Un archivo de 90 minutos puede procesarse en Azure y local.
- Ningún recorrido recodifica el video.
- El modo local funciona en RTX 3070 de 8 GB, Ryzen 5700X y 32 GB de RAM.
- Los modelos de GPU nunca están cargados simultáneamente.
- Una interrupción conserva todos los fragmentos terminados.
- Todo SRT exportado pasa el validador y no contiene solapamientos.
- El usuario puede escoger entre 20 y 80 caracteres por línea antes o después de transcribir; cambiar el valor sólo recompone el SRT y no genera un nuevo coste de transcripción.
- La estimación de Azure se basa en duración facturable y muestra claramente que es aproximada.
- La clave de Azure no aparece en archivos, base de datos ni logs.
- La interfaz permite completar el flujo sólo con teclado.
- El instalador funciona sin exigir Node, Python o FFmpeg preinstalados.

## 13. Riesgos y mitigaciones

| Riesgo | Mitigación |
| --- | --- |
| Cohere supera la VRAM con ciertos fragmentos | Lote 1, fragmentos adaptativos, descarga agresiva, cuantización/offload y benchmark obligatorio. |
| VAD corta comienzos o finales | Márgenes conservadores, solapamiento y prueba con corpus real. |
| Cohere alucina durante ruido | VAD obligatorio, detector de texto sobre silencio y revisión marcada. |
| Qwen alinea texto incorrecto | Mostrar que la alineación no corrige palabras y permitir editar/reprocesar un fragmento. |
| Azure cambia precios o API | Tarifa configurable, sello de fecha y contrato de proveedor aislado. |
| Instalador demasiado grande | Aplicación base ligera y modelos descargados por separado con reanudación. |
| Datos temporales ocupan demasiado | Estimación previa, limpieza automática y botón de limpiar caché. |
| Archivo largo falla al final | Checkpoints por etapa y por fragmento; operaciones idempotentes. |

## 14. Primer incremento que conviene implementar

El primer incremento debe ser un **vertical slice técnico**, todavía sin interfaz definitiva:

1. Importar un archivo local y seleccionar la pista.
2. Procesar diez minutos mediante Azure y mediante la ruta local.
3. Generar ambos SRT con el mismo compositor.
4. Comparar texto, timestamps, alucinaciones, tiempo, VRAM y coste.
5. Repetir con una muestra de una hora.

Este incremento valida el riesgo principal —calidad y estabilidad en el hardware real— antes de invertir en el editor visual. Una vez superado, la Fase 1 puede convertirse directamente en el núcleo del producto.
