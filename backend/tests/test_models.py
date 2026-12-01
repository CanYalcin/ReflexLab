import uuid

import pytest
from alembic import command
from alembic.autogenerate import compare_metadata
from alembic.migration import MigrationContext
from sqlalchemy import Engine, inspect, select, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.db import Base
from app.models import ReactionAttempt, TestSession, User
from tests.conftest import alembic_config

HEAD_REVISION = "0003"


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
            assert (
                connection.scalar(text("select version_num from alembic_version")) == HEAD_REVISION
            )
        finally:
            transaction.rollback()


# ---- Sessions and attempts (M4) ---------------------------------------------------------------


def make_user(db_session: Session, email: str = "ada@example.com") -> User:
    user = User(email=email, password_hash="$argon2id$fake")
    db_session.add(user)
    db_session.flush()
    return user


def make_session(db_session: Session, user: User, **attempt_overrides) -> TestSession:
    attempt = {"attempt_index": 1, "outcome": "valid", "reaction_ms": 241, "delay_ms": 2310}
    attempt.update(attempt_overrides)
    session = TestSession(
        id=uuid.uuid4(),
        user_id=user.id,
        schema_version=1,
        attempts=[ReactionAttempt(**attempt)],
    )
    db_session.add(session)
    db_session.flush()
    return session


def test_session_keeps_client_id_and_gets_server_timestamp(db_session: Session) -> None:
    session = make_session(db_session, make_user(db_session))

    assert session.created_at is not None
    assert session.created_at.tzinfo is not None
    assert [a.attempt_index for a in session.attempts] == [1]


@pytest.mark.parametrize(
    ("overrides", "constraint"),
    [
        ({"outcome": "great"}, "ck_reaction_attempts_outcome"),
        ({"outcome": "valid", "reaction_ms": None}, "ck_reaction_attempts_reaction_ms_presence"),
        (
            {"outcome": "false_start", "reaction_ms": 150},
            "ck_reaction_attempts_reaction_ms_presence",
        ),
        ({"outcome": "timeout", "reaction_ms": 2100}, "ck_reaction_attempts_reaction_ms_presence"),
    ],
)
def test_database_enforces_attempt_structure(
    db_session: Session, overrides: dict, constraint: str
) -> None:
    with pytest.raises(IntegrityError, match=constraint):
        make_session(db_session, make_user(db_session), **overrides)


def test_attempt_index_is_unique_per_session(db_session: Session) -> None:
    session = make_session(db_session, make_user(db_session))
    session.attempts.append(
        ReactionAttempt(attempt_index=1, outcome="timeout", reaction_ms=None, delay_ms=1000)
    )

    with pytest.raises(IntegrityError, match="uq_reaction_attempts_session_id_attempt_index"):
        db_session.flush()


def test_session_id_is_unique(db_session: Session) -> None:
    user = make_user(db_session)
    session = make_session(db_session, user)
    db_session.expunge_all()
    db_session.add(TestSession(id=session.id, user_id=user.id, schema_version=1))

    with pytest.raises(IntegrityError, match="pk_test_sessions"):
        db_session.flush()


def test_deleting_a_session_cascades_to_its_attempts(db_session: Session) -> None:
    session = make_session(db_session, make_user(db_session))
    db_session.execute(text("DELETE FROM test_sessions WHERE id = :id"), {"id": session.id})

    assert db_session.scalars(select(ReactionAttempt)).all() == []


def test_sessions_migration_downgrades_and_upgrades(engine: Engine) -> None:
    """Round-trip 0003 inside a rolled-back transaction."""
    with engine.connect() as connection:
        transaction = connection.begin()
        try:
            config = alembic_config(connection)

            command.downgrade(config, "0002")
            tables = inspect(connection).get_table_names()
            assert "test_sessions" not in tables
            assert "reaction_attempts" not in tables
            assert "users" in tables

            command.upgrade(config, "head")
            inspector = inspect(connection)
            assert {"test_sessions", "reaction_attempts"} <= set(inspector.get_table_names())
            checks = {c["name"] for c in inspector.get_check_constraints("reaction_attempts")}
            assert checks == {
                "ck_reaction_attempts_outcome",
                "ck_reaction_attempts_reaction_ms_presence",
            }
            indexes = {i["name"] for i in inspector.get_indexes("test_sessions")}
            assert "ix_test_sessions_user_id_created_at" in indexes
        finally:
            transaction.rollback()
