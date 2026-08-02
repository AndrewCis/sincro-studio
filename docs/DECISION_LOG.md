# Registro de decisiones de Sincro Studio

Este registro evita que otro desarrollador vuelva a discutir decisiones ya tomadas sin conocer sus motivos. Cambiar una decisión requiere actualizar su estado, migraciones y pruebas afectadas.

## D-001 — Electron para el escritorio

**Estado:** vigente.  
**Decisión:** Electron + React + TypeScript, con Node sólo en main/preload.  
**Motivo:** reutiliza lógica JavaScript, integra archivos/FFmpeg/procesos Python y el tamaño de Electron es pequeño frente a los modelos.  
**Consecuencia:** el renderer debe permanecer aislado; el instalador tiene que incluir Electron.

## D-002 — El video original nunca se recodifica

**Estado:** vigente e invariante.  
**Decisión:** extraer una copia PCM sólo para modelos; integrar subtítulos mediante copia de streams.  
**Motivo:** conservar calidad, velocidad y metadatos.  
**Consecuencia:** subtítulos quemados no forman parte del recorrido principal porque requieren recodificación.

## D-003 — Contrato neutral y compositor único

**Estado:** vigente.  
**Decisión:** Azure y local producen el mismo `TranscriptionResult`; `subtitle-core` no conoce proveedores.  
**Motivo:** comparar calidad y recomponer sin coste.  
**Consecuencia:** nunca añadir reglas de cues dentro de un proveedor.

## D-004 — Pipeline GPU secuencial

**Estado:** vigente e invariante.  
**Decisión:** Cohere → liberar CUDA → Qwen → liberar CUDA → traductor opcional.  
**Motivo:** RTX 3070 de 8 GB y prevención de OOM.  
**Consecuencia:** no paralelizar modelos de GPU aunque parezca reducir tiempo.

## D-005 — VAD conservador y fragmentos acotados

**Estado:** vigente, pendiente de ampliar benchmark.  
**Decisión:** Silero en CPU, perfil conservador, 90 s objetivo/120 s máximo.  
**Motivo:** reducir alucinación en silencio sin cortar inicios/finales.  
**Consecuencia:** los perfiles balanced/strict se mantienen como herramientas de benchmark, no como predeterminado.

## D-006 — Trabajos largos en bloques de 10 minutos

**Estado:** vigente.  
**Decisión:** toda duración se divide en bloques reanudables de hasta 10 minutos.  
**Motivo:** limitar pérdida, temporales y recuperación, incluso si el worker interno usa fragmentos menores.  
**Consecuencia:** el compositor opera después de consolidar offsets absolutos.

## D-007 — No corregir creativamente la transcripción

**Estado:** vigente e invariante.  
**Decisión:** recuperar puntuación sólo cuando los tokens coinciden; no reescribir contenido con un LLM.  
**Motivo:** evitar palabras inventadas y hacer las correcciones trazables.  
**Consecuencia:** traducción es una salida explícita y separada; el original siempre queda disponible.

## D-008 — Traducción local después del ASR

**Estado:** vigente.  
**Decisión:** Hy-MT2 7B/1.8B y M2M100 se cargan después de liberar Cohere/Qwen.  
**Motivo:** privacidad, control de coste y VRAM.  
**Consecuencia:** una traducción puede reanudarse y fallar sin invalidar el ASR original.

## D-009 — IDs estrictos en traducción contextual

**Estado:** vigente.  
**Decisión:** traducir bloques con contexto, aceptar únicamente JSON con los mismos IDs y dividir/reintentar al fallar estructura.  
**Motivo:** evitar pérdida, fusión o reordenamiento silencioso de cues.  
**Consecuencia:** no aceptar texto libre del modelo sin validación estructural.

## D-010 — SQLite es la autoridad de la cola

**Estado:** vigente.  
**Decisión:** la cola persistente no depende sólo del estado React.  
**Motivo:** recuperación después de cerrar/crashear.  
**Consecuencia:** todo cambio de esquema necesita migración; un `running` recuperado pasa a `pending`.

## D-011 — Un trabajo pesado a la vez

**Estado:** vigente.  
**Decisión:** cola secuencial y un único controlador activo.  
**Motivo:** VRAM, previsibilidad y evitar competencia de FFmpeg/modelos.  
**Consecuencia:** no habilitar concurrencia GPU por archivo sin un scheduler de recursos explícito.

