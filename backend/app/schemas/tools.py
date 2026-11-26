"""Schemas for CADR calculator, habit impact simulator, profiles, and community pins."""

from datetime import datetime
from enum import StrEnum
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, model_validator


class CookingFuel(StrEnum):
    LPG = "lpg"
    INDUCTION = "induction"
    BIOMASS = "biomass"
    MIXED = "mixed"


class BudgetTier(StrEnum):
    ZERO_COST = "zero_cost"
    DIY_LOW_COST = "diy_low_cost"
    APPLIANCE_READY = "appliance_ready"


class VulnerabilityTag(StrEnum):
    CHILD = "child"
    ELDERLY = "elderly"
    ASTHMA_SENSITIVITY = "asthma_sensitivity"
    PREGNANT = "pregnant"
    CARDIOVASCULAR_SENSITIVITY = "cardiovascular_sensitivity"


class CommuteMode(StrEnum):
    PETROL_DIESEL_CAR = "petrol_diesel_car"
    PETROL_TWO_WHEELER = "petrol_two_wheeler"
    PUBLIC_BUS_METRO = "public_bus_metro"
    WALK_CYCLE = "walk_cycle"


class CommuteRouteType(StrEnum):
    GREEN_RESIDENTIAL = "green_residential"
    ARTERIAL_HIGHWAY = "arterial_highway"


class HabitType(StrEnum):
    COMMUTE_SHIFT = "commute_shift"
    KITCHEN_EXHAUST_AND_LID = "kitchen_exhaust_and_lid"
    WET_MOPPING_OVER_DRY_SWEEPING = "wet_mopping_over_dry_sweeping"


class PinType(StrEnum):
    CLEAN_AIR_SHELTER = "clean_air_shelter"
    SMOKE_HOTSPOT = "smoke_hotspot"
    CARPOOL_ROUTE = "carpool_route"


class HouseholdProfileBase(BaseModel):
    """Household environmental & socioeconomic context for personalized guidance."""

    model_config = ConfigDict(extra="forbid")

    location_name: str = Field(min_length=1, max_length=200)
    latitude: float = Field(ge=-90.0, le=90.0)
    longitude: float = Field(ge=-180.0, le=180.0)
    floor_level: int = Field(default=1, ge=-3, le=150)
    near_main_road: bool = False
    cooking_fuel: CookingFuel = CookingFuel.LPG
    has_exhaust_fan: bool = False
    budget_tier: BudgetTier = BudgetTier.ZERO_COST
    vulnerable_members: list[VulnerabilityTag] = Field(default_factory=list)
    primary_commute_mode: CommuteMode | None = None
    commute_distance_km: float = Field(default=0.0, ge=0.0, le=300.0)


class HouseholdProfileCreate(HouseholdProfileBase):
    """Payload to create a household profile."""


class HouseholdProfileUpdate(BaseModel):
    """Partial update payload for conversational household profiling."""

    model_config = ConfigDict(extra="forbid")

    location_name: str | None = Field(default=None, min_length=1, max_length=200)
    latitude: float | None = Field(default=None, ge=-90.0, le=90.0)
    longitude: float | None = Field(default=None, ge=-180.0, le=180.0)
    floor_level: int | None = Field(default=None, ge=-3, le=150)
    near_main_road: bool | None = None
    cooking_fuel: CookingFuel | None = None
    has_exhaust_fan: bool | None = None
    budget_tier: BudgetTier | None = None
    vulnerable_members: list[VulnerabilityTag] | None = None
    primary_commute_mode: CommuteMode | None = None
    commute_distance_km: float | None = Field(default=None, ge=0.0, le=300.0)


class HouseholdProfileRead(HouseholdProfileBase):
    """Persisted household profile record."""

    model_config = ConfigDict(extra="forbid", from_attributes=True)

    user_id: UUID
    updated_at: datetime


class CADRRequest(BaseModel):
    """Input schema for Tool 2: calculate_room_cadr."""

    model_config = ConfigDict(extra="forbid")

    length_m: float = Field(gt=0.0, le=100.0, description="Room length in meters")
    width_m: float = Field(gt=0.0, le=100.0, description="Room width in meters")
    height_m: float = Field(gt=0.0, le=20.0, description="Ceiling height in meters")
    target_ach: float = Field(default=5.0, ge=1.0, le=20.0, description="Air changes per hour")
    budget_tier: BudgetTier | None = None


class CADRResult(BaseModel):
    """Deterministic output schema for Tool 2: calculate_room_cadr."""

    model_config = ConfigDict(extra="forbid")

    length_m: float
    width_m: float
    height_m: float
    target_ach: float
    room_volume_m3: float = Field(gt=0.0)
    cadr_m3_per_h: float = Field(gt=0.0)
    cadr_cfm: float = Field(gt=0.0)
    budget_alignment_note: str


