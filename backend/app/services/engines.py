"""Deterministic environmental intelligence engines (Tools 1, 2, and 3).

No LLM arithmetic is ever permitted (Rule 01). All math, threshold checks,
percentile calculations, CADR sizing, and emission/exposure deltas execute here
and return strictly validated Pydantic schemas (Rule 09).
"""

from __future__ import annotations

import asyncio
from datetime import UTC, datetime, timedelta

from app.schemas.air import (
    AirQualityCategory,
    DiurnalAirPlan,
    GroundSensorReading,
    HourlyAirPoint,
    VentilationStatus,
    VentilationWindow,
)
from app.schemas.tools import (
    BudgetTier,
    CADRRequest,
    CADRResult,
    CommuteMode,
    CommuteRouteType,
    CommuteShiftParams,
    CookingFuel,
    HabitImpactRequest,
    HabitImpactResult,
    HabitType,
    KitchenExhaustParams,
    WetMoppingParams,
)
from app.services.clients import (
    REGIONAL_FALLBACK_BADGE,
    OpenAQClient,
    OpenMeteoClient,
)

# Emission factors in g CO2 / km
COMMUTE_EMISSION_FACTORS_G_PER_KM: dict[CommuteMode, float] = {
    CommuteMode.PETROL_DIESEL_CAR: 170.0,
    CommuteMode.PETROL_TWO_WHEELER: 45.0,
    CommuteMode.PUBLIC_BUS_METRO: 22.0,
    CommuteMode.WALK_CYCLE: 0.0,
}

# Ventilation, CADR, and exposure constants
VENTILATION_MIN_WIND_KMH = 8.0
SEVERE_SMOG_PM25_THRESHOLD = 150.0
CADR_M3H_TO_CFM_DIVISOR = 1.699
ARTERIAL_MINUTE_VENTILATION_MULTIPLIER = 2.2
KITCHEN_EXHAUST_PM_REDUCTION_RANGE = (50.0, 65.0)
WET_MOPPING_DUST_REDUCTION_RANGE = (40.0, 60.0)


def compute_percentile(values: list[float], percentile: float) -> float:
    """Compute linear-interpolated percentile (0..100) without external dependencies."""
    if not values:
        raise ValueError("Cannot compute percentile of an empty list")
    if percentile < 0.0 or percentile > 100.0:
        raise ValueError("Percentile must be between 0 and 100")

    ordered = sorted(values)
    if len(ordered) == 1:
        return ordered[0]

    rank = (percentile / 100.0) * (len(ordered) - 1)
    low_idx = int(rank)
    high_idx = min(low_idx + 1, len(ordered) - 1)
    fraction = rank - low_idx
    return ordered[low_idx] + fraction * (ordered[high_idx] - ordered[low_idx])


def classify_pm2_5(pm2_5: float) -> AirQualityCategory:
    """Map PM2.5 (µg/m³) into coarse advisory categories."""
    if pm2_5 <= 30.0:
        return AirQualityCategory.GOOD
    if pm2_5 <= 60.0:
        return AirQualityCategory.MODERATE
    if pm2_5 <= SEVERE_SMOG_PM25_THRESHOLD:
        return AirQualityCategory.POOR
    return AirQualityCategory.VERY_POOR_SEVERE


