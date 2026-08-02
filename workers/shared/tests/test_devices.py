import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from shared.devices import (  # noqa: E402
    available_backends,
    backend_notice,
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


if __name__ == "__main__":
    unittest.main()
