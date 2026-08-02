# Plan de macOS para Apple Silicon

Decisión incorporada: **1 de agosto de 2026**.

## Recomendación

No conviene terminar absolutamente todo en Windows y después “recrear” Sincro Studio para Mac. Eso produciría dos aplicaciones divergentes y descubriría demasiado tarde supuestos de rutas, procesos, GPU, credenciales y empaquetado.

Tampoco conviene detener ahora el desarrollo de Windows para completar toda la versión Mac. La estrategia recomendada es un carril temprano de portabilidad:

1. Desde ahora, todo contrato nuevo debe ser multiplataforma.
2. Hacer pronto un spike corto en un Mac Apple Silicon real.
3. Mantener Windows como plataforma principal hasta estabilizar el núcleo.
4. Portar y medir los modelos en MPS después de fijar los contratos, sin duplicar UI ni lógica de producto.
5. Crear la beta firmada/notarizada de Mac cuando el empaquetado y el recorrido base estén maduros.

El objetivo es **un solo repositorio y una sola aplicación con backends de cómputo distintos**, no una versión Mac recreada desde cero.

## Alcance inicial

- Arquitectura objetivo: `arm64`, Macs M1/M2/M3/M4 y posteriores.
- Intel Mac no es objetivo del primer port.
- Windows/NVIDIA sigue siendo la referencia de rendimiento local hasta completar benchmarks MPS.
- Azure debe servir como recorrido funcional temprano en Mac mientras se valida el motor local.
- No se prometerá paridad local hasta ejecutar Cohere y Qwen completos en hardware Apple Silicon real.

## Compatibilidad actual

| Subsistema | Estado esperado en Apple Silicon | Trabajo necesario |
| --- | --- | --- |
| React/Vite/Electron | Portabilidad alta | Empaquetado arm64, icono `.icns`, entitlements, firma y notarización. |
| Cola SQLite | Portabilidad alta | Probar `node:sqlite` dentro del Electron arm64 y migraciones. |
| Editor, waveform y exportación | Portabilidad alta | Incluir FFmpeg/ffprobe arm64 y ejecutar E2E reales. |
| Archivos, drag/drop y enlaces | Portabilidad alta | Python/yt-dlp arm64, rutas POSIX y permisos sandbox/Gatekeeper. |
| Grabación | Parcial | Entitlement y descripción de uso del micrófono; prueba de formatos MediaRecorder. |
| Azure por clave/Entra | Portabilidad media-alta | Validar `safeStorage`/Keychain, device-code flow y apertura externa. |
| Silero VAD | Portabilidad alta | Ejecutar en CPU o MPS y medir. |
| Cohere Transcribe | Estructura lista, modelo sin validar | El worker ya resuelve el dispositivo; falta validar operaciones y calidad del modelo en MPS. |
| Qwen Forced Aligner | Estructura lista, modelo sin validar | Igual que el anterior: carga y tensores siguen el backend resuelto, pero el alineador no se ha ejecutado en MPS. |
| Hy-MT2/M2M100 | Parcial | Hoy cae a CPU sin NVIDIA; diseñar MPS. La ruta int4 usa bitsandbytes/CUDA y no debe asumirse compatible. |
| Métricas de memoria | Portado | `nvidia-smi` vive sólo en `platform-core`; la memoria unificada se declara como tal y no finge una cifra de VRAM libre. |
| Resolve/Premiere | Parcial | Instaladores/rutas macOS y pruebas dentro de los hosts arm64. |
| Lanzador `.exe` | No aplica | Sustituir por `.app` y DMG/ZIP firmado. |

PyTorch proporciona el backend `mps` para Metal, pero eso sólo demuestra que existe un backend Apple; cada operación de Cohere, Qwen y los traductores debe verificarse con los modelos reales. Referencia: <https://docs.pytorch.org/docs/stable/notes/mps.html>.

Para distribuir una aplicación Electron en macOS se requiere firma y notarización; no basta con generar una carpeta `.app`. Referencia: <https://www.electronjs.org/docs/latest/tutorial/code-signing>.

## Backend de aceleración: MPS primero

Existen dos caminos para acelerar los modelos en Apple Silicon y no son intercambiables:

| Camino | Coste | Riesgo |
| --- | --- | --- |
| PyTorch MPS | Cambio de backend dentro de los workers actuales | Cobertura de operaciones incierta; se mide en MAC-2 |
| MLX o Core ML | Conversión de cada modelo a otro formato | Alto; con un modelo gated puede no ser legal ni técnicamente posible |

**Decisión:** medir MPS primero, porque reutiliza el worker existente. Evaluar MLX o Core ML sólo si MPS falla o resulta inaceptablemente lento, y presupuestando la conversión como proyecto propio, no como ajuste.

## MAC-2 es también la puerta comercial

El posicionamiento del producto es Mac nativo con todo local (D-021). Ese titular depende por completo de que esta fase cierre: si Cohere o Qwen no alcanzan velocidad aceptable en Apple Silicon, el mensaje comercial cambia, no el calendario.

Plan B si MPS resulta inviable: la aplicación en Mac entrega el recorrido completo —importar, revisar, editar, reconformar, QC y exportar— con el ASR en Azure BYOK, que ya funciona. Sigue siendo vendible, pero sin la frase “todo local”. Ver `PRODUCT_STRATEGY.md` §1.1.

