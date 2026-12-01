# Sincro Studio — guía principal para Claude

Este archivo es la puerta de entrada para continuar Sincro Studio desde Claude u otro agente de desarrollo. La documentación refleja el repositorio auditado el **1 de agosto de 2026**.

## Orden de autoridad

Cuando dos documentos difieran, aplicar este orden:

1. La petición más reciente del usuario.
2. `PLAN_PIPELINE_PROGRAMA_SRT.md`, especificación de producto principal.
3. `docs/PROJECT_HANDOFF.md`, verdad del estado implementado.
4. `docs/STATUS_AND_BACKLOG.md`, trabajo pendiente y prioridades.
5. `docs/ARCHITECTURE.md` y `docs/DECISION_LOG.md`, contratos y decisiones técnicas.
6. `docs/PRODUCT_STRATEGY.md`, dirección comercial y prioridades de producto.
7. Los documentos específicos dentro de `docs/`.
8. El código y las pruebas deciden qué funciona realmente cuando un texto histórico quedó desactualizado.

El blueprint describe el objetivo. No asumir que todo lo escrito allí ya existe. `PRODUCT_STRATEGY.md` describe hacia dónde se vende: ninguna afirmación comercial suya implica que la función esté implementada.

## Lectura obligatoria antes de cambiar código

1. Este archivo completo.
2. `PLAN_PIPELINE_PROGRAMA_SRT.md`.
3. `docs/PROJECT_HANDOFF.md`.
4. `docs/STATUS_AND_BACKLOG.md`.
5. La sección correspondiente de `docs/ARCHITECTURE.md`.
6. `docs/TESTING_AND_VALIDATION.md` y los tests relacionados con el cambio.

Índice completo: `docs/DOCUMENTATION_INDEX.md`.

## Resumen del estado

