"""Database repositories for household profiles and community map pins."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from uuid import UUID

from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models import CommunityPinORM, HouseholdProfileORM
from app.schemas.tools import (
    CommunityPinCreate,
    HouseholdProfileCreate,
    HouseholdProfileUpdate,
    PinType,
)


class HouseholdProfileRepository:
    """CRUD operations for household_profiles."""

    def __init__(self, session: AsyncSession) -> None:
        self.session = session

    async def create(self, payload: HouseholdProfileCreate) -> HouseholdProfileORM:
        record = HouseholdProfileORM(
            location_name=payload.location_name,
            latitude=payload.latitude,
            longitude=payload.longitude,
            floor_level=payload.floor_level,
            near_main_road=payload.near_main_road,
            cooking_fuel=payload.cooking_fuel.value,
            has_exhaust_fan=payload.has_exhaust_fan,
            budget_tier=payload.budget_tier.value,
            vulnerable_members=[tag.value for tag in payload.vulnerable_members],
            primary_commute_mode=(
                payload.primary_commute_mode.value if payload.primary_commute_mode else None
            ),
            commute_distance_km=payload.commute_distance_km,
            updated_at=datetime.now(UTC),
        )
        self.session.add(record)
        await self.session.commit()
        await self.session.refresh(record)
        return record

    async def get(self, user_id: UUID) -> HouseholdProfileORM | None:
        return await self.session.get(HouseholdProfileORM, user_id)

    async def update(
        self, user_id: UUID, payload: HouseholdProfileUpdate
    ) -> HouseholdProfileORM | None:
        record = await self.get(user_id)
        if record is None:
            return None

        updates = payload.model_dump(exclude_unset=True)
        for field_name, val in updates.items():
            if field_name in ("cooking_fuel", "budget_tier", "primary_commute_mode") and val is not None:
                setattr(record, field_name, val.value if hasattr(val, "value") else val)
            elif field_name == "vulnerable_members" and val is not None:
                setattr(record, field_name, [v.value if hasattr(v, "value") else v for v in val])
            else:
                setattr(record, field_name, val)

        record.updated_at = datetime.now(UTC)
        await self.session.commit()
        await self.session.refresh(record)
        return record


class CommunityPinRepository:
    """CRUD and auto-expiry filtering for community_pins."""

    def __init__(self, session: AsyncSession) -> None:
        self.session = session

    async def create(
        self,
        payload: CommunityPinCreate,
        *,
        now_utc: datetime | None = None,
    ) -> CommunityPinORM:
        created_at = now_utc or datetime.now(UTC)
        # Smoke hotspot pins auto-expire after 24 hours per schema specification
        expires_at = (
            created_at + timedelta(hours=24)
            if payload.pin_type == PinType.SMOKE_HOTSPOT
            else None
        )
        pin = CommunityPinORM(
            pin_type=payload.pin_type.value,
            title=payload.title,
            description=payload.description,
            latitude=payload.latitude,
            longitude=payload.longitude,
            upvotes=1,
            created_at=created_at,
            expires_at=expires_at,
        )
        self.session.add(pin)
        await self.session.commit()
        await self.session.refresh(pin)
        return pin

    async def list_active(
        self,
        *,
        pin_type: PinType | None = None,
        now_utc: datetime | None = None,
    ) -> list[CommunityPinORM]:
        reference_now = now_utc or datetime.now(UTC)
        stmt = select(CommunityPinORM).where(
            or_(
                CommunityPinORM.expires_at.is_(None),
                CommunityPinORM.expires_at > reference_now,
            )
        )
        if pin_type is not None:
            stmt = stmt.where(CommunityPinORM.pin_type == pin_type.value)
        stmt = stmt.order_by(CommunityPinORM.created_at.desc())

        result = await self.session.execute(stmt)
        return list(result.scalars().all())

    async def upvote(self, pin_id: UUID) -> CommunityPinORM | None:
        pin = await self.session.get(CommunityPinORM, pin_id)
        if pin is None:
            return None
        pin.upvotes += 1
        await self.session.commit()
        await self.session.refresh(pin)
        return pin
