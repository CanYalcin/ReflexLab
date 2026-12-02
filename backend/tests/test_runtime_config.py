"""Database engine configuration for Neon and the container start command for Render (D26).

No test here connects to a database: the engine is created lazily, and create_engine is captured.
"""

from pathlib import Path

import psycopg
import pytest
from pydantic import ValidationError

import app.db
import app.main
from app.config import Settings
from app.db import create_db_engine

BACKEND_DIR = Path(__file__).resolve().parents[1]


def test_engine_keeps_pre_ping_and_passes_the_connect_timeout_to_psycopg(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    captured: dict = {}

    def fake_create_engine(url: str, **kwargs: object) -> str:
        captured.update(url=url, **kwargs)
        return "engine"

    monkeypatch.setattr(app.db, "create_engine", fake_create_engine)

    create_db_engine("postgresql+psycopg://u:p@db.example/x?sslmode=require", 7)

    assert captured == {
        "url": "postgresql+psycopg://u:p@db.example/x?sslmode=require",  # URL unchanged
        "pool_pre_ping": True,
        "connect_args": {"connect_timeout": 7},
    }  # no pool_recycle or other pool changes


def test_psycopg_turns_the_keyword_into_a_libpq_connection_parameter() -> None:
    # SQLAlchemy passes connect_args as keyword arguments to psycopg.connect(), which merges them
    # into the libpq connection string alongside the URL's own options (here sslmode).
    conninfo = psycopg.conninfo.make_conninfo("host=db.example sslmode=require", connect_timeout=9)

    assert psycopg.conninfo.conninfo_to_dict(conninfo) == {
        "host": "db.example",
        "sslmode": "require",
        "connect_timeout": "9",
    }


def test_engine_is_created_without_connecting() -> None:
    engine = create_db_engine("postgresql+psycopg://u:p@db.example:5432/x?sslmode=require", 9)
    try:
        assert engine.pool._pre_ping is True
        assert engine.pool.checkedout() == 0
    finally:
        engine.dispose()


def test_app_uses_the_configured_connect_timeout(
    monkeypatch: pytest.MonkeyPatch, settings: Settings
) -> None:
    calls: list[tuple[str, int]] = []
    real = app.main.create_db_engine

    def spy(url: str, timeout: int):
        calls.append((url, timeout))
        return real(url, timeout)

    monkeypatch.setattr(app.main, "create_db_engine", spy)

    app.main.create_app(settings.model_copy(update={"database_connect_timeout_seconds": 12}))

    assert calls == [(settings.database_url, 12)]


def test_connect_timeout_defaults_to_10_seconds_and_is_bounded(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    assert Settings(jwt_secret="s" * 32).database_connect_timeout_seconds == 10
    monkeypatch.setenv("DATABASE_CONNECT_TIMEOUT_SECONDS", "15")
    assert Settings(jwt_secret="s" * 32).database_connect_timeout_seconds == 15
    for invalid in ("0", "61"):
        monkeypatch.setenv("DATABASE_CONNECT_TIMEOUT_SECONDS", invalid)
        with pytest.raises(ValidationError):
            Settings(jwt_secret="s" * 32)


def test_container_listens_on_port_env_with_8000_fallback() -> None:
    dockerfile = (BACKEND_DIR / "Dockerfile").read_text(encoding="utf-8")
    cmd = next(line for line in dockerfile.splitlines() if line.startswith("CMD "))

    assert "--host 0.0.0.0" in cmd
    assert '--port \\"${PORT:-8000}\\"' in cmd  # Render's PORT, or 8000 locally
    assert "exec uvicorn" in cmd  # uvicorn is PID 1 and receives stop signals
    assert "alembic" not in cmd  # migrations are a separate deployment decision
    assert "forwarded-allow-ips" not in cmd and "proxy-headers" not in cmd  # uvicorn defaults


def test_compose_still_runs_the_api_on_port_8000() -> None:
    compose = (BACKEND_DIR.parent / "docker-compose.yml").read_text(encoding="utf-8")

    assert "--port 8000" in compose and '"127.0.0.1:8000:8000"' in compose
