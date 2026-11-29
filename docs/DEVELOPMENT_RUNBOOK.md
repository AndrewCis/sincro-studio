# Manual de desarrollo y operación

Auditado: **1 de agosto de 2026**. Los comandos suponen PowerShell y raíz `G:\Claude\SincroStudio`.

## 1. Requisitos del entorno de desarrollo

- Windows 10/11 x64.
- Node.js 22 o posterior.
- pnpm 10.12.4.
- Python 3.12.
- Driver NVIDIA compatible y GPU CUDA para ASR/traducción local.
- Conexión a internet para instalar dependencias y descargar modelos.
- Cuenta Hugging Face con acceso aceptado a `CohereLabs/cohere-transcribe-03-2026`.
- Para Azure: recurso Speech, credencial y contenedor privado con SAS; sólo si se probará ese motor.

FFmpeg y ffprobe pueden resolverse desde paquetes npm o PATH en desarrollo. La distribución futura debe incluir sidecars conocidos.

## 2. Primer arranque desde código

```powershell
Set-Location -LiteralPath 'G:\Claude\SincroStudio'
pnpm install
powershell -ExecutionPolicy Bypass -File .\scripts\setup-local-worker.ps1
```

El setup crea `.venv`, instala las dependencias de `workers/local-asr/requirements.txt` y fuerza PyTorch/torchaudio 2.10 con el índice CUDA 13.0. Al final debe imprimir versión de torch y nombre de GPU.

Definir las rutas de la sesión:

```powershell
$env:SINCRO_PYTHON = 'G:\Claude\SincroStudio\.venv\Scripts\python.exe'
$env:HF_HOME = 'G:\Claude\SincroStudio\workers\local-asr\.cache\huggingface'
```

Autenticar Hugging Face:

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\hf-login.ps1
```

Antes, aceptar en el navegador las condiciones del modelo Cohere. Usar un token de lectura y no guardarlo como credencial Git. Nunca pegar el token en un chat, issue o archivo versionado.

**Un token de lectura, no el inicio de sesión con el navegador.** Ése deja un token de sesión (`hf_oauth_…`) que caduca a los 30 días y que, vencido, Hugging Face rechaza **incluso en los modelos públicos**. El 26 de noviembre de 2026 tumbó los cinco modelos a la vez (D-099).

**Desde D-099 los workers no leen este token**: se lanzan sin red y cargan los modelos del disco. Lo que guarda `hf-login.ps1` sólo lo usa el CLI `hf`. Para descargar los modelos en un equipo de desarrollo nuevo, usar **Configuración › Modelos** en la aplicación, con el token pegado allí, como haría una instalación: el primer trabajo ya no los baja por su cuenta.

Comprobar el entorno:

```powershell
pnpm preflight
```

## 3. Ejecutar la aplicación

### Desarrollo con recarga

```powershell
pnpm desktop:dev
```

Inicia Vite, espera `http://127.0.0.1:5173`, compila TypeScript y abre Electron.

### Build local

```powershell
pnpm desktop:start
```

Ejecuta `pnpm build` y abre `dist/apps/desktop/src/main.js` con el Electron del repositorio.

### Lanzador con icono

```powershell
pnpm build
& 'G:\Claude\SincroStudio\Sincro Studio.exe'
```

El lanzador busca `dist\apps\desktop\src\main.js` y `node_modules\.pnpm\...\electron.exe`. No moverlo fuera de la raíz ni enviarlo solo. Para reconstruirlo:

```powershell
pnpm desktop:launcher
```

No denominarlo instalador.

## 4. Verificación obligatoria

```powershell
pnpm check
pnpm test
pnpm test:python
pnpm build
```

En la verificación del 2 de agosto de 2026 pasaron **164 tests TypeScript y 33 Python**. Los conteos de `docs/PHASE_0.md` son históricos. La salida del comando actual es siempre la autoridad.

Qué valida cada comando:

- `check`: tipos estrictos de apps, packages y tests.
- `test`: unidades, integración multimedia, SQLite, contratos, proveedores simulados, traducción, estudio, NLE y E2E sintéticos.
- `test:python`: chunking, idiomas, checkpoints ASR y lógica del traductor.
- `build`: TypeScript emitido y bundle Vite.

