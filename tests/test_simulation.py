"""Independent EPS observations and verification workflow regressions."""

import json
from dataclasses import asdict, replace
from datetime import UTC, datetime, time
from pathlib import Path
from typing import cast

import pytest
from simulation_support import EPS_V1, _eps_samples, _json_bytes, _stale, _telemetry

from orbirig.models import InvalidExecutionMetadataError
from orbirig.simulation.evidence import (
    DiagnosticCode,
    SimulationEvidenceError,
    SimulationRun,
    deserialize_simulation_run,
    serialize_simulation_run,
)
from orbirig.simulation.requirements import (
    CheckOutcome,
    evaluate_eps_requirements,
    verification_verdict,
)
from orbirig.simulation.scenario import FaultProfile, SimulationRequest
from orbirig.simulation.telemetry import (
    MAX_TELEMETRY_BYTES,
    TelemetrySample,
    TelemetryValidationError,
    deserialize_eps_telemetry,
)

RUN_ID = "00000000-0000-4000-8000-000000000001"
EXECUTED_AT = datetime(2026, 11, 27, 10, 0, tzinfo=UTC)
REQUEST = SimulationRequest("eps_eclipse", FaultProfile.NONE)


@pytest.fixture(scope="module")
def version_one_run_results() -> dict:
    path = Path(__file__).with_name("fixtures") / "simulation-run-v1-results.json"
    return json.loads(path.read_text(encoding="utf-8"))


def _verified(samples: list[dict[str, object]] | None = None) -> SimulationRun:
    parsed = deserialize_eps_telemetry(_json_bytes(_telemetry(samples)))
    return SimulationRun(RUN_ID, EXECUTED_AT, REQUEST, samples=parsed)


def _outcomes(run: SimulationRun) -> dict[str, str]:
    return {check.requirement_id: check.outcome.value for check in run.checks}


def test_baseline_and_stuck_payload_have_independent_outcomes() -> None:
    clean = _verified()
    stuck = _verified(_eps_samples(stuck_payload=True))

    assert _outcomes(clean) == dict.fromkeys(("PWR-001", "PWR-002", "PWR-003", "PWR-004"), "PASS")
    assert clean.verdict == "PASS"
    assert tuple(check.evidence_times_s for check in clean.checks) == (
        (0, 600, 3000, 3600), (2400,), (0,), (2400,),
    )
    assert _outcomes(stuck) == {
        "PWR-001": "PASS", "PWR-002": "PASS", "PWR-003": "PASS", "PWR-004": "FAIL",
    }
    assert stuck.verdict == "FAIL"
    assert stuck.checks[3].evidence_times_s == (2400,)
    assert stuck.request == clean.request


@pytest.mark.parametrize(
    "last_stale_time,age_outcome,verdict",
    [(2460, "PASS", "INCONCLUSIVE"), (2520, "FAIL", "FAIL")],
)
def test_stale_reports_count_for_age_and_leave_measurement_gaps(
    last_stale_time: int, age_outcome: str, verdict: str,
) -> None:
    samples = _eps_samples()
    _stale(samples, 2460, 2400)
    _stale(samples, last_stale_time, 2400)
    run = _verified(samples)

    assert _outcomes(run) == {
        "PWR-001": "UNAVAILABLE", "PWR-002": "UNAVAILABLE",
        "PWR-003": age_outcome, "PWR-004": "UNAVAILABLE",
    }
    assert run.verdict == verdict
    assert run.checks[2].evidence_times_s == (last_stale_time,)
    gaps = tuple(range(2460, last_stale_time + 1, 60))
    assert tuple(run.checks[index].evidence_times_s for index in (0, 1, 3)) == (gaps, gaps, gaps)


def test_stale_values_are_never_used_as_fresh_violations() -> None:
    samples = _eps_samples()
    _stale(samples, 2460, 2400)
    samples[41].update(battery_energy_j=-1, mode="SAFE", payload_power_w=99)

    run = _verified(samples)

    assert [check.outcome for check in run.checks] == [
        "UNAVAILABLE", "UNAVAILABLE", "PASS", "UNAVAILABLE",
    ]


