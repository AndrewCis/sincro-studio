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
