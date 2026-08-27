"""Varios idiomas en una sola invocación: idiomas pedidos, checkpoints por idioma y fallos aislados.

Nada de aquí carga un modelo. Lo que se comprueba es la orquestación —qué idiomas se traducen, de
dónde se reanuda cada uno, dónde escribe su checkpoint y qué pasa cuando uno revienta—, que es donde
vive el criterio de aceptación de P1-05. La calidad de la traducción necesita GPU y no se prueba
aquí.
"""

import contextlib
import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import worker  # noqa: E402
from checkpoints import source_digest  # noqa: E402
from worker import (  # noqa: E402
    LEGACY_CHECKPOINT_NAME,
    MAXIMUM_TARGET_LANGUAGES,
    LanguagePlan,
    TranslationSetup,
    WorkerFailure,
    checkpoint_path,
    language_outcome,
    requested_target_languages,
    resume_translations,
    run_blocks,
    translate_language,
    translate_languages,
    translation_result,
)

# El worker cambia `sys.stdout` al importarse porque su salida estándar es el protocolo JSONL. En
# las pruebas se devuelve a su sitio para que lo que se imprima no acabe mezclado con el protocolo.
sys.stdout = worker.PROTOCOL_OUT


def plan_for(target_language: str, translations: list[str] | None = None) -> LanguagePlan:
    recovered = translations or []
    return LanguagePlan(
        target_language=target_language,
        digest=f"digest-{target_language}",
        translations=list(recovered),
        resumed_items=len(recovered),
        resumed_from="language" if recovered else "none",
    )


def setup_for(output_dir: Path, texts: list[str], backend: str = "m2m100") -> TranslationSetup:
    return TranslationSetup(
        texts=texts,
        masked_texts=list(texts),
        marks_per_text=[{} for _ in texts],
        protected_terms=[],
        source_language="es",
        model_id="facebook/m2m100_418M",
        backend=backend,
        profile="compatibility",
        batch_size=1,
        context_cue_count=8,
        maximum_context_characters=6_000,
        output_dir=output_dir,
        checkpoint_identity="facebook/m2m100_418M",
    )


class FakeTensor:
    """Lo justo para que el worker pueda mandar el lote al dispositivo."""

    def __init__(self, value: list[str]):
        self.value = value

    def to(self, device: object) -> "FakeTensor":
        del device
        return self


class FakeTokenizer:
    def __init__(self) -> None:
        self.src_lang: str | None = None

    def get_lang_id(self, language: str) -> int:
        if language == "zz":
            # Un idioma que el modelo no conoce: así falla M2M100 de verdad con un destino que no
            # está en su vocabulario.
            raise KeyError(language)
        return len(language)

    def __call__(self, batch_texts: list[str], **options: object) -> dict[str, FakeTensor]:
        del options
        return {"input_ids": FakeTensor(list(batch_texts))}

    def batch_decode(self, generated: list[str], **options: object) -> list[str]:
        del options
        return generated


class FakeModel:
    def generate(self, input_ids: FakeTensor, **options: object) -> list[str]:
        del options
        return [f"[{text}]" for text in input_ids.value]


class FakeTorch:
    @staticmethod
    def inference_mode() -> contextlib.AbstractContextManager[None]:
        return contextlib.nullcontext()


