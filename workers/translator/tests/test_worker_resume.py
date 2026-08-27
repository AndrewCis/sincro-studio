import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

WORKER_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(WORKER_ROOT))

from checkpoints import source_digest  # noqa: E402

MODEL = "facebook/m2m100_418M"


def run_worker(request: dict) -> subprocess.CompletedProcess:
    """Lanza el worker de verdad. Sin modelo: estas pruebas sólo llegan hasta donde no hace falta.

    El entorno lleva las mismas variables de texto que le pone `LocalTranslationProvider`. El
    protocolo lleva español —mensajes de error y ahora el idioma en el avance—, así que sin ellas
    la consola de Windows escribiría en su página de códigos y la prueba mediría algo que no es lo
    que ocurre en la aplicación.
    """
    environment = dict(os.environ)
    environment["PYTHONIOENCODING"] = "utf-8"
    environment["PYTHONUTF8"] = "1"
    return subprocess.run(
        [sys.executable, str(WORKER_ROOT / "worker.py")],
        input=json.dumps(request) + "\n",
        text=True,
        encoding="utf-8",
        capture_output=True,
        env=environment,
        check=False,
    )


def messages_of(completed: subprocess.CompletedProcess) -> list[dict]:
    return [json.loads(line) for line in completed.stdout.splitlines() if line.strip()]


def write_checkpoint(path: Path, digest: str, translations: list[str]) -> None:
    path.write_text(
        json.dumps({"schema_version": 1, "source_digest": digest, "translations": translations}),
        encoding="utf-8",
    )


