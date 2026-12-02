"""Login and registration rate limiting (M7, D26)."""

import threading

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

import app.security
from app.config import Settings
from app.db import get_db
from app.limits import SlidingWindowRateLimiter
from app.main import create_app
from app.security import TOO_MANY_ATTEMPTS
from tests.conftest import ALLOWED_ORIGIN, TEST_PROXY_SECRET, post

PASSWORD = "correct horse battery"
LOGIN = "/api/auth/login"
REGISTER = "/api/auth/register"


class FakeClock:
    def __init__(self) -> None:
        self.now = 1_000.0

    def __call__(self) -> float:
        return self.now


# ---- The limiter itself -----------------------------------------------------------------------


def test_allows_up_to_the_limit_then_reports_retry_after() -> None:
    clock = FakeClock()
    limiter = SlidingWindowRateLimiter(3, 60, clock=clock)

    assert [limiter.hit("a") for _ in range(3)] == [None, None, None]
    clock.now += 10
    assert limiter.hit("a") == 50  # the oldest attempt leaves the window in 50 s


def test_attempts_expire_after_the_window() -> None:
    clock = FakeClock()
    limiter = SlidingWindowRateLimiter(2, 60, clock=clock)
    limiter.hit("a")
    limiter.hit("a")
    assert limiter.hit("a") is not None

    clock.now += 60
    assert limiter.hit("a") is None


def test_keys_are_independent() -> None:
    limiter = SlidingWindowRateLimiter(1, 60, clock=FakeClock())

    assert limiter.hit("a") is None
    assert limiter.hit("b") is None
    assert limiter.hit("a") is not None


def test_memory_stays_bounded() -> None:
    clock = FakeClock()
    limiter = SlidingWindowRateLimiter(5, 60, max_keys=100, clock=clock)
    for i in range(1_000):
        limiter.hit(f"client-{i}")
        clock.now += 0.001

    assert len(limiter) <= 100
    for _ in range(50):
        limiter.hit("busy")
    assert len(limiter._hits["busy"]) <= 5  # at most `attempts` timestamps per key


