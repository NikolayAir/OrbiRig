"""HTTP handlers for OrbiRig evidence inspection and verification."""

from http import HTTPStatus
from pathlib import Path

from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from orbirig._strict_json import _load_strict_json, _StrictJSONError
from orbirig.evidence import (
    EvidenceValidationError,
    deserialize_execution_evidence,
    deserialize_verified_execution_evidence,
    deserialize_verified_execution_sequence_evidence,
    serialize_verified_execution_evidence,
)
from orbirig.mars_express.web import router as mars_express_router
from orbirig.models import (
    CommandExecutionObservation,
    InvalidExecutionMetadataError,
    InvariantValue,
    OperatingMode,
    ScenarioCommandMismatchError,
    ScenarioId,
    VerifiedExecutionRecord,
    VerifiedExecutionSequence,
    parse_utc_timestamp,
)
from orbirig.simulation.web import router as simulation_router
from orbirig.verification import build_verified_execution_record

app = FastAPI()
app.include_router(simulation_router)
app.include_router(mars_express_router)
_STATIC_DIRECTORY = Path(__file__).with_name("static")
# Limit the request data held in memory before JSON parsing.
# 4 MiB means 4 * 1024 * 1024 bytes for the complete HTTP body.
# For verification, include the fields around the observation too.
# Count encoded bytes: a UTF-8 character may use more than 1 byte.
_MAX_EVIDENCE_REQUEST_BYTES = 4 * 1024 * 1024
_VERIFICATION_REQUEST_FIELDS = frozenset(
    (
        "execution_id",
        "executed_at",
        "scenario_id",
        "observation_evidence",
    ),
)


def _observation_presentation(
    observation: CommandExecutionObservation,
) -> dict[str, object]:
    """Return presentation data for a reconstructed observation."""

    return {
        "command": {
            "command_type": observation.command.command_type.value,
            "target_mode": observation.command.target_mode.value,
        },
        "pre_state": {
            "operating_mode": observation.pre_state.operating_mode.value,
        },
        "acknowledgement": {
            "accepted": observation.acknowledgement.accepted,
        },
        "post_state": {
            "operating_mode": observation.post_state.operating_mode.value,
        },
        "telemetry": {
            "operating_mode": observation.telemetry.operating_mode.value,
        },
    }


def _invariant_value_presentation(value: InvariantValue) -> bool | str:
    if isinstance(value, OperatingMode):
        return value.value
    return value


def _verified_execution_presentation(
    record: VerifiedExecutionRecord,
) -> dict[str, object]:
    # HTTP display data has a different shape from versioned evidence in evidence.py.
    return {
        "execution": {
            "execution_id": record.execution_id,
            "executed_at": record.executed_at.isoformat().replace("+00:00", "Z"),
            "scenario_id": record.scenario_id.value,
        },
        "observation": _observation_presentation(record.observation),
        "invariant_results": [
            {
                "invariant_id": result.invariant_id.value,
                "expected": _invariant_value_presentation(result.expected),
                "actual": _invariant_value_presentation(result.actual),
                "passed": result.passed,
            }
            for result in record.invariant_results
        ],
        "outcome": record.outcome.value,
    }


def _verified_execution_sequence_presentation(
    sequence: VerifiedExecutionSequence,
) -> dict[str, object]:
    return {
        "records": [
            _verified_execution_presentation(record)
            for record in sequence.records
        ],
        "continuity_results": [
            {
                "previous_execution_id": result.previous_execution_id,
                "next_execution_id": result.next_execution_id,
                "expected_operating_mode": result.expected_operating_mode.value,
                "observed_operating_mode": result.observed_operating_mode.value,
                "passed": result.passed,
            }
            for result in sequence.continuity_results
        ],
        "outcome": sequence.outcome.value,
    }


async def _read_evidence_body(request: Request) -> bytes:
    """Read raw body bytes within the limit, regardless of Content-Length.

    Raise HTTP 413 before appending a chunk that would exceed the limit,
    without reading any later chunks.
    """

    body = bytearray()
    async for chunk in request.stream():
        if len(body) + len(chunk) > _MAX_EVIDENCE_REQUEST_BYTES:
            raise HTTPException(
                status_code=HTTPStatus.REQUEST_ENTITY_TOO_LARGE,
                detail=(
                    "evidence request body must not exceed "
                    f"{_MAX_EVIDENCE_REQUEST_BYTES} bytes (4 MiB)"
                ),
            )
        body.extend(chunk)
    return bytes(body)


