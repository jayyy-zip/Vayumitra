"""Tests for Open-Meteo split merge, Rule 09 payload sanitization, and Rule 10 OpenAQ fallback."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

import httpx
import pytest
from app.config import Settings
from app.services.clients import (
    REGIONAL_FALLBACK_BADGE,
    OpenAQClient,
    OpenMeteoClient,
    UpstreamDataError,
)
from app.services.engines import get_diurnal_air_plan


def _build_open_meteo_payloads(
    *,
    start: datetime,
    hours: int = 24,
    corrupt_hour_index: int | None = None,
) -> tuple[dict, dict]:
    times = [(start + timedelta(hours=i)).strftime("%Y-%m-%dT%H:%M") for i in range(hours)]
    pm25 = [80.0 - (i % 6) * 8.0 for i in range(hours)]
    pm10 = [v * 1.4 for v in pm25]
    no2 = [30.0 for _ in range(hours)]
    o3 = [22.0 for _ in range(hours)]
    wind = [10.0 if i in (10, 11, 12) else 5.0 for i in range(hours)]
    temp = [20.0 for _ in range(hours)]

    if corrupt_hour_index is not None:
        pm25[corrupt_hour_index] = -999.0  # sensor glitch caught by Rule 09

    air_payload = {
        "hourly": {
            "time": times,
            "pm2_5": pm25,
            "pm10": pm10,
            "nitrogen_dioxide": no2,
            "ozone": o3,
        }
    }
    weather_payload = {
        "hourly": {
            "time": times,
            "wind_speed_10m": wind,
            "temperature_2m": temp,
        }
    }
    return air_payload, weather_payload


@pytest.mark.asyncio
async def test_open_meteo_merge_and_rule09_sanitization() -> None:
    start = datetime(2026, 11, 26, 0, 0, tzinfo=UTC)
    air_payload, weather_payload = _build_open_meteo_payloads(
        start=start, hours=25, corrupt_hour_index=3
    )

    def handler(request: httpx.Request) -> httpx.Response:
        if "air-quality" in str(request.url):
            return httpx.Response(200, json=air_payload)
        if "forecast" in str(request.url):
            assert request.url.params.get("wind_speed_unit") == "kmh"
            return httpx.Response(200, json=weather_payload)
        return httpx.Response(404)

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as http_client:
        client = OpenMeteoClient(settings=Settings(), http_client=http_client)
        points, anomalies = await client.fetch_hourly_forecast(
            28.6139, 77.2090, hours=24, reference_time_utc=start
        )

    # Hour index 3 (-999.0) was dropped by Rule 09 sanitization, leaving 24 valid points
    assert len(points) == 24
    assert len(anomalies) == 1
    assert "-999.0" in anomalies[0]
    assert all(pt.pm2_5 >= 0.0 for pt in points)


@pytest.mark.asyncio
async def test_open_meteo_raises_when_all_points_invalid() -> None:
    def handler(_: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            json={
                "hourly": {
                    "time": ["2026-11-26T00:00"],
                    "pm2_5": [-50.0],
                    "pm10": [10.0],
                    "nitrogen_dioxide": [10.0],
                    "wind_speed_10m": [10.0],
                }
            },
        )

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as http_client:
        client = OpenMeteoClient(settings=Settings(), http_client=http_client)
        with pytest.raises(UpstreamDataError):
            await client.fetch_hourly_forecast(28.6139, 77.2090)


@pytest.mark.asyncio
async def test_openaq_ground_station_within_15km_calibrates_plan() -> None:
    start = datetime(2026, 11, 26, 0, 0, tzinfo=UTC)
    air_payload, weather_payload = _build_open_meteo_payloads(start=start, hours=24)

    def handler(request: httpx.Request) -> httpx.Response:
        url = str(request.url)
        if "air-quality" in url:
            return httpx.Response(200, json=air_payload)
        if "forecast" in url:
            return httpx.Response(200, json=weather_payload)
        if "/v3/locations/8118/latest" in url:
            return httpx.Response(
                200,
                json={
                    "results": [
                        {
                            "datetime": {"utc": "2026-11-26T00:00:00Z"},
                            "value": 92.4,
                            "sensorsId": 23534,
                            "locationsId": 8118,
                        },
                        {
                            "datetime": {"utc": "2026-11-26T00:00:00Z"},
                            "value": 148.0,
                            "sensorsId": 23535,
                            "locationsId": 8118,
                        },
                    ]
                },
            )
        if "/v3/locations" in url:
            assert request.headers.get("X-API-Key") == "community-test-key"
            return httpx.Response(
                200,
                json={
                    "results": [
                        {
                            "id": 8118,
                            "name": "ITO Monitoring Station",
                            "distance": 4200,  # 4.2 km <= 15 km
                            "coordinates": {"latitude": 28.6289, "longitude": 77.2410},
                            "provider": {"name": "CPCB"},
                            "sensors": [
                                {"id": 23534, "parameter": {"name": "pm25"}},
                                {"id": 23535, "parameter": {"name": "pm10"}},
                            ],
                        }
                    ]
                },
            )
        return httpx.Response(404)

    settings = Settings(openaq_api_key="community-test-key")
    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as http_client:
        plan = await get_diurnal_air_plan(
            28.6139,
            77.2090,
            open_meteo_client=OpenMeteoClient(settings=settings, http_client=http_client),
            openaq_client=OpenAQClient(settings=settings, http_client=http_client),
            reference_time_utc=start,
        )

    assert plan.using_regional_fallback is False
    assert plan.ground_station is not None
    assert plan.ground_station.station_name == "ITO Monitoring Station"
    assert plan.ground_station.distance_km == 4.2
    assert plan.ground_station.pm2_5 == 92.4
    assert plan.ground_station.pm10 == 148.0
    assert plan.current_pm2_5 == 92.4
    assert "Ground Calibrated (ITO Monitoring Station, 4.2 km)" == plan.source_badge


@pytest.mark.asyncio
async def test_rule10_fallback_when_nearest_openaq_station_beyond_15km() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        if "/v3/locations" in str(request.url):
            return httpx.Response(
                200,
                json={
                    "results": [
                        {
                            "id": 9999,
                            "name": "Far Suburban Station",
                            "distance": 18500,  # 18.5 km > 15 km limit
                            "coordinates": {"latitude": 28.80, "longitude": 77.40},
                            "sensors": [{"id": 1, "parameter": {"name": "pm25"}}],
                        }
                    ]
                },
            )
        return httpx.Response(404)

    settings = Settings(openaq_api_key="community-test-key", openaq_max_radius_km=15.0)
    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as http_client:
        client = OpenAQClient(settings=settings, http_client=http_client)
        reading, reason, _ = await client.fetch_nearest_ground_reading(28.6139, 77.2090)

    assert reading is None
    assert reason is not None and "15 km" in reason


@pytest.mark.asyncio
async def test_rule10_fallback_when_openaq_errors_or_returns_corrupt_value() -> None:
    start = datetime(2026, 11, 26, 0, 0, tzinfo=UTC)
    air_payload, weather_payload = _build_open_meteo_payloads(start=start, hours=24)

    def handler(request: httpx.Request) -> httpx.Response:
        url = str(request.url)
        if "air-quality" in url:
            return httpx.Response(200, json=air_payload)
        if "forecast" in url:
            return httpx.Response(200, json=weather_payload)
        if "/v3/locations/55/latest" in url:
            return httpx.Response(
                200,
                json={"results": [{"value": 99999.0, "sensorsId": 7}]},  # corrupt PM2.5
            )
        if "/v3/locations" in url:
            return httpx.Response(
                200,
                json={
                    "results": [
                        {
                            "id": 55,
                            "name": "Faulty Sensor",
                            "distance": 2000,
                            "coordinates": {"latitude": 28.61, "longitude": 77.21},
                            "sensors": [{"id": 7, "parameter": {"name": "pm25"}}],
                        }
                    ]
                },
            )
        return httpx.Response(503)

    settings = Settings(openaq_api_key="community-test-key")
    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as http_client:
        plan = await get_diurnal_air_plan(
            28.6139,
            77.2090,
            open_meteo_client=OpenMeteoClient(settings=settings, http_client=http_client),
            openaq_client=OpenAQClient(settings=settings, http_client=http_client),
            reference_time_utc=start,
        )

    assert plan.using_regional_fallback is True
    assert plan.ground_station is None
    assert plan.source_badge == REGIONAL_FALLBACK_BADGE
    assert any("out-of-bounds" in msg for msg in plan.sanitized_anomalies)
