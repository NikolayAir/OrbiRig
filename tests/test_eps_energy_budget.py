"""Closed-form energy budget for the eclipse scenario, independent of the target and verifier.

The target integrates 60 s intervals in a loop and the verifier recomputes each interval.
These tests instead integrate each constant-power phase once, using the parameters
recorded in real run evidence, and compare the results with the delivered telemetry.
"""

import json
from math import ceil

import pytest

from orbirig.simulation.evidence import serialize_simulation_run
from orbirig.simulation.execution import run_eps_simulation
from orbirig.simulation.scenario import FaultProfile, SimulationRequest

# Values published in docs/eps-simulator.md, written out rather than imported.
DOCUMENTED_PARAMETERS = {
    "duration_s": 3_600, "sample_period_s": 60, "eclipse_start_s": 600, "eclipse_end_s": 3_000,
    "battery_capacity_j": 360_000, "initial_energy_j": 144_000, "safe_threshold_j": 108_000,
    "sunlight_solar_power_w": 60, "nominal_base_load_w": 18, "safe_base_load_w": 10,
    "nominal_payload_power_w": 12, "max_telemetry_age_s": 60,
}


def _run(fault_profile: FaultProfile) -> dict:
    run = run_eps_simulation(SimulationRequest("eps_eclipse", fault_profile))
    assert run.status == "completed"
    return json.loads(serialize_simulation_run(run))


def _phase_budget(parameters: dict[str, int], safe_payload_w: int) -> dict[str, int]:
    """Integrate sunlight, NOMINAL eclipse, SAFE eclipse and SAFE sunlight as whole phases."""
    step_s = parameters["sample_period_s"]
    sunlight_w = parameters["sunlight_solar_power_w"]
    nominal_load_w = parameters["nominal_base_load_w"] + parameters["nominal_payload_power_w"]
    safe_load_w = parameters["safe_base_load_w"] + safe_payload_w
    eclipse_start_s = parameters["eclipse_start_s"]
    eclipse_end_s = parameters["eclipse_end_s"]

    eclipse_entry_j = parameters["initial_energy_j"] + (sunlight_w - nominal_load_w) * eclipse_start_s
    # Mode changes only at sampling instants, so SAFE starts at the first sample at or below the threshold.
    drain_s = (eclipse_entry_j - parameters["safe_threshold_j"]) / nominal_load_w
    safe_entry_s = eclipse_start_s + ceil(drain_s / step_s) * step_s
    safe_entry_j = eclipse_entry_j - nominal_load_w * (safe_entry_s - eclipse_start_s)
    eclipse_exit_j = safe_entry_j - safe_load_w * (eclipse_end_s - safe_entry_s)
    final_j = eclipse_exit_j + (sunlight_w - safe_load_w) * (parameters["duration_s"] - eclipse_end_s)

    # The clamp at 0 J and capacity never applies, so no phase needs splitting.
    assert 0 < min(safe_entry_j, eclipse_exit_j) and max(eclipse_entry_j, final_j) < parameters["battery_capacity_j"]
    return {
        "eclipse_entry_j": eclipse_entry_j, "safe_entry_s": safe_entry_s, "safe_entry_j": safe_entry_j,
        "eclipse_exit_j": eclipse_exit_j, "final_j": final_j,
    }


def _interval_trajectory(parameters: dict[str, int], safe_payload_w: int, safe_entry_s: int) -> dict[int, int]:
    """Accumulate the documented power balance over each sampling interval, ignoring the reported powers."""
    step_s = parameters["sample_period_s"]
    nominal_load_w = parameters["nominal_base_load_w"] + parameters["nominal_payload_power_w"]
    safe_load_w = parameters["safe_base_load_w"] + safe_payload_w
    energy_j = parameters["initial_energy_j"]
    trajectory = {0: energy_j}
    for t_s in range(0, parameters["duration_s"], step_s):
        in_eclipse = parameters["eclipse_start_s"] <= t_s < parameters["eclipse_end_s"]
        solar_w = 0 if in_eclipse else parameters["sunlight_solar_power_w"]
        load_w = safe_load_w if t_s >= safe_entry_s else nominal_load_w
        energy_j += step_s * (solar_w - load_w)
        trajectory[t_s + step_s] = energy_j
    return trajectory


