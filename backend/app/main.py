from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI

from app.config import Settings, get_settings
from app.db import create_db_engine
from app.routers import health
from app.security import OriginCheckMiddleware


def create_app(settings: Settings | None = None) -> FastAPI:
    """Application factory. Run with: uvicorn app.main:create_app --factory"""
    settings = settings or get_settings()
    engine = create_db_engine(settings.database_url)

    @asynccontextmanager
    async def lifespan(_: FastAPI) -> AsyncIterator[None]:
        yield
        engine.dispose()

    app = FastAPI(
        title="Reflex Lab API",
        version="0.1.0",
        lifespan=lifespan,
        # Everything lives under /api, so the single-origin proxy only needs one route.
        docs_url="/api/docs",
        redoc_url=None,
        openapi_url="/api/openapi.json",
    )
    app.state.settings = settings
    app.state.engine = engine

    app.add_middleware(OriginCheckMiddleware, allowed_origins=settings.allowed_origins)
    app.include_router(health.router, prefix="/api")
    return app
