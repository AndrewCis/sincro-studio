import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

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


class FakeCuda:
    def __init__(self, available: bool) -> None:
        self._available = available
        self.synchronized = False
        self.emptied = False
        self.reset = False

    def is_available(self) -> bool:
        return self._available

    def synchronize(self) -> None:
        self.synchronized = True

    def empty_cache(self) -> None:
        self.emptied = True

    def reset_peak_memory_stats(self) -> None:
        self.reset = True

    def max_memory_reserved(self) -> int:
        return 4_614 * 1024 * 1024


class FakeMpsBackend:
    def __init__(self, available: bool) -> None:
        self._available = available

    def is_available(self) -> bool:
        return self._available


class FakeMps:
    def __init__(self) -> None:
        self.emptied = False

    def empty_cache(self) -> None:
        self.emptied = True


class FakeBackends:
    def __init__(self, mps_available: bool) -> None:
        self.mps = FakeMpsBackend(mps_available)


class FakeTorch:
    def __init__(self, cuda: bool = False, mps: bool = False) -> None:
        self.cuda = FakeCuda(cuda) if cuda is not None else None
        self.backends = FakeBackends(mps)
        self.mps = FakeMps()


class BackendDetectionTests(unittest.TestCase):
    def test_cuda_is_preferred_when_present(self) -> None:
        self.assertEqual(available_backends(FakeTorch(cuda=True, mps=False)), ("cuda", "cpu"))

    def test_mps_is_detected_on_apple_silicon(self) -> None:
        self.assertEqual(available_backends(FakeTorch(cuda=False, mps=True)), ("mps", "cpu"))

    def test_cpu_is_always_the_last_resort(self) -> None:
        self.assertEqual(available_backends(FakeTorch()), ("cpu",))


class BackendSelectionTests(unittest.TestCase):
    def test_honours_an_available_request(self) -> None:
        self.assertEqual(select_backend("mps", ("mps", "cpu")), "mps")

    def test_falls_back_when_the_requested_backend_is_missing(self) -> None:
        self.assertEqual(select_backend("cuda", ("mps", "cpu")), "mps")

    def test_uses_the_most_capable_backend_without_a_request(self) -> None:
        self.assertEqual(select_backend(None, ("cuda", "cpu")), "cuda")

    def test_a_silent_downgrade_is_always_reported(self) -> None:
        notice = backend_notice("cuda", "cpu")
        assert notice is not None
        self.assertIn("cuda", notice)
        self.assertIn("cpu", notice)
        self.assertIsNone(backend_notice("mps", "mps"))
        self.assertIsNone(backend_notice(None, "cpu"))

    def test_device_strings_match_what_torch_expects(self) -> None:
        self.assertEqual(device_string("cuda"), "cuda:0")
        self.assertEqual(device_string("mps"), "mps")
        self.assertEqual(device_string("cpu"), "cpu")


class MemoryTests(unittest.TestCase):
    def test_peak_memory_is_only_reported_for_cuda(self) -> None:
        torch = FakeTorch(cuda=True)
        self.assertAlmostEqual(peak_memory_mib(torch, "cuda"), 4_614.0)
        # Unified memory has no separate pool; reporting a number would invite false comparisons.
        self.assertEqual(peak_memory_mib(torch, "mps"), 0.0)
        self.assertEqual(peak_memory_mib(torch, "cpu"), 0.0)

    def test_release_uses_the_api_of_each_backend(self) -> None:
        cuda_torch = FakeTorch(cuda=True)
        release_memory(cuda_torch, "cuda")
        self.assertTrue(cuda_torch.cuda.emptied)
        self.assertTrue(cuda_torch.cuda.reset)

        mps_torch = FakeTorch(mps=True)
        release_memory(mps_torch, "mps")
        self.assertTrue(mps_torch.mps.emptied)

    def test_release_on_cpu_does_nothing_and_does_not_fail(self) -> None:
        torch = FakeTorch()
        release_memory(torch, "cpu")


class OutOfMemoryError(RuntimeError):
    """
    Copia del fallo de VRAM de PyTorch.

    Se llama exactamente igual a proposito: la clasificacion lo reconoce por el nombre del tipo
    porque el texto del mensaje cambia entre versiones y el nombre no.
    """


