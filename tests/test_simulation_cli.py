"""Exercise the simulation CLI with independent telemetry and saved evidence."""

import io
import json
import sys
from datetime import UTC, datetime
from pathlib import Path

import pytest
from simulation_support import EPS_V1, _eps_samples, _json_bytes, _telemetry

from orbirig.simulation import __main__ as simulation_cli
from orbirig.simulation import evidence, execution
from orbirig.simulation.evidence import (
    DiagnosticCode,
    SimulationRun,
    serialize_simulation_run,
)
from orbirig.simulation.scenario import FaultProfile, SimulationRequest
from orbirig.simulation.telemetry import deserialize_eps_telemetry


def _run_arguments(profile: str = "none") -> list[str]:
    return ["run", "--scenario", "eps_eclipse", "--fault", profile]


def test_cli_preserves_the_saved_verdict_but_fails_a_new_premature_entry(
    monkeypatch, capsysbinary, tmp_path,
) -> None:
    original = EPS_V1 / "gap-60s.json"
    assert simulation_cli.main(["inspect", str(original)]) == 5
    replay = capsysbinary.readouterr()
    assert replay.out == original.read_bytes()
    assert replay.err == b""

    observations = json.loads(replay.out)["samples"]
    monkeypatch.setattr(execution, "_collect_eps_output", lambda request: _json_bytes(_telemetry(observations)))
    assert simulation_cli.main(_run_arguments()) == 1
    captured = capsysbinary.readouterr()
    assert captured.err == b""
    current = json.loads(captured.out)
    assert current["requirements_version"] == 2
    assert current["verdict"] == current["checks"][1]["outcome"] == "FAIL"
    assert current["checks"][1]["evidence_times_s"] == [120, 180]

    saved = tmp_path / "current.json"
    saved.write_bytes(captured.out)
    assert simulation_cli.main(["inspect", str(saved)]) == 1
    assert capsysbinary.readouterr().out == captured.out


def _one_repeated_reading() -> list[dict[str, object]]:
    samples = _eps_samples()
    samples[41] = {**samples[40], "t_s": 2460}
    return samples


@pytest.fixture
def saved_baseline(tmp_path) -> Path:
    run = SimulationRun(
        "00000000-0000-4000-8000-000000000001",
        datetime(2026, 11, 27, 10, 0, tzinfo=UTC),
        SimulationRequest("eps_eclipse", FaultProfile.NONE),
        samples=deserialize_eps_telemetry(_json_bytes(_telemetry())),
    )
    path = tmp_path / "saved.json"
    path.write_text(serialize_simulation_run(run), encoding="utf-8")
    return path


@pytest.mark.parametrize(
    ("profile", "samples", "exit_code", "verdict"),
    [
        pytest.param(
            FaultProfile.PAYLOAD_STUCK_ON, _eps_samples(stuck_payload=True), 1, "FAIL", id="failed-check",
        ),
        pytest.param(FaultProfile.NONE, _one_repeated_reading(), 5, "INCONCLUSIVE", id="one-stale-reading"),
    ],
)
def test_cli_runs_and_rechecks_evidence_without_launching_again(
    monkeypatch, tmp_path, capsysbinary, profile, samples, exit_code, verdict,
) -> None:
    def collect(request: SimulationRequest) -> bytes:
        assert request.fault_profile is profile
        return _json_bytes(_telemetry(samples))

    monkeypatch.setattr(execution, "_collect_eps_output", collect)

    assert simulation_cli.main(_run_arguments(profile.value)) == exit_code
    captured = capsysbinary.readouterr()
    assert captured.err == b""
    record = json.loads(captured.out)
    assert record["status"] == "completed"
    assert record["verdict"] == verdict

    saved_run = tmp_path / "run.json"
    saved_run.write_bytes(captured.out)

    def unexpected_launch(*args, **kwargs):
        pytest.fail("recheck must not execute the target")

    monkeypatch.setattr(simulation_cli, "run_eps_simulation", unexpected_launch)
    assert simulation_cli.main(["inspect", str(saved_run)]) == exit_code
    replay = capsysbinary.readouterr()
    assert replay.out == captured.out
    assert replay.err == b""


@pytest.mark.parametrize(
    ("telemetry", "status", "diagnostic"),
    [
        pytest.param(None, "collection_error", "target_timed_out", id="collection-error"),
        pytest.param(b"{}", "invalid_telemetry", "invalid_telemetry", id="invalid-telemetry"),
    ],
)
def test_cli_keeps_unsuccessful_records_with_exit_code_three(
    monkeypatch, tmp_path, capsysbinary, telemetry, status, diagnostic,
) -> None:
    def collect(_request: SimulationRequest) -> bytes:
        if telemetry is None:
            raise execution._CollectionError(DiagnosticCode.TARGET_TIMED_OUT)
        return telemetry

    monkeypatch.setattr(execution, "_collect_eps_output", collect)

    assert simulation_cli.main(_run_arguments()) == 3
    captured = capsysbinary.readouterr()
    assert captured.err == b""
    record = json.loads(captured.out)
    assert record["status"] == status
    assert record["diagnostic"]["code"] == diagnostic
    assert record["verdict"] is None
    assert record["samples"] == record["checks"] == []

    saved_run = tmp_path / "run.json"
    saved_run.write_bytes(captured.out)
    assert simulation_cli.main(["inspect", str(saved_run)]) == 3
    replay = capsysbinary.readouterr()
    assert replay.out == captured.out
    assert replay.err == b""