- Aplicación de escritorio Windows en Electron + React + TypeScript.
- Ruta local funcional: Silero VAD en CPU → Cohere Transcribe en GPU → descarga de Cohere → Qwen3 Forced Aligner en GPU → compositor común.
- Azure Speech Batch está implementado como opción conectable con credenciales propias, pero no cuenta con una validación end-to-end pagada y repetible en este repositorio.
- Cola SQLite, trabajos largos por bloques reanudables, archivos locales/enlaces/grabación, pistas y canales, traducción local, exportación y estudio de revisión ya existen.
- **El instalador pone el plugin de Resolve solo** desde el 28 de agosto de 2026 (D-098): abrir el panel dentro de Resolve arranca el motor sin haber abierto nunca la aplicación. No pide administrador —Resolve crea su carpeta de plugins con `Everyone: FullControl`, medido— y en un equipo sin Resolve no se ejecuta nada. El botón de Configuración sigue existiendo para quien instale Resolve después.
- Integraciones delgadas para DaVinci Resolve y Premiere existen. En Resolve los cues **se colocan**, y como la API no deja elegir el fotograma caen al final: cuando pasa, el plugin **clona la timeline con ellos en su sitio** y deja la original intacta de respaldo. El panel arranca **sólo el motor** de la aplicación —sin ventana, icono en la bandeja, se apaga al cerrarse Resolve—. En Premiere sigue siendo importar al bin.
- **El rediseño está aplicado y probado con el motor real** (29 de noviembre de 2026, D-100 a D-105; el panel, visto dentro de Resolve Studio): la pantalla principal es el Inicio —la cola agrupada por estado, con «Ahora mismo» arriba— y el asistente vive en «Nuevo proyecto»; el estudio tiene los instrumentos a la izquierda, oscuros en los dos temas, y la hoja de subtítulos a la derecha con el tema; el panel de Resolve tiene tres momentos —antes, mientras corre, terminado—, traduce y se puede detener (contrato 5 del puente). Lo que se pinta con datos del avance —tiempo restante, bloque, velocidad, memoria, bloques guardados— sale de D-100 y **calla cuando el dato no llega**; la memoria es la de la tarjeta entera, porque en Windows la del proceso no se puede leer (D-104).
- Hay un lanzador `Sincro Studio.exe` en la raíz, pero **no es un instalador ni un ejecutable autónomo**. Depende de `dist`, `node_modules`, Electron y el entorno Python dentro del repositorio.
- **Sí hay instalador**: `pnpm package` produce un NSIS de 113 MB. La aplicación instalada descarga su propio motor local desde Configuración › Modelos, y esa instalación está **medida de verdad** (`pnpm verify:engine`, 21 de agosto de 2026): 3,80 GB, variante `cu130`, `torch.cuda.is_available()` en `True`. **Sin firmar todavía.**
- **Una instalación puede transcribir desde el 23 de agosto de 2026, y antes no** (D-079, D-080): el intérprete y el `worker.py` se resolvían contra `process.cwd()`, y el modelo de transcripción es un repositorio restringido de Hugging Face sin ningún sitio en la interfaz donde poner el token. Los tres arreglados y verificados con `pnpm verify:installed`. **Corrección del 26 de noviembre de 2026 (D-099): esa verificación tomaba prestada la caché de desarrollo con su token dentro, y sin él una instalación seguía sin poder transcribir** —Hugging Face contestaba «gated repo» al cargar Cohere aunque los pesos estuvieran en disco—. Queda arreglado por D-099, pero **sólo en un instalador construido después**: el de antes falla en cualquier equipo que no sea éste. **El primero construido después es `0.1.0`** (29 de noviembre de 2026), adjunto a la release `v0.1.0` del repositorio privado de archivo (`sincro-studio-archivo`, D-108); un instalador que diga `0.0.1` es de antes. **La vigente es `0.2.0`** (mismo día, release `v0.2.0`): trae el rediseño, y su plugin de Resolve exige la aplicación 0.2.0. **El primer arranque de un equipo nuevo pide unos 10 GB de descarga**: 3,8 GB de motor y ~6 GB de modelos obligatorios.
- **Los workers cargan los modelos del disco, sin red y sin credenciales** (D-099, 26 de noviembre de 2026). Antes consultaban Hugging Face en cada carga, y un token de sesión caducado tumbó los cinco modelos a la vez, públicos incluidos. Un modelo ausente ya no se descarga a escondidas dentro del trabajo: el trabajo no arranca y dice cuál descargar, también para traducir con Azure. Usar siempre un token **de lectura**; el del inicio de sesión con el navegador caduca a los 30 días.
- **El traductor local es Hy-MT3** (30 de noviembre de 2026, D-106): `tencent/Hy-MT3-7B` en 4 bits para calidad y `tencent/Hy-MT3-1.8B` para el rápido, elegidos midiendo los cuatro Hy-MT sobre 139 cues reales. El backend se sigue llamando `hy-mt2` (nombra el formato del pedido) y se le mandan los mismos 33 idiomas de antes. Al medir salió que **del 26 al 30 de noviembre el automático tradujo siempre con el 1.8B**: `locate_on_disk` tomaba por ausente un modelo al que sólo le faltaban la ficha y `train/`. Lo que D-104 y D-105 atribuían al 7B lo hizo el 1.8B. La 0.2.0 sigue con Hy-MT2.
- **No hay versión de Mac todavía.** MAC-0 está completo —contrato `cuda/mps/cpu`, nada consulta `nvidia-smi` fuera de `packages/platform-core`, la interfaz no ofrece un motor incompatible— pero nada se ha ejecutado en hardware Apple. Nunca describirlo como una versión disponible ni parcial.
- La dirección comercial apunta a Mac nativo y todo local, pero ese titular está condicionado a la puerta MAC-2. Ver `docs/PRODUCT_STRATEGY.md`.
- La fase de producción sigue pendiente: instalador firmado, runtimes incluidos, gestor de modelos, actualización, desinstalación, pruebas de instalación limpia y beta.
- **El repositorio es público en GitHub, con licencia MIT, desde el 1 de diciembre de 2026** (D-108). Antes se reescribió el historial —el correo de los commits pasó a la dirección noreply de GitHub y dos nombres de personas reales usados en pruebas se cambiaron por inventados—, así que **los hashes anteriores a esa fecha ya no existen**; el historial original sigue, privado, en `AndrewCis/sincro-studio-archivo`. Al ser público, en un commit no entran correos, rutas con el nombre de nadie, ni material o nombres de clientes.
- El repositorio Git tiene línea base: commit inicial etiquetado `baseline-0.0.1` con la suite en verde. Para volver a ese punto: `git checkout baseline-0.0.1`.

## Invariantes que no se deben romper

