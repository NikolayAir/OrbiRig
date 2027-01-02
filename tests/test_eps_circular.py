"""Direct adverse observations and reconstruction for the circular eclipse."""

import json
from dataclasses import replace
from datetime import UTC, datetime
from math import fsum, pi, sqrt

import pytest
from simulation_support import _json_bytes

from orbirig.models import OperatingMode
from orbirig.simulation import execution
from orbirig.simulation.evidence import (
    DiagnosticCode,
    SimulationEvidenceError,
    SimulationRun,
    deserialize_simulation_run,
    serialize_simulation_run,
)
from orbirig.simulation.requirements import evaluate_eps_requirements
from orbirig.simulation.scenario import FaultProfile, SimulationRequest
from orbirig.simulation.telemetry import (
    CircularTelemetrySample,
    TelemetrySample,
    TelemetryValidationError,
    deserialize_eps_telemetry,
)

_SCENARIO = "eps_eclipse_circular"
_REQUEST = SimulationRequest(_SCENARIO, FaultProfile.NONE)
_RUN_ID = "00000000-0000-4000-8000-000000000001"
_START = datetime(2026, 12, 1, tzinfo=UTC)


def _observations(*, shift_s: int = 0, safe_at_s: int = 2_700) -> list[CircularTelemetrySample]:
    # The complete crossings stay inside their original report intervals.
    # A later eclipse adds full sunlight at entry and removes it at exit.
    samples = []
    for t_s in range(0, 3_601, 60):
        full_sun_s = min(t_s, 720) + max(0, t_s - 2_880)
        demand_j = 30 * t_s - 20 * max(0, t_s - safe_at_s)
        energy = (144_000 + 60 * full_sun_s - demand_j) * 1_000_000
        if t_s >= 780:
            energy += 554_428_535 + shift_s * 60_000_000
        if t_s >= 2_880:
            energy += 554_428_535 - shift_s * 60_000_000
        safe = t_s >= safe_at_s
        samples.append(CircularTelemetrySample(
            t_s, t_s, energy, 0 if 780 <= t_s <= 2_820 else 60,
            10 if safe else 18, 0 if safe else 12, OperatingMode.SAFE if safe else OperatingMode.NOMINAL,
        ))
    return samples


def _run(samples: list[CircularTelemetrySample]) -> SimulationRun:
    return SimulationRun(_RUN_ID, _START, _REQUEST, tuple(samples), requirements_version=4)


def _round_trip(run: SimulationRun) -> dict:
    raw = serialize_simulation_run(run).encode()
    reopened = deserialize_simulation_run(raw)
    assert reopened == run
    assert serialize_simulation_run(reopened).encode() == raw
    return json.loads(raw)


def test_later_eclipse_hides_wrong_energy_history_from_point_and_final_checks() -> None:
    nominal, shifted = _observations(), _observations(shift_s=3)
    assert _run(nominal).verdict == "PASS"
    assert nominal[-1] == shifted[-1]
    for expected, later in zip(nominal, shifted, strict=True):
        difference = 180_000_000 if 780 <= expected.t_s <= 2_820 else 0
        assert later == replace(expected, battery_energy_uj=expected.battery_energy_uj + difference)

    run = _run(shifted)
    assert [c.outcome for c in run.checks] == ["FAIL", "PASS", "PASS", "PASS"]
    assert run.checks[0].evidence_times_s == (720, 780)
    assert "164534428535 µJ" in run.checks[0].actual
    assert "164354428535 µJ" in run.checks[0].actual
    assert _round_trip(run)["verdict"] == "FAIL"


@pytest.mark.parametrize("index", [12, 13, 47, 48, 60])
def test_wrong_point_power_with_correct_interval_energies(index: int) -> None:
    samples = _observations()
    samples[index] = replace(samples[index], solar_power_w=4)
    check = _run(samples).checks[0]
    assert check.outcome == "FAIL"
    assert check.evidence_times_s == (index * 60,)
    assert "4 W" in check.actual


@pytest.mark.parametrize("delta", [-1, 1])
def test_one_microjoule_difference_at_exit_is_detectable(delta: int) -> None:
    samples = _observations()
    samples[48] = replace(samples[48], battery_energy_uj=105_508_857_070 + delta)
    check = _run(samples).checks[0]
    assert check.outcome == "FAIL"
    assert check.evidence_times_s == (2_820, 2_880)


def test_stale_exit_does_not_close_a_balance_even_within_the_age_limit() -> None:
    samples = _observations()
    samples[48] = replace(samples[47], t_s=2_880)
    run = _run(samples)
    assert [c.outcome for c in run.checks] == ["UNAVAILABLE", "UNAVAILABLE", "PASS", "UNAVAILABLE"]
    assert run.checks[0].evidence_times_s == (2_880,)
    assert _round_trip(run)["verdict"] == "INCONCLUSIVE"

    # No comparison from 2,820 or 2,880 to 2,940. The next fresh pair still counts.
    samples[49] = replace(samples[49], battery_energy_uj=108_508_857_071)
    check = _run(samples).checks[0]
    assert check.outcome == "FAIL"
    assert check.evidence_times_s == (2_940, 3_000)


