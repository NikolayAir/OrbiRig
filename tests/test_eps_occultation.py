"""Independent geometric and energy controls for the manufactured eclipse."""

from math import acos, asin, cos, fsum, pi, sin, sqrt

import pytest

from orbirig_eps_target.occultation import (
    CONTACTS_S,
    solar_energy_j,
    solar_energy_uj,
    solar_power_w,
    visible_fraction,
)

# Apparent radii in radians and contact times in seconds for the fixed track.
# Use the independent scale inputs in km and km³/s².
_SUN = asin(695_700 / 149_597_870.7)
_BODY = asin(6_371 / 6_871)
_RATE = sqrt(398_600.435507 / 6_871**3)
_FIRST = 1_800 - (_BODY + _SUN) / _RATE
_CROSSING_S = 2 * _SUN / _RATE
_SECOND = _FIRST + _CROSSING_S
_THIRD = 3_600 - _SECOND
_FOURTH = 3_600 - _FIRST


def test_contacts_and_near_tangencies() -> None:
    assert CONTACTS_S == pytest.approx((_FIRST, _SECOND, _THIRD, _FOURTH), abs=1e-6)
    assert [round(t * 1_000_000) for t in CONTACTS_S] == [
        725_043_158,
        733_433_684,
        2_866_566_316,
        2_874_956_842,
    ]
    assert [visible_fraction(t) for t in CONTACTS_S] == [1, 0, 0, 1]
    for contact, outside, direction in zip(CONTACTS_S, (1, 0, 0, 1), (1, -1, 1, -1), strict=True):
        assert visible_fraction(contact - direction * 1e-6) == outside
        inside = visible_fraction(contact + direction * 1e-6)
        assert 0 < inside < 1
        assert abs(inside - outside) < 1e-10
    assert visible_fraction(1_800) == 0


def _spherical_fraction(offset: float) -> float:
    """Clip the Sun-normal projected disc against the spherical limb's ellipse."""
    if abs(offset) == 1:
        return (1 + offset) / 2
    distance = _BODY + offset * _SUN
    # A solar rim ray touches the body at this chord, in solar-disc units.
    x = (cos(_BODY) - cos(distance) * cos(_SUN)) / (sin(distance) * sin(_SUN))
    y = sqrt(1 - x**2)
    # Orthographic projection shortens only the horizontal semi-axis.
    vertical = sin(_BODY) / sin(_SUN)
    horizontal = vertical * cos(distance)
    z = y / vertical
    ellipse = horizontal * vertical * (asin(z) - z * sqrt(1 - z**2))
    return (acos(-x) + x * y - ellipse) / pi


def test_full_transition_against_straight_limb_and_projected_sphere() -> None:
    count = 4_096
    spherical = []
    differences = []
    previous = 0.0
    for i in range(count + 1):
        offset = 2 * i / count - 1
        t_s = _THIRD + _CROSSING_S * i / count
        fraction = visible_fraction(t_s)
        assert previous <= fraction <= 1
        previous = fraction
        assert fraction == pytest.approx(visible_fraction(3_600 - t_s), abs=1e-12)
        straight = (acos(-offset) + offset * sqrt(1 - offset**2)) / pi
        assert -1e-9 <= fraction - straight < 0.000416
        spherical.append(_spherical_fraction(offset))
        differences.append(fraction - spherical[-1])

    assert min(differences) >= -1e-9
    assert max(differences) == pytest.approx(0.000216427474, abs=1e-9)
    assert max(differences) * 60 < 0.013
    # Simpson's rule on the spherical reference. A straight limb generates
    # half the full-sun energy by symmetry over a complete crossing.
    weighted = (
        spherical[0] + spherical[-1] + 4 * fsum(spherical[1::2]) + 2 * fsum(spherical[2:-1:2])
    )
    spherical_j = 60 * _CROSSING_S * weighted / (3 * count)
    assert spherical_j == pytest.approx(251.774880, abs=1e-6)
    planar_j = solar_energy_j(_THIRD, _FOURTH)
    assert planar_j - spherical_j == pytest.approx(0.064181, abs=1e-6)
    assert planar_j - 30 * _CROSSING_S == pytest.approx(0.123279, abs=1e-6)


def _strip_energy_j(offset: float) -> float:
    """Integrate lit width over time first, from internal contact to offset."""
    count = 1_024
    radius = _BODY / _SUN
    total = 0.0
    for i in range(count):
        angle = (i + 0.5) * pi / (2 * count)
        y, half_width = sin(angle), cos(angle)
        # Each horizontal strip brightens linearly up to its full width.
        edge = offset + radius - sqrt(radius**2 - y**2)
        integral = (max(0, edge + half_width) ** 2 - max(0, edge - half_width) ** 2) / 2
        # y = sin(angle) gives dy = half_width d(angle). Reflection about
        # the horizontal axis and division by disc area cancel the pi/2.
        total += half_width * integral
    return 60 * _CROSSING_S / 2 * total / count


def test_split_crossings_cannot_hide_opposite_integration_errors() -> None:
    full_j = _strip_energy_j(1)
    for offset in (-0.75, -0.5, 0, 0.5, 0.75):
        dark_j = _strip_energy_j(offset)
        for start, direction in ((_SECOND, -1), (_THIRD, 1)):
            split = start + direction * (offset + 1) * _CROSSING_S / 2
            end = start + direction * _CROSSING_S
            dark = solar_energy_j(min(start, split), max(start, split))
            bright = solar_energy_j(min(split, end), max(split, end))
            assert dark == pytest.approx(dark_j, abs=0.001)
            assert bright == pytest.approx(full_j - dark_j, abs=0.001)


def test_mixed_intervals_have_no_partial_power_reports() -> None:
    times = range(0, 3_601, 60)
    assert [solar_power_w(t) for t in times] == [60] * 13 + [0] * 35 + [60] * 13
    mixed_j = 60 * (_FIRST - 720) + _strip_energy_j(1)
    assert round(mixed_j * 1_000_000) == 554_428_535
    for start in (720, 2_820):
        assert solar_energy_j(start, start + 60) == pytest.approx(mixed_j, abs=1e-7)
        assert solar_energy_uj(start, start + 60) == 554_428_535
    assert solar_energy_j(0, 720) == 43_200
    assert solar_energy_j(780, 2_820) == 0
    assert solar_energy_j(0, 3_600) == pytest.approx(86_400 + 2 * mixed_j, abs=0.001)
    assert solar_energy_j(3_600, 3_600) == 0


def test_interval_rounding_applies_once_with_ties_to_even() -> None:
    # Removing 60/512 J of sunlight exposes rounding each piece separately.
    assert solar_energy_uj(720 + 1 / 512, 780) == 554_311_347
    # Exact binary durations yield 117187.5 and 351562.5 microjoules.
    assert solar_energy_uj(0, 1 / 512) == 117_188
    assert solar_energy_uj(0, 3 / 512) == 351_562


def test_point_outside_run() -> None:
    with pytest.raises(ValueError):
        solar_power_w(3_601)


@pytest.mark.parametrize(("start", "end"), [(-1, 60), (60, 0), (3_600, 3_660)])
def test_invalid_intervals(start: int, end: int) -> None:
    with pytest.raises(ValueError):
        solar_energy_j(start, end)
