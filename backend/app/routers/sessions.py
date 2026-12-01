from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Response, status
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.db import get_db
from app.models import ReactionAttempt, TestSession, User
from app.schemas import AttemptOut, SessionCreate, SessionDetail
from app.security import current_user
from app.stats import summarize

router = APIRouter(prefix="/sessions", tags=["sessions"])

DbSession = Annotated[Session, Depends(get_db)]
CurrentUser = Annotated[User, Depends(current_user)]

SESSION_PRIMARY_KEY = "pk_test_sessions"


@router.post("", status_code=status.HTTP_201_CREATED, response_model=SessionDetail)
def create_session(
    body: SessionCreate, response: Response, user: CurrentUser, db: DbSession
) -> SessionDetail:
    """Save a completed session for the authenticated user. Idempotent per session id (D7).

    The insert is always attempted. A primary-key conflict means the id already exists, either
    from an earlier attempt of the same submission or from a concurrent request with the same id
    (PostgreSQL makes the second inserter wait for the first to commit). Either way the stored
    row decides: the same owner gets it back unchanged with 200, anyone else gets 409.
    """
    user_id = user.id  # read before a rollback expires the instance
    session = TestSession(
        id=body.id,
        user_id=user_id,
        schema_version=body.schema_version,
        attempts=[
            ReactionAttempt(
                attempt_index=a.index,
                outcome=a.outcome,
                reaction_ms=a.reaction_ms,
                delay_ms=a.delay_ms,
            )
            for a in body.attempts
        ],
    )
    db.add(session)
    try:
        db.commit()
    except IntegrityError as error:
        db.rollback()
        constraint = getattr(getattr(error.orig, "diag", None), "constraint_name", None)
        if constraint != SESSION_PRIMARY_KEY:
            raise
        stored = db.get(TestSession, body.id)
        if stored is None:  # cannot happen in the MVP: nothing deletes sessions
            raise
        if stored.user_id != user_id:
            raise HTTPException(status.HTTP_409_CONFLICT, detail="Session id conflict") from None
        response.status_code = status.HTTP_200_OK
        return to_detail(stored)
    return to_detail(session)


def to_detail(session: TestSession) -> SessionDetail:
    attempts = sorted(session.attempts, key=lambda a: a.attempt_index)
    summary = summarize((a.outcome, a.reaction_ms) for a in attempts)
    return SessionDetail(
        id=session.id,
        created_at=session.created_at,
        valid_count=summary.valid_count,
        false_start_count=summary.false_start_count,
        timeout_count=summary.timeout_count,
        best_ms=summary.best_ms,
        average_ms=summary.average_ms,
        schema_version=session.schema_version,
        attempts=[
            AttemptOut(
                index=a.attempt_index,
                outcome=a.outcome,
                reaction_ms=a.reaction_ms,
                delay_ms=a.delay_ms,
            )
            for a in attempts
        ],
    )
