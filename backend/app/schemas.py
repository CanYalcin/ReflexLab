import uuid
from datetime import datetime
from typing import Literal, Self

from pydantic import (
    BaseModel,
    ConfigDict,
    EmailStr,
    Field,
    StrictInt,
    field_validator,
    model_validator,
)
from pydantic.alias_generators import to_camel


class ApiModel(BaseModel):
    """Base for API schemas: camelCase on the wire, snake_case in Python (D10)."""

    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)


class StrictRequestModel(ApiModel):
    """Request bodies that must match the contract exactly: camelCase keys only, no unknown
    fields (a client cannot smuggle in a `userId`), and numbers as JSON integers (`StrictInt`
    rejects `"241"`, `241.0` and `true`)."""

    model_config = ConfigDict(populate_by_name=False, extra="forbid")


Outcome = Literal["valid", "false_start", "timeout"]

# Schema version 1 rules (contract §4). The ranges live here, not in the database (D9).
SCHEMA_VERSION = 1
ATTEMPTS_PER_SESSION = 5
REACTION_MS_MIN, REACTION_MS_MAX = 100, 1999
DELAY_MS_MIN, DELAY_MS_MAX = 1000, 3500


def normalize_email(value: str) -> str:
    """Trim and lowercase. Applied before format validation and before every lookup."""
    return value.strip().lower()


class Credentials(ApiModel):
    """Request body for register and login."""

    email: EmailStr
    password: str = Field(min_length=8, max_length=128)

    @field_validator("email", mode="before")
    @classmethod
    def _normalize(cls, value: object) -> object:
        return normalize_email(value) if isinstance(value, str) else value


class UserOut(ApiModel):
    """Public user representation. Never includes the password hash."""

    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    email: str
    created_at: datetime


# ---- Sessions (M4) ----------------------------------------------------------------------------


class AttemptIn(StrictRequestModel):
    index: StrictInt = Field(ge=1, le=ATTEMPTS_PER_SESSION)
    outcome: Outcome
    reaction_ms: StrictInt | None
    delay_ms: StrictInt = Field(ge=DELAY_MS_MIN, le=DELAY_MS_MAX)

    @model_validator(mode="after")
    def _reaction_matches_outcome(self) -> Self:
        if self.outcome == "valid":
            if self.reaction_ms is None:
                raise ValueError("reactionMs is required for a valid attempt")
            if not REACTION_MS_MIN <= self.reaction_ms <= REACTION_MS_MAX:
                raise ValueError(
                    f"reactionMs must be between {REACTION_MS_MIN} and {REACTION_MS_MAX}"
                )
        elif self.reaction_ms is not None:
            raise ValueError("reactionMs must be null unless the outcome is valid")
        return self


class SessionCreate(StrictRequestModel):
    """Body of `POST /api/sessions`. The owner is never part of it: it comes from the cookie."""

    id: uuid.UUID
    schema_version: StrictInt
    attempts: list[AttemptIn] = Field(
        min_length=ATTEMPTS_PER_SESSION, max_length=ATTEMPTS_PER_SESSION
    )

    @field_validator("schema_version")
    @classmethod
    def _known_version(cls, value: int) -> int:
        if value != SCHEMA_VERSION:
            raise ValueError(f"schemaVersion must be {SCHEMA_VERSION}")
        return value

    @model_validator(mode="after")
    def _indexes_are_one_to_five(self) -> Self:
        if {a.index for a in self.attempts} != set(range(1, ATTEMPTS_PER_SESSION + 1)):
            raise ValueError("attempt indexes must be exactly 1 to 5")
        return self


class AttemptOut(ApiModel):
    index: int
    outcome: Outcome
    reaction_ms: int | None
    delay_ms: int


class SessionSummary(ApiModel):
    """`SessionSummary` from the contract. Computed from the stored attempts at read time."""

    id: uuid.UUID
    created_at: datetime
    valid_count: int
    false_start_count: int
    timeout_count: int
    best_ms: int | None
    average_ms: float | None


class SessionDetail(SessionSummary):
    """`SessionSummary & { schemaVersion, attempts }` from the contract."""

    schema_version: int
    attempts: list[AttemptOut]


class SessionPage(ApiModel):
    """One page of the caller's history, newest first (`GET /api/sessions`)."""

    items: list[SessionSummary]
    total: int
    limit: int
    offset: int


# ---- Statistics (M5) --------------------------------------------------------------------------


class RecentSession(ApiModel):
    id: uuid.UUID
    created_at: datetime
    average_ms: float | None


class Stats(ApiModel):
    """`GET /api/stats/me`: aggregates over the caller's sessions only (contract §4)."""

    session_count: int
    attempt_count: int
    valid_count: int
    false_start_count: int
    timeout_count: int
    best_ms: int | None
    average_ms: float | None
    median_ms: float | None
    recent_sessions: list[RecentSession]