class RequestedTargetLanguagesTests(unittest.TestCase):
    def test_reads_the_new_list(self):
        self.assertEqual(
            requested_target_languages({"target_languages": ["en", "fr"]}),
            ["en", "fr"],
        )

    def test_still_reads_the_old_single_field(self):
        # Un trabajo encolado antes de P1-05 trae sólo la cadena y tiene que seguir corriendo.
        self.assertEqual(requested_target_languages({"target_language": "en"}), ["en"])

    def test_the_list_wins_when_both_travel(self):
        self.assertEqual(
            requested_target_languages({"target_language": "en", "target_languages": ["fr", "de"]}),
            ["fr", "de"],
        )

    def test_keeps_the_order_the_user_chose_and_drops_repeats(self):
        self.assertEqual(
            requested_target_languages({"target_languages": ["pt", "en", "pt", "fr"]}),
            ["pt", "en", "fr"],
        )

    def test_rejects_more_languages_than_the_cap(self):
        muchos = [f"l{index}" for index in range(MAXIMUM_TARGET_LANGUAGES + 1)]
        with self.assertRaises(ValueError):
            requested_target_languages({"target_languages": muchos})

    def test_rejects_a_language_that_would_escape_the_job_folder(self):
        # El idioma acaba dentro del nombre del checkpoint: sin esta comprobación se escribiría
        # fuera de la carpeta del trabajo.
        for malo in ["../otro", "..\\otro", "en/fr", "", " ", "en.fr"]:
            with self.subTest(idioma=malo):
                with self.assertRaises(ValueError):
                    requested_target_languages({"target_languages": [malo]})

    def test_rejects_a_request_without_any_language(self):
        with self.assertRaises(ValueError):
            requested_target_languages({})
        with self.assertRaises(ValueError):
            requested_target_languages({"target_languages": []})
        with self.assertRaises(ValueError):
            requested_target_languages({"target_languages": "en"})


