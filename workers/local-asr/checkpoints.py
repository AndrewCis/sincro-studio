"""Validated prefix recovery for local ASR fragment checkpoints."""

from __future__ import annotations

import json
from collections.abc import Collection
from pathlib import Path
from typing import Any


def read_json_list(path: Path) -> list[dict[str, Any]]:
    try:
        value = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return []
    if not isinstance(value, list):
        return []
    return [item for item in value if isinstance(item, dict)]


def _transcription_prefix(
    saved: list[dict[str, Any]],
    chunks: list[dict[str, Any]],
    reusable_precisions: Collection[str] | None,
) -> list[dict[str, Any]]:
    """
    El prefijo válido, con `reusable_precisions` en `None` para decir «no mires la precisión».

    Esa variante sólo la usa `unusable_transcription_precisions` para saber cuánto se pierde por la
    precisión y cuánto se habría perdido de todas formas. Nadie más debería llamarla sin mirarla:
    ése era exactamente el fallo.
    """
    prefix: list[dict[str, Any]] = []
    for index, chunk in enumerate(chunks):
        if index >= len(saved):
            break
        item = saved[index]
        if (
            item.get("index") != chunk["index"]
            or item.get("start_ms") != chunk["start_ms"]
            or item.get("end_ms") != chunk["end_ms"]
            or not isinstance(item.get("text"), str)
        ):
            break
        # La precisión guardada viaja con el fragmento recuperado. Sin esto, reanudar un trabajo
        # borraría la única constancia de con cuántos bits se transcribió cada trozo: el resultado
        # diría «nf4» —la del intento que lo terminó— sobre fragmentos que salieron en float16.
        saved_precision = item.get("precision")
        recovered = {**chunk, "text": item["text"]}
        if saved_precision is None:
            # Checkpoint anterior a este campo. Se acepta —cuando se escribió, el motor sólo sabía
            # cargar float16, así que no puede ser menos fiel que lo que hoy se pide— y no se
            # inventa la precisión: se queda fuera y `used_precisions` lo cuenta aparte.
            recovered.pop("precision", None)
            prefix.append(recovered)
            continue
        if reusable_precisions is not None and saved_precision not in reusable_precisions:
            # Aquí se corta el prefijo, y es el arreglo de fondo: un fragmento hecho con MENOS bits
            # de los que este intento pide no vale, porque devolverlo entrega en silencio una
            # calidad que nadie pidió mezclada con la de los fragmentos nuevos. Y un valor que este
            # motor no sabe rankear —«fp8», un número, un checkpoint editado a mano— tampoco vale:
            # no se puede demostrar que sea al menos tan fiel como lo pedido, y volver a
            # transcribirlo cuesta tarjeta pero no miente. Lo que no se hace es tragárselo.
            break
        recovered["precision"] = saved_precision
        prefix.append(recovered)
    return prefix


def matching_transcription_prefix(
    checkpoint: Path,
    chunks: list[dict[str, Any]],
    reusable_precisions: Collection[str],
) -> list[dict[str, Any]]:
    """
    Los fragmentos guardados que este intento puede dar por buenos, desde el principio y sin huecos.

    `reusable_precisions` son las precisiones cuyo texto vale para lo que se está pidiendo ahora, y
    es obligatorio a propósito: el fallo que esto viene a cerrar es precisamente que la precisión no
    se miraba, y un parámetro con valor por defecto deja abierta la puerta a que el siguiente que
    llame a esta función se vuelva a olvidar.
    """
    return _transcription_prefix(read_json_list(checkpoint), chunks, reusable_precisions)


def unusable_transcription_precisions(
    checkpoint: Path,
    chunks: list[dict[str, Any]],
    reusable_precisions: Collection[str],
) -> list[str]:
    """
    Precisiones por las que este intento tira fragmentos que, por lo demás, eran válidos.

    Sirve para poder decirlo en voz alta: volver a transcribir trabajo ya hecho es una decisión que
    el usuario nota en el reloj, y sin esto la única señal sería que el trabajo tarda lo mismo que
    la primera vez. Sólo se nombra lo que se pierde POR LA PRECISIÓN: se compara el prefijo real con
    el que habría salido sin mirarla, así que un checkpoint que se corta por geometría —o por estar
    truncado— no se apunta aquí un descarte que no es suyo.
    """
    saved = read_json_list(checkpoint)
    kept = len(_transcription_prefix(saved, chunks, reusable_precisions))
    without_check = len(_transcription_prefix(saved, chunks, None))
    seen: list[str] = []
    for item in saved[kept:without_check]:
        value = item.get("precision")
        if value is None or value in reusable_precisions:
            continue
        text = value if isinstance(value, str) and value else repr(value)
        if text not in seen:
            seen.append(text)
    return seen


def matching_alignment_prefix(
    checkpoint: Path,
    chunks: list[dict[str, Any]],
) -> list[dict[str, Any]]:
    saved = read_json_list(checkpoint)
    prefix: list[dict[str, Any]] = []
    for index, chunk in enumerate(chunks):
        if index >= len(saved):
            break
        item = saved[index]
        if (
            item.get("startMs") != chunk["start_ms"]
            or item.get("endMs") != chunk["end_ms"]
            or item.get("text") != chunk["text"].strip()
            or not isinstance(item.get("words"), list)
        ):
            break
        prefix.append(item)
    return prefix
