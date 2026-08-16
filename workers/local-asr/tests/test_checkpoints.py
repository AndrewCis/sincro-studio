import json
import shutil
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from checkpoints import (
    matching_alignment_prefix,
    matching_transcription_prefix,
    unusable_transcription_precisions,
)

# Las tres precisiones, que es lo que puede reutilizar un intento en nf4: la mas baja acepta todo lo
# que hay por encima. Las pruebas que no van de precision usan esta para no cambiar de tema.
TODAS = ("float16", "int8", "nf4")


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
        recovered = matching_transcription_prefix(self.path, self.chunks, TODAS)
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
        self.assertEqual(matching_transcription_prefix(checkpoint, self.chunks, TODAS), [])

    def test_missing_file_recovers_nothing(self) -> None:
        self.assertEqual(
            matching_transcription_prefix(self.directory / "no-existe.json", self.chunks, TODAS), []
        )

    def test_json_that_is_not_a_list_recovers_nothing(self) -> None:
        checkpoint = self.directory / "cohere-checkpoint.json"
        checkpoint.write_text(json.dumps({"index": 0, "text": "hola"}), encoding="utf-8")
        self.assertEqual(matching_transcription_prefix(checkpoint, self.chunks, TODAS), [])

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
        recovered = matching_transcription_prefix(checkpoint, chunks, TODAS)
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
        self.assertEqual(len(matching_transcription_prefix(checkpoint, self.chunks, TODAS)), 2)

    def test_entry_without_text_is_not_accepted(self) -> None:
        checkpoint = self.directory / "cohere-checkpoint.json"
        checkpoint.write_text(json.dumps([
            {"index": 0, "start_ms": 0, "end_ms": 1000, "text": None},
        ]), encoding="utf-8")
        self.assertEqual(matching_transcription_prefix(checkpoint, self.chunks, TODAS), [])


