"""Pure VAD interval grouping kept dependency-free for fast tests."""

from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True)
class Interval:
    start_ms: int
    end_ms: int

    def __post_init__(self) -> None:
        if self.start_ms < 0 or self.end_ms <= self.start_ms:
            raise ValueError("Invalid interval")


VAD_PROFILES: dict[str, dict[str, int | float]] = {
    "conservative": {
        "threshold": 0.42,
        "min_speech_duration_ms": 220,
        "min_silence_duration_ms": 450,
        "speech_pad_ms": 300,
    },
    "balanced": {
        "threshold": 0.50,
        "min_speech_duration_ms": 250,
        "min_silence_duration_ms": 500,
        "speech_pad_ms": 220,
    },
    "strict": {
        "threshold": 0.62,
        "min_speech_duration_ms": 300,
        "min_silence_duration_ms": 650,
        "speech_pad_ms": 160,
    },
}


def split_long_interval(interval: Interval, maximum_ms: int) -> list[Interval]:
    pieces: list[Interval] = []
    start = interval.start_ms
    while interval.end_ms - start > maximum_ms:
        pieces.append(Interval(start, start + maximum_ms))
        start += maximum_ms
    if interval.end_ms > start:
        pieces.append(Interval(start, interval.end_ms))
    return pieces


def group_speech_intervals(
    intervals: list[Interval],
    target_ms: int = 90_000,
    maximum_ms: int = 120_000,
    minimum_preferred_ms: int = 60_000,
) -> list[Interval]:
    """Group chronological speech while respecting a hard wall-clock maximum."""
    if not (0 < minimum_preferred_ms <= target_ms <= maximum_ms <= 300_000):
        raise ValueError("Chunk limits must satisfy 0 < minimum <= target <= maximum <= 5 minutes")
    ordered: list[Interval] = []
    for interval in sorted(intervals, key=lambda item: (item.start_ms, item.end_ms)):
        ordered.extend(split_long_interval(interval, maximum_ms))
    if not ordered:
        return []

    groups: list[Interval] = []
    current_start = ordered[0].start_ms
    current_end = ordered[0].end_ms
    for interval in ordered[1:]:
        candidate_end = max(current_end, interval.end_ms)
        candidate_duration = candidate_end - current_start
        current_duration = current_end - current_start
        should_extend = candidate_duration <= target_ms or (
            current_duration < minimum_preferred_ms and candidate_duration <= maximum_ms
        )
        if should_extend:
            current_end = candidate_end
        else:
            groups.append(Interval(current_start, current_end))
            current_start, current_end = interval.start_ms, interval.end_ms
    groups.append(Interval(current_start, current_end))
    return groups