La suite ordinaria no descarga/carga todos los modelos ni consume Azure. Las pruebas reales de GPU/servicio se ejecutan por protocolo separado.

## 5. CLI interna

Inspeccionar un medio:

```powershell
pnpm inspect -- 'D:\muestras\clase.mp4'
```

Benchmark local completo:

```powershell
pnpm benchmark -- 'D:\muestras\clase.mp4' --track 0 --chars 42 --output 'artifacts\clase-local'
```

Limitar duración o elegir canal:

```powershell
pnpm benchmark -- 'D:\muestras\clase.mp4' --track 0 --channel 1 --duration 600 --chars 37 --output 'artifacts\clase-canal-2'
```

Recomponer sin GPU:

```powershell
pnpm recompose -- 'artifacts\clase-local\local.normalized.json' --chars 32
```

Demo determinista:

```powershell
pnpm demo
```

Consultar `pnpm <comando> -- --help` o `apps/cli/src/index.ts` antes de asumir flags nuevos.

## 6. Pruebas reales de GPU

Antes:

1. Confirmar autorización del material.
2. Cerrar aplicaciones que usen GPU.
3. Ejecutar `nvidia-smi` y `pnpm preflight`.
4. Guardar salida en una carpeta nueva de `artifacts`.
5. Si se necesita WER/CER, preparar referencia humana; sin referencia registrar `null/no medido`.

Orden de duración recomendado:

1. 2 minutos.
2. 10 minutos, tres repeticiones.
3. 60 minutos.
4. 90 minutos.

Registrar:

- versión de app/commit;
- medio, pista, canal, locale y rango;
- hardware/driver;
- VAD, modelos y configuración;
- tiempo por etapa y total;
- pico VRAM;
- fragmentos recuperados;
- WER/CER, puntuación, desviación temporal, palabras fuera de VAD y avisos.

No usar un video privado como fixture versionada. Guardar sólo métricas autorizadas o referencias anonimizadas.

## 7. Azure

### Desde la aplicación

1. Abrir Configuración → Azure Speech.
2. Elegir API key o cuenta Microsoft.
3. Configurar región/endpoint y SAS.
4. Establecer tarifa estimada por hora.
5. Guardar y probar/conectar.
6. Azure se habilita sólo si el estado público queda conectado.

Ver `AZURE_SETUP.md` para requisitos de Entra y permisos SAS.

### Desde CLI

La CLI reconoce `AZURE_SPEECH_KEY`, `AZURE_SPEECH_REGION`/`AZURE_SPEECH_ENDPOINT`, `AZURE_SPEECH_CONTAINER_SAS_URL` o `AZURE_SPEECH_CONTENT_URL`.

No colocar valores en `.env` versionado. Preferir variables de una única sesión o prompts seguros.

`scripts/run-phase0-azure.ps1` fue creado para este equipo y contiene rutas absolutas del runtime de Codex. No es portable. Antes de reutilizarlo en otra máquina, reemplazar esa resolución por `pnpm`/Node del entorno; nunca copiar las rutas de usuario como solución permanente.

Toda prueba Azure puede generar coste. Pedir autorización antes de crear trabajos reales.

## 7.0 Empaquetado

```powershell
pnpm package
```

Produce `dist-installer\Sincro Studio Setup 0.0.1.exe` con electron-builder y NSIS.

**Requiere `pnpm` en el `PATH`.** electron-builder lo detecta por `pnpm-lock.yaml` y lo invoca para leer el árbol de dependencias; si no lo encuentra, el build muere con `No JSON content found in output`, un mensaje que no apunta al problema real.

El instalador **no incluye el runtime de Python**: con `torch` serían 3,5 GB y convertirían 113 MB en casi 4. Se descarga después de instalar, como los modelos. Una instalación limpia abre y funciona por Azure; la ruta local necesita esa descarga.

Antes de publicar un paquete conviene comprobar qué contiene:

```powershell
Get-ChildItem dist-installer\win-unpacked -Recurse -Filter *.exe | Select-Object FullName
```

Ningún binario de `ffmpeg-static` debe aparecer: es GPL-3.0 y no puede distribuirse (D-025). `files` en `electron-builder.yml` es una lista de inclusión precisamente para que una dependencia nueva no se cuele sola.

