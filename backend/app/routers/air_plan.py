"""Diurnal air quality and safe ventilation window endpoint."""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query, status

from app.routers import get_open_meteo_client, get_openaq_client
from app.schemas.air import DiurnalAirPlan
from app.services.clients import OpenAQClient, OpenMeteoClient, UpstreamDataError
from app.services.engines import get_diurnal_air_plan

router = APIRouter(prefix="/api/v1", tags=["deterministic-tools"])


@router.get("/air-plan", response_model=DiurnalAirPlan)
async def diurnal_air_plan_endpoint(
    lat: Annotated[float, Query(ge=-90.0, le=90.0, description="Latitude in WGS84 degrees")],
    lon: Annotated[float, Query(ge=-180.0, le=180.0, description="Longitude in WGS84 degrees")],
    open_meteo_client: Annotated[OpenMeteoClient, Depends(get_open_meteo_client)],
    openaq_client: Annotated[OpenAQClient, Depends(get_openaq_client)],
) -> DiurnalAirPlan:
    """Compute 24h PM2.5 curve, safe ventilation windows, and sensor fallback badge."""
    try:
        return await get_diurnal_air_plan(
            lat,
            lon,
            open_meteo_client=open_meteo_client,
            openaq_client=openaq_client,
        )
    except UpstreamDataError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=f"Live environmental forecast data is temporarily unavailable: {exc}",
        ) from exc
