"""One-request JSONL worker: Silero VAD -> Cohere Transcribe -> Qwen3 aligner."""

from __future__ import annotations

import gc
import json
import os
import sys
import time
import traceback
from pathlib import Path
from typing import Any

from checkpoints import matching_alignment_prefix, matching_transcription_prefix
from chunking import Interval, VAD_PROFILES, group_speech_intervals
from languages import aligner_language, language_code
from protocol import encode_jsonl


PROTOCOL_OUT = sys.stdout
sys.stdout = sys.stderr  # Keep third-party logs away from the JSONL protocol.


def emit(payload: dict[str, Any]) -> None:
    PROTOCOL_OUT.write(encode_jsonl(payload))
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


def cuda_peak_mib(torch: Any) -> float:
    if not torch.cuda.is_available():
        return 0.0
    return float(torch.cuda.max_memory_reserved()) / (1024 * 1024)


def release_cuda(torch: Any, *objects: Any) -> None:
    del objects
    gc.collect()
    if torch.cuda.is_available():
        torch.cuda.synchronize()
        torch.cuda.empty_cache()
        torch.cuda.reset_peak_memory_stats()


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
    return (
        np,
        sf,
        torch,
        (get_speech_timestamps, load_silero_vad),
        (AutoProcessor, CohereAsrForConditionalGeneration, AutoModelForTokenClassification),
    )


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
    audio, sample_rate = sf.read(audio_path, dtype="float32", always_2d=False)
    if sample_rate != 16_000:
        raise ValueError(f"El worker esperaba audio a 16 kHz y recibió {sample_rate} Hz.")
    if getattr(audio, "ndim", 1) > 1:
        audio = audio.mean(axis=1)
    waveform = torch.from_numpy(audio)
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
) -> list[dict[str, Any]]:
    records: list[dict[str, Any]] = []
    audio = waveform.cpu().numpy()
    for index, chunk in enumerate(chunks):
        path = output_dir / f"chunk-{index:04d}.wav"
        start_sample = round(chunk.start_ms * 16)
        end_sample = round(chunk.end_ms * 16)
        sf.write(path, audio[start_sample:end_sample], 16_000, subtype="PCM_16")
        records.append({"index": index, "start_ms": chunk.start_ms, "end_ms": chunk.end_ms, "path": str(path)})
    return records


def transcribe_cohere(
    chunks: list[dict[str, Any]],
    model_id: str,
    locale: str,
    sf: Any,
    torch: Any,
    transformer_classes: tuple[Any, Any],
    checkpoint: Path,
) -> tuple[list[dict[str, Any]], float, float, int]:
    AutoProcessor, CohereAsrForConditionalGeneration, _ = transformer_classes
    transcribed = matching_transcription_prefix(checkpoint, chunks)
    resumed_count = len(transcribed)
    if resumed_count:
        progress("cohere", resumed_count / max(1, len(chunks)), f"{resumed_count} fragmentos recuperados")
    if resumed_count == len(chunks):
        return transcribed, 0.0, 0.0, resumed_count
    if not torch.cuda.is_available():
        raise RuntimeError("CUDA no está disponible; Cohere Transcribe requiere la GPU en esta ruta.")
    started = time.perf_counter()
    torch.cuda.empty_cache()
    torch.cuda.reset_peak_memory_stats()
    dtype = torch.float16
    processor = AutoProcessor.from_pretrained(model_id)
    model = CohereAsrForConditionalGeneration.from_pretrained(model_id, dtype=dtype, device_map="cuda:0")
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
        record = {**chunk, "text": str(text).strip()}
        transcribed.append(record)
        atomic_json(checkpoint, transcribed)
        progress("cohere", (index + 1) / max(1, len(chunks)), f"fragmento {index + 1}/{len(chunks)}")
    if torch.cuda.is_available():
        torch.cuda.synchronize()
    peak = cuda_peak_mib(torch)
    elapsed = (time.perf_counter() - started) * 1000
    del model, processor
    release_cuda(torch)
    return transcribed, elapsed, peak, resumed_count


