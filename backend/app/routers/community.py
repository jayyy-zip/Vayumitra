"""Community Clean Air Shelters, 24h Smoke Hotspots, and Carpool endpoints."""

from __future__ import annotations

from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.repositories import CommunityPinRepository
from app.routers import get_db_session
from app.schemas.tools import CommunityPinCreate, CommunityPinRead, PinType

router = APIRouter(prefix="/api/v1/community-pins", tags=["community"])


@router.post("", response_model=CommunityPinRead, status_code=status.HTTP_201_CREATED)
async def create_community_pin(
    payload: CommunityPinCreate,
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> CommunityPinRead:
    """Create a Clean Air Shelter, 24h Smoke Hotspot, or Carpool Route pin."""
    repo = CommunityPinRepository(session)
    pin = await repo.create(payload)
    return CommunityPinRead.model_validate(pin)


@router.get("", response_model=list[CommunityPinRead])
async def list_community_pins(
    session: Annotated[AsyncSession, Depends(get_db_session)],
    pin_type: Annotated[PinType | None, Query()] = None,
) -> list[CommunityPinRead]:
    """List active (non-expired) community pins."""
    repo = CommunityPinRepository(session)
    pins = await repo.list_active(pin_type=pin_type)
    return [CommunityPinRead.model_validate(pin) for pin in pins]


@router.post("/{pin_id}/upvote", response_model=CommunityPinRead)
async def upvote_community_pin(
    pin_id: UUID,
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> CommunityPinRead:
    """Increment verification upvotes on a community pin."""
    repo = CommunityPinRepository(session)
    pin = await repo.upvote(pin_id)
    if pin is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Pin not found")
    return CommunityPinRead.model_validate(pin)
