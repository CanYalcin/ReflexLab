import pytest
from alembic import command
from alembic.autogenerate import compare_metadata
from alembic.migration import MigrationContext
from sqlalchemy import Engine, inspect, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.db import Base
from app.models import User
from tests.conftest import alembic_config


def test_user_gets_server_side_id_and_timestamp(db_session: Session) -> None:
    user = User(email="ada@example.com", password_hash="$argon2id$fake")
    db_session.add(user)
    db_session.flush()

    assert user.id is not None
    assert user.created_at is not None
    assert user.created_at.tzinfo is not None


def test_email_is_unique(db_session: Session) -> None:
    db_session.add(User(email="ada@example.com", password_hash="h"))
    db_session.flush()
    db_session.add(User(email="ada@example.com", password_hash="h"))

    with pytest.raises(IntegrityError, match="uq_users_email"):
        db_session.flush()


@pytest.mark.parametrize("email", ["Ada@example.com", " ada@example.com", "ada@example.com "])
def test_database_rejects_non_normalised_email(db_session: Session, email: str) -> None:
    db_session.add(User(email=email, password_hash="h"))

    with pytest.raises(IntegrityError, match="ck_users_email_normalized"):
        db_session.flush()


def test_repr_never_contains_the_password_hash() -> None:
    assert "secret-hash" not in repr(User(email="ada@example.com", password_hash="secret-hash"))


def test_models_match_migrations(engine: Engine) -> None:
    """Autogenerate finds no difference between the models and the migrated schema."""
    with engine.connect() as connection:
        diff = compare_metadata(MigrationContext.configure(connection), Base.metadata)

    assert diff == []


def test_users_migration_downgrades_and_upgrades(engine: Engine) -> None:
    """Round-trip 0002 inside a rolled-back transaction (PostgreSQL has transactional DDL)."""
    with engine.connect() as connection:
        transaction = connection.begin()
        try:
            config = alembic_config(connection)

            command.downgrade(config, "0001")
            assert "users" not in inspect(connection).get_table_names()
            assert connection.scalar(text("select version_num from alembic_version")) == "0001"

            command.upgrade(config, "head")
            assert "users" in inspect(connection).get_table_names()
            constraints = {c["name"] for c in inspect(connection).get_check_constraints("users")}
            assert "ck_users_email_normalized" in constraints
            assert connection.scalar(text("select version_num from alembic_version")) == "0002"
        finally:
            transaction.rollback()
