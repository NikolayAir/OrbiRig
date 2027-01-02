"""Exercise the HTTP interface for eclipse simulation and run evidence."""

import asyncio
import json
from datetime import UTC, datetime
from functools import partial
from threading import Event

import httpx
import pytest
from anyio.to_thread import current_default_thread_limiter
from fastapi.testclient import TestClient
from simulation_support import (
    EPS_V1,
    _emit,
    _eps_samples,
    _install_peer,
    _json_bytes,
    _stale,
    _telemetry,
)

from orbirig.simulation import execution, web
from orbirig.simulation.evidence import (
    RunStatus,
    SimulationRun,
    deserialize_simulation_run,
    serialize_simulation_run,
)
from orbirig.simulation.scenario import FaultProfile, SimulationRequest
from orbirig.simulation.telemetry import deserialize_eps_telemetry
from orbirig.web import app

REQUEST = SimulationRequest("eps_eclipse", FaultProfile.NONE)
HTTP_REQUEST = {"scenario_id": "eps_eclipse", "fault_profile": "none"}
ENDPOINT = "/api/simulation/eps/run"
INSPECT_ENDPOINT = "/api/simulation/eps/inspect"


def test_http_rechecks_safe_entry_under_the_recorded_version(monkeypatch) -> None:
    saved = (EPS_V1 / "gap-60s.json").read_bytes()
    headers = {"Content-Type": "application/json"}
    with TestClient(app) as client:
        original = client.post(INSPECT_ENDPOINT, content=saved, headers=headers)
        assert original.status_code == 200
        assert original.content == saved
        assert original.json()["verdict"] == "INCONCLUSIVE"

        telemetry = _telemetry(original.json()["samples"])
        monkeypatch.setattr(execution, "_collect_eps_output", lambda request: _json_bytes(telemetry))
        current = client.post(ENDPOINT, json=HTTP_REQUEST)
        assert current.status_code == 200
        document = current.json()
        assert document["requirements_version"] == 2
        assert document["verdict"] == document["checks"][1]["outcome"] == "FAIL"
        assert document["checks"][1]["evidence_times_s"] == [120, 180]
        reopened = client.post(INSPECT_ENDPOINT, content=current.content, headers=headers)
        assert reopened.status_code == 200
        assert reopened.content == current.content

        document["requirements_version"] = 1
        assert client.post(INSPECT_ENDPOINT, json=document).status_code == 422


def test_http_keeps_fail_verdict_and_reopens_diagnostic_records(
    monkeypatch, tmp_path, allure_report,
) -> None:
    allure_report.describe(
        "Simulation Lab", "Keep verification and collection results distinct",
        requirements=("PWR-004",),
    )
    _install_peer(monkeypatch, tmp_path, _emit(_json_bytes(_telemetry(_eps_samples(stuck_payload=True)))))
    with TestClient(app) as client:
        completed = client.post(ENDPOINT, json=HTTP_REQUEST)
        allure_report.attach_json("Simulation evidence", completed.content)
        assert completed.status_code == 200
        run = deserialize_simulation_run(completed.content)
        assert run.verdict == "FAIL"
        assert completed.text == serialize_simulation_run(run)

        _install_peer(monkeypatch, tmp_path, _emit(b"{}"))
        invalid = client.post(ENDPOINT, json=HTTP_REQUEST)
        allure_report.attach_json("Invalid telemetry diagnostic", invalid.content)
        assert invalid.status_code == 502
        assert invalid.json()["diagnostic"]["code"] == "invalid_telemetry"
        run = deserialize_simulation_run(invalid.content)
        assert run.status is RunStatus.INVALID_TELEMETRY
        assert run.verdict is None

        monkeypatch.setattr(execution, "_TARGET_ROOT", tmp_path / "missing")
        failure = client.post(ENDPOINT, json=HTTP_REQUEST)
        allure_report.attach_json("Collection error diagnostic", failure.content)
        assert failure.status_code == 502
        assert failure.json()["diagnostic"]["code"] == "target_unavailable"
        run = deserialize_simulation_run(failure.content)
        assert run.status is RunStatus.COLLECTION_ERROR
        assert run.verdict is None

        for record in (invalid, failure):
            restored = client.post(
                INSPECT_ENDPOINT, content=record.content, headers={"Content-Type": "application/json"},
            )
            assert restored.status_code == 200
            assert restored.content == record.content


