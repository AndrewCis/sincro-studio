"""Compute backend selection for the local worker.

MAC-0 requires that the worker stop assuming CUDA. The selection is expressed as pure functions
over observed capabilities so it can be tested without a GPU, matching the TypeScript contract in
`packages/platform-core`.
"""

from __future__ import annotations

from typing import Any

BACKENDS = ("cuda", "mps", "cpu")


def available_backends(torch: Any) -> tuple[str, ...]:
    """Backends the installed PyTorch can actually use, most capable first."""
    found: list[str] = []
    if getattr(torch, "cuda", None) is not None and torch.cuda.is_available():
        found.append("cuda")
    mps_backend = getattr(getattr(torch, "backends", None), "mps", None)
    if mps_backend is not None and mps_backend.is_available():
        found.append("mps")
    found.append("cpu")
    return tuple(found)


def select_backend(requested: str | None, available: tuple[str, ...]) -> str:
    """
    Resolves the backend to use.

    An explicit request is honoured only when it is genuinely available; falling back silently to
    CPU would turn a minutes-long job into an hours-long one without telling anyone, so the caller
    is expected to surface `backend_notice` when this happens.
    """
    if requested in available:
        return requested  # type: ignore[return-value]
    return available[0]


def backend_notice(requested: str | None, selected: str) -> str | None:
    """Human readable warning when the resolved backend is not the requested one."""
    if requested is None or requested == selected:
        return None
    return (
        f"El motor pidió el backend '{requested}' pero no está disponible; "
        f"se usará '{selected}'. El tiempo de proceso puede ser muy distinto."
    )


def device_string(backend: str) -> str:
    """Device string accepted by `to()` and `device_map`."""
    return "cuda:0" if backend == "cuda" else backend


def peak_memory_mib(torch: Any, backend: str) -> float:
    """
    Peak device memory for the current process.

    Only CUDA exposes a directly comparable figure. Unified memory has no separate pool, so 0 is
    returned rather than a number that would be compared against CUDA measurements by mistake.
    """
    if backend != "cuda" or getattr(torch, "cuda", None) is None or not torch.cuda.is_available():
        return 0.0
    return float(torch.cuda.max_memory_reserved()) / (1024 * 1024)


def release_memory(torch: Any, backend: str) -> None:
    """Frees cached device memory after a model is destroyed."""
    if backend == "cuda" and getattr(torch, "cuda", None) is not None and torch.cuda.is_available():
        torch.cuda.synchronize()
        torch.cuda.empty_cache()
        torch.cuda.reset_peak_memory_stats()
        return
    mps_backend = getattr(getattr(torch, "backends", None), "mps", None)
    if backend == "mps" and mps_backend is not None and mps_backend.is_available():
        empty_cache = getattr(getattr(torch, "mps", None), "empty_cache", None)
        if callable(empty_cache):
            empty_cache()
