from decimal import Decimal

import pytest

from app.stats import average_ms, round_half_up, summarize


@pytest.mark.parametrize(
    ("value", "expected"),
    [
        (Decimal("244.25"), 244.3),  # Python's round() would give 244.2 (half to even)
        (Decimal("244.75"), 244.8),
        (Decimal("244.35"), 244.4),
        (Decimal("244.24"), 244.2),
        (244, 244.0),
    ],
)
def test_round_half_up(value, expected: float) -> None:
    assert round_half_up(value) == expected


def test_average_matches_the_frontend_rounding() -> None:
    assert average_ms([100, 100, 100, 101]) == 100.3  # 100.25
    assert average_ms([100, 101, 101, 101]) == 100.8  # 100.75
    assert average_ms([241, 263, 228]) == 244.0
    assert average_ms([200, 201, 201]) == 200.7  # 200.666…
    assert average_ms([]) is None


def test_summarize_counts_outcomes_and_uses_valid_attempts_only() -> None:
    summary = summarize(
        [("valid", 241), ("false_start", None), ("valid", 263), ("timeout", None), ("valid", 228)]
    )

    assert summary.valid_count == 3
    assert summary.false_start_count == 1
    assert summary.timeout_count == 1
    assert summary.best_ms == 228
    assert summary.average_ms == 244.0
