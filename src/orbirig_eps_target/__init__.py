"""Deterministic electrical power subsystem model for the eclipse scenarios."""

from enum import StrEnum
from typing import Literal, TypedDict

SCENARIO_ID = "eps_eclipse"
PARTIAL_SHADOW_ID = "eps_eclipse_partial_shadow"
SCENARIOS = (SCENARIO_ID, PARTIAL_SHADOW_ID)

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


class Sample(TypedDict):
    t_s: int
    sampled_at_s: int
    battery_energy_j: int
    solar_power_w: int
    base_load_w: int
    payload_power_w: int
    mode: Literal["NOMINAL", "SAFE"]


def _advance_energy_j(energy_j: int, net_power_w: int) -> int:
    return min(_CAPACITY_J, max(0, energy_j + _SAMPLE_INTERVAL_S * net_power_w))


def _solar_power_w(scenario_id: str, t_s: int) -> int:
    if not _ECLIPSE_START_S <= t_s < _ECLIPSE_END_S:
        return 60
    if scenario_id == PARTIAL_SHADOW_ID:
        return _PARTIAL_SHADOW_SOLAR_POWER_W.get(t_s, 0)
    return 0


def simulate_eclipse(fault_profile: FaultProfile, *, scenario_id: str = SCENARIO_ID) -> list[Sample]:
    """Return the delivered measurements for one complete eclipse run."""
    if scenario_id not in SCENARIOS:
        raise ValueError("unsupported eclipse scenario")
    samples: list[Sample] = []
    first_safe_sample: Sample | None = None
    energy_j = _INITIAL_ENERGY_J
    is_safe = False

    for t_s in range(0, _DURATION_S + 1, _SAMPLE_INTERVAL_S):
        is_safe = is_safe or energy_j <= _SAFE_THRESHOLD_J
        solar_power_w = _solar_power_w(scenario_id, t_s)
        base_load_w = 10 if is_safe else 18
        payload_on = not is_safe or fault_profile is FaultProfile.PAYLOAD_STUCK_ON
        payload_power_w = 12 if payload_on else 0
        sample: Sample = {
            "t_s": t_s,
            "sampled_at_s": t_s,
            "battery_energy_j": energy_j,
            "solar_power_w": solar_power_w,
            "base_load_w": base_load_w,
            "payload_power_w": payload_power_w,
            "mode": "SAFE" if is_safe else "NOMINAL",
        }

        if fault_profile is FaultProfile.STALE_TELEMETRY and is_safe:
            if first_safe_sample is None:
                first_safe_sample = sample
            if 0 < t_s - first_safe_sample["sampled_at_s"] <= _STALE_REPLAY_S:
                sample = {**first_safe_sample, "t_s": t_s}
        samples.append(sample)

        if t_s < _DURATION_S:
            # Advance the physical state using the current loads even during replay.
            energy_j = _advance_energy_j(energy_j, solar_power_w - base_load_w - payload_power_w)

    return samples
