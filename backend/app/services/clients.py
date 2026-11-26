"""Open-source data clients for Open-Meteo (AQ + Weather) and OpenAQ v3."""

from __future__ import annotations

import asyncio
from datetime import UTC, datetime
from typing import Any

import httpx

from app.config import Settings, get_settings
from app.schemas.air import GroundSensorReading, HourlyAirPoint
from app.services.validation import haversine_km, sanitize_numeric_reading

REGIONAL_FALLBACK_BADGE = "Regional Model Estimate (No Ground Sensor Within 15 km)"


class UpstreamDataError(RuntimeError):
    """Raised when required primary forecast data cannot be fetched or validated."""


def _parse_iso_utc(raw_ts: str) -> datetime:
    """Parse ISO-8601 timestamp string into timezone-aware UTC datetime."""
    normalized = raw_ts.strip().replace("Z", "+00:00")
    dt = datetime.fromisoformat(normalized)
    if dt.tzinfo is None:
        return dt.replace(tzinfo=UTC)
    return dt.astimezone(UTC)


class OpenMeteoClient:
    """Keyless Open-Meteo client merging Air Quality and Weather Forecast endpoints."""

    def __init__(
        self,
        settings: Settings | None = None,
        http_client: httpx.AsyncClient | None = None,
    ) -> None:
        self.settings = settings or get_settings()
        self._external_client = http_client

    async def fetch_hourly_forecast(
        self,
        latitude: float,
        longitude: float,
        *,
        hours: int = 24,
        reference_time_utc: datetime | None = None,
    ) -> tuple[list[HourlyAirPoint], list[str]]:
        """Fetch and align next-24h pollutants and wind/temperature forecasts."""
        air_params = {
            "latitude": latitude,
            "longitude": longitude,
            "hourly": "pm2_5,pm10,nitrogen_dioxide,ozone",
            "forecast_days": 2,
            "timezone": "UTC",
        }
        weather_params = {
            "latitude": latitude,
            "longitude": longitude,
            "hourly": "wind_speed_10m,temperature_2m",
            "wind_speed_unit": "kmh",
            "forecast_days": 2,
            "timezone": "UTC",
        }

        async def _query(client: httpx.AsyncClient) -> tuple[dict[str, Any], dict[str, Any]]:
            air_resp, weather_resp = await asyncio.gather(
                client.get(self.settings.open_meteo_air_url, params=air_params),
                client.get(self.settings.open_meteo_weather_url, params=weather_params),
            )
            air_resp.raise_for_status()
            weather_resp.raise_for_status()
            return air_resp.json(), weather_resp.json()

        try:
            if self._external_client is not None:
                air_payload, weather_payload = await _query(self._external_client)
            else:
                async with httpx.AsyncClient(
                    timeout=self.settings.http_timeout_seconds
                ) as client:
                    air_payload, weather_payload = await _query(client)
        except httpx.HTTPError as exc:
            raise UpstreamDataError(f"Open-Meteo request failed: {exc}") from exc

        return self._merge_and_sanitize(
            air_payload=air_payload,
            weather_payload=weather_payload,
            hours=hours,
            reference_time_utc=reference_time_utc,
        )

    def _merge_and_sanitize(
        self,
        *,
        air_payload: dict[str, Any],
        weather_payload: dict[str, Any],
        hours: int,
        reference_time_utc: datetime | None,
    ) -> tuple[list[HourlyAirPoint], list[str]]:
        """Align timestamps across both Open-Meteo payloads and enforce Rule 09 bounds."""
        air_hourly = air_payload.get("hourly") or {}
        weather_hourly = weather_payload.get("hourly") or {}

        air_times: list[str] = air_hourly.get("time") or []
        weather_times: list[str] = weather_hourly.get("time") or []
        if not air_times or not weather_times:
            raise UpstreamDataError("Open-Meteo response missing hourly timestamps")

        weather_by_ts: dict[str, dict[str, Any]] = {}
        wind_series = weather_hourly.get("wind_speed_10m") or []
        temp_series = weather_hourly.get("temperature_2m") or []
        for idx, ts in enumerate(weather_times):
            weather_by_ts[ts] = {
                "wind_speed_10m": wind_series[idx] if idx < len(wind_series) else None,
                "temperature_2m": temp_series[idx] if idx < len(temp_series) else None,
            }

        pm25_series = air_hourly.get("pm2_5") or []
        pm10_series = air_hourly.get("pm10") or []
        no2_series = air_hourly.get("nitrogen_dioxide") or []
        o3_series = air_hourly.get("ozone") or []

        anomalies: list[str] = []
        parsed_points: list[HourlyAirPoint] = []

        for idx, ts in enumerate(air_times):
            weather_row = weather_by_ts.get(ts)
            if weather_row is None:
                anomalies.append(f"[{ts}] missing matching weather timestamp")
                continue

            pm25_val, err_pm25 = sanitize_numeric_reading(
                "pm2_5", pm25_series[idx] if idx < len(pm25_series) else None, context_label=ts
            )
            pm10_val, err_pm10 = sanitize_numeric_reading(
                "pm10", pm10_series[idx] if idx < len(pm10_series) else None, context_label=ts
            )
            no2_val, err_no2 = sanitize_numeric_reading(
                "nitrogen_dioxide",
                no2_series[idx] if idx < len(no2_series) else None,
                context_label=ts,
            )
            wind_val, err_wind = sanitize_numeric_reading(
                "wind_speed_10m", weather_row.get("wind_speed_10m"), context_label=ts
            )

            for err in (err_pm25, err_pm10, err_no2, err_wind):
                if err is not None:
                    anomalies.append(err)

            if pm25_val is None or pm10_val is None or no2_val is None or wind_val is None:
                continue

            o3_val: float | None = None
            if idx < len(o3_series) and o3_series[idx] is not None:
                o3_val, err_o3 = sanitize_numeric_reading("ozone", o3_series[idx], context_label=ts)
                if err_o3 is not None:
                    anomalies.append(err_o3)

            temp_val: float | None = None
            if weather_row.get("temperature_2m") is not None:
                temp_val, err_temp = sanitize_numeric_reading(
                    "temperature_2m", weather_row.get("temperature_2m"), context_label=ts
                )
                if err_temp is not None:
                    anomalies.append(err_temp)

            try:
                dt = _parse_iso_utc(ts)
            except ValueError:
                anomalies.append(f"[{ts}] invalid ISO timestamp")
                continue

            parsed_points.append(
                HourlyAirPoint(
                    timestamp_utc=dt,
                    pm2_5=round(pm25_val, 2),
                    pm10=round(pm10_val, 2),
                    nitrogen_dioxide=round(no2_val, 2),
                    ozone=round(o3_val, 2) if o3_val is not None else None,
                    wind_speed_10m=round(wind_val, 2),
                    temperature_2m=round(temp_val, 2) if temp_val is not None else None,
                )
            )

        if not parsed_points:
            raise UpstreamDataError("No valid hourly air quality points remained after sanitization")

        ref_hour = (reference_time_utc or datetime.now(UTC)).replace(
            minute=0, second=0, microsecond=0
        )
        upcoming = [pt for pt in parsed_points if pt.timestamp_utc >= ref_hour]
        selected = upcoming[:hours] if upcoming else parsed_points[:hours]
        return selected, anomalies


