import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from chunking import Interval, VAD_PROFILES, group_speech_intervals  # noqa: E402


class ChunkingTests(unittest.TestCase):
    def test_profiles_have_conservative_padding(self) -> None:
        self.assertGreater(VAD_PROFILES["conservative"]["speech_pad_ms"], VAD_PROFILES["strict"]["speech_pad_ms"])
        self.assertLess(VAD_PROFILES["conservative"]["threshold"], VAD_PROFILES["strict"]["threshold"])

    def test_groups_to_target_without_exceeding_maximum(self) -> None:
        intervals = [Interval(index * 20_000, index * 20_000 + 12_000) for index in range(12)]
        groups = group_speech_intervals(intervals, target_ms=90_000, maximum_ms=120_000)
        self.assertGreater(len(groups), 1)
        self.assertTrue(all(group.end_ms - group.start_ms <= 120_000 for group in groups))

    def test_splits_continuous_speech_at_hard_limit(self) -> None:
        groups = group_speech_intervals([Interval(0, 260_000)], target_ms=90_000, maximum_ms=120_000)
        self.assertEqual([(item.start_ms, item.end_ms) for item in groups], [(0, 120_000), (120_000, 240_000), (240_000, 260_000)])

    def test_rejects_more_than_five_minutes(self) -> None:
        with self.assertRaises(ValueError):
            group_speech_intervals([Interval(0, 1_000)], maximum_ms=300_001)


if __name__ == "__main__":
    unittest.main()

