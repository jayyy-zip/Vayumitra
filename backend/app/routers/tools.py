"""Deterministic CADR sizer and habit impact simulator endpoints."""

from __future__ import annotations

from fastapi import APIRouter, HTTPException, status

from app.schemas.tools import CADRRequest, CADRResult, HabitImpactRequest, HabitImpactResult
from app.services.engines import calculate_room_cadr, simulate_habit_impact

router = APIRouter(prefix="/api/v1/tools", tags=["deterministic-tools"])


@router.post("/cadr", response_model=CADRResult)
async def cadr_calculator_endpoint(payload: CADRRequest) -> CADRResult:
    """Compute exact room CADR in m³/h and CFM."""
    return calculate_room_cadr(payload)


@router.post("/habit-impact", response_model=HabitImpactResult)
async def habit_impact_endpoint(payload: HabitImpactRequest) -> HabitImpactResult:
    """Simulate deterministic CO2 and indoor PM2.5 impact of a habit shift."""
    try:
        return simulate_habit_impact(payload)
    except ValueError as exc:
        raise HTTPException(
            status_code=getattr(status, "HTTP_422_UNPROCESSABLE_CONTENT", 422),
            detail=str(exc),
        ) from exc
