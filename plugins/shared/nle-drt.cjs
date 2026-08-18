"use strict";

/**
 * Leer, editar y reescribir el archivo DRT de DaVinci Resolve.
 *
 * **Qué es un DRT, medido el 18 de agosto de 2026 sobre la exportación real del usuario (D-050):**
 * un ZIP con `project.xml`, `MediaPool/Master/MpFolder.xml` y `SeqContainer/<uuid>.xml`. El XML de la
 * secuencia lleva la pista de subtítulos entera y legible: `<SubtitleTrackVec>` → `Items` → un
 * `Sm2TiGenerator` por cue con `<Name>`, `<Start>` (fotograma) y `<Duration>`, más un `FieldsBlob`
 * binario propietario que repite texto y estilo por dentro.
 *
 * **Por qué este módulo existe:** es la única vía que queda para colocar un subtítulo en un
 * fotograma elegido. La API viva no puede (cinco palancas medidas y muertas, D-045/D-049), pero los
 * cues mal colocados SÍ viajan dentro del DRT, y ahí moverlos es cambiar un número. La importación
 * manual del usuario confirmó que el `<Start>` manda: los 16 cues aparecieron en su sitio con su
 * texto intacto.
 *
 * **Lo que este módulo se niega a hacer:** sintetizar cues nuevos. El `FieldsBlob` duplica el texto
 * dentro en un formato propietario, y fabricarlo sería una conjetura con el proyecto del usuario de
 * por medio. Sólo se mueven cues que Resolve mismo escribió.
 *
 * Sin dependencias: el ZIP se lee y se escribe a mano (el de salida con entradas almacenadas, sin
 * comprimir — un DRT pesa unos MB y Resolve lo acepta igual).
 */

const zlib = require("zlib");

const FIRMA_LOCAL = 0x04034b50;
const FIRMA_CENTRAL = 0x02014b50;
const FIRMA_FIN = 0x06054b50;

/** Las entradas de un ZIP, como `{ nombre, datos }`. Lanza si el archivo no es un ZIP entendible. */
function leerZip(archivo) {
  // El fin de directorio central está en los últimos bytes; se busca desde atrás.
  let finOffset = -1;
  for (let i = archivo.length - 22; i >= Math.max(0, archivo.length - 65_558); i -= 1) {
    if (archivo.readUInt32LE(i) === FIRMA_FIN) { finOffset = i; break; }
  }
  if (finOffset < 0) throw new Error("El archivo no tiene directorio central de ZIP: no parece un DRT.");
  const cuantas = archivo.readUInt16LE(finOffset + 10);
  let cursor = archivo.readUInt32LE(finOffset + 16);

  const entradas = [];
  for (let n = 0; n < cuantas; n += 1) {
    if (archivo.readUInt32LE(cursor) !== FIRMA_CENTRAL) throw new Error("Entrada central corrupta en el DRT.");
    const metodo = archivo.readUInt16LE(cursor + 10);
    const tamanoComprimido = archivo.readUInt32LE(cursor + 20);
    const nombreLen = archivo.readUInt16LE(cursor + 28);
    const extraLen = archivo.readUInt16LE(cursor + 30);
    const comentarioLen = archivo.readUInt16LE(cursor + 32);
    const offsetLocal = archivo.readUInt32LE(cursor + 42);
    const nombre = archivo.toString("utf8", cursor + 46, cursor + 46 + nombreLen);

    // El tamaño del campo extra del encabezado LOCAL puede diferir del central: se relee allí.
    if (archivo.readUInt32LE(offsetLocal) !== FIRMA_LOCAL) throw new Error(`Encabezado local corrupto en ${nombre}.`);
    const nombreLocalLen = archivo.readUInt16LE(offsetLocal + 26);
    const extraLocalLen = archivo.readUInt16LE(offsetLocal + 28);
    const inicioDatos = offsetLocal + 30 + nombreLocalLen + extraLocalLen;
    const crudos = archivo.subarray(inicioDatos, inicioDatos + tamanoComprimido);
    let datos;
    if (metodo === 0) datos = Buffer.from(crudos);
    else if (metodo === 8) datos = zlib.inflateRawSync(crudos);
    else throw new Error(`Método de compresión ${metodo} no soportado en ${nombre}.`);
    entradas.push({ nombre, datos });

    cursor += 46 + nombreLen + extraLen + comentarioLen;
  }
  return entradas;
}

