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

# El entorno se detecta en vez de imponerse: si la máquina ya tiene una cadena MinGW instalada,
# reutilizarla evita descargar cientos de megabytes de un toolchain equivalente.
case "${MSYSTEM:-}" in
  UCRT64)  PACKAGE_PREFIX="mingw-w64-ucrt-x86_64" ;;
  CLANG64) PACKAGE_PREFIX="mingw-w64-clang-x86_64" ;;
  *)       PACKAGE_PREFIX="mingw-w64-x86_64" ;;
esac
echo "-- Entorno MSYS2: ${MSYSTEM:-MINGW64} (paquetes ${PACKAGE_PREFIX}-*)"

if [ "${TOOLCHAIN}" = "install" ]; then
  echo "-- Comprobando la cadena de compilación"
  MISSING=""
  command -v gcc     >/dev/null 2>&1 || MISSING="${MISSING} ${PACKAGE_PREFIX}-toolchain"
  command -v make    >/dev/null 2>&1 || MISSING="${MISSING} base-devel"
  command -v git     >/dev/null 2>&1 || MISSING="${MISSING} git"
  command -v pkgconf >/dev/null 2>&1 || MISSING="${MISSING} ${PACKAGE_PREFIX}-pkgconf"
  # nasm habilita las optimizaciones en ensamblador; sin él habría que caer a --disable-x86asm.
  command -v nasm    >/dev/null 2>&1 || MISSING="${MISSING} ${PACKAGE_PREFIX}-nasm"

  if [ -n "${MISSING}" ]; then
    echo "-- Instalando:${MISSING}"
    # shellcheck disable=SC2086
    pacman -S --needed --noconfirm ${MISSING}
  else
    echo "-- La cadena ya está completa; no se descarga nada"
  fi
fi

mkdir -p "${WORK_DIRECTORY}"

# Un clon interrumpido deja un directorio inservible. Si no tiene configure, no sirve.
if [ -d "${SOURCE_DIRECTORY}" ] && [ ! -f "${SOURCE_DIRECTORY}/configure" ]; then
  echo "-- Descartando un clon incompleto de un intento anterior"
  rm -rf "${SOURCE_DIRECTORY}"
fi

if [ ! -d "${SOURCE_DIRECTORY}" ]; then
  echo "-- Obteniendo el código de FFmpeg ${VERSION}"
  # Una etiqueta fija, sin historial: el build debe ser reproducible y no depender de la rama.
  # Se intenta el origen oficial y, si falla, el espejo oficial en GitHub. git.ffmpeg.org devuelve
  # 502 de vez en cuando y no tiene sentido perder un build entero por eso.
  CLONED=0
  for REMOTE in "https://git.ffmpeg.org/ffmpeg.git" "https://github.com/FFmpeg/FFmpeg.git"; do
    echo "   probando ${REMOTE}"
    if git clone --depth 1 --branch "${VERSION}" "${REMOTE}" "${SOURCE_DIRECTORY}"; then
      CLONED=1
      break
    fi
    echo "   falló; se descarta lo descargado y se prueba el siguiente origen"
    rm -rf "${SOURCE_DIRECTORY}"
  done
  if [ "${CLONED}" -ne 1 ]; then
    echo "ERROR: no se pudo obtener el código de FFmpeg ${VERSION} desde ningún origen." >&2
    exit 1
  fi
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
# Ojo con `movtext`: en configure el componente se llama así, sin guion bajo, pero el códec que se
# pasa a `-c:s` en tiempo de ejecución es `mov_text`. Son dos espacios de nombres distintos y la
# verificación comprueba el segundo, que es el que usa el producto. No "corregir" ninguno de los dos.
ENCODERS="pcm_s16le,png,movtext,subrip,ass,webvtt"

# Dos banderas que parecen menores y no lo son:
#
#   --disable-autodetect  configure enlaza por defecto cualquier biblioteca que encuentre en la
#                         máquina. En la primera compilación se llevó SDL2 y libva sólo porque
#                         estaban instaladas. Eso hace que el mismo script produzca binarios
#                         distintos en máquinas distintas, que es lo contrario de un build
#                         reproducible. Con autodetect apagado, lo que entra se declara aquí.
#
#   --extra-ldflags=-static  un binario MinGW enlazado dinámicamente necesita libwinpthread,
#                         zlib y compañía desde /mingw64/bin. Funciona dentro de MSYS2 y falla en
#                         silencio en cualquier otra máquina, incluida la de un usuario. El sidecar
#                         tiene que bastarse solo.

./configure \
  --prefix="${WORK_DIRECTORY}/install" \
  --disable-gpl \
  --disable-version3 \
  --disable-nonfree \
  --disable-autodetect \
  --enable-zlib \
  --disable-doc \
  --disable-debug \
  --disable-network \
  --disable-ffplay \
  --disable-encoders \
  --enable-encoder="${ENCODERS}" \
  --enable-filter=showwavespic,pan,aformat,aresample,anull,null,scale,format \
  --enable-runtime-cpudetect \
  --enable-small \
  --pkg-config-flags=--static \
  --extra-ldflags=-static

echo "-- Comprobando que la configuración resultante no arrastra GPL"
# ffbuild/config.mak refleja la configuración real, no la intención del comando anterior.
if grep -qE '^CONFIG_GPL=yes|^CONFIG_VERSION3=yes|^CONFIG_NONFREE=yes' ffbuild/config.mak; then
  echo "ERROR: la configuración habilitó GPL, version3 o nonfree. Abortando." >&2
  exit 1
fi

echo "-- Compilando con ${JOBS} procesos"
make -j"${JOBS}"

echo "-- Comprobando que el binario no dependa de DLLs de MSYS2"
# Este es el fallo que un build dentro de MSYS2 no nota: el ejecutable funciona aquí y muere
# en silencio en cualquier otra máquina. Se detecta ahora, no al empaquetar.
if command -v ldd >/dev/null 2>&1; then
  EXTERNAL_DEPENDENCIES="$(ldd ./ffmpeg.exe 2>/dev/null | grep -iE '/(mingw|ucrt|clang)[0-9]*/bin/' || true)"
  if [ -n "${EXTERNAL_DEPENDENCIES}" ]; then
    echo "ERROR: el binario depende de bibliotecas de MSYS2 y no funcionaría fuera de este entorno:" >&2
    echo "${EXTERNAL_DEPENDENCIES}" >&2
    exit 1
  fi
  echo "   sin dependencias externas"
fi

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
