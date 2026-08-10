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