## D-012 — Azure siempre es opt-in y con cuenta del usuario

**Estado:** vigente.  
**Decisión:** Azure aparece utilizable sólo después de conectar/probar clave o Entra y SAS propias.  
**Motivo:** privacidad, coste y ausencia de credenciales embebidas.  
**Consecuencia:** no añadir una clave compartida al binario ni ejecutar pruebas facturables sin permiso.

## D-013 — Secretos fuera del renderer y SQLite

**Estado:** vigente e invariante.  
**Decisión:** Windows Credential Manager para clave/SAS; token Entra sólo en memoria; diagnóstico redactado.  
**Motivo:** reducir exposición.  
**Consecuencia:** la UI recibe booleanos de presencia, no valores secretos.

## D-014 — Exportaciones no destructivas

**Estado:** vigente e invariante.  
**Decisión:** usar nombres libres, copias exclusivas y verificación; nunca sobrescribir fuente/salida.  
**Motivo:** proteger material editorial.  
**Consecuencia:** cualquier formato futuro debe respetar el mismo plan transaccional.

## D-015 — Interfaz progresiva y plugins compactos

**Estado:** vigente.  
**Decisión:** recorrido principal simple; traducción/exportación/Azure y opciones densas en Configuración o menús; NLE sólo muestra lo necesario.  
**Motivo:** no abrumar a personas que sólo quieren crear subtítulos.  
**Consecuencia:** antes de añadir un control permanente, comprobar si pertenece a Configuración.

## D-016 — Plugins NLE delgados mediante puente local

**Estado:** vigente.  
**Decisión:** los plugins aíslan/renderizan pistas y delegan modelos a la aplicación de escritorio por loopback autenticado.  
**Motivo:** no duplicar Python/modelos/configuración dentro de cada host.  
**Consecuencia:** la aplicación de escritorio debe estar abierta.

## D-017 — No automatizar arrastre o clics en NLE

**Estado:** vigente.  
**Decisión:** importar por API y detenerse donde termina la API documentada.  
**Motivo:** automatizar mouse depende de idioma, layout, resolución y foco, y puede alterar la pista equivocada.  
**Consecuencia:** Resolve/Premiere actualmente importan el SRT al proyecto, pero no crean cues en la timeline.

## D-018 — Lanzador no equivale a distribución

**Estado:** vigente hasta reemplazarlo.  
**Decisión:** `Sincro Studio.exe` actual sólo facilita abrir el build desde la raíz del repositorio.  
**Motivo:** solución temporal solicitada antes del empaquetado.  
**Consecuencia:** no llamarlo instalador ni enviarlo solo; debe reemplazarse por un paquete autónomo firmado.

## D-019 — `G:\Claude\Downloaders` es sólo lectura

**Estado:** permanente.  
**Decisión:** consultar/reutilizar ideas, nunca modificar esos proyectos.  
**Motivo:** alcance explícito del usuario y preservación de proyectos existentes.  
**Consecuencia:** todo código adaptado vive en Sincro Studio y se documenta en `REUSE.md`.

## D-020 — Apple Silicon se porta temprano, no se recrea al final

**Estado:** vigente.  
**Decisión:** mantener un único código compartido; completar portabilidad estructural ahora, hacer un spike temprano en arm64 y portar ASR/traducción a MPS después de estabilizar contratos. Windows sigue siendo la plataforma primaria durante esa transición.  
**Motivo:** esperar a terminar todas las funciones Windows haría más caros los cambios de rutas, procesos, GPU, credenciales y empaquetado; portar todo ahora frenaría la estabilización principal.  
**Consecuencia:** toda función nueva debe evitar supuestos exclusivos de Windows/CUDA. No se promete paridad local en Mac hasta validar Cohere y Qwen reales. Intel Mac queda fuera del primer port. Ver `MACOS_APPLE_SILICON_PLAN.md`.

## D-021 — Posicionamiento: Mac nativo y todo local

