"""GET /api/stats/me (M5): definitions, rounding, recent sessions and isolation between users."""

import uuid
from datetime import timedelta

from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from tests.conftest import T0, add_session

V = "valid"
F = "false_start"
T = "timeout"


def stats(client: TestClient) -> dict:
    response = client.get("/api/stats/me")
    assert response.status_code == 200
    return response.json()


def test_requires_authentication(client: TestClient) -> None:
    assert client.get("/api/stats/me").status_code == 401


def test_a_user_without_sessions(client: TestClient, ada) -> None:
    assert stats(client) == {
        "sessionCount": 0,
        "attemptCount": 0,
        "validCount": 0,
        "falseStartCount": 0,
        "timeoutCount": 0,
        "bestMs": None,
        "averageMs": None,
        "medianMs": None,
        "recentSessions": [],
    }


def test_known_fixture(client: TestClient, db_session: Session, ada) -> None:
    # Session 1: valid 241, 263, 228 (+ one false start, one timeout).
    add_session(db_session, ada, T0, [(V, 241), (F, None), (V, 263), (T, None), (V, 228)])
    # Session 2: valid 300 only.
    add_session(
        db_session,
        ada,
        T0 + timedelta(minutes=5),
        [(V, 300), (F, None), (F, None), (T, None), (T, None)],
    )

    data = stats(client)

    assert (data["sessionCount"], data["attemptCount"]) == (2, 10)
    assert (data["validCount"], data["falseStartCount"], data["timeoutCount"]) == (4, 3, 3)
    assert data["bestMs"] == 228
    # Weighted by attempt: (241 + 263 + 228 + 300) / 4 = 258.0, not the mean of the session
    # averages ((244 + 300) / 2 = 272.0).
    assert data["averageMs"] == 258.0
    assert data["medianMs"] == 252.0  # even count: (241 + 263) / 2


def test_median_with_an_odd_count(client: TestClient, db_session: Session, ada) -> None:
    add_session(db_session, ada, T0, [(V, 300), (V, 200), (V, 250), (F, None), (T, None)])

    assert stats(client)["medianMs"] == 250.0


def test_half_up_rounding(client: TestClient, db_session: Session, ada) -> None:
    # Average 100.25 rounds to 100.3 (Python's round() would give 100.2); median 100.0.
    add_session(db_session, ada, T0, [(V, 100), (V, 100), (V, 100), (V, 101), (F, None)])

    data = stats(client)

    assert data["averageMs"] == 100.3
    assert data["medianMs"] == 100.0


def test_half_up_rounding_at_75(client: TestClient, db_session: Session, ada) -> None:
    add_session(db_session, ada, T0, [(V, 100), (V, 101), (V, 101), (V, 101), (T, None)])

    assert stats(client)["averageMs"] == 100.8  # 100.75


def test_a_median_ending_in_half(client: TestClient, db_session: Session, ada) -> None:
    add_session(db_session, ada, T0, [(V, 200), (V, 201), (F, None), (F, None), (F, None)])

    assert stats(client)["medianMs"] == 200.5


def test_recent_sessions_are_the_last_20_oldest_first(
    client: TestClient,
    db_session: Session,
    ada,
) -> None:
    sessions = [
        add_session(db_session, ada, T0 + timedelta(minutes=i), [(V, 200 + i)] * 5)
        for i in range(23)
    ]

    recent = stats(client)["recentSessions"]

    assert [r["id"] for r in recent] == [str(s.id) for s in sessions[3:]]  # oldest -> newest
    assert recent[0]["averageMs"] == 203.0
    assert recent[-1]["averageMs"] == 222.0
    assert set(recent[0]) == {"id", "createdAt", "averageMs"}


def test_a_session_without_valid_attempts_has_a_null_average(
    client: TestClient,
    db_session: Session,
    ada,
) -> None:
    add_session(db_session, ada, T0, [(F, None), (T, None), (F, None), (T, None), (F, None)])

    data = stats(client)

    assert data["recentSessions"][0]["averageMs"] is None
    assert (data["bestMs"], data["averageMs"], data["medianMs"]) == (None, None, None)
    assert (data["sessionCount"], data["attemptCount"], data["validCount"]) == (1, 5, 0)


def test_only_the_callers_data_is_counted(
    client: TestClient,
    db_session: Session,
    ada,
    grace,
) -> None:
    add_session(db_session, ada, T0, [(V, 400)] * 5)
    add_session(db_session, grace, T0, [(V, 100)] * 5)
    add_session(db_session, grace, T0 + timedelta(minutes=1), [(V, 150)] * 5)

    data = stats(client)

    assert (data["sessionCount"], data["attemptCount"]) == (1, 5)
    assert (data["bestMs"], data["averageMs"], data["medianMs"]) == (400, 400.0, 400.0)
    assert len(data["recentSessions"]) == 1


def test_a_sessions_average_is_identical_in_list_detail_and_stats(
    client: TestClient,
    db_session: Session,
    ada,
) -> None:
    # 602 / 3 = 200.666… -> 200.7; and a .25 case -> half up.
    one = add_session(db_session, ada, T0, [(V, 200), (V, 201), (V, 201), (F, None), (T, None)])
    two = add_session(
        db_session,
        ada,
        T0 + timedelta(minutes=1),
        [(V, 100), (V, 100), (V, 100), (V, 101), (F, None)],
    )

    listed = {item["id"]: item["averageMs"] for item in client.get("/api/sessions").json()["items"]}
    recent = {r["id"]: r["averageMs"] for r in stats(client)["recentSessions"]}
    for session, expected in ((one, 200.7), (two, 100.3)):
        detail = client.get(f"/api/sessions/{session.id}").json()["averageMs"]
        assert listed[str(session.id)] == recent[str(session.id)] == detail == expected


def test_stats_are_read_only(client: TestClient, db_session: Session, ada) -> None:
    session_id = uuid.uuid4()
    add_session(db_session, ada, T0, session_id=session_id)

    first = stats(client)
    second = stats(client)

    assert first == second
