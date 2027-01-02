"""Read one EPS simulation request and write its telemetry document."""

import json
import sys
from typing import NoReturn

from . import SCENARIOS, FaultProfile, simulate_eclipse

_MAX_REQUEST_BYTES = 1_024
_TELEMETRY_FORMAT_VERSION = 1


def _unique_fields(pairs: list[tuple[str, object]]) -> dict[str, object]:
    fields: dict[str, object] = {}
    for name, value in pairs:
        if name in fields:
            raise ValueError(f"duplicate JSON field {name!r}")
        fields[name] = value
    return fields


def _reject_constant(value: str) -> NoReturn:
    raise ValueError(f"invalid JSON constant {value}")


def _read_request(data: bytes) -> tuple[str, FaultProfile]:
    if len(data) > _MAX_REQUEST_BYTES:
        raise ValueError(f"request exceeds {_MAX_REQUEST_BYTES} bytes")
    try:
        request = json.loads(
            data.decode("utf-8"), object_pairs_hook=_unique_fields, parse_constant=_reject_constant,
        )
    except (UnicodeDecodeError, json.JSONDecodeError, RecursionError) as error:
        raise ValueError("request must be a valid UTF-8 JSON document") from error
    if not isinstance(request, dict) or request.keys() != {"scenario_id", "fault_profile"}:
        raise ValueError("request must contain exactly scenario_id and fault_profile")
    scenario_id = request["scenario_id"]
    if type(scenario_id) is not str or scenario_id not in SCENARIOS:
        raise ValueError(f"scenario_id must be {' or '.join(SCENARIOS)}")
    profile = request["fault_profile"]
    if type(profile) is not str or profile not in FaultProfile:
        raise ValueError("fault_profile must be none, payload_stuck_on or stale_telemetry")
    return scenario_id, FaultProfile(profile)


def main() -> int:
    try:
        if len(sys.argv) != 1:
            raise ValueError("supply the request on stdin without command-line arguments")
        scenario_id, fault_profile = _read_request(sys.stdin.buffer.read(_MAX_REQUEST_BYTES + 1))
    except (OSError, ValueError) as error:
        print(f"EPS target: {error}", file=sys.stderr)
        return 2

    telemetry = {
        "telemetry_format_version": _TELEMETRY_FORMAT_VERSION,
        "scenario_id": scenario_id,
        "samples": simulate_eclipse(fault_profile, scenario_id=scenario_id),
    }
    response = json.dumps(telemetry, separators=(",", ":")) + "\n"
    sys.stdout.buffer.write(response.encode("utf-8"))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