@pytest.mark.parametrize(
    "payload,media_type,status",
    [
        (_json_bytes(HTTP_REQUEST), "text/plain", 415),
        (b" " * 257, "application/json", 413),
        (b"\xff", "application/json", 422),
        (b'{"scenario_id":"eps_eclipse","fault_profile":"none","fault_profile":"none"}', "application/json", 422),
        (_json_bytes({**HTTP_REQUEST, "argv": ["python"]}), "application/json", 422),
        (_json_bytes({"fault_profile": "none"}), "application/json", 422),
        (_json_bytes({"scenario_id": "eps_eclipse"}), "application/json", 422),
        (_json_bytes({**HTTP_REQUEST, "scenario_id": "other"}), "application/json", 422),
        (_json_bytes({**HTTP_REQUEST, "fault_profile": "other"}), "application/json", 422),
    ],
)
def test_http_rejects_unsupported_requests_without_starting_target(
    monkeypatch, payload: bytes, media_type: str, status: int,
) -> None:
    def unexpected_launch(*args, **kwargs):
        pytest.fail("invalid requests must not execute the target")

    monkeypatch.setattr(web, "run_eps_simulation", unexpected_launch)
    with TestClient(app) as client:
        response = client.post(ENDPOINT, content=payload, headers={"Content-Type": media_type})
    assert response.status_code == status
    assert response.json()["detail"]["code"] == ("request_too_large" if status == 413 else "invalid_request")


def test_http_rejects_another_run_while_the_first_waits_for_a_worker(monkeypatch) -> None:
    dispatch = web.run_in_threadpool

    async def overlapping_requests() -> None:
        first_queued = asyncio.Event()
        second_queued = asyncio.Event()

        async def track_dispatch(function, *args):
            if first_queued.is_set():
                second_queued.set()
            else:
                first_queued.set()
            return await dispatch(function, *args)

        monkeypatch.setattr(web, "run_in_threadpool", track_dispatch)
        limiter = current_default_thread_limiter()
        limiter.total_tokens = 1
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://orbirig.test",
        ) as client:
            # Occupy the only worker token until both requests have reached admission.
            async with limiter:
                first = asyncio.create_task(client.post(ENDPOINT, json=HTTP_REQUEST))
                await asyncio.wait_for(first_queued.wait(), timeout=5)
                second = asyncio.create_task(client.post(ENDPOINT, json=HTTP_REQUEST))
                queued = asyncio.create_task(second_queued.wait())
                try:
                    done, _ = await asyncio.wait((second, queued), timeout=5, return_when=asyncio.FIRST_COMPLETED)
                    assert done, "The second request did not respond or reach the worker queue."
                finally:
                    queued.cancel()
                    await asyncio.gather(queued, return_exceptions=True)

            completed, busy = await asyncio.gather(first, second)
            assert completed.status_code == 200
            assert busy.status_code == 429
            assert not second_queued.is_set()
            assert busy.json()["detail"]["code"] == "simulation_busy"

    asyncio.run(overlapping_requests())