async def _decode_text_plain_evidence(request: Request) -> str:
    """Decode evidence without parsing or normalising the submitted document."""

    media_type = request.headers.get("content-type", "").split(";", 1)[0]

    if media_type.strip().lower() != "text/plain":
        raise HTTPException(
            status_code=HTTPStatus.UNSUPPORTED_MEDIA_TYPE,
            detail="only text/plain evidence is supported",
        )

    try:
        return (await _read_evidence_body(request)).decode("utf-8")
    except UnicodeDecodeError:
        raise HTTPException(
            status_code=HTTPStatus.BAD_REQUEST,
            detail="evidence must be valid UTF-8",
        ) from None


def _evidence_error_message(summary: str, error: ValueError) -> str:
    """Expose controlled diagnostics, never arbitrary exception text or input values."""

    if isinstance(error, EvidenceValidationError):
        return f"{summary}. {error.safe_message}"
    if isinstance(error, _StrictJSONError):
        # Every strict-loader message is controlled; keep an explicit allowlist.
        reasons = {
            "duplicate JSON object member name": "JSON contains a repeated field name",
            "JSON integer exceeds the conversion limit": "JSON integer exceeds the supported digit limit",
        }
        reason = reasons.get(str(error), "JSON is malformed or nested too deeply")
        return f"{summary}. {reason}"
    return summary


def _verification_error(code: str, message: str, *, field: str | None = None) -> HTTPException:
    detail = {"code": code, "message": message}
    if field is not None:
        detail["field"] = field
    return HTTPException(
        status_code=HTTPStatus.UNPROCESSABLE_ENTITY,
        detail=detail,
    )


async def _decode_verification_request(
    request: Request,
) -> tuple[str, str, str, str]:
    """Decode the outer request while preserving embedded evidence text."""

    media_type = request.headers.get("content-type", "").split(";", 1)[0]

    if media_type.strip().lower() != "application/json":
        raise HTTPException(
            status_code=HTTPStatus.UNSUPPORTED_MEDIA_TYPE,
            detail={
                "code": "invalid_request",
                "message": "verification requests must use application/json",
            },
        )

    try:
        # Decode explicitly: given bytes, json.loads also accepts UTF-16, UTF-32
        # and encoded surrogates.
        serialized = (await _read_evidence_body(request)).decode("utf-8")
        # The request wrapper must reject duplicate fields as well as the embedded evidence.
        document = _load_strict_json(
            serialized,
            invalid_json_message="verification request JSON is invalid",
        )
    except (UnicodeDecodeError, _StrictJSONError):
        raise _verification_error(
            "invalid_request",
            "verification request JSON is invalid",
        ) from None

    if (
        type(document) is not dict
        or set(document) != _VERIFICATION_REQUEST_FIELDS
    ):
        raise _verification_error(
            "invalid_request",
            "verification request fields are invalid",
        )

    execution_id = document["execution_id"]
    executed_at = document["executed_at"]
    scenario_id = document["scenario_id"]
    observation_evidence = document["observation_evidence"]

    for field, value in (("execution_id", execution_id), ("executed_at", executed_at)):
        if type(value) is not str:
            raise _verification_error(
                "invalid_execution_metadata", f"{field} must be a string", field=field,
            )

    if type(scenario_id) is not str:
        raise _verification_error(
            "invalid_scenario",
            "scenario ID must be a supported string value",
        )

    if type(observation_evidence) is not str:
        raise _verification_error(
            "invalid_observation_evidence",
            "observation evidence must be a string",
        )

    return execution_id, executed_at, scenario_id, observation_evidence


@app.post("/api/inspect/observation")
async def inspect_observation_evidence(
    request: Request,
) -> dict[str, object]:
    """Reconstruct observation evidence without normalising the submitted evidence text."""

    serialized = await _decode_text_plain_evidence(request)

    try:
        observation = deserialize_execution_evidence(serialized)
    except ValueError as exc:
        raise HTTPException(
            status_code=HTTPStatus.UNPROCESSABLE_ENTITY,
            detail=_evidence_error_message("observation evidence is invalid", exc),
        ) from None

    return _observation_presentation(observation)


