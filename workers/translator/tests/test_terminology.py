import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from terminology import (  # noqa: E402
    MARK_PATTERN,
    MAXIMUM_PROTECTED_TERMS,
    digest_identity,
    mask_terms,
    normalise_terms,
    restore_terms,
)


class NormaliseTermsTests(unittest.TestCase):
    def test_drops_empty_and_repeated_terms(self):
        self.assertEqual(normalise_terms(["Cohere", "", "  ", "cohere", "Qwen"]), ["Cohere", "Qwen"])

    def test_longest_first_so_a_name_is_not_split_by_a_shorter_term(self):
        # Con «Studio» delante, «Sincro Studio» se marcaría a medias y el nombre viajaría partido.
        self.assertEqual(
            normalise_terms(["Studio", "Sincro Studio"])[0],
            "Sincro Studio",
        )

    def test_honours_the_cap(self):
        muchos = [f"termino-{index}" for index in range(MAXIMUM_PROTECTED_TERMS + 25)]
        self.assertEqual(len(normalise_terms(muchos)), MAXIMUM_PROTECTED_TERMS)


class MaskTermsTests(unittest.TestCase):
    def test_no_terms_leaves_the_text_untouched(self):
        texto, marcas = mask_terms("Abre Sincro Studio.", [])
        self.assertEqual(texto, "Abre Sincro Studio.")
        self.assertEqual(marcas, {})

    def test_each_occurrence_gets_its_own_mark(self):
        texto, marcas = mask_terms("Cohere y Cohere otra vez.", ["Cohere"])
        self.assertEqual(texto, f"{MARK_PATTERN.format(0)} y {MARK_PATTERN.format(1)} otra vez.")
        self.assertEqual(len(marcas), 2)
        self.assertEqual(set(marcas.values()), {"Cohere"})

    def test_matches_ignoring_case_but_restores_the_spelling_of_the_glossary(self):
        texto, marcas = mask_terms("empezamos con cohere hoy", ["Cohere"])
        devuelto, perdidas = restore_terms(texto, marcas)
        self.assertEqual(perdidas, [])
        self.assertEqual(devuelto, "empezamos con Cohere hoy")

    def test_does_not_match_inside_a_longer_word(self):
        texto, marcas = mask_terms("Vivo en Nevada.", ["ada"])
        self.assertEqual(texto, "Vivo en Nevada.")
        self.assertEqual(marcas, {})

    def test_matches_next_to_punctuation(self):
        texto, _ = mask_terms("¿Abriste Cohere?", ["Cohere"])
        self.assertEqual(texto, f"¿Abriste {MARK_PATTERN.format(0)}?")

    def test_a_multiword_term_becomes_one_mark(self):
        texto, marcas = mask_terms("Grabamos en Casa Grande hoy.", ["Casa Grande"])
        self.assertEqual(texto, f"Grabamos en {MARK_PATTERN.format(0)} hoy.")
        self.assertEqual(list(marcas.values()), ["Casa Grande"])

    def test_the_longest_term_wins(self):
        terminos = normalise_terms(["Studio", "Sincro Studio"])
        texto, marcas = mask_terms("Abre Sincro Studio.", terminos)
        self.assertEqual(texto, f"Abre {MARK_PATTERN.format(0)}.")
        self.assertEqual(list(marcas.values()), ["Sincro Studio"])


