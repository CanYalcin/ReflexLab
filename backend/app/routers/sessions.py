import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, selectinload

from app.db import get_db
from app.models import ReactionAttempt, TestSession, User
from app.schemas import AttemptOut, SessionCreate, SessionDetail, SessionPage, SessionSummary
from app.security import current_user
from app.stats import summarize

router = APIRouter(prefix="/sessions", tags=["sessions"])

DbSession = Annotated[Session, Depends(get_db)]
CurrentUser = Annotated[User, Depends(current_user)]

SESSION_PRIMARY_KEY = "pk_test_sessions"
SESSION_NOT_FOUND = "Session not found"


@router.get("", response_model=SessionPage)
def list_sessions(
    user: CurrentUser,
    db: DbSession,
    limit: Annotated[int, Query(ge=1, le=100)] = 20,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> SessionPage:
    """The caller's sessions, newest first. The order is deterministic (`created_at DESC,
    id DESC`), so pages stay stable when two sessions share a timestamp."""
    total = db.scalar(
        select(func.count()).select_from(TestSession).where(TestSession.user_id == user.id)
    )
    sessions = db.scalars(
        select(TestSession)
        .where(TestSession.user_id == user.id)
        .order_by(TestSession.created_at.desc(), TestSession.id.desc())
        .limit(limit)
        .offset(offset)
        .options(selectinload(TestSession.attempts))
    ).all()
    return SessionPage(
        items=[to_summary(s) for s in sessions], total=total or 0, limit=limit, offset=offset
    )


@router.get("/{session_id}", response_model=SessionDetail)
def get_session(session_id: uuid.UUID, user: CurrentUser, db: DbSession) -> SessionDetail:
    """One of the caller's sessions. Another user's session gets exactly the same 404 as a
    missing one, so the two cannot be told apart."""
    session = db.scalars(
        select(TestSession)
        .where(TestSession.id == session_id, TestSession.user_id == user.id)
        .options(selectinload(TestSession.attempts))
    ).one_or_none()
    if session is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail=SESSION_NOT_FOUND)
    return to_detail(session)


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


def _ordered_attempts(session: TestSession) -> list[ReactionAttempt]:
    return sorted(session.attempts, key=lambda a: a.attempt_index)


def to_summary(session: TestSession) -> SessionSummary:
    """Per-session summary from the stored attempts (never stored itself). The list, the detail
    and the statistics' recent sessions all round through `app.stats` the same way."""
    summary = summarize((a.outcome, a.reaction_ms) for a in _ordered_attempts(session))
    return SessionSummary(
        id=session.id,
        created_at=session.created_at,
        valid_count=summary.valid_count,
        false_start_count=summary.false_start_count,
        timeout_count=summary.timeout_count,
        best_ms=summary.best_ms,
        average_ms=summary.average_ms,
    )


def to_detail(session: TestSession) -> SessionDetail:
    return SessionDetail(
        **to_summary(session).model_dump(),
        schema_version=session.schema_version,
        attempts=[
            AttemptOut(
                index=a.attempt_index,
                outcome=a.outcome,
                reaction_ms=a.reaction_ms,
                delay_ms=a.delay_ms,
            )
            for a in _ordered_attempts(session)
        ],
    )