## 7.0.1 Comprobar el paquete

```powershell
pnpm verify:package
```

Veinte comprobaciones sobre `dist-installer\win-unpacked`: que no arrastra nada del entorno de desarrollo, que los binarios son distribuibles, y que en un equipo sin Python ni modelos resuelve sus rutas donde debe y explica qué falta. Arranca además la aplicación con `SINCRO_*` y `HF_HOME` borradas, que es donde se notaría una dependencia oculta del repositorio.

**No sustituye a una VM limpia.** El informe termina listando lo que queda fuera: el recorrido visual, la instalación y desinstalación con NSIS, y SmartScreen sobre un ejecutable sin firmar.

## 7.0.2 Instalar el motor de verdad

```powershell
pnpm verify:engine
```

Instala el motor local completo —CPython autónomo, dependencias del worker y la variante de PyTorch de la tarjeta— **en una carpeta temporal**, y se niega a apuntar a cualquier ruta dentro del repositorio: la instalación borra su destino, y en desarrollo ese destino sería el `.venv` (D-077). Unos 3,8 GB y varios minutos.

Termina preguntándole a PyTorch si ve la tarjeta, que es lo único que distingue un motor local de verdad de uno que instaló la variante de CPU en silencio y tardará horas:

```text
torch: 2.10.0+cu130 13.0 True
Total 3 min 33 s, 3.80 GB en disco.
```

Con `--solo-runtime` se queda en los 46 MB del intérprete, que basta para comprobar el checksum, la extracción y dónde aparece `python.exe`. La carpeta se conserva al terminar —el script imprime cómo borrarla— porque lo interesante suele ser mirar dentro.

## 7.0.3 ¿Puede transcribir una instalación?

```powershell
pnpm verify:installed
```

Necesita las dos anteriores hechas: el paquete construido y el motor instalado en la carpeta temporal. Arma la disposición de una instalación —`resources` en el paquete, datos aparte, el intérprete **descargado**, el `worker.py` de dentro del paquete— y ejecuta un trabajo completo. Se rechaza sola si el intérprete que encuentra sale del repositorio, porque entonces no estaría probando nada.

Existe porque toda la suite corre desde el repositorio y hay una clase de fallo que sólo aparece cuando `process.cwd()` no es el proyecto. Costó que la aplicación instalada no pudiera transcribir en absoluto, durante meses, sin que ninguna prueba se enterara (D-079).

## 7.1 Sidecar de FFmpeg

El FFmpeg de desarrollo (`ffmpeg-static`) es una compilación GPL-3.0 y **no puede distribuirse** con el producto (D-025). Para empaquetar hace falta una compilación LGPL propia.

Verificar en cualquier momento qué binario se está usando y si sirve para distribuir:

```powershell
pnpm ffmpeg:verify
```

Comprueba dos cosas independientes: la licencia, leyendo la línea `configuration:` del propio binario, y las capacidades que el código invoca de verdad —muxers, codificadores, filtros y demuxers—. Una compilación demasiado recortada pasaría la prueba de licencia y luego rompería la exportación de un usuario.

Compilar el sidecar en Windows:

```powershell
pnpm ffmpeg:build
```

Requiere MSYS2 instalado; el script no lo instala por su cuenta porque es una dependencia de sistema. Compila una etiqueta fija de FFmpeg sin `--enable-gpl`, `--enable-version3` ni `--enable-nonfree`, conserva todos los demuxers y decodificadores —el usuario importa material arbitrario— y recorta los codificadores a los seis que el producto usa. También desactiva la red: yt-dlp se encarga de las descargas y FFmpeg sólo toca archivos locales.

El resultado va a `sidecars/ffmpeg/win32-x64/`, que `resolveMediaBinary` prioriza sobre los paquetes de desarrollo. El script verifica el binario al terminar y falla si no pasa.

El instalador debe incluir el texto de la LGPL y la atribución; el build ya copia `COPYING.LGPLv2.1` junto al binario.

## 8. Plugins NLE