@pytest.mark.parametrize(
    "indices",
    [
        (),
        range(60),
        (1, 0, *range(2, 61)),
        (*range(60), 59),
    ],
    ids=("empty", "missing-last", "reordered", "duplicate"),
)
def test_direct_evaluation_requires_complete_ordered_deliveries(indices) -> None:
    samples = deserialize_eps_telemetry(_json_bytes(_telemetry()))

    with pytest.raises(TelemetryValidationError, match="61 delivery times in order"):
        evaluate_eps_requirements(tuple(samples[index] for index in indices))


def test_legacy_sample_subclasses_keep_their_joule_contract() -> None:
    class TaggedSample(TelemetrySample):
        __slots__ = ()

    raw = (EPS_V1 / "gap-60s.json").read_bytes()
    run = deserialize_simulation_run(raw)
    tagged = tuple(TaggedSample(**asdict(sample)) for sample in run.samples)
    assert serialize_simulation_run(replace(run, samples=tagged)).encode() == raw


def test_completed_run_rejects_an_incomplete_timeline() -> None:
    samples = deserialize_eps_telemetry(_json_bytes(_telemetry()))

    with pytest.raises(TelemetryValidationError, match="61 delivery times in order"):
        SimulationRun(RUN_ID, EXECUTED_AT, REQUEST, samples=samples[:-1])


def test_verdict_requires_one_result_per_requirement() -> None:
    checks = _verified().checks
    invalid_sets = (
        (),
        checks[:-1],
        (*checks[:-1], checks[0]),
        (*checks[:-1], replace(checks[-1], requirement_id="PWR-005")),
    )

    for incomplete in invalid_sets:
        with pytest.raises(ValueError, match="one result for each EPS requirement"):
            verification_verdict(incomplete)


def test_verdict_rejects_unsupported_outcomes() -> None:
    checks = _verified().checks
    invalid_check = replace(checks[-1], outcome=cast(CheckOutcome, "UNKNOWN"))

    with pytest.raises(ValueError, match="unsupported EPS check outcome"):
        verification_verdict((*checks[:-1], invalid_check))


@pytest.mark.parametrize(("last_mode", "evidence_times"), [("SAFE", (3600,)), ("NOMINAL", ())])
def test_payload_pass_references_only_observed_safe_deliveries(last_mode, evidence_times) -> None:
    samples = _eps_samples()
    for sample in samples:
        sample["mode"] = "NOMINAL"
    samples[-1]["mode"] = last_mode

    check = _verified(samples).checks[3]

    assert check.outcome == "PASS"
    assert check.evidence_times_s == evidence_times


@pytest.mark.parametrize("energy_j", [-1, 360_001])
def test_fresh_out_of_bounds_energy_fails_even_with_a_gap(energy_j: int) -> None:
    samples = _eps_samples()
    _stale(samples, 2460, 2400)
    samples[55]["battery_energy_j"] = energy_j

    run = _verified(samples)

    assert run.checks[0].outcome == "FAIL"
    assert run.checks[0].evidence_times_s == (3300,)
    assert run.checks[2].outcome == "PASS"


@pytest.mark.parametrize(
    "index,field,value,times",
    [
        (0, "solar_power_w", 59, (0, 60)),
        (10, "base_load_w", 17, (600, 660)),
        (40, "payload_power_w", 1, (2400, 2460)),
        (60, "battery_energy_j", 132_001, (3540, 3600)),
    ],
)
def test_interval_balance_detects_mutated_measurements(index, field, value, times) -> None:
    samples = _eps_samples()
    samples[index][field] = value

    run = _verified(samples)

    assert run.checks[0].outcome == "FAIL"
    assert run.checks[0].evidence_times_s == times


def test_final_safe_base_load_is_checked_without_a_following_interval() -> None:
    samples = _eps_samples()
    samples[-1]["base_load_w"] = 11

    run = _verified(samples)

    # The preceding interval still adds 50 W × 60 s to the 129,000 J at 3540 s.
    assert isinstance(run.samples[-1], TelemetrySample)
    assert run.samples[-1].battery_energy_j == 132_000
    check = run.checks[0]
    assert check.requirement_id == "PWR-001"
    assert check.outcome == "FAIL"
    assert check.actual == "SAFE base load was 11 W at 3600 s."
    assert check.evidence_times_s == (3600,)
    assert run.verdict == "FAIL"