1. No modificar nada dentro de `G:\Claude\Downloaders`. Es sólo referencia de lógica reutilizable.
2. Nunca recodificar audio o video del medio original durante la transcripción. Para procesar se extrae una copia PCM; para integrar subtítulos se copian los streams A/V.
3. No cargar transcripción, alineación y traducción simultáneamente en el acelerador.
4. El compositor de subtítulos debe ser el mismo para Azure y local.
5. Cambiar caracteres por línea o líneas por cue sólo recompone datos normalizados; no repite la transcripción ni genera coste.
6. No usar un LLM para reescribir automáticamente la transcripción. Una traducción solicitada sí es una operación separada y el original se conserva.
7. No sobrescribir el medio fuente ni una exportación existente.
8. No exponer claves, SAS, tokens, credenciales o rutas con el nombre del usuario al renderer, diagnósticos o logs.
9. Procesar un único trabajo pesado de GPU a la vez.
10. Conservar checkpoints válidos al cancelar, cerrar o reintentar.
11. La interfaz principal debe mantener lo avanzado en Configuración o menús plegables; los plugins NLE deben seguir compactos.
12. No automatizar el mouse para insertar subtítulos en un NLE. Sólo usar APIs documentadas y dejar claros sus límites.
13. Sólo `packages/platform-core` y `workers/shared/devices.py` pueden observar el hardware. Ningún componente nuevo debe llamar a `nvidia-smi` ni asumir CUDA, y la CPU nunca se ofrece como motor local.
14. Ningún nombre de modelo concreto fuera de `workers/local-asr/worker.py` y `TRANSCRIPTION_MODEL_CATALOG`. El umbral de memoria y el tamaño de fragmento son parámetros del motor, no constantes. **La precisión también**, y su umbral depende de ella: ver D-040. Y el requisito de memoria no es el pico medido — confundirlos produce falsos negativos que impiden arrancar trabajos que funcionan.

## Reglas de trabajo para Claude

- Revisar `git status` antes de editar. El árbol puede contener trabajo del usuario.
- No borrar cachés, modelos, artefactos, colas o credenciales sin autorización explícita.
- No crear consumo de Azure ni ejecutar pruebas pagadas sin autorización explícita del usuario.
- No hacer commits, publicar, instalar plugins globales ni modificar `G:\Claude\Downloaders` salvo petición expresa.
- Escribir archivos de texto en UTF-8. Evitar introducir mojibake; `docs/URL_AND_TEXT_OUTPUT.md` tuvo este problema históricamente.
- Añadir o actualizar pruebas para cada corrección funcional.
- Ejecutar, como mínimo, `pnpm check`, `pnpm test`, `pnpm test:python` y `pnpm build` antes de declarar un cambio terminado.
- Si cambia una función, actualizar `docs/PROJECT_HANDOFF.md` y su fila en `docs/STATUS_AND_BACKLOG.md`.
- Si cambia un contrato o una decisión, actualizar `docs/ARCHITECTURE.md` o `docs/DECISION_LOG.md`.
- Distinguir siempre entre: implementado, probado automáticamente, probado con material real y listo para producción.

## Comandos esenciales

Requisitos actuales de desarrollo: Windows, Node.js 22+, pnpm 10.12.4, Python 3.12, FFmpeg/ffprobe, CUDA y GPU NVIDIA para el motor local.

```powershell
cd G:\Claude\SincroStudio
pnpm install
./scripts/setup-local-worker.ps1
./scripts/hf-login.ps1
pnpm preflight
pnpm desktop:dev
```

Verificación completa:

```powershell
pnpm check
pnpm lint
pnpm test
pnpm test:python
pnpm build
```

`pnpm lint` **no es un linter**: comprueba las reglas escritas de este archivo —UTF-8 sin mojibake,
finales de línea, ninguna prueba sin registrar en el script `test`, el anillo de foco de D-092— y no
instala nada. Corre en cien milisegundos y encontró seis cosas reales el día que se escribió.

Las comprobaciones caras, que no viven en la suite porque tardan, bajan gigas o necesitan la GPU:

```powershell
pnpm verify:package     # sobre el paquete construido
pnpm verify:engine      # instala el motor de verdad en una carpeta temporal (~3,8 GB)
pnpm verify:installed   # transcribe con la disposición de una instalación, no la del repositorio
pnpm verify:glossary    # traduce con y sin glosario y compara: ¿se respetan los términos?
```

`verify:installed` existe porque **toda la suite corre desde el repositorio**, y hay una clase de fallo que sólo aparece cuando el directorio de trabajo no es el proyecto. Costó que la aplicación instalada no pudiera transcribir en absoluto sin que ninguna prueba se enterara (D-079).

