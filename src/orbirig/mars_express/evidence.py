"""Write and independently recheck saved Mars Express investigations."""

import hashlib
from functools import cache

from orbirig._strict_json import _load_strict_json, _StrictJSONError
from orbirig.mars_express.analysis import (
    ANALYSIS_VERSION,
    analyse,
    analysis_configuration,
)
from orbirig.mars_express.dataset import (
    SNAPSHOT_MAX_BYTES,
    Snapshot,
    SnapshotError,
    bundled_snapshot_sha256,
    canonical_json,
    load_bundled_snapshot,
    parse_snapshot,
)

EVIDENCE_VERSION = 1
DOCUMENT_TYPE = "mars_express_investigation"
MAX_EVIDENCE_BYTES = 512 * 1024
_FIELDS = {
    "schema_version", "document_type", "analysis_version", "configuration",
    "snapshot_sha256", "matches_bundled_snapshot", "snapshot", "results",
}


class InvestigationEvidenceError(ValueError):
    """The supplied data cannot reproduce a Mars Express investigation."""


def _encode_investigation(snapshot: Snapshot) -> bytes:
    observations = snapshot.document()
    snapshot_bytes = canonical_json(observations)
    if len(snapshot_bytes) > SNAPSHOT_MAX_BYTES:
        raise InvestigationEvidenceError("the Mars Express snapshot exceeds the size limit")
    digest = hashlib.sha256(snapshot_bytes).hexdigest()
    raw = canonical_json({
        "schema_version": EVIDENCE_VERSION,
        "document_type": DOCUMENT_TYPE,
        "analysis_version": ANALYSIS_VERSION,
        "configuration": analysis_configuration(),
        "snapshot_sha256": digest,
        "matches_bundled_snapshot": digest == bundled_snapshot_sha256(),
        "snapshot": observations,
        "results": analyse(snapshot),
    })
    if len(raw) > MAX_EVIDENCE_BYTES:
        raise InvestigationEvidenceError("the investigation exceeds the evidence size limit")
    return raw


def write_investigation(snapshot: Snapshot) -> bytes:
    """Derive deterministic evidence or raise InvestigationEvidenceError for invalid observations."""
    try:
        document = snapshot.document()
    except (TypeError, ValueError) as error:
        raise InvestigationEvidenceError("invalid Mars Express snapshot shape") from error

    try:
        # Apply the same observation contract to Python callers and saved JSON.
        return _encode_investigation(parse_snapshot(document))
    except (SnapshotError, UnicodeEncodeError) as error:
        raise InvestigationEvidenceError("invalid observations for a Mars Express investigation") from error


@cache
def example_evidence() -> bytes:
    """Generate evidence from the packaged, checksummed observations."""
    return write_investigation(load_bundled_snapshot())


def _is_version(value: object, supported: int) -> bool:
    return type(value) is int and value == supported


def _saved_document(raw: bytes) -> dict[str, object]:
    if len(raw) > MAX_EVIDENCE_BYTES:
        raise InvestigationEvidenceError("the investigation exceeds the evidence size limit")
    try:
        value = _load_strict_json(raw.decode("utf-8"), invalid_json_message="invalid investigation JSON")
    except (UnicodeDecodeError, _StrictJSONError) as error:
        raise InvestigationEvidenceError(str(error)) from error
    if type(value) is not dict or value.keys() != _FIELDS:
        raise InvestigationEvidenceError("unsupported investigation document fields")
    supported = (
        value["document_type"] == DOCUMENT_TYPE
        and _is_version(value["schema_version"], EVIDENCE_VERSION)
        and _is_version(value["analysis_version"], ANALYSIS_VERSION)
    )
    if not supported:
        raise InvestigationEvidenceError("unsupported investigation type or version")
    return value


def inspect_investigation(raw: bytes) -> bytes:
    """Rebuild the investigation and require agreement with every saved field."""
    document = _saved_document(raw)
    try:
        snapshot = parse_snapshot(document["snapshot"])
        saved = canonical_json(document)
    except (ValueError, RecursionError) as error:
        raise InvestigationEvidenceError("invalid investigation input") from error
    rebuilt = _encode_investigation(snapshot)
    # Comparing canonical bytes also distinguishes booleans from numeric fields.
    if rebuilt != saved:
        raise InvestigationEvidenceError("saved investigation differs from the recalculated document")
    return rebuilt
