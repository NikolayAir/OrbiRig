"""Versioned run evidence for the EPS simulation."""

import json
from dataclasses import asdict, dataclass, field
from datetime import datetime
from enum import StrEnum
from uuid import UUID

from orbirig._strict_json import _load_strict_json, _StrictJSONError
from orbirig.models import (
    InvalidExecutionMetadataError,
    parse_utc_timestamp,
    validate_execution_metadata,
)
from orbirig.simulation.circular import geometry, illumination
from orbirig.simulation.requirements import (
    REQUIREMENTS_VERSION,
    CheckResult,
    SimulationVerdict,
    evaluate_eps_requirements,
    is_supported_requirements_version,
    verification_verdict,
)
from orbirig.simulation.scenario import (
    BATTERY_CAPACITY_J,
    CIRCULAR_ID,
    DURATION_S,
    ECLIPSE_END_S,
    ECLIPSE_START_S,
    EPS_SCENARIO_IDS,
    INITIAL_ENERGY_J,
    MAX_TELEMETRY_AGE_S,
    NOMINAL_BASE_LOAD_W,
    NOMINAL_PAYLOAD_POWER_W,
    PARTIAL_SHADOW_ID,
    SAFE_BASE_LOAD_W,
    SAFE_THRESHOLD_J,
    SAMPLE_PERIOD_S,
    SUNLIGHT_SOLAR_POWER_W,
    UMBRA_END_S,
    UMBRA_START_S,
    SimulationRequest,
)
from orbirig.simulation.telemetry import (
    Sample,
    TelemetryValidationError,
    parse_samples,
    telemetry_version,
)

RUN_SCHEMA_VERSION = 1
TARGET_MODEL_VERSION = 1
PARTIAL_SHADOW_RUN_SCHEMA_VERSION = 2
PARTIAL_SHADOW_MODEL_VERSION = 2
CIRCULAR_RUN_SCHEMA_VERSION = 3
CIRCULAR_MODEL_VERSION = 3
MAX_RUN_EVIDENCE_BYTES = 128 * 1024

_DOCUMENT_TYPE = "simulation_run"
_TARGET_ID = "orbirig_eps"
_RUN_FIELDS = {
    "schema_version", "document_type", "run_id", "executed_at", "scenario_id", "fault_profile",
    "configuration", "target", "requirements_version", "status", "verdict", "samples", "checks", "diagnostic",
}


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


_DIAGNOSTIC_MESSAGES = {
    DiagnosticCode.TARGET_UNAVAILABLE: "The bundled EPS target is unavailable.",
    DiagnosticCode.TARGET_START_FAILED: "The EPS target could not be started.",
    DiagnosticCode.TARGET_TIMED_OUT: "The EPS target exceeded its execution deadline.",
    DiagnosticCode.TARGET_OUTPUT_LIMIT: "The EPS target exceeded its stdout limit.",
    DiagnosticCode.TARGET_EXIT_FAILED: "The EPS target exited unsuccessfully.",
    DiagnosticCode.TARGET_IO_FAILED: "Communication with the EPS target failed.",
    DiagnosticCode.INVALID_TELEMETRY: "The EPS target returned invalid telemetry.",
}


class SimulationEvidenceError(ValueError):
    """The simulation-run document or its inputs are invalid."""


