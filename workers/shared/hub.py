"""
Los modelos se cargan del disco, nunca de la red (D-099).

El proceso que lanza los workers les pone `HF_HUB_OFFLINE=1`. La aplicación descarga y verifica los
pesos con su propio gestor —con progreso, reanudación, checksum y comprobación de espacio—, así que
un worker que sale a internet al cargar un modelo sólo puede añadir fallos:

- sin conexión, el trabajo no arranca aunque los pesos estén en disco;
- con un token de Hugging Face caducado, **ni los modelos públicos cargan**: medido el 26 de
  noviembre de 2026, un token de OAuth vencido hace que el Hub conteste 401 a todo, y los cinco
  modelos del catálogo fallaban así a la vez;
- y cada trabajo le avisaba a un tercero de qué modelo se estaba usando en este equipo, en un
  producto que se vende como local.

Con la red cortada, un modelo que falta ya no se descarga a escondidas en mitad del trabajo —que es
lo que pasaba con la traducción: hasta 16 GB sin barra de progreso, sin reanudación y sin mirar el
espacio libre—. En su lugar `transformers` lanza un `OSError` cuya causa es
`huggingface_hub.errors.LocalEntryNotFoundError`, y este módulo lo convierte en un fallo con código
que la interfaz sabe traducir.
"""

from __future__ import annotations

from collections.abc import Callable, Iterator
from contextlib import contextmanager

from .devices import _exception_chain

MODEL_NOT_DOWNLOADED = "model_not_downloaded"

# Se reconoce por el nombre de la clase y no por el texto. El texto está en inglés y cambia entre
# versiones —el de `transformers` 5.14 dice «couldn't find them in the cached files»— y el nombre de
# la clase lleva estable desde que existe. Por nombre y no con `isinstance` para no importar
# `huggingface_hub` aquí: este módulo lo cargan también las pruebas, que no lo necesitan.
_MISSING_FROM_CACHE = "LocalEntryNotFoundError"

# Lo que un repositorio de modelo trae y la carga nunca lee: la ficha, la licencia, las imágenes de
# la ficha y todo lo que vive en subcarpetas (`train/`, `imgs/`, `assets/`, `demo/`…). Ningún modelo
# del catálogo pone en una subcarpeta algo que haga falta para cargarlo (revisado el 29 de noviembre
# de 2026 con los siete en caché). `fnmatch` deja que `*` cruce barras, así que `*/*` es «cualquier
# cosa dentro de una carpeta» a cualquier profundidad y nunca un archivo de la raíz.
_NOT_NEEDED_TO_LOAD = ("*/*", "*.md", "LICENSE*", "NOTICE*", ".gitattributes", "*.png", "*.jpg", "*.jpeg", "*.gif")


def is_missing_from_cache(error: BaseException) -> bool:
    """Si el fallo es «este modelo no está en el disco y no se puede ir a buscarlo»."""
    return any(
        any(cls.__name__ == _MISSING_FROM_CACHE for cls in type(item).__mro__)
        for item in _exception_chain(error)
    )


def locate_on_disk(model_id: str) -> None:
    """
    Comprueba que el modelo está en la caché **antes** de cargarlo. Sin red y al instante.

    Hace falta porque no todas las cargas avisan igual. Las clases `Auto…` lanzan
    `LocalEntryNotFoundError` cuando falta el modelo, pero una clase concreta como
    `M2M100Tokenizer` no: da por opcionales los archivos que no encuentra, recibe `None` y revienta
    al abrirlo con un `TypeError` que no dice nada —«expected str, bytes or os.PathLike object, not
    NoneType»—. Lo destapó la prueba que lanza el traductor de verdad sobre una caché vacía.

    `snapshot_download` con `local_files_only` sólo mira el disco: resuelve `refs/main` y la carpeta
    del commit, que es la disposición que deja tanto Hugging Face como el descargador de la
    aplicación (comprobado con los dos el 26 de noviembre de 2026). Si falta, lanza la excepción que
    `loading_from_disk` reconoce, así que se llama **dentro** de ese bloque.

    **Sólo se exige lo que la carga lee.** Cuando el modelo lo bajó Hugging Face, la caché guarda
    además la lista completa de archivos del repositorio (`trees/<commit>.json`), y desde
    `huggingface_hub` 1.x `snapshot_download` sin red lanza `IncompleteSnapshotError` —una subclase
    de `LocalEntryNotFoundError`— si falta **cualquiera**, aunque sea la ficha o un guion de
    entrenamiento. Medido el 29 de noviembre de 2026: Hy-MT2 7B, bajado en julio con todos sus pesos
    pero sin `train/`, el README ni la licencia (44 archivos, 4,2 MB), salía como «no descargado» y
    el perfil automático traducía con el 1.8B sin que nadie lo supiera. Por eso se ignora lo que
    lista `_NOT_NEEDED_TO_LOAD`; la configuración, el tokenizador y **cada fragmento de pesos** se
    siguen exigiendo, y si falta uno el modelo sigue saliendo como no descargado.
    """
    from huggingface_hub import snapshot_download

    snapshot_download(model_id, local_files_only=True, ignore_patterns=list(_NOT_NEEDED_TO_LOAD))


def missing_model_message(model_id: str) -> str:
    """
    El texto del fallo, en español, para el registro y el diagnóstico.

    Nombra el modelo porque es lo único que la persona no puede deducir: la interfaz traduce el
    código a su idioma con un texto genérico, y quien dé soporte necesita saber cuál era.
    """
    return (
        f"El modelo {model_id} no está descargado en este equipo. "
        "Descárgalo desde Configuración → Modelos."
    )


@contextmanager
def loading_from_disk(
    model_id: str,
    failure: Callable[[str, str], BaseException],
) -> Iterator[None]:
    """
    Envuelve la carga de un modelo y convierte «no está en el disco» en un fallo con código.

    `failure` es la clase de fallo de cada worker: los dos tienen la suya, con la misma firma
    `(mensaje, código)`, y aquí no se impone una tercera.

    Cualquier otro error pasa intacto. En particular **la falta de memoria tiene que seguir
    llegando tal cual** a la política de reintentos, que es quien decide reducir el fragmento.
    """
    try:
        yield
    except Exception as error:
        if is_missing_from_cache(error):
            raise failure(missing_model_message(model_id), MODEL_NOT_DOWNLOADED) from error
        raise
