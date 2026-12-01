import pytest

from app.config import Settings


def test_allowed_origins_are_parsed_from_comma_separated_env(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("ALLOWED_ORIGINS", " https://reflexlab.example.com , http://localhost:5173 ")

    assert Settings().allowed_origins == ("https://reflexlab.example.com", "http://localhost:5173")


def test_empty_allowed_origins_fails_closed(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("ALLOWED_ORIGINS", "")

    assert Settings().allowed_origins == ()