def test_interval_balance_allows_energy_to_saturate_at_both_bounds() -> None:
    samples = _eps_samples()
    for sample in samples:
        sample.update(battery_energy_j=0, solar_power_w=0, base_load_w=10, mode="SAFE")
    samples[0].update(battery_energy_j=359_999, solar_power_w=60, mode="NOMINAL")
    samples[1].update(battery_energy_j=360_000, base_load_w=10_000, mode="NOMINAL")

    # Both intervals saturate correctly. The deliberately changed initial state
    # still fails the scenario's starting-energy requirement.
    check = _verified(samples).checks[0]
    assert check.outcome == "FAIL"
    assert check.actual == "Initial stored energy was 359999 J."
    assert check.evidence_times_s == (0,)


def test_a_balanced_trace_without_eclipse_conditions_fails() -> None:
    samples = _eps_samples()
    for sample in samples:
        sample.update(battery_energy_j=144_000, solar_power_w=30, base_load_w=18,
                      payload_power_w=12, mode="NOMINAL")
    check = _verified(samples).checks[0]
    assert check.outcome == "FAIL"
    assert check.evidence_times_s == (0,)
    assert check.actual == "Solar generation was 30 W at 0 s. The scenario calls for 60 W."


def test_safe_before_reaching_the_threshold_violates_the_scenario() -> None:
    samples = _eps_samples()
    samples[1]["mode"] = "SAFE"
    run = _verified(samples)
    check = run.checks[1]
    assert check.outcome == "FAIL"
    assert check.evidence_times_s == (0, 60)
    original = evaluate_eps_requirements(run.samples, requirements_version=1)[1]
    assert original.outcome == "FAIL"
    assert original.evidence_times_s == (60,)


@pytest.mark.parametrize(("gap_s", "outcome", "times", "verdict"), [
    (60, "FAIL", (120, 180), "FAIL"),
    (120, "UNAVAILABLE", (120,), "INCONCLUSIVE"),
])
def test_fresh_nominal_rules_out_a_threshold_crossing_in_an_earlier_gap(
    gap_s: int, outcome: str, times: tuple[int, ...], verdict: str,
) -> None:
    old = deserialize_simulation_run((EPS_V1 / f"gap-{gap_s}s.json").read_bytes())
    current = SimulationRun(RUN_ID, EXECUTED_AT, REQUEST, samples=old.samples)
    assert current.checks[1].outcome == outcome
    assert current.checks[1].evidence_times_s == times
    assert current.verdict == verdict
    assert current.checks[0] == old.checks[0]
    assert current.checks[2:] == old.checks[2:]


def test_safe_is_due_in_the_next_slot_at_the_exact_threshold() -> None:
    samples = _eps_samples()
    assert samples[40]["battery_energy_j"] == 108_000
    samples[40]["mode"] = "NOMINAL"
    assert _verified(samples).checks[1].outcome == "PASS"

    samples[41]["mode"] = "NOMINAL"
    check = _verified(samples).checks[1]
    assert check.outcome == "FAIL"
    assert check.evidence_times_s == (2400, 2460)


def test_safe_deadline_hidden_by_stale_sample_remains_unverified() -> None:
    samples = _eps_samples()
    samples[40]["mode"] = "NOMINAL"
    _stale(samples, 2460, 2400)

    assert _verified(samples).checks[1].outcome == "UNAVAILABLE"

    samples[42]["mode"] = "NOMINAL"
    check = _verified(samples).checks[1]
    assert check.outcome == "FAIL"
    assert check.evidence_times_s == (2400, 2520)


