# Sincro Studio — subtítulos locales con precisión por palabra

Aplicación de escritorio para seleccionar una pista de audio, transcribirla en la GPU local y generar un SRT profesional sin recodificar el vídeo ni enviar audio a servicios externos.

La ruta activa es:

**Silero VAD en CPU → Cohere Transcribe en GPU → Qwen3 Forced Aligner en GPU → compositor SRT común.**

Azure Speech permanece como proveedor opcional. Solo se habilita después de conectar y verificar una clave propia o una cuenta Microsoft Entra desde Configuración. No es necesario configurarlo para usar la ruta local.

## Estado actual

- Interfaz React con shell Electron e IPC aislado mediante preload.
- Selector nativo de archivo y selector de pista de audio.
- Transcripción en español, inglés, francés, alemán, italiano, portugués, japonés, coreano y chino mandarín.
- Interfaz localizada en esos nueve idiomas, con idioma de interfaz e idioma de audio configurables por separado.
- Archivos completos de hasta 24 horas, procesados en bloques reanudables de diez minutos.
- Checkpoints por bloque y por fragmento local: al repetir un trabajo interrumpido se conserva lo ya transcrito y alineado.
- Cola persistente en SQLite: conserva orden, ajustes por archivo y resultados; al reiniciar, un elemento interrumpido vuelve a pendiente.
- Traducción local contextual con Hy-MT3 7B/1.8B (Apache 2.0, desde D-106) y respaldo M2M100 para idiomas adicionales, conservando siempre el SRT/TXT original.
- Compositor configurable entre 1 y 80 caracteres por línea, 1–4 líneas por cue y vista previa generada por el compositor real.
- Estudio de revisión sincronizado con reproductor, forma de onda de la pista elegida, edición de texto/tiempos, dividir/unir, búsqueda y reemplazo, desplazamiento global y deshacer/rehacer.
- Recomposición local desde las palabras normalizadas sin cargar modelos ni volver a usar Azure; el editor guarda copias nuevas en SRT, TXT, WebVTT y JSON temporizado.
- Informe de diagnóstico exportable desde Configuración con versiones, sistema y estado operativo; credenciales, tokens, queries de URL y nombres de usuario se redactan antes de escribirlo.
- Uso de disco por categoría en `Configuración > Disco`, con limpieza por categoría previo plan y confirmación, y caducidad automática opcional apagada de fábrica. Lo que un trabajo de la cola todavía necesita —su checkpoint reanudable o su transcripción— se marca aparte y nunca se borra sin pedirlo expresamente; lo que un trabajo en marcha está usando en ese momento, junto con la grabación abierta y las descargas de la sesión, no se ofrece de ninguna manera.
- Progreso real por etapas, cancelación, métricas y acceso a la carpeta del SRT.
- Azure Speech Batch configurable mediante clave de API o cuenta Microsoft, con secretos cifrados, prueba de conexión, carga temporal, recuperación del trabajo remoto, limpieza y coste estimado.
- Puntuación de Cohere transferida a las palabras temporizadas de Qwen.
- Resultados en `Documentos\Sincro Studio\Subtítulos` desde la aplicación.
- Panel compacto en modo oscuro para DaVinci Resolve Studio y adaptador UXP para Premiere Pro 25.6+, con detección de pistas de voz, aislamiento temporal de la mezcla e importación del SRT al proyecto. En Resolve transcribe el tramo In→Out y **coloca los cues en la pista de subtítulos**, comprobando dónde cayeron de verdad. La API no deja elegir el fotograma, así que caen al final; cuando eso pasa **clona la timeline con los cues ya en su sitio** y deja la original intacta como respaldo. Si no puede confirmar dónde cayeron no retira nada y lo dice, en vez de anunciar una colocación que no ocurrió. El panel arranca **sólo el motor** de la aplicación —sin ventana, con icono en la bandeja— y lo apaga al cerrarse Resolve.

El vídeo sólo se inspecciona. FFmpeg extrae la pista elegida a PCM mono/16 kHz con `-map 0:a:n -vn`; el vídeo nunca se vuelve a comprimir.

La traducción se ejecuta después de terminar Cohere y Qwen, por lo que los modelos no compiten por VRAM. El perfil automático usa Hy-MT3 7B cuantizado en equipos con aproximadamente 8 GB de VRAM, baja a Hy-MT3 1.8B si no existe margen seguro y conserva M2M100 como respaldo para pares no cubiertos. Los cues se traducen en bloques con contexto, pero regresan mediante IDs validados para impedir pérdidas o cambios de orden. Los archivos traducidos usan el sufijo del idioma, por ejemplo `local.en.srt`, y se recomponen con los mismos límites de caracteres y líneas sin sustituir el original.

## Inicio rápido

