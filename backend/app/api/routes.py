"""FastAPI routes for health, deterministic air/CADR/habit tools, profiles, and pins."""

from __future__ import annotations

from collections.abc import AsyncIterator
from pathlib import Path
from typing import Annotated
from uuid import UUID

import httpx
from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from fastapi.responses import FileResponse, Response
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import Settings, get_settings
from app.db.base import DatabaseManager
from app.db.repositories import CommunityPinRepository, HouseholdProfileRepository
from app.schemas.air import DiurnalAirPlan
from app.schemas.tools import (
    CADRRequest,
    CADRResult,
    CommunityPinCreate,
    CommunityPinRead,
    CopilotAskRequest,
    CopilotAskResponse,
    HabitImpactRequest,
    HabitImpactResult,
    HouseholdProfileCreate,
    HouseholdProfileRead,
    HouseholdProfileUpdate,
    PinType,
)
from app.services.clients import OpenAQClient, OpenMeteoClient, UpstreamDataError
from app.services.engines import (
    calculate_room_cadr,
    get_diurnal_air_plan,
    simulate_habit_impact,
)

router = APIRouter()


def get_app_settings(request: Request) -> Settings:
    """Resolve app-scoped Settings."""
    cfg = getattr(request.app.state, "settings", None)
    return cfg if cfg is not None else get_settings()


def get_db_manager(request: Request) -> DatabaseManager:
    """Resolve app-scoped DatabaseManager."""
    return request.app.state.db_manager


async def get_db_session(
    db_manager: Annotated[DatabaseManager, Depends(get_db_manager)],
) -> AsyncIterator[AsyncSession]:
    """Yield an async DB session from the active DatabaseManager."""
    async for session in db_manager.get_session():
        yield session


def get_open_meteo_client(request: Request) -> OpenMeteoClient:
    """Resolve OpenMeteoClient (allows test override via app.state)."""
    client = getattr(request.app.state, "open_meteo_client", None)
    return client if client is not None else OpenMeteoClient(settings=get_app_settings(request))


def get_openaq_client(request: Request) -> OpenAQClient:
    """Resolve OpenAQClient (allows test override via app.state)."""
    client = getattr(request.app.state, "openaq_client", None)
    return client if client is not None else OpenAQClient(settings=get_app_settings(request))


STATIC_DIR = Path(__file__).resolve().parent.parent / "static"


@router.get("/", include_in_schema=False)
async def root_ui() -> Response:
    """Serve the VayuMitra interactive PWA shell at root."""
    index_path = STATIC_DIR / "index.html"
    if index_path.exists():
        return FileResponse(index_path, media_type="text/html; charset=utf-8")
    return Response(content="VayuMitra API running. Visit /docs", media_type="text/plain")


@router.get("/manifest.json", include_in_schema=False)
async def pwa_manifest() -> FileResponse:
    """Serve PWA web app manifest for Add-to-Home-Screen installability."""
    return FileResponse(
        STATIC_DIR / "manifest.json",
        media_type="application/manifest+json; charset=utf-8",
    )


@router.get("/api/v1", tags=["system"])
async def api_directory(settings: Annotated[Settings, Depends(get_app_settings)]) -> dict[str, object]:
    """API directory endpoint with links to interactive docs and healthcheck."""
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
    """Report backend status, DB connectivity/dialect, and optional Ollama availability."""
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


@router.get(
    "/api/v1/air-plan",
    response_model=DiurnalAirPlan,
    tags=["deterministic-tools"],
)
async def diurnal_air_plan_endpoint(
    lat: Annotated[float, Query(ge=-90.0, le=90.0, description="Latitude in WGS84 degrees")],
    lon: Annotated[float, Query(ge=-180.0, le=180.0, description="Longitude in WGS84 degrees")],
    open_meteo_client: Annotated[OpenMeteoClient, Depends(get_open_meteo_client)],
    openaq_client: Annotated[OpenAQClient, Depends(get_openaq_client)],
) -> DiurnalAirPlan:
    """Tool 1 endpoint: 24-hour PM2.5 curve, ventilation windows, and Rule 10 fallback badge."""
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


@router.post(
    "/api/v1/tools/cadr",
    response_model=CADRResult,
    tags=["deterministic-tools"],
)
async def cadr_calculator_endpoint(payload: CADRRequest) -> CADRResult:
    """Tool 2 endpoint: compute exact room CADR in m³/h and CFM."""
    return calculate_room_cadr(payload)


