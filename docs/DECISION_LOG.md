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

## D-027 — Un OOM de VRAM reduce el fragmento sólo si falló la transcripción

**Estado:** vigente; aplicado con P1-02.

**Decisión:** ante falta de memoria del acelerador, el worker reduce el tamaño de fragmento y reintenta **sólo cuando quien falló fue la transcripción**. Si falló la alineación, la geometría no se toca: el alineador se reintenta solo sobre los mismos fragmentos y su propio checkpoint, y si aun así no cabe el trabajo se detiene con `alignment_memory_exhausted` conservando la transcripción completa.

**Motivo:** la geometría de los fragmentos es lo que valida los checkpoints —`start_ms`/`end_ms` por fragmento—. Reducirla nace un checkpoint nuevo y vacío, así que un OOM de la etapa barata obligaría a repetir la etapa cara entera. Medido con el motor falso sobre 300 s de habla: con la política anterior, un OOM en la primera carga del alineador producía `transcribed_seconds = [120, 120, 60, 60, 60, 60, 60, 60]`, es decir, la transcripción pagada dos veces. Eso convierte la política de OOM en lo contrario de lo que promete: cambia un fallo ruidoso por uno caro y contradice la invariante 10.

**Por qué no se reduce igualmente como último recurso:** para que el alineador quepa haría falta un fragmento más corto, y un fragmento más corto exige un transcript partido por ese mismo punto — que es justo lo que la alineación aún no ha calculado. No existe forma de encoger la alineación conservando el transcript, así que la única alternativa a detenerse es retranscribir. Se prefiere detenerse y decirlo: la transcripción sobrevive en disco y reanudar cuesta sólo la alineación.

**Presupuesto del reintento de alineación:** el primero se concede siempre, porque soltar el alineador y vaciar la caché del acelerador es un cambio de estado real y basta cuando la presión venía de otra aplicación. Los siguientes sólo si la pasada anterior alineó al menos un fragmento más.

**Consecuencia:** los mensajes, `metadata` y las métricas del fallo nombran el tamaño **real** del fragmento más largo procesado (`chunkLongestSeconds`), no el objetivo de la escalera: el agrupador estira hasta el máximo con habla continua, así que el objetivo de fábrica dice 90 s mientras la tarjeta ve 120 s. El audio de un intento fallido se borra y su checkpoint no. Ver `ARCHITECTURE.md`, «Política de memoria del motor local».

## D-028 — La cola se migra con copia previa, y sin copia no se migra

**Estado:** vigente; aplicado el 8 de agosto de 2026 con el registro de migraciones de `apps/desktop/src/job-store-migrations.ts` y corregido el 9 de agosto de 2026 con el orden bloqueo → copia → migración.

**Decisión:** el esquema de `sincro-studio.sqlite` avanza por un registro de migraciones consecutivas indexado en `PRAGMA user_version`, cada una en su propia transacción, y antes de aplicar la primera pendiente se escribe una copia completa de la base con `VACUUM INTO`. Si esa copia no se puede escribir, la apertura falla y **no se migra nada**. Una base sin `user_version` que ya tenga `queue_items` se reconoce como versión 1; una base de versión mayor que la del programa se rechaza sin tocarla.

**Motivo:** la cola no es caché. Guarda trabajos terminados con sus rutas, métricas y resultados, y en la máquina del usuario ya hay bases con decenas de ellos. Una migración a medias —o un `CREATE TABLE` que se ejecuta sobre datos que nadie reconoció como existentes— destruye trabajo que costó horas de GPU y que no se puede regenerar sin volver a transcribir. Frente a eso, negarse a arrancar es el resultado bueno: la base sigue siendo legible por la versión anterior del programa.

**Por qué `VACUUM INTO` y no copiar el archivo:** con `journal_mode = WAL` los cambios recientes viven en el `-wal`, así que una copia byte a byte del `.sqlite` puede llevarse una base a medias. `VACUUM INTO` escribe una base completa y coherente en un solo archivo, conserva `user_version` y se niega a sobrescribir un archivo existente, que es justo la garantía que se quiere: una copia nunca pisa a otra.

**El orden es bloqueo → copia → migración, y no al revés.** La primera versión copiaba antes de intentar el `BEGIN IMMEDIATE`, y con la base tomada por otra instancia eso dejaba una copia entera y huérfana en la carpeta del usuario por cada arranque fallido —el sello llega al milisegundo, así que ninguna se reutiliza— mientras el proceso moría con un «database is locked» que no decía en qué versión había quedado la cola. Ahora el corredor sondea el bloqueo antes de tocar el disco. No puede sostenerlo durante la copia porque `VACUUM INTO` se niega a correr dentro de una transacción, así que queda una rendija entre el sondeo y la primera migración; si el bloqueo se pierde ahí y todavía no se aplicó nada, la copia se descarta, porque una copia que no respalda ningún cambio sólo sirve para que el usuario no sepa si migró. En cuanto alguna migración se aplica, la copia deja de tocarse pase lo que pase.

**Consecuencia:** añadir una versión de esquema es añadir una entrada al final del registro, nunca editar una publicada —en la máquina del usuario ya corrió y su efecto no se repite— y nunca borrar y recrear datos como sustituto de una migración. `apply` no abre ni cierra transacciones: si lo hiciera, el fallo posterior ya no se podría deshacer. Las copias que sí respaldaron un cambio se acumulan junto a la base con el nombre `<base>.v<origen>-<sello>.backup` y su limpieza pertenece a P1-11, no al corredor: borrar automáticamente el único respaldo de la cola sería el mismo error otra vez. El corredor sale por uno de cuatro tipos —`JobStoreLockError`, `JobStoreBackupError`, `JobStoreMigrationError`, `JobStoreVersionError`— y ninguno deja escapar el error crudo de SQLite. Sus mensajes nombran la copia con la ruta ya redactada, porque son el texto que llega a la interfaz y al registro; la ruta real queda en `backupPath` para que el proceso principal actúe sobre el archivo sin enseñarlo, y registrar el fallo entero —causa de SQLite incluida— exige `describeJobStoreFailure` (invariante 8).

## D-029 — La separación entre cues se abre recortando el OUT anterior, nunca retrasando el IN siguiente

**Estado:** vigente; implementado y medido el 9 de agosto de 2026. El valor por defecto (80 ms) queda pendiente de ratificación del usuario, porque altera la composición de salidas existentes.

**Decisión:** `minGapMs` es un parámetro del compositor con valor por defecto 80 ms —dos fotogramas a 25 fps—, rango 0–500 en `MIN_GAP_RANGE_MS`, expuesto en la CLI (`--gap`) y en la interfaz junto a caracteres por línea y líneas por cue. La separación se abre **recortando el final del cue anterior**. Cuando ese recorte dejaría al cue anterior por debajo de su duración mínima, se conserva la duración legible y se emite el aviso `short_gap` en vez de forzar el hueco.

**Motivo:** el contrato anterior era 1 ms, y con habla continua eso es exactamente lo que producía. Por debajo de dos fotogramas el ojo no ve el parpadeo que le dice que el texto cambió y lee dos cues como un solo bloque; las casas de subtitulado rechazan la entrega. Medido sobre la primera muestra real en inglés: 43 de 78 pares consecutivos a exactamente 1 ms. El QA propio no los marcaba porque cumplían el contrato declarado.

**Por qué el inicio no se toca:** el IN está anclado al habla. Retrasarlo desincroniza la lectura respecto a lo que se oye, y ese error no se percibe como «un subtítulo más corto» sino como «el subtítulo llega tarde», que es mucho peor y no lo arregla ningún ajuste posterior. El final, en cambio, puede adelantarse: un cue que desaparece antes de que acabe la frase no se nota.

**Por qué la imposibilidad se avisa y no se fuerza:** recortar por debajo de `minDurationMs` cambiaría un defecto de entrega por otro peor, un cue que no da tiempo a leer. Reportarlo deja la decisión donde debe estar, en quien revisa.

**Consecuencia:** el suelo estructural sigue siendo 1 ms, así que `minGapMs: 0` y `minGapMs: 1` producen exactamente la salida anterior a P1-18 y sirven para reproducir entregas ya hechas. El aviso `short_gap` se suma a los códigos de `SubtitleWarning` y a la explicación del estudio en los nueve idiomas; para que ningún consumidor tenga que acordarse de enumerarlo, la lista de códigos que invalidan una entrega vive en `DELIVERY_BLOCKING_WARNING_CODES` (`subtitle-core`) y de ahí la lee el `allSrtValid` del informe de benchmark, que además guarda `minGapMs` en su retrato de configuración. Medido sobre la muestra en inglés recompuesta con el nuevo valor por defecto: 0 de 78 pares por debajo de 80 ms, ningún inicio movido, mismo texto y mismo número de cues, recorte medio de 43 ms y máximo de 79 ms. El coste fue un único cue que pasa de 17,94 a 18,33 cps y aparece como aviso de velocidad de lectura.

**Alcance: los dos entregables y las dos superficies.** La regla no vale sólo para el idioma de origen. `translation-core` partía cada cue traducido con 1 ms fijo, así que un trabajo EN→ES entregaba por la otra puerta el mismo defecto —52 de 130 pares a 1 ms con una expansión rutinaria del 10 %— y encima con avisos que el usuario no podía corregir desde ninguna parte, porque el estudio sólo abre el idioma de origen. Ahora cada frontera entre trozos aplica el mismo criterio: recortar el final del trozo anterior, jamás retrasar el inicio del siguiente, y avisar cuando el trozo ya está en su duración mínima. Sobre la misma muestra real y con el valor por defecto: 0 de 130 pares por debajo del umbral.

Del mismo modo, el estudio de revisión **transporta la separación del trabajo** en vez de recomponer siempre con la del compositor. Sin eso, abrir a revisar una entrega compuesta con 1 ms movía en silencio 43 de sus 79 OUT hasta 79 ms —y los exportaba así al guardar—, es decir, el usuario revisaba un archivo distinto del que entregó. Comprobado sobre `artifacts\prueba-ingles-02`: abrir con la separación del trabajo reproduce `local.srt` byte a byte. El control vive en el panel de recomposición del estudio, junto a caracteres y líneas, porque ahí cambiarlo no cuesta transcripción (invariante 5); los topes de arrastre y de los campos de IN/OUT pasan a ser esa separación en vez del milisegundo estructural, con vuelta al estructural cuando no cabe, para que el editor no empuje al usuario justo al estado que él mismo marca como defecto.

## D-030 — La separación entre cues se deriva de la cadencia del proyecto, y cuando no se conoce se dice

**Estado:** vigente; implementado el 10 de agosto de 2026.

**Decisión:** la separación deja de ser un número suelto y pasa a derivarse de la cadencia: dos fotogramas, redondeados al milisegundo entero, mediante la función pura `minGapForFrameRate` de `subtitle-core`. Tres modos por encima de `minGapMs`, resueltos por `resolveMinGap` con esta precedencia de más fuerte a más débil: **milisegundos a mano**, **cadencia de proyecto forzada** y, de base, **cadencia del medio**. `media-core` captura la cadencia en la inspección y la lleva al contrato de escritorio; `minGapMs` en milisegundos **sigue siendo la verdad de bajo nivel** y los modos son una capa por encima que decide qué milisegundos se usan.

**Motivo:** D-029 fijó 80 ms por defecto, que son dos fotogramas a 25 fps. A 24 fps dos fotogramas son 83,3 ms, así que una entrega a 24 con 80 ms queda **por debajo** del mínimo y una casa de subtitulado que lo verifique con herramienta la rechaza por 3 ms. El defecto es invisible desde dentro del programa porque el número parece redondo y profesional. La tabla resultante: 24 → 83, 25 → 80, 30 → 67, 23,976 → 83, 50 → 40, 60 → 33.

**Por qué `avg_frame_rate` y no `r_frame_rate`:** `avg_frame_rate` son fotogramas partido por duración, o sea la cadencia real del material, y sale exacta en cadencia constante. `r_frame_rate` se deduce de la base de tiempos y miente hacia arriba en dos casos habituales: material entrelazado codificado por campos reporta la frecuencia de campo —50 en PAL, donde la entrega es a 25— y Matroska con base de tiempos en milisegundos puede reportar 1000. Derivar de ahí daría 40 ms o 2 ms, justo el defecto que esto existe para evitar. `r_frame_rate` queda como respaldo porque `avg_frame_rate` sí viene `"0/0"` en contenedores sin conteo de fotogramas. La plausibilidad se decide en `subtitle-core` (`FRAME_RATE_RANGE`, 1–480 fps) y no en `media-core`, que reporta lo que dice el archivo y no lo que nos conviene.

**Por qué la fracción se conserva exacta:** 24000/1001 son 23,976023976… y ningún decimal la representa. En esta derivación 23,976 y 24 coinciden en 83 ms, así que redondear no cambiaría el resultado hoy; se conserva igual porque es el valor que se le enseña al usuario —decirle «24 fps» de un archivo que es 23,976 es mentirle sobre su material— y porque una regla futura que sí distinga encontraría el dato correcto en vez de uno ya falseado.

**Por qué no saber se declara:** sin video, o con un contenedor que no publica cadencia legible, se cae a los 80 ms de siempre y `resolveMinGap` devuelve `source: "default"`, que la interfaz convierte en un aviso explícito. Fingir que se conoce la cadencia es peor que admitir que no: el usuario entregaría convencido de cumplir. Un archivo de sólo audio es el caso normal de esto, no un error.

**Compatibilidad, que es la parte delicada:** **sin `minGapMode` declarado la cadencia del medio no se consulta jamás.** Un trabajo guardado en la cola lleva `minGapMs` y nada más; uno anterior a P1-18 no lleva ni eso. Los dos tienen que componer exactamente como componían. Si el modo ausente significara «automático» —que es el valor por defecto de la interfaz para un proyecto nuevo—, actualizar el programa recompondría a 83 ms un trabajo entregado a 80 sin que nadie lo pidiera, que es el mismo defecto que D-029 arregló en el estudio. Por eso el modo por defecto de la interfaz y el de un contrato sin el campo son deliberadamente distintos. Por la misma razón el estudio vuelve a resolver la separación con el modo del trabajo y la cadencia de su inspección, en vez de leer el campo manual.

**Consecuencia:** `--fps` se suma a la CLI conviviendo con `--gap`, que gana siempre por ser el valor exacto que alguien pidió; `run` anuncia por stderr de dónde salió la separación. En la interfaz el selector de modo vive junto al control de separación, traducido en los nueve idiomas con frases de marcadores `{ms}`/`{fps}` para que cada idioma ordene la frase a su manera. Los milisegundos siguen visibles en los tres modos, pero sólo se editan en el manual: un control que parece hacer algo y no hace nada es peor que un control desactivado.

**Dónde se conecta, y por qué eso también se prueba:** el armado del `SubtitleConfig` se extrajo a `subtitleConfigForJob` (`apps/desktop/src/subtitle-config.ts`) y la lógica equivalente de la interfaz a `apps/ui/src/queue.ts`. El motivo es una verificación adversarial de esta misma decisión: con el `config` escrito a mano dentro de cada trabajo, revertir una línea en `local-job.ts` dejaba toda la derivación sin efecto —el usuario veía «83 ms» y el SRT salía a 80— y la suite entera seguía en verde, porque lo probado eran las funciones puras y no el punto donde el número llega al compositor. Es el mismo defecto que D-030 existe para evitar, una capa más abajo. Un trabajo real no se puede ejercitar en pruebas sin GPU ni crédito de Azure, así que la conexión se fija leyendo el código de los cuatro puntos que la pueden romper: las dos rutas de trabajo y los tres controles de la interfaz.

## D-031 — El registro por trabajo se redacta al escribir, y al llenarse rota en vez de callarse

**Estado:** vigente; implementado el 10 de agosto de 2026. Completa la otra mitad de P1-12.

**Decisión:** cada trabajo escribe un archivo de líneas JSON en `%APPDATA%\Sincro Studio\logs\<jobId>\job.jsonl` con marca de tiempo, etapa y evento: principio y fin de cada bloque, cada checkpoint escrito, los cambios de etapa, los reintentos de la política de memoria y el fallo final. Todo pasa por la redacción **antes** de tocar el disco, con `redactDiagnosticString` y `redactDiagnosticData` de `diagnostics.ts` —las mismas funciones del informe de diagnóstico, no una copia—. El visor vive en Configuración → General y exporta un `.jsonl` que vuelve a redactarse al salir.

**Motivo:** el informe de diagnóstico retrata el estado del equipo *ahora*, no la historia del trabajo. Cuando a alguien le falla un trabajo de una hora, hoy no queda rastro de qué pasó, y cada fallo reportado empieza por «prueba otra vez y cuéntame», que es pedirle que vuelva a gastar una hora de GPU para reproducir algo que ya ocurrió.

**Por qué se redacta al escribir y no al leer.** El archivo del disco es lo que alguien puede abrir con el Bloc de notas, adjuntar a un correo o recoger un antivirus, todo sin pasar por la aplicación. Si la redacción viviera en el visor, el archivo sería una filtración esperando a que alguien lo abra. La invariante 8 se cumple en el disco, no en la pantalla.

**Y se redacta sobre el valor, nunca sobre el JSON ya serializado.** Esto lo descubrió una prueba, no un razonamiento: la primera versión pasaba `redactDiagnosticString` por el texto exportado como red de seguridad barata. Dentro de una cadena JSON las barras invertidas van dobladas, así que `C:\Users\juan\…` se guarda como `C:\\Users\\juan\\…` y el patrón de rutas —que busca una sola barra— no lo reconocía. La red dejaba pasar justo el caso que la invariante 8 nombra primero. Ahora `readJobLog` y `formatJobLogForExport` redactan entrada por entrada antes de serializar; siguen siendo dos capas, pero ahora las dos funcionan.

**Por qué una función de redacción y no otra propia.** Tener dos juegos de reglas garantiza que uno se quede atrás, y el que se quede atrás será el que filtre. `job-log.ts` importa de `diagnostics.ts` por la misma razón por la que `job-store-migrations.ts` ya lo hacía.

**Y por eso mismo, arreglar el patrón de rutas arregló tres sitios a la vez.** Reutilizar la redacción del diagnóstico traía también sus agujeros. El patrón era `[A-Za-z]:\\Users\\[^\\\s]+`, que corta en el primer espacio y sólo conoce una forma de ruta: `C:\Users\Juan Cisneros\Videos\clip.mp4` salía como `C:\[USUARIO] Cisneros\Videos\clip.mp4` —con el apellido dentro— y `C:/Users/…`, `\\NAS\Users\…` y `/Users/…` salían enteras. Ahora se reconocen las cuatro formas, el nombre termina en el separador siguiente y no en el primer espacio, y sólo se admiten espacios dentro del nombre cuando algo lo cierra: un separador o una comilla. Esa segunda mitad importa tanto como la primera, porque un patrón que se tragara «hasta el siguiente separador» convertiría «no se pudo abrir `C:\Users\juani` porque el disco está lleno» en un mensaje que ya no explica nada. **Cambia además lo que se ve:** antes se sustituía `C:\Users\juani` entero y ahora sólo el nombre, así que las rutas redactadas quedan `C:\Users\[USUARIO]\AppData\…`. Es una ruta que el usuario reconoce y por la que puede navegar; la anterior, `C:\[USUARIO]\AppData\…`, ni siquiera existía en su disco. Lo aprovechan el informe de diagnóstico, este registro y los mensajes de error de la migración de la cola (D-028).

**El correlativo se asigna al escribir, no al preparar la entrada.** Parece un detalle y es la costura entre segmentos: la entrada que llena el segmento provoca la rotación, y si ya llevaba número asignado, la marca `log_rotated` se grababa con uno mayor que la entrada que la había provocado y encima aparecía antes. El archivo quedaba desordenado justo donde hay que seguir el hilo de un segmento al siguiente, y el `seq` dejaba de servir para lo único que existe: distinguir «faltan líneas» de «así se escribió». Ahora la marca se lleva el número anterior, la entrada el siguiente, y leer historia y vivo seguidos da una serie consecutiva. Cuesta serializar la entrada dos veces, y sólo al rotar.

**Por qué rotar y no truncar.** Un trabajo de 90 minutos con una tormenta de reintentos puede escribir mucho, y un log que llena el disco es peor que no tenerlo. Pero lo que se busca en un log es siempre el **final** —el fallo está ahí—, así que un tope que descarta lo nuevo tira exactamente la parte útil. El tope son 512 KiB por segmento y dos segmentos: al llenarse, el vivo pasa a ser historia y empieza otro con un evento `log_rotated` que dice que hubo pérdida. Techo real: 1 MiB por trabajo y 50 trabajos en un anillo, podado al abrir uno nuevo. Una línea suelta se recorta a 8 KiB con marca visible, porque una línea mayor que el segmento entero haría que rotar no liberase nada.

**Por qué líneas independientes y escritura síncrona.** Un registro que existe para sobrevivir a una muerte del proceso no puede tener eventos esperando en una cola en memoria cuando llega esa muerte. Se escribe síncrono, una línea completa por evento, y el volumen —unos cientos de líneas de 200 bytes repartidas en noventa minutos— no justifica una cola asíncrona con su propio orden y su propio vaciado. El único daño posible es la última línea a medias, y lo cubre el lector: `parseJobLogLines` interpreta cada línea por separado, cuenta las ilegibles y sigue. Un documento único —un JSON grande, un XML— se habría vuelto ilegible entero por ese mismo corte.

**El registro nunca puede tumbar el trabajo.** Es observación: no toca el acelerador (invariante 9) ni los checkpoints (invariante 10). Toda escritura va en `try/catch` y, tras cinco fallos seguidos, el registro se apaga solo en vez de gastar el tiempo del trabajo insistiendo contra un disco lleno. Perder el registro de un trabajo de noventa minutos es malo; perder el trabajo por no poder anotarlo sería absurdo.

**Consecuencia para P1-02:** `ProviderProgress` gana un `code` opcional y el worker local lo emite en sus dos avisos de reintento, `gpu_memory_retry` y `alignment_memory_retry`. Reconocer un reintento buscando una frase dentro de `detail` ataría el registro a un texto que existe para leerse: cambiar una palabra del aviso lo dejaría mudo sin que ninguna prueba se pusiera roja. El progreso corriente no lleva código, porque miles de líneas de «va por el 43 %» enterrarían justo lo que se viene a buscar.

**Consecuencia para la interfaz:** los nombres de evento se enseñan **sin traducir**. Son el vocabulario del archivo, y traducirlos daría nueve vocabularios distintos para un archivo que sólo tiene uno; quien buscara `checkpoint_written` en el registro exportado no encontraría lo que vio en pantalla. Se traduce lo que envuelve —títulos, avisos, desenlaces—, no lo que el archivo contiene. El identificador del trabajo llega del renderer y se valida contra un patrón antes de componer ninguna ruta: sin eso, `..\..\` convertiría el visor en un lector de archivos arbitrarios del equipo.

**Qué queda fuera a propósito:** la limpieza de los registros más allá del anillo pertenece a P1-11 junto con la de las copias de la cola, y el registro no cubre lo que pasa **antes** de que un trabajo arranque —la migración de la cola al abrir la aplicación tiene su propia taxonomía de errores en D-028—.

## D-032 — Lo que la cola usa no es espacio recuperable, y la duda protege

**Estado:** vigente; implementado el 10 de agosto de 2026 con P1-11 (`apps/desktop/src/retention.ts`).

**Decisión:** el mantenimiento de disco mide por categoría, propone un plan y borra sólo tras confirmación, igual que el gestor de modelos (D-014). Encima de eso, una regla propia: **una entrada a la que se refiera un trabajo de la cola no entra en un plan de limpieza salvo que el usuario active expresamente la casilla que la incluye, y nunca en un plan automático.** Cuando no se puede determinar si una carpeta de `jobs/` pertenece a un trabajo vivo, se trata como si perteneciera.

**Motivo:** el producto se vende como «todo local» y acumulaba material del usuario indefinidamente sin decírselo ni ofrecer forma de limpiarlo; la auditoría de seguridad lo anotó como lo que hay que cerrar antes de cobrar. Pero una pantalla de limpieza mal calibrada es peor que no tenerla: un checkpoint de `jobs/` es la diferencia entre reanudar un trabajo de tres horas y repetirlo entero, y un `normalized.json` de `artifacts/` es lo que el estudio de revisión reabre. Los dos parecen archivos internos y no lo son. El error de este item no es dejar basura en disco, es tirar trabajo.

**Cómo se sabe qué está referido, y por qué eso es lo delicado:** la carpeta de `artifacts/` y el medio de una grabación o una descarga salen directos de las filas de SQLite. La carpeta de `jobs/` no: se nombra con una huella SHA-256 de la petición más el tamaño y la fecha del medio. Recalcularla en la limpieza abría la puerta a tener **dos verdades**, y el día que una de las dos cambiara la limpieza dejaría de reconocer los checkpoints vivos sin que nada fallara. Por eso `jobCheckpointName` vive en un solo sitio, la usan tanto quien crea el checkpoint como quien decide si sobra, y una prueba lee `main.ts` para comprobar que no ha vuelto a calcularla por su cuenta —el mismo tipo de verificación que hizo falta en D-030, y por el mismo motivo.

**Por qué la duda protege:** si un trabajo sin terminar no se puede situar en disco —su medio se movió, o era un enlace cuya descarga ya se limpió al cerrar—, no hay forma de saber cuál es su checkpoint. La respuesta honesta no es «entonces todos sobran» sino lo contrario: ninguno se declara sobrante y la pantalla dice cuántos trabajos no pudo situar. Un trabajo **ya terminado** cuyo medio desapareció es normal —el usuario movió el archivo después de entregar— y no bloquea la categoría entera; distinguir los dos casos es lo que hace la regla usable en vez de un candado permanente.

**Por qué la política automática es más estricta que el botón:** ante una entrada en uso, el botón puede preguntar y el barrido automático no. Sin nadie a quien preguntar, la única respuesta correcta es dejarla, así que la política automática filtra lo referido antes de planificar **y** el ejecutor rechaza cualquier plan automático que lo incluya. Por eso también viene apagada de fábrica, y sus valores iniciales sólo caducan derivados regenerables —descargas de enlaces y formas de onda—: `jobs`, `artifacts` y `recordings` arrancan en «nunca» y sólo caducan si el usuario les pone una edad. Descubrir que el programa borró trabajo tuyo por su cuenta es exactamente la sorpresa que este item existía para evitar.

**Consecuencia:** el contrato de IPC no tiene ningún campo donde quepa una ruta. `%APPDATA%` lleva el nombre del usuario (invariante 8) y una pantalla de disco es justo donde apetece enseñar rutas «para depurar»; `storageUsagePayload` y `storagePlanPayload` existen como funciones aparte precisamente para que una prueba pueda serializar su salida y comprobar que no hay ninguna. La medición usa `DesktopJobStore.listQueue`, nuevo, porque `loadQueue` devuelve a pendiente todo lo que esté en curso y consultar la cola para medir el disco habría cancelado de hecho el trabajo en ejecución. La caché de modelos no se reimplementa: la interfaz suma sus bytes para que el total no mienta y remite a la pestaña que ya sabe limpiarla.

## D-033 — La cola de SQLite no es la fuente de verdad de lo que está en uso

**Estado:** vigente; implementado el 10 de agosto de 2026 al cerrar dos bloqueantes de P1-11.

**Decisión:** el proceso principal lleva un registro en memoria —`ActiveWorkRegistry`, en `apps/desktop/src/retention.ts`— de las rutas que cada trabajo **en marcha** está usando, y la retención lo consulta **además** de la cola. Lo que aparece ahí se aparta del plan siempre, incluso con la casilla de «incluir lo que está en uso» activada, y el ejecutor lo vuelve a preguntar justo antes de borrar.

**Motivo:** D-031 apoyaba toda su protección en `listQueue()`, y para un trabajo vivo esa consulta está vacía o incompleta. Dos caminos, un solo fallo de fondo:

1. **Un trabajo en marcha puede no tener fila.** `runJob` en la interfaz llama a `window.sincro.startLocalJob(request)` directamente, y `executeNleJob` hace lo mismo desde el puente NLE. Para esos trabajos la cola devuelve vacío, así que `unresolvedJobs` es cero, `jobDirectoriesComplete` es cierto —ni siquiera se dispara la regla de la duda— y el `jobs/<huella>` con horas de checkpoints se declara sobrante. Con Azure se pierde además el `azure-checkpoint.json`, que identifica un trabajo remoto **ya pagado**.
2. **La fila de un trabajo en curso no puede nombrar sus artefactos.** `job-store.ts` prohíbe que una fila que no está `completed` lleve `result`, y la carpeta de `artifacts/` sale precisamente de `result.artifactDirectory`. No es un descuido reparable mirando mejor la cola: por mucho que se mire, el `artifacts/<jobId>` de un trabajo en curso no aparece en ella.

Las dos rompen el invariante 10 —conservar los checkpoints válidos— con el trabajo **vivo**, no con uno viejo.

**Por qué un registro en memoria y no una columna más en SQLite:** lo vivo es una propiedad del proceso, no del disco. Un registro persistido sobreviviría a un cierre inesperado y dejaría marcadas como «en uso» las carpetas de un trabajo que ya no existe, y eso es basura que el usuario no podría limpiar nunca. Al arrancar, lo vivo es exactamente lo que este proceso arranque. Por el mismo motivo `begin()` devuelve un permiso con `use()`/`release()` en vez de aceptar rutas sueltas: no hay forma de declarar una ruta sin abrir antes el permiso que alguien va a soltar, y una declaración tardía —después del `release`— se ignora en vez de resucitarlo.

**Ciclo de vida:** el permiso se abre junto al `AbortController`, **antes** de resolver las rutas, porque resolver la carpeta reanudable pide un `stat` del medio y en ese hueco el checkpoint que el trabajo va a reanudar ya está en disco; un permiso sin rutas declara la duda y con la duda no se ofrece nada. Se suelta en el mismo `finally` que borra el controlador, así que termine, falle o lo cancelen se suelta igual.

**Por qué esto no es negociable con la casilla:** lo referido por la cola es trabajo pasado, y el usuario puede decidir tirarlo. Lo que un trabajo tiene abierto ahora mismo es otra cosa: borrarlo no pierde trabajo antiguo, mata el trabajo en marcha con un ENOENT a mitad de camino. Por eso `inUse` y `referenced` son campos distintos y `inUse` se comprueba primero. La pantalla los cuenta juntos en «{n} en uso» —para quien busca espacio recuperable son lo mismo— y por eso puede ocurrir que marcar la casilla no cambie el plan si todo lo apartado estaba en uso; es preferible a inventar una segunda confirmación para un caso que ya está resuelto de la única manera correcta.

**Y el ejecutor relee:** las banderas que trae un plan se congelaron cuando se midió el disco, así que volver a mirarlas sólo atrapa un plan manipulado —que también hay que atrapar—, nunca un cambio del mundo. Entre plan y borrado hay una confirmación del usuario, y en ese hueco puede arrancar un trabajo que use justo esa carpeta. `executeStorageCleanupPlan` exige ahora un `live()` sin valor por omisión, lo invoca después de la confirmación y antes de tocar el primer archivo, y descarta el plan entero si algo pasó a estar en uso o encolado. Que no tenga valor por omisión es deliberado: quien no pueda releer tiene que escribirlo, no olvidarlo.

**Consecuencia:** `scanStorage` pide ahora `references` **y** `active`, los dos obligatorios por el mismo motivo. `AudioRecordingStore` y `RemoteMediaService` exponen `activePaths()`: una grabación abierta y una descarga de esta sesión tampoco tienen fila en la cola, y borrarlas mientras el micrófono escribe —o justo antes de encolar el video descargado— es la misma pérdida por el mismo motivo.

## D-034 — Un perfil de control de calidad mide; no recompone

**Estado:** vigente; implementado el 11 de agosto de 2026 con P1-14.

**Decisión:** un `QcProfile` declara límites y una severidad por código. `evaluateQc` los aplica en **sólo lectura** sobre los cues tal y como están. Cambiar de perfil revalida y vuelve a marcar; **no reescribe ni un cue**. Recomponer hacia un perfil existe, pero es una acción aparte y explícita del usuario, y su único puente es `subtitleConfigFromQcProfile`, al que la evaluación no llama jamás.

**Motivo:** los mismos números —caracteres por línea, líneas por cue, separación— sirven para dos cosas que no son la misma: *componer* hacia una norma produce un archivo distinto, *medir* contra ella dice si el archivo que ya existe cumple. Si elegir un perfil más estricto reenvolviera las líneas en silencio, el reporte diría «0 incidencias» sobre **un archivo que no es el que el usuario entregó**. Un instrumento de medida que corrige lo que mide no mide nada, y el documento que sale de él es un aval falso.

Está sostenido por el tipo y no sólo por la disciplina: `evaluateQc` recibe `QcMeasurableCue`, que no lleva palabras temporizadas, así que dentro de la evaluación **no hay material con el que recomponer** aunque alguien quisiera.

**Consecuencia:** el reporte publica, junto a cada incidencia, la medida, el límite y el perfil aplicado; y publica también lo que **no** comprobó —códigos que el perfil apagó, códigos que no se pudieron medir por falta de duración del medio o de cadencia—. Un reporte que calla lo que no miró se lee como un aval, y ésa es la propiedad que este módulo protege.

## D-035 — La severidad es del perfil, no del código

**Estado:** vigente; implementado el 11 de agosto de 2026 con P1-14.

**Decisión:** cada perfil mapea cada código a `blocking`, `advisory` u `off`. `DELIVERY_BLOCKING_WARNING_CODES` deja de ser una lista escrita a mano y se **deriva** del perfil predeterminado, filtrando a los códigos que existen en `SubtitleWarningCode`.

**Motivo:** la lista global fijaba para todo el mundo que la velocidad de lectura y la duración son consejo. Eso es cierto en una casa y falso en otra: hay normas donde el límite de caracteres por segundo es contractual y devuelven el archivo por pasarse. Un instrumento de entrega tiene que poder decir «aquí esto tumba la entrega» sin cambiar el programa.

**El filtro no es un detalle.** `benchmark-core` decide con esa lista si una entrega pasa, así que cambiar su contenido movería el suelo bajo mediciones ya tomadas. Por eso los códigos que sólo existen en el reporte —hoy `too_many_lines`— viven en `QC_REPORT_ONLY_CODES` y no llegan a la derivación: el perfil los mide y el compositor sigue reportando exactamente lo que reportaba. Comprobado con la lista literal, contenido y orden.

**Consecuencia:** `off` está permitido, pero el reporte enumera lo que el perfil desactivó. «Este informe no verificó la velocidad de lectura» es información que el cliente necesita; ocultarla convertiría un perfil permisivo en una forma de firmar un aval limpio sobre cualquier cosa.

## D-036 — «No lleva espacios» no significa «no se puede partir»

**Estado:** vigente; corregido el 11 de agosto de 2026 durante P1-14.

**Decisión:** una línea queda exenta del aviso `line_too_long` sólo cuando de verdad no admite ningún corte: ni un separador que parta —espacio corriente, espacios tipográficos, espacio sin ancho, pero **no** los espacios duros, que existen para prohibirlo— ni una escritura que parta entre caracteres (`INTRA_LINE_BREAKING_SCRIPTS`: han, hiragana, katakana, hangul, tailandés, lao, jemer y birmano).

**Motivo:** la regla anterior era `!line.includes(" ")`, y es **anterior a P1-14**: venía de `validateCues`. En chino y japonés ninguna línea lleva espacios, así que **la comprobación de caracteres por línea no se hacía nunca** en esos idiomas. Medido con el perfil predeterminado (42): 90 caracteres chinos, japoneses o coreanos en una línea salían sin marcar, y el documento no lo declaraba.

P1-14 no lo introdujo, pero lo volvió grave: el perfil **publica** «42 caracteres por línea» dentro de un documento que el usuario le manda a su cliente, y para una entrega en chino ese número no se verificaba jamás.

**La exención sigue existiendo y es legítima:** un token irrompible —una URL, un compuesto alemán— más largo que el límite no se arregla partiendo por un espacio que no hay, y acusarlo es ruido sobre el que el usuario no puede actuar. Lo que estaba mal era la prueba, no la idea.

**Detalles que costaron:** se usa `Script=` y no `Script_Extensions=`, porque con las extensiones U+00B7 —el punto medio que separa los nombres de los perfiles de fábrica— cuenta como han y le quitaría la exención a una línea latina sin espacios. Y no se decide por «tiene puntuación», porque el guion, la barra y el punto son justo lo que lleva dentro una URL.

**Alcance:** el cambio toca `validateCues` en toda la aplicación, y eso es correcto porque la comprobación estaba mal. Comprobado que no cambia ningún veredicto sobre el material del repositorio: el punto ciego muerde en **SRT importados y cues editados a mano**, no en lo que compone Sincro, porque el compositor une los tokens CJK con espacios. Que eso último sea tipografía incorrecta es otro problema, anotado en el backlog.


## D-037 — Un plugin de NLE escribe su propio registro, y nunca simula datos

**Estado:** vigente; implementado el 11 de agosto de 2026 al arreglar el plugin de DaVinci Resolve.

**Decisión:** un plugin de Workflow Integration escribe un registro propio en `%APPDATA%\Sincro Studio\logs\resolve-plugin.log`, redactado al escribir, y **el panel jamás inventa datos**: sin puente lo dice y se desactiva.

**Motivo, y es de los que sólo se ven midiendo:** Resolve lanza el plugin como una aplicación Electron aparte y **no muestra su salida en ninguna parte**. Comprobado sobre este equipo: los `ResolveDebug*.txt` sólo llevan el registro de Resolve, y `davinci_resolve.log` únicamente anota «Unloaded plugin». Un `console.error` dentro del plugin no lo lee nadie nunca. El plugin era ciego, y por eso «no funciona» era todo el diagnóstico disponible.

**El defecto que eso escondía.** `renderer.js` llevaba un `mockContext` de diseño —un proyecto «Kakao», cuatro pistas inventadas— y una `transcribe()` que, sin puente, simulaba una barra de progreso con `setInterval` y devolvía `C:\Sincro Studio\Timeline.srt` **como si hubiera transcrito**. Cuando el preload no cargaba, el panel enseñaba un proyecto que no existe y fingía trabajar. Un panel que aparenta funcionar es peor que uno que falla: el fallo se diagnostica, la apariencia no.

**Y por eso también se quitó el enganche de ventana.** `attach-to-resolve.ps1` hacía `SetWindowLongPtr(GWLP_HWNDPARENT)` para que el panel fuera propiedad de la ventana de Resolve —quedarse encima, minimizarse con él—, **entre procesos distintos**, que Windows no soporta y que adjunta las colas de entrada de los dos hilos. Se ejecutaba además con un `spawnSync` de PowerShell que compila C# con `Add-Type` en mitad de la creación de la ventana. Los ejemplos oficiales de Blackmagic no hacen nada parecido. Es un adorno que podía costar el plugin entero, y se cambia por una ventana normal.

**Consecuencia:** el módulo nativo se carga dentro de un `try`, para que un fallo suyo abra el panel y lo explique en vez de matar el proceso antes de que exista una ventana; cada manejador IPC pasa por `log.guard`; y el archivo de descubrimiento del puente se valida por `pid` vivo, porque un cierre forzado lo dejaba apuntando a un puerto muerto y el usuario recibía «TypeError: fetch failed».

## D-038 — El plugin transcribe el tramo In→Out y arranca su propio motor

**Estado:** vigente; implementado el 16 de agosto de 2026 tras probar el plugin dentro de Resolve.

**Decisión:** el rango **In/Out manda** sobre el cabezal, el plugin **arranca Sincro Studio** si no está, y el SRT sigue yendo al Media Pool con la **pista de subtítulos ya creada**.

**El bug que desbloqueó todo, y es el ejemplo de por qué se mide en vez de razonar.** «No se pudo configurar la salida WAV» sobre un Resolve que ofrece `Wave → wav`. Medido con el registro del plugin: `GetRenderCodecs("wav")` devuelve `{}`. No es un error de Resolve —WAV es PCM sin comprimir y no hay familia de códecs que elegir—, pero el código exigía un códec para dar el formato por bueno y **descartaba el único formato que servía**. Ahora un formato sin códecs se intenta con la cadena vacía, y el resultado **se relee con `GetCurrentRenderFormatAndCodec`** en vez de creerle al valor de retorno: un `true` optimista habría producido un MP4 donde se espera un WAV, y eso no se descubre hasta que el render termina.

**Una hipótesis anterior quedó desmentida y conviene que conste.** Se atribuyó ese fallo a la forma de la colección —que `Object.entries` no supiera recorrerla— y se escribió un lector tolerante. El registro demostró que la colección **siempre fue un objeto plano** y que `Object.entries` funcionaba. El lector tolerante se conserva porque no estorba y cubre `Map` y claves heredadas, pero no era la causa.

**In/Out.** `GetMarkInOut()` da las marcas en fotogramas relativos al inicio de la timeline y `SetRenderSettings` acepta `MarkIn`/`MarkOut`. La trampa está escrita en la documentación de Resolve y costaba el arreglo entero: **`SelectAllFrames: true` hace que `MarkIn` y `MarkOut` se ignoren**, y era justo lo que se enviaba. Sin marcas se conserva el comportamiento del cabezal, porque es el que ya usaban los trabajos hechos. Un rango invertido o de duración cero se descarta en vez de corregirse: renderizar un tramo que el usuario no marcó es peor que caer al cabezal.

**El motor se arranca solo.** Abrir el panel dentro de Resolve y que lo primero que diga sea «abre otra aplicación» convierte una función en un trámite: el motor es un detalle de implementación, no algo que el montador tenga que saber que existe. El instalador escribe la ruta en `engine.json` porque el plugin vive en ProgramData y no puede adivinarla; sin ese archivo no se inventa nada y se pide abrirla a mano. Se lanza **desprendido** (`detached` + `unref`) a propósito: colgado del plugin, cerrar el panel mataría una transcripción de media hora. Y se comprueba antes de renderizar, no después: aislar pistas y renderizar tarda minutos, y descubrir al final que no hay a quién mandarle el audio los desperdicia.

**Lo que NO se puede hacer, comprobado en el SDK de Resolve 20.2 para que nadie lo vuelva a buscar:** no hay forma de crear los cues de una pista de subtítulos desde un script. `ImportIntoTimeline` sólo acepta AAF; `ImportMedia` deja el archivo en el Media Pool; `AppendToTimeline` admite `mediaType` de vídeo o audio pero no de subtítulo; `CreateSubtitlesFromAudio` transcribe con el motor de Resolve, no importa el nuestro. Automatizar el arrastre con el ratón lo prohíbe el invariante 12, y con razón: se rompe al cambiar el tema, la resolución o el idioma. Así que se hace lo único honesto —importar al Media Pool y **crear la pista de subtítulos si no hay ninguna**— y el panel **dice** que ese arrastre queda pendiente y por qué. Callarlo dejaría al usuario esperando algo que no va a pasar.

## D-039 — El códec del WAV es `lpcm`, y el objeto de Resolve tiene que ser el de promesas

**Estado:** vigente; implementado el 16 de agosto de 2026. **No comprobado con un render real todavía.**

**El dato que lo desbloquea, y cómo se consiguió.** `GetRenderCodecs("wav")` devuelve `{}` y la documentación no dice qué pasarle entonces a `SetCurrentRenderFormatAndCodec`. La respuesta no estaba en ningún manual: estaba en el disco. Resolve guarda cada trabajo de render que se le encarga en `Batch Renders\*.xml`, y en este equipo hay **1822**. De ellos, **85 son WAV y los 85 llevan `RecordFormatSubType=lpcm`** (más `aud_codec=lpcm` en su mapa de información extra). El patrón se generaliza: en los trabajos de sólo audio, el hueco del subtipo lo ocupa el códec de **audio** —mov+lpcm, mp4+aac, mp3+mp3—, lo que además explica por qué la lista de códecs de Wave sale vacía: esa llamada enumera códecs de **vídeo**, y Wave no tiene ninguno, pero el argumento sí hay que rellenarlo.

**Cómo se etiqueta ese hallazgo, y por qué importa.** En el código va como `origen: "escrito-por-resolve"`, no como `"ejemplo-real"`. Lo verificado es que `lpcm` es lo que la propia aplicación escribe en sus trabajos; que sea el argumento que esta API acepta **no lo respalda ninguna documentación ni ningún ejemplo**. El literal viaja al registro y a la tabla del mensaje de error, así que decide cuánto se fía quien lo lea después.

**`GetResolvePromise()` y no `GetResolve()`.** El README de Workflow Integrations distingue las dos: la de promesas devuelve un objeto cuyas llamadas devuelven promesas; la otra bloquea. El plugin usaba la bloqueante, y ahí `await` no espera nada —la llamada retiene el hilo—, de modo que el `Promise.race` que envuelve cada peldaño **no podía dispararse jamás**: el temporizador ni siquiera corre mientras el hilo está tomado. Los topes de tiempo existían sobre el papel y no en los hechos, y es lo que explica que una llamada se comiera 10,5 segundos sin que nada la interrumpiera.

**El desplazamiento que se aplicaba dos veces.** `placementOffsetMs` significa dos cosas: dónde colocar el SRT en la timeline —siempre— y por dónde empezar a escuchar el archivo, que **sólo** aplica cuando el render trae la timeline entera. Con marcas In/Out, Resolve entrega el audio ya recortado desde la marca, así que saltar otra vez ese offset se comía el principio del tramo: un fragmento marcado en el minuto 10 se habría transcrito desde el minuto 20 del material. Lo distingue `audioStartsAtPlacement`, y ausente significa «cliente anterior a las marcas», que conserva el salto de siempre. Este defecto habría hecho que el intento siguiente **pareciera seguir roto aunque el render por fin funcionara**.

**Y una lección de proceso.** La tanda anterior dejó el código corregido en el repositorio y **el plugin instalado siguió siendo el viejo**, con lo que la siguiente pulsación del usuario habría medido código antiguo y la ronda entera no habría valido nada. Instalar es parte de terminar: el plugin no vive en el repositorio, vive en ProgramData.

## D-040 — La precisión es un parámetro del motor, y el requisito no es lo mismo que lo medido

**Estado:** vigente; implementado el 16 de agosto de 2026. **Medido en una sola tarjeta; sin comprobar en un trabajo largo real.**

**El caso que lo motiva.** Transcribiendo desde el plugin de DaVinci Resolve, con Resolve abierto, el motor no arrancaba: 2.669 MiB libres frente a 5.900 exigidos. El consejo era «cierra DaVinci Resolve» dirigido a alguien que acababa de pulsar Transcribir **dentro** de DaVinci Resolve. No es un descuido de redacción: es el caso de uso.

**Lo medido, en esta máquina, con Resolve abierto y sobre audio real del usuario** (RTX 3070 de 8 GiB, 1.481 palabras en dos idiomas):

```text
              pico VRAM    generate() 120 s    divergencia vs float16
