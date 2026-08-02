import json
import shutil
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


class CorruptCheckpointTests(unittest.TestCase):
    """Un checkpoint danado tiene que descartarse, nunca aceptarse a medias.

    Aceptar parte de un archivo corrupto produciria un subtitulo silenciosamente incompleto en vez
    de un error, que es el peor resultado posible.
    """

    def setUp(self) -> None:
        self.directory = Path(tempfile.mkdtemp(prefix="sincro-corrupto-"))
        self.chunks = [
            {"index": 0, "start_ms": 0, "end_ms": 1000},
            {"index": 1, "start_ms": 1000, "end_ms": 2000},
        ]

    def tearDown(self) -> None:
        shutil.rmtree(self.directory, ignore_errors=True)

    def test_truncated_json_recovers_nothing(self) -> None:
        checkpoint = self.directory / "cohere-checkpoint.json"
        completo = json.dumps([{"index": 0, "start_ms": 0, "end_ms": 1000, "text": "hola"}])
        # Un corte durante la escritura deja exactamente esto.
        checkpoint.write_text(completo[: len(completo) // 2], encoding="utf-8")
        self.assertEqual(matching_transcription_prefix(checkpoint, self.chunks), [])

    def test_missing_file_recovers_nothing(self) -> None:
        self.assertEqual(
            matching_transcription_prefix(self.directory / "no-existe.json", self.chunks), []
        )

    def test_json_that_is_not_a_list_recovers_nothing(self) -> None:
        checkpoint = self.directory / "cohere-checkpoint.json"
        checkpoint.write_text(json.dumps({"index": 0, "text": "hola"}), encoding="utf-8")
        self.assertEqual(matching_transcription_prefix(checkpoint, self.chunks), [])

    def test_a_gap_stops_the_prefix_instead_of_skipping_it(self) -> None:
        # El segundo fragmento no coincide: recuperar el tercero saltandose el segundo dejaria un
        # hueco de audio sin transcribir sin que nada lo delatara.
        checkpoint = self.directory / "cohere-checkpoint.json"
        chunks = self.chunks + [{"index": 2, "start_ms": 2000, "end_ms": 3000}]
        checkpoint.write_text(json.dumps([
            {"index": 0, "start_ms": 0, "end_ms": 1000, "text": "uno"},
            {"index": 1, "start_ms": 9999, "end_ms": 9999, "text": "descolocado"},
            {"index": 2, "start_ms": 2000, "end_ms": 3000, "text": "tres"},
        ]), encoding="utf-8")
        recovered = matching_transcription_prefix(checkpoint, chunks)
        self.assertEqual(len(recovered), 1)
        self.assertEqual(recovered[0]["text"], "uno")

    def test_extra_entries_do_not_invent_chunks(self) -> None:
        # Un checkpoint de un trabajo mas largo no puede aportar fragmentos que este no pidio.
        checkpoint = self.directory / "cohere-checkpoint.json"
        checkpoint.write_text(json.dumps([
            {"index": 0, "start_ms": 0, "end_ms": 1000, "text": "uno"},
            {"index": 1, "start_ms": 1000, "end_ms": 2000, "text": "dos"},
            {"index": 2, "start_ms": 2000, "end_ms": 3000, "text": "sobra"},
        ]), encoding="utf-8")
        self.assertEqual(len(matching_transcription_prefix(checkpoint, self.chunks)), 2)

    def test_entry_without_text_is_not_accepted(self) -> None:
        checkpoint = self.directory / "cohere-checkpoint.json"
        checkpoint.write_text(json.dumps([
            {"index": 0, "start_ms": 0, "end_ms": 1000, "text": None},
        ]), encoding="utf-8")
        self.assertEqual(matching_transcription_prefix(checkpoint, self.chunks), [])