def test_http_cancelled_before_worker_starts_releases_slot(monkeypatch) -> None:
    dispatch = web.run_in_threadpool
    run_simulation = web.run_eps_simulation
    launched: list[SimulationRequest] = []

    def record_run(request: SimulationRequest) -> SimulationRun:
        launched.append(request)
        return run_simulation(request)

    monkeypatch.setattr(web, "run_eps_simulation", record_run)

    async def cancel_before_run_starts() -> None:
        reached_dispatch = asyncio.Event()
        queued_worker = None

        async def hold_dispatch(function, *args) -> None:
            nonlocal queued_worker
            queued_worker = partial(function, *args)
            reached_dispatch.set()
            await asyncio.Future()

        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://orbirig.test",
        ) as client:
            with monkeypatch.context() as first_request:
                first_request.setattr(web, "run_in_threadpool", hold_dispatch)
                first = asyncio.create_task(client.post(ENDPOINT, json=HTTP_REQUEST))
                try:
                    await asyncio.wait_for(reached_dispatch.wait(), timeout=5)
                finally:
                    first.cancel()
                    with pytest.raises(asyncio.CancelledError):
                        await first

            following = await client.post(ENDPOINT, json=HTTP_REQUEST)
            assert following.status_code == 200
            assert queued_worker is not None
            # A callback already handed to a worker can arrive after cancellation.
            await dispatch(queued_worker)
            assert launched == [REQUEST]

    asyncio.run(cancel_before_run_starts())


@pytest.mark.parametrize("cancel_first", [False, True], ids=["active-request", "cancelled-request"])
def test_http_busy_request_is_rejected_before_waiting_for_worker(monkeypatch, cancel_first: bool) -> None:
    entered = Event()
    release = Event()
    finished = Event()
    dispatch = web.run_in_threadpool
    result = SimulationRun(
        "00000000-0000-4000-8000-000000000001",
        datetime(2026, 11, 27, 10, 0, tzinfo=UTC),
        REQUEST,
        samples=deserialize_eps_telemetry(_json_bytes(_telemetry())),
    )

    def hold_worker(request: SimulationRequest) -> SimulationRun:
        assert request == REQUEST
        entered.set()
        assert release.wait(timeout=5)
        return result

    async def record_completion(function, *args):
        def run_and_signal():
            try:
                return function(*args)
            finally:
                finished.set()

        return await dispatch(run_and_signal)

    async def unexpected_dispatch(*args, **kwargs) -> None:
        pytest.fail("A busy request must be rejected before it waits for a worker.")

    monkeypatch.setattr(web, "run_eps_simulation", hold_worker)
    monkeypatch.setattr(web, "run_in_threadpool", record_completion)

    async def simultaneous_requests() -> None:
        current_default_thread_limiter().total_tokens = 1
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://orbirig.test",
        ) as client:
            first = asyncio.create_task(client.post(ENDPOINT, json=HTTP_REQUEST))
            try:
                assert await asyncio.to_thread(entered.wait, 5)
                if cancel_first:
                    first.cancel()
                    with pytest.raises(asyncio.CancelledError):
                        await first
                assert (await client.get("/openapi.json")).status_code == 200
                with monkeypatch.context() as busy_request:
                    busy_request.setattr(web, "run_in_threadpool", unexpected_dispatch)
                    busy = await client.post(ENDPOINT, json=HTTP_REQUEST)
                assert busy.status_code == 429
                assert busy.json()["detail"]["code"] == "simulation_busy"
            finally:
                release.set()
                if first.cancelled():
                    assert await asyncio.to_thread(finished.wait, 5)
                else:
                    response = await first
                    assert response.status_code == 200

            following = await client.post(ENDPOINT, json=HTTP_REQUEST)
            assert following.status_code == 200

    asyncio.run(simultaneous_requests())