class PrecisionCheckpointTests(unittest.TestCase):
    """
    Un checkpoint solo sirve si es del MISMO trabajo, y con otra precision no lo es.

    Lo que se defiende aqui es una regla de una linea: nunca se reutiliza texto hecho con MENOS bits
    de los que se piden; con mas, si. Sin ella, transcribir un archivo en nf4 porque no cabia y
    despues relanzarlo en «calidad maxima» devolvia un archivo con trozos de nf4 dentro.
    """

    SOLO_MAXIMA = ("float16",)
    HASTA_OCHO = ("float16", "int8")

    def setUp(self) -> None:
        self.directory = Path(tempfile.mkdtemp(prefix="sincro-precision-checkpoint-"))
        self.checkpoint = self.directory / "cohere-checkpoint.json"
        self.chunks = [
            {"index": 0, "start_ms": 0, "end_ms": 1000, "path": "a.wav"},
            {"index": 1, "start_ms": 1000, "end_ms": 2000, "path": "b.wav"},
        ]

    def tearDown(self) -> None:
        shutil.rmtree(self.directory, ignore_errors=True)

    def write(self, *precisions: object) -> None:
        entries = []
        for index, precision in enumerate(precisions):
            entry = {**self.chunks[index], "text": f"texto {index}"}
            if precision is not None:
                entry["precision"] = precision
            entries.append(entry)
        self.checkpoint.write_text(json.dumps(entries), encoding="utf-8")

    def test_a_fragment_made_with_fewer_bits_is_not_reused(self) -> None:
        # EL CASO. El usuario transcribio en nf4 porque no le cabia, cancelo, y relanza en calidad
        # maxima para entregarselo a un cliente. Devolverle el texto de nf4 seria no entregar lo que
        # pidio y ademas mezclarlo con lo que si se transcriba ahora.
        self.write("nf4", "nf4")
        self.assertEqual(matching_transcription_prefix(self.checkpoint, self.chunks, self.SOLO_MAXIMA), [])
        self.assertEqual(
            unusable_transcription_precisions(self.checkpoint, self.chunks, self.SOLO_MAXIMA), ["nf4"]
        )

    def test_a_fragment_made_with_more_bits_is_reused(self) -> None:
        # El caso contrario no le quita nada a nadie: quien pidio nf4 recibe texto de float16, que es
        # mejor que lo que pidio. Y es lo que hace que el peldano de precision de la escalera no
        # repita trabajo cuando el motor baja de float16 a nf4 (invariante 10).
        self.write("float16", "float16")
        recuperado = matching_transcription_prefix(self.checkpoint, self.chunks, TODAS)
        self.assertEqual([item["precision"] for item in recuperado], ["float16", "float16"])
        self.assertEqual(unusable_transcription_precisions(self.checkpoint, self.chunks, TODAS), [])

    def test_the_prefix_stops_at_the_first_fragment_it_cannot_reuse(self) -> None:
        # Ni se salta el malo ni se tira lo bueno: se conserva lo que vale y se retranscribe desde ahi.
        self.write("float16", "nf4")
        recuperado = matching_transcription_prefix(self.checkpoint, self.chunks, self.SOLO_MAXIMA)
        self.assertEqual([item["text"] for item in recuperado], ["texto 0"])

    def test_eight_bits_sits_between_the_other_two(self) -> None:
        self.write("int8", "int8")
        self.assertEqual(len(matching_transcription_prefix(self.checkpoint, self.chunks, self.HASTA_OCHO)), 2)
        self.assertEqual(matching_transcription_prefix(self.checkpoint, self.chunks, self.SOLO_MAXIMA), [])

    def test_a_precision_the_engine_does_not_know_is_not_swallowed(self) -> None:
        # Un checkpoint corrupto o editado a mano. No se puede demostrar que «fp8» sea al menos tan
        # fiel como lo pedido, asi que no se da por bueno: se vuelve a transcribir y se dice.
        self.write("fp8", "nf4")
        self.assertEqual(matching_transcription_prefix(self.checkpoint, self.chunks, TODAS), [])
        self.assertEqual(unusable_transcription_precisions(self.checkpoint, self.chunks, TODAS), ["fp8"])

    def test_a_precision_that_is_not_even_a_string_is_not_swallowed_either(self) -> None:
        self.write(4, None)
        self.assertEqual(matching_transcription_prefix(self.checkpoint, self.chunks, TODAS), [])
        self.assertEqual(unusable_transcription_precisions(self.checkpoint, self.chunks, TODAS), ["4"])

    def test_a_checkpoint_from_before_the_field_is_still_reusable(self) -> None:
        # Cuando se escribio, el motor solo sabia cargar float16: no puede ser menos fiel que lo que
        # hoy se pide. Se acepta sin inventarle una precision, y el recuento de «no consta» lo hace
        # `used_precisions`.
        self.write(None, None)
        recuperado = matching_transcription_prefix(self.checkpoint, self.chunks, self.SOLO_MAXIMA)
        self.assertEqual(len(recuperado), 2)
        self.assertTrue(all("precision" not in item for item in recuperado))
        self.assertEqual(
            unusable_transcription_precisions(self.checkpoint, self.chunks, self.SOLO_MAXIMA), []
        )

    def test_what_the_geometry_already_discarded_is_not_blamed_on_the_precision(self) -> None:
        # El aviso solo puede nombrar lo que se pierde POR LA PRECISION. El fragmento 1 esta
        # descolocado, asi que se habria descartado igual: apuntarselo a la precision haria que el
        # usuario leyera «se retranscribe por los bits» cuando el motivo es otro.
        self.checkpoint.write_text(json.dumps([
            {**self.chunks[0], "text": "vale", "precision": "float16"},
            {"index": 1, "start_ms": 9999, "end_ms": 9999, "text": "descolocado", "precision": "nf4"},
        ]), encoding="utf-8")
        self.assertEqual(len(matching_transcription_prefix(self.checkpoint, self.chunks, self.SOLO_MAXIMA)), 1)
        self.assertEqual(
            unusable_transcription_precisions(self.checkpoint, self.chunks, self.SOLO_MAXIMA), []
        )

