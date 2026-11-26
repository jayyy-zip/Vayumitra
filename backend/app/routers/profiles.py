"""Household environmental profile CRUD endpoints."""

from __future__ import annotations

from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.repositories import HouseholdProfileRepository
from app.routers import get_db_session
from app.schemas.tools import HouseholdProfileCreate, HouseholdProfileRead, HouseholdProfileUpdate

router = APIRouter(prefix="/api/v1/profiles", tags=["profiles"])


@router.post("", response_model=HouseholdProfileRead, status_code=status.HTTP_201_CREATED)
async def create_household_profile(
    payload: HouseholdProfileCreate,
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> HouseholdProfileRead:
    """Create a structured household environmental profile."""
    repo = HouseholdProfileRepository(session)
    record = await repo.create(payload)
    return HouseholdProfileRead.model_validate(record)


@router.get("/{user_id}", response_model=HouseholdProfileRead)
async def get_household_profile(
    user_id: UUID,
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> HouseholdProfileRead:
    """Retrieve a household profile by UUID."""
    repo = HouseholdProfileRepository(session)
    record = await repo.get(user_id)
    if record is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Profile not found")
    return HouseholdProfileRead.model_validate(record)


@router.patch("/{user_id}", response_model=HouseholdProfileRead)
async def update_household_profile(
    user_id: UUID,
    payload: HouseholdProfileUpdate,
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> HouseholdProfileRead:
    """Update fields on an existing household profile."""
    repo = HouseholdProfileRepository(session)
    record = await repo.update(user_id, payload)
    if record is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Profile not found")
    return HouseholdProfileRead.model_validate(record)
