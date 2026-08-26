"""One-request JSONL worker for resumable local subtitle translation."""

from __future__ import annotations

import gc
import json
import os
import sys
import time
import traceback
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
    build_plain_prompt,
    build_structured_prompt,
    clean_plain_translation,
    context_block_end,
    parse_structured_translations,
    subtitle_context,
)
from shared.devices import (  # noqa: E402
    available_backends,
    backend_notice,
    device_string,
    peak_memory_mib,
    release_memory,
    select_backend,
)

PROTOCOL_OUT = sys.stdout
sys.stdout = sys.stderr


class WorkerFailure(RuntimeError):
    def __init__(self, message: str, code: str):
        super().__init__(message)
        self.code = code


def emit(payload: dict[str, Any]) -> None:
    PROTOCOL_OUT.write(json.dumps(payload, ensure_ascii=False, separators=(",", ":")) + "\n")
    PROTOCOL_OUT.flush()


def progress(stage: str, fraction: float | None, detail: str = "") -> None:
    payload: dict[str, Any] = {"type": "progress", "stage": stage, "fraction": fraction}
    if detail:
        payload["detail"] = detail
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
                "Hy-MT2 7B cuantizado necesita una GPU CUDA. Selecciona el perfil rápido.",
                "quantization_unavailable",
            )
        try:
            import bitsandbytes  # noqa: F401
            from transformers import BitsAndBytesConfig
        except (ImportError, OSError) as error:
            raise WorkerFailure(
                "Falta el componente de cuantización de Hy-MT2 7B. Reinstala los componentes locales.",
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
        plain = generate_hy_mt2(
            model,
            tokenizer,
            build_plain_prompt(text, source_language, target_language, context),
            max(128, min(1_024, len(text) * 3 + 128)),
        )
        return [clean_plain_translation(plain)]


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


def translate(request: dict[str, Any]) -> dict[str, Any]:
    started = time.perf_counter()
    texts = request.get("texts")
    if not isinstance(texts, list) or any(not isinstance(text, str) for text in texts):
        raise ValueError("La lista de textos para traducir no es válida.")
    if len(texts) > 100_000 or sum(len(text) for text in texts) > 10_000_000:
        raise ValueError("La solicitud de traducción supera el límite seguro.")
    source_language = str(request["source_language"])
    target_language = str(request["target_language"])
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
    # Se marca todo de una vez, incluido lo que servirá de contexto a Hy-MT2: si el contexto
    # llevara los términos sin marcar, el modelo vería la palabra por un lado y la marca por
    # otro, que es justo la señal contradictoria que se quiere evitar.
    marks_per_text: list[dict[str, str]] = []
    masked_texts: list[str] = []
    for text in texts:
        masked, marks = mask_terms(text, protected_terms)
        masked_texts.append(masked)
        marks_per_text.append(marks)
    marks_applied = sum(len(marks) for marks in marks_per_text)
    retried_cues = 0

    output_dir = Path(request["output_dir"]).resolve()
    output_dir.mkdir(parents=True, exist_ok=True)
    checkpoint = output_dir / "translation-checkpoint.json"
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
    digest = source_digest(texts, source_language, target_language, digest_identity_value)
    translations = recovered_translations(checkpoint, digest, len(texts))
    resumed_items = len(translations)
    if resumed_items:
        progress("translating", resumed_items / max(1, len(texts)), f"{resumed_items} cues recuperados")
    if resumed_items == len(texts):
        return {
            "translations": translations,
            "elapsedMs": (time.perf_counter() - started) * 1000,
            "peakVramMiB": 0,
            "model": model_id,
            "backend": backend,
            "profile": profile,
            "fallbackReason": None,
            "resumedItems": resumed_items,
            "protectedTerms": len(protected_terms),
            # Cero marcas y cero reintentos porque esta ejecución no tradujo nada: el checkpoint
            # ya venía protegido, y su identidad incluye los términos, así que no puede ser de
            # otro glosario.
            "protectedMarks": 0,
            "retriedCues": 0,
        }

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
        if backend == "m2m100":
            model, tokenizer = load_m2m100(model_id, device, dtype)
            tokenizer.src_lang = source_language
            target_token = tokenizer.get_lang_id(target_language)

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

            for start in range(resumed_items, len(texts), batch_size):
                indices = list(range(start, min(start + batch_size, len(texts))))
                restored, retry = restore_batch(
                    run_m2m([masked_texts[index] for index in indices]),
                    indices,
                    marks_per_text,
                )
                # El reintento va aquí dentro y no al final a propósito: lo que se escribe en el
                # checkpoint tiene que ser ya definitivo, o reanudar se saltaría los reintentos
                # pendientes y devolvería la traducción incompleta como buena.
                if retry:
                    again = run_m2m([texts[index] for index in retry])
                    for position, index in enumerate(retry):
                        restored[index - start] = again[position]
                    retried_cues += len(retry)
                translations.extend(restored)
                atomic_json(
                    checkpoint,
                    checkpoint_payload(
                        digest,
                        source_language,
                        target_language,
                        model_id,
                        backend,
                        profile,
                        translations,
                    ),
                )
                progress(
                    "translating",
                    len(translations) / max(1, len(texts)),
                    f"cue {len(translations)}/{len(texts)}",
                )
        else:
            model, tokenizer = load_hy_mt2(model_id, quantization, device, dtype)
            start = resumed_items
            while start < len(texts):
                end = context_block_end(
                    masked_texts,
                    start,
                    context_cue_count,
                    maximum_context_characters,
                )
                indices = list(range(start, end))
                produced = translate_hy_items(
                    model,
                    tokenizer,
                    [(index + 1, masked_texts[index]) for index in indices],
                    source_language,
                    target_language,
                    subtitle_context(masked_texts, start, end),
                )
                restored, retry = restore_batch(produced, indices, marks_per_text)
                if retry:
                    again = translate_hy_items(
                        model,
                        tokenizer,
                        [(index + 1, texts[index]) for index in retry],
                        source_language,
                        target_language,
                        subtitle_context(texts, start, end),
                    )
                    for position, index in enumerate(retry):
                        restored[index - start] = again[position]
                    retried_cues += len(retry)
                translations.extend(restored)
                atomic_json(
                    checkpoint,
                    checkpoint_payload(
                        digest,
                        source_language,
                        target_language,
                        model_id,
                        backend,
                        profile,
                        translations,
                    ),
                )
                progress(
                    "translating",
                    len(translations) / max(1, len(texts)),
                    f"cues {start + 1}-{end}/{len(texts)}",
                )
                start = end
    except WorkerFailure:
        raise
    except BaseException as error:
        if is_cuda_oom(error):
            raise WorkerFailure(
                "La GPU se quedó sin memoria al ejecutar el traductor local.",
                "translation_oom",
            ) from error
        raise

    peak_vram = peak_memory_mib(torch, compute_backend)
    del model, tokenizer
    gc.collect()
    release_memory(torch, compute_backend)
    return {
        "translations": translations,
        "elapsedMs": (time.perf_counter() - started) * 1000,
        "peakVramMiB": peak_vram,
        "model": model_id,
        "backend": backend,
        "profile": profile,
        "fallbackReason": None,
        "resumedItems": resumed_items,
        "protectedTerms": len(protected_terms),
        "protectedMarks": marks_applied,
        "retriedCues": retried_cues,
    }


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
