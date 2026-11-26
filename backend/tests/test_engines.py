"""Unit tests for deterministic math engines and Rule 09 validation."""

from __future__ import annotations

import math
from datetime import UTC, datetime, timedelta

import pytest
from app.schemas.air import (
    AirQualityCategory,
    GroundSensorReading,
    HourlyAirPoint,
    VentilationStatus,
)
from app.schemas.tools import (
    BudgetTier,
    CADRRequest,
    CommuteMode,
    CommuteRouteType,
    CookingFuel,
    HabitImpactRequest,
    HabitType,
    HouseholdProfileBase,
)
from app.services.clients import REGIONAL_FALLBACK_BADGE
from app.services.engines import (
    analyze_diurnal_air_plan,
    calculate_room_cadr,
    compute_percentile,
    simulate_habit_impact,
)
from app.services.validation import sanitize_numeric_reading
from pydantic import ValidationError


def _make_24h_points(
    pm25_values: list[float],
    wind_values: list[float],
    start: datetime | None = None,
) -> list[HourlyAirPoint]:
    base = start or datetime(2026, 11, 26, 0, 0, tzinfo=UTC)
    return [
        HourlyAirPoint(
            timestamp_utc=base + timedelta(hours=i),
            pm2_5=pm25_values[i],
            pm10=pm25_values[i] * 1.5,
            nitrogen_dioxide=35.0,
            ozone=25.0,
            wind_speed_10m=wind_values[i],
            temperature_2m=18.0,
        )
        for i in range(len(pm25_values))
    ]


def test_compute_percentile_linear_interpolation() -> None:
    assert compute_percentile([10.0, 20.0, 30.0, 40.0], 25.0) == pytest.approx(17.5)
    assert compute_percentile([42.0], 25.0) == 42.0
    with pytest.raises(ValueError):
        compute_percentile([], 25.0)


def test_diurnal_air_plan_identifies_contiguous_ventilation_windows() -> None:
    # 24 hours: 6 lowest PM2.5 hours (<= 40.0) are hours 11,12,13,14,15,17 (P25 = 100.0).
    # Hours 11 and 15 have low wind (4.0 km/h), and hour 16 has high PM2.5 (125.0),
    # yielding two clean contiguous windows: [12:00..15:00) (3h) and [17:00..18:00) (1h).
    pm25 = [120.0] * 11 + [31.0, 30.0, 35.0, 40.0, 38.0, 125.0, 32.0] + [130.0] * 6
    wind = [4.0] * 11 + [4.0, 10.0, 12.0, 9.0, 4.0, 11.0, 8.0] + [5.0] * 6
    points = _make_24h_points(pm25, wind)

    plan = analyze_diurnal_air_plan(
        latitude=28.6139,
        longitude=77.2090,
        hourly_forecast=points,
        ground_station=None,
        fallback_reason="No sensor within 15 km",
    )

    assert plan.ventilation_status == VentilationStatus.VENTILATION_WINDOWS_AVAILABLE
    assert plan.using_regional_fallback is True
    assert plan.source_badge == REGIONAL_FALLBACK_BADGE
    assert len(plan.open_windows) == 2

    first_win, second_win = plan.open_windows
    assert first_win.start_time_utc == datetime(2026, 11, 26, 12, 0, tzinfo=UTC)
    assert first_win.end_time_utc == datetime(2026, 11, 26, 15, 0, tzinfo=UTC)
    assert first_win.duration_hours == 3
    assert first_win.avg_pm2_5 == pytest.approx(35.0)
    assert first_win.avg_wind_speed_kmh == pytest.approx(10.33, abs=0.01)

    assert second_win.start_time_utc == datetime(2026, 11, 26, 17, 0, tzinfo=UTC)
    assert second_win.end_time_utc == datetime(2026, 11, 26, 18, 0, tzinfo=UTC)
    assert second_win.duration_hours == 1


def test_diurnal_air_plan_severe_smog_forces_keep_sealed() -> None:
    # Daily minimum PM2.5 > 150 µg/m³ must close all windows even with strong wind
    pm25 = [165.0 + i for i in range(24)]
    wind = [18.0] * 24
    points = _make_24h_points(pm25, wind)
    station = GroundSensorReading(
        location_id=8118,
        station_name="New Delhi US Embassy",
        distance_km=4.5,
        pm2_5=210.5,
        pm10=320.0,
    )

    plan = analyze_diurnal_air_plan(
        latitude=28.6139,
        longitude=77.2090,
        hourly_forecast=points,
        ground_station=station,
    )

    assert plan.daily_min_pm2_5 == 165.0
    assert plan.open_windows == []
    assert plan.ventilation_status == VentilationStatus.KEEP_SEALED_USE_FILTRATION
    assert "KEEP_SEALED_USE_FILTRATION" in plan.advisory_flags
    assert plan.air_quality_category == AirQualityCategory.VERY_POOR_SEVERE
    assert plan.using_regional_fallback is False
    assert "New Delhi US Embassy" in plan.source_badge


def test_diurnal_air_plan_stagnant_air_returns_empty_windows() -> None:
    pm25 = [55.0] * 24
    wind = [3.5] * 24  # Below 8.0 km/h threshold
    points = _make_24h_points(pm25, wind)

    plan = analyze_diurnal_air_plan(
        latitude=19.0760,
        longitude=72.8777,
        hourly_forecast=points,
    )

    assert plan.open_windows == []
    assert plan.ventilation_status == VentilationStatus.STAGNANT_AIR_MINIMIZE_VENTILATION
    assert "STAGNANT_AIR_LOW_WIND_DISPERSION" in plan.advisory_flags


