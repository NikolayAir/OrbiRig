"""Independent energy budgets and verification controls for the partial-shadow eclipse."""

import json
from dataclasses import replace
from itertools import accumulate

import pytest
from simulation_support import _json_bytes

from orbirig.models import OperatingMode
from orbirig.simulation.evidence import (
    DiagnosticCode,
    SimulationEvidenceError,
    SimulationRun,
    deserialize_simulation_run,
    serialize_simulation_run,
)
from orbirig.simulation.execution import run_eps_simulation
from orbirig.simulation.requirements import (
    evaluate_eps_requirements,
    verification_verdict,
)
from orbirig.simulation.scenario import FaultProfile, SimulationRequest
from orbirig.simulation.telemetry import TelemetrySample

SCENARIO = "eps_eclipse_partial_shadow"
SOLAR_W = [60] * 10 + [50, 30, 10] + [0] * 34 + [10, 30, 50] + [60] * 11


def _expected_samples(*, safe_at_s: int = 2_580, stuck: bool = False) -> list[TelemetrySample]:
    # Subtract total demand from initial energy plus cumulative generation.
    # SAFE saves 8 W of base load and, unless stuck, 12 W of payload load.
    generated_j = accumulate((60 * w for w in SOLAR_W[:-1]), initial=0)
    samples = []
    for t_s, solar_w, generation_j in zip(range(0, 3_601, 60), SOLAR_W, generated_j, strict=True):
        safe = t_s >= safe_at_s
        saved_j = (8 if stuck else 20) * max(0, t_s - safe_at_s)
        samples.append(TelemetrySample(
            t_s, t_s, 144_000 + generation_j - 30 * t_s + saved_j, solar_w,
            10 if safe else 18, 12 if stuck or not safe else 0,
            OperatingMode.SAFE if safe else OperatingMode.NOMINAL,
        ))
    return samples


def _checks(samples: list[TelemetrySample]):
    return evaluate_eps_requirements(tuple(samples), scenario_id=SCENARIO, requirements_version=3)


@pytest.mark.parametrize(("profile", "final_j", "verdict"), [
    (FaultProfile.NONE, 139_200, "PASS"),
    (FaultProfile.PAYLOAD_STUCK_ON, 126_960, "FAIL"),
])
def test_bundled_target_matches_independent_budget(profile, final_j, verdict) -> None:
    run = run_eps_simulation(SimulationRequest(SCENARIO, profile))
    assert run.samples == tuple(_expected_samples(stuck=profile is FaultProfile.PAYLOAD_STUCK_ON))
    first_safe = next(sample for sample in run.samples if sample.mode == "SAFE")
    assert isinstance(first_safe, TelemetrySample)
    assert isinstance(run.samples[-1], TelemetrySample)
    assert (first_safe.t_s, first_safe.battery_energy_j) == (2_580, 108_000)
    assert run.samples[-1].battery_energy_j == final_j
    assert [check.outcome for check in run.checks] == ["PASS", "PASS", "PASS", verdict]
    assert run.checks[0].evidence_times_s == (0, 600, 780, 2_820, 3_000, 3_600)
    assert run.checks[3].evidence_times_s == (2_580,)
    assert run.verdict == verdict
    raw = serialize_simulation_run(run).encode()
    assert deserialize_simulation_run(raw) == run


