"""
Motor falso para probar la politica de memoria del worker local sin GPU ni modelos.

Imita lo que el worker realmente usa de torch, soundfile, silero y transformers: nada mas. La
suite ya tiene workers falsos en TypeScript por el mismo motivo — cargar un modelo real haria la
prueba lenta, dependiente de hardware y, sobre todo, incapaz de provocar un OOM a voluntad, que es
justo lo que hay que verificar.
"""

from __future__ import annotations

from pathlib import Path
from typing import Any, Callable


SAMPLE_RATE = 16_000


class OutOfMemoryError(RuntimeError):
    """
    Copia del fallo de VRAM de PyTorch.

    El nombre del tipo importa: `classify_memory_error` lo reconoce por ahi porque el texto del
    mensaje cambia entre versiones de PyTorch y el nombre no.
    """


def cuda_out_of_memory(detail: str = "") -> OutOfMemoryError:
    return OutOfMemoryError(
        "CUDA out of memory. Tried to allocate 2.00 GiB (GPU 0; 8.00 GiB total capacity)." + detail
    )


def host_out_of_memory() -> RuntimeError:
    """
    Agotamiento de RAM del equipo, con la forma real que da Windows.

    Es el fallo que se observo en una ejecucion con la VRAM a un cuarto de uso: la maquina se
    quedo sin memoria del sistema, no sin memoria de la tarjeta.
    """
    return RuntimeError(
        "[WinError 1455] The paging file is too small for this operation to complete."
    )


class FakeAudio:
    """
    Onda falsa: sabe cuantas muestras tiene y sabe rebanarse.

    No reserva memoria de verdad porque las pruebas usan minutos de audio y lo unico que el worker
    hace con la onda es cortarla por indices.
    """

    def __init__(self, samples: int) -> None:
        self.samples = max(0, int(samples))

    def __len__(self) -> int:
        return self.samples

    def __getitem__(self, item: slice) -> "FakeAudio":
        start, stop, _ = item.indices(self.samples)
        return FakeAudio(max(0, stop - start))


class FakeTensor:
    """Lo que devuelve `torch.from_numpy`: solo necesita volver a CPU y devolver la onda."""

    def __init__(self, audio: FakeAudio) -> None:
        self._audio = audio

    def cpu(self) -> "FakeTensor":
        return self

    def numpy(self) -> FakeAudio:
        return self._audio


class FakeCuda:
    def __init__(self) -> None:
        self.empty_cache_calls = 0

    def is_available(self) -> bool:
        return True

    def synchronize(self) -> None:
        return None

    def empty_cache(self) -> None:
        self.empty_cache_calls += 1

    def reset_peak_memory_stats(self) -> None:
        return None

    def max_memory_reserved(self) -> int:
        return 4_972 * 1024 * 1024


class _NoBackend:
    def is_available(self) -> bool:
        return False


class _Backends:
    def __init__(self) -> None:
        self.mps = _NoBackend()


class _InferenceMode:
    def __enter__(self) -> "_InferenceMode":
        return self

    def __exit__(self, *_: Any) -> bool:
        return False


class FakeTorch:
    """CUDA disponible: el worker rechaza la CPU para transcribir y ahi no habria nada que probar."""

    float16 = "float16"

    def __init__(self) -> None:
        self.cuda = FakeCuda()
        self.backends = _Backends()

    def from_numpy(self, audio: FakeAudio) -> FakeTensor:
        return FakeTensor(audio)

    def inference_mode(self) -> _InferenceMode:
        return _InferenceMode()


class FakeSoundFile:
    """
    soundfile falso que escribe archivos reales.

    Los fragmentos tienen que existir en disco de verdad: parte de lo que se comprueba es que un
    reintento escribe artefactos propios y no pisa los del intento anterior.
    """

    def __init__(self, source_samples: int) -> None:
        self.source_samples = source_samples
        self.lengths: dict[str, int] = {}

    def read(self, path: str, dtype: str = "float32", always_2d: bool = False) -> tuple[FakeAudio, int]:
        key = str(Path(path))
        samples = self.lengths.get(key, self.source_samples)
        return FakeAudio(samples), SAMPLE_RATE

    def write(self, path: Any, data: FakeAudio, sample_rate: int, subtype: str = "PCM_16") -> None:
        target = Path(path)
        self.lengths[str(target)] = len(data)
        target.write_bytes(b"RIFF-falso")


class FakeSilero:
    """Un unico tramo de habla continua: el troceado depende del plan, no del VAD."""

    def __init__(self, speech_ms: int) -> None:
        self.speech_ms = speech_ms

    def load_model(self) -> object:
        return object()

    def timestamps(self, waveform: Any, model: Any, **_: Any) -> list[dict[str, int]]:
        return [{"start": 0, "end": self.speech_ms * 16}]


class FakeInputs(dict):
    def to(self, *_: Any, **__: Any) -> "FakeInputs":
        return self


class _Config:
    timestamp_token_id = 7


