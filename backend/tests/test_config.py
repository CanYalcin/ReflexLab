import logging
import traceback
from collections.abc import Iterator

import pytest
import uvicorn
from pydantic import ValidationError

from app.config import Settings, get_settings

STRONG_SECRET = "s" * 32
PROXY_SECRET = "p" * 32

# Fake, test-only values with recognisable markers, for the error-redaction tests.
FAKE_JWT_SECRET = "FAKE-JWT-SECRET-for-tests-" + "j" * 20
FAKE_PROXY_SECRET = "FAKE-PROXY-SECRET-for-tests-" + "q" * 20
FAKE_DB_PASSWORD = "FAKE-DB-PASSWORD-for-tests"
FAKE_VALUES = (FAKE_JWT_SECRET, FAKE_PROXY_SECRET, FAKE_DB_PASSWORD, "FAKE-")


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
    monkeypatch.setenv("PROXY_AUTH_SECRET", PROXY_SECRET)

    settings = Settings()

    assert settings.jwt_signing_key == STRONG_SECRET
    assert settings.cookie_secure is True
    assert STRONG_SECRET not in repr(settings)  # SecretStr is masked
    assert PROXY_SECRET not in repr(settings)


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


# ---- Production configuration errors never echo secret values (M7.2 review, D1) ---------------

# Each case breaks one production check while the other secrets are present, as a misconfigured
# Render service would be. The message must name the problem; no raw value may appear.
REDACTION_CASES = {
    "weak proxy secret": (
        {"JWT_SECRET": FAKE_JWT_SECRET, "COOKIE_SECURE": "true", "PROXY_AUTH_SECRET": "FAKE-short"},
        "PROXY_AUTH_SECRET must be set to at least 32 characters in production",
    ),
    "weak jwt secret": (
        {
            "JWT_SECRET": "FAKE-short",
            "COOKIE_SECURE": "true",
            "PROXY_AUTH_SECRET": FAKE_PROXY_SECRET,
        },
        "JWT_SECRET must be set to at least 32 characters in production",
    ),
    "insecure cookies, valid secrets": (
        {
            "JWT_SECRET": FAKE_JWT_SECRET,
            "COOKIE_SECURE": "false",
            "PROXY_AUTH_SECRET": FAKE_PROXY_SECRET,
        },
        "COOKIE_SECURE must be true in production",
    ),
}


@pytest.fixture(params=REDACTION_CASES.values(), ids=REDACTION_CASES.keys())
def broken_production_env(request: pytest.FixtureRequest, monkeypatch: pytest.MonkeyPatch) -> str:
    """Set a misconfigured production environment; return the expected error message."""
    variables, message = request.param
    monkeypatch.setenv("APP_ENV", "production")
    monkeypatch.setenv(
        "DATABASE_URL", f"postgresql+psycopg://reflexlab:{FAKE_DB_PASSWORD}@db.example/reflexlab"
    )
    for name, value in variables.items():
        monkeypatch.setenv(name, value)
    return message


def _assert_redacted(text: str) -> None:
    assert "input_value" not in text
    for value in FAKE_VALUES:
        assert value not in text


def test_production_errors_keep_the_message_but_hide_raw_values(
    broken_production_env: str,
) -> None:
    with pytest.raises(ValidationError) as info:
        Settings()

    error = info.value
    assert broken_production_env in str(error)  # still useful
    _assert_redacted(str(error))
    _assert_redacted(repr(error))
    _assert_redacted("".join(traceback.format_exception(error)))  # an uncaught startup error


def test_logged_production_errors_hide_raw_values(
    broken_production_env: str, caplog: pytest.LogCaptureFixture
) -> None:
    try:
        Settings()
    except ValidationError as error:
        logging.getLogger("reflexlab.test").exception("settings failed: %s", error)

    assert broken_production_env in caplog.text
    _assert_redacted(caplog.text)


@pytest.fixture
def fresh_settings_cache() -> Iterator[None]:
    get_settings.cache_clear()
    yield
    get_settings.cache_clear()


def test_uvicorn_startup_failure_hides_raw_values(
    broken_production_env: str, fresh_settings_cache: None
) -> None:
    # The container's real path: uvicorn calls the factory, which reads the environment.
    # uvicorn does not catch the ValidationError, so it surfaces as an uncaught traceback.
    config = uvicorn.Config("app.main:create_app", factory=True, log_config=None)

    with pytest.raises(ValidationError) as info:
        config.load()

    formatted = "".join(traceback.format_exception(info.value))
    assert broken_production_env in formatted
    _assert_redacted(formatted)
