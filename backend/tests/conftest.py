import os
import uuid
from collections.abc import Iterator
from datetime import UTC, datetime
from pathlib import Path

import pytest
from alembic import command
from alembic.config import Config
from fastapi.testclient import TestClient
from sqlalchemy import Engine, create_engine, select
from sqlalchemy.orm import Session

from app.config import Settings
from app.db import get_db
from app.main import create_app
from app.models import ReactionAttempt, TestSession, User

BACKEND_DIR = Path(__file__).resolve().parents[1]
TEST_DATABASE_URL = os.environ.get(
    "TEST_DATABASE_URL",
    "postgresql+psycopg://reflexlab:reflexlab@127.0.0.1:5432/reflexlab_test",
)
ALLOWED_ORIGIN = "http://localhost:5173"
TEST_JWT_SECRET = "test-only-jwt-secret-0123456789abcdef"  # tests only, >= 32 characters
TEST_PROXY_SECRET = "test-only-proxy-secret-0123456789abcdef"  # tests only, >= 32 characters
PROXY_HEADERS = {
    "X-ReflexLab-Proxy-Secret": TEST_PROXY_SECRET,
    "X-ReflexLab-Client-IP": "203.0.113.7",
}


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
        proxy_auth_secret=TEST_PROXY_SECRET,
    )


def _client(
    settings: Settings, db_session: Session, base_url: str, headers: dict[str, str] | None = None
) -> Iterator[TestClient]:
    app = create_app(settings)
    app.dependency_overrides[get_db] = lambda: db_session
    with TestClient(app, base_url=base_url, headers=headers) as test_client:
        yield test_client


@pytest.fixture
def client(settings: Settings, db_session: Session) -> Iterator[TestClient]:
    yield from _client(settings, db_session, "http://testserver")


@pytest.fixture
def production_client(production_settings: Settings, db_session: Session) -> Iterator[TestClient]:
    # HTTPS base URL: the client only sends Secure cookies over https. Every request carries the
    # proxy headers, as the Cloudflare Pages Function will send them (D26).
    yield from _client(production_settings, db_session, "https://testserver", PROXY_HEADERS)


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


# ---- Saved sessions (M5 history and statistics) -------------------------------------------

HISTORY_PASSWORD = "correct horse battery"
T0 = datetime(2026, 12, 1, 12, 0, tzinfo=UTC)
ALL_VALID = [("valid", 200 + i) for i in range(5)]


def register_user(client: TestClient, email: str) -> None:
    response = post(client, "/api/auth/register", {"email": email, "password": HISTORY_PASSWORD})
    assert response.status_code == 201


def user_id(db_session: Session, email: str) -> uuid.UUID:
    return db_session.scalars(select(User.id).where(User.email == email)).one()


def add_session(
    db_session: Session,
    owner: uuid.UUID,
    created_at: datetime,
    outcomes: list[tuple[str, int | None]] = ALL_VALID,
    session_id: uuid.UUID | None = None,
) -> TestSession:
    session = TestSession(
        id=session_id or uuid.uuid4(),
        user_id=owner,
        schema_version=1,
        created_at=created_at,
        attempts=[
            ReactionAttempt(attempt_index=i, outcome=o, reaction_ms=ms, delay_ms=1500)
            for i, (o, ms) in enumerate(outcomes, start=1)
        ],
    )
    db_session.add(session)
    db_session.flush()
    return session


@pytest.fixture
def ada(client: TestClient, db_session: Session) -> uuid.UUID:
    """Registered and logged in as Ada (the client holds her cookie)."""
    register_user(client, "ada@example.com")
    return user_id(db_session, "ada@example.com")


@pytest.fixture
def grace(db_session: Session) -> uuid.UUID:
    """Another user with her own sessions; never logged in on the client."""
    user = User(email="grace@example.com", password_hash="$argon2id$fake")
    db_session.add(user)
    db_session.flush()
    return user.id
