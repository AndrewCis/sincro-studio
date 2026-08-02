#!/usr/bin/env bash
# Compilación LGPL de FFmpeg y ffprobe para Sincro Studio.
#
# Se ejecuta dentro de MSYS2/UCRT64. Lo lanza scripts/build-ffmpeg-sidecar.ps1, pero está pensado
# para poder ejecutarse a mano si el build falla y hay que investigar.
#
#   ./build-ffmpeg-sidecar.sh <version> <directorio-destino> <install|skip>
#
# La configuración está comentada línea a línea porque cada bandera responde a una decisión del
# proyecto, no a una costumbre.

set -euo pipefail

VERSION="${1:?Falta la versión de FFmpeg, por ejemplo n7.1.1}"
DESTINATION="${2:?Falta el directorio de destino}"
TOOLCHAIN="${3:-install}"

WORK_DIRECTORY="${TMPDIR:-/tmp}/sincro-ffmpeg-${VERSION}"
SOURCE_DIRECTORY="${WORK_DIRECTORY}/ffmpeg"
JOBS="$(nproc 2>/dev/null || echo 4)"

echo "== Sincro Studio :: compilación LGPL de FFmpeg ${VERSION} =="

if [ "${TOOLCHAIN}" = "install" ]; then
  echo "-- Instalando cadena de compilación"
  pacman -S --needed --noconfirm \
    base-devel \
    git \
    mingw-w64-ucrt-x86_64-toolchain \
    mingw-w64-ucrt-x86_64-nasm \
    mingw-w64-ucrt-x86_64-pkgconf
fi

mkdir -p "${WORK_DIRECTORY}"
if [ ! -d "${SOURCE_DIRECTORY}" ]; then
  echo "-- Obteniendo el código de FFmpeg ${VERSION}"
  # Una etiqueta fija, sin historial: el build debe ser reproducible y no depender de la rama.
  git clone --depth 1 --branch "${VERSION}" https://git.ffmpeg.org/ffmpeg.git "${SOURCE_DIRECTORY}"
fi

cd "${SOURCE_DIRECTORY}"

echo "-- Configurando"
# Codificadores: los únicos seis que el producto invoca.
#   pcm_s16le  WAV mono 16 kHz que consumen los modelos
#   png        forma de onda del estudio
#   mov_text   subtítulos dentro de MP4/MOV
#   subrip/ass subtítulos en Matroska
#   webvtt     salida WebVTT del estudio
# No se habilita ningún codificador de video ni de audio con pérdida: D-002 garantiza que el video
# nunca se recodifica y el audio sólo se escribe como PCM.
ENCODERS="pcm_s16le,png,mov_text,subrip,ass,webvtt"

./configure \
  --prefix="${WORK_DIRECTORY}/install" \
  --disable-gpl \
  --disable-version3 \
  --disable-nonfree \
  --disable-doc \
  --disable-debug \
  --disable-network \
  --disable-ffplay \
  --disable-encoders \
  --enable-encoder="${ENCODERS}" \
  --enable-filter=showwavespic,pan,aformat,aresample,anull,null,scale,format \
  --enable-runtime-cpudetect \
  --enable-small

echo "-- Comprobando que la configuración resultante no arrastra GPL"
# ffbuild/config.mak refleja la configuración real, no la intención del comando anterior.
if grep -qE '^CONFIG_GPL=yes|^CONFIG_VERSION3=yes|^CONFIG_NONFREE=yes' ffbuild/config.mak; then
  echo "ERROR: la configuración habilitó GPL, version3 o nonfree. Abortando." >&2
  exit 1
fi

echo "-- Compilando con ${JOBS} procesos"
make -j"${JOBS}"

echo "-- Copiando binarios a ${DESTINATION}"
mkdir -p "${DESTINATION}"
cp -f ffmpeg.exe "${DESTINATION}/ffmpeg.exe"
cp -f ffprobe.exe "${DESTINATION}/ffprobe.exe"

# LGPL exige acompañar el binario del texto de la licencia.
cp -f COPYING.LGPLv2.1 "${DESTINATION}/COPYING.LGPLv2.1"
cp -f CREDITS "${DESTINATION}/CREDITS" 2>/dev/null || true

echo "-- Configuración final del binario"
"${DESTINATION}/ffmpeg.exe" -hide_banner -version | sed -n '1,3p'

echo "== Compilación terminada =="
echo "Ejecuta la verificación antes de empaquetar: pnpm ffmpeg:verify"
