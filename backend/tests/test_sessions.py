import copy
import uuid

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.models import ReactionAttempt, TestSession, User
from tests.conftest import post

PASSWORD = "correct horse battery"

# The contract example (api-contract.md §4).
ATTEMPTS = [
    {"index": 1, "outcome": "valid", "reactionMs": 241, "delayMs": 2310},
    {"index": 2, "outcome": "false_start", "reactionMs": None, "delayMs": 1875},
    {"index": 3, "outcome": "valid", "reactionMs": 263, "delayMs": 3120},
    {"index": 4, "outcome": "timeout", "reactionMs": None, "delayMs": 1450},
    {"index": 5, "outcome": "valid", "reactionMs": 228, "delayMs": 2790},
]


def payload(session_id: uuid.UUID | None = None, **changes) -> dict:
    body = {"id": str(session_id or uuid.uuid4()), "schemaVersion": 1, "attempts": ATTEMPTS}
    body = copy.deepcopy(body)
    body.update(changes)
    return body


def with_attempt(position: int, **changes) -> dict:
    body = payload()
    body["attempts"][position].update(changes)
    return body


def register(client: TestClient, email: str = "ada@example.com") -> None:
    response = post(client, "/api/auth/register", {"email": email, "password": PASSWORD})
    assert response.status_code == 201


def save(client: TestClient, body: dict):
    return post(client, "/api/sessions", body)


def session_count(db_session: Session) -> int:
    return db_session.scalar(select(func.count()).select_from(TestSession))


# ---- Create -----------------------------------------------------------------------------------


def test_create_saves_the_session_for_the_cookie_user(
    client: TestClient, db_session: Session
) -> None:
    register(client)
    body = payload()

    response = save(client, body)

    assert response.status_code == 201
    data = response.json()
    assert set(data) == {
        "id",
        "createdAt",
        "validCount",
        "falseStartCount",
        "timeoutCount",
        "bestMs",
        "averageMs",
        "schemaVersion",
        "attempts",
    }
    assert data["id"] == body["id"]
    assert data["schemaVersion"] == 1
    assert data["attempts"] == ATTEMPTS
    assert (data["validCount"], data["falseStartCount"], data["timeoutCount"]) == (3, 1, 1)
    assert data["bestMs"] == 228
    assert data["averageMs"] == 244.0

    stored = db_session.get(TestSession, uuid.UUID(body["id"]))
    owner = db_session.scalars(select(User).where(User.email == "ada@example.com")).one()
    assert stored is not None and stored.user_id == owner.id
    assert [(a.attempt_index, a.outcome, a.reaction_ms, a.delay_ms) for a in stored.attempts] == [
        (a["index"], a["outcome"], a["reactionMs"], a["delayMs"]) for a in ATTEMPTS
    ]


def test_attempts_in_any_order_are_stored_and_returned_by_index(client: TestClient) -> None:
    register(client)

    response = save(client, payload(attempts=list(reversed(ATTEMPTS))))

    assert response.status_code == 201
    assert [a["index"] for a in response.json()["attempts"]] == [1, 2, 3, 4, 5]


def test_session_without_valid_attempts_has_null_reaction_stats(client: TestClient) -> None:
    register(client)
    attempts = [
        {"index": i, "outcome": "timeout", "reactionMs": None, "delayMs": 1000} for i in range(1, 6)
    ]

    data = save(client, payload(attempts=attempts)).json()

    assert (data["validCount"], data["timeoutCount"]) == (0, 5)
    assert data["bestMs"] is None
    assert data["averageMs"] is None


@pytest.mark.parametrize(
    ("valid_ms", "expected"),
    [([100, 100, 100, 101], 100.3), ([100, 101, 101, 101], 100.8), ([241, 263, 228], 244.0)],
)
def test_average_is_rounded_half_up(client: TestClient, valid_ms: list[int], expected) -> None:
    register(client)
    attempts = [
        {"index": i, "outcome": "valid", "reactionMs": ms, "delayMs": 2000}
        for i, ms in enumerate(valid_ms, start=1)
    ]
    attempts += [
        {"index": i, "outcome": "false_start", "reactionMs": None, "delayMs": 2000}
        for i in range(len(valid_ms) + 1, 6)
    ]

    assert save(client, payload(attempts=attempts)).json()["averageMs"] == expected


# ---- Idempotency and ownership ----------------------------------------------------------------


def test_replay_by_the_same_user_returns_the_stored_session_unchanged(
    client: TestClient, db_session: Session
) -> None:
    register(client)
    session_id = uuid.uuid4()
    first = save(client, payload(session_id))
    changed = payload(session_id)
    changed["attempts"][0]["reactionMs"] = 999

    replay = save(client, changed)

    assert replay.status_code == 200
    assert replay.json() == first.json()  # the request body is ignored
    assert session_count(db_session) == 1
    assert db_session.scalar(select(func.count()).select_from(ReactionAttempt)) == 5


