"""Test sessions and reaction attempts (M4).

The client generates the session id (idempotency key, D7). Outcomes use text + CHECK instead of
a native enum (D8). Only structural invariants live in the database; rule ranges are validated by
the API per schema version (D9).

Revision ID: 0003
Revises: 0002
Create Date: 2026-12-01
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0003"
down_revision: str | Sequence[str] | None = "0002"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "test_sessions",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("schema_version", sa.SmallInteger(), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(
            ["user_id"],
            ["users.id"],
            name=op.f("fk_test_sessions_user_id_users"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_test_sessions")),
    )
    op.create_index(
        "ix_test_sessions_user_id_created_at",
        "test_sessions",
        ["user_id", sa.text("created_at DESC")],
    )
    op.create_table(
        "reaction_attempts",
        sa.Column("id", sa.BigInteger(), sa.Identity(always=True), nullable=False),
        sa.Column("session_id", sa.Uuid(), nullable=False),
        sa.Column("attempt_index", sa.SmallInteger(), nullable=False),
        sa.Column("outcome", sa.Text(), nullable=False),
        sa.Column("reaction_ms", sa.Integer(), nullable=True),
        sa.Column("delay_ms", sa.Integer(), nullable=False),
        sa.CheckConstraint(
            "outcome IN ('valid', 'false_start', 'timeout')",
            name=op.f("ck_reaction_attempts_outcome"),
        ),
        sa.CheckConstraint(
            "(outcome = 'valid') = (reaction_ms IS NOT NULL)",
            name=op.f("ck_reaction_attempts_reaction_ms_presence"),
        ),
        sa.ForeignKeyConstraint(
            ["session_id"],
            ["test_sessions.id"],
            name=op.f("fk_reaction_attempts_session_id_test_sessions"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_reaction_attempts")),
        sa.UniqueConstraint(
            "session_id",
            "attempt_index",
            name=op.f("uq_reaction_attempts_session_id_attempt_index"),
        ),
    )


def downgrade() -> None:
    op.drop_table("reaction_attempts")
    op.drop_index("ix_test_sessions_user_id_created_at", table_name="test_sessions")
    op.drop_table("test_sessions")
