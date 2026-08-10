"""Compute backend selection for the local worker.

MAC-0 requires that the worker stop assuming CUDA. The selection is expressed as pure functions
over observed capabilities so it can be tested without a GPU, matching the TypeScript contract in
`packages/platform-core`.
"""

from __future__ import annotations

from typing import Any

BACKENDS = ("cuda", "mps", "cpu")

GPU_MEMORY = "gpu"
HOST_MEMORY = "host"

# Tokens que delatan de qué memoria habla el error. Se separan del resto de la clasificación
# porque quedarse sin VRAM y quedarse sin RAM del equipo son fallos distintos: el primero se
# arregla achicando el fragmento de voz y el segundo no. Confundirlos produce reintentos que no
# pueden funcionar.
_ACCELERATOR_TOKENS = ("cuda", "hip ", "rocm", "mps backend", "gpu", "vram")
_EXHAUSTION_TOKENS = ("out of memory", "memory allocation", "outofmemory", "alloc failed")

# El agotamiento de RAM del equipo llega con formas muy distintas según quién lo detecte: el
# asignador de PyTorch, el de NumPy o el propio Windows. Hay evidencia real de una ejecución que
# murió por RAM del sistema con la VRAM a un cuarto de uso, así que estas formas importan tanto
# como las de GPU. Sólo entran aquí las frases que no pueden significar otra cosa.
_HOST_MEMORY_MARKERS = (
    "paging file is too small",
    "archivo de paginación",
    "winerror 1455",
    "winerror 8",
    "defaultcpuallocator",
    "cannot allocate memory",
    "can't allocate memory",
    "not enough memory resources",
    "std::bad_alloc",
    "errno 12",
)

# «unable to allocate» aparece en fallos que no tienen nada que ver con la memoria —«unable to
# allocate mask for gpu tensor», por ejemplo—, y clasificar de más hacia el lado del host es lo
# más dañino que puede hacer esta función: el host es terminal, así que un falso positivo aborta
# un trabajo que podía continuar y entierra la causa real bajo un consejo sobre el archivo de
# paginación. Por eso exige que el texto además hable de una cantidad de memoria.
_HOST_AMBIGUOUS_MARKERS = ("unable to allocate", "failed to allocate")
_HOST_MEMORY_EVIDENCE = (
    "memory",
    "memoria",
    " bytes",
    "gib",
    "mib",
    "kib",
    "gb ",
    "array with shape",
)


def _exception_chain(error: BaseException, limit: int = 12) -> list[BaseException]:
    """La causa original suele ir envuelta; se recorre la cadena sin ciclos ni profundidad infinita."""
    seen: set[int] = set()
    chain: list[BaseException] = []
    current: BaseException | None = error
    while current is not None and len(chain) < limit and id(current) not in seen:
        seen.add(id(current))
        chain.append(current)
        current = current.__cause__ or current.__context__
    return chain


def _is_accelerator_exhaustion(text: str) -> bool:
    return any(token in text for token in _ACCELERATOR_TOKENS) and any(
        token in text for token in _EXHAUSTION_TOKENS
    )


def _is_host_exhaustion(text: str) -> bool:
    if any(marker in text for marker in _HOST_MEMORY_MARKERS):
        return True
    return any(marker in text for marker in _HOST_AMBIGUOUS_MARKERS) and any(
        evidence in text for evidence in _HOST_MEMORY_EVIDENCE
    )


def classify_memory_error(error: BaseException) -> str | None:
    """
    Distingue quedarse sin memoria del acelerador de quedarse sin memoria del equipo.

    Devuelve `"gpu"`, `"host"` o `None`. Sólo el primero se puede mitigar reduciendo el tamaño de
    fragmento; tratar un OOM de RAM como si fuera de GPU sólo consigue repetir el trabajo hasta
    volver a morir igual.
    """
    for item in _exception_chain(error):
        text = f"{type(item).__name__}: {item}".lower()
        # PyTorch expone su propio tipo para el agotamiento del acelerador; el texto puede variar
        # entre versiones, el nombre del tipo no.
        if type(item).__name__ == "OutOfMemoryError":
            return GPU_MEMORY
        if _is_accelerator_exhaustion(text):
            return GPU_MEMORY
        if _is_host_exhaustion(text):
            return HOST_MEMORY
        if isinstance(item, MemoryError):
            return HOST_MEMORY
    return None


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
