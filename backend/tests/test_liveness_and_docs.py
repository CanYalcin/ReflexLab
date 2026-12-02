"""The database-free liveness endpoint and the production API docs toggle (M7, D26)."""

from collections.abc import Iterator

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import event
from sqlalchemy.orm import Session

from app.config import Settings
from app.db import get_db
from app.main import create_app
from tests.conftest import PROXY_HEADERS
from tests.test_health import UNREACHABLE_DATABASE_URL

# ---- GET /api/health/live ---------------------------------------------------------------------


def test_liveness_reports_ok(client: TestClient) -> None:
    response = client.get("/api/health/live")

    assert response.status_code == 200
    assert response.json() == {"status": "ok"}  # nothing about configuration or infrastructure


def test_liveness_never_touches_the_database(settings: Settings) -> None:
    # An unreachable database, a session dependency that fails if requested, and a listener that
    # records any connection the engine opens or hands out.
    app = create_app(settings.model_copy(update={"database_url": UNREACHABLE_DATABASE_URL}))
    activity: list[str] = []
    event.listen(app.state.engine, "connect", lambda *_: activity.append("connect"))
    event.listen(app.state.engine, "checkout", lambda *_: activity.append("checkout"))

    def no_session() -> Iterator[Session]:
        raise AssertionError("the liveness endpoint must not create a database session")
        yield  # pragma: no cover

    app.dependency_overrides[get_db] = no_session
    with TestClient(app) as client:
        response = client.get("/api/health/live")

    assert response.status_code == 200
    assert activity == []


def test_liveness_needs_no_proxy_secret_in_production(production_settings: Settings) -> None:
    with TestClient(create_app(production_settings), base_url="https://testserver") as client:
        assert client.get("/api/health/live").status_code == 200
        assert client.get("/api/health").status_code == 403  # the readiness check is protected


# ---- API docs and OpenAPI schema ---------------------------------------------------------------

DOC_PATHS = ["/api/docs", "/api/openapi.json"]
NEVER_SERVED = ["/api/redoc", "/openapi.json", "/docs", "/redoc"]


def _get(settings: Settings, path: str) -> int:
    headers = PROXY_HEADERS if settings.proxy_auth_secret else None
    with TestClient(create_app(settings), base_url="https://testserver", headers=headers) as c:
        return c.get(path).status_code


@pytest.mark.parametrize("path", DOC_PATHS)
def test_docs_are_served_in_development_by_default(settings: Settings, path: str) -> None:
    assert settings.docs_enabled is True
    assert _get(settings, path) == 200


@pytest.mark.parametrize("path", DOC_PATHS + NEVER_SERVED)
def test_docs_and_schema_are_off_in_production_by_default(
    production_settings: Settings, path: str
) -> None:
    assert production_settings.docs_enabled is False
    assert _get(production_settings, path) == 404  # neither the UI nor the OpenAPI JSON


@pytest.mark.parametrize("path", NEVER_SERVED)
def test_other_doc_paths_are_never_served(settings: Settings, path: str) -> None:
    assert _get(settings, path) == 404


def test_explicit_setting_overrides_the_default(
    settings: Settings, production_settings: Settings
) -> None:
    assert (
        _get(production_settings.model_copy(update={"api_docs_enabled": True}), DOC_PATHS[1]) == 200
    )
    assert _get(settings.model_copy(update={"api_docs_enabled": False}), DOC_PATHS[1]) == 404


@pytest.mark.parametrize(("value", "expected"), [("false", False), ("true", True), ("", True)])
def test_docs_setting_from_the_environment(
    monkeypatch: pytest.MonkeyPatch, value: str, expected: bool
) -> None:
    monkeypatch.setenv("API_DOCS_ENABLED", value)  # empty means unset: the development default

    assert Settings(jwt_secret="s" * 32).docs_enabled is expected


def test_api_routes_still_work_without_docs(production_client: TestClient) -> None:
    assert production_client.get("/api/auth/me").status_code == 401
    assert production_client.get("/api/health/live").status_code == 200
