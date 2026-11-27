"""Deterministic electrical power subsystem model for the eclipse scenario."""

from enum import StrEnum
from typing import Literal, TypedDict

SCENARIO_ID = "eps_eclipse"

_CAPACITY_J = 360_000
_INITIAL_ENERGY_J = 144_000
_SAFE_THRESHOLD_J = 108_000
_DURATION_S = 3_600
_SAMPLE_INTERVAL_S = 60
_ECLIPSE_START_S = 600
_ECLIPSE_END_S = 3_000


class FaultProfile(StrEnum):
    NONE = "none"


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


def simulate_eclipse(fault_profile: FaultProfile) -> list[Sample]:
    """Return the delivered measurements for one complete eclipse run."""
    if fault_profile is not FaultProfile.NONE:
        raise ValueError("unsupported fault profile")
    samples: list[Sample] = []
    energy_j = _INITIAL_ENERGY_J
    is_safe = False

    for t_s in range(0, _DURATION_S + 1, _SAMPLE_INTERVAL_S):
        is_safe = is_safe or energy_j <= _SAFE_THRESHOLD_J
        solar_power_w = 0 if _ECLIPSE_START_S <= t_s < _ECLIPSE_END_S else 60
        base_load_w = 10 if is_safe else 18
        payload_on = not is_safe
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

        samples.append(sample)

        if t_s < _DURATION_S:
            energy_j = _advance_energy_j(energy_j, solar_power_w - base_load_w - payload_power_w)

    return samples
