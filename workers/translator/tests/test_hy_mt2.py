import json
import sys
import unittest
from pathlib import Path

WORKER_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(WORKER_ROOT))

from hy_mt2 import (  # noqa: E402
    build_structured_prompt,
    clean_plain_translation,
    context_block_end,
    parse_structured_translations,
    subtitle_context,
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


if __name__ == "__main__":
    unittest.main()