def test_stale_fault_repeats_first_safe_measurement_without_pausing_the_model() -> None:
    run = run_eps_simulation(SimulationRequest(SCENARIO, FaultProfile.STALE_TELEMETRY))
    expected = _expected_samples()
    for t_s in (2_640, 2_700, 2_760):
        expected[t_s // 60] = replace(expected[2_580 // 60], t_s=t_s)
    assert run.samples == tuple(expected)
    assert [s.age_s for s in run.samples if not s.is_fresh] == [60, 120, 180]
    assert [c.outcome for c in run.checks] == ["UNAVAILABLE", "UNAVAILABLE", "FAIL", "UNAVAILABLE"]
    assert run.checks[2].evidence_times_s == (2_700, 2_760)
    assert run.verdict == "FAIL"


def test_reconciled_energy_does_not_excuse_wrong_generation() -> None:
    samples = _expected_samples()
    samples[49] = replace(samples[49], solar_power_w=49)
    # The missing watt over [2940, 3000) reduces every later reading by 60 J.
    for i in range(50, len(samples)):
        samples[i] = replace(samples[i], battery_energy_j=samples[i].battery_energy_j - 60)
    energy = _checks(samples)[0]
    assert energy.outcome == "FAIL"
    assert energy.evidence_times_s == (2_940,)
    assert energy.actual == "Solar generation was 49 W at 2940 s. The scenario calls for 50 W."


def test_balance_rejects_power_from_the_end_of_the_interval() -> None:
    samples = _expected_samples()
    # Applying 30 W from 660 s instead of 50 W from 600 s loses the 1,200 J gain.
    samples[11] = replace(samples[11], battery_energy_j=162_000)
    energy = _checks(samples)[0]
    assert energy.outcome == "FAIL"
    assert energy.evidence_times_s == (600, 660)
    assert "interval balance gives 163200 J" in energy.actual


def test_final_power_is_checked_without_extending_the_energy_history() -> None:
    samples = _expected_samples()
    samples[-1] = replace(samples[-1], payload_power_w=12)
    energy, _, _, payload = _checks(samples)
    assert energy.outcome == "PASS"
    assert payload.outcome == "FAIL"
    assert payload.evidence_times_s == (3_600,)
    samples[-1] = replace(samples[-1], solar_power_w=50)
    energy = _checks(samples)[0]
    assert energy.outcome == "FAIL"
    assert energy.evidence_times_s == (3_600,)


@pytest.mark.parametrize(("entry_s", "outcome", "times"), [
    (2_520, "FAIL", (2_460, 2_520)),
    (2_640, "PASS", (2_580, 2_640)),
    (2_700, "FAIL", (2_580, 2_640)),
])
def test_safe_entry_is_independent_of_energy_balance(entry_s, outcome, times) -> None:
    energy, safe, _, _ = _checks(_expected_samples(safe_at_s=entry_s))
    assert energy.outcome == "PASS"
    assert safe.outcome == outcome
    assert safe.evidence_times_s == times


@pytest.mark.parametrize(("gap_s", "outcome"), [(2_400, "FAIL"), (2_460, "UNAVAILABLE")])
def test_only_an_adjacent_gap_can_explain_early_safe_entry(gap_s, outcome) -> None:
    samples = _expected_samples(safe_at_s=2_520)
    samples[gap_s // 60] = replace(samples[gap_s // 60 - 1], t_s=gap_s)
    safe = _checks(samples)[1]
    assert safe.outcome == outcome
    assert safe.evidence_times_s == ((2_460, 2_520) if outcome == "FAIL" else (gap_s,))


@pytest.mark.parametrize("delivery_s", [600, 780, 2_820, 3_000])
def test_stale_measurement_does_not_establish_power_in_the_next_phase(delivery_s) -> None:
    samples = _expected_samples()
    i = delivery_s // 60
    samples[i] = replace(samples[i - 1], t_s=delivery_s)
    checks = _checks(samples)
    assert checks[0].outcome == "UNAVAILABLE"
    assert checks[0].evidence_times_s == (delivery_s,)
    assert checks[2].outcome == "PASS"
    assert verification_verdict(checks) == "INCONCLUSIVE"


@pytest.fixture(scope="module")
def partial_run() -> SimulationRun:
    return run_eps_simulation(SimulationRequest(SCENARIO, FaultProfile.NONE))


@pytest.mark.parametrize("diagnostic", [None, DiagnosticCode.TARGET_TIMED_OUT])
def test_only_the_partial_shadow_contract_can_reopen_the_run(partial_run, diagnostic) -> None:
    run = partial_run if diagnostic is None else replace(partial_run, samples=(), diagnostic=diagnostic)
    raw = serialize_simulation_run(run).encode()
    assert serialize_simulation_run(deserialize_simulation_run(raw)).encode() == raw
    document = json.loads(raw)
    assert document["schema_version"] == 2
    assert document["target"] == {"id": "orbirig_eps", "model_version": 2, "telemetry_schema_version": 1}
    assert document["requirements_version"] == 3
    config = document["configuration"]
    assert (config["umbra_start_s"], config["umbra_end_s"]) == (780, 2_820)
    for field, value in (
        ("schema_version", 1), ("schema_version", 2.0), ("scenario_id", "eps_eclipse"),
        ("requirements_version", 1), ("requirements_version", 2), ("requirements_version", 3.0),
        ("target", {**document["target"], "model_version": 1}),
        ("target", {**document["target"], "telemetry_schema_version": True}),
        ("configuration", {**config, "umbra_start_s": 780.0}),
        ("configuration", {**config, "umbra_end_s": 2_880}),
        ("configuration", {k: v for k, v in config.items() if k != "umbra_start_s"}),
    ):
        with pytest.raises(SimulationEvidenceError):
            deserialize_simulation_run(_json_bytes({**document, field: value}))
    with pytest.raises(SimulationEvidenceError):
        replace(run, requirements_version=2)


def test_inspection_recomputes_generation_from_readings(partial_run) -> None:
    document = json.loads(serialize_simulation_run(partial_run))
    document["samples"][-1]["solar_power_w"] = 0
    with pytest.raises(SimulationEvidenceError, match="disagree"):
        deserialize_simulation_run(_json_bytes(document))
