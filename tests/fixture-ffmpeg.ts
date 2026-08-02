import { access } from "node:fs/promises";
import { constants } from "node:fs";
import { join } from "node:path";
import { resolveMediaBinary } from "../packages/media-core/src/index.js";

/**
 * FFmpeg completo, sólo para fabricar los medios de prueba.
 *
 * El sidecar que se distribuye trae únicamente los codificadores que el producto invoca: por D-002
 * el video nunca se recodifica, así que no lleva `mpeg4`, `aac` ni los filtros de `lavfi`. Eso es
 * correcto para el producto y lo deja incapaz de *sintetizar* un video de prueba.
 *
 * Fabricar fixtures es infraestructura del banco de pruebas, no comportamiento del producto, así que
 * usa la compilación de desarrollo. Lo que sí se prueba —inspección, extracción a PCM, mux con
 * `-c copy`, forma de onda y exportación— sigue corriendo contra el binario que se va a distribuir,
 * que es exactamente lo que interesa verificar.
 */
export async function resolveFixtureFfmpeg(): Promise<string> {
  const development = join(
    process.cwd(),
    "node_modules",
    "ffmpeg-static",
    process.platform === "win32" ? "ffmpeg.exe" : "ffmpeg"
  );
  try {
    await access(development, constants.X_OK);
    return development;
  } catch {
    // Sin la dependencia de desarrollo se intenta el binario habitual: en un entorno con FFmpeg
    // completo en el PATH las pruebas siguen funcionando.
    return resolveMediaBinary("ffmpeg");
  }
}