`verify:glossary` existe por la misma razón vista desde otro lado: la suite traduce con un worker falso, así que nada que ocurra al cargar un modelo de verdad se ve. Su primera ejecución destapó que el perfil de compatibilidad llevaba tiempo sin poder arrancar (D-087).

Abrir la compilación de desarrollo:

```powershell
pnpm desktop:start
```

El lanzador en la raíz sólo funciona después de compilar y mientras permanezca junto al repositorio:

```text
G:\Claude\SincroStudio\Sincro Studio.exe
```

## Rutas de datos en Windows

```text
%APPDATA%\Sincro Studio\sincro-studio.sqlite   Cola persistente
%APPDATA%\Sincro Studio\jobs\                 Checkpoints reanudables
%APPDATA%\Sincro Studio\artifacts\            Artefactos internos por trabajo
%APPDATA%\Sincro Studio\recordings\           Grabaciones temporales/finalizadas
%APPDATA%\Sincro Studio\link-cache\           Descargas temporales de enlaces
%APPDATA%\Sincro Studio\studio-cache\         Formas de onda y cortes de plano (shots-<huella>.json)
%APPDATA%\Sincro Studio\logs\                 Registro estructurado por trabajo (redactado)
%APPDATA%\Sincro Studio\nle-bridge.json       Descubrimiento del puente NLE
%APPDATA%\Sincro Studio\logs\resolve-plugin.log  Registro del plugin de Resolve (redactado)
ProgramData\...Workflow Integration Plugins\com.sincrostudio.resolve\engine.json  Ruta del lanzador para arrancar el motor sin ventana
%APPDATA%\Sincro Studio\azure-settings.bin     Configuración Azure no secreta/cifrada alternativa
%APPDATA%\Sincro Studio\qc-profiles.json      Perfiles de control de calidad propios y el seleccionado
%APPDATA%\Sincro Studio\retention.json         Política de caducidad automática; apagada de fábrica
Documentos\Sincro Studio\Subtítulos\           Destino predeterminado de exportación
Documentos\...\<medio>.sincro-proyecto.json    Ediciones manuales, cues revisados y versiones (D-088, D-094)
workers\local-asr\.cache\huggingface\         Modelos locales; ignorados por Git
```

Los secretos Azure de Windows se almacenan en Credential Manager bajo `SincroStudio.AzureSpeech`.

## Variables de entorno reconocidas

- `SINCRO_PYTHON`: Python del worker; normalmente `.venv\Scripts\python.exe`.
- `SINCRO_FFMPEG` / `SINCRO_FFPROBE`: binarios multimedia alternativos.
- `SINCRO_YTDLP`: ejecutable yt-dlp alternativo.
- `SINCRO_NODE`: runtime Node alternativo usado para yt-dlp cuando aplique.
- `SINCRO_REPO_ROOT`: raíz resuelta por Electron.
- `SINCRO_UI_URL`: URL de Vite en desarrollo.
- `HF_TOKEN`: sólo lo mira `pnpm preflight`. La aplicación descarga con el token de Configuración › Modelos y **los workers no lo reciben** (D-099).
- `HF_HUB_OFFLINE` / `TRANSFORMERS_OFFLINE`: los pone `workerEnvironment()` a `1` en todo worker. No es configuración: quitarlos devuelve los fallos de D-099.
- `HF_HOME`: caché compartida de Hugging Face.
- Variables `AZURE_SPEECH_*`: ruta CLI/benchmark; la aplicación de escritorio usa Configuración y almacenamiento seguro.

No guardar secretos reales en `.env` versionado.

## Siguiente trabajo recomendado

La secuencia recomendada está en `docs/STATUS_AND_BACKLOG.md`. Antes de añadir más funciones de interfaz:

~~1. Crear un commit base verificable.~~ Hecho: `baseline-0.0.1`.  
~~2. Completar MAC-0.~~ Hecho el 1 de agosto de 2026.

1. Resolver P0-08, la licencia comercial de los modelos. Es lectura y decisión, bloquea el precio y puede avanzar en paralelo.
2. Convertir el lanzador en un instalador autónomo reproducible y reutilizable por plataforma.
3. Implementar preflight de disco/modelos y gestor de descargas/caché.
4. Ejecutar un spike MAC-1 cuando haya un Mac Apple Silicon disponible.
5. Completar la matriz real de 2/10/60/90 minutos, recuperación, OOM y Azure.
6. Probar el producto en instalaciones limpias sin Node, Python o FFmpeg preinstalados.
