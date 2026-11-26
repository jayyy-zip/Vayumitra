"""Async database manager supporting PostgreSQL+pgvector and local SQLite adapters."""

from __future__ import annotations

from collections.abc import AsyncIterator
from typing import Any

from sqlalchemy import text
from sqlalchemy.ext.asyncio import (
    AsyncEngine,
    AsyncSession,
    async_sessionmaker,
    create_async_engine,
)
from sqlalchemy.pool import StaticPool

from app.db.models import Base


class DatabaseManager:
    """Manages SQLAlchemy async engine lifecycle for Postgres or SQLite fallback."""

    def __init__(self, database_url: str) -> None:
        self.database_url = database_url
        self.is_sqlite = database_url.startswith("sqlite")

        engine_kwargs: dict[str, Any] = {"echo": False}
        if self.is_sqlite:
            engine_kwargs["connect_args"] = {"check_same_thread": False}
            if ":memory:" in database_url:
                engine_kwargs["poolclass"] = StaticPool

        self.engine: AsyncEngine = create_async_engine(database_url, **engine_kwargs)
        self.session_factory: async_sessionmaker[AsyncSession] = async_sessionmaker(
            bind=self.engine,
            expire_on_commit=False,
            class_=AsyncSession,
        )

    @property
    def dialect_name(self) -> str:
        """Return active SQLAlchemy backend dialect ('postgresql' or 'sqlite')."""
        return "sqlite" if self.is_sqlite else "postgresql"

    async def init_schema(self) -> None:
        """Initialize schema idempotently (creates pgvector extension when on PostgreSQL)."""
        async with self.engine.begin() as conn:
            if not self.is_sqlite:
                await conn.execute(text("CREATE EXTENSION IF NOT EXISTS vector"))
            await conn.run_sync(Base.metadata.create_all)

    async def check_health(self) -> bool:
        """Verify active database connectivity with SELECT 1."""
        async with self.session_factory() as session:
            result = await session.execute(text("SELECT 1"))
            return result.scalar_one() == 1

    async def get_session(self) -> AsyncIterator[AsyncSession]:
        """FastAPI dependency yielding an async database session."""
        async with self.session_factory() as session:
            yield session

    async def close(self) -> None:
        """Dispose engine connection pool."""
        await self.engine.dispose()
