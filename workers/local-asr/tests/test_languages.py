import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from languages import aligner_language, language_code  # noqa: E402


class LanguageTests(unittest.TestCase):
    def test_maps_regional_locale_to_both_models(self) -> None:
        self.assertEqual(language_code("es-EC"), "es")
        self.assertEqual(aligner_language("es-EC"), "Spanish")
        self.assertEqual(aligner_language("en-US"), "English")
        self.assertEqual(aligner_language("pt-BR"), "Portuguese")

    def test_rejects_language_without_forced_alignment(self) -> None:
        with self.assertRaises(ValueError):
            aligner_language("ar-SA")


if __name__ == "__main__":
    unittest.main()
