# Sidecars de FFmpeg

Aquí viven los binarios que **se distribuyen con el producto**. Tienen prioridad sobre cualquier paquete de desarrollo: `resolveMediaBinary` los busca antes que `ffmpeg-static`.

## Regla, y por qué existe

La compilación debe ser **LGPL**: sin `--enable-gpl`, sin `--enable-version3` y sin `--enable-nonfree`.

El binario que instala `ffmpeg-static` se compila con `--enable-gpl --enable-version3` y el propio paquete se declara `GPL-3.0-or-later`. Distribuirlo dentro de una aplicación propietaria de pago abre la discusión de si la obra combinada queda sujeta a GPL. Sirve perfectamente para desarrollar; no puede empaquetarse. Ver D-025 y `docs/MODEL_AND_BINARY_LICENSES.md`.

**Sincro Studio no pierde nada con LGPL.** Por D-002 el video nunca se recodifica, así que el producto no invoca ningún codificador GPL. Lo que sí necesita —demuxear, decodificar audio, escribir PCM s16le, copiar streams y muxear subtítulos— está disponible en una compilación LGPL. x264, x265 y Xvid están en la compilación actual y no se usan jamás.

## Disposición esperada

```text
sidecars/ffmpeg/
  win32-x64/     ffmpeg.exe   ffprobe.exe
  darwin-arm64/  ffmpeg       ffprobe
```

La carpeta se llama `<process.platform>-<process.arch>`. Los binarios se ignoran por Git; se obtienen en el paso de empaquetado.

## Verificación

Cualquier binario colocado aquí debe pasar esta comprobación antes de empaquetar:

```powershell
pnpm preflight
```

El preflight informa, por cada binario, `version` y `redistributable`. Si `redistributable` es `false`, el campo `detail` dice qué flag lo impide. La lógica está cubierta por `tests/ffmpeg-license.test.ts`, que incluye la salida real de la compilación GPL actual como caso negativo.

Una configuración que no se pueda leer se considera **no** distribuible. El silencio no cuenta como aprobación.

## Obtener una compilación LGPL

Dos caminos:

1. Compilar desde el código de FFmpeg sin `--enable-gpl` ni `--enable-version3`, habilitando sólo demuxers, muxers y decodificadores de audio. Es el camino reproducible y el que conviene para un release firmado.
2. Usar una compilación LGPL ya publicada por un proveedor de confianza, verificando su línea `configuration:` antes de aceptarla.

En ambos casos, el instalador debe incluir el texto de la LGPL y el aviso de atribución correspondiente.
