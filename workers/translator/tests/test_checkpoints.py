import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from checkpoints import recovered_translations, source_digest  # noqa: E402


class TranslationCheckpointTests(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.path = Path(self.directory.name) / "translation-checkpoint.json"
        self.texts = ["Hola.", "¿Cómo estás?"]
        self.digest = source_digest(self.texts, "es", "en", "model")

    def tearDown(self):
        self.directory.cleanup()

    def test_digest_changes_with_target_or_source_text(self):
        self.assertNotEqual(self.digest, source_digest(self.texts, "es", "fr", "model"))
        self.assertNotEqual(self.digest, source_digest(["Otro."], "es", "en", "model"))

    def test_recovers_only_string_prefix_for_matching_request(self):
        self.path.write_text(json.dumps({
            "source_digest": self.digest,
            "translations": ["Hello.", "How are you?", 4],
        }), encoding="utf-8")
        self.assertEqual(
            recovered_translations(self.path, self.digest, len(self.texts)),
            ["Hello.", "How are you?"],
        )
        self.assertEqual(recovered_translations(self.path, "other", len(self.texts)), [])


if __name__ == "__main__":
    unittest.main()
