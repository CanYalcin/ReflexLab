import hmac
import ipaddress
import uuid
from collections.abc import Callable, Iterable, Iterator
from contextlib import contextmanager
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
from app.limits import ConcurrencyLimiter, SlidingWindowRateLimiter, SlotUnavailable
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


# ---- Proxy secret (D26) -----------------------------------------------------------------------

PROXY_SECRET_HEADER = b"x-reflexlab-proxy-secret"
CLIENT_IP_HEADER = "x-reflexlab-client-ip"
LIVENESS_PATH = "/api/health/live"


class ProxySecretMiddleware:
    """Only requests that come through the Cloudflare Pages Function reach the API (D26).

    When a secret is configured (always in production), every HTTP request must carry exactly one
    X-ReflexLab-Proxy-Secret header with that value; the only exception is GET /api/health/live,
    which Render's health check calls directly. The comparison is constant-time, the response is
    the same for a missing, wrong or duplicated header, and the header is removed from the request
    before the application sees it, so nothing downstream can log it. Without a secret (local
    development) the middleware does nothing.
    """

    def __init__(self, app: ASGIApp, secret: str | None) -> None:
        self.app = app
        self.secret = secret.encode() if secret else None

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if self.secret is not None and scope["type"] == "http":
            is_liveness = scope["method"] == "GET" and scope["path"] == LIVENESS_PATH
            supplied = [value for name, value in scope["headers"] if name == PROXY_SECRET_HEADER]
            authorised = len(supplied) == 1 and hmac.compare_digest(supplied[0], self.secret)
            if not (authorised or is_liveness):
                response = JSONResponse({"detail": "Forbidden"}, status_code=403)
                await response(scope, receive, send)
                return
            if supplied:
                headers = [(n, v) for n, v in scope["headers"] if n != PROXY_SECRET_HEADER]
                scope = {**scope, "headers": headers}
        await self.app(scope, receive, send)


def client_ip_key(request: Request) -> str:
    """The client address used for rate limiting.

    Behind the proxy (a proxy secret is configured, so ProxySecretMiddleware has already verified
    the request), the address comes from X-ReflexLab-Client-IP, which the Pages Function sets from
    Cloudflare's own connection data. It must be a valid IP address; IPv6 addresses are grouped by
    their /64 prefix, the usual allocation for one subscriber. X-Forwarded-For, X-Real-IP and any
    other forwarded header are never trusted. Without a proxy secret (local development), the
    socket peer address is used.
    """
    settings: Settings = request.app.state.settings
    if settings.proxy_auth_secret is None:
        return request.client.host if request.client else "unknown"
    raw = request.headers.get(CLIENT_IP_HEADER, "").strip()
    try:
        address = ipaddress.ip_address(raw)
    except ValueError:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, detail="Bad request") from None
    if isinstance(address, ipaddress.IPv6Address):
        if address.ipv4_mapped is not None:
            return str(address.ipv4_mapped)
        return str(ipaddress.IPv6Network((address, 64), strict=False))
    return str(address)


# ---- Rate limiting (login, registration) ------------------------------------------------------

TOO_MANY_ATTEMPTS = "Too many attempts. Try again later."


def build_rate_limiters(settings: Settings) -> dict[str, SlidingWindowRateLimiter]:
    return {
        "login": SlidingWindowRateLimiter(
            settings.login_rate_limit_attempts, settings.login_rate_limit_window_seconds
        ),
        "register": SlidingWindowRateLimiter(
            settings.register_rate_limit_attempts, settings.register_rate_limit_window_seconds
        ),
    }


def rate_limited(name: str) -> Callable[[Request], None]:
    """Dependency: count an attempt for the client and reject with 429 over the limit.

    Every attempt counts, successful or not, and the check runs before any password hashing, so
    a rejected request costs almost nothing. The response is the same whether or not the account
    exists.
    """

    def dependency(request: Request) -> None:
        limiter: SlidingWindowRateLimiter = request.app.state.rate_limiters[name]
        retry_after = limiter.hit(client_ip_key(request))
        if retry_after is not None:
            raise HTTPException(
                status.HTTP_429_TOO_MANY_REQUESTS,
                detail=TOO_MANY_ATTEMPTS,
                headers={"Retry-After": str(retry_after)},
            )

    return dependency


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


SERVICE_BUSY = "The service is busy. Try again in a moment."
SERVICE_BUSY_RETRY_AFTER_SECONDS = 5


class PasswordHashing:
    """Argon2 operations with bounded concurrency.

    Each hash or verification needs 64 MiB and runs truly in parallel (argon2-cffi releases the
    GIL), so on a 512 MB instance a burst of logins could exhaust memory. A request that waits too
    long for a slot gets 503 with Retry-After instead of queueing without bound. The Argon2
    parameters themselves are unchanged.
    """

    def __init__(self, limiter: ConcurrencyLimiter) -> None:
        self.limiter = limiter

    @contextmanager
    def _slot(self) -> Iterator[None]:
        try:
            with self.limiter.slot():
                yield
        except SlotUnavailable:
            raise HTTPException(
                status.HTTP_503_SERVICE_UNAVAILABLE,
                detail=SERVICE_BUSY,
                headers={"Retry-After": str(SERVICE_BUSY_RETRY_AFTER_SECONDS)},
            ) from None

    def hash(self, password: str) -> str:
        with self._slot():
            return hash_password(password)

    def verify(self, password: str, password_hash: str) -> bool:
        with self._slot():
            return verify_password(password, password_hash)

    def verify_against_dummy(self, password: str) -> None:
        with self._slot():
            verify_against_dummy(password)


def build_password_hashing(settings: Settings) -> PasswordHashing:
    return PasswordHashing(
        ConcurrencyLimiter(settings.password_hash_concurrency, settings.password_hash_wait_seconds)
    )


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


def get_password_hashing(request: Request) -> PasswordHashing:
    return request.app.state.password_hashing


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
