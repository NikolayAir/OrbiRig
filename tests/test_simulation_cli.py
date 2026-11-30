"""Exercise the simulation CLI with independent telemetry and saved evidence."""

import json

import pytest
from simulation_support import _eps_samples, _json_bytes, _telemetry

from orbirig.simulation import __main__ as simulation_cli
from orbirig.simulation import execution
from orbirig.simulation.scenario import FaultProfile, SimulationRequest


def test_cli_executes_and_replays_a_saved_run_without_launching_again(
    monkeypatch, tmp_path, capsysbinary,
) -> None:
    def collect(request: SimulationRequest) -> bytes:
        assert request.fault_profile is FaultProfile.PAYLOAD_STUCK_ON
        return _json_bytes(_telemetry(_eps_samples(stuck_payload=True)))

    monkeypatch.setattr(execution, "_collect_eps_output", collect)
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
