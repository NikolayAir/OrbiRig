"""Tests for verified execution records and primary evidence."""

import json
from dataclasses import replace
from datetime import UTC, datetime, time, timedelta, timezone
from enum import Enum, StrEnum

import pytest

from orbirig.evidence import (
    deserialize_verified_execution_sequence_evidence,
    serialize_verified_execution_evidence,
    serialize_verified_execution_sequence_evidence,
)
from orbirig.execution import (
    build_verified_execution_record,
    execute_verified_reference_workflow,
)
from orbirig.models import (
    Acknowledgement,
    CommandExecutionObservation,
    ExecutionOutcome,
    InvalidExecutionMetadataError,
    InvariantId,
    OperatingMode,
    ScenarioId,
    SetOperatingModeCommand,
    SpacecraftState,
    TelemetrySnapshot,
    VerifiedExecutionRecord,
)
from orbirig.reference_sut import ReferenceSpacecraft
from orbirig.verification import verify_execution_sequence

EXECUTION_ID = "execution-0001"
EXECUTED_AT = datetime(
    2026,
    8,
    6,
    20,
    0,
    tzinfo=UTC,
)


def _observation(
    *,
    pre_mode: OperatingMode = OperatingMode.NOMINAL,
    accepted: bool = True,
    post_mode: OperatingMode = OperatingMode.SAFE,
    telemetry_mode: OperatingMode = OperatingMode.SAFE,
    target_mode: OperatingMode = OperatingMode.SAFE,
) -> CommandExecutionObservation:
    return CommandExecutionObservation(
        command=SetOperatingModeCommand(
            target_mode=target_mode,
        ),
        pre_state=SpacecraftState(
            operating_mode=pre_mode,
        ),
        acknowledgement=Acknowledgement(
            accepted=accepted,
        ),
        post_state=SpacecraftState(
            operating_mode=post_mode,
        ),
        telemetry=TelemetrySnapshot(
            operating_mode=telemetry_mode,
        ),
    )


def _build_record(
    observation: CommandExecutionObservation,
    *,
    scenario_id: ScenarioId = ScenarioId.NOMINAL_TO_SAFE_MODE,
):
    return build_verified_execution_record(
        execution_id=EXECUTION_ID,
        executed_at=EXECUTED_AT,
        scenario_id=scenario_id,
        observation=observation,
    )


def _parsed_document(
    observation: CommandExecutionObservation,
    *,
    scenario_id: ScenarioId = ScenarioId.NOMINAL_TO_SAFE_MODE,
):
    return json.loads(
        serialize_verified_execution_evidence(
            _build_record(
                observation,
                scenario_id=scenario_id,
            ),
        ),
    )


def test_verified_reference_workflow_builds_passing_record():
    record = execute_verified_reference_workflow(
        spacecraft=ReferenceSpacecraft(),
        execution_id=EXECUTION_ID,
        executed_at=EXECUTED_AT,
    )

    assert record.execution_id == EXECUTION_ID
    assert record.scenario_id is ScenarioId.NOMINAL_TO_SAFE_MODE
    assert record.executed_at == EXECUTED_AT
    assert record.outcome is ExecutionOutcome.PASS
    assert len(record.invariant_results) == 4
    assert all(result.passed for result in record.invariant_results)


@pytest.mark.parametrize("scenario_id", [
    "nominal_to_safe_mode",
    "nominal_to_nominal_rejection",
    "safe_to_nominal_mode",
])
def test_reference_workflow_rejects_string_scenario_before_command_execution(monkeypatch, scenario_id):
    spacecraft = ReferenceSpacecraft()
    spacecraft.handle_command(SetOperatingModeCommand(target_mode=OperatingMode.SAFE))
    initial_state = spacecraft.read_state()
    initial_telemetry = spacecraft.read_telemetry()

    def unexpected_command(command):
        raise AssertionError("an invalid scenario argument must not execute a command")

    monkeypatch.setattr(spacecraft, "handle_command", unexpected_command)

    with pytest.raises(TypeError, match="scenario_id must be a ScenarioId member"):
        execute_verified_reference_workflow(
            spacecraft=spacecraft,
            execution_id=EXECUTION_ID,
            executed_at=EXECUTED_AT,
            scenario_id=scenario_id,
        )

    assert spacecraft.read_state() == initial_state
    assert spacecraft.read_telemetry() == initial_telemetry


