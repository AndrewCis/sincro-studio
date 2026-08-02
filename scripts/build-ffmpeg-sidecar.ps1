<#
.SYNOPSIS
    Compila FFmpeg y ffprobe como sidecars LGPL para Windows x64.

.DESCRIPTION
    El binario que instala `ffmpeg-static` viene con --enable-gpl --enable-version3 y no puede
    distribuirse dentro de una aplicación propietaria de pago (D-025). Este script produce una
    compilación LGPL 2.1 propia y la coloca en sidecars/ffmpeg/win32-x64/.

    Criterio de configuración, y por qué:

      - Sin --enable-gpl, --enable-version3 ni --enable-nonfree. Es toda la razón de ser del script.
      - Se conservan TODOS los demuxers y decodificadores. El usuario importa material arbitrario;
        recortar aquí ahorra unos megabytes y rompe la importación de alguien.
      - Se recortan los codificadores a los seis que el producto usa de verdad. Sincro Studio nunca
        recodifica video (D-002) ni audio salvo a PCM, así que no necesita x264, x265, AAC ni
        ningún otro. Esto además reduce la superficie de patentes descrita en
        docs/MODEL_AND_BINARY_LICENSES.md §5.
      - Sin red. yt-dlp se encarga de las descargas; FFmpeg sólo toca archivos locales. Cerrar los
        protocolos de red elimina superficie de ataque al procesar un archivo no confiable.
      - Sin ffplay ni documentación.

    El script no da nada por supuesto: al terminar ejecuta la verificación, que comprueba tanto la
    licencia como que no falte ninguna capacidad que el código realmente invoca.

.PARAMETER Version
    Etiqueta de versión de FFmpeg a compilar. Fijarla hace el build reproducible.

.PARAMETER Msys2Root
    Raíz de la instalación de MSYS2.

.PARAMETER SkipToolchain
    Omite la instalación de paquetes con pacman si el entorno ya está preparado.

.EXAMPLE
    powershell -ExecutionPolicy Bypass -File scripts\build-ffmpeg-sidecar.ps1
#>

[CmdletBinding()]
param(
    [string]$Version = "n7.1.1",
    [string]$Msys2Root = "C:\msys64",
    [switch]$SkipToolchain
)

$ErrorActionPreference = "Stop"

$repositoryRoot = Split-Path -Parent $PSScriptRoot
$sidecarDirectory = Join-Path $repositoryRoot "sidecars\ffmpeg\win32-x64"
$bash = Join-Path $Msys2Root "usr\bin\bash.exe"

if (-not (Test-Path -LiteralPath $bash)) {
    Write-Error @"
No se encontró MSYS2 en '$Msys2Root'.

FFmpeg para Windows se compila dentro de MSYS2 con la cadena MinGW-w64. Instálalo desde
https://www.msys2.org y vuelve a ejecutar este script, o indica la ruta con -Msys2Root.

Este script no descarga ni instala MSYS2 por su cuenta: es una dependencia de sistema y su
instalación debe decidirla una persona.
"@
}

Write-Host "Compilando FFmpeg $Version como sidecar LGPL." -ForegroundColor Cyan
Write-Host "MSYS2:   $Msys2Root"
Write-Host "Destino: $sidecarDirectory"

# La compilación ocurre dentro de MSYS2. Se escribe el guion aparte para que sea legible,
# auditable y ejecutable a mano si el build falla a mitad.
$buildScript = Join-Path $PSScriptRoot "build-ffmpeg-sidecar.sh"
if (-not (Test-Path -LiteralPath $buildScript)) {
    Write-Error "Falta $buildScript, que contiene la configuración real del build."
}

$toolchainFlag = if ($SkipToolchain) { "skip" } else { "install" }
$unixBuildScript = & $bash -lc "cygpath -u '$buildScript'"
$unixSidecarDirectory = & $bash -lc "cygpath -u '$sidecarDirectory'"

# Se respeta el entorno ya instalado en la máquina en lugar de imponer uno: si MSYS2 tiene una
# cadena MinGW funcional, reutilizarla evita descargar un toolchain equivalente.
if (-not $env:MSYSTEM) {
    $env:MSYSTEM = if (Test-Path -LiteralPath (Join-Path $Msys2Root "ucrt64\bin\gcc.exe")) { "UCRT64" }
                   elseif (Test-Path -LiteralPath (Join-Path $Msys2Root "mingw64\bin\gcc.exe")) { "MINGW64" }
                   else { "UCRT64" }
}
Write-Host "Entorno:  $env:MSYSTEM"
$env:CHERE_INVOKING = "1"

& $bash -lc "'$unixBuildScript' '$Version' '$unixSidecarDirectory' '$toolchainFlag'"
if ($LASTEXITCODE -ne 0) {
    Write-Error "La compilación de FFmpeg falló con código $LASTEXITCODE."
}

Write-Host ""
Write-Host "Verificando licencia y capacidades del resultado." -ForegroundColor Cyan

$ffmpegPath = Join-Path $sidecarDirectory "ffmpeg.exe"
$ffprobePath = Join-Path $sidecarDirectory "ffprobe.exe"
foreach ($binary in @($ffmpegPath, $ffprobePath)) {
    if (-not (Test-Path -LiteralPath $binary)) {
        Write-Error "El build terminó pero no se encontró $binary."
    }
}

Push-Location $repositoryRoot
try {
    & npx tsx scripts/verify-ffmpeg-sidecar.ts --ffmpeg $ffmpegPath --ffprobe $ffprobePath
    if ($LASTEXITCODE -ne 0) {
        Write-Error "El binario compilado no pasó la verificación. No usarlo para distribuir."
    }
} finally {
    Pop-Location
}

Write-Host ""
Write-Host "Sidecar listo en $sidecarDirectory" -ForegroundColor Green
Write-Host "Recuerda incluir el texto de la LGPL y la atribución en el instalador."