**Estado:** vigente como dirección de producto; **el titular está condicionado a la puerta MAC-2**.  
**Decisión:** el producto se posiciona como subtitulado profesional nativo en Mac, con todo el procesamiento local. El vertical concreto sigue pendiente.  
**Motivo:** macOS es el hueco real del mercado, el post de cine y documental trabaja en Mac, y “local” es un argumento que una productora entiende sin explicación. Posicionarse como suite completa no le habla a nadie y compite contra opciones gratuitas.  
**Consecuencia:** el titular no puede publicarse hasta que MAC-2 demuestre ASR local acelerado en Apple Silicon con tiempos medidos. Hoy no existe código específico de macOS y los workers exigen `torch.cuda`. Mientras tanto, la comunicación honesta es Windows con Mac anunciado como próximo. Si MPS resulta inviable, el plan B es entregar el recorrido completo en Mac con ASR por Azure BYOK, y en ese caso el titular “todo local” no se usa. Ver `PRODUCT_STRATEGY.md` §1.

## D-022 — Modelo de negocio: licencia por puesto, gratis limitado y Azure BYOK

**Estado:** propuesta; los rangos de precio no están ratificados y dependen de P0-08.  
**Decisión:** cobrar por puesto y no por minuto mientras el cómputo sea local; versión gratuita limitada por duración de proyecto, sin marca de agua ni caducidad, como canal de adquisición; Azure siempre con la clave del cliente.  
**Motivo:** con cómputo local el coste marginal es cero, así que cobrar por minuto castiga al usuario sin beneficio. BYOK evita facturación variable y confirma D-012.  
**Consecuencia:** hace falta un subsistema de licenciamiento con gracia offline de 30 días (P1-17); una comprobación que exija conexión permanente contradiría D-021. Ningún precio es publicable antes de resolver la licencia comercial de los modelos.

## D-023 — No-goals explícitos del producto

**Estado:** vigente.  
**Decisión:** quedan fuera del producto la edición de video, el doblaje con voz sintética, la limpieza o restauración de audio, los resúmenes con IA del transcript y la colaboración en la nube.  
**Motivo:** cada uno es un producto distinto, diluye el mensaje y multiplica la superficie de mantenimiento. Los resúmenes con IA además chocan con D-007.  
**Consecuencia:** una petición que caiga en esta lista se responde con un no razonado, no con una versión pequeña “por si acaso”. El quemado de subtítulos sigue siendo la única excepción admitida y sólo como modo explícitamente separado, nunca por defecto.

## D-025 — FFmpeg se distribuye en compilación LGPL, nunca GPL

**Estado:** vigente; aplicado el 2 de agosto de 2026 para `win32-x64`, pendiente `darwin-arm64`.  
**Decisión:** el binario que acompañe al producto debe compilarse sin `--enable-gpl` ni `--enable-version3` y sin codificadores GPL. El actual, procedente de `ffmpeg-static`, es GPL-3.0 y no puede distribuirse en un producto propietario de pago.  
**Motivo:** una compilación GPL abre la discusión de si la obra combinada queda sujeta a GPL, es decir, si obligaría a publicar Sincro Studio entero bajo esa licencia. Existe el argumento de que invocarlo como proceso separado no crea obra derivada, pero es terreno discutido y no es donde debe apoyarse un producto que se vende.  
**Por qué no cuesta nada:** D-002 ya garantiza que el video nunca se recodifica, así que el producto no invoca ningún codificador GPL. x264, x265 y Xvid están en la compilación actual y no se usan jamás. Demuxear, decodificar audio, escribir PCM y copiar streams no requiere GPL.  
**Consecuencia:** no volver a añadir `ffmpeg-static` ni una compilación “essentials” de terceros al paquete distribuido sin comprobar sus flags. Cualquier función futura que necesitara un codificador GPL —quemar subtítulos, por ejemplo— debe resolverse con otro códec o quedarse fuera. Ver `MODEL_AND_BINARY_LICENSES.md` §4.

## D-024 — El modelo local se mantiene sustituible, y se decide antes de P0-04

