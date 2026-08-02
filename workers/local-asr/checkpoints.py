"""Validated prefix recovery for local ASR fragment checkpoints."""

from __future__ import annotations

import json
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


def matching_transcription_prefix(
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
            item.get("index") != chunk["index"]
            or item.get("start_ms") != chunk["start_ms"]
            or item.get("end_ms") != chunk["end_ms"]
            or not isinstance(item.get("text"), str)
        ):
            break
        prefix.append({**chunk, "text": item["text"]})
    return prefix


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
