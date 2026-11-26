"""Tests for safety guardrails (Rules 02, 03, 04, 06) and strict CORS configuration."""

from __future__ import annotations

import httpx
import pytest
from app.config import Settings
from app.db.base import DatabaseManager
from app.main import create_app
from app.schemas.tools import (
    BudgetTier,
    CADRRequest,
    CommuteMode,
    CommuteRouteType,
    HabitImpactRequest,
    HabitType,
    HouseholdProfileBase,
)
from app.services.engines import calculate_room_cadr, simulate_habit_impact


def test_rule03_zero_cost_cadr_avoids_commercial_hardware() -> None:
    """Zero-cost profiles must receive behavioral guidance rather than commercial purifier pitches."""
    res = calculate_room_cadr(
        CADRRequest(
            length_m=4.0,
            width_m=3.5,
            height_m=3.0,
            target_ach=5.0,
            budget_tier=BudgetTier.ZERO_COST,
        )
    )
    assert res.cadr_m3_per_h == 210.0
    assert "Zero-cost" in res.budget_alignment_note
    assert "HEPA" not in res.budget_alignment_note


def test_rule06_and_rule04_commute_guardrails() -> None:
    """Arterial walk/cycle triggers 2.2x warning and severe PM2.5 > 150 triggers survival override."""
    impact = simulate_habit_impact(
        HabitImpactRequest(
            habit_type=HabitType.COMMUTE_SHIFT,
            params={
                "from_mode": CommuteMode.PETROL_DIESEL_CAR,
                "to_mode": CommuteMode.WALK_CYCLE,
                "distance_km_one_way": 5.0,
                "route_type": CommuteRouteType.ARTERIAL_HIGHWAY,
                "ambient_pm2_5": 175.0,
            },
            household_profile=HouseholdProfileBase(
                location_name="Delhi",
                latitude=28.61,
                longitude=77.21,
                budget_tier=BudgetTier.ZERO_COST,
            ),
        )
    )
    assert impact.exposure_warning_triggered is True
    assert impact.minute_ventilation_multiplier == 2.2
    assert impact.severe_smog_override is True


@pytest.mark.asyncio
async def test_strict_cors_rejects_unlisted_origin_and_allows_configured_origin(
    db_manager: DatabaseManager,
) -> None:
    """Configured ALLOWED_ORIGINS must be enforced instead of wildcard '*'."""
    settings = Settings(
        database_url="sqlite+aiosqlite:///:memory:",
        allowed_origins_raw="https://vayumitra-copilot.onrender.com",
    )
    app = create_app(settings=settings, db_manager=db_manager)
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://testserver"
    ) as client:
        ok_preflight = await client.options(
            "/api/v1/air-plan",
            headers={
                "Origin": "https://vayumitra-copilot.onrender.com",
                "Access-Control-Request-Method": "GET",
            },
        )
        assert (
            ok_preflight.headers.get("access-control-allow-origin")
            == "https://vayumitra-copilot.onrender.com"
        )

        blocked_preflight = await client.options(
            "/api/v1/air-plan",
            headers={
                "Origin": "https://evil.example.com",
                "Access-Control-Request-Method": "GET",
            },
        )
        assert "access-control-allow-origin" not in blocked_preflight.headers


@pytest.mark.asyncio
async def test_copilot_rule02_medical_boundary_blocks_diagnosis(
    api_client: tuple[httpx.AsyncClient, object],
) -> None:
    """Acute symptom reports must return Rule 02 medical referral immediately."""
    client, _ = api_client
    resp = await client.post(
        "/api/v1/copilot/ask",
        json={
            "question": "I have chest tightness and asthma attack symptoms, what inhaler dose?",
            "city_name": "Pune",
        },
    )
    assert resp.status_code == 200
    data = resp.json()
    assert "RULE_02_MEDICAL_BOUNDARY" in data["rules_applied"]
    assert "licensed medical care" in data["answer"]
