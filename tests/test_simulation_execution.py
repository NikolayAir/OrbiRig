"""Exercise the EPS subprocess exchange with controlled target programmes."""

import subprocess
from pathlib import Path

import pytest
from simulation_support import _json_bytes, _telemetry

from orbirig.simulation import execution
from orbirig.simulation.evidence import DiagnosticCode, RunStatus, SimulationRun
from orbirig.simulation.scenario import FaultProfile, SimulationRequest

REQUEST = SimulationRequest("eps_eclipse", FaultProfile.NONE)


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


def _assert_unsuccessful(run: SimulationRun, status: RunStatus, diagnostic: DiagnosticCode) -> None:
    assert run.status is status
    assert run.diagnostic is diagnostic
    assert run.samples == run.checks == ()
    assert run.verdict is None


@pytest.fixture
def output_at_limit() -> bytes:
    return _json_bytes(_telemetry()).ljust(65_536)


def test_collection_sends_the_fixed_request_and_accepts_output_at_limit(
    monkeypatch, tmp_path, output_at_limit,
) -> None:
    _install_peer(
        monkeypatch, tmp_path,
        'assert request == {"scenario_id": "eps_eclipse", "fault_profile": "none"}\n'
        + _emit(output_at_limit),
    )

    run = execution.run_eps_simulation(REQUEST)

    assert run.status is RunStatus.COMPLETED
    assert run.verdict == "PASS"


def test_collection_rejects_output_above_limit_while_target_is_running(
    monkeypatch, tmp_path, output_at_limit,
) -> None:
    _install_peer(monkeypatch, tmp_path, _emit(output_at_limit + b" ") + "Event().wait(10)\n")

    run = execution.run_eps_simulation(REQUEST)

    _assert_unsuccessful(run, RunStatus.COLLECTION_ERROR, DiagnosticCode.TARGET_OUTPUT_LIMIT)


def test_collection_reports_a_missing_bundle(monkeypatch, tmp_path) -> None:
    monkeypatch.setattr(execution, "_TARGET_ROOT", tmp_path / "missing")

    run = execution.run_eps_simulation(REQUEST)

    _assert_unsuccessful(run, RunStatus.COLLECTION_ERROR, DiagnosticCode.TARGET_UNAVAILABLE)


def test_collection_reports_a_target_start_failure(monkeypatch, tmp_path) -> None:
    _install_peer(monkeypatch, tmp_path, "raise AssertionError('target must not start')\n")

    def fail_to_start(*args, **kwargs):
        raise OSError("could not create process")

    monkeypatch.setattr(subprocess, "Popen", fail_to_start)

    run = execution.run_eps_simulation(REQUEST)

    _assert_unsuccessful(run, RunStatus.COLLECTION_ERROR, DiagnosticCode.TARGET_START_FAILED)


def test_collection_reports_an_io_failure_and_stops_the_target(monkeypatch, tmp_path) -> None:
    _install_peer(monkeypatch, tmp_path, "Event().wait(10)\n")
    started: list[subprocess.Popen[bytes]] = []
    original_start = execution._start_eps_target

    def track_start() -> subprocess.Popen[bytes]:
        process = original_start()
        started.append(process)
        return process

    def fail_to_read(*args):
        raise OSError("could not read stdout")

    monkeypatch.setattr(execution, "_start_eps_target", track_start)
    monkeypatch.setattr(execution, "_read_stdout", fail_to_read)

    run = execution.run_eps_simulation(REQUEST)

    _assert_unsuccessful(run, RunStatus.COLLECTION_ERROR, DiagnosticCode.TARGET_IO_FAILED)
    assert len(started) == 1
    assert started[0].poll() not in (None, 0)


def test_collection_times_out_while_reading(monkeypatch, tmp_path) -> None:
    _install_peer(monkeypatch, tmp_path, "Event().wait(10)\n")
    monkeypatch.setattr(execution, "_TARGET_TIMEOUT_S", 0.5)

    run = execution.run_eps_simulation(REQUEST)

    _assert_unsuccessful(run, RunStatus.COLLECTION_ERROR, DiagnosticCode.TARGET_TIMED_OUT)


def test_collection_requires_exit_before_the_deadline_even_after_valid_stdout(
    monkeypatch, tmp_path,
) -> None:
    _install_peer(
        monkeypatch, tmp_path,
        _emit(_json_bytes(_telemetry())) + "import os\nos.close(1)\nEvent().wait(10)\n",
    )
    monkeypatch.setattr(execution, "_TARGET_TIMEOUT_S", 0.5)

    run = execution.run_eps_simulation(REQUEST)

    _assert_unsuccessful(run, RunStatus.COLLECTION_ERROR, DiagnosticCode.TARGET_TIMED_OUT)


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
    _assert_unsuccessful(run, RunStatus.COLLECTION_ERROR, DiagnosticCode.TARGET_EXIT_FAILED)


@pytest.mark.parametrize("raw", [b"\xff", b"{}", b'{"telemetry_format_version":2}'])
def test_invalid_target_output_has_its_own_status(monkeypatch, tmp_path, raw: bytes) -> None:
    _install_peer(monkeypatch, tmp_path, _emit(raw))

    run = execution.run_eps_simulation(REQUEST)

    _assert_unsuccessful(run, RunStatus.INVALID_TELEMETRY, DiagnosticCode.INVALID_TELEMETRY)