class FakeEngine:
    """
    Guion compartido por los modelos falsos.

    `oom` decide, para cada fragmento, si ese intento revienta y con que fallo. Asi una prueba
    describe el escenario —«sin VRAM mientras los fragmentos midan mas de 90 s»— en vez de
    programar el modelo.
    """

    def __init__(self, oom: Callable[[str, int, float], BaseException | None] | None = None) -> None:
        self.oom = oom or (lambda stage, index, seconds: None)
        self.transcription_loads: list[str] = []
        # Con qué precisión se cargó el modelo en cada intento, en orden. Es lo que permite a una
        # prueba decir «revienta mientras siga en float16» sin cambiar la firma de `oom`, que usan
        # todas las pruebas de la escalera de fragmentos.
        self.transcription_precisions: list[str] = []
        self.alignment_loads: list[str] = []
        self.transcribed_seconds: list[float] = []
        # Fragmentos alineados en todo el trabajo, no en la carga actual. Con esto una prueba puede
        # decir «revienta en el tercer fragmento» aunque el alineador se haya reintentado y este
        # reanudando desde su checkpoint.
        self.aligned_chunks: list[int] = []
        self.released: list[str] = []
        # Modelos que «no están en el disco»: su carga falla como falla `transformers` sin red
        # (D-099). Vacío, que es lo normal, no cambia nada de lo que ya probaban las demás pruebas.
        self.missing_models: set[str] = set()

    def check(self, stage: str, index: int, seconds: float) -> None:
        failure = self.oom(stage, index, seconds)
        if failure is not None:
            raise failure


class FakeQuantizationConfig:
    """
    Copia de `BitsAndBytesConfig`: sólo guarda lo que se le pidió.

    Sirve para comprobar que la precisión que sale de la solicitud es la que llega a la carga del
    modelo, que es donde de verdad cambia el texto que se entrega.
    """

    def __init__(self, **options: Any) -> None:
        self.options = options

    def describe(self) -> str:
        if self.options.get("load_in_8bit"):
            return "int8"
        return str(self.options.get("bnb_4bit_quant_type", "desconocida"))


class LocalEntryNotFoundError(Exception):
    """Mismo nombre que la de `huggingface_hub`: el worker la reconoce por el nombre, no por el texto."""


def missing_from_cache(model_id: str) -> OSError:
    """La forma exacta que dio `transformers` 5.14 sin red el 26 de noviembre de 2026."""
    try:
        try:
            raise LocalEntryNotFoundError(
                "Cannot find the requested files in the disk cache and outgoing traffic has been disabled."
            )
        except LocalEntryNotFoundError as cause:
            raise OSError(
                "We couldn't connect to 'https://huggingface.co' to load the files, and couldn't find "
                f"them in the cached files. ({model_id})"
            ) from cause
    except OSError as error:
        return error


def build_transformer_classes(engine: FakeEngine) -> tuple[Any, Any, Any, Any]:
    class FakeProcessor:
        @classmethod
        def from_pretrained(cls, model_id: str) -> "FakeProcessor":
            if model_id in engine.missing_models:
                raise missing_from_cache(model_id)
            return cls()

        def __call__(
            self,
            audio: FakeAudio,
            sampling_rate: int,
            return_tensors: str,
            language: str,
            punctuation: bool,
        ) -> FakeInputs:
            return FakeInputs({"samples": len(audio), "audio_chunk_index": 0})

        def decode(self, outputs: Any, **_: Any) -> list[str]:
            return [f"texto {outputs}"]

        def prepare_forced_aligner_inputs(
            self, audio: str, transcript: str, language: str
        ) -> tuple[FakeInputs, list[list[str]]]:
            return FakeInputs({"input_ids": [1], "path": audio}), [transcript.split()]

        def decode_forced_alignment(self, **_: Any) -> list[list[dict[str, Any]]]:
            return [[{"text": "palabra", "start_time": 0.0, "end_time": 0.5}]]

    class FakeTranscriptionModel:
        device = "cuda:0"
        dtype = "float16"

        def __init__(self) -> None:
            # Cuenta por carga del modelo, no global: cada reintento empieza de cero y asi una
            # prueba puede decir «revienta en el segundo fragmento de este intento».
            self.done = 0

        @classmethod
        def from_pretrained(
            cls,
            model_id: str,
            dtype: Any = None,
            device_map: Any = None,
            quantization_config: Any = None,
        ) -> "FakeTranscriptionModel":
            engine.transcription_loads.append(model_id)
            engine.transcription_precisions.append(
                "float16" if quantization_config is None else quantization_config.describe()
            )
            return cls()

        def generate(self, samples: int = 0, **_: Any) -> str:
            seconds = samples / SAMPLE_RATE
            engine.check("transcription", self.done, seconds)
            self.done += 1
            engine.transcribed_seconds.append(seconds)
            return f"{seconds:.0f}s"

    class FakeAligner:
        device = "cuda:0"
        dtype = "float16"
        config = _Config()

        @classmethod
        def from_pretrained(cls, model_id: str, dtype: Any = None, device_map: Any = None) -> "FakeAligner":
            engine.alignment_loads.append(model_id)
            return cls()

        def __call__(self, **_: Any) -> Any:
            index = len(engine.aligned_chunks)
            engine.check("alignment", index, 0.0)
            engine.aligned_chunks.append(index)

            class _Outputs:
                logits = [0.0]

            return _Outputs()

    return FakeProcessor, FakeTranscriptionModel, FakeAligner, FakeQuantizationConfig


def build_dependencies(engine: FakeEngine, duration_ms: int) -> Callable[[], tuple[Any, ...]]:
    """Sustituto de `load_dependencies` con la misma forma de tupla que espera el worker."""
    silero = FakeSilero(duration_ms)
    sound_file = FakeSoundFile(duration_ms * 16)

    def load() -> tuple[Any, Any, Any, Any, Any]:
        return (
            object(),
            sound_file,
            FakeTorch(),
            (silero.timestamps, silero.load_model),
            build_transformer_classes(engine),
        )

    return load