def analyze_diurnal_air_plan(
    *,
    latitude: float,
    longitude: float,
    hourly_forecast: list[HourlyAirPoint],
    ground_station: GroundSensorReading | None = None,
    fallback_reason: str | None = None,
    sanitized_anomalies: list[str] | None = None,
    generated_at_utc: datetime | None = None,
) -> DiurnalAirPlan:
    """Pure deterministic Tool 1 computation over sanitized forecast & sensor inputs."""
    if not hourly_forecast:
        raise ValueError("hourly_forecast must contain at least one HourlyAirPoint")

    ordered_hours = sorted(hourly_forecast, key=lambda pt: pt.timestamp_utc)
    pm25_values = [pt.pm2_5 for pt in ordered_hours]

    p25_pm25 = round(compute_percentile(pm25_values, 25.0), 2)
    daily_min_pm25 = round(min(pm25_values), 2)
    daily_max_pm25 = round(max(pm25_values), 2)
    current_pm25 = round(
        ground_station.pm2_5 if ground_station is not None else ordered_hours[0].pm2_5,
        2,
    )

    advisory_flags: list[str] = []
    open_windows: list[VentilationWindow] = []

    if daily_min_pm25 > SEVERE_SMOG_PM25_THRESHOLD:
        ventilation_status = VentilationStatus.KEEP_SEALED_USE_FILTRATION
        advisory_flags.append("KEEP_SEALED_USE_FILTRATION")
    else:
        contiguous_runs: list[list[HourlyAirPoint]] = []
        current_run: list[HourlyAirPoint] = []

        for pt in ordered_hours:
            meets_threshold = (
                pt.pm2_5 <= p25_pm25 and pt.wind_speed_10m >= VENTILATION_MIN_WIND_KMH
            )
            if meets_threshold:
                if current_run and (pt.timestamp_utc - current_run[-1].timestamp_utc) == timedelta(
                    hours=1
                ):
                    current_run.append(pt)
                else:
                    if current_run:
                        contiguous_runs.append(current_run)
                    current_run = [pt]
            else:
                if current_run:
                    contiguous_runs.append(current_run)
                    current_run = []
        if current_run:
            contiguous_runs.append(current_run)

        for run in contiguous_runs:
            duration = len(run)
            open_windows.append(
                VentilationWindow(
                    start_time_utc=run[0].timestamp_utc,
                    end_time_utc=run[-1].timestamp_utc + timedelta(hours=1),
                    duration_hours=duration,
                    avg_pm2_5=round(sum(p.pm2_5 for p in run) / duration, 2),
                    max_pm2_5=round(max(p.pm2_5 for p in run), 2),
                    avg_wind_speed_kmh=round(sum(p.wind_speed_10m for p in run) / duration, 2),
                )
            )

        if open_windows:
            ventilation_status = VentilationStatus.VENTILATION_WINDOWS_AVAILABLE
        else:
            ventilation_status = VentilationStatus.STAGNANT_AIR_MINIMIZE_VENTILATION
            advisory_flags.append("STAGNANT_AIR_LOW_WIND_DISPERSION")

    if current_pm25 > SEVERE_SMOG_PM25_THRESHOLD and "SEVERE_CURRENT_OUTDOOR_PM25" not in advisory_flags:
        advisory_flags.append("SEVERE_CURRENT_OUTDOOR_PM25")

    if ground_station is None:
        using_regional_fallback = True
        source_badge = REGIONAL_FALLBACK_BADGE
    else:
        using_regional_fallback = False
        source_badge = (
            f"Ground Calibrated ({ground_station.station_name}, "
            f"{ground_station.distance_km:.1f} km)"
        )

    return DiurnalAirPlan(
        latitude=latitude,
        longitude=longitude,
        generated_at_utc=generated_at_utc or datetime.now(UTC),
        current_pm2_5=current_pm25,
        daily_min_pm2_5=daily_min_pm25,
        daily_max_pm2_5=daily_max_pm25,
        percentile_25_pm2_5=p25_pm25,
        air_quality_category=classify_pm2_5(current_pm25),
        ventilation_status=ventilation_status,
        advisory_flags=advisory_flags,
        open_windows=open_windows,
        hourly_forecast=ordered_hours,
        ground_station=ground_station,
        using_regional_fallback=using_regional_fallback,
        source_badge=source_badge,
        fallback_reason=fallback_reason,
        sanitized_anomalies=sanitized_anomalies or [],
    )


async def get_diurnal_air_plan(
    latitude: float,
    longitude: float,
    *,
    open_meteo_client: OpenMeteoClient | None = None,
    openaq_client: OpenAQClient | None = None,
    reference_time_utc: datetime | None = None,
) -> DiurnalAirPlan:
    """Tool 1: Fetch Open-Meteo + OpenAQ data and compute the deterministic diurnal air plan."""
    meteo = open_meteo_client or OpenMeteoClient()
    openaq = openaq_client or OpenAQClient()

    (hourly_points, meteo_anomalies), (ground_station, fallback_reason, openaq_anomalies) = (
        await asyncio.gather(
            meteo.fetch_hourly_forecast(
                latitude, longitude, hours=24, reference_time_utc=reference_time_utc
            ),
            openaq.fetch_nearest_ground_reading(latitude, longitude),
        )
    )

    return analyze_diurnal_air_plan(
        latitude=latitude,
        longitude=longitude,
        hourly_forecast=hourly_points,
        ground_station=ground_station,
        fallback_reason=fallback_reason,
        sanitized_anomalies=[*meteo_anomalies, *openaq_anomalies],
        generated_at_utc=reference_time_utc or datetime.now(UTC),
    )