float16         4.371 MiB       2,88 s                 —
int8            2.667 MiB       3,80 s               0,42 %
nf4 (4 bits)    1.835 MiB       1,09 s               0,34 %
```

**4 bits es más rápido, no más lento**, y la ganancia está localizada: cuantizar sólo el decodificador conserva la velocidad, así que viene de ahí —es autorregresivo y va limitado por ancho de banda—. 8 bits, con su descomposición de valores atípicos, es la más lenta de las tres. Sobre 24 minutos de material el trabajo entero tardó 31,0 s en float16 y 15,0 s en nf4.

**Una variante que parecía sensata quedó descartada por medición:** excluir el codificador de audio de la cuantización pierde el 93 % del ahorro —el codificador es el 84 % de las 515 capas— y da **exactamente la misma divergencia**. No compra calidad.

**El hallazgo de fondo, y es el que cambia el diseño: el umbral era un falso negativo.** Con un proceso lastre que dejó la tarjeta en 2.559 MiB libres —menos que los 2.669 del caso real— float16 **cargó y transcribió, con texto idéntico**. El motor no arrancaba por la puerta, no porque la tarjeta no diera de sí. El 5.900 salía de un pico sobre 189 minutos y se usaba como condición de entrada.

De ahí la decisión: **el requisito y el pico medido son dos números distintos y deciden cosas distintas.** Por debajo del pico **medido** se detiene, porque hay evidencia de que hace falta. Entre el pico medido y el requisito **extrapolado** se arranca y se avisa, porque lo único que se sabe es que sobre material muy largo *podría* no bastar, y negarle a alguien un trabajo que va a funcionar es peor que advertirle. El suelo es **por precisión**: con uno global, nf4 quedaba bloqueado con 2.669 MiB teniendo un pico medido de 2.328 — el mismo falso negativo reproducido a menor escala.

**Nunca se degrada en silencio.** El motor no cambia los bits por su cuenta: hace falta permiso explícito, y lo que se transcriba con la precisión reducida queda anotado fragmento a fragmento en el resultado y en el `.qa.json`. Un subtítulo entregado a un cliente tiene que poder decir con qué se hizo.

**Los checkpoints se invalidan sólo hacia abajo.** Un bloque hecho con menos fidelidad de la pedida se descarta y se vuelve a transcribir; uno con más se conserva. Invalidar en los dos sentidos rompería la invariante 10 donde sí funciona —bajar a nf4 por falta de memoria y reutilizar lo confirmado en float16, que es más fiel que lo que ese intento pide— y obligaría a repetir horas de GPU para empeorar el texto.

**Lo que NO se puede afirmar todavía, y conviene que conste:** no hay transcripción humana de referencia en este repositorio, así que **no se ha calculado WER**. El 0,34 % es divergencia respecto a float16, que es otra cosa: float16 es la referencia por convención, no por ser correcta. Si float16 se equivoca y la cuantizada acierta, ahí cuenta como divergencia igual. Y el suelo de evidencia sale de **una** tarjeta con **un** controlador: WDDM desaloja memoria a la RAM del equipo, y eso es justo lo que permitió que float16 sobreviviera; en Linux o con TCC esa red no existe.

## D-041 — Lo que se mide es lo que este intento colocó, no lo que hay en la pista

**Fecha:** 17 de agosto de 2026. **Estado:** aplicado.

Colocar un SRT en Resolve es a ciegas: `AppendToTimeline` ignora `trackIndex` y `recordFrame` para un clip de subtítulo y devuelve un solo elemento aunque haya creado dieciséis. La única forma de saber dónde cayó es leer la pista después. Mientras se exigió que la pista destino estuviera **vacía**, «lo que hay en la pista» y «lo que acabamos de colocar» eran lo mismo, así que medir con `Math.min` sobre sus elementos funcionaba.

Al permitir colocar sobre una pista con trabajo del usuario —D-039, porque él va subtitulando varias cosas seguidas en la misma pista y exigirla vacía equivalía a no colocar nunca— esa igualdad dejó de valer, y nadie lo notó porque **la prueba que cubría el caso comprobaba que ya no se rechazara, no que se midiera bien**. Con 481 cues suyos empezando en el fotograma 356, el mínimo pasó a ser el primero de ellos: el plugin concluyó que Resolve había dejado el subtítulo 285.501 fotogramas —3 h 18 min— antes de lo pedido, retiró una colocación que podía estar perfecta y le enseñó al usuario un error largo sobre un desfase que no existía. Desde su lado: «no importó nada».

**La decisión:** el conjunto de cues propios se calcula **una sola vez** por intento, comparando por identidad (`GetUniqueId`, con respaldo por inicio/fin/nombre) una foto de la pista de antes con otra de después, y ese conjunto es el que se mide **y** el que se retira. Se calcula una vez porque cada clave cuesta una llamada a Resolve por elemento y la pista del usuario puede tener centenares.

**Y si no se puede saber cuáles son los nuestros, no se hace ninguna de las dos cosas.** Ni medir ni borrar: las dos necesitan el mismo dato, y equivocarse en la segunda cuesta trabajo ajeno. El panel dice que se colocaron y que hay que mirarlo.

**Lo que esto enseña, que es lo que importa para la próxima:** la compuerta de pista vacía no era sólo prudencia, era el supuesto del que dependía una medida que no lo decía en ninguna parte. Quitar una restricción obliga a buscar qué se apoyaba en ella; aquí el precio de no buscarlo fue una vuelta entera del usuario y una colocación buena destruida.

## D-042 — El puente declara qué sabe hacer, y una versión anterior se dice en vez de degradar

**Fecha:** 17 de agosto de 2026. **Estado:** aplicado.

El plugin instalado estaba al día y la aplicación que arrancó era una compilación de dos días antes: `dist` no se había regenerado. No mandaba `relativeSrtPath` ni `firstCueMs` y no tenía la ruta `GET /v1/jobs/:id/srt`.

Cada pieza degradaba con elegancia por separado, y eso fue exactamente el problema. Sin SRT relativo el plugin cae al absoluto, que lleva los tiempos de la timeline dentro y sale desplazado por el punto de inserción. Sin `firstCueMs` da el primer cue por cero, así que la corrección que debía arreglarlo calcula mal. Y al pedir el SRT desplazado, la ruta no existía y el usuario recibió, al final de una transcripción de un minuto, «Ruta del puente NLE no encontrada» — una frase que no le dice nada de lo que ocurre.

**La decisión:** el puente publica `contract` en el archivo de descubrimiento y en `/v1/status`, y el plugin lo comprueba **antes de renderizar**. Si es menor del que necesita, se detiene y dice en una frase qué pasa y qué hacer. Se sube ese número cada vez que el plugin pase a necesitar algo que un puente anterior no da.

**El criterio general:** degradar en silencio sólo vale cuando el resultado sigue siendo correcto. Cuando la degradación produce un resultado equivocado —un subtítulo tres horas más allá— hay que pararse y decirlo. Tres respaldos razonables uno a uno se compusieron en un fallo que no se parecía a ninguno de los tres.

## D-043 — Las marcas del usuario se pueden mover si devolverlas no exige borrarlas

**Fecha:** 17 de agosto de 2026. **Estado:** REVERTIDA el mismo día por D-044, a petición del usuario. Se conserva porque la medición que contiene sigue siendo válida y explica por qué se llegó a D-044.

D-039 decidió no tocar las marcas In/Out **nunca**, porque una corrección que hay que deshacer depende de poder deshacerla y en este equipo está medido que `ClearMarkInOut` lanza «Clearing marks failed». La medida era correcta; la conclusión, demasiado gruesa.

Escribir marcas **sí** funciona: `SetMarkInOut` devolvió `true` y la relectura lo confirmó. Lo que falla es borrarlas. Así que la pregunta no es si tocarlas sino si **restaurarlas necesita un borrado**, y eso lo contesta `planMarkRestore` sin adivinar: con marcas ya puestas y el mismo rango en vídeo y audio —el caso del usuario— devolverlas es un solo `SetMarkInOut` con los valores originales. Sin marcas previas, en cambio, restaurar exige borrar, y ahí se sigue sin tocar nada.

**Importa porque era el único mecanismo que quedaba.** Medido el 17 de agosto: la timeline acaba en el fotograma 287315 y `AppendToTimeline` dejó el bloque en el **287316**, 1459 fotogramas *por delante* del sitio pedido. Desplazar el SRT no puede corregir eso —haría falta un desplazamiento negativo y un SRT no tiene tiempos negativos—, así que mover las marcas hacia atrás es la única palanca que queda.

**Y planificar una corrección que no se va a ejecutar es peor que no planificarla.** Con las marcas bloqueadas, `planPlacementCorrection` devolvía `via: "marcas"`, el bucle no las escribía, el intento siguiente repetía el anterior con todo idéntico y la comprobación de «insertó en el mismo fotograma con marcas distintas» concluía en firme sobre un experimento que **nunca ocurrió** — además de colocar y retirar dieciséis cues por segunda vez para nada. El planificador recibe ahora `puedeMoverMarcas` y se rinde diciendo la verdad en vez de proponer lo imposible.

**Lo que todavía no se sabe, y cómo se va a saber.** El punto de inserción medido (287316) coincide a la vez con «final de la timeline + 1» y con «final del contenido de la pista», porque el usuario tiene subtitulado hasta el final. Son dos hipótesis con consecuencias opuestas —la segunda se arregla colocando en una pista vacía, la primera no se arregla desde el plugin— y hasta ahora nada las separaba. El registro anota desde esta versión `finDeLaPista` junto a `finDeLaTimeline`, que es una llamada y las separa.

## D-044 — Las marcas In/Out no se escriben nunca, y el cabezal es la palanca

**Fecha:** 17 de agosto de 2026. **Estado:** aplicado. **Sustituye a D-043.**

Decisión del usuario, dicha con el caso delante: *«no quiero limpiar los marcadores in y out en ningún caso, quiero que se mantengan donde los dejé, pero siguen siendo referencia para la creación del subtítulo»*.

D-043 había afinado la regla —mover las marcas sólo cuando devolverlas no exigía `ClearMarkInOut`— y técnicamente era correcta. Pero el tramo marcado es trabajo suyo y quien decide cuánto riesgo vale una función es él. Se revierte.

**Y se revierte de forma estructural, no como política.** Se borraron `planMarkRestore` y `markClearAttempts` del núcleo y toda llamada a `SetMarkInOut`/`ClearMarkInOut` del plugin; una prueba lo comprueba sobre el fuente de los dos archivos. La diferencia importa: una política depende de que el código la respete en **todos** los caminos —incluidos los que ninguna prueba recorre, y un `finally` que no se alcanza—, mientras que una llamada que no existe no puede ejecutarse por accidente. Que las marcas sigan iguales se comprueba igualmente al terminar, releyendo.

**Lo que queda como palanca es el cabezal.** Hace falta alguna: está medido que Resolve pega el bloque al final de la timeline, **por delante** del sitio pedido, y desplazar el SRT sólo empuja hacia delante porque no existen los tiempos negativos. El cabezal es de otra naturaleza —no es trabajo del usuario sino dónde está mirando—, se lee con `GetCurrentTimecode`, se escribe con `SetCurrentTimecode` y se devuelve al terminar, y ninguna de esas llamadas es la que falla en este equipo.

**Que `AppendToTimeline` lo tenga en cuenta no está comprobado**, y el README dice «appends», que sugiere el final y no el cabezal. Por eso se prueba en vez de suponerse: si el punto de inserción no se mueve, el plugin lo dice habiéndolo comprobado. Es la diferencia con la vuelta anterior, donde se concluía «insertó igual con marcas distintas» sobre un experimento que nunca ocurrió.

`SetCurrentTimecode` acepta timecode y la corrección se piensa en fotogramas, así que se añadió `framesToTimecode` como inverso **exacto** de `timecodeToFrames` —un fotograma perdido al convertir es un fotograma de desfase en el subtítulo—. La prueba que lo defiende es de ida y vuelta sobre miles de valores en cinco tasas, drop-frame incluido, donde el redondeo ingenuo se desvía y no se nota hasta pasada una hora de timeline.

## D-045 — Colocar el subtítulo en un fotograma elegido es imposible con esta API, y qué se hace en su lugar

**Fecha:** 17 de agosto de 2026. **Estado:** aplicado. **Cierra la investigación abierta en D-039.**

El registro del 17 de agosto a las 21:54 separó por fin las dos hipótesis que llevaban tres vueltas confundidas, porque el plugin empezó a anotar las dos cifras juntas:

```text
finDeLaPista: 273714 · finDeLaTimeline: 287315 · punto de inserción: 287316
```

**El punto de inserción es el final de la TIMELINE más uno, no el final del contenido de la pista.** Eso descarta de paso la última idea que quedaba sin probar —colocar en una pista de subtítulos vacía—: una pista vacía no cambia dónde acaba la timeline.

Las cinco palancas posibles están agotadas, y las cinco se descartaron **midiendo**:

| Palanca | Veredicto |
| --- | --- |
| `recordFrame` | Se ignora para un clip de subtítulo (16 de agosto). |
| `trackIndex` | Se ignora: se pidió la pista 2 y los cues fueron a la 1 (16 de agosto). |
| Desplazar el SRT | Sólo empuja hacia delante, y el punto de inserción ya está por delante. Un SRT no tiene tiempos negativos. |
| Marcas In/Out | No se escriben en ningún caso, por decisión del usuario (D-044). |
| Cabezal | No mueve el punto de inserción —verificado en el sitio, `coincide: true`, y el punto salió idéntico— **y borraba las marcas del usuario**. |

Lo del cabezal merece quedar escrito porque fue un daño real. La pasada de las 19:40 tenía las mismas marcas, los mismos dos `AppendToTimeline` y los mismos dos `DeleteClips`, y terminó con `marksRestored: true`. La única llamada nueva a las 21:54 fue `SetCurrentTimecode`, y las marcas acabaron en «sin marcas». El plugin trabaja desde la página Deliver, donde el rango In/Out **es** el rango de render: mover el cabezal ahí lo resetea. Se quitó la llamada.

**Qué se hace en su lugar.** No retirar los cues. Caen detrás de todo el contenido, donde no se superponen a nada, y son dieciséis cues correctos a los que sólo les falta la posición; moverlos son cuatro teclas con precisión de fotograma —seleccionarlos, `Ctrl+X`, cabezal al punto In, `Ctrl+V`—. Retirarlos deja al usuario sin nada después de esperar la transcripción entera. Se dejan **sólo** cuando caen detrás de todo, que es lo que los hace inofensivos; si caen dentro del montaje se siguen retirando, porque ahí sí estorban y se confunden con su trabajo.

Y no se reintenta: sin ninguna palanca que probar, un segundo intento sólo gasta el tiempo del usuario y coloca y retira los cues una vez más para nada.

**Lo que queda vivo como idea, sin implementar:** exportar la timeline a OTIO o FCPXML con los subtítulos ya colocados e importarla como timeline nueva. `ImportTimelineFromFile` los admite, pero crea una timeline aparte en vez de tocar la del usuario, así que es otra función y no un arreglo de ésta.

## D-046 — Colocar borra las marcas In/Out, y por eso hay que devolverlas

**Fecha:** 18 de agosto de 2026. **Estado:** aplicado. **Corrige el diagnóstico de D-045.**

**Primero, el error.** D-045 culpó a `SetCurrentTimecode` de borrar las marcas del usuario. Estaba mal, y el razonamiento era defectuoso de una forma que conviene dejar escrita: se apoyó en que la pasada de las 19:40 había terminado con `marksRestored: true`, pero **ese valor nunca se midió**. El código de entonces hacía

```js
const restauracion = marcasTocadas ? await restaurarMarcas(...) : { igual: true, marcas: marcasIniciales };
```

es decir, cuando no había tocado las marcas afirmaba que seguían bien **sin releerlas**. Un dato que se afirma sin mirar no es evidencia, y aquí se usó como pieza central de una deducción. El cabezal sí resultó inútil para mover el punto de inserción —eso sigue en pie— pero no era el culpable.

**Lo que de verdad pasa:** colocar borra las marcas. El registro del 18 de agosto lo enseña sin ambigüedad: a las 04:46:23 estaban puestas (285857-287314); a las 04:46:51, en la pasada siguiente, el render salió con `SelectAllFrames: true` y sin `MarkIn`. Entre medias sólo hubo `ImportMedia` y `AppendToTimeline`.

**Y encadenaba un desastre completo**, que es como lo vio el usuario. Sin marcas, la pasada siguiente renderiza la timeline entera, el panel cae a «desde el cabezal», el motor salta al cabezal dentro de ese audio y transcribe un trozo pequeño que nadie pidió, y ese trozo se coloca al final. Cuatro síntomas distintos, una sola causa.

**La decisión:** el plugin sigue sin escribir marcas para colocar, pero **las devuelve** cuando Resolve se las lleva. No es lo mismo: se escribe exactamente lo que el usuario tenía, sólo cuando ya no está, y se verifica releyendo. Es la condición que él mismo puso: *«si tiene que quitar y luego los puede volver a poner, sería equivalente a no quitarlos»*.

`ClearMarkInOut` sigue sin usarse nunca —es la llamada que lanza en este equipo—, y ya no hace falta: se restaura desde una timeline sin marcas, así que basta escribir por tipo. Una prueba comprueba sobre el fuente que sólo existe **una** llamada a `SetMarkInOut` y que vive dentro de `devolverMarcas`.

**Además, el botón del panel mentía.** Llevaba «Transcribir desde cabezal» escrito a mano en el HTML, siempre, hubiera marcas o no. Con un tramo marcado transcribía el tramo correctamente y el rótulo prometía otra cosa, así que era imposible distinguir una etiqueta vieja de un plugin que ignoraba las marcas. Ahora lo pone el renderer desde el contexto, y el contexto se relee al recuperar el foco: las marcas se ponen en Resolve, o sea después de salir del panel.

## D-047 — Bajar la precisión se pregunta antes, no se cuenta después

**Fecha:** 18 de agosto de 2026. **Estado:** aplicado.

Petición del usuario, y corrige un defecto de fondo. Bajar de float16 a cuatro bits **cambia el resultado que el montajista va a entregar**, y ocurría en silencio: una casilla lo autorizaba de una vez para siempre y el panel lo mencionaba al terminar. Enterarse de que el SRT salió en nf4 cuando ya está entregado no es información, es una disculpa.

Ahora se pregunta **antes de empezar**, con los números encima: cuánta memoria libre hay, cuánta falta y qué precisión sí cabe. Tres respuestas, porque dos no bastan:

- **Continuar con la reducida** — se transcribe con la que cabe.
- **Intentarlo con la pedida** — respuesta legítima: puede haberse liberado memoria entre medias, y forzarle a aceptar la bajada sería decidir por él.
- **Cancelar** — no se toca nada. Es la que hace que preguntar sirva de algo; sin ella, «preguntar» es avisar.

**Y sólo se pregunta cuando hay algo que decidir.** El puente contesta con `localEngineMemoryReport`, el mismo cálculo que usa la aplicación y no una copia —dos reglas para la misma decisión acaban discrepando, y la que discrepe en silencio sería ésta—. Su campo `offered` sólo trae una precisión más baja cuando la pedida no cabe y la otra sí; si cabe, no se molesta a nadie. Preguntar cuando no hay nada que decidir es ruido, y el ruido acaba en que nadie lee los avisos.

Hace falta contrato 3 del puente (`GET /v1/preflight?precision=`). Con una aplicación anterior no se puede preguntar, y entonces vale la casilla como antes: quitarle al usuario la autorización que acababa de dar sería peor que no preguntar. Ese retorno temprano llegó a fijar `fallback: false` y se comía la casilla; lo cazó una prueba.

La pregunta se dibuja **dentro del panel** y no con `confirm()`: hacen falta tres respuestas y no dos, y un diálogo nativo dentro de un plugin de Resolve se abre detrás de la ventana equivocada más veces de las que conviene.

## D-048 — Un trabajo que termina tiene que decir que terminó

**Fecha:** 18 de agosto de 2026. **Estado:** aplicado.

El panel dejaba el resumen de la colocación y volvía a habilitar el botón con el mismo rótulo que antes de empezar. La pantalla final era indistinguible de la inicial, así que parecía que faltaba algo por hacer — que es literalmente lo que reportó el usuario.

Ahora el mensaje empieza por **«Transcripción completada · N subtítulos»**, o «terminada con avisos» cuando hay algo que mirar, y el botón pasa a decir «Transcribir otra vez». Repetir es legítimo —se puede cambiar el tramo o las pistas— pero tiene que verse como una repetición y no como una tarea pendiente.

El rótulo se calcula en un solo sitio (`etiquetaDelBoton`) precisamente porque antes estaba escrito a mano en el HTML y no cambiaba nunca; ver D-046.

## D-049 — El experimento de la página Edit, y por qué se desentierra la palanca del cabezal

**Fecha:** 18 de agosto de 2026. **Estado:** aplicado. **Matiza D-045; el objetivo lo fijó el usuario.**

El objetivo quedó dicho con sus palabras: *«que se monte en la misma línea de tiempo los subtítulos y para la percepción del usuario no se mueva nada de lo que hizo, solo se aumenten los subtítulos»*. Eso descarta la vía de la timeline nueva como solución principal —crea otra timeline— y deja una sola candidata que lo cumple entero.

**El agujero de D-045:** las 14 mediciones que concluyeron «el punto de inserción es el final de la timeline y no se puede mover» se hicieron **todas con la página Deliver abierta**, porque el render la deja puesta y el plugin colocaba sin salir. En Resolve la semántica de inserción depende de la página en la interfaz —en Edit los edits van al cabezal; «Append at End» es una acción aparte— y nadie ha medido `AppendToTimeline` con un subtítulo desde Edit. Probabilidad honesta: **baja** («append» sugiere final incondicional). Coste: una pasada. Premio: el objetivo entero.

**Lo que se montó, autodecisorio en una pasada:**

1. `importSrt` abre la página **Edit** antes de colocar y devuelve la que estuviera al terminar.
2. Si el bloque cae después de lo pedido, el motor lleva el cabezal al fotograma objetivo —sólo si `pagina === "edit"`, verificando el movimiento por relectura— y coloca otra vez. Si la inserción lo siguió, aterriza exacto: objetivo cumplido. Si sale idéntica, se concluye con medición y los cues quedan al final con las instrucciones de siempre.
3. El cabezal se devuelve en el `finally`, verificado releyendo; las marcas que la colocación borra ya se devuelven desde D-046.
4. **En la misma pasada** se exporta la timeline a DRT y FCPXML 1.10 (`artifacts/timeline-muestras/`, un archivo por trabajo — invariante 7). Son las muestras que deciden la Ruta B de P1-21 sin gastar otra sesión: si el DRT es editable y lleva subtítulos, existe la vía sin pérdidas para el plan de respaldo.

**Por qué esto no repite el accidente de las marcas:** D-046 demostró que las borraba la colocación, no `SetCurrentTimecode`, y la devolución de marcas ya existe y se verifica. Aun así la palanca queda detrás de tres candados: página Edit, movimiento verificado por relectura, y devolución en el `finally`. Una prueba sobre el fuente exige exactamente dos escrituras (mover y devolver) y la puerta de página escrita en la condición.

**El plan de respaldo si el experimento pierde** (Ruta B de P1-21, reformulado al objetivo): clonar la timeline por archivo con los cues ya colocados y conservar la original renombrada como copia de seguridad. Perceptualmente es «la misma timeline con subtítulos», pero sólo si el viaje DRT es sin pérdidas — lo dirán las muestras. Hasta entonces, no es solución principal sino respaldo.

### D-049 · Resultado del experimento (18 de agosto de 2026, 09:35)

**La Ruta A está muerta, y esta vez con el experimento hecho de verdad.** Desde la página Edit, con el cabezal verificado en `03:18:30:17` (`coincide: true`), la inserción salió `287316` —el final de la timeline— en los dos intentos, idéntica. `AppendToTimeline` pega al final incondicionalmente: ni página, ni cabezal, ni marcas, ni `recordFrame`, ni `trackIndex`. **La API de scripting no permite colocar un subtítulo en un fotograma elegido. Cerrado.**

Las salvaguardas funcionaron: marcas intactas (`marksRestored: true`), cabezal devuelto (`coincide: true`), el intento fallido retirado y los cues finales al final de la timeline con las instrucciones.

**La sonda de muestras falló y se rehízo.** `resolve.EXPORT_DRT` y `EXPORT_FCPXML_1_10` **no existen en el objeto JS**: las constantes están registradas dentro de Resolve.exe para el binding de Python (comprobado: los nombres aparecen en Resolve.exe y no en fusionscript.dll ni en `DaVinciResolveScript.py`) y el envoltorio de Workflow Integration no las expone. En su lugar quedó una sonda estilo escalera: `Timeline.Export(ruta, n)` para n = 0…16, un archivo por candidato con tamaño y primeros bytes anotados, marca de «ya corrió» para no repetirse. La identificación se hace leyendo los archivos desde fuera, sin gastar otra sesión.

**La Ruta B pasa a ser el único camino** hacia «misma timeline, nada se mueve, sólo aparecen los subtítulos» — en su variante clon-y-respaldo, condicionada a que el viaje DRT sea sin pérdidas. La próxima transcripción del usuario deja las muestras en `artifacts/timeline-muestras/`.

## D-050 — La Ruta B existe: el DRT es un ZIP con XML editable, y los cues se pueden mover ahí

**Fecha:** 18 de agosto de 2026. **Estado:** cirugía hecha y verificada; pendiente la importación de prueba del usuario.

**La sonda de exportación corrió en la pasada de las 15:07 y mapeó la API entera.** `Timeline.Export(ruta, n)` con n = 0…16, identificado por firma de archivo:

```text
0 = AAF (binario)              6,7 = vacíos (¿HDR sin metadatos?)   12-14 = Dolby Vision XML
1 = DRT ← Resolve le añade     8,9 = JSON «JSONInfo» (HDR10)        15 = OTIO (JSON, 11 MB)
    la extensión él mismo      10,11 = texto CSV / TAB              16 = ALE (extensión añadida)
