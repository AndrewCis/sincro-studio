import os
import subprocess
import sys
import tempfile
import textwrap
import unittest
from pathlib import Path

WORKERS = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(WORKERS))

from shared.devices import GPU_MEMORY, classify_memory_error  # noqa: E402
from shared.hub import (  # noqa: E402
    MODEL_NOT_DOWNLOADED,
    is_missing_from_cache,
    loading_from_disk,
    missing_model_message,
)


class LocalEntryNotFoundError(Exception):
    """Doble con el nombre de la clase de `huggingface_hub`: lo que se reconoce es el nombre."""


class Fallo(RuntimeError):
    """La firma de los dos `WorkerFailure`: mensaje y código."""

    def __init__(self, message: str, code: str) -> None:
        super().__init__(message)
        self.code = code


def fallo_de_transformers() -> OSError:
    """La forma exacta que dio `transformers` 5.14 el 26 de noviembre de 2026 con la red cortada."""
    try:
        try:
            raise LocalEntryNotFoundError(
                "Cannot find the requested files in the disk cache and outgoing traffic has been disabled."
            )
        except LocalEntryNotFoundError as causa:
            raise OSError(
                "We couldn't connect to 'https://huggingface.co' to load the files, and couldn't find "
                "them in the cached files."
            ) from causa
    except OSError as error:
        return error


class ReconocerModeloAusente(unittest.TestCase):
    def test_reconoce_la_causa_aunque_venga_envuelta(self) -> None:
        self.assertTrue(is_missing_from_cache(fallo_de_transformers()))

    def test_reconoce_tambien_una_subclase(self) -> None:
        class Subclase(LocalEntryNotFoundError):
            pass

        self.assertTrue(is_missing_from_cache(Subclase("x")))

    def test_un_oserror_cualquiera_no_es_un_modelo_ausente(self) -> None:
        # Un archivo de pesos corrupto o un disco que no deja leer también son `OSError`, y
        # decirle a alguien «descárgalo» cuando ya lo tiene es mandarlo a repetir 4 GB para nada.
        self.assertFalse(is_missing_from_cache(OSError("Unable to load weights from model.safetensors")))
        self.assertFalse(is_missing_from_cache(PermissionError("Access is denied")))

    def test_la_cadena_no_se_confunde_con_falta_de_memoria(self) -> None:
        # La causa habla de «disk cache». Si alguien añadiera «disk» a los marcadores de memoria, un
        # modelo ausente se reintentaría como un OOM —reduciendo fragmentos, sin final— en vez de
        # decir qué falta. Esta prueba es la que lo impide.
        self.assertIsNone(classify_memory_error(fallo_de_transformers()))


class CargarDesdeDisco(unittest.TestCase):
    def test_un_modelo_ausente_sale_con_codigo_y_nombre(self) -> None:
        with self.assertRaises(Fallo) as capturado:
            with loading_from_disk("tencent/Hy-MT2-7B", Fallo):
                raise fallo_de_transformers()
        self.assertEqual(capturado.exception.code, MODEL_NOT_DOWNLOADED)
        self.assertIn("tencent/Hy-MT2-7B", str(capturado.exception))
        self.assertIn("Configuración → Modelos", str(capturado.exception))
        # La causa original se conserva para el registro: el traceback sigue diciendo qué pasó.
        self.assertIsInstance(capturado.exception.__cause__, OSError)

    def test_la_falta_de_memoria_pasa_intacta_a_la_politica(self) -> None:
        # La política de reintentos tiene que seguir viendo el OOM tal cual: es quien decide
        # reducir el fragmento, y un envoltorio aquí le quitaría la información para hacerlo.
        oom = RuntimeError("CUDA out of memory. Tried to allocate 2.00 GiB")
        with self.assertRaises(RuntimeError) as capturado:
            with loading_from_disk("CohereLabs/cohere-transcribe-03-2026", Fallo):
                raise oom
        self.assertIs(capturado.exception, oom)
        self.assertEqual(classify_memory_error(capturado.exception), GPU_MEMORY)

    def test_sin_error_no_hace_nada(self) -> None:
        with loading_from_disk("facebook/m2m100_418M", Fallo):
            valor = 1
        self.assertEqual(valor, 1)

    def test_el_mensaje_nombra_el_modelo(self) -> None:
        self.assertIn("Qwen/Qwen3-ForcedAligner-0.6B-hf", missing_model_message("Qwen/Qwen3-ForcedAligner-0.6B-hf"))


class ConTransformersDeVerdad(unittest.TestCase):
    """
    La biblioteca real, en un proceso aparte, sin red y con una caché vacía.

    Las pruebas de arriba usan un doble con la forma que se midió. Ésta es la que avisa si una
    versión nueva de `transformers` o de `huggingface_hub` cambia la excepción: sin ella, el
    reconocimiento dejaría de funcionar en silencio y la persona volvería a ver un traceback en
    inglés. Va en un subproceso porque `HF_HUB_OFFLINE` se lee al importar la biblioteca.
    """

    def test_un_modelo_que_no_esta_se_reconoce(self) -> None:
        try:
            import transformers  # noqa: F401
        except ImportError:
            self.skipTest("transformers no está instalado en este intérprete")
        programa = textwrap.dedent(
            f"""
            import sys
            sys.path.insert(0, {str(WORKERS)!r})
            from shared.hub import is_missing_from_cache, locate_on_disk
            from transformers import AutoTokenizer
            for nombre, intento in (
                ("carga", lambda: AutoTokenizer.from_pretrained("sincro-studio/modelo-que-no-existe")),
                ("comprobacion", lambda: locate_on_disk("sincro-studio/modelo-que-no-existe")),
            ):
                try:
                    intento()
                except Exception as error:
                    estado = "RECONOCIDO" if is_missing_from_cache(error) else "NO RECONOCIDO " + type(error).__name__
                    print(nombre, estado)
                else:
                    print(nombre, "ENCONTRÓ ALGO QUE NO EXISTE")
            """
        )
        with tempfile.TemporaryDirectory() as cache:
            entorno = {**os.environ, "HF_HOME": cache, "HF_HUB_OFFLINE": "1", "TRANSFORMERS_OFFLINE": "1"}
            entorno.pop("HF_TOKEN", None)
            salida = subprocess.run(
                [sys.executable, "-I", "-c", programa],
                capture_output=True,
                text=True,
                encoding="utf-8",
                env=entorno,
                timeout=180,
                check=False,
            )
        # Las dos vías: la carga de una clase `Auto…` y la comprobación explícita que usa el
        # traductor, porque `M2M100Tokenizer` no avisa por su cuenta.
        self.assertIn("carga RECONOCIDO", salida.stdout, salida.stdout + salida.stderr[-2000:])
        self.assertIn("comprobacion RECONOCIDO", salida.stdout, salida.stdout + salida.stderr[-2000:])


if __name__ == "__main__":
    unittest.main()
