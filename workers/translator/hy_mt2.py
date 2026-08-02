"""Pure helpers for contextual, structure-preserving Hy-MT2 subtitle translation."""

from __future__ import annotations

import json
import re
from collections.abc import Sequence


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
        raise ValueError("Hy-MT2 no devolvió una lista JSON.")
    value = json.loads(raw[start : end + 1])
    if not isinstance(value, list) or len(value) != len(expected_ids):
        raise ValueError("Hy-MT2 devolvió una cantidad incorrecta de cues.")
    translations: list[str] = []
    for expected_id, item in zip(expected_ids, value, strict=True):
        if not isinstance(item, dict) or item.get("id") != expected_id:
            raise ValueError("Hy-MT2 alteró el orden o los identificadores de los cues.")
        text = item.get("text")
        if not isinstance(text, str) or not text.strip():
            raise ValueError("Hy-MT2 devolvió un cue vacío.")
        translations.append(text.strip())
    return translations


def build_plain_prompt(
    text: str,
    source_language: str,
    target_language: str,
    context: str = "",
) -> str:
    source_name = LANGUAGE_NAMES.get(source_language, source_language)
    target_name = LANGUAGE_NAMES.get(target_language, target_language)
    context_section = f"\nAdjacent subtitle context:\n{context}\n" if context else ""
    return (
        f"Translate the following video subtitle from {source_name} into {target_name}. "
        "Preserve its complete meaning, names, numbers, tone, and punctuation. "
        "Output only the translation without quotation marks or explanation."
        f"{context_section}\nSubtitle:\n{text}"
    )


def clean_plain_translation(raw: str) -> str:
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
    if not value:
        raise ValueError("Hy-MT2 devolvió una traducción vacía.")
    return value
