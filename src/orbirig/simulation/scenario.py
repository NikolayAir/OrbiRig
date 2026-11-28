"""Scenario configuration and the closed set of supported target requests."""

from dataclasses import dataclass
from enum import StrEnum

EPS_SCENARIO_ID = "eps_eclipse"
DURATION_S = 3_600
SAMPLE_PERIOD_S = 60
ECLIPSE_START_S = 600
ECLIPSE_END_S = 3_000
BATTERY_CAPACITY_J = 360_000
SAFE_THRESHOLD_J = 108_000


class FaultProfile(StrEnum):
    """Available simulator configurations, recorded as run provenance."""

    NONE = "none"
    PAYLOAD_STUCK_ON = "payload_stuck_on"
    STALE_TELEMETRY = "stale_telemetry"


@dataclass(frozen=True, slots=True)
class SimulationRequest:
    scenario_id: str
    fault_profile: FaultProfile

    def __post_init__(self) -> None:
        if type(self.scenario_id) is not str or self.scenario_id != EPS_SCENARIO_ID:
            raise ValueError("unsupported simulation scenario")
        if not isinstance(self.fault_profile, FaultProfile):
            raise TypeError("fault_profile must be a FaultProfile")

    @classmethod
    def from_document(cls, document: object) -> "SimulationRequest":
        if type(document) is not dict or document.keys() != {"scenario_id", "fault_profile"}:
            raise ValueError("expected exactly scenario_id and fault_profile")
        fault_profile = document["fault_profile"]
        if type(fault_profile) is not str:
            raise ValueError("fault_profile must be a string")
        return cls(scenario_id=document["scenario_id"], fault_profile=FaultProfile(fault_profile))
