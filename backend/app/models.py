import uuid
from datetime import datetime

from sqlalchemy import CheckConstraint, DateTime, Text, Uuid, func, text
from sqlalchemy.orm import Mapped, mapped_column

from app.db import Base


class User(Base):
    __tablename__ = "users"
    __table_args__ = (
        # Emails are stored normalised; the database enforces it, so the unique constraint is
        # effectively case-insensitive even if a code path forgets to normalise.
        CheckConstraint("email = lower(btrim(email))", name="email_normalized"),
    )
    # Server defaults are read back after INSERT.
    __mapper_args__ = {"eager_defaults": True}

    id: Mapped[uuid.UUID] = mapped_column(
        Uuid, primary_key=True, server_default=text("gen_random_uuid()")
    )
    email: Mapped[str] = mapped_column(Text, unique=True)
    password_hash: Mapped[str] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())

    def __repr__(self) -> str:  # never include the password hash
        return f"User(id={self.id!s}, email={self.email!r})"
