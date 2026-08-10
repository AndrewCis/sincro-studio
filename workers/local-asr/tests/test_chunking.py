import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from chunking import (  # noqa: E402
    DEFAULT_MAX_OOM_RETRIES,
    DEFAULT_MINIMUM_CHUNK_TARGET_MS,
    Interval,
    VAD_PROFILES,
    attempt_suffix,
    chunk_plan_ladder,
    describe_chunk_sizes,
    group_speech_intervals,
    preferred_minimum_ms,
    reduced_chunk_plan,
)


class ChunkingTests(unittest.TestCase):
    def test_profiles_have_conservative_padding(self) -> None:
        self.assertGreater(VAD_PROFILES["conservative"]["speech_pad_ms"], VAD_PROFILES["strict"]["speech_pad_ms"])
        self.assertLess(VAD_PROFILES["conservative"]["threshold"], VAD_PROFILES["strict"]["threshold"])

    def test_groups_to_target_without_exceeding_maximum(self) -> None:
        intervals = [Interval(index * 20_000, index * 20_000 + 12_000) for index in range(12)]
        groups = group_speech_intervals(intervals, target_ms=90_000, maximum_ms=120_000)
        self.assertGreater(len(groups), 1)
        self.assertTrue(all(group.end_ms - group.start_ms <= 120_000 for group in groups))

    def test_splits_continuous_speech_at_hard_limit(self) -> None:
        groups = group_speech_intervals([Interval(0, 260_000)], target_ms=90_000, maximum_ms=120_000)
        self.assertEqual([(item.start_ms, item.end_ms) for item in groups], [(0, 120_000), (120_000, 240_000), (240_000, 260_000)])

    def test_rejects_more_than_five_minutes(self) -> None:
        with self.assertRaises(ValueError):
            group_speech_intervals([Interval(0, 1_000)], maximum_ms=300_001)


class OomLadderTests(unittest.TestCase):
    """
    La escalera de reduccion ante falta de memoria del acelerador (P1-02).

    Lo que se prueba aqui no es la aritmetica sino la propiedad que impide el bucle: la escalera es
    una lista finita, estrictamente decreciente y con suelo. El worker no puede reintentar mas
    veces de las que tenga esta lista.
    """

    def test_the_default_ladder_halves_down_to_the_floor(self) -> None:
        escalera = chunk_plan_ladder(90_000, 120_000)
        self.assertEqual(escalera, [(90_000, 120_000), (45_000, 60_000), (22_000, 30_000)])
        self.assertEqual(len(escalera), DEFAULT_MAX_OOM_RETRIES + 1)

    def test_the_ladder_is_always_finite_and_strictly_decreasing(self) -> None:
        # Con un numero absurdo de reintentos permitidos la escalera sigue terminando: es la
        # garantia estructural de que no existe bucle infinito.
        for objetivo, maximo in ((90_000, 120_000), (20_000, 20_000), (300_000, 300_000), (1_000, 5_000)):
            escalera = chunk_plan_ladder(objetivo, maximo, retries=10_000)
            self.assertLessEqual(len(escalera), 64, (objetivo, maximo))
            objetivos = [plan[0] for plan in escalera]
            self.assertEqual(objetivos, sorted(objetivos, reverse=True))
            self.assertEqual(len(set(objetivos)), len(objetivos))
            for target_ms, maximum_ms in escalera:
                # Cada plan tiene que ser valido para el agrupador o el reintento moriria por una
                # razon distinta de la que lo provoco.
                self.assertLessEqual(preferred_minimum_ms(target_ms), target_ms)
                self.assertLessEqual(target_ms, maximum_ms)
                self.assertLessEqual(maximum_ms, 300_000)

    def test_a_target_already_at_the_floor_has_nowhere_to_go(self) -> None:
        self.assertIsNone(reduced_chunk_plan(DEFAULT_MINIMUM_CHUNK_TARGET_MS, 30_000))
        self.assertEqual(chunk_plan_ladder(DEFAULT_MINIMUM_CHUNK_TARGET_MS, 30_000), [(20_000, 30_000)])

    def test_zero_retries_leaves_only_the_initial_plan(self) -> None:
        self.assertEqual(chunk_plan_ladder(90_000, 120_000, retries=0), [(90_000, 120_000)])
        self.assertEqual(chunk_plan_ladder(90_000, 120_000, retries=-5), [(90_000, 120_000)])

    def test_the_floor_is_a_parameter_not_a_constant(self) -> None:
        # Invariante 14: el tamano de fragmento pertenece al motor. Otro modelo puede tolerar
        # fragmentos mas cortos, o exigirlos mas largos.
        self.assertEqual(
            chunk_plan_ladder(90_000, 120_000, retries=5, minimum_target_ms=60_000),
            [(90_000, 120_000), (60_000, 60_000)],
        )

    def test_the_preferred_minimum_follows_the_target(self) -> None:
        # Con el objetivo de fabrica da los 60 s de siempre; al bajar el objetivo baja con el, o el
        # agrupador seguiria estirando los fragmentos y la reduccion no serviria de nada.
        self.assertEqual(preferred_minimum_ms(90_000), 60_000)
        self.assertEqual(preferred_minimum_ms(45_000), 30_000)
        self.assertGreaterEqual(preferred_minimum_ms(1), 1)

    def test_reducing_the_target_actually_produces_shorter_chunks(self) -> None:
        habla = [Interval(0, 300_000)]
        largos = group_speech_intervals(habla, 90_000, 120_000, preferred_minimum_ms(90_000))
        cortos = group_speech_intervals(habla, 45_000, 60_000, preferred_minimum_ms(45_000))
        self.assertGreater(len(cortos), len(largos))
        self.assertLessEqual(max(item.end_ms - item.start_ms for item in cortos), 60_000)

    def test_the_first_attempt_keeps_the_historical_filenames(self) -> None:
        # Renombrar los artefactos del primer intento dejaria huerfano el progreso reanudable de
        # los trabajos que ya estan en disco.
        self.assertEqual(attempt_suffix(0), "")
        self.assertEqual(attempt_suffix(1), "-r1")
        self.assertEqual(attempt_suffix(2), "-r2")

    def test_the_failure_message_enumerates_what_was_tried(self) -> None:
        # Segundos ya medidos sobre los fragmentos reales, no objetivos de la escalera.
        self.assertEqual(describe_chunk_sizes([120, 60, 30]), "120 s, 60 s y 30 s")
        self.assertEqual(describe_chunk_sizes([120]), "120 s")
        self.assertEqual(describe_chunk_sizes([]), "ninguno")

    def test_a_reduction_that_is_not_worth_a_reload_is_not_offered(self) -> None:
        # Con mas reintentos permitidos aparecia un peldano 22 s -> 20 s: un 9 % menos de fragmento
        # a cambio de una recarga completa del modelo y otra pasada del bloque entero.
        self.assertEqual(
            [plan[0] for plan in chunk_plan_ladder(90_000, 120_000, retries=6)], [90_000, 45_000, 22_000]
        )
        self.assertIsNone(reduced_chunk_plan(22_000, 30_000))
        # Una reduccion de verdad si se ofrece aunque el suelo la recorte.
        self.assertEqual(reduced_chunk_plan(90_000, 120_000, minimum_target_ms=60_000), (60_000, 60_000))


if __name__ == "__main__":
    unittest.main()

