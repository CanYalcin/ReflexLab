import base64
import json
import uuid
import warnings
from datetime import UTC, datetime, timedelta

import jwt
import pytest
from fastapi.testclient import TestClient

from app.config import Settings
from app.security import (
    AUTH_COOKIE,
    JWT_ALGORITHM,
    create_access_token,
    decode_access_token,
    hash_password,
    verify_password,
)
from tests.conftest import TEST_JWT_SECRET, post

# ---- Password hashing -------------------------------------------------------------------------


def test_hash_is_argon2id_salted_and_never_the_plaintext() -> None:
    first = hash_password("correct horse battery")
    second = hash_password("correct horse battery")

    assert first.startswith("$argon2id$")
    assert "correct horse battery" not in first
    assert first != second  # random salt


def test_verify_password() -> None:
    stored = hash_password("correct horse battery")

    assert verify_password("correct horse battery", stored)
    assert not verify_password("correct horse battery!", stored)
    assert not verify_password("", stored)


# ---- Token creation and decoding --------------------------------------------------------------


def test_token_round_trip_and_claims(settings: Settings) -> None:
    user_id = uuid.uuid4()
    now = datetime(2026, 12, 1, 12, 0, tzinfo=UTC)

    token = create_access_token(user_id, settings, now=now)
    header = jwt.get_unverified_header(token)
    claims = jwt.decode(token, TEST_JWT_SECRET, algorithms=["HS256"], options={"verify_exp": False})

    assert header["alg"] == "HS256"
    assert claims == {
        "sub": str(user_id),
        "iat": int(now.timestamp()),
        "exp": int(now.timestamp()) + 86_400,
    }
    assert decode_access_token(create_access_token(user_id, settings), settings) == user_id


def set_session_cookie(client: TestClient, token: str) -> None:
    """Replace whatever session cookie the client holds with `token`."""
    client.cookies.clear()
    client.cookies.set(AUTH_COOKIE, token, domain="testserver.local", path="/api")


def _hs512(claims: dict) -> str:
    # PyJWT warns that this key is short for SHA-512; irrelevant here, the algorithm is the point.
    with warnings.catch_warnings():
        warnings.filterwarnings("ignore", message="The HMAC key is")
        return jwt.encode(claims, TEST_JWT_SECRET, algorithm="HS512")


def _b64(data: dict) -> str:
    return base64.urlsafe_b64encode(json.dumps(data).encode()).rstrip(b"=").decode()


def _claims(**overrides) -> dict:
    now = datetime.now(UTC)
    claims = {"sub": str(uuid.uuid4()), "iat": now, "exp": now + timedelta(hours=1)}
    claims.update(overrides)
    return {key: value for key, value in claims.items() if value is not None}


def _rejected_tokens(settings: Settings) -> dict[str, str]:
    valid = create_access_token(uuid.uuid4(), settings)
    header, payload, signature = valid.split(".")
    other_payload = _b64(
        {**jwt.decode(valid, options={"verify_signature": False}), "sub": str(uuid.uuid4())}
    )
    flipped = signature[:-2] + ("AA" if signature[-2:] != "AA" else "BB")
    expired_at = datetime.now(UTC) - timedelta(seconds=settings.jwt_ttl_seconds + 1)
    return {
        "expired": create_access_token(uuid.uuid4(), settings, now=expired_at),
        "tampered payload": f"{header}.{other_payload}.{signature}",
        "tampered signature": f"{header}.{payload}.{flipped}",
        "other secret": jwt.encode(
            _claims(), "a-different-secret-of-sufficient-length!", algorithm="HS256"
        ),
        "alg none": f"{_b64({'alg': 'none', 'typ': 'JWT'})}.{payload}.",
        "HS512 (algorithm not allowed)": _hs512(_claims()),
        "missing exp": jwt.encode(_claims(exp=None), TEST_JWT_SECRET, algorithm=JWT_ALGORITHM),
        "missing sub": jwt.encode(_claims(sub=None), TEST_JWT_SECRET, algorithm=JWT_ALGORITHM),
        "missing iat": jwt.encode(_claims(iat=None), TEST_JWT_SECRET, algorithm=JWT_ALGORITHM),
        "sub not a uuid": jwt.encode(
            _claims(sub="admin"), TEST_JWT_SECRET, algorithm=JWT_ALGORITHM
        ),
        "garbage": "not.a.jwt",
        "empty": "",
    }


@pytest.mark.parametrize(
    "case",
    [
        "expired",
        "tampered payload",
        "tampered signature",
        "other secret",
        "alg none",
        "HS512 (algorithm not allowed)",
        "missing exp",
        "missing sub",
        "missing iat",
        "sub not a uuid",
        "garbage",
        "empty",
    ],
)
def test_invalid_tokens_are_rejected(settings: Settings, client: TestClient, case: str) -> None:
    token = _rejected_tokens(settings)[case]

    assert decode_access_token(token, settings) is None
    set_session_cookie(client, token)
    assert client.get("/api/auth/me").status_code == 401


def test_valid_token_for_a_user_that_does_not_exist_is_rejected(
    settings: Settings, client: TestClient
) -> None:
    set_session_cookie(client, create_access_token(uuid.uuid4(), settings))

    assert client.get("/api/auth/me").status_code == 401


def test_session_token_expires(settings: Settings, client: TestClient) -> None:
    user_id = post(
        client, "/api/auth/register", {"email": "exp@example.com", "password": "long enough"}
    ).json()["id"]
    expired_at = datetime.now(UTC) - timedelta(seconds=settings.jwt_ttl_seconds + 1)
    assert client.get("/api/auth/me").status_code == 200  # the registration session works

    set_session_cookie(client, create_access_token(uuid.UUID(user_id), settings, now=expired_at))

    assert client.get("/api/auth/me").status_code == 401
