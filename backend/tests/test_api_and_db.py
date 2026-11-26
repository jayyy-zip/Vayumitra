"""Integration tests for FastAPI endpoints, Pydantic strictness, and DB repositories."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from uuid import uuid4

import httpx
import pytest
from app.config import Settings
from app.db.base import DatabaseManager
from app.db.repositories import CommunityPinRepository
from app.schemas.tools import CommunityPinCreate, PinType
from app.services.clients import REGIONAL_FALLBACK_BADGE, OpenAQClient, OpenMeteoClient


@pytest.mark.asyncio
async def test_health_endpoint_reports_sqlite_adapter(
    api_client: tuple[httpx.AsyncClient, object],
) -> None:
    client, _ = api_client
    resp = await client.get("/health")
    assert resp.status_code == 200
    body = resp.json()
    assert body["status"] == "ok"
    assert body["database_ok"] is True
    assert body["database_dialect"] == "sqlite"
    assert body["ollama_model"] == "qwen3:8b"


@pytest.mark.asyncio
async def test_air_plan_endpoint_and_503_on_upstream_failure(
    api_client: tuple[httpx.AsyncClient, object],
) -> None:
    client, app = api_client
    start = datetime.now(UTC).replace(minute=0, second=0, microsecond=0)
    times = [(start + timedelta(hours=i)).strftime("%Y-%m-%dT%H:%M") for i in range(24)]

    def ok_handler(request: httpx.Request) -> httpx.Response:
        if "air-quality" in str(request.url):
            return httpx.Response(
                200,
                json={
                    "hourly": {
                        "time": times,
                        "pm2_5": [40.0 if i < 6 else 95.0 for i in range(24)],
                        "pm10": [65.0] * 24,
                        "nitrogen_dioxide": [28.0] * 24,
                    }
                },
            )
        return httpx.Response(
            200,
            json={"hourly": {"time": times, "wind_speed_10m": [11.0] * 24, "temperature_2m": [19.0] * 24}},
        )

    async with httpx.AsyncClient(transport=httpx.MockTransport(ok_handler)) as mock_http:
        app.state.open_meteo_client = OpenMeteoClient(settings=Settings(), http_client=mock_http)
        app.state.openaq_client = OpenAQClient(settings=Settings(openaq_api_key=""), http_client=mock_http)

        resp = await client.get("/api/v1/air-plan", params={"lat": 28.6139, "lon": 77.2090})
        assert resp.status_code == 200
        data = resp.json()
        assert data["using_regional_fallback"] is True
        assert data["source_badge"] == REGIONAL_FALLBACK_BADGE
        assert len(data["open_windows"]) == 1
        assert data["open_windows"][0]["duration_hours"] == 6

    # Invalid coordinates rejected with 422
    bad_coord = await client.get("/api/v1/air-plan", params={"lat": 120.0, "lon": 77.2})
    assert bad_coord.status_code == 422

    # Upstream outage returns 503 cleanly
    def failing_handler(_: httpx.Request) -> httpx.Response:
        return httpx.Response(502)

    async with httpx.AsyncClient(transport=httpx.MockTransport(failing_handler)) as fail_http:
        app.state.open_meteo_client = OpenMeteoClient(settings=Settings(), http_client=fail_http)
        outage = await client.get("/api/v1/air-plan", params={"lat": 28.6139, "lon": 77.2090})
        assert outage.status_code == 503


@pytest.mark.asyncio
async def test_cadr_and_habit_impact_endpoints_and_validation(
    api_client: tuple[httpx.AsyncClient, object],
) -> None:
    client, _ = api_client

    cadr_resp = await client.post(
        "/api/v1/tools/cadr",
        json={"length_m": 5.0, "width_m": 4.0, "height_m": 3.0, "target_ach": 5},
    )
    assert cadr_resp.status_code == 200
    assert cadr_resp.json()["cadr_m3_per_h"] == 300.0
    assert cadr_resp.json()["cadr_cfm"] == pytest.approx(176.57, abs=0.01)

    # Extra unknown field forbidden by Rule 09 ConfigDict(extra="forbid")
    forbid_resp = await client.post(
        "/api/v1/tools/cadr",
        json={"length_m": 5.0, "width_m": 4.0, "height_m": 3.0, "unexpected": 1},
    )
    assert forbid_resp.status_code == 422

    habit_resp = await client.post(
        "/api/v1/tools/habit-impact",
        json={
            "habit_type": "commute_shift",
            "params": {
                "from_mode": "petrol_diesel_car",
                "to_mode": "walk_cycle",
                "distance_km_one_way": 3.0,
                "route_type": "arterial_highway",
            },
        },
    )
    assert habit_resp.status_code == 200
    habit_data = habit_resp.json()
    assert habit_data["exposure_warning_triggered"] is True
    assert habit_data["minute_ventilation_multiplier"] == 2.2

    # Missing commute distance returns 422 cleanly
    missing_dist = await client.post(
        "/api/v1/tools/habit-impact",
        json={
            "habit_type": "commute_shift",
            "params": {
                "from_mode": "petrol_diesel_car",
                "to_mode": "public_bus_metro",
            },
        },
    )
    assert missing_dist.status_code == 422


@pytest.mark.asyncio
async def test_household_profile_crud_lifecycle(
    api_client: tuple[httpx.AsyncClient, object],
) -> None:
    client, _ = api_client

    create_resp = await client.post(
        "/api/v1/profiles",
        json={
            "location_name": "Indirapuram, Ghaziabad",
            "latitude": 28.6415,
            "longitude": 77.3714,
            "floor_level": 2,
            "near_main_road": True,
            "cooking_fuel": "lpg",
            "has_exhaust_fan": False,
            "budget_tier": "zero_cost",
            "vulnerable_members": ["child", "elderly"],
            "primary_commute_mode": "petrol_two_wheeler",
            "commute_distance_km": 12.5,
        },
    )
    assert create_resp.status_code == 201
    created = create_resp.json()
    user_id = created["user_id"]
    assert created["budget_tier"] == "zero_cost"
    assert created["vulnerable_members"] == ["child", "elderly"]

    get_resp = await client.get(f"/api/v1/profiles/{user_id}")
    assert get_resp.status_code == 200
    assert get_resp.json()["location_name"] == "Indirapuram, Ghaziabad"

    patch_resp = await client.patch(
        f"/api/v1/profiles/{user_id}",
        json={"has_exhaust_fan": True, "budget_tier": "diy_low_cost"},
    )
    assert patch_resp.status_code == 200
    assert patch_resp.json()["has_exhaust_fan"] is True
    assert patch_resp.json()["budget_tier"] == "diy_low_cost"

    missing_resp = await client.get(f"/api/v1/profiles/{uuid4()}")
    assert missing_resp.status_code == 404


@pytest.mark.asyncio
async def test_community_pins_and_24h_hotspot_auto_expiry(
    api_client: tuple[httpx.AsyncClient, object],
    db_manager: DatabaseManager,
) -> None:
    client, _ = api_client

    shelter_resp = await client.post(
        "/api/v1/community-pins",
        json={
            "pin_type": "clean_air_shelter",
            "title": "Public Central Library (HEPA HVAC)",
            "description": "Free reading room open 8am-8pm",
            "latitude": 28.6200,
            "longitude": 77.2100,
        },
    )
    assert shelter_resp.status_code == 201
    shelter = shelter_resp.json()
    assert shelter["expires_at"] is None

    hotspot_resp = await client.post(
        "/api/v1/community-pins",
        json={
            "pin_type": "smoke_hotspot",
            "title": "Open waste burning near sector park",
            "latitude": 28.6210,
            "longitude": 77.2120,
        },
    )
    assert hotspot_resp.status_code == 201
    hotspot = hotspot_resp.json()
    assert hotspot["expires_at"] is not None

    upvote_resp = await client.post(f"/api/v1/community-pins/{hotspot['id']}/upvote")
    assert upvote_resp.status_code == 200
    assert upvote_resp.json()["upvotes"] == 2

    active_resp = await client.get("/api/v1/community-pins")
    assert active_resp.status_code == 200
    assert len(active_resp.json()) == 2

    # Verify hotspot expires automatically after 24 hours while shelter persists
    async with db_manager.session_factory() as session:
        repo = CommunityPinRepository(session)
        future_25h = datetime.now(UTC) + timedelta(hours=25)
        remaining = await repo.list_active(now_utc=future_25h)
        assert len(remaining) == 1
        assert remaining[0].pin_type == PinType.CLEAN_AIR_SHELTER.value

        # Also verify explicit creation timestamp + 24h boundary
        t0 = datetime(2026, 11, 26, 10, 0, tzinfo=UTC)
        custom_pin = await repo.create(
            CommunityPinCreate(
                pin_type=PinType.SMOKE_HOTSPOT,
                title="Roadside leaf fire",
                latitude=28.60,
                longitude=77.20,
            ),
            now_utc=t0,
        )
        assert custom_pin.expires_at == t0 + timedelta(hours=24)


@pytest.mark.asyncio
async def test_ui_pwa_manifest_cors_and_copilot_guardrails(
    api_client: tuple[httpx.AsyncClient, object],
) -> None:
    client, _ = api_client

    ui_resp = await client.get("/")
    assert ui_resp.status_code == 200
    assert "VayuMitra" in ui_resp.text

    manifest_resp = await client.get("/manifest.json")
    assert manifest_resp.status_code == 200
    assert manifest_resp.json()["short_name"] == "VayuMitra"

    cors_resp = await client.options(
        "/api/v1/air-plan",
        headers={"Origin": "http://localhost:3000", "Access-Control-Request-Method": "GET"},
    )
    assert cors_resp.status_code == 200
    assert "access-control-allow-origin" in cors_resp.headers

    # Rule 02 acute symptoms boundary
    medical_resp = await client.post(
        "/api/v1/copilot/ask",
        json={"question": "My child has wheezing and shortness of breath", "city_name": "Delhi"},
    )
    assert medical_resp.status_code == 200
    assert "RULE_02_MEDICAL_BOUNDARY" in medical_resp.json()["rules_applied"]
    assert "licensed medical care" in medical_resp.json()["answer"]

    # Rule 04 survival mode when PM2.5 > 150
    smog_resp = await client.post(
        "/api/v1/copilot/ask",
        json={
            "question": "Can kids play outside right now?",
            "city_name": "Delhi",
            "current_pm2_5": 190.0,
        },
    )
    assert smog_resp.status_code == 200
    assert "RULE_04_SURVIVAL_PRIORITY" in smog_resp.json()["rules_applied"]
    assert "N95" in smog_resp.json()["answer"]