def test_calculate_room_cadr_exact_formula_and_budget_notes() -> None:
    result = calculate_room_cadr(
        CADRRequest(
            length_m=4.0,
            width_m=5.0,
            height_m=3.0,
            target_ach=5.0,
            budget_tier=BudgetTier.ZERO_COST,
        )
    )
    assert result.room_volume_m3 == 60.0
    assert result.cadr_m3_per_h == 300.0
    assert result.cadr_cfm == pytest.approx(300.0 / 1.699, abs=0.01)
    assert "Zero-cost" in result.budget_alignment_note

    diy_result = calculate_room_cadr(
        CADRRequest(
            length_m=4.0,
            width_m=5.0,
            height_m=3.0,
            target_ach=5.0,
            budget_tier=BudgetTier.DIY_LOW_COST,
        )
    )
    assert "Corsi-Rosenthal" in diy_result.budget_alignment_note

    with pytest.raises(ValidationError):
        CADRRequest(length_m=0.0, width_m=4.0, height_m=3.0)


def test_simulate_habit_impact_commute_shift_and_rule04_rule06_warnings() -> None:
    # 1. Car -> Metro/Bus, 10 km one-way round trip (20 km/day), 5 days/week
    car_to_metro = simulate_habit_impact(
        HabitImpactRequest(
            habit_type=HabitType.COMMUTE_SHIFT,
            params={
                "from_mode": CommuteMode.PETROL_DIESEL_CAR,
                "to_mode": CommuteMode.PUBLIC_BUS_METRO,
                "distance_km_one_way": 10.0,
                "round_trip": True,
                "days_per_week": 5,
            },
        )
    )
    # (170 - 22) * 20 = 2960 g/day
    assert car_to_metro.daily_co2_saved_g == pytest.approx(2960.0)
    assert car_to_metro.weekly_co2_saved_kg == pytest.approx(14.8)
    assert car_to_metro.annual_co2_saved_kg == pytest.approx(769.6)
    assert car_to_metro.exposure_warning_triggered is False

    # 2. Walk/Cycle on arterial highway during severe smog triggers Rule 06 (2.2x) AND Rule 04
    profile = HouseholdProfileBase(
        location_name="Delhi NCR",
        latitude=28.61,
        longitude=77.20,
        commute_distance_km=6.0,
        cooking_fuel=CookingFuel.BIOMASS,
        has_exhaust_fan=False,
    )
    risky_walk = simulate_habit_impact(
        HabitImpactRequest(
            habit_type=HabitType.COMMUTE_SHIFT,
            params={
                "from_mode": CommuteMode.PETROL_TWO_WHEELER,
                "to_mode": CommuteMode.WALK_CYCLE,
                "route_type": CommuteRouteType.ARTERIAL_HIGHWAY,
                "ambient_pm2_5": 185.0,
                "round_trip": False,
                "days_per_week": 5,
            },
            household_profile=profile,
        )
    )
    # Uses profile commute_distance_km = 6.0 km one-way: 45 * 6 = 270 g/day
    assert risky_walk.daily_co2_saved_g == pytest.approx(270.0)
    assert risky_walk.minute_ventilation_multiplier == pytest.approx(2.2)
    assert risky_walk.exposure_warning_triggered is True
    assert risky_walk.severe_smog_override is True
    assert len(risky_walk.warnings) == 2


def test_simulate_habit_impact_kitchen_and_wet_mopping() -> None:
    profile = HouseholdProfileBase(
        location_name="Kanpur",
        latitude=26.45,
        longitude=80.33,
        cooking_fuel=CookingFuel.BIOMASS,
        has_exhaust_fan=False,
        budget_tier=BudgetTier.ZERO_COST,
    )
    kitchen = simulate_habit_impact(
        HabitImpactRequest(
            habit_type=HabitType.KITCHEN_EXHAUST_AND_LID,
            params={"meals_per_day": 3},
            household_profile=profile,
        )
    )
    assert kitchen.indoor_pm_reduction_pct_min == 50.0
    assert kitchen.indoor_pm_reduction_pct_max == 65.0
    assert len(kitchen.warnings) == 2

    mopping = simulate_habit_impact(
        HabitImpactRequest(
            habit_type=HabitType.WET_MOPPING_OVER_DRY_SWEEPING,
            params={"sessions_per_week": 7},
        )
    )
    assert mopping.indoor_pm_reduction_pct_min == 40.0
    assert mopping.indoor_pm_reduction_pct_max == 60.0
    assert mopping.estimated_cost_inr == 0


def test_rule09_sanitization_catches_malformed_and_out_of_bounds_values() -> None:
    assert sanitize_numeric_reading("pm2_5", 42.5)[0] == 42.5
    assert sanitize_numeric_reading("pm2_5", -999.0)[0] is None
    assert sanitize_numeric_reading("pm2_5", 9999.0)[0] is None
    assert sanitize_numeric_reading("pm2_5", math.nan)[0] is None
    assert sanitize_numeric_reading("pm2_5", math.inf)[0] is None
    assert sanitize_numeric_reading("pm2_5", True)[0] is None
    assert sanitize_numeric_reading("wind_speed_10m", "fast")[0] is None
    assert sanitize_numeric_reading("temperature_2m", -150.0)[0] is None