def test_acknowledgement_error_does_not_build_a_verified_record(monkeypatch):
    error = RuntimeError("injected acknowledgement error")
    builder_called = False

    def fail_acknowledgement(*, accepted):
        assert accepted is True
        raise error

    def fail_if_called(**kwargs):
        nonlocal builder_called
        builder_called = True
        raise AssertionError(f"record builder called with {kwargs}")

    monkeypatch.setattr(
        "orbirig.reference_sut.Acknowledgement",
        fail_acknowledgement,
    )
    monkeypatch.setattr(
        "orbirig.execution.build_verified_execution_record",
        fail_if_called,
    )

    with pytest.raises(RuntimeError) as raised:
        execute_verified_reference_workflow(
            spacecraft=ReferenceSpacecraft(),
            execution_id=EXECUTION_ID,
            executed_at=EXECUTED_AT,
            scenario_id=ScenarioId.NOMINAL_TO_SAFE_MODE,
        )

    assert raised.value is error
    assert builder_called is False


@pytest.mark.parametrize(
    ("execution_id", "executed_at", "message"),
    [
        (
            "   ",
            EXECUTED_AT,
            "execution_id must not be empty or whitespace-only",
        ),
        (42, EXECUTED_AT, "execution_id must be a string"),
        ("clock-only", time(12, tzinfo=UTC), "executed_at must be a datetime"),
        ("before\ud800after", EXECUTED_AT, "surrogate code points"),
        ("before\udfffafter", EXECUTED_AT, "surrogate code points"),
        (
            EXECUTION_ID,
            datetime(
                2026,
                8,
                6,
                22,
                0,
                tzinfo=timezone(timedelta(hours=2)),
            ),
            "executed_at must be timezone-aware UTC",
        ),
    ],
    ids=[
        "blank-execution-id", "non-string-id", "time-without-date",
        "high-surrogate", "low-surrogate", "non-utc-execution-time",
    ],
)
def test_reference_workflow_rejects_invalid_metadata_before_state_mutation(
    monkeypatch,
    execution_id,
    executed_at,
    message,
):
    spacecraft = ReferenceSpacecraft()
    initial_state = spacecraft.read_state()

    def unexpected_command(command):
        pytest.fail("invalid metadata must prevent the reference command from running")

    monkeypatch.setattr(spacecraft, "handle_command", unexpected_command)

    with pytest.raises(InvalidExecutionMetadataError, match=message):
        execute_verified_reference_workflow(
            spacecraft=spacecraft,
            execution_id=execution_id,
            executed_at=executed_at,
        )

    assert spacecraft.read_state() == initial_state


def test_string_enum_ids_keep_their_text_in_records_and_continuity_checks():
    class Entry(StrEnum):
        FIRST = "  enter SAFE  "

    class Exit(str, Enum):
        SECOND = "return 🚀"

    spacecraft = ReferenceSpacecraft()
    first = execute_verified_reference_workflow(
        spacecraft=spacecraft, execution_id=Entry.FIRST, executed_at=EXECUTED_AT,
    )
    second = execute_verified_reference_workflow(
        spacecraft=spacecraft, execution_id=Exit.SECOND, executed_at=EXECUTED_AT,
        scenario_id=ScenarioId.SAFE_TO_NOMINAL_MODE,
    )

    document = json.loads(serialize_verified_execution_evidence(first))
    assert document["execution"]["execution_id"] == "  enter SAFE  "
    sequence = verify_execution_sequence([first, second])
    saved = serialize_verified_execution_sequence_evidence(sequence)
    reopened = deserialize_verified_execution_sequence_evidence(saved)
    assert [record.execution_id for record in reopened.records] == ["  enter SAFE  ", "return 🚀"]
    boundary, = reopened.continuity_results
    assert boundary.previous_execution_id == "  enter SAFE  "
    assert boundary.next_execution_id == "return 🚀"


def test_public_builder_verifies_inconsistent_observation_as_fail():
    record = _build_record(
        _observation(
            pre_mode=OperatingMode.SAFE,
            accepted=False,
            post_mode=OperatingMode.NOMINAL,
            telemetry_mode=OperatingMode.SAFE,
        ),
    )

    assert record.outcome is ExecutionOutcome.FAIL
    assert not any(
        result.passed
        for result in record.invariant_results
    )


