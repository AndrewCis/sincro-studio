"""
El traductor de verdad, sin red y con una caché vacía (D-099).

Hasta D-099 un modelo de traducción que faltaba se bajaba aquí dentro, a escondidas: hasta 16 GB
sin barra, sin reanudación y sin mirar el espacio libre. Con el worker sin red ya no puede, y lo que
importa es **cómo** lo dice: con el código que la interfaz traduce, no con el `OSError` en inglés
de `transformers`.

Se lanza el `worker.py` real con el `transformers` real, igual que en `test_worker_resume.py`. Es
lento para una prueba unitaria —carga la biblioteca— y vale la pena: es la única que vería romperse
el reconocimiento si una versión nueva de la biblioteca cambiara la excepción.
"""

import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

WORKER_ROOT = Path(__file__).resolve().parents[1]


class TranslatorWithoutNetworkTests(unittest.TestCase):
    def test_a_missing_model_fails_with_its_code_instead_of_downloading(self) -> None:
        try:
            import transformers  # noqa: F401
        except ImportError:
            self.skipTest("transformers no está instalado en este intérprete")
        with tempfile.TemporaryDirectory() as directory:
            cache = Path(directory) / "cache-vacia"
            cache.mkdir()
            environment = dict(os.environ)
            # Lo mismo que pone `workerEnvironment()` en la aplicación, sobre una caché vacía.
            environment.update({
                "PYTHONIOENCODING": "utf-8",
                "PYTHONUTF8": "1",
                "HF_HOME": str(cache),
                "HF_HUB_OFFLINE": "1",
                "TRANSFORMERS_OFFLINE": "1",
            })
            environment.pop("HF_TOKEN", None)
            completed = subprocess.run(
                [sys.executable, str(WORKER_ROOT / "worker.py")],
                input=json.dumps({
                    "type": "translate",
                    "texts": ["Hola."],
                    "source_language": "es",
                    "target_language": "en",
                    "output_dir": directory,
                    "model": "facebook/m2m100_418M",
                    "batch_size": 4,
                }) + "\n",
                text=True,
                encoding="utf-8",
                capture_output=True,
                env=environment,
                timeout=300,
                check=False,
            )
            messages = [json.loads(line) for line in completed.stdout.splitlines() if line.strip()]
            errors = [message for message in messages if message.get("type") == "error"]
            self.assertTrue(errors, f"el worker no informó del fallo: {completed.stdout}\n{completed.stderr[-2000:]}")
            self.assertEqual(errors[-1].get("code"), "model_not_downloaded", errors[-1])
            self.assertIn("facebook/m2m100_418M", errors[-1]["error"])
            self.assertIn("Configuración → Modelos", errors[-1]["error"])
            # Y no se bajó nada: con la red cortada, la caché sigue vacía.
            self.assertEqual(list((cache / "hub").glob("models--*")) if (cache / "hub").exists() else [], [])
            self.assertNotEqual(completed.returncode, 0)


if __name__ == "__main__":
    unittest.main()
