"""Targeted unit and integration tests ensuring complete module and edge-case coverage."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from unittest.mock import AsyncMock, patch
from uuid import uuid4

import httpx
import pytest
from app.config import Settings
from app.db.base import DatabaseManager
from app.schemas.tools import BudgetTier, CookingFuel, HouseholdProfileBase
from app.services.clients import OpenAQClient, OpenMeteoClient
from app.services.validation import haversine_km


def test_haversine_km_accuracy() -> None:
    """Verify Haversine distance matches known coordinates."""
    assert haversine_km(28.6139, 77.2090, 28.6139, 77.2090) == pytest.approx(0.0)
    dist = haversine_km(28.6139, 77.2090, 28.6289, 77.2410)
    assert 3.0 <= dist <= 4.0


@pytest.mark.asyncio
async def test_api_directory_and_not_found_branches(
    api_client: tuple[httpx.AsyncClient, object],
) -> None:
    """Verify /api/v1 directory and 404 responses on missing profiles/pins."""
    client, _ = api_client
    directory = await client.get("/api/v1")
    assert directory.status_code == 200
    assert directory.json()["docs_url"] == "/docs"

    missing_id = uuid4()
    patch_missing = await client.patch(f"/api/v1/profiles/{missing_id}", json={"floor_level": 3})
    assert patch_missing.status_code == 404

    upvote_missing = await client.post(f"/api/v1/community-pins/{missing_id}/upvote")
    assert upvote_missing.status_code == 404


@pytest.mark.asyncio
async def test_community_pins_filter_by_type(
    api_client: tuple[httpx.AsyncClient, object],
) -> None:
    """Verify pin_type query parameter filters returned pins accurately."""
    client, _ = api_client
    await client.post(
        "/api/v1/community-pins",
        json={
            "pin_type": "clean_air_shelter",
            "title": "Community Center",
            "latitude": 20.35,
            "longitude": 76.25,
        },
    )
    await client.post(
        "/api/v1/community-pins",
        json={
            "pin_type": "carpool_route",
            "title": "Morning Bus Stand Carpool",
            "latitude": 20.36,
            "longitude": 76.26,
        },
    )

    shelters = await client.get("/api/v1/community-pins", params={"pin_type": "clean_air_shelter"})
    assert shelters.status_code == 200
    assert len(shelters.json()) == 1
    assert shelters.json()[0]["pin_type"] == "clean_air_shelter"


@pytest.mark.asyncio
async def test_copilot_all_deterministic_branches_and_ollama_success(
    api_client: tuple[httpx.AsyncClient, object],
) -> None:
    """Cover kids, cooking, DIY filter, walk route, default guidance, and Ollama 200 path."""
    client, _ = api_client
    profile_zero = HouseholdProfileBase(
        location_name="Chikhli",
        latitude=20.35,
        longitude=76.26,
        cooking_fuel=CookingFuel.LPG,
        has_exhaust_fan=False,
        budget_tier=BudgetTier.ZERO_COST,
    ).model_dump()

    for question, expected_substr in [
        ("Can kids play outside right now?", "briefly"),
        ("How do I reduce tadka/frying smoke without a chimney?", "crack only the kitchen window"),
        ("Show me how to build a ₹2,000 DIY air filter", "Zero-Cost"),
        ("Which route is safest for my morning walk?", "arterial highways"),
        ("What should I do today?", "Wet-mop floors"),
    ]:
        resp = await client.post(
            "/api/v1/copilot/ask",
            json={
                "question": question,
                "city_name": "Chikhli",
                "current_pm2_5": 42.0,
                "safe_window_summary": "2:00 PM - 4:00 PM",
                "household_profile": profile_zero,
            },
        )
        assert resp.status_code == 200
        assert expected_substr in resp.json()["answer"]

    kids_high_pm = await client.post(
        "/api/v1/copilot/ask",
        json={
            "question": "Can kids play outside?",
            "city_name": "Delhi",
            "current_pm2_5": 110.0,
        },
    )
    assert kids_high_pm.status_code == 200
    assert "indoor play" in kids_high_pm.json()["answer"]

    with patch(
        "app.routers.copilot._query_ollama",
        new=AsyncMock(return_value="Open windows between 2 PM and 4 PM today."),
    ):
        ollama_ok = await client.post(
            "/api/v1/copilot/ask",
            json={"question": "When should I open windows?", "city_name": "Pune", "current_pm2_5": 35.0},
        )
    assert ollama_ok.status_code == 200
    assert ollama_ok.json()["source"] == "ollama"
    assert "2 PM and 4 PM" in ollama_ok.json()["answer"]


@pytest.mark.asyncio
async def test_openaq_haversine_fallback_and_open_meteo_missing_timestamp() -> None:
    """Verify OpenAQ computes distance when omitted and Open-Meteo drops mismatched timestamps."""
    def openaq_handler(request: httpx.Request) -> httpx.Response:
        if "/v3/locations/77/latest" in str(request.url):
            return httpx.Response(
                200,
                json={"results": [{"value": 54.0, "sensorsId": 10, "datetime": {"utc": "not-a-date"}}]},
            )
        return httpx.Response(
            200,
            json={
                "results": [
                    {
                        "id": 77,
                        "name": "Coord Only Station",
                        "coordinates": {"latitude": 28.62, "longitude": 77.21},
                        "sensors": [{"id": 10, "parameter": {"name": "pm25"}}],
                    }
                ]
            },
        )

    settings = Settings(openaq_api_key="test-key", openaq_max_radius_km=15.0)
    async with httpx.AsyncClient(transport=httpx.MockTransport(openaq_handler)) as http_client:
        oaq = OpenAQClient(settings=settings, http_client=http_client)
        reading, reason, anomalies = await oaq.fetch_nearest_ground_reading(28.6139, 77.2090)

    assert reading is not None
    assert reason is None
    assert reading.pm2_5 == 54.0
    assert any("invalid datetime" in a for a in anomalies)

    start = datetime(2026, 11, 26, 0, 0, tzinfo=UTC)
    times = [(start + timedelta(hours=i)).strftime("%Y-%m-%dT%H:%M") for i in range(4)]

    def meteo_handler(request: httpx.Request) -> httpx.Response:
        if "air-quality" in str(request.url):
            return httpx.Response(
                200,
                json={
                    "hourly": {
                        "time": times,
                        "pm2_5": [25.0] * 4,
                        "pm10": [40.0] * 4,
                        "nitrogen_dioxide": [15.0] * 4,
                    }
                },
            )
        return httpx.Response(
            200,
            json={
                "hourly": {
                    "time": times[:3],  # missing last weather timestamp
                    "wind_speed_10m": [10.0] * 3,
                    "temperature_2m": [20.0] * 3,
                }
            },
        )

    async with httpx.AsyncClient(transport=httpx.MockTransport(meteo_handler)) as http_client:
        meteo = OpenMeteoClient(settings=settings, http_client=http_client)
        pts, meteo_anomalies = await meteo.fetch_hourly_forecast(28.6139, 77.2090, reference_time_utc=start)

    assert len(pts) == 3
    assert any("missing matching weather timestamp" in a for a in meteo_anomalies)


@pytest.mark.asyncio
async def test_database_manager_health_check(db_manager: DatabaseManager) -> None:
    """Verify DatabaseManager check_health returns True."""
    assert await db_manager.check_health() is True