@pytest.mark.parametrize(
    ("fault_profile", "safe_payload_w", "expected"),
    [
        (FaultProfile.NONE, 0, {
            "eclipse_entry_j": 162_000, "safe_entry_s": 2_400, "safe_entry_j": 108_000,
            "eclipse_exit_j": 102_000, "final_j": 132_000,
        }),
        (FaultProfile.PAYLOAD_STUCK_ON, 12, {
            "eclipse_entry_j": 162_000, "safe_entry_s": 2_400, "safe_entry_j": 108_000,
            "eclipse_exit_j": 94_800, "final_j": 117_600,
        }),
    ],
)
def test_delivered_energy_matches_the_phase_budget(fault_profile, safe_payload_w, expected) -> None:
    run = _run(fault_profile)
    parameters = run["configuration"]
    assert parameters == DOCUMENTED_PARAMETERS

    budget = _phase_budget(parameters, safe_payload_w)
    assert budget == expected

    by_time = {sample["t_s"]: sample for sample in run["samples"]}
    assert by_time[0]["battery_energy_j"] == parameters["initial_energy_j"]
    assert by_time[parameters["eclipse_start_s"]]["battery_energy_j"] == budget["eclipse_entry_j"]
    assert by_time[parameters["eclipse_end_s"]]["battery_energy_j"] == budget["eclipse_exit_j"]
    assert by_time[parameters["duration_s"]]["battery_energy_j"] == budget["final_j"]

    # The threshold comparison includes equality: SAFE begins in the sample that reaches it.
    safe_entry_s = budget["safe_entry_s"]
    before = by_time[safe_entry_s - parameters["sample_period_s"]]
    at_entry = by_time[safe_entry_s]
    assert before["mode"] == "NOMINAL" and before["battery_energy_j"] > parameters["safe_threshold_j"]
    assert at_entry["mode"] == "SAFE" and at_entry["battery_energy_j"] == parameters["safe_threshold_j"]
    assert at_entry["payload_power_w"] == safe_payload_w
    assert by_time[parameters["duration_s"]]["mode"] == "SAFE"

    # Every delivery follows the published power balance, not the reported power fields.
    trajectory = _interval_trajectory(parameters, safe_payload_w, safe_entry_s)
    assert trajectory[parameters["duration_s"]] == budget["final_j"]
    assert {t_s: sample["battery_energy_j"] for t_s, sample in by_time.items()} == trajectory

    checks = {check["requirement_id"]: check["outcome"] for check in run["checks"]}
    assert checks["PWR-001"] == "PASS"


def test_stale_deliveries_hide_but_do_not_change_the_physical_trajectory() -> None:
    run = _run(FaultProfile.STALE_TELEMETRY)
    parameters = run["configuration"]
    budget = _phase_budget(parameters, safe_payload_w=0)
    samples = run["samples"]

    stale = [sample for sample in samples if sample["sampled_at_s"] != sample["t_s"]]
    assert [sample["t_s"] for sample in stale] == [2_460, 2_520, 2_580]
    assert {sample["sampled_at_s"] for sample in stale} == {budget["safe_entry_s"]}
    assert [sample["t_s"] - sample["sampled_at_s"] for sample in stale] == [60, 120, 180]
    over_limit = [sample["t_s"] for sample in stale if sample["t_s"] - sample["sampled_at_s"] > 60]
    assert over_limit == [2_520, 2_580]

    # Each delivery reports the baseline energy at the time its measurement was taken.
    trajectory = _interval_trajectory(parameters, 0, budget["safe_entry_s"])
    assert [sample["battery_energy_j"] for sample in samples] == [
        trajectory[sample["sampled_at_s"]] for sample in samples
    ]

    # The first fresh delivery after the gap continues the SAFE drain of the baseline.
    by_time = {sample["t_s"]: sample for sample in samples}
    safe_drain_w = parameters["safe_base_load_w"]
    assert by_time[2_640]["battery_energy_j"] == budget["safe_entry_j"] - safe_drain_w * (2_640 - 2_400)
    assert by_time[2_640]["battery_energy_j"] == 105_600
    assert by_time[parameters["duration_s"]]["battery_energy_j"] == budget["final_j"] == 132_000

    checks = {check["requirement_id"]: check["outcome"] for check in run["checks"]}
    assert checks == {
        "PWR-001": "UNAVAILABLE", "PWR-002": "UNAVAILABLE", "PWR-003": "FAIL", "PWR-004": "UNAVAILABLE",
    }