class TranslationWorkerResumeTests(unittest.TestCase):
    def test_returns_complete_checkpoint_without_loading_model(self):
        with tempfile.TemporaryDirectory() as directory:
            output_dir = Path(directory)
            texts = ["Hola.", "Mundo."]
            digest = source_digest(texts, "es", "en", MODEL)
            # El checkpoint sin idioma en el nombre es el de antes de P1-05, y la petición trae el
            # campo en singular: así llega un trabajo encolado ayer. Tiene que seguir corriendo.
            write_checkpoint(output_dir / "translation-checkpoint.json", digest, ["Hello.", "World."])
            request = {
                "type": "translate",
                "texts": texts,
                "source_language": "es",
                "target_language": "en",
                "output_dir": str(output_dir),
                "model": MODEL,
                "batch_size": 4,
            }
            completed = run_worker(request)
            self.assertEqual(completed.returncode, 0, completed.stderr)
            messages = messages_of(completed)
            result = next(message["result"] for message in messages if message["type"] == "result")
            self.assertEqual(result["translations"], ["Hello.", "World."])
            self.assertEqual(result["resumedItems"], 2)
            self.assertEqual(result["peakVramMiB"], 0)
            self.assertEqual(result["targetLanguage"], "en")
            self.assertEqual(len(result["results"]), 1)
            self.assertEqual(result["results"][0]["resumedFrom"], "legacy")

    def test_translates_several_languages_in_one_invocation(self):
        with tempfile.TemporaryDirectory() as directory:
            output_dir = Path(directory)
            texts = ["Hola.", "Mundo."]
            write_checkpoint(
                output_dir / "translation-checkpoint.fr.json",
                source_digest(texts, "es", "fr", MODEL),
                ["Bonjour.", "Monde."],
            )
            write_checkpoint(
                output_dir / "translation-checkpoint.en.json",
                source_digest(texts, "es", "en", MODEL),
                ["Hello.", "World."],
            )
            completed = run_worker({
                "type": "translate",
                "texts": texts,
                "source_language": "es",
                # El orden lo pone el usuario y se respeta: el francés primero porque lo pidió
                # primero, no porque el alfabeto lo diga.
                "target_languages": ["fr", "en"],
                "output_dir": str(output_dir),
                "model": MODEL,
                "batch_size": 4,
            })
            self.assertEqual(completed.returncode, 0, completed.stderr)
            result = next(
                message["result"] for message in messages_of(completed) if message["type"] == "result"
            )
            self.assertEqual(
                [entry["targetLanguage"] for entry in result["results"]], ["fr", "en"]
            )
            self.assertEqual(result["results"][0]["translations"], ["Bonjour.", "Monde."])
            self.assertEqual(result["results"][1]["translations"], ["Hello.", "World."])
            # Los campos en singular siguen ahí y traen el primer idioma que salió bien, para que
            # lo que ya los lee no se entere de que ahora hay varios.
            self.assertEqual(result["translations"], ["Bonjour.", "Monde."])
            self.assertEqual(result["targetLanguage"], "fr")
            guardado = json.loads(
                (output_dir / "translation-result.json").read_text(encoding="utf-8")
            )
            self.assertEqual(len(guardado["results"]), 2)

    def test_a_language_without_its_own_file_falls_back_to_the_old_checkpoint(self):
        with tempfile.TemporaryDirectory() as directory:
            output_dir = Path(directory)
            texts = ["Hola.", "Mundo."]
            # Así queda una carpeta a la que le pilló la actualización a medias: el inglés ya con
            # su archivo nuevo y el francés todavía en el antiguo. Sin el respaldo, el francés
            # empezaría de cero y eso es la invariante 10.
            write_checkpoint(
                output_dir / "translation-checkpoint.en.json",
                source_digest(texts, "es", "en", MODEL),
                ["Hello.", "World."],
            )
            write_checkpoint(
                output_dir / "translation-checkpoint.json",
                source_digest(texts, "es", "fr", MODEL),
                ["Bonjour.", "Monde."],
            )
            completed = run_worker({
                "type": "translate",
                "texts": texts,
                "source_language": "es",
                "target_languages": ["en", "fr"],
                "output_dir": str(output_dir),
                "model": MODEL,
                "batch_size": 4,
            })
            self.assertEqual(completed.returncode, 0, completed.stderr)
            result = next(
                message["result"] for message in messages_of(completed) if message["type"] == "result"
            )
            self.assertEqual(
                [entry["resumedFrom"] for entry in result["results"]], ["language", "legacy"]
            )
            self.assertEqual(result["results"][1]["translations"], ["Bonjour.", "Monde."])

    def test_the_progress_says_which_language_and_how_much_of_the_whole_job(self):
        with tempfile.TemporaryDirectory() as directory:
            output_dir = Path(directory)
            texts = ["Hola.", "Mundo."]
            for language in ("fr", "en"):
                write_checkpoint(
                    output_dir / f"translation-checkpoint.{language}.json",
                    source_digest(texts, "es", language, MODEL),
                    ["Uno.", "Dos."],
                )
            completed = run_worker({
                "type": "translate",
                "texts": texts,
                "source_language": "es",
                "target_languages": ["fr", "en"],
                "output_dir": str(output_dir),
                "model": MODEL,
                "batch_size": 4,
            })
            self.assertEqual(completed.returncode, 0, completed.stderr)
            avances = [
                message for message in messages_of(completed) if message["type"] == "progress"
            ]
            # El idioma va en su propio campo, no sólo dentro del texto: quien pinta la barra tiene
            # que poder decir a cuál corresponde sin leer una frase en español.
            self.assertEqual([avance["targetLanguage"] for avance in avances], ["fr", "en"])
            # El texto va **crudo, sin el idioma delante**, y esto lo afirmaba al revés.
            #
            # El idioma ya viaja en su propio campo, y quien decide si hace falta decirlo en el
            # texto es quien sabe cuántos hay, que es la aplicación. Con el prefijo aquí, el usuario
            # leía «EN · en · cue 12/900» cuando había varios —porque arriba se vuelve a anteponer—
            # y «en · cue 12/900» cuando había uno solo, donde antes de P1-05 leía «cue 12/900».
            self.assertEqual([avance["detail"] for avance in avances], [
                "2 cues recuperados",
                "2 cues recuperados",
            ])
            # La fracción cuenta los cues de los dos idiomas y no se reinicia al cambiar: si
            # volviera a cero, quien mira la barra pensaría que se colgó.
            self.assertEqual([avance["fraction"] for avance in avances], [0.5, 1.0])

    def test_rejects_a_language_that_would_write_outside_the_job_folder(self):
        with tempfile.TemporaryDirectory() as directory:
            completed = run_worker({
                "type": "translate",
                "texts": ["Hola."],
                "source_language": "es",
                "target_languages": ["../fuera"],
                "output_dir": directory,
                "model": MODEL,
            })
            self.assertEqual(completed.returncode, 1)
            errores = [message for message in messages_of(completed) if message["type"] == "error"]
            self.assertEqual(len(errores), 1)


if __name__ == "__main__":
    unittest.main()
