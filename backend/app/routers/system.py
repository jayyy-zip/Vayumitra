"""System, healthcheck, PWA manifest, and root UI endpoints."""

from __future__ import annotations

from pathlib import Path
from typing import Annotated

import httpx
from fastapi import APIRouter, Depends
from fastapi.responses import FileResponse, Response
from sqlalchemy.exc import SQLAlchemyError

from app.config import Settings
from app.db.base import DatabaseManager
from app.routers import get_app_settings, get_db_manager

router = APIRouter()

FRONTEND_DIR = Path(__file__).resolve().parents[3] / "frontend"


@router.get("/", include_in_schema=False)
async def root_ui() -> Response:
    """Serve the VayuMitra interactive PWA frontend."""
    index_path = FRONTEND_DIR / "index.html"
    if index_path.exists():
        return FileResponse(index_path, media_type="text/html; charset=utf-8")
    return Response(content="VayuMitra API running. Visit /docs", media_type="text/plain")


@router.get("/manifest.json", include_in_schema=False)
async def pwa_manifest() -> FileResponse:
    """Serve PWA manifest for mobile home-screen installability."""
    return FileResponse(
        FRONTEND_DIR / "manifest.json",
        media_type="application/manifest+json; charset=utf-8",
    )


@router.get("/api/v1", tags=["system"])
async def api_directory(
    settings: Annotated[Settings, Depends(get_app_settings)],
) -> dict[str, object]:
    """Return API service metadata and primary endpoint paths."""
    return {
        "service": settings.app_name,
        "version": settings.app_version,
        "docs_url": "/docs",
        "health_url": "/health",
        "air_plan_example": "/api/v1/air-plan?lat=28.6139&lon=77.2090",
    }


@router.get("/health", tags=["system"])
async def health_check(
    db_manager: Annotated[DatabaseManager, Depends(get_db_manager)],
    settings: Annotated[Settings, Depends(get_app_settings)],
) -> dict[str, object]:
    """Report backend status, DB connectivity/dialect, and Ollama availability."""
    db_ok = False
    try:
        db_ok = await db_manager.check_health()
    except (SQLAlchemyError, OSError):
        db_ok = False

    ollama_reachable = False
    try:
        async with httpx.AsyncClient(timeout=1.0) as client:
            resp = await client.get(f"{settings.ollama_base_url.rstrip('/')}/api/tags")
            ollama_reachable = resp.status_code == 200
    except httpx.HTTPError:
        ollama_reachable = False

    return {
        "status": "ok" if db_ok else "degraded",
        "database_ok": db_ok,
        "database_dialect": db_manager.dialect_name,
        "ollama_reachable": ollama_reachable,
        "ollama_model": settings.ollama_model,
    }