class MemoryClassificationTests(unittest.TestCase):
    """
    Distinguir VRAM de RAM del equipo (P1-02).

    No es una sutileza: quedarse sin memoria del acelerador se mitiga reduciendo el fragmento de
    voz, y quedarse sin RAM del equipo no. Confundirlos produce reintentos que no pueden funcionar
    y ademas esconden la causa real. Hay evidencia de una ejecucion que murio por memoria del
    sistema con la VRAM a un cuarto de uso.
    """

    def test_the_torch_type_name_is_enough_for_the_gpu(self) -> None:
        # El texto del mensaje cambia entre versiones de PyTorch; el nombre del tipo no.
        self.assertEqual(classify_memory_error(OutOfMemoryError("lo que sea")), GPU_MEMORY)

    def test_recognises_the_usual_cuda_wording(self) -> None:
        error = RuntimeError(
            "CUDA out of memory. Tried to allocate 2.00 GiB (GPU 0; 8.00 GiB total capacity;"
            " 6.10 GiB already allocated)"
        )
        self.assertEqual(classify_memory_error(error), GPU_MEMORY)

    def test_recognises_the_windows_paging_file_failure_as_host_memory(self) -> None:
        error = RuntimeError("[WinError 1455] The paging file is too small for this operation to complete.")
        self.assertEqual(classify_memory_error(error), HOST_MEMORY)

    def test_recognises_the_cpu_allocator_and_plain_memory_errors_as_host(self) -> None:
        allocator = RuntimeError(
            "[enforce fail at alloc_cpu.cpp:117] . DefaultCPUAllocator: can't allocate memory:"
            " you tried to allocate 8589934592 bytes."
        )
        self.assertEqual(classify_memory_error(allocator), HOST_MEMORY)
        self.assertEqual(classify_memory_error(MemoryError()), HOST_MEMORY)

    def test_looks_through_the_exception_chain(self) -> None:
        # El fallo real casi siempre llega envuelto por la libreria de turno.
        try:
            try:
                raise OutOfMemoryError("CUDA out of memory")
            except OutOfMemoryError as inner:
                raise RuntimeError("fallo al generar el fragmento 12") from inner
        except RuntimeError as outer:
            self.assertEqual(classify_memory_error(outer), GPU_MEMORY)

    def test_an_unrelated_failure_is_not_a_memory_problem(self) -> None:
        # Devolver "gpu" aqui haria que el worker reintentara reduciendo el fragmento para nada.
        self.assertIsNone(classify_memory_error(ValueError("Perfil VAD desconocido: raro")))
        self.assertIsNone(classify_memory_error(FileNotFoundError("no existe el modelo")))

    def test_an_allocation_that_is_not_about_memory_is_not_classified_as_host(self) -> None:
        # Clasificar de mas hacia el host es lo mas danino que puede hacer esta funcion: el host es
        # terminal, asi que un falso positivo aborta un trabajo que podia continuar y entierra la
        # causa real bajo un consejo sobre el archivo de paginacion de Windows.
        self.assertIsNone(classify_memory_error(ValueError("Unable to allocate mask for gpu tensor")))
        self.assertIsNone(classify_memory_error(RuntimeError("Failed to allocate slot for the decoder")))

    def test_the_numpy_allocation_failure_is_still_host_memory(self) -> None:
        # La forma real de NumPy si dice de cuanta memoria habla, y por eso si se reconoce.
        error = MemoryError("Unable to allocate 1.50 GiB for an array with shape (201326592,)")
        self.assertEqual(classify_memory_error(error), HOST_MEMORY)
        self.assertEqual(
            classify_memory_error(RuntimeError("Unable to allocate 8589934592 bytes of memory")),
            HOST_MEMORY,
        )

    def test_a_cycle_in_the_chain_does_not_hang(self) -> None:
        primero = RuntimeError("uno")
        segundo = RuntimeError("dos")
        primero.__cause__ = segundo
        segundo.__cause__ = primero
        self.assertIsNone(classify_memory_error(primero))


if __name__ == "__main__":
    unittest.main()