@pytest.mark.parametrize(
    "profile,verdict,outcomes,final_energy_j",
    [
        ("none", "PASS", ("PASS", "PASS", "PASS", "PASS"), 132_000),
        ("payload_stuck_on", "FAIL", ("PASS", "PASS", "PASS", "FAIL"), 117_600),
        ("stale_telemetry", "FAIL", ("UNAVAILABLE", "UNAVAILABLE", "FAIL", "UNAVAILABLE"), 132_000),
    ],
)
def test_http_runs_the_bundled_target_and_reopens_its_evidence(
    monkeypatch, profile, verdict, outcomes, final_energy_j, allure_report,
) -> None:
    title, requirements = {
        "none": ("No fault", ("PWR-001", "PWR-002", "PWR-003", "PWR-004")),
        "payload_stuck_on": ("Payload stuck on", ("PWR-004",)),
        "stale_telemetry": ("Stale telemetry", ("PWR-003",)),
    }[profile]
    allure_report.describe("Simulation Lab", title, requirements=requirements)
    with TestClient(app) as client:
        with allure_report.step("Collect the simulation and its verification evidence"):
            response = client.post(ENDPOINT, json={**HTTP_REQUEST, "fault_profile": profile})
            allure_report.attach_json("Simulation evidence", response.content)
            assert response.status_code == 200
            document = response.json()

        allure_report.description(
            f"Simulation execution **{document['status']}**. "
            f"OrbiRig verification verdict **{document['verdict']}**."
        )
        with allure_report.step("Compare the verification verdict and telemetry with independent expectations"):
            assert document["status"] == "completed"
            assert document["requirements_version"] == 2
            assert document["verdict"] == verdict
            assert [item["outcome"] for item in document["checks"]] == list(outcomes)
            assert document["samples"][-1]["battery_energy_j"] == final_energy_j

            expected = _eps_samples(stuck_payload=profile == "payload_stuck_on")
            if profile == "stale_telemetry":
                for time_s in (2460, 2520, 2580):
                    _stale(expected, time_s, 2400)
                assert document["checks"][2]["evidence_times_s"] == [2520, 2580]
            assert document["samples"] == expected

        def unexpected_launch(*args, **kwargs):
            pytest.fail("reopening must not launch a target")

        monkeypatch.setattr(web, "run_eps_simulation", unexpected_launch)
        with allure_report.step("Reopen the saved evidence with the simulator disabled"):
            restored = client.post(INSPECT_ENDPOINT, content=response.content, headers={"Content-Type": "application/json"})
            assert restored.status_code == 200
            assert restored.content == response.content

            # The bundled profiles have identical results, including the
            # supporting deliveries, under both versions of the rules.
            previous = {**document, "requirements_version": 1}
            legacy = client.post(INSPECT_ENDPOINT, json=previous)
            assert legacy.status_code == 200
            assert legacy.json() == previous

        with allure_report.step("Check that reopening rejects a changed result"):
            document["checks"][0]["actual"] = "Edited check."
            forged = client.post(INSPECT_ENDPOINT, json=document)
            allure_report.attach_json("Inconsistent evidence response", forged.content)
            assert forged.status_code == 422
            assert forged.json()["detail"]["code"] == "invalid_evidence"


@pytest.mark.parametrize("separator", ["\ud800", "\udfff"])
def test_http_rejects_an_unpaired_surrogate_in_the_run_timestamp(separator: str) -> None:
    document = json.loads((EPS_V1 / "gap-60s.json").read_bytes())
    document["executed_at"] = document["executed_at"].replace("T", separator)
    with TestClient(app) as client:
        response = client.post(
            INSPECT_ENDPOINT, content=_json_bytes(document), headers={"Content-Type": "application/json"},
        )

    assert response.status_code == 422
    assert set(response.json()) == {"detail"}
    assert response.json()["detail"]["code"] == "invalid_evidence"


@pytest.mark.parametrize("status,raw", [
    (422, b'{"target":{"id":"twice","id":"orbirig_eps"}}'),
    (422, b"\xff"),
    (413, b" " * (128 * 1024 + 1)),
])
def test_reopening_rejects_unusable_evidence(status: int, raw: bytes) -> None:
    with TestClient(app) as client:
        response = client.post(INSPECT_ENDPOINT, content=raw, headers={"Content-Type": "application/json"})
    assert response.status_code == status
    assert "verdict" not in response.json()


