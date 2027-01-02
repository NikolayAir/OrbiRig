"""Independent prescription for one fixed circular eclipse and its model-only view."""

from math import acos, asin, pi, sqrt

from orbirig.simulation.scenario import (
    SAMPLE_PERIOD_S,
    SUNLIGHT_SOLAR_POWER_W,
    UJ_PER_J,
)
from orbirig.simulation.telemetry import DELIVERY_TIMES_S

# Store the exact input decimals. The four contacts and the preview use
# these values before any rounding for presentation.
_SUN_RADIUS_RAD = "0.004650484023614977"
_BODY_RADIUS_RAD = "1.1869481315048804"
_ANGULAR_SPEED_RAD_S = "0.0011085083315585426"
_CENTRE_S = 1_800
_PPB = 1_000_000_000


def geometry() -> dict[str, object]:
    return {
        "sun_radius_rad": _SUN_RADIUS_RAD,
        "body_radius_rad": _BODY_RADIUS_RAD,
        "angular_speed_rad_s": _ANGULAR_SPEED_RAD_S,
        "centre_s": _CENTRE_S,
    }


def prescribed_power_w(t_s: int) -> int:
    """Point expectation at a scheduled delivery, never a partial phase on this grid."""
    return SUNLIGHT_SOLAR_POWER_W if t_s <= 720 or t_s >= 2_880 else 0


def prescribed_input_uj(start_s: int) -> int:
    """Expected solar input for the following 60 s under this fixed geometry."""
    if start_s in (720, 2_820):
        # Independent strip integration gives 554.428534782557 J on each
        # crossing interval. Do not use the target's numerical integrator.
        return 554_428_535
    return prescribed_power_w(start_s) * SAMPLE_PERIOD_S * UJ_PER_J


def _preview() -> dict[str, int]:
    """Evaluate one model point between the two ingress reports."""
    t_us = 729_250_000
    sun = float(_SUN_RADIUS_RAD)
    radius = float(_BODY_RADIUS_RAD) / sun
    centre_x = float(_ANGULAR_SPEED_RAD_S) * (_CENTRE_S - t_us / 1_000_000) / sun
    # In solar radii, x is the shared chord and y its half-height.
    # Subtract both covered segments at this interior point.
    x = (1 + centre_x**2 - radius**2) / (2 * centre_x)
    y = sqrt(1 - x**2)
    covered = acos(x) - x * y + radius**2 * asin(y / radius) - (centre_x - x) * y
    fraction = 1 - covered / pi
    return {
        "t_us": t_us,
        "body_radius_ppb": round(radius * _PPB),
        "body_centre_x_ppb": round(centre_x * _PPB),
        "visible_fraction_ppb": round(fraction * _PPB),
        "solar_power_mw": round(fraction * SUNLIGHT_SOLAR_POWER_W * 1_000),
    }


def illumination() -> dict[str, object]:
    """Return model predictions on the delivery grid, independent of sample freshness."""
    body, sun = float(_BODY_RADIUS_RAD), float(_SUN_RADIUS_RAD)
    rate = float(_ANGULAR_SPEED_RAD_S)
    outer, inner = (body + sun) / rate, (body - sun) / rate
    return {
        "contacts_us": [
            round((_CENTRE_S + offset) * 1_000_000) for offset in (-outer, -inner, inner, outer)
        ],
        "reports": [
            {
                "t_s": t_s,
                "visible_fraction_ppb": _PPB if prescribed_power_w(t_s) else 0,
                "solar_power_w": prescribed_power_w(t_s),
                "preceding_solar_input_uj": prescribed_input_uj(t_s - SAMPLE_PERIOD_S) if t_s else None,
            }
            for t_s in DELIVERY_TIMES_S
        ],
        "preview": _preview(),
    }