@pytest.mark.parametrize(
    ("raw", "exit_code", "diagnostic"),
    [
        pytest.param(None, 3, b"cannot read run evidence", id="missing-file"),
        pytest.param(b"{}", 2, b"invalid run evidence", id="invalid-file"),
    ],
)
def test_cli_reports_errors_reading_saved_evidence(tmp_path, capsysbinary, raw, exit_code, diagnostic) -> None:
    saved_run = tmp_path / "saved.json"
    if raw is not None:
        saved_run.write_bytes(raw)

    assert simulation_cli.main(["inspect", str(saved_run)]) == exit_code
    captured = capsysbinary.readouterr()
    assert captured.out == b""
    assert diagnostic in captured.err
    assert b"Traceback" not in captured.err


@pytest.mark.parametrize("separator", ["\ud800", "\udfff"])
def test_inspect_rejects_an_unpaired_surrogate_in_the_timestamp(
    saved_baseline, capsysbinary, separator,
) -> None:
    record = json.loads(saved_baseline.read_bytes())
    record["executed_at"] = f"2026-11-27{separator}10:00:00Z"
    saved_baseline.write_bytes(_json_bytes(record))

    assert simulation_cli.main(["inspect", str(saved_baseline)]) == 2
    captured = capsysbinary.readouterr()
    assert captured.out == b""
    assert b"invalid run evidence" in captured.err
    assert b"Traceback" not in captured.err


def test_cli_rejects_a_verdict_that_disagrees_with_saved_readings(saved_baseline, capsysbinary) -> None:
    record = json.loads(saved_baseline.read_bytes())
    assert record["verdict"] == "PASS"
    record["verdict"] = "FAIL"
    saved_baseline.write_bytes(_json_bytes(record))

    assert simulation_cli.main(["inspect", str(saved_baseline)]) == 2
    captured = capsysbinary.readouterr()
    assert captured.out == b""
    assert b"saved fields disagree with the canonical run" in captured.err
    assert b"Traceback" not in captured.err


@pytest.mark.parametrize(
    ("module", "function"),
    [
        pytest.param(simulation_cli, "deserialize_simulation_run", id="reader"),
        pytest.param(evidence, "evaluate_eps_requirements", id="verifier"),
    ],
)
def test_cli_reports_unexpected_replay_errors_as_internal(
    saved_baseline, monkeypatch, capsysbinary, module, function,
) -> None:
    def unexpected(*args, **kwargs):
        raise ValueError("unexpected replay failure")

    monkeypatch.setattr(module, function, unexpected)

    assert simulation_cli.main(["inspect", str(saved_baseline)]) == 4
    captured = capsysbinary.readouterr()
    assert captured.out == b""
    assert b"unexpected internal error" in captured.err
    assert b"ValueError: unexpected replay failure" in captured.err
    assert b"invalid run evidence" not in captured.err


@pytest.mark.parametrize("arguments", [None, ["--help"]], ids=["run-evidence", "help"])
def test_cli_reports_a_broken_stdout_pipe_without_retrying(saved_baseline, monkeypatch, capsysbinary, arguments) -> None:
    class ClosedPipe(io.BytesIO):
        writes = 0

        def write(self, _data, /) -> int:
            self.writes += 1
            raise BrokenPipeError("output unavailable")

    buffer = ClosedPipe()
    stdout = io.TextIOWrapper(buffer, encoding="utf-8")
    if arguments is None:
        arguments = ["inspect", str(saved_baseline)]

    with monkeypatch.context() as context:
        context.setattr(sys, "stdout", stdout)
        assert simulation_cli.main(arguments) == 3

    assert buffer.writes == 1
    assert buffer.closed
    captured = capsysbinary.readouterr()
    assert captured.out == b""
    assert b"cannot write stdout" in captured.err
    assert b"Traceback" not in captured.err


@pytest.mark.parametrize(
    ("arguments", "diagnostic"),
    [
        pytest.param([], b"command", id="missing-command"),
        pytest.param(["unknown"], b"invalid choice", id="unknown-command"),
        pytest.param(_run_arguments("unknown"), b"invalid choice", id="unknown-profile"),
        pytest.param(
            ["run", "--scenario", "unknown", "--fault", "none"], b"invalid choice", id="unknown-scenario",
        ),
        pytest.param(["run", "--scenario", "eps_eclipse"], b"--fault", id="missing-profile"),
        pytest.param(["run", "--fault", "none"], b"--scenario", id="missing-scenario"),
        pytest.param(["inspect"], b"FILE", id="missing-file"),
    ],
)
def test_cli_rejects_invalid_arguments_before_starting_a_run(
    monkeypatch, capsysbinary, arguments, diagnostic,
) -> None:
    def unexpected_launch(*args, **kwargs):
        pytest.fail("invalid arguments must not start a simulation")

    monkeypatch.setattr(simulation_cli, "run_eps_simulation", unexpected_launch)

    with pytest.raises(SystemExit) as exc:
        simulation_cli.main(arguments)
    assert exc.value.code == 2
    captured = capsysbinary.readouterr()
    assert captured.out == b""
    assert diagnostic in captured.err
    assert b"Traceback" not in captured.err
