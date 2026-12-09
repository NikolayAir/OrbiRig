"""The HTTP routes transport and recheck canonical investigation evidence."""

from http import HTTPStatus

from fastapi.testclient import TestClient

from orbirig.mars_express.dataset import WINDOW_START_MS, Snapshot
from orbirig.mars_express.evidence import example_evidence, write_investigation
from orbirig.web import app

API = "/api/telemetry/mars-express"
JSON_HEADERS = {"Content-Type": "application/json; charset=utf-8"}


def test_http_reopens_the_bundled_investigation() -> None:
    with TestClient(app) as client:
        example = client.get(API + "/example")
        assert example.status_code == HTTPStatus.OK
        assert example.headers["content-type"] == "application/json"
        document = example.json()
        assert document["matches_bundled_snapshot"] is True
        assert len(document["results"]["eclipses"]) == 4
        assert document["results"]["eclipses"][2]["umbra_ms"] == [[1239805864000, 1239808214000]]

        reopened = client.post(API + "/inspect", headers=JSON_HEADERS, content=example.content)
        assert reopened.status_code == HTTPStatus.OK
        assert reopened.headers["content-type"] == "application/json"
        assert reopened.content == example.content


def test_http_returns_findings_for_valid_non_bundled_evidence() -> None:
    snapshot = Snapshot(
        currents=(),
        angles=((WINDOW_START_MS, (0.0, 60.0, 60.0, 60.0)),),
        events=((WINDOW_START_MS, "MAR_PENUMBRA_START"),),
        commands=(),
        pointings=(),
        daily_context=None,
    )
    saved = write_investigation(snapshot)
    with TestClient(app) as client:
        response = client.post(API + "/inspect", headers=JSON_HEADERS, content=saved)
    assert response.status_code == HTTPStatus.OK
    assert response.content == saved
    document = response.json()
    assert document["matches_bundled_snapshot"] is False
    assert document["results"]["geometry"]["status"] == "inconsistent"
    assert document["results"]["eclipse_check"]["status"] == "insufficient"


def test_http_rejects_edited_results_and_preserves_duplicate_keys_for_validation() -> None:
    with TestClient(app) as client:
        document = client.get(API + "/example").json()
        document["results"]["eclipses"][2]["umbra"]["channels"]["NPWD2372"]["count"] = 0
        edited = client.post(API + "/inspect", json=document)
        assert edited.status_code == HTTPStatus.UNPROCESSABLE_ENTITY
        assert edited.json()["detail"]["code"] == "invalid_investigation"

        evidence = example_evidence()
        field = b'"matched_current_rows":2693'
        assert field in evidence
        duplicate = evidence.replace(field, b'"matched_current_rows":0,' + field, 1)
        rejected = client.post(API + "/inspect", headers=JSON_HEADERS, content=duplicate)
        assert rejected.status_code == HTTPStatus.UNPROCESSABLE_ENTITY
        assert "duplicate" in rejected.json()["detail"]["message"]


def test_http_checks_media_type_and_body_limit() -> None:
    evidence = example_evidence()
    limit = 512 * 1024
    at_limit = evidence + b" " * (limit - len(evidence))
    with TestClient(app) as client:
        wrong_type = client.post(API + "/inspect", headers={"Content-Type": "text/plain"}, content=evidence)
        assert wrong_type.status_code == HTTPStatus.UNSUPPORTED_MEDIA_TYPE
        assert wrong_type.json()["detail"]["code"] == "unsupported_media_type"

        accepted = client.post(API + "/inspect", headers=JSON_HEADERS, content=at_limit)
        assert accepted.status_code == HTTPStatus.OK
        assert accepted.content == evidence

        oversized = client.post(API + "/inspect", headers=JSON_HEADERS, content=iter((at_limit, b" ")))
        assert oversized.status_code == HTTPStatus.REQUEST_ENTITY_TOO_LARGE
        assert oversized.json()["detail"]["code"] == "request_too_large"
