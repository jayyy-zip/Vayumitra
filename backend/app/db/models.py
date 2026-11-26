"""SQLAlchemy ORM models matching db/init.sql with PostgreSQL + pgvector and SQLite compatibility."""

from __future__ import annotations

import uuid
from datetime import UTC, datetime
from typing import Any

from pgvector.sqlalchemy import Vector
from sqlalchemy import (
    JSON,
    Boolean,
    CheckConstraint,
    DateTime,
    Float,
    Integer,
    String,
    Text,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.dialects.postgresql import UUID as PG_UUID
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column
from sqlalchemy.types import TypeDecorator


def _utc_now() -> datetime:
    return datetime.now(UTC)


class GUID(TypeDecorator[uuid.UUID]):
    """Platform-independent UUID type: native UUID on PostgreSQL, CHAR(36) on SQLite."""

    impl = String(36)
    cache_ok = True

    def load_dialect_impl(self, dialect: Any) -> Any:
        if dialect.name == "postgresql":
            return dialect.type_descriptor(PG_UUID(as_uuid=True))
        return dialect.type_descriptor(String(36))

    def process_bind_param(self, value: Any, dialect: Any) -> Any:
        if value is None:
            return None
        if dialect.name == "postgresql":
            return value if isinstance(value, uuid.UUID) else uuid.UUID(str(value))
        return str(value)

    def process_result_value(self, value: Any, dialect: Any) -> uuid.UUID | None:
        if value is None:
            return None
        return value if isinstance(value, uuid.UUID) else uuid.UUID(str(value))


class UTCDateTime(TypeDecorator[datetime]):
    """Ensures timezone-aware UTC datetimes on both PostgreSQL and SQLite."""

    impl = DateTime(timezone=True)
    cache_ok = True

    def process_bind_param(self, value: datetime | None, dialect: Any) -> datetime | None:
        if value is None:
            return None
        if value.tzinfo is None:
            return value.replace(tzinfo=UTC)
        return value.astimezone(UTC)

    def process_result_value(self, value: datetime | None, dialect: Any) -> datetime | None:
        if value is None:
            return None
        if value.tzinfo is None:
            return value.replace(tzinfo=UTC)
        return value.astimezone(UTC)


class Base(DeclarativeBase):
    """Declarative base for all relational and vector tables."""


class HouseholdProfileORM(Base):
    """Stores conversational household & lifestyle profiles (Pillar 1)."""

    __tablename__ = "household_profiles"
    __table_args__ = (
        CheckConstraint(
            "cooking_fuel IN ('lpg', 'induction', 'biomass', 'mixed')",
            name="ck_household_cooking_fuel",
        ),
        CheckConstraint(
            "budget_tier IN ('zero_cost', 'diy_low_cost', 'appliance_ready')",
            name="ck_household_budget_tier",
        ),
    )

    user_id: Mapped[uuid.UUID] = mapped_column(GUID(), primary_key=True, default=uuid.uuid4)
    location_name: Mapped[str] = mapped_column(Text, nullable=False)
    latitude: Mapped[float] = mapped_column(Float, nullable=False)
    longitude: Mapped[float] = mapped_column(Float, nullable=False)
    floor_level: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
    near_main_road: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    cooking_fuel: Mapped[str] = mapped_column(String(32), default="lpg", nullable=False)
    has_exhaust_fan: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    budget_tier: Mapped[str] = mapped_column(String(24), default="zero_cost", nullable=False)
    vulnerable_members: Mapped[list[str]] = mapped_column(
        JSONB().with_variant(JSON(), "sqlite"),
        default=list,
        nullable=False,
    )
    primary_commute_mode: Mapped[str | None] = mapped_column(String(32), nullable=True)
    commute_distance_km: Mapped[float] = mapped_column(Float, default=0.0, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(
        UTCDateTime(), default=_utc_now, onupdate=_utc_now, nullable=False
    )


class KnowledgeChunkORM(Base):
    """Verified WHO/CPCB/EPA/DIY IAQ knowledge chunks with 384-d embeddings."""

    __tablename__ = "knowledge_chunks"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    source_title: Mapped[str] = mapped_column(Text, nullable=False)
    category: Mapped[str] = mapped_column(String(32), nullable=False)
    content: Mapped[str] = mapped_column(Text, nullable=False)
    embedding: Mapped[list[float] | None] = mapped_column(
        Vector(384).with_variant(JSON(), "sqlite"),
        nullable=True,
    )


class CommunityPinORM(Base):
    """Community Clean Air Shelters, 24h Smoke Hotspots, and Carpool Routes."""

    __tablename__ = "community_pins"
    __table_args__ = (
        CheckConstraint(
            "pin_type IN ('clean_air_shelter', 'smoke_hotspot', 'carpool_route')",
            name="ck_community_pin_type",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(GUID(), primary_key=True, default=uuid.uuid4)
    pin_type: Mapped[str] = mapped_column(String(24), nullable=False)
    title: Mapped[str] = mapped_column(Text, nullable=False)
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    latitude: Mapped[float] = mapped_column(Float, nullable=False)
    longitude: Mapped[float] = mapped_column(Float, nullable=False)
    upvotes: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=_utc_now, nullable=False)
    expires_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
