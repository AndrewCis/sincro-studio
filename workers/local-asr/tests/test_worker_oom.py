"""
Politica automatica de memoria del worker local (P1-02).

Lo que estas pruebas defienden, en orden de importancia:

1. un OOM al ALINEAR nunca vuelve a transcribir — invariante 10: la etapa cara se paga una vez;
2. un OOM de VRAM al transcribir reduce el fragmento y reintenta;
3. los mensajes nombran el tamano REAL del fragmento, no el objetivo de la escalera;
4. agotada la escalera, falla diciendo que tamanos se probaron y sin bucle infinito;
5. lo que un intento anterior dejo confirmado en su checkpoint sigue intacto;
6. un OOM de RAM del equipo NO dispara la reduccion, porque reducir el fragmento no lo arregla;
7. el audio de los intentos fallidos no se queda para siempre en un directorio permanente.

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

# El worker desvia stdout a stderr al importarse para no ensuciar el protocolo JSONL. En pruebas
# eso dejaria la salida de unittest mezclada, asi que se devuelve el descriptor original.
sys.stdout = worker.PROTOCOL_OUT

from fake_engine import (  # noqa: E402
    FakeEngine,
    build_dependencies,
    cuda_out_of_memory,
    host_out_of_memory,
)


DURATION_MS = 300_000


class OomPolicyTests(unittest.TestCase):
    def setUp(self) -> None:
        self.directory = Path(tempfile.mkdtemp(prefix="sincro-oom-"))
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

    def checkpoint(self, name: str) -> list[dict[str, Any]]:
        return json.loads((self.directory / name).read_text(encoding="utf-8"))

    def details(self) -> list[str]:
        return [item.get("detail", "") for item in self.emitted() if item["type"] == "progress"]

    def test_gpu_oom_reduces_the_chunk_and_retries(self) -> None:
        # Revienta mientras los fragmentos pasen de 90 s. Con el plan inicial miden 120 s; tras la
        # primera reduccion, 60 s.
        def oom(stage: str, index: int, seconds: float) -> BaseException | None:
            return cuda_out_of_memory() if stage == "transcription" and seconds > 90 else None

        engine = FakeEngine(oom)
        result = self.run_worker(engine)

        self.assertEqual(result["metadata"]["chunkTargetSeconds"], 45)
        self.assertEqual(result["metadata"]["oomFallbacks"], 1)
        self.assertEqual(result["metadata"]["chunks"], 5)
        # Dos cargas del modelo: el intento que fallo y el que salio adelante. Ni una mas.
        self.assertEqual(len(engine.transcription_loads), 2)
        self.assertEqual(
            result["metadata"]["oomFallback"]["chunkTargetsTriedSeconds"], [90]
        )

    def test_the_user_is_told_the_real_chunk_size_not_the_ladder_target(self) -> None:
        # El objetivo de la escalera es solo lo que se le pide al agrupador; con habla continua
        # este estira hasta el maximo. Los fragmentos que la tarjeta proceso miden 120 s y 60 s,
        # no 90 s y 45 s, y es el numero real el que decide si vale la pena reintentar.
        def oom(stage: str, index: int, seconds: float) -> BaseException | None:
            if stage == "transcription" and seconds > 90 and index >= 1:
                return cuda_out_of_memory()
            return None

        engine = FakeEngine(oom)
        result = self.run_worker(engine)

        # Lo que la tarjeta proceso de verdad: un fragmento de 120 s antes del OOM y cinco de 60 s
        # despues. En ningun momento existio un fragmento de 90 s ni de 45 s.
        self.assertEqual(engine.transcribed_seconds, [120, 60, 60, 60, 60, 60])
        self.assertEqual(result["metadata"]["chunkLongestSeconds"], 60)
        self.assertEqual(result["metadata"]["oomFallback"]["chunkLongestSecondsTried"], [120])

        avisos = self.details()
        self.assertTrue(
            any("fragmentos de 120 s; se reintenta con 60 s" in detail for detail in avisos),
            f"el aviso tiene que nombrar el tamano real: {avisos}",
        )
        self.assertFalse(
            any("se reintenta con 45 s" in detail for detail in avisos),
            f"45 s es el objetivo, no el fragmento: {avisos}",
        )

    def test_the_stage_never_goes_backwards_after_a_reduction(self) -> None:
        # La barra del usuario retrocedia de «transcribiendo» a «vad» en cada reduccion. Y el aviso
        # del OOM duraba lo que tardaba la linea siguiente en pisarlo.
        def oom(stage: str, index: int, seconds: float) -> BaseException | None:
            return cuda_out_of_memory() if stage == "transcription" and seconds > 90 else None

        self.run_worker(FakeEngine(oom))

        etapas = [item["stage"] for item in self.emitted() if item["type"] == "progress"]
        primera_transcripcion = etapas.index("transcription")
        self.assertNotIn(
            "vad", etapas[primera_transcripcion:], f"la etapa no puede retroceder: {etapas}"
        )
        # Y el motivo del reintento viaja con cada linea de la pasada, no solo con una.
        con_motivo = [detail for detail in self.details() if "tras falta de memoria" in detail]
        self.assertGreaterEqual(len(con_motivo), 5, self.details())

    def test_the_checkpoint_written_before_the_oom_survives_the_retry(self) -> None:
        # El primer fragmento se transcribe y se confirma; el segundo revienta.
        def oom(stage: str, index: int, seconds: float) -> BaseException | None:
            if stage == "transcription" and seconds > 90 and index >= 1:
                return cuda_out_of_memory()
            return None

        engine = FakeEngine(oom)
        result = self.run_worker(engine)
        self.assertEqual(result["metadata"]["oomFallbacks"], 1)

        # Invariante 10: lo confirmado con el tamano anterior sigue en disco, con su geometria
        # original, y no lo ha pisado el reintento.
        anterior = self.checkpoint("cohere-checkpoint.json")
        self.assertEqual(len(anterior), 1)
        self.assertEqual((anterior[0]["start_ms"], anterior[0]["end_ms"]), (0, 120_000))

        reintento = self.checkpoint("cohere-checkpoint-r1.json")
        self.assertEqual(len(reintento), 5)
        self.assertEqual((reintento[0]["start_ms"], reintento[0]["end_ms"]), (0, 60_000))

        # El audio del intento fallido si se borra, y no pasa nada: el directorio de trabajo es
        # permanente y nadie mas lo recoge, mientras que el checkpoint sigue siendo valido sin sus
        # WAV porque cada intento los reescribe desde el PCM del trabajo antes de usarlos.
        self.assertEqual(list(self.directory.glob("chunk-0[0-9][0-9][0-9].wav")), [])
        self.assertTrue((self.directory / "chunk-r1-0000.wav").exists())

    def test_the_audio_of_a_failed_attempt_is_not_left_behind(self) -> None:
        # 18 MiB por intento y bloque en %APPDATA%: sin esto, un trabajo largo que agote la
        # escalera deja cientos de MiB de audio que ya no sirve a nadie.
        def oom(stage: str, index: int, seconds: float) -> BaseException | None:
            return cuda_out_of_memory() if stage == "transcription" and index >= 1 else None

        with self.assertRaises(worker.WorkerFailure):
            self.run_worker(FakeEngine(oom))

        self.assertEqual([item.name for item in self.directory.glob("*.wav")], [])
        # Y lo que importa conservar sigue ahi: los checkpoints de cada tamano probado.
        self.assertTrue((self.directory / "cohere-checkpoint.json").exists())
        self.assertTrue((self.directory / "cohere-checkpoint-r2.json").exists())

    def test_checkpoints_survive_even_when_every_size_fails(self) -> None:
        # Peor caso: se agota la escalera. Lo transcrito antes de cada OOM tiene que seguir ahi,
        # porque es lo unico que evita repetir horas de GPU en la siguiente ejecucion.
        def oom(stage: str, index: int, seconds: float) -> BaseException | None:
            return cuda_out_of_memory() if stage == "transcription" and index >= 2 else None

        engine = FakeEngine(oom)
        with self.assertRaises(worker.WorkerFailure):
            self.run_worker(engine)

        for nombre, esperados in (("cohere-checkpoint.json", 2), ("cohere-checkpoint-r1.json", 2)):
            guardado = self.checkpoint(nombre)
            self.assertEqual(len(guardado), esperados, nombre)
            self.assertTrue(all(item["text"] for item in guardado), nombre)
        self.assertEqual(self.checkpoint("cohere-checkpoint.json")[0]["end_ms"], 120_000)
        self.assertEqual(self.checkpoint("cohere-checkpoint-r1.json")[0]["end_ms"], 60_000)

    def test_exhausting_the_ladder_fails_naming_every_size_tried(self) -> None:
        engine = FakeEngine(lambda stage, index, seconds: cuda_out_of_memory() if stage == "transcription" else None)
        with self.assertRaises(worker.WorkerFailure) as capturado:
            self.run_worker(engine)

        failure = capturado.exception
        self.assertEqual(failure.code, "gpu_memory_exhausted")
        # El mensaje tiene que decir que se probo, o el usuario no sabe si vale la pena reintentar.
        # Y lo que se probo son fragmentos de 120, 60 y 30 s: los objetivos 90/45/22 son la peticion
        # al agrupador, no algo que la tarjeta haya visto nunca.
        self.assertIn("(120 s, 60 s y 30 s)", str(failure))
        for objetivo in ("90 s", "45 s", "22 s"):
            self.assertNotIn(objetivo, str(failure))
        assert failure.metrics is not None
        self.assertEqual(failure.metrics["chunkLongestSecondsTried"], [120, 60, 30])
        self.assertEqual(failure.metrics["chunkTargetsTriedSeconds"], [90, 45, 22])
        self.assertEqual(failure.metrics["oomAttempts"], 3)
        # Tres intentos y ni uno mas: la escalera es finita, no hay bucle.
        self.assertEqual(len(engine.transcription_loads), 3)

    def test_the_retry_limit_is_a_parameter_and_zero_means_no_retry(self) -> None:
        engine = FakeEngine(lambda stage, index, seconds: cuda_out_of_memory() if stage == "transcription" else None)
        with self.assertRaises(worker.WorkerFailure) as capturado:
            self.run_worker(engine, oom_max_retries=0)
        self.assertEqual(len(engine.transcription_loads), 1)
        self.assertEqual(capturado.exception.metrics["chunkTargetsTriedSeconds"], [90])

    def test_the_chunk_floor_is_a_parameter_of_the_engine(self) -> None:
        # Invariante 14: el suelo del fragmento es parametro, no constante del worker. Con el suelo
        # en 60 s la escalera se detiene ahi aunque se permitan cinco reintentos, porque por debajo
        # el fragmento perderia el contexto que el modelo necesita para puntuar.
        engine = FakeEngine(lambda stage, index, seconds: cuda_out_of_memory() if stage == "transcription" else None)
        with self.assertRaises(worker.WorkerFailure) as capturado:
            self.run_worker(engine, chunk_minimum_seconds=60, oom_max_retries=5)
        probados = capturado.exception.metrics["chunkTargetsTriedSeconds"]
        self.assertEqual(probados, [90, 60])
        self.assertTrue(all(tamano >= 60 for tamano in probados))
        self.assertEqual(len(engine.transcription_loads), 2)

    def test_host_memory_exhaustion_does_not_shrink_the_gpu_chunk(self) -> None:
        # Evidencia real: una ejecucion murio por RAM del sistema con la VRAM a un cuarto. Reducir
        # el fragmento habria repetido el trabajo para volver a morir igual.
        engine = FakeEngine(
            lambda stage, index, seconds: host_out_of_memory() if stage == "transcription" else None
        )
        with self.assertRaises(worker.WorkerFailure) as capturado:
            self.run_worker(engine)

        failure = capturado.exception
        self.assertEqual(failure.code, "host_memory_exhausted")
        self.assertIn("memoria del sistema", str(failure))
        self.assertIn("no lo arregla", str(failure))
        # Un unico intento: nada de reducir el fragmento.
        self.assertEqual(len(engine.transcription_loads), 1)
        self.assertEqual(failure.metrics["attempts"][0]["memory"], "host")
        self.assertEqual(list(self.directory.glob("chunk-r1-*.wav")), [])

    def test_an_oom_while_aligning_never_retranscribes(self) -> None:
        # EL CASO IMPORTANTE. Reducir el fragmento tras un OOM del alineador cambia la geometria,
        # invalida el checkpoint de transcripcion y obliga a repetir la etapa cara entera por un
        # fallo de la barata. Aqui el alineador revienta en su primera carga y se reintenta solo,
        # sobre los mismos fragmentos.
        engine = FakeEngine(
            lambda stage, index, seconds: cuda_out_of_memory()
            if stage == "alignment" and len(engine.alignment_loads) == 1
            else None
        )
        result = self.run_worker(engine)

        # Una sola transcripcion, y con la geometria original: es lo unico que hace que un OOM
        # cueste minutos y no horas (invariante 10).
        self.assertEqual(len(engine.transcription_loads), 1)
        self.assertEqual(engine.transcribed_seconds, [120, 120, 60])
        self.assertEqual(result["metadata"]["chunkTargetSeconds"], 90)
        self.assertEqual(result["metadata"]["chunkLongestSeconds"], 120)
        self.assertEqual(result["metadata"]["oomFallbacks"], 0)
        self.assertEqual(result["metadata"]["alignmentPasses"], 2)
        # Nada de una segunda geometria en disco.
        self.assertEqual(list(self.directory.glob("*-r1*")), [])
        self.assertEqual(len(engine.alignment_loads), 2)

    def test_alignment_that_never_fits_stops_without_touching_the_transcription(self) -> None:
        # Si ni reintentando cabe, el trabajo se detiene conservando la transcripcion. Fallar aqui
        # cuesta la alineacion; reducir el fragmento habria costado la transcripcion entera.
        engine = FakeEngine(
            lambda stage, index, seconds: cuda_out_of_memory() if stage == "alignment" else None
        )
        with self.assertRaises(worker.WorkerFailure) as capturado:
            self.run_worker(engine)

        failure = capturado.exception
        self.assertEqual(failure.code, "alignment_memory_exhausted")
        self.assertIn("120 s", str(failure))
        self.assertIn("sin repetir la transcripci", str(failure))
        self.assertEqual(len(engine.transcription_loads), 1)
        self.assertEqual(engine.transcribed_seconds, [120, 120, 60])
        # La transcripcion completa sigue en su checkpoint: reanudar solo repite la alineacion.
        self.assertEqual(len(self.checkpoint("cohere-checkpoint.json")), 3)
        self.assertEqual(list(self.directory.glob("cohere-checkpoint-r*.json")), [])
        # Dos cargas del alineador: la que fallo y un unico reintento. Sin avanzar ni un fragmento,
        # insistir mas solo quemaria tiempo.
        self.assertEqual(len(engine.alignment_loads), 2)

    def test_the_alignment_retry_resumes_where_it_died(self) -> None:
        # Mientras cada pasada alinee al menos un fragmento mas, reintentar sirve: se reanuda desde
        # el checkpoint de alineacion y ningun fragmento se alinea dos veces. Aqui el alineador
        # muere en el fragmento siguiente cada vez, y aun asi el trabajo sale adelante sin volver a
        # transcribir nada.
        engine = FakeEngine(
            lambda stage, index, seconds: cuda_out_of_memory()
            if stage == "alignment" and index >= len(engine.alignment_loads)
            else None
        )
        result = self.run_worker(engine)

        self.assertEqual(len(engine.alignment_loads), 3)
        self.assertEqual(engine.aligned_chunks, [0, 1, 2])
        self.assertEqual(result["metadata"]["alignmentPasses"], 3)
        self.assertEqual(len(engine.transcription_loads), 1)
        self.assertEqual(result["metadata"]["chunkTargetSeconds"], 90)

    def codes(self) -> list[str]:
        return [
            item["code"]
            for item in self.emitted()
            if item["type"] == "progress" and item.get("code")
        ]

    def test_reducing_the_chunk_is_announced_with_a_stable_code(self) -> None:
        # El aviso al usuario es texto en espanol que existe para leerse; el registro estructurado
        # por trabajo (P1-12) necesita reconocer el reintento meses despues, y buscar una frase
        # dentro de ese texto ata esa capacidad a una redaccion que cualquiera puede mejorar.
        # Con codigo, cambiar el aviso no deja el registro mudo.
        def oom(stage: str, index: int, seconds: float) -> BaseException | None:
            return cuda_out_of_memory() if stage == "transcription" and seconds > 90 else None

        self.run_worker(FakeEngine(oom))

        self.assertEqual(self.codes(), ["gpu_memory_retry"])
        # Y solo el aviso lo lleva: si lo llevara cada linea de progreso, el registro se llenaria
        # de codigos y enterraria justo el evento que se viene a buscar.
        self.assertLess(len(self.codes()), len(self.details()))

    def test_the_alignment_retry_is_announced_with_its_own_code(self) -> None:
        # Codigo propio y no el mismo: reducir el fragmento y reintentar la alineacion son dos
        # decisiones distintas de la politica, y en un registro tienen que poder distinguirse.
        engine = FakeEngine(
            lambda stage, index, seconds: cuda_out_of_memory()
            if stage == "alignment" and index >= len(engine.alignment_loads)
            else None
        )
        self.run_worker(engine)

        self.assertEqual(self.codes(), ["alignment_memory_retry", "alignment_memory_retry"])

    def test_host_memory_while_aligning_is_still_terminal(self) -> None:
        # Quedarse sin RAM del equipo no se arregla reintentando el alineador tal cual, asi que el
        # consejo tiene que seguir siendo el del host y no el de la GPU.
        engine = FakeEngine(
            lambda stage, index, seconds: host_out_of_memory() if stage == "alignment" else None
        )
        with self.assertRaises(worker.WorkerFailure) as capturado:
            self.run_worker(engine)
        self.assertEqual(capturado.exception.code, "host_memory_exhausted")
        self.assertEqual(len(engine.alignment_loads), 1)
        self.assertEqual(len(engine.transcription_loads), 1)

    def test_an_error_that_is_not_about_memory_is_not_retried(self) -> None:
        # Reintentar un fallo que no es de memoria solo multiplica el tiempo perdido y esconde la
        # causa real detras de un mensaje de OOM que no corresponde.
        engine = FakeEngine(
            lambda stage, index, seconds: ValueError("el modelo no existe") if stage == "transcription" else None
        )
        with self.assertRaises(ValueError):
            self.run_worker(engine)
        self.assertEqual(len(engine.transcription_loads), 1)

    def test_a_job_without_speech_never_enters_the_policy(self) -> None:
        engine = FakeEngine()
        worker.load_dependencies = build_dependencies(engine, DURATION_MS)
        # Sin habla no hay fragmentos que reducir; el trabajo termina vacio y sin cargar modelos.
        original = worker.plan_chunks
        try:
            worker.plan_chunks = lambda speech, plan, attempt=0: []
            result = self.run_worker(engine)
        finally:
            worker.plan_chunks = original
        self.assertEqual(result["metadata"]["chunks"], 0)
        self.assertEqual(engine.transcription_loads, [])


class GeometryTests(unittest.TestCase):
    """
    La geometria del PRIMER intento no puede moverse (invariante 10).

    Sus fronteras estan grabadas en los checkpoints de los trabajos que ya viven en disco. Si el
    minimo preferido cambiara con el objetivo tambien en el intento 0, cualquier trabajo a medias
    lanzado con `--chunk-target` distinto de 90 dejaria de coincidir en start_ms/end_ms, se
    descartaria en silencio y se retranscribiria entero solo por actualizar la aplicacion.
    """

    HABLA = [worker.Interval(0, 45_000), worker.Interval(50_000, 100_000)]

    def test_the_first_attempt_keeps_the_historical_geometry(self) -> None:
        fragmentos = worker.plan_chunks(self.HABLA, (60_000, 120_000), 0)
        self.assertEqual([(item.start_ms, item.end_ms) for item in fragmentos], [(0, 100_000)])

    def test_a_reduction_does_lower_the_minimum(self) -> None:
        # En las reducciones el minimo si baja con el objetivo: si no, el agrupador seguiria
        # estirando hasta el maximo y la reduccion no habria cambiado nada.
        fragmentos = worker.plan_chunks(self.HABLA, (30_000, 60_000), 1)
        self.assertEqual(
            [(item.start_ms, item.end_ms) for item in fragmentos], [(0, 45_000), (50_000, 100_000)]
        )

    def test_a_target_below_the_historical_minimum_is_still_valid(self) -> None:
        # El minimo historico nunca puede superar al objetivo o el agrupador rechazaria el plan.
        fragmentos = worker.plan_chunks(self.HABLA, (30_000, 30_000), 0)
        self.assertTrue(all(item.end_ms - item.start_ms <= 30_000 for item in fragmentos))

    def test_the_reported_size_is_the_longest_chunk_not_the_target(self) -> None:
        self.assertEqual(worker.longest_chunk_seconds(worker.plan_chunks(self.HABLA, (90_000, 120_000), 0)), 100)
        self.assertEqual(worker.longest_chunk_seconds([]), 0)


class FailureEnvelopeTests(unittest.TestCase):
    """El codigo del fallo tiene que llegar al proceso que invoca, no solo el texto."""

    def test_worker_failure_carries_code_and_metrics(self) -> None:
        failure = worker.WorkerFailure("sin memoria", "gpu_memory_exhausted", {"oomAttempts": 3})
        self.assertEqual(failure.code, "gpu_memory_exhausted")
        assert failure.metrics is not None
        self.assertEqual(failure.metrics["oomAttempts"], 3)
        self.assertIsInstance(failure, RuntimeError)


if __name__ == "__main__":
    unittest.main()
