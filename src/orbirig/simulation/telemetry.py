"""Input contracts for the bounded EPS simulation."""

from dataclasses import dataclass

from orbirig._strict_json import _load_strict_json, _StrictJSONError
from orbirig.models import OperatingMode
from orbirig.simulation.scenario import (
    CIRCULAR_ID,
    DURATION_S,
    EPS_SCENARIO_ID,
    EPS_SCENARIO_IDS,
    SAMPLE_PERIOD_S,
    UJ_PER_J,
)

DELIVERY_TIMES_S = range(0, DURATION_S + 1, SAMPLE_PERIOD_S)
TELEMETRY_FORMAT_VERSION = 1
CIRCULAR_TELEMETRY_FORMAT_VERSION = 2
MAX_TELEMETRY_BYTES = 64 * 1024
_MAX_EXACT_JSON_INTEGER = (1 << 53) - 1

_SAMPLE_FIELDS = {
    "t_s", "sampled_at_s", "battery_energy_j", "solar_power_w", "base_load_w",
    "payload_power_w", "mode",
}
_CIRCULAR_FIELDS = (_SAMPLE_FIELDS - {"battery_energy_j"}) | {"battery_energy_uj"}
_TELEMETRY_FIELDS = {"telemetry_format_version", "scenario_id", "samples"}


class TelemetryValidationError(ValueError):
    """The supplied document does not contain usable EPS telemetry."""


@dataclass(frozen=True, slots=True)
class _Delivery:
    t_s: int
    sampled_at_s: int

    def _validate_times(self) -> None:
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

    @property
    def age_s(self) -> int:
        return self.t_s - self.sampled_at_s

    @property
    def is_fresh(self) -> bool:
        return self.age_s == 0


@dataclass(frozen=True, slots=True)
class TelemetrySample(_Delivery):
    battery_energy_j: int
    solar_power_w: int
    base_load_w: int
    payload_power_w: int
    mode: OperatingMode

    def __post_init__(self) -> None:
        self._validate_times()
        _validate_reading(self, "battery_energy_j", self.battery_energy_j)

    @property
    def battery_energy_uj(self) -> int:
        return self.battery_energy_j * UJ_PER_J


@dataclass(frozen=True, slots=True)
class CircularTelemetrySample(_Delivery):
    battery_energy_uj: int
    solar_power_w: int
    base_load_w: int
    payload_power_w: int
    mode: OperatingMode

    def __post_init__(self) -> None:
        self._validate_times()
        _validate_reading(self, "battery_energy_uj", self.battery_energy_uj)


Sample = TelemetrySample | CircularTelemetrySample


def _validate_reading(sample: Sample, energy_field: str, energy: int) -> None:
    for field, value in (
        (energy_field, energy),
        ("solar_power_w", sample.solar_power_w),
        ("base_load_w", sample.base_load_w),
        ("payload_power_w", sample.payload_power_w),
    ):
        if type(value) is not int or abs(value) > _MAX_EXACT_JSON_INTEGER:
            raise TelemetryValidationError(f"{field} must be an exact JSON integer")
    if not isinstance(sample.mode, OperatingMode):
        raise TelemetryValidationError("mode must be NOMINAL or SAFE")


def telemetry_version(scenario_id: str) -> int:
    return CIRCULAR_TELEMETRY_FORMAT_VERSION if scenario_id == CIRCULAR_ID else TELEMETRY_FORMAT_VERSION


def _parse_sample(value: object, circular: bool) -> Sample:
    fields = _CIRCULAR_FIELDS if circular else _SAMPLE_FIELDS
    if type(value) is not dict or value.keys() != fields:
        raise TelemetryValidationError("telemetry sample fields are invalid")
    try:
        mode = OperatingMode(value["mode"])
    except ValueError:
        raise TelemetryValidationError("mode must be NOMINAL or SAFE") from None
    reading = {**value, "mode": mode}
    return CircularTelemetrySample(**reading) if circular else TelemetrySample(**reading)


def validate_delivery_times(samples: tuple[Sample, ...]) -> None:
    """Require one complete, ordered observation per scheduled delivery slot."""
    if tuple(sample.t_s for sample in samples) != tuple(DELIVERY_TIMES_S):
        raise TelemetryValidationError(f"samples must cover all {len(DELIVERY_TIMES_S)} delivery times in order")


def parse_samples(value: object, *, scenario_id: str = EPS_SCENARIO_ID) -> tuple[Sample, ...]:
    if type(value) is not list or len(value) != len(DELIVERY_TIMES_S):
        raise TelemetryValidationError(f"samples must contain all {len(DELIVERY_TIMES_S)} delivery slots")
    if scenario_id not in EPS_SCENARIO_IDS:
        raise TelemetryValidationError("unsupported EPS scenario")
    samples = tuple(_parse_sample(sample, scenario_id == CIRCULAR_ID) for sample in value)
    validate_delivery_times(samples)
    return samples


def deserialize_eps_telemetry(
    raw: bytes, *, expected_scenario_id: str = EPS_SCENARIO_ID,
) -> tuple[Sample, ...]:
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
    if type(version) is not int or version != telemetry_version(expected_scenario_id):
        raise TelemetryValidationError("unsupported telemetry format version")
    if expected_scenario_id not in EPS_SCENARIO_IDS or document["scenario_id"] != expected_scenario_id:
        raise TelemetryValidationError("telemetry must match the requested EPS scenario")
    return parse_samples(document["samples"], scenario_id=expected_scenario_id)
