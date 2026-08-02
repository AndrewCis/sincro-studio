import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from checkpoints import matching_alignment_prefix, matching_transcription_prefix


class CheckpointTests(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.path = Path(self.directory.name) / "checkpoint.json"
        self.chunks = [
            {"index": 0, "start_ms": 0, "end_ms": 1_000, "path": "a.wav"},
            {"index": 1, "start_ms": 1_100, "end_ms": 2_000, "path": "b.wav"},
        ]

    def tearDown(self):
        self.directory.cleanup()

    def write(self, value):
        self.path.write_text(json.dumps(value), encoding="utf-8")

    def test_recovers_only_valid_transcription_prefix(self):
        self.write([
            {**self.chunks[0], "text": "Primero."},
            {**self.chunks[1], "start_ms": 999, "text": "Inválido."},
        ])
        recovered = matching_transcription_prefix(self.path, self.chunks)
        self.assertEqual([item["text"] for item in recovered], ["Primero."])

    def test_recovers_only_matching_alignment_prefix(self):
        transcribed = [
            {**self.chunks[0], "text": "Primero."},
            {**self.chunks[1], "text": "Segundo."},
        ]
        self.write([
            {"text": "Primero.", "startMs": 0, "endMs": 1_000, "words": [{"text": "Primero."}]},
            {"text": "Otro.", "startMs": 1_100, "endMs": 2_000, "words": []},
        ])
        recovered = matching_alignment_prefix(self.path, transcribed)
        self.assertEqual(len(recovered), 1)
        self.assertEqual(recovered[0]["text"], "Primero.")


if __name__ == "__main__":
    unittest.main()