class RestoreTermsTests(unittest.TestCase):
    def test_round_trip(self):
        original = "De Casa Grande a El Faro hay veinte minutos."
        texto, marcas = mask_terms(original, normalise_terms(["Casa Grande", "El Faro"]))
        devuelto, perdidas = restore_terms(texto, marcas)
        self.assertEqual(devuelto, original)
        self.assertEqual(perdidas, [])

    def test_tolerates_spaces_inserted_by_the_model(self):
        _, marcas = mask_terms("Abre Cohere.", ["Cohere"])
        marca = next(iter(marcas))
        espaciada = " ".join(marca)
        devuelto, perdidas = restore_terms(f"Open {espaciada}.", marcas)
        self.assertEqual(perdidas, [])
        self.assertEqual(devuelto, "Open Cohere.")

    def test_reports_a_mark_the_model_swallowed(self):
        _, marcas = mask_terms("De Casa Grande a El Faro.", normalise_terms(["Casa Grande", "El Faro"]))
        primera, segunda = list(marcas)
        devuelto, perdidas = restore_terms(f"From {primera} to nowhere.", marcas)
        self.assertEqual(perdidas, [segunda])
        # Lo que sí volvió se restaura igual: la lista de perdidas es lo que decide el reintento.
        self.assertIn("Casa Grande", devuelto)

    def test_a_duplicated_mark_is_restored_everywhere(self):
        _, marcas = mask_terms("Abre Cohere.", ["Cohere"])
        marca = next(iter(marcas))
        devuelto, perdidas = restore_terms(f"{marca} and {marca}.", marcas)
        self.assertEqual(perdidas, [])
        self.assertEqual(devuelto, "Cohere and Cohere.")

    def test_no_mark_survives_a_restored_text(self):
        # La regla que hace segura la función: nunca una marca visible en un subtítulo.
        texto, marcas = mask_terms("Casa Grande y El Faro y Casa Grande.", normalise_terms(["Casa Grande", "El Faro"]))
        devuelto, perdidas = restore_terms(texto, marcas)
        self.assertEqual(perdidas, [])
        for indice in range(len(marcas)):
            self.assertNotIn(MARK_PATTERN.format(indice), devuelto)

    def test_marks_with_two_digits_do_not_collide(self):
        texto = " ".join(["Cohere"] * 12)
        marcado, marcas = mask_terms(texto, ["Cohere"])
        self.assertEqual(len(marcas), 12)
        devuelto, perdidas = restore_terms(marcado, marcas)
        self.assertEqual(perdidas, [])
        self.assertEqual(devuelto, texto)


class DigestIdentityTests(unittest.TestCase):
    def test_the_terms_change_the_identity(self):
        # Sin esto, cambiar el glosario reutilizaría un checkpoint traducido sin proteger nada.
        self.assertNotEqual(digest_identity(["Cohere"]), digest_identity([]))
        self.assertNotEqual(digest_identity(["Cohere"]), digest_identity(["Cohere", "Qwen"]))

    def test_the_same_terms_give_the_same_identity(self):
        self.assertEqual(digest_identity(["Cohere", "Qwen"]), digest_identity(["Cohere", "Qwen"]))


class RestoreBatchTests(unittest.TestCase):
    """El puente entre restaurar un cue y decidir cuál hay que traducir otra vez."""

    def setUp(self):
        sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
        from worker import restore_batch

        self.restore_batch = restore_batch

    def test_nothing_to_retry_when_every_mark_came_back(self):
        _, marcas = mask_terms("Grabamos en Casa Grande.", ["Casa Grande"])
        marca = next(iter(marcas))
        restaurados, reintentos = self.restore_batch([f"We shot at {marca}."], [0], [marcas])
        self.assertEqual(reintentos, [])
        self.assertEqual(restaurados, ["We shot at Casa Grande."])

    def test_a_cue_that_lost_a_mark_is_listed_for_retry(self):
        _, marcas = mask_terms("De Casa Grande a El Faro.", normalise_terms(["Casa Grande", "El Faro"]))
        primera = next(iter(marcas))
        _, reintentos = self.restore_batch([f"From {primera} to nowhere."], [0], [marcas])
        self.assertEqual(reintentos, [0])

    def test_only_the_broken_cue_is_retried(self):
        # El reintento cuesta una pasada más del modelo: rehacer el lote entero por un cue sería
        # pagar por doce lo que falló en uno.
        _, buenas = mask_terms("Vamos a Casa Grande.", ["Casa Grande"])
        _, malas = mask_terms("Vamos a El Faro.", ["El Faro"])
        marca_buena = next(iter(buenas))
        _, reintentos = self.restore_batch(
            [f"To {marca_buena}.", "To nowhere."],
            [0, 1],
            [buenas, malas],
        )
        self.assertEqual(reintentos, [1])

    def test_a_cue_without_terms_is_never_retried(self):
        restaurados, reintentos = self.restore_batch(["Just a line."], [0], [{}])
        self.assertEqual(reintentos, [])
        self.assertEqual(restaurados, ["Just a line."])


if __name__ == "__main__":
    unittest.main()
