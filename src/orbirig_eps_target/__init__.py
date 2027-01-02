"""Deterministic electrical power subsystem model for the eclipse scenarios."""

from enum import StrEnum
from typing import Literal, TypedDict

from . import occultation

SCENARIO_ID = "eps_eclipse"
PARTIAL_SHADOW_ID = "eps_eclipse_partial_shadow"
CIRCULAR_ID = "eps_eclipse_circular"
SCENARIOS = (SCENARIO_ID, PARTIAL_SHADOW_ID, CIRCULAR_ID)

_UJ_PER_J = 1_000_000
_CAPACITY_J = 360_000
_INITIAL_ENERGY_J = 144_000
_SAFE_THRESHOLD_J = 108_000
_DURATION_S = 3_600
_SAMPLE_INTERVAL_S = 60
_ECLIPSE_START_S = 600
_ECLIPSE_END_S = 3_000
_STALE_REPLAY_S = 180
_PARTIAL_SHADOW_SOLAR_POWER_W = {600: 50, 660: 30, 720: 10, 2_820: 10, 2_880: 30, 2_940: 50}


class FaultProfile(StrEnum):
    NONE = "none"
    PAYLOAD_STUCK_ON = "payload_stuck_on"
    STALE_TELEMETRY = "stale_telemetry"


class _PointReading(TypedDict):
    t_s: int
    sampled_at_s: int
    solar_power_w: int
    base_load_w: int
    payload_power_w: int
    mode: Literal["NOMINAL", "SAFE"]


class Sample(_PointReading):
    battery_energy_j: int


class CircularSample(_PointReading):
    battery_energy_uj: int


def _loads_w(is_safe: bool, fault_profile: FaultProfile) -> tuple[int, int]:
    if not is_safe:
        return 18, 12
    return 10, (12 if fault_profile is FaultProfile.PAYLOAD_STUCK_ON else 0)


def _replay_first_safe[Reading: _PointReading](samples: list[Reading]) -> None:
    """Replace deliveries only after the physical trajectory is complete."""
    first_safe = next((sample for sample in samples if sample["mode"] == "SAFE"), None)
    if first_safe is None:
        return
    for i, sample in enumerate(samples):
        if 0 < sample["t_s"] - first_safe["sampled_at_s"] <= _STALE_REPLAY_S:
            replay = first_safe.copy()
            replay["t_s"] = sample["t_s"]
            samples[i] = replay


def _advance_energy_j(energy_j: int, net_power_w: int) -> int:
    return min(_CAPACITY_J, max(0, energy_j + _SAMPLE_INTERVAL_S * net_power_w))


def _solar_power_w(scenario_id: str, t_s: int) -> int:
    if not _ECLIPSE_START_S <= t_s < _ECLIPSE_END_S:
        return 60
    if scenario_id == PARTIAL_SHADOW_ID:
        return _PARTIAL_SHADOW_SOLAR_POWER_W.get(t_s, 0)
    return 0


def simulate_eclipse(
    fault_profile: FaultProfile, *, scenario_id: str = SCENARIO_ID,
) -> list[Sample] | list[CircularSample]:
    """Return the delivered measurements for one complete eclipse run."""
    if scenario_id not in SCENARIOS:
        raise ValueError("unsupported eclipse scenario")
    if scenario_id == CIRCULAR_ID:
        return _simulate_circular_eclipse(fault_profile)
    samples: list[Sample] = []
    energy_j = _INITIAL_ENERGY_J
    is_safe = False

    for t_s in range(0, _DURATION_S + 1, _SAMPLE_INTERVAL_S):
        is_safe = is_safe or energy_j <= _SAFE_THRESHOLD_J
        solar_power_w = _solar_power_w(scenario_id, t_s)
        base_load_w, payload_power_w = _loads_w(is_safe, fault_profile)
        samples.append({
            "t_s": t_s,
            "sampled_at_s": t_s,
            "battery_energy_j": energy_j,
            "solar_power_w": solar_power_w,
            "base_load_w": base_load_w,
            "payload_power_w": payload_power_w,
            "mode": "SAFE" if is_safe else "NOMINAL",
        })

        if t_s < _DURATION_S:
            energy_j = _advance_energy_j(energy_j, solar_power_w - base_load_w - payload_power_w)

    if fault_profile is FaultProfile.STALE_TELEMETRY:
        _replay_first_safe(samples)
    return samples


def _advance_energy_uj(energy_uj: int, solar_uj: int, load_w: int) -> int:
    """Clamp the energy at the next tick, without modelling saturation between ticks."""
    demand_uj = load_w * _SAMPLE_INTERVAL_S * _UJ_PER_J
    return min(_CAPACITY_J * _UJ_PER_J, max(0, energy_uj + solar_uj - demand_uj))


def _latch_safe(is_safe: bool, energy_uj: int) -> bool:
    return is_safe or energy_uj <= _SAFE_THRESHOLD_J * _UJ_PER_J


def _simulate_circular_eclipse(fault_profile: FaultProfile) -> list[CircularSample]:
    """Sample the controller at each report and integrate generation between reports."""
    samples: list[CircularSample] = []
    energy_uj = _INITIAL_ENERGY_J * _UJ_PER_J
    is_safe = False

    for t_s in range(0, _DURATION_S + 1, _SAMPLE_INTERVAL_S):
        is_safe = _latch_safe(is_safe, energy_uj)
        base_load_w, payload_power_w = _loads_w(is_safe, fault_profile)
        # Both crossings fall between reports. All point powers are exactly 0 or 60 W.
        samples.append({
            "t_s": t_s,
            "sampled_at_s": t_s,
            "battery_energy_uj": energy_uj,
            "solar_power_w": int(occultation.solar_power_w(t_s)),
            "base_load_w": base_load_w,
            "payload_power_w": payload_power_w,
            "mode": "SAFE" if is_safe else "NOMINAL",
        })
        if t_s < _DURATION_S:
            solar_uj = occultation.solar_energy_uj(t_s, t_s + _SAMPLE_INTERVAL_S)
            energy_uj = _advance_energy_uj(energy_uj, solar_uj, base_load_w + payload_power_w)

    if fault_profile is FaultProfile.STALE_TELEMETRY:
        _replay_first_safe(samples)
    return samples