@app.post("/api/verify/observation")
async def verify_observation_evidence(
    request: Request,
) -> dict[str, object]:
    """Verify submitted observation evidence against an explicit scenario."""

    (
        execution_id,
        serialized_executed_at,
        serialized_scenario_id,
        serialized_observation,
    ) = await _decode_verification_request(request)

    try:
        scenario_id = ScenarioId(serialized_scenario_id)
    except ValueError:
        raise _verification_error(
            "invalid_scenario",
            "scenario ID is unsupported",
        ) from None

    try:
        observation = deserialize_execution_evidence(serialized_observation)
    except ValueError as exc:
        raise _verification_error(
            "invalid_observation_evidence",
            _evidence_error_message("observation evidence is invalid", exc),
        ) from None

    try:
        executed_at = parse_utc_timestamp(serialized_executed_at)
    except InvalidExecutionMetadataError as exc:
        raise _verification_error(
            "invalid_execution_metadata",
            str(exc),
            field="executed_at",
        ) from None

    try:
        record = build_verified_execution_record(
            execution_id=execution_id,
            executed_at=executed_at,
            scenario_id=scenario_id,
            observation=observation,
        )
    except InvalidExecutionMetadataError:
        raise _verification_error(
            "invalid_execution_metadata",
            "Execution ID must be non-blank text without surrogate code points.",
            field="execution_id",
        ) from None
    except ScenarioCommandMismatchError:
        raise _verification_error(
            "scenario_command_mismatch",
            "observation command does not match the selected scenario",
        ) from None

    # Build the display data and the saved evidence from the same verified record.
    evidence_json = serialize_verified_execution_evidence(record)
    # A downloaded record must fit when it is submitted to the inspection endpoint.
    if len(evidence_json.encode("utf-8")) > _MAX_EVIDENCE_REQUEST_BYTES:
        raise _verification_error(
            "invalid_execution_metadata",
            "The saved evidence would exceed the web interface's 4 MiB inspection limit. "
            "Shorten the Execution ID and try again.",
            field="execution_id",
        )
    return {
        **_verified_execution_presentation(record),
        "verified_execution_evidence": evidence_json,
    }


@app.post("/api/inspect/verified-execution")
async def inspect_verified_execution_evidence(
    request: Request,
) -> dict[str, object]:
    """Present a verified execution validated and rechecked by the evidence reader."""

    serialized = await _decode_text_plain_evidence(request)

    try:
        record = deserialize_verified_execution_evidence(serialized)
    except ValueError as exc:
        raise HTTPException(
            status_code=HTTPStatus.UNPROCESSABLE_ENTITY,
            detail=_evidence_error_message("verified execution evidence is invalid", exc),
        ) from None

    return _verified_execution_presentation(record)


@app.post("/api/inspect/verified-execution-sequence")
async def inspect_verified_execution_sequence_evidence(
    request: Request,
) -> dict[str, object]:
    """Present a sequence validated and rechecked by the evidence reader."""

    serialized = await _decode_text_plain_evidence(request)

    try:
        sequence = deserialize_verified_execution_sequence_evidence(serialized)
    except ValueError as exc:
        raise HTTPException(
            status_code=HTTPStatus.UNPROCESSABLE_ENTITY,
            detail=_evidence_error_message("verified execution sequence evidence is invalid", exc),
        ) from None

    return _verified_execution_sequence_presentation(sequence)


# An interrupted frontend build can leave static/ incomplete. Keep the API
# available and register frontend routes only when the page and assets exist.
if (
    (_STATIC_DIRECTORY / "index.html").is_file()
    and (_STATIC_DIRECTORY / "assets").is_dir()
):
    app.mount(
        "/assets",
        StaticFiles(directory=_STATIC_DIRECTORY / "assets"),
        name="frontend-assets",
    )

    # The icon is optional; a missing icon must not prevent the page from loading.
    if (_STATIC_DIRECTORY / "favicon.png").is_file():
        @app.get("/favicon.png", include_in_schema=False)
        async def serve_favicon() -> FileResponse:
            """Serve the built frontend favicon."""

            return FileResponse(
                _STATIC_DIRECTORY / "favicon.png",
                media_type="image/png",
            )

    @app.get("/", include_in_schema=False)
    async def serve_frontend() -> FileResponse:
        """Serve the built web interface."""

        return FileResponse(_STATIC_DIRECTORY / "index.html")
