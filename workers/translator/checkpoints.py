"""Checkpoint identity and recovery for local subtitle translation."""

from __future__ import annotations

import hashlib
import json
from pathlib import Path


def source_digest(texts: list[str], source_language: str, target_language: str, model: str) -> str:
    encoded = json.dumps(
        {
            "texts": texts,
            "source_language": source_language,
            "target_language": target_language,
            "model": model,
        },
        ensure_ascii=False,
        separators=(",", ":"),
    ).encode("utf-8")
    return hashlib.sha256(encoded).hexdigest()


def recovered_translations(path: Path, digest: str, expected_count: int) -> list[str]:
    try:
        document = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return []
    translations = document.get("translations") if isinstance(document, dict) else None
    if document.get("source_digest") != digest or not isinstance(translations, list):
        return []
    recovered: list[str] = []
    for value in translations[:expected_count]:
        if not isinstance(value, str):
            break
        recovered.append(value)
    return recovered
