"""Prescribed illumination for one central eclipse on a fixed angular track.

The Sun is a uniformly bright disc in an angular plane. An opaque foreground
disc crosses it at constant angular speed. Fixed pointing and ideal linear
conversion give 60 W in full sunlight. This is a manufactured test case.
"""

from math import atan2, cos, fsum, pi, sin, sqrt

# Fixed apparent radii and angular speed. The separation at time t is
# ANGULAR_SPEED_RAD_S * abs(t - CENTRE_S).
SUN_RADIUS_RAD = 0.004650484023614977
BODY_RADIUS_RAD = 1.1869481315048804
ANGULAR_SPEED_RAD_S = 0.0011085083315585426
CENTRE_S = 1_800
_DURATION_S = 3_600
_FULL_SUN_W = 60
_PANELS = 256

# Contact occurs when the centre separation reaches the sum or difference
# of the apparent radii, on either side of central alignment.
_OUTER_S = (BODY_RADIUS_RAD + SUN_RADIUS_RAD) / ANGULAR_SPEED_RAD_S
_INNER_S = (BODY_RADIUS_RAD - SUN_RADIUS_RAD) / ANGULAR_SPEED_RAD_S
CONTACTS_S = (
    CENTRE_S - _OUTER_S,
    CENTRE_S - _INNER_S,
    CENTRE_S + _INNER_S,
    CENTRE_S + _OUTER_S,
)


def _segment(half_angle: float) -> float:
    """Area of a circular segment of unit radius."""
    # The direct expression subtracts nearly equal terms at small angles.
    if half_angle < 0.01:
        square = half_angle**2
        return half_angle**3 * (2 / 3 - 2 * square / 15 + 4 * square**2 / 315)
    return half_angle - sin(half_angle) * cos(half_angle)


def visible_fraction(t_s: float) -> float:
    """Return the visible share of the solar disc at simulation time t_s."""
    if not 0 <= t_s <= _DURATION_S:
        raise ValueError("time outside eclipse run")
    first, second, third, fourth = CONTACTS_S
    if t_s <= first or t_s >= fourth:
        return 1.0
    if second <= t_s <= third:
        return 0.0

    # In solar radii the nearest limb moves linearly from +1 to -1 on
    # entry and back on exit. Use the contacts to retain precision there.
    if t_s < second:
        offset = 1 - 2 * (t_s - first) / (second - first)
    else:
        offset = 2 * (t_s - third) / (fourth - third) - 1
    radius = BODY_RADIUS_RAD / SUN_RADIUS_RAD
    distance = radius + offset

    # The common chord cuts off a visible solar segment, less the sliver
    # of the foreground disc that extends beyond the chord towards the Sun.
    x = offset + (1 - offset**2) / (2 * distance)
    height = sqrt(1 - x**2)
    solar = _segment(atan2(height, -x))
    covered = radius**2 * _segment(atan2(height, distance - x))
    return (solar - covered) / pi


def solar_power_w(t_s: float) -> float:
    """Instantaneous power, independent of the reporting cadence."""
    return _FULL_SUN_W * visible_fraction(t_s)


def solar_energy_j(start_s: float, end_s: float) -> float:
    """Integrate solar input over [start_s, end_s), splitting at contacts."""
    if not 0 <= start_s <= end_s <= _DURATION_S:
        raise ValueError("invalid eclipse interval")
    first, second, third, fourth = CONTACTS_S
    sunlit_s = max(0, min(end_s, first) - start_s) + max(0, end_s - max(start_s, fourth))
    energy_j = _FULL_SUN_W * sunlit_s
    for left, right in ((first, second), (third, fourth)):
        start = max(start_s, left)
        stop = min(end_s, right)
        if start < stop:
            step_s = (stop - start) / _PANELS
            energy_j += step_s * fsum(
                solar_power_w(start + (i + 0.5) * step_s) for i in range(_PANELS)
            )
    return energy_j


def solar_energy_uj(start_s: float, end_s: float) -> int:
    """Round once after summing all pieces, with ties to even."""
    return round(solar_energy_j(start_s, end_s) * 1_000_000)