### Resolve Studio

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\install-resolve-plugin.ps1
```

Requisitos:

- Resolve Studio con Workflow Integrations y SDK instalados.
- `WorkflowIntegration.node` en la ruta del ejemplo oficial.
- permisos para escribir en `C:\ProgramData\Blackmagic Design\...`.

Después reiniciar Resolve y abrir Workspace → Workflow Integrations → Sincro Studio. La aplicación de escritorio debe estar abierta para que exista el bridge.

El script copia archivos a una instalación global. Ejecutarlo sólo cuando el usuario autorice instalar/actualizar el plugin.

### Premiere Pro

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\prepare-premiere-plugin.ps1
```

Crea `artifacts\plugins\com.sincrostudio.premiere`. Para cargarlo se necesita Premiere 25.6+ y UXP Developer Tool 2.2+. En el equipo auditado esa herramienta no estaba instalada; no afirmar validación dentro de Premiere hasta ejecutar el protocolo real.

## 8.1 Modelos

Ver estado, espacio y qué falta:

```powershell
pnpm models
```

Reparar un modelo con restos de una descarga interrumpida, o eliminarlo por completo:

```powershell
pnpm models -- --repair translation-compatibility
pnpm models -- --remove translation-quality --confirm
```

Sin `--confirm` el comando enseña el plan y no toca nada. La reparación conserva los archivos sanos, así que arreglar un modelo de 15 GB al que le falta una parte cuesta esa parte y no los 15 GB.

## 9. Datos y limpieza

Datos de usuario:

```text
%APPDATA%\Sincro Studio\
Documentos\Sincro Studio\Subtítulos\
```

Datos del entorno de desarrollo:

```text
node_modules\
dist\
.venv\
workers\local-asr\.cache\huggingface\
artifacts\
```

No borrar recursivamente ninguna de estas rutas durante una corrección ordinaria. En especial:

- `jobs` contiene checkpoints que evitan repetir horas o coste Azure;
- `sincro-studio.sqlite` contiene la cola;
- `artifacts` de AppData contiene normalizados reabribles;
- Credential Manager contiene configuración Azure;
- la caché Hugging Face puede ocupar varios GB y tardar en recuperarse.

Para investigar, copiar/exportar diagnóstico antes de limpiar. Si una limpieza es necesaria, resolver la ruta absoluta exacta, explicar qué se perderá y pedir autorización.

## 10. Diagnóstico

Desde Configuración → General → Informe de diagnóstico se genera un JSON redactado. Incluye runtimes, sistema, estado público, conteos de cola y último error, pero no audio/transcripciones/cola/secretos.

Para errores de worker, revisar también:

- detalle visible de la etapa;
- `run.json`, `benchmark.json` y `*.qa.json` del artefacto;
- consola de Electron;
- stderr del worker, que el provider resume al final del error.

No pedir al usuario que comparta claves, SAS, token HF o URL con query.

## 11. Solución de problemas

### La aplicación no arranca y el error nombra un paquete que no encuentra

Síntoma real, visto el 10 de agosto de 2026: la ventana no abre y salta
`Error: Cannot find package '...@azure/core-util/index.js' imported from @azure/identity`.

**No es un problema de código**, y la suite no lo detecta: las pruebas no importan `@azure/identity`
por su ruta ESM, así que 266 pruebas pueden estar en verde con la aplicación incapaz de abrir. Sólo
aparece arrancándola.

La causa fue un paquete **vaciado dentro del almacén de pnpm**: la carpeta existía sin un solo
archivo dentro. Eso importa porque `pnpm install` la da por buena —comprueba si existe, no si tiene
contenido— y responde «Done» sin arreglar nada.

Para localizarlo y repararlo:

```bash
find node_modules/.pnpm -mindepth 3 -maxdepth 4 -type d -empty
```

Borrar las carpetas que salgan y volver a ejecutar `pnpm install`, que entonces sí las baja.

### Nunca borrar un worktree que tenga un junction a `node_modules`

Así se vació el almacén en el caso anterior, y conviene entenderlo porque el mecanismo es silencioso.

Para que un agente trabaje aislado en un `git worktree` hace falta que alcance las dependencias, y la
forma barata en Windows es un junction:

```bash
cmd //c "mklink /J node_modules G:\Claude\SincroStudio
ode_modules"
```

