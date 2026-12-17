"""Shared telemetry data and subprocess helpers for simulation tests."""

import json
from pathlib import Path

from orbirig.simulation import execution

EPS_V1 = Path(__file__).with_name("fixtures") / "eps-v1"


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


def _stale(samples: list[dict[str, object]], time_s: int, measured_at_s: int) -> None:
    samples[time_s // 60] = {**samples[measured_at_s // 60], "t_s": time_s}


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