def test_public_builder_does_not_accept_arbitrary_invariant_results():
    with pytest.raises(TypeError, match="invariant_results"):
        build_verified_execution_record(
            execution_id=EXECUTION_ID,
            executed_at=EXECUTED_AT,
            scenario_id=ScenarioId.NOMINAL_TO_SAFE_MODE,
            observation=_observation(
                accepted=False,
            ),
            invariant_results=(),  # pyright: ignore[reportCallIssue]
        )


def test_outcome_is_pass_only_when_all_invariants_pass():
    passing_record = _build_record(_observation())
    one_failure_record = _build_record(
        _observation(
            telemetry_mode=OperatingMode.NOMINAL,
        ),
    )
    several_failures_record = _build_record(
        _observation(
            pre_mode=OperatingMode.SAFE,
            accepted=False,
        ),
    )

    assert passing_record.outcome is ExecutionOutcome.PASS
    assert one_failure_record.outcome is ExecutionOutcome.FAIL
    assert several_failures_record.outcome is ExecutionOutcome.FAIL


def test_public_builder_preserves_invariant_order():
    record = _build_record(
        _observation(
            pre_mode=OperatingMode.SAFE,
            accepted=False,
        ),
    )

    assert tuple(
        result.invariant_id
        for result in record.invariant_results
    ) == (
        InvariantId.PRE_STATE_MATCHES_EXPECTED,
        InvariantId.ACKNOWLEDGEMENT_IS_ACCEPTED,
        InvariantId.POST_STATE_MATCHES_REQUESTED_MODE,
        InvariantId.TELEMETRY_MATCHES_POST_STATE,
    )


def test_fixed_inputs_produce_equal_records_and_json():
    first_record = execute_verified_reference_workflow(
        spacecraft=ReferenceSpacecraft(),
        execution_id=EXECUTION_ID,
        executed_at=EXECUTED_AT,
    )
    second_record = execute_verified_reference_workflow(
        spacecraft=ReferenceSpacecraft(),
        execution_id=EXECUTION_ID,
        executed_at=EXECUTED_AT,
    )

    assert first_record == second_record
    assert serialize_verified_execution_evidence(
        first_record,
    ) == serialize_verified_execution_evidence(
        second_record,
    )


def test_verified_evidence_parses_to_expected_document():
    record = execute_verified_reference_workflow(
        spacecraft=ReferenceSpacecraft(),
        execution_id=EXECUTION_ID,
        executed_at=EXECUTED_AT,
    )

    document = json.loads(
        serialize_verified_execution_evidence(record),
    )

    assert document == {
        "schema_version": 1,
        "execution": {
            "execution_id": "execution-0001",
            "scenario_id": "nominal_to_safe_mode",
            "executed_at": "2026-08-06T20:00:00Z",
        },
        "observation": {
            "command": {
                "command_type": "SET_OPERATING_MODE",
                "target_mode": "SAFE",
            },
            "pre_state": {
                "operating_mode": "NOMINAL",
            },
            "acknowledgement": {
                "accepted": True,
            },
            "post_state": {
                "operating_mode": "SAFE",
            },
            "telemetry": {
                "operating_mode": "SAFE",
            },
        },
        "invariant_results": [
            {
                "invariant_id": "pre_state_matches_expected",
                "passed": True,
                "expected": "NOMINAL",
                "actual": "NOMINAL",
            },
            {
                "invariant_id": "acknowledgement_is_accepted",
                "passed": True,
                "expected": True,
                "actual": True,
            },
            {
                "invariant_id": (
                    "post_state_matches_requested_mode"
                ),
                "passed": True,
                "expected": "SAFE",
                "actual": "SAFE",
            },
            {
                "invariant_id": "telemetry_matches_post_state",
                "passed": True,
                "expected": "SAFE",
                "actual": "SAFE",
            },
        ],
        "outcome": "PASS",
    }