@router.post(
    "/api/v1/tools/habit-impact",
    response_model=HabitImpactResult,
    tags=["deterministic-tools"],
)
async def habit_impact_endpoint(payload: HabitImpactRequest) -> HabitImpactResult:
    """Tool 3 endpoint: deterministic habit & commute exposure impact simulator."""
    try:
        return simulate_habit_impact(payload)
    except ValueError as exc:
        raise HTTPException(
            status_code=getattr(status, "HTTP_422_UNPROCESSABLE_CONTENT", 422),
            detail=str(exc),
        ) from exc


@router.post(
    "/api/v1/profiles",
    response_model=HouseholdProfileRead,
    status_code=status.HTTP_201_CREATED,
    tags=["profiles"],
)
async def create_household_profile(
    payload: HouseholdProfileCreate,
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> HouseholdProfileRead:
    """Create a structured household environmental profile."""
    repo = HouseholdProfileRepository(session)
    record = await repo.create(payload)
    return HouseholdProfileRead.model_validate(record)


@router.get(
    "/api/v1/profiles/{user_id}",
    response_model=HouseholdProfileRead,
    tags=["profiles"],
)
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


@router.patch(
    "/api/v1/profiles/{user_id}",
    response_model=HouseholdProfileRead,
    tags=["profiles"],
)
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


@router.post(
    "/api/v1/community-pins",
    response_model=CommunityPinRead,
    status_code=status.HTTP_201_CREATED,
    tags=["community"],
)
async def create_community_pin(
    payload: CommunityPinCreate,
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> CommunityPinRead:
    """Create a Clean Air Shelter, 24h Smoke Hotspot, or Carpool Route pin."""
    repo = CommunityPinRepository(session)
    pin = await repo.create(payload)
    return CommunityPinRead.model_validate(pin)


@router.get(
    "/api/v1/community-pins",
    response_model=list[CommunityPinRead],
    tags=["community"],
)
async def list_community_pins(
    session: Annotated[AsyncSession, Depends(get_db_session)],
    pin_type: Annotated[PinType | None, Query()] = None,
) -> list[CommunityPinRead]:
    """List active (non-expired) community pins."""
    repo = CommunityPinRepository(session)
    pins = await repo.list_active(pin_type=pin_type)
    return [CommunityPinRead.model_validate(pin) for pin in pins]


@router.post(
    "/api/v1/community-pins/{pin_id}/upvote",
    response_model=CommunityPinRead,
    tags=["community"],
)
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


def _build_deterministic_copilot_reply(payload: CopilotAskRequest) -> tuple[str, list[str]]:
    """Rule-grounded deterministic response when Ollama is offline."""
    q = payload.question.lower()
    pm25 = payload.current_pm2_5
    profile = payload.household_profile
    budget = profile.budget_tier.value if profile else "zero_cost"
    has_exhaust = profile.has_exhaust_fan if profile else False
    rules: list[str] = ["RULE_01_NO_INVENTED_MATH", "RULE_03_BUDGET_ALIGNED"]

    medical_terms = ("wheezing", "chest tightness", "shortness of breath", "chest pain", "asthma attack", "difficulty breathing")
    if any(term in q for term in medical_terms):
        rules.append("RULE_02_MEDICAL_BOUNDARY")
        return (
            "Rule 02 Safety Notice: VayuMitra is not a doctor. Because acute respiratory symptoms were mentioned, "
            "please seek licensed medical care immediately rather than relying on air-quality tips.",
            rules,
        )

    if pm25 is not None and pm25 > 150.0:
        rules.append("RULE_04_SURVIVAL_PRIORITY")
        return (
            f"Survival Priority ({payload.city_name}, PM2.5: {pm25:.1f} µg/m³ > 150): Keep windows and door gaps "
            "sealed with damp cloths, wear a fitted N95/FFP2 mask outdoors, and avoid outdoor play or exertion.",
            rules,
        )

    if any(k in q for k in ("kid", "child", "play", "outside", "outdoor")):
        window_note = payload.safe_window_summary or "scheduled low-PM2.5 breeze hours"
        if pm25 is not None and pm25 > 90.0:
            return (
                f"In {payload.city_name} (PM2.5: {pm25:.1f} µg/m³), keep outdoor play short and avoid main roads. "
                f"Prefer indoor play until {window_note}.",
                rules,
            )
        return (
            f"In {payload.city_name}"
            + (f" (PM2.5: {pm25:.1f} µg/m³)" if pm25 is not None else "")
            + f", children can play outside briefly away from traffic, ideally during: {window_note}.",
            rules,
        )

    if any(k in q for k in ("cook", "tadka", "fry", "chimney", "kitchen", "stove")):
        exhaust_tip = (
            "Run your exhaust fan 2 minutes before cooking and keep lids on pots (cuts cooking PM2.5 peak by 50%-65%)."
            if has_exhaust
            else "Without a chimney/exhaust fan, cover pots with lids, crack only the kitchen window during frying, and close bedroom doors."
        )
        return exhaust_tip, rules

    if any(k in q for k in ("diy", "filter", "corsi", "2,000", "2000", "purifier")):
        if budget == "zero_cost":
            return (
                "Your profile is set to ₹0 Zero-Cost (Rule 03): start with wet mopping (-40% to -60% dust), damp-towel door sealing, "
                "and lid-on cooking. If you later opt for a ₹1,500-₹3,500 DIY filter, tape 4 MERV-13 filters around an 18-inch box fan (Corsi-Rosenthal Box).",
                rules,
            )
        return (
            "DIY Corsi-Rosenthal Box (~₹2,200): tape 4 MERV-13 pleated filters into a cube with a cardboard base and mount an 18-inch box fan blowing upward. "
            "Use the Tab 3 CADR Sizer to match your room volume at 5 air changes/hour.",
            rules,
        )

    if any(k in q for k in ("walk", "cycle", "route", "commute")):
        rules.append("RULE_06_INHALED_DOSE")
        return (
            "Rule 06 Inhaled Dose Guidance: Avoid walking or cycling along busy arterial highways where higher breathing rates (2.2x) "
            "increase inhaled PM2.5. Choose quiet residential or green lanes during your safe ventilation window.",
            rules,
        )

    window_info = payload.safe_window_summary or "Check Tab 1's 24-hour curve for the lowest-PM2.5 breeze window."
    return (
        f"Current guidance for {payload.city_name}"
        + (f" (PM2.5: {pm25:.1f} µg/m³)" if pm25 is not None else "")
        + f": {window_info} Wet-mop floors instead of dry sweeping (-40% to -60% dust) and cover pots while cooking (-50% to -65% peak PM2.5).",
        rules,
    )


@router.post(
    "/api/v1/copilot/ask",
    response_model=CopilotAskResponse,
    tags=["copilot"],
)
async def ask_copilot_endpoint(
    payload: CopilotAskRequest,
    settings: Annotated[Settings, Depends(get_app_settings)],
) -> CopilotAskResponse:
    """Answer user questions via local Ollama (qwen3:8b/gemma4) with deterministic fallback."""
    fallback_answer, rules = _build_deterministic_copilot_reply(payload)

    # Never delegate acute respiratory symptoms to open-ended LLM generation
    if "RULE_02_MEDICAL_BOUNDARY" in rules:
        return CopilotAskResponse(
            answer=fallback_answer,
            source="deterministic_fallback",
            model="deterministic-guardrail",
            rules_applied=rules,
        )

    system_prompt = (
        "You are VayuMitra, an open-source hyper-local clean air assistant. "
        "Follow Rules 01-07 strictly: never invent numbers outside the provided context, never give medical diagnoses, "
        "respect the household's budget_tier, prioritize survival protection if PM2.5 > 150, and warn against arterial road exercise. "
        f"Reply concisely in 2-3 sentences in language='{payload.language}'."
    )
    context_block = (
        f"City={payload.city_name}, PM2.5={payload.current_pm2_5}, "
        f"Window={payload.safe_window_summary}, Profile={payload.household_profile.model_dump() if payload.household_profile else None}"
    )

    try:
        async with httpx.AsyncClient(timeout=2.5) as client:
            resp = await client.post(
                f"{settings.ollama_base_url.rstrip('/')}/api/chat",
                json={
                    "model": settings.ollama_model,
                    "stream": False,
                    "messages": [
                        {"role": "system", "content": system_prompt},
                        {"role": "user", "content": f"Context: {context_block}\nQuestion: {payload.question}"},
                    ],
                },
            )
            if resp.status_code == 200:
                msg = ((resp.json() or {}).get("message") or {}).get("content", "").strip()
                if msg:
                    return CopilotAskResponse(
                        answer=msg,
                        source="ollama",
                        model=settings.ollama_model,
                        rules_applied=rules,
                    )
    except httpx.HTTPError:
        pass

    return CopilotAskResponse(
        answer=fallback_answer,
        source="deterministic_fallback",
        model="deterministic-guardrail",
        rules_applied=rules,
    )