El problema es el borrado: **`git worktree remove --force` atraviesa el junction y vacía el
destino**, es decir el `node_modules` del repositorio de verdad. No avisa, y como se detiene al
primer error deja el estropicio a medias, que es lo que lo vuelve difícil de ver.

El orden correcto es quitar primero el enlace y sólo después el worktree. En PowerShell, la API que
borra el punto de reanálisis y **falla** si resultara ser un directorio real:

```powershell
[System.IO.Directory]::Delete("<worktree>
ode_modules", $false)
```

Conviene comprobar antes y después que un paquete cualquiera del almacén sigue teniendo archivos.

### Ventana blanca o vacía

1. Usar `pnpm desktop:start` para recompilar y abrir.
2. Confirmar que existe `apps\ui\dist\index.html` y `dist\apps\desktop\src\main.js`.
3. Leer la terminal de Electron: main registra `did-fail-load`, `render-process-gone` y la comprobación de IPC.
4. Si se usa `desktop:dev`, comprobar que Vite escucha en 127.0.0.1:5173.

### El lanzador dice que no existe la compilación

Ejecutar `pnpm install` y `pnpm build`. El lanzador no contiene Electron ni el bundle.

### Hugging Face devuelve 401/403

Desde D-099 esto sólo puede pasar **al descargar** desde Configuración › Modelos: los trabajos ya no hablan con Hugging Face.

- Aceptar el acceso al modelo Cohere con la misma cuenta.
- Pegar un token **de lectura** en Configuración › Modelos. Uno de sesión (`hf_oauth_…`) caduca a los 30 días; la aplicación lo rechaza al pegarlo.
- Si ya había uno guardado, puede haber caducado o haberse revocado: crear otro en huggingface.co/settings/tokens.
- No poner el token en el repositorio.

### Un trabajo dice que falta un modelo

Es `model_not_downloaded` (D-099). Los workers cargan sin red, así que un modelo que no está en disco ya no se baja solo dentro del trabajo: descargarlo en Configuración › Modelos. Con traducción, el trabajo lo dice **antes de empezar**, también si la transcripción es de Azure.

### No hay suficiente VRAM

- Cerrar editores/video/navegadores que usen CUDA.
- Ejecutar `nvidia-smi`.
- Se requieren al menos 5.900 MiB libres para iniciar ASR local. La cifra sale de medir: el pico máximo sobre 189 minutos de material real fue 5.854 MiB, y el umbral anterior de 4.800 habría dejado arrancar un trabajo condenado a morir por falta de memoria.
- También se comprueba la RAM del sistema, no sólo la de la GPU: hacen falta 3.500 MiB libres. Una ejecución real murió por memoria del host con la VRAM a un cuarto de su capacidad.
- Para traducción, usar perfil rápido si auto no puede seleccionar 7B.
- **Buscar una instancia huérfana de la propia aplicación.** Un Electron cuyo proceso padre ya no existe sigue reteniendo memoria de la GPU sin que nadie lo esté usando. Pasa al matar el lanzador con un `timeout` o desde un script, porque el árbol de Electron sobrevive al padre:

  ```powershell
  Get-CimInstance Win32_Process -Filter "Name='electron.exe'" | Select-Object ProcessId, ParentProcessId
  ```

  Si el padre no aparece en `Get-Process`, es huérfana y se puede cerrar.
- Ojo con los `msedgewebview2`: WhatsApp, Teams y otras aplicaciones de escritorio abren varios cada una y ninguno se ve como «navegador».
- Ante un OOM de VRAM **al transcribir**, el worker reduce el tamaño de fragmento y reintenta solo, siguiendo una escalera finita. Si la agota, falla con `gpu_memory_exhausted` enumerando los tamaños reales que se probaron.
- Ante un OOM de VRAM **al alinear**, el fragmento no se reduce: la transcripción de ese bloque ya está completa y reducir la tiraría entera. El alineador se reintenta solo y, si no cabe, el trabajo se detiene con `alignment_memory_exhausted`. Reanudarlo repite sólo la alineación, no la transcripción.
- Un OOM de RAM del sistema (`host_memory_exhausted`) no reintenta nada: reducir el fragmento no devuelve RAM del equipo porque el fragmento se procesa en la GPU. Cerrar aplicaciones y revisar el archivo de paginación.

