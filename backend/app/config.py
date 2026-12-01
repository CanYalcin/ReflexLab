from functools import lru_cache
from typing import Annotated

from pydantic import field_validator
from pydantic_settings import BaseSettings, NoDecode, SettingsConfigDict


class Settings(BaseSettings):
    """Application settings, read from environment variables.

    Defaults target local development (docker compose Postgres, Vite dev server on :5173).
    Production sets every value explicitly through the environment.
    """

    model_config = SettingsConfigDict(frozen=True)

    database_url: str = "postgresql+psycopg://reflexlab:reflexlab@127.0.0.1:5432/reflexlab"

    # Comma-separated in the environment, e.g. ALLOWED_ORIGINS="https://a.example,https://b.example".
    # An empty value rejects every state-changing request (fails closed).
    allowed_origins: Annotated[tuple[str, ...], NoDecode] = ("http://localhost:5173",)

    @field_validator("allowed_origins", mode="before")
    @classmethod
    def _split_comma_separated(cls, value: object) -> object:
        if isinstance(value, str):
            return tuple(origin.strip() for origin in value.split(",") if origin.strip())
        return value


@lru_cache
def get_settings() -> Settings:
    return Settings()