def test_failing_evidence_contains_failed_invariant_and_outcome():
    document = _parsed_document(
        _observation(
            accepted=False,
            telemetry_mode=OperatingMode.NOMINAL,
        ),
    )

    assert document["outcome"] == "FAIL"

    failed_results = [
        result
        for result in document["invariant_results"]
        if not result["passed"]
    ]

    assert {
        "invariant_id": "acknowledgement_is_accepted",
        "passed": False,
        "expected": True,
        "actual": False,
    } in failed_results


def test_pass_and_fail_documents_have_equal_top_level_shape():
    passing_document = _parsed_document(_observation())
    failing_document = _parsed_document(
        _observation(
            accepted=False,
            telemetry_mode=OperatingMode.NOMINAL,
        ),
    )
    expected_keys = (
        "schema_version",
        "execution",
        "observation",
        "invariant_results",
        "outcome",
    )

    assert tuple(passing_document) == expected_keys
    assert tuple(failing_document) == expected_keys


def test_selected_scenario_identifier_is_preserved():
    accepted_record = _build_record(
        _observation(),
        scenario_id=ScenarioId.NOMINAL_TO_SAFE_MODE,
    )
    rejected_record = _build_record(
        _observation(
            accepted=False,
            post_mode=OperatingMode.NOMINAL,
            telemetry_mode=OperatingMode.NOMINAL,
            target_mode=OperatingMode.NOMINAL,
        ),
        scenario_id=ScenarioId.NOMINAL_TO_NOMINAL_REJECTION,
    )

    assert (
        accepted_record.scenario_id
        is ScenarioId.NOMINAL_TO_SAFE_MODE
    )
    assert (
        rejected_record.scenario_id
        is ScenarioId.NOMINAL_TO_NOMINAL_REJECTION
    )


@pytest.mark.parametrize(
    "executed_at",
    [
        datetime(2026, 8, 6, 20, 0),
        datetime(
            2026,
            8,
            6,
            20,
            0,
            tzinfo=timezone(timedelta(hours=2)),
        ),
    ],
    ids=["naive", "non-zero-offset"],
)
def test_verified_record_rejects_non_utc_execution_time(
    executed_at,
):
    with pytest.raises(
        ValueError,
        match="timezone-aware UTC",
    ):
        build_verified_execution_record(
            execution_id=EXECUTION_ID,
            executed_at=executed_at,
            scenario_id=ScenarioId.NOMINAL_TO_SAFE_MODE,
            observation=_observation(),
        )


@pytest.mark.parametrize(
    "execution_id",
    ["", "   "],
    ids=["empty", "whitespace-only"],
)
def test_verified_record_rejects_empty_execution_id(
    execution_id,
):
    with pytest.raises(
        ValueError,
        match="must not be empty or whitespace-only",
    ):
        build_verified_execution_record(
            execution_id=execution_id,
            executed_at=EXECUTED_AT,
            scenario_id=ScenarioId.NOMINAL_TO_SAFE_MODE,
            observation=_observation(),
        )


@pytest.mark.parametrize("execution_id", [
    "before\ud800after", "before\udbffafter", "before\udc00after", "before\udfffafter",
])
def test_public_builder_rejects_surrogate_execution_ids(execution_id):
    with pytest.raises(InvalidExecutionMetadataError, match="surrogate code points"):
        build_verified_execution_record(
            execution_id=execution_id,
            executed_at=EXECUTED_AT,
            scenario_id=ScenarioId.NOMINAL_TO_SAFE_MODE,
            observation=_observation(),
        )


@pytest.mark.parametrize("execution_id", [
    "  essai-e\u0301-🚀-𐐷  ", "\ud7ff", "\ue000", "\U00010000", "\U0010ffff",
])
def test_public_builder_preserves_unicode_execution_ids(execution_id):
    record = build_verified_execution_record(
        execution_id=execution_id,
        executed_at=EXECUTED_AT,
        scenario_id=ScenarioId.NOMINAL_TO_SAFE_MODE,
        observation=_observation(),
    )

    assert record.execution_id == execution_id
    assert record.outcome is ExecutionOutcome.PASS


