"""Run every Python worker test suite from one cross-directory entry point."""

from __future__ import annotations

import sys
import subprocess
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]


def main() -> int:
    for relative in ("workers/shared/tests", "workers/local-asr/tests", "workers/translator/tests"):
        completed = subprocess.run(
            [sys.executable, "-m", "unittest", "discover", "-s", str(ROOT / relative), "-v"],
            cwd=ROOT,
            check=False,
        )
        if completed.returncode != 0:
            return completed.returncode
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