def test_another_users_session_id_is_a_conflict(client: TestClient, db_session: Session) -> None:
    register(client, "ada@example.com")
    session_id = uuid.uuid4()
    original = save(client, payload(session_id)).json()
    client.cookies.clear()
    register(client, "grace@example.com")

    response = save(client, payload(session_id))

    assert response.status_code == 409
    assert response.json() == {"detail": "Session id conflict"}
    stored = db_session.get(TestSession, session_id)
    ada = db_session.scalars(select(User).where(User.email == "ada@example.com")).one()
    assert stored is not None and stored.user_id == ada.id
    assert original["id"] == str(session_id)


def test_logout_never_deletes_saved_sessions(client: TestClient, db_session: Session) -> None:
    register(client)
    session_id = uuid.uuid4()
    assert save(client, payload(session_id)).status_code == 201

    assert post(client, "/api/auth/logout").status_code == 204
    assert session_count(db_session) == 1
    assert save(client, payload(session_id)).status_code == 401

    login = post(client, "/api/auth/login", {"email": "ada@example.com", "password": PASSWORD})
    assert login.status_code == 200
    assert save(client, payload(session_id)).status_code == 200  # still this account's session
    assert session_count(db_session) == 1


def test_there_is_no_endpoint_that_deletes_sessions(client: TestClient) -> None:
    """POST (M4), list and detail (M5); nothing ever deletes or changes a saved session."""
    paths = client.get("/api/openapi.json").json()["paths"]
    session_routes = {(path, method) for path, operations in paths.items() for method in operations}
    session_routes = {(p, m) for p, m in session_routes if p.startswith("/api/sessions")}

    assert session_routes == {
        ("/api/sessions", "post"),
        ("/api/sessions", "get"),
        ("/api/sessions/{session_id}", "get"),
    }
    assert not any(m == "delete" for operations in paths.values() for m in operations)


# ---- Authentication and Origin ----------------------------------------------------------------


def test_requires_authentication(client: TestClient, db_session: Session) -> None:
    response = save(client, payload())

    assert response.status_code == 401
    assert session_count(db_session) == 0


def test_requires_the_allowed_origin(client: TestClient, db_session: Session) -> None:
    register(client)

    response = client.post("/api/sessions", json=payload())

    assert response.status_code == 403
    assert session_count(db_session) == 0


# ---- Validation (schema version 1, strict) ----------------------------------------------------


def _without_id() -> dict:
    body = payload()
    del body["id"]
    return body


def _with_extra_attempt_field() -> dict:
    return with_attempt(0, extra=True)


def _snake_case() -> dict:
    body = payload()
    body["schema_version"] = body.pop("schemaVersion")
    return body


@pytest.mark.parametrize(
    ("label", "body"),
    [
        ("schemaVersion 2", payload(schemaVersion=2)),
        ("schemaVersion true", payload(schemaVersion=True)),
        ("schemaVersion 1.0", payload(schemaVersion=1.0)),
        ("schemaVersion string", payload(schemaVersion="1")),
        ("four attempts", payload(attempts=ATTEMPTS[:4])),
        ("six attempts", payload(attempts=[*ATTEMPTS, ATTEMPTS[0]])),
        ("duplicate index", with_attempt(1, index=1)),
        ("index 0", with_attempt(0, index=0)),
        ("index 6", with_attempt(4, index=6)),
        ("unknown outcome", with_attempt(0, outcome="great")),
        ("valid without reactionMs", with_attempt(0, reactionMs=None)),
        ("valid below 100", with_attempt(0, reactionMs=99)),
        ("valid at 2000", with_attempt(0, reactionMs=2000)),
        ("reactionMs string", with_attempt(0, reactionMs="241")),
        ("reactionMs float", with_attempt(0, reactionMs=241.0)),
        ("reactionMs boolean", with_attempt(0, reactionMs=True)),
        ("false start with reactionMs", with_attempt(1, reactionMs=150)),
        ("timeout with reactionMs", with_attempt(3, reactionMs=2100)),
        ("delay below 1000", with_attempt(2, delayMs=999)),
        ("delay above 3500", with_attempt(2, delayMs=3501)),
        ("delay float", with_attempt(2, delayMs=2000.0)),
        ("index string", with_attempt(0, index="1")),
        ("user id in body", payload(userId=str(uuid.uuid4()))),
        ("unknown attempt field", _with_extra_attempt_field()),
        ("snake_case key", _snake_case()),
        ("id not a uuid", payload(id="not-a-uuid")),
        ("missing id", _without_id()),
    ],
)
def test_rejects_invalid_payloads(
    client: TestClient, db_session: Session, label: str, body: dict
) -> None:
    register(client)

    response = save(client, body)

    assert response.status_code == 422, label
    assert all(set(error) == {"loc", "msg", "type"} for error in response.json()["detail"])
    assert session_count(db_session) == 0


def test_accepts_the_rule_boundaries(client: TestClient) -> None:
    register(client)
    body = with_attempt(0, reactionMs=100, delayMs=1000)
    body["attempts"][2].update(reactionMs=1999, delayMs=3500)

    assert save(client, body).status_code == 201
