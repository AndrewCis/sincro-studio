"""Pure helpers for contextual, structure-preserving Hy-MT subtitle translation.

El módulo se llama `hy_mt2` por el formato del pedido, que se escribió para Hy-MT2; desde D-106 el
modelo es Hy-MT3, que lo entiende igual (139 de 139 cues en la prueba con la que se eligió).
"""

from __future__ import annotations

import json
import re
from collections.abc import Callable, Sequence


LANGUAGE_NAMES = {
    "ar": "Arabic",
    "bn": "Bengali",
    "cs": "Czech",
    "de": "German",
    "en": "English",
    "es": "Spanish",
    "fa": "Persian",
    "fr": "French",
    "gu": "Gujarati",
    "he": "Hebrew",
    "hi": "Hindi",
    "id": "Indonesian",
    "it": "Italian",
    "ja": "Japanese",
    "kk": "Kazakh",
    "km": "Khmer",
    "ko": "Korean",
    "mn": "Mongolian",
    "mr": "Marathi",
    "ms": "Malay",
    "my": "Burmese",
    "nl": "Dutch",
    "pl": "Polish",
    "pt": "Portuguese",
    "ru": "Russian",
    "ta": "Tamil",
    "te": "Telugu",
    "th": "Thai",
    "tl": "Filipino",
    "tr": "Turkish",
    "uk": "Ukrainian",
    "ur": "Urdu",
    "vi": "Vietnamese",
    "zh": "Chinese",
}


def context_block_end(
    texts: Sequence[str],
    start: int,
    maximum_cues: int,
    maximum_characters: int,
) -> int:
    """Return an exclusive block end while always making forward progress."""
    if start < 0 or start > len(texts):
        raise IndexError("El inicio del bloque de traducción no es válido.")
    if maximum_cues < 1 or maximum_characters < 1:
        raise ValueError("Los límites del bloque de traducción deben ser positivos.")
    end = start
    characters = 0
    while end < len(texts) and end - start < maximum_cues:
        next_characters = characters + len(texts[end])
        if end > start and next_characters > maximum_characters:
            break
        characters = next_characters
        end += 1
    return end


def subtitle_context(texts: Sequence[str], start: int, end: int, radius: int = 2) -> str:
    context_start = max(0, start - radius)
    context_end = min(len(texts), end + radius)
    return "\n".join(
        f"{index + 1}: {texts[index].strip()}"
        for index in range(context_start, context_end)
        if index < start or index >= end
    )


def build_structured_prompt(
    items: Sequence[tuple[int, str]],
    source_language: str,
    target_language: str,
    context: str = "",
) -> str:
    source_name = LANGUAGE_NAMES.get(source_language, source_language)
    target_name = LANGUAGE_NAMES.get(target_language, target_language)
    payload = [{"id": identifier, "text": text} for identifier, text in items]
    context_section = (
        "\nAdjacent subtitles for context only; do not include them in the output:\n"
        f"{context}\n"
        if context
        else ""
    )
    return (
        f"Translate video subtitles from {source_name} into {target_name}.\n"
        "Use natural subtitle language while preserving the complete meaning, names, numbers, "
        "tone, punctuation, and continuity between cues. Do not summarize, explain, censor, "
        "add, or omit information.\n"
        f"{context_section}"
        "Return ONLY a valid JSON array. It must contain exactly one object for every input "
        'cue, in the same order, using exactly this schema: {"id": number, "text": "translation"}. '
        "Preserve every id exactly. Do not use Markdown.\n"
        "Subtitles to translate:\n"
        f"{json.dumps(payload, ensure_ascii=False, separators=(',', ':'))}"
    )


def parse_structured_translations(raw: str, expected_ids: Sequence[int]) -> list[str]:
    """Parse a strict cue-preserving response, tolerating only surrounding prose/fences."""
    start = raw.find("[")
    end = raw.rfind("]")
    if start < 0 or end < start:
        raise ValueError("Hy-MT no devolvió una lista JSON.")
    value = json.loads(raw[start : end + 1])
    if not isinstance(value, list) or len(value) != len(expected_ids):
        raise ValueError("Hy-MT devolvió una cantidad incorrecta de cues.")
    translations: list[str] = []
    for expected_id, item in zip(expected_ids, value, strict=True):
        if not isinstance(item, dict) or item.get("id") != expected_id:
            raise ValueError("Hy-MT alteró el orden o los identificadores de los cues.")
        text = item.get("text")
        if not isinstance(text, str) or not text.strip():
            raise ValueError("Hy-MT devolvió un cue vacío.")
        translations.append(text.strip())
    return translations