@dataclass(frozen=True, slots=True)
class SimulationRun:
    """One attempt with verification results derived from its validated observations."""

    run_id: str
    executed_at: datetime
    request: SimulationRequest
    samples: tuple[Sample, ...] = ()
    diagnostic: DiagnosticCode | None = None
    requirements_version: int = field(default=REQUIREMENTS_VERSION, kw_only=True)
    status: RunStatus = field(init=False)
    checks: tuple[CheckResult, ...] = field(init=False)
    verdict: SimulationVerdict | None = field(init=False)

    def __post_init__(self) -> None:
        if type(self.run_id) is not str:
            raise SimulationEvidenceError("run_id must be a canonical UUID v4")
        if not isinstance(self.request, SimulationRequest):
            raise SimulationEvidenceError("request must be a SimulationRequest")
        if type(self.samples) is not tuple or not all(
            isinstance(sample, Sample) for sample in self.samples
        ):
            raise SimulationEvidenceError("samples must be a tuple of validated telemetry samples")
        if self.diagnostic is not None and not isinstance(self.diagnostic, DiagnosticCode):
            raise SimulationEvidenceError("unsupported diagnostic code")
        if not is_supported_requirements_version(self.requirements_version, scenario_id=self.request.scenario_id):
            raise SimulationEvidenceError("unsupported requirements_version")

        try:
            identity = UUID(self.run_id)
        except ValueError:
            raise SimulationEvidenceError("run_id must be a canonical UUID v4") from None
        if identity.version != 4 or str(identity) != self.run_id:
            raise SimulationEvidenceError("run_id must be a canonical UUID v4")

        validate_execution_metadata(execution_id=self.run_id, executed_at=self.executed_at)

        if self.diagnostic is None:
            checks = evaluate_eps_requirements(
                self.samples, scenario_id=self.request.scenario_id, requirements_version=self.requirements_version,
            )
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


def _versions(scenario_id: str) -> tuple[int, int]:
    if scenario_id == CIRCULAR_ID:
        return CIRCULAR_RUN_SCHEMA_VERSION, CIRCULAR_MODEL_VERSION
    if scenario_id == PARTIAL_SHADOW_ID:
        return PARTIAL_SHADOW_RUN_SCHEMA_VERSION, PARTIAL_SHADOW_MODEL_VERSION
    return RUN_SCHEMA_VERSION, TARGET_MODEL_VERSION


def _target(scenario_id: str, model: int) -> dict[str, object]:
    return {
        "id": _TARGET_ID,
        "model_version": model,
        "telemetry_schema_version": telemetry_version(scenario_id),
    }


def _configuration(scenario_id: str) -> dict[str, object]:
    eclipse: dict[str, object]
    if scenario_id == CIRCULAR_ID:
        eclipse = {"geometry": geometry()}
    else:
        eclipse = {"eclipse_start_s": ECLIPSE_START_S, "eclipse_end_s": ECLIPSE_END_S}
        if scenario_id == PARTIAL_SHADOW_ID:
            eclipse.update(umbra_start_s=UMBRA_START_S, umbra_end_s=UMBRA_END_S)
    return {
        "duration_s": DURATION_S,
        "sample_period_s": SAMPLE_PERIOD_S,
        **eclipse,
        "battery_capacity_j": BATTERY_CAPACITY_J,
        "initial_energy_j": INITIAL_ENERGY_J,
        "safe_threshold_j": SAFE_THRESHOLD_J,
        "sunlight_solar_power_w": SUNLIGHT_SOLAR_POWER_W,
        "nominal_base_load_w": NOMINAL_BASE_LOAD_W,
        "safe_base_load_w": SAFE_BASE_LOAD_W,
        "nominal_payload_power_w": NOMINAL_PAYLOAD_POWER_W,
        "max_telemetry_age_s": MAX_TELEMETRY_AGE_S,
    }


def _run_document(run: SimulationRun) -> dict[str, object]:
    diagnostic = None
    if run.diagnostic is not None:
        diagnostic = {
            "code": run.diagnostic.value,
            "message": _DIAGNOSTIC_MESSAGES[run.diagnostic],
        }

    scenario_id = run.request.scenario_id
    schema, model = _versions(scenario_id)
    document: dict[str, object] = {
        "schema_version": schema,
        "document_type": _DOCUMENT_TYPE,
        "run_id": run.run_id,
        "executed_at": run.executed_at.isoformat().replace("+00:00", "Z"),
        "scenario_id": run.request.scenario_id,
        "fault_profile": run.request.fault_profile.value,
        "configuration": _configuration(scenario_id),
        "target": _target(scenario_id, model),
        "requirements_version": run.requirements_version,
        "status": run.status.value,
        "verdict": run.verdict.value if run.verdict is not None else None,
        "samples": [asdict(sample) for sample in run.samples],
        "checks": [asdict(check) for check in run.checks],
        "diagnostic": diagnostic,
    }
    if scenario_id == CIRCULAR_ID:
        document["illumination"] = illumination() if diagnostic is None else None
    return document


