"""One-request JSONL worker for resumable local subtitle translation."""

from __future__ import annotations

import gc
import json
import os
import re
import sys
import time
import traceback
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from checkpoints import recovered_translations, source_digest  # noqa: E402
from terminology import (  # noqa: E402
    digest_identity,
    mask_terms,
    normalise_terms,
    restore_terms,
)
from hy_mt2 import (  # noqa: E402
    build_structured_prompt,
    context_block_end,
    parse_structured_translations,
    subtitle_context,
    translate_single_plain,
)
from shared.devices import (  # noqa: E402
    available_backends,
    backend_notice,
    device_string,
    peak_memory_mib,
    release_memory,
    select_backend,
)
from shared.hub import loading_from_disk, locate_on_disk  # noqa: E402

PROTOCOL_OUT = sys.stdout
sys.stdout = sys.stderr

# Cuántos idiomas admite una misma petición. Es el mismo número que `MAXIMUM_TRANSLATION_TARGETS`
# en `apps/desktop/src/translation-targets.ts`, repetido aquí a propósito porque el worker no puede
# importar TypeScript y una petición con cien idiomas es una noche entera de acelerador pedida por
# equivocación.
MAXIMUM_TARGET_LANGUAGES = 8

# El checkpoint de antes de P1-05, sin idioma en el nombre. Se lee como respaldo y no se escribe
# nunca: ver `resume_translations`.
LEGACY_CHECKPOINT_NAME = "translation-checkpoint.json"

# El idioma acaba dentro de un nombre de archivo, así que se comprueba antes de tocarlo. Sin esto,
# un «..\algo» venido de donde sea escribiría el checkpoint fuera de la carpeta del trabajo.
LANGUAGE_PATTERN = re.compile(r"^[A-Za-z][A-Za-z0-9_-]{0,15}$")


class WorkerFailure(RuntimeError):
    def __init__(self, message: str, code: str):
        super().__init__(message)
        self.code = code


def emit(payload: dict[str, Any]) -> None:
    PROTOCOL_OUT.write(json.dumps(payload, ensure_ascii=False, separators=(",", ":")) + "\n")
    PROTOCOL_OUT.flush()


def progress(
    stage: str,
    fraction: float | None,
    detail: str = "",
    target_language: str | None = None,
) -> None:
    """Un avance del trabajo.

    El idioma viaja en su propio campo y no sólo dentro del texto: quien pinta la barra tiene que
    poder decir a cuál de los idiomas corresponde sin leer una frase, y el texto de la interfaz se
    escribe allí, no aquí.
    """
    payload: dict[str, Any] = {"type": "progress", "stage": stage, "fraction": fraction}
    if detail:
        payload["detail"] = detail
    if target_language:
        payload["targetLanguage"] = target_language
    emit(payload)


