import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.security import OriginCheckMiddleware
from tests.conftest import ALLOWED_ORIGIN

STATE_CHANGING_METHODS = ["POST", "PUT", "PATCH", "DELETE"]


@pytest.fixture
def probe_client() -> TestClient:
    """Minimal app with one route per method, isolating the middleware under test."""
    app = FastAPI()
    app.add_middleware(OriginCheckMiddleware, allowed_origins=[ALLOWED_ORIGIN])

    @app.api_route("/api/probe", methods=["GET", *STATE_CHANGING_METHODS])
    def probe() -> dict[str, bool]:
        return {"reached": True}

    return TestClient(app)


@pytest.mark.parametrize("method", STATE_CHANGING_METHODS)
def test_allowed_origin_passes(probe_client: TestClient, method: str) -> None:
    response = probe_client.request(method, "/api/probe", headers={"Origin": ALLOWED_ORIGIN})

    assert response.status_code == 200
    assert response.json() == {"reached": True}


@pytest.mark.parametrize("method", STATE_CHANGING_METHODS)
def test_missing_origin_is_rejected(probe_client: TestClient, method: str) -> None:
    response = probe_client.request(method, "/api/probe")

    assert response.status_code == 403
    assert response.json() == {"detail": "Origin not allowed"}


@pytest.mark.parametrize(
    "origin",
    [
        "https://evil.example.com",
        "http://localhost:5174",  # same host, different port
        "https://localhost:5173",  # same host and port, different scheme
        "http://sub.localhost:5173",  # sibling-subdomain style origin
        "null",  # sandboxed iframes and some redirects
        "http://localhost:5173/",  # trailing slash is not a valid Origin value
    ],
)
def test_mismatched_origin_is_rejected(probe_client: TestClient, origin: str) -> None:
    response = probe_client.post("/api/probe", headers={"Origin": origin})

    assert response.status_code == 403


def test_safe_methods_do_not_require_origin(probe_client: TestClient) -> None:
    response = probe_client.get("/api/probe")

    assert response.status_code == 200


def test_application_installs_origin_check(client: TestClient) -> None:
    # The check runs before routing: an unknown origin is rejected with 403 even
    # though the route itself would answer 405 for POST.
    rejected = client.post("/api/health")
    passed = client.post("/api/health", headers={"Origin": ALLOWED_ORIGIN})

    assert rejected.status_code == 403
    assert passed.status_code == 405
