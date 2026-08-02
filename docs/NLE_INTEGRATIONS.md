# Plugins para NLE

## Arquitectura implementada

Los plugins son paneles pequeños. No cargan modelos, no duplican ajustes avanzados y no exponen las funciones de URL, TXT sin timestamps, traducción ni exportación del programa de escritorio.

```text
Resolve / Premiere
       │
       ├─ detecta la secuencia y sus pistas
       ├─ recomienda diálogo por nombre
       ├─ el usuario confirma las pistas
       ├─ aísla y renderiza sólo esas pistas
       └─ restaura la mezcla original
                    │
                    ▼
       puente local autenticado
                    │
                    ▼
       Sincro Studio de escritorio
       VAD → Cohere → Qwen → SRT
```

El puente escucha únicamente en `127.0.0.1`, crea un token aleatorio por sesión y publica el endpoint en `%APPDATA%\Sincro Studio\nle-bridge.json`. El token no se incluye en el plugin ni se guarda en el proyecto del NLE.

## Colocación temporal

Al pulsar **Transcribir desde cabezal**, el plugin captura la posición actual antes de renderizar:

- Resolve usa `Timeline.GetCurrentTimecode()` y el frame rate real, incluyendo timecode drop-frame.
- Premiere usa `Sequence.getPlayerPosition()`.
- El motor transcribe el WAV desde ese offset, no vuelve a procesar el tramo anterior.
- El SRT resultante recibe el mismo offset y se guarda como `*.aligned.srt`.

Así los cues quedan alineados con el punto de la secuencia desde el que se inició el trabajo. El SRT original de tiempo relativo se conserva sin modificar.

Las APIs documentadas de las versiones instaladas permiten importar el SRT al Media Pool/bin, pero no ofrecen una operación para insertar sus cues directamente en una pista de subtítulos existente. Sincro Studio no simula arrastres con el mouse porque dependerían del idioma, resolución, workspace y foco de la ventana, y podrían soltar el archivo sobre una pista equivocada.

## Selección de pistas

La recomendación automática favorece nombres como `Diálogo`, `VO`, `Narración`, `Boom`, `Lav` y `Mic`. Excluye nombres de música, `SFX`, efectos, foley y ambiente. Una pista silenciada no se recomienda automáticamente, pero sí se puede elegir manualmente.

Antes del render, el plugin guarda el estado de cada pista. Durante el render habilita únicamente las pistas marcadas y, en un bloque `finally`, restaura todos los estados previos aunque falle el render o la transcripción.

## DaVinci Resolve Studio

Código: `plugins/resolve`

Instalación:

```powershell
powershell -ExecutionPolicy Bypass -File scripts\install-resolve-plugin.ps1
```

Destino:

```text
C:\ProgramData\Blackmagic Design\DaVinci Resolve\Support\Workflow Integration Plugins\com.sincrostudio.resolve
```

Después de instalar:

1. Cerrar y volver a abrir Resolve.
2. Abrir `Workspace > Workflow Integrations > Sincro Studio`.
3. Mantener abierta la aplicación de escritorio Sincro Studio.
4. Colocar el cabezal en el punto desde el que se desea transcribir.
5. Marcar las pistas de voz y pulsar **Transcribir desde cabezal**.

El panel consulta pistas con la API de Resolve, renderiza WAV sin video, envía el trabajo al motor compartido e importa el SRT al Media Pool. La API instalada de Resolve no documenta una operación para convertir un SRT arbitrario directamente en cues de una pista de subtítulos; por eso la primera versión lo deja importado y listo en el proyecto.

La ventana del plugin se registra como ventana propiedad de Resolve: permanece por encima de la timeline mientras Resolve está activo, se minimiza con Resolve y no queda por encima de otras aplicaciones.

## Adobe Premiere Pro

Código: `plugins/premiere`

Compatibilidad: Premiere Pro 25.6 o posterior mediante UXP Manifest v5. En este equipo el objetivo compatible es Premiere Pro 2026 (`26.0`); Premiere 2024 y Premiere 2025 `25.3` quedan fuera.

El panel:

- consulta la secuencia activa;
- muestra todas las pistas de audio y su estado;
- recomienda las de voz;
- silencia temporalmente las no seleccionadas;
- exporta con el preset WAV mono de 16 kHz incluido en Premiere 2026;
- restaura la mezcla;
- envía el WAV a Sincro Studio;
- importa el SRT al bin activo del proyecto.

Preparación del bundle:

```powershell
powershell -ExecutionPolicy Bypass -File scripts\prepare-premiere-plugin.ps1
```

Esto crea:

```text
artifacts\plugins\com.sincrostudio.premiere
```

Para cargarlo durante desarrollo se necesita UXP Developer Tool 2.2 o posterior:

1. Activar `Settings > Plugins > Enable developer mode` en Premiere y reiniciarlo.
2. En UXP Developer Tool, elegir **Add Plugin**.
3. Seleccionar `plugins\premiere\manifest.json`.
4. Elegir **Load**.
5. Abrir `Window > UXP Plugins > Sincro Studio`.

UXP Developer Tool no está instalado actualmente en este equipo, así que el panel se puede preparar y validar de forma estática, pero no cargar dentro de Premiere hasta instalar esa herramienta desde Creative Cloud.

## Límites actuales y próximos adaptadores

- Resolve: el SRT entra al Media Pool; la inserción automática de cues depende de una API que la versión instalada no expone.
- Premiere: el SRT entra al bin activo; la API UXP 25.6 expone pistas de captions para lectura, pero no una operación documentada para crear cues desde un SRT.
- Final Cut Pro: requiere una aplicación macOS y FCPXML.
- Avid: conviene empezar por SRT/AAF antes de un plugin nativo.

El contrato del puente ya acepta `davinci-resolve` y `adobe-premiere-pro`; los futuros adaptadores deben reutilizarlo en vez de abrir otro servidor o volver a cargar modelos.