@pytest.mark.parametrize(
    ("accepted", "expected_outcome"),
    [
        pytest.param(False, ExecutionOutcome.FAIL, id="fail-to-pass"),
        pytest.param(True, ExecutionOutcome.PASS, id="pass-to-fail"),
    ],
)
def test_verified_record_keeps_its_checks_when_the_caller_replaces_list_items(
    accepted, expected_outcome,
):
    original = _build_record(_observation(accepted=accepted))
    replacement = _build_record(_observation(accepted=not accepted))
    checks = list(original.invariant_results)
    record = replace(original, invariant_results=checks)

    checks[:] = replacement.invariant_results

    assert record.invariant_results == original.invariant_results
    assert record.outcome is expected_outcome
    assert serialize_verified_execution_evidence(record) == serialize_verified_execution_evidence(original)


def test_verified_record_rejects_empty_invariant_results():
    with pytest.raises(
        ValueError,
        match="invariant_results must not be empty",
    ):
        VerifiedExecutionRecord(
            execution_id=EXECUTION_ID,
            executed_at=EXECUTED_AT,
            scenario_id=ScenarioId.NOMINAL_TO_SAFE_MODE,
            observation=_observation(),
            invariant_results=(),
        )


def test_rejected_reference_workflow_builds_passing_record():
    record = execute_verified_reference_workflow(
        spacecraft=ReferenceSpacecraft(),
        execution_id=EXECUTION_ID,
        executed_at=EXECUTED_AT,
        scenario_id=ScenarioId.NOMINAL_TO_NOMINAL_REJECTION,
    )

    assert (
        record.scenario_id
        is ScenarioId.NOMINAL_TO_NOMINAL_REJECTION
    )
    assert record.outcome is ExecutionOutcome.PASS
    assert tuple(
        result.invariant_id
        for result in record.invariant_results
    ) == (
        InvariantId.PRE_STATE_MATCHES_EXPECTED,
        InvariantId.ACKNOWLEDGEMENT_IS_REJECTED,
        InvariantId.POST_STATE_MATCHES_PRE_STATE,
        InvariantId.TELEMETRY_MATCHES_POST_STATE,
    )
    assert all(
        result.passed
        for result in record.invariant_results
    )


def test_rejected_observation_with_state_mutation_fails_verification():
    record = _build_record(
        _observation(
            accepted=False,
            post_mode=OperatingMode.SAFE,
            telemetry_mode=OperatingMode.SAFE,
            target_mode=OperatingMode.NOMINAL,
        ),
        scenario_id=ScenarioId.NOMINAL_TO_NOMINAL_REJECTION,
    )

    assert record.outcome is ExecutionOutcome.FAIL
    assert tuple(
        result.invariant_id
        for result in record.invariant_results
        if not result.passed
    ) == (
        InvariantId.POST_STATE_MATCHES_PRE_STATE,
    )


def test_rejected_reference_evidence_is_deterministic():
    first_record = execute_verified_reference_workflow(
        spacecraft=ReferenceSpacecraft(),
        execution_id=EXECUTION_ID,
        executed_at=EXECUTED_AT,
        scenario_id=ScenarioId.NOMINAL_TO_NOMINAL_REJECTION,
    )
    second_record = execute_verified_reference_workflow(
        spacecraft=ReferenceSpacecraft(),
        execution_id=EXECUTION_ID,
        executed_at=EXECUTED_AT,
        scenario_id=ScenarioId.NOMINAL_TO_NOMINAL_REJECTION,
    )

    first_json = serialize_verified_execution_evidence(
        first_record,
    )
    second_json = serialize_verified_execution_evidence(
        second_record,
    )

    assert first_record == second_record
    assert first_json == second_json

    document = json.loads(first_json)

    assert document["schema_version"] == 1
    assert (
        document["execution"]["scenario_id"]
        == "nominal_to_nominal_rejection"
    )
    assert document["observation"]["acknowledgement"] == {
        "accepted": False,
    }
    assert document["observation"]["pre_state"] == {
        "operating_mode": "NOMINAL",
    }
    assert document["observation"]["post_state"] == {
        "operating_mode": "NOMINAL",
    }
    assert document["observation"]["telemetry"] == {
        "operating_mode": "NOMINAL",
    }
    assert document["outcome"] == "PASS"


