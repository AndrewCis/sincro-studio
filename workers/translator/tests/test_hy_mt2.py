import json
import sys
import unittest
from pathlib import Path

WORKER_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(WORKER_ROOT))

from hy_mt2 import (  # noqa: E402
    build_plain_prompt,
    build_structured_prompt,
    clean_plain_translation,
    context_block_end,
    parse_structured_translations,
    plausible_translation,
    subtitle_context,
    translate_single_plain,
)


class HyMt2HelpersTests(unittest.TestCase):
    def test_context_blocks_respect_cue_and_character_limits(self):
        texts = ["uno", "dos", "una frase demasiado larga", "fin"]
        self.assertEqual(context_block_end(texts, 0, 2, 20), 2)
        self.assertEqual(context_block_end(texts, 2, 8, 5), 3)
        self.assertEqual(context_block_end(texts, 3, 8, 100), 4)

    def test_prompt_contains_context_and_machine_readable_ids(self):
        prompt = build_structured_prompt(
            [(4, "Él ya llegó."), (5, "Tráelo aquí.")],
            "es",
            "en",
            "3: Juan está esperando.",
        )
        self.assertIn("Spanish", prompt)
        self.assertIn("English", prompt)
        self.assertIn("Juan está esperando", prompt)
        self.assertIn('"id":4', prompt)
        self.assertIn("valid JSON array", prompt)

    def test_parser_preserves_exact_cardinality_order_and_unicode(self):
        raw = "```json\n" + json.dumps([
            {"id": 4, "text": "He is here."},
            {"id": 5, "text": "Bring him here."},
        ], ensure_ascii=False) + "\n```"
        self.assertEqual(
            parse_structured_translations(raw, [4, 5]),
            ["He is here.", "Bring him here."],
        )
        with self.assertRaisesRegex(ValueError, "identificadores"):
            parse_structured_translations('[{"id":5,"text":"Wrong"}]', [4])
        with self.assertRaisesRegex(ValueError, "cantidad"):
            parse_structured_translations('[{"id":4,"text":"Only one"}]', [4, 5])

    def test_adjacent_context_excludes_items_being_translated(self):
        texts = ["cero", "uno", "dos", "tres", "cuatro"]
        self.assertEqual(subtitle_context(texts, 2, 3), "1: cero\n2: uno\n4: tres\n5: cuatro")
        self.assertEqual(clean_plain_translation('```text\n"Hello."\n```'), "Hello.")



class PlainFallbackTests(unittest.TestCase):
    """El pedido plano de un cue suelto (D-105).

    Dos pasadas reales con Hy-MT2 1.8B, 29 de noviembre de 2026, sobre los mismos 139 cues. Se
    pidió el 7B, pero no llegó a cargarse por el fallo de la comprobación de disco que arregla D-106;
    el registro de los dos trabajos dice `tencent/Hy-MT2-1.8B`:

    1. Con el contexto numerado, el inglés salió con 542 cues: el primero decía «9: Carry out the
       transformation process. 10: Of those 500 thousand tons…».
    2. Con el contexto sin números, 171: dos cues devolvieron la instrucción («Neighboring
       subtitles, for reference only…») y cuatro tradujeron un vecino en lugar del cue.

    Por eso el cue suelto va sin contexto, y lo que vuelve se limpia y se comprueba.
    """

    CUE = "En el Ecuador tenemos un serio problema."
    ECO = (
        "We have a serious problem in Ecuador.\n"
        "9: Carry out the transformation process.\n"
        "10: Of those 500 thousand tons that are"
    )

    def test_el_pedido_plano_no_lleva_contexto(self):
        prompt = build_plain_prompt(self.CUE, "es", "en")
        self.assertIn(self.CUE, prompt)
        self.assertNotIn("Neighbo", prompt)
        self.assertNotIn("context", prompt.lower())

    def test_la_limpieza_quita_el_pedido_devuelto_y_los_vecinos_numerados(self):
        self.assertEqual(
            clean_plain_translation(self.ECO, source=self.CUE),
            "We have a serious problem in Ecuador.",
        )
        # El caso 2 medido: la instrucción devuelta como si fuera la traducción.
        with self.assertRaisesRegex(ValueError, "vacía"):
            clean_plain_translation(
                "Neighboring subtitles, for reference only. Do not translate or repeat them:",
                source="Kilogramos por año",
            )
        self.assertEqual(
            clean_plain_translation("Subtitle:\nKilograms per year", source="Kilogramos por año"),
            "Kilograms per year",
        )
        # Si el propio cue empieza por un número, no se toca: no es contexto, es el texto.
        self.assertEqual(
            clean_plain_translation("1. First step.", source="1. Primer paso."),
            "1. First step.",
        )
        with self.assertRaisesRegex(ValueError, "vacía"):
            clean_plain_translation("9: Carry out the transformation process.", source=self.CUE)

    def test_una_traduccion_con_los_vecinos_dentro_no_es_creible(self):
        self.assertTrue(plausible_translation(self.CUE, "We have a serious problem in Ecuador."))
        cuatro_frases = " ".join(["Carry out the transformation process of all those tons."] * 4)
        self.assertFalse(plausible_translation(self.CUE, cuatro_frases))
        self.assertFalse(plausible_translation("Sí.", "Yes.\nAnd then.\nAnd more."))

    def test_el_cue_suelto_se_traduce_una_vez_y_limpio(self):
        pedidos: list[str] = []

        def modelo(prompt: str, limite: int) -> str:
            pedidos.append(prompt)
            return self.ECO

        self.assertEqual(
            translate_single_plain(self.CUE, "es", "en", modelo),
            "We have a serious problem in Ecuador.",
        )
        self.assertEqual(len(pedidos), 1)
        self.assertNotIn("Neighbo", pedidos[0], "al modelo no le llega ningún vecino")

    def test_sin_nada_creible_el_idioma_falla_en_vez_de_entregar_basura(self):
        # El caso 2 medido: un vecino traducido en lugar del cue, cuatro veces más largo.
        def modelo(prompt: str, limite: int) -> str:
            return " ".join(["Of those five hundred thousand tons that are processed here."] * 4)

        with self.assertRaisesRegex(ValueError, "creíble"):
            translate_single_plain(self.CUE, "es", "en", modelo)


if __name__ == "__main__":
    unittest.main()