def test_safe_latch_and_shutdown_violations_can_be_established_after_a_gap() -> None:
    samples = _eps_samples()
    _stale(samples, 2460, 2400)
    samples[59]["mode"] = "NOMINAL"
    samples[60]["payload_power_w"] = 12

    run = _verified(samples)

    assert run.checks[1].outcome == "FAIL"
    assert run.checks[1].evidence_times_s == (2400, 3540)
    assert run.checks[3].outcome == "FAIL"
    assert run.checks[3].evidence_times_s == (3600,)


def test_threshold_at_the_final_slot_has_no_observed_deadline() -> None:
    samples = _eps_samples()
    for time_s, sample in zip(range(0, 3601, 60), samples, strict=True):
        sample.update(
            battery_energy_j=111_600 - time_s, solar_power_w=0,
            base_load_w=1, payload_power_w=0, mode="NOMINAL",
        )

    run = _verified(samples)

    assert run.checks[1].outcome == "UNAVAILABLE"
    assert run.checks[1].evidence_times_s == (3600,)


@pytest.mark.parametrize(
    "field,value",
    [
        ("t_s", 0), ("t_s", 61), ("t_s", 60.0),
        ("sampled_at_s", 120), ("sampled_at_s", -60), ("sampled_at_s", 1),
        ("battery_energy_j", True), ("battery_energy_j", "145800"),
        ("battery_energy_j", 145800.0), ("battery_energy_j", 1 << 53),
        ("solar_power_w", float("nan")), ("base_load_w", float("inf")),
        ("payload_power_w", None), ("mode", "OFF"), ("mode", ["SAFE"]),
        ("additional_unit", "Wh"),
    ],
)
def test_telemetry_rejects_invalid_sample_values(field: str, value: object) -> None:
    samples = _eps_samples()
    samples[1][field] = value

    with pytest.raises(TelemetryValidationError):
        deserialize_eps_telemetry(_json_bytes(_telemetry(samples)))


@pytest.mark.parametrize(
    "override",
    [
        {"telemetry_format_version": 2}, {"telemetry_format_version": True},
        {"telemetry_format_version": 1.0},
        {"scenario_id": "other"}, {"samples": None}, {"extra": 1},
    ],
)
def test_telemetry_rejects_invalid_document_fields(override: dict[str, object]) -> None:
    with pytest.raises(TelemetryValidationError):
        deserialize_eps_telemetry(_json_bytes({**_telemetry(), **override}))


def test_telemetry_rejects_missing_deliveries_and_fields() -> None:
    samples = _eps_samples()
    del samples[-1]
    with pytest.raises(TelemetryValidationError, match="61 delivery slots"):
        deserialize_eps_telemetry(_json_bytes(_telemetry(samples)))

    samples = _eps_samples()
    del samples[0]["battery_energy_j"]
    with pytest.raises(TelemetryValidationError, match="sample fields"):
        deserialize_eps_telemetry(_json_bytes(_telemetry(samples)))


@pytest.mark.parametrize(
    "raw",
    [
        b"\xff",
        b'{"telemetry_format_version":2,"telemetry_format_version":1}',
        b'{"samples":[{"mode":"OFF","mode":"SAFE"}]}',
        b"{}{}",
    ],
)
def test_telemetry_rejects_non_utf8_or_non_strict_json(raw: bytes) -> None:
    with pytest.raises(TelemetryValidationError, match="strict UTF-8 JSON"):
        deserialize_eps_telemetry(raw)


def test_telemetry_accepts_the_byte_limit_and_rejects_larger_documents() -> None:
    raw = _json_bytes(_telemetry())
    at_limit = raw.ljust(MAX_TELEMETRY_BYTES, b" ")

    assert len(at_limit) == MAX_TELEMETRY_BYTES
    assert deserialize_eps_telemetry(at_limit) == deserialize_eps_telemetry(raw)
    with pytest.raises(TelemetryValidationError, match="telemetry exceeds the byte limit"):
        deserialize_eps_telemetry(at_limit + b" ")


@pytest.mark.parametrize("profile", tuple(FaultProfile))
def test_simulation_request_parses_supported_profiles(profile: FaultProfile) -> None:
    request = SimulationRequest.from_document({"scenario_id": "eps_eclipse", "fault_profile": profile.value})

    assert request == SimulationRequest("eps_eclipse", profile)


