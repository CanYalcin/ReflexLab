"""GET /api/sessions and GET /api/sessions/{id} (M5): ownership, ordering, pagination."""

import uuid
from datetime import datetime, timedelta

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from tests.conftest import T0, add_session, post

# ---- List -------------------------------------------------------------------------------------


def test_list_requires_authentication(client: TestClient) -> None:
    assert client.get("/api/sessions").status_code == 401


def test_empty_history(client: TestClient, ada: uuid.UUID) -> None:
    response = client.get("/api/sessions")

    assert response.status_code == 200
    assert response.json() == {"items": [], "total": 0, "limit": 20, "offset": 0}


def test_items_are_session_summaries(client: TestClient, db_session: Session, ada) -> None:
    mixed = [
        ("valid", 241),
        ("false_start", None),
        ("valid", 263),
        ("timeout", None),
        ("valid", 228),
    ]
    session = add_session(db_session, ada, T0, mixed)

    (item,) = client.get("/api/sessions").json()["items"]

    assert item == {
        "id": str(session.id),
        "createdAt": item["createdAt"],
        "validCount": 3,
        "falseStartCount": 1,
        "timeoutCount": 1,
        "bestMs": 228,
        "averageMs": 244.0,
    }
    assert datetime.fromisoformat(item["createdAt"]) == T0


def test_newest_first_with_a_deterministic_tiebreak(
    client: TestClient, db_session: Session, ada
) -> None:
    oldest = add_session(db_session, ada, T0)
    low = uuid.UUID("00000000-0000-4000-8000-000000000001")
    high = uuid.UUID("00000000-0000-4000-8000-000000000002")
    add_session(db_session, ada, T0 + timedelta(hours=1), session_id=low)
    add_session(db_session, ada, T0 + timedelta(hours=1), session_id=high)  # same timestamp

    ids = [item["id"] for item in client.get("/api/sessions").json()["items"]]

    assert ids == [str(high), str(low), str(oldest.id)]  # created_at DESC, then id DESC


def test_pagination(client: TestClient, db_session: Session, ada) -> None:
    sessions = [add_session(db_session, ada, T0 + timedelta(minutes=i)) for i in range(5)]
    newest_first = [str(s.id) for s in reversed(sessions)]

    page = client.get("/api/sessions", params={"limit": 2, "offset": 2}).json()

    assert [item["id"] for item in page["items"]] == newest_first[2:4]
    assert (page["total"], page["limit"], page["offset"]) == (5, 2, 2)


def test_offset_past_the_end_returns_no_items_and_the_real_total(
    client: TestClient, db_session: Session, ada
) -> None:
    add_session(db_session, ada, T0)

    page = client.get("/api/sessions", params={"offset": 40}).json()

    assert page == {"items": [], "total": 1, "limit": 20, "offset": 40}


@pytest.mark.parametrize(
    "params",
    [{"limit": 0}, {"limit": 101}, {"offset": -1}, {"limit": "many"}, {"offset": 1.5}],
)
def test_rejects_out_of_range_paging(client: TestClient, ada, params: dict) -> None:
    assert client.get("/api/sessions", params=params).status_code == 422


def test_accepts_the_paging_boundaries(client: TestClient, ada) -> None:
    assert client.get("/api/sessions", params={"limit": 1}).status_code == 200
    assert client.get("/api/sessions", params={"limit": 100, "offset": 0}).status_code == 200


def test_another_users_sessions_never_appear(
    client: TestClient, db_session: Session, ada, grace
) -> None:
    mine = add_session(db_session, ada, T0)
    add_session(db_session, grace, T0 + timedelta(minutes=1))
    add_session(db_session, grace, T0 + timedelta(minutes=2))

    page = client.get("/api/sessions").json()

    assert [item["id"] for item in page["items"]] == [str(mine.id)]
    assert page["total"] == 1


# ---- Detail -----------------------------------------------------------------------------------


def test_detail_requires_authentication(client: TestClient) -> None:
    assert client.get(f"/api/sessions/{uuid.uuid4()}").status_code == 401


def test_detail_equals_the_saved_response(client: TestClient, ada) -> None:
    body = {
        "id": str(uuid.uuid4()),
        "schemaVersion": 1,
        "attempts": [
            {"index": 3, "outcome": "valid", "reactionMs": 263, "delayMs": 3120},
            {"index": 1, "outcome": "valid", "reactionMs": 241, "delayMs": 2310},
            {"index": 2, "outcome": "false_start", "reactionMs": None, "delayMs": 1875},
            {"index": 5, "outcome": "valid", "reactionMs": 228, "delayMs": 2790},
            {"index": 4, "outcome": "timeout", "reactionMs": None, "delayMs": 1450},
        ],
    }
    saved = post(client, "/api/sessions", body)
    assert saved.status_code == 201

    detail = client.get(f"/api/sessions/{body['id']}")

    assert detail.status_code == 200
    assert detail.json() == saved.json()
    assert [a["index"] for a in detail.json()["attempts"]] == [1, 2, 3, 4, 5]


def test_foreign_and_missing_sessions_are_indistinguishable(
    client: TestClient, db_session: Session, ada, grace
) -> None:
    foreign = add_session(db_session, grace, T0)

    foreign_response = client.get(f"/api/sessions/{foreign.id}")
    missing_response = client.get(f"/api/sessions/{uuid.uuid4()}")

    assert foreign_response.status_code == missing_response.status_code == 404
    assert foreign_response.json() == missing_response.json() == {"detail": "Session not found"}


def test_detail_rejects_an_id_that_is_not_a_uuid(client: TestClient, ada) -> None:
    assert client.get("/api/sessions/not-a-uuid").status_code == 422