## Carril de implementación

### MAC-0 — Portabilidad estructural inmediata

**Cuándo:** junto a los siguientes cambios del núcleo, antes de diseñar instaladores definitivos.

Acciones:

- Crear un contrato `ComputeCapabilities` para `cuda`, `mps` y `cpu`.
- Separar detección de dispositivo, memoria y métricas de `nvidia-smi`.
- Evitar nuevas rutas, extensiones y comandos exclusivos de Windows.
- Centralizar resolución de Python, FFmpeg, ffprobe y yt-dlp por plataforma/arquitectura.
- Hacer que la UI muestre capacidades reales y no ofrezca un motor incompatible.
- Mantener checkpoints y resultados independientes del backend de hardware cuando sea seguro; incluir backend/modelo en las identidades que sí afecten compatibilidad.
- Dejar genérico el nombrado del modelo local y convertir el umbral de VRAM y el tamaño de fragmento en parámetros del motor. Hoy son constantes ajustadas a Cohere. Aquí no cuesta extra y adelanta la mitad de una eventual sustitución de modelo (D-024).

**Puerta:** ✅ **cerrada el 1 de agosto de 2026.** TypeScript y Python siguen pasando en Windows (99 y 27 tests), existen tests puros para la selección `cuda/mps/cpu` sin hardware y ningún nombre de modelo concreto aparece fuera del worker y su catálogo. `packages/platform-core` y `workers/shared/devices.py` concentran dispositivo, memoria y runtimes.

### MAC-1 — Spike en un Mac Apple Silicon real

**Cuándo:** pronto; no esperar a terminar todo Windows. Requiere acceso a un Mac o runner macOS arm64.

Validar sin prometer todavía ASR local:

- instalar Node/Python de desarrollo y dependencias arm64;
- compilar y abrir Electron;
- safeStorage/Keychain y Azure;
- SQLite, cola y reinicio;
- ffprobe, extracción PCM, waveform y mux sin recodificar;
- drag/drop, URL y micrófono;
- estudio de revisión y exportaciones;
- paquete `.app` ad-hoc sólo para desarrollo.

**Puerta:** una fixture se procesa mediante Azure, se revisa y exporta desde la app en Apple Silicon.

### MAC-2 — Motor local MPS

**Cuándo:** después de que contratos de trabajo, checkpoints y compositor estén estables; puede comenzar antes de completar todos los detalles visuales de Windows.

Orden de riesgo:

1. Silero VAD en CPU.
2. Qwen Forced Aligner en MPS con una muestra mínima.
3. Cohere Transcribe en MPS con 30 s, 2 min y 10 min.
4. Pipeline secuencial completo y liberación de memoria unificada.
5. M2M100 y Hy-MT2 1.8B en MPS.
6. Evaluar Hy-MT2 7B con una estrategia compatible con Apple; no trasladar automáticamente bitsandbytes int4.

Medir:

- compatibilidad de operaciones;
- memoria unificada total/pico;
- temperatura y presión de memoria;
- tiempo real por modelo de Mac;
- calidad idéntica o desviaciones frente a Windows;
- recuperación después de cierre y presión de memoria.

**Puerta:** 10 min completos sin fallback silencioso; luego 60/90 min en al menos dos capacidades de memoria acordadas.

### MAC-3 — Empaquetado y beta

**Cuándo:** una vez validado el recorrido base y definido el gestor de modelos común.

Acciones:

- empaquetado Electron arm64 reproducible;
- Python y binarios arm64 incluidos o bootstrap firmado;
- descarga de modelos después de instalar;
- `.icns`, bundle identifier y versiones;
- Hardened Runtime y entitlements mínimos, incluido micrófono;
- firma Developer ID y notarización;
- DMG o ZIP y desinstalación/limpieza documentada;
- clean-machine E2E en una cuenta nueva de macOS.

**Puerta:** Gatekeeper abre la app sin pasos manuales, la firma/notarización se verifican y el flujo acordado funciona sin herramientas de desarrollo.

### MAC-4 — NLE y expansión Apple

Después de estabilizar la beta:

- Resolve Workflow Integration para rutas/procesos macOS;
- Premiere UXP en Mac;
- ownership/docking dentro de cada NLE;
- FCPXML como integración inicial con Final Cut Pro;
- Intel/universal sólo si usuarios reales justifican el coste.

## Cambios que deben evitarse

- No copiar `apps/ui` ni crear una interfaz separada para Mac.
- No mantener dos compositores, dos colas ni dos formatos de checkpoint.
- No ocultar que Azure es el fallback mientras MPS está en validación.
- No ejecutar Cohere/Qwen en CPU como experiencia predeterminada sin medir tiempos reales.
- No afirmar que “PyTorch soporta MPS” significa que todos los modelos ya funcionan.
- No distribuir una app sin firma/notarización como si fuera una beta normal para usuarios finales.

## Decisión de calendario

La acción correcta ahora es completar **MAC-0** y programar **MAC-1** en cuanto haya un Mac Apple Silicon disponible. Después se continúa estabilizando Windows y el núcleo compartido. **MAC-2** comienza cuando los contratos de procesamiento estén estables, no cuando todas las funciones cosméticas de Windows hayan terminado. Esto reduce el riesgo sin dividir el equipo entre dos productos.

