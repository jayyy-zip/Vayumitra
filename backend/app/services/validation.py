"""Rule 09 sanitization and physical-bounds validation for sensor and forecast payloads."""

from __future__ import annotations

import math
from typing import Any

# Physical bounds: (min_value, max_value, unit)
SENSOR_BOUNDS: dict[str, tuple[float, float, str]] = {
    "pm2_5": (0.0, 2000.0, "µg/m³"),
    "pm10": (0.0, 5000.0, "µg/m³"),
    "nitrogen_dioxide": (0.0, 2000.0, "µg/m³"),
    "ozone": (0.0, 1000.0, "µg/m³"),
    "wind_speed_10m": (0.0, 250.0, "km/h"),
    "temperature_2m": (-90.0, 65.0, "°C"),
}


def sanitize_numeric_reading(
    field_name: str,
    raw_value: Any,
    *,
    context_label: str = "",
) -> tuple[float | None, str | None]:
    """Validate and sanitize a single numerical environmental measurement.

    Returns (sanitized_float, anomaly_message). Out-of-bounds, NaN, Inf,
    boolean, or non-numeric values return (None, descriptive_message) rather
    than leaking malformed readings into downstream tools or LLM prompts.
    """
    prefix = f"[{context_label}] " if context_label else ""
    if raw_value is None:
        return None, f"{prefix}{field_name}: missing value"

    if isinstance(raw_value, bool) or not isinstance(raw_value, (int, float)):
        return None, f"{prefix}{field_name}: non-numeric value {raw_value!r}"

    numeric = float(raw_value)
    if math.isnan(numeric) or math.isinf(numeric):
        return None, f"{prefix}{field_name}: non-finite value {raw_value!r}"

    bounds = SENSOR_BOUNDS.get(field_name)
    if bounds is not None:
        min_val, max_val, unit = bounds
        if numeric < min_val or numeric > max_val:
            return (
                None,
                (
                    f"{prefix}{field_name}: out-of-bounds value {numeric} {unit} "
                    f"(valid {min_val}..{max_val})"
                ),
            )

    return numeric, None


def haversine_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    """Calculate great-circle distance in kilometers between two WGS84 points."""
    earth_radius_km = 6371.0
    phi1 = math.radians(lat1)
    phi2 = math.radians(lat2)
    d_phi = math.radians(lat2 - lat1)
    d_lambda = math.radians(lon2 - lon1)

    a = (
        math.sin(d_phi / 2.0) ** 2
        + math.cos(phi1) * math.cos(phi2) * math.sin(d_lambda / 2.0) ** 2
    )
    c = 2.0 * math.atan2(math.sqrt(a), math.sqrt(1.0 - a))
    return earth_radius_km * c
