"""HTTP routes for running and reopening EPS evidence."""

from http import HTTPStatus
from threading import Lock

from fastapi import APIRouter, HTTPException, Request, Response
from starlette.concurrency import run_in_threadpool

from orbirig._strict_json import _load_strict_json
from orbirig.simulation.evidence import (
    MAX_RUN_EVIDENCE_BYTES,
    RunStatus,
    SimulationEvidenceError,
    SimulationRun,
    deserialize_simulation_run,
    serialize_simulation_run,
)
from orbirig.simulation.execution import run_eps_simulation
from orbirig.simulation.scenario import SimulationRequest

router = APIRouter(prefix="/api/simulation/eps")
_MAX_REQUEST_BYTES = 256
_RUN_LOCK = Lock()


def _error(status: HTTPStatus, code: str, message: str) -> HTTPException:
    return HTTPException(status_code=status, detail={"code": code, "message": message})


async def _read_json_body(request: Request, byte_limit: int) -> bytes:
    media_type = request.headers.get("content-type", "").split(";", 1)[0]
    if media_type.strip().lower() != "application/json":
        raise _error(
            HTTPStatus.UNSUPPORTED_MEDIA_TYPE, "invalid_request", "Send an application/json body.",
        )

    body = bytearray()
    async for chunk in request.stream():
        if len(body) + len(chunk) > byte_limit:
            raise _error(
                HTTPStatus.REQUEST_ENTITY_TOO_LARGE,
                "request_too_large",
                f"The JSON body must fit within {byte_limit} bytes.",
            )
        body.extend(chunk)
    return bytes(body)


def _evidence_response(run: SimulationRun, status: HTTPStatus = HTTPStatus.OK) -> Response:
    return Response(content=serialize_simulation_run(run), status_code=status, media_type="application/json")


def _simulation_busy_error() -> HTTPException:
    return _error(HTTPStatus.TOO_MANY_REQUESTS, "simulation_busy", "A simulation is already running.")


def _run_response(request: SimulationRequest) -> Response:
    # The worker holds the lock until the run ends, even if the request is cancelled.
    if not _RUN_LOCK.acquire(blocking=False):
        raise _simulation_busy_error()
    try:
        run = run_eps_simulation(request)
    finally:
        _RUN_LOCK.release()

    status = HTTPStatus.OK if run.status is RunStatus.COMPLETED else HTTPStatus.BAD_GATEWAY
    return _evidence_response(run, status)


@router.post("/run")
async def run_simulation(request: Request) -> Response:
    body = await _read_json_body(request, _MAX_REQUEST_BYTES)
    try:
        document = _load_strict_json(body.decode("utf-8"), invalid_json_message="invalid simulation request")
        configuration = SimulationRequest.from_document(document)
    except ValueError:
        raise _error(
            HTTPStatus.UNPROCESSABLE_ENTITY,
            "invalid_request",
            "Supply the eps_eclipse scenario_id and one supported fault_profile.",
        ) from None
    # An active run can occupy the last available worker.
    if _RUN_LOCK.locked():
        raise _simulation_busy_error()
    return await run_in_threadpool(_run_response, configuration)


@router.post("/inspect")
async def inspect_simulation(request: Request) -> Response:
    body = await _read_json_body(request, MAX_RUN_EVIDENCE_BYTES)
    try:
        run = deserialize_simulation_run(body)
    except SimulationEvidenceError as exc:
        raise _error(HTTPStatus.UNPROCESSABLE_ENTITY, "invalid_evidence", str(exc)) from None
    return _evidence_response(run)
