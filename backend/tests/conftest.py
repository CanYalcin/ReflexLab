import os
from collections.abc import Iterator
from pathlib import Path

import pytest
from alembic import command
from alembic.config import Config
from fastapi.testclient import TestClient
from sqlalchemy import Engine, create_engine
from sqlalchemy.orm import Session

from app.config import Settings
from app.db import get_db
from app.main import create_app

BACKEND_DIR = Path(__file__).resolve().parents[1]
TEST_DATABASE_URL = os.environ.get(
    "TEST_DATABASE_URL",
    "postgresql+psycopg://reflexlab:reflexlab@127.0.0.1:5432/reflexlab_test",
)
ALLOWED_ORIGIN = "http://localhost:5173"
TEST_JWT_SECRET = "test-only-jwt-secret-0123456789abcdef"  # tests only, >= 32 characters


def alembic_config(connection) -> Config:
    config = Config(BACKEND_DIR / "alembic.ini")
    config.attributes["connection"] = connection
    return config


@pytest.fixture(scope="session")
def engine() -> Iterator[Engine]:
    """Engine for the test database, migrated to head once per test run."""
    engine = create_engine(TEST_DATABASE_URL)
    with engine.begin() as connection:
        command.upgrade(alembic_config(connection), "head")
    yield engine
    engine.dispose()


@pytest.fixture
def db_session(engine: Engine) -> Iterator[Session]:
    """Session inside an outer transaction that is rolled back after each test.

    Commits made by application code become savepoint releases, so tests never
    leave data behind.
    """
    with engine.connect() as connection:
        transaction = connection.begin()
        session = Session(bind=connection, join_transaction_mode="create_savepoint")
        try:
            yield session
        finally:
            session.close()
            transaction.rollback()


@pytest.fixture
def settings() -> Settings:
    """Development-style settings: HTTP, so cookies are not Secure."""
    return Settings(
        database_url=TEST_DATABASE_URL,
        allowed_origins=(ALLOWED_ORIGIN,),
        jwt_secret=TEST_JWT_SECRET,
        cookie_secure=False,
    )


@pytest.fixture
def production_settings() -> Settings:
    return Settings(
        app_env="production",
        database_url=TEST_DATABASE_URL,
        allowed_origins=(ALLOWED_ORIGIN,),
        jwt_secret=TEST_JWT_SECRET,
        cookie_secure=True,
    )


def _client(settings: Settings, db_session: Session, base_url: str) -> Iterator[TestClient]:
    app = create_app(settings)
    app.dependency_overrides[get_db] = lambda: db_session
    with TestClient(app, base_url=base_url) as test_client:
        yield test_client


@pytest.fixture
def client(settings: Settings, db_session: Session) -> Iterator[TestClient]:
    yield from _client(settings, db_session, "http://testserver")


@pytest.fixture
def production_client(production_settings: Settings, db_session: Session) -> Iterator[TestClient]:
    # HTTPS base URL: the client only sends Secure cookies over https.
    yield from _client(production_settings, db_session, "https://testserver")


def post(client: TestClient, path: str, json: dict | None = None):
    """POST with the allowed browser Origin, as the frontend sends it."""
    return client.post(path, json=json, headers={"Origin": ALLOWED_ORIGIN})


def set_cookie_headers(response) -> list[str]:
    return [value for key, value in response.headers.multi_items() if key.lower() == "set-cookie"]


def parse_set_cookie(header: str) -> tuple[str, str, dict[str, str]]:
    """Return (name, value, attributes) with lowercase attribute names; flags map to ''."""
    first, *rest = (part.strip() for part in header.split(";"))
    name, _, value = first.partition("=")
    attributes = {}
    for part in rest:
        key, _, attribute_value = part.partition("=")
        attributes[key.lower()] = attribute_value
    return name, value, attributes
