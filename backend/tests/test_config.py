import logging

import pytest
from pydantic import ValidationError

from app.config import Settings

STRONG_SECRET = "s" * 32


def test_allowed_origins_are_parsed_from_comma_separated_env(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("ALLOWED_ORIGINS", " https://reflexlab.example.com , http://localhost:5173 ")

    assert Settings().allowed_origins == ("https://reflexlab.example.com", "http://localhost:5173")


def test_empty_allowed_origins_fails_closed(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("ALLOWED_ORIGINS", "")

    assert Settings().allowed_origins == ()


def test_production_requires_a_jwt_secret(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("JWT_SECRET", raising=False)

    with pytest.raises(ValidationError, match="JWT_SECRET"):
        Settings(app_env="production", cookie_secure=True)


@pytest.mark.parametrize("secret", ["", "too-short-secret"])
def test_production_rejects_weak_jwt_secret(secret: str) -> None:
    with pytest.raises(ValidationError, match="JWT_SECRET"):
        Settings(app_env="production", cookie_secure=True, jwt_secret=secret)


def test_production_requires_secure_cookies() -> None:
    with pytest.raises(ValidationError, match="COOKIE_SECURE"):
        Settings(app_env="production", cookie_secure=False, jwt_secret=STRONG_SECRET)


def test_valid_production_settings(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("APP_ENV", "production")
    monkeypatch.setenv("JWT_SECRET", STRONG_SECRET)
    monkeypatch.setenv("COOKIE_SECURE", "true")

    settings = Settings()

    assert settings.jwt_signing_key == STRONG_SECRET
    assert settings.cookie_secure is True
    assert STRONG_SECRET not in repr(settings)  # SecretStr is masked


def test_development_without_secret_uses_random_per_process_secret(
    monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    monkeypatch.setenv("JWT_SECRET", "")  # empty counts as unset
    caplog.set_level(logging.WARNING)

    first, second = Settings(), Settings()

    assert len(first.jwt_signing_key) >= 32
    assert first.jwt_signing_key != second.jwt_signing_key  # never a hardcoded fallback
    assert "JWT_SECRET is not set" in caplog.text
    assert first.jwt_signing_key not in caplog.text


def test_jwt_ttl_defaults_to_24_hours() -> None:
    assert Settings(jwt_secret=STRONG_SECRET).jwt_ttl_seconds == 86_400