@pytest.mark.parametrize(
    "document",
    [
        [],
        {"scenario_id": "eps_eclipse"},
        {"scenario_id": "eps_eclipse", "fault_profile": "none", "extra": 1},
        {"scenario_id": "other", "fault_profile": "none"},
        {"scenario_id": True, "fault_profile": "none"},
        {"scenario_id": "eps_eclipse", "fault_profile": "unknown"},
        {"scenario_id": "eps_eclipse", "fault_profile": False},
    ],
)
def test_simulation_request_rejects_invalid_documents(document: object) -> None:
    with pytest.raises(ValueError):
        SimulationRequest.from_document(document)


def test_simulation_request_constructor_requires_a_typed_fault_profile() -> None:
    with pytest.raises(TypeError, match="fault_profile must be a FaultProfile"):
        SimulationRequest("eps_eclipse", cast(FaultProfile, "none"))


@pytest.mark.parametrize("diagnostic", [None, DiagnosticCode.TARGET_TIMED_OUT])
def test_manual_run_rejects_a_utc_time_without_a_date(diagnostic: DiagnosticCode | None) -> None:
    samples = _verified().samples if diagnostic is None else ()
    with pytest.raises(InvalidExecutionMetadataError, match="executed_at must be a datetime"):
        SimulationRun(
            RUN_ID, cast(datetime, time(12, tzinfo=UTC)), REQUEST,
            samples=samples, diagnostic=diagnostic,
        )


@pytest.mark.parametrize("gap_s", [60, 120])
def test_original_safe_entry_evidence_reopens_byte_for_byte(gap_s: int) -> None:
    raw = (EPS_V1 / f"gap-{gap_s}s.json").read_bytes()
    run = deserialize_simulation_run(raw)

    assert run.verdict == "INCONCLUSIVE"
    assert run.checks[1].outcome == "UNAVAILABLE"
    assert run.checks[1].evidence_times_s == (gap_s,)
    assert serialize_simulation_run(run).encode("utf-8") == raw


@pytest.mark.parametrize("version", [1, 2])
@pytest.mark.parametrize("diagnostic", [
    None, DiagnosticCode.TARGET_TIMED_OUT, DiagnosticCode.INVALID_TELEMETRY,
])
def test_run_timestamp_requires_one_unicode_scalar_as_separator(
    version: int, diagnostic: DiagnosticCode | None,
) -> None:
    if diagnostic is None:
        original = deserialize_simulation_run((EPS_V1 / "gap-60s.json").read_bytes())
        run = replace(original, requirements_version=version)
        assert run.verdict == ("INCONCLUSIVE" if version == 1 else "FAIL")
    else:
        run = SimulationRun(
            RUN_ID, EXECUTED_AT, REQUEST, diagnostic=diagnostic, requirements_version=version,
        )

    canonical = serialize_simulation_run(run)
    document = json.loads(canonical)
    timestamp = document["executed_at"]
    document["executed_at"] = timestamp.replace("T", "🚀")
    reopened = deserialize_simulation_run(_json_bytes(document))
    assert serialize_simulation_run(reopened) == canonical

    for separator in ("\ud800", "\udfff"):
        document["executed_at"] = timestamp.replace("T", separator)
        with pytest.raises(SimulationEvidenceError, match="simulation-run inputs are invalid"):
            deserialize_simulation_run(_json_bytes(document))


@pytest.mark.parametrize("version", [True, 3])
def test_direct_evaluation_and_diagnostics_reject_unsupported_versions(version: int) -> None:
    with pytest.raises(ValueError, match="unsupported requirements_version"):
        evaluate_eps_requirements(_verified().samples, requirements_version=version)
    with pytest.raises(SimulationEvidenceError, match="unsupported requirements_version"):
        SimulationRun(
            RUN_ID, EXECUTED_AT, REQUEST, diagnostic=DiagnosticCode.TARGET_TIMED_OUT,
            requirements_version=version,
        )


