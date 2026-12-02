import logging
import uuid

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import User
from app.security import AUTH_COOKIE
from tests.conftest import parse_set_cookie, post, set_cookie_headers

EMAIL = "ada@example.com"
PASSWORD = "correct horse battery"


def register(client: TestClient, email: str = EMAIL, password: str = PASSWORD):
    return post(client, "/api/auth/register", {"email": email, "password": password})


def login(client: TestClient, email: str = EMAIL, password: str = PASSWORD):
    return post(client, "/api/auth/login", {"email": email, "password": password})


def auth_cookie(response) -> tuple[str, dict[str, str]]:
    cookies = [parse_set_cookie(h) for h in set_cookie_headers(response)]
    matches = [(value, attrs) for name, value, attrs in cookies if name == AUTH_COOKIE]
    assert len(matches) == 1, (
        f"expected one {AUTH_COOKIE} cookie, got {set_cookie_headers(response)}"
    )
    return matches[0]


# ---- Register ---------------------------------------------------------------------------------


def test_register_creates_user_sets_cookie_and_returns_public_fields(
    client: TestClient, db_session: Session
) -> None:
    response = register(client)

    assert response.status_code == 201
    body = response.json()
    assert set(body) == {"id", "email", "createdAt"}
    assert body["email"] == EMAIL
    uuid.UUID(body["id"])
    token, _ = auth_cookie(response)
    assert token and token not in response.text

    stored = db_session.scalars(select(User).where(User.email == EMAIL)).one()
    assert stored.password_hash.startswith("$argon2id$")
    assert PASSWORD not in stored.password_hash


def test_register_logs_the_user_in(client: TestClient) -> None:
    register(client)

    response = client.get("/api/auth/me")

    assert response.status_code == 200
    assert response.json()["email"] == EMAIL


def test_register_normalises_email(client: TestClient, db_session: Session) -> None:
    response = register(client, email="  Ada.Lovelace@Example.COM ")

    assert response.status_code == 201
    assert response.json()["email"] == "ada.lovelace@example.com"
    assert db_session.scalars(select(User.email)).all() == ["ada.lovelace@example.com"]


@pytest.mark.parametrize("duplicate", [EMAIL, "ADA@EXAMPLE.COM", " Ada@Example.com "])
def test_register_rejects_duplicate_email_case_insensitively(
    client: TestClient, duplicate: str
) -> None:
    assert register(client).status_code == 201
    client.cookies.clear()

    response = register(client, email=duplicate, password="another password")

    assert response.status_code == 409
    assert response.json() == {"detail": "Email already registered"}
    assert set_cookie_headers(response) == []


@pytest.mark.parametrize(
    ("email", "password"),
    [
        ("not-an-email", PASSWORD),
        ("", PASSWORD),
        (EMAIL, "short7!"),  # 7 characters
        (EMAIL, "x" * 129),
        (EMAIL, ""),
    ],
)
def test_register_validates_input(client: TestClient, email: str, password: str) -> None:
    response = register(client, email=email, password=password)

    assert response.status_code == 422
    assert set_cookie_headers(response) == []


def test_validation_errors_never_echo_the_submitted_password(client: TestClient) -> None:
    valid_password = "Tr0ub4dor&3"  # rejected only because the email is invalid
    short_password = "s3cr3t!"  # rejected for its length

    responses = [
        register(client, email="not-an-email", password=valid_password),
        register(client, email=EMAIL, password=short_password),
    ]

    for response in responses:
        assert response.status_code == 422
        assert valid_password not in response.text and short_password not in response.text
        for error in response.json()["detail"]:
            assert set(error) == {"loc", "msg", "type"}


def test_password_boundaries_are_inclusive(client: TestClient) -> None:
    assert register(client, email="eight@example.com", password="x" * 8).status_code == 201
    assert register(client, email="max@example.com", password="y" * 128).status_code == 201


# ---- Login ------------------------------------------------------------------------------------


def test_login_succeeds_and_sets_cookie(client: TestClient) -> None:
    register(client)
    client.cookies.clear()

    response = login(client)

    assert response.status_code == 200
    assert set(response.json()) == {"id", "email", "createdAt"}
    token, _ = auth_cookie(response)
    assert token not in response.text
    assert client.get("/api/auth/me").json()["email"] == EMAIL


def test_login_returns_the_same_user_representation_as_register_and_me(
    client: TestClient,
) -> None:
    registered = register(client).json()
    client.cookies.clear()

    response = login(client)

    assert response.status_code == 200
    assert response.json() == registered  # id, email and createdAt, values unchanged
    assert client.get("/api/auth/me").json() == registered  # the cookie names the same user