def align_qwen(
    chunks: list[dict[str, Any]],
    model_id: str,
    locale: str,
    torch: Any,
    transformer_classes: tuple[Any, Any, Any],
    checkpoint: Path,
) -> tuple[list[dict[str, Any]], list[dict[str, Any]], float, float, int]:
    AutoProcessor, _, AutoModelForTokenClassification = transformer_classes
    segments = matching_alignment_prefix(checkpoint, chunks)
    words = [word for segment in segments for word in segment["words"]]
    resumed_count = len(segments)
    if resumed_count:
        progress("qwen_align", resumed_count / max(1, len(chunks)), f"{resumed_count} fragmentos recuperados")
    if resumed_count == len(chunks):
        return words, segments, 0.0, 0.0, resumed_count
    started = time.perf_counter()
    torch.cuda.empty_cache()
    torch.cuda.reset_peak_memory_stats()
    processor = AutoProcessor.from_pretrained(model_id)
    aligner = AutoModelForTokenClassification.from_pretrained(
        model_id, dtype=torch.float16, device_map="cuda:0"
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
        progress("qwen_align", (index + 1) / max(1, len(chunks)), f"fragmento {index + 1}/{len(chunks)}")
    if torch.cuda.is_available():
        torch.cuda.synchronize()
    peak = cuda_peak_mib(torch)
    elapsed = (time.perf_counter() - started) * 1000
    del aligner, processor
    release_cuda(torch)
    return words, segments, elapsed, peak, resumed_count


def transcribe(request: dict[str, Any]) -> dict[str, Any]:
    output_dir = Path(request["output_dir"]).resolve()
    output_dir.mkdir(parents=True, exist_ok=True)
    np, sf, torch, silero, transformer_classes = load_dependencies()
    del np
    progress("vad", 0.0)
    waveform, speech, vad_elapsed = run_vad(request["audio_path"], request["vad_profile"], torch, silero, sf)
    target_ms = round(float(request["chunk_target_seconds"]) * 1000)
    maximum_ms = round(float(request["chunk_maximum_seconds"]) * 1000)
    chunks = group_speech_intervals(speech, target_ms=target_ms, maximum_ms=maximum_ms)
    chunk_records = save_chunks(waveform, chunks, output_dir, sf)
    atomic_json(output_dir / "vad-intervals.json", [item.__dict__ for item in speech])
    progress("vad", 1.0, f"{len(speech)} intervalos, {len(chunks)} fragmentos")
    del waveform

    if not chunk_records:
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
            "metadata": {"vadProfile": request["vad_profile"], "chunks": 0},
        }

    transcribed, cohere_elapsed, cohere_peak, cohere_resumed = transcribe_cohere(
        chunk_records,
        request["cohere_model"],
        request["locale"],
        sf,
        torch,
        transformer_classes,
        output_dir / "cohere-checkpoint.json",
    )
    # Cohere is fully released before Qwen is constructed.
    words, segments, qwen_elapsed, qwen_peak, qwen_resumed = align_qwen(
        transcribed,
        request["qwen_model"],
        request["locale"],
        torch,
        transformer_classes,
        output_dir / "qwen-checkpoint.json",
    )
    return {
        "provider": "local",
        "language": request["locale"],
        "text": " ".join(item["text"] for item in transcribed).strip(),
        "words": words,
        "segments": segments,
        "speechIntervals": [{"startMs": item.start_ms, "endMs": item.end_ms} for item in speech],
        "metrics": {
            "elapsedMs": vad_elapsed + cohere_elapsed + qwen_elapsed,
            "peakVramMiB": max(cohere_peak, qwen_peak),
            "estimatedCostUsd": 0,
            "stages": [
                {"stage": "silero_vad", "elapsedMs": vad_elapsed, "peakVramMiB": 0},
                {"stage": "cohere", "elapsedMs": cohere_elapsed, "peakVramMiB": cohere_peak},
                {"stage": "qwen_align", "elapsedMs": qwen_elapsed, "peakVramMiB": qwen_peak},
            ],
        },
        "metadata": {
            "vadProfile": request["vad_profile"],
            "chunks": len(chunks),
            "cohereModel": request["cohere_model"],
            "qwenModel": request["qwen_model"],
            "cohereFragmentsResumed": cohere_resumed,
            "qwenFragmentsResumed": qwen_resumed,
            "modelsLoadedSimultaneously": False,
        },
    }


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
        emit({"type": "error", "error": str(error)})
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
