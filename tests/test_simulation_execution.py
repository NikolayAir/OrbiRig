"""Exercise the EPS subprocess exchange with controlled target programmes."""

import io
import subprocess
from concurrent.futures import Future, ThreadPoolExecutor
from pathlib import Path
from unittest.mock import MagicMock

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
def started_targets(monkeypatch) -> list[subprocess.Popen[bytes]]:
    started: list[subprocess.Popen[bytes]] = []
    original_start = execution._start_eps_target

    def track_start() -> subprocess.Popen[bytes]:
        process = original_start()
        started.append(process)
        return process

    monkeypatch.setattr(execution, "_start_eps_target", track_start)
    return started


def _assert_target_stopped(started_targets: list[subprocess.Popen[bytes]]) -> None:
    assert len(started_targets) == 1
    target = started_targets[0]
    # The peer exits with code zero on its own. Polling here could reap it.
    assert target.returncode is not None, "collector did not reap the target"
    assert target.returncode != 0, "target completed naturally"
    assert target.stdin is not None and target.stdin.closed
    assert target.stdout is not None and target.stdout.closed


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
    monkeypatch, tmp_path, output_at_limit, started_targets,
) -> None:
    _install_peer(monkeypatch, tmp_path, _emit(output_at_limit + b" ") + "Event().wait(10)\n")

    run = execution.run_eps_simulation(REQUEST)

    _assert_unsuccessful(run, RunStatus.COLLECTION_ERROR, DiagnosticCode.TARGET_OUTPUT_LIMIT)
    _assert_target_stopped(started_targets)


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


def test_collection_reports_an_io_failure_and_stops_the_target(monkeypatch, tmp_path, started_targets) -> None:
    _install_peer(monkeypatch, tmp_path, "Event().wait(10)\n")

    def fail_to_read(*args):
        raise OSError("could not read stdout")

    monkeypatch.setattr(execution, "_read_stdout", fail_to_read)

    run = execution.run_eps_simulation(REQUEST)

    _assert_unsuccessful(run, RunStatus.COLLECTION_ERROR, DiagnosticCode.TARGET_IO_FAILED)
    _assert_target_stopped(started_targets)


def test_collection_times_out_while_reading(monkeypatch, tmp_path, started_targets) -> None:
    _install_peer(monkeypatch, tmp_path, "Event().wait(10)\n")
    monkeypatch.setattr(execution, "_TARGET_TIMEOUT_S", 0.5)

    run = execution.run_eps_simulation(REQUEST)

    _assert_unsuccessful(run, RunStatus.COLLECTION_ERROR, DiagnosticCode.TARGET_TIMED_OUT)
    _assert_target_stopped(started_targets)


def test_collection_requires_exit_before_the_deadline_even_after_valid_stdout(
    monkeypatch, tmp_path, started_targets,
) -> None:
    _install_peer(
        monkeypatch, tmp_path,
        _emit(_json_bytes(_telemetry())) + "import os\nos.close(1)\nEvent().wait(10)\n",
    )
    monkeypatch.setattr(execution, "_TARGET_TIMEOUT_S", 0.5)

    run = execution.run_eps_simulation(REQUEST)

    _assert_unsuccessful(run, RunStatus.COLLECTION_ERROR, DiagnosticCode.TARGET_TIMED_OUT)
    _assert_target_stopped(started_targets)


@pytest.mark.parametrize(
    ("ready_at", "exit_observed_at"),
    [
        pytest.param(5.0, 5.0, id="already-ready-at-deadline"),
        pytest.param(4.0, 5.25, id="deadline-elapses-while-waiting-for-exit"),
    ],
)
def test_ready_telemetry_is_rejected_if_exit_is_observed_at_or_after_deadline(
    monkeypatch, ready_at: float, exit_observed_at: float,
) -> None:
    now = 0.0
    output: Future[bytes] = Future()
    output.set_result(_json_bytes(_telemetry()))
    readers = MagicMock(spec=ThreadPoolExecutor)
    readers.__enter__.return_value.submit.return_value = output

    process = MagicMock(spec=subprocess.Popen)
    process.__enter__.return_value = process
    process.stdin = io.BytesIO()
    process.stdout = io.BytesIO()
    process.poll.return_value = 0

    def start():
        nonlocal now
        now = ready_at
        return process

    def wait_for_exit(*, timeout: float) -> int:
        nonlocal now
        now = exit_observed_at
        return 0

    process.wait.side_effect = wait_for_exit
    monkeypatch.setattr(execution, "monotonic", lambda: now)
    monkeypatch.setattr(execution, "_start_eps_target", start)
    monkeypatch.setattr(execution, "ThreadPoolExecutor", lambda **_kwargs: readers)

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
