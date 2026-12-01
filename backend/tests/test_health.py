from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app

# Port 1 is never a Postgres server: the connection is refused immediately.
UNREACHABLE_DATABASE_URL = (
    "postgresql+psycopg://reflexlab:reflexlab@127.0.0.1:1/reflexlab?connect_timeout=2"
)


def test_health_reports_ok_when_database_is_reachable(client: TestClient) -> None:
    response = client.get("/api/health")

    assert response.status_code == 200
    assert response.json() == {"status": "ok", "database": "ok"}


def test_health_reports_503_when_database_is_unreachable(settings: Settings) -> None:
    app = create_app(settings.model_copy(update={"database_url": UNREACHABLE_DATABASE_URL}))

    with TestClient(app) as client:
        response = client.get("/api/health")

    assert response.status_code == 503
    assert response.json() == {"status": "degraded", "database": "unreachable"}


def test_health_does_not_require_an_origin_header(client: TestClient) -> None:
    response = client.get("/api/health")

    assert response.status_code == 200
