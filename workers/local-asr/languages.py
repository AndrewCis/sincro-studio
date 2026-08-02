"""Language mapping shared by Cohere Transcribe and Qwen Forced Aligner."""

ALIGNER_LANGUAGES = {
    "de": "German",
    "en": "English",
    "es": "Spanish",
    "fr": "French",
    "it": "Italian",
    "ja": "Japanese",
    "ko": "Korean",
    "pt": "Portuguese",
    "zh": "Chinese",
}


def language_code(locale: str) -> str:
    return locale.split("-", 1)[0].lower()


def aligner_language(locale: str) -> str:
    code = language_code(locale)
    try:
        return ALIGNER_LANGUAGES[code]
    except KeyError as error:
        raise ValueError(f"Qwen Forced Aligner no admite el idioma {locale}.") from error
