import uuid
from collections.abc import Iterable
from datetime import UTC, datetime, timedelta
from functools import lru_cache
from typing import Annotated

import jwt
from fastapi import Depends, HTTPException, Request, Response, status
from pwdlib import PasswordHash
from pwdlib.hashers.argon2 import Argon2Hasher
from sqlalchemy.orm import Session
from starlette.datastructures import Headers
from starlette.responses import JSONResponse
from starlette.types import ASGIApp, Receive, Scope, Send

from app.config import Settings
from app.db import get_db
from app.models import User

# ---- Origin validation ------------------------------------------------------------------------

STATE_CHANGING_METHODS = frozenset({"POST", "PUT", "PATCH", "DELETE"})


class OriginCheckMiddleware:
    """Reject state-changing requests whose Origin header is not explicitly allowed.

    Defence in depth on top of SameSite=Strict cookies. SameSite is evaluated per *site*
    (registrable domain), so a sibling subdomain of the portfolio domain would count as
    same-site; an exact Origin match closes that gap. A missing Origin header is rejected
    as well: browsers always send it on these methods, and other clients must set it.

    Implemented as pure ASGI middleware, so the check runs before routing and body parsing.
    """

    def __init__(self, app: ASGIApp, allowed_origins: Iterable[str]) -> None:
        self.app = app
        self.allowed_origins = frozenset(allowed_origins)

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] == "http" and scope["method"] in STATE_CHANGING_METHODS:
            origin = Headers(scope=scope).get("origin")
            if origin not in self.allowed_origins:
                response = JSONResponse({"detail": "Origin not allowed"}, status_code=403)
                await response(scope, receive, send)
                return
        await self.app(scope, receive, send)


# ---- Passwords (Argon2id) ---------------------------------------------------------------------

_password_hash = PasswordHash((Argon2Hasher(),))


def hash_password(password: str) -> str:
    return _password_hash.hash(password)


def verify_password(password: str, password_hash: str) -> bool:
    return _password_hash.verify(password, password_hash)


@lru_cache(maxsize=1)
def _dummy_hash() -> str:
    return _password_hash.hash("timing-equalisation-dummy-password")


def verify_against_dummy(password: str) -> None:
    """Spend the same Argon2 work when the user does not exist, so response timing does not
    reveal which emails are registered."""
    _password_hash.verify(password, _dummy_hash())


def prepare_password_hashing() -> None:
    """Build the dummy hash at startup, so the first unknown-user login is not slower."""
    _dummy_hash()


# ---- JWT (HS256, fixed) -----------------------------------------------------------------------

JWT_ALGORITHM = "HS256"


def create_access_token(user_id: uuid.UUID, settings: Settings, now: datetime | None = None) -> str:
    issued_at = now or datetime.now(UTC)
    claims = {
        "sub": str(user_id),
        "iat": issued_at,
        "exp": issued_at + timedelta(seconds=settings.jwt_ttl_seconds),
    }
    return jwt.encode(claims, settings.jwt_signing_key, algorithm=JWT_ALGORITHM)


def decode_access_token(token: str, settings: Settings) -> uuid.UUID | None:
    """Return the user id of a valid token, or None.

    Only HS256 is accepted (no algorithm negotiation, so no "none" or key-confusion tokens);
    sub, iat and exp are required and exp is enforced without leeway.
    """
    try:
        claims = jwt.decode(
            token,
            settings.jwt_signing_key,
            algorithms=[JWT_ALGORITHM],
            options={"require": ["sub", "iat", "exp"]},
        )
        return uuid.UUID(claims["sub"])
    except (jwt.InvalidTokenError, ValueError, TypeError):
        return None


# ---- Auth cookie ------------------------------------------------------------------------------

AUTH_COOKIE = "reflexlab_token"
AUTH_COOKIE_PATH = "/api"


def set_auth_cookie(response: Response, token: str, settings: Settings) -> None:
    response.set_cookie(
        AUTH_COOKIE,
        token,
        max_age=settings.jwt_ttl_seconds,
        path=AUTH_COOKIE_PATH,
        secure=settings.cookie_secure,
        httponly=True,
        samesite="strict",
    )


def clear_auth_cookie(response: Response, settings: Settings) -> None:
    """Expire the cookie. Attributes match set_auth_cookie so browsers replace the same cookie."""
    response.delete_cookie(
        AUTH_COOKIE,
        path=AUTH_COOKIE_PATH,
        secure=settings.cookie_secure,
        httponly=True,
        samesite="strict",
    )


# ---- Dependencies -----------------------------------------------------------------------------


def get_app_settings(request: Request) -> Settings:
    return request.app.state.settings


def current_user(
    request: Request,
    db: Annotated[Session, Depends(get_db)],
    settings: Annotated[Settings, Depends(get_app_settings)],
) -> User:
    """Resolve the authenticated user from the auth cookie, or fail with 401."""
    token = request.cookies.get(AUTH_COOKIE)
    user_id = decode_access_token(token, settings) if token else None
    user = db.get(User, user_id) if user_id else None
    if user is None:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, detail="Not authenticated")
    return user
