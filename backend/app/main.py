"""FastAPI application entrypoint and lifecycle management."""

from __future__ import annotations

from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles

from app.config import Settings, get_settings
from app.db.base import DatabaseManager
from app.routers import air_plan, community, copilot, profiles, system, tools

FRONTEND_DIR = Path(__file__).resolve().parents[2] / "frontend"


def create_app(
    settings: Settings | None = None,
    *,
    db_manager: DatabaseManager | None = None,
) -> FastAPI:
    """Application factory supporting Docker Postgres/Ollama and local SQLite adapters."""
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
        allow_origins=cfg.allowed_origins,
        allow_credentials=True,
        allow_methods=["GET", "POST", "PATCH", "OPTIONS"],
        allow_headers=["Content-Type", "Authorization"],
    )

    for module in (system, air_plan, tools, profiles, community, copilot):
        app.include_router(module.router)

    if (FRONTEND_DIR / "css").is_dir():
        app.mount("/css", StaticFiles(directory=FRONTEND_DIR / "css"), name="css")
    if (FRONTEND_DIR / "js").is_dir():
        app.mount("/js", StaticFiles(directory=FRONTEND_DIR / "js"), name="js")

    return app


app = create_app()
