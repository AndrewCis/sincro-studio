"""
La precision como parametro del motor y como peldano de la escalera de memoria (P1-02).

Lo que estas pruebas defienden, en orden de importancia:

1. la precision que pide la solicitud es la que llega a la CARGA DEL MODELO — es ahi donde cambia
   el texto que se entrega, y comprobarlo en cualquier otro sitio no prueba nada (leccion de P1-19);
2. el resultado deja constancia de con que precision se transcribio CADA FRAGMENTO, no solo de con
   cual se pidio transcribir;
3. bajar la precision NO cambia la geometria y NO vuelve a transcribir lo confirmado (invariante 10);
4. sin permiso explicito el motor nunca cambia la precision por su cuenta;
5. una precision cuantizada que no se puede cumplir se dice, en vez de caer a float16 en silencio.

Nada de esto toca GPU ni modelos reales: el motor falso vive en `fake_engine.py`.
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

sys.stdout = worker.PROTOCOL_OUT

from fake_engine import (  # noqa: E402
    FakeEngine,
    FakeQuantizationConfig,
    FakeTorch,
    build_dependencies,
    cuda_out_of_memory,
)


DURATION_MS = 300_000


class PrecisionLoadOptionTests(unittest.TestCase):
    """
    Lo que se le pasa a `from_pretrained`, que es donde la precision deja de ser una palabra.

    Los valores no son de adorno: nf4 con doble cuantizacion y computo en float16 es exactamente la
    variante que se midio el 16 de agosto de 2026 (1.835 MiB de pico, 0,34 % de palabras distintas).
    Cargar otra cosa haria que las cifras del catalogo describieran un motor que no existe.
    """

    def setUp(self) -> None:
        self.torch = FakeTorch()

    def test_float16_carries_no_quantization_at_all(self) -> None:
        options = worker.precision_load_options("float16", self.torch, FakeQuantizationConfig, "cuda")
        self.assertEqual(options, {"dtype": "float16"})

    def test_int8_asks_for_llm_int8(self) -> None:
        options = worker.precision_load_options("int8", self.torch, FakeQuantizationConfig, "cuda")
        self.assertEqual(options["dtype"], "float16")
        self.assertEqual(options["quantization_config"].options, {"load_in_8bit": True})

    def test_nf4_is_the_measured_variant_and_not_a_generic_four_bit(self) -> None:
        options = worker.precision_load_options("nf4", self.torch, FakeQuantizationConfig, "cuda")
        self.assertEqual(
            options["quantization_config"].options,
            {
                "load_in_4bit": True,
                "bnb_4bit_quant_type": "nf4",
                "bnb_4bit_use_double_quant": True,
                "bnb_4bit_compute_dtype": "float16",
            },
        )
        # Los modulos que no se cuantizan se quedan en float16, que es lo que se midio.
        self.assertEqual(options["dtype"], "float16")

    def test_an_unknown_precision_is_rejected_with_a_code(self) -> None:
        with self.assertRaises(worker.WorkerFailure) as capturado:
            worker.precision_load_options("fp8", self.torch, FakeQuantizationConfig, "cuda")
        self.assertEqual(capturado.exception.code, "unsupported_precision")

    def test_quantization_outside_cuda_says_so_instead_of_falling_back(self) -> None:
        # Caer a float16 aqui seria el peor patron del proyecto: quien pidio que cupiera en poca
        # memoria se enteraria a mitad del trabajo, cuando ya no cabe.
        with self.assertRaises(worker.WorkerFailure) as capturado:
            worker.precision_load_options("nf4", self.torch, FakeQuantizationConfig, "mps")
        self.assertEqual(capturado.exception.code, "precision_unavailable")
        self.assertIn("CUDA", str(capturado.exception))
        # float16 sigue funcionando en cualquier backend: la restriccion es de bitsandbytes.
        self.assertEqual(
            worker.precision_load_options("float16", self.torch, FakeQuantizationConfig, "mps"),
            {"dtype": "float16"},
        )

    def test_without_bitsandbytes_the_quantized_precision_is_refused_not_faked(self) -> None:
        with self.assertRaises(worker.WorkerFailure) as capturado:
            worker.precision_load_options("nf4", self.torch, None, "cuda")
        self.assertEqual(capturado.exception.code, "precision_unavailable")
        self.assertEqual(
            worker.precision_load_options("float16", self.torch, None, "cuda"), {"dtype": "float16"}
        )


class PrecisionLadderShapeTests(unittest.TestCase):
    """La forma de la escalera, sin ejecutar nada."""

    LADDER = [(90_000, 120_000), (45_000, 60_000), (22_000, 30_000)]

    def test_without_a_fallback_the_ladder_is_exactly_the_chunk_ladder(self) -> None:
        steps = worker.transcription_steps(self.LADDER, "float16", None)
        self.assertEqual([step["plan"] for step in steps], self.LADDER)
        self.assertEqual({step["precision"] for step in steps}, {"float16"})
        self.assertEqual([step["geometry"] for step in steps], [0, 1, 2])

    def test_the_precision_rung_comes_before_touching_the_geometry(self) -> None:
        # Medido: bajar de float16 a nf4 libera 2.536 MiB —los pesos—, y achicar el fragmento no
        # libera los pesos. El peldano barato va primero.
        steps = worker.transcription_steps(self.LADDER, "float16", "nf4")
        self.assertEqual(
            [(step["geometry"], step["precision"]) for step in steps],
            [(0, "float16"), (0, "nf4"), (1, "nf4"), (2, "nf4")],
        )

    def test_once_the_chunk_shrinks_the_precision_does_not_go_back_up(self) -> None:
        steps = worker.transcription_steps(self.LADDER, "float16", "nf4")
        self.assertEqual([step["precision"] for step in steps if step["geometry"] > 0], ["nf4", "nf4"])

    def test_a_fallback_equal_to_the_requested_precision_adds_no_rung(self) -> None:
        steps = worker.transcription_steps(self.LADDER, "nf4", "nf4")
        self.assertEqual(len(steps), len(self.LADDER))


class UsedPrecisionTests(unittest.TestCase):
    def test_a_fragment_that_does_not_declare_its_precision_is_counted_not_assumed(self) -> None:
        seen, unknown = worker.used_precisions(
            [{"precision": "float16"}, {"precision": "nf4"}, {"text": "de una version anterior"}]
        )
        self.assertEqual(seen, ["float16", "nf4"])
        self.assertEqual(unknown, 1)

    def test_a_precision_the_engine_cannot_load_is_counted_as_unknown_too(self) -> None:
        # Segunda barrera: el prefijo ya corta ante «fp8», pero la contabilidad no puede depender de
        # que el que llama filtre antes. Colado aqui, saldria en la lista del archivo entregado como
        # si el motor supiera cargarlo.
        seen, unknown = worker.used_precisions(
            [{"precision": "float16"}, {"precision": "fp8"}, {"precision": ""}, {"precision": 4}]
        )
        self.assertEqual(seen, ["float16"])
        self.assertEqual(unknown, 3)


class ReusablePrecisionTests(unittest.TestCase):
    """
    Que checkpoint vale para que intento. La regla completa cabe en tres asertos.

    Numeros a mano y no derivados de la propia tupla: si manana alguien reordena
    `TRANSCRIPTION_PRECISIONS` —que esta ordenada por fidelidad y no por casualidad— esto tiene que
    ponerse en rojo, no seguirle la corriente.
    """

    def test_the_reference_precision_only_reuses_itself(self) -> None:
        self.assertEqual(worker.reusable_precisions("float16"), ("float16",))

    def test_each_precision_reuses_everything_more_faithful_than_itself(self) -> None:
        self.assertEqual(worker.reusable_precisions("int8"), ("float16", "int8"))
        self.assertEqual(worker.reusable_precisions("nf4"), ("float16", "int8", "nf4"))

    def test_an_unknown_precision_is_rejected_with_a_code(self) -> None:
        with self.assertRaises(worker.WorkerFailure) as capturado:
            worker.reusable_precisions("fp8")
        self.assertEqual(capturado.exception.code, "unsupported_precision")


class QuantizationAvailabilityTests(unittest.TestCase):
    """
    Detectar bitsandbytes DE VERDAD.

    La rama que avisa de su ausencia era inalcanzable: se preguntaba por `BitsAndBytesConfig`, que
    transformers expone sin tocar bitsandbytes. Comprobado en el .venv del proyecto bloqueando el
    modulo con un finder en `sys.meta_path`: la clase se importa y se construye igual.
    """

    def test_a_missing_module_means_no_quantization(self) -> None:
        self.assertFalse(worker.quantization_available(lambda name: None))

    def test_a_present_module_means_quantization(self) -> None:
        self.assertTrue(worker.quantization_available(lambda name: object()))

    def test_it_asks_for_bitsandbytes_and_not_for_the_transformers_dataclass(self) -> None:
        preguntado: list[str] = []
        worker.quantization_available(lambda name: preguntado.append(name) or object())
        self.assertEqual(preguntado, ["bitsandbytes"])

    def test_a_finder_that_raises_is_not_a_crash(self) -> None:
        # Asi se comporta un entorno con el modulo a medio importar, y asi se comporto el banco que
        # reprodujo la ausencia: `find_spec` propaga lo que lance el finder.
        def revienta(name: str) -> Any:
            raise ImportError(name, name=name)

        self.assertFalse(worker.quantization_available(revienta))


class PrecisionEndToEndTests(unittest.TestCase):
    """De la solicitud al modelo, al checkpoint y al resultado."""

    def setUp(self) -> None:
        self.directory = Path(tempfile.mkdtemp(prefix="sincro-precision-"))
        self.original_load = worker.load_dependencies
        self.original_out = worker.PROTOCOL_OUT
        self.messages = io.StringIO()
        worker.PROTOCOL_OUT = self.messages

    def tearDown(self) -> None:
        worker.load_dependencies = self.original_load
        worker.PROTOCOL_OUT = self.original_out
        shutil.rmtree(self.directory, ignore_errors=True)

    def run_worker(self, engine: FakeEngine, **overrides: Any) -> dict[str, Any]:
        worker.load_dependencies = build_dependencies(engine, DURATION_MS)
        request: dict[str, Any] = {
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
        }
        request.update(overrides)
        return worker.transcribe(request)

    def emitted(self) -> list[dict[str, Any]]:
        return [json.loads(line) for line in self.messages.getvalue().splitlines() if line.strip()]

    def codes(self) -> list[str]:
        return [item["code"] for item in self.emitted() if item["type"] == "progress" and item.get("code")]

    def checkpoint(self, name: str) -> list[dict[str, Any]]:
        return json.loads((self.directory / name).read_text(encoding="utf-8"))

    def test_a_request_without_precision_still_loads_float16(self) -> None:
        engine = FakeEngine()
        result = self.run_worker(engine)
        self.assertEqual(engine.transcription_precisions, ["float16"])
        self.assertEqual(result["metadata"]["transcriptionPrecision"], "float16")
        self.assertEqual(result["metadata"]["transcriptionPrecisionRequested"], "float16")
        self.assertEqual(result["metadata"]["transcriptionPrecisions"], ["float16"])
        self.assertEqual(result["metadata"]["transcriptionFragmentsWithoutPrecision"], 0)

    def test_the_requested_precision_reaches_the_model_load(self) -> None:
        # LA PRUEBA QUE IMPORTA: no que el worker acepte el parametro, sino que el parametro llegue
        # a donde cambia el resultado. Un motor que aceptara «nf4» y cargara float16 pasaria
        # cualquier prueba escrita sobre la solicitud.
        engine = FakeEngine()
        result = self.run_worker(engine, transcription_precision="nf4")
        self.assertEqual(engine.transcription_precisions, ["nf4"])
        self.assertEqual(result["metadata"]["transcriptionPrecision"], "nf4")
        self.assertEqual(result["metadata"]["transcriptionPrecisions"], ["nf4"])

    def test_every_fragment_records_the_precision_that_produced_it(self) -> None:
        engine = FakeEngine()
        self.run_worker(engine, transcription_precision="int8")
        guardado = self.checkpoint("cohere-checkpoint.json")
        self.assertEqual([item["precision"] for item in guardado], ["int8", "int8", "int8"])

    def test_an_unknown_precision_stops_the_job_before_loading_anything(self) -> None:
        engine = FakeEngine()
        with self.assertRaises(worker.WorkerFailure) as capturado:
            self.run_worker(engine, transcription_precision="fp4")
        self.assertEqual(capturado.exception.code, "unsupported_precision")
        self.assertEqual(engine.transcription_loads, [])

    def test_without_permission_the_engine_never_lowers_the_precision_on_its_own(self) -> None:
        # EL CASO DE PRODUCTO. Un trabajo que se queda sin memoria y baja a cuantizado en silencio
        # entrega subtitulos hechos con menos bits sin que nadie lo haya decidido. Sin
        # `transcription_fallback_precision` la escalera solo achica el fragmento.
        engine = FakeEngine(
            lambda stage, index, seconds: cuda_out_of_memory() if stage == "transcription" else None
        )
        with self.assertRaises(worker.WorkerFailure) as capturado:
            self.run_worker(engine)
        self.assertEqual(engine.transcription_precisions, ["float16", "float16", "float16"])
        self.assertEqual(capturado.exception.metrics["precisionsTried"], ["float16"] * 3)
        # Y el mensaje no habla de precisiones porque no se probo mas de una.
        self.assertNotIn("precisiones", str(capturado.exception))

    def test_the_precision_rung_keeps_the_geometry_and_reuses_what_was_confirmed(self) -> None:
        # EL CASO IMPORTANTE. La precision es un peldano de la escalera de P1-02 y es el barato:
        # cambia los pesos, no las fronteras de los fragmentos. Asi que el checkpoint sigue
        # coincidiendo y lo que float16 dejo confirmado NO se vuelve a transcribir (invariante 10).
        engine = FakeEngine(
            lambda stage, index, seconds: cuda_out_of_memory()
            if stage == "transcription" and engine.transcription_precisions[-1] == "float16" and index >= 1
            else None
        )
        result = self.run_worker(engine, transcription_fallback_precision="nf4")

        self.assertEqual(engine.transcription_precisions, ["float16", "nf4"])
        # Tres fragmentos procesados en total, no cuatro: el primero se transcribio una sola vez.
        self.assertEqual(engine.transcribed_seconds, [120, 120, 60])
        # La geometria no se movio: el fragmento mas largo sigue siendo el de fabrica.
        self.assertEqual(result["metadata"]["chunkLongestSeconds"], 120)
        self.assertEqual(result["metadata"]["chunkTargetSeconds"], 90)
        # Y no existe una segunda geometria en disco.
        self.assertEqual(list(self.directory.glob("cohere-checkpoint-r*.json")), [])

    def test_a_mixed_block_says_it_is_mixed_instead_of_naming_one_precision(self) -> None:
        # Si el resultado dijera solo «nf4», el subtitulo entregado estaria afirmando que todo salio
        # con cuatro bits cuando el primer fragmento salio con dieciseis. Y al reves tambien miente.
        engine = FakeEngine(
            lambda stage, index, seconds: cuda_out_of_memory()
            if stage == "transcription" and engine.transcription_precisions[-1] == "float16" and index >= 1
            else None
        )
        result = self.run_worker(engine, transcription_fallback_precision="nf4")

        self.assertEqual(result["metadata"]["transcriptionPrecisionRequested"], "float16")
        self.assertEqual(result["metadata"]["transcriptionPrecision"], "nf4")
        self.assertEqual(result["metadata"]["transcriptionPrecisions"], ["float16", "nf4"])
        self.assertEqual(
            [item["precision"] for item in self.checkpoint("cohere-checkpoint.json")],
            ["float16", "nf4", "nf4"],
        )

    def test_lowering_the_precision_is_announced_with_its_own_code(self) -> None:
        # Codigo propio y no `gpu_memory_retry`: achicar el fragmento y cambiar los bits con los que
        # se entrega el texto son dos decisiones distintas, y en un registro que se lee meses despues
        # tienen que poder distinguirse. Es la misma regla que ya siguen los otros dos avisos.
        engine = FakeEngine(
            lambda stage, index, seconds: cuda_out_of_memory()
            if stage == "transcription" and engine.transcription_precisions[-1] == "float16"
            else None
        )
        self.run_worker(engine, transcription_fallback_precision="nf4")
        self.assertEqual(self.codes(), ["precision_reduced"])
        avisos = [
            item.get("detail", "")
            for item in self.emitted()
            if item["type"] == "progress" and item.get("code") == "precision_reduced"
        ]
        # El aviso dice que el texto puede variar: es la unica consecuencia que le importa a quien
        # va a entregar el archivo.
        self.assertTrue(any("texto puede variar" in detail for detail in avisos), avisos)

    def test_after_the_precision_rung_the_chunk_ladder_still_runs(self) -> None:
        # La precision es un peldano mas, no un sustituto: si tampoco cabe con menos bits, se sigue
        # achicando el fragmento como siempre.
        engine = FakeEngine(
            lambda stage, index, seconds: cuda_out_of_memory() if stage == "transcription" else None
        )
        with self.assertRaises(worker.WorkerFailure) as capturado:
            self.run_worker(engine, transcription_fallback_precision="nf4")
        failure = capturado.exception
        self.assertEqual(failure.code, "gpu_memory_exhausted")
        self.assertEqual(engine.transcription_precisions, ["float16", "nf4", "nf4", "nf4"])
        self.assertEqual(failure.metrics["precisionsTried"], ["float16", "nf4", "nf4", "nf4"])
        self.assertEqual(failure.metrics["chunkLongestSecondsTried"], [120, 120, 60, 30])
        # Agotado todo, el mensaje dice tambien que se probo con menos bits: sin eso, el usuario no
        # sabe si le queda algo por intentar.
        self.assertIn("float16 y nf4", str(failure))

    # Las fronteras que produce la geometria de fabrica con estos 300 s: 120 + 120 + 60.
    FRAGMENTOS = ((0, 120_000), (120_000, 240_000), (240_000, 300_000))

    def write_checkpoint(self, *precisions: object) -> None:
        """Un checkpoint de otra ejecucion, con la precision que se le diga en cada fragmento."""
        entries = []
        for index, precision in enumerate(precisions):
            start_ms, end_ms = self.FRAGMENTOS[index]
            entry: dict[str, Any] = {
                "index": index,
                "start_ms": start_ms,
                "end_ms": end_ms,
                "path": str(self.directory / f"chunk-{index:04d}.wav"),
                "text": f"de otra ejecucion {index}",
            }
            if precision is not None:
                entry["precision"] = precision
            entries.append(entry)
        (self.directory / "cohere-checkpoint.json").write_text(
            json.dumps(entries), encoding="utf-8"
        )

    def test_a_checkpoint_made_with_fewer_bits_is_not_reused_by_a_later_run(self) -> None:
        # EL CASO BLOQUEANTE. Transcribio en nf4 porque no le cabia, cancelo, y relanza el mismo
        # trabajo en calidad maxima para entregarselo a un cliente. Antes recibia un archivo con los
        # trozos de nf4 dentro; ahora se retranscriben y lo entregado es lo que pidio.
        self.write_checkpoint("nf4", "nf4")
        engine = FakeEngine()
        result = self.run_worker(engine, transcription_precision="float16")

        self.assertEqual(engine.transcribed_seconds, [120, 120, 60])
        self.assertEqual(result["metadata"]["transcriptionPrecisions"], ["float16"])
        self.assertEqual(result["metadata"]["transcriptionFragmentsResumed"], 0)
        self.assertNotIn("de otra ejecucion", result["text"])

    def test_discarding_a_checkpoint_for_its_precision_is_announced_with_its_own_code(self) -> None:
        # Retranscribir lo ya hecho se nota en el reloj: sin aviso, la reanudacion tarda lo mismo que
        # la primera vez y nadie sabe por que. Y no es `precision_reduced`, que es lo contrario: alli
        # se baja la calidad, aqui se paga tiempo por no bajarla.
        self.write_checkpoint("nf4", "nf4")
        self.run_worker(FakeEngine(), transcription_precision="float16")
        self.assertEqual(self.codes(), ["precision_checkpoint_discarded"])
        avisos = [
            item.get("detail", "")
            for item in self.emitted()
            if item.get("code") == "precision_checkpoint_discarded"
        ]
        self.assertTrue(any("nf4" in detail and "float16" in detail for detail in avisos), avisos)

    def test_a_checkpoint_made_with_more_bits_is_reused_by_a_later_run(self) -> None:
        # El caso contrario no se toca: quien pide nf4 recibe el texto de float16, que es mejor que
        # lo que pidio, y no se vuelve a ocupar la tarjeta para empeorarlo.
        self.write_checkpoint("float16", "float16")
        engine = FakeEngine()
        result = self.run_worker(engine, transcription_precision="nf4")

        self.assertEqual(engine.transcribed_seconds, [60])
        self.assertEqual(result["metadata"]["transcriptionPrecisions"], ["float16", "nf4"])
        self.assertEqual(self.codes(), [])

    def test_a_checkpoint_precision_the_engine_does_not_know_is_retranscribed(self) -> None:
        # Un checkpoint editado a mano o escrito por otra version. No se puede demostrar que «fp8»
        # sea al menos tan fiel como lo pedido, asi que ni se da por bueno ni se cuela en la lista de
        # precisiones del archivo entregado.
        self.write_checkpoint("fp8")
        engine = FakeEngine()
        result = self.run_worker(engine, transcription_precision="nf4")

        self.assertEqual(engine.transcribed_seconds, [120, 120, 60])
        self.assertEqual(result["metadata"]["transcriptionPrecisions"], ["nf4"])
        self.assertEqual(self.codes(), ["precision_checkpoint_discarded"])

    def test_a_checkpoint_from_before_this_field_is_counted_not_assumed(self) -> None:
        # Un trabajo a medias de una version anterior no declara la precision de sus fragmentos.
        # Darlos por float16 seria inventarse justo lo que este campo existe para no inventar.
        (self.directory / "cohere-checkpoint.json").write_text(
            json.dumps(
                [
                    {
                        "index": 0,
                        "start_ms": 0,
                        "end_ms": 120_000,
                        "path": str(self.directory / "chunk-0000.wav"),
                        "text": "de una version anterior",
                    }
                ]
            ),
            encoding="utf-8",
        )
        engine = FakeEngine()
        result = self.run_worker(engine, transcription_precision="nf4")

        self.assertEqual(result["metadata"]["transcriptionPrecisions"], ["nf4"])
        self.assertEqual(result["metadata"]["transcriptionFragmentsWithoutPrecision"], 1)
        # Y el fragmento recuperado no se retranscribio: solo los dos que faltaban.
        self.assertEqual(engine.transcribed_seconds, [120, 60])

    def test_a_job_without_speech_declares_no_precision_at_all(self) -> None:
        engine = FakeEngine()
        worker.load_dependencies = build_dependencies(engine, DURATION_MS)
        original = worker.plan_chunks
        try:
            worker.plan_chunks = lambda speech, plan, attempt=0: []
            result = self.run_worker(engine, transcription_precision="nf4")
        finally:
            worker.plan_chunks = original
        self.assertEqual(result["metadata"]["transcriptionPrecisions"], [])
        self.assertEqual(result["metadata"]["transcriptionPrecisionRequested"], "nf4")
        self.assertEqual(engine.transcription_loads, [])


if __name__ == "__main__":
    unittest.main()
