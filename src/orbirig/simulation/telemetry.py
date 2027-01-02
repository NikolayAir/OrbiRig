"""Input contracts for the bounded EPS simulation."""

from dataclasses import dataclass

from orbirig._strict_json import _load_strict_json, _StrictJSONError
from orbirig.models import OperatingMode
from orbirig.simulation.scenario import (
    DURATION_S,
    EPS_SCENARIO_ID,
    EPS_SCENARIO_IDS,
    SAMPLE_PERIOD_S,
)

DELIVERY_TIMES_S = range(0, DURATION_S + 1, SAMPLE_PERIOD_S)
TELEMETRY_FORMAT_VERSION = 1
MAX_TELEMETRY_BYTES = 64 * 1024
_MAX_EXACT_JSON_INTEGER = (1 << 53) - 1

_SAMPLE_FIELDS = {
    "t_s", "sampled_at_s", "battery_energy_j", "solar_power_w", "base_load_w",
    "payload_power_w", "mode",
}
_TELEMETRY_FIELDS = {"telemetry_format_version", "scenario_id", "samples"}


class TelemetryValidationError(ValueError):
    """The supplied document does not contain usable EPS telemetry."""


@dataclass(frozen=True, slots=True)
class TelemetrySample:
    t_s: int
    sampled_at_s: int
    battery_energy_j: int
    solar_power_w: int
    base_load_w: int
    payload_power_w: int
    mode: OperatingMode

    def __post_init__(self) -> None:
        if type(self.t_s) is not int or self.t_s not in DELIVERY_TIMES_S:
            raise TelemetryValidationError("t_s must be a scheduled delivery time")
        if (
            type(self.sampled_at_s) is not int
            or self.sampled_at_s not in DELIVERY_TIMES_S
            or self.sampled_at_s > self.t_s
        ):
            raise TelemetryValidationError(
                "sampled_at_s must be a scheduled sample time at or before delivery",
            )
        for field, value in (
            ("battery_energy_j", self.battery_energy_j),
            ("solar_power_w", self.solar_power_w),
            ("base_load_w", self.base_load_w),
            ("payload_power_w", self.payload_power_w),
        ):
            if type(value) is not int or abs(value) > _MAX_EXACT_JSON_INTEGER:
                raise TelemetryValidationError(f"{field} must be an exact JSON integer")
        if not isinstance(self.mode, OperatingMode):
            raise TelemetryValidationError("mode must be NOMINAL or SAFE")

    @property
    def age_s(self) -> int:
        return self.t_s - self.sampled_at_s

    @property
    def is_fresh(self) -> bool:
        return self.age_s == 0


def _parse_sample(value: object) -> TelemetrySample:
    if type(value) is not dict or value.keys() != _SAMPLE_FIELDS:
        raise TelemetryValidationError("telemetry sample fields are invalid")
    try:
        mode = OperatingMode(value["mode"])
    except ValueError:
        raise TelemetryValidationError("mode must be NOMINAL or SAFE") from None

    return TelemetrySample(
        t_s=value["t_s"],
        sampled_at_s=value["sampled_at_s"],
        battery_energy_j=value["battery_energy_j"],
        solar_power_w=value["solar_power_w"],
        base_load_w=value["base_load_w"],
        payload_power_w=value["payload_power_w"],
        mode=mode,
    )


def validate_delivery_times(samples: tuple[TelemetrySample, ...]) -> None:
    """Require one complete, ordered observation per scheduled delivery slot."""
    if tuple(sample.t_s for sample in samples) != tuple(DELIVERY_TIMES_S):
        raise TelemetryValidationError(f"samples must cover all {len(DELIVERY_TIMES_S)} delivery times in order")


def parse_samples(value: object) -> tuple[TelemetrySample, ...]:
    if type(value) is not list or len(value) != len(DELIVERY_TIMES_S):
        raise TelemetryValidationError(f"samples must contain all {len(DELIVERY_TIMES_S)} delivery slots")
    samples = tuple(_parse_sample(sample) for sample in value)
    validate_delivery_times(samples)
    return samples


def deserialize_eps_telemetry(
    raw: bytes, *, expected_scenario_id: str = EPS_SCENARIO_ID,
) -> tuple[TelemetrySample, ...]:
    """Read one strict, versioned telemetry document from the EPS target."""
    if len(raw) > MAX_TELEMETRY_BYTES:
        raise TelemetryValidationError("telemetry exceeds the byte limit")

    try:
        document = _load_strict_json(
            raw.decode("utf-8"), invalid_json_message="invalid telemetry JSON",
        )
    except (UnicodeDecodeError, _StrictJSONError) as exc:
        raise TelemetryValidationError("telemetry must be strict UTF-8 JSON") from exc

    if type(document) is not dict or document.keys() != _TELEMETRY_FIELDS:
        raise TelemetryValidationError("telemetry document fields are invalid")
    version = document["telemetry_format_version"]
    if type(version) is not int or version != TELEMETRY_FORMAT_VERSION:
        raise TelemetryValidationError("unsupported telemetry format version")
    if expected_scenario_id not in EPS_SCENARIO_IDS or document["scenario_id"] != expected_scenario_id:
        raise TelemetryValidationError("telemetry must match the requested EPS scenario")
    return parse_samples(document["samples"])
