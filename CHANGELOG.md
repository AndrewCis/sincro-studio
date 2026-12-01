# Registro de cambios

Todos los cambios que le importan a quien usa Sincro Studio. El formato sigue
[Keep a Changelog](https://keepachangelog.com/es-ES/1.1.0/) y las reglas de numeración están en
[`docs/RELEASING.md`](docs/RELEASING.md).

**El número dejó de mentir el 29 de noviembre de 2026.** Hasta ese día todo se llamó `0.0.1`
—el commit inicial, el instalador del 23 de agosto y tres meses de trabajo encima—, así que ninguna
versión distinguía nada. `0.1.0` recoge todo lo hecho desde la línea base y es la primera con un
instalador adjunto a su versión, en la release `v0.1.0` del repositorio. **Un instalador que diga
`0.0.1` es anterior a D-099 y no transcribe en ningún equipo que no sea el de desarrollo**: no lo
uses ni lo compartas.

Este registro agrupa por lo que cambia para el usuario, no por commit. Para ver los commits reales
detrás de cada punto:

```powershell
git log baseline-0.0.1..HEAD --format="%ad %s" --date=short
```

Lo que está entregado se dice sin adornos y lo que tiene un límite lo lleva escrito en la misma
frase. El estado completo, con su leyenda de implementado / por validar / pendiente, vive en
`docs/STATUS_AND_BACKLOG.md`; el porqué de cada decisión, en `docs/DECISION_LOG.md`.

## [Sin publicar]

### Cambiado

- **El código es público, con licencia MIT** (D-108). Los instaladores siguen sin publicarse: se
  entregan a mano hasta que estén firmados.
- **El traductor local es Hy-MT3** (D-106), de Tencent y con licencia Apache 2.0: el 7B para el perfil
  de calidad y el 1.8B para el rápido. Con el mismo material traduce el sentido mejor que Hy-MT2
  —«la bolsa» ya es *the stock market* y no *the bag*—, y el rápido tarda la tercera parte. **Hay que
  descargarlos** desde Configuración › Modelos (unos 14 GB y 3,4 GB); si faltan, la aplicación lo
  dice antes de empezar.

### Corregido

- **El perfil automático traducía con el modelo pequeño aunque el grande estuviera descargado.** Desde
  el 26 de noviembre, a un modelo bajado por Hugging Face le bastaba faltar un archivo que la carga
  no usa —la ficha, la licencia, un guion de entrenamiento— para contar como no descargado, mientras
  Configuración › Modelos lo daba por listo. Ahora sólo se exige lo que la carga lee: configuración,
  tokenizador y pesos.

## [0.2.0] — 2026-11-29

El rediseño (D-100 a D-104), probado con el motor real y con el panel abierto dentro de DaVinci
Resolve Studio en sus tres estados, y el arreglo de la traducción local (D-105). Instalador:
`Sincro Studio Setup 0.2.0.exe`, adjunto a la release `v0.2.0`.

**El plugin de Resolve de esta versión necesita la aplicación 0.2.0** (contrato 5 del puente): con
una 0.1.0 abierta dice que hay que actualizarla y no empieza. Los dos viajan juntos en el mismo
instalador.

### Añadido

- **El Inicio**: la pantalla principal es ahora la cola agrupada por estado —esperando, los que no terminaron y los terminados—, cada trabajo con su acción a la vista (revisar, abrir la carpeta, reintentar). Lo que corre va arriba, en «Ahora mismo». El asistente de siempre sigue entero en «Nuevo proyecto».
- **Tiempo restante, velocidad y memoria del motor mientras un trabajo corre.** Se miden con el ritmo de los últimos minutos y no aparecen hasta que hay medida suficiente: al empezar, la pantalla no da un número inventado. Tras reanudar, los bloques recuperados no cuentan como trabajo hecho en ese ritmo.
- **Cuántos bloques hay guardados**: en lo que corre («3 bloques guardados · puedes cerrar el programa») y junto a cada trabajo en pausa o fallido. Sólo cuentan los que la reanudación aprovecharía de verdad.
- **Un aviso antes de empezar** cuando faltan el motor local o los modelos, con un botón que abre Configuración › Modelos.
- **El panel de Resolve, en tres momentos**: antes de pulsar dice sobre qué timeline, qué pistas y qué tramo va a trabajar; mientras corre enseña el tiempo restante, el bloque, la velocidad y la memoria del motor, y se puede **detener**; al terminar dice cuántos subtítulos, dónde quedaron —con el nombre de la copia y del respaldo— y el archivo. **Desde el panel también se traduce**: un SRT por idioma, ya alineado a la timeline. Necesita una aplicación de esta versión o posterior.
- **El editor de subtítulos, rehecho**: los subtítulos ocupan toda la columna derecha y siguen el tema claro u oscuro; el vídeo, la línea de tiempo y las herramientas quedan a la izquierda, oscuros siempre. El texto se lee a tamaño normal y cada subtítulo dice sus caracteres por segundo y por línea —las mismas cuentas que el control de calidad—, se tiñe y dice debajo del texto qué incumple, y avisa si lo editaste a mano. «Inicio» reemplaza a la X para volver.

### Corregido

- **Cinco textos por debajo del contraste AA**, medidos en la aplicación viva: el gris secundario de toda la aplicación (4,22:1), el paso activo del carril (3,57:1, que desaparece con el carril), el error de una fila fallida en tema oscuro (3,11:1) y dos textos de la pantalla de inicio. Ahora pasan todos en los dos temas.
- **Configuración › Apariencia** dice ahora que el vídeo y las herramientas del editor se quedan siempre oscuros, y sus textos dejan de estar a 7 px.
- **La traducción local con Hy-MT2 podía entregar un SRT con frases de otros subtítulos**: 542 subtítulos en inglés para 139 en español, con los vecinos numerados dentro del texto. Pasaba cuando el modelo no devolvía bien un lote y había que traducir un subtítulo suelto. Ahora ese subtítulo se traduce sin contexto, se limpia y se comprueba; con el mismo material salen 139 traducciones correctas, en menos tiempo.
- **El panel de Resolve nombraba la copia con el nombre de antes** («… · subtitulada») cuando la timeline subtitulada ya se llama como la tuya.
- **La memoria que se enseñaba mientras corre un trabajo era 0 MiB en Windows**, con el modelo cargado en la tarjeta: el controlador no da la memoria por proceso y se leía como cero. Ahora se enseña la memoria de la tarjeta entera, «5.993 / 8.192 MiB», que es la que decide si un trabajo cabe.
- **Mientras traducía, el tiempo restante decía «quedan 0:02»** durante minutos: seguía con el ritmo de la transcripción. Ahora empieza a medir de nuevo al entrar en la traducción.
- **El número de cada subtítulo en el editor** estaba a 4,32:1, por debajo de AA, desde agosto.
- **Abrir un proyecto con ediciones propias saludaba en rojo**: «1 edición manual recuperada» salía con el color de error, y «no hay coincidencias» al buscar, también.

## [0.1.0] — 2026-11-29

Del 1 de agosto al 29 de noviembre de 2026. Todo esto se hizo bajo el mismo `0.0.1`, y es la primera
versión con número propio. Instalador: `Sincro Studio Setup 0.1.0.exe`, adjunto a la release
`v0.1.0`.

**Lo que sigue sin existir**, para que nadie lo deduzca del silencio: la firma de código —Windows
SmartScreen avisa en cada instalación—, el actualizador automático, el primer arranque guiado, la
versión de Mac y el corpus real de 60 y 90 minutos. Ninguna de las cinco está a medias: no están.

### Añadido

- **Instalador de Windows.** `pnpm package` produce un NSIS de 113 MB que instala por usuario, sin
  pedir administrador. Desinstalar **no** borra tus subtítulos, tu cola ni tus modelos, a propósito.
  Sin firmar todavía, así que SmartScreen avisa.
- **Instalar el motor local desde la aplicación**, en Configuración › Modelos: descarga un CPython
  autónomo y las dependencias del worker, elige la variante de CUDA según tu controlador y falla
  diciéndolo si ninguna entra, en vez de dejarte la de CPU en silencio. Medido con la red real el 21
  de agosto: 3,80 GB y PyTorch viendo la tarjeta al terminar. El primer arranque de un equipo nuevo
  pide unos 10 GB en total —3,8 de motor y ~6 de modelos obligatorios— y eso se avisa antes.
- **Gestor de modelos** en Configuración › Modelos: qué modelo tienes, cuál falta, cuánto ocupa y
  cuánto espacio te queda; descarga que se reanuda por rangos y verifica `sha256`; cancelar sin
  perder lo bajado; reparar conservando lo sano; eliminar con plan previo y confirmación. En los
  nueve idiomas. Lo mismo desde la línea de comandos con `pnpm models`.
- **Campo para el token de Hugging Face**, porque el modelo de transcripción es un repositorio
  restringido y la descarga era siempre anónima. Se guarda en el Administrador de credenciales de
  Windows y nunca vuelve a la interfaz.
- **Pausa de verdad.** Un trabajo pausado ya no vuelve a la pila de pendientes: se queda en «En
  pausa», dice que tiene trabajo hecho detrás y sobrevive a cerrar la aplicación. Reanudar es volver
  a darle a empezar.
- **Hasta ocho idiomas de traducción en un mismo trabajo**, con una sola carga del modelo para los
  que comparten motor, un checkpoint por idioma y un archivo y una pista por idioma con su etiqueta.
  Que falle un idioma ya no se lleva por delante a los demás.
- **Reintentar en bloque los idiomas que fallaron.** Veinte archivos con el traductor mal
  configurado pedían veinte interacciones para arreglar un problema que era uno. La transcripción no
  se repite y Azure no se vuelve a cobrar: los bloques están checkpointeados.
- **Glosario del proyecto**, una línea por término en Configuración › General. Al transcribir
  sustituye sobre las palabras con sus tiempos, antes de componer. Al traducir hace lo contrario:
  esconde el término para que el motor no pueda traducirlo, que es lo único que funciona con los dos
  motores —M2M100 no lee instrucciones—. Cada sustitución deja su línea en el registro del trabajo.
- **Proyecto persistente.** Junto a los subtítulos aparece `<medio>.sincro-proyecto.json` con tus
  ediciones manuales, los cues que marcaste como revisados y las últimas veinte versiones con la
  configuración de cada una. Guarda tus decisiones, no el resultado, y por eso recomponer ya no
  destruye lo que editaste a mano: recompone **alrededor**.
- **Marcar un cue como revisado**, y filtrar y navegar la revisión con cuatro filtros y salto
  circular. El filtro atenúa en vez de esconder: ocultar cues rompe la noción de qué va antes y
  después de qué.
- **Pistas editoriales por cue** —baja confianza y texto sobre silencio— con tres estados por
  carril: medido y limpio, medido con hallazgos, y **no se pudo medir**. El tercero es el caso
  normal, porque cada motor da una de las dos señales y ninguno da las dos, y no se enseña como
  limpio. Una pista no lleva severidad: no es un fallo, es una sospecha. Los avisos por cue de la
  traducción quedan fuera y se dice: el estudio todavía no abre la pista traducida.
- **Detección de los cambios de plano del video**, con las marcas en la línea de tiempo y los cortes
  sumados a los candidatos del imán, con tolerancia en fotogramas —doce de fábrica— porque quien
  subtitula piensa así. La caché va por medio en `studio-cache`. Falta validarlo con material real
  tuyo; lo medido llega a treinta minutos sintéticos.
- **Separación mínima profesional entre cues**, 80 ms de fábrica, como tercer parámetro de
  recomposición junto a caracteres por línea y líneas por cue. Se abre recortando el final del cue
  anterior y nunca retrasando el inicio del siguiente. Antes, 43 de 78 pares de una muestra real
  quedaban clavados en 1 ms sin que nada lo dijera.
- **Perfiles de control de calidad con nombre**, tres de fábrica más los tuyos, con severidad por
  perfil y reporte exportable en CSV, JSON y PDF. Ningún perfil de fábrica dice ser la norma de una
  plataforma concreta: inventar una cifra y presentarla como norma haría que entregues mal fiándote
  de nosotros.
- **Exportar la pista de audio original** sin recodificar. Si eliges un canal suelto el aviso
  **cambia**, porque eso ya no es copiar sino extraer: sale un archivo nuevo en PCM y el códec
  original no sobrevive. Decir «se copia sin recodificar» ahí sería una mentira que no se nota al
  abrir el archivo, sino meses después.
- **Formatos de entrega profesionales**: TTML 1.0 e iTT, EBU-STL y ASS/SSA, pedibles con una casilla
  en Configuración › Exportación. Se escriben a partir del SRT ya entregado, así que el `.srt` y el
  `.ttml` del mismo trabajo tienen los mismos cues con los mismos cortes de línea. Las casillas
  imposibles para tu cadencia se apagan **con el motivo escrito** —a 24 fps el EBU-STL no existe— en
  vez de dejarte pedir algo que se rechazaría al final de una hora de trabajo. **Ninguno de los tres
  se ha abierto todavía en una herramienta profesional de verdad**: lo que hay son las pruebas de
  este repositorio.
- **Configuración › Disco**: cuánto ocupa cada categoría y limpieza con plan previo —cuántos
  elementos y cuántos bytes— y confirmación explícita. Lo que un trabajo vivo está usando no se
  ofrece ni marcando la casilla. La caducidad automática existe y **viene apagada**.
- **Registro por trabajo** con visor y exportación en Configuración › General, redactado al
  escribir, con techo de 1 MiB por trabajo y un anillo de los últimos 50.
- **Reconformado a una nueva versión del corte**, de punta a punta y con interfaz en el estudio.
  Medido el 2 de agosto sobre voz real: sin recodificar, 85 de 88 cues con 0 ms de error; con AAC en
  dos pasadas, 86 de 88 con mediana de 8 ms. Ninguno mal colocado en ninguno de los dos casos. Falta
  un remontaje hecho por ti en DaVinci con tus ajustes reales.
- **La versión, visible donde se pide ayuda**: al pie de Configuración › General, en la cabecera del
  registro exportado y en el informe de diagnóstico. Sale del proceso principal y no está escrita a
  mano en ningún sitio.
- **El plugin de DaVinci Resolve viaja dentro del instalador** y se instala desde Configuración ›
  General. Antes la integración entera era inalcanzable si no tenías el repositorio. Con él:
  transcribir el tramo In→Out, arrancar el motor **sin ventana** —icono en la bandeja, se apaga al
  cerrar Resolve—, y elegir caracteres por línea, líneas por cue, separación mínima y precisión
  desde el propio panel. Los cues **se colocan**; como la API no deja elegir el fotograma caen al
  final, y cuando pasa el plugin **clona la timeline con ellos en su sitio** y deja la tuya intacta
  de respaldo. Tus marcas In/Out no se escriben nunca. Falta la pasada editorial repetible.
- **Accesibilidad**, medida en la aplicación viva y no de memoria: veinte colores subidos al mínimo
  que cumple AA en los dos temas, anillo de foco en toda la aplicación —antes `outline: 0` aparecía
  nueve veces fuera del estudio y quien navega con teclado no veía dónde estaba—, los ocho diálogos
  atrapan el foco y lo devuelven al botón que los abrió, y ningún objetivo de puntero por debajo de
  24×24. Falta un repaso con lector de pantalla de verdad.
- **Preferencia de movimiento reducido** en las trece animaciones; antes cubría una. No se pudo
  encender la preferencia del sistema desde aquí, así que queda comprobada leyendo el CSS servido y
  con una prueba.
- **Reintento automático cuando la GPU se queda sin memoria transcribiendo**: se reduce el fragmento
  y se vuelve a intentar, con límite duro. Sólo ahí. Agotar la VRAM y agotar la RAM del equipo son
  fallos distintos y darles la misma respuesta producía reintentos inútiles; y un OOM **al alinear**
  llega con la transcripción de ese tamaño ya completa, así que reducir y repetir convertiría un
  fallo ruidoso en uno caro.
- **Preflight de espacio en disco** (`pnpm preflight`): cuánto hace falta, cuánto hay y cuánto
  falta. Un volumen que no reporta espacio no bloquea, pero se marca como no verificado en vez de
  inventar una cifra.
- **Migraciones de la cola** con versión de esquema y copia previa. El orden es bloqueo → copia →
  migración, y una copia que no llega a migrarse se descarta en vez de quedar huérfana.
- **Base multiplataforma para Apple Silicon**: contrato de capacidades `cuda`/`mps`/`cpu`, nada
  consulta `nvidia-smi` fuera de `packages/platform-core`, y la interfaz deja de ofrecerte un motor
  que tu equipo no puede correr. La CPU nunca se ofrece como motor local: convertiría minutos en
  horas en silencio. **Esto no es una versión de Mac**, es portabilidad estructural: nada se ha
  ejecutado nunca en hardware Apple.
- **El instalador pone el plugin de Resolve** al terminar, si Resolve está en el equipo: abrir el
  panel dentro de Resolve arranca el motor sin haber abierto nunca la aplicación. No pide
  administrador —Resolve crea su carpeta de plugins con permiso para todos, medido— y en un equipo
  sin Resolve no hace nada. Un fallo del plugin nunca tumba la instalación de la aplicación, y
  desinstalar lo quita. El botón de Configuración sigue ahí para quien instale Resolve después.
  **Límite:** compilado y comprobado por dentro, pero todavía no recorrido en una instalación limpia
  con Resolve.

### Cambiado

- **FFmpeg y ffprobe propios, compilados desde fuente en LGPL** (`n7.1.1`), sustituyen a la
  compilación GPL que traía el entorno de desarrollo. Se conservan todos los demuxers y
  decodificadores —importas material arbitrario— y se recortan los codificadores a los seis que el
  producto invoca de verdad, lo que además reduce la superficie de patentes. El binario se enlaza
  estático: el anterior necesitaba ocho DLLs de MSYS2 y habría muerto en silencio en tu equipo.
- **«Detener cola» ahora se llama «Pausar»**, en los nueve idiomas, porque ahora conserva estado y
  seguir llamándolo detener describiría peor lo que hace.
- **El compositor ya no separa el chino y el japonés con espacios.** Además de ser tipografía
  incorrecta, inflaba el recuento de caracteres por línea de la propia salida y partía en dos cues
  que cabían en una línea. El coreano **sí** lleva espacios y se respeta.
- **Estando instalada, la caché de modelos va a `%APPDATA%`** y no junto a la aplicación, que no es
  escribible. En desarrollo no cambia ninguna ruta.
- **El umbral de VRAM previo sube de 4.800 a 5.900 MiB**, tras medir un pico real de 5.854 MiB sobre
  189 minutos. El valor anterior dejaba arrancar un trabajo condenado a fallar. Se añade además un
  umbral de RAM del sistema de 3.500 MiB, después de una ejecución que murió por memoria del equipo
  con la VRAM a un cuarto de su capacidad.
- **Los textos con número concuerdan solos.** Pegar un número a un sustantivo en plural compilaba, y
  el mismo defecto había aparecido tres veces en tres sitios. Ahora un texto contado no es una
  cadena y el compilador señala los sitios. El ternario evidente tampoco servía: en francés y
  portugués se escribe «0 sous-titre» y «0 arquivo».
- **Los tres formatos profesionales y el audio original se escriben del SRT entregado**, lo que
  convierte al SRT en la única fuente de verdad. Su consecuencia: pedir un formato profesional exige
  marcar también el SRT, y eso se dice al validar la petición, antes de transcribir.
- **O sale la entrega entera o no sale ninguna.** Un iTT imposible borra también el `.srt` que ya se
  había copiado: un juego incompleto de entregables es peor que ninguno, porque parece completo.
- **Traducir exige tener el modelo de traducción descargado antes de empezar.** Hasta ahora se
  bajaba a escondidas dentro del trabajo —hasta 16 GB, sin barra, sin reanudación y sin mirar el
  espacio—, y descubrir que faltaba llegaba tras horas de transcripción, o después de pagarle a
  Azure, porque la traducción es local aunque la transcripción no lo sea. Ahora el trabajo no
  arranca y dice cuál descargar. El perfil automático cae al modelo pequeño si el grande no está; el
  de calidad elegido a mano no, porque quien eligió el grande eligió esa traducción.

### Corregido

- **Instalada, la aplicación no podía transcribir en absoluto**, y ninguna prueba podía verlo porque
  todas corren desde el repositorio. Tres bloqueos: el intérprete de Python se deducía del directorio
  de trabajo; `worker.py` se resolvía relativo a ese mismo directorio; y el modelo de transcripción
  es un repositorio restringido sin ningún sitio en la interfaz donde poner el token. Los tres
  cerrados el 23 de agosto y verificados transcribiendo con la disposición de una instalación.
- **La mitad del estudio se veía en inglés y nada lo avisaba.** 348 textos del estudio, el registro
  y el diagnóstico caían al inglés en silencio para quien usara alemán, francés, italiano, portugués,
  japonés, coreano o chino. Traducidos desde el español, que es el idioma en el que se escribieron.
- **Los errores del proceso principal y de los workers llegaban en español** a una interfaz que
  ofrece nueve idiomas. Ahora los 22 errores que una persona encuentra usando el programa viajan con
  un código dentro del mensaje y la interfaz los traduce; el texto español se conserva detrás para
  cuando no haya traducción.
- **Con dos o más idiomas de traducción volvía sólo el primero**, y si el primero había fallado
  volvía **con el texto de otro idioma**, que se escribía en un archivo etiquetado con el que falló y
  se metía en el video con ese `language`. Es lo contrario exacto de lo que la función promete.
- **Un trabajo con la transcripción hecha y todas las traducciones fallidas enseñaba el mismo check
  verde** que uno sin incidencias, y «Quitar completados» se lo llevaba junto con los buenos: la
  noticia se borraba antes de que nadie la leyera. Del mismo repaso salió que en tema oscuro no había
  regla para «completado», así que era idéntico a un pendiente.
- **La comprobación de caracteres por línea nunca funcionó en chino, japonés ni coreano.** La regla
  eximía las líneas sin espacios, pensada para una URL irrompible; en CJK ninguna línea lleva
  espacios. Con el perfil predeterminado, 90 caracteres salían sin marcar dentro de un informe que
  el usuario le manda a su cliente.
- **Un cue sin líneas y con 119 caracteres de texto salía limpio** del control de calidad, y el
  perfil publicaba «2 líneas» como límite sin contarlas. Exportar el informe reventaba además en
  cinco de los nueve idiomas.
- **El plugin de Resolve fingía haber transcrito** cuando no encontraba a Sincro Studio: enseñaba un
  proyecto de ejemplo, simulaba una barra de progreso y devolvía una ruta de SRT inventada. Un panel
  que aparenta funcionar es peor que uno que falla, porque el fallo se diagnostica y la apariencia
  no. Ahora lo dice y desactiva el botón.
- **El plugin borraba lo que sí había leído.** Resolve y Sincro Studio son dos conexiones distintas y
  se trataban como una: con la timeline leída correctamente y el motor cerrado, el panel vaciaba el
  nombre del proyecto y las pistas. Parecía que no veía Resolve cuando lo único que faltaba era abrir
  la aplicación.
- **«No se pudo configurar la salida WAV» sin un solo intento listado.** `Object.entries` sobre una
  colección que no es un objeto plano devuelve la lista vacía sin lanzar, así que una colección con
  otra forma era indistinguible de «Resolve no tiene WAV». Ahora se aceptan las cinco formas
  plausibles y el mensaje enumera lo que Resolve sí ofreció.
- **Cerrar el estudio no cancelaba el análisis de planos**, así que FFmpeg seguía decodificando la
  película entera sin nada en pantalla que lo parase.
- **La marca de corte de plano era invisible justo donde más se mira**: 10,6:1 sobre el lienzo y
  1,7:1 sobre la forma de onda. Subir el alfa no lo arreglaba porque ese fondo también es claro; con
  halo oscuro, el peor caso queda en 3,15:1.
- **Se podía marcar un formato profesional sin SRT** y enterarse al pulsar iniciar, que es el peor
  momento. Y el aviso de la exportación quedaba gris en tema oscuro, a 4,4:1, mientras todo su
  alrededor iba a 6,1:1.
- **La ventana del panel de Resolve sólo crecía**, nunca encogía.
- **Un descubrimiento del puente NLE con un `pid` muerto** daba «TypeError: fetch failed» tras un
  cierre forzado. Ahora se valida y se dice qué hacer.
- **Una instalación seguía sin poder transcribir en cualquier otro equipo**, y el arreglo del 23 de
  agosto no lo había resuelto: su verificación tomaba prestada la caché de desarrollo con un token
  dentro. Los workers le preguntaban a Hugging Face en cada carga aunque los pesos estuvieran en el
  disco, y sin token el modelo de transcripción —restringido— contestaba «sin acceso». Ahora cargan
  sólo del disco, sin red y sin credenciales, y la verificación borra el token para parecerse a una
  instalación de verdad. Probado con una transcripción y una traducción reales.
- **Un token caducado tumbaba los cinco modelos a la vez, públicos incluidos.** El que deja el
  inicio de sesión con el navegador caduca a los 30 días, y Hugging Face lo rechaza en todo. El campo
  del token lo rechaza ahora al pegarlo y explica que hace falta uno de lectura; y con uno guardado
  que el servidor rechaza, el mensaje nombra las dos causas posibles en vez de pedir que se pegue.
- **Los trabajos lanzados desde el panel de Resolve se saltaban la comprobación de motor y
  modelos**, y el panel enseñaba la etiqueta interna del código de error (`[sincro:…]`) delante del
  mensaje.

### Eliminado

- **`ffmpeg-static` y `ffprobe-static` no entran en el paquete.** Los dos son compilaciones GPL-3.0
  —el segundo declara MIT en su `package.json` y su binario dice otra cosa— y distribuirlas en una
  aplicación propietaria abre una discusión que no hace falta tener. `files` en
  `electron-builder.yml` es una lista de inclusión precisamente para que una dependencia nueva no se
  cuele sola.
- **El enganche de ventana del plugin de Resolve.** Hacía `SetWindowLongPtr` entre procesos
  distintos, que Windows no soporta, y compilaba C# con `Add-Type` en mitad de la creación de la
  ventana. Era un adorno que podía costar el plugin entero.
- **La prueba de concepto de rótulos Text+ del plugin, entera.** `InsertFusionTitleIntoTimeline` no
  coloca: hace un *insert* con *ripple* de la duración del tramo marcado y empuja a la derecha todo
  lo que haya después. Corrió cuatro veces en un proyecto de pruebas y **movió el medio un minuto en
  cada pasada**, lo que explica entero el «los subtítulos salen un minuto antes del audio» que se
  había reportado: no eran las marcas ni el origen de los fotogramas, era esta llamada. Queda una
  guardia que exige que ninguna fuente del plugin vuelva a contener `Insert…IntoTimeline`, y el
  instalador ahora **poda** los módulos que el repositorio ya no tiene: el archivo retirado seguía
  instalado en ProgramData, sin llamantes pero con sus inserciones dentro.

### Seguridad

- **Control de navegación del renderer.** No había ninguno, y esto importa más de lo que parece: el
  preload se vuelve a ejecutar en cada navegación del mismo `webContents`, así que navegar a un sitio
  ajeno no habría mostrado sólo contenido ajeno, le habría entregado el puente IPC completo. Ahora
  `will-navigate` y `will-frame-navigate` sólo admiten la interfaz propia —el `index.html` concreto,
  no cualquier `file:`—, abrir ventanas se deniega siempre y no se puede adjuntar un `webview`.
- **CSP con `base-uri 'none'` y `form-action 'none'`**, que no heredan de `default-src`: sin
  declararlas, un `<base>` inyectado podía redirigir cada URL relativa de la página. Y `media-src`
  deja de admitir `file:`, que permitía cargar cualquier archivo del disco como si fuera del
  proyecto.
- **El SBOM y los avisos de terceros se generan del árbol real de producción** (`pnpm legal`), no de
  una lista escrita a mano que se quede atrás. Son 48 componentes, ninguno con copyleft fuerte, y
  una prueba falla si aparece GPL o AGPL.
- **El sidecar de FFmpeg se compila sin protocolos de red**: yt-dlp hace las descargas y FFmpeg sólo
  toca archivos locales, así que cerrar la red le quita superficie de ataque al procesar un archivo
  que no es de fiar.
- **La salida de error de los procesos se acota a los últimos 800 caracteres.** FFmpeg puede escribir
  megabytes en `stderr` con un archivo roto, y ese texto acababa entero en la interfaz y en el
  registro.
- **El banco de pruebas del plugin escribía en tus datos reales.** Dejaba un descubrimiento falso en
  `%APPDATA%\Sincro Studio` y el plugin instalado te anunciaba después un «cierre inesperado» que
  nunca había ocurrido: el aviso que veías lo había fabricado la propia suite.
- **Riesgo residual declarado y no disimulado:** la validación de un enlace se aplica a la URL que
  escribes; lo que yt-dlp resuelve y descarga después no pasa por el mismo filtro. La mitigación de
  hoy es que corre con `--ignore-config`, sin lista de reproducción y con tope de 2 GB.
- **Los workers ya no reciben credenciales ni salen a internet.** Antes cada trabajo consultaba a
  Hugging Face, y con eso le avisaba a un tercero de qué modelo se usaba en este equipo, en un
  producto que se vende como local. El token de Hugging Face sólo sirve ya para descargar desde
  Configuración › Modelos.

## [0.0.1] — 2026-08-01

Línea base del repositorio, etiquetada `baseline-0.0.1`. **No es una distribución**: el lanzador de
la raíz depende del árbol del repositorio y en esa fecha no existía instalador.

### Añadido

- Aplicación de escritorio Windows en Electron + React + TypeScript, con la ruta local Silero VAD →
  Cohere Transcribe → Qwen3 Forced Aligner y Azure Speech Batch como opción con credenciales
  propias.
- Cola SQLite reanudable, trabajos largos por bloques, archivos locales, enlaces y grabación,
  selección de pista y canal, traducción local, exportación no destructiva y estudio de revisión.
- Integraciones delgadas para DaVinci Resolve y Premiere, CLI interna y la documentación de
  traspaso.
