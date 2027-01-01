"""Reopening an investigation rechecks the observations and every stored result."""

import hashlib
import json
from dataclasses import replace

import pytest

from orbirig.mars_express.dataset import (
    WINDOW_START_MS,
    bundled_snapshot_sha256,
    canonical_json,
    load_bundled_snapshot,
)
from orbirig.mars_express.evidence import (
    MAX_EVIDENCE_BYTES,
    InvestigationEvidenceError,
    example_evidence,
    inspect_investigation,
    write_investigation,
)


def test_bundled_case_has_deterministic_evidence() -> None:
    snapshot = load_bundled_snapshot()
    evidence = example_evidence()
    assert evidence == write_investigation(snapshot)
    document = json.loads(evidence)
    assert document["document_type"] == "mars_express_investigation"
    assert document["schema_version"] == 1
    assert document["analysis_version"] == 1
    assert document["snapshot"] == snapshot.document()
    assert document["snapshot_sha256"] == bundled_snapshot_sha256()
    assert document["matches_bundled_snapshot"] is True
    assert document["results"]["geometry"]["evaluated"] == 1440
    assert document["results"]["coverage"]["day_current_rows"] == 2693

    # Changes in whitespace and JSON object member order do not change the document.
    reordered = json.dumps(dict(reversed(document.items()))).encode("utf-8")
    assert reordered != evidence
    assert inspect_investigation(reordered) == evidence
    assert inspect_investigation(evidence) == evidence


def test_consistently_recorded_issues_can_be_reopened() -> None:
    snapshot = replace(
        load_bundled_snapshot(),
        angles=((WINDOW_START_MS, (0.0, 60.0, 60.0, 60.0)),),
        events=((WINDOW_START_MS, "MAR_PENUMBRA_START"),),
    )
    saved = write_investigation(snapshot)
    assert inspect_investigation(saved) == saved
    reopened = json.loads(saved)
    assert reopened["results"]["geometry"]["status"] == "inconsistent"
    assert reopened["results"]["eclipse_check"]["status"] == "insufficient"
    assert reopened["results"]["coverage"]["matched_current_rows"] == 1
    assert reopened["matches_bundled_snapshot"] is False

    reopened["matches_bundled_snapshot"] = True
    with pytest.raises(InvestigationEvidenceError, match="differs"):
        inspect_investigation(canonical_json(reopened))


@pytest.mark.parametrize(
    ("field", "value"),
    [
        ("document_type", "snapshot"),
        ("schema_version", True),
        ("schema_version", 2),
        ("analysis_version", 1.0),
        ("analysis_version", 2),
        ("snapshot_sha256", "0" * 64),
        ("matches_bundled_snapshot", 1),
        ("configuration", {"nearest_angle_ms": 40_000}),
    ],
)
def test_reader_rejects_changed_metadata(field: str, value: object) -> None:
    document = json.loads(example_evidence())
    document[field] = value
    with pytest.raises(InvestigationEvidenceError):
        inspect_investigation(canonical_json(document))


def test_reader_rejects_a_different_pointing_index_in_the_recorded_case() -> None:
    document = json.loads(example_evidence())
    eclipses = document["results"]["eclipses"]
    assert [e["pointing_at_entry"] for e in eclipses] == [[1], [7], [15], [22]]
    eclipses[0]["pointing_at_entry"] = [0]
    with pytest.raises(InvestigationEvidenceError, match="differs"):
        inspect_investigation(canonical_json(document))


def test_reader_rejects_a_rehashed_snapshot_with_stale_results() -> None:
    document = json.loads(example_evidence())
    snapshot = document["snapshot"]
    # Change an observed value inside the first umbra and update both identity fields.
    row = next(row for row in snapshot["currents"] if 1239756199000 <= row[0] < 1239758570000)
    row[1] = 2.0
    document["snapshot_sha256"] = hashlib.sha256(canonical_json(snapshot)).hexdigest()
    document["matches_bundled_snapshot"] = False
    with pytest.raises(InvestigationEvidenceError, match="differs"):
        inspect_investigation(canonical_json(document))


def test_writer_rejects_invalid_python_observations() -> None:
    invalid = replace(load_bundled_snapshot(), currents=((WINDOW_START_MS, (1.0, float("inf"), 2.0)),))
    with pytest.raises(InvestigationEvidenceError, match="invalid observations"):
        write_investigation(invalid)


@pytest.mark.parametrize(
    ("field", "value"),
    [
        pytest.param("daily_context", (), id="empty-daily-context"),
        pytest.param("daily_context", (WINDOW_START_MS, (1.0,) * 6, "extra"), id="extra-daily-context-field"),
        pytest.param("currents", None, id="non-iterable-current-stream"),
        pytest.param("angles", ((WINDOW_START_MS,),), id="short-angle-row"),
    ],
)
def test_writer_rejects_malformed_snapshot_shapes(field: str, value: object) -> None:
    invalid = replace(load_bundled_snapshot(), **{field: value})
    with pytest.raises(InvestigationEvidenceError, match="invalid Mars Express snapshot shape"):
        write_investigation(invalid)


@pytest.mark.parametrize("edit", ["reverse", "boolean", "non-finite"])
def test_reader_rejects_invalid_observations(edit: str) -> None:
    document = json.loads(example_evidence())
    if edit == "reverse":
        document["snapshot"]["currents"].reverse()
    elif edit == "boolean":
        document["snapshot"]["currents"][0][1] = True
    else:
        document["snapshot"]["angles"][0][1] = float("nan")
    with pytest.raises(InvestigationEvidenceError, match="invalid investigation input"):
        inspect_investigation(json.dumps(document, separators=(",", ":")).encode())


@pytest.mark.parametrize("raw", [b"{", b"[]", b"\xff", b"{}"])
def test_reader_rejects_malformed_or_unsupported_documents(raw: bytes) -> None:
    with pytest.raises(InvestigationEvidenceError):
        inspect_investigation(raw)


def test_reader_rejects_nested_duplicate_keys() -> None:
    evidence = example_evidence()
    field = b'"matched_current_rows":2693'
    assert field in evidence
    duplicate = evidence.replace(field, b'"matched_current_rows":0,' + field, 1)
    with pytest.raises(InvestigationEvidenceError, match="duplicate"):
        inspect_investigation(duplicate)


def test_reader_rejects_oversized_evidence_before_decoding() -> None:
    with pytest.raises(InvestigationEvidenceError, match="size limit"):
        inspect_investigation(b" " * (MAX_EVIDENCE_BYTES + 1))
