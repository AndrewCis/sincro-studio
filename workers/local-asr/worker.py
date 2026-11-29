"""One-request JSONL worker: voice activity detection -> transcription -> forced alignment.

The concrete models live in the request, not in this module's logic: swapping them must not
require renaming the pipeline. The compute backend is resolved at runtime (cuda, mps or cpu).
"""

from __future__ import annotations

import gc
import importlib.util
import json
import os
import sys
import time
import traceback
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from checkpoints import (  # noqa: E402
    matching_alignment_prefix,
    matching_transcription_prefix,
    read_json_list,
    unusable_transcription_precisions,
)
from chunking import (  # noqa: E402
    DEFAULT_MAX_OOM_RETRIES,
    DEFAULT_MINIMUM_CHUNK_TARGET_MS,
    DEFAULT_MINIMUM_PREFERRED_MS,
    Interval,
    VAD_PROFILES,
    attempt_suffix,
    chunk_plan_ladder,
    describe_chunk_sizes,
    group_speech_intervals,
    preferred_minimum_ms,
)
from shared.devices import (  # noqa: E402
    GPU_MEMORY,
    HOST_MEMORY,
    available_backends,
    backend_notice,
    classify_memory_error,
    device_string,
    peak_memory_mib,
    release_memory,
    select_backend,
)
from shared.hub import loading_from_disk  # noqa: E402
from languages import aligner_language, language_code  # noqa: E402
from protocol import encode_jsonl  # noqa: E402


PROTOCOL_OUT = sys.stdout
sys.stdout = sys.stderr  # Keep third-party logs away from the JSONL protocol.


class WorkerFailure(RuntimeError):
    """
    Fallo con código estable para que el proceso que invoca sepa qué pasó sin leer el texto.

    `metrics` viaja con el error a propósito: cuando la política de OOM se agota, la medición de
    qué tamaños se probaron es justo lo que necesita la siguiente ejecución para no repetir el
    camino a ciegas.
    """

    def __init__(self, message: str, code: str, metrics: dict[str, Any] | None = None) -> None:
        super().__init__(message)
        self.code = code
        self.metrics = metrics


def emit(payload: dict[str, Any]) -> None:
    PROTOCOL_OUT.write(encode_jsonl(payload))
    PROTOCOL_OUT.flush()


def progress(stage: str, fraction: float | None, detail: str = "", code: str = "") -> None:
    """
    Una línea de progreso. `code` es opcional y sólo lo llevan los avisos que merecen registro.

    Por qué un código y no confiar en el texto: el registro estructurado por trabajo (P1-12) tiene
    que poder decir «aquí hubo un reintento por falta de memoria» meses después, y buscar una frase
    en español dentro de `detail` ata esa capacidad a un texto que existe para leerse. Cambiar una
    palabra del aviso dejaría el registro mudo sin que ninguna prueba se pusiera en rojo.
    """
    payload: dict[str, Any] = {"type": "progress", "stage": stage, "fraction": fraction}
    if detail:
        payload["detail"] = detail
    if code:
        payload["code"] = code
    emit(payload)


