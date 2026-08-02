"""Encoding helpers for the JSONL protocol shared with the Node process."""

from __future__ import annotations

import json
from typing import Any


def encode_jsonl(payload: dict[str, Any]) -> str:
    """Return an ASCII-only JSON line so Windows code pages cannot corrupt text."""
    return json.dumps(payload, ensure_ascii=True, separators=(",", ":")) + "\n"
