"""Independent numerical and process checks for the EPS target."""

import json
import subprocess
import sys
from itertools import pairwise
from pathlib import Path

import pytest

from orbirig_eps_target import _advance_energy_j

_BASELINE_REQUEST = b'{"scenario_id":"eps_eclipse","fault_profile":"none"}'
_PROFILES = ("none", "payload_stuck_on", "stale_telemetry")


def _run_target(
    directory: Path, request_json: bytes, *arguments: str,
) -> subprocess.CompletedProcess[bytes]:
    return subprocess.run(
        [sys.executable, "-I", "-m", "orbirig_eps_target", *arguments],
        input=request_json, cwd=directory, capture_output=True, timeout=5, check=False,
    )


def _telemetry(directory: Path, fault_profile: str) -> dict:
    request_json = json.dumps({"scenario_id": "eps_eclipse", "fault_profile": fault_profile})
    result = _run_target(directory, request_json.encode("utf-8"))
    assert result.returncode == 0, result.stderr.decode("utf-8")
    assert result.stderr == b""
    return json.loads(result.stdout)


@pytest.mark.parametrize(
    ("fault_profile", "safe_payload_w", "eclipse_exit_j", "final_energy_j"), [
        ("none", 0, 102_000, 132_000),
        ("payload_stuck_on", 12, 94_800, 117_600),
    ],
)
def test_fresh_measurements_follow_the_expected_energy_trajectory(
    tmp_path, fault_profile, safe_payload_w, eclipse_exit_j, final_energy_j,
):
    telemetry = _telemetry(tmp_path, fault_profile)
    assert set(telemetry) == {"telemetry_format_version", "scenario_id", "samples"}
    assert type(telemetry["telemetry_format_version"]) is int
    assert telemetry["telemetry_format_version"] == 1
    assert telemetry["scenario_id"] == "eps_eclipse"

    samples = telemetry["samples"]
    times = list(range(0, 3_601, 60))
    assert [sample["t_s"] for sample in samples] == times
    assert [sample["sampled_at_s"] for sample in samples] == times
    assert [sample["solar_power_w"] for sample in samples] == [60] * 10 + [0] * 40 + [60] * 11
    assert [sample["mode"] for sample in samples] == ["NOMINAL"] * 40 + ["SAFE"] * 21
    assert [sample["base_load_w"] for sample in samples] == [18] * 40 + [10] * 21
    assert [sample["payload_power_w"] for sample in samples] == [12] * 40 + [safe_payload_w] * 21

    # 600 s at +30 W, then 1,800 s at -30 W reaches the threshold at t=2,400.
    # The last 600 s in eclipse draws 10 W or 22 W before generation resumes.
    energy_by_time = {sample["t_s"]: sample["battery_energy_j"] for sample in samples}
    assert {t_s: energy_by_time[t_s] for t_s in (0, 540, 600, 2_340, 2_400, 3_000, 3_600)} == {
        0: 144_000, 540: 160_200, 600: 162_000, 2_340: 109_800,
        2_400: 108_000, 3_000: eclipse_exit_j, 3_600: final_energy_j,
    }

    integer_fields = {
        "t_s", "sampled_at_s", "battery_energy_j", "solar_power_w", "base_load_w", "payload_power_w",
    }
    for sample in samples:
        assert set(sample) == integer_fields | {"mode"}
        assert all(type(sample[field]) is int for field in integer_fields)
        assert 0 <= sample["battery_energy_j"] <= 360_000
    for previous, current in pairwise(samples):
        net_power_w = previous["solar_power_w"] - previous["base_load_w"] - previous["payload_power_w"]
        assert current["battery_energy_j"] - previous["battery_energy_j"] == 60 * net_power_w


@pytest.mark.parametrize(("energy_j", "net_power_w", "expected_j"), [
    (50, -1, 0),
    (359_950, 1, 360_000),
])
def test_energy_is_limited_at_both_capacity_bounds(energy_j, net_power_w, expected_j):
    assert _advance_energy_j(energy_j, net_power_w) == expected_j


