import logging
import secrets
from functools import lru_cache
from typing import Annotated, Literal

from pydantic import Field, SecretStr, field_validator, model_validator
from pydantic_settings import BaseSettings, NoDecode, SettingsConfigDict

logger = logging.getLogger(__name__)

MIN_JWT_SECRET_LENGTH = 32


class Settings(BaseSettings):
    """Application settings, read from environment variables.

    Defaults target local development (docker compose Postgres, Vite dev server on :5173).
    Production (APP_ENV=production) must set the security settings explicitly; see the validator.
    """

    model_config = SettingsConfigDict(frozen=True)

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

    @field_validator("allowed_origins", mode="before")
    @classmethod
    def _split_comma_separated(cls, value: object) -> object:
        if isinstance(value, str):
            return tuple(origin.strip() for origin in value.split(",") if origin.strip())
        return value

    @field_validator("jwt_secret", mode="before")
    @classmethod
    def _empty_secret_is_unset(cls, value: object) -> object:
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


@lru_cache
def get_settings() -> Settings:
    return Settings()
