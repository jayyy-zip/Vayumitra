"""FastAPI application entrypoint and lifecycle management."""

from __future__ import annotations

from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.api.routes import router
from app.config import Settings, get_settings
from app.db.base import DatabaseManager


def create_app(
    settings: Settings | None = None,
    *,
    db_manager: DatabaseManager | None = None,
) -> FastAPI:
    """Application factory supporting Docker Postgres/Ollama and local test adapters."""
    cfg = settings or get_settings()
    manager = db_manager or DatabaseManager(cfg.database_url)

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        app.state.settings = cfg
        app.state.db_manager = manager
        await manager.init_schema()
        try:
            yield
        finally:
            await manager.close()

    app = FastAPI(
        title=cfg.app_name,
        version=cfg.app_version,
        description=(
            "100% open-source hyper-local environmental intelligence backend with "
            "deterministic engines, strict Pydantic validation, and OpenAQ/Open-Meteo fallback."
        ),
        lifespan=lifespan,
    )
    app.state.settings = cfg
    app.state.db_manager = manager
    app.add_middleware(
        CORSMiddleware,
        allow_origins=["*"],
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )
    app.include_router(router)
    return app


app = create_app()
