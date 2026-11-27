"""Independent EPS observations and verification workflow regressions."""

import json
from dataclasses import replace
from datetime import UTC, datetime
from pathlib import Path
from typing import cast

import pytest

from orbirig.simulation import __main__ as simulation_cli
from orbirig.simulation import execution
from orbirig.simulation.evidence import (
    DiagnosticCode,
    RunStatus,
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


def _eps_samples(*, stuck_payload: bool = False) -> list[dict[str, object]]:
    """Construct a measured trace directly from the four slopes and boundary energies."""
    samples = []
    safe_payload = 12 if stuck_payload else 0
    for time_s in range(0, 3601, 60):
        if time_s <= 600:
            energy_j = 144_000 + 30 * time_s
        elif time_s <= 2400:
            energy_j = 162_000 - 30 * (time_s - 600)
        elif time_s <= 3000:
            energy_j = 108_000 - (10 + safe_payload) * (time_s - 2400)
        else:
            energy_at_sunrise_j = 94_800 if stuck_payload else 102_000
            energy_j = energy_at_sunrise_j + (50 - safe_payload) * (time_s - 3000)
        safe = time_s >= 2400
        samples.append({
            "t_s": time_s,
            "sampled_at_s": time_s,
            "battery_energy_j": energy_j,
            "solar_power_w": 0 if 600 <= time_s < 3000 else 60,
            "base_load_w": 10 if safe else 18,
            "payload_power_w": safe_payload if safe else 12,
            "mode": "SAFE" if safe else "NOMINAL",
        })
    return samples


def _telemetry(samples: list[dict[str, object]] | None = None) -> dict[str, object]:
    return {
        "telemetry_format_version": 1,
        "scenario_id": "eps_eclipse",
        "samples": _eps_samples() if samples is None else samples,
    }


def _json_bytes(document: object) -> bytes:
    return json.dumps(document, separators=(",", ":")).encode("utf-8")


def _verified(samples: list[dict[str, object]] | None = None) -> SimulationRun:
    parsed = deserialize_eps_telemetry(_json_bytes(_telemetry(samples)))
    return SimulationRun(RUN_ID, EXECUTED_AT, REQUEST, samples=parsed)


def _stale(samples: list[dict[str, object]], time_s: int, measured_at_s: int) -> None:
    samples[time_s // 60] = {**samples[measured_at_s // 60], "t_s": time_s}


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
    check = _verified(samples).checks[1]
    assert check.outcome == "FAIL"
    assert check.evidence_times_s == (60,)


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
        "battery_capacity_j": 360_000, "safe_threshold_j": 108_000,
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
        ("schema_version", True), ("requirements_version", 2), ("status", "pending"),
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

    for field, value in [
        ("verdict", "FAIL"), ("samples", [{}]), ("checks", [{}]), ("diagnostic", None),
        ("status", "invalid_telemetry" if status == "collection_error" else "collection_error"),
    ]:
        edited = {**document, field: value}
        with pytest.raises(SimulationEvidenceError):
            deserialize_simulation_run(_json_bytes(edited))


def _install_peer(monkeypatch, tmp_path: Path, script: str) -> None:
    peer_package = tmp_path / "orbirig_eps_target"
    peer_package.mkdir(exist_ok=True)
    (peer_package / "__init__.py").touch()
    (peer_package / "__main__.py").write_text(
        "import json\nimport sys\nfrom threading import Event\n"
        "request = json.load(sys.stdin)\n"
        + script,
        encoding="utf-8",
    )
    monkeypatch.setattr(execution, "_TARGET_ROOT", tmp_path)


def _emit(raw: bytes) -> str:
    return f"sys.stdout.buffer.write({raw!r})\nsys.stdout.buffer.flush()\n"


def test_collection_passes_only_fixed_request_and_enforces_output_limit_at_read(
    monkeypatch, tmp_path,
) -> None:
    raw = _json_bytes(_telemetry())
    at_limit = raw.ljust(65_536)
    _install_peer(
        monkeypatch, tmp_path,
        'assert request == {"scenario_id": "eps_eclipse", "fault_profile": "none"}\n'
        + _emit(at_limit),
    )
    run = execution.run_eps_simulation(REQUEST)
    assert run.status is RunStatus.COMPLETED
    assert run.verdict == "PASS"

    # The peer continues running after writing one excess byte.
    _install_peer(monkeypatch, tmp_path, _emit(at_limit + b" ") + "Event().wait()\n")
    failed = execution.run_eps_simulation(REQUEST)
    assert failed.status is RunStatus.COLLECTION_ERROR
    assert failed.diagnostic is DiagnosticCode.TARGET_OUTPUT_LIMIT
    assert failed.verdict is None


def test_collection_timeout_and_missing_bundle(monkeypatch, tmp_path) -> None:
    monkeypatch.setattr(execution, "_TARGET_ROOT", tmp_path / "missing")
    missing = execution.run_eps_simulation(REQUEST)
    assert missing.diagnostic is DiagnosticCode.TARGET_UNAVAILABLE

    _install_peer(monkeypatch, tmp_path, "Event().wait()\n")
    monkeypatch.setattr(execution, "_TARGET_TIMEOUT_S", 0.5)
    failed = execution.run_eps_simulation(REQUEST)
    assert failed.diagnostic is DiagnosticCode.TARGET_TIMED_OUT
    assert failed.samples == failed.checks == ()
    assert failed.verdict is None


def test_collection_requires_exit_before_the_deadline_even_after_valid_stdout(
    monkeypatch, tmp_path,
) -> None:
    _install_peer(
        monkeypatch, tmp_path,
        _emit(_json_bytes(_telemetry())) + "import os\nos.close(1)\nEvent().wait()\n",
    )
    monkeypatch.setattr(execution, "_TARGET_TIMEOUT_S", 0.5)

    result = execution.run_eps_simulation(REQUEST)

    assert result.diagnostic is DiagnosticCode.TARGET_TIMED_OUT
    assert result.verdict is None
    assert result.samples == result.checks == ()


def test_collection_rejects_nonzero_exit_without_retrying(monkeypatch, tmp_path) -> None:
    events = tmp_path / "attempts.txt"
    _install_peer(
        monkeypatch, tmp_path,
        f"with open({str(events)!r}, 'a') as events:\n    events.write('run\\n')\n"
        + _emit(_json_bytes(_telemetry()))
        + "sys.exit(7)\n",
    )

    run = execution.run_eps_simulation(REQUEST)

    assert events.read_text().splitlines() == ["run"]
    assert run.diagnostic is DiagnosticCode.TARGET_EXIT_FAILED
    assert run.verdict is None


@pytest.mark.parametrize("raw", [b"\xff", b"{}", b'{"telemetry_format_version":2}'])
def test_invalid_target_output_has_its_own_status(monkeypatch, tmp_path, raw: bytes) -> None:
    _install_peer(monkeypatch, tmp_path, _emit(raw))

    run = execution.run_eps_simulation(REQUEST)

    assert run.status is RunStatus.INVALID_TELEMETRY
    assert run.diagnostic is DiagnosticCode.INVALID_TELEMETRY
    assert run.samples == ()
    assert run.verdict is None


def test_cli_executes_and_replays_a_saved_run_without_launching_again(
    monkeypatch, tmp_path, capsysbinary,
) -> None:
    _install_peer(monkeypatch, tmp_path, _emit(_json_bytes(_telemetry(_eps_samples(stuck_payload=True)))))
    exit_code = simulation_cli.main(["run", "--scenario", "eps_eclipse", "--fault", "payload_stuck_on"])
    captured = capsysbinary.readouterr()
    assert exit_code == 1
    assert captured.err == b""
    assert json.loads(captured.out)["verdict"] == "FAIL"
    saved_run = tmp_path / "saved.json"
    saved_run.write_bytes(captured.out)

    def unexpected_launch(*args, **kwargs):
        pytest.fail("replay must not execute the target")

    monkeypatch.setattr(simulation_cli, "run_eps_simulation", unexpected_launch)
    assert simulation_cli.main(["inspect", str(saved_run)]) == 1
    replay = capsysbinary.readouterr()
    assert replay.out == captured.out
    assert replay.err == b""


def test_cli_rejects_invalid_and_unreadable_run_files(tmp_path, capsysbinary) -> None:
    saved_run = tmp_path / "saved.json"
    assert simulation_cli.main(["inspect", str(saved_run)]) == 3
    assert capsysbinary.readouterr().out == b""

    saved_run.write_bytes(b"{}")
    assert simulation_cli.main(["inspect", str(saved_run)]) == 2
    captured = capsysbinary.readouterr()
    assert b"invalid run evidence" in captured.err
    assert captured.out == b""