@pytest.mark.parametrize("version", [1, 2])
@pytest.mark.parametrize("field", ["requirements_version", "sample_period_s", "outcome", "evidence_times_s", "verdict"])
def test_replay_checks_saved_results_under_the_recorded_rules(version: int, field: str) -> None:
    raw = (EPS_V1 / "gap-60s.json").read_bytes()
    old = deserialize_simulation_run(raw)
    current = SimulationRun(RUN_ID, EXECUTED_AT, REQUEST, samples=old.samples)
    original = json.loads(raw)
    revised = json.loads(serialize_simulation_run(current))
    assert original["requirements_version"] == 1
    assert revised["requirements_version"] == 2
    assert deserialize_simulation_run(serialize_simulation_run(current).encode()) == current
    document, other = (original, revised) if version == 1 else (revised, original)
    if field == "sample_period_s":
        assert document["configuration"][field] == 60
        document["configuration"][field] = 30
    elif field in ("outcome", "evidence_times_s"):
        document["checks"][1][field] = other["checks"][1][field]
    else:
        document[field] = other[field]
    with pytest.raises(SimulationEvidenceError, match="disagree"):
        deserialize_simulation_run(_json_bytes(document))


def test_canonical_run_roundtrip_recomputes_results_independently_of_fault() -> None:
    observed_run = _verified(_eps_samples(stuck_payload=True))
    canonical = serialize_simulation_run(observed_run)
    document = json.loads(canonical)
    assert list(document) == [
        "schema_version", "document_type", "run_id", "executed_at", "scenario_id", "fault_profile",
        "configuration", "target", "requirements_version", "status", "verdict", "samples", "checks", "diagnostic",
    ]
    assert document["configuration"] == {
        "duration_s": 3600, "sample_period_s": 60, "eclipse_start_s": 600, "eclipse_end_s": 3000,
        "battery_capacity_j": 360_000, "initial_energy_j": 144_000, "safe_threshold_j": 108_000,
        "sunlight_solar_power_w": 60, "nominal_base_load_w": 18, "safe_base_load_w": 10,
        "nominal_payload_power_w": 12, "max_telemetry_age_s": 60,
    }
    assert document["target"] == {
        "id": "orbirig_eps", "model_version": 1, "telemetry_schema_version": 1,
    }
    assert document["executed_at"] == "2026-11-27T10:00:00Z"
    assert list(document["checks"][0]) == [
        "requirement_id", "title", "outcome", "expected", "actual", "evidence_times_s",
    ]
    assert canonical.endswith("\n")
    assert serialize_simulation_run(deserialize_simulation_run(canonical.encode())) == canonical

    document["fault_profile"] = "stale_telemetry"
    replay = deserialize_simulation_run(_json_bytes(document))
    assert replay.request.fault_profile == "stale_telemetry"
    assert replay.checks == observed_run.checks
    assert replay.verdict == "FAIL"


def test_inconclusive_run_roundtrip_preserves_canonical_checks(version_one_run_results) -> None:
    samples = _eps_samples()
    _stale(samples, 2460, 2400)
    run = _verified(samples)
    canonical = serialize_simulation_run(run)
    document = json.loads(canonical)

    assert document["status"] == "completed"
    assert document["verdict"] == "INCONCLUSIVE"
    assert document["checks"] == version_one_run_results["inconclusive_checks"]
    reopened = deserialize_simulation_run(canonical.encode("utf-8"))
    assert reopened == run
    assert serialize_simulation_run(reopened) == canonical


def test_run_evidence_accepts_the_byte_limit_and_rejects_larger_files() -> None:
    run = _verified()
    raw = serialize_simulation_run(run).encode("utf-8")
    limit = 128 * 1024
    at_limit = raw.ljust(limit, b" ")

    assert len(at_limit) == limit
    assert deserialize_simulation_run(at_limit) == run
    with pytest.raises(SimulationEvidenceError, match="run evidence exceeds the byte limit"):
        deserialize_simulation_run(at_limit + b" ")


