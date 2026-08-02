import json
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from protocol import encode_jsonl  # noqa: E402


class ProtocolTests(unittest.TestCase):
    def test_spanish_round_trip_is_ascii_safe(self) -> None:
        payload = {"type": "result", "text": "El cacao está transformándose en economía."}
        encoded = encode_jsonl(payload)

        self.assertTrue(encoded.isascii())
        self.assertTrue(encoded.endswith("\n"))
        self.assertEqual(json.loads(encoded), payload)


if __name__ == "__main__":
    unittest.main()
