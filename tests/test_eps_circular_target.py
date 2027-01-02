"""Independent cumulative budget for the sampled circular eclipse target."""

import pytest

from orbirig_eps_target import (
    FaultProfile,
    _advance_energy_uj,
    _latch_safe,
    _simulate_circular_eclipse,
)


def _stored_energy_uj(t_s: int, safe_load_w: int) -> int:
    # Each mixed interval contributes 554.428535 J by independent strip
    # integration in test_eps_occultation. Only count completed intervals.
    full_sun_s = min(t_s, 720) + max(0, t_s - 2_880)
    crossings = int(t_s >= 780) + int(t_s >= 2_880)
    demand_j = 30 * min(t_s, 2_700) + safe_load_w * max(0, t_s - 2_700)
    return (144_000 + 60 * full_sun_s - demand_j) * 1_000_000 + crossings * 554_428_535


@pytest.mark.parametrize(("profile", "safe_payload_w", "final_uj"), [
    (FaultProfile.NONE, 0, 141_508_857_070),
    (FaultProfile.PAYLOAD_STUCK_ON, 12, 130_708_857_070),
])
def test_fresh_samples_follow_independent_budget(profile, safe_payload_w, final_uj) -> None:
    samples = _simulate_circular_eclipse(profile)
    # NOMINAL demand takes the battery below threshold between these ticks.
    assert _stored_energy_uj(2_640, 10) == 108_554_428_535
    assert _stored_energy_uj(2_700, 10) == 106_754_428_535
    for sample, t_s in zip(samples, range(0, 3_601, 60), strict=True):
        safe = t_s >= 2_700
        assert sample == {
            "t_s": t_s,
            "sampled_at_s": t_s,
            "battery_energy_uj": _stored_energy_uj(t_s, 10 + safe_payload_w),
            "solar_power_w": 60 if t_s <= 720 or t_s >= 2_880 else 0,
            "base_load_w": 10 if safe else 18,
            "payload_power_w": safe_payload_w if safe else 12,
            "mode": "SAFE" if safe else "NOMINAL",
        }
        assert all(type(value) is int for key, value in sample.items() if key != "mode")
    assert samples[-1]["battery_energy_uj"] == final_uj


def test_repeated_measurements_span_egress_while_the_battery_keeps_changing() -> None:
    delivered = _simulate_circular_eclipse(FaultProfile.STALE_TELEMETRY)
    fresh = _simulate_circular_eclipse(FaultProfile.NONE)
    first_safe = fresh[45]
    assert first_safe["sampled_at_s"] == 2_700
    for sample, actual in zip(delivered, fresh, strict=True):
        t_s = actual["t_s"]
        if t_s in (2_760, 2_820, 2_880):
            assert sample == {**first_safe, "t_s": t_s}
            assert sample["battery_energy_uj"] != actual["battery_energy_uj"]
        else:
            assert sample == actual
    # The 2,880 s delivery still reports darkness after generation resumed.
    assert delivered[48]["solar_power_w"] == 0
    assert fresh[48]["solar_power_w"] == 60
    assert delivered[49]["battery_energy_uj"] == 108_508_857_070


def test_inclusive_threshold_and_latch_at_microjoule_precision() -> None:
    threshold = 108_000_000_000
    assert not _latch_safe(False, threshold + 1)
    assert _latch_safe(False, threshold)
    assert _latch_safe(False, threshold - 1)
    assert _latch_safe(True, threshold + 1)


def test_capacity_limits_apply_to_the_net_change_at_the_tick() -> None:
    # The nominal case reaches neither bound. These controlled intervals
    # have a 700 J surplus and a 700 J shortfall, respectively.
    assert _advance_energy_uj(359_500_000_000, 1_800_000_000, 10) == 360_000_000_000
    assert _advance_energy_uj(500_000_000, 600_000_000, 30) == 0
    # Inputs and loads cancel even if applying the input first would clip it.
    assert _advance_energy_uj(359_500_000_000, 600_000_000, 10) == 359_500_000_000