@pytest.mark.parametrize(
    "field,value",
    [
        ("schema_version", True), ("requirements_version", 3), ("status", "pending"),
        ("requirements_version", True), ("requirements_version", 2.0), ("requirements_version", "1"),
        ("verdict", "FAIL"), ("run_id", "edited-id"),
        ("executed_at", "2026-11-27T10:00:00+01:00"), ("document_type", "execution"),
        ("target", {"id": "orbirig_eps", "model_version": True, "telemetry_schema_version": 1}),
        ("diagnostic", {"code": "target_timed_out", "message": "Edited."}),
        ("configuration", {"sample_period_s": 120}),
    ],
)
def test_replay_rejects_unsupported_metadata_and_contradictions(field: str, value: object) -> None:
    document = json.loads(serialize_simulation_run(_verified()))
    document[field] = value

    with pytest.raises(SimulationEvidenceError):
        deserialize_simulation_run(_json_bytes(document))


@pytest.mark.parametrize("parameter", [
    "duration_s", "sample_period_s", "eclipse_start_s", "eclipse_end_s", "battery_capacity_j",
    "initial_energy_j", "safe_threshold_j", "sunlight_solar_power_w", "nominal_base_load_w",
    "safe_base_load_w", "nominal_payload_power_w", "max_telemetry_age_s",
])
@pytest.mark.parametrize("edit", ["increment", "float", "remove"])
def test_replay_rejects_scenario_parameters_other_than_those_checked(parameter: str, edit: str) -> None:
    document = json.loads(serialize_simulation_run(_verified()))
    configuration = document["configuration"]
    if edit == "increment":
        configuration[parameter] += 1
    elif edit == "float":
        configuration[parameter] = float(configuration[parameter])
    else:
        del configuration[parameter]

    with pytest.raises(SimulationEvidenceError, match="canonical run"):
        deserialize_simulation_run(_json_bytes(document))


def test_replay_rejects_an_unknown_scenario_parameter() -> None:
    document = json.loads(serialize_simulation_run(_verified()))
    document["configuration"]["extra_setting"] = 1

    with pytest.raises(SimulationEvidenceError, match="canonical run"):
        deserialize_simulation_run(_json_bytes(document))


def test_replay_rejects_edited_observations_and_derived_check_values() -> None:
    raw = serialize_simulation_run(_verified())
    document = json.loads(raw)
    document["samples"][1]["battery_energy_j"] += 1
    with pytest.raises(SimulationEvidenceError, match="canonical run"):
        deserialize_simulation_run(_json_bytes(document))

    document = json.loads(raw)
    document["checks"][2]["evidence_times_s"] = [False]
    with pytest.raises(SimulationEvidenceError, match="canonical run"):
        deserialize_simulation_run(_json_bytes(document))

    document = json.loads(raw)
    document["checks"][3]["outcome"] = "FAIL"
    with pytest.raises(SimulationEvidenceError, match="canonical run"):
        deserialize_simulation_run(_json_bytes(document))


@pytest.mark.parametrize("code", tuple(DiagnosticCode))
def test_unsuccessful_runs_roundtrip_without_fabricating_a_verdict(
    code: DiagnosticCode, version_one_run_results,
) -> None:
    run = SimulationRun(RUN_ID, EXECUTED_AT, REQUEST, diagnostic=code)
    raw = serialize_simulation_run(run).encode()
    document = json.loads(raw)
    status = "invalid_telemetry" if code is DiagnosticCode.INVALID_TELEMETRY else "collection_error"

    assert document["status"] == status
    assert document["diagnostic"] == {
        "code": code.value,
        "message": version_one_run_results["diagnostic_messages"][code.value],
    }
    assert document["samples"] == document["checks"] == []
    assert document["verdict"] is None
    assert deserialize_simulation_run(raw) == run
    assert document["requirements_version"] == 2
    legacy = {**document, "requirements_version": 1}
    reopened = deserialize_simulation_run(_json_bytes(legacy))
    assert json.loads(serialize_simulation_run(reopened)) == legacy

    for field, value in [
        ("verdict", "FAIL"), ("samples", [{}]), ("checks", [{}]), ("diagnostic", None),
        ("status", "invalid_telemetry" if status == "collection_error" else "collection_error"),
    ]:
        edited = {**document, field: value}
        with pytest.raises(SimulationEvidenceError):
            deserialize_simulation_run(_json_bytes(edited))
