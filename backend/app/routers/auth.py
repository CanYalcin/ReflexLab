from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Response, status
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.config import Settings
from app.db import get_db
from app.models import User
from app.schemas import Credentials, UserOut
from app.security import (
    clear_auth_cookie,
    create_access_token,
    current_user,
    get_app_settings,
    hash_password,
    set_auth_cookie,
    verify_against_dummy,
    verify_password,
)

router = APIRouter(prefix="/auth", tags=["auth"])

DbSession = Annotated[Session, Depends(get_db)]
AppSettings = Annotated[Settings, Depends(get_app_settings)]

INVALID_CREDENTIALS = "Invalid email or password"


@router.post("/register", status_code=status.HTTP_201_CREATED, response_model=UserOut)
def register(body: Credentials, response: Response, db: DbSession, settings: AppSettings) -> User:
    user = User(email=body.email, password_hash=hash_password(body.password))
    db.add(user)
    try:
        db.commit()
    except IntegrityError as error:
        db.rollback()
        constraint = getattr(getattr(error.orig, "diag", None), "constraint_name", None)
        if constraint == "uq_users_email":
            raise HTTPException(
                status.HTTP_409_CONFLICT, detail="Email already registered"
            ) from None
        raise
    set_auth_cookie(response, create_access_token(user.id, settings), settings)
    return user


@router.post("/login", response_model=UserOut)
def login(body: Credentials, response: Response, db: DbSession, settings: AppSettings) -> User:
    user = db.scalars(select(User).where(User.email == body.email)).one_or_none()
    if user is None:
        verify_against_dummy(body.password)
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, detail=INVALID_CREDENTIALS)
    if not verify_password(body.password, user.password_hash):
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, detail=INVALID_CREDENTIALS)
    set_auth_cookie(response, create_access_token(user.id, settings), settings)
    return user


@router.post("/logout", status_code=status.HTTP_204_NO_CONTENT)
def logout(settings: AppSettings) -> Response:
    """Idempotent: clears the cookie whether or not the caller is logged in."""
    response = Response(status_code=status.HTTP_204_NO_CONTENT)
    clear_auth_cookie(response, settings)
    return response


@router.get("/me", response_model=UserOut)
def me(user: Annotated[User, Depends(current_user)]) -> User:
    return user