def build_plain_prompt(text: str, source_language: str, target_language: str) -> str:
    """El pedido plano de un cue suelto, **sin contexto** (D-105).

    Llevaba los cues vecinos como contexto, y con Hy-MT2 eso fue lo que rompió la traducción
    medida el 29 de noviembre de 2026 (con el 1.8B: el registro de esos trabajos dice que el 7B no
    llegó a cargarse, por el fallo de la comprobación de disco que arregla D-106): primero el modelo copiaba los vecinos con su número
    —139 cues dieron un SRT de 542—; sin números, traducía el vecino en lugar del cue, o devolvía
    la propia instrucción de «no traducir esto». Para una sola frase el contexto no compensa: el
    pedido estructurado, que sí lo lleva, sigue siendo el camino normal, y éste sólo es su respaldo.
    """
    source_name = LANGUAGE_NAMES.get(source_language, source_language)
    target_name = LANGUAGE_NAMES.get(target_language, target_language)
    return (
        f"Translate the following video subtitle from {source_name} into {target_name}. "
        "Preserve its complete meaning, names, numbers, tone, and punctuation. "
        "Output only the translation without quotation marks or explanation."
        f"\nSubtitle:\n{text}"
    )


NUMBERED_LINE = re.compile(r"^\s*\d+\s*[:.)]\s+")
# Líneas que son el pedido devuelto por el modelo, no una traducción.
PROMPT_ECHO = re.compile(
    r"^\s*(subtitle\s*:|translate the following|neighbou?ring subtitles|adjacent subtitle)",
    re.IGNORECASE,
)


def clean_plain_translation(raw: str, source: str | None = None) -> str:
    """Limpia la salida del pedido plano.

    Quita las líneas que repiten el pedido. Con `source`, además quita las líneas numeradas que
    el original no tiene: son cues que el modelo copió de donde no debía (D-105).
    """
    value = raw.strip()
    value = re.sub(r"^```(?:text)?\s*", "", value, flags=re.IGNORECASE)
    value = re.sub(r"\s*```$", "", value)
    if len(value) >= 2 and value[0] == value[-1] == '"':
        try:
            decoded = json.loads(value)
            if isinstance(decoded, str):
                value = decoded.strip()
        except json.JSONDecodeError:
            pass
    value = "\n".join(line for line in value.splitlines() if not PROMPT_ECHO.match(line)).strip()
    if source is not None and not any(NUMBERED_LINE.match(line) for line in source.splitlines()):
        value = "\n".join(line for line in value.splitlines() if not NUMBERED_LINE.match(line)).strip()
    if not value:
        raise ValueError("Hy-MT devolvió una traducción vacía.")
    return value


def plausible_translation(source: str, translated: str) -> bool:
    """Si una traducción puede ser la de ese cue, y no la de ese cue más sus vecinos.

    Los topes son holgados a propósito —un idioma puede ocupar el triple que otro—: lo que se
    busca es el caso medido, en el que un cue de cuarenta caracteres volvía con cuatro frases.
    """
    source_lines = max(1, len([line for line in source.splitlines() if line.strip()]))
    translated_lines = len([line for line in translated.splitlines() if line.strip()])
    return len(translated) <= 3 * len(source) + 40 and translated_lines <= source_lines + 1


def translate_single_plain(
    text: str,
    source_language: str,
    target_language: str,
    generate: Callable[[str, int], str],
) -> str:
    """Un cue suelto por el pedido plano, sin contexto, y sólo si lo que vuelve es creíble.

    `generate(prompt, max_new_tokens)` es el modelo; va por parámetro para poder probar esto sin
    acelerador. Si lo que vuelve no puede ser la traducción de ese cue se lanza `ValueError`: ese
    idioma falla con su motivo, que es mejor que entregar un SRT con frases de otros cues.
    """
    limit = max(128, min(1_024, len(text) * 3 + 128))
    translated = clean_plain_translation(
        generate(build_plain_prompt(text, source_language, target_language), limit),
        source=text,
    )
    if plausible_translation(text, translated):
        return translated
    raise ValueError("Hy-MT no devolvió una traducción creíble de un cue.")
