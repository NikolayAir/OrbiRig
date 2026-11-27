"""Independent checks of synthetic EPS measurements."""

import json

import pytest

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