class OpenAQClient:
    """OpenAQ API v3 ground station client with Rule 10 automatic fallback."""

    def __init__(
        self,
        settings: Settings | None = None,
        http_client: httpx.AsyncClient | None = None,
    ) -> None:
        self.settings = settings or get_settings()
        self._external_client = http_client

    async def fetch_nearest_ground_reading(
        self,
        latitude: float,
        longitude: float,
    ) -> tuple[GroundSensorReading | None, str | None, list[str]]:
        """Query OpenAQ v3 within max_radius_km (default 15 km).

        Returns (GroundSensorReading | None, fallback_reason | None, anomalies).
        Never raises on upstream unavailability so Rule 10 fallback works seamlessly.
        """
        anomalies: list[str] = []
        if not self.settings.openaq_api_key.strip():
            return (
                None,
                "OpenAQ API key not configured; using Open-Meteo regional model.",
                anomalies,
            )

        max_km = self.settings.openaq_max_radius_km
        headers = {"X-API-Key": self.settings.openaq_api_key.strip()}
        params = {
            "coordinates": f"{latitude:.4f},{longitude:.4f}",
            "radius": int(max_km * 1000),
            "parameters_id": 2,  # PM2.5
            "limit": 10,
        }

        async def _query(client: httpx.AsyncClient) -> tuple[GroundSensorReading | None, str | None]:
            loc_resp = await client.get(
                f"{self.settings.openaq_api_url.rstrip('/')}/locations",
                params=params,
                headers=headers,
            )
            loc_resp.raise_for_status()
            locations = (loc_resp.json() or {}).get("results") or []

            candidates: list[tuple[float, dict[str, Any]]] = []
            for loc in locations:
                coords = loc.get("coordinates") or {}
                loc_lat = coords.get("latitude")
                loc_lon = coords.get("longitude")
                raw_distance_m = loc.get("distance")

                if isinstance(raw_distance_m, (int, float)) and not isinstance(raw_distance_m, bool):
                    dist_km = float(raw_distance_m) / 1000.0
                elif isinstance(loc_lat, (int, float)) and isinstance(loc_lon, (int, float)):
                    dist_km = haversine_km(latitude, longitude, float(loc_lat), float(loc_lon))
                else:
                    continue

                if dist_km <= max_km:
                    candidates.append((dist_km, loc))

            if not candidates:
                return None, f"No OpenAQ ground station found within {max_km:.0f} km."

            candidates.sort(key=lambda item: item[0])

            for dist_km, loc in candidates:
                loc_id = loc.get("id")
                if not isinstance(loc_id, int):
                    continue

                sensor_param_map: dict[int, str] = {}
                for sensor in loc.get("sensors") or []:
                    s_id = sensor.get("id")
                    param_name = ((sensor.get("parameter") or {}).get("name") or "").lower()
                    if isinstance(s_id, int) and param_name:
                        sensor_param_map[s_id] = param_name

                latest_resp = await client.get(
                    f"{self.settings.openaq_api_url.rstrip('/')}/locations/{loc_id}/latest",
                    headers=headers,
                )
                latest_resp.raise_for_status()
                latest_rows = (latest_resp.json() or {}).get("results") or []

                pm25_val: float | None = None
                pm10_val: float | None = None
                measured_at: datetime | None = None

                for row in latest_rows:
                    s_id = row.get("sensorsId")
                    param_name = sensor_param_map.get(s_id, "")
                    if param_name == "pm25":
                        clean_val, err = sanitize_numeric_reading(
                            "pm2_5", row.get("value"), context_label=f"openaq:{loc_id}"
                        )
                        if err is not None:
                            anomalies.append(err)
                        elif clean_val is not None:
                            pm25_val = round(clean_val, 2)
                            utc_raw = (row.get("datetime") or {}).get("utc")
                            if isinstance(utc_raw, str):
                                try:
                                    measured_at = _parse_iso_utc(utc_raw)
                                except ValueError:
                                    anomalies.append(f"[openaq:{loc_id}] invalid datetime {utc_raw!r}")
                    elif param_name == "pm10":
                        clean_pm10, err_pm10 = sanitize_numeric_reading(
                            "pm10", row.get("value"), context_label=f"openaq:{loc_id}"
                        )
                        if err_pm10 is not None:
                            anomalies.append(err_pm10)
                        elif clean_pm10 is not None:
                            pm10_val = round(clean_pm10, 2)

                if pm25_val is not None:
                    station_name = str(loc.get("name") or f"Station {loc_id}")
                    provider_name = (loc.get("provider") or {}).get("name")
                    return (
                        GroundSensorReading(
                            location_id=loc_id,
                            station_name=station_name,
                            distance_km=round(dist_km, 2),
                            pm2_5=pm25_val,
                            pm10=pm10_val,
                            measured_at_utc=measured_at,
                            provider=str(provider_name) if provider_name else None,
                        ),
                        None,
                    )

            return None, f"OpenAQ stations within {max_km:.0f} km lacked valid PM2.5 readings."

        try:
            if self._external_client is not None:
                reading, reason = await _query(self._external_client)
            else:
                async with httpx.AsyncClient(
                    timeout=self.settings.http_timeout_seconds
                ) as client:
                    reading, reason = await _query(client)
            return reading, reason, anomalies
        except (httpx.HTTPError, ValueError) as exc:
            anomalies.append(f"[openaq] fallback triggered due to upstream error: {exc}")
            return None, f"OpenAQ unavailable ({exc}); using Open-Meteo regional model.", anomalies