def test_stale_telemetry_replays_the_complete_first_safe_measurement(tmp_path):
    samples = _telemetry(tmp_path, "stale_telemetry")["samples"]
    replayed_times_s = (2_460, 2_520, 2_580)
    assert [sample["t_s"] for sample in samples] == list(range(0, 3_601, 60))
    assert [sample["sampled_at_s"] for sample in samples] == [
        *range(0, 2_460, 60), 2_400, 2_400, 2_400, *range(2_640, 3_601, 60),
    ]
    by_time = {sample["t_s"]: sample for sample in samples}
    first_safe = {
        "t_s": 2_400, "sampled_at_s": 2_400, "battery_energy_j": 108_000,
        "solar_power_w": 0, "base_load_w": 10, "payload_power_w": 0, "mode": "SAFE",
    }
    for delivery_s in (2_400, *replayed_times_s):
        assert by_time[delivery_s] == {**first_safe, "t_s": delivery_s}

    baseline = _telemetry(tmp_path, "none")["samples"]
    for sample, baseline_sample in zip(samples, baseline, strict=True):
        if sample["t_s"] not in replayed_times_s:
            assert sample == baseline_sample, f"Unexpected change at {sample['t_s']} s"

    # Four 60 s intervals elapse before the next fresh measurement.
    assert by_time[2_640] == {
        **first_safe, "t_s": 2_640, "sampled_at_s": 2_640, "battery_energy_j": 105_600,
    }
    assert by_time[3_000]["battery_energy_j"] == 102_000
    assert by_time[3_600]["battery_energy_j"] == 132_000
    assert by_time[3_600]["mode"] == "SAFE"


@pytest.mark.parametrize("fault_profile", _PROFILES)
def test_serialisation_is_stable_across_processes(tmp_path, fault_profile):
    first_request = json.dumps({"scenario_id": "eps_eclipse", "fault_profile": fault_profile})
    reordered_request = json.dumps({"fault_profile": fault_profile, "scenario_id": "eps_eclipse"}, indent=2)
    first = _run_target(tmp_path, first_request.encode("utf-8"))
    second = _run_target(tmp_path, reordered_request.encode("utf-8") + b"\n")
    assert first.returncode == second.returncode == 0
    assert first.stderr == second.stderr == b""
    assert first.stdout == second.stdout
    assert first.stdout.count(b"\n") == 1 and first.stdout.endswith(b"\n")


@pytest.mark.parametrize(("request_json", "diagnostic"), [
    (b"", b"valid UTF-8 JSON"),
    (b"{", b"valid UTF-8 JSON"),
    (b"\xff", b"valid UTF-8 JSON"),
    (_BASELINE_REQUEST + b" {}", b"valid UTF-8 JSON"),
    (b'{"scenario_id":"eps_eclipse","fault_profile":NaN}', b"invalid JSON constant"),
    (b'{"scenario_id":"eps_eclipse","fault_profile":"none","fault_profile":"none"}', b"duplicate JSON field"),
    (b'{"scenario_id":"eps_eclipse","fault_profile":{"x":1,"x":2}}', b"duplicate JSON field"),
    (b"[]", b"exactly scenario_id and fault_profile"),
    (b'{"scenario_id":"eps_eclipse"}', b"exactly scenario_id and fault_profile"),
    (b'{"fault_profile":"none"}', b"exactly scenario_id and fault_profile"),
    (b'{"scenario_id":"eps_eclipse","fault_profile":"none","duration_s":4}', b"exactly scenario_id and fault_profile"),
    (b'{"scenario_id":"unknown","fault_profile":"none"}', b"scenario_id must be eps_eclipse"),
    (b'{"scenario_id":true,"fault_profile":"none"}', b"scenario_id must be eps_eclipse"),
    (b'{"scenario_id":"eps_eclipse","fault_profile":"unknown"}', b"fault_profile must be"),
    (b'{"scenario_id":"eps_eclipse","fault_profile":null}', b"fault_profile must be"),
    (b'{"scenario_id":"eps_eclipse","fault_profile":[]}', b"fault_profile must be"),
    (_BASELINE_REQUEST.ljust(1_025, b" "), b"request exceeds 1024 bytes"),
])
def test_invalid_requests_have_a_process_error_without_telemetry(tmp_path, request_json, diagnostic):
    result = _run_target(tmp_path, request_json)
    assert result.returncode == 2
    assert result.stdout == b""
    assert result.stderr.startswith(b"EPS target: ")
    assert diagnostic in result.stderr
    assert b"Traceback" not in result.stderr


def test_request_at_the_size_limit_is_accepted(tmp_path):
    assert _run_target(tmp_path, _BASELINE_REQUEST.ljust(1_024, b" ")).returncode == 0


def test_command_line_arguments_are_rejected(tmp_path):
    result = _run_target(tmp_path, _BASELINE_REQUEST, "--duration-s", "120")
    assert result.returncode == 2
    assert result.stdout == b""
    assert b"supply the request on stdin" in result.stderr
