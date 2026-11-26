"""Shared pytest fixtures for async SQLite adapter and FastAPI integration tests."""

from __future__ import annotations

from collections.abc import AsyncIterator

import httpx
import pytest_asyncio
from app.config import Settings
from app.db.base import DatabaseManager
from app.main import create_app


@pytest_asyncio.fixture
async def db_manager() -> AsyncIterator[DatabaseManager]:
    """Provide an isolated in-memory SQLite DatabaseManager per test."""
    manager = DatabaseManager("sqlite+aiosqlite:///:memory:")
    await manager.init_schema()
    try:
        yield manager
    finally:
        await manager.close()


@pytest_asyncio.fixture
async def api_client(db_manager: DatabaseManager) -> AsyncIterator[tuple[httpx.AsyncClient, object]]:
    """Provide an HTTPX AsyncClient bound to the FastAPI app and in-memory DB."""
    settings = Settings(
        database_url="sqlite+aiosqlite:///:memory:",
        ollama_base_url="http://127.0.0.1:19999",  # intentionally closed for fast health test
        openaq_api_key="",
    )
    app = create_app(settings=settings, db_manager=db_manager)
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://testserver") as client:
        yield client, app
