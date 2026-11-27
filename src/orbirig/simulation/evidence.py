"""Outcomes of completed and unsuccessful EPS runs."""

from dataclasses import dataclass, field
from datetime import datetime
from enum import StrEnum
from uuid import UUID

from orbirig.models import validate_execution_metadata
from orbirig.simulation.requirements import (
    CheckResult,
    SimulationVerdict,
    evaluate_eps_requirements,
    verification_verdict,
)
from orbirig.simulation.scenario import SimulationRequest
from orbirig.simulation.telemetry import (
    TelemetrySample,
    validate_delivery_times,
)


class RunStatus(StrEnum):
    COMPLETED = "completed"
    COLLECTION_ERROR = "collection_error"
    INVALID_TELEMETRY = "invalid_telemetry"


class DiagnosticCode(StrEnum):
    TARGET_UNAVAILABLE = "target_unavailable"
    TARGET_START_FAILED = "target_start_failed"
    TARGET_TIMED_OUT = "target_timed_out"
    TARGET_OUTPUT_LIMIT = "target_output_limit"
    TARGET_EXIT_FAILED = "target_exit_failed"
    TARGET_IO_FAILED = "target_io_failed"
    INVALID_TELEMETRY = "invalid_telemetry"


class SimulationEvidenceError(ValueError):
    """The simulation-run document or its inputs are invalid."""


@dataclass(frozen=True, slots=True)
class SimulationRun:
    """One attempt with verification results derived from its validated observations."""

    run_id: str
    executed_at: datetime
    request: SimulationRequest
    samples: tuple[TelemetrySample, ...] = ()
    diagnostic: DiagnosticCode | None = None
    status: RunStatus = field(init=False)
    checks: tuple[CheckResult, ...] = field(init=False)
    verdict: SimulationVerdict | None = field(init=False)

    def __post_init__(self) -> None:
        if type(self.run_id) is not str:
            raise SimulationEvidenceError("run_id must be a canonical UUID v4")
        if not isinstance(self.request, SimulationRequest):
            raise SimulationEvidenceError("request must be a SimulationRequest")
        if type(self.samples) is not tuple or not all(
            isinstance(sample, TelemetrySample) for sample in self.samples
        ):
            raise SimulationEvidenceError("samples must be a tuple of validated telemetry samples")
        if self.diagnostic is not None and not isinstance(self.diagnostic, DiagnosticCode):
            raise SimulationEvidenceError("unsupported diagnostic code")

        try:
            identity = UUID(self.run_id)
        except ValueError:
            raise SimulationEvidenceError("run_id must be a canonical UUID v4") from None
        if identity.version != 4 or str(identity) != self.run_id:
            raise SimulationEvidenceError("run_id must be a canonical UUID v4")

        validate_execution_metadata(execution_id=self.run_id, executed_at=self.executed_at)

        if self.diagnostic is None:
            validate_delivery_times(self.samples)
            checks = evaluate_eps_requirements(self.samples)
            object.__setattr__(self, "status", RunStatus.COMPLETED)
            object.__setattr__(self, "checks", checks)
            object.__setattr__(self, "verdict", verification_verdict(checks))
            return

        if self.samples:
            raise SimulationEvidenceError("unsuccessful runs must have empty samples")

        status = (
            RunStatus.INVALID_TELEMETRY
            if self.diagnostic is DiagnosticCode.INVALID_TELEMETRY
            else RunStatus.COLLECTION_ERROR
        )
        object.__setattr__(self, "status", status)
        object.__setattr__(self, "checks", ())
        object.__setattr__(self, "verdict", None)
