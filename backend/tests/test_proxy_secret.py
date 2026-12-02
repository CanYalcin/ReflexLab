"""Proxy secret between the Cloudflare Pages Function and the API (M7, D26)."""

import logging

import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError
from starlette.applications import Starlette
from starlette.requests import Request
from starlette.responses import JSONResponse
from starlette.routing import Route

import app.security
from app.config import Settings
from app.main import create_app
from app.security import ProxySecretMiddleware
from tests.conftest import ALLOWED_ORIGIN, TEST_PROXY_SECRET

SECRET_HEADER = "X-ReflexLab-Proxy-Secret"
FORBIDDEN = {"detail": "Forbidden"}


@pytest.fixture
def bare_client(production_settings: Settings) -> TestClient:
    """A production app without any proxy headers by default."""
    with TestClient(create_app(production_settings), base_url="https://testserver") as client:
        yield client


@pytest.mark.parametrize(
    ("method", "path"),
    [
        ("GET", "/api/auth/me"),
        ("GET", "/api/health"),
        ("GET", "/api/stats/me"),
        ("POST", "/api/auth/login"),
        ("GET", "/api/does-not-exist"),
        ("GET", "/"),
        ("POST", "/api/health/live"),  # only GET is exempt
        ("HEAD", "/api/health/live"),
        ("GET", "/api/health/live/"),  # only the exact path is exempt
    ],
)
def test_requests_without_the_secret_are_rejected(
    bare_client: TestClient, method: str, path: str
) -> None:
    response = bare_client.request(method, path, headers={"Origin": ALLOWED_ORIGIN})

    assert response.status_code == 403
    if method != "HEAD":
        assert response.json() == FORBIDDEN


@pytest.mark.parametrize(
    "supplied",
    ["wrong", TEST_PROXY_SECRET[:-1] + "x", TEST_PROXY_SECRET + "x", TEST_PROXY_SECRET.upper(), ""],
)
def test_wrong_or_almost_right_secrets_get_the_same_response(
    bare_client: TestClient, supplied: str
) -> None:
    response = bare_client.get("/api/auth/me", headers={SECRET_HEADER: supplied})

    assert response.status_code == 403
    assert response.json() == FORBIDDEN


def test_a_duplicated_secret_header_is_rejected(bare_client: TestClient) -> None:
    response = bare_client.get(
        "/api/auth/me", headers=[(SECRET_HEADER, TEST_PROXY_SECRET), (SECRET_HEADER, "wrong")]
    )

    assert response.status_code == 403


def test_the_correct_secret_reaches_the_application(bare_client: TestClient) -> None:
    response = bare_client.get("/api/auth/me", headers={SECRET_HEADER: TEST_PROXY_SECRET})

    assert response.status_code == 401  # past the proxy check, now the normal auth check


def test_the_liveness_endpoint_is_exempt(bare_client: TestClient) -> None:
    assert bare_client.get("/api/health/live").status_code == 200


def test_comparison_is_constant_time(
    bare_client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    calls: list[tuple[bytes, bytes]] = []
    real = app.security.hmac.compare_digest

    def spy(a: bytes, b: bytes) -> bool:
        calls.append((a, b))
        return real(a, b)

    monkeypatch.setattr(app.security.hmac, "compare_digest", spy)
    bare_client.get("/api/auth/me", headers={SECRET_HEADER: "wrong"})

    assert calls == [(b"wrong", TEST_PROXY_SECRET.encode())]


def test_the_secret_header_is_removed_before_the_application() -> None:
    seen: dict = {}

    async def endpoint(request: Request) -> JSONResponse:
        seen["headers"] = dict(request.headers)
        return JSONResponse({})

    inner = Starlette(routes=[Route("/api/x", endpoint)])
    with TestClient(ProxySecretMiddleware(inner, TEST_PROXY_SECRET)) as client:
        assert client.get("/api/x", headers={SECRET_HEADER: TEST_PROXY_SECRET}).status_code == 200

    assert SECRET_HEADER.lower() not in seen["headers"]


def test_the_secret_is_never_logged(
    bare_client: TestClient, caplog: pytest.LogCaptureFixture
) -> None:
    caplog.set_level(logging.DEBUG)
    bare_client.get("/api/auth/me", headers={SECRET_HEADER: TEST_PROXY_SECRET})
    bare_client.get("/api/auth/me", headers={SECRET_HEADER: "wrong-guess"})

    assert TEST_PROXY_SECRET not in caplog.text
    assert "wrong-guess" not in caplog.text


def test_local_development_needs_no_secret(client: TestClient) -> None:
    assert client.get("/api/auth/me").status_code == 401  # not 403


def test_production_refuses_to_start_without_a_strong_secret() -> None:
    base = {"app_env": "production", "cookie_secure": True, "jwt_secret": "s" * 32}
    with pytest.raises(ValidationError, match="PROXY_AUTH_SECRET"):
        Settings(**base)
    with pytest.raises(ValidationError, match="PROXY_AUTH_SECRET"):
        Settings(**base, proxy_auth_secret="too-short")
    with pytest.raises(ValidationError, match="PROXY_AUTH_SECRET"):
        Settings(**base, proxy_auth_secret="")  # empty counts as unset
    assert Settings(**base, proxy_auth_secret="p" * 32).proxy_auth_secret is not None
