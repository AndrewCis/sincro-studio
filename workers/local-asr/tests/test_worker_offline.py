"""
El worker de transcripción con un modelo que no está en el disco (D-099).

Desde D-099 el worker se lanza sin red, así que un modelo ausente ya no se busca en Hugging Face:
falla. Lo que estas pruebas defienden es **cómo** falla:

1. con el código `model_not_downloaded` y el nombre del modelo, no con el `OSError` en inglés de
   `transformers` que la persona vio el 26 de noviembre de 2026;
2. sin pasar por la escalera de memoria: un modelo ausente no se arregla con fragmentos más cortos,
   y reintentarlo así sólo gasta tiempo antes de decir lo mismo;
3. sin perder la transcripción si el que falta es el alineador (invariante 10): la etapa cara ya
   se pagó, y reanudar tiene que repetir sólo la barata.

Nada toca GPU ni modelos reales: el motor falso de `fake_engine.py` imita la excepción exacta que
dio la biblioteca. La que la provoca de verdad vive en `workers/shared/tests/test_hub.py`.
"""

from __future__ import annotations

import io
import json
import shutil
import sys
import tempfile
import unittest
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parent))
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import worker  # noqa: E402

# Igual que en `test_worker_oom.py`: el worker desvía stdout al importarse.
sys.stdout = worker.PROTOCOL_OUT

from fake_engine import FakeEngine, build_dependencies  # noqa: E402

DURATION_MS = 300_000


class ModelNotOnDiskTests(unittest.TestCase):
    def setUp(self) -> None:
        self.directory = Path(tempfile.mkdtemp(prefix="sincro-sin-modelo-"))
        self.original_load = worker.load_dependencies
        self.original_out = worker.PROTOCOL_OUT
        self.messages = io.StringIO()
        worker.PROTOCOL_OUT = self.messages

    def tearDown(self) -> None:
        worker.load_dependencies = self.original_load
        worker.PROTOCOL_OUT = self.original_out
        shutil.rmtree(self.directory, ignore_errors=True)

    def run_worker(self, engine: FakeEngine) -> dict[str, Any]:
        worker.load_dependencies = build_dependencies(engine, DURATION_MS)
        return worker.transcribe({
            "type": "transcribe",
            "audio_path": str(self.directory / "audio.wav"),
            "output_dir": str(self.directory),
            "locale": "es-EC",
            "vad_profile": "conservative",
            "compute_backend": "cuda",
            "transcription_model": "motor/transcripcion",
            "alignment_model": "motor/alineacion",
            "chunk_target_seconds": 90,
            "chunk_maximum_seconds": 120,
        })

    def details(self) -> list[str]:
        emitted = [json.loads(line) for line in self.messages.getvalue().splitlines() if line.strip()]
        return [item.get("detail", "") for item in emitted if item["type"] == "progress"]

    def test_a_missing_transcription_model_fails_with_its_code_and_no_retry(self) -> None:
        engine = FakeEngine()
        engine.missing_models = {"motor/transcripcion"}
        with self.assertRaises(worker.WorkerFailure) as capturado:
            self.run_worker(engine)

        failure = capturado.exception
        self.assertEqual(failure.code, "model_not_downloaded")
        self.assertIn("motor/transcripcion", str(failure))
        self.assertIn("Configuración → Modelos", str(failure))
        # La causa original viaja para el registro: el traceback sigue diciendo qué pasó.
        self.assertIsInstance(failure.__cause__, OSError)
        # Ni un fragmento transcrito ni una reducción: la escalera de memoria no tiene nada que
        # hacer con un modelo que no está.
        self.assertEqual(engine.transcribed_seconds, [])
        self.assertFalse(
            [detail for detail in self.details() if "Sin memoria" in detail],
            "un modelo ausente se trató como falta de memoria",
        )

    def test_a_missing_aligner_keeps_the_transcription_already_paid_for(self) -> None:
        engine = FakeEngine()
        engine.missing_models = {"motor/alineacion"}
        with self.assertRaises(worker.WorkerFailure) as capturado:
            self.run_worker(engine)

        failure = capturado.exception
        self.assertEqual(failure.code, "model_not_downloaded")
        self.assertIn("motor/alineacion", str(failure))
        # Invariante 10: la transcripción, que es la parte cara, se hizo una vez y quedó guardada
        # entera. Descargar el alineador y reanudar repetirá sólo la alineación.
        self.assertEqual(len(engine.transcription_loads), 1)
        self.assertEqual(engine.transcribed_seconds, [120, 120, 60])
        checkpoint = json.loads((self.directory / "cohere-checkpoint.json").read_text(encoding="utf-8"))
        self.assertEqual(len(checkpoint), 3)
        # Y no hubo reintento del alineador: a diferencia de un OOM, insistir no cambia nada.
        self.assertEqual(engine.alignment_loads, [])


if __name__ == "__main__":
    unittest.main()
