from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.encoders import jsonable_encoder
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse

from app.config import Settings, get_settings
from app.db import create_db_engine
from app.routers import auth, health, sessions, stats
from app.security import (
    OriginCheckMiddleware,
    ProxySecretMiddleware,
    build_password_hashing,
    build_rate_limiters,
    prepare_password_hashing,
)


async def validation_error_handler(_: Request, error: RequestValidationError) -> JSONResponse:
    """FastAPI's 422 format, minus the echoed `input`/`ctx`: a rejected password must never be
    reflected back in a response (or in anything that logs responses)."""
    errors = [{"loc": e["loc"], "msg": e["msg"], "type": e["type"]} for e in error.errors()]
    return JSONResponse(status_code=422, content={"detail": jsonable_encoder(errors)})


def create_app(settings: Settings | None = None) -> FastAPI:
    """Application factory. Run with: uvicorn app.main:create_app --factory"""
    settings = settings or get_settings()
    engine = create_db_engine(settings.database_url, settings.database_connect_timeout_seconds)

    @asynccontextmanager
    async def lifespan(_: FastAPI) -> AsyncIterator[None]:
        prepare_password_hashing()
        yield
        engine.dispose()

    app = FastAPI(
        title="Reflex Lab API",
        version="0.1.0",
        lifespan=lifespan,
        # Everything lives under /api, so the single-origin proxy only needs one route. Without
        # docs (the production default), neither the UI nor the OpenAPI schema is served.
        docs_url="/api/docs" if settings.docs_enabled else None,
        redoc_url=None,
        openapi_url="/api/openapi.json" if settings.docs_enabled else None,
    )
    app.state.settings = settings
    app.state.engine = engine
    app.state.password_hashing = build_password_hashing(settings)
    app.state.rate_limiters = build_rate_limiters(settings)

    # The last middleware added runs first: the proxy secret is checked before the Origin.
    app.add_middleware(OriginCheckMiddleware, allowed_origins=settings.allowed_origins)
    proxy_secret = settings.proxy_auth_secret
    app.add_middleware(
        ProxySecretMiddleware, secret=proxy_secret.get_secret_value() if proxy_secret else None
    )
    app.add_exception_handler(RequestValidationError, validation_error_handler)
    app.include_router(health.router, prefix="/api")
    app.include_router(auth.router, prefix="/api")
    app.include_router(sessions.router, prefix="/api")
    app.include_router(stats.router, prefix="/api")
    return app