def calculate_room_cadr(request: CADRRequest) -> CADRResult:
    """Tool 2: Compute exact Clean Air Delivery Rate in m³/h and CFM."""
    raw_volume = request.length_m * request.width_m * request.height_m
    raw_cadr_m3_h = raw_volume * request.target_ach
    raw_cadr_cfm = raw_cadr_m3_h / CADR_M3H_TO_CFM_DIVISOR

    cadr_m3_h = round(raw_cadr_m3_h, 2)
    cadr_cfm = round(raw_cadr_cfm, 2)
    room_volume = round(raw_volume, 2)

    if request.budget_tier == BudgetTier.ZERO_COST:
        budget_note = (
            "Zero-cost household profile: prioritize window draft sealing, wet mopping, "
            "and scheduled safe ventilation windows rather than purchasing purifier hardware."
        )
    elif request.budget_tier == BudgetTier.DIY_LOW_COST:
        budget_note = (
            f"DIY low-cost target: size one or more Corsi-Rosenthal MERV-13 box fan units "
            f"to reach at least {cadr_m3_h} m³/h ({cadr_cfm} CFM) for {request.target_ach:g} ACH."
        )
    else:
        budget_note = (
            f"Target purification capacity for {room_volume} m³ at {request.target_ach:g} ACH: "
            f"{cadr_m3_h} m³/h ({cadr_cfm} CFM)."
        )

    return CADRResult(
        length_m=request.length_m,
        width_m=request.width_m,
        height_m=request.height_m,
        target_ach=request.target_ach,
        room_volume_m3=room_volume,
        cadr_m3_per_h=cadr_m3_h,
        cadr_cfm=cadr_cfm,
        budget_alignment_note=budget_note,
    )


def _simulate_commute_shift(
    params: CommuteShiftParams,
    request: HabitImpactRequest,
) -> HabitImpactResult:
    """Deterministic CO2 & inhaled-dose calculation for commute shifts."""
    profile = request.household_profile
    one_way_km = params.distance_km_one_way
    if one_way_km is None:
        if profile is not None and profile.commute_distance_km > 0:
            one_way_km = profile.commute_distance_km
        else:
            raise ValueError(
                "distance_km_one_way is required when household_profile.commute_distance_km is 0 or unset"
            )

    daily_km = one_way_km * (2.0 if params.round_trip else 1.0)
    ef_from = COMMUTE_EMISSION_FACTORS_G_PER_KM[params.from_mode]
    ef_to = COMMUTE_EMISSION_FACTORS_G_PER_KM[params.to_mode]

    daily_co2_saved_g = round((ef_from - ef_to) * daily_km, 2)
    weekly_co2_saved_kg = round((daily_co2_saved_g * params.days_per_week) / 1000.0, 3)
    annual_co2_saved_kg = round((daily_co2_saved_g * params.days_per_week * 52) / 1000.0, 2)

    warnings: list[str] = []
    vent_multiplier: float | None = None
    exposure_warning = False
    severe_override = False

    if params.to_mode == CommuteMode.WALK_CYCLE:
        if params.route_type == CommuteRouteType.ARTERIAL_HIGHWAY:
            vent_multiplier = ARTERIAL_MINUTE_VENTILATION_MULTIPLIER
            exposure_warning = True
            warnings.append(
                f"Inhaled-dose warning (Rule 06): walking/cycling on an arterial highway "
                f"applies a {ARTERIAL_MINUTE_VENTILATION_MULTIPLIER}x respiratory minute-ventilation "
                "multiplier; route via an OpenStreetMap green/residential corridor instead."
            )
        if params.ambient_pm2_5 is not None and params.ambient_pm2_5 > SEVERE_SMOG_PM25_THRESHOLD:
            severe_override = True
            warnings.append(
                f"Severe smog survival priority (Rule 04): ambient PM2.5 is {params.ambient_pm2_5} µg/m³ "
                "(> 150 µg/m³). Prioritize enclosed transit and an N95/FFP2 mask over outdoor active commuting."
            )

    summary = (
        f"Switching {daily_km:.1f} km/day ({params.days_per_week} days/week) from "
        f"{params.from_mode.value} to {params.to_mode.value} saves {daily_co2_saved_g} g CO2/day "
        f"({weekly_co2_saved_kg} kg/week, {annual_co2_saved_kg} kg/year)."
    )

    return HabitImpactResult(
        habit_type=HabitType.COMMUTE_SHIFT,
        daily_co2_saved_g=daily_co2_saved_g,
        weekly_co2_saved_kg=weekly_co2_saved_kg,
        annual_co2_saved_kg=annual_co2_saved_kg,
        minute_ventilation_multiplier=vent_multiplier,
        exposure_warning_triggered=exposure_warning,
        severe_smog_override=severe_override,
        estimated_cost_inr=0,
        warnings=warnings,
        summary=summary,
    )