def test_concurrent_hits_never_exceed_the_limit() -> None:
    limiter = SlidingWindowRateLimiter(10, 60)
    results: list[int | None] = []
    lock = threading.Lock()
    barrier = threading.Barrier(50)

    def worker() -> None:
        barrier.wait()
        outcome = limiter.hit("same-ip")
        with lock:
            results.append(outcome)

    threads = [threading.Thread(target=worker) for _ in range(50)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()

    assert results.count(None) == 10


# ---- Through the API ----------------------------------------------------------------------------


def _limited_app(base: Settings, db_session: Session, **limits: int):
    app = create_app(base.model_copy(update=limits))
    app.dependency_overrides[get_db] = lambda: db_session
    return app


def test_login_is_limited_with_a_generic_429(settings: Settings, db_session: Session) -> None:
    app = _limited_app(settings, db_session, login_rate_limit_attempts=10)
    with TestClient(app) as client:
        body = {"email": "nobody@example.com", "password": PASSWORD}
        assert all(post(client, LOGIN, body).status_code == 401 for _ in range(10))
        response = post(client, LOGIN, body)

    assert response.status_code == 429
    assert response.json() == {"detail": TOO_MANY_ATTEMPTS}
    assert 1 <= int(response.headers["Retry-After"]) <= 900


def test_the_response_does_not_reveal_whether_an_account_exists(
    settings: Settings, db_session: Session
) -> None:
    app = _limited_app(settings, db_session, login_rate_limit_attempts=2)
    with TestClient(app) as client:
        assert (
            post(client, REGISTER, {"email": "ada@example.com", "password": PASSWORD}).status_code
            == 201
        )
        post(client, LOGIN, {"email": "ada@example.com", "password": "wrong password"})
        post(client, LOGIN, {"email": "ada@example.com", "password": "wrong password"})
        existing = post(client, LOGIN, {"email": "ada@example.com", "password": PASSWORD})
        unknown = post(client, LOGIN, {"email": "nobody@example.com", "password": PASSWORD})

    assert existing.status_code == unknown.status_code == 429  # even the correct password
    assert existing.json() == unknown.json() == {"detail": TOO_MANY_ATTEMPTS}


def test_registration_has_its_own_limit(settings: Settings, db_session: Session) -> None:
    app = _limited_app(
        settings, db_session, login_rate_limit_attempts=1, register_rate_limit_attempts=2
    )
    with TestClient(app) as client:
        post(client, LOGIN, {"email": "nobody@example.com", "password": PASSWORD})
        assert (
            post(client, LOGIN, {"email": "nobody@example.com", "password": PASSWORD}).status_code
            == 429
        )
        # Login is exhausted; registration still has its own allowance.
        assert (
            post(client, REGISTER, {"email": "a@example.com", "password": PASSWORD}).status_code
            == 201
        )
        assert (
            post(client, REGISTER, {"email": "b@example.com", "password": PASSWORD}).status_code
            == 201
        )
        assert (
            post(client, REGISTER, {"email": "c@example.com", "password": PASSWORD}).status_code
            == 429
        )


def test_limited_requests_never_reach_argon2(
    settings: Settings, db_session: Session, monkeypatch: pytest.MonkeyPatch
) -> None:
    app = _limited_app(settings, db_session, login_rate_limit_attempts=1)
    with TestClient(app) as client:
        post(client, LOGIN, {"email": "nobody@example.com", "password": PASSWORD})
        monkeypatch.setattr(app.state.password_hashing, "verify_against_dummy", _fail)
        assert (
            post(client, LOGIN, {"email": "nobody@example.com", "password": PASSWORD}).status_code
            == 429
        )


def _fail(*_: object) -> None:
    raise AssertionError("Argon2 must not run for a rate-limited request")


def test_defaults_match_the_mvp_policy() -> None:
    settings = Settings(jwt_secret="s" * 32)
    assert (settings.login_rate_limit_attempts, settings.login_rate_limit_window_seconds) == (
        10,
        900,
    )
    assert (settings.register_rate_limit_attempts, settings.register_rate_limit_window_seconds) == (
        5,
        3600,
    )


def test_limits_are_configurable_from_the_environment(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("LOGIN_RATE_LIMIT_ATTEMPTS", "20")
    monkeypatch.setenv("REGISTER_RATE_LIMIT_WINDOW_SECONDS", "600")
    settings = Settings(jwt_secret="s" * 32)
    assert settings.login_rate_limit_attempts == 20
    assert settings.register_rate_limit_window_seconds == 600


# ---- Which client address counts --------------------------------------------------------------


def _proxied(client: TestClient, ip: str | None, **extra: str):
    headers = {"Origin": ALLOWED_ORIGIN, "X-ReflexLab-Proxy-Secret": TEST_PROXY_SECRET, **extra}
    if ip is not None:
        headers["X-ReflexLab-Client-IP"] = ip
    return client.post(
        LOGIN, json={"email": "nobody@example.com", "password": PASSWORD}, headers=headers
    )


def _production_app(production_settings: Settings, db_session: Session):
    return _limited_app(production_settings, db_session, login_rate_limit_attempts=1)


def test_behind_the_proxy_each_client_ip_has_its_own_bucket(
    production_settings: Settings, db_session: Session
) -> None:
    with TestClient(
        _production_app(production_settings, db_session), base_url="https://testserver"
    ) as client:
        assert _proxied(client, "203.0.113.1").status_code == 401
        assert _proxied(client, "203.0.113.1").status_code == 429
        assert _proxied(client, "203.0.113.2").status_code == 401


def test_forwarded_headers_are_ignored(production_settings: Settings, db_session: Session) -> None:
    with TestClient(
        _production_app(production_settings, db_session), base_url="https://testserver"
    ) as client:
        assert (
            _proxied(client, "203.0.113.1", **{"X-Forwarded-For": "198.51.100.1"}).status_code
            == 401
        )
        # A different X-Forwarded-For or X-Real-IP does not open a new bucket.
        assert (
            _proxied(client, "203.0.113.1", **{"X-Forwarded-For": "198.51.100.2"}).status_code
            == 429
        )
        assert _proxied(client, "203.0.113.1", **{"X-Real-IP": "198.51.100.3"}).status_code == 429


@pytest.mark.parametrize(
    "bad_ip", [None, "", "not-an-ip", "203.0.113.999", "203.0.113.1, 10.0.0.1"]
)
def test_a_missing_or_invalid_client_ip_is_rejected(
    production_settings: Settings, db_session: Session, bad_ip: str | None
) -> None:
    with TestClient(
        _production_app(production_settings, db_session), base_url="https://testserver"
    ) as client:
        response = _proxied(client, bad_ip)

    assert response.status_code == 400
    assert response.json() == {"detail": "Bad request"}


def test_ipv6_clients_are_grouped_by_their_64_prefix(
    production_settings: Settings, db_session: Session
) -> None:
    with TestClient(
        _production_app(production_settings, db_session), base_url="https://testserver"
    ) as client:
        assert _proxied(client, "2001:db8:1:2::1").status_code == 401
        assert _proxied(client, "2001:db8:1:2:ffff::9").status_code == 429  # same /64
        assert _proxied(client, "2001:db8:1:3::1").status_code == 401  # another /64
        assert _proxied(client, "::ffff:203.0.113.9").status_code == 401  # IPv4-mapped → IPv4
        assert _proxied(client, "203.0.113.9").status_code == 429


def test_the_client_ip_header_is_not_trusted_without_the_proxy_secret(
    settings: Settings, db_session: Session
) -> None:
    app = _limited_app(settings, db_session, login_rate_limit_attempts=1)
    with TestClient(app) as client:
        body = {"email": "nobody@example.com", "password": PASSWORD}
        headers = {"Origin": ALLOWED_ORIGIN}
        assert (
            client.post(
                LOGIN, json=body, headers={**headers, "X-ReflexLab-Client-IP": "203.0.113.1"}
            ).status_code
            == 401
        )
        # Spoofing another address does not help: the socket peer is what counts locally.
        assert (
            client.post(
                LOGIN, json=body, headers={**headers, "X-ReflexLab-Client-IP": "203.0.113.2"}
            ).status_code
            == 429
        )


def test_proxy_secret_is_checked_before_the_client_ip(
    production_settings: Settings, db_session: Session, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(app.security, "client_ip_key", _fail)
    with TestClient(
        _production_app(production_settings, db_session), base_url="https://testserver"
    ) as client:
        response = client.post(
            LOGIN,
            json={"email": "nobody@example.com", "password": PASSWORD},
            headers={"Origin": ALLOWED_ORIGIN, "X-ReflexLab-Client-IP": "203.0.113.1"},
        )

    assert response.status_code == 403  # rejected by the proxy check; the IP was never read
