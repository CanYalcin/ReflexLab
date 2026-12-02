from dataclasses import asdict
from typing import Annotated

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from app.db import get_db
from app.models import User
from app.schemas import Stats
from app.security import current_user
from app.stats import user_stats

router = APIRouter(prefix="/stats", tags=["stats"])


@router.get("/me", response_model=Stats)
def my_stats(
    user: Annotated[User, Depends(current_user)], db: Annotated[Session, Depends(get_db)]
) -> Stats:
    """Statistics over the caller's sessions only, computed when read (contract §4)."""
    return Stats.model_validate(asdict(user_stats(db, user.id)))
