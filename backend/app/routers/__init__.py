"""Modular FastAPI routers and shared request dependencies."""

from __future__ import annotations

from collections.abc import AsyncIterator
from typing import Annotated

from fastapi import Depends, Request
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import Settings, get_settings
from app.db.base import DatabaseManager
from app.services.clients import OpenAQClient, OpenMeteoClient


def get_app_settings(request: Request) -> Settings:
    """Resolve application-scoped Settings."""
    cfg = getattr(request.app.state, "settings", None)
    return cfg if cfg is not None else get_settings()


def get_db_manager(request: Request) -> DatabaseManager:
    """Resolve application-scoped DatabaseManager."""
    return request.app.state.db_manager


async def get_db_session(
    db_manager: Annotated[DatabaseManager, Depends(get_db_manager)],
) -> AsyncIterator[AsyncSession]:
    """Yield an async database session."""
    async for session in db_manager.get_session():
        yield session


def get_open_meteo_client(request: Request) -> OpenMeteoClient:
    """Resolve OpenMeteoClient (supports test overrides via app.state)."""
    client = getattr(request.app.state, "open_meteo_client", None)
    return client if client is not None else OpenMeteoClient(settings=get_app_settings(request))


def get_openaq_client(request: Request) -> OpenAQClient:
    """Resolve OpenAQClient (supports test overrides via app.state)."""
    client = getattr(request.app.state, "openaq_client", None)
    return client if client is not None else OpenAQClient(settings=get_app_settings(request))