def test_safe_to_nominal_sequence_builds_passing_record():
    spacecraft = ReferenceSpacecraft()

    nominal_to_safe = execute_verified_reference_workflow(
        spacecraft=spacecraft,
        execution_id="execution-prepare-safe",
        executed_at=EXECUTED_AT,
        scenario_id=ScenarioId.NOMINAL_TO_SAFE_MODE,
    )
    safe_to_nominal = execute_verified_reference_workflow(
        spacecraft=spacecraft,
        execution_id=EXECUTION_ID,
        executed_at=EXECUTED_AT,
        scenario_id=ScenarioId.SAFE_TO_NOMINAL_MODE,
    )

    assert nominal_to_safe.outcome is ExecutionOutcome.PASS
    assert (
        safe_to_nominal.scenario_id
        is ScenarioId.SAFE_TO_NOMINAL_MODE
    )
    assert safe_to_nominal.observation.pre_state.operating_mode is OperatingMode.SAFE
    assert safe_to_nominal.observation.acknowledgement.accepted is True
    assert safe_to_nominal.observation.post_state.operating_mode is OperatingMode.NOMINAL
    assert safe_to_nominal.observation.telemetry.operating_mode is OperatingMode.NOMINAL
    assert safe_to_nominal.outcome is ExecutionOutcome.PASS


def test_safe_to_nominal_expectation_is_not_reclassified_from_observation():
    record = _build_record(
        _observation(
            pre_mode=OperatingMode.NOMINAL,
            accepted=False,
            post_mode=OperatingMode.NOMINAL,
            telemetry_mode=OperatingMode.NOMINAL,
            target_mode=OperatingMode.NOMINAL,
        ),
        scenario_id=ScenarioId.SAFE_TO_NOMINAL_MODE,
    )

    assert record.scenario_id is ScenarioId.SAFE_TO_NOMINAL_MODE
    assert record.outcome is ExecutionOutcome.FAIL
    assert tuple(
        result.invariant_id
        for result in record.invariant_results
        if not result.passed
    ) == (
        InvariantId.PRE_STATE_MATCHES_EXPECTED,
        InvariantId.ACKNOWLEDGEMENT_IS_ACCEPTED,
    )


def test_builder_rejects_command_incompatible_with_selected_scenario():
    with pytest.raises(
        ValueError,
        match="command does not match the selected scenario",
    ):
        _build_record(
            _observation(
                target_mode=OperatingMode.SAFE,
            ),
            scenario_id=ScenarioId.SAFE_TO_NOMINAL_MODE,
        )


def test_safe_to_nominal_verified_evidence_is_deterministic():
    observation = _observation(
        pre_mode=OperatingMode.SAFE,
        accepted=True,
        post_mode=OperatingMode.NOMINAL,
        telemetry_mode=OperatingMode.NOMINAL,
        target_mode=OperatingMode.NOMINAL,
    )

    first_record = _build_record(
        observation,
        scenario_id=ScenarioId.SAFE_TO_NOMINAL_MODE,
    )
    second_record = _build_record(
        observation,
        scenario_id=ScenarioId.SAFE_TO_NOMINAL_MODE,
    )

    first_json = serialize_verified_execution_evidence(
        first_record,
    )
    second_json = serialize_verified_execution_evidence(
        second_record,
    )

    assert first_record == second_record
    assert first_json == second_json

    document = json.loads(first_json)

    assert document["schema_version"] == 1
    assert (
        document["execution"]["scenario_id"]
        == "safe_to_nominal_mode"
    )
    assert document["observation"]["pre_state"] == {
        "operating_mode": "SAFE",
    }
    assert document["observation"]["acknowledgement"] == {
        "accepted": True,
    }
    assert document["observation"]["post_state"] == {
        "operating_mode": "NOMINAL",
    }
    assert document["observation"]["telemetry"] == {
        "operating_mode": "NOMINAL",
    }
    assert document["outcome"] == "PASS"


def test_verified_record_rejects_command_incompatible_with_selected_scenario():
    valid_record = _build_record(
        _observation(),
        scenario_id=ScenarioId.NOMINAL_TO_SAFE_MODE,
    )

    with pytest.raises(
        ValueError,
        match="command does not match the selected scenario",
    ):
        VerifiedExecutionRecord(
            execution_id=EXECUTION_ID,
            executed_at=EXECUTED_AT,
            scenario_id=ScenarioId.SAFE_TO_NOMINAL_MODE,
            observation=_observation(
                target_mode=OperatingMode.SAFE,
            ),
            invariant_results=valid_record.invariant_results,
        )
