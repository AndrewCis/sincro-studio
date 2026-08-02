import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

WORKER_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(WORKER_ROOT))

from checkpoints import source_digest  # noqa: E402


class TranslationWorkerResumeTests(unittest.TestCase):
    def test_returns_complete_checkpoint_without_loading_model(self):
        with tempfile.TemporaryDirectory() as directory:
            output_dir = Path(directory)
            texts = ["Hola.", "Mundo."]
            model = "facebook/m2m100_418M"
            digest = source_digest(texts, "es", "en", model)
            (output_dir / "translation-checkpoint.json").write_text(json.dumps({
                "schema_version": 1,
                "source_digest": digest,
                "translations": ["Hello.", "World."],
            }), encoding="utf-8")
            request = {
                "type": "translate",
                "texts": texts,
                "source_language": "es",
                "target_language": "en",
                "output_dir": str(output_dir),
                "model": model,
                "batch_size": 4,
            }
            completed = subprocess.run(
                [sys.executable, str(WORKER_ROOT / "worker.py")],
                input=json.dumps(request) + "\n",
                text=True,
                capture_output=True,
                check=False,
            )
            self.assertEqual(completed.returncode, 0, completed.stderr)
            messages = [json.loads(line) for line in completed.stdout.splitlines() if line.strip()]
            result = next(message["result"] for message in messages if message["type"] == "result")
            self.assertEqual(result["translations"], ["Hello.", "World."])
            self.assertEqual(result["resumedItems"], 2)
            self.assertEqual(result["peakVramMiB"], 0)


if __name__ == "__main__":
    unittest.main()