class CommuteShiftParams(BaseModel):
    """Parameters for commute mode shift impact simulation."""

    model_config = ConfigDict(extra="forbid")

    habit_type: Literal[HabitType.COMMUTE_SHIFT] = HabitType.COMMUTE_SHIFT
    from_mode: CommuteMode
    to_mode: CommuteMode
    distance_km_one_way: float | None = Field(default=None, gt=0.0, le=300.0)
    round_trip: bool = True
    days_per_week: int = Field(default=5, ge=1, le=7)
    route_type: CommuteRouteType = CommuteRouteType.GREEN_RESIDENTIAL
    ambient_pm2_5: float | None = Field(default=None, ge=0.0, le=2000.0)


class KitchenExhaustParams(BaseModel):
    """Parameters for kitchen exhaust + covered pot simulation."""

    model_config = ConfigDict(extra="forbid")

    habit_type: Literal[HabitType.KITCHEN_EXHAUST_AND_LID] = HabitType.KITCHEN_EXHAUST_AND_LID
    meals_per_day: int = Field(default=2, ge=1, le=6)


class WetMoppingParams(BaseModel):
    """Parameters for replacing dry sweeping with wet mopping."""

    model_config = ConfigDict(extra="forbid")

    habit_type: Literal[HabitType.WET_MOPPING_OVER_DRY_SWEEPING] = (
        HabitType.WET_MOPPING_OVER_DRY_SWEEPING
    )
    sessions_per_week: int = Field(default=7, ge=1, le=14)


HabitParamsUnion = CommuteShiftParams | KitchenExhaustParams | WetMoppingParams


class HabitImpactRequest(BaseModel):
    """Input schema for Tool 3: simulate_habit_impact."""

    model_config = ConfigDict(extra="forbid")

    habit_type: HabitType
    params: HabitParamsUnion = Field(discriminator="habit_type")
    household_profile: HouseholdProfileBase | None = None

    @model_validator(mode="before")
    @classmethod
    def sync_habit_type_discriminator(cls, data: object) -> object:
        """Propagate top-level habit_type into params when omitted and reject mismatches."""
        if not isinstance(data, dict):
            return data
        top_habit = data.get("habit_type")
        params = data.get("params")
        if isinstance(params, dict):
            param_habit = params.get("habit_type")
            if top_habit is not None and param_habit is None:
                updated_params = dict(params)
                updated_params["habit_type"] = top_habit
                return {**data, "params": updated_params}
            if top_habit is not None and param_habit is not None and str(top_habit) != str(param_habit):
                raise ValueError(
                    f"habit_type mismatch: top-level '{top_habit}' != params.habit_type '{param_habit}'"
                )
        return data


class HabitImpactResult(BaseModel):
    """Deterministic output schema for Tool 3: simulate_habit_impact."""

    model_config = ConfigDict(extra="forbid")

    habit_type: HabitType
    daily_co2_saved_g: float = 0.0
    weekly_co2_saved_kg: float = 0.0
    annual_co2_saved_kg: float = 0.0
    indoor_pm_reduction_pct_min: float | None = None
    indoor_pm_reduction_pct_max: float | None = None
    minute_ventilation_multiplier: float | None = None
    exposure_warning_triggered: bool = False
    severe_smog_override: bool = False
    estimated_cost_inr: int = 0
    warnings: list[str] = Field(default_factory=list)
    summary: str


class CommunityPinCreate(BaseModel):
    """Payload for reporting a Clean Air Shelter, Smoke Hotspot, or Carpool Route."""

    model_config = ConfigDict(extra="forbid")

    pin_type: PinType
    title: str = Field(min_length=2, max_length=160)
    description: str | None = Field(default=None, max_length=1000)
    latitude: float = Field(ge=-90.0, le=90.0)
    longitude: float = Field(ge=-180.0, le=180.0)


class CommunityPinRead(BaseModel):
    """Persisted community map pin."""

    model_config = ConfigDict(extra="forbid", from_attributes=True)

    id: UUID
    pin_type: PinType
    title: str
    description: str | None = None
    latitude: float
    longitude: float
    upvotes: int
    created_at: datetime
    expires_at: datetime | None = None


class CopilotAskRequest(BaseModel):
    """Input schema for the Ask VayuMitra drawer backed by Ollama or deterministic fallback."""

    model_config = ConfigDict(extra="forbid")

    question: str = Field(min_length=2, max_length=600)
    language: Literal["en", "mr", "hi"] = "en"
    city_name: str = Field(default="Local Home", max_length=120)
    current_pm2_5: float | None = Field(default=None, ge=0.0, le=2000.0)
    safe_window_summary: str | None = Field(default=None, max_length=300)
    household_profile: HouseholdProfileBase | None = None


class CopilotAskResponse(BaseModel):
    """Strict response schema for Ask VayuMitra Co-Pilot."""

    model_config = ConfigDict(extra="forbid")

    answer: str
    source: Literal["ollama", "deterministic_fallback"]
    model: str
    rules_applied: list[str] = Field(default_factory=list)
