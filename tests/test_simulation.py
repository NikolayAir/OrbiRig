"""Independent checks of synthetic EPS measurements."""

import json

import pytest

from orbirig.simulation.requirements import CheckResult, evaluate_eps_requirements
from orbirig.simulation.telemetry import (
    TelemetryValidationError,
    deserialize_eps_telemetry,
)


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


def _checks(samples: list[dict[str, object]] | None = None) -> tuple[CheckResult, ...]:
    return evaluate_eps_requirements(deserialize_eps_telemetry(_json_bytes(_telemetry(samples))))


def _stale(samples: list[dict[str, object]], time_s: int, measured_at_s: int) -> None:
    samples[time_s // 60] = {**samples[measured_at_s // 60], "t_s": time_s}


@pytest.mark.parametrize(
    "last_stale_time,age_outcome",
    [(2460, "PASS"), (2520, "FAIL")],
)
def test_stale_reports_count_for_age_and_leave_measurement_gaps(
    last_stale_time: int, age_outcome: str,
) -> None:
    samples = _eps_samples()
    _stale(samples, 2460, 2400)
    _stale(samples, last_stale_time, 2400)
    checks = _checks(samples)

    assert {check.requirement_id: check.outcome.value for check in checks} == {
        "PWR-001": "UNAVAILABLE", "PWR-002": "UNAVAILABLE", "PWR-003": age_outcome,
    }
    assert checks[2].evidence_times_s == (last_stale_time,)
    assert checks[0].evidence_times_s == tuple(range(2460, last_stale_time + 1, 60))


@pytest.mark.parametrize("energy_j", [-1, 360_001])
def test_fresh_out_of_bounds_energy_fails_even_with_a_gap(energy_j: int) -> None:
    samples = _eps_samples()
    _stale(samples, 2460, 2400)
    samples[55]["battery_energy_j"] = energy_j

    checks = _checks(samples)

    assert checks[0].outcome == "FAIL"
    assert checks[0].evidence_times_s == (3300,)
    assert checks[2].outcome == "PASS"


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

    checks = _checks(samples)

    assert checks[0].outcome == "FAIL"
    assert checks[0].evidence_times_s == times


def test_interval_balance_allows_energy_to_saturate_at_both_bounds() -> None:
    samples = _eps_samples()
    for sample in samples:
        sample.update(battery_energy_j=0, solar_power_w=0, base_load_w=10, mode="SAFE")
    samples[0].update(battery_energy_j=359_999, solar_power_w=60, mode="NOMINAL")
    samples[1].update(battery_energy_j=360_000, base_load_w=10_000, mode="NOMINAL")

    # Both intervals saturate correctly. The deliberately changed initial state
    # still fails the scenario's starting-energy requirement.
    check = _checks(samples)[0]
    assert check.outcome == "FAIL"
    assert check.actual == "Initial stored energy was 359999 J."
    assert check.evidence_times_s == (0,)


def test_a_balanced_trace_without_eclipse_conditions_fails() -> None:
    samples = _eps_samples()
    for sample in samples:
        sample.update(battery_energy_j=144_000, solar_power_w=30, base_load_w=18,
                      payload_power_w=12, mode="NOMINAL")
    check = _checks(samples)[0]
    assert check.outcome == "FAIL"
    assert check.evidence_times_s == (0,)
    assert check.actual == "Solar generation was 30 W at 0 s. The scenario calls for 60 W."


def test_safe_before_reaching_the_threshold_violates_the_scenario() -> None:
    samples = _eps_samples()
    samples[1]["mode"] = "SAFE"
    check = _checks(samples)[1]
    assert check.outcome == "FAIL"
    assert check.evidence_times_s == (60,)


def test_safe_is_due_in_the_next_slot_at_the_exact_threshold() -> None:
    samples = _eps_samples()
    assert samples[40]["battery_energy_j"] == 108_000
    samples[40]["mode"] = "NOMINAL"
    assert _checks(samples)[1].outcome == "PASS"

    samples[41]["mode"] = "NOMINAL"
    check = _checks(samples)[1]
    assert check.outcome == "FAIL"
    assert check.evidence_times_s == (2400, 2460)


def test_safe_deadline_hidden_by_stale_sample_remains_unverified() -> None:
    samples = _eps_samples()
    samples[40]["mode"] = "NOMINAL"
    _stale(samples, 2460, 2400)

    assert _checks(samples)[1].outcome == "UNAVAILABLE"

    samples[42]["mode"] = "NOMINAL"
    check = _checks(samples)[1]
    assert check.outcome == "FAIL"
    assert check.evidence_times_s == (2400, 2520)


def test_safe_latch_violations_can_be_established_after_a_gap() -> None:
    samples = _eps_samples()
    _stale(samples, 2460, 2400)
    samples[59]["mode"] = "NOMINAL"

    checks = _checks(samples)

    assert checks[1].outcome == "FAIL"
    assert checks[1].evidence_times_s == (2400, 3540)


def test_threshold_at_the_final_slot_has_no_observed_deadline() -> None:
    samples = _eps_samples()
    for time_s, sample in zip(range(0, 3601, 60), samples, strict=True):
        sample.update(
            battery_energy_j=111_600 - time_s, solar_power_w=0,
            base_load_w=1, payload_power_w=0, mode="NOMINAL",
        )

    checks = _checks(samples)

    assert checks[1].outcome == "UNAVAILABLE"
    assert checks[1].evidence_times_s == (3600,)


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
