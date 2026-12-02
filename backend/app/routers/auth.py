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
    PasswordHashing,
    clear_auth_cookie,
    create_access_token,
    current_user,
    get_app_settings,
    get_password_hashing,
    rate_limited,
    set_auth_cookie,
)

router = APIRouter(prefix="/auth", tags=["auth"])

DbSession = Annotated[Session, Depends(get_db)]
AppSettings = Annotated[Settings, Depends(get_app_settings)]
Passwords = Annotated[PasswordHashing, Depends(get_password_hashing)]

INVALID_CREDENTIALS = "Invalid email or password"


@router.post(
    "/register",
    status_code=status.HTTP_201_CREATED,
    response_model=UserOut,
    dependencies=[Depends(rate_limited("register"))],
)
def register(
    body: Credentials,
    response: Response,
    db: DbSession,
    settings: AppSettings,
    passwords: Passwords,
) -> User:
    user = User(email=body.email, password_hash=passwords.hash(body.password))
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


@router.post("/login", response_model=UserOut, dependencies=[Depends(rate_limited("login"))])
def login(
    body: Credentials,
    response: Response,
    db: DbSession,
    settings: AppSettings,
    passwords: Passwords,
) -> UserOut:
    # Plain column values, not an ORM object, so nothing can lazy-load after the transaction ends.
    account = db.execute(
        select(User.id, User.email, User.created_at, User.password_hash).where(
            User.email == body.email
        )
    ).one_or_none()
    # Login writes nothing. End the read-only transaction before Argon2 verification, so the
    # connection returns to the pool instead of being held while this request waits for a slot and
    # hashes (M7.2). A rollback, not a commit: it never persists anything staged earlier.
    db.rollback()
    if account is None:
        passwords.verify_against_dummy(body.password)
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, detail=INVALID_CREDENTIALS)
    if not passwords.verify(body.password, account.password_hash):
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, detail=INVALID_CREDENTIALS)
    set_auth_cookie(response, create_access_token(account.id, settings), settings)
    return UserOut(id=account.id, email=account.email, created_at=account.created_at)


@router.post("/logout", status_code=status.HTTP_204_NO_CONTENT)
def logout(settings: AppSettings) -> Response:
    """Idempotent: clears the cookie whether or not the caller is logged in."""
    response = Response(status_code=status.HTTP_204_NO_CONTENT)
    clear_auth_cookie(response, settings)
    return response


@router.get("/me", response_model=UserOut)
def me(user: Annotated[User, Depends(current_user)]) -> User:
    return user