@pytest.mark.parametrize(("entry_s", "outcome", "times"), [
    (2_640, "FAIL", (2_580, 2_640)),
    (2_700, "PASS", (2_700,)),
    (2_760, "PASS", (2_700, 2_760)),
    (2_820, "FAIL", (2_700, 2_760)),
])
def test_verifier_allows_one_report_of_grace(entry_s, outcome, times) -> None:
    energy, safe, _, _ = _run(_observations(safe_at_s=entry_s)).checks
    assert energy.outcome == "PASS"
    assert safe.outcome == outcome
    assert safe.evidence_times_s == times


@pytest.mark.parametrize(("delta", "expected"), [(-1, "PASS"), (0, "PASS"), (1, "FAIL")])
def test_exact_threshold_applies_independently_of_interval_failure(delta, expected) -> None:
    samples = _observations()
    samples[45] = replace(samples[45], battery_energy_uj=108_000_000_000 + delta)
    energy, safe, _, _ = _run(samples).checks
    assert energy.outcome == "FAIL"
    assert safe.outcome == expected


def test_final_nominal_crossing_has_no_observed_deadline() -> None:
    samples = _observations(safe_at_s=3_660)
    samples = [replace(s, battery_energy_uj=108_000_000_001) for s in samples]
    samples[-1] = replace(samples[-1], battery_energy_uj=108_000_000_000)
    safe = _run(samples).checks[1]
    assert safe.outcome == "UNAVAILABLE"
    assert safe.evidence_times_s == (3_600,)


@pytest.mark.parametrize(("gap_s", "outcome"), [(2_520, "FAIL"), (2_580, "UNAVAILABLE")])
def test_only_an_adjacent_gap_can_explain_early_entry(gap_s, outcome) -> None:
    samples = _observations(safe_at_s=2_640)
    i = gap_s // 60
    samples[i] = replace(samples[i - 1], t_s=gap_s)
    assert _run(samples).checks[1].outcome == outcome


def test_a_stale_gap_does_not_cancel_an_observed_latch() -> None:
    samples = _observations()
    samples[46] = replace(samples[45], t_s=2_760)
    samples[-1] = replace(samples[-1], mode=OperatingMode.NOMINAL)
    safe = _run(samples).checks[1]
    assert safe.outcome == "FAIL"
    assert safe.evidence_times_s == (2_700, 3_600)


def test_balance_clamps_at_both_ends_of_the_battery_range() -> None:
    # Isolate two fresh pairs after a stale gap. The unusual SAFE payload
    # readings remain observations for PWR-001 and violations for PWR-004.
    samples = _observations()
    samples[57] = replace(samples[56], t_s=3_420)
    samples[58] = replace(samples[58], battery_energy_uj=359_500_000_000, payload_power_w=30)
    samples[59] = replace(samples[59], battery_energy_uj=360_000_000_000, payload_power_w=6_100)
    samples[60] = replace(samples[60], battery_energy_uj=0)
    checks = _run(samples).checks
    assert checks[0].outcome == "UNAVAILABLE"
    assert checks[3].outcome == "FAIL"
    samples[60] = replace(samples[60], battery_energy_uj=1)
    assert _run(samples).checks[0].evidence_times_s == (3_540, 3_600)


def test_direct_observations_cannot_switch_units_or_versions() -> None:
    samples = _observations()
    legacy = TelemetrySample(0, 0, 144_000, 60, 18, 12, OperatingMode.NOMINAL)
    with pytest.raises(TelemetryValidationError):
        evaluate_eps_requirements((legacy, *samples[1:]), scenario_id=_SCENARIO, requirements_version=4)
    with pytest.raises(TelemetryValidationError):
        evaluate_eps_requirements(tuple(samples))
    with pytest.raises(SimulationEvidenceError):
        replace(_run(samples), requirements_version=3)


def test_prescription_is_bound_to_the_recorded_geometry() -> None:
    doc = _round_trip(_run(_observations()))
    assert doc["configuration"]["geometry"] == {
        "sun_radius_rad": "0.004650484023614977",
        "body_radius_rad": "1.1869481315048804",
        "angular_speed_rad_s": "0.0011085083315585426",
        "centre_s": 1_800,
    }
    view = doc["illumination"]
    assert view["contacts_us"] == [725_043_158, 733_433_684, 2_866_566_316, 2_874_956_842]
    preview = view["preview"]
    assert preview == {
        "t_us": 729_250_000, "body_radius_ppb": 255_231_095_404,
        "body_centre_x_ppb": 255_228_335_371, "visible_fraction_ppb": 498_658_624,
        "solar_power_mw": 29_920,
    }
    left, right = view["reports"][12:14]
    assert (left["t_s"], right["t_s"]) == (720, 780)
    assert left["t_s"] * 1_000_000 < preview["t_us"] < right["t_s"] * 1_000_000
    # Reconstruct the visible area from the supplied mask using horizontal strips.
    radius = preview["body_radius_ppb"] / 1e9
    centre = preview["body_centre_x_ppb"] / 1e9
    count = 32_768
    widths = []
    for i in range(count):
        y = (i + 0.5) / count
        half = sqrt(1 - y**2)
        widths.append(min(2 * half, max(0, half + centre - sqrt(radius**2 - y**2))))
    fraction = 2 * fsum(widths) / (count * pi)
    assert fraction == pytest.approx(preview["visible_fraction_ppb"] / 1e9, abs=1e-7)
    assert round(fraction * 60_000) == preview["solar_power_mw"]
    for row, t_s in zip(view["reports"], range(0, 3_601, 60), strict=True):
        assert row["t_s"] == t_s
        sunlight = t_s <= 720 or t_s >= 2_880
        assert row["solar_power_w"] == (60 if sunlight else 0)
        assert row["visible_fraction_ppb"] == (1_000_000_000 if sunlight else 0)
        previous = None if t_s == 0 else 3_600_000_000 if sunlight else 0
        if t_s in (780, 2_880):
            previous = 554_428_535
        assert row["preceding_solar_input_uj"] == previous