def serialize_simulation_run(run: SimulationRun) -> str:
    """Render the canonical simulation-run JSON with a final newline."""
    return json.dumps(_run_document(run), indent=2, allow_nan=False) + "\n"


def _reconstruct_run(document: dict[str, object]) -> SimulationRun:
    run_id = document["run_id"]
    timestamp = document["executed_at"]
    if type(run_id) is not str or type(timestamp) is not str:
        raise SimulationEvidenceError("run_id and executed_at must be strings")
    try:
        request = SimulationRequest.from_document({
            "scenario_id": document["scenario_id"],
            "fault_profile": document["fault_profile"],
        })
        status = RunStatus(document["status"])
    except ValueError as exc:
        raise SimulationEvidenceError("invalid scenario, fault profile or run status") from exc

    requirements_version = document["requirements_version"]
    if not is_supported_requirements_version(requirements_version, scenario_id=request.scenario_id):
        raise SimulationEvidenceError("unsupported requirements_version")
    executed_at = parse_utc_timestamp(timestamp)
    if status is RunStatus.COMPLETED:
        return SimulationRun(
            run_id, executed_at, request,
            samples=parse_samples(document["samples"], scenario_id=request.scenario_id),
            requirements_version=requirements_version,
        )

    diagnostic = document["diagnostic"]
    if type(diagnostic) is not dict:
        raise SimulationEvidenceError("unsuccessful runs require a diagnostic")
    try:
        code = DiagnosticCode(diagnostic.get("code"))
    except ValueError as exc:
        raise SimulationEvidenceError("unsupported diagnostic code") from exc
    return SimulationRun(run_id, executed_at, request, diagnostic=code, requirements_version=requirements_version)


def _same_json(supplied: object, expected: object) -> bool:
    # Ignore object member order while distinguishing bool, int and float.
    try:
        return json.dumps(supplied, sort_keys=True, allow_nan=False) == json.dumps(
            expected, sort_keys=True, allow_nan=False,
        )
    except (ValueError, RecursionError) as exc:
        raise SimulationEvidenceError("simulation-run results are invalid") from exc


def deserialize_simulation_run(raw: bytes) -> SimulationRun:
    """Validate and replay saved observations without executing the target."""
    if len(raw) > MAX_RUN_EVIDENCE_BYTES:
        raise SimulationEvidenceError("run evidence exceeds the byte limit")

    try:
        document = _load_strict_json(
            raw.decode("utf-8"), invalid_json_message="invalid simulation-run JSON",
        )
    except (UnicodeDecodeError, _StrictJSONError) as exc:
        raise SimulationEvidenceError("run evidence must be strict UTF-8 JSON") from exc

    if type(document) is not dict:
        raise SimulationEvidenceError("simulation-run document fields are invalid")
    scenario_id = document.get("scenario_id")
    fields = _RUN_FIELDS | {"illumination"} if scenario_id == CIRCULAR_ID else _RUN_FIELDS
    if document.keys() != fields:
        raise SimulationEvidenceError("simulation-run document fields are invalid")
    if document["document_type"] != _DOCUMENT_TYPE:
        raise SimulationEvidenceError("unsupported simulation-run document type")
    schema = document["schema_version"]
    if type(scenario_id) is not str or scenario_id not in EPS_SCENARIO_IDS:
        raise SimulationEvidenceError("simulation-run inputs are invalid")
    expected_schema, model = _versions(scenario_id)
    if type(schema) is not int or schema != expected_schema:
        raise SimulationEvidenceError("unsupported schema_version")
    if not _same_json(document["target"], _target(scenario_id, model)) or not _same_json(
        document["configuration"], _configuration(scenario_id),
    ):
        raise SimulationEvidenceError("saved fields disagree with the canonical run")

    try:
        run = _reconstruct_run(document)
    except (SimulationEvidenceError, InvalidExecutionMetadataError, TelemetryValidationError) as exc:
        raise SimulationEvidenceError("simulation-run inputs are invalid") from exc

    canonical = _run_document(run)
    # The timestamp is already validated as UTC and may use an equivalent encoding.
    document["executed_at"] = canonical["executed_at"]
    if not _same_json(document, canonical):
        raise SimulationEvidenceError("saved fields disagree with the canonical run")
    return run
