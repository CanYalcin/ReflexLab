from collections.abc import Iterator

from fastapi import Request
from sqlalchemy import Engine, MetaData, create_engine
from sqlalchemy.orm import DeclarativeBase, Session

# Deterministic constraint names, so Alembic migrations stay stable and readable.
NAMING_CONVENTION = {
    "ix": "ix_%(table_name)s_%(column_0_N_name)s",
    "uq": "uq_%(table_name)s_%(column_0_N_name)s",
    "ck": "ck_%(table_name)s_%(constraint_name)s",
    "fk": "fk_%(table_name)s_%(column_0_name)s_%(referred_table_name)s",
    "pk": "pk_%(table_name)s",
}


class Base(DeclarativeBase):
    """Declarative base for all ORM models. Models are added from M2 onwards."""

    metadata = MetaData(naming_convention=NAMING_CONVENTION)


def create_db_engine(database_url: str, connect_timeout_seconds: int = 10) -> Engine:
    """Engine with a pre-ping on checkout and a bounded connect time.

    pool_pre_ping replaces connections that the server closed while idle (Neon closes them when
    its compute scales to zero); it pings only when a connection is taken from the pool, so it
    never keeps the database awake. connect_timeout goes to psycopg (libpq) through connect_args,
    where it takes precedence over a value in the URL.
    """
    return create_engine(
        database_url,
        pool_pre_ping=True,
        connect_args={"connect_timeout": connect_timeout_seconds},
    )


def get_db(request: Request) -> Iterator[Session]:
    """FastAPI dependency: one session per request, bound to the app's engine."""
    with Session(request.app.state.engine) as session:
        yield session
