"""Session statistics, computed at read time and never stored (architecture §7).

M4 needs the per-session summary for the `SessionDetail` response; M5's statistics reuse the same
rounding so the API and the frontend always agree.
"""

from collections.abc import Iterable
from dataclasses import dataclass
from decimal import ROUND_HALF_UP, Decimal


def round_half_up(value: Decimal | int, places: int = 1) -> float:
    """Round half up, like the frontend's `Math.round(x * 10) / 10` for these positive values.

    Python's `round()` rounds half to even (`round(244.25, 1) == 244.2`), which would disagree
    with the frontend (`244.3`). Pass an exact `Decimal`, not a float, so `x.x5` stays exact.
    """
    quantum = Decimal(1).scaleb(-places)
    return float(Decimal(value).quantize(quantum, rounding=ROUND_HALF_UP))


def average_ms(reaction_ms: Iterable[int]) -> float | None:
    """Mean of integer milliseconds, rounded half up to 1 decimal; None when empty."""
    values = list(reaction_ms)
    if not values:
        return None
    return round_half_up(Decimal(sum(values)) / Decimal(len(values)))


@dataclass(frozen=True)
class SessionSummary:
    valid_count: int
    false_start_count: int
    timeout_count: int
    best_ms: int | None
    average_ms: float | None


def summarize(attempts: Iterable[tuple[str, int | None]]) -> SessionSummary:
    """Summary of one session from `(outcome, reaction_ms)` pairs. Reaction statistics use
    valid attempts only."""
    outcomes: list[str] = []
    valid_ms: list[int] = []
    for outcome, reaction_ms in attempts:
        outcomes.append(outcome)
        if outcome == "valid" and reaction_ms is not None:
            valid_ms.append(reaction_ms)
    return SessionSummary(
        valid_count=len(valid_ms),
        false_start_count=outcomes.count("false_start"),
        timeout_count=outcomes.count("timeout"),
        best_ms=min(valid_ms) if valid_ms else None,
        average_ms=average_ms(valid_ms),
    )