def test_http_reopens_partial_shadow_and_rejects_changed_umbra() -> None:
    request = {"scenario_id": "eps_eclipse_partial_shadow", "fault_profile": "none"}
    with TestClient(app) as client:
        response = client.post(ENDPOINT, json=request)
        assert response.status_code == 200
        document = response.json()
        assert document["scenario_id"] == request["scenario_id"]
        assert document["verdict"] == "PASS"
        assert document["samples"][-1]["battery_energy_j"] == 139_200
        reopened = client.post(INSPECT_ENDPOINT, json=document)
        assert reopened.status_code == 200
        assert reopened.content == response.content
        document["configuration"]["umbra_start_s"] = 600
        assert client.post(INSPECT_ENDPOINT, json=document).status_code == 422


@pytest.mark.parametrize(("requested", "returned", "version"), [
    ("eps_eclipse", "eps_eclipse_partial_shadow", 2),
    ("eps_eclipse_partial_shadow", "eps_eclipse", 3),
])
def test_wrong_scenario_telemetry_has_no_verdict(monkeypatch, requested, returned, version) -> None:
    telemetry = {**_telemetry(), "scenario_id": returned}
    monkeypatch.setattr(execution, "_collect_eps_output", lambda request: _json_bytes(telemetry))
    with TestClient(app) as client:
        response = client.post(ENDPOINT, json={"scenario_id": requested, "fault_profile": "none"})
        assert response.status_code == 502
        document = response.json()
        assert document["scenario_id"] == requested
        assert document["requirements_version"] == version
        assert document["status"] == document["diagnostic"]["code"] == "invalid_telemetry"
        assert document["verdict"] is None
        assert document["samples"] == document["checks"] == []
        assert client.post(INSPECT_ENDPOINT, json=document).content == response.content


@pytest.mark.parametrize(("profile", "outcomes", "final_uj"), [
    ("none", ["PASS"] * 4, 141_508_857_070),
    ("payload_stuck_on", ["PASS", "PASS", "PASS", "FAIL"], 130_708_857_070),
    ("stale_telemetry", ["UNAVAILABLE", "UNAVAILABLE", "FAIL", "UNAVAILABLE"], 141_508_857_070),
])
def test_circular_run_and_inspection_keep_predictions_separate_from_samples(
    profile, outcomes, final_uj,
) -> None:
    request = {"scenario_id": "eps_eclipse_circular", "fault_profile": profile}
    with TestClient(app) as client:
        response = client.post(ENDPOINT, json=request)
        assert response.status_code == 200
        doc = response.json()
        assert doc["scenario_id"] == request["scenario_id"] and doc["fault_profile"] == profile
        assert doc["verdict"] == ("PASS" if profile == "none" else "FAIL")
        assert [c["outcome"] for c in doc["checks"]] == outcomes
        assert doc["samples"][-1]["battery_energy_uj"] == final_uj
        assert doc["samples"][45]["battery_energy_uj"] == 106_754_428_535
        assert doc["samples"][45]["mode"] == "SAFE"
        assert doc["illumination"]["reports"][48] == {
            "t_s": 2_880, "solar_power_w": 60, "visible_fraction_ppb": 1_000_000_000,
            "preceding_solar_input_uj": 554_428_535,
        }
        if profile == "stale_telemetry":
            assert doc["samples"][48]["sampled_at_s"] == 2_700
            assert doc["samples"][48]["solar_power_w"] == 0
            assert doc["checks"][2]["evidence_times_s"] == [2_820, 2_880]
        else:
            assert doc["checks"][0]["evidence_times_s"] == [0, 720, 780, 2_820, 2_880, 3_600]
        reopened = client.post(INSPECT_ENDPOINT, json=doc)
        assert reopened.status_code == 200
        assert reopened.content == response.content
        doc["illumination"]["preview"]["solar_power_mw"] += 1
        assert client.post(INSPECT_ENDPOINT, json=doc).status_code == 422