def _simulate_kitchen_exhaust(
    params: KitchenExhaustParams,
    request: HabitImpactRequest,
) -> HabitImpactResult:
    """Deterministic indoor PM2.5 peak reduction range for cooking controls."""
    profile = request.household_profile
    warnings: list[str] = []

    if profile is not None and not profile.has_exhaust_fan:
        warnings.append(
            "Household profile indicates no kitchen exhaust fan: keep pot lids on, cook near an "
            "open window only during safe ventilation windows, and seal interior doors during severe smog."
        )
    if profile is not None and profile.cooking_fuel in (CookingFuel.BIOMASS, CookingFuel.MIXED):
        warnings.append(
            "Biomass/mixed cooking fuel detected: prioritize cross-draft venting during cooking "
            "windows and isolate sleeping areas from cooking smoke."
        )

    low_pct, high_pct = KITCHEN_EXHAUST_PM_REDUCTION_RANGE
    summary = (
        f"Running kitchen exhaust and covering pots across {params.meals_per_day} meals/day "
        f"reduces cooking PM2.5 peak exposure by {low_pct:g}%-{high_pct:g}%."
    )

    return HabitImpactResult(
        habit_type=HabitType.KITCHEN_EXHAUST_AND_LID,
        indoor_pm_reduction_pct_min=low_pct,
        indoor_pm_reduction_pct_max=high_pct,
        estimated_cost_inr=0,
        warnings=warnings,
        summary=summary,
    )


def _simulate_wet_mopping(params: WetMoppingParams) -> HabitImpactResult:
    """Deterministic indoor coarse/fine dust resuspension reduction for wet mopping."""
    low_pct, high_pct = WET_MOPPING_DUST_REDUCTION_RANGE
    summary = (
        f"Replacing dry sweeping with wet mopping ({params.sessions_per_week} sessions/week) "
        f"cuts indoor dust resuspension by {low_pct:g}%-{high_pct:g}% at zero hardware cost."
    )
    return HabitImpactResult(
        habit_type=HabitType.WET_MOPPING_OVER_DRY_SWEEPING,
        indoor_pm_reduction_pct_min=low_pct,
        indoor_pm_reduction_pct_max=high_pct,
        estimated_cost_inr=0,
        warnings=[],
        summary=summary,
    )


def simulate_habit_impact(request: HabitImpactRequest) -> HabitImpactResult:
    """Tool 3: Simulate deterministic CO2 or indoor PM2.5 impact of a household habit shift."""
    params = request.params
    if isinstance(params, CommuteShiftParams):
        return _simulate_commute_shift(params, request)
    if isinstance(params, KitchenExhaustParams):
        return _simulate_kitchen_exhaust(params, request)
    if isinstance(params, WetMoppingParams):
        return _simulate_wet_mopping(params)
    raise ValueError(f"Unsupported habit parameter payload: {type(params).__name__}")