def atomic_json(path: Path, value: Any) -> None:
    temporary = path.with_suffix(path.suffix + f".{os.getpid()}.tmp")
    temporary.write_text(json.dumps(value, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    temporary.replace(path)


def is_cuda_oom(error: BaseException) -> bool:
    text = str(error).lower()
    return "cuda" in text and ("out of memory" in text or "memory allocation" in text)


def checkpoint_payload(
    digest: str,
    source_language: str,
    target_language: str,
    model_id: str,
    backend: str,
    profile: str,
    translations: list[str],
) -> dict[str, Any]:
    return {
        "schema_version": 2,
        "source_digest": digest,
        "source_language": source_language,
        "target_language": target_language,
        "model": model_id,
        "backend": backend,
        "profile": profile,
        "translations": translations,
    }


def requested_target_languages(request: dict[str, Any]) -> list[str]:
    """Los idiomas de la petición, venga en la forma nueva o en la vieja.

    `target_languages` es la lista y `target_language` la cadena de siempre. Las dos conviven a
    propósito: un trabajo encolado ayer sigue en la cola con la forma vieja y tiene que poder
    correr hoy (invariante 10), así que ausente la lista manda la cadena. Aquí y en ningún otro
    sitio se decide esto: con dos lugares que lo decidan, un día darán respuestas distintas.
    """
    raw = request.get("target_languages")
    if raw is None:
        single = request.get("target_language")
        raw = [] if single is None else [single]
    if not isinstance(raw, list):
        raise ValueError("La lista de idiomas de destino no es válida.")
    languages: list[str] = []
    for value in raw:
        if not isinstance(value, str) or not LANGUAGE_PATTERN.match(value):
            raise ValueError("El idioma de destino no es válido.")
        # Se quitan los repetidos conservando el orden en que los pidió el usuario: si cancela a la
        # mitad, se lleva hechos los que más le importaban.
        if value not in languages:
            languages.append(value)
    if not languages:
        raise ValueError("La solicitud de traducción no indica ningún idioma de destino.")
    if len(languages) > MAXIMUM_TARGET_LANGUAGES:
        raise ValueError(f"Una traducción admite como máximo {MAXIMUM_TARGET_LANGUAGES} idiomas.")
    return languages


def checkpoint_path(output_dir: Path, target_language: str) -> Path:
    """El checkpoint de un idioma. Con el archivo único, dos idiomas en la misma carpeta se pisaban."""
    return output_dir / f"translation-checkpoint.{target_language}.json"


def resume_translations(
    output_dir: Path,
    target_language: str,
    digest: str,
    expected_count: int,
) -> tuple[list[str], str]:
    """Lo que ya venía traducido de este idioma y de dónde salió: `language`, `legacy` o `none`.

    Si el checkpoint del idioma no da nada se lee el antiguo `translation-checkpoint.json`. Ese
    respaldo está por la invariante 10: quien tenga a medias una hora de video actualiza la
    aplicación y su progreso sigue sirviendo, en vez de empezar otra vez de cero sin que nadie se
    lo diga. No hay riesgo de mezclar idiomas porque el digest ya incluye el idioma de destino, así
    que un checkpoint ajeno se rechaza solo. Y el respaldo sólo se lee: escribir va siempre al
    archivo del idioma, para que reanudar uno no toque el progreso de otro.
    """
    own = recovered_translations(
        checkpoint_path(output_dir, target_language), digest, expected_count
    )
    if own:
        return own, "language"
    legacy = recovered_translations(output_dir / LEGACY_CHECKPOINT_NAME, digest, expected_count)
    if legacy:
        return legacy, "legacy"
    return [], "none"


@dataclass(frozen=True)
class TranslationSetup:
    """Lo que no depende del idioma de destino, calculado una vez y reutilizado por los N idiomas.

    Que el modelo no dependa del destino es justo lo que permite una sola carga para todos: M2M100
    elige el idioma con `get_lang_id` y Hy-MT en el prompt.
    """

    texts: list[str]
    masked_texts: list[str]
    marks_per_text: list[dict[str, str]]
    protected_terms: list[str]
    source_language: str
    model_id: str
    backend: str
    profile: str
    batch_size: int
    context_cue_count: int
    maximum_context_characters: int
    output_dir: Path
    # La parte de la identidad del checkpoint que no depende del destino: modelo, contexto y
    # términos protegidos. El idioma se suma aparte, dentro de `source_digest`.
    checkpoint_identity: str


@dataclass
class LanguagePlan:
    """Un idioma de destino con lo que ya traía traducido de una ejecución anterior."""

    target_language: str
    digest: str
    translations: list[str]
    resumed_items: int
    resumed_from: str


def load_m2m100(model_id: str, device: Any, dtype: Any) -> tuple[Any, Any]:
    from transformers import M2M100ForConditionalGeneration, M2M100Tokenizer

    tokenizer = M2M100Tokenizer.from_pretrained(model_id)
    model = M2M100ForConditionalGeneration.from_pretrained(model_id, dtype=dtype).to(device)
    model.eval()
    return model, tokenizer


def load_hy_mt2(
    model_id: str,
    quantization: str,
    device: Any,
    dtype: Any,
) -> tuple[Any, Any]:
    from transformers import AutoModelForCausalLM, AutoTokenizer

    options: dict[str, Any] = {
        "dtype": dtype,
        "low_cpu_mem_usage": True,
        "trust_remote_code": True,
    }
    if quantization == "int4":
        if device.type != "cuda":
            raise WorkerFailure(
                f"{model_id.split('/')[-1]} cuantizado necesita una GPU CUDA. Selecciona el perfil rápido.",
                "quantization_unavailable",
            )
        try:
            import bitsandbytes  # noqa: F401
            from transformers import BitsAndBytesConfig
        except (ImportError, OSError) as error:
            raise WorkerFailure(
                f"Falta el componente de cuantización de {model_id.split('/')[-1]}. Reinstala los componentes locales.",
                "quantization_unavailable",
            ) from error
        options["quantization_config"] = BitsAndBytesConfig(
            load_in_4bit=True,
            bnb_4bit_quant_type="nf4",
            bnb_4bit_compute_dtype=dtype,
            bnb_4bit_use_double_quant=True,
        )
        options["device_map"] = {"": 0}

    tokenizer = AutoTokenizer.from_pretrained(model_id, trust_remote_code=True)
    model = AutoModelForCausalLM.from_pretrained(model_id, **options)
    if quantization != "int4":
        model = model.to(device)
    model.eval()
    return model, tokenizer


def generate_hy_mt2(
    model: Any,
    tokenizer: Any,
    prompt: str,
    maximum_new_tokens: int,
) -> str:
    import torch

    encoded = tokenizer.apply_chat_template(
        [{"role": "user", "content": prompt}],
        add_generation_prompt=True,
        return_tensors="pt",
        return_dict=True,
    )
    model_device = next(model.parameters()).device
    encoded = {key: value.to(model_device) for key, value in encoded.items()}
    input_length = int(encoded["input_ids"].shape[-1])
    with torch.inference_mode():
        generated = model.generate(
            **encoded,
            do_sample=False,
            max_new_tokens=maximum_new_tokens,
            repetition_penalty=1.05,
            pad_token_id=tokenizer.eos_token_id,
        )
    return tokenizer.decode(generated[0][input_length:], skip_special_tokens=True)


def translate_hy_items(
    model: Any,
    tokenizer: Any,
    items: list[tuple[int, str]],
    source_language: str,
    target_language: str,
    context: str,
) -> list[str]:
    prompt = build_structured_prompt(items, source_language, target_language, context)
    maximum_new_tokens = max(256, min(4_096, sum(len(text) for _, text in items) * 2 + 256))
    try:
        raw = generate_hy_mt2(model, tokenizer, prompt, maximum_new_tokens)
        return parse_structured_translations(raw, [identifier for identifier, _ in items])
    except ValueError:
        if len(items) > 1:
            middle = len(items) // 2
            return (
                translate_hy_items(
                    model, tokenizer, items[:middle], source_language, target_language, context
                )
                + translate_hy_items(
                    model, tokenizer, items[middle:], source_language, target_language, context
                )
            )
        identifier, text = items[0]
        del identifier
        # El cue suelto va por el pedido plano y SIN contexto: con él, el modelo copiaba o traducía
        # los vecinos en lugar del cue (D-105). La decisión vive en `hy_mt2.translate_single_plain`,
        # probada sin GPU.
        return [
            translate_single_plain(
                text,
                source_language,
                target_language,
                lambda prompt, limit: generate_hy_mt2(model, tokenizer, prompt, limit),
            )
        ]


def restore_batch(
    produced: list[str],
    indices: list[int],
    marks_per_text: list[dict[str, str]],
) -> tuple[list[str], list[int]]:
    """Devuelve los textos con sus términos y los índices que hay que rehacer sin marcas.

    Un cue al que le falta una marca se rehace entero en vez de quedarse con lo que volvió. Con
    la marca perdida, ese término desapareció de la frase: restaurar las demás dejaría una
    traducción a la que le falta una palabra, que es peor que una sin proteger.
    """
    restored: list[str] = []
    retry: list[int] = []
    for offset, index in enumerate(indices):
        text, missing = restore_terms(produced[offset], marks_per_text[index])
        if missing:
            retry.append(index)
        restored.append(text)
    return restored, retry


def run_blocks(
    texts: list[str],
    masked_texts: list[str],
    marks_per_text: list[dict[str, str]],
    translations: list[str],
    next_block: Callable[[int], int],
    translate_block: Callable[[list[int], list[str], int, int], list[str]],
    after_block: Callable[[int, int], None],
) -> int:
    """Recorre los cues que faltan por bloques y devuelve cuántos hubo que rehacer sin marcas.

    Los dos motores comparten este bucle y sólo cambian en dos cosas: dónde termina el bloque y
    cómo se traduce. Tenerlo una vez evita que el reintento de marcas o el momento de escribir el
    checkpoint acaben siendo distintos en cada motor, que es como se cuelan las diferencias que
    nadie prueba.
    """
    retried_cues = 0
    start = len(translations)
    while start < len(texts):
        end = next_block(start)
        indices = list(range(start, end))
        restored, retry = restore_batch(
            translate_block(indices, masked_texts, start, end),
            indices,
            marks_per_text,
        )
        # El reintento va aquí dentro y no al final a propósito: lo que se escribe en el
        # checkpoint tiene que ser ya definitivo, o reanudar se saltaría los reintentos
        # pendientes y devolvería la traducción incompleta como buena.
        if retry:
            again = translate_block(retry, texts, start, end)
            for position, index in enumerate(retry):
                restored[index - start] = again[position]
            retried_cues += len(retry)
        translations.extend(restored)
        after_block(start, end)
        start = end
    return retried_cues


def translate_language(
    plan: LanguagePlan,
    setup: TranslationSetup,
    model: Any,
    tokenizer: Any,
    device: Any,
    torch: Any,
    report: Callable[[int, str], None],
) -> int:
    """Traduce lo que le falte a un idioma con el modelo ya cargado. Devuelve los cues rehechos.

    El modelo y el tokenizador llegan de fuera porque son los mismos para los N idiomas: cargarlos
    aquí sería volver a pagar una carga de 7B por idioma, que es justo lo que P1-05 quita.
    """
    total = len(setup.texts)

    def after_block(start: int, end: int) -> None:
        atomic_json(
            checkpoint_path(setup.output_dir, plan.target_language),
            checkpoint_payload(
                plan.digest,
                setup.source_language,
                plan.target_language,
                setup.model_id,
                setup.backend,
                setup.profile,
                plan.translations,
            ),
        )
        done = len(plan.translations)
        # M2M100 avanza cue a cue y Hy-MT por bloques de contexto, así que cada uno dice lo que
        # de verdad acaba de terminar.
        if setup.backend == "m2m100":
            report(done, f"cue {done}/{total}")
        else:
            report(done, f"cues {start + 1}-{end}/{total}")

    if setup.backend == "m2m100":
        tokenizer.src_lang = setup.source_language
        target_token = tokenizer.get_lang_id(plan.target_language)

        def run_m2m(batch_texts: list[str]) -> list[str]:
            inputs = tokenizer(
                batch_texts, return_tensors="pt", padding=True, truncation=True, max_length=512
            )
            inputs = {key: value.to(device) for key, value in inputs.items()}
            with torch.inference_mode():
                generated = model.generate(
                    **inputs,
                    forced_bos_token_id=target_token,
                    max_new_tokens=256,
                    num_beams=3,
                )
            decoded = tokenizer.batch_decode(generated, skip_special_tokens=True)
            return [value.strip() for value in decoded]

        def next_block(start: int) -> int:
            return min(start + setup.batch_size, total)

        def translate_block(
            indices: list[int], source: list[str], block_start: int, block_end: int
        ) -> list[str]:
            del block_start, block_end
            return run_m2m([source[index] for index in indices])
    else:

        def next_block(start: int) -> int:
            return context_block_end(
                setup.masked_texts,
                start,
                setup.context_cue_count,
                setup.maximum_context_characters,
            )

        def translate_block(
            indices: list[int], source: list[str], block_start: int, block_end: int
        ) -> list[str]:
            return translate_hy_items(
                model,
                tokenizer,
                [(index + 1, source[index]) for index in indices],
                setup.source_language,
                plan.target_language,
                subtitle_context(source, block_start, block_end),
            )

    return run_blocks(
        setup.texts,
        setup.masked_texts,
        setup.marks_per_text,
        plan.translations,
        next_block,
        translate_block,
        after_block,
    )


def language_outcome(
    plan: LanguagePlan,
    setup: TranslationSetup,
    elapsed_ms: float,
    peak_vram: float,
    marks_applied: int,
    retried_cues: int,
    failure: str | None = None,
    failure_code: str | None = None,
) -> dict[str, Any]:
    """Lo que salió —o no salió— de traducir a un idioma.

    `error` es el campo del criterio de aceptación: un idioma que revienta vuelve por aquí y no
    como excepción del trabajo entero, para que los demás idiomas se conserven. Cuando hay fallo la
    lista de traducciones va vacía a propósito: lo poco que se hubiera traducido ya está en su
    checkpoint, y devolverlo aquí invitaría a componer subtítulos a medias creyendo que están
    completos.

    Los nombres son los que ya lee `LocalTranslationProvider` —`error` y `code`, como en el sobre de
    error del protocolo— para que el mensaje del worker y el del idioma se traten igual arriba.
    """
    return {
        "targetLanguage": plan.target_language,
        "translations": [] if failure else list(plan.translations),
        "elapsedMs": elapsed_ms,
        # El pico es del proceso, no del idioma: el modelo está cargado una vez y compartido, así
        # que repartirlo por idioma sería inventarse un número.
        "peakVramMiB": peak_vram,
        "model": setup.model_id,
        "backend": setup.backend,
        "profile": setup.profile,
        # El motivo de respaldo lo pone el proveedor, que es quien sabe si hubo caída de modelo.
        "fallbackReason": None,
        "resumedItems": plan.resumed_items,
        # De dónde salió lo reanudado: del checkpoint del idioma, del antiguo o de ninguno. Sirve
        # para ver en el registro que el respaldo de la invariante 10 hizo su trabajo.
        "resumedFrom": plan.resumed_from,
        "protectedTerms": len(setup.protected_terms),
        "protectedMarks": marks_applied,
        "retriedCues": retried_cues,
        "error": failure,
        "code": failure_code,
    }


def failure_code_of(error: BaseException) -> str | None:
    """El código con el que viaja un fallo, o `None` si no tiene uno conocido."""
    if isinstance(error, WorkerFailure):
        return error.code
    return "translation_oom" if is_cuda_oom(error) else None


def translate_languages(
    plans: list[LanguagePlan],
    run_language: Callable[[LanguagePlan], dict[str, Any]],
    on_failure: Callable[[LanguagePlan, BaseException], dict[str, Any]],
    after_language: Callable[[], None],
) -> list[dict[str, Any]]:
    """Recorre los idiomas y devuelve una entrada por cada uno, fallen los que fallen.

    Que un idioma reviente no puede tumbar a los demás: es el criterio de aceptación de P1-05.
    Alguien que pidió ocho idiomas y perdió los siete buenos porque el octavo no cargó tendría que
    repetir una noche entera de acelerador.

    Se atrapa `Exception` y no `BaseException` a propósito: cancelar tiene que parar el trabajo, no
    saltar al siguiente idioma.
    """
    outcomes: list[dict[str, Any]] = []
    for plan in plans:
        try:
            outcomes.append(run_language(plan))
        except Exception as error:  # noqa: BLE001 - frontera por idioma
            traceback.print_exc(file=sys.stderr)
            outcomes.append(on_failure(plan, error))
        after_language()
    return outcomes


def translation_result(
    outcomes: list[dict[str, Any]],
    elapsed_ms: float,
    peak_vram: float,
) -> dict[str, Any]:
    """Arma la respuesta: los campos de siempre en singular y la lista nueva por idioma."""
    successful = [outcome for outcome in outcomes if outcome["error"] is None]
    if not successful:
        # Que no salga ninguno no es un resultado parcial, es un trabajo fallido, y se vuelve a
        # lanzar el primer fallo con su código. Tragárselo aquí dejaría al proveedor sin su
        # reintento automático —`translation_oom`, `quantization_unavailable`—, o sea al 7B sin
        # caída al 1.8B, que es como se comportaba antes de esta tanda con un solo idioma.
        failed = outcomes[0]
        message = failed["error"] or "El traductor local no pudo traducir ningún idioma."
        code = failed["code"]
        if code:
            raise WorkerFailure(message, code)
        raise RuntimeError(message)
    first = successful[0]
    return {
        # Los campos en singular se quedan y significan lo de siempre: los rellena la primera
        # traducción que salió bien, para que todo lo que ya los lee siga funcionando sin
        # enterarse de que ahora puede haber varios idiomas.
        "translations": first["translations"],
        # Cuál de los idiomas es el que quedó arriba. Con un solo idioma es el de la petición.
        "targetLanguage": first["targetLanguage"],
        # El tiempo y el pico son del trabajo entero, no del primer idioma: el modelo se carga una
        # vez para todos y repartir esa carga entre los idiomas sería un número inventado.
        "elapsedMs": elapsed_ms,
        "peakVramMiB": peak_vram,
        "model": first["model"],
        "backend": first["backend"],
        "profile": first["profile"],
        "fallbackReason": first["fallbackReason"],
        "resumedItems": first["resumedItems"],
        "protectedTerms": first["protectedTerms"],
        "protectedMarks": first["protectedMarks"],
        "retriedCues": first["retriedCues"],
        # La forma nueva: una entrada por idioma pedido, en el orden en que se pidieron, con su
        # fallo si lo hubo. Un resultado guardado antes de P1-05 no la trae y de él se deriva una
        # de un solo elemento. Se llama `results` porque es el nombre que ya lee el proveedor.
        "results": outcomes,
    }


def translate(request: dict[str, Any]) -> dict[str, Any]:
    started = time.perf_counter()
    texts = request.get("texts")
    if not isinstance(texts, list) or any(not isinstance(text, str) for text in texts):
        raise ValueError("La lista de textos para traducir no es válida.")
    if len(texts) > 100_000 or sum(len(text) for text in texts) > 10_000_000:
        raise ValueError("La solicitud de traducción supera el límite seguro.")
    source_language = str(request["source_language"])
    target_languages = requested_target_languages(request)
    model_id = str(request["model"])
    backend = str(request.get("backend", "m2m100"))
    profile = str(request.get("profile", "compatibility"))
    quantization = str(request.get("quantization", "none"))
    batch_size = int(request.get("batch_size", 4))
    context_cue_count = int(request.get("context_cue_count", 8))
    maximum_context_characters = int(request.get("max_context_characters", 6_000))
    if backend not in {"m2m100", "hy-mt2"}:
        raise ValueError("El motor local de traducción no es válido.")
    if quantization not in {"none", "int4"}:
        raise ValueError("La cuantización del traductor no es válida.")
    if batch_size < 1 or batch_size > 16:
        raise ValueError("El lote de traducción debe estar entre 1 y 16.")
    if context_cue_count < 1 or context_cue_count > 32:
        raise ValueError("El contexto debe contener entre 1 y 32 cues.")
    if maximum_context_characters < 128 or maximum_context_characters > 50_000:
        raise ValueError("El tamaño del contexto de traducción no es válido.")

    # Términos protegidos: el glosario del proyecto, que aquí significa «no traduzcas esto».
    raw_terms = request.get("protected_terms", [])
    if not isinstance(raw_terms, list):
        raise ValueError("La lista de términos protegidos no es válida.")
    protected_terms = normalise_terms(raw_terms)
    # Se marca todo de una vez, incluido lo que servirá de contexto a Hy-MT: si el contexto
    # llevara los términos sin marcar, el modelo vería la palabra por un lado y la marca por
    # otro, que es justo la señal contradictoria que se quiere evitar. Las marcas tampoco dependen
    # del idioma de destino, así que se calculan una sola vez para los N.
    marks_per_text: list[dict[str, str]] = []
    masked_texts: list[str] = []
    for text in texts:
        masked, marks = mask_terms(text, protected_terms)
        masked_texts.append(masked)
        marks_per_text.append(marks)
    marks_applied = sum(len(marks) for marks in marks_per_text)

    output_dir = Path(request["output_dir"]).resolve()
    output_dir.mkdir(parents=True, exist_ok=True)
    digest_identity_value = (
        model_id
        if backend == "m2m100"
        else f"{model_id}|hy-mt2-context-v1|{context_cue_count}|{maximum_context_characters}"
    )
    # Los términos entran en la identidad porque cambian lo que se produce. Sin esto, cambiar el
    # glosario y relanzar recuperaría un checkpoint traducido sin proteger nada y el usuario
    # vería que su cambio no hizo efecto. Cuando no hay términos la identidad no se toca, así que
    # los checkpoints de antes de esta función siguen siendo válidos.
    if protected_terms:
        digest_identity_value = f"{digest_identity_value}|terms:{digest_identity(protected_terms)}"

    setup = TranslationSetup(
        texts=texts,
        masked_texts=masked_texts,
        marks_per_text=marks_per_text,
        protected_terms=protected_terms,
        source_language=source_language,
        model_id=model_id,
        backend=backend,
        profile=profile,
        batch_size=batch_size,
        context_cue_count=context_cue_count,
        maximum_context_characters=maximum_context_characters,
        output_dir=output_dir,
        checkpoint_identity=digest_identity_value,
    )
    plans: list[LanguagePlan] = []
    for target_language in target_languages:
        # El idioma entra en el digest, así que el checkpoint de un idioma nunca puede pasar por el
        # de otro por mucho que compartan carpeta.
        digest = source_digest(texts, source_language, target_language, setup.checkpoint_identity)
        recovered, origin = resume_translations(output_dir, target_language, digest, len(texts))
        plans.append(
            LanguagePlan(
                target_language=target_language,
                digest=digest,
                translations=recovered,
                resumed_items=len(recovered),
                resumed_from=origin,
            )
        )

    # El avance se cuenta sobre todos los cues de todos los idiomas. Si la fracción se reiniciara a
    # cero al empezar cada idioma, quien mira la barra pensaría que se colgó y cancelaría un
    # trabajo que iba bien.
    total_units = max(1, len(texts) * len(plans))
    completed_units = 0

    def reporter_for(plan: LanguagePlan) -> Callable[[int, str], None]:
        def report(done: int, detail: str) -> None:
            progress(
                "translating",
                (completed_units + done) / total_units,
                detail,
                plan.target_language,
            )

        return report

    if all(len(plan.translations) == len(texts) for plan in plans):
        # Todo estaba en los checkpoints: se devuelve sin importar torch y sin cargar el modelo.
        recovered_outcomes = []
        for plan in plans:
            reporter_for(plan)(plan.resumed_items, f"{plan.resumed_items} cues recuperados")
            # Cero marcas y cero reintentos porque esta ejecución no tradujo nada: el checkpoint
            # ya venía protegido, y su identidad incluye los términos, así que no puede ser de
            # otro glosario.
            recovered_outcomes.append(language_outcome(plan, setup, 0.0, 0.0, 0, 0))
            completed_units += len(texts)
        return translation_result(recovered_outcomes, (time.perf_counter() - started) * 1000, 0.0)

    progress("loading", None, f"Preparando {model_id}")
    import torch

    # `backend` es el motor de traducción y `compute_backend` el acelerador. Tuvieron el mismo
    # nombre y el segundo pisaba al primero, con lo que el cargador de M2M100 no se elegía nunca
    # y el perfil de compatibilidad moría al arrancar. Son dos cosas: no vuelvan a compartir
    # nombre.
    requested_backend = request.get("compute_backend")
    compute_backend = select_backend(requested_backend, available_backends(torch))
    notice = backend_notice(requested_backend, compute_backend)
    if notice:
        progress("loading", None, notice)
    device = torch.device(device_string(compute_backend))
    # Half precision is only assumed where it is known to help; CPU stays on float32.
    dtype = torch.float32 if compute_backend == "cpu" else torch.float16
    release_memory(torch, compute_backend)

    try:
        # Una sola carga para los N idiomas. El modelo no depende del destino —M2M100 lo elige con
        # `get_lang_id` y Hy-MT en el prompt—, así que cargarlo por idioma sería repetir minutos
        # de disco y de VRAM sin ganar nada. Si la carga falla, falla el trabajo entero y el error
        # sube con su código para que el proveedor conserve su caída de modelo.
        #
        # Del disco y sólo del disco (`shared/hub.py`). Hasta D-099 un modelo de traducción que
        # faltaba se bajaba aquí mismo, a escondidas: hasta 16 GB sin barra, sin reanudación y sin
        # mirar el espacio libre. Ahora sale con código, y el perfil automático sabe caer al pequeño.
        with loading_from_disk(model_id, WorkerFailure):
            # Antes de cargar: `M2M100Tokenizer` no avisa de que falta el modelo, revienta abriendo
            # `None`. Ver `locate_on_disk`.
            locate_on_disk(model_id)
            if backend == "m2m100":
                model, tokenizer = load_m2m100(model_id, device, dtype)
            else:
                model, tokenizer = load_hy_mt2(model_id, quantization, device, dtype)
    except WorkerFailure:
        raise
    except BaseException as error:
        if is_cuda_oom(error):
            raise WorkerFailure(
                "La GPU se quedó sin memoria al ejecutar el traductor local.",
                "translation_oom",
            ) from error
        raise

    def run_language(plan: LanguagePlan) -> dict[str, Any]:
        language_started = time.perf_counter()
        report = reporter_for(plan)
        if plan.resumed_items:
            report(plan.resumed_items, f"{plan.resumed_items} cues recuperados")
        if len(plan.translations) == len(texts):
            # Este idioma ya venía entero de su checkpoint: cero marcas y cero reintentos porque
            # esta ejecución no tradujo nada suyo.
            return language_outcome(
                plan,
                setup,
                (time.perf_counter() - language_started) * 1000,
                peak_memory_mib(torch, compute_backend),
                0,
                0,
            )
        retried_cues = translate_language(plan, setup, model, tokenizer, device, torch, report)
        return language_outcome(
            plan,
            setup,
            (time.perf_counter() - language_started) * 1000,
            peak_memory_mib(torch, compute_backend),
            marks_applied,
            retried_cues,
        )

    def on_failure(plan: LanguagePlan, error: BaseException) -> dict[str, Any]:
        # El pico se lee antes de soltar la memoria porque soltarla reinicia el contador del
        # acelerador; después del fallo se libera, que si el que reventó fue por memoria entrar al
        # siguiente idioma sin soltarla lo condena igual.
        peak = peak_memory_mib(torch, compute_backend)
        release_memory(torch, compute_backend)
        return language_outcome(
            plan,
            setup,
            0.0,
            peak,
            marks_applied,
            0,
            failure=str(error),
            failure_code=failure_code_of(error),
        )

    def after_language() -> None:
        # El idioma que termina cuenta entero aunque haya fallado: así la barra no retrocede ni se
        # queda pegada esperando cues que ya nadie va a traducir.
        nonlocal completed_units
        completed_units += len(texts)

    outcomes = translate_languages(plans, run_language, on_failure, after_language)

    peak_vram = peak_memory_mib(torch, compute_backend)
    del model, tokenizer
    gc.collect()
    release_memory(torch, compute_backend)
    return translation_result(outcomes, (time.perf_counter() - started) * 1000, peak_vram)


def main() -> int:
    line = sys.stdin.readline()
    if not line:
        emit({"type": "error", "error": "No se recibió una solicitud JSONL."})
        return 2
    try:
        request = json.loads(line)
        if request.get("type") != "translate":
            raise ValueError("Tipo de solicitud no soportado.")
        result = translate(request)
        atomic_json(Path(request["output_dir"]) / "translation-result.json", result)
        emit({"type": "result", "result": result})
        return 0
    except WorkerFailure as error:
        traceback.print_exc(file=sys.stderr)
        emit({"type": "error", "error": str(error), "code": error.code})
        return 1
    except Exception as error:  # noqa: BLE001 - protocol boundary
        traceback.print_exc(file=sys.stderr)
        emit({"type": "error", "error": str(error)})
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