def test_login_email_is_case_insensitive(client: TestClient) -> None:
    register(client)
    client.cookies.clear()

    assert login(client, email="  ADA@Example.Com").status_code == 200


def test_wrong_password_and_unknown_user_get_the_same_401(client: TestClient) -> None:
    register(client)
    client.cookies.clear()

    wrong_password = login(client, password="wrong password!")
    unknown_user = login(client, email="nobody@example.com")

    for response in (wrong_password, unknown_user):
        assert response.status_code == 401
        assert response.json() == {"detail": "Invalid email or password"}
        assert set_cookie_headers(response) == []
    assert wrong_password.headers.get("content-length") == unknown_user.headers.get(
        "content-length"
    )


def test_passwords_and_tokens_are_not_logged(
    client: TestClient, caplog: pytest.LogCaptureFixture
) -> None:
    caplog.set_level(logging.DEBUG)

    token, _ = auth_cookie(register(client))
    login(client)
    login(client, password="wrong password!")

    assert PASSWORD not in caplog.text
    assert "wrong password!" not in caplog.text
    assert token not in caplog.text


# ---- Logout -----------------------------------------------------------------------------------


def test_logout_clears_cookie_with_matching_attributes(client: TestClient) -> None:
    _, set_attrs = auth_cookie(register(client))

    response = post(client, "/api/auth/logout")

    assert response.status_code == 204
    value, clear_attrs = auth_cookie(response)
    assert value in ("", '""')
    assert clear_attrs["max-age"] == "0"
    for attribute in ("path", "samesite", "httponly"):
        assert clear_attrs[attribute] == set_attrs[attribute]
    assert ("secure" in clear_attrs) == ("secure" in set_attrs)
    assert client.get("/api/auth/me").status_code == 401


def test_logout_is_idempotent_without_a_session(client: TestClient) -> None:
    response = post(client, "/api/auth/logout")

    assert response.status_code == 204
    auth_cookie(response)  # still sends the clearing cookie


# ---- /me --------------------------------------------------------------------------------------


def test_me_requires_authentication(client: TestClient) -> None:
    response = client.get("/api/auth/me")

    assert response.status_code == 401
    assert response.json() == {"detail": "Not authenticated"}


def test_me_returns_current_user(client: TestClient) -> None:
    registered = register(client).json()

    response = client.get("/api/auth/me")

    assert response.status_code == 200
    assert response.json() == registered


def test_me_rejects_garbage_cookie(client: TestClient) -> None:
    client.cookies.set(AUTH_COOKIE, "not-a-jwt", domain="testserver.local", path="/api")

    assert client.get("/api/auth/me").status_code == 401


# ---- Cookie attributes ------------------------------------------------------------------------


def test_cookie_attributes_in_development(client: TestClient) -> None:
    _, attrs = auth_cookie(register(client))

    assert "httponly" in attrs
    assert attrs["samesite"].lower() == "strict"
    assert attrs["path"] == "/api"
    assert attrs["max-age"] == "86400"
    assert "secure" not in attrs


def test_cookie_attributes_in_production(production_client: TestClient) -> None:
    _, set_attrs = auth_cookie(register(production_client))
    _, clear_attrs = auth_cookie(post(production_client, "/api/auth/logout"))

    for attrs in (set_attrs, clear_attrs):
        assert "secure" in attrs
        assert "httponly" in attrs
        assert attrs["samesite"].lower() == "strict"
        assert attrs["path"] == "/api"


def test_production_session_works_over_https(production_client: TestClient) -> None:
    register(production_client)

    assert production_client.get("/api/auth/me").status_code == 200


# ---- Origin validation ------------------------------------------------------------------------


@pytest.mark.parametrize("path", ["/api/auth/register", "/api/auth/login", "/api/auth/logout"])
@pytest.mark.parametrize("origin", [None, "https://evil.example.com", "http://localhost:5174"])
def test_auth_posts_require_allowed_origin(
    client: TestClient, db_session: Session, path: str, origin: str | None
) -> None:
    headers = {"Origin": origin} if origin else {}

    response = client.post(path, json={"email": EMAIL, "password": PASSWORD}, headers=headers)

    assert response.status_code == 403
    assert response.json() == {"detail": "Origin not allowed"}
    assert set_cookie_headers(response) == []
    assert db_session.scalars(select(User)).all() == []
