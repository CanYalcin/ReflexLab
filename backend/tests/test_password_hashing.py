"""Argon2 with bounded concurrency (M7, D26): parameters unchanged, at most N operations at once."""

import threading
import time
from collections.abc import Callable

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import event
from sqlalchemy.orm import Session

import app.security
from app.config import Settings
from app.db import get_db
from app.limits import ConcurrencyLimiter, SlotUnavailable
from app.main import create_app
from app.security import (
    SERVICE_BUSY,
    PasswordHashing,
    hash_password,
    verify_password,
)
from tests.conftest import post

PASSWORD = "correct horse battery"
EMAIL = "ada@example.com"


def test_argon2_parameters_are_unchanged() -> None:
    assert hash_password(PASSWORD).startswith("$argon2id$v=19$m=65536,t=3,p=4$")


def test_guarded_hash_and_verify_still_work() -> None:
    passwords = PasswordHashing(ConcurrencyLimiter(2, 5))
    stored = passwords.hash(PASSWORD)

    assert passwords.verify(PASSWORD, stored) is True
    assert passwords.verify("wrong password", stored) is False
    assert verify_password(PASSWORD, stored) is True  # the same format as before
    passwords.verify_against_dummy(PASSWORD)  # no exception


def test_concurrency_never_exceeds_the_limit(monkeypatch: pytest.MonkeyPatch) -> None:
    active = peak = 0
    lock = threading.Lock()

    def slow_hash(password: str) -> str:
        nonlocal active, peak
        with lock:
            active += 1
            peak = max(peak, active)
        time.sleep(0.05)
        with lock:
            active -= 1
        return "hash"

    monkeypatch.setattr(app.security, "hash_password", slow_hash)
    passwords = PasswordHashing(ConcurrencyLimiter(2, 5))
    threads = [threading.Thread(target=passwords.hash, args=(PASSWORD,)) for _ in range(8)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()

    assert peak == 2


def test_limiter_gives_up_after_the_wait_limit() -> None:
    limiter = ConcurrencyLimiter(1, 0.05)
    with limiter.slot():
        started = time.monotonic()
        with pytest.raises(SlotUnavailable), limiter.slot():
            pass  # pragma: no cover
        assert time.monotonic() - started < 1
    with limiter.slot():  # the slot was released
        pass


def test_limiter_releases_the_slot_after_an_error() -> None:
    limiter = ConcurrencyLimiter(1, 0.05)
    with pytest.raises(RuntimeError), limiter.slot():
        raise RuntimeError("boom")
    with limiter.slot():
        pass


@pytest.mark.parametrize(
    ("path", "body"),
    [
        ("/api/auth/login", {"email": "ada@example.com", "password": PASSWORD}),
        ("/api/auth/register", {"email": "new@example.com", "password": PASSWORD}),
    ],
)
def test_a_request_without_a_free_slot_gets_503_with_retry_after(
    settings: Settings, db_session: Session, path: str, body: dict
) -> None:
    app = create_app(
        settings.model_copy(
            update={"password_hash_concurrency": 1, "password_hash_wait_seconds": 0.05}
        )
    )
    app.dependency_overrides[get_db] = lambda: db_session
    with TestClient(app) as client, app.state.password_hashing.limiter.slot():  # all slots busy
        response = post(client, path, body)

    assert response.status_code == 503
    assert response.headers["Retry-After"] == "5"
    assert response.json() == {"detail": SERVICE_BUSY}  # nothing about the account or password
    assert PASSWORD not in response.text


# ---- Login releases its database connection before Argon2 (M7.2 review, D2) ------------------


def _spy(
    monkeypatch: pytest.MonkeyPatch,
    passwords: PasswordHashing,
    name: str,
    probe: Callable[[], object],
) -> list[object]:
    """Wrap passwords.<name>: record probe() at the moment Argon2 is entered, then delegate."""
    observed: list[object] = []
    original = getattr(passwords, name)

    def wrapper(*args: str) -> object:
        observed.append(probe())
        return original(*args)

    monkeypatch.setattr(passwords, name, wrapper)
    return observed


@pytest.mark.usefixtures("engine")  # the test database is migrated
def test_login_returns_its_pooled_connection_before_argon2(
    settings: Settings, monkeypatch: pytest.MonkeyPatch
) -> None:
    # No session override: the app's own engine and pool, exactly as in production. The account
    # does not exist, so the request only reads (one SELECT) and writes nothing.
    app = create_app(settings)
    engine = app.state.engine
    checkouts: list[int] = []
    event.listen(engine, "checkout", lambda *_: checkouts.append(1))
    passwords = app.state.password_hashing
    held_during_dummy = _spy(monkeypatch, passwords, "verify_against_dummy", engine.pool.checkedout)
    held_during_verify = _spy(monkeypatch, passwords, "verify", engine.pool.checkedout)

    with TestClient(app) as client:
        response = post(client, "/api/auth/login", {"email": EMAIL, "password": PASSWORD})

    assert response.status_code == 401
    assert checkouts  # the lookup did use a pooled connection...
    assert held_during_dummy == [0]  # ...and it was back in the pool before Argon2 started
    assert held_during_verify == []


@pytest.mark.parametrize(("password", "status_code"), [(PASSWORD, 200), ("wrong password!", 401)])
def test_login_ends_its_transaction_before_verifying_a_password(
    client: TestClient,
    db_session: Session,
    monkeypatch: pytest.MonkeyPatch,
    password: str,
    status_code: int,
) -> None:
    # An existing account. A request's session holds a connection only while a transaction is
    # open, so no open transaction during verify means no connection held.
    assert (
        post(client, "/api/auth/register", {"email": EMAIL, "password": PASSWORD}).status_code
        == 201
    )
    client.cookies.clear()
    in_transaction = _spy(
        monkeypatch, client.app.state.password_hashing, "verify", db_session.in_transaction
    )

    response = post(client, "/api/auth/login", {"email": EMAIL, "password": password})

    assert response.status_code == status_code
    assert in_transaction == [False]


def test_login_never_commits(
    client: TestClient, db_session: Session, monkeypatch: pytest.MonkeyPatch
) -> None:
    # Login is read-only: no outcome may commit the request's session (and so persist anything
    # staged on it). The account is registered first, which does commit.
    assert (
        post(client, "/api/auth/register", {"email": EMAIL, "password": PASSWORD}).status_code
        == 201
    )
    client.cookies.clear()

    def _no_commit() -> None:
        raise AssertionError("login must not commit the session")

    monkeypatch.setattr(db_session, "commit", _no_commit)

    unknown = post(client, "/api/auth/login", {"email": "nobody@example.com", "password": PASSWORD})
    wrong = post(client, "/api/auth/login", {"email": EMAIL, "password": "wrong password!"})
    right = post(client, "/api/auth/login", {"email": EMAIL, "password": PASSWORD})

    assert unknown.status_code == wrong.status_code == 401
    assert right.status_code == 200
    assert right.json()["email"] == EMAIL
    assert client.get("/api/auth/me").json() == right.json()  # the cookie works


def test_login_still_runs_exactly_one_argon2_check_per_attempt(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    assert (
        post(client, "/api/auth/register", {"email": EMAIL, "password": PASSWORD}).status_code
        == 201
    )
    client.cookies.clear()
    passwords = client.app.state.password_hashing
    dummy = _spy(monkeypatch, passwords, "verify_against_dummy", lambda: "dummy")
    real = _spy(monkeypatch, passwords, "verify", lambda: "real")

    unknown = post(client, "/api/auth/login", {"email": "nobody@example.com", "password": PASSWORD})
    assert dummy == ["dummy"] and real == []  # unknown account: the dummy hash, as before
    wrong = post(client, "/api/auth/login", {"email": EMAIL, "password": "wrong password!"})
    assert dummy == ["dummy"] and real == ["real"]
    right = post(client, "/api/auth/login", {"email": EMAIL, "password": PASSWORD})
    assert dummy == ["dummy"] and real == ["real", "real"]

    assert unknown.status_code == wrong.status_code == 401
    assert unknown.json() == wrong.json() == {"detail": "Invalid email or password"}
    assert right.status_code == 200


def test_settings_default_to_two_slots(monkeypatch: pytest.MonkeyPatch) -> None:
    settings = Settings(jwt_secret="s" * 32)
    assert settings.password_hash_concurrency == 2
    assert settings.password_hash_wait_seconds == 10
    monkeypatch.setenv("PASSWORD_HASH_CONCURRENCY", "3")
    assert Settings(jwt_secret="s" * 32).password_hash_concurrency == 3
    assert create_app(Settings(jwt_secret="s" * 32)).state.password_hashing.limiter.limit == 3