/** Un ZIP con las entradas almacenadas sin comprimir. Suficiente y sin sorpresas. */
function escribirZip(entradas) {
  const locales = [];
  const centrales = [];
  let offset = 0;
  for (const { nombre, datos } of entradas) {
    const nombreBuf = Buffer.from(nombre, "utf8");
    const crc = zlib.crc32(datos) >>> 0;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(FIRMA_LOCAL, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 8); // método 0: almacenado
    local.writeUInt16LE(0x5112, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(datos.length, 18);
    local.writeUInt32LE(datos.length, 22);
    local.writeUInt16LE(nombreBuf.length, 26);
    locales.push(local, nombreBuf, datos);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(FIRMA_CENTRAL, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0, 10);
    central.writeUInt16LE(0x5112, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(datos.length, 20);
    central.writeUInt32LE(datos.length, 24);
    central.writeUInt16LE(nombreBuf.length, 28);
    central.writeUInt32LE(offset, 42);
    centrales.push(Buffer.concat([central, nombreBuf]));
    offset += 30 + nombreBuf.length + datos.length;
  }
  const cuerpoCentral = Buffer.concat(centrales);
  const fin = Buffer.alloc(22);
  fin.writeUInt32LE(FIRMA_FIN, 0);
  fin.writeUInt16LE(entradas.length, 8);
  fin.writeUInt16LE(entradas.length, 10);
  fin.writeUInt32LE(cuerpoCentral.length, 12);
  fin.writeUInt32LE(offset, 16);
  return Buffer.concat([...locales, cuerpoCentral, fin]);
}

/**
 * Mueve cues de la pista de subtítulos dentro de un DRT, y sólo eso.
 *
 * `movimientos` es `[{ de, a }]` en fotogramas. Todo o nada: si un movimiento no encuentra su cue
 * —o lo encuentra dos veces, que sería ambiguo— no se toca nada y se dice cuál falló. Importar un
 * clon a medio mover sería darle al usuario una timeline que parece correcta y no lo es, que es el
 * tipo de fallo más caro de esta historia.
 */
function moverCuesEnDrt(drt, movimientos) {
  const entradas = leerZip(drt);
  const secuencia = entradas.find((entrada) => /^SeqContainer\/.+\.xml$/u.test(entrada.nombre));
  if (!secuencia) return { ok: false, motivo: "el DRT no trae el XML de la secuencia" };

  const xml = secuencia.datos.toString("utf8");
  const inicioZona = xml.indexOf("<SubtitleTrackVec>");
  const finZona = xml.indexOf("</SubtitleTrackVec>");
  if (inicioZona < 0 || finZona < 0 || finZona < inicioZona) {
    return { ok: false, motivo: "el XML de la secuencia no tiene pista de subtítulos" };
  }
  let zona = xml.slice(inicioZona, finZona);

  for (const { de, a } of movimientos) {
    if (!Number.isInteger(de) || !Number.isInteger(a) || a < 0) {
      return { ok: false, motivo: `movimiento no válido: ${de} → ${a}` };
    }
    const marca = `<Start>${de}</Start>`;
    const veces = zona.split(marca).length - 1;
    if (veces !== 1) {
      return { ok: false, motivo: `el fotograma ${de} aparece ${veces} veces en la pista y tenía que ser exactamente una` };
    }
    zona = zona.replace(marca, `<Start>${a}</Start>`);
  }

  secuencia.datos = Buffer.from(xml.slice(0, inicioZona) + zona + xml.slice(finZona), "utf8");
  return { ok: true, drt: escribirZip(entradas), cuesMovidos: movimientos.length };
}

/** Los fotogramas de inicio de todos los cues de subtítulo de un DRT, para poder verificar. */
function iniciosDeSubtitulos(drt) {
  const secuencia = leerZip(drt).find((entrada) => /^SeqContainer\/.+\.xml$/u.test(entrada.nombre));
  if (!secuencia) return [];
  const xml = secuencia.datos.toString("utf8");
  const zona = xml.slice(xml.indexOf("<SubtitleTrackVec>"), xml.indexOf("</SubtitleTrackVec>"));
  return [...zona.matchAll(/<Start>(\d+)<\/Start>/gu)].map((coincidencia) => Number(coincidencia[1]));
}

module.exports = { leerZip, escribirZip, moverCuesEnDrt, iniciosDeSubtitulos };
