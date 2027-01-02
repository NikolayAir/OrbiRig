"""Collect one bounded run from the bundled EPS simulation target."""

import json
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from dataclasses import asdict
from datetime import UTC, datetime
from pathlib import Path
from time import monotonic
from typing import IO
from uuid import uuid4

from orbirig.simulation.evidence import DiagnosticCode, SimulationRun
from orbirig.simulation.requirements import (
    CIRCULAR_REQUIREMENTS_VERSION,
    PARTIAL_SHADOW_REQUIREMENTS_VERSION,
    REQUIREMENTS_VERSION,
)
from orbirig.simulation.scenario import (
    CIRCULAR_ID,
    EPS_SCENARIO_ID,
    PARTIAL_SHADOW_ID,
    SimulationRequest,
)
from orbirig.simulation.telemetry import (
    MAX_TELEMETRY_BYTES,
    TelemetryValidationError,
    deserialize_eps_telemetry,
)

_TARGET_ROOT = Path(__file__).resolve().parents[2]
_TARGET_MODULE = "orbirig_eps_target"
# Anchor module lookup to this installation, including editable source installations.
_TARGET_LAUNCHER = """import runpy
import sys

sys.path.insert(0, sys.argv.pop())
runpy.run_module("orbirig_eps_target", run_name="__main__", alter_sys=True)
"""
_TARGET_TIMEOUT_S = 5.0


class _CollectionError(RuntimeError):
    def __init__(self, diagnostic: DiagnosticCode) -> None:
        super().__init__(diagnostic.value)
        self.diagnostic = diagnostic


def _read_stdout(stream: IO[bytes]) -> bytes:
    captured = bytearray()
    read_limit = MAX_TELEMETRY_BYTES + 1
    while len(captured) < read_limit:
        chunk = stream.read(min(8192, read_limit - len(captured)))
        if not chunk:
            break
        captured.extend(chunk)
    return bytes(captured)


def _start_eps_target() -> subprocess.Popen[bytes]:
    try:
        target_entry_point = _TARGET_ROOT / _TARGET_MODULE / "__main__.py"
        if not target_entry_point.is_file():
            raise _CollectionError(DiagnosticCode.TARGET_UNAVAILABLE)
        return subprocess.Popen(
            (sys.executable, "-I", "-S", "-B", "-c", _TARGET_LAUNCHER, str(_TARGET_ROOT)),
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            bufsize=0,
            shell=False,
        )
    except OSError as exc:
        raise _CollectionError(DiagnosticCode.TARGET_START_FAILED) from exc


def _exchange_eps_output(
    process: subprocess.Popen[bytes], payload: bytes, deadline: float,
) -> bytes:
    assert process.stdin is not None and process.stdout is not None
    # A pipe reader makes the same byte limit usable on Windows and POSIX.
    # Stop at the first excess byte, even if the target stays alive and keeps writing.
    with ThreadPoolExecutor(max_workers=1) as readers:
        try:
            output = readers.submit(_read_stdout, process.stdout)
            with process.stdin as sender:
                if sender.write(payload) != len(payload):
                    raise OSError("incomplete EPS target request write")
            stdout = output.result(timeout=max(0, deadline - monotonic()))
            if len(stdout) > MAX_TELEMETRY_BYTES:
                raise _CollectionError(DiagnosticCode.TARGET_OUTPUT_LIMIT)
            if process.wait(timeout=max(0, deadline - monotonic())) != 0:
                raise _CollectionError(DiagnosticCode.TARGET_EXIT_FAILED)
            # Completed operations can succeed even with a zero timeout.
            if monotonic() >= deadline:
                raise _CollectionError(DiagnosticCode.TARGET_TIMED_OUT)
            return stdout
        except (TimeoutError, subprocess.TimeoutExpired) as exc:
            raise _CollectionError(DiagnosticCode.TARGET_TIMED_OUT) from exc
        except OSError as exc:
            raise _CollectionError(DiagnosticCode.TARGET_IO_FAILED) from exc
        finally:
            # Stop the bundled target before joining the reader so stdout reaches EOF.
            if process.poll() is None:
                process.kill()


def _collect_eps_output(request: SimulationRequest) -> bytes:
    payload = (
        json.dumps(
            asdict(request),
            separators=(",", ":"),
        ).encode("utf-8")
        + b"\n"
    )
    deadline = monotonic() + _TARGET_TIMEOUT_S
    with _start_eps_target() as process:
        return _exchange_eps_output(process, payload, deadline)


def run_eps_simulation(request: SimulationRequest) -> SimulationRun:
    """Run the configured EPS target once and verify its observations on success."""
    if not isinstance(request, SimulationRequest):
        raise TypeError("request must be a SimulationRequest")

    run_id = str(uuid4())
    executed_at = datetime.now(UTC)
    version = {
        CIRCULAR_ID: CIRCULAR_REQUIREMENTS_VERSION,
        PARTIAL_SHADOW_ID: PARTIAL_SHADOW_REQUIREMENTS_VERSION,
        EPS_SCENARIO_ID: REQUIREMENTS_VERSION,
    }[request.scenario_id]
    samples = ()
    diagnostic = None
    try:
        stdout = _collect_eps_output(request)
        samples = deserialize_eps_telemetry(stdout, expected_scenario_id=request.scenario_id)
    except _CollectionError as exc:
        diagnostic = exc.diagnostic
    except TelemetryValidationError:
        diagnostic = DiagnosticCode.INVALID_TELEMETRY
    return SimulationRun(
        run_id, executed_at, request, samples=samples, diagnostic=diagnostic, requirements_version=version,
    )
