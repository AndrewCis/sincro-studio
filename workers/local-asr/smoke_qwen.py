"""Small public-model smoke test for the native Qwen forced-aligner API."""

from __future__ import annotations

import argparse
import json

import torch
from transformers import AutoModelForTokenClassification, AutoProcessor


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("audio")
    parser.add_argument("text")
    parser.add_argument("--language", default="English")
    parser.add_argument("--model", default="Qwen/Qwen3-ForcedAligner-0.6B-hf")
    args = parser.parse_args()

    if not torch.cuda.is_available():
        raise RuntimeError("CUDA no está disponible")
    torch.cuda.reset_peak_memory_stats()
    processor = AutoProcessor.from_pretrained(args.model)
    model = AutoModelForTokenClassification.from_pretrained(
        args.model, dtype=torch.float16, device_map="cuda:0"
    )
    inputs, word_lists = processor.prepare_forced_aligner_inputs(
        audio=args.audio, transcript=args.text, language=args.language
    )
    inputs = inputs.to(model.device, model.dtype)
    with torch.inference_mode():
        outputs = model(**inputs)
    timestamps = processor.decode_forced_alignment(
        logits=outputs.logits,
        input_ids=inputs["input_ids"],
        word_lists=word_lists,
        timestamp_token_id=model.config.timestamp_token_id,
    )[0]
    print(json.dumps({
        "items": timestamps,
        "peakVramMiB": round(torch.cuda.max_memory_reserved() / 1024 / 1024, 1),
        "device": torch.cuda.get_device_name(0),
    }, ensure_ascii=False))


if __name__ == "__main__":
    main()
