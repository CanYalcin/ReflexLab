"""Session statistics, computed at read time and never stored (architecture §7).

M4 needs the per-session summary for the `SessionDetail` response; M5's statistics reuse the same
rounding so the API and the frontend always agree.
"""

import uuid
from collections.abc import Iterable
from dataclasses import dataclass
from datetime import datetime
from decimal import ROUND_HALF_UP, Decimal

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.models import ReactionAttempt, TestSession

RECENT_SESSIONS = 20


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


# ---- Statistics over all of a user's sessions (M5) -------------------------------------------
#
# reaction_ms is set exactly when the outcome is valid (database constraint), and SQL aggregates
# ignore NULL, so min/avg/percentile over reaction_ms cover valid attempts only. SQL returns
# exact values (avg of integers is numeric -> Decimal); round_half_up does all the rounding.


@dataclass(frozen=True)
class RecentSessionAverage:
    id: uuid.UUID
    created_at: datetime
    average_ms: float | None


@dataclass(frozen=True)
class UserStats:
    session_count: int
    attempt_count: int
    valid_count: int
    false_start_count: int
    timeout_count: int
    best_ms: int | None
    average_ms: float | None
    median_ms: float | None
    recent_sessions: list[RecentSessionAverage]


def _rounded(value: Decimal | float | None) -> float | None:
    if value is None:
        return None
    # percentile_cont returns a float; a median of whole numbers ends in .0 or .5, so the string
    # form is exact.
    return round_half_up(value if isinstance(value, Decimal) else Decimal(str(value)))


def user_stats(db: Session, user_id: uuid.UUID) -> UserStats:
    """Aggregates over one user's sessions only. The average is the mean of all valid attempts
    (weighted by attempt), never an average of session averages."""
    totals = db.execute(
        select(
            func.count(TestSession.id.distinct()),
            func.count(ReactionAttempt.id),
            func.count().filter(ReactionAttempt.outcome == "valid"),
            func.count().filter(ReactionAttempt.outcome == "false_start"),
            func.count().filter(ReactionAttempt.outcome == "timeout"),
            func.min(ReactionAttempt.reaction_ms),
            func.avg(ReactionAttempt.reaction_ms),
            func.percentile_cont(0.5).within_group(ReactionAttempt.reaction_ms),
        )
        .select_from(TestSession)
        .outerjoin(ReactionAttempt, ReactionAttempt.session_id == TestSession.id)
        .where(TestSession.user_id == user_id)
    ).one()
    sessions, attempts, valid, false_starts, timeouts, best, average, median = totals

    recent = db.execute(
        select(TestSession.id, TestSession.created_at, func.avg(ReactionAttempt.reaction_ms))
        .outerjoin(ReactionAttempt, ReactionAttempt.session_id == TestSession.id)
        .where(TestSession.user_id == user_id)
        .group_by(TestSession.id)
        .order_by(TestSession.created_at.desc(), TestSession.id.desc())
        .limit(RECENT_SESSIONS)
    ).all()

    return UserStats(
        session_count=sessions,
        attempt_count=attempts,
        valid_count=valid,
        false_start_count=false_starts,
        timeout_count=timeouts,
        best_ms=best,
        average_ms=_rounded(average),
        median_ms=_rounded(median),
        recent_sessions=[  # oldest -> newest, so a chart can plot it directly
            RecentSessionAverage(id=row[0], created_at=row[1], average_ms=_rounded(row[2]))
            for row in reversed(recent)
        ],
    )