### Worker termina con código 3221225477

En Windows corresponde normalmente a una excepción nativa de acceso (`0xC0000005`), no a un error TypeScript. Revisar driver/CUDA, VRAM, versiones torch/transformers, archivo WAV y stderr. Reiniciar el proceso y validar primero un corte corto. Los checkpoints ya escritos deben preservarse.

### “No se pudo configurar la salida WAV” o falla FFmpeg

- Confirmar que el directorio es escribible y tiene espacio.
- Probar `pnpm inspect` con la fuente.
- Confirmar `SINCRO_FFMPEG`/`SINCRO_FFPROBE` o paquetes estáticos.
- Revisar que pista/canal aún existan y que el archivo no se haya movido.

### Azure no se puede seleccionar

Es intencional hasta guardar y verificar conexión. Revisar endpoint/región, credencial, SAS, roles Entra y fecha de expiración. El token Entra debe renovarse tras reiniciar.

### Un enlace es rechazado

Sólo se admite HTTPS público sin credenciales, playlists, redes privadas ni archivos >2 GB. No relajar estas validaciones para saltar restricciones de plataforma.

### El plugin no encuentra Sincro Studio

- Abrir primero la app de escritorio.
- Comprobar `%APPDATA%\Sincro Studio\nle-bridge.json` mientras la app está abierta.
- Confirmar que firewall/seguridad local no bloquea loopback.
- Reiniciar el NLE después de instalar/actualizar el plugin.
- El panel arranca el motor solo (`--nle-engine`, sin ventana, icono en la bandeja) con la ruta que el instalador dejó en el `engine.json` de la carpeta del plugin, en ProgramData junto a `main.js` (no en `%APPDATA%`). Si ese archivo falta o es ilegible, el registro del plugin lo dice y hay que abrir la aplicación a mano: durante días no arrancó porque PowerShell lo escribió con BOM y `JSON.parse` lo rechazaba en silencio (D-052 D1).

### El SRT aparece importado pero no en la timeline

En Resolve **sí** se colocan: `AppendToTimeline` con el SRT crea un TimelineItem por cue, medido sobre Resolve Studio 20.2.1 (la pista pasó de 481 a 497 elementos en una llamada). Lo que la API no permite es **elegir el fotograma** —ignora `recordFrame` y `trackIndex`—, así que los cues caen al final de la timeline; cuando ocurre, el plugin clona la timeline con los cues ya en su sitio y anuncia el clon por su nombre (D-050/D-051). Si no puede confirmar dónde cayeron, no retira nada. En Premiere sigue siendo importar al bin. No sustituir nada de esto con automatización de mouse (invariante 12).

## 12. Añadir una función de forma segura

1. Leer `CLAUDE.md`, blueprint y status.
2. Localizar contrato y pruebas del subsistema.
3. Diseñar cancelación, reanudación, privacidad y outputs antes de UI.
4. Mantener las opciones densas en Configuración/menú.
5. Añadir i18n en nueve idiomas si hay texto nuevo.
6. Añadir tests puros primero; E2E proporcional al riesgo.
7. Ejecutar suite completa.
8. Actualizar handoff, backlog y arquitectura/decisiones si aplica.

## 13. Checklist de release futuro

- [x] Git limpio, commit/tag y versión coherentes. Línea base `baseline-0.0.1`.
- [ ] CI verde y suite GPU/release con evidencia.
- [ ] Dependencias fijadas y SBOM/licencias revisadas.
- [ ] Instalador y binarios firmados.
- [ ] App, Electron, Python y FFmpeg funcionan sin herramientas globales.
- [ ] Descarga/reparación/limpieza de modelos probada.
- [ ] Migración de datos desde la versión anterior.
- [ ] Clean-machine E2E.
- [ ] 60/90 min local y Azure según la matriz autorizada.
- [ ] Reanudación tras cierre/red/OOM/disco comprobada.
- [ ] Privacidad, Credential Manager y diagnóstico verificados.
- [ ] Accesibilidad/idiomas revisados.
- [ ] Resolve/Premiere probados en versiones declaradas.
- [ ] Desinstalación conserva resultados y pregunta por cachés/modelos.
- [ ] Notas de versión y limitaciones honestas publicadas.