@pytest.mark.parametrize("diagnostic", [None, DiagnosticCode.TARGET_TIMED_OUT])
def test_circular_versions_and_geometry_are_strict_even_on_diagnostics(diagnostic) -> None:
    run = _run(_observations())
    if diagnostic:
        run = replace(run, samples=(), diagnostic=diagnostic)
    doc = _round_trip(run)
    assert doc["schema_version"] == 3 and doc["requirements_version"] == 4
    assert doc["target"] == {"id": "orbirig_eps", "model_version": 3, "telemetry_schema_version": 2}
    assert (doc["illumination"] is None) == (diagnostic is not None)
    config, target = doc["configuration"], doc["target"]
    for key, value in (
        ("schema_version", 2), ("schema_version", 3.0), ("requirements_version", 3),
        ("scenario_id", "eps_eclipse_partial_shadow"),
        ("configuration", {**config, "geometry": {**config["geometry"], "centre_s": 1_803}}),
        ("configuration", {**config, "geometry": {**config["geometry"], "sun_radius_rad": 0.00465}}),
        ("target", {**target, "model_version": 2}),
        ("target", {**target, "telemetry_schema_version": 1}),
        ("target", {**target, "telemetry_schema_version": 2.0}),
        ("illumination", {}),
    ):
        with pytest.raises(SimulationEvidenceError):
            deserialize_simulation_run(_json_bytes({**doc, key: value}))


def test_reopening_rejects_altered_model_and_observation_claims() -> None:
    doc = _round_trip(_run(_observations()))
    view = doc["illumination"]
    for obj, key, value in (
        (view["preview"], "visible_fraction_ppb", 500_000_000),
        (view["reports"][48], "preceding_solar_input_uj", 554_428_534),
        (view["reports"][13], "solar_power_w", False),
        (view["contacts_us"], 0, 725_043_159),
        (doc["samples"][13], "battery_energy_uj", 164_354_428_536),
        (doc["checks"][0], "evidence_times_s", [720]),
    ):
        original = obj[key]
        obj[key] = value
        with pytest.raises(SimulationEvidenceError, match="disagree"):
            deserialize_simulation_run(_json_bytes(doc))
        obj[key] = original
    duplicate = _json_bytes(doc).replace(b'"centre_s":', b'"centre_s":1800,"centre_s":')
    with pytest.raises(SimulationEvidenceError, match="strict"):
        deserialize_simulation_run(duplicate)


def test_circular_input_has_exact_integer_microjoules() -> None:
    samples = _round_trip(_run(_observations()))["samples"]
    raw = {"scenario_id": _SCENARIO, "telemetry_format_version": 2, "samples": samples}
    for bad in (True, 1.0, "1", 1 << 53):
        samples[0]["battery_energy_uj"] = bad
        with pytest.raises(TelemetryValidationError):
            deserialize_eps_telemetry(_json_bytes(raw), expected_scenario_id=_SCENARIO)
    del samples[0]["battery_energy_uj"]
    samples[0]["battery_energy_j"] = 144_000
    with pytest.raises(TelemetryValidationError):
        deserialize_eps_telemetry(_json_bytes(raw), expected_scenario_id=_SCENARIO)


@pytest.mark.parametrize("change", [{"scenario_id": "eps_eclipse"}, {"telemetry_format_version": 1}])
def test_incompatible_reply_is_a_diagnostic_without_a_verdict(monkeypatch, change) -> None:
    samples = _round_trip(_run(_observations()))["samples"]
    raw = {"scenario_id": _SCENARIO, "telemetry_format_version": 2, "samples": samples, **change}
    monkeypatch.setattr(execution, "_collect_eps_output", lambda request: _json_bytes(raw))
    result = execution.run_eps_simulation(_REQUEST)
    assert result.diagnostic is DiagnosticCode.INVALID_TELEMETRY
    assert result.verdict is None and not result.samples and not result.checks
    assert _round_trip(result)["illumination"] is None
