import logging
import secrets
from functools import lru_cache
from typing import Annotated, Literal

from pydantic import Field, SecretStr, field_validator, model_validator
from pydantic_settings import BaseSettings, NoDecode, SettingsConfigDict

logger = logging.getLogger(__name__)

MIN_JWT_SECRET_LENGTH = 32
MIN_PROXY_SECRET_LENGTH = 32


class Settings(BaseSettings):
    """Application settings, read from environment variables.

    Defaults target local development (docker compose Postgres, Vite dev server on :5173).
    Production (APP_ENV=production) must set the security settings explicitly; see the validator.
    """

    # hide_input_in_errors: a ValidationError's str() and repr() (tracebacks, log records, the
    # startup failure on Render) must not echo the raw environment values, which include
    # JWT_SECRET, PROXY_AUTH_SECRET and the DATABASE_URL password. The messages stay. The raw
    # input is still available through ValidationError.errors() and .json(): never log those for
    # Settings.
    model_config = SettingsConfigDict(frozen=True, hide_input_in_errors=True)

    app_env: Literal["development", "production"] = "development"

    database_url: str = "postgresql+psycopg://reflexlab:reflexlab@127.0.0.1:5432/reflexlab"

    # Comma-separated in the environment, e.g. ALLOWED_ORIGINS="https://a.example,https://b.example".
    # An empty value rejects every state-changing request (fails closed).
    allowed_origins: Annotated[tuple[str, ...], NoDecode] = ("http://localhost:5173",)

    # HS256 signing key. Required in production (>= 32 characters). There is no hardcoded fallback:
    # in development an unset value becomes a random per-process secret, so tokens do not survive
    # a restart.
    jwt_secret: SecretStr | None = None
    jwt_ttl_seconds: int = Field(default=86_400, gt=0)

    # Secure cookies need HTTPS; off for local HTTP development, enforced on in production.
    cookie_secure: bool = False

    # Swagger UI and the OpenAPI schema (/api/docs, /api/openapi.json). Unset means: on in
    # development, off in production. An explicit value overrides that default.
    api_docs_enabled: bool | None = None

    # psycopg's libpq connect_timeout. Neon recommends 10-15 s, because a suspended compute
    # needs a moment to wake up.
    database_connect_timeout_seconds: int = Field(default=10, gt=0, le=60)

    # At most this many Argon2 hash/verify operations run at once (each needs 64 MiB). A request
    # that waits longer than password_hash_wait_seconds for a slot gets 503 with Retry-After.
    password_hash_concurrency: int = Field(default=2, ge=1, le=16)
    password_hash_wait_seconds: float = Field(default=10.0, gt=0, le=60)

    # Shared secret between the Cloudflare Pages Function and the API (D26). When set, every
    # request except GET /api/health/live must carry it in X-ReflexLab-Proxy-Secret, and the
    # client IP for rate limiting is taken from X-ReflexLab-Client-IP. Required in production;
    # normally unset in local development.
    proxy_auth_secret: SecretStr | None = None

    # Login and registration attempts per client IP within a sliding window (in-memory, per
    # process: suitable for one instance; counts reset on restart).
    login_rate_limit_attempts: int = Field(default=10, ge=1)
    login_rate_limit_window_seconds: int = Field(default=900, ge=1)
    register_rate_limit_attempts: int = Field(default=5, ge=1)
    register_rate_limit_window_seconds: int = Field(default=3600, ge=1)

    @field_validator("allowed_origins", mode="before")
    @classmethod
    def _split_comma_separated(cls, value: object) -> object:
        if isinstance(value, str):
            return tuple(origin.strip() for origin in value.split(",") if origin.strip())
        return value

    @field_validator("jwt_secret", "proxy_auth_secret", "api_docs_enabled", mode="before")
    @classmethod
    def _empty_is_unset(cls, value: object) -> object:
        return None if value == "" else value

    @model_validator(mode="after")
    def _check_security(self) -> "Settings":
        if self.app_env == "production":
            secret = self.jwt_secret.get_secret_value() if self.jwt_secret else ""
            if len(secret) < MIN_JWT_SECRET_LENGTH:
                raise ValueError(
                    f"JWT_SECRET must be set to at least {MIN_JWT_SECRET_LENGTH} characters "
                    "in production"
                )
            if not self.cookie_secure:
                raise ValueError("COOKIE_SECURE must be true in production")
            proxy = self.proxy_auth_secret.get_secret_value() if self.proxy_auth_secret else ""
            if len(proxy) < MIN_PROXY_SECRET_LENGTH:
                raise ValueError(
                    f"PROXY_AUTH_SECRET must be set to at least {MIN_PROXY_SECRET_LENGTH} "
                    "characters in production"
                )
        elif self.jwt_secret is None:
            logger.warning(
                "JWT_SECRET is not set: using a random per-process secret (development only). "
                "Sessions end when the process restarts."
            )
            # The model is frozen; set the generated value directly on the instance.
            self.__dict__["jwt_secret"] = SecretStr(secrets.token_urlsafe(48))
        return self

    @property
    def jwt_signing_key(self) -> str:
        assert self.jwt_secret is not None  # guaranteed by _check_security
        return self.jwt_secret.get_secret_value()

    @property
    def docs_enabled(self) -> bool:
        """The effective API docs setting: explicit value, else on only in development."""
        if self.api_docs_enabled is not None:
            return self.api_docs_enabled
        return self.app_env == "development"


@lru_cache
def get_settings() -> Settings:
    return Settings()
