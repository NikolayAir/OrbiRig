"""HTTP access to the Mars Express example and saved investigations."""

from http import HTTPStatus

from fastapi import APIRouter, HTTPException, Request, Response
from starlette.concurrency import run_in_threadpool

from orbirig.mars_express.evidence import (
    MAX_EVIDENCE_BYTES,
    InvestigationEvidenceError,
    example_evidence,
    inspect_investigation,
)

router = APIRouter(prefix="/api/telemetry/mars-express")


@router.get("/example")
def get_example() -> Response:
    return Response(content=example_evidence(), media_type="application/json")


@router.post("/inspect")
async def inspect_evidence(request: Request) -> Response:
    media_type = request.headers.get("content-type", "").partition(";")[0]
    if media_type.strip().lower() != "application/json":
        raise HTTPException(
            status_code=HTTPStatus.UNSUPPORTED_MEDIA_TYPE,
            detail={"code": "unsupported_media_type", "message": "Send investigation evidence as application/json."},
        )

    body = bytearray()
    async for chunk in request.stream():
        if len(body) + len(chunk) > MAX_EVIDENCE_BYTES:
            raise HTTPException(
                status_code=HTTPStatus.REQUEST_ENTITY_TOO_LARGE,
                detail={"code": "request_too_large", "message": "The investigation file exceeds 512 KiB."},
            )
        body.extend(chunk)
    try:
        canonical = await run_in_threadpool(inspect_investigation, bytes(body))
    except InvestigationEvidenceError as error:
        raise HTTPException(
            status_code=HTTPStatus.UNPROCESSABLE_ENTITY,
            detail={"code": "invalid_investigation", "message": str(error)},
        ) from error
    return Response(content=canonical, media_type="application/json")