2 = EDL   3 = FCP7 XML         4 = FCPXML 1.8   5 = FCPXML 1.9
```

Dos hallazgos que deciden el plan:

- **Los FCPXML exportados no llevan NI UN caption** (medido con la pista de 497 cues delante): esa vía muere.
- **El DRT es un ZIP** (project.xml + MediaPool/Master/MpFolder.xml + SeqContainer/<uuid>.xml) y el XML de la secuencia lleva la pista de subtítulos entera y legible: `<SubtitleTrackVec>` → `Sm2TiTrack` → `Items` → un `Sm2TiGenerator` por cue con `<Name>` (el texto), `<Start>` (fotograma), `<Duration>`, más un `FieldsBlob` binario propietario que repite el texto y el estilo dentro (con pinta de protobuf + zlib).

**La consecuencia práctica:** no hace falta sintetizar el blob —el riesgo grande— porque los 16 cues mal colocados **ya están en el DRT**; basta editarles el `<Start>`. Cirugía hecha sobre la muestra real: −1459 fotogramas a los 16 (287316→285857 … 288735→287276), sólo dentro de `SubtitleTrackVec`, verificada por relectura (16 nuevos presentes, 0 restos, 497 cues totales). Reempaquetado con un ZIP mínimo propio (método almacenado, barras normales) en `artifacts/timeline-muestras/Timeline 4 subtitulada.drt`.

**Lo que decide la importación de prueba** (`File → Import → Timeline`, crea una timeline NUEVA, no toca la del usuario): si el `<Start>` manda sobre el timing que el blob pueda llevar dentro, y si el resto de la timeline sobrevive el viaje. Si sí, la Ruta B se automatiza entera en el plugin: exportar DRT (constante 1, medida), editar los Start de los cues recién colocados, reimportar y verificar por la API. El usuario acabaría con su timeline clonada, idéntica, con los subtítulos en su sitio, y la original como respaldo.

## D-051 — La Ruta B, automatizada: el clon nace con los subtítulos en su sitio

**Fecha:** 18 de agosto de 2026. **Estado:** implementado y probado contra archivos DRT reales; pendiente la primera pasada real.

La importación manual del usuario confirmó la mitad que faltaba de D-050: **el `<Start>` del XML manda** — los 16 cues movidos a mano aparecieron en su fotograma con el texto intacto y la timeline íntegra. Con eso, el ciclo entero pasó al plugin.

**Por qué no puede ser «la misma timeline», dicho de una vez:** la timeline viva está en la base de datos del proyecto y la API sólo sabe añadirle subtítulos al final, borrarlos o leerlos (todo lo demás está medido y muerto: D-045, D-049). El archivo DRT es una foto; para materializarla sólo existe `ImportTimelineFromFile`, que **crea una timeline nueva** — no hay «reemplazar». Y editar la base de datos por detrás con Resolve abierto es la única línea que no se cruza: formato indocumentado, riesgo real de corromper el proyecto. El clon es la misma timeline bit a bit —nace de su propia exportación— más los subtítulos; el único coste es cambiarse a ella.

**El flujo, con verificación en cada eslabón (`clonarConCuesEnSuSitio` en `nle-placement.cjs`):**

1. Los cues caen al final (medido, inevitable) → se exporta la timeline con `Timeline.Export(ruta, 1)` — el 1 es el tipo DRT **medido por la sonda**, no documentado; si otra versión lo cambia, el archivo no aparece y el clonado se rinde diciendo por qué.
2. Los cues nuestros se identifican **dentro del archivo** (todos los `Start` ≥ aterrizaje; tienen que ser exactamente los colocados, o ambigüedad y no se clona).
3. `nle-drt.cjs` los mueve: ZIP leído y reescrito a mano, edición sólo dentro de `<SubtitleTrackVec>`, **todo o nada** — un clon a medio mover es una timeline que parece correcta y no lo es.
4. `ImportTimelineFromFile` importa el clon y **se verifica por la API** que cada cue esté en su fotograma antes de anunciar nada.
5. Sólo entonces se retiran los cues sueltos del original, que queda limpio como respaldo. Si cualquier eslabón falla, desenlace de siempre: cues al final, cuatro teclas, y el motivo del clonado fallido en el mensaje.

Mutaciones comprobadas: delta roto lo caza la verificación; verificación quitada lo caza la prueba del contenido del clon; borrar el original con el clon fallido tumba cuatro pruebas. El doble de Resolve exporta e importa **DRT reales** construidos con el mismo módulo, así que el formato se ejercita de verdad en la suite.

**De paso:** el instalador copiaba una lista fija de módulos compartidos y `nle-drt.cjs` no estaba — el plugin instalado habría muerto en el `require`. Ahora copia todo `plugins/shared/*.cjs`; es la segunda vez que esa lista muerde.

## D-052 — P1-22: el pulido del flujo del plugin, con dos fallos que estaban ocultos

**Fecha:** 18 de agosto de 2026. **Estado:** implementado; pendiente la primera pasada real del usuario.

Seis frentes reportados tras la primera pasada de la Ruta B. Dos de ellos eran defectos silenciosos que nadie habría encontrado leyendo el código.

**A · Aceptar «continuar con nf4» y estrellarse igual: era una carrera, no falta de memoria.** La pregunta se contesta con la VRAM de **antes** del render; el motor vuelve a medir justo después, cuando Resolve todavía no la ha soltado. El registro tiene dos fallos así —1276 MiB libres a las 09:58, 1251 a las 00:31, con un suelo de 2328— y en los dos, reintentar a mano unos segundos después funcionó. Ahora el motor **espera** hasta 30 s sondeando cada 2, informando por el progreso, antes de rendirse. Es lo que el usuario hacía a mano.
Sutileza que salió al probar: la espera sólo corre cuando el proveedor **es quien mide**. Con `computeCapabilities` inyectado manda quien llama —o ya midió, o está fijando un hardware de prueba— y volver a sondear ahí sería ignorar lo que nos dieron y, en la suite, esperar treinta segundos reales para leer siempre el mismo número.

**B · El clon se llamaba «ruta-b-1d5da5b4-… subtitulada».** Medido: `ImportTimelineFromFile` **ignora** `importOptions.timelineName` para un DRT y usa el **nombre del archivo**. Ahora el archivo se llama como debe llamarse la timeline, en una subcarpeta por trabajo (invariante 7). Y `subtitledTimelineName` quita los sufijos previos, para que subtitular un clon no dé «· subtitulada · subtitulada» — lo anticipó el usuario antes de que ocurriera.

**C · El panel engordaba y le salían barras.** La ventana se redimensiona sola: `ResizeObserver` mide `scrollHeight` y el proceso principal ajusta `setContentSize`, con tope en el área de trabajo del monitor y umbral para no entrar en bucle. **Excepción pedida por el usuario:** la lista de pistas es la única zona con desplazamiento propio, con tope de alto, para que veinte pistas de audio no estiren la ventana fuera de la pantalla.

**D1 · El autoarranque del motor nunca funcionó, ni una vez.** `Set-Content -Encoding utf8` de PowerShell escribe **UTF-8 con BOM**; `JSON.parse` lanza con esos tres bytes delante; y el `catch` de `readEngineLauncher` devolvía `null` **en silencio**. En todo el registro del usuario no existe ni una línea «arrancando el motor»: nunca llegó a intentarse, durante días, mientras el panel le pedía abrir la aplicación a mano. Ahora el instalador escribe sin BOM, el plugin lo quita igualmente por si el archivo se escribió a mano, y **un `engine.json` ilegible se registra** con una muestra de sus primeros bytes. El `catch` mudo era el defecto real: el BOM sólo fue quien lo activó.

**D2 · Modo motor, sin ninguna ventana.** `--nle-engine` levanta puente, cola e IPC y **no crea ninguna `BrowserWindow`**; lo único visible es el icono de la bandeja, que está porque un proceso sin forma de cerrarse a mano es peor que una ventana de más. El plugin lo arranca con `windowsHide: true`. Decisiones del usuario, aplicadas: **al cerrar Resolve el motor muere** —vigilancia por sondeo cada 5 s, y si hay trabajo en curso se espera a que termine antes de salir, porque el invariante 10 manda sobre la comodidad—, y **una sola instancia**: abrir la aplicación completa con el motor vivo muestra la ventana de ese mismo proceso en vez de arrancar otro que pelearía por el puerto y por la cola.

**E · Opciones de subtítulos en el panel.** Sección plegable —el invariante 11 pide plugins compactos— con caracteres por línea, líneas por cue y separación mínima. Viajan por el contrato 4 del puente al **mismo compositor** que usa la aplicación (invariante 4). Un valor fuera de rango **no se recorta en silencio**: se queda fuera de la petición y el motor usa el de fábrica, porque recortarlo daría subtítulos que el usuario no pidió sin decírselo.

Mutación comprobada en los seis: quitar el saneo del BOM, acumular sufijos, no esperar la memoria, devolver el desplazamiento al panel, no mandar las opciones y arrancar la app completa tumban pruebas.

**Corrección del frente C, el mismo día:** la primera versión crecía pero **no encogía nunca**, y el usuario lo vio de inmediato. Medía `documentElement.scrollHeight`, que vale como mínimo lo que mide la ventana: en cuanto la ventana crecía, ese número no podía volver a bajar y el panel se quedaba grande con espacio muerto debajo. Ahora se mide la caja del `<main>` —que no sabe nada del tamaño de la ventana— y se observa ese elemento en vez del `body`, que la ventana estira. El mínimo del redimensionado sale de `getMinimumSize()` en lugar de un 360 escrito a mano, que era otro suelo artificial. La prueba nueva exige las dos direcciones y, sobre todo, **la de encoger**; mutarla de vuelta a `scrollHeight` reproduce el síntoma del usuario y la pone en rojo.

**Ajuste de sitio, pedido por el usuario:** la casilla «Bajar la precisión si falta memoria» cruzaba las dos columnas y dejaba media fila vacía a la derecha de Precisión. Ahora va **en la segunda columna, junto a su desplegable**, con el cuadradito alineado al borde de arriba del desplegable y no a su etiqueta. Medido a 390 px —el ancho real del panel— la sección pasa de 150 px a 120 px diciendo exactamente lo mismo, que es lo que pide el invariante 11.

## D-053 — Probar el modo motor arrancándolo: dos fallos que ninguna lectura habría encontrado

**Fecha:** 18 de agosto de 2026. **Estado:** verificado contra el sistema real.

El modo motor compilaba, pasaba la suite y estaba mal en dos sitios. Los dos salieron al **arrancarlo**, no al leerlo:

1. **El lanzador se tragaba los argumentos.** `Sincro Studio.exe` es un ejecutable de C# que llama a Electron, y su `Main()` no recibía `string[] args`: el `--nle-engine` que manda el plugin se perdía por el camino. Medido: el proceso salía **sin el flag y con ventana**, que es exactamente lo que el modo motor viene a evitar. Ahora los reenvía, cada uno entre comillas para que una ruta con espacios no llegue partida en dos.
2. **El icono de la bandeja no existía.** El código pedía `assets/icon.png`; el archivo se llama `sincro-studio.ico`. `new Tray` con una ruta inexistente **lanza**, el `catch` se lo tragaba con un aviso, y el motor habría quedado corriendo sin ventana **y sin ninguna forma de cerrarlo a mano**. Ahora se elige entre los nombres reales, con el `.ico` primero en Windows.

**Verificado sobre el sistema, no sobre el papel:** proceso con el flag y `MainWindowHandle = 0` —ninguna ventana—, puente respondiendo con contrato 4, `preflight` devolviendo la RTX 3070 con 6583 MiB libres, `new Tray` creando el icono y el menú de dos entradas con el asset real, y `tasklist` detectando Resolve, que es lo que hace que el motor muera cuando el usuario lo cierre.

**Y una guardia que nació mal.** La primera versión comprobaba que los nombres buenos *aparecieran* en el fuente, y al mutar la rama de Windows a `icon.png` la prueba seguía en verde: los nombres seguían estando en la otra rama. Ahora extrae los candidatos del propio fuente y **comprueba el disco**, que es lo que va a hacer `new Tray`. Con eso la mutación cae.

**Nota de proceso, porque costó caro:** instrumentar el `main.js` compilado para diagnosticar dejó un archivo con un error de sintaxis, y el usuario se encontró el diálogo «A JavaScript error occurred in the main process» al abrir su aplicación. Diagnosticar tocando el artefacto que el usuario está usando es una mala idea aunque se restaure después; el envoltorio que carga `main.js` desde fuera y registra a un archivo hace el mismo trabajo sin tocar nada suyo.

## D-055 — El sondeo de la puerta 3: qué se manda, qué NO se manda y cuándo abstenerse

**Fecha:** 19 de agosto de 2026. **Estado:** construido; espera una pasada real del usuario.

AutoSubs —el plugin más usado del nicho, MIT— coloca al fotograma exacto, y leyendo su `autosubs_core.lua` se ve cómo: **no usa la pista de subtítulos**. Pone rótulos Text+ en una pista de vídeo con `mediaPool:AppendToTimeline({{ mediaPoolItem, mediaType = 1, startFrame, endFrame, recordFrame, trackIndex }})` —ahí `recordFrame` **sí manda**— y escribe el texto de cada cue por Fusion (`GetFusionCompByIndex(1)` → `FindToolByID("TextPlus")` → `SetInput("StyledText", …)`).

**Corrección a D-045, que afirmaba más de lo medido.** El README instalado documenta `mediaType` con sólo dos valores, 1 (vídeo) y 2 (audio): no hay ninguno para subtítulo. Lo cierto es que no se puede elegir el fotograma **de un clip de subtítulo**; de un clip de vídeo sí. Y lo que nosotros medimos fue un `clipInfo` **incompleto**, sin `startFrame` ni `endFrame`. Esa variante nunca se probó y de ella depende que el clon siga haciendo falta.

**Tres decisiones del sondeo, para que nadie las rediscuta:**

1. **Se manda el rango, NO `mediaType`.** Pedirle a Resolve que trate un SRT como vídeo invita al único accidente que no se puede limpiar: dejarlo en una pista de vídeo del usuario. Se añade lo que faltaba —`startFrame`/`endFrame`— y nada más.
2. **Sin saber cuánto dura el clip, esas formas no se intentan.** La duración sale de `Frames`/`Duration` del clip importado y, si Resolve no las da, del último cue del propio SRT (`srtSpanMs`, que es exacto porque el archivo lo escribimos nosotros). Si ninguna contesta se abstiene: un `endFrame` inventado sería colocar a ciegas en el proyecto del usuario.
3. **Red de seguridad en pistas de vídeo.** El conteo de subtítulos no vería un SRT enrutado al montaje, el plugin creería que no se colocó nada y probaría la forma siguiente, acumulando basura. Ahora se cuenta antes y después; si una pista de vídeo crece, **se para en seco**, no se retira nada —ahí está su montaje— y se dice dónde mirar.

**Y dos preguntas más que viajan en la misma pasada, porque una pasada del usuario cuesta una sesión:**

- **La separación real entre cues, medida en fotogramas.** La duda la puso él: si el compositor promete 80 ms y la timeline trabaja en fotogramas, ¿sobrevive la promesa? A 25 y 50 fps la cuenta es exacta; a 24, 23,976, 29,97, 30 y 60 un fotograma no cae en un número entero de milisegundos y el redondeo puede costar uno. El sondeo mide once separaciones seguidas y dice el mínimo. Si aparece un hueco de un fotograma, la solución es cuantizar nosotros antes de escribir el SRT.
- **¿Se alcanza Fusion desde el Workflow Integration?** Es lo que decide si los rótulos Text+ son construibles desde el plugin, porque AutoSubs corre como script de Resolve y ése no es nuestro entorno. Se pregunta **sin insertar nada**: se le cuenta los comps al primer clip que ya exista en la pista de vídeo 1. Un 0 es respuesta válida; lo que se mide es si el método existe al otro lado del puente.

## D-081 — La versión se enseña donde se pide ayuda, y viaja en lo que sale de la máquina

**Fecha:** 23 de agosto de 2026. **Estado:** implementado y probado.

**Lo que estaba roto:** la versión no aparecía **en ninguna parte** de la interfaz, y el registro exportado tampoco la llevaba. Quien probaba la aplicación y reportaba un fallo no podía decir qué compilación estaba usando, y al otro lado no había forma de atarlo a una: cada informe empezaba por una pregunta, y la respuesta —«la que bajé el otro día»— no sirve para reproducir nada.

Lo encontró la auditoría del primer arranque del 23 de agosto de 2026, la misma que destapó D-079 y D-080. No es casualidad: los tres son de la misma familia, cosas invisibles desde el repositorio porque aquí siempre se sabe qué código se está ejecutando.

**Tres sitios, no uno**, porque los tres se usan en el mismo momento —cuando algo falla— y cualquiera solo deja el agujero abierto:

1. **La pantalla**, al pie de Configuración › General, junto a los dos botones de soporte. Ahí y no en un «Acerca de» aparte: ése es el sitio al que se llega cuando algo va mal, y lo primero que hay que poder copiar en el informe es con qué compilación pasó. Es texto normal y seleccionable, a propósito.
2. **La cabecera del registro exportado**, que es lo que se adjunta a un correo y se lee en otra máquina sin la pantalla delante. Va arriba y antes del identificador del trabajo: un `.jsonl` puede tener miles de líneas y una versión en la última es una versión que nadie lee.
3. **El informe de diagnóstico**, que ya la llevaba desde siempre. Aquí sólo queda amarrado con prueba, porque nada impedía que un refactor se la llevara sin que se enterase nadie.

**Dos decisiones que no se rediscuten:**

- **La fuente única es `app.getVersion()`**, expuesta al renderer por el canal `app:version`. El `package.json` no viaja al paquete de la interfaz, así que la alternativa era escribir el número a mano: dos verdades que divergen en la primera publicación, y la que se enseñaría sería justo la equivocada.
- **`formatJobLogForExport` recibe la versión como parámetro obligatorio.** La función ya existía sin ella y nadie lo notó durante semanas precisamente porque nada obligaba a pasarla. Con un parámetro opcional —o con un valor por defecto— el siguiente sitio que exporte volvería a olvidarla en silencio; siendo obligatorio, olvidarla no compila.

Sin versión —la vista previa web, donde no hay proceso principal al que preguntar— la línea **no se dibuja**. Un hueco o un «desconocida» en pantalla no ayudan a nadie, y ahí no hay ninguna compilación que reportar. En el archivo exportado sí se escribe `desconocida`, porque una línea de cabecera que desaparece es peor que una que dice que no se sabe.

## D-108 — El código se publica con licencia MIT, y el historial se limpió antes

**Fecha:** 1 de diciembre de 2026. **Estado:** vigente; decisión de Juan.

**La decisión.** El repositorio se publica en GitHub y su código lleva licencia **MIT** (`LICENSE`,
y `"license": "MIT"` en `package.json`). Juan la eligió frente a «todos los derechos reservados» y a
PolyForm Noncommercial.

**Lo que se hizo antes de abrirlo.** Se reescribió el historial con `git filter-repo`:

- el correo de autor y committer de todos los commits pasó a la dirección noreply de GitHub;
- dos nombres de personas reales que servían de datos de prueba en la redacción de rutas se
  cambiaron por nombres inventados, en los archivos y en todas sus versiones anteriores.

Por eso **cambiaron todos los hashes**. Los tags `baseline-0.0.1`, `v0.1.0` y `v0.2.0` se movieron
con el historial y siguen apuntando al mismo contenido. Ningún documento citaba hashes, así que no
hubo texto que corregir. El historial original sigue, privado, en `AndrewCis/sincro-studio-archivo`.

**Qué cubre la licencia y qué no.** Cubre el código de este repositorio. Los modelos, FFmpeg y las
dependencias conservan las suyas (`THIRD-PARTY-NOTICES.md`, `docs/MODEL_AND_BINARY_LICENSES.md`).

**Los instaladores no se publican.** Las releases `v0.1.0` y `v0.2.0`, con el `.exe` sin firmar, se
quedaron en el repositorio privado de archivo. Ver `docs/RELEASING.md` §4.

**La consecuencia que hay que tener presente.** Con MIT cualquiera puede usar, modificar y vender
este código. La estrategia de `docs/PRODUCT_STRATEGY.md` —licencia por puesto— ya no puede apoyarse
en que el código sea cerrado: lo que se vende es el producto terminado (el instalador firmado, el
motor y los modelos resueltos, las actualizaciones y el soporte), no el acceso al código.

## D-107 — `ImportIntoTimeline` no sirve para los subtítulos: el AAF de Resolve no los lleva

**Fecha:** 30 de noviembre de 2026. **Estado:** medido en Resolve Studio 21.0.0.47, en un proyecto desechable («Sincro prueba AAF 2026-11-30»).

**La pregunta.** `Timeline.ImportIntoTimeline` es la única llamada de la API que mete elementos **en la timeline abierta**, sin crear otra. Se había descartado porque sólo acepta AAF, pero nadie había comprobado si un AAF con subtítulos dentro aterriza en la pista de subtítulos. Si lo hiciera, la Ruta B dejaría de clonar la timeline del usuario.

**Lo que se hizo.** Se montó una timeline con un video de 20 s y tres subtítulos colocados por `AppendToTimeline`. Resolve la exportó a AAF (`EXPORT_AAF`, `EXPORT_AAF_NEW`), y ese archivo se importó de tres formas.

**Lo que salió:**

| Paso | Resultado |
|---|---|
| Exportar a AAF | 270 KB. **Ni el texto de los subtítulos ni las palabras «Subtitle», «Caption» o «Text»** aparecen en el archivo, en ASCII ni en UTF-16. |
| `ImportTimelineFromFile` | Timeline nueva con el video y el audio. Ninguna pista de subtítulos. |
| `ImportIntoTimeline` | **Sí importa dentro de la timeline existente**: añade el video y el audio en pistas nuevas, V2 y A2. Subtítulos, ninguno. |
| `ImportIntoTimeline` con `insertAdditionalTracks: false` | **Pisa el clip que había en V1 y A1** con el del AAF. Tampoco trae subtítulos. |

**La conclusión.** El AAF de Resolve no transporta subtítulos en ningún sentido, así que no hay nada que generar del lado de Sincro. Queda una posibilidad sin evidencia: que el importador entendiera el efecto SubCap de un AAF de Avid. Ni la documentación ni la comunidad lo mencionan —quien pasa subtítulos de Avid a Resolve los convierte a SRT—, y probarlo exigiría un AAF hecho en Avid. No se persigue.

**Para quien vuelva a medir con scripting externo en este equipo:** `fusionscript.dll` carga el `python311.dll` de Anaconda. Con cualquier otro Python, el proceso muere al importar `DaVinciResolveScript`, con violación de acceso y sin mensaje. Hay que usar `C:Users<usuario>anaconda3python.exe` (3.11), que es lo que dijo el visor de eventos de Windows.

## D-106 — El traductor local pasa a Hy-MT3, y el 7B de Hy-MT2 llevaba tres días sin cargarse

**Fecha:** 30 de noviembre de 2026. **Estado:** hecho, con pruebas; elegido midiendo los cuatro modelos sobre el mismo material, y probado por el proveedor real con el motor de desarrollo y con el que se instala.

### Por qué se miró

Tencent publicó Hy-MT3 el 24 de noviembre de 2026: Apache 2.0, tres tamaños (1.8B, 7B y 30B-A3B), 102 idiomas y la misma arquitectura que Hy-MT2 (`hunyuan_v1_dense`). Juan preguntó si valía la pena cambiar.

### Lo que salió antes de comparar: el 7B no se estaba usando

Al preparar la comparación, Hy-MT2 7B dio «no está descargado» con sus 15 GB de pesos en el disco. Desde `huggingface_hub` 1.x, `snapshot_download(local_files_only=True)` lee la lista del repositorio que guarda la caché (`trees/<commit>.json`) y lanza `IncompleteSnapshotError` —subclase de `LocalEntryNotFoundError`— si falta **cualquier** archivo. A la caché de Hy-MT2 7B, bajada en julio, le faltaban 44: `train/`, el README y la licencia, 4,2 MB entre todos. `locate_on_disk` (D-099) lo tomó por un modelo ausente, y el perfil automático siguió con el 1.8B con su aviso de una línea.

Pasó **desde el 26 de noviembre** y en todos los trabajos: los tres de esta máquina con traducción —los de D-104 y D-105— dicen `tencent/Hy-MT2-1.8B` en su `run.json`, aunque su registro empiece con «Preparando tencent/Hy-MT2-7B». Mientras tanto Configuración › Modelos decía «Listo para usar», porque `model-core` ya no cuenta la documentación que falta: las dos comprobaciones no coincidían.

**Arreglo:** `locate_on_disk` ignora lo que la carga nunca lee —subcarpetas, `*.md`, licencias, `.gitattributes`, imágenes— y sigue exigiendo la configuración, el tokenizador y cada fragmento de pesos. Ningún modelo del catálogo guarda en una subcarpeta algo necesario para cargarlo (revisado con los siete en caché). La prueba reproduce la forma exacta de esa caché en un proceso aparte, con `huggingface_hub` de verdad, y con el código anterior falla.

### La comparación

Los mismos 139 subtítulos de D-105 —diez minutos de voz sobre el cacao—, de español a inglés, con el mismo pedido que la aplicación manda al worker, un modelo a la vez y con Resolve abierto (unos 2,4 GB de la tarjeta ya ocupados):

| Modelo | Tiempo | Pico de la tarjeta | Subtítulos con el texto de otro | Cómo traduce |
|---|---|---|---|---|
| Hy-MT2 1.8B | 527 s | 6.188 MiB | ninguno | Literal y con errores de sentido: «la bolsa» → *the bag*, «salieron en PEPAS» → *They appeared on PEPAS*, «exportando pasta» → *pasta*. Pone mayúscula a cada subtítulo aunque la frase venga del anterior |
| Hy-MT2 7B, 4 bits | 291 s | 7.895 MiB | **cuatro**: el 89 dice lo del 90, el 90 lo del 91, el 122 repite el 120, y el 121 y el 123 llevan la frase entera | — |
| Hy-MT3 1.8B | 151 s | 6.144 MiB | uno (57-58) | Mejor sentido que Hy-MT2 1.8B, pero deja palabras en español (*fresh baba*, *per kilogram de cocoa*) |
| Hy-MT3 7B, 4 bits | 231 s | 7.379 MiB | uno (el 58 repite el 59) | La mejor: *stock market*, *cocoa beans*, *cocoa paste*. Respeta la minúscula de la frase que sigue. Perdió un «cada año» |

En los 24 subtítulos donde Hy-MT2 1.8B y Hy-MT3 7B más difieren, Hy-MT3 7B es claramente mejor en 13, Hy-MT2 1.8B en uno, y el resto empata. Es **un video y un par de idiomas**: basta para elegir entre estos cuatro, pero no es una evaluación lingüística.

Decisión de Juan: **Hy-MT3 en los dos perfiles**.

### El vicio que queda

Hy-MT3 completa la frase que quedó partida entre dos subtítulos: el texto del siguiente se adelanta, y ése sale repetido o se lleva el del tercero. Pasa en uno de 139 con cada tamaño. No se toca aquí: la ficha de Hy-MT3 propone un pedido con «información de fondo» que podría ayudar, y eso se mide antes de cambiarlo.

### Cómo quedó

- `MODEL_CATALOG` y el proveedor apuntan a `tencent/Hy-MT3-7B` (14,0 GiB) y `tencent/Hy-MT3-1.8B` (3,35 GiB). Las constantes pierden el número de generación (`HY_MT_QUALITY_MODEL`, `HY_MT_FAST_MODEL`, `HY_MT_LANGUAGES`, `supportsHyMt`). Una prueba nueva amarra el catálogo y el proveedor: si se separan, la pantalla de Modelos descarga uno y el trabajo pide otro.
- **El backend sigue llamándose `hy-mt2`**, igual que `hy_mt2.py`: nombran el formato del pedido —por bloques, en JSON y con contexto—, que Hy-MT3 entiende igual (139 de 139). Ese nombre viaja al worker y entra en la clave de los checkpoints, que además lleva el modelo: un checkpoint de Hy-MT2 no responde por Hy-MT3.
- Avisos, etiquetas y ayudas de los perfiles en los ocho idiomas de la interfaz, con los tamaños nuevos (unos 14 GB y 3,4 GB). Los mensajes del worker sobre la cuantización nombran el modelo que se estaba cargando.
- `transformers>=5.6,<6`, porque lo pide la ficha de Hy-MT3. El motor que se instala hoy trae la 5.24.1: nadie tiene que volver a bajarlo.
- **Idiomas:** los 33 que iban a Hy-MT2 van a Hy-MT3, y todos están en su lista. Los 64 nuevos siguen en M2M100 hasta probarlos uno por uno. Para entonces, ojo: en Hy-MT3, `kk` y `mn` son el kazajo en alfabeto árabe y el mongol tradicional; los cirílicos son códigos nuevos (`kk-Cyrl`, `mn-Cyrl`). Con Hy-MT2 era igual, y nadie lo había mirado.
- `pnpm verify:glossary -- fast` tomaba el `--` por el perfil y probaba otro modelo sin decirlo («perfil: --»). Ahora lo salta, rechaza un perfil desconocido e imprime el modelo de cada pasada.

### Para quien ya instaló

Quien tenga los Hy-MT2 descargados verá los Hy-MT3 como no descargados: la guarda previa (D-099) lo dice antes de empezar, y Configuración › Modelos los baja. Los Hy-MT2 se quedan en el disco —unos 19 GB— porque la aplicación no borra modelos por su cuenta. El cambio llega con el próximo instalador; la 0.2.0 sigue con Hy-MT2.

### Cómo se comprobó

- `pnpm check`, `lint`, `test` (1.125, 1 saltada), `test:python` (183) y `build`.
- `pnpm verify:glossary` por el proveedor real: en calidad, rápido y automático con el motor de desarrollo (`transformers` 5.14.1), y en calidad y rápido con el que instaló `verify:engine` (5.24.1, bitsandbytes 0.50.2, torch 2.10 cu130). Los tres nombres del glosario sobreviven al inglés y al francés, con glosario y sin él, y el automático elige Hy-MT3 7B.
- `inspectModelCatalog` sobre la caché: los dos Hy-MT3 «Listo para usar», con 3,35 y 13,99 GiB.

## D-105 — El cue suelto se traduce sin contexto: con él, Hy-MT2 copiaba o traducía a los vecinos

**Fecha:** 29 de noviembre de 2026. **Estado:** hecho, con pruebas y **medido con el modelo real** en tres pasadas sobre el mismo material.

### El fallo

La prueba real de D-104 —10 minutos de voz en español, traducción local al inglés con `tencent/Hy-MT2-1.8B`— devolvió un SRT inglés de **542 cues para 139**, con 1034 avisos. El primer cue decía «9: Carry out the transformation process. 10: Of those 500 thousand tons…»: texto de otros cues, con su número.

**Corregido en D-106:** aquí decía `tencent/Hy-MT2-7B`, que es el que se pidió. No llegó a cargarse —la comprobación de disco lo daba por ausente— y las tres pasadas de esta decisión las hizo el 1.8B, como dice el `run.json` de cada trabajo.

### La causa

El camino normal es el pedido estructurado —un lote de cues en JSON, con contexto y con identificadores que se comprueban—. Cuando su respuesta no se puede leer, el lote se parte por la mitad hasta llegar a **un cue suelto**, que va por el pedido «plano». Ese pedido llevaba los vecinos como contexto, numerados como en el JSON, y `clean_plain_translation` no miraba qué volvía.

### Tres pasadas, y lo que enseñó cada una

| Pasada | Pedido plano del cue suelto | Cues en inglés | Lo que salió mal |
|---|---|---|---|
| 1 | contexto numerado | **542** | 334 líneas numeradas dentro de los cues |
| 2 | contexto sin números, «no traducir esto» | **171** | dos cues devolvieron la instrucción; cuatro tradujeron un vecino en lugar del cue |
| 3 | **sin contexto**, con limpieza y comprobación | **153** | nada: los 14 de más son frases inglesas largas que el compositor parte en dos |

La segunda pasada es la que decidió: quitar los números no basta, porque el modelo sigue sin poder ignorar un texto que tiene delante. Para una sola frase el contexto no compensa.

### Cómo quedó

- `build_plain_prompt` ya no lleva contexto. El pedido estructurado lo sigue llevando: es el camino normal y el que puede aprovecharlo.
- `clean_plain_translation` quita las líneas que repiten el pedido («Subtitle:», «Translate the following…») y, si el original no las tiene, las líneas numeradas.
- `plausible_translation`: una traducción no puede triplicar el cue más cuarenta caracteres ni traer más de una línea de más.
- `translate_single_plain` junta las tres cosas y recibe el modelo por parámetro, así que se prueba sin GPU. **Si lo que vuelve no es creíble, el idioma falla con su motivo**: es mejor que un SRT con frases de otros cues, y fallar un idioma no borra los demás.

### Medido

Tercera pasada, mismo material: 139 cues traducidos, uno por cue y en su tiempo; ninguna línea numerada ni pedido devuelto; proporción media de longitud inglés/español 0,95, la peor 1,33; **31 avisos en vez de 1034**, y 7,4 minutos de trabajo en vez de 10,7, porque ya no se generan párrafos enteros por cue.

### Cómo se comprobó

`workers/translator/tests/test_hy_mt2.py`, cinco pruebas nuevas con un modelo simulado que devuelve exactamente lo que devolvió el real: el pedido plano no lleva vecinos; la limpieza quita la instrucción devuelta y los vecinos numerados, y respeta un cue que empieza por un número; una traducción con los vecinos dentro no es creíble; el cue suelto se pide una vez y sale limpio; y lo que no es creíble hace fallar el idioma. Quitar la limpieza de la instrucción o la de los números pone pruebas en rojo.

## D-104 — Probado con el motor de verdad: la memoria que se enseña es la de la tarjeta, y traducir reinicia la estimación

**Fecha:** 29 de noviembre de 2026. **Estado:** hecho y comprobado en la aplicación real, en Electron, con trabajos de verdad sobre esta máquina (RTX 3070, Windows).

### Cómo se probó

La aplicación compilada, arrancada con el puerto de depuración y manejada por CDP: **el archivo se soltó sobre la tarjeta con `Input.dispatchDragEvent`**, como lo haría el ratón, y se pulsó «Crear subtítulos». Diez minutos de voz real (`artifacts/kakao-10m`, copiado para no reanudar el checkpoint): 139 subtítulos en 25–51 s. El Inicio enseñó «Ahora mismo» con etapa, bloque, velocidad y lo que queda; «Acaba de terminar» con el resultado; y el estudio se abrió sobre el resultado real —139 filas, su forma de onda, los 9 puntos para revisar como consejos— en los dos temas. Por el puente, con el motor real: un trabajo con traducción al inglés y otro **detenido al 34 % de la transcripción**. Y el plugin de Resolve de verdad en Electron, contra esta aplicación, con sólo el módulo nativo de Resolve simulado.

### Lo que salió, y está arreglado

1. **«Memoria del motor 0 MiB» con Cohere cargado en la tarjeta.** En Windows, con el controlador WDDM, `nvidia-smi --query-compute-apps=used_memory` devuelve `[N/A]` por proceso, y `parseNvidiaComputeAppsMiB` convertía «no hay cifra» en **0**. Su propio comentario decía que `null` es «no se sabe», nunca cero. Ahora devuelve `null` cuando hay procesos sin cifra, y lo que se enseña en vivo es la **memoria de la tarjeta entera** (`memory.used` de `--query-gpu`), que Windows sí da y que es la que decide si un trabajo cabe —la maqueta de la opción 4 ya decía «Memoria de la tarjeta»—. Se lee una vez por segundo y se rotula así: «Memoria de la tarjeta 5.993 / 8.192 MiB». El pico de cada trabajo sigue siendo el del proceso y el del propio motor: no cambia.
2. **Traduciendo, la pantalla decía «quedan 0:02».** Y luego 0:05, 0:30… durante los diez minutos que tardó Hy-MT2 en 139 cues —el 1.8B, aunque se pidió el 7B: ver D-106—. La traducción ocupa un tramo fijo del final de la fracción y va a otro ritmo; el estimador seguía con el de la transcripción. `EstimateRestartPolicy` reinicia la medida al **entrar** en la traducción —una vez, no a cada idioma— además de con los bloques recuperados de D-100. Los primeros veinte segundos calla; después da el ritmo de traducir. Prueba con los números medidos.

### Lo que salió y NO es del rediseño

**La traducción local con Hy-MT2 entregó un SRT inglés roto** —con el 1.8B, aunque se pidió el 7B (D-106)—: 542 cues para 139 originales y 1034 avisos, con líneas como «9: Carry out the transformation process. 10: Of those…». La causa probable está en `workers/translator/hy_mt2.py`: cuando el lote JSON falla se recurre al pedido «plano», que lleva el contexto con números de línea, y el modelo los traduce también. Es un fallo del motor de traducción, anterior a este trabajo: **arreglado y medido en D-105**. El contrato 5 sí hizo lo suyo: el archivo volvió renombrado (`… - subtitulos.en.srt`) y alineado a la timeline.

### Comprobado, sin cambios

Detener desde el panel: el trabajo se abortó al 34 %, volvió como `cancelled` y no como fallo, la aplicación quedó libre y la tarjeta bajó a 1.207 MiB. El plugin real contra el puente real: «Motor listo», 99 idiomas para traducir —los 100 de la aplicación menos el del audio—, las tres garantías de esta timeline y ninguna excepción.

### Lo que sigue sin comprobar

**El panel dentro de DaVinci Resolve Studio.** Instalar el plugin del repositorio en `ProgramData` es instalar un plugin global, y eso sólo se hace cuando el usuario lo pide; además el instalador 0.1.0 trae una aplicación con el contrato 4, así que el panel nuevo pediría actualizarla.

## D-103 — El panel de Resolve en tres momentos, y el contrato 5 del puente

**Fecha:** 29 de noviembre de 2026. **Estado:** hecho, con pruebas, mirado en un navegador con el panel real sobre un puente de mentira y arrancado en Electron por el banco del plugin; **falta abrirlo dentro de Resolve Studio**, que sólo puede hacer el usuario.

### Lo que se eligió

«B como base, con la cinta de A encima», en tres estados —antes de pulsar, mientras corre y terminado— y con más tarjetas pequeñas («que haya más panelcitos»). El diseño está en el artefacto «El panel en tres momentos». El panel sigue oscuro: vive dentro de Resolve.

### Cómo quedó

- **Un atributo, tres estados.** `<main data-estado>` vale `listo`, `corriendo` o `terminado`, y el CSS decide qué tarjetas se ven en cada uno (clases `vis-*`). Aparte, lo que depende de que llegue un dato se esconde con `hidden` desde el renderer. Son dos mecanismos a propósito: «no toca en este momento» y «no hay dato» no pueden confundirse.
- **Antes de pulsar**: la ficha («va a trabajar sobre», el nombre de la timeline, el proyecto y su cadencia), **tres garantías en fila** —cómo se coloca, qué pistas y qué tramo—, las pistas, la configuración y «Traducir también a».
- **Mientras corre**: la cinta —etapa, porcentaje, **tiempo restante en grande** y la barra—, **tres instrumentos** —bloque, velocidad, memoria del motor—, la misma ficha y garantías, la configuración **de sólo lectura** («no se puede cambiar en marcha») y **Detener**.
- **Terminado**: «Colocado» con el número de subtítulos y lo que tardó; **dónde quedaron** —«Es tu timeline, con los subtítulos» y el nombre del respaldo, o la pista de rótulos nueva—; las traducciones una por una; los puntos para revisar; el archivo, y **Abrir el SRT** / **Otra pasada**. El mensaje de siempre sigue debajo, palabra por palabra: las pruebas de D-041 y siguientes lo vigilan y es lo que cuenta el desenlace entero.

### Lo que la maqueta tenía y no se construyó, porque desde Resolve sería falso

1. **«3 bloques guardados · puedes cerrar»** en la tercera garantía mientras corre. Los bloques se guardan, pero una pasada nueva desde Resolve **renderiza otro archivo de audio** y su huella de reanudación es otra: no los aprovecharía. La tercera garantía dice el tramo, antes y durante.
- Por lo mismo, **«Pausar» es «Detener»** y lo dice: «una pasada nueva empieza de cero».
2. **«Abrir la app»** mientras corre: los trabajos del panel no pasan por la cola de la aplicación, así que abrirla no enseñaría este trabajo.
3. **«Revisar en Sincro Studio»** al terminar: abrir el estudio sobre un trabajo del panel exige que la aplicación lo tenga inspeccionado y aprobado como suyo, y hoy no lo tiene. Es trabajo aparte, no un botón.
4. **La marca del umbral en la barra de memoria**: el umbral es un requisito del motor, no un pico medido (invariante 14), y pintarlo como una raya sobre lo medido invita a leerlo como un límite que se va a cruzar.

### El contrato 5 del puente

- `translationTargets` en el trabajo, validados con las reglas de la aplicación —idiomas que existen, ocho como máximo— y **rechazados** si no valen, en vez de quitados en silencio.
- `translationLanguages` y `maxTranslationTargets` en `/v1/status`: el panel no lleva una lista propia que se quede atrás.
- `translations` en el resultado: cada idioma con su SRT **alineado a la timeline y renombrado** (`… - subtitulos.en.srt`, sin pisar nada) o con el código del fallo. Fallar uno no borra los demás.
- `POST /v1/jobs/:id/cancel`: aborta una señal que `executeDesktopJob` ata a su propio controlador, así que detener desde el panel es **el mismo camino** que cancelar desde la aplicación (invariante 10). Lo detenido vuelve con `cancelled: true` y no se cuenta como fallo.
- Bloque, tiempo restante, velocidad y memoria **ya viajaban** en el avance desde D-100; el proceso del plugin ahora los reenvía al panel, y sólo cuando vienen.

El plugin exige el contrato 5: con una aplicación anterior dice que hay que actualizarla y no empieza, como con el 4.

### Y en Apariencia

El tema se sigue eligiendo en Configuración › Apariencia, con un único ajuste —lo que pidió el usuario—, pero ahora **dice lo que no cambia**: «el vídeo, la forma de onda y las herramientas se quedan siempre oscuros» (D-102), en los nueve idiomas. Sin la nota, el claro parecería no aplicarse al estudio entero. De paso, los textos del selector pasan de 7–10 px a 10–12 px; medidos, el peor queda en 4,53:1.

### Medido

En un navegador, el panel real con un puente de mentira: los tres estados como en la maqueta; **105 textos, ninguno por debajo de AA, el peor 5,92:1**. El estado más alto, antes de pulsar con tres pistas y la traducción abierta, mide 1043 px; plegada, unos 910. La ventana se ajusta al contenido como desde D-052 C.

### Cómo se comprobó

`tests/nle-bridge.test.ts`, cuatro nuevas: el estado declara idiomas y tope; los idiomas viajan validados y uno desconocido o un noveno se rechazan sin arrancar nada; cada traducción vuelve alineada y con su idioma en el nombre, y la que falló dice que falló; detener aborta la señal de verdad, el trabajo queda `cancelled` y detener otra vez da 409. `tests/nle-plugins.test.ts`, cinco nuevas sobre el panel real en `node:vm`: la cinta y los instrumentos **sólo con lo que llega** —sin estimación no hay tiempo restante, sin total no hay barra—; terminado, cada tarjeta sale de un campo y calla sin él; detener vuelve a antes de pulsar sin éxito ni fallo; traducir saca los idiomas del puente, quita el del audio y respeta el tope; las garantías dicen lo de esta timeline y el pie dice que con Azure el audio sale. Cinco mutaciones las ponen en rojo. El banco de Electron (`resolve-plugin-harness`) arranca el panel nuevo con el contrato 5.

**Visto dentro de Resolve Studio** el 29 de noviembre de 2026, en un proyecto vacío creado para la prueba: el panel arranca con el Electron de Resolve (36.3.2), enciende el motor de la aplicación nueva y el puente lo acepta con el contrato 5; el estado «antes de pulsar» se ve como en la maqueta —motor listo, ficha, las tres garantías, pistas, configuración, norma resumida, traducir y el botón con el tramo—. El único retoque: «ninguno» salía en mayúsculas por la regla pensada para los códigos de idioma, que ya se ponen en mayúscula al escribirlos.

**Y los otros dos estados, también dentro de Resolve**, transcribiendo 1 min 01 s de voz real en ese proyecto de prueba: la cinta pasó por arrancar el motor, transcribir, preparar y buscar la voz; los instrumentos aparecieron según llegaban sus datos —primero el bloque solo, después la velocidad y la memoria de la tarjeta (2 → 6,2 GiB) con su barra, y el tiempo restante («0:56», «0:26»)—; «Detener» estuvo gris mientras Resolve sacaba el audio y activo con el motor. Terminado: «Colocado · 15 subtítulos en la pista · en 54 s», la tarjeta de dónde quedaron, «1 punto para revisar» y el archivo; en la timeline, ST1 con 15 clips.

**Y un fallo de agosto que esto destapó**: la tarjeta decía «Es tu timeline» nombrando «Timeline 1 · subtitulada», pero tras el intercambio de D-060 la copia ya se llama como la del usuario. En `nle-placement.cjs` el nombre bueno se guardaba y cinco líneas después se pisaba con el de antes del intercambio; el mensaje de siempre lo arrastraba igual. Corregido, y `resolve-placement` lo exige —la prueba de agosto daba por bueno el nombre viejo—.

**No comprobado**: detener un trabajo de verdad del motor desde dentro de Resolve —sí por el puente, D-104— —la señal está probada en el puente y el camino de cancelación es el de la aplicación, pero nadie lo ha pulsado con la GPU trabajando—; traducir desde el panel con el modelo de verdad.

## D-102 — El editor: los instrumentos a la izquierda, oscuros siempre; la hoja a la derecha, con el tema

**Fecha:** 29 de noviembre de 2026. **Estado:** hecho, con pruebas y mirado en un navegador con la aplicación real sobre el puente falso de las pruebas, en los dos temas; falta recorrerlo dentro de Electron con un medio de verdad.

### Lo que se eligió

El usuario quería el lenguaje de la C también en el editor y fue preciso con lo que le gustaba: **«me encanta el panel de la izquierda»** —la columna oscura con el monitor y las herramientas—, y que **lo de la derecha se pudiera ver claro u oscuro**, con un único ajuste de tema en Configuración. No hay un ajuste nuevo: el estudio sigue al tema de la aplicación, pero no entero.

### Cómo quedó

- **Dos columnas, sólo con la rejilla.** A la izquierda, de arriba abajo, el monitor (16:9), la línea de tiempo —más alta: 112 px en vez de 74— y las herramientas. A la derecha, de arriba abajo entera, **la hoja de subtítulos**. Antes la lista vivía abajo, en lo que sobraba del monitor y de una columna de 310 px a la derecha, y es justo lo que más se mira. No se movió ningún nodo del componente: cambió `grid-template`.
- **La columna izquierda es oscura en los dos temas.** Es la parte de instrumentos —el vídeo se juzga mal sobre fondo claro— y la que el usuario señaló. Lo que sigue el tema es la hoja, la barra de arriba y el pie.
- **La barra**: «Inicio» con texto a la izquierda —la X sola de la esquina se leía como «descartar», y aquí no se descarta nada: lo hecho queda en el proyecto—, el **nombre del archivo** como título y, debajo, cuántos subtítulos hay y cuántos están revisados. Escape sigue cerrando. Suelto, sin la ventana principal detrás, el botón dice «Cerrar estudio».
- **Cada fila, a tamaño de lectura**: el texto pasa de 11 a 16,5 px; IN/OUT, de 8 a 12,5; el número, de 9 a 13; las pistas editoriales, de 8 a 12. Y la caja de texto **crece con lo que tiene** (`field-sizing: content`): a ese tamaño un cue de una línea larga ocupa tres, y antes el final quedaba detrás de una barra de desplazamiento.
- **El ritmo en la fila**: caracteres por segundo y caracteres por línea, con la línea que se pasa marcada. **Con las mismas cuentas que el control de calidad** —`subtitleReadingSpeed` y `line.length` sobre `cue.lines`—: si la fila contara distinto, diría 16 cps al lado de un aviso de 18 y las dos cosas no podrían ser verdad. Y la línea larga con **la regla entera** del QC, no sólo con su número: el límite del **perfil elegido** —37 con el estricto, no los 42 de la composición— y sin marcar una línea que no admite ningún corte, que el QC tampoco acusa. Para eso `isBreakableSubtitleLine` pasa a exportarse desde `subtitle-core`: copiarla en la ventana era la forma segura de que un día discreparan.
- **Una fila con un incumplimiento se tiñe y dice por qué debajo del texto**, con el título y la medida del mismo aviso —«Línea demasiado larga 79 caracteres · límite: 39 caracteres»—. Antes había que pasar por encima de la insignia para saberlo. Con sólo consejos, nada de eso: lo dice su insignia y basta. El globo sigue teniendo la recomendación. El tinte va antes del atenuado de «fuera del filtro» en la cascada, porque un cue fuera del filtro tiene que seguir diciéndolo aunque tenga aviso.
- **«Edición manual»** en la fila del cue que tocó una persona. El producto ya lo sabía —recomponer lo respeta desde D-088— y la fila no lo enseñaba.
- **La ventana estrecha.** Con las horas al lado del texto, la caja se quedaba en 300 px a 1280 y en 150 a 980, que es la ventana mínima. Por debajo de 1360 px las horas suben a una fila encima del texto y las acciones se parten en dos filas: 540 y 360 px. Por debajo de 1080 la columna izquierda pasa de 400 a 320 px. Medido en las tres anchuras, sin desplazamiento horizontal en ninguna.
- **El globo de avisos** sigue oscuro en los dos temas —flota sobre la hoja, es un globo—, pero pasa de 8–9 px a 11,5–12: explicaba por qué un cue no pasaba con letra que no se leía.

### Cómo se pinta: variables con un truco

Las variables del estudio (`--st-*`) se declaran **una vez con los valores oscuros** —los de siempre, los que midió D-092— en `.studio-shell` **y también en `.studio-monitor`, `.studio-timeline-panel` y `.studio-tools`**. El tema claro sólo las cambia en `.studio-shell`. Como las tres piezas de la izquierda las redeclaran en su propio elemento, la herencia se corta ahí: una misma regla de botón sirve a los dos lados y la columna izquierda **no puede aclararse por accidente**, ni aunque mañana alguien añada un botón nuevo y lo pinte con las variables.

Lo que no se tocó: las docenas de colores de la columna de herramientas siguen escritos a mano, medidos en D-092. Pasarlos a variables no cambiaba nada visible y sí arriesgaba lo medido.

### Tres cosas que salieron al mirarlo

1. **El menú de «Guardar» quedaba a 1,41:1 en el tema claro.** Era oscuro fijo, y sus botones heredaban la letra de los del pie, que ya era oscura. Ahora sigue al pie del que sale.
2. **«1 edición manual recuperada del proyecto» saludaba en rojo.** Todo mensaje del pie que no fuera un guardado ni el aviso de transcripción cambiada salía con el color de error, y el de «no hay coincidencias» también. Los dos tienen ahora clase propia, en el gris de la barra.
3. **El número del cue estaba por debajo de AA desde agosto**: `#778279` a 9 px, que su propio comentario medía en 4,32:1. Ahora 13 px y por encima de 4,5 en los dos temas.

Y el anillo de foco: el verde claro con halo oscuro del estudio se perdía sobre papel. Sale de `--st-focus` y `--st-focus-halo`, que en la columna izquierda siguen siendo los de siempre.

### Contraste, medido en la página viva

El mismo medidor de D-101, ahora también sobre el texto de los campos —los `<input>` y `<textarea>` no tienen nodo de texto y antes no se medían—: 207 textos del estudio —con los avisos ya escritos en la fila—, **ninguno por debajo de AA en ninguno de los dos temas**, el peor a 4,57:1.

### Cómo se comprobó

Tres pruebas nuevas en `tests/studio-render-e2e.test.ts`: la fila dice los cps y los caracteres por línea que da la función del control de calidad, marca sólo la línea que se pasa, se tiñe y lo explica sólo con un incumplimiento —con los mismos títulos que el globo— y dice «edición manual» sólo donde alguien editó; la línea larga se mide contra el perfil elegido (40 caracteres se marcan con el estricto y no sin perfil) y no se marca la que no admite corte; y la vuelta nombra el Inicio con la ventana detrás y dice cerrar suelta, en los nueve idiomas, sin la X. Seis mutaciones —quitar `homeLabel`, contar los cps a mano, no marcar la línea, no teñir, medir contra la composición, olvidar la exención— ponen cada una una prueba en rojo.

**No comprobado**: dentro de Electron con un medio de verdad, el arrastre en la línea de tiempo con la columna más estrecha (de `1fr` a 340–400 px), y teclado y lector de pantalla recorriendo la hoja.

## D-101 — El Inicio es la cola agrupada por estado, y el asistente pasa a «Nuevo proyecto»

**Fecha:** 29 de noviembre de 2026. **Estado:** hecho, con pruebas y mirado en un navegador con la aplicación real sobre el puente falso de las pruebas; falta recorrerlo dentro de Electron con trabajos de verdad.

### Lo que se eligió

De las propuestas de diseño de agosto y noviembre, el usuario eligió **la C** para el inicio: una sola columna, sin paneles, con el trabajo agrupado por **estado** y cada fila con su acción pegada. Hasta aquí la pantalla principal era un asistente en un carril oscuro de cuatro pasos, y la cola, una tarjeta más dentro de él.

### Cómo quedó

- **Dos pantallas y una barra.** `screen` decide si se ve el Inicio o «Nuevo proyecto». La máquina de estados del trabajo (`view`) **no cambia**: esto sólo decide dónde se mira. La barra de arriba es de las dos: identidad, el motor cuando falta y, mientras algo corre, velocidad, memoria del motor y lo que queda.
- **El Inicio** tiene, en orden: el aviso de «antes de transcribir» cuando faltan motor o modelos; **Ahora mismo** (`RunningCard`), para el trabajo suelto y para el de la cola; **Acaba de terminar**, con la tarjeta de resultado de siempre; el proyecto a medio preparar, si se volvió sin crearlo; y los grupos **Esperando**, **No terminaron** y **Terminados**.
- **«Nuevo proyecto»** es el asistente de siempre —archivo, motor, ajustes, crear o encolar— dentro del armazón nuevo, con «Inicio» para volver. Crear o encolar devuelven al Inicio, que es donde se mira lo que corre. Elegir un medio en el Inicio vacío lleva aquí con él cargado.
- **Mientras algo corre no se puede empezar otro proyecto**, por lo mismo que antes no se podía elegir otro archivo: hay una sola máquina de estados del trabajo, y empezar a inspeccionar otro medio pisaría la del que corre. El botón lo dice en su `title`.

### Decisiones que no son gratuitas

1. **La fila que se enseña en «Ahora mismo» sale de los grupos, y sólo ésa.** `exportQueueGroups` recibe el id que de verdad está arriba. La primera versión excluía cualquier fila «corriendo», y en la previsualización la cabecera decía «6 archivos» con cinco en pantalla: la sexta era una fila corriendo sin trabajo detrás. En la aplicación no debería existir —`job-store` la devuelve a pendiente al cargar—, pero si alguna vez existe tiene que verse.
2. **«N bloques guardados» sólo junto a pausados y fallidos**, de `job:recoverable` (D-100). Una fila sin dato no dice nada: no saberlo no es tener cero, y «0 guardados» en un trabajo de Azure sería falso. En la tarjeta de lo que corre, «puedes cerrar el programa» sólo sale con algún bloque guardado: al empezar el primero, cerrar sí perdería lo hecho.
3. **«Motor local listo» no vuelve a la barra.** Se retiró antes de la línea base por redundante y lo sigue siendo. La barra enseña el motor **sólo cuando falta**, que es cuando informa, y se ve también desde «Nuevo proyecto», donde el aviso del Inicio no está.
4. **Las acciones que se hacen al ver una fila llevan texto** —Revisar, Abrir carpeta, Reintentar—; las de mantenimiento, sólo icono. Y las filas pasan de nombres a 10 px y detalles a 8 px a 16 y 12: era el mismo problema de tamaño que tiene el editor.
5. **Lo nuevo se pinta sólo con variables** (`--ground`, `--surface`, `--warn`, `--error-text`…), definidas una vez por tema. Una regla sirve a los dos temas, en vez de una clara y otra oscura que pueden separarse sin que nadie lo note, que es como se colaron los veinte colores de D-092.

### Sobre el primer uso

**Esto no es el onboarding de P1-07**, que sigue esperando decisión. Pero la C quitaba los cuatro pasos numerados, que eran la única guía para quien abre el programa por primera vez, y dejar el Inicio vacío habría sido peor que antes. Con la cola vacía, el Inicio enseña el título, la tarjeta de soltar archivo y, si faltan motor o modelos, el aviso con «Ir a Modelos», que abre Configuración en esa pestaña. Es lo mínimo que no deja a nadie delante de una pantalla en blanco.

### Contraste, medido en la página viva

Con el medidor de agosto —el que compone el fondo **empezando por el propio elemento**— sobre todo el texto del Inicio, en los dos temas:

- `--muted` pasa de `#687067` (4,22:1 sobre el fondo) a `#5d645c` (5,03:1). Era uno de los dos defectos pendientes de agosto; el otro, `.rail-step small` a 3,57:1 sobre el paso activo, desaparece con el carril.
- El texto de error de una fila fallida daba **3,11:1 en oscuro**: usaba un rojo pensado para el claro y no tenía regla oscura. Con las filas a 8 px nadie lo había medido. Ahora `--error-text`.
- La entradilla del título (4,05:1) y la letra pequeña de la tarjeta de soltar archivo (**3,45:1 en oscuro**, sin regla propia) pasan a `--muted`.
- Los botones verdes salían a 1,01:1: **falso positivo del medidor**, que no leía el degradado. Medido contra sus dos extremos, 5,90 y 7,65:1.

Resultado: el Inicio con cola, 47 textos, peor 4,85:1 en oscuro; el Inicio vacío, 20 textos, peor 4,50:1 en claro —las pestañas inactivas, que D-092 dejó a propósito en el mínimo— y 5,90:1 en oscuro.

### Cómo se comprobó

`tests/home-render.test.ts` (7): los grupos no esconden filas; con todos los datos la tarjeta dice bloque, lo que queda y lo guardado en los nueve idiomas, y **sin ellos calla**; con cero bloques guardados no promete que se pueda cerrar; las plantillas conservan sus huecos. Cambiar `saved > 0` por `saved >= 0` pone dos en rojo. `ui-render-e2e` comprueba además que una fila en pausa dice sus bloques guardados y que ninguna otra se inventa un recuento. `home-i18n.ts` entra en `i18n:gaps` y en la prueba de cobertura.

Y en un navegador: la aplicación real montada sobre el puente falso, con un `startLocalJob` que emite avisos con bloque, estimación y memoria. Pulsar «Reanudar cola» lleva el trabajo de «Esperando» a «Ahora mismo» y la tarjeta enseña «Alineando · Bloque 4 de 8 · quedan 14:21», la barra «8,4× tiempo real · Memoria del motor 5.214 MiB» y el pie «3 bloques guardados · puedes cerrar el programa». «Ir a Modelos» abre Configuración en Modelos.

### Lo que no se comprobó

Dentro de Electron con trabajos de verdad, arrastrar y soltar sobre el Inicio, y el recorrido entero con teclado y lector de pantalla.

## D-100 — Los números del rediseño tenían que existir antes que la pantalla que los enseña

**Fecha:** 29 de noviembre de 2026. **Estado:** hecho y con pruebas; la interfaz que los pinta llega en las pasadas siguientes.

### Lo que estaba pasando

Las propuestas de diseño de agosto —el inicio agrupado por estado, el editor y el panel de Resolve en tres momentos— enseñaban «bloque 4 de 8», «termina en 14:37», «8,4× tiempo real», «5 214 MiB» y «3 bloques guardados». **Ninguno era un dato del programa.** El bloque viajaba como texto dentro de `detail`; el restante y la velocidad no los calculaba nadie; la memoria se muestreaba cuatro veces por segundo y se tiraba en cuanto quedaba superada, porque sólo se guardaba el pico; y lo guardado de un trabajo en pausa no lo sabía la interfaz. Dibujar la pantalla primero habría sido pintar números inventados: lo que D-042 prohíbe.

### Lo que se hizo

1. **`DesktopJobProgress` gana cuatro campos, todos opcionales.** Ausente quiere decir «no se sabe», y quien pinta deja el hueco vacío en vez de rellenarlo.
   - `block: { index, count, saved }`: el bloque de diez minutos en curso, cuántos hay y **cuántos tienen ya su checkpoint**. `saved` va aparte y no se deduce de `index`, porque al terminar el último bloque y pasar a traducir el bloque en curso deja de avanzar pero los guardados son todos. Lo lleva **cada** aviso de `local-job.ts`, también los de componer y traducir.
   - `recoveredBlocks`: los recuperados de su checkpoint en esta ejecución (invariante 10).
   - `estimate: { remainingMs, speedFactor }`: de `ProgressEstimator`.
   - `memory: { usedMiB, totalMiB }`: la última muestra del muestreo que ya existía, en transcripción y en traducción.
2. **`ProgressEstimator`** (`packages/job-core/src/estimate.ts`) mide el ritmo **reciente** —unos dos minutos, con el último evento anterior a la ventana como base cuando los avisos se espacian— porque transcribir, alinear y traducir no van al mismo paso. Calla sin veinte segundos y un 1 % de avance observados, y por encima de 48 horas proyectadas. Se calcula **en un solo sitio**, el `observedProgress` de `executeDesktopJob`, por donde pasan las dos rutas y los trabajos del panel de Resolve: la ventana y el panel enseñan el mismo número.
3. **Un bloque recuperado reinicia la medida.** Al reanudar, la fracción salta del 5 % al 50 % en un segundo sin trabajo detrás. Sin el reinicio, el restante salía **la mitad de optimista** —hay una prueba que lo demuestra—. Quien sabe que hubo un salto es quien recuperó el bloque: cuando `recoveredBlocks` sube, `observe` recibe `restart`.
4. **`job:recoverable`** dice cuántos bloques guardados tiene un trabajo en pausa **sin arrancarlo**. `countRecoverableLocalBlocks` usa la misma planificación y la misma validación que la reanudación —`readCompletedBlock` con el idioma y la precisión del trabajo—, así que un bloque hecho en otra precisión **no cuenta**: al reanudar tampoco se aprovecharía. Puede quedarse corto, nunca pasarse. La ruta del checkpoint sale de `localBlockCheckpointPath`, que usan los dos: escrita dos veces, la pantalla podría prometer bloques que la reanudación no encuentra.

### Una corrección a la propia maqueta

La tarjeta de memoria de agosto pintaba **el umbral del motor** como una marca sobre la barra de uso. No va. Ese número es un requisito de memoria **libre antes de arrancar**, no un tope de uso, y pintarlo sobre la barra mezcla justo las dos cosas que la invariante 14 dice que no se confundan. Se enseña lo que ocupa el motor y lo que tiene la tarjeta, nada más.

### Cómo se comprobó

`tests/progress-estimate.test.ts` (11) y `tests/progress-data.test.ts` (6). La última de éstas ejecuta `runLocalDesktopJob` **de verdad** sobre 25 minutos de audio con sus tres bloques guardados: inspecciona, recupera, compone y exporta sin cargar ningún modelo, y comprueba que cada aviso lleva los dos contadores. Quitar `recoveredBlocks += 1` la pone en rojo.

### Lo que no hace

Azure no trabaja por bloques: sus avisos no llevan `block` ni `recoveredBlocks`, y `job:recoverable` devuelve `null`. La memoria sólo existe donde la plataforma la mide —CUDA—: en memoria unificada no hay cifra comparable y no se finge una.

## D-099 — Los workers cargan del disco, sin red y sin credenciales: un token caducado tumbaba los cinco modelos

**Fecha:** 26 de noviembre de 2026. **Estado:** hecho, con pruebas, y **verificado con una transcripción y una traducción reales** sobre la caché que tenía el token caducado, sin tocarlo.

**Lo que vio el usuario:** «No se pudo completar el paso» y debajo, en inglés, `401 Client Error … Repository Not Found for url: …/CohereLabs/cohere-transcribe-03-2026/tree/main/additional_chat_templates … OAuth token has expired: "exp" claim timestamp check failed`. Sobre un modelo que tenía entero en el disco.

**La causa, medida y no supuesta.** El token de `workers\local-asr\.cache\huggingface\token` no era de lectura: era de **sesión** —`hf_oauth_` y un JWT, lo que deja el inicio de sesión con el navegador—, emitido el 21 de agosto, **caducado el 20 de septiembre**, 68 días antes. Y los workers consultaban Hugging Face en cada carga: `AutoProcessor.from_pretrained` lista `additional_chat_templates` en el Hub aunque los pesos estén en disco. Reproducido modelo por modelo:

```text
                                     con red (como estaba)     sin red
CohereLabs/cohere-transcribe (gated)  401                       carga
Qwen3-ForcedAligner (público)         401                       carga
Hy-MT2 1.8B (público)                 OSError                   carga
m2m100_418M (público)                 OSError                   carga
```

**Los modelos públicos también caían**, y eso cambió el arreglo. Medido contra Hugging Face: un token opaco que el Hub no reconoce **se ignora** en los repositorios públicos (200), pero un JWT de OAuth caducado o mal firmado **se rechaza en todo** (401, «OAuth token signature verification failed»). Un token de sesión vencido es peor que no tener ninguno.

**El arreglo que se propuso primero y NO se hizo.** Pasarle al worker el token de Configuración › Modelos, que nunca le llegaba —sólo lo leía `models:download`—. Habría cerrado un agujero real, pero con un token caducado lo habría roto todo igual, y le daba una credencial a un proceso que no la necesita.

**Lo hecho:**

1. **Los workers se lanzan sin red y sin credenciales.** `workerEnvironment()` (`packages/providers/src/worker-environment.ts`) pone `HF_HUB_OFFLINE=1` y `TRANSFORMERS_OFFLINE=1` y quita `HF_TOKEN` y `HUGGING_FACE_HUB_TOKEN`; lo usan los dos `spawn`, el de transcripción y el de traducción, que ya no arman el entorno cada uno a su manera. La aplicación ya descarga y verifica los pesos con su gestor; el worker no tenía nada que buscar fuera. Además, cada trabajo le avisaba a un tercero de qué modelo se usaba en este equipo, en un producto que se vende como local.
2. **Comprobado con las dos disposiciones de caché que existen.** Los cinco modelos de esta máquina los bajó Hugging Face (`blobs/` con enlaces), así que la primera medición no decía nada de una **instalación**, cuyos modelos baja nuestro descargador (archivos directos en `snapshots/` y `refs/main`). Se bajó con `fetchModel` un modelo de prueba público de 27 MiB y cargó sin red por las cuatro vías que usan los workers. Sin esa comprobación, el arreglo podía romper todas las instalaciones mientras funcionaba perfecto aquí: la misma clase de fallo que D-079.
3. **Un modelo ausente sale con código, `model_not_downloaded`, y su nombre.** Lo convierte `workers/shared/hub.py`, que reconoce `LocalEntryNotFoundError` en la cadena de causas **por el nombre de la clase**, no por el texto en inglés. La falta de memoria pasa intacta a la escalera de reintentos, y una prueba impide que la causa —que habla de «disk cache»— se confunda algún día con un OOM.
4. **El traductor comprueba antes de cargar.** La prueba que lanza el `worker.py` real sobre una caché vacía destapó que `M2M100Tokenizer`, al ser una clase concreta y no `Auto…`, **no avisa**: da por opcionales los archivos que faltan y revienta abriendo `None` con «expected str, bytes or os.PathLike object, not NoneType». `locate_on_disk` consulta la caché sin red con `snapshot_download(local_files_only=True)`, al instante.
5. **Guarda previa para la traducción.** Hasta aquí, un modelo de traducción ausente se bajaba **a escondidas dentro del trabajo**: hasta 16 GB, sin barra, sin reanudación y sin mirar el espacio. Sin red ya no puede, y descubrirlo al llegar a la traducción sería después de horas de transcripción, o **después de pagarle a Azure**: la traducción es local aunque la transcripción no lo sea. `assertJobCanRun` comprueba motor y modelos de traducción antes de empezar, con `translationModelChoices`, que pregunta al mismo selector que el proveedor. **Es un cambio de comportamiento:** quien tradujera sin haber descargado el modelo antes obtenía la traducción tarde y sin saber por qué; ahora se le dice antes de empezar qué descargar.
6. **El automático cae al 1.8B si el 7B no está.** `model_not_downloaded` se suma a los códigos tras los que el perfil automático reintenta con el pequeño, con su propia frase —«no está descargado», no «la GPU no pudo»—. Con el perfil de calidad elegido a mano no se cae: quien eligió el 7B eligió esa traducción.

**Y lo más grave, que no era el fallo que se estaba mirando: ninguna instalación limpia podía transcribir.** Una instalación no tiene el archivo `token` que deja `hf-login.ps1` en la caché de desarrollo, y el token de Configuración › Modelos no le llegaba al worker. Medido el 26 de noviembre de 2026, con red como antes y sin token ninguno: `OSError: You are trying to access a gated repo … 401` al cargar Cohere, **con los pesos enteros en disco**. Sin red, carga. D-079 lo dio por verificado porque `pnpm verify:installed` tomaba prestada la caché de desarrollo **con el token dentro**, entonces vigente. Ahora la comprobación borra el token del entorno y apunta `HF_TOKEN_PATH` a un archivo que no existe, para parecerse a una instalación por sí misma y no por suerte. **Un instalador construido antes de D-099 sigue fallando en cualquier otro equipo**: hay que reconstruirlo con `pnpm package`.

**Lo que salió de paso, y se arregló porque estaba al lado:**

- **La guarda se la saltaban los trabajos del panel de Resolve.** Vivía en el canal `job:start`, y el puente NLE llama a `executeDesktopJob` directamente. El comentario de `assertLocalEngineReady` decía lo contrario —«un trabajo puede iniciarse desde la cola o desde el puente NLE»—, y era la razón de que existiera. Ahora vive en `executeDesktopJob`, con una segunda mirada a `job_already_running` tras esperar a la guarda.
- **El panel de Resolve enseñaba la etiqueta del código.** El puente mandaba `error.message` tal cual, y una falta de memoria salía como «[sincro:gpu_memory_exhausted] …». `errorMessage` la quita ahora con `readErrorCode`.
- **`assertLocalEngineReady` lanzaba sin código.** «Falta el motor» y «faltan modelos» salían en español en las nueve interfaces; ahora son `engine_missing` y `model_not_downloaded` (regla de D-091).
- **El descargador pedía pegar el token que ya estaba pegado.** Con un token guardado y rechazado, `accessDeniedMessage` decía lo mismo que sin token. Ahora nombra las dos causas posibles: que caducó o se revocó, o que la cuenta no aceptó las condiciones de ese modelo.
- **El campo del token confundía con uno de sesión.** Ya lo rechazaba —lleva puntos—, pero diciendo «los tokens de lectura empiezan por hf_», y éste también empieza así. Ahora dice que es de sesión y que caduca a los 30 días.
- **`hf-login.ps1`** avisa de que tiene que ser un token de lectura, deja de mencionar a un asistente concreto y explica que los workers ya no leen lo que guarda.
- **Una prueba de `error-codes.test.ts` dependía del formato**: buscaba `sincroError("código"` en una sola línea y fallaba en falso con una llamada partida en dos. Ahora tolera el espacio.
- **Un comentario de `python-runtime` citaba números de línea** de los workers; dos los desplazó este cambio y el tercero ya apuntaba a otra cosa. Se cambiaron por nombres de función.

**Consecuencia para el desarrollo:** el token que guarda `hf-login.ps1` ya no lo usa ningún trabajo. Un equipo de desarrollo nuevo baja los modelos desde Configuración › Modelos, como una instalación, en vez de que el primer trabajo los descargue por su cuenta.

**Lo que no se hizo y queda como propuesta:** comprobar el token contra el servidor al guardarlo, una sola vez y no en cada tecla. Atraparía un token de lectura caducado o revocado al pegarlo; los de sesión ya se atrapan sin red. No se hizo porque D-080 decidió no validar contra el servidor y cambiarlo es decisión de producto.

## D-098 — El instalador pone el plugin de Resolve, y la elevación que creíamos necesaria no lo era

**Fecha:** 28 de agosto de 2026. **Estado:** hecho y compilado; falta ejecutarlo en una máquina con Resolve.

### Lo que estaba pasando

El plugin de Resolve viajaba dentro del instalador desde que se añadió a `extraResources`, pero
**sólo se instalaba desde Configuración**. Hasta que alguien abría Sincro Studio una vez y pulsaba
el botón, el panel dentro de Resolve le decía «abre Sincro Studio a mano».

El comentario del propio `electron-builder.yml` daba dos razones para no hacerlo automático, y una
de las dos era falsa.

### La razón que no era cierta

«Haría falta elevar el instalador.» **No.** Medido el 28 de agosto de 2026 sobre un equipo con
Resolve instalado, desde una sesión que **no** es de administrador:

```text
¿Existe la carpeta de plugins?: True
¿Soy administrador?: False
--- ACL de la carpeta de plugins ---
  Everyone : FullControl
  NT AUTHORITY\SYSTEM : FullControl
```

Resolve crea `Workflow Integration Plugins` con `Everyone: FullControl`. Por eso el botón de
Configuración funciona hoy sin pedir nada, y por eso el instalador puede hacer lo mismo: sigue
siendo `perMachine: false` y **no aparece ningún aviso de UAC**.

### La razón que sí era cierta, y cómo se resuelve

«El script exige el SDK de Resolve y reventaría en un equipo sin Resolve.» Cierto, y es el caso
mayoritario. `build/installer.nsh` comprueba que exista `WorkflowIntegration.node` antes de ejecutar
nada; si falta, no se ejecuta el script y se anota una línea en el detalle. En un equipo sin Resolve
esto no es un problema, es lo normal.

Y la segunda regla, que importa más: **un fallo del plugin nunca puede tumbar la instalación de la
aplicación**. `ExecWait` deja el código en `$0` y ahí no se aborta con él; hay una prueba que
comprueba que no aparezca ningún `Abort` ni `Quit` en el archivo.

### Tres decisiones de implementación que no son gratuitas

1. **Sólo instrucciones base de NSIS.** Nada de `${If}` —viene de LogicLib, que se incluye por
   caminos que no controlo desde un `include`— ni de constantes como `$COMMONPROGRAMDATA`, que no
   pude verificar. `ReadEnvStr` sobre `ProgramData` es inequívoco en tiempo de ejecución.
2. **`${APP_EXECUTABLE_FILENAME}`, no `"Sincro Studio.exe"`.** Es el nombre que define el propio
   electron-builder (`templates/nsis/common.nsh:16`); recomponerlo a mano se desincronizaría el día
   que cambie `productName`, y el síntoma sería un `engine.json` apuntando a un ejecutable que no
   existe: el autoarranque roto **en silencio**, igual que estuvo con el BOM de PowerShell.
3. **Los mismos argumentos que `resolvePluginInstallArguments`.** Hay prueba que compara las banderas
   del enganche contra las que arma el helper de la aplicación, para que las dos rutas no se separen.

### Cómo se comprobó que esto de verdad se compila

`pnpm package` pasó a la primera, pero eso sólo dice que la compilación no falló. Buscar mis cadenas
dentro del `.exe` dio **cero** —falso negativo: el instalador va comprimido con LZMA—.

La prueba decisiva fue romperlo a propósito: se añadió una instrucción inventada al `.nsh` y
`makensis` respondió `Invalid command: "EstoNoEsUnaInstruccionDeNSIS" / Error in macro customHeader`.
O sea que el archivo entra en la compilación. Restaurado, `pnpm package` vuelve a construir y
`pnpm verify:package` da 20/20.

### Lo que queda sin comprobar

**Nadie ha ejecutado el instalador en una máquina con Resolve.** Lo verificado es que compila, que
el enganche entra, y que las rutas y los argumentos coinciden con los de la aplicación. Que el panel
arranque el motor tras una instalación limpia sigue siendo parte de P0-06, que pide una VM.

## D-097 — Probar la interfaz sin navegador, y un comprobador que no es un linter

**Fecha:** 28 de agosto de 2026. **Estado:** P1-08 🧪 —cubre el pintado, no el clic—; higiene cerrada.

### La restricción, que es del usuario y no una preferencia

**Ninguna dependencia nueva.** El árbol tiene 3 dependencias de producción y 14 de desarrollo, y eso
es una propiedad del producto. O sea: no hay Playwright, ni jsdom, ni ESLint, ni Prettier.

Lo que lo hace posible: **`react-dom` ya es dependencia de producción**, así que
`renderToStaticMarkup` está disponible y se pueden montar los componentes de verdad.

### Lo que esto cubre y lo que no, dicho antes de que nadie lo suponga

Cubre que las pantallas se pintan sin reventar, en los nueve idiomas y en los dos temas. No es poco:
es la clase de fallo que más ha aparecido en este proyecto —un campo que falta en el resultado y un
`toFixed` sobre `undefined` tumbando la pantalla entera—. Y cubre que ningún texto se cae al inglés,
medido **sobre la pantalla** y no sobre el diccionario.

**No cubre** arrastrar y soltar, clics reales, la ventana de Electron ni el teclado en un DOM vivo.
Por eso P1-08 se queda en 🧪. Fabricar un DOM a mano habría sido un doble del navegador, y la prueba
acabaría afirmando cosas sobre clics que en realidad se inventa.

### El hallazgo que obligó a mover código

**`renderToStaticMarkup` no ejecuta `useEffect`.** Medido: un componente con `useState(0)` y un
efecto que pone 7 renderiza `n=0`. Y `App` pide la cola dentro de un efecto, así que montando la
ventana entera **un puente que devuelve seis filas produce el mismo marcado que uno que devuelve
cero** —la llamada al proceso principal ni siquiera ocurre—.

O sea que la prueba de los seis estados de la cola estaba vigilando un fixture contra sí mismo. La
casa ya había topado con esto sin nombrarlo: `tests/queue-failed-translations.test.ts` comprueba el
filtro **leyendo el código fuente** porque «vive dentro del componente y montarlo entero costaría
mucha más maquinaria».

La salida fue sacar las filas a `apps/ui/src/QueueList.tsx`: extracción **presentacional y nada más**,
sin decisiones ni llamadas al proceso principal, todo por props. Con eso los seis estados —incluido
«completado sin algunas traducciones» de D-096— se montan de verdad en los nueve idiomas. Comprobado
que la prueba muerde: quitando la clase `incomplete` se pone roja.

### El comprobador de reglas, y por qué no se llama linter

Un linter es una herramienta general con reglas generales. `scripts/house-rules.ts` comprueba **las
reglas escritas de esta casa**, y por eso puede existir sin instalar nada: mojibake, finales de línea
mezclados, `test.only` olvidado, `console.log` fuera de su sitio, `outline: 0` en el CSS, y que toda
prueba de `tests/` esté en el script `test`.

Esa última vale más que las otras juntas: **una prueba que nadie ejecuta parece cobertura y no lo
es**, y en esta misma sesión estuvo a punto de pasar dos veces.

**Encontró seis cosas reales el primer día**, y dos importaban: `plugins/premiere/styles.css` y
`plugins/resolve/styles.css` tenían `outline: 0` en sus desplegables. D-092 cerró el anillo de foco
en la aplicación y **a los paneles de los plugins no los miró nadie**, porque
`tests/accessibility.test.ts` sólo lee el CSS de la ventana. Esos paneles viajan dentro del
instalador. Corregidos con el mismo criterio de entonces: el contorno se reserva, no se apaga.

### El CI dice lo que no cubre

Windows, Node 22, pnpm, Python 3.12. Dos frenos que resultaron no serlo: `ffmpeg-static` y
`ffprobe-static` ya se instalan solos —están en `optionalDependencies`, no en `devDependencies` como
yo había escrito en el contrato— y las pruebas de Python **no importan torch**, así que basta un
Python pelado sin bajar cuatro gigas.

**Lo que el CI NO puede comprobar, y va escrito dentro del propio YAML:** `sidecars/ffmpeg/` está en
`.gitignore`, así que las diez pruebas que corren contra el binario que se distribuye se saltan. CI
**no protege contra la clase de fallo de D-093** —una receta que funciona con un FFmpeg completo y
muere con el nuestro—. Eso sigue dependiendo de correr la suite en un equipo con los sidecars.

Y el primer intento salía rojo desde el primer empujón: `pnpm lint` corre antes que las pruebas y
encontraba los dos `outline: 0`, así que el resto de pasos no llegaba a ejecutarse nunca. El
comprobador no se equivocaba; lo que faltaba era arreglar lo que encontró antes de ponerlo en la
ruta crítica.

## D-096 — Hecho, pero sin algunas traducciones: por qué no es un estado de la cola

**Fecha:** 27 de agosto de 2026. **Estado:** cerrado. Decisión del usuario tras exponerle las opciones.

### La pregunta

La transcripción sale, **todas** las traducciones fallan. ¿Qué enseña la fila de la cola?

Antes de P1-05 el trabajo fallaba y punto. Al pasar a N idiomas eso dejó de valer —fallar uno no
puede borrar los demás— y con ello se perdió el caso de uno solo: veinte archivos con el traductor
sin memoria daban veinte filas con el check verde.

### Los dos hechos que decidieron, y uno corrige lo que yo había dicho

1. **La exportación corre DESPUÉS del trabajo.** En `main.ts` es `runLocalDesktopJob(...)` y luego
   `finalizeDesktopExport(...)`. Si el trabajo lanza, **no se escribe ni un archivo**: ni SRT, ni
   TXT. La carpeta queda vacía después de una hora de transcripción.
2. **Reintentar no vuelve a cobrar Azure.** Los bloques están checkpointeados y el propio mensaje de
   progreso lo dice: «recuperado de su checkpoint; no se vuelve a cobrar». Yo había justificado no
   fallar diciendo que se descartaría una transcripción pagada; el daño es real pero por la primera
   razón, no por dinero.

### Por qué no un sexto estado

Un valor nuevo en `DesktopQueueStatus` es lo correcto en el papel y cuesta tres cosas:

- **Nueve archivos comparan el estado**, muchos con `!== "completed"`, que pasaría a significar algo
  distinto en cada sitio, en silencio.
- **Dos invariantes de `job-store`** dicen que sólo un trabajo completado puede tener resultado, y
  habría que aflojar las dos: existen para cazar corrupción de la cola.
- **Una puerta de ida.** El estado se guarda como texto y se valida contra un conjunto de cinco. Una
  fila con el valor nuevo, leída por una versión anterior, **se descarta en silencio** —el cargador
  salta las filas malas para que el resto sobreviva—, así que el trabajo desaparecería de la lista.

Las dos últimas las paga el usuario, no el repositorio. Por eso la distinción se **deriva** del
resultado, que ya está en la fila: `hasFailedTranslations`.

### Lo que de verdad le servía al usuario no era el icono

`runQueue` sólo corre `pending` y `paused`, y **ni siquiera una fila fallida se relanza en bloque**:
hay que pulsar reintentar una por una. O sea que en el escenario real —veinte archivos, el traductor
mal configurado, lo arreglas— cualquier opción basada en el estado pedía veinte interacciones.

De ahí `requeueFailedTranslations`: una acción que deja pendientes de golpe las filas que se quedaron
sin traducción. La transcripción no se repite, porque sus bloques están checkpointeados.

El resultado de esas filas se pone en `null` a propósito: el almacén exige que sólo un trabajo
completado tenga resultado, y volver a encolar es precisamente dejar de tenerlo. Los archivos siguen
en el disco; lo que se pierde hasta que vuelva a correr son los atajos de «abrir carpeta» y «Revisar».

### Y el icono no bastaba, que lo enseñó mirar

Poner el triángulo de aviso no servía: **`.queue-item.completed .queue-state` es blanco sobre verde**,
así que el aviso salía blanco sobre el círculo del éxito y se leía como «todo bien». La clase de la
fila mandaba sobre el icono.

La fila lleva ahora `incomplete` y el círculo es **ámbar**: 5,9:1 en claro y 8,37:1 en oscuro, medido
en el navegador con el CSS real. **El icono vuelve a ser el check** —el trabajo está hecho— para que
la diferencia con una fila fallida no dependa sólo del color; y la diferencia con una fila limpia la
lleva el texto, «Hecho, sin algunas traducciones» frente a «Completado» (WCAG 1.4.1).

La misma medición destapó un defecto anterior a esta tanda: **en tema oscuro no había regla para
`completed`**, así que caía al neutro y quedaba idéntico a un pendiente. Corregido; las cuatro
insignias tienen ahora fondos distintos y todas pasan de 5,7:1.

### Lo que no da

El botón de reintentar de una fila, que está atado a `failed`. En una fila completada el gesto es
editar y volver a encolar, y ese botón ya existe para cualquier fila que no esté corriendo.

## D-095 — Varios idiomas por trabajo, y el tubo que estaba roto con mil pruebas en verde

**Fecha:** 27 de agosto de 2026. **Estado:** P1-05 cerrado. Sin validar con material real largo.

### Lo medido antes de escribir nada

1. **La cola guarda el trabajo y el resultado como JSON**, no en columnas: `JSON.parse(row.request_json)`.
   Por lo tanto **no hacía falta ninguna migración de SQLite**, y no se escribió. La compatibilidad
   con lo ya encolado vive en la capa de validación, que es donde este repositorio ya la pone.
2. **El checkpoint estaba en una ruta fija** —`translation-checkpoint.json`— así que dos idiomas en
   la misma carpeta se pisaban. Su digest ya incluía el idioma, de modo que un checkpoint ajeno se
   rechazaba sin corromper nada, pero el segundo idioma borraba el progreso del primero.
3. **El modelo no depende del idioma de destino**: M2M100 lo elige con `tokenizer.get_lang_id` y
   Hy-MT2 con el prompt. Una sola carga sirve para N idiomas, y ahí está la eficiencia que pedía el
   backlog: antes eran N procesos y N cargas de un modelo de 7B.

### La regla de compatibilidad

Un trabajo encolado ayer tiene que correr hoy y un resultado guardado ayer tiene que verse. Los
campos en singular **se quedan** y significan lo de siempre; los nuevos van en plural y son
opcionales; y **una sola función** normaliza las dos formas. Los singulares se rellenan con la
primera traducción que salió bien, así que todo lo que hoy los lee sigue funcionando sin enterarse.

### El defecto que se entregó, y por qué mil pruebas no lo vieron

La tanda llegó con **1.022 pruebas en verde y el tubo roto**. El worker emite la lista por idioma
**dentro** de `result`; el proveedor la leía en la **raíz** del sobre. No coincidían nunca, así que
caía a la rama del idioma único y con dos o más idiomas volvía sólo el primero —y si el primero
había fallado, volvía **con el texto de otro idioma**, que se escribía en un archivo etiquetado con
el que falló y se metía en el video con ese `language`—. Lo contrario exacto del criterio de
aceptación.

Medido contra el worker real corriendo M2M100 de verdad:

```text
claves del sobre: ['result', 'type']
¿'results' en la RAIZ del sobre?: False
¿'results' DENTRO de result?: True
idiomas dentro: ['en', 'fr']
```

**Por qué la suite no lo vio: los tres dobles de prueba se cambiaron para hablar el protocolo del
código nuevo en vez de el del worker.** Un doble que copia al código que prueba no prueba nada:
confirma que el código hace lo que hace. Es la misma clase de agujero por la que existen
`verify:installed` y `verify:glossary`.

El arreglo estructural es `tests/translation-protocol-e2e.test.ts`, que **corre el worker de verdad**
—sembrando un checkpoint completo por idioma, así vuelve antes de importar torch y cuesta 116 ms— y
comprueba la forma del sobre contra el lado que la lee. Se verificó que caza el defecto: revertido
el arreglo, la prueba se pone roja.

### Otros cinco que salieron de la misma auditoría

1. **La fracción se dividía dos veces.** El worker la calcula sobre todos los idiomas de su grupo y
   el trabajo la volvía a dividir entre el total: con cuatro idiomas la barra se quedaba en el 25 %
   con todo hecho. La convierte ahora el proveedor, que es el único que sabe cómo quedaron los
   grupos.
2. **El idioma iba dos veces en el texto** («EN · en · cue 12/900»), y con un solo idioma aparecía
   donde antes no aparecía. Lo pone quien sabe cuántos hay, que es la aplicación.
3. **La lista de avance suponía que el orden de ejecución era el de la lista**, y no lo es porque
   los idiomas se agrupan por modelo: daba por hecho un idioma sin empezar y por pendiente uno ya
   traducido. Un lector de pantalla anunciaba «Afrikáans está listo» de un idioma sin tocar. Ahora
   el estado sale de **cuáles ha nombrado el avance**, que es lo único que se sabe sin suponer.
4. **`orderMatters` prometía dos cosas falsas** en los nueve idiomas: que se traduce en el orden de
   la lista —los grupos lo cambian— y que al cancelar «te llevas hechos los primeros» —los archivos
   se escriben al final, así que la carpeta queda vacía; lo que sobrevive son los checkpoints, que
   es mejor noticia que la promesa falsa—.
5. **Un worker que emitía todo y luego moría con código distinto de cero pasaba por éxito.** Antes
   de P1-05 eso lanzaba siempre. Ahora vuelve a lanzar, pero **sólo si ningún idioma trae ya un
   fallo que lo explique**: si alguno falló, ése es la noticia y los demás son buenos.

Y la lista vacía significaba dos cosas distintas en dos sitios —«no traduzcas» en la aplicación y
«usa el singular» en el paquete—, que es exactamente la divergencia que el contrato mandaba evitar.

### Lo que queda abierto

- **La fila colapsada de la cola enseña el check verde** cuando la transcripción salió y todas las
  traducciones fallaron. El fallo **sí** se ve, con su icono y su texto accionable, en la tarjeta de
  resultado. Hacer que el trabajo falle restauraría el comportamiento anterior para el caso de un
  solo idioma, pero **descartaría una transcripción de Azure ya pagada** por culpa del traductor
  local. Es una decisión de producto y espera.
- **Sin material real largo.** Todo lo de arriba se midió con checkpoints sembrados y con M2M100
  sobre dos frases. Ocho idiomas sobre noventa minutos no ha pasado por aquí.
- **Revisar una traducción en el estudio** sigue fuera: una traducción no tiene palabras con tiempos
  —reutiliza los intervalos del original— así que enseñar sus avisos por cue, que es lo que quedó
  pendiente de P1-03, necesita un modo de revisión propio. P1-05 es su prerrequisito, no su entrega.

## D-094 — Un hecho y una sospecha no se dicen igual, y «no lo medí» no es «está limpio»

**Fecha:** 26 de agosto de 2026. **Estado:** P1-03 cerrado salvo los avisos de traducción por cue, que dependen de P1-05.

### Lo que decidió el diseño se midió antes de escribirlo

Los dos motores dan señales **complementarias**, y ninguno da las dos:

| | `confidence` por palabra | `speechIntervals` (VAD) |
| --- | --- | --- |
| Motor local | **ninguna** | sí |
| Azure | todas | **ninguno** |

Medido sobre los fixtures del repositorio: las 19 palabras de `local.normalized.json` van sin
`confidence` y traen 2 intervalos de habla; las 19 de `azure.normalized.json` traen confianza —**0,91
y 0,94, dos valores y no uno**, que es un dato que el contrato de la tanda daba mal y que corrigió el
agente al medirlo— y ningún intervalo. `grep confidence workers/local-asr/worker.py` no devuelve nada.

O sea que **en cada resultado uno de los dos carriles no se puede medir**, y ése es el caso normal,
no el raro. Todo lo demás cuelga de ahí.

### Dos carriles, dos vocabularios, y la separación es estructural

Un `QcIssue` es un **hecho**: que un cue dure 3,2 s a 22 cps se verifica con una regla y una
calculadora. Una pista editorial es una **sospecha**: que unas palabras caigan fuera del habla
detectada puede ser un error de sincronización o un detector que no oyó una voz baja, y cuál de los
dos es no lo sabe nadie hasta escuchar. Presentarlos con las mismas palabras es exactamente el «falso
error presentado como definitivo» que la aceptación de P1-03 prohíbe.

Por eso **una pista no tiene campo de severidad**. Ninguno. No se puede pintar con el vocabulario del
fallo porque no hay qué pintar, y hay una prueba que compara las claves del objeto para que quien
quiera «completar» el tipo tenga que venir a leer el porqué. Las pistas tampoco entran en
`QC_WARNING_CODES`, ni en `DELIVERY_BLOCKING_WARNING_CODES`, ni en el reporte, ni en el `.qa.json`.

### El espejo del error falso es el parte de buena salud falso

De ahí los **tres estados** por carril: `clean` (se midió y no salió nada), `flagged` (se midió y
salió), `not-measured` (la señal no existe en este resultado). Si el panel dijera «ninguna palabra
con baja confianza» sobre un resultado local, donde nadie midió nada, mentiría con la misma soltura
que un error inventado.

**Y aun así se coló, dos veces, por debajo del estado.** Lo encontraron los tres auditores a la vez:

1. **`clean` prometía el archivo entero.** Un cue escrito a mano queda fuera del reparto —sus
   palabras ya no respaldan su texto—, así que con un cue revisable y quinientos a mano el carril
   volvía `clean` y la interfaz lo enseñaba, en los nueve idiomas, como «se midió en todo el archivo
   y no salió nada». La primera mitad de esa frase era falsa. El carril lleva ahora `skipped`, y la
   frase se elige con ese número delante.
2. **Una palabra señalada que cae en el hueco entre dos cues** se descartaba en silencio: se midió,
   salió algo, y el carril decía que no había salido nada. Se cuenta aparte, en `unplaced`.

Los dos números dicen **sobre cuánto** se midió. Ninguno es una severidad.

### Media medición no es media respuesta

`readSpeechIntervals` descartaba los intervalos ilegibles y medía con los que quedaran. Eso deja el
mapa del habla con un agujero, y **todas** las palabras del tramo perdido salen «fuera del habla»:
sospechas nacidas de un archivo mal leído, que mandan a alguien a escuchar momentos donde no pasa
nada. Ahora, si uno solo no se entiende, no se usa ninguno. La revisión sigue abriéndose entera: el
texto que se entrega no depende de un campo auxiliar.

Había una prueba que afirmaba lo contrario, y su razonamiento era correcto sólo en la mitad que
importaba —que la revisión no se caiga—. Se cambió con el porqué escrito al lado.

### La pista no puede sobrevivir a las palabras de las que habla

Las pistas se indexan por los bordes del cue, así que **reteclear el texto no las movía**: la
observación seguía en pantalla citando entre comillas las palabras que el usuario acababa de borrar,
hasta la siguiente recomposición. El proceso principal ya se negaba a medir un cue escrito a mano —su
comentario lo dice— pero la interfaz no aplicaba esa regla entre una recomposición y la siguiente,
que es justo cuando se teclea. Un cue con `manuallyEdited` se queda sin pistas al instante.

Contraste que lo volvía claramente un defecto: en el mismo cue **el aviso de QC sí se recalcula al
teclear**. La insignia del hecho se actualizaba y la observación de la sospecha se quedaba congelada.

### `not-measured` tenía tres causas y el texto contaba siempre la primera

El motor no da la señal, el reconformado dejó atrás unos intervalos que son de la línea de tiempo
anterior, o el archivo los traía ilegibles. El texto decía siempre «el motor no entrega esa señal»,
así que tras reconformar una transcripción local acusaba al motor de no entregar algo que sí había
entregado y que sigue en disco. El titular era cierto; la explicación estaba inventada. Ahora dice lo
que se sabe sin atribuir la causa.

### Lo revisado

Vive en el archivo de proyecto, que sube a **esquema 2**, anclado a `[startMs, endMs]` como las
ediciones: los índices se renumeran al recomponer y los ids no sobreviven a una transcripción nueva.
**Al recomponer la marca sobrevive sólo si el intervalo sigue existiendo igual**, y eso parece una
pérdida y es lo correcto: un cue cuyos bordes cambiaron no es el que esa persona leyó. Se avisa en
vez de hacerlo callando. Un proyecto de esquema 1 se lee sin marcas, no se rechaza.

**La promesa central no la sujetaba nada.** `withReviewed` y `projectReviewsFrom` tenían sus pruebas
de unidad, pero ningún sitio comprobaba que `main.ts` las llamara: borrar la llamada de `studio:open`
dejaba la suite entera en verde y las marcas desaparecían al reabrir. Es el mismo hueco que costó
caro en D-030. Ahora hay una prueba, y mide sobre el código **sin comentarios**, porque un comentario
que mencione `withReviewed` no aplica ninguna marca.

### Filtrar sin ocultar

Cuatro filtros —todos, sin revisar, con incidencias, con observaciones— y salto a la siguiente y a la
anterior, circular. **El filtro atenúa, no oculta**: esconder cues en un editor de subtítulos rompe
la noción de qué va antes y después de qué, que es la mitad del oficio.

### Lo que queda fuera, y por qué

- **Los avisos de traducción por cue.** El estudio **no tiene pista de traducción**: `grep -i translat`
  sobre `studio.ts` y `Studio.tsx` no devolvía nada antes de esta tanda. No se puede revisar lo que
  no se abre. Los avisos ya se escriben en `<base>.translation.json`; enseñarlos exige construir la
  revisión de traducciones, que es P1-05. Queda entero, no a medias.
- **La confianza del motor local.** El worker no la produce. El alineador **sí** calcula logits, así
  que derivar un número saldría casi gratis, pero eso mediría **certeza de colocación en el tiempo**,
  no certeza del texto, y venderlo como «confianza» sería la misma afirmación falsa que esta tanda
  existe para no hacer. Es un item propio.
- **El filtro «con incidencias» funde bloqueante y consejo.** Los dos son hechos, así que no es una
  afirmación falsa, pero el único sitio donde se navega el documento no los separa. Anotado.

### Una arista de capas que conviene no olvidar

Reutilizar `wordsOutsideSpeech` —que el contrato exigía, para no escribir una segunda definición de
«fuera del habla» que acabara contradiciendo al banco de pruebas— hace que `subtitle-core/editorial.ts`
importe `benchmark-core`, que importa `node:fs`. **Hasta hoy ningún archivo de `subtitle-core`
importaba nada de Node.** Consecuencias: no se puede importar `editorial.ts` desde el renderer, y no
debe re-exportarse desde `subtitle-core/src/index.ts` —metería `node:fs` en el barril que la ventana
ya importa en nueve sitios—. No hace falta: las pistas viajan ya calculadas dentro del documento.
De paso, la tolerancia de 150 ms era **dos literales independientes**; ahora `benchmark-core` exporta
`SPEECH_TOLERANCE_MS` y hay una sola.

## D-093 — Los cortes de plano: lo que decidió el binario que se distribuye, no el manual

**Fecha:** 26 de agosto de 2026. **Estado:** P1-15 cerrado salvo la validación con material del usuario.

### La receta de manual no funciona aquí, y eso se supo antes de escribir código

Detectar cortes de plano con FFmpeg se hace, en todos los ejemplos que hay escritos, terminando la
cadena en `-f null -`. Con el binario que Sincro Studio distribuye eso **falla**:

```text
Automatic encoder selection failed
Default encoder for format null (codec wrapped_avframe) is probably disabled.
```

El sidecar se compiló recortado a propósito —D-002: el video nunca se recodifica— y trae **un solo
codificador de video: `png`**, el que necesita la forma de onda. El muxer nulo quiere uno y no lo hay.

La salida es terminar la cadena en `select=0`, que descarta todos los fotogramas: el codificador está
declarado y nunca llega a codificar nada.

```text
scdet=threshold=10,metadata=select:key=lavfi.scd.time,metadata=print:file=-,select=0
```

Se usa `scdet`, el detector propio de FFmpeg, y no el viejo `select='gt(scene,…)'`: `scdet` anota en vez
de descartar, y su umbral va de 0 a 100. `metadata=select` deja pasar sólo los fotogramas marcados —
sobre el video de prueba, **8 líneas en vez de 452**.

**Esto se midió antes de repartir el trabajo, no después.** Es exactamente la clase de fallo del 23 de
agosto, cuando una instalación no podía transcribir y ninguna prueba lo veía: algo que funciona en la
máquina de desarrollo y muere en la del cliente. La prueba `tests/shots-e2e.test.ts` corre contra el
sidecar de distribución precisamente para que volver a `-f null` se ponga rojo.

### El avance no lo puede dar FFmpeg

`-progress pipe:2` se midió y **no sirve con esta receta**: todo lo que FFmpeg publica ahí se deriva de
la salida, y `select=0` la deja vacía. Llega un solo bloque al final con `frame=0` y `out_time=N/A`.

El avance se deriva del propio texto de los cortes, y es grueso: FFmpeg vacía su salida a bloques de
32 KiB, o sea un aviso cada varios cientos de cortes. Por eso el panel lleva además un pulso que dice
que se está trabajando; una barra quieta en cero parece un programa colgado.

### Dónde vive la caché, y el detalle que la subcarpeta rompía

Un análisis de noventa minutos decodifica el video entero, así que el resultado se guarda. Va en
`studio-cache`, la categoría que Disco ya sabe medir, caducar y limpiar, con la huella derivada de
ruta, tamaño, fecha de modificación y umbral.

**Los archivos van sueltos, con prefijo `shots-`, no en una subcarpeta `shots/`.** La primera versión
usaba subcarpeta y la auditoría lo cazó midiendo: `scanCleanableCategory` lista sólo el primer nivel
de la categoría y `measureEntry` le pone a una carpeta la fecha de su hijo **más nuevo**. Analizar algo
hoy habría mantenido vivas todas las cachés del año pasado, y el día que caducaran se habrían ido
todas juntas. Sueltas, cada una caduca sola, igual que las formas de onda de al lado.

### El imán no es código nuevo

`editStudioCueTiming` ya tenía imán y ya recibía una lista de candidatos: el borde del cue vecino. Los
cortes **se suman a esa lista**, y las cotas que ya existían —`studioCueStartFloor`,
`studioCueEndCeiling`— siguen mandando, así que la separación mínima entre cues se respeta sola sin
reimplementar nada.

Lo que sí es nuevo es que hay **dos tolerancias distintas**, y no se pueden medir con la misma vara: el
borde del vecino se imanta con la del arrastre —píxeles traducidos a milisegundos, o sea depende del
zoom— y el corte con la que eligió quien subtitula, **en fotogramas**. De ahí que los candidatos vayan
en grupos con su propia ventana.

La tolerancia se guarda en fotogramas y no en milisegundos porque quien subtitula piensa así: «pegar
al corte si está a menos de doce fotogramas» se lee igual sobre cualquier material, mientras que
480 ms son doce fotogramas a 25 fps y algo más de catorce a 30. De fábrica, doce.

**Criterio de aceptación con prueba propia:** con el imán apagado o sin cortes, el editor se comporta
**exactamente** como antes. Se comprobó con los catorce casos literales de la versión anterior del
módulo y con un barrido de 2.222.640 combinaciones: cero diferencias.

### La marca: ningún color solo servía

Medido en la aplicación viva, componiendo el alfa contra cada fondo: el azul claro de la marca da
**10,6:1 sobre el lienzo oscuro y 1,7:1 sobre la forma de onda** —invisible justo en la franja donde
más se mira—. Subir el alfa no arregla nada, porque ese fondo también es claro. Es el mismo callejón
que el texto del bloque activo en D-092, donde aclarar tampoco servía.

La salida es un **halo oscuro** alrededor de la línea clara: sobre fondo oscuro contrasta la línea,
sobre fondo claro contrasta el halo, y no hay fondo donde se pierdan los dos. Peor caso medido,
**3,15:1**, por encima del 3:1 que WCAG 1.4.11 pide a un elemento de interfaz.

### Lo que la auditoría corrigió, y que conviene no olvidar

Tres agentes auditaron con lentes distintas —honestidad, robustez y consistencia— y coincidieron en
lo que importaba. Lo que se arregló después:

1. **Cerrar el estudio no cancelaba el análisis.** El único botón de parar se iba con el componente y
   FFmpeg seguía decodificando la película entera, sin nada en pantalla que lo parase. La interfaz
   promete en los nueve idiomas que se puede cancelar cuando quieras; ahora es verdad.
2. **«Ya se están analizando» llegaba en español crudo**, envuelto en `Error invoking remote method`.
   D-091 deja sin código lo que sólo sale con un defecto, y esto no lo era: reconformar durante un
   análisis remonta el estudio con el botón otra vez habilitado, y eso son dos clics normales. Lleva
   código. De paso, los siete `catch` del estudio pasaron a usar `localizedErrorMessage`, que existía
   para esto y era el único archivo de la interfaz que no lo usaba.
3. **«Cada corte cuesta unos 152 caracteres» no estaba medido.** Son **101**, medidos sobre 902 cortes,
   y hasta 125 al final de una película larga. Las dos cifras que se derivaban de ahí estaban mal por
   el mismo factor. Queda escrito porque el número redondo que suena razonable es justo el que nadie
   vuelve a comprobar.
4. **El desbordamiento aconsejaba reintentar**, y reintentar es determinista: el mismo archivo con el
   mismo umbral vuelve a desbordar siempre. Tiene código propio, `shots_too_many`.
5. **Los dos techos de la caché se comprobaban después de cargar el archivo entero**, que es justo lo
   que decían evitar. Ahora se pregunta el tamaño con `stat` antes de leer.
6. **El temporal de una escritura interrumpida no lo barría nadie.** El `catch` cubre el error, no el
   corte de luz. Se barre al arrancar, sin esperar y sin poder impedir que la aplicación abra.
7. **`stderr` no tenía tope mientras `stdout` sí**, y es la tubería que FFmpeg llena con un archivo
   dañado: unos 2,2 KB por segundo de video medidos, que en noventa minutos son once megas.

Y una corrección de capa que hice mal yo primero: escribí la etiqueta `[sincro:…]` a mano dentro de
`media-core` para que el desbordamiento viajara con código. Eso mete el protocolo de errores de la
aplicación dentro de un paquete que no la conoce, y la comprobación que enumera los códigos lo cazó
—«`shots_too_many` no lo lanza nadie»—. El paquete lanza ahora un tipo propio, `ShotOverflowError`, y
es la aplicación la que decide cómo se llama eso de cara al usuario.

### Lo que queda abierto

- **`-map 0:v:0` toma la primera pista de video.** Con un contenedor de dos pistas donde la imagen está
  en la segunda, el análisis devuelve cero cortes y la interfaz dice «no se encontró ninguno», que es
  una afirmación falsa en vez de un error. Baja gravedad porque el reproductor del estudio también
  toca la pista 0, así que lo que se ve y lo que se marca siguen siendo coherentes.
- **Un MP3 con carátula** trae `videoCodecs: ["png"]`, pasa la guarda de «esto no tiene video» y termina
  en «no hay cortes» en vez de en «esto es sólo audio».
- **Sin material real largo.** Lo medido llega a treinta minutos sintéticos. Con el umbral de fábrica,
  el ruido y el grano dan **cero** cortes y un estroboscopio da unos 2.970 en noventa minutos, así que
  el caso patológico que el código teme no aparece; pero una película de verdad sigue sin medirse.

## D-092 — Accesibilidad: lo que midió el navegador, y las tres veces que el medidor era yo

**Fecha:** 26 de agosto de 2026. **Estado:** contraste, foco y movimiento cerrados con siete pruebas; el primer uso sigue abierto y es decisión de producto.

### Medir antes de tocar, y desconfiar de la medida

La primera pasada del auditor dio **ocho fallos de contraste** en la pantalla de inicio. Seis eran míos: el medidor se quedaba en el primer `backgroundColor` que encontraba subiendo por el árbol, sin componer el alfa y sin ver que el carril lleva un degradado. Estaba comparando texto claro contra un fondo claro que no estaba debajo. Si llego a «arreglarlo», habría oscurecido cinco colores que cumplían.

Ocurrió **tres veces** en esta tanda, y las tres se cazaron comprobando en vez de creyendo:

1. **El fondo sin componer.** Corregido componiendo las capas translúcidas hacia arriba y evaluando los degradados contra todos sus extremos, con el peor caso como veredicto.
2. **«Privado por diseño» a 1,19:1.** Texto claro sobre el carril oscuro, que en realidad ronda 11:1. Salía de componer las capas sobre blanco *antes* de saber qué había debajo.
3. **Nueve botones «sin nombre» en el estudio.** Los nueve tenían `title`. La cadena `?? el.textContent?.trim() ?? el.getAttribute("title")` no llegaba nunca al `title`, porque `textContent` devuelve cadena vacía y `??` sólo salta con nulo.

La lección que queda escrita: **un medidor de accesibilidad es código, y el código tiene defectos**. Cada cifra de las de abajo se comprobó con dos implementaciones distintas —una en el navegador y otra aritmética— antes de cambiar un color.

### Contraste: veinte colores, todos al mínimo que cumple

Se corrigieron sólo los que fallaban de verdad, moviéndolos **en luminosidad y no en tono**: estos grises tienen una desviación verde deliberada, y volverlos gris puro sería arreglar una cosa rompiendo otra.

| dónde | antes | después |
| --- | --- | --- |
| `.step-number`, `.rail-step small` | 3,53 · 3,58 | 4,56 · 4,50 |
| `.source-tabs button`, `.drop-card small` | 3,62 · 2,96 | 4,50 · 4,56 |
| notas de Configuración (13 reglas) | 3,32–4,29 | ≥ 4,50 |
| pestañas y notas en **tema oscuro** | 3,64 · 4,47 | 4,54 · 4,70 |
| `IN`/`OUT` y códigos de tiempo del estudio | 3,35 · 2,67 | 4,61 |
| «Revisar» en la cabecera del estudio | 2,50 | 4,62 |

**Y un caso donde aclarar no servía.** El texto del bloque activo de la línea de tiempo está sobre verde claro: 2,11:1, y el blanco puro sólo llega a 2,6. La única salida era oscurecerlo, y da 6,4:1. Se hace **sólo en ese estado**; los otros dos bloques tienen fondo oscuro y su texto claro ya cumplía.

### El foco: nueve reglas lo apagaban

`outline: 0` aparecía nueve veces y `:focus-visible` sólo ocho, todas dentro del estudio. Fuera de él, **quien navega con el teclado no veía dónde estaba**.

Esas líneas se escribieron para que un clic con el ratón no dejara el anillo puesto, y eso ya lo resuelve `:focus-visible`, que significa «llegué aquí con el teclado». Se cambian por `outline-color: transparent` —mantiene el ancho reservado, así que el elemento no salta al recibir el foco— y se añade un anillo propio para toda la aplicación, con su variante clara para los fondos oscuros.

### Los diálogos: `aria-modal` no es un cerrojo

Los ocho diálogos ya declaraban `role="dialog"`, `aria-modal="true"` y su etiqueta. Medido en la aplicación viva, al abrir Configuración: **el foco se quedaba en el botón de detrás**, cinco controles del fondo seguían alcanzables tabulando y **Escape no cerraba**. `aria-modal` le dice al lector de pantalla que lo de detrás no cuenta; no impide que el teclado se vaya allí.

`useModalFocus` hace las tres cosas: entrar, quedarse y salir devolviendo el foco al botón que abrió. Dos detalles que costaron:

- **La lista de enfocables se recalcula en cada Tab.** Estos diálogos cambian de contenido mientras están abiertos —pestañas, campos que aparecen al marcar una casilla— y una lista congelada atraparía el foco en controles que ya no existen.
- **`document.body` cuenta como «sigue siendo nuestro».** Al desmontarse el diálogo el foco cae en `body`, y sin ese caso la devolución no ocurría **nunca**. Lo encontró la comprobación en vivo, no el razonamiento.

La prueba que lo protege encontró **dos diálogos más** que se me habían pasado: el de reconformado y el del reporte de QC. A esos no se les pasa `onClose`: el estudio ya maneja Escape para todas sus ventanas y atenderlo dos veces cerraría también lo de debajo.

### Movimiento reducido: cubría un elemento de trece

El bloque `prefers-reduced-motion` existía y afectaba a **una** animación, de trece animaciones y transiciones. Ahora es universal, y no apaga con `animation: none` —que dejaría a medias una animación que lleva significado— sino que la deja correr en un tiempo en el que no hay movimiento pero sí estado final.

**No pude activarlo desde aquí.** Se comprueba leyendo el CSS servido y con una prueba; encender la preferencia del sistema y mirar la aplicación queda pendiente de hacerse a mano.

### Tamaño de objetivo

Un solo control por debajo de los 24×24 de WCAG 2.5.8: la casilla de la precisión, que medía 19×19. Se agranda el cuadro en vez de envolverlo en un área invisible: agrandar lo que se ve es más honesto que hacer que responda un espacio vacío.

Las casillas dibujadas miden 20 y **se quedan así a propósito**, porque el objetivo real es la etiqueta entera que las envuelve. Esa decisión está escrita junto a la regla para que la próxima medición no la vuelva a levantar.

### Lo que queda, y por qué no lo hice

**El primer uso.** Es lo único de P1-07 que no es una corrección sino una función nueva, y las preguntas que abre son de producto, no de código: si aparece siempre o sólo sin motor instalado, si se puede saltar, cuántos pasos, qué promete. Inventar ese recorrido y dejarlo escrito sería decidir por el usuario en el único punto donde su criterio manda de verdad.

## D-091 — El error viaja con un código dentro del mensaje, porque es lo único que sobrevive al puente

**Fecha:** 26 de agosto de 2026. **Estado:** 22 códigos, 198 textos, diez pruebas y comprobado en vivo.

### Por qué la etiqueta va dentro del texto

El proceso principal y los workers escriben en español. Sus mensajes van al registro del trabajo y al informe de diagnóstico —donde un idioma fijo es una ventaja para quien da soporte— pero también acaban en la pantalla de una persona que eligió japonés.

Lo evidente sería poner un `code` en el error. **No llega:** un error lanzado dentro de `ipcMain.handle` cruza el puente serializado, el renderer recibe `Error invoking remote method 'x': Error: …` y ninguna propiedad propia sobrevive. La prueba de que es así llevaba tiempo en el repositorio: `friendlyErrorMessage` existe justamente para quitar ese envoltorio.

La alternativa limpia —devolver un sobre `{ ok, error }` en cada canal— obligaba a tocar los sesenta manejadores, el preload entero y cada llamada del renderer para arreglar un texto. Así que el código viaja **dentro del mensaje**, en una etiqueta al principio: `[sincro:engine_missing] No se encontró el motor local…`. El proceso principal sigue lanzando `Error` corriente, el texto español se conserva entero detrás de la etiqueta, y el renderer separa las dos cosas.

**La etiqueta se quita siempre**, tenga traducción o no. Un código de otra versión sólo puede venir de un ejecutable distinto, y ahí lo correcto es enseñar el texto —que sigue siendo cierto— y no un corchete con una palabra en inglés dentro.

### Qué se traduce, y qué no, con el número delante

**Se traducen los errores que una persona encuentra usando el programa**: 22 códigos. No hay motor, la GPU se quedó sin memoria —transcribiendo, alineando o traduciendo, que son tres consejos distintos—, el enlace no es descargable, Azure sin configurar, ya hay un trabajo en curso, formatos profesionales sin SRT.

**Los 227 mensajes que quedan no llevan código.** «El identificador de la cola no es válido» sólo puede salir si el renderer manda algo imposible, o sea si hay un defecto. Traducirlos a nueve idiomas son más de dos mil textos para pantallas que nadie debería ver nunca, y cuando se vean lo que hace falta es el registro, no el idioma. Se quedan en español y el usuario los ve tal cual, que es lo que pasaba antes con **todos**.

Ésa es también la garantía que sostiene el cambio: **el peor caso es lo que había antes**. Un error sin código se enseña con su propio texto; nunca una pantalla en blanco ni una etiqueta técnica.

### Los códigos del worker ya existían

`gpu_memory_exhausted`, `alignment_memory_exhausted`, `host_memory_exhausted`, `translation_oom` y `quantization_unavailable` los nombraron los workers hace tiempo para decidir la política de reintento por memoria (D-027). Se reutilizan tal cual en vez de inventar otros: dos vocabularios para la misma cosa terminan divergiendo, y el del worker es el que ya está escrito en los checkpoints y en el registro.

La etiqueta se pone **al salir del bloque**, en `local-job.ts` y `translation-job.ts`, y no dentro del proveedor: el proveedor no sabe nada del puente de Electron, que es la única razón por la que la etiqueta existe.

### Un detalle del renderer que no era cosmético

`errorMessage` vivía **fuera** del componente, porque cuando todos los errores salían en español no necesitaba nada de dentro. Ahora necesita el idioma, que es estado, así que se movió adentro. Los dos casos de QC que están en un `useCallback` con dependencias vacías reciben el idioma explícito y lo declaran: sin eso, el aviso saldría en el idioma que hubiera al montar la ventana, y nadie lo notaría hasta que alguien cambiara de idioma con la aplicación abierta.

### Otra prueba que me corrigió

Escribí que cada texto tuviera más de diez caracteres, para cazar traducciones vacías. Falló señalando el chino: «没有可搬移的字幕。» son diez. **Un mínimo de caracteres mide el alfabeto, no el contenido**, y un umbral pensado en latín obliga a inflar el texto para pasar en verde. Se cambió por «que no esté vacío». Es la segunda vez en esta tanda que una prueba mía imponía una regla del español a los nueve idiomas; la primera fue exigir que singular y plural fueran distintos (D-089).

### Lo que sí protegen las pruebas

- El código sobrevive al envoltorio exacto de Electron, con el texto de `ipcMain.handle` reproducido.
- Un código desconocido no llega a pantalla como etiqueta.
- Los 22 están traducidos en los nueve idiomas, y **ninguno repite el texto inglés**, que es como se cuela un código nuevo sin traducir.
- **Todo código declarado se lanza desde algún sitio**, leyendo las fuentes: un código que nadie lanza es una traducción que nadie va a leer.

### Comprobado en vivo

Con el envoltorio del puente puesto: «Auf diesem Computer ist keine lokale Engine installiert», «Le lien pointe vers une adresse d'un réseau privé», «量子化された翻訳モデルには NVIDIA の GPU が必要です». Un error sin código sale en español tal cual, y la etiqueta no aparece en ninguno.

## D-090 — La mitad del estudio se veía en inglés, y nada lo decía

**Fecha:** 26 de agosto de 2026. **Estado:** 348 textos escritos, cuatro pruebas nuevas y un informe repetible.

### El silencio era la función

Los archivos de textos declaran el inglés entero y los demás idiomas con `...en` más lo que sí se tradujo. Eso hace que **añadir una clave no rompa nunca nada** —y que tampoco avise—: la clave se queda en inglés y no hay una sola señal. Medido el 26 de agosto:

| archivo | claves sin traducir | idiomas |
| --- | --- | --- |
| `studio-i18n.ts` | 37 de 73 | de · fr · it · pt · ja · ko · zh |
| `job-log-i18n.ts` | 13 de 15 | los mismos siete |
| `diagnostics-i18n.ts` | 4 de 7 | los mismos siete |

Más de la mitad de la pantalla de revisión —guardar, reconformar, la ayuda del editor, los motivos por los que un subtítulo se quedó huérfano— se veía en inglés para un usuario alemán, francés, italiano, portugués, japonés, coreano o chino. **La interfaz se anuncia en nueve idiomas.**

### Se traduce desde el español, no desde el inglés

Estas pantallas se escribieron en español y el inglés ya era una traducción. Traducir desde el inglés habría sido copiar la copia: se usa el español como fuente, y el tuteo se mantiene donde el idioma lo tiene —`du`, `tu`, `tu`, `tu`— porque así está el resto de la interfaz.

Los objetos anidados —`conformStages`, `conformOrphanReasons`, `outcome`— se traducen enteros. Sus **claves** siguen en español (`material-eliminado`, `cue-partido-por-un-corte`) porque son identificadores del contrato, no texto.

### Dos textos contados más, que el barrido anterior no vio

`conformMoved` y `conformRegions` decían «1 subtítulos trasladados» y «1 regiones conservadas». No los cazó D-089 porque el número entra por `{count}` y no pegado al sustantivo: el barrido buscaba adyacencia. Ahora son `CountedText` como los demás.

### Un informe que da cero, y una prueba que lo mantiene

`pnpm i18n:gaps` compara cada idioma con el inglés **por identidad de valor** y sale con código 1 si queda algo. No es un criterio perfecto —«Zoom» y «WebVTT» coinciden por derecho propio— así que hay una lista de excepciones y **cada una lleva su motivo escrito**, con dos pruebas que lo exigen: una comprueba que el motivo existe, y otra que **ninguna excepción sobra**. Una excepción que ya no hace falta deja de proteger y empieza a tapar: si mañana alguien rompe esa traducción, la lista diría que estaba previsto.

La lista vive en `apps/ui/src/i18n-accepted-identities.ts` y no en `scripts/`, porque la prueba tenía que poder leerla sin ejecutar el informe: importarlo la mataba con su propio `process.exit`.

Hay además una segunda prueba que mira lo que la identidad de valor no ve: **que ningún idioma se deje una clave sin declarar**. Ese caso no se ve como «texto en inglés» sino como un hueco en pantalla.

### Un error de React que no era un error

Durante la comprobación en vivo apareció «Objects are not valid as a React child» y parecía un `CountedText` pintado donde va texto. No lo era: **el servidor de desarrollo tenía los archivos de textos nuevos y el componente viejo**, porque forcé la recarga de unos y no del otro. Se descartó de dos maneras, no de una: enganchando `console.error` durante el recorrido completo —cero capturas— y recargando sin tocar nada, donde el mismo listado seguía apareciendo aunque la página ni siquiera tuviera puente para producirlo. El visor de consola acumula entre recargas.

### Comprobado en vivo

Los siete idiomas dicen lo suyo, anidados incluidos: «An einen neuen Schnitt anpassen», «Recherche de ce qui a survécu», «il materiale non è più nel montaggio», «A localizar o que sobreviveu», «残っている部分を探しています», «남아 있는 부분을 찾는 중», «正在寻找保留下来的部分».

## D-089 — «1 subtítulos»: la concordancia deja de depender de que alguien se acuerde

**Fecha:** 26 de agosto de 2026. **Estado:** implementado, seis pruebas nuevas y comprobado en vivo en cinco idiomas.

**Tres veces el mismo defecto en tres sitios distintos** —el glosario, la ficha de versión, la tarjeta de salud— quiere decir que el problema no era el descuido. Era que pegar un número a un sustantivo en plural **compilaba**. Un texto contado deja de ser una cadena: `CountedText` tiene `one` y `other`, y ponerlo directamente en el JSX es un error de tipos. La forma correcta ya no depende de la memoria de nadie.

### `n === 1` es falso en dos de los nueve idiomas

La solución evidente —un ternario— es incorrecta. Medido con `Intl.PluralRules`:

| idioma | 0 | 1 | 2 |
| --- | --- | --- | --- |
| en · es · de · it | plural | singular | plural |
| **fr · pt** | **singular** | singular | plural |
| ja · ko · zh | una sola forma | | |

En francés se escribe «0 sous-titre» y en portugués «0 arquivo». **La cabecera de la cola ya tenía ese ternario** (`queue.length === 1 ? file : files`) y se equivocaba justo ahí; no se veía porque la tarjeta no aparece con la cola vacía. Preguntarle a `Intl` cuesta lo mismo y no se equivoca.

Sólo se distinguen `one` y `other` porque son las únicas categorías que usan estos nueve idiomas. Si algún día entra ruso, polaco o árabe, el sitio donde crecer es `plural.ts` y no cada pantalla.

### Diez textos, y dos que además estaban sin traducir

Convertidos: `cues`, `issues`, `manualEdits`, `projectRestored` y `conformOrphansHeading` del estudio; `charactersInCue`, `reviewPoints` y `channels` de la interfaz principal; `entries` del registro; y `file`/`files` de la cola, que se funden en uno.

`conformOrphansHeading` no es un sustantivo sino **una frase entera que concuerda**: «1 subtítulo necesita tu criterio. No se colocó…» frente a «necesitan… No se colocaron…». Con `CountedText` eso sale gratis, porque las dos formas son textos completos y no una raíz con terminación.

**Y por el camino se destapó otra cosa:** `manualEdits` y `conformOrphansHeading` **no estaban traducidos** en alemán, francés, italiano, portugués, japonés, coreano ni chino. Esos bloques hacen `...en` y sólo redefinen parte de las claves, así que se veían en inglés. Se traducen aquí porque ya se estaban tocando.

### El hueco que el compilador no cierra

El tipo cierra el JSX, pero **no las plantillas**: `${copy.issues}` compila y escribe «[object Object]» en pantalla. Ese es el único agujero, y lo tapa una prueba que recorre las fuentes de la interfaz buscando exactamente ese patrón.

### Una prueba que escribí y retiré

Escribí una que exigía que las dos formas fueran distintas en los idiomas con plural, para cazar el copiar y pegar. **Falló, y tenía razón ella:** en alemán *Zeichen* se escribe igual en singular y en plural, y en italiano *file* también. Repetir la forma no es sinónimo de descuido; muchas veces es la traducción correcta, y una prueba que lo prohíba obliga a escribir mal para pasar en verde. Distinguir «invariable» de «descuido» necesita un diccionario, no una aserción. Se retiró con el motivo escrito al lado, que es más útil que la prueba.

### Comprobado en vivo

```text
es   1 subtítulo · 4 subtítulos · 0 archivos
fr   1 sous-titre · 4 sous-titres · 0 fichier
pt   1 legenda · 4 legendas · 0 arquivo
de   1 Untertitel · 4 Untertitel · 0 Dateien
ja   1 字幕 · 4 字幕 · 0 ファイル
```

Y en la aplicación: la tarjeta de salud dice «1 subtítulo · 0 puntos para revisar · 1 edición manual», la vista de fin «1 punto para revisar» y la barra del estudio «1 edición manual recuperada del proyecto».

### Lo que queda pendiente, con su tamaño

**Treinta y nueve de las setenta y tres claves del estudio, y once de las quince del registro de trabajo, no están traducidas en siete idiomas** y caen al inglés por el `...en`. No es este cambio ni se puede colar en él: son unas trescientas cincuenta cadenas. Queda medido y anotado.

## D-088 — Recomponer alrededor del trabajo manual, y guardarlo donde el usuario guarda su trabajo

**Fecha:** 26 de agosto de 2026. **Estado:** implementado con treinta pruebas nuevas. Cierra P1-04.

### Una pregunta no era una solución

El estudio recomponía desde las palabras temporizadas, así que cambiar caracteres por línea a mitad de una revisión se llevaba por delante cada texto reescrito a mano. Eso se avisaba con un diálogo —«recomponer reemplazará las ediciones manuales, ¿continuar?»— que en realidad no ofrecía nada: quien quiere cambiar el ancho de línea **y** conservar sus arreglos no tiene ninguna respuesta buena que dar.

**La regla nueva se dice en una frase: lo que editaste a mano se queda; lo que no, se recompone.** Un cue editado es un tramo de tiempo congelado, y el resto del material se vuelve a componer con la configuración nueva. El diálogo desapareció, y su texto también en los nueve idiomas: una advertencia que promete una pérdida que ya no ocurre es peor que no tener ninguna.

Tres detalles que hacen que eso funcione de verdad:

- **Cada tramo libre se compone por separado.** Componer todas las palabras sobrantes de una vez dejaría al compositor juntar en un mismo cue una palabra de antes de un tramo congelado con otra de después, y ese cue cruzaría por encima del texto editado.
- **A cada tramo se le pasa su propio final como duración del medio.** El compositor estira el último cue hasta la duración legible mínima; sin ese techo lo estiraría hasta el final del vídeo e invadiría el cue congelado siguiente.
- **Una palabra a caballo del borde va a un solo lado**, decidido por su punto medio. Con cualquier criterio de solape se contaría dos veces y saldría repetida en pantalla.

**Y lo que NO se hace: mover un cue congelado para abrir la separación.** D-029 abre el hueco recortando el final del cue anterior; cuando ese anterior es trabajo manual, recortarlo sería justamente lo que esta función existe para evitar. Se deja el hueco corto y `validateCues` emite `short_gap`, que es lo mismo que ya hacía el compositor cuando no puede abrir el hueco sin romper la duración legible. La incidencia queda a la vista y la decide el usuario.

**Un cue sin palabras detrás es uno que escribió una persona.** No es una convención cómoda: el compositor no puede producir un cue vacío de palabras —construye cada uno a partir de un grupo—, así que la marca de «editado a mano» no hay que arrastrarla por separado y no puede desincronizarse de la realidad.

### El proyecto vive junto a los subtítulos, no en `%APPDATA%`

La sesión de revisión vivía en un `Map` en memoria, con tope de veinte y sin nada en disco: cerrar la aplicación costaba la revisión entera. Ahora hay un archivo `<medio>.sincro-proyecto.json` **en la carpeta de salida del trabajo**.

Esa carpeta es la unidad que la gente mueve, respalda, comparte y le manda a un cliente. Un proyecto guardado en los datos de la aplicación desaparecería en cuanto alguien copiara su trabajo a otro disco, y el usuario no tendría ni forma de saber que existía. Además `retention.json` puede caducar cachés y artefactos: la carpeta de entrega no la toca, y **el trabajo manual de una persona no puede depender de una política de limpieza**.

**Se guardan las decisiones, no el resultado.** No la lista de cues, sino qué cues fijó el usuario a mano. Esa diferencia es lo que permite las dos cosas a la vez: con la lista completa habría que elegir entre respetar los parámetros nuevos o respetar las ediciones.

**Se guarda solo, dos segundos después de la última edición.** Exportar es una decisión del usuario; no perder lo hecho al cerrar no debería serlo. La guarda de «hay algo que guardar» es la identidad del array de cues y no el contador de revisiones, que sólo sube al recomponer: **escribir el texto de un cue —el caso que más importa— no lo tocaba**, y con esa guarda el autoguardado no se habría disparado nunca en la sesión típica. Se detectó leyendo el código, no la prueba.

**Si no se puede escribir, se dice.** El guardado del proyecto no interrumpe la exportación —el SRT que el usuario pidió ya está en su carpeta— pero devuelve `null` y la interfaz lo enseña en cacao. Una persistencia que falla en silencio es peor que no tenerla: el usuario cierra tranquilo creyendo que está a salvo.

**Un archivo roto no impide trabajar.** Se lee como ausencia y se sigue desde la transcripción. Cambiar una pérdida pequeña —las ediciones de la última sesión— por una grande —no poder abrir la revisión— sería el peor intercambio posible en una herramienta de trabajo. Un esquema del futuro sí se rechaza entero: leerlo a medias produciría un proyecto que parece completo, y al guardar se llevaría por delante lo que no supimos leer.

### Versiones, cada una con su propia configuración

Cada guardado deja una versión con su fecha, sus ediciones y **el ancho de línea, las líneas y la separación que tenía entonces**. Volver a una versión de hace dos semanas y aplicarle los parámetros de hoy daría un resultado que nunca existió. Se conservan las últimas veinte; un historial sin tope crece con cada pulsación de guardar sobre un archivo que nadie va a poder leer entero.

La fecha se guarda en ISO 8601 y la formatea la interfaz, que es la que sabe en qué idioma habla el usuario: el archivo tiene que poder leerse igual dentro de un año con el programa en otro idioma.

### Nada se aplica a ciegas

El proyecto anota la huella de la transcripción —texto y tiempos, no confianzas ni metadatos del motor—. Si el material se vuelve a transcribir, las ediciones **siguen valiendo**, porque están ancladas a tiempos y no a números de cue, pero el estudio lo dice al abrir en vez de aplicarlas en silencio sobre un texto que ya no es el que el usuario tenía delante.

### Verificado en la aplicación viva, y lo que eso encontró

El estudio necesita una sesión de Electron con un trabajo hecho, así que se revisó como la pausa de D-085: **puente falso sobre la interfaz de verdad**, entrando por el recorrido normal —elegir archivo, crear subtítulos, revisar—. Lo que se comprueba así es el renderer, que es justamente la capa que ninguna prueba mira; congelar tramos y escribir el archivo ya están cubiertos por `tests/`.

Lo medido:

- **Al abrir:** «2 ediciones manuales recuperadas del proyecto» en la barra, y el bloque con «Versiones: 2».
- **El autoguardado:** cero llamadas a los 1,2 s y una a los 3 s, con las tres ediciones dentro —incluida la recién tecleada—, y la etiqueta pasando a «Proyecto guardado».
- **Recomponer:** ningún diálogo, la petición llevó los cuatro cues, y después los tres textos a mano seguían ahí; sólo cambió el que nadie había tocado.
- **Volver a una versión:** salió su `savedAt`, los cues se sustituyeron y **el ancho volvió a 30**, que era el de esa versión y no el de la sesión.
- **El guardado fallido:** con `projectPath` a `null`, «No se pudo guardar el proyecto» en cacao, 8,07:1.

**Y apareció un defecto que sólo se ve mirando: «1 ediciones manuales».** Es exactamente el mismo fallo de concordancia que se cerró en el glosario dos tandas atrás, reescrito por mí en la fila de la versión. Se arregla igual —nombre, dos puntos, número— porque no obliga a dos formas por idioma y funciona en los tres que no tienen plural. Que reaparezca dos veces seguidas dice que la regla debería estar escrita donde se escriben textos, no sólo en el registro.

**Queda pendiente el mismo problema en el resumen de salud del estudio** —«1 subtítulos», «1 puntos para revisar»—, que es anterior a este cambio. No se toca aquí porque `copy.cues`, `copy.issues` y `copy.manualEdits` se usan en varios sitios y reformularlos es una tanda de textos, no un arreglo de paso.

### Lo que queda fuera, a propósito

- **El reconformado sigue como estaba.** Traslada los cues a un corte nuevo con su propia lógica y ya conservaba las ediciones; recomponer allí sirve sólo para contar avisos. Tocarlo de paso habría mezclado dos cambios en uno.
- **Marcar un cue como «revisado»** es de P1-03, no de aquí. El proyecto no lleva un campo para eso: escribir un hueco en el formato para una función que no existe es el patrón que este repositorio ya ha pagado tres veces (D-076, D-081, D-083).

## D-087 — Al traductor no se le pide que respete un término: se le esconde

**Fecha:** 26 de agosto de 2026. **Estado:** implementado, con dieciocho pruebas nuevas y verificado con los modelos de verdad en la GPU (`pnpm verify:glossary`).

**El glosario significa otra cosa al traducir.** En la transcripción un término es un reemplazo, y ya está hecho antes de llegar aquí. En la traducción lo que se quiere de él es que **no se traduzca**: «Sincro Studio» no es «Estudio Sincronizado». Por eso viaja el lado derecho de cada entrada y no el izquierdo: el izquierdo es lo que el motor oyó mal y ya no está en el texto.

**Primero se midió si hacía falta.** Un porcentaje de supervivencia sin línea base no dice nada. Con nombres extranjeros —«Cohere», «DaVinci Resolve»— M2M100 ya los deja en paz el 93 % de las veces, y proteger habría sido una función que no arregla nada. Pero ése es el caso fácil. El caso real es el nombre propio que **parece una palabra común**, y ahí, sin proteger:

| motor | es→en | es→fr | es→ja |
| --- | --- | --- | --- |
| M2M100 418M | 7 % | 0 % | 0 % |
| Hy-MT2 1.8B | 93 % | 93 % | **0 %** |

«Casa Grande» sale como *Maison Grande* y como 大家. Y la fila de Hy-MT2 enseña lo que no se habría adivinado: el motor LLM respeta bastante bien los nombres **mientras no cambie el sistema de escritura**, y al pasar a japonés pierde todos igual que el otro.

**Se esconde el término, no se pide que lo respete.** La vía evidente sería decírselo en el prompt, y sólo valdría para el LLM: M2M100 no lee instrucciones. Y con el LLM sería una petición, no una garantía. Marcar funciona igual en los dos: el término se sustituye por una marca antes de traducir y vuelve a su sitio después. El modelo no puede traducir lo que no ve.

**Cuál es la marca también se midió, y ninguna intuición acertaba.** Ocho formas contra M2M100, español a inglés, francés y japonés:

| marca | es→en | es→fr | es→ja |
| --- | --- | --- | --- |
| `Z0Z` | **100 %** | **100 %** | **100 %** |
| `<x0>` | 86 % | 86 % | 57 % |
| `__0__` | 57 % | 71 % | 0 % |
| `#0#` | 43 % | 57 % | 43 % |
| `[[0]]` | — | 21 % | — |
| `⟦0⟧` | — | 0 % | — |

`[[0]]` era mi elección por defecto antes de medir, y el modelo se come un corchete de cada lado. El unicode `⟦0⟧` desaparece entero: el tokenizador no tiene esos caracteres. **Gana la marca que no se parece a la puntuación de ningún idioma**, porque la puntuación es justamente lo que un traductor reescribe al cambiar de sistema de escritura. Sobre Hy-MT2, `Z0Z` también da 100 % en los tres.

**La regla que hace segura la función: una marca visible en un subtítulo es peor que un término sin proteger.** Así que la restauración se comprueba, y si alguna marca no volvió, ese cue se traduce otra vez **sin marcas**. El peor caso de esta función es el resultado que habría salido sin ella, nunca un `Z0Z` en pantalla.

**El reintento vive en el worker de Python, y ésa fue la decisión de arquitectura.** Marcar y restaurar son texto puro y habrían quedado mejor en TypeScript, donde se prueban sin GPU. Pero el reintento necesita el modelo cargado: hacerlo desde fuera significaría un segundo proceso y una segunda carga —decenas de segundos— para rehacer un puñado de cues. Lo que sí se queda en TypeScript es **qué** se protege (`glossaryTranslationTerms`), que es la decisión de producto; el worker sólo sabe de marcas.

Dos consecuencias de esa decisión que había que atender:

- **El checkpoint tiene que conocer los términos.** Su identidad se calcula sobre los textos sin marcar, así que sin añadirlos, cambiar el glosario y relanzar recuperaría una traducción hecha sin proteger nada y el usuario vería que su cambio no hizo efecto. Se suman a la identidad **sólo cuando existen**, para que los checkpoints anteriores a esta función sigan valiendo.
- **El reintento va dentro del lote, no al final.** Lo que se escribe en el checkpoint tiene que ser ya definitivo: si los reintentos quedaran pendientes para el final, reanudar en medio devolvería la traducción incompleta como buena.

**Un término se protege escribiéndolo a los dos lados**: «Sincro Studio → Sincro Studio» no cambia la transcripción y sí protege la traducción. No se añadió sintaxis nueva para eso —una línea sin separador seguiría queriendo decir «no te entendí»— y la ayuda de la interfaz lo explica en los nueve idiomas.

### Y por el camino apareció un fallo que llevaba tiempo ahí

**El perfil de compatibilidad no podía funcionar.** En `worker.py`, `backend` era el motor de traducción (`m2m100` / `hy-mt2`) y tres líneas después `backend = select_backend(...)` lo pisaba con el acelerador (`cuda` / `cpu`). La comparación que elige el cargador, `if backend == "m2m100"`, miraba «cuda» y **nunca era cierta**: M2M100 se cargaba con el cargador del LLM y moría con un error de configuración de `transformers` que no menciona nada de esto. Afecta al perfil de compatibilidad y a cualquier par de idiomas que Hy-MT2 no admita, que es justo cuando el selector recurre a M2M100.

Ninguna prueba lo veía porque toda la suite usa un worker falso, y el fallo sólo existe cuando el modelo se carga de verdad. Lo encontró la primera ejecución de `pnpm verify:glossary`, que es exactamente para lo que se escribió esa comprobación. Arreglado separando los nombres: el acelerador pasa a llamarse `compute_backend`, como en la petición.

### Lo verificado, y con qué

`pnpm verify:glossary` traduce las mismas frases dos veces, con y sin glosario, y enseña las dos. Con M2M100 y los modelos reales:

```text
es→en  sin glosario   14 %  ·  con glosario  100 %
es→fr  sin glosario    0 %  ·  con glosario  100 %
```

Cero reintentos y ninguna marca en el resultado. Vive fuera de la suite, junto a `verify:engine` y `verify:installed`, por lo de siempre: tarda y necesita GPU.

**Y se cerró de paso una inconsistencia del glosario:** Azure recibe la misma petición que el motor local, glosario incluido, y no lo aplicaba. El mismo material daba términos distintos según qué motor se hubiera elegido. Ahora aplica y registra igual. **Sin ejecutar contra Azure de verdad**, que cuesta dinero y necesita permiso.

## D-086 — El glosario sustituye palabras, no reescribe frases: por qué eso no rompe el invariante 6

**Fecha:** 26 de agosto de 2026. **Estado:** implementado, probado con once pruebas y verificado en la aplicación viva. Cubre la mitad de glosario de P1-04; la persistencia de proyecto y la recomposición no destructiva siguen pendientes.

**El invariante 6 prohíbe que un LLM reescriba la transcripción por su cuenta, y esto no es eso.** La distinción no es de tamaño sino de naturaleza, y merece quedar escrita porque la próxima persona que lea «se cambia el texto transcrito» va a mirar el invariante con razón. Un glosario cumple las cuatro condiciones que lo separan:

- **Es determinista.** La misma entrada da la misma salida siempre. No hay modelo, ni temperatura, ni nada que decida.
- **Lo escribe el usuario.** Las reglas no se infieren de nada: se teclean una por línea.
- **No hay nada implícito.** Sólo se cambia lo que está escrito en el glosario, tal cual, y nada más.
- **No es silencioso.** Cada sustitución deja su línea en el registro del trabajo con el término, el reemplazo y cuántas veces se aplicó.

Quítale cualquiera de las cuatro y sí sería una reescritura automática. Ese es el listón para lo que venga después.

**Se aplica sobre las palabras con sus tiempos, antes de componer**, no sobre el SRT ya escrito. Es lo que hace que el cambio no descuadre nada: un término de varias palabras se funde en una sola que abarca desde el comienzo de la primera hasta el final de la última, y el resto de la línea conserva sus tiempos intactos. Hacerlo después, con una búsqueda y reemplazo sobre el archivo, habría dejado los tiempos hablando de un texto que ya no está.

**El signo igual no es un separador.** Se aceptan `→`, `->` y `=>`, y `=` se dejó fuera a propósito: aparece dentro de fórmulas, de nombres de archivo y de código, y un glosario que parta `x=y` por la mitad convierte una línea legítima en una regla que nadie escribió. Lo que no se entiende no se descarta callando: el número de línea sale en pantalla.

**Gana el término más largo.** Con `estudio → Estudio` y `sincro studio → Sincro Studio` presentes a la vez, la frase completa se lleva la coincidencia. Es la única resolución que no obliga al usuario a ordenar sus propias reglas.

**Un reemplazo vacío borra.** `eh → ` es la forma corta de quitar muletillas, y salió gratis de tratar el destino vacío como válido mientras el origen no lo sea.

**Y dos defectos que sólo se ven mirando la aplicación encendida**, los dos de la misma familia que ya cazó la revisión de las casillas de exportación:

- **«1 líneas ilegibles».** El número y el nombre concordaban mal en cuanto había uno solo. Se resuelve como ya lo hace la cabecera de la cola —nombre, dos puntos, número— y así no hay concordancia que fallar en ninguno de los nueve idiomas, incluidos los tres que no tienen plural. La alternativa, dos formas por idioma, eran dieciocho textos más para lo mismo.
- **La caja del glosario salía blanca en el tema oscuro.** La regla que da color a los campos de Configuración nombra `input` y `select`, y un `textarea` no es ninguno de los dos: se quedaba con el blanco de fábrica del navegador dentro de un panel oscuro. Medido: texto negro sobre blanco donde todo lo demás era claro sobre `#1b201c`. Ahora comparte los colores de los demás campos en los dos temas, 14,95:1 en claro y 14,59:1 en oscuro.

**Lo que todavía NO hace:** el glosario no viaja al traductor. Si se traduce, los términos vuelven a salir como el traductor quiera. Queda anotado aquí para que no se dé por hecho al leer que «hay glosario».

## D-085 — La pausa real es un estado, no un botón: P1-01

**Fecha:** 26 de agosto de 2026. **Estado:** implementado, probado y verificado en la aplicación viva.

**El mecanismo ya estaba; lo que faltaba era el estado.** Detener la cola ya abortaba de forma cooperativa y los checkpoints ya sobrevivían (invariante 10), pero el elemento volvía a `pending`, indistinguible de uno que nunca se había tocado. Al abrir la aplicación al día siguiente, nada decía cuál llevaba media hora de transcripción hecha.

Así que la pausa se implementa como **un estado nuevo, `paused`**, y no como una acción más:

- **Los dos se pueden ejecutar**, `pending` y `paused`. La cola corre ambos, así que reanudar es volver a darle a empezar y los checkpoints hacen que siga donde se quedó. Un botón «Reanudar» aparte sería un clic más para lo mismo.
- **Lo que cambia es lo que dice**: `paused` significa «tiene trabajo hecho detrás». Va en cacao y no en el gris de pendiente, y lleva su explicación en el `title`, porque «En pausa» a secas no responde la pregunta que se hace el usuario: ¿hay que volver a empezar?
- **Y sobrevive al reinicio.** `loadQueue` devuelve `running` a `pending` —un trabajo que corría cuando el proceso murió no está corriendo ahora— pero deja `paused` como está, porque lo pidió el usuario.

**El botón «Detener cola» pasa a llamarse «Pausar»** en los nueve idiomas. No es cosmética: ahora conserva estado, y seguir llamándolo «detener» describiría peor lo que hace.

**Y una migración de esquema de verdad, que es donde estaba el trabajo.** La tabla `queue_items` declara los estados en un `CHECK`, y SQLite no sabe alterar una restricción: la migración 2 **reconstruye la tabla** —crear, copiar columna a columna, borrar, renombrar— que es el procedimiento que documenta el propio SQLite. El índice se recrea al final, porque `DROP TABLE` se lleva por delante los suyos. La copia es explícita y no `SELECT *`: con `*`, una columna añadida más adelante se copiaría en un orden que la tabla nueva no declara y SQLite lo aceptaría en silencio.

**Lo caro no fue la migración sino lo que destapó.** Las pruebas de mecánica de migraciones construían sus registros sintéticos **encima del real** con la versión escrita a mano (`[...JOB_STORE_MIGRATIONS, { version: 2, … }]`). En cuanto el registro real llegó a 2, la sintética pasó a ser un duplicado y **catorce pruebas se cayeron a la vez** por algo que no tenía nada que ver con ellas. Se despegaron de los números: las sintéticas se calculan como `JOB_STORE_SCHEMA_VERSION + 1`, y las aserciones hablan del esquema en vez de literales. Lo que esas pruebas miden es el mecanismo —copia previa, orden, bloqueo, idempotencia—, no un número.

**Dos cosas que el arreglo enseñó por el camino:**

- **El `EBUSY` tapaba los errores de verdad.** Si una aserción reventaba antes de cerrar el almacén, el borrado del temporal fallaba en Windows y ese error sustituía al que había que leer. Media hora persiguiendo bloqueos de archivo que no existían. Ahora el borrado se perdona en las catorce limpiezas.
- **Me pasé al sustituir.** El reemplazo masivo de `fromVersion: 1` tocó también los casos de **adopción de una base sin versionar**, donde `fromVersion` sí es 1 porque es lo que la base era. Lo cazaron las propias pruebas al volver a correrlas.

**Verificado en la aplicación viva**, con un puente falso que deja abortar el trabajo: `Procesando 0%` → «Pausar» → `En pausa`, la cabecera contando `En pausa: 1`, la insignia con su clase, su color y su explicación.

## D-084 — Cerrar lo que quedaba vivo de la auditoría, y una decisión vieja que cayó de paso

**Fecha:** 25 de agosto de 2026. **Estado:** los cinco hallazgos comprobados uno a uno antes de tocar nada, arreglados y con prueba.

**Se verificaron ejecutando, no leyendo**, porque un hallazgo de un agente es una afirmación:

```text
joinTokens(["こんにちは","。","元気"])  →  "こんにちは 。 元気"
TTML con U+FFFE y U+FFFF             →  salen crudos
STL con una fila de 105 caracteres   →  «El campo MNC del GSI son 2 dígitos…»
encodeIso6937("—Hola")               →  no falla; primer byte 0xD0
```

**1. La puntuación del este de Asia reintroducía los espacios que P1-20 quitó.** `。`, `，` y `「` son `Script=Common` —no pertenecen a ninguna escritura, igual que la coma latina—, así que en cuanto el alineador los devuelve como token **suelto**, la regla no encontraba escritura a ninguno de sus dos lados y caía al espacio. La prueba de P1-20 cubría el punto **pegado** al token, y por eso la suite no lo veía.

Se arregla haciendo que un token sin escritura propia **herede la del contexto**, en vez de listar la puntuación signo a signo —una lista así se queda corta el día que aparezca un signo nuevo—. Y se mira también hacia adelante, porque en japonés un diálogo empieza por `「` y sin eso el cue salía con un espacio detrás de la comilla.

**Y esto tumbó una limitación declarada, sin buscarlo.** El compositor escribía «東京 2026 年» porque una cifra tampoco declara escritura; el comentario de la prueba lo llamaba «el lado conservador» y admitía que la forma correcta es «東京2026年». Con la herencia, las cifras entran por la misma regla y salen pegadas. **Se acepta a propósito** en vez de añadir una excepción para los dígitos: el propio comentario que se sustituye ya decía cuál era la forma buena. La frontera que sí conserva el espacio sigue siendo la de dos escrituras que existen y se escriben distinto —«世界otra» no es una palabra en ninguna de las dos—.

**2. Los no-caracteres de XML se escapaban del filtro.** `U+FFFE`, `U+FFFF` y el bloque `FDD0–FDEF` no son caracteres XML válidos y un parser estricto **aborta el documento entero**: no se pierde ese cue, se pierde la entrega. El módulo ya neutralizaba controles y sustitutos sueltos —y su propio comentario describía exactamente este modo de fallo— pero le faltaba la tercera clase.

**3. Una fila demasiado larga nombraba un campo de cabecera.** El MNC del GSI son dos dígitos, así que una fila de más de 99 caracteres no se puede declarar y el archivo no se puede escribir; **fallar es correcto**. Lo que no lo era es el mensaje: hablaba de «el campo MNC del GSI», que no le dice nada a quien tiene que arreglarlo y ni siquiera decía **qué** subtítulo mirar. Ahora nombra el cue, su longitud y qué hacer. El caso llega solo: P1-14 existe para abrir la entrega de otra casa y medirla.

**4. Un subtítulo podía caer antes del inicio del programa.** El TCP del GSI y los códigos de tiempo de cada TTI viven en la **misma** línea, así que declarar un arranque a las 10 h con el primer cue en 00:00:01:00 describe un archivo imposible. Nadie lo comprobaba: el archivo salía y la incoherencia la descubría la emisora. Ahora se rechaza, y la opción **dice** que los tiempos son absolutos sobre esa línea. No se corrige desplazando porque el módulo no puede distinguir unos cues relativos al medio de unos ya absolutos, y desplazar los segundos rompería una entrega correcta.

**5. Dos comentarios que mentían.** `encodeIso6937` se documentaba como «estricto: falla ante lo que no está en la tabla» y en realidad aplica los equivalentes declarados —la raya de diálogo sale como la barra horizontal 0xD0, que es lo correcto y lo que hace el formato utilizable en español—. Y el DSC se llamaba «indefinido», cuando `"0"` es **subtitulado abierto** en EBU Tech 3264 y el indefinido es el campo en blanco. **El byte era correcto en los dos casos; la etiqueta no.** Un comentario que describe mal lo que hace el código es una trampa para el siguiente que lo lea.

## D-083 — La pista de audio original ya se puede pedir, y dice cuándo NO es la original

**Fecha:** 24 de agosto de 2026. **Estado:** cableado y probado; casilla verificada en la aplicación viva.

P1-06 llevaba desde el 23 de agosto escrito, probado **y sin llamantes**: `exportAudioTrack`, `buildAudioExportPlan` y `audioExportExtension` no aparecían en ningún sitio fuera de su propio módulo. Es el patrón que este proyecto ya pagó dos veces —D-076 con el instalador del motor, D-081 con los tres serializadores— y se cerró antes de que se hiciera costumbre.

**Lo que decide el diseño es que hay dos operaciones distintas bajo un mismo botón:**

- **Copiar la pista entera** conserva el códec original intacto. Es lo que promete la casilla.
- **Extraer un canal suelto** es imposible copiando: obliga a decodificar y volver a escribir, así que sale un archivo nuevo en PCM y **el códec original no sobrevive**.

Por eso el aviso de la casilla **cambia** según haya un canal elegido. Decir «se copia sin recodificar» cuando el usuario pidió el canal derecho sería mentir sobre lo que va a recibir, y es una mentira que no se nota abriendo el archivo —suena igual— sino meses después, cuando alguien pregunte por el máster.

**La extensión sale de la exportación, no del códec de origen.** El cableado natural es `containerExtensionForAudioCodec(pista.codec)`, y es correcto al copiar y falso al extraer un canal: con un origen AAC daba `.m4a` para un contenido PCM y FFmpeg moría con «Could not find tag for codec pcm_s16le». `audioExportExtension(codec, channelIndex)` hace que la pregunta correcta sea la fácil de hacer. Lo había señalado la lente de robustez el 23 de agosto, antes de que existiera ningún llamante.

**Probado con material multicanal de verdad, y el primer intento falló por culpa de la prueba.** Se fabrica un AAC de seis canales con un tono distinto en cada uno y se extraen los seis, midiendo la frecuencia que sale por cruces por cero: así el archivo dice por sí mismo de qué canal salió. La prueba que ya había sólo comprobaba **cuántos** canales salían y con qué códec, no **cuál** — con `pan=mono|c0=c1` mal escrito habría pasado igual.

El canal 3 salió a 29 Hz de ruido. No era la extracción: seis canales en FFmpeg son la disposición **5.1**, su cuarto canal es el **LFE**, y AAC lo codifica filtrado a graves, así que el tono de 1.100 Hz que le había puesto no podía sobrevivir al codificador. Se le da 60 Hz, que es lo que un LFE lleva de verdad, y la prueba fija además la disposición para que se entere si FFmpeg cambia el reparto por defecto.

**Y verificado en la aplicación viva** con el medio de muestra —estéreo a 23,976 fps— cargado: al elegir el canal derecho el aviso cambia al de «archivo nuevo en PCM» y al volver a la mezcla vuelve al de «se conserva intacto». En la misma pantalla se ve la otra mitad funcionando: a 23,976 el **iTT queda habilitado** y el **EBU-STL apagado** con su motivo, que es exactamente lo que la cadencia manda.

**Con un 5.1 de verdad dentro de la aplicación**, el 25 de agosto de 2026. Se fabricó un MP4 con seis canales a 25 fps y se inspeccionó **con `inspectMedia` del propio producto**, de modo que la interfaz recibió el dato exacto que le daría el puente; lo único simulado fue el transporte. El selector nombra los seis desde la disposición —`FL`, `FR`, `FC`, `LFE`, `BL`, `BR`—, elegir el cuarto cambia el aviso, y a 25 fps **los cuatro formatos profesionales quedan habilitados**, incluido el EBU-STL, que hasta entonces sólo se había visto apagado.

Y el recorrido entero, exportando de verdad ese canal:

```text
archivos entregados: programa 5.1 - audio.wav · programa 5.1.srt · programa 5.1.stl
audioReencoded: true
audio: pcm_s16le · 1 canal · 48000 Hz     ← el muestreo original se conserva
frecuencia medida: 61 Hz                  ← el LFE lleva 60: salió el canal pedido
stl: 1152 bytes                           ← 1024 de GSI + 128 de un TTI
```

**Dos detalles pequeños con consecuencias:**

- El archivo lleva el sufijo ` - audio`. Sin él, exportar el audio de un `.m4a` **junto al medio original** produciría el nombre del propio medio, y la exportación se negaría a pisarlo (invariante 7) abortando la entrega entera.
- La pista de audio **cuenta como entregable por sí sola**: no sale de la transcripción sino del medio, así que pedir sólo el audio es una petición legítima y la validación ya no exige nada más.

## D-082 — Los formatos de entrega se escriben del SRT, y una entrega imposible no deja restos

**Fecha:** 24 de agosto de 2026. **Estado:** cableado de punta a punta y probado, incluido el recorrido completo de exportación.

Los tres serializadores de D-081 existían y no los llamaba nadie. Esto los conecta, y las tres decisiones del cableado son más interesantes que el cableado:

**1. Se escriben a partir del SRT ya entregado, no de los cues en memoria.** `finalizeDesktopExport` copia el `.srt`, lo vuelve a leer con `parseSrt` y de ahí salen el TTML, el iTT, el EBU-STL y el ASS. Suena a rodeo y es lo contrario: convierte al SRT en la **única fuente de verdad**, así que abrir el `.srt` y el `.ttml` del mismo trabajo garantiza los mismos cues con los mismos cortes de línea, porque uno se hizo del otro. Con dos caminos distintos hacia los mismos datos, la divergencia es cuestión de tiempo — y ya se vio en D-081 cómo aparece.

Su consecuencia: **un formato profesional sin SRT no se puede servir**, y eso se dice al validar la petición, antes de transcribir, no al final.

**2. La cadencia se decide antes de empezar, y la pregunta vive en el núcleo.** EBU Tech 3264 define exactamente dos formatos de disco —`STL25.01` y `STL30.01`—, así que a 24 fps el EBU-STL no existe. Enterarse después de una hora de transcripción sería la peor forma de saberlo, así que `deliveryFormatsForFrameRate` responde qué admite cada cadencia y **la interfaz apaga las casillas imposibles con el motivo escrito**.

Vive en `packages/subtitle-core/src/delivery-formats.ts` y no en el proceso principal por una razón concreta: si viviera en `export-job.ts`, el renderer no podría importarla y acabaría con su propia copia de las reglas. Dos listas de reglas para la misma pregunta divergen, y entonces la interfaz ofrece una casilla que la exportación rechaza. La exportación **vuelve a preguntarlo** de todos modos: una casilla apagada no es una garantía cuando la petición cruza un puente.

La cadencia que viaja es `MinGapResolution.frameRate`, la misma que resolvió la separación entre cues. Una sola cadencia por trabajo, y viaja con la petición por el mismo motivo que la precisión: un trabajo se reanuda con la que se encoló, no con la que el usuario tenga puesta hoy.

**3. O sale la entrega entera o no sale ninguna.** Los formatos se escriben dentro del mismo `try` que las copias, así que un iTT imposible borra también el `.srt` que ya se había copiado. **Un juego incompleto de entregables es peor que ninguno, porque parece completo**: el usuario ve el `.srt` y el `.ttml` en su carpeta y da por hecho que el `.itt` que pidió está ahí. Hay una prueba que exige que la carpeta quede literalmente vacía tras un fallo.

Y se escribe con `wx`, la misma exclusividad que `COPYFILE_EXCL` da a las copias: el plan ya eligió un nombre libre, pero entre elegirlo y escribirlo cabe otra exportación, y pisar una entrega ajena es lo único que esta ruta no puede permitirse (invariante 7). Los cuatro nombres entran además en la búsqueda de nombre libre, así que un `.ttml` de ayer desplaza el juego entero a «(2)» en vez de que se sobrescriba.

**Abrir la aplicación y mirarlo encontró dos cosas que ninguna prueba veía**, el 24 de agosto de 2026, con el servidor de desarrollo en marcha:

1. **El aviso del bloque se quedaba gris en el tema oscuro.** Es un `<p>`, y la regla que aclara los textos secundarios en oscuro sólo alcanza a los `small` de las etiquetas. Medido en la aplicación: 4,4:1 contra el panel, por debajo de AA a 8 px, mientras todo su alrededor iba a 6,1:1.
2. **Se podía dejar un formato profesional marcado sin SRT.** La guarda que impide quedarse sin entregables sólo cuenta SRT, TXT y video, así que con TXT marcado se podía quitar el SRT y dejar el TTML encendido. La validación lo rechazaba **al pulsar iniciar**, que es enterarse en el peor momento. Ahora las cuatro casillas se apagan sin SRT y el aviso del bloque se resalta, porque en gris se lee como una nota de fondo y nadie relaciona una cosa con la otra.

Las dos son de las que sólo aparecen ejecutando. En este entorno el panel del navegador no compone frames —no hay capturas— así que se verificaron leyendo el DOM y los estilos computados de la aplicación viva, que para esto dice más que una imagen: da el color exacto, la geometría de la rejilla y el estado de cada casilla.

**Lo que sigue sin hacerse:** ninguno de los tres formatos se ha abierto todavía en una herramienta profesional de verdad, que es lo que pide la aceptación de P1-16. Lo que hay son las pruebas de este repositorio.

## D-081 — Seis piezas en paralelo, y lo que costó juntarlas

**Fecha:** 23 de agosto de 2026. **Estado:** los módulos existen y están probados; **ninguno de los tres formatos nuevos está cableado a la exportación todavía**, y eso es deuda declarada, no un olvido.

**Lo construido**, un agente por archivo, con auditoría posterior de cuatro lentes distintas:

- **P1-20, el compositor deja de separar el CJK con espacios.** `wrapWords` unía los tokens con `join(" ")` sin mirar la escritura, así que un cue chino o japonés salía `字 字 字 字`. Además de tipografía incorrecta, inflaba el recuento de caracteres por línea de la propia salida: 21 tokens de dos caracteres medían 62 en vez de 42, y el compositor partía en dos un cue que cabía en una.
- **P1-16, tres formatos de entrega**: TTML 1.0 e iTT, EBU-STL (binario, con tabla ISO 6937 de verdad) y ASS/SSA sin estilos avanzados. Los tres declaran en su cabecera qué subconjunto cubren y qué dejan fuera.
- **P1-06, exportar la pista de audio original** sin recodificar, con la diferencia entre copiar y extraer un canal **visible en el tipo**: extraer un canal obliga a rehacer el audio y la función lo dice en vez de dejar creer que se conservó el original.

**El coreano casi se rompe, y es el mejor argumento de la tanda.** El camino obvio era reutilizar la lista de escrituras que ya existía para el control de calidad —Han, Hiragana, Katakana, **Hangul**, Thai…— y unir sin espacio todo lo que estuviera en ella. El hangul está ahí porque el coreano parte líneas entre sílabas, pero el coreano **sí** separa palabras con espacio (띄어쓰기). Pegarlo habría roto uno de los tres idiomas que este trabajo salvaba, con la suite en verde.

**Lo que cazó la auditoría, y que ninguna suite veía:**

1. **`pnpm test` no ejecutaba ni una de las 63 pruebas nuevas.** El guion enumera archivos a mano y a los agentes se les prohibió tocar la configuración. Cuatro auditores independientes lo encontraron. Es el mismo defecto que D-076: código escrito, probado, y que nadie llama.
2. **El cambio del CJK rompía la validación del estudio.** `validateQcCues` comparaba `qcCollapsedText(lines.join(" "))` con el texto del cue, y desde P1-20 el texto ya no lleva esos espacios: un cue chino o japonés de dos líneas lanzaba «Las líneas del subtítulo 1 no coinciden con su texto» **a todo usuario de esos idiomas**. El agente del compositor no podía ver ese archivo. Es exactamente el fallo que el paralelismo introduce.
3. **TTML truncaba los códigos de tiempo y EBU-STL los redondeaba.** El mismo trabajo exportado a los dos formatos colocaba el mismo cue en fotogramas distintos. Ahora comparten `deliveryFramesFromMs`.
4. **STL era el único que no partía los saltos de línea internos de una línea**, que llegan de una edición a mano o de un SRT ajeno: TTML los pintaba en dos filas, ASS también, y STL las fundía con un `?` en medio.

**Y dos correcciones al integrador, que valen más que los arreglos:**

- Iba a cambiar `minGapForFrameRate` porque a 24 fps entrega 83 ms y dos fotogramas son 83,33. **Su comentario dice que redondear al alza se consideró y se descartó**, para no comer duración de cue. Era una decisión tomada. No se tocó: la prueba de consistencia **congela la limitación con su motivo** en vez de esconderla o cambiarla por cuenta propia.
- Se escribió una prueba afirmando que redondear conserva la separación mejor que truncar. **Falló.** A 24 fps con 21 ms de desplazamiento, truncar deja dos fotogramas y redondear deja uno; con otro par ocurre al revés. Ninguna de las dos formas domina. La razón real para redondear es otra —acota el error de cada tiempo a medio fotograma en vez de a uno entero— y es lo que la prueba comprueba ahora. Escribir la prueba para que pasara habría dejado una creencia falsa documentada como verdad.

**`tests/delivery-consistency.test.ts` es la pieza que sólo puede escribir quien integra.** Compara los cuatro formatos entre sí, que es lo que ningún agente podía hacer desde dentro de su archivo. Ahí vive también una diferencia deliberada que se decidió **no** uniformar: un cue de duración cero lo escriben SRT, TTML y ASS, y EBU-STL **aborta la entrega nombrando el cue**. Abortar es lo correcto en un formato de emisión, y obligar a los cuatro a coincidir habría significado volver permisivo al más estricto.

**Lo que queda vivo de la auditoría:** 12 hallazgos medios y 10 bajos sin tocar, ninguno bloqueante — el desplazamiento TCP/TCF del STL, el campo MNC de dos dígitos que aborta ante una línea de más de 99 caracteres, U+FFFE en TTML, y la puntuación CJK cuando llega como token suelto.

## D-080 — El modelo de transcripción es restringido, y hay un campo para el token donde tiene que estar

**Fecha:** 23 de agosto de 2026. **Estado:** implementado y probado, incluida la mitad que de verdad importa.

**El bloqueo:** `CohereLabs/cohere-transcribe-03-2026` es un repositorio `gated` de Hugging Face, y `models:download` llamaba a `fetchModel` **sin `source`** —siempre anónimo— sin ningún sitio en la aplicación donde poner una credencial. Cualquiera que instalara Sincro Studio se quedaba sin poder transcribir, porque `assertLocalEngineReady` exige ese modelo presente. Sólo era invisible aquí porque el equipo de desarrollo tiene los pesos en su caché desde hace meses.

**Medido contra Hugging Face, no supuesto**, y esto cambió el arreglo:

```text
/api/models/<repo>              → 200   gated: "auto"
/api/models/<repo>/revision/main→ 200   (sin credencial)
/api/models/<repo>/tree/<sha>   → 200   (sin credencial)
/<repo>/resolve/main/config.json→ 401   ← la puerta está aquí
```

Es decir: la descarga **arranca, anuncia el tamaño y falla al primer peso**. Lo que se veía era `HTTP 401 al descargar model.safetensors`, que cualquiera lee como un fallo de red y reintenta para siempre.

**El arreglo barato que NO se hizo, y por qué.** Dos agentes propusieron cambiar el catálogo al espejo `OpenASR/cohere-transcribe-03-2026`, que efectivamente no está restringido. Comprobarlo costó una llamada: sus archivos son `.oasr` (`fp16`, `q4_k`, `q8_0`), **no `model.safetensors`**. Es otro formato para otro motor. Ese cambio de una línea habría dejado la descarga «funcionando» y el worker reventando después, que es peor que el bloqueo actual porque el fallo se aleja de su causa.

**Lo hecho:**

- **Un campo de token en Configuración › Modelos**, encima de la lista: sin token no se puede bajar el modelo obligatorio, así que la llave va antes que la puerta.
- **El token vive donde vive el de Azure**: Credential Manager en Windows. El mecanismo se separó de `AzureSettingsStore` a `SecretStore` para no copiar cuarenta líneas de interoperación con `advapi32`; Azure sigue con la suya, porque migrar una ruta de credenciales que funciona no se hace de paso mientras se arregla otra cosa.
- **El token no cruza el puente de vuelta.** La interfaz sólo recibe `{ present: boolean }`: para dibujar «Conectado» basta eso, y devolver el valor sería exponer una credencial al renderer a cambio de nada (invariante 8). Hay una prueba que lee el contrato y exige que ese tipo tenga **un solo campo booleano**.
- **Un `access_denied` con instrucciones** en vez de un `HTTP 401`: nombra el modelo, dice que hay que aceptar sus condiciones y dónde se pega lo que te den.
- **Y se valida al escribir**, porque un token pegado a medias produce **exactamente el mismo 401** que no tener ninguno, y con ese síntoma la persona busca el problema donde no está.

**La prueba que valía la pena:** un servidor HTTP que imita un repositorio `gated` *como se comporta de verdad* —revisión y listado abiertos, pesos cerrados— y dos casos: sin token, `access_denied` con las tres cosas que hacen falta para desatascarse; con token, el modelo se descarga entero. La segunda es la importante: sin ella, un campo de token podría guardarlo perfectamente y no usarlo nunca, que es justo el fallo que se estaba arreglando.

## D-079 — Instalada, Sincro Studio no podía transcribir: dos rutas resueltas contra el directorio de trabajo

**Fecha:** 23 de agosto de 2026. **Estado:** arreglado, con prueba, y **verificado ejecutando una transcripción de verdad en la disposición de una instalación**.

**Lo que estaba roto**, y llevaba roto desde siempre sin que ninguna prueba pudiera verlo:

```ts
// apps/desktop/src/local-job.ts
const repoRoot = repositoryRoot();               // = process.cwd()
const pythonPath = resolvePythonExecutable(repoRoot);   // <cwd>\.venv\Scripts\python.exe

// packages/providers/src/local.ts
const workerPath = resolve(this.#options.workerPath ?? "workers/local-asr/worker.py");
```

En desarrollo el directorio de trabajo **es** el repositorio, así que las dos rutas cuadran por casualidad y todo funciona. Instalada, la aplicación arranca desde donde la lance el acceso directo: ahí no hay ningún `.venv` —la comprobación del paquete verifica precisamente que **no** viaje— ni ninguna carpeta `workers`. El motor local no podía ejecutarse en ninguna instalación real.

Y el aviso estaba escrito en el propio código, en el comentario de `repositoryRoot`: «`process.cwd()` depende de desde dónde se lanzó el ejecutable, así que no sirve para localizar nada».

**El arreglo:** el intérprete se **busca en el disco** con `findPythonExecutable()`, que mira los sitios donde puede estar de verdad y contesta `null` cuando no hay ninguno; y el script del worker sale de `workerScriptPath()`, que cuelga de los recursos del paquete. Lo mismo en la traducción y en `yt-dlp`, que tenían el mismo patrón.

**Por qué ninguna prueba lo veía, y qué se hizo al respecto.** El punto que falla sólo existe cuando `cwd` no es el repositorio, y toda la suite corre desde el repositorio. Se cierra por dos lados: una prueba de unidad sobre `workerScriptPath` con una disposición empaquetada, y una guarda que lee los tres archivos y falla si alguno vuelve a deducir el intérprete a partir del directorio de trabajo.

**Y una comprobación nueva, `pnpm verify:installed`,** porque lo anterior sigue sin responder la pregunta de verdad: *¿puede transcribir una instalación?* Arma la disposición empaquetada, usa el motor **descargado** (no el `.venv`), el `worker.py` **de dentro del paquete**, y ejecuta un trabajo completo. Primera ejecución, 23 de agosto de 2026:

```text
Intérprete: ...\sincro-instalada-nubPMj\python\python.exe
worker.py:  ...\dist-installer\win-unpacked\resources\workers\local-asr\worker.py
30 s de audio → 9 cues en 61 s
"En el Ecuador tenemos un serio problema."
```

Los pesos se toman prestados del equipo de desarrollo por `HF_HOME`, que es la vía que la propia aplicación respeta: descargarlos otra vez son 6 GB y no es lo que se prueba aquí.

**Dos cosas más que salieron del mismo tirón:**

- **`accelerate` faltaba en `REQUIRED_WORKER_MODULES`.** Los dos modelos se cargan con `device_map`, y transformers lo exige para eso. El motor se declaraba **listo** y reventaba al cargar el primer modelo, media hora más tarde.
- **Y «listo» no significaba nada.** El estado se calcula con `find_spec`, que localiza carpetas **sin cargar una sola DLL**. Ahora, al terminar de instalar, se importa PyTorch de verdad y se le pregunta por la tarjeta. Eso caza tres fallos que antes llegaban al usuario con la misma cara —un traceback al final del primer trabajo, con 10 GB y un par de horas invertidos—: pip a medias, la variante de CUDA que no habla con el controlador, y **el redistribuible de Visual C++ que falta**. Este último merece su párrafo: las DLL de PyTorch importan `MSVCP140.dll`, que no viene con Windows y que en un equipo de desarrollo lleva años puesta por cualquier otra herramienta. Es invisible para quien construye el programa y seguro para quien lo estrena, así que su mensaje dice qué instalar y de dónde.

## D-078 — La instalación real de 2,7 GB: sale verde, y por el camino cazó el fallo que ningún doble veía

**Fecha:** 21 de agosto de 2026. **Estado:** medido de punta a punta contra la red de verdad, con `pnpm verify:engine`.

**Lo medido, en un equipo con controlador 610.74 y fibra:**

```text
Controlador NVIDIA: 610.74
Variantes a probar: cu130 → cu128 → cu126 → cu118
Intérprete instalado en 3 s: incomplete 3.12.13     (46 MB, checksum del catálogo correcto)
Dependencias en 3 min 24 s.
Variante instalada: cu130                            (ninguna descartada)
Estado final: ready — El motor local está listo.
torch: 2.10.0+cu130 13.0 True
Total 3 min 33 s, 3.80 GB en disco.
```

El `True` del final es la única prueba que cuenta: la tarjeta se usa. Un motor local que instaló la variante de CPU sin decirlo tarda horas y **parece** que funciona, que es el fallo más caro de todos.

**El fallo que cazó, y que sólo se ve instalando:** el proceso principal pedía la ruta del intérprete con `resolvePythonExecutable(directorio)`, que devuelve `<directorio>\.venv\Scripts\python.exe` —la disposición de un **entorno virtual**—, mientras que la compilación autónoma que se descarga deja `python.exe` en la raíz.

```text
El intérprete está en:                ...\sincro-motor-comprobacion\python.exe
resolvePythonExecutable() apuntaba a: ...\sincro-motor-comprobacion\.venv\Scripts\python.exe (NO EXISTE)
```

Con esa ruta el botón habría descargado y extraído perfectamente para morir en la primera llamada a pip con un «No se pudo preparar pip» sin motivo visible: el fallo aparecía **a dos pasos de su causa**. Y hay un segundo filo, peor: esa función devuelve `SINCRO_PYTHON` antes que nada si está definida, así que en un equipo con esa variable puesta los 2,7 GB se habrían instalado dentro del intérprete de otro. **La ruta la dice ahora quien acaba de instalar** —`installPythonRuntime` ya busca en los dos sitios posibles y devuelve el que encontró—, y si no aparece ninguno se dice en vez de pasarle `null` a pip.

**Y un tramo mudo de dos minutos.** Entre `Installing collected packages:` y la línea siguiente pip **no imprime nada**: 2 min 6 s descomprimiendo PyTorch, y otros 29 s en la segunda pasada. No hay progreso que informar —pip no lo publica— así que se dice de antemano: «descomprimiendo, tarda varios minutos sin dar señales». Un texto quieto sin aviso es exactamente lo que este proyecto ya describió como «se congela ahí».

**Lo que se sabe y lo que no:** se sabe que la URL, el checksum fijado, el `tar` de Windows, el índice de PyTorch y la elección de variante funcionan hoy en este equipo. **No** se sabe cómo se comporta con una conexión lenta o que se corta a la mitad, ni en un equipo sin tarjeta NVIDIA —ahí la lista de variantes queda vacía y debe terminar en modo CPU diciéndolo—, ni con una versión de controlador vieja que obligue a bajar a `cu118`. Esas tres siguen abiertas.

**Pendiente decidido a propósito:** `requirements.txt` pide `torch`, así que la primera pasada baja el `torch` de PyPI y la segunda lo **reemplaza** por el de CUDA. Aquí costó unos 5 s; con una conexión de 10 Mbps son varios minutos tirados. Instalar primero el de CUDA y dejar que la resolución de requisitos lo dé por satisfecho lo evitaría, pero reordena una secuencia que acaba de verificarse entera y cambia dónde falla si ninguna variante entra. Se anota y se decide aparte, no de refilón.

## D-077 — Instalar el motor sólo puede reemplazar lo que instaló el motor

**Fecha:** 20 de agosto de 2026. **Estado:** implementado, probado y verificado con mutación.

**Casi pasa.** Al conectar el botón «Instalar el motor local» (D-076), el destino en desarrollo resultaba ser `pythonRuntimeCandidates().at(-1)` = **el `.venv` del repositorio**, y `installPythonRuntime` hace `rm(destino, { recursive: true, force: true })` antes de mover el entorno nuevo. Un clic habría borrado el entorno de trabajo del usuario, con su PyTorch y varios gigas dentro. No llegó a ocurrir porque se comprobó a dónde apuntaba el botón antes de pulsarlo; el peligro no existía el día anterior porque **nada llamaba a esa función**.

**La forma del arreglo importa más que el arreglo.** Podría haberse resuelto con un `if` para desarrollo, y habría sido un parche: el mismo borrado sigue esperando a cualquiera que apunte sin querer a una carpeta suya. Lo que se hizo es cambiar la regla:

- `installPythonRuntime` deja un `sincro-runtime.json` (`MARCA_DEL_ENTORNO`) al terminar.
- Y **se niega a borrar una carpeta que no la tenga**. «Borro lo que haya» pasa a ser «sólo reemplazo lo que yo puse».
- La comprobación va **antes de descargar nada**: si al final habría que borrar algo ajeno, da igual lo bien que fuera todo lo demás. Se para ahí y no después de cuarenta y seis megas.

**Y encima, en desarrollo no se instala.** La guarda anterior ya impide el desastre, pero su mensaje dice «bórralo tú si de verdad quieres reinstalar», y ése es un consejo pésimo apuntando al `.venv` de alguien. En el proceso principal se sabe cuál es el caso, así que se dice lo correcto: en desarrollo el entorno se prepara con `./scripts/setup-local-worker.ps1`.

**Verificado con mutación:** quitando la guarda, la prueba cae. Lo que comprueba no es que se lance un error, sino que **el archivo del usuario sigue estando ahí** después del intento.

**El mismo error, otra vez, en el arnés de verificación.** `engine-install-check.ts` se niega a instalar dentro del repositorio, y la primera versión de esa negativa usaba `relative(RAIZ, objetivo).startsWith("..")`. En Windows, `relative()` entre **unidades distintas** no puede expresar el camino con `..` y devuelve la ruta absoluta entera, así que `C:\…\Temp` parecía estar dentro de `G:\Claude\SincroStudio` y la comprobación se rechazaba a sí misma. Falló hacia el lado bueno —negarse—, que es como tiene que fallar una guarda que se equivoca.

## D-076 — El motor local no se podía instalar desde la aplicación, y nadie lo había notado

**Fecha:** 20 de agosto de 2026. **Estado:** implementado y probado automáticamente. **Falta la instalación real de 2,7 GB**, que es donde saldrán los fallos que ningún doble anticipa.

**El agujero, y llevaba abierto desde el 2 de agosto:** `installPythonRuntime` e `installWorkerDependencies` estaban escritas, probadas y verificadas contra la URL real… **y no las llamaba nadie**. El grep no miente: sus únicos llamantes vivían en `tests/`. Lo que se verificó aquel día fue la biblioteca, no el recorrido del usuario.

Con dos consecuencias que lo dejaban en evidencia y que nadie había mirado:

1. **El mensaje de error apuntaba a un sitio vacío.** Cuando falta el motor, la aplicación dice «Instálalo desde Configuración → Modelos», y en esa pestaña no había nada que lo instalara. Un callejón sin salida.
2. **El índice de PyTorch nunca se pasaba.** `torchIndexUrl` era opcional y nadie lo rellenaba, así que aunque hubiera estado conectado habría instalado la variante de **CPU**: un «motor local» que no toca la tarjeta, tarda horas y no dice por qué. El comentario del propio código advertía exactamente de eso.

**Lo hecho, en cuatro piezas:**

- **Progreso real.** Son unos 2,7 GB y entre diez y treinta minutos, y `runCommand` no devuelve nada hasta que el proceso termina: el usuario habría visto un texto inmóvil todo ese rato. Este proyecto ya sabe cómo acaba eso —lo describió como «se congela ahí»—. Ahora pip informa con `--progress-bar raw` y `runCommandStreaming` reparte por líneas, recomponiendo las que llegan partidas entre trozos de la tubería. Un total de cero se descarta: dividir entre cero pinta una barra llena mintiendo justo al principio.
- **La variante de CUDA se elige.** Se lee la versión del controlador con `nvidia-smi` y se filtran las variantes que admite, de más nueva a más vieja. En el equipo del usuario, leído por el propio instalador el 21 de agosto de 2026: controlador 610.74 → `cu130 → cu128 → cu126 → cu118`. (Esta línea decía `cu129 > cu126 > cu118`, la primera tabla, que era errónea: ver el comentario de `TORCH_CUDA_VARIANTS`.)
- **Y se devuelve la LISTA, no una sola.** Ésa es la red: los mínimos de controlador son conocimiento que envejece y el índice puede no publicar una variante para una versión concreta de `torch`. Si la primera falla se prueba la siguiente, así que un dato desfasado cuesta un intento y no la instalación.
- **Si fallan TODAS las de GPU, se falla.** No se deja pasar la de CPU en silencio: sería peor que no instalar nada, porque el usuario creería que ya está listo.

**Decisiones de interfaz que no son cosméticas:** se dice qué variante se usará **antes** de descargar —enterarse después de media hora y de una transcripción de horas es la peor forma—; se puede cancelar, porque un botón que no se para durante media hora no es un botón; cancelar **no se reporta como fallo** y lo descargado se conserva —pip y el descomprimido son idempotentes—; y el progreso se suscribe al montar y no al pulsar, para que irse a otra pestaña y volver no deje la barra clavada.

**El ejecutor de pip es inyectable**, y eso es lo que permite probar el reintento entre variantes **sin descargar 2,7 GB por la red**: justo la rama que no se puede verificar leyendo, y que sin prueba habría sido la única sin red para cuando algo va mal.

**Y una prueba floja que cazó una mutación:** la guarda que comprueba que el bloque está en la pestaña correcta pasaba igual con el bloque mudado a otra, porque se anclaba en una cadena que también aparece en la fila de botones. Un botón perfecto en la pestaña equivocada deja el callejón igual de cerrado para quien siga la instrucción.

## D-075 — El plugin de Resolve viaja en el instalador, y por el camino aparecieron dos fallos en las propias comprobaciones

**Fecha:** 20 de agosto de 2026. **Estado:** hecho y verificado sobre el paquete construido.

**El hueco:** ni los módulos del plugin ni su instalador viajaban en el paquete. Se vio mirando dentro de `win-unpacked`: `resources/` tenía `app.asar`, `scripts`, `sidecars` y `workers`, y ni rastro de `plugins`. Quien instalara Sincro Studio **no podía instalar el plugin de Resolve**: los archivos no estaban. Toda la integración —semanas de trabajo— era inalcanzable sin el repositorio.

**Lo hecho:** `plugins/resolve`, `plugins/shared/*.cjs` y `scripts/install-resolve-plugin.ps1` van en `extraResources`, fuera del asar porque PowerShell no lee de dentro. Y se instala **desde la aplicación** —Configuración › General—, no durante la instalación de Sincro Studio: el script exige el `WorkflowIntegration.node` del SDK de Resolve y reventaría en cualquier equipo sin Resolve. Un instalador que falla por algo que no le incumbe es un instalador roto. Premiere no viaja todavía porque no tiene instalador, y copiarlo sin forma de instalarlo sería engordar el paquete con algo inalcanzable.

**La trampa que sólo se ve instalado:** el script escribe un `engine.json` diciéndole al plugin dónde está Sincro Studio para poder arrancarlo solo, y daba por hecho que el ejecutable está junto a la raíz de los archivos. Cierto en el repositorio, **falso instalado**: los recursos van a `<instalación>\resources` y el ejecutable se queda un nivel más arriba. Sin corregirlo, una instalación real habría escrito un `engine.json` apuntando a un ejecutable inexistente y el plugin habría pedido abrir la aplicación a mano para siempre — fallo silencioso, del mismo tipo que el del BOM (D-052). Ahora el lanzador es un parámetro (`-Launcher`) y `resolvePluginInstallPlan` decide su valor: el ejecutable real instalado, `null` en desarrollo —donde `process.execPath` es el `electron.exe` de `node_modules`, que no sabe arrancar nada—.

**Y por el camino, dos fallos en las comprobaciones, que son peores que un fallo en el código porque falsean el veredicto:**

1. **`main.ts` pisaba `--user-data-dir`.** Fijaba la carpeta de datos incondicionalmente, así que `clean-machine-check` llevaba **desde el 2 de agosto** arrancando el paquete con una carpeta temporal creyendo que lo aislaba, y en realidad ejecutándolo **contra los datos reales del usuario**: su cola, sus ajustes, su caché. Una prueba de instalación limpia que escribe en la instalación de verdad no prueba lo que dice probar, y además puede estropear lo que mide. De paso, como el bloqueo de instancia única va por carpeta de datos, chocaba con la aplicación que el usuario tuviera abierta y se apuntaba como fallo del paquete.
2. **La comprobación no leía lo que la aplicación decía al morir.** Con `stdio: "ignore"` sólo veía que el proceso había salido, así que un `[instancia] Ya hay una Sincro Studio corriendo` —que es el comportamiento **correcto**— se informaba como «murió antes de 8 segundos». Ahora lo lee.

**Y al arreglar el segundo apareció el tercero, que es el más sutil:** al dejar de contarse como fallo pasó a contarse como **correcto**, y el informe decía 20/20 escondiendo que una de las veinte no se había hecho. Hay tres estados, no dos. Contar como correcta una comprobación que no se pudo ejecutar es mentir en el resumen; contarla como fallo entrena a ignorar el informe, que acaba siendo peor.

**Verificado:** el paquete reconstruido lleva los doce archivos del plugin, y `clean-machine-check` da **20/20 con la aplicación del repositorio abierta** —que es la prueba de que el aislamiento funciona de verdad, no de que no hubiera nada con lo que chocar—.

## D-074 — Modificar el proyecto en disco y recargarlo: analizado, NO se hace, y lo que se salva de la idea

**Fecha:** 20 de agosto de 2026. **Estado:** idea del usuario, analizada y **descartada como vía**. No implementada. Se registra para que nadie la vuelva a proponer sin conocer los motivos, y porque una parte sí sirve.

**La idea, con sus palabras:** *«modificar el proyecto para que importe subtítulos en pista nativa y tiempos sin crear nuevo timeline: pausar el autosave de davinci, modificar y recargar el proyecto y devolver el autosave»*.

Es una idea buena, y ataca el único punto que la vía de subtítulos no resuelve: que la timeline conserve su **identidad interna** en vez de ser un clon con el nombre intercambiado.

**Lo que SÍ funciona de la idea, comprobado en el README de la API instalada:**

- El ciclo de recarga existe y está soportado: `SaveProject()` → `CloseProject(project)` → `LoadProject(nombre)`. Con el proyecto cerrado, el archivo de disco pasa a ser la verdad y Resolve lo relee entero al abrirlo. **Es una palanca que este proyecto no ha usado nunca.**
- El autosave **no se puede pausar desde la API** —no aparece en el README; es una preferencia del usuario, no un ajuste del proyecto—. Pero resulta innecesario: con el proyecto cerrado no hay nada que autoguardar. El instinto del usuario de que había que neutralizarlo era correcto; la forma es cerrar, no pausar.
- `ExportProject`/`ImportProject` existen, pero `ImportProject` **crea** un proyecto en vez de modificar el que hay, así que como vía sería peor que la timeline nueva.

**Por qué NO se hace, en orden de gravedad:**

1. **El formato del proyecto es propietario y binario.** Ya nos topamos con él trabajando el DRT: los cues de subtítulo son `Sm2TiGenerator` con un `FieldsBlob` binario sin documentar. Escribir cues correctos en la base del proyecto es ingeniería inversa de un formato cerrado, y frágil en cada versión de Resolve.
2. **No hay red.** Todo lo demás que hace este plugin la tiene: si sale mal, se retira lo que se puso. Escribir en la base de datos del proyecto cambia el peor caso de «quedan unos cues sueltos» a «el proyecto del usuario está corrupto».
3. **Cerrar y reabrir se lleva el historial de deshacer** y el estado de la interfaz. La operación pasa a ser irreversible desde dentro de Resolve.
4. **Con una biblioteca de proyectos en red** (PostgreSQL) no hay archivo que editar, así que la vía no sería universal.

**El balance:** semanas de ingeniería inversa frágil, con el proyecto del usuario en juego, para ganar la identidad interna de la timeline sobre una solución —clon + intercambio de nombres, D-060— que ya está medida y funciona. No sale.

**Lo que queda anotado como aprovechable:** el ciclo `CloseProject`/`LoadProject` para forzar a Resolve a releer de disco. Si alguna vez aparece una vía **soportada** de escribir en el proyecto, ése es el paso que la completaría.

## D-073 — La colocación está medida y funciona; el texto sigue sin entrar por ninguna de las seis vías

**Fecha:** 20 de agosto de 2026. **Estado:** colocación **probada con material real**. Escritura del texto: **no funciona**, seis vías intentadas.

**Lo que quedó medido en la máquina del usuario, y es lo que cierra la pregunta de fondo:**

```text
SONDA · dónde cayó el primer rótulo · pedido: 7416 · cayoEn: 7416 · desvío: 0 · "en su sitio"
SONDA · ¿se movió el primero al llegar el segundo? · primeroSigueIgual: true
ROTULOS · todos colocados · {"colocados":57,"pedidos":57,"pista":4}
```

`recordFrame` **manda** desde el Workflow Integration, con desvío cero; no ripplea; ninguna otra pista se movió; y el `clipInfo` **con rango** no mató a Resolve, lo que confirma que la lápida de D-056 valía sólo para el clip de subtítulo.

**Lo que NO funciona, y hay que decirlo sin adornos:** `escritos: 0` en todas las pasadas. Seis vías intentadas por rótulo:

| vía | resultado medido |
| --- | --- |
| `herramienta.StyledText = texto` | la herramienta se encuentra (`FindTool("Text1")`), pero el valor no llega a Fusion |
| `herramienta.SetInput("StyledText", …)` | el método no existe sobre esa herramienta |
| `comp.Execute(guion)` | `Execute: Parse - Unknown object type detected for key:result (type:-1)` |
| `comp.RunScript(ruta)` | por probar |
| `comp.ExecuteFile(ruta)` | por probar |
| relectura por `SetData`/`GetData` | tampoco devuelve el texto, lo que apunta a que el guion **no llega a ejecutarse** |

**La corrección más incómoda del día:** el «SE PUEDE ESCRIBIR» de D-068 era un **falso positivo**. Se comprobaba releyendo **el mismo objeto** al que se acababa de escribir, y si el puente entrega un envoltorio de JavaScript eso coincide siempre, haya llegado a Fusion o no. Ahora se relee sobre una herramienta **pedida de nuevo** a la composición, y con esa comprobación la escritura da negativo. D-068 queda anulado en su conclusión; lo que sí conserva es el método: la entrada de Fusion es una propiedad y no una llamada.

**Y sobre `Execute`:** la palabra que importa del error es `result`. El fallo es al **traer de vuelta** lo que el guion devuelve, no necesariamente al ejecutarlo — el guion terminaba en `SetData(…)` y devolvía `nil`, que el puente no sabe empaquetar. Se le añadió `return 'escrito'`, y se abrieron las dos puertas que toman **ruta de archivo** en vez de cadena, `RunScript` y `ExecuteFile`, que no tienen ese problema en ninguno de los dos sentidos. Pero el hecho de que `GetData` tampoco devolviera nada apunta a que la llamada muere antes de ejecutar, y entonces ninguna de las tres serviría.

**Si las seis fallan, la vía que queda es la de AutoSubs:** empaquetar la plantilla como `.drb` con el texto ya resuelto por una macro, e importarla con `ImportFolderFromFile`. Ellos escriben con `SetInput` porque corren como script de Resolve, que es otro contexto; desde el Workflow Integration ese método no está.

**Dos correcciones de comportamiento del mismo día, las dos pedidas o provocadas por el uso real:**

- **No se devuelve al usuario a la página Deliver.** El render la abre para sacar el audio, así que cuando la colocación pregunta «¿dónde estabas?» la respuesta ya viene contaminada, y encima se realimenta: una pasada le deja en Deliver y la siguiente lo lee como suyo. Sus subtítulos acababan de aparecer en la timeline y la pantalla que veía era la de exportar. Deliver se trata como paso interno; cualquier otra página sí se restaura.
- **Se avisa cuando no hay marcas In/Out.** Una pasada suya salió sin marcas: el tramo empezó en el cabezal —fotograma 8174— y su material empieza en el 7416. Los rótulos cayeron exactos setecientos cincuenta fotogramas más tarde y el principio no se transcribió. Él lo describió como «aparece con un delay al inicio» y «partes del inicio no se generan», y perdió una pasada creyendo que fallaban los rótulos. El plugin no puede adivinar si eso es lo que quería; lo que sí puede es no callárselo.

## D-072 — Leer AutoSubs entero corrigió tres cosas mías, una de ellas una regla que yo mismo había escrito

**Fecha:** 20 de agosto de 2026. **Estado:** copiado de `AutoSubs-App/src-tauri/resources/modules/autosubs_core.lua` (2333 líneas, MIT), verificado línea por línea sobre una copia local.

El usuario lo pidió así: *«puedes revisar la app que te compartí autosubs que lo hace y te ahorras todos los mil intentos y robas la lógica que están usando ahí?»*. Tenía razón en el reproche: llevaba días midiendo a ciegas cosas que estaban escritas en un archivo que él mismo me había pasado. Lo que salió de leerlo:

**1. El `clipInfo` SÍ lleva rango, y mi regla era una extrapolación.** AutoSubs manda `{ mediaPoolItem, mediaType = 1, startFrame = 0, endFrame = duration, recordFrame, trackIndex }` (L1380-1387). D-056 midió el SIGABRT con un clipInfo de **subtítulo**; generalizarlo a todo clipInfo fue cosa mía, no de la medición. Y sin rango cada rótulo dura lo que dure la plantilla —cinco segundos— y se pisan unos a otros: el rango ES la duración del subtítulo. La lápida de D-056 se acota a lo que de verdad midió.

**2. `endFrame` va en fotogramas de la PLANTILLA, no de la timeline.** `duration = (clip_timeline_duration / frame_rate) * template_frame_rate` (L1370), con `template_frame_rate` sacado de `templateItem:GetClipProperty()["FPS"]`. Son coordenadas de la fuente. Una plantilla a 24 fps en una timeline a 23,976 habría ido descuadrándose rótulo a rótulo.

**3. Los huecos cortos se cierran.** `joinThreshold = frame_rate` —un segundo— y si al siguiente cue le falta menos que eso, el rótulo se estira: `clip_timeline_duration + frames_between + 1` (L1345, L1358-1367). Sin esto, entre cue y cue aparece un parpadeo de rótulo que entra y sale. Los huecos de más de un segundo se respetan, que es cuando el rótulo debe desaparecer de verdad.

**4. `AppendToTimeline` devuelve una tabla VACÍA, en silencio, si la pista está bloqueada.** Su comentario lo dice tal cual, en inglés: desbloquear temporalmente las pistas bloqueadas para que `AppendToTimeline` no devuelva una tabla vacía sin avisar (L1566-1587). Se desbloquea antes y se vuelve a bloquear después.

**5. La herramienta se busca primero por NOMBRE:** `comp:FindTool("Template") or comp:FindToolByID("TextPlus")` (L1441). Una plantilla con varios Text+ dentro —un título con sombra, o con fondo— haría que buscar por tipo cogiera el que no lleva el texto.

**6. Ni un `Lock`/`Unlock` ni un `StartUndo` en su camino de colocación.** El grep sobre las 2333 líneas da cero; sólo aparecen en el render de miniaturas. Lo que hace para refrescar la vista es mover el cabezal al primer subtítulo, con el comentario literal *«Force timeline refresh by jumping to the first subtitle»* (L1620-1623). **Eso deshace la hipótesis de D-069**, que era mía y no estaba probada, y además ahorra 2500 llamadas en una tanda de quinientos rótulos.

**7. `"Generator"` está en su lista de tipos de plantilla**, y en la mía no estaba. Es lo que devuelven las versiones antiguas y muchas plantillas reales: sin él se descarta una plantilla válida.

**En lo que NO se le copia, y a propósito:** AutoSubs borra los rótulos previos **por pista y solape temporal, sin comprobar autoría** (L1268-1289) — borra cualquier clip que caiga en esa pista dentro del rango, sea suyo o no. Aquí la pista es nuestra y se reconoce por nombre, así que sólo se retira lo propio. Su `SetClipColor("Green")` sí se copia, pero como pista visual: el grep de `GetClipColor` en su código da cero, o sea que ni ellos lo releen.

**La lección de proceso, que es la que más cuesta:** el usuario me pasó el enlace de AutoSubs hace días y lo usé para *entender el enfoque*, no para *copiar el código*. Entre medias hubo dos SIGABRT, una prueba de concepto que le movió el montaje y tres conclusiones falsas. Cuando existe una implementación libre y en producción de exactamente lo que se quiere hacer, leerla entera va **antes** de medir, no después.

## D-071 — Un Text+ arrastrado NO tiene MediaPoolItem: la plantilla tiene que ser una composición del Media Pool

**Fecha:** 20 de agosto de 2026. **Estado:** medido en la máquina del usuario, con el Text+ delante.

```text
"plantilla": { "GetMediaPoolItem": "contesta vacío", "nombre": "(no hay)" }
```

El método **existe y contesta**; contesta que ese clip no viene de ningún sitio. Así que **D-057 tenía razón** y la duda que le puse encima —que fuera otra conclusión sacada de enumerar en vez de llamar— era infundada. Vale la pena dejarlo escrito: la desconfianza en el método también se puede aplicar mal, y sospechar de una conclusión correcta cuesta tiempo igual que creerse una falsa.

**Consecuencia para la vía de los rótulos:** sin `MediaPoolItem` no se puede repetir con `AppendToTimeline`, que es lo único que coloca sin ripplear. Un Text+ arrastrado desde el panel de efectos no sirve de plantilla, por muy Text+ que sea. Lo que sí es un clip del Media Pool es una **composición de Fusion** creada ahí dentro, y su tipo también viene traducido, así que la lista de tipos aceptados incluye ahora las trece traducciones de «Fusion Composition» además de las de «Fusion Title».

**Y un defecto propio que esto destapó, corregido en el mismo cambio:** el panel le dijo al usuario *«arrastra un Text+ a una pista de vídeo»* **teniendo él uno puesto en la pista 3**. El motivo del fallo era otro y el mensaje no los distinguía. Ahora se cuentan los rótulos que ya hay: si los hay, el mensaje dice que existen, que Resolve no les da origen, y cómo se crea la plantilla que sí sirve. Pedirle dos veces lo que ya hizo es peor que no decirle nada, porque le hace dudar de que lo hiciera bien.

## D-070 — Los rótulos Text+ se colocan de verdad, y la sonda es el primer rótulo de la pasada

**Fecha:** 20 de agosto de 2026. **Estado:** implementado y probado automáticamente (12 pruebas propias en `tests/resolve-rotulos.test.ts`). **No probado todavía con Resolve delante.**

**El motor:** `plugins/shared/nle-rotulos.cjs`, con la misma forma que el de subtítulos —probable sin Resolve, `createTitlePlacer(registro)`, todo el diálogo con la API detrás de `llamarResolve`—. La rama `placementMode === "titles"` de `nle-placement.cjs` deja de ser una salida temprana y lo llama.

**La decisión de fondo: el primer rótulo ES la sonda.** Que `AppendToTimeline` con `{mediaPoolItem, mediaType: 1, trackIndex, recordFrame}` respete el fotograma **nunca se ha llamado desde este puente**; todo lo que se sabe viene de leer AutoSubs, que corre como script de Resolve. Es exactamente la clase de suposición que ya falló tres veces aquí. Así que en vez de una pasada de medición aparte —que obliga al usuario a un viaje más y a leer un registro—, la medición va dentro:

1. Se coloca **uno**, se relee dónde cayó y se compara con lo pedido. Fuera de tolerancia: se retira y se para, con el desvío exacto en el mensaje.
2. Se coloca el **segundo** y se comprueba que el primero **no se movió**. Ésa es la diferencia entre colocar y ripplear, y es lo que le movió el montaje un minuto a la derecha en la prueba de concepto anterior (D-058).
3. Sólo entonces van los demás, en lotes de 25, verificando cada lote **releyendo la timeline** y no el valor que devuelve Resolve —que ya devolvió un elemento mientras la pista subía dieciséis—.

Con un rótulo mal puesto se para a tiempo; con quinientos, ya es el destrozo.

**Reglas que el motor no negocia:**

- **Pista propia, nueva y con nombre.** `Sincro · Rótulos`. Nunca una pista del usuario. Es lo que hace cierta la promesa de «no se mueve nada tuyo» —aunque `AppendToTimeline` resultara sobrescribir, sólo podría sobrescribir rótulos nuestros— y lo que permite retirarlos sin adivinar cuáles son.
- **Ningún `clipInfo` lleva rango.** Sin `startFrame` ni `endFrame`: mata a Resolve (D-056). Que AutoSubs sí lo mande no cambia nada, porque AutoSubs no corre aquí. Hay una prueba que lo comprueba clipInfo por clipInfo.
- **La tanda anterior se retira ANTES de colocar la nueva**, no después: si fuera al final, un fallo a la mitad dejaría dos tandas encima.
- **Si algo sale mal, se retira todo.** Media tanda es peor que ninguna, porque el usuario no puede saber cuál falta.
- **El texto se empareja por fotograma**, no por el orden en que Resolve devuelva la lista. Emparejar mal le pone a cada rótulo el texto del vecino, que es peor que dejarlos vacíos porque parece que funciona.
- **Un `Lock`/`Unlock` por rótulo, con el `finally` dentro del bucle.** Si envolviera el bucle entero, un fallo en el rótulo cuatrocientos dejaría bloqueadas las trescientas noventa y nueve anteriores.
- **El registro completo sólo en el primero, el último y los fallos.** Dos líneas por rótulo llenarían el archivo —`nle-log` rota a 512 KB— y rotarían fuera justo la línea escrita por delante que señalaría una caída, que es la técnica que resolvió D-056.

**La plantilla.** Un rótulo hay que sacarlo de algún `MediaPoolItem`. Se busca por dos caminos: un clip del Media Pool cuyo nombre o cuyo **tipo traducido** sea un título de Fusion —las trece traducciones van copiadas de AutoSubs, porque el tipo viene en el idioma de la interfaz y el usuario tiene Resolve en español—, y si no, el `GetMediaPoolItem()` de un Text+ que él ya tenga en una pista de vídeo. Ese segundo camino es el que no le pide preparar nada, y de paso re-mide lo que D-057 dio por imposible mirando en vez de llamando. Si no hay ninguno, no se toca la timeline y el panel dice qué falta.

**Lo que el panel NO promete: Ctrl+Z.** `StartUndo`/`EndUndo` agrupan la escritura de **una** composición, no las N colocaciones. Prometer una tecla que no lo deshace todo es peor que no decir nada. Lo que sí es cierto, y lo hace el motor, es que repetir la pasada retira la tanda anterior.

**Lo que queda sin medir y hay que mirar en la primera pasada real:** si `recordFrame` se respeta desde este puente (lo dirá la sonda del primer rótulo), qué duración toma un rótulo colocado sin rango y qué le pasa cuando el siguiente cae cerca, cuánto tarda el ciclo completo por rótulo, y si el texto con tildes y comillas tipográficas se relee idéntico —lo medido se hizo a propósito sin ellas—.

## D-068 — SE PUEDE ESCRIBIR: la entrada de Fusion es una PROPIEDAD, no una llamada

**Fecha:** 20 de agosto de 2026. **Estado:** medido dos veces en la máquina del usuario. La vía de los rótulos Text+ es construible desde el panel.

```text
intento 1 · SetInput sobre la herramienta      → lanzó (herramienta.SetInput is not a function)
intento 2 · la entrada como propiedad          → devolvió true · después: "Sincro prueba de escritura" · pego: true
VEREDICTO: SE PUEDE ESCRIBIR por «la entrada como propiedad»
```

`herramienta.StyledText = texto` **escribe, y el texto se queda** — comprobado releyendo, no por el booleano. El tercer camino (`comp.Execute`) ni hizo falta.

**Por qué esto estuvo enterrado tres días.** Porque la pregunta se hacía mal. Se preguntaba «¿existe `SetInput`?» —una **llamada**— cuando en Fusion una entrada es una **propiedad**, y asignar no pasa por donde pasa llamar. Encima `llamarResolve` se niega por diseño a invocar lo que no ve, así que ni siquiera se llegaba a intentar. Tres conclusiones seguidas de «la vía está muerta» salieron todas de mirar en vez de probar.

**Y la composición llega entera:** `AddTool`, `FindTool`, `FindToolByID`, `GetToolList`, `Execute`, `Paste`, `SetActiveTool`, `StartUndo`/`EndUndo`, `Lock`/`Unlock`, `UpdateViews`, `Save`, `Render`… Todo el camino de AutoSubs está abierto desde el Workflow Integration.

**Lo que queda para que los rótulos existan:** (1) un Text+ con `MediaPoolItem` que se pueda repetir —un rótulo insertado no lo tiene (D-057)—; (2) colocarlos en bloque con `AppendToTimeline` y `recordFrame`, que para un clip de vídeo sí manda y **no ripplea** (D-058); (3) escribirle a cada uno su cue por la propiedad, entre `Lock` y `Unlock`.

## D-069 — La timeline no se movió: se quedó vieja la vista, y hay que bloquear la composición para tocarla

**Fecha:** 20 de agosto de 2026. **Estado:** protegido; falta la confirmación del usuario de que el síntoma desapareció.

El usuario lo describió con precisión: su timeline **parecía** desplazada después de una pasada, y al arrastrar el cabezal éste caía desfasado del ratón **exactamente esa misma cantidad**; al cambiar de timeline y volver, ni una cosa ni la otra. Preguntó si era fallo de Resolve, de Sincro o de los dos.

**No se movió nada.** Las seis pasadas del registro dan las mismas posiciones fotograma a fotograma:

```text
video 1: 27 clip(s), de 7416 a 8874 · video 2: 1 clip(s), de 8721 a 8790 · audio 1: 1 clip(s), de 7416 a 8874
```

Lo único que cambia entre pasadas es la aparición de `video 3` —su Text+—. Así que el dato está intacto y lo que se quedó viejo es la **vista**, que es justo lo que su propia prueba —cambiar de timeline y volver— demostraba y por eso lo arreglaba: al reconstruirla, el desfase se va.

**La causa probable y lo hecho.** Cambiarle una entrada a una composición de Fusion sin avisar deja a la interfaz repintando sobre un estado que ya no es. Fusion tiene la manera de hacerlo bien y no se estaba usando: `Lock()` congela el repintado mientras dura el cambio, `Unlock()` lo devuelve, `StartUndo`/`EndUndo` dejan el cambio como **un** paso de deshacer y `UpdateViews` pide el repintado. Es lo que hace AutoSubs. La escritura va ahora entre las cuatro, con el `Unlock` en `finally` —dejarle la composición bloqueada al usuario sería mucho peor que el desfase— y una prueba que exige el orden y cae si el `Unlock` sale del `finally`.

**Honestidad sobre lo que NO está probado:** que esto sea *la* causa no está demostrado, sólo es el sospechoso que encaja y que además había que arreglar de todas formas. La prueba de control es una pasada en **subtítulos nativos**, que no toca Fusion: si ahí también se desfasa, la causa es anterior y está en otro sitio.

## D-067 — La composición de Fusion llega entera al plugin; lo que no llega es `SetInput` sobre la herramienta

**Fecha:** 20 de agosto de 2026. **Estado:** medido con un Text+ real en la timeline del usuario. Quedan dos caminos por probar.

Con el Text+ puesto en la pista de vídeo 3, la sonda por fin tuvo a quién preguntar, y contestó:

```text
alcanzable: true · pista 3 · clip "Text+"
metodosDeLaComposicion: AbortRender, ActiveTool, AddMedia, AddTool, AddToolAction, AskUser,
  ClearUndo, Copy, CopySettings, CurrentFrame, CurrentTime, EndUndo, Execute, ExecuteFile,
  Export, FindTool, FindToolByID, GetMarkers, GetToolList, …
FindToolByID: devuelve herramienta · GetToolList: devuelve herramienta
metodosDeLaHerramienta: UpdateWordAnimation
tieneSetInput: false · devuelto: "lanzó (SetInput no existe en esta versión de Resolve)"
```

**Lo que esto dice, y es mucho más de lo que teníamos:** la **composición de Fusion llega entera** al Workflow Integration —con `AddTool`, `FindTool`, `FindToolByID`, `GetToolList` y, sobre todo, `Execute`—, y `FindToolByID("TextPlus")` **devuelve la herramienta**. Todo el camino de AutoSubs está abierto salvo el último palmo: la herramienta, enumerada, sólo enseña `UpdateWordAnimation`, y `SetInput` no responde.

**Por qué no se cierra aquí.** Que un camino esté cerrado no cierra los otros dos, y en Fusion hay tres maneras de escribir una entrada:

1. `herramienta.SetInput("StyledText", texto)` — **medido: no está.**
2. La entrada **como propiedad**: `herramienta.StyledText = texto`. Es como Fusion las expone en su propio lenguaje, y es una asignación, no una llamada: puede pasar por donde una llamada no pasa.
3. `comp.Execute(guion)` — meter un guion **dentro** de Fusion, que se ejecuta en su contexto y no depende de lo que el puente exponga. `Execute` está en la lista de la composición.

Los tres se intentan ahora en orden, cada uno **releyendo** el texto después, y el resultado dice **por dónde** entró. Cada intento deja su línea en el registro antes de ejecutarse, porque `Execute` mete código en Fusion y en este puente ya hubo dos SIGABRT (D-056).

**Y la lección de método, otra vez la misma:** `tieneSetInput: false` salía de `typeof herramienta.SetInput === "function"`, y `llamarResolve` se niega a llamar lo que no ve. Eso está bien en producción —protege contra versiones viejas de Resolve— y es exactamente lo que no se puede hacer al medir. Para las sondas hay ahora `llamarSinMirar`, que llama y recoge lo que salga.

## D-066 — `resolve.Fusion()` NO es la puerta; `GetFusionCompByIndex` sobre el clip SÍ existe

**Fecha:** 20 de agosto de 2026. **Estado:** medido en la máquina del usuario. Falta un Text+ real para cerrar la última pregunta.

Con las sondas llamando en vez de enumerando, la pasada dio tres respuestas limpias:

1. **`resolve.Fusion()` no sirve.** El objeto llega, pero `GetCurrentComp`, `GetCompList`, `GetVersion` y `GetAttrs` **no existen** en él. Lo que expone —`AskQuit`, `ShowConsole`, `NewScript`, `CustomizeHotkeys`, `__Login`— es la **aplicación** Fusion, no el objeto de scripting de composiciones. La conclusión anterior, que lo daba por «alcanzable» leyendo su lista de claves, era falsa: enumerar no es preguntar.
2. **`IResolve_GetAppScriptObject` da una vuelta y vuelve al principio.** Devuelve el objeto de scripting de **Resolve** —`GetProjectManager`, `GetMediaStorage`, `OpenPage`, `GetProductName`… y `Fusion`—, que es de donde salíamos. Sin `GetCurrentComp` tampoco.
3. **Y la buena: los métodos de Fusion SÍ están en el clip.** `GetFusionCompCount()` contesta `0` para un clip de vídeo normal, y `GetFusionCompByIndex(1)` contesta con el error de Resolve `Unable to get Fusion compositions for item (errorCode:6)`. Las dos son **respuestas**, no ausencias: el puente trae los métodos y quien dice que no hay composición es Resolve, sobre un clip que efectivamente no la tiene.

**Consecuencia:** la vía de los rótulos **no está cerrada**. Se entra por el `TimelineItem`, no por `Fusion()`, que es exactamente por donde entra AutoSubs. Lo que falta para cerrarlo es un Text+ de verdad en una pista de vídeo de «Sincro test»: con él, la sonda pide el comp, busca la herramienta, le escribe `StyledText` y **relee**.

**Dos defectos propios que este mismo registro destapó, ya corregidos:**

- El inventario listaba los doce primeros clips. En esa timeline la pista 1 tiene veintisiete trozos que contestan todos lo mismo, así que los doce se gastaban repitiendo la misma línea y **el único clip interesante, el de la pista 2, quedaba fuera del recorte**. Ahora las respuestas iguales se agrupan con su cuenta y todo lo que está por encima de la pista 1 se lista entero: los rótulos caen arriba, nunca en la pista del montaje.
- `0` se leía como «contesta vacío». Cero es una respuesta —`GetFusionCompCount` contesta cero para un clip normal— y confundirla con «no vino nada» borra justo el dato que prueba que el método existe.

**Y el veredicto de la sonda ya se dice en el panel.** Vivía sólo en el registro, así que «te falta poner un Text+» y «este puente no trae Fusion» daban la misma pantalla: una se arregla con un gesto y la otra no se arregla. Hacerle abrir un archivo de registro para distinguirlas es no habérselo dicho.

## D-065 — Una sonda que confunde «no hay» con «no sé» no es una sonda

**Fecha:** 20 de agosto de 2026. **Estado:** corregido; falta la pasada del usuario que dé la respuesta.

La sonda de Fusion decidía a quién preguntar con `GetFusionCompCount() > 0`. Cuando el método no llega por el puente, `llamarResolve` devuelve error, `Number(undefined)` es `NaN`, y `NaN > 0` es falso: **el mismo camino que un clip sin composición**. El usuario arrastró un Text+ a la pista de vídeo 2, el registro lo vio —`video 2: 1 clip(s), de 8721 a 8790`— y la sonda siguió contestando «ningún clip con composición de Fusion» tres pasadas seguidas.

Las dos respuestas llevan a decisiones **opuestas**: «no hay» dice «pon un Text+ y repite»; «no sé» dice «el puente no trae Fusion, la vía está cerrada». Mezclarlas es peor que no medir, porque parece una medición.

**Lo corregido:** se pide la composición siempre, sin filtrar por la cuenta, y el resultado es un inventario que dice de cada clip qué respondió cada método —`NO CONTESTA` frente a `contesta vacío`—, más la lectura en palabras de qué significa cada caso. Tres dobles en las pruebas cubren las tres respuestas, y la mutación que devuelve el filtro cae.

**Y la segunda lección, del mismo día:** enumerar no es preguntar. `resolve.Fusion()` se dio por «alcanzable» porque su lista de claves traía `IFusion_CreateComp`; pero esa lista —`AskQuit`, `ShowConsole`, `NewScript`, `__Login`— es la de la **aplicación** Fusion, no la del objeto de scripting que trae `GetCurrentComp`. Ahora la sonda **llama** a `GetCurrentComp`, `GetCompList`, `GetVersion` y `GetAttrs`, y de propina a `IResolve_GetAppScriptObject` —la entrada que más promete de toda la lista— con la línea del registro escrita **antes** de la llamada, porque es nativa y en este mismo puente ya hubo dos SIGABRT (D-056).

**Lo que se rompió por el camino, y es lo que el usuario vio:** el aviso del desplegable prometía «esta pasada colocará subtítulos», cierto antes de que el modo rótulos dejara de tocar la timeline. Después ya no colocaba nada, y él leyó la promesa, no vio aparecer nada y lo reportó como que **no transcribe** — cuando sí transcribía: 16 cues y el SRT en el Media Pool. El aviso era lo que mentía. Ya dice que no coloca nada, con una prueba que impide que vuelva a prometerlo.

## D-064 — El 0xC0000005 era el techo de memoria comprometida, y hasta llegar ahí se culpó a tres inocentes

**Fecha:** 19–20 de agosto de 2026. **Estado:** CERRADO. El usuario subió el archivo de paginación, reinició y los subtítulos nativos volvieron a funcionar.

**El veredicto, primero, porque las vueltas de abajo son el camino y no la respuesta:** el equipo tenía el archivo de paginación **fijado en 16 GB**, y con Resolve abierto la memoria comprometida iba por **36,2 de 46,9 GB**. Cargar los pesos pide casi cuatro gigas de golpe contra ese techo, y cuando no entran Windows no puede servir el fallo de página: acceso inválido. La prueba que lo cerró fue que en float16 el mismo intento devolvió un `MemoryError` limpio **tres veces seguidas** — el mismo problema, dicho por Python en vez de por un volcado. El usuario subió el techo, reinició y funcionó.

**Y el otro veredicto, el que importa para la próxima vez:** en el camino se acusó a la GPU, luego a la RAM libre y luego al disco. Las tres acusaciones se dieron con seguridad y las tres eran falsas. Lo que las tumbó fue un dato del usuario cada vez: su captura con **9995 MiB libres** mató la de la RAM; que el fallo se repitiera igual copiando a C: mató la del disco. **Un diagnóstico que sólo encaja no está probado; hay que buscar el dato que lo mate.** Los 36 reinicios de storahci que anoté como culpa del disco seguían ahí después del arreglo: correlacionaban y no causaban.

Tres pasadas seguidas del usuario murieron con `0xC0000005`, y nuestro mensaje le decía «cierra aplicaciones que estén usando la GPU». Cerró cosas y bajó la precisión a nf4. **Siguió muriendo.** Diagnóstico, en cuatro pasos y sin gastarle una pasada más:

1. **Reproducido fuera de Resolve**, con el mismo WAV y desde la CLI. Resolve no tenía nada que ver.
2. **El worker, a mano y con `faulthandler`**, dio la traza que faltaba: `torch/storage.py:__getitem__` dentro de `transformers/core_model_loading.py:_materialize_copy`. Está leyendo el archivo de pesos **mapeado en memoria**.
3. **El registro de eventos de Windows** dio las tres caídas idénticas: módulo `torch_cpu.dll`, **el mismo desplazamiento** (`0x664a0b9`) en las tres.
4. **Y las coartadas cayeron una a una:** el archivo está entero —2152 tensores, tamaño exacto al byte, se lee de punta a punta a 1669 MB/s sin un solo error de E/S—; el modelo carga sin problema en float16 en CPU, en float16 en CUDA **y en nf4**; y en cuanto el archivo quedó caliente en la caché del sistema, la misma reproducción que fallaba dos veces **pasó dos veces seguidas**.

**Conclusión:** no es la tarjeta, no es la precisión y no es el archivo. Mapear y leer 3,9 GB de pesos necesita **RAM del sistema**, y cuando no la hay el fallo de página no se puede servir: acceso inválido. Encaja con todo lo demás —el equipo tenía 8,8 GB libres de 30,9 con Resolve cargado con un proyecto de tres horas, y una de las caídas de esa tanda fue directamente «se quedó sin memoria del sistema»—.

**Lo corregido:** cuando el `stderr` muestra que murió en `Loading weights`, el mensaje ya no habla de la GPU. Dice que son los 3,9 GB de pesos, que hace falta RAM, **cuánta quedaba libre en ese momento**, y que la segunda vez suele entrar porque el archivo queda en caché — que es exactamente lo que el usuario venía haciendo a mano sin saber por qué funcionaba.

**Las dos correcciones intermedias, que se dejan escritas porque son la lección:** la segunda versión del mensaje culpaba a la RAM libre, y la captura del usuario mostró **9995 MiB libres** al morir — con diez gigas libres no falta memoria, así que esa conclusión era falsa. La tercera culpó al disco, apoyada en los 36 reinicios de storahci; el usuario copió el modelo a otra unidad y falló idéntico. Ninguna de las dos miraba la memoria **comprometida**, que es distinta de la libre y es la que tiene el techo.

El mensaje que quedó no señala culpable: dice que falló la LECTURA de los pesos, que no es la tarjeta ni la precisión elegida, que reintentar suele bastar, y cuánta RAM quedaba libre **con su lectura** —sobra o falta—, para que el número no se lea al revés.

**Lo que queda propuesto y sin hacer:** un reintento automático tras el fallo de carga, y una comprobación del techo de memoria comprometida antes de empezar, como la que ya existe para la VRAM. Las dos cambian comportamiento, así que esperan su visto bueno.

## D-063 — Un fallo nativo no se diagnostica por su código, sino por lo que el proceso dijo antes de morir

**Fecha:** 19 de agosto de 2026. **Estado:** arreglado; espera la próxima pasada del usuario para dar la causa.

`localWorkerExitMessage` calculaba el final del `stderr` del motor **y lo tiraba** en la rama del 0xC0000005. Consecuencia medida: tres caídas seguidas en el equipo del usuario y ni una pista de por qué.

Y la explicación fácil no vale: en la última caída la precisión ya era **nf4** —pico medido 1.835 MiB— con **4.776 MiB libres** en la tarjeta. No es un techo de VRAM. Un acceso inválido con Resolve renderizando justo antes huele a contexto de CUDA, a carga de modelo o a una excepción de Python, y eso sólo lo dice el `stderr`.

Ahora el mensaje arrastra los últimos 600 caracteres de lo que imprimió el motor, con su etiqueta —«Lo último que dijo el motor»— para que no se lea como parte del consejo. Se conserva el FINAL y no el principio, que es donde está la causa. Mutación comprobada: quitarlo pone la suite en rojo.

## D-062 — El panel no puede recargarse a mitad de un trabajo, y la página Deliver se devuelve entera

**Fecha:** 19 de agosto de 2026. **Estado:** arreglado, con prueba y mutación.

Tres cosas reportadas por el usuario en la misma pasada. **Las dos primeras eran el mismo defecto.**

**1 y 2 · El panel se recargaba al recuperar el foco.** Releer el contexto al volver al panel es correcto —las marcas se ponen en Resolve, no aquí—, pero con un trabajo en marcha hacía tres cosas malas a la vez:

- **reactivaba el botón**, así que parecía terminado mientras la barra seguía corriendo;
- **borraba el mensaje**, incluido el error que explicaba el fallo. Por eso el usuario dijo «como si nada hubiera pasado»: la transcripción había reventado —`0xC0000005`, fallo nativo de memoria del motor local con Resolve reteniendo la VRAM— y el aviso que lo decía se perdió al volver a la ventana;
- podía **cambiar las pistas marcadas** bajo los pies del trabajo que las estaba usando.

Ahora hay una bandera: mientras hay trabajo, `loadContext` no hace nada. El botón vuelve a la vida en un solo sitio —el `finally` de la transcripción—, que es el único punto en el que el trabajo terminó de verdad, colocación incluida. La prueba deja una transcripción **colgada a propósito**, simula el foco y exige que el botón siga gris y el mensaje intacto; quitar la guardia la pone en rojo.

**3 · La página Deliver se quedaba en «Audio Only».** El plugin carga ese preset para sacar el WAV, y al terminar le devolvía formato y códec pero **no el preset**: la siguiente vez que el usuario fuera a exportar su vídeo, exportaba sólo audio.

No hay ninguna llamada que lea el preset actual —`GetRenderPresetList` da los nombres, no cuál está puesto—, así que se hace al revés: **`SaveAsNewRenderPreset` congela sus ajustes** en un preset temporal antes de tocar nada, y al terminar se recarga y se borra. Si el temporal existiera de una pasada anterior que no pudo limpiar, se borra antes de guardar.

## D-061 — «Cómo colocar» se elige en el panel, y el aviso llega DESPUÉS de elegir

**Fecha:** 19 de agosto de 2026. **Estado:** el selector y los avisos, hechos; los rótulos, esperando la sonda.

Dos modos en el panel, delante y no escondidos, porque la elección **cambia lo que le pasa a la timeline del usuario**:

- **Pista de subtítulos** (de fábrica). Cues nativos. Como la API no deja elegir el fotograma, al terminar su timeline **se sustituye por una copia idéntica** con los subtítulos puestos y la de antes se guarda intacta en «Respaldos de timelines».
- **Rótulos Text+** *(en pruebas)*. Caen en el fotograma exacto sobre una pista de vídeo, sin copiar nada. Falta la pieza que escribe el texto.

**El aviso aparece debajo del desplegable y cambia con la elección.** «Tu timeline se sustituye por una copia» es exactamente lo que nadie espera, y hasta ahora sólo se contaba **al terminar**, cuando ya había pasado. Un aviso escrito de antemano en la documentación no lo lee nadie; éste vive pegado a la decisión.

**Y el modo elegido viaja en la petición aunque hoy sólo uno coloque distinto.** Si el usuario pide rótulos, el resultado lo devuelve y el panel se lo dice en la misma frase del desenlace: «pediste rótulos, todavía no se les puede escribir el texto, esta pasada fue por la pista de subtítulos». Callarlo le dejaría creyendo que tiene rótulos en una pista de vídeo cuando lo que tiene son cues.

**Corrección del mismo día, con el usuario mirando el resultado:** el modo rótulos NO coloca como subtítulos «mientras tanto». Eligió rótulos **para que su timeline no se duplique**, y colocar por la vía nativa hace exactamente lo contrario: le clona la timeline, le intercambia los nombres y le mueve la pestaña. Ahora esa vía entrega el SRT al Media Pool, **no toca el montaje** y dice qué falta. Mutación comprobada: quitar la salida temprana devuelve el clonado y la suite lo caza.

**Y una puerta que se nos había pasado, ahora en el registro de cada pasada:** el README del scripting documenta `Resolve.Fusion()` —«Returns the Fusion object. Starting point for Fusion scripts»— **en la clase Resolve**, que es la que el plugin sí tiene. Si ese objeto llega entero por el puente, `SetInput` llega con él y los rótulos no necesitan ningún script aparte. La sonda es de sólo lectura: pide el objeto y enumera lo que trae.

**Qué falta para que los rótulos sean reales, y en qué orden:**

1. **Que se les pueda escribir el texto.** Desde el plugin está medido que no: la herramienta de Fusion que sale de `GetFusionCompByIndex(1)` **no expone `SetInput`**. Un script de Resolve corre en otro contexto y recibe la variable `fusion` —la aplicación Fusion entera—, que es de donde AutoSubs escribe `StyledText`. Para decidirlo sin construir nada antes está `scripts/resolve-fusion-probe.py`, que enumera lo que el objeto expone de verdad, escribe un texto y **lo relee**. Se instala en `Workspace > Scripts > Utility` y no inserta, borra ni mueve nada.
2. **De dónde sale el Text+.** Un rótulo insertado no tiene `MediaPoolItem`, así que la vía de AutoSubs necesita **empaquetar una plantilla** e importarla al Media Pool. Y la inserción directa está prohibida: ripplea (D-058).
3. **Colocar en bloque** con `AppendToTimeline` y `recordFrame`, que para un clip de vídeo **sí** manda.

**Nota de lección aprendida en este mismo cambio:** el panel se ejecuta con `vm.Script`, no como módulo CommonJS. `node --check` lo valida como módulo, donde un `return` de nivel superior es legal, así que **no caza** que un editado se haya llevado por delante el cierre de una función. La comprobación buena es compilarlo como script, y así se hace ahora al tocarlo.

## D-060 — El clon toma el nombre de tu timeline y la vieja se guarda con fecha en su carpeta

**Fecha:** 19 de agosto de 2026. **Estado:** implementado, pedido por el usuario.

Con el clon ya funcionando —montaje copia exacta, cues en su fotograma, original intacta— lo único que delataba que era «otra» timeline era **el nombre de la pestaña**. Así que se intercambian:

```text
antes:  Timeline 1                      →  después:  Timeline 1                        (el clon, con subtítulos)
        Timeline 1 · subtitulada                     Timeline 1 · respaldo 2026-08-19 02-40
```

Y la vieja no se queda suelta en la raíz del Media Pool: va a la carpeta **«Respaldos de timelines»**, una sola para todas, que se crea la primera vez y después se reutiliza. Subtitular diez veces deja diez respaldos ordenados en un sitio, no diez timelines desperdigadas.

**Tres detalles que no son adorno:**

- **El orden del intercambio es obligatorio.** `SetName` exige nombre único, así que primero la original libera el nombre y sólo entonces el clon puede tomarlo. Si la segunda mitad falla, **se deshace la primera**: dejar la original renombrada y el clon con el nombre viejo sería el peor de los mundos, dos timelines y ninguna llamándose como debería. Se comprueba mutándolo.
- **La fecha y la hora van en el nombre** (`2026-08-19 02-40`, sin dos puntos, que en un nombre de timeline se leen como timecode). Ordena solo, y con varias pasadas se sabe cuál es cuál. Si dos caen en el mismo minuto, un `(2)` resuelve el choque de nombre único.
- **Mover es orden, no seguridad.** Si la carpeta no se puede crear o `MoveClips` falla, la timeline se queda donde estaba con su nombre de respaldo y queda dicho en el registro; no se cancela nada por eso. Y el movimiento se verifica releyendo el contenido de la carpeta, porque el booleano de `MoveClips` no prueba nada.

**Y el respaldo queda EXACTAMENTE como estaba, que es lo que el usuario pidió al verlo funcionar:** los cues se retiran uno a uno por identidad, y ahora también se retira **la pista de subtítulos que el plugin creó** al empezar, si la creó él y quedó vacía. Una pista del usuario no se toca aunque quede sin nada dentro. Un respaldo con algo nuevo dentro no es un respaldo, y el panel sólo dice «tal y como estaba» cuando las dos cosas se cumplieron.

**Lo que esto NO es:** meter los cues en la timeline original. Eso sigue siendo imposible por API —`ImportTimelineFromFile` sólo crea timelines nuevas— y la única vía sería escribir en el `Project.db` (SQLite) con Resolve cerrado, con formato no documentado y sin verificación intermedia. Esto es la alternativa que da el mismo resultado percibido sin ese riesgo: la pestaña se llama igual, el montaje es el mismo, y lo de antes sigue ahí por si acaso.

## D-059 — Importar el clon cambia la secuencia activa, y por eso el original nunca se limpiaba

**Fecha:** 19 de agosto de 2026. **Estado:** arreglado, con la prueba que reproduce el defecto.

Los cues mal colocados se retiraban del original **en el papel**. En la máquina no:

```text
se quita lo que el plugin acababa de colocar · devuelto: false · quedan: 15
el cabezal vuelve donde estaba · lanzó (SetCurrentTimecode: No timeline sequence found)
```

**`ImportTimelineFromFile` deja la secuencia activa en el clon**, y con otra activa `DeleteClips` sobre la original devuelve `false` sin borrar nada. El error del cabezal justo después lo confirmaba: el contexto de secuencia ya no era el de antes. Cada pasada dejaba quince cues sueltos al final de la timeline del usuario, y la timeline crecía un tramo entero por vuelta —medido en «Sincro test»: 4499 → 5957 → 7416 → 8874—.

**El arreglo:** volver a poner la original como secuencia activa **antes** de limpiar, comprobándolo releyendo el nombre de la activa —el booleano de Resolve no cuenta como prueba—, y **dejar al usuario en el clon** al terminar, que es donde están los subtítulos que pidió. Si aun así la limpieza no queda completa, se dice en el panel cuántos cues quedaron y dónde, en vez de anunciar un original limpio que no lo está.

**La prueba que lo sostiene** no es una aserción nueva sobre el código: es el **doble el que ahora imita a Resolve**. Importar el clon le cambia la secuencia activa y `DeleteClips` sólo funciona sobre la activa. Con eso, la prueba de la Ruta B que ya existía —«el original queda limpio»— pasó a fallar sola, que es exactamente lo que tenía que haber hecho desde el principio. Quitar la vuelta a la original la pone en rojo.

## D-058 — `Insert…IntoTimeline` mueve el montaje: la prueba de concepto de los rótulos hizo daño y se retira

**Fecha:** 19 de agosto de 2026. **Estado:** cerrado. El código se retiró; queda la lápida y una guardia que cae si vuelve.

La prueba de concepto de D-057 corrió cuatro veces en «Sincro test» y **movió el medio del usuario un minuto a la derecha en cada pasada**. Lo destapó el mapa de coordenadas, que se había construido para buscar otra cosa:

```text
pasada A   marcas 5958-7415 · audio 1: de 5958 a 7416    ← marcas y medio, clavados al fotograma
pasada B   marcas 7416-8873 · audio 1: de 7416 a 8874    ← todo +1458, la duración del tramo
```

**`InsertFusionTitleIntoTimeline` no coloca: hace un INSERT con ripple**, con la duración del rango marcado, y empuja a la derecha todo lo que haya después. Cuatro pasadas, cuatro minutos de desplazamiento.

**Y explica entero el síntoma que el usuario reportó**, que yo había atribuido a un desajuste de coordenadas: dentro de una misma pasada, el rótulo se insertaba **antes** de colocar los subtítulos, el medio se iba un minuto a la derecha, y los cues caían en el punto In de un audio que ya no estaba ahí. El usuario veía «los subtítulos salen un minuto antes del audio» y **tenía razón**; lo que estaba mal no eran sus marcas ni el origen de los fotogramas —el mapa demostró que la timeline empieza en `00:00:00:00` y que las marcas coinciden con el medio al fotograma— sino esta llamada.

**Lo que se retira:** `nle-rotulos.cjs` entero, su llamada y sus pruebas. **Lo que queda:** una lápida en el motor y una guardia que exige que **ninguna fuente del plugin** contenga `Insert…IntoTimeline`, comprobada mutándola.

**Lo que sí dejó medido antes de retirarse:**

- `InsertFusionTitleIntoTimeline("Text+")` **existe y devuelve un TimelineItem** en 38–90 ms, con su composición de Fusion.
- **`SetInput` no existe** en el objeto de la herramienta de Fusion visto desde el Workflow Integration. Sin eso no hay forma de escribir el texto de cada cue, y los rótulos saldrían vacíos.
- **Un Text+ insertado no tiene `MediaPoolItem`**, así que tampoco sirve para colocar en bloque.

**Consecuencia para la vía de los rótulos:** queda bloqueada en dos puntos, y el camino barato para sondearla ya no existe porque ripplea. Si se retoma, es por donde va AutoSubs —**plantilla Text+ empaquetada e importada al Media Pool**, colocada con `AppendToTimeline` y `recordFrame`, que no ripplea— y hace falta antes resolver cómo se escribe el texto sin `SetInput`.

**Un defecto del instalador que salió con esto:** copiaba los módulos compartidos pero no borraba los que ya no existen, así que `nle-rotulos.cjs` siguió instalado en ProgramData después de retirarlo del repositorio. No lo llamaba nadie, pero ahí estaba, con sus inserciones dentro. Ahora el instalador **poda** lo que el repositorio ya no tiene, con su guardia y su mutación.

**Nota de proceso, la segunda de esta clase:** el sondeo de la puerta 3 mató Resolve y éste movió el montaje. Los dos corrían **dentro del flujo normal**, donde el usuario no los había pedido. Una prueba que escribe en el proyecto no puede vivir en el camino de «pulsé Transcribir»: o va detrás de una acción propia y explícita, o no va.

## D-057 — La prueba de concepto de los rótulos vive en el plugin, y sólo puede correr en un proyecto de pruebas

**Fecha:** 19 de agosto de 2026. **Estado:** construida; espera la pasada del usuario en «Sincro test».

Cerrada la puerta 3, la única vía que queda para poner los subtítulos **en la timeline del usuario, en su sitio y sin clonar** es la de AutoSubs: rótulos Text+ sobre una pista de vídeo, donde `recordFrame` sí manda porque un Text+ es un clip con rango propio y un cue de subtítulo no lo es.

Antes de construir la función hay cuatro cosas que nadie ha medido desde el Workflow Integration, y `plugins/shared/nle-rotulos.cjs` las contesta en una sola pasada:

1. **De dónde sale un Text+ sin empaquetar una plantilla.** `InsertFusionTitleIntoTimeline("Text+")` y, si no, `InsertTitleIntoTimeline`. Ninguna de las dos lleva posición en su firma, así que también se mide **dónde** cae respecto al cabezal.
2. **Si se le puede escribir el texto.** `GetFusionCompByIndex(1)` → `FindToolByID("TextPlus")` → `SetInput("StyledText", …)`, y **releyendo con `GetInput`**: el booleano de Resolve no prueba nada, lección que ya costó una vuelta con las marcas In/Out.
3. **Si ese rótulo tiene `MediaPoolItem`.** Es la pregunta que lo decide todo: con él, los 500 cues se colocan de una sola llamada con `recordFrame`, como hace AutoSubs, sin traer ningún archivo; sin él, hay que empaquetar y distribuir una plantilla Text+.
4. **Si cae en el fotograma pedido.** Es la promesa entera de la vía.

**Dos decisiones sobre dónde vive esto, y son las que la hacen aceptable:**

- **Sólo corre en el proyecto llamado «Sincro test»**, comprobado por nombre antes de tocar nada. No es cortesía: esta prueba **inserta cosas en la timeline**, y el proyecto real del usuario tiene tres horas de montaje y 481 cues suyos. Hay una prueba que cae si alguien quita esa comprobación, y otra que exige que fuera de ese proyecto no se ejecute **ni una sola llamada**.
- **Corre dentro del flujo normal de colocación, no en un botón aparte.** Así se mide en el mismo punto donde tendría que colocar de verdad, con la misma timeline, el mismo fotograma objetivo y el mismo Media Pool. Y **nunca lanza**: el usuario pulsó Transcribir, no «haz un experimento», así que un fallo de la prueba no puede llevarse por delante el trabajo que sí pidió.

**Lo que deja puesto:** una pista de vídeo nueva con los rótulos que insertó. Se deja a propósito —el rótulo en pantalla **es** la prueba— y el informe dice qué quedó y dónde, para borrarlo de un clic.

## D-056 — La puerta 3 tumbó Resolve: qué se sabe, qué no, y por qué el sondeo queda apagado

**Fecha:** 19 de agosto de 2026. **Estado:** CERRADO con nombre y apellido. El código del sondeo se retiró; queda la lápida y una prueba que la sostiene.

Primera pasada real del sondeo. **DaVinci Resolve murió.** Las dos líneas que importan, cruzadas por reloj:

```text
nuestro registro   05:55:39.720  SONDA · cuánto dura el SRT importado
                                 fotogramas 1456 · fuente «Duration del clip»
registro de Resolve 00:55:39,975  Caught termination signal SIGABRT
```

255 milisegundos. Y en ese hueco sólo corre lo que el sondeo añadió: contar las pistas de vídeo y el `AppendToTimeline` con `startFrame`/`endFrame`. **Resolve murió dentro del sondeo**, y no hay ninguna duda sobre eso.

**Lo que sí quedó medido, y no es poco:**

- **`Frames` viene vacío para un clip de subtítulo; `Duration` sí llega** (`00:01:00:16` → 1456 fotogramas). Un SRT importado **no tiene rango de medios propio**, que es exactamente la razón por la que `AppendToTimeline` no lo posiciona: el dict de `clipInfo` está pensado para clips con fotogramas dentro, y un cue de subtítulo no los tiene.
- **Fusion se alcanza desde el Workflow Integration** (`{"alcanzable":true,"comps":"0"}`). La vía de los rótulos Text+ es construible desde el plugin. Ésa era la incógnita que decidía si la opción 2 era siquiera posible, y está contestada.
- **Nada se colocó y nada se perdió.** Resolve guardó el proyecto 335 ms antes de morir («Saving project took 40 ms»), las marcas In/Out seguían puestas en la última lectura, y la muerte fue antes de tocar la pista: no hubo cues que retirar ni montaje que deshacer.

**Segunda pasada, con el registro escrito por delante. Culpable identificada:**

```text
01:11:20,679  SONDA · voy a contar las pistas de vídeo
01:11:20,830  SONDA · pistas de vídeo contadas; ahora va el AppendToTimeline
              startFrame 0 + endFrame 1456 + trackIndex 1 + recordFrame 285857
01:11:20,837  Resolve: Caught termination signal SIGABRT
```

**Siete milisegundos.** Es el `AppendToTimeline` con el clipInfo completo. Contar las pistas de vídeo —la otra sospechosa— resultó inocente: leyó 385, 179, 79, 3 y 2 elementos en 151 ms y siguió viva.

Así que la puerta 3 no está cerrada: está **podrida**. La API no ignora el rango en un clip de subtítulo — se estrella. Y encaja con lo medido en la misma pasada: un SRT importado no tiene `Frames`, o sea que no es un medio con rango propio, y el dict de `clipInfo` está pensado para los que sí lo tienen.

**Qué se hizo con el sondeo:** retirarlo. Las dos formas nuevas, la casilla del panel, el conteo de pistas de vídeo y la lectura de duración salieron del código; un sondeo cuya respuesta ya se tiene sólo es una trampa esperando. En su lugar quedan **una lápida en `FORMAS_DE_COLOCAR`** —con las dos líneas del registro pegadas, para que nadie lo reintente de memoria— y **una prueba que cae** si alguien vuelve a meter `startFrame`/`endFrame` en un clipInfo, comprobada mutándola.

**Lo que sí se quedó, porque vale por sí solo:** la medida de la separación entre cues en fotogramas (la duda del usuario sobre los 80 ms) y la sonda de Fusion, que respondió `alcanzable: true` en las dos pasadas y por tanto deja construible la vía de los rótulos Text+.

**Decisión:** el sondeo pasa a una casilla del panel, **apagada de fábrica**, con el riesgo escrito al lado —«tumbó Resolve», «guarda tu proyecto antes»—. La colocación normal no hace ninguna de esas dos llamadas; se comprueba con una prueba que cae si alguien las devuelve al camino de siempre. Un sondeo que puede matar el programa del usuario no puede correr sin que él lo decida, y el aviso tiene que estar donde se marca la casilla y no en un documento que nadie abre.

**Lectura provisional, con la confianza que merece:** que el clipInfo completo mate a Resolve con un clip de subtítulo encaja con todo lo demás —`mediaType` sólo admite vídeo y audio, y el clip no tiene `Frames`—, y apunta a que la puerta 3 no sólo está cerrada sino que está podrida. Pero **es una inferencia, no una medición**, y no se escribirá como conclusión hasta que una pasada con el registro por delante señale la llamada exacta.

## D-054 — La documentación se audita contra el código, no contra el recuerdo

**Fecha:** 18 de agosto de 2026. **Estado:** hecho.

Repaso completo de los documentos después de tres tandas seguidas —Ruta B, P1-22 y el modo motor— en las que sólo se actualizó este registro. Lo que apareció:

- **`NLE_INTEGRATIONS.md` afirmaba un límite que la medición había matado dos días antes** —«las APIs no ofrecen una operación para insertar sus cues»— y explicaba un botón que ya no existe («Transcribir desde cabezal»), sin una palabra de las marcas In/Out ni del clon. Es el documento al que el README manda a quien llega nuevo: el más leído de los tres y el más desactualizado.
- **El modo motor no estaba en `ARCHITECTURE.md`.** Es una forma entera de arrancar la aplicación —sin ventana, con bandeja, que muere con Resolve— y no aparecía en ningún documento estructural.
- **El mapa de módulos listaba uno de los cuatro** de `plugins/shared`; la historia del contrato del puente se paraba en el 3 cuando el código va por el 4; la suite figuraba con 536 pruebas cuando son 580; el runbook seguía diciendo que crear cues «no está documentado».
- **Dos fechas falsas:** D-052 y D-053 se fecharon el 19 de agosto y los commits son del 18.
- Y una del propio repaso, que es justo la razón de auditar contra el código: escribí que `engine.json` vive en `%APPDATA%` y vive **junto al plugin**, en ProgramData. Lo dijo el instalador al comprobarlo.

**Regla:** una tanda no está terminada porque el registro esté escrito. El registro dice **por qué** se decidió algo; el handoff dice **qué hace hoy** el programa, el backlog **qué falta**, y la guía del NLE **cómo se usa**. Un documento que afirma un límite ya derribado es peor que uno incompleto: le cierra la puerta a quien venga detrás.