Requisitos de desarrollo: Node 22+, Python 3.12, CUDA y una NVIDIA compatible. El entorno local usa PyTorch 2.10/CUDA 13.0 y guarda los modelos en una caché ignorada por Git.

```powershell
pnpm install
./scripts/setup-local-worker.ps1
./scripts/hf-login.ps1
pnpm preflight
pnpm desktop:start
```

Durante desarrollo, `pnpm desktop:dev` inicia Vite y Electron. El modelo gated de Cohere requiere aceptar sus condiciones en Hugging Face una sola vez.

`Sincro Studio.exe` es actualmente un lanzador para esta compilación de desarrollo: debe permanecer en la raíz junto a `dist`, `node_modules` y el entorno Python. Todavía no es un instalador ni una distribución autónoma.

## Documentación para continuar el proyecto

- `CLAUDE.md`: entrada obligatoria para Claude, invariantes y comandos.
- `docs/PROJECT_HANDOFF.md`: inventario completo y estado real de todas las funciones.
- `docs/STATUS_AND_BACKLOG.md`: todo lo implementado, parcial y pendiente, con prioridades y criterios de aceptación.
- `docs/ARCHITECTURE.md`: procesos, contratos, persistencia, seguridad y formas de extender el sistema.
- `docs/DEVELOPMENT_RUNBOOK.md`: instalación, pruebas, GPU, Azure, plugins, diagnóstico y release.
- `docs/TESTING_AND_VALIDATION.md`: cobertura exacta, evidencia real y matriz pendiente de validación.
- `docs/DECISION_LOG.md`: decisiones que no deben revertirse accidentalmente.
- `docs/DOCUMENTATION_INDEX.md`: autoridad e índice del resto de documentos.

El blueprint `PLAN_PIPELINE_PROGRAMA_SRT.md` sigue siendo la especificación principal de producto. Describe el objetivo; los documentos de traspaso distinguen qué parte ya existe y qué falta.

## Plugins para edición

El plugin no repite la interfaz completa. Muestra únicamente la secuencia actual, las pistas de audio detectadas, idioma, motor y la acción de transcribir. Las funciones de enlaces, TXT sin timestamps, traducción y exportación avanzada permanecen en la aplicación de escritorio.

```powershell
# DaVinci Resolve Studio
powershell -ExecutionPolicy Bypass -File scripts\install-resolve-plugin.ps1

# Preparar el plugin UXP de Premiere
powershell -ExecutionPolicy Bypass -File scripts\prepare-premiere-plugin.ps1
```

Consulta `docs/NLE_INTEGRATIONS.md` para instalación, compatibilidad y límites de cada API.

## CLI interna

```powershell
pnpm inspect -- "D:\muestras\clase.mp4"
pnpm benchmark -- "D:\muestras\clase.mp4" --track 0 --chars 42
pnpm recompose -- "artifacts\trabajo\local.normalized.json" --chars 37
```

- `inspect`: muestra duración y pistas; `--track` usa el ordinal de audio mostrado aquí.
- `benchmark`: ejecuta **local** por defecto y escribe SRT, JSON normalizado, QA y benchmark.
- `benchmark` procesa el medio completo si se omite `--duration`; usa `--output` para poder reanudar la misma carpeta.
- `recompose`: cambia composición o recupera puntuación sin transcribir ni cargar la GPU.
- `demo`: genera resultados deterministas desde fixtures.

La CLI también permite Azure mediante `--providers azure,local`. En la aplicación de escritorio se configura desde `Configuración > Azure Speech`; consulta `docs/AZURE_SETUP.md`.

## Verificación

```powershell
pnpm check
pnpm test
pnpm test:python
pnpm build
```

El corte real de Kakao validó 10 minutos en una RTX 3070: 1.422 palabras, 139 cues puntuados, 0 solapamientos y pico de 4.614 MiB de VRAM. La infraestructura de larga duración se verifica además con un MP4 sintético de 61 minutos, consolidación de offsets y recuperación de checkpoints. Consulta `docs/PHASE_0.md` para el protocolo y la evidencia completa, `docs/STUDIO_REVIEW.md` para el flujo de corrección, `docs/MULTILINGUAL_SUPPORT.md` para el estado por idioma y `docs/NLE_INTEGRATIONS.md` para la estrategia de plugins de edición.

## Autoría

Proyecto creado y mantenido por **[Juan Cisneros](https://github.com/AndrewCis)**, editor de video.

El desarrollo contó principalmente con asistencia de ChatGPT y con apoyo de
Claude Code en la corrección de errores.

## Licencia

[MIT](LICENSE). Cubre el código de este repositorio; los modelos y los componentes de terceros conservan sus licencias (`THIRD-PARTY-NOTICES.md` y `docs/MODEL_AND_BINARY_LICENSES.md`). Ver D-108.