def atomic_json(path: Path, value: Any) -> None:
    temporary = path.with_suffix(path.suffix + f".{os.getpid()}.tmp")
    temporary.write_text(json.dumps(value, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    temporary.replace(path)


def release_device(torch: Any, backend: str) -> None:
    gc.collect()
    release_memory(torch, backend)


# Precisiones con las que el motor sabe cargar los pesos de transcripción. No son nombres de modelo
# —la invariante 14 prohíbe eso fuera de aquí y del catálogo—, son con cuántos bits se carga el que
# la solicitud pida. float16 es lo de siempre y sigue siendo lo de fábrica.
#
# **El orden importa: va de más a menos fiel al texto de referencia**, igual que
# `TRANSCRIPTION_PRECISION_IDS` en el catálogo de TypeScript, y `reusable_precisions` lee de aquí la
# posición. Medido el 16 de agosto de 2026 sobre 1.481 palabras: float16 es la referencia, 8 bits no
# cambió ni un carácter y nf4 cambió el 0,34 %.
TRANSCRIPTION_PRECISIONS = ("float16", "int8", "nf4")
DEFAULT_TRANSCRIPTION_PRECISION = "float16"


def reusable_precisions(precision: str) -> tuple[str, ...]:
    """
    Precisiones cuyo texto ya guardado sirve para un intento que va a transcribir con `precision`.

    **La regla, en una frase: nunca se reutiliza texto hecho con menos bits de los que se piden; con
    más, sí.** Reutilizar hacia abajo es lo que hacía que pedir «calidad máxima» sobre un trabajo
    reanudado devolviera un archivo con trozos de nf4 dentro; reutilizar hacia arriba no le quita
    nada a nadie y ahorra tarjeta.

    Y es lo que mantiene en pie el peldaño de precisión de la escalera (invariante 10): cuando el
    motor baja de float16 a nf4 por falta de memoria, el intento en nf4 sigue aceptando lo que
    float16 dejó confirmado, porque es más fiel que lo que ese intento pide.
    """
    if precision not in TRANSCRIPTION_PRECISIONS:
        raise WorkerFailure(f"El motor no conoce la precisión «{precision}».", "unsupported_precision")
    return TRANSCRIPTION_PRECISIONS[: TRANSCRIPTION_PRECISIONS.index(precision) + 1]


def precision_load_options(
    precision: str,
    torch: Any,
    quantization_config: Any,
    backend: str,
) -> dict[str, Any]:
    """
    Los argumentos de carga que corresponden a una precisión.

    Está separado de la carga para poder probarlo sin GPU ni modelos: lo que decide si un trabajo
    entrega texto de una calidad u otra no puede depender de tener una tarjeta delante.

    `dtype=float16` va en las tres: los módulos que no se cuantizan —normalizaciones y la cabeza de
    salida— se quedan ahí, que es exactamente lo que se midió, y en las cuantizadas el cómputo de
    bitsandbytes también es float16.
    """
    if precision not in TRANSCRIPTION_PRECISIONS:
        raise WorkerFailure(
            f"El motor no conoce la precisión «{precision}».", "unsupported_precision"
        )
    if precision == "float16":
        return {"dtype": torch.float16}
    if backend != "cuda":
        # bitsandbytes es CUDA. Decirlo es mejor que caer a float16 en silencio: quien pidió que
        # cupiera en poca memoria se enteraría a mitad del trabajo, cuando ya no cabe.
        raise WorkerFailure(
            f"La precisión «{precision}» necesita un acelerador CUDA y este equipo resolvió "
            f"«{backend}». Transcribe con la precisión máxima o usa otro equipo.",
            "precision_unavailable",
        )
    if quantization_config is None:
        raise WorkerFailure(
            f"La precisión «{precision}» necesita bitsandbytes y no está instalado en este entorno "
            "de Python. Ejecuta scripts/setup-local-worker.ps1 o transcribe con la precisión máxima.",
            "precision_unavailable",
        )
    if precision == "int8":
        return {"dtype": torch.float16, "quantization_config": quantization_config(load_in_8bit=True)}
    return {
        "dtype": torch.float16,
        "quantization_config": quantization_config(
            load_in_4bit=True,
            bnb_4bit_quant_type="nf4",
            bnb_4bit_use_double_quant=True,
            bnb_4bit_compute_dtype=torch.float16,
        ),
    }


def transcription_steps(
    ladder: list[tuple[int, int]],
    precision: str,
    fallback_precision: str | None,
) -> list[dict[str, Any]]:
    """
    La escalera completa del motor: primero la precisión y después el tamaño de fragmento.

    **La precisión va primero porque es el peldaño barato.** Medido el 16 de agosto de 2026: bajar
    de float16 a nf4 libera 2.536 MiB de pico, que son los pesos; achicar el fragmento no libera los
    pesos, que son el grueso, y además obliga a retranscribir con otra geometría. Con la precisión
    el trabajo ya hecho se conserva entero, porque la geometría no cambia.

    Y por eso el peldaño de precisión **comparte el sufijo de artefactos** con el intento anterior:
    los fragmentos son exactamente los mismos, así que el checkpoint sigue coincidiendo y lo que se
    confirmó en float16 no se vuelve a transcribir (invariante 10). Lo que sí cambia es lo que se
    anota en cada fragmento nuevo, que se transcribió con menos bits.

    `fallback_precision` en `None` significa «no cambies la precisión», que es lo de fábrica: el
    motor no degrada la entrega de nadie por su cuenta. Quien lo activa es el producto, y lo hace
    después de haberlo dicho.
    """
    precisions = [precision]
    if fallback_precision is not None and fallback_precision != precision:
        precisions.append(fallback_precision)
    steps: list[dict[str, Any]] = []
    for geometry, plan in enumerate(ladder):
        # El peldaño de precisión sólo tiene sentido antes de tocar la geometría: una vez achicado
        # el fragmento se sigue con la precisión a la que se llegó, no se vuelve a subir.
        for step_precision in (precisions if geometry == 0 else precisions[-1:]):
            steps.append({"geometry": geometry, "plan": plan, "precision": step_precision})
    return steps


def used_precisions(records: list[dict[str, Any]]) -> tuple[list[str], int]:
    """
    Con qué precisiones se transcribió de verdad lo que hay en la mano, y cuántos fragmentos no lo
    dicen.

    Los que no lo dicen son checkpoints escritos por una versión anterior a este campo. Se cuentan
    en vez de darlos por buenos: un `.qa.json` que afirmara «todo float16» sobre fragmentos que no
    lo declaran estaría inventando la única cosa que este campo existe para no inventar.

    Se comprueba contra `TRANSCRIPTION_PRECISIONS` y no sólo que sea una cadena. Hoy es una segunda
    barrera —`matching_transcription_prefix` ya corta el prefijo ante una precisión desconocida—,
    pero la contabilidad no puede depender de que el que llama filtre antes: un «fp8» colado aquí
    saldría en la lista de precisiones del archivo entregado como si el motor supiera cargarlo.
    """
    seen: list[str] = []
    unknown = 0
    for item in records:
        value = item.get("precision")
        if value in TRANSCRIPTION_PRECISIONS:
            if value not in seen:
                seen.append(value)
        else:
            unknown += 1
    return seen, unknown


def quantization_available(find_spec: Any = importlib.util.find_spec) -> bool:
    """
    Si este entorno de Python puede cuantizar de verdad, que es tener **bitsandbytes**.

    Se pregunta por bitsandbytes y no por `BitsAndBytesConfig`, que es lo que se hacía antes y era un
    falso positivo: esa clase es un dataclass que transformers expone sin tocar bitsandbytes, así que
    el `ImportError` nunca saltaba. Comprobado en el .venv del proyecto bloqueando el módulo con un
    finder en `sys.meta_path`: `from transformers import BitsAndBytesConfig` sigue importando y
    construyendo. El efecto era que el aviso accionable —«ejecuta setup-local-worker.ps1»— no se
    emitía nunca y el fallo aparecía mucho después, dentro de `from_pretrained`, como una excepción
    que `classify_memory_error` no reconoce y que llega cruda, sin código estable.

    `find_spec` y no `import bitsandbytes`: importarlo cuesta 2,5 s medidos en este equipo **y crea
    un contexto CUDA**, que es memoria de la tarjeta reservada en la ruta de fábrica, que es float16
    y no lo necesita. El parámetro está para poder probar la ausencia sin desinstalar nada.

    Lo que esto NO detecta es un bitsandbytes instalado pero roto —el caso típico en Windows es la
    DLL de CUDA ausente, que revienta con OSError al importar—: `find_spec` sólo dice que el paquete
    está ahí. Ése sigue apareciendo al cargar el modelo.
    """
    try:
        return find_spec("bitsandbytes") is not None
    except (ImportError, ValueError):
        # `find_spec` propaga lo que lance un finder de `sys.meta_path` y lanza ValueError si el
        # módulo está a medio importar. Cualquiera de las dos cosas significa que no se puede contar
        # con bitsandbytes, que es lo único que hay que responder aquí.
        return False


def load_dependencies() -> tuple[Any, Any, Any, Any, Any]:
    try:
        import numpy as np
        import soundfile as sf
        import torch
        from silero_vad import get_speech_timestamps, load_silero_vad
        from transformers import AutoModelForTokenClassification, AutoProcessor, CohereAsrForConditionalGeneration
    except ImportError as error:
        raise RuntimeError(
            f"Dependencia local ausente: {error.name}. Ejecuta scripts/setup-local-worker.ps1."
        ) from error
    BitsAndBytesConfig = None
    if quantization_available():
        try:
            from transformers import BitsAndBytesConfig  # type: ignore[assignment]
        except ImportError:
            # Sin esta clase el motor sigue transcribiendo en float16: lo único que no se puede hacer
            # es pedir una precisión cuantizada, y eso lo dice `precision_load_options` con su propio
            # error en vez de reventar aquí y dejar sin motor local a quien nunca la pidió.
            BitsAndBytesConfig = None
    return (
        np,
        sf,
        torch,
        (get_speech_timestamps, load_silero_vad),
        (AutoProcessor, CohereAsrForConditionalGeneration, AutoModelForTokenClassification, BitsAndBytesConfig),
    )


def read_waveform(audio_path: str, torch: Any, sf: Any) -> Any:
    """Lee el PCM del trabajo como una sola onda mono. Se aísla porque un reintento la vuelve a necesitar."""
    audio, sample_rate = sf.read(audio_path, dtype="float32", always_2d=False)
    if sample_rate != 16_000:
        raise ValueError(f"El worker esperaba audio a 16 kHz y recibió {sample_rate} Hz.")
    if getattr(audio, "ndim", 1) > 1:
        audio = audio.mean(axis=1)
    return torch.from_numpy(audio)


def run_vad(
    audio_path: str,
    profile_name: str,
    torch: Any,
    silero: tuple[Any, Any],
    sf: Any,
) -> tuple[Any, list[Interval], float]:
    get_speech_timestamps, load_silero_vad = silero
    if profile_name not in VAD_PROFILES:
        raise ValueError(f"Perfil VAD desconocido: {profile_name}")
    started = time.perf_counter()
    model = load_silero_vad()
    waveform = read_waveform(audio_path, torch, sf)
    timestamps = get_speech_timestamps(
        waveform,
        model,
        sampling_rate=16_000,
        return_seconds=False,
        **VAD_PROFILES[profile_name],
    )
    intervals = [
        Interval(round(item["start"] / 16), round(item["end"] / 16))
        for item in timestamps
        if item["end"] > item["start"]
    ]
    del model
    gc.collect()
    return waveform, intervals, (time.perf_counter() - started) * 1000


def save_chunks(
    waveform: Any,
    chunks: list[Interval],
    output_dir: Path,
    sf: Any,
    suffix: str = "",
) -> list[dict[str, Any]]:
    """
    Escribe el audio de cada fragmento.

    El sufijo separa los artefactos de cada tamaño probado. Sin él, un reintento con fragmentos
    más cortos sobrescribiría `chunk-0000.wav` con audio distinto y el checkpoint anterior pasaría
    a apuntar a un archivo que ya no es el suyo.
    """
    records: list[dict[str, Any]] = []
    audio = waveform.cpu().numpy()
    for index, chunk in enumerate(chunks):
        path = output_dir / f"chunk{suffix}-{index:04d}.wav"
        start_sample = round(chunk.start_ms * 16)
        end_sample = round(chunk.end_ms * 16)
        sf.write(path, audio[start_sample:end_sample], 16_000, subtype="PCM_16")
        records.append({"index": index, "start_ms": chunk.start_ms, "end_ms": chunk.end_ms, "path": str(path)})
    return records


def discard_chunk_audio(records: list[dict[str, Any]]) -> None:
    """
    Borra el audio de un intento que ya no sirve.

    El directorio de trabajo es permanente —está indexado por huella del medio— y nadie más lo
    recoge: sin esto, cada tamaño probado deja sus WAV para siempre. Se borra sólo el audio, nunca
    el checkpoint: el checkpoint es lo que evita repetir horas de GPU (invariante 10) y sigue
    siendo válido sin los WAV, porque cada intento vuelve a escribirlos desde el PCM del trabajo
    antes de usarlos. Se borran las rutas exactas que este intento escribió, no un patrón: con
    comodín, `chunk-*.wav` también se llevaría por delante los `chunk-r1-*.wav` del reintento.
    """
    for record in records:
        try:
            Path(record["path"]).unlink(missing_ok=True)
        except OSError:
            # Un archivo bloqueado por el antivirus no puede convertirse en el fallo que ve el
            # usuario: lo que estamos gestionando aquí es otro error, más importante.
            continue


def longest_chunk_seconds(chunks: list[Interval]) -> int:
    """
    Duración del fragmento más largo que realmente se va a procesar.

    Es el número que gobierna la memoria y el único honesto para el usuario. El objetivo de la
    escalera es sólo la petición al agrupador, que estira hasta el máximo cuando el habla es
    continua: con los valores de fábrica el objetivo dice 90 s y la tarjeta ve fragmentos de 120 s.
    """
    if not chunks:
        return 0
    return round(max(chunk.end_ms - chunk.start_ms for chunk in chunks) / 1_000)


def transcribe_chunks(
    chunks: list[dict[str, Any]],
    model_id: str,
    locale: str,
    backend: str,
    sf: Any,
    torch: Any,
    transformer_classes: tuple[Any, Any, Any, Any],
    checkpoint: Path,
    detail_prefix: str = "",
    precision: str = DEFAULT_TRANSCRIPTION_PRECISION,
) -> tuple[list[dict[str, Any]], float, float, int]:
    AutoProcessor, CohereAsrForConditionalGeneration, _, quantization_config = transformer_classes
    # Un checkpoint sólo sirve si es del MISMO trabajo, y con otra precisión no lo es: lo guardado
    # con menos bits de los que este intento pide se descarta y se vuelve a transcribir. Lo contrario
    # —lo guardado con más bits— se conserva, que es lo que hace que el peldaño de precisión de la
    # escalera no repita trabajo (invariante 10).
    reusable = reusable_precisions(precision)
    transcribed = matching_transcription_prefix(checkpoint, chunks, reusable)
    discarded = unusable_transcription_precisions(checkpoint, chunks, reusable)
    if discarded:
        # Con código propio: tirar trabajo ya hecho se nota en el reloj y el usuario merece saber por
        # qué su reanudación tarda lo mismo que la primera vez. Y es lo contrario de `precision_reduced`
        # —aquí no se baja la calidad, se paga tiempo por no bajarla—, así que meterlos en el mismo
        # cajón obligaría a leer el texto para distinguirlos.
        progress(
            "transcription",
            None,
            f"{detail_prefix}Se vuelven a transcribir los fragmentos guardados con "
            f"{' y '.join(discarded)}: este trabajo pide {precision} y mezclarlos entregaría un "
            "archivo con dos calidades. Lo hecho con esta precisión o mejor se conserva.",
            "precision_checkpoint_discarded",
        )
    resumed_count = len(transcribed)
    if resumed_count:
        progress(
            "transcription",
            resumed_count / max(1, len(chunks)),
            f"{detail_prefix}{resumed_count} fragmentos recuperados",
        )
    if resumed_count == len(chunks):
        return transcribed, 0.0, 0.0, resumed_count
    if backend == "cpu":
        raise RuntimeError(
            "No se detectó un acelerador compatible. El modelo de transcripción no puede "
            "ejecutarse en CPU con un tiempo razonable en esta ruta."
        )
    started = time.perf_counter()
    release_memory(torch, backend)
    load_options = precision_load_options(precision, torch, quantization_config, backend)
    processor = None
    model = None
    # El `finally` no es cosmético: si esta etapa muere por falta de memoria, el modelo tiene que
    # soltar el acelerador antes de que nadie intente cargarlo otra vez. Con un solo trabajo
    # pesado a la vez, dejar el modelo colgando convertiría el reintento en un segundo OOM. Y con la
    # precisión como peldaño de la escalera importa el doble: el peldaño siguiente carga los mismos
    # pesos con menos bits, y no sirve de nada si los de este intento siguen ocupando la tarjeta.
    try:
        # Del disco y sólo del disco: ver `shared/hub.py`. Un modelo ausente sale con código y no
        # como el `OSError` en inglés de `transformers`; la falta de memoria pasa intacta.
        with loading_from_disk(model_id, WorkerFailure):
            processor = AutoProcessor.from_pretrained(model_id)
            model = CohereAsrForConditionalGeneration.from_pretrained(
                model_id, device_map=device_string(backend), **load_options
            )
        for index in range(resumed_count, len(chunks)):
            chunk = chunks[index]
            audio, sample_rate = sf.read(chunk["path"], dtype="float32")
            inputs = processor(
                audio=audio,
                sampling_rate=sample_rate,
                return_tensors="pt",
                language=language_code(locale),
                punctuation=True,
            )
            audio_chunk_index = inputs.get("audio_chunk_index")
            inputs.to(model.device, dtype=model.dtype)
            with torch.inference_mode():
                outputs = model.generate(**inputs, max_new_tokens=1_024)
            decoded = processor.decode(
                outputs,
                skip_special_tokens=True,
                audio_chunk_index=audio_chunk_index,
                language=language_code(locale),
            )
            text = decoded[0] if isinstance(decoded, list) else decoded
            # La precisión viaja con cada fragmento y no sólo con el trabajo: un bloque puede
            # acabar mezclado —lo que confirmó un intento en float16 se reutiliza cuando el
            # siguiente baja a nf4 (invariante 10)— y un subtítulo entregado tiene que poder decir
            # con qué se hizo cada trozo, no con qué se pidió que se hiciera.
            record = {**chunk, "text": str(text).strip(), "precision": precision}
            transcribed.append(record)
            atomic_json(checkpoint, transcribed)
            progress(
                "transcription",
                (index + 1) / max(1, len(chunks)),
                f"{detail_prefix}fragmento {index + 1}/{len(chunks)}",
            )
        peak = peak_memory_mib(torch, backend)
        elapsed = (time.perf_counter() - started) * 1000
        return transcribed, elapsed, peak, resumed_count
    finally:
        model = None
        processor = None
        release_device(torch, backend)


def align_chunks(
    chunks: list[dict[str, Any]],
    model_id: str,
    locale: str,
    backend: str,
    torch: Any,
    transformer_classes: tuple[Any, Any, Any, Any],
    checkpoint: Path,
    detail_prefix: str = "",
) -> tuple[list[dict[str, Any]], list[dict[str, Any]], float, float, int]:
    # El alineador se queda en float16 y no lee la precisión a propósito: nadie lo ha medido
    # cuantizado, ni en memoria ni en calidad de los tiempos, y cuantizar lo que no se ha medido es
    # justo lo que este trabajo existe para no hacer. Su requisito de memoria sigue siendo el suyo.
    AutoProcessor, _, AutoModelForTokenClassification, _quantization = transformer_classes
    segments = matching_alignment_prefix(checkpoint, chunks)
    words = [word for segment in segments for word in segment["words"]]
    resumed_count = len(segments)
    if resumed_count:
        progress(
            "alignment",
            resumed_count / max(1, len(chunks)),
            f"{detail_prefix}{resumed_count} fragmentos recuperados",
        )
    if resumed_count == len(chunks):
        return words, segments, 0.0, 0.0, resumed_count
    started = time.perf_counter()
    release_memory(torch, backend)
    processor = None
    aligner = None
    # Mismo motivo que en la transcripción: si esta etapa muere sin soltar el alineador, el
    # reintento con fragmentos más cortos encontraría el acelerador igual de lleno y volvería a
    # morir. El `finally` es lo que hace que la reducción tenga alguna posibilidad de servir.
    try:
        with loading_from_disk(model_id, WorkerFailure):
            processor = AutoProcessor.from_pretrained(model_id)
            aligner = AutoModelForTokenClassification.from_pretrained(
                model_id, dtype=torch.float16, device_map=device_string(backend)
            )
        for index in range(resumed_count, len(chunks)):
            chunk = chunks[index]
            text = chunk["text"].strip()
            chunk_words: list[dict[str, Any]] = []
            if text:
                aligner_inputs, word_lists = processor.prepare_forced_aligner_inputs(
                    audio=chunk["path"], transcript=text, language=aligner_language(locale)
                )
                aligner_inputs = aligner_inputs.to(aligner.device, aligner.dtype)
                with torch.inference_mode():
                    outputs = aligner(**aligner_inputs)
                aligned = processor.decode_forced_alignment(
                    logits=outputs.logits,
                    input_ids=aligner_inputs["input_ids"],
                    word_lists=word_lists,
                    timestamp_token_id=aligner.config.timestamp_token_id,
                )[0]
                for item in aligned:
                    start_ms = chunk["start_ms"] + round(float(item["start_time"]) * 1000)
                    end_ms = chunk["start_ms"] + round(float(item["end_time"]) * 1000)
                    word = {
                        "text": str(item["text"]).strip(),
                        "startMs": start_ms,
                        "endMs": max(start_ms + 1, end_ms),
                    }
                    if word["text"]:
                        chunk_words.append(word)
                        words.append(word)
            segment = {
                "text": text,
                "startMs": chunk["start_ms"],
                "endMs": chunk["end_ms"],
                "words": chunk_words,
            }
            segments.append(segment)
            atomic_json(checkpoint, segments)
            progress(
                "alignment",
                (index + 1) / max(1, len(chunks)),
                f"{detail_prefix}fragmento {index + 1}/{len(chunks)}",
            )
        peak = peak_memory_mib(torch, backend)
        elapsed = (time.perf_counter() - started) * 1000
        return words, segments, elapsed, peak, resumed_count
    finally:
        aligner = None
        processor = None
        release_device(torch, backend)


def plan_chunks(speech: list[Interval], plan: tuple[int, int], attempt: int = 0) -> list[Interval]:
    """
    Agrupa el habla con un plan concreto de la escalera.

    El primer intento conserva el mínimo preferido histórico. No es cosmético: ese mínimo decide
    dónde caen las fronteras de los fragmentos, y moverlo haría que los checkpoints de los trabajos
    que ya están en disco dejaran de coincidir en `start_ms`/`end_ms`. Se descartarían en silencio
    y el bloque se retranscribiría entero sólo por actualizar la aplicación (invariante 10).

    En las reducciones sí baja con el objetivo: si el objetivo cae a 45 s y el mínimo siguiera en
    60 s, el agrupador seguiría estirando los fragmentos hasta el máximo y la reducción no habría
    cambiado nada.
    """
    target_ms, maximum_ms = plan
    minimum_preferred_ms = (
        min(DEFAULT_MINIMUM_PREFERRED_MS, target_ms) if attempt <= 0 else preferred_minimum_ms(target_ms)
    )
    return group_speech_intervals(
        speech,
        target_ms=target_ms,
        maximum_ms=maximum_ms,
        minimum_preferred_ms=minimum_preferred_ms,
    )


def alignment_progress(checkpoint: Path) -> int:
    """Fragmentos que la alineación ya tiene confirmados en su checkpoint."""
    return len(read_json_list(checkpoint))


def align_with_retries(
    chunks: list[dict[str, Any]],
    model_id: str,
    locale: str,
    backend: str,
    torch: Any,
    transformer_classes: tuple[Any, Any, Any, Any],
    checkpoint: Path,
    retries: int,
    detail_prefix: str,
    record: dict[str, Any],
) -> tuple[list[dict[str, Any]], list[dict[str, Any]], float, float, int]:
    """
    Alinea reintentando SIN tocar la geometría de los fragmentos.

    Aquí está la diferencia entre que un OOM cueste minutos u horas. Cuando quien se queda sin
    memoria es el alineador, la transcripción de este tamaño ya está completa y guardada; reducir
    el fragmento la tiraría entera —la geometría cambia, el checkpoint deja de coincidir— y
    repetiría la etapa cara por un fallo de la barata. Así que el alineador reintenta solo, sobre
    los mismos fragmentos y su propio checkpoint, con el acelerador ya liberado por el `finally`.

    El presupuesto se gasta con criterio: el primer reintento se concede siempre, porque soltar el
    alineador y vaciar la caché del acelerador es un cambio de estado real y basta cuando la
    presión venía de otra aplicación. A partir de ahí sólo se reintenta si la pasada anterior
    alineó al menos un fragmento más; insistir sobre el mismo fragmento que no cabe quema tiempo
    sin cambiar nada.
    """
    completed = alignment_progress(checkpoint)
    for pass_index in range(max(0, retries) + 1):
        record["alignmentPasses"] = pass_index + 1
        prefix = detail_prefix if pass_index == 0 else f"{detail_prefix}reintento de alineación · "
        try:
            return align_chunks(
                chunks, model_id, locale, backend, torch, transformer_classes, checkpoint, prefix
            )
        except Exception as error:  # noqa: BLE001 - la política decide qué se puede reintentar
            if classify_memory_error(error) != GPU_MEMORY or pass_index >= max(0, retries):
                raise
            release_device(torch, backend)
            advanced = alignment_progress(checkpoint)
            if pass_index > 0 and advanced <= completed:
                raise
            completed = advanced
            progress(
                "alignment",
                None,
                "Sin memoria en el acelerador al alinear; se reintenta sin volver a transcribir "
                f"({advanced} de {len(chunks)} fragmentos ya alineados).",
                "alignment_memory_retry",
            )
    # Inalcanzable: la última vuelta devuelve o relanza. Está para que un cambio futuro que rompa
    # esa propiedad falle de forma ruidosa en vez de devolver `None`.
    raise WorkerFailure(
        "El reintento de alineación terminó sin resultado ni error.",
        "alignment_policy_bug",
    )


def oom_metrics(attempts: list[dict[str, Any]], ladder: list[tuple[int, int]]) -> dict[str, Any]:
    """
    Métricas del fallback: qué tamaños se probaron, cuáles fallaron, en qué etapa y por qué memoria.

    `chunkLongestSecondsTried` es el tamaño real del fragmento más largo de cada intento y es el
    que deben leer las personas. Los objetivos se conservan porque explican qué pidió la escalera,
    pero no son lo que la tarjeta procesó.
    """
    return {
        "chunkTargetsPlannedSeconds": [plan[0] // 1_000 for plan in ladder],
        "chunkTargetsTriedSeconds": [item["chunkTargetSeconds"] for item in attempts],
        "chunkLongestSecondsTried": [item["chunkLongestSeconds"] for item in attempts],
        # Con qué precisión falló cada intento. Sin esto, un trabajo que agotó la escalera no podría
        # decir si llegó a probar la precisión reducida o si ni siquiera se le permitió.
        "precisionsTried": [item.get("precision") for item in attempts],
        "oomAttempts": len(attempts),
        "attempts": attempts,
    }


def host_memory_failure(attempts: list[dict[str, Any]], ladder: list[tuple[int, int]]) -> WorkerFailure:
    """
    Fallo por RAM del equipo, que no se mitiga reduciendo el fragmento.

    El fragmento vive en el acelerador: achicarlo no devuelve un byte de RAM del sistema. Hay
    evidencia real de una ejecución que murió así con la VRAM a un cuarto de uso; reintentar sólo
    repetiría el trabajo para volver a morir igual, y encima borraría el diagnóstico verdadero.
    """
    return WorkerFailure(
        "El proceso se quedó sin memoria del sistema, no del acelerador. Reducir el tamaño de "
        "fragmento no lo arregla porque el fragmento se procesa en la GPU. Cierra aplicaciones que "
        "estén ocupando la RAM, revisa el tamaño del archivo de paginación de Windows y vuelve a "
        "intentarlo: los fragmentos ya transcritos permanecen guardados y se reutilizarán.",
        "host_memory_exhausted",
        oom_metrics(attempts, ladder),
    )


def exhausted_ladder_failure(attempts: list[dict[str, Any]], ladder: list[tuple[int, int]]) -> WorkerFailure:
    """
    Fallo tras agotar la escalera, enumerando los tamaños REALES de fragmento que se procesaron.

    Nombrar el objetivo de la escalera daría un número que la tarjeta nunca vio —con los valores
    de fábrica el objetivo dice 90 s y los fragmentos miden 120 s—, y quien lee el error lo usa
    justo para decidir si vale la pena reintentar.
    """
    tried = describe_chunk_sizes([item["chunkLongestSeconds"] for item in attempts])
    # Las precisiones sólo se nombran cuando de verdad se probó más de una: decir «con la precisión
    # float16» en el caso normal sería ruido, y callarlo cuando sí se bajó a nf4 escondería que el
    # motor ya agotó también ese peldaño y que insistir no va a cambiar nada.
    precisions = []
    for item in attempts:
        value = item.get("precision")
        if isinstance(value, str) and value not in precisions:
            precisions.append(value)
    precision_note = (
        f" También se probó con las precisiones {' y '.join(precisions)}, sin que cupiera."
        if len(precisions) > 1
        else ""
    )
    return WorkerFailure(
        f"El acelerador se quedó sin memoria con todos los tamaños de fragmento probados ({tried})."
        f"{precision_note} "
        "Seguir reduciendo empeoraría la transcripción sin resolver el problema, así que el motor "
        "se detiene aquí en vez de reintentar sin fin. Cierra las aplicaciones que estén usando la "
        "GPU —DaVinci Resolve, por ejemplo— y reanuda el trabajo: los fragmentos ya transcritos "
        "permanecen guardados y se reutilizarán.",
        "gpu_memory_exhausted",
        oom_metrics(attempts, ladder),
    )


def read_oom_policy(request: dict[str, Any]) -> tuple[int, int]:
    """
    Reintentos permitidos y suelo del fragmento, leídos de la solicitud.

    Son parámetros del motor —invariante 14—, no constantes del worker: un modelo distinto o una
    tarjeta distinta pueden querer otra escalera. Los valores de fábrica sólo se aplican cuando la
    solicitud no dice nada.
    """
    raw_retries = request.get("oom_max_retries")
    retries = DEFAULT_MAX_OOM_RETRIES if raw_retries is None else max(0, int(raw_retries))
    raw_minimum = request.get("chunk_minimum_seconds")
    minimum_ms = (
        DEFAULT_MINIMUM_CHUNK_TARGET_MS if raw_minimum is None else max(1_000, round(float(raw_minimum) * 1_000))
    )
    return retries, minimum_ms


def read_precision_policy(request: dict[str, Any]) -> tuple[str, str | None]:
    """
    Con qué precisión empezar y a cuál se permite bajar si falta memoria.

    Igual que el suelo del fragmento, son parámetros del motor (invariante 14) y no constantes.
    Ausente significa float16 y **sin bajada**: el motor no cambia por su cuenta la precisión con la
    que se entrega un subtítulo. Que se permita bajar es una decisión de producto que alguien toma
    con las cifras delante, y el que la toma la envía aquí explícitamente.
    """
    raw = request.get("transcription_precision")
    precision = DEFAULT_TRANSCRIPTION_PRECISION if raw is None else str(raw)
    if precision not in TRANSCRIPTION_PRECISIONS:
        raise WorkerFailure(f"El motor no conoce la precisión «{precision}».", "unsupported_precision")
    raw_fallback = request.get("transcription_fallback_precision")
    fallback = None if raw_fallback is None else str(raw_fallback)
    if fallback is not None and fallback not in TRANSCRIPTION_PRECISIONS:
        raise WorkerFailure(f"El motor no conoce la precisión «{fallback}».", "unsupported_precision")
    return precision, fallback


def empty_result(
    request: dict[str, Any],
    backend: str,
    vad_elapsed: float,
    requested_precision: str = DEFAULT_TRANSCRIPTION_PRECISION,
) -> dict[str, Any]:
    return {
        "provider": "local",
        "language": request["locale"],
        "text": "",
        "words": [],
        "segments": [],
        "speechIntervals": [],
        "metrics": {
            "elapsedMs": vad_elapsed,
            "peakVramMiB": 0,
            "estimatedCostUsd": 0,
            "stages": [{"stage": "silero_vad", "elapsedMs": vad_elapsed, "peakVramMiB": 0}],
        },
        "metadata": {
            "vadProfile": request["vad_profile"],
            "chunks": 0,
            "computeBackend": backend,
            # Sin habla no se cargó ningún modelo, así que la lista va vacía a propósito: no se
            # transcribió nada con ninguna precisión y decir lo contrario sería inventarlo.
            "transcriptionPrecisionRequested": requested_precision,
            "transcriptionPrecisions": [],
            "transcriptionFragmentsWithoutPrecision": 0,
        },
    }


def transcribe(request: dict[str, Any]) -> dict[str, Any]:
    output_dir = Path(request["output_dir"]).resolve()
    output_dir.mkdir(parents=True, exist_ok=True)
    np, sf, torch, silero, transformer_classes = load_dependencies()
    del np
    requested_backend = request.get("compute_backend")
    backend = select_backend(requested_backend, available_backends(torch))
    notice = backend_notice(requested_backend, backend)
    if notice:
        progress("vad", None, notice)
    progress("vad", 0.0)
    waveform, speech, vad_elapsed = run_vad(request["audio_path"], request["vad_profile"], torch, silero, sf)
    atomic_json(output_dir / "vad-intervals.json", [item.__dict__ for item in speech])
    target_ms = round(float(request["chunk_target_seconds"]) * 1000)
    maximum_ms = round(float(request["chunk_maximum_seconds"]) * 1000)
    retries, minimum_target_ms = read_oom_policy(request)
    requested_precision, fallback_precision = read_precision_policy(request)
    # La escalera se calcula una sola vez y es finita: el bucle recorre exactamente esta lista, así
    # que no existe forma de reintentar indefinidamente aunque la GPU siga fallando. La precisión
    # añade como mucho un peldaño más, y también antes de empezar.
    ladder = chunk_plan_ladder(target_ms, maximum_ms, retries, minimum_target_ms)
    steps = transcription_steps(ladder, requested_precision, fallback_precision)

    if not plan_chunks(speech, ladder[0], 0):
        progress("vad", 1.0, f"{len(speech)} intervalos, 0 fragmentos")
        del waveform
        return empty_result(request, backend, vad_elapsed, requested_precision)

    attempts: list[dict[str, Any]] = []
    # La onda ocupa RAM del equipo —cuatro bytes por muestra a 16 kHz— y la etapa pesada es de GPU.
    # Se suelta en cuanto los fragmentos están en disco y un reintento la vuelve a leer; sostenerla
    # durante toda la transcripción es justo lo que empuja al agotamiento de RAM del host.
    pending_waveform: Any | None = waveform
    del waveform
    for attempt, step in enumerate(steps):
        geometry = step["geometry"]
        plan = step["plan"]
        precision = step["precision"]
        # El sufijo lo decide la GEOMETRÍA, no el número de intento: el peldaño de precisión procesa
        # exactamente los mismos fragmentos, así que comparte checkpoint y reutiliza lo que el
        # intento anterior confirmó en vez de volver a transcribirlo (invariante 10).
        suffix = attempt_suffix(geometry)
        chunks = plan_chunks(speech, plan, geometry)
        longest_seconds = longest_chunk_seconds(chunks)
        if pending_waveform is None:
            pending_waveform = read_waveform(request["audio_path"], torch, sf)
        # Checkpoint and chunk filenames of the first attempt stay as they are on purpose: renaming
        # them would orphan the resumable progress of jobs already on disk. Every reduction writes
        # its own set, so what an earlier size already confirmed survives untouched.
        chunk_records = save_chunks(pending_waveform, chunks, output_dir, sf, suffix)
        pending_waveform = None
        gc.collect()
        if attempt == 0:
            progress("vad", 1.0, f"{len(speech)} intervalos, {len(chunks)} fragmentos")
            detail_prefix = ""
        else:
            # La etapa no puede retroceder: volver a anunciar «vad» haría saltar hacia atrás la
            # barra del usuario en cada reducción. Y el aviso del OOM viaja como prefijo de cada
            # línea de esta pasada, porque un `detail` suelto lo pisa la línea siguiente y quien no
            # estuviera mirando la pantalla en ese segundo nunca se entera de que su transcripción
            # se hizo con fragmentos más cortos —o con menos bits, que se le nota en el texto—.
            detail_prefix = (
                f"precisión {precision} tras falta de memoria · "
                if geometry == steps[attempt - 1]["geometry"]
                else f"fragmentos de {longest_seconds} s tras falta de memoria · "
            )
            progress("transcription", 0.0, f"{detail_prefix}{len(chunks)} fragmentos")
        record: dict[str, Any] = {
            "attempt": attempt,
            "precision": precision,
            "chunkTargetSeconds": plan[0] // 1_000,
            "chunkMaximumSeconds": plan[1] // 1_000,
            "chunkLongestSeconds": longest_seconds,
            "chunks": len(chunks),
        }
        try:
            transcribed, transcription_elapsed, transcription_peak, transcription_resumed = transcribe_chunks(
                chunk_records,
                request["transcription_model"],
                request["locale"],
                backend,
                sf,
                torch,
                transformer_classes,
                output_dir / f"cohere-checkpoint{suffix}.json",
                detail_prefix,
                precision,
            )
        except Exception as error:  # noqa: BLE001 - la política decide qué se puede reintentar
            record["stage"] = "transcription"
            kind = classify_memory_error(error)
            record["memory"] = kind
            attempts.append(record)
            release_device(torch, backend)
            discard_chunk_audio(chunk_records)
            if kind == HOST_MEMORY:
                raise host_memory_failure(attempts, ladder) from error
            if kind != GPU_MEMORY:
                raise
            if attempt == len(steps) - 1:
                raise exhausted_ladder_failure(attempts, ladder) from error
            following = steps[attempt + 1]
            if following["geometry"] == geometry:
                # Bajar la precisión no es una reducción más: cambia el texto que se va a entregar.
                # Tiene código propio para que el registro del trabajo pueda decirlo meses después
                # sin buscar una frase en español dentro de `detail`.
                progress(
                    "transcription",
                    None,
                    f"Sin memoria en el acelerador con la precisión {precision}; se reintenta con "
                    f"{following['precision']}, que ocupa menos. El texto puede variar ligeramente "
                    "y queda anotado en el resultado. Lo ya transcrito se conserva.",
                    "precision_reduced",
                )
            else:
                following_seconds = longest_chunk_seconds(
                    plan_chunks(speech, following["plan"], following["geometry"])
                )
                progress(
                    "transcription",
                    None,
                    f"Sin memoria en el acelerador con fragmentos de {longest_seconds} s; "
                    f"se reintenta con {following_seconds} s. Lo ya transcrito se conserva.",
                    "gpu_memory_retry",
                )
            continue
        # A partir de aquí la transcripción de este tamaño está completa y guardada. Un OOM del
        # alineador NO puede reducir el fragmento: cambiar la geometría invalidaría ese checkpoint
        # y repetiría la etapa cara entera por un fallo de la barata. El alineador se reintenta
        # solo, y si aun así no cabe, el trabajo se detiene conservando la transcripción.
        try:
            # The transcription model is fully released before the aligner is constructed.
            words, segments, alignment_elapsed, alignment_peak, alignment_resumed = align_with_retries(
                transcribed,
                request["alignment_model"],
                request["locale"],
                backend,
                torch,
                transformer_classes,
                output_dir / f"qwen-checkpoint{suffix}.json",
                retries,
                detail_prefix,
                record,
            )
        except Exception as error:  # noqa: BLE001 - la política decide qué se puede reintentar
            record["stage"] = "alignment"
            kind = classify_memory_error(error)
            record["memory"] = kind
            attempts.append(record)
            release_device(torch, backend)
            discard_chunk_audio(chunk_records)
            if kind == HOST_MEMORY:
                raise host_memory_failure(attempts, ladder) from error
            if kind != GPU_MEMORY:
                raise
            raise WorkerFailure(
                f"El acelerador se quedó sin memoria al alinear los fragmentos de {longest_seconds} s. "
                "La transcripción de este bloque ya está completa y guardada, así que el motor no "
                "reduce el fragmento: hacerlo obligaría a transcribirlo entero otra vez, que es la "
                "parte cara. Cierra las aplicaciones que estén usando la GPU —DaVinci Resolve, por "
                "ejemplo— y reanuda el trabajo: se reanudará en la alineación, sin repetir la "
                "transcripción.",
                "alignment_memory_exhausted",
                oom_metrics(attempts, ladder),
            ) from error
        precisions_used, precision_unknown = used_precisions(transcribed)
        return {
            "provider": "local",
            "language": request["locale"],
            "text": " ".join(item["text"] for item in transcribed).strip(),
            "words": words,
            "segments": segments,
            "speechIntervals": [{"startMs": item.start_ms, "endMs": item.end_ms} for item in speech],
            "metrics": {
                "elapsedMs": vad_elapsed + transcription_elapsed + alignment_elapsed,
                "peakVramMiB": max(transcription_peak, alignment_peak),
                "estimatedCostUsd": 0,
                "stages": [
                    {"stage": "silero_vad", "elapsedMs": vad_elapsed, "peakVramMiB": 0},
                    {"stage": "transcription", "elapsedMs": transcription_elapsed, "peakVramMiB": transcription_peak},
                    {"stage": "alignment", "elapsedMs": alignment_elapsed, "peakVramMiB": alignment_peak},
                ],
            },
            "metadata": {
                "vadProfile": request["vad_profile"],
                "chunks": len(chunks),
                "computeBackend": backend,
                "backendNotice": notice,
                "transcriptionModel": request["transcription_model"],
                "alignmentModel": request["alignment_model"],
                # Con qué se hizo esto, que es distinto de con qué se pidió que se hiciera. El
                # primero es el peldaño que salió adelante; la lista es lo que de verdad produjo
                # cada fragmento —un bloque puede quedar mezclado al reutilizar checkpoints— y el
                # recuento son los fragmentos de una versión anterior que no lo declaran.
                "transcriptionPrecisionRequested": requested_precision,
                "transcriptionPrecision": precision,
                "transcriptionPrecisions": precisions_used,
                "transcriptionFragmentsWithoutPrecision": precision_unknown,
                "transcriptionFragmentsResumed": transcription_resumed,
                "alignmentFragmentsResumed": alignment_resumed,
                "modelsLoadedSimultaneously": False,
                "chunkTargetSeconds": plan[0] // 1_000,
                "chunkMaximumSeconds": plan[1] // 1_000,
                # El tamaño real del fragmento más largo que se procesó. El objetivo se conserva
                # porque explica qué pidió la escalera, pero es este el número que corresponde a
                # lo que la tarjeta hizo y el que debe leer una persona.
                "chunkLongestSeconds": longest_seconds,
                "oomFallbacks": len(attempts),
                "oomFallback": oom_metrics(attempts, ladder),
                # Pasadas del alineador. Más de una significa que hubo un OOM al alinear y se
                # resolvió sin volver a transcribir.
                "alignmentPasses": record.get("alignmentPasses", 1),
            },
        }
    # Inalcanzable: la última vuelta del bucle devuelve o lanza. Existe para que un cambio futuro
    # que rompa esa propiedad falle de forma ruidosa en vez de devolver `None`.
    raise WorkerFailure(
        "La política de memoria terminó sin resultado ni error.",
        "oom_policy_bug",
        oom_metrics(attempts, ladder),
    )


def main() -> int:
    line = sys.stdin.readline()
    if not line:
        emit({"type": "error", "error": "No se recibió una solicitud JSONL."})
        return 2
    try:
        request = json.loads(line)
        if request.get("type") != "transcribe":
            raise ValueError("Tipo de solicitud no soportado.")
        started = time.perf_counter()
        result = transcribe(request)
        result["metrics"]["elapsedMs"] = (time.perf_counter() - started) * 1000
        atomic_json(Path(request["output_dir"]) / "local-normalized.json", result)
        emit({"type": "result", "result": result})
        return 0
    except Exception as error:  # noqa: BLE001 - protocol boundary
        traceback.print_exc(file=sys.stderr)
        payload: dict[str, Any] = {"type": "error", "error": str(error)}
        # El código y las métricas viajan además del texto para que quien invoca pueda distinguir
        # «sin VRAM tras agotar la escalera» de «sin RAM del equipo» sin leer el mensaje.
        if isinstance(error, WorkerFailure):
            payload["code"] = error.code
            if error.metrics is not None:
                payload["metrics"] = error.metrics
        emit(payload)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