**Estado:** vigente.  
**Decisión:** no sustituir Cohere ni Qwen ahora. Mantener la costura genérica que ya existe y terminar de generalizarla dentro de MAC-0, sin abrir un trabajo aparte. El punto de no retorno es **P0-04**: el modelo debe quedar decidido antes de gastar en corpus humano y ejecuciones reales de 60/90 minutos.  
**Motivo:** el contrato neutral de D-003 ya aísla el modelo y el acoplamiento real está acotado a dos funciones del worker. Lo caro no es reescribir esas funciones sino repetir la validación: el benchmark, los picos de VRAM, el WER/CER y el corpus pertenecen al modelo con el que se midieron. Cambiar antes de P0-04 cuesta días; cambiar después cuesta repetir toda la evidencia. Además hoy no hay datos para elegir un reemplazo: el corpus que serviría para compararlos es justamente el que aún no existe.  
**Actualización del 1 de agosto de 2026:** P0-08 confirmó que los cinco modelos permiten uso comercial y redistribución, así que **no hay presión de licencia para sustituir ninguno**. La lista corta de candidatos queda sólo como seguro frente al riesgo de Apple Silicon. Además, Cohere Transcribe declara soporte de runtime en `mlx-audio`, lo que baja ese riesgo si se confirma en MAC-1. Ver `MODEL_AND_BINARY_LICENSES.md`.

**Consecuencia:** ninguna función nueva puede asumir que el modelo es Cohere o Qwen fuera de `workers/local-asr/worker.py`. La elección de MAC-0 de separar dispositivo y métricas de `nvidia-smi` cubre la mitad del trabajo de sustitución, así que no se presupuesta dos veces. La evaluación de candidatos se hace dentro de P0-08, junto con la licencia, porque son la misma decisión: un modelo que no permita uso comercial obliga a cambiar igual. Ver `ARCHITECTURE.md`, sección “Cambiar el modelo del motor local”.

## D-026 — La huella de reconformado mide cambios relativos, no muestras exactas

**Estado:** vigente; aplicado y medido el 2 de agosto de 2026.

**Decisión:** la huella de `packages/conform-core` describe cada fotograma con 32 bits que responden a «¿esta sub-banda subió más que la de al lado respecto al fotograma anterior?», y la comparación entre fotogramas es por distancia de Hamming con tolerancia, no por igualdad de códigos. El corte anterior se analiza además en cuatro fases desplazadas dentro del salto de análisis.

**Motivo:** el diseño anterior partía de que «el audio que sobrevive es idéntico, no parecido». Es cierto en la línea de tiempo del montador y falso en el archivo que exporta. Medido sobre voz real: energía absoluta más tasa de cruces por cero daba 0 de 118 cues con un AAC de por medio, porque el códec altera la forma de onda y los cruces por cero viven en los agudos, que es lo primero que se descarta al comprimir. Una diferencia entre bandas y además entre fotogramas se lleva por delante tanto un cambio de nivel general como una atenuación uniforme de una zona del espectro.

**Lo que la medición obligó a añadir, y que no estaba en el diseño inicial:**

- Un **suelo por banda proporcional a la energía del fotograma**. Sin él, las bandas sin contenido conservan restos numéricos —del orden de 1e-8 frente a 1e4— cuyo signo cambia al azar entre fotogramas. Un tono puro dedicaba 30 de sus 33 bandas a emitir ruido. No es un caso de laboratorio: vaciar las bandas flojas es exactamente lo que hace un códec con pérdida, así que esos bits eran ruido justo donde más falta hacía la señal.
- **Cuatro fases de análisis del origen.** El montador no corta en múltiplos del salto de análisis. Con las rejillas alineadas, dos fragmentos del mismo audio distan 0,00 bits; con medio salto de desfase, 8,6 de 32 — casi toda la tolerancia consumida antes de que el códec haga nada. Cuatro fases dejan el residuo en unos 2 bits, a cambio de cuadruplicar el índice del corte anterior, que es la parte barata.

**Consecuencia:** `Fingerprint` lleva `offsetMs` y `MatchedRun` lleva `sourceOffsetMs`; cualquier consumidor debe traducir fotogramas a milisegundos con `runContaining`/`remapMs` en vez de multiplicar por `frameMs` por su cuenta. El umbral de 10 bits sobre 32 no es holgado por accidente: dos fotogramas sin relación distan unos 16 con desviación de 2,8, así que subirlo empieza a unir material distinto. La precisión queda acotada por la rejilla del corte nuevo, que no está en fases: 16 ms en el peor caso, por debajo de un fotograma de vídeo. Un tono sostenido no produce huella utilizable, y ninguna huella temporal puede producirla: si el espectro no cambia, no hay nada que diga en qué instante estás.
