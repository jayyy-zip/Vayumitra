"""Schemas for diurnal air quality planning and OpenAQ/Open-Meteo data."""

from datetime import datetime
from enum import StrEnum

from pydantic import BaseModel, ConfigDict, Field


class AirQualityCategory(StrEnum):
    """Coarse ambient PM2.5 hazard categories aligned with daily thresholds."""

    GOOD = "good"
    MODERATE = "moderate"
    POOR = "poor"
    VERY_POOR_SEVERE = "very_poor_severe"


class VentilationStatus(StrEnum):
    """Deterministic outcome of the 24-hour ventilation window analyzer."""

    VENTILATION_WINDOWS_AVAILABLE = "VENTILATION_WINDOWS_AVAILABLE"
    KEEP_SEALED_USE_FILTRATION = "KEEP_SEALED_USE_FILTRATION"
    STAGNANT_AIR_MINIMIZE_VENTILATION = "STAGNANT_AIR_MINIMIZE_VENTILATION"


class HourlyAirPoint(BaseModel):
    """Single synchronized hourly forecast record from Open-Meteo."""

    model_config = ConfigDict(extra="forbid")

    timestamp_utc: datetime
    pm2_5: float = Field(ge=0.0, le=2000.0, description="PM2.5 in µg/m³")
    pm10: float = Field(ge=0.0, le=5000.0, description="PM10 in µg/m³")
    nitrogen_dioxide: float = Field(ge=0.0, le=2000.0, description="NO2 in µg/m³")
    ozone: float | None = Field(default=None, ge=0.0, le=1000.0, description="O3 in µg/m³")
    wind_speed_10m: float = Field(ge=0.0, le=250.0, description="10m wind speed in km/h")
    temperature_2m: float | None = Field(default=None, ge=-90.0, le=65.0, description="Temp in °C")


class VentilationWindow(BaseModel):
    """Contiguous safe ventilation window meeting PM2.5 <= P25 and wind >= 8.0 km/h."""

    model_config = ConfigDict(extra="forbid")

    start_time_utc: datetime
    end_time_utc: datetime
    duration_hours: int = Field(ge=1, le=24)
    avg_pm2_5: float = Field(ge=0.0, le=2000.0)
    max_pm2_5: float = Field(ge=0.0, le=2000.0)
    avg_wind_speed_kmh: float = Field(ge=0.0, le=250.0)


class GroundSensorReading(BaseModel):
    """Verified OpenAQ v3 ground monitoring station reading within 15 km."""

    model_config = ConfigDict(extra="forbid")

    location_id: int
    station_name: str = Field(min_length=1, max_length=200)
    distance_km: float = Field(ge=0.0, le=15.0)
    pm2_5: float = Field(ge=0.0, le=2000.0)
    pm10: float | None = Field(default=None, ge=0.0, le=5000.0)
    measured_at_utc: datetime | None = None
    provider: str | None = Field(default=None, max_length=120)


class DiurnalAirPlan(BaseModel):
    """Deterministic output of Tool 1: get_diurnal_air_plan(lat, lon)."""

    model_config = ConfigDict(extra="forbid")

    latitude: float = Field(ge=-90.0, le=90.0)
    longitude: float = Field(ge=-180.0, le=180.0)
    generated_at_utc: datetime
    current_pm2_5: float = Field(ge=0.0, le=2000.0)
    daily_min_pm2_5: float = Field(ge=0.0, le=2000.0)
    daily_max_pm2_5: float = Field(ge=0.0, le=2000.0)
    percentile_25_pm2_5: float = Field(ge=0.0, le=2000.0)
    air_quality_category: AirQualityCategory
    ventilation_status: VentilationStatus
    advisory_flags: list[str] = Field(default_factory=list)
    open_windows: list[VentilationWindow] = Field(default_factory=list)
    hourly_forecast: list[HourlyAirPoint] = Field(min_length=1, max_length=48)
    ground_station: GroundSensorReading | None = None
    using_regional_fallback: bool
    source_badge: str = Field(min_length=1, max_length=200)
    fallback_reason: str | None = None
    sanitized_anomalies: list[str] = Field(default_factory=list)