class ResumeTranslationsTests(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.output_dir = Path(self.directory.name)
        self.texts = ["Hola.", "Mundo."]
        self.digest_en = source_digest(self.texts, "es", "en", "modelo")
        self.digest_fr = source_digest(self.texts, "es", "fr", "modelo")

    def tearDown(self):
        self.directory.cleanup()

    def write(self, path: Path, digest: str, translations: list[str]) -> None:
        path.write_text(
            json.dumps({"source_digest": digest, "translations": translations}),
            encoding="utf-8",
        )

    def test_each_language_has_its_own_file(self):
        self.assertEqual(
            checkpoint_path(self.output_dir, "fr").name,
            "translation-checkpoint.fr.json",
        )

    def test_reads_the_checkpoint_of_its_own_language(self):
        self.write(checkpoint_path(self.output_dir, "en"), self.digest_en, ["Hello."])
        self.assertEqual(
            resume_translations(self.output_dir, "en", self.digest_en, 2),
            (["Hello."], "language"),
        )

    def test_falls_back_to_the_old_checkpoint_without_a_language(self):
        # Invariante 10: quien tenga a medias una hora de video actualiza la aplicación y su
        # progreso sigue sirviendo. Sin este respaldo, actualizar tiraría el trabajo empezado.
        self.write(self.output_dir / LEGACY_CHECKPOINT_NAME, self.digest_en, ["Hello."])
        self.assertEqual(
            resume_translations(self.output_dir, "en", self.digest_en, 2),
            (["Hello."], "legacy"),
        )

    def test_the_old_checkpoint_of_another_language_is_not_reused(self):
        # El digest ya incluye el idioma de destino, así que el respaldo sólo puede coincidir con
        # el suyo: no hay forma de mezclar el francés con el inglés.
        self.write(self.output_dir / LEGACY_CHECKPOINT_NAME, self.digest_en, ["Hello."])
        self.assertEqual(
            resume_translations(self.output_dir, "fr", self.digest_fr, 2),
            ([], "none"),
        )

    def test_the_language_checkpoint_wins_over_the_old_one(self):
        self.write(checkpoint_path(self.output_dir, "en"), self.digest_en, ["Hello.", "World."])
        self.write(self.output_dir / LEGACY_CHECKPOINT_NAME, self.digest_en, ["Hello."])
        self.assertEqual(
            resume_translations(self.output_dir, "en", self.digest_en, 2),
            (["Hello.", "World."], "language"),
        )


class RunBlocksTests(unittest.TestCase):
    def test_resumes_where_the_checkpoint_left_it(self):
        texts = ["uno", "dos", "tres"]
        pedidos: list[tuple[int, int]] = []
        translations = ["UNO"]

        def translate_block(indices, source, start, end):
            pedidos.append((start, end))
            return [source[index].upper() for index in indices]

        run_blocks(
            texts,
            list(texts),
            [{} for _ in texts],
            translations,
            lambda start: min(start + 2, len(texts)),
            translate_block,
            lambda start, end: None,
        )
        self.assertEqual(translations, ["UNO", "DOS", "TRES"])
        # El primer bloque arranca en el cue 1, no en el 0: lo ya traducido no se vuelve a pagar.
        self.assertEqual(pedidos, [(1, 3)])

    def test_a_lost_mark_repeats_that_cue_without_marks_before_the_checkpoint(self):
        texts = ["Cohere uno", "dos"]
        masked = ["Z0Z uno", "dos"]
        marks = [{"Z0Z": "Cohere"}, {}]
        translations: list[str] = []
        escrituras: list[tuple[int, int]] = []
        recibidos: list[list[str]] = []

        def translate_block(indices, source, start, end):
            del start, end
            recibidos.append([source[index] for index in indices])
            # El modelo se come la marca; el reintento recibe el texto sin marcar.
            return [source[index].replace("Z0Z", "") for index in indices]

        retried = run_blocks(
            texts,
            masked,
            marks,
            translations,
            lambda start: len(texts),
            translate_block,
            lambda start, end: escrituras.append((start, end)),
        )
        self.assertEqual(retried, 1)
        # El reintento llega con el texto de verdad, no con el marcado.
        self.assertEqual(recibidos, [["Z0Z uno", "dos"], ["Cohere uno"]])
        self.assertEqual(translations, ["Cohere uno", "dos"])
        # Y el checkpoint se escribe una sola vez, ya con el reintento dentro: si se escribiera
        # antes, reanudar daría por buena la traducción a la que le falta el término.
        self.assertEqual(escrituras, [(0, 2)])


class TranslateLanguageCheckpointTests(unittest.TestCase):
    """El bucle real de M2M100 con un modelo de mentira, para ver dónde escribe."""

    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.output_dir = Path(self.directory.name)

    def tearDown(self):
        self.directory.cleanup()

    def run_language(self, plan: LanguagePlan, texts: list[str]) -> list[tuple[int, str]]:
        avances: list[tuple[int, str]] = []
        retried = translate_language(
            plan,
            setup_for(self.output_dir, texts),
            FakeModel(),
            FakeTokenizer(),
            None,
            FakeTorch(),
            lambda done, detail: avances.append((done, detail)),
        )
        self.assertEqual(retried, 0)
        return avances

    def test_writes_only_its_own_checkpoint_and_leaves_the_others_alone(self):
        texts = ["Hola.", "Mundo."]
        ajeno = checkpoint_path(self.output_dir, "fr")
        ajeno.write_text(
            json.dumps({"source_digest": "otro", "translations": ["Bonjour."]}), encoding="utf-8"
        )
        antiguo = self.output_dir / LEGACY_CHECKPOINT_NAME
        antiguo.write_text(
            json.dumps({"source_digest": "viejo", "translations": ["Hello."]}), encoding="utf-8"
        )
        antes_ajeno = ajeno.read_bytes()
        antes_antiguo = antiguo.read_bytes()

        plan = plan_for("en")
        self.run_language(plan, texts)

        self.assertEqual(plan.translations, ["[Hola.]", "[Mundo.]"])
        propio = json.loads(checkpoint_path(self.output_dir, "en").read_text(encoding="utf-8"))
        self.assertEqual(propio["translations"], ["[Hola.]", "[Mundo.]"])
        self.assertEqual(propio["target_language"], "en")
        # Traducir un idioma no puede tocar el progreso de otro ni el respaldo antiguo.
        self.assertEqual(ajeno.read_bytes(), antes_ajeno)
        self.assertEqual(antiguo.read_bytes(), antes_antiguo)

    def test_a_resumed_language_only_translates_what_it_owes(self):
        texts = ["Hola.", "Mundo."]
        plan = plan_for("en", ["Hello."])
        avances = self.run_language(plan, texts)
        self.assertEqual(plan.translations, ["Hello.", "[Mundo.]"])
        self.assertEqual(avances, [(2, "cue 2/2")])

    def test_a_target_the_model_does_not_know_raises(self):
        # Y como esto sube por `translate_languages`, deja su entrada con el fallo sin tumbar a los
        # demás idiomas.
        with self.assertRaises(KeyError):
            self.run_language(plan_for("zz"), ["Hola."])


class TranslateLanguagesTests(unittest.TestCase):
    def test_a_language_that_blows_up_does_not_take_the_others_down(self):
        plans = [plan_for("en"), plan_for("fr"), plan_for("de")]
        terminados: list[str] = []

        def run_language(plan: LanguagePlan) -> dict[str, object]:
            if plan.target_language == "fr":
                raise RuntimeError("el modelo no pudo con el francés")
            return {"targetLanguage": plan.target_language, "error": None}

        def on_failure(plan: LanguagePlan, error: BaseException) -> dict[str, object]:
            return {"targetLanguage": plan.target_language, "error": str(error)}

        outcomes = translate_languages(
            plans,
            run_language,
            on_failure,
            lambda: terminados.append("idioma"),
        )
        self.assertEqual([outcome["targetLanguage"] for outcome in outcomes], ["en", "fr", "de"])
        self.assertIsNone(outcomes[0]["error"])
        self.assertIn("francés", str(outcomes[1]["error"]))
        self.assertIsNone(outcomes[2]["error"])
        # El avance cuenta los tres idiomas aunque uno se caiga: la barra no se queda esperando
        # cues que ya nadie va a traducir.
        self.assertEqual(len(terminados), 3)

    def test_cancelling_stops_instead_of_jumping_to_the_next_language(self):
        def run_language(plan: LanguagePlan) -> dict[str, object]:
            del plan
            raise KeyboardInterrupt

        with self.assertRaises(KeyboardInterrupt):
            translate_languages(
                [plan_for("en"), plan_for("fr")],
                run_language,
                lambda plan, error: {"targetLanguage": plan.target_language, "error": str(error)},
                lambda: None,
            )


class TranslationResultTests(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.setup = setup_for(Path(self.directory.name), ["Hola."])

    def tearDown(self):
        self.directory.cleanup()

    def outcome(self, target_language: str, translations: list[str], **fallo: str) -> dict:
        plan = plan_for(target_language, translations)
        return language_outcome(plan, self.setup, 12.0, 0.0, 0, 0, **fallo)

    def test_the_singular_fields_carry_the_first_language_that_worked(self):
        outcomes = [
            self.outcome("en", [], failure="se cayó", failure_code="translation_oom"),
            self.outcome("fr", ["Bonjour."]),
            self.outcome("de", ["Hallo."]),
        ]
        result = translation_result(outcomes, 30.0, 0.0)
        # Lo que hoy lee el resultado no se entera de que hubo varios idiomas.
        self.assertEqual(result["translations"], ["Bonjour."])
        self.assertEqual(result["targetLanguage"], "fr")
        self.assertEqual(
            [entry["targetLanguage"] for entry in result["results"]], ["en", "fr", "de"]
        )
        # Y el idioma que falló conserva su entrada con el fallo en vez de desaparecer.
        self.assertEqual(result["results"][0]["code"], "translation_oom")
        self.assertEqual(result["results"][0]["translations"], [])

    def test_no_language_at_all_is_a_failed_job_and_keeps_its_code(self):
        # Tragarse el fallo dejaría al proveedor sin su reintento automático: el 7B nunca caería
        # al 1.8B.
        outcomes = [self.outcome("en", [], failure="sin memoria", failure_code="translation_oom")]
        with self.assertRaises(WorkerFailure) as capturado:
            translation_result(outcomes, 30.0, 0.0)
        self.assertEqual(capturado.exception.code, "translation_oom")

    def test_a_failure_without_a_known_code_still_fails_the_job(self):
        outcomes = [self.outcome("en", [], failure="algo raro")]
        with self.assertRaises(RuntimeError):
            translation_result(outcomes, 30.0, 0.0)


if __name__ == "__main__":
    unittest.main()
