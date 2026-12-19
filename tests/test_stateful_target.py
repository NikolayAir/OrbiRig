"""Real subprocess commands against an independent, file-backed test target."""

import errno
import json
import os
import runpy
import subprocess
import sys
from datetime import UTC, datetime
from io import BytesIO, StringIO
from pathlib import Path
from textwrap import dedent
from types import SimpleNamespace

import pytest

import orbirig.execution as execution_module
from orbirig.evidence import (
    deserialize_verified_execution_evidence,
    deserialize_verified_execution_sequence_evidence,
    serialize_verified_execution_evidence,
    serialize_verified_execution_sequence_evidence,
)
from orbirig.execution import execute_verified_subprocess_workflow
from orbirig.models import ExecutionOutcome, InvariantId, OperatingMode, ScenarioId
from orbirig.subprocess_collection import ObservationCollectionError
from orbirig.verification import verify_execution_sequence

TARGET = Path(__file__).resolve().parents[1] / "examples/stateful_target.py"
EXECUTED_AT = datetime(2026, 11, 1, tzinfo=UTC)
SAFE_COMMAND = b'{"command_type":"SET_OPERATING_MODE","target_mode":"SAFE"}\n'


@pytest.mark.parametrize("use_alias", [False, True])
def test_hard_linked_state_is_rejected_without_side_effects(state_file, tmp_path, use_alias):
    alias = tmp_path / "alias.json"
    try:
        os.link(state_file, alias)
    except OSError:
        pytest.skip("hard links are unavailable on this file system")
    before = state_file.read_bytes()
    inode = state_file.stat().st_ino

    completed = _raw(alias if use_alias else state_file)

    assert completed.returncode == 2
    assert completed.stdout == b""
    assert b"hard link" in completed.stderr
    assert state_file.read_bytes() == alias.read_bytes() == before
    assert state_file.stat().st_ino == alias.stat().st_ino == inode
    assert set(tmp_path.iterdir()) == {state_file, alias}


@pytest.fixture
def state_file(tmp_path):
    path = tmp_path / "target-state.json"
    path.write_bytes(b'{ "operating_mode" : "NOMINAL" }\n')
    return path


@pytest.fixture
def two_state_files(state_file, tmp_path):
    # Exercise filenames with spaces and '=' in both --state-file forms.
    other = tmp_path / "other state=2.json"
    other.write_bytes(b'{"operating_mode":"NOMINAL"}\n')
    # An old modification time makes a premature touch visible even on file systems
    # with coarse timestamps.
    saved_at = datetime(2000, 1, 1, tzinfo=UTC).timestamp()
    for path in (state_file, other):
        os.utime(path, (saved_at, saved_at))
    return state_file, other


def _argv(state_file: Path, *, stale: bool = False, fail_after_commit: bool = False) -> list[str]:
    # Run the real target without project import paths or installed site packages.
    # It must handle commands using only Python's standard library.
    return [
        sys.executable, "-I", "-S", str(TARGET), "--state-file", str(state_file),
        *(["--stale-telemetry"] if stale else []),
        *(["--fail-after-commit"] if fail_after_commit else []),
    ]


def _execute(
    state_file: Path, scenario: ScenarioId, execution_id: str, *,
    stale: bool = False, fail_after_commit: bool = False,
):
    return execute_verified_subprocess_workflow(
        argv=_argv(state_file, stale=stale, fail_after_commit=fail_after_commit), timeout=5.0,
        execution_id=execution_id, executed_at=EXECUTED_AT, scenario_id=scenario,
    )


def _raw(state_file: Path, command: bytes = SAFE_COMMAND, *, fail_after_commit: bool = False):
    return subprocess.run(
        _argv(state_file, fail_after_commit=fail_after_commit),
        input=command, capture_output=True, timeout=5.0, check=False,
    )


@pytest.mark.parametrize(("arguments", "diagnostic"), [
    ([], b"the following arguments are required: --state-file"),
    (["--state-file"], b"argument --state-file: expected one argument"),
], ids=["missing-option", "missing-path"])
def test_missing_state_file_argument_is_rejected(state_file, arguments, diagnostic):
    before = state_file.read_bytes()

    completed = subprocess.run(
        [sys.executable, "-I", "-S", str(TARGET), *arguments],
        cwd=state_file.parent, input=SAFE_COMMAND, capture_output=True, timeout=5.0, check=False,
    )

    assert completed.returncode == 2, completed.stderr.decode("utf-8", errors="replace")
    assert completed.stdout == b""
    assert diagnostic in completed.stderr
    assert state_file.read_bytes() == before
    assert set(state_file.parent.iterdir()) == {state_file}


@pytest.mark.parametrize("option_count", [2, 3], ids=["two-options", "three-options"])
@pytest.mark.parametrize("same_path", [False, True], ids=["different-paths", "same-path"])
@pytest.mark.parametrize("first_equals", [False, True], ids=["first-separate", "first-equals"])
@pytest.mark.parametrize("second_equals", [False, True], ids=["second-separate", "second-equals"])
def test_repeated_state_file_options_preserve_both_files(
    two_state_files, option_count, same_path, first_equals, second_equals,
):
    first, other = two_state_files
    second = first if same_path else other
    first_args = [f"--state-file={first}"] if first_equals else ["--state-file", str(first)]
    second_args = [f"--state-file={second}"] if second_equals else ["--state-file", str(second)]
    arguments = first_args + second_args * (option_count - 1)
    before = tuple(path.read_bytes() for path in two_state_files)
    before_status = tuple(path.stat() for path in two_state_files)

    completed = subprocess.run(
        [sys.executable, "-I", "-S", str(TARGET), *arguments],
        input=SAFE_COMMAND, capture_output=True, timeout=5.0, check=False,
    )

    assert completed.returncode == 2
    assert completed.stdout == b""
    assert b"--state-file may only be specified once" in completed.stderr
    assert tuple(path.read_bytes() for path in two_state_files) == before
    assert set(first.parent.iterdir()) == set(two_state_files)
    # Identical bytes can conceal an atomic replacement or a change to the modification time.
    for path, original in zip(two_state_files, before_status, strict=True):
        status = path.stat()
        assert status.st_ino == original.st_ino, f"{path} was replaced"
        assert status.st_mtime_ns == original.st_mtime_ns, f"{path} modification time changed"


def test_repeated_option_takes_precedence_over_missing_state_files(tmp_path):
    completed = subprocess.run(
        [*_argv(tmp_path / "first.json"), "--state-file", str(tmp_path / "second.json")],
        input=SAFE_COMMAND, capture_output=True, timeout=5.0, check=False,
    )

    assert completed.returncode == 2
    assert completed.stdout == b""
    assert b"--state-file may only be specified once" in completed.stderr
    assert not any(tmp_path.iterdir())


@pytest.mark.parametrize("equals", [False, True], ids=["separate", "equals"])
def test_single_state_file_option_updates_only_the_selected_file(two_state_files, equals):
    first, other = two_state_files
    before = first.read_bytes()
    before_status = first.stat()
    arguments = [f"--state-file={other}"] if equals else ["--state-file", str(other)]

    completed = subprocess.run(
        [sys.executable, "-I", "-S", str(TARGET), *arguments],
        input=SAFE_COMMAND, capture_output=True, timeout=5.0, check=False,
    )

    assert completed.returncode == 0
    assert completed.stderr == b""
    assert json.loads(completed.stdout) == {
        "evidence_format_version": 1,
        "command": {"command_type": "SET_OPERATING_MODE", "target_mode": "SAFE"},
        "pre_state": {"operating_mode": "NOMINAL"},
        "acknowledgement": {"accepted": True},
        "post_state": {"operating_mode": "SAFE"},
        "telemetry": {"operating_mode": "SAFE"},
    }
    assert json.loads(other.read_bytes()) == {"operating_mode": "SAFE"}
    assert first.read_bytes() == before
    assert set(first.parent.iterdir()) == set(two_state_files)
    status = first.stat()
    assert status.st_ino == before_status.st_ino
    assert status.st_mtime_ns == before_status.st_mtime_ns


@pytest.mark.parametrize("option_count", [2, 3], ids=["two-options", "three-options"])
@pytest.mark.parametrize("same_path", [False, True], ids=["different-paths", "same-path"])
def test_repeated_state_file_options_are_rejected_before_input_or_state_access(
    two_state_files, option_count, same_path,
):
    first, other = two_state_files
    second = first if same_path else other
    repeated_args = [f"--state-file={second}"] * (option_count - 1)
    # Audit hooks last for the interpreter's lifetime. Keep the hook and stat
    # wrappers isolated in the child process.
    guarded_target = dedent("""\
        import os
        import runpy
        import sys
        from pathlib import Path

        target, first, other, action, *arguments = sys.argv[1:]

        def normalise_path(path):
            # Compare names without resolving them through the filesystem.
            return os.path.normcase(os.path.abspath(os.fsdecode(path)))

        state_files = {normalise_path(path) for path in (first, other)}

        def check_state_file_access(operation, path):
            if isinstance(path, (str, bytes, os.PathLike)):
                normalised = normalise_path(path)
                if normalised in state_files:
                    raise AssertionError(f"attempted {operation} on state file {normalised}")

        def check_file_open(event, args):
            if event == "open":
                check_state_file_access("open", args[0])

        def guard_stat(operation, original):
            def checked(path, *args, **kwargs):
                check_state_file_access(operation, path)
                return original(path, *args, **kwargs)
            return checked

        sys.addaudithook(check_file_open)
        # Metadata lookups do not emit an open audit event.
        os.stat = guard_stat("stat", os.stat)
        os.lstat = guard_stat("lstat", os.lstat)

        if action == "run":
            sys.argv = [target, *arguments]
            runpy.run_path(target, run_name="__main__")
        elif action == "open":
            with open(Path(arguments[0]), "rb"):
                pass
        elif action == "stat":
            os.stat(Path(arguments[0]))
        elif action == "lstat":
            os.lstat(Path(arguments[0]))
        else:
            raise ValueError(f"unknown control operation: {action}")
        """)
    argv = [
        sys.executable, "-I", "-S", "-c", guarded_target,
        str(TARGET), str(first), str(other),
    ]

    # Keep the write end open without sending a command. A premature read would block.
    read_fd, write_fd = os.pipe()
    with os.fdopen(read_fd, "rb") as stdin, os.fdopen(write_fd, "wb"):
        try:
            completed = subprocess.run(
                [
                    *argv, "run", "--state-file", str(first), "--fail-after-commit",
                    *repeated_args, "--stale-telemetry",
                ],
                stdin=stdin, capture_output=True, timeout=5.0, check=False,
            )
        except subprocess.TimeoutExpired:
            pytest.fail("the target did not reject repeated --state-file options while standard input was open")

    assert completed.returncode == 2, completed.stderr.decode("utf-8", errors="replace")
    assert completed.stdout == b""
    assert b"--state-file may only be specified once" in completed.stderr

    # A normal command calls lstat before opening the file, so check each guard directly.
    for state_file in two_state_files:
        for operation in ("open", "stat", "lstat"):
            control = subprocess.run(
                [*argv, operation, str(state_file)],
                stdin=subprocess.DEVNULL, capture_output=True, timeout=5.0, check=False,
            )
            assert control.returncode == 1, control.stderr.decode("utf-8", errors="replace")
            diagnostic = f"AssertionError: attempted {operation} on state file".encode("ascii")
            assert diagnostic in control.stderr


def test_separate_processes_preserve_state_and_produce_a_continuous_passing_sequence(state_file, allure_report):
    allure_report.describe("Independent targets", "Python target preserves state between commands")
    first = _execute(state_file, ScenarioId.NOMINAL_TO_SAFE_MODE, "to-safe")
    assert json.loads(state_file.read_bytes()) == {"operating_mode": "SAFE"}
    second = _execute(state_file, ScenarioId.SAFE_TO_NOMINAL_MODE, "to-nominal")
    sequence = verify_execution_sequence([first, second])
    saved = serialize_verified_execution_sequence_evidence(sequence)
    allure_report.attach_json("Verified Python command sequence", saved)

    assert json.loads(state_file.read_bytes()) == {"operating_mode": "NOMINAL"}

    # These expectations are written independently of the target's output.
    for record, expected in [(first, ("NOMINAL", True, "SAFE", "SAFE")),
                             (second, ("SAFE", True, "NOMINAL", "NOMINAL"))]:
        observation = record.observation
        assert (
            observation.pre_state.operating_mode,
            observation.acknowledgement.accepted,
            observation.post_state.operating_mode,
            observation.telemetry.operating_mode,
        ) == expected
        assert record.outcome is ExecutionOutcome.PASS
        assert tuple((result.expected, result.actual, result.passed) for result in record.invariant_results) == tuple(
            (value, value, True) for value in expected
        )

    assert sequence.records == (first, second)
    assert sequence.outcome is ExecutionOutcome.PASS
    assert len(sequence.continuity_results) == 1
    boundary = sequence.continuity_results[0]
    assert (boundary.previous_execution_id, boundary.next_execution_id) == ("to-safe", "to-nominal")
    assert boundary.expected_operating_mode is OperatingMode.SAFE
    assert boundary.observed_operating_mode is OperatingMode.SAFE
    assert boundary.passed is True
    assert deserialize_verified_execution_sequence_evidence(saved) == sequence


def test_round_trip_report_keeps_evidence_on_telemetry_mismatch(state_file, monkeypatch):
    execute = _execute

    def execute_with_stale_telemetry(state_file, scenario, execution_id):
        return execute(state_file, scenario, execution_id, stale=scenario is ScenarioId.NOMINAL_TO_SAFE_MODE)

    monkeypatch.setattr(sys.modules[__name__], "_execute", execute_with_stale_telemetry)
    attachments: dict[str, str] = {}
    report = SimpleNamespace(describe=lambda *_: None, attach_json=attachments.__setitem__)

    with pytest.raises(AssertionError):
        test_separate_processes_preserve_state_and_produce_a_continuous_passing_sequence(state_file, report)

    assert set(attachments) == {"Verified Python command sequence"}
    sequence = deserialize_verified_execution_sequence_evidence(attachments["Verified Python command sequence"])
    assert sequence.outcome is ExecutionOutcome.FAIL
    first, second = sequence.records
    assert first.outcome is ExecutionOutcome.FAIL
    assert second.outcome is ExecutionOutcome.PASS
    assert [check.invariant_id for check in first.invariant_results if not check.passed] == [
        InvariantId.TELEMETRY_MATCHES_POST_STATE,
    ]
    assert sequence.continuity_results[0].passed is True


@pytest.mark.parametrize("stale", [False, True])
@pytest.mark.parametrize("fail_after_commit", [False, True])
def test_expected_rejection_passes_without_rewriting_state(state_file, stale, fail_after_commit):
    before = state_file.read_bytes()
    record = _execute(
        state_file, ScenarioId.NOMINAL_TO_NOMINAL_REJECTION, "reject-no-change",
        stale=stale, fail_after_commit=fail_after_commit,
    )

    assert record.observation.command.target_mode is OperatingMode.NOMINAL
    assert record.observation.pre_state.operating_mode is OperatingMode.NOMINAL
    assert record.observation.acknowledgement.accepted is False
    assert record.observation.post_state.operating_mode is OperatingMode.NOMINAL
    assert record.observation.telemetry.operating_mode is OperatingMode.NOMINAL
    assert record.outcome is ExecutionOutcome.PASS
    assert all(result.passed for result in record.invariant_results)
    assert state_file.read_bytes() == before


@pytest.mark.parametrize(("initial", "command", "committed"), [
    ("NOMINAL", SAFE_COMMAND, "SAFE"),
    ("SAFE", b'{"command_type":"SET_OPERATING_MODE","target_mode":"NOMINAL"}\n', "NOMINAL"),
])
def test_post_commit_failure_returns_no_observation_but_preserves_the_new_mode(
    state_file, initial, command, committed,
):
    state_file.write_text(json.dumps({"operating_mode": initial}), encoding="utf-8")
    completed = _raw(state_file, command, fail_after_commit=True)

    assert completed.returncode == 3
    assert completed.stdout == b""
    assert completed.stderr.decode("utf-8").splitlines() == [
        "stateful target: simulated response failure after state commit",
    ]
    assert json.loads(state_file.read_bytes()) == {"operating_mode": committed}
    assert list(state_file.parent.iterdir()) == [state_file]


@pytest.mark.parametrize(("mode", "command"), [
    ("NOMINAL", b'{"command_type":"SET_OPERATING_MODE","target_mode":"NOMINAL"}\n'),
    ("SAFE", SAFE_COMMAND),
])
def test_fail_after_commit_is_ignored_on_rejection_without_a_failure_diagnostic(state_file, mode, command):
    state_file.write_bytes(f'{{ "operating_mode" : "{mode}" }}\n'.encode("utf-8"))
    before = state_file.read_bytes()
    completed = _raw(state_file, command, fail_after_commit=True)

    assert completed.returncode == 0
    assert completed.stderr == b""
    assert json.loads(completed.stdout) == {
        "evidence_format_version": 1,
        "command": {"command_type": "SET_OPERATING_MODE", "target_mode": mode},
        "pre_state": {"operating_mode": mode},
        "acknowledgement": {"accepted": False},
        "post_state": {"operating_mode": mode},
        "telemetry": {"operating_mode": mode},
    }
    assert state_file.read_bytes() == before


@pytest.mark.parametrize("stale", [False, True])
@pytest.mark.parametrize(("initial", "scenario", "following", "committed"), [
    ("NOMINAL", ScenarioId.NOMINAL_TO_SAFE_MODE, ScenarioId.SAFE_TO_NOMINAL_MODE, "SAFE"),
    ("SAFE", ScenarioId.SAFE_TO_NOMINAL_MODE, ScenarioId.NOMINAL_TO_SAFE_MODE, "NOMINAL"),
])
def test_post_commit_collection_error_builds_no_record_and_the_next_process_passes(
    state_file, monkeypatch, stale, initial, scenario, following, committed,
):
    state_file.write_text(json.dumps({"operating_mode": initial}), encoding="utf-8")

    def unexpected_record(**kwargs):
        raise AssertionError("a response failure must not produce a PASS or FAIL record")

    with monkeypatch.context() as verification:
        verification.setattr(execution_module, "build_verified_execution_record", unexpected_record)
        with pytest.raises(ObservationCollectionError, match="exited with status 3"):
            _execute(
                state_file, scenario, "response-failure",
                stale=stale, fail_after_commit=True,
            )
    assert json.loads(state_file.read_bytes()) == {"operating_mode": committed}

    record = _execute(state_file, following, "after-response-failure")
    observation = record.observation
    assert (
        observation.pre_state.operating_mode, observation.acknowledgement.accepted,
        observation.post_state.operating_mode, observation.telemetry.operating_mode,
    ) == (committed, True, initial, initial)
    assert record.outcome is ExecutionOutcome.PASS
    assert tuple((result.expected, result.actual, result.passed) for result in record.invariant_results) == (
        (committed, committed, True), (True, True, True),
        (initial, initial, True), (initial, initial, True),
    )
    assert json.loads(state_file.read_bytes()) == {"operating_mode": initial}


@pytest.mark.parametrize(("initial", "scenario", "following", "expected", "actual"), [
    ("NOMINAL", ScenarioId.NOMINAL_TO_SAFE_MODE, ScenarioId.SAFE_TO_NOMINAL_MODE, OperatingMode.SAFE, OperatingMode.NOMINAL),
    ("SAFE", ScenarioId.SAFE_TO_NOMINAL_MODE, ScenarioId.NOMINAL_TO_SAFE_MODE, OperatingMode.NOMINAL, OperatingMode.SAFE),
])
def test_stale_telemetry_fails_but_the_next_process_sees_committed_state(
    state_file, initial, scenario, following, expected, actual,
):
    state_file.write_text(json.dumps({"operating_mode": initial}), encoding="utf-8")
    failed = _execute(state_file, scenario, "stale-telemetry", stale=True)

    assert failed.outcome is ExecutionOutcome.FAIL
    assert failed.observation.acknowledgement.accepted is True
    assert failed.observation.post_state.operating_mode is expected
    assert failed.observation.telemetry.operating_mode is actual
    assert tuple(result.passed for result in failed.invariant_results) == (True, True, True, False)
    check = failed.invariant_results[3]
    assert check.invariant_id is InvariantId.TELEMETRY_MATCHES_POST_STATE
    assert check.expected is expected
    assert check.actual is actual
    assert json.loads(state_file.read_bytes()) == {"operating_mode": expected}
    assert deserialize_verified_execution_evidence(serialize_verified_execution_evidence(failed)) == failed

    following_record = _execute(state_file, following, "after-fault")
    assert following_record.observation.pre_state.operating_mode is expected
    assert following_record.outcome is ExecutionOutcome.PASS
    assert json.loads(state_file.read_bytes()) == {"operating_mode": actual}
    sequence = verify_execution_sequence([failed, following_record])
    assert sequence.continuity_results[0].passed is True
    assert sequence.outcome is ExecutionOutcome.FAIL
    assert deserialize_verified_execution_sequence_evidence(
        serialize_verified_execution_sequence_evidence(sequence),
    ) == sequence


def test_valid_state_differing_from_the_selected_scenario_is_verified_instead_of_reset(state_file):
    before = b'{ "operating_mode" : "SAFE" }\n'
    state_file.write_bytes(before)
    record = _execute(state_file, ScenarioId.NOMINAL_TO_SAFE_MODE, "unexpected-pre-state")

    assert record.observation.pre_state.operating_mode is OperatingMode.SAFE
    assert record.observation.acknowledgement.accepted is False
    assert record.observation.post_state.operating_mode is OperatingMode.SAFE
    assert tuple(result.passed for result in record.invariant_results) == (False, False, True, True)
    assert record.outcome is ExecutionOutcome.FAIL
    assert state_file.read_bytes() == before


def test_target_parses_commands_rather_than_matching_a_fixed_byte_string(state_file):
    completed = _raw(state_file, b' {\n "target_mode": "SAFE", "command_type": "SET_OPERATING_MODE"\n}\n')
    assert completed.returncode == 0
    assert completed.stderr == b""
    assert json.loads(completed.stdout) == {
        "evidence_format_version": 1,
        "command": {"command_type": "SET_OPERATING_MODE", "target_mode": "SAFE"},
        "pre_state": {"operating_mode": "NOMINAL"},
        "acknowledgement": {"accepted": True},
        "post_state": {"operating_mode": "SAFE"},
        "telemetry": {"operating_mode": "SAFE"},
    }
    assert json.loads(state_file.read_bytes()) == {"operating_mode": "SAFE"}


def test_separate_state_files_do_not_share_state(state_file, tmp_path):
    other = tmp_path / "other-state.json"
    other.write_bytes(state_file.read_bytes())
    _execute(state_file, ScenarioId.NOMINAL_TO_SAFE_MODE, "first-target")
    record = _execute(other, ScenarioId.NOMINAL_TO_NOMINAL_REJECTION, "second-target")

    assert record.outcome is ExecutionOutcome.PASS
    assert json.loads(other.read_bytes()) == {"operating_mode": "NOMINAL"}
    assert json.loads(state_file.read_bytes()) == {"operating_mode": "SAFE"}


def test_fresh_stateful_runs_produce_identical_verified_sequence_evidence(tmp_path):
    # Scenarios, reported values and outcomes are specified without consulting the target.
    # Observation tuples are (pre-mode, accepted, post-mode, telemetry-mode).
    steps = (
        (ScenarioId.NOMINAL_TO_NOMINAL_REJECTION, "reject-no-change", False,
         ("NOMINAL", False, "NOMINAL", "NOMINAL"), "PASS"),
        (ScenarioId.NOMINAL_TO_SAFE_MODE, "to-safe", False,
         ("NOMINAL", True, "SAFE", "SAFE"), "PASS"),
        (ScenarioId.SAFE_TO_NOMINAL_MODE, "to-nominal", False,
         ("SAFE", True, "NOMINAL", "NOMINAL"), "PASS"),
        (ScenarioId.NOMINAL_TO_SAFE_MODE, "stale-telemetry", True,
         ("NOMINAL", True, "SAFE", "NOMINAL"), "FAIL"),
        (ScenarioId.SAFE_TO_NOMINAL_MODE, "after-fault", False,
         ("SAFE", True, "NOMINAL", "NOMINAL"), "PASS"),
    )
    expected_continuity = (
        ("reject-no-change", "to-safe", "NOMINAL", "NOMINAL", True),
        ("to-safe", "to-nominal", "SAFE", "SAFE", True),
        ("to-nominal", "stale-telemetry", "NOMINAL", "NOMINAL", True),
        ("stale-telemetry", "after-fault", "SAFE", "SAFE", True),
    )
    serialized_runs = []
    for filename in ("first-state.json", "second-state.json"):
        state_file = tmp_path / filename
        state_file.write_bytes(b'{ "operating_mode" : "NOMINAL" }\n')
        records = []
        for scenario, execution_id, stale, expected, outcome in steps:
            before = state_file.read_bytes()
            record = _execute(state_file, scenario, execution_id, stale=stale)
            assert (record.execution_id, record.executed_at, record.scenario_id) == (
                execution_id, EXECUTED_AT, scenario,
            )
            observation = record.observation
            assert (observation.command.command_type, observation.command.target_mode) == (
                "SET_OPERATING_MODE", expected[2],
            )
            assert (
                observation.pre_state.operating_mode, observation.acknowledgement.accepted,
                observation.post_state.operating_mode, observation.telemetry.operating_mode,
            ) == expected
            assert json.loads(state_file.read_bytes()) == {"operating_mode": expected[2]}
            if scenario is ScenarioId.NOMINAL_TO_NOMINAL_REJECTION:
                assert state_file.read_bytes() == before
            expected_values = (expected[0], expected[1], expected[2], expected[2])
            assert tuple((result.expected, result.actual, result.passed) for result in record.invariant_results) == tuple(
                (wanted, reported, wanted == reported)
                for wanted, reported in zip(expected_values, expected, strict=True)
            )
            assert record.outcome == outcome
            records.append(record)

        sequence = verify_execution_sequence(records)
        assert sequence.records == tuple(records)
        assert sequence.outcome is ExecutionOutcome.FAIL
        assert tuple(
            (check.previous_execution_id, check.next_execution_id,
             check.expected_operating_mode, check.observed_operating_mode, check.passed)
            for check in sequence.continuity_results
        ) == expected_continuity
        serialized = serialize_verified_execution_sequence_evidence(sequence)
        assert deserialize_verified_execution_sequence_evidence(serialized) == sequence
        serialized_runs.append(serialized)

    assert serialized_runs[0] == serialized_runs[1]


def test_valid_long_state_filename_does_not_overflow_the_temporary_filename(tmp_path):
    state_file = tmp_path / ("s" * 245 + ".json")
    try:
        state_file.write_bytes(b'{"operating_mode":"NOMINAL"}\n')
    except OSError as exc:
        if exc.errno == errno.ENAMETOOLONG or getattr(exc, "winerror", None) == 206:
            pytest.skip("the file system does not support this state filename length")
        raise

    # The state filename itself is valid. Extending it with a temporary suffix
    # must not make an otherwise supported command fail during persistence.
    record = _execute(state_file, ScenarioId.NOMINAL_TO_SAFE_MODE, "long-state-filename")

    assert record.outcome is ExecutionOutcome.PASS
    assert json.loads(state_file.read_bytes()) == {"operating_mode": "SAFE"}
    assert list(tmp_path.iterdir()) == [state_file]


@pytest.mark.parametrize("command", [
    b"", b"{", b"[]", b"{}", SAFE_COMMAND + SAFE_COMMAND,
    b'{"command_type":"RESET","target_mode":"SAFE"}',
    b'{"command_type":"SET_OPERATING_MODE","target_mode":"UNKNOWN"}',
    b'{"command_type":"SET_OPERATING_MODE","target_mode":true}',
    b'{"command_type":"SET_OPERATING_MODE","target_mode":"SAFE","extra":1}',
    b'{"command_type":"SET_OPERATING_MODE","target_mode":"NOMINAL","target_mode":"SAFE"}',
    b'{"command_type":"SET_OPERATING_MODE","target_mode":"NOMINAL","target_\\u006dode":"SAFE"}',
    b"\xff",
])
@pytest.mark.parametrize("fail_after_commit", [False, True])
def test_invalid_command_produces_no_observation_and_preserves_state(state_file, command, fail_after_commit):
    # Use SAFE so an erroneous reset to the initial NOMINAL mode is detected too.
    state_file.write_bytes(b'{ "operating_mode" : "SAFE" }\n')
    before = state_file.read_bytes()
    completed = _raw(state_file, command, fail_after_commit=fail_after_commit)

    assert completed.returncode == 2
    assert completed.stdout == b""
    assert b"stateful target:" in completed.stderr
    assert b"after state commit" not in completed.stderr
    assert state_file.read_bytes() == before


@pytest.mark.parametrize("data", [
    b"", b"{", b"[]", b"{}", b'{"operating_mode":"UNKNOWN"}',
    b'{"operating_mode":true}', b'{"operating_mode":"NOMINAL","extra":1}',
    b'{"operating_mode":"SAFE","operating_mode":"NOMINAL"}',
    b'{"operating_mode":"SAFE","operating_\\u006dode":"NOMINAL"}', b"\xff",
])
@pytest.mark.parametrize("fail_after_commit", [False, True])
def test_corrupt_state_is_not_repaired_and_cannot_produce_a_verified_record(
    state_file, data, monkeypatch, fail_after_commit,
):
    state_file.write_bytes(data)
    completed = _raw(state_file, fail_after_commit=fail_after_commit)
    assert completed.returncode == 2
    assert completed.stdout == b""
    assert b"stored" in completed.stderr
    assert b"after state commit" not in completed.stderr

    def unexpected_record(**kwargs):
        raise AssertionError("a target error must not produce a PASS or FAIL record")

    monkeypatch.setattr(execution_module, "build_verified_execution_record", unexpected_record)
    with pytest.raises(ObservationCollectionError, match="exited with status 2"):
        _execute(
            state_file, ScenarioId.NOMINAL_TO_SAFE_MODE, "corrupt-state",
            fail_after_commit=fail_after_commit,
        )
    assert state_file.read_bytes() == data


def test_missing_state_is_an_error_instead_of_implicit_initialisation(tmp_path):
    missing = tmp_path / "missing.json"
    with pytest.raises(ObservationCollectionError, match="exited with status 2"):
        _execute(missing, ScenarioId.NOMINAL_TO_SAFE_MODE, "missing-state")
    assert not missing.exists()


def test_linked_state_file_is_rejected_without_replacing_the_link(state_file, tmp_path):
    link = tmp_path / "linked-state.json"
    try:
        link.symlink_to(state_file)
    except OSError:
        pytest.skip("symbolic links are unavailable")
    before = state_file.read_bytes()

    completed = _raw(link)

    assert completed.returncode == 2
    assert completed.stdout == b""
    assert b"regular file" in completed.stderr
    assert link.is_symlink()
    assert state_file.read_bytes() == before


def test_directory_state_path_is_rejected(tmp_path):
    completed = _raw(tmp_path)

    assert completed.returncode == 2
    assert completed.stdout == b""
    assert b"regular file" in completed.stderr


@pytest.mark.parametrize("stage", ["write", "replace"])
@pytest.mark.parametrize("fail_after_commit", [False, True])
def test_failed_state_commit_preserves_state_and_returns_no_observation(
    state_file, monkeypatch, stage, fail_after_commit,
):
    target = runpy.run_path(str(TARGET))
    before = state_file.read_bytes()

    if stage == "replace":
        def fail_replace(*args):
            raise OSError("simulated replacement error")
        monkeypatch.setattr(target["os"], "replace", fail_replace)
    else:
        create = target["tempfile"].NamedTemporaryFile

        def create_with_failed_write(*args, **kwargs):
            stream = create(*args, **kwargs)
            write = stream.write

            def fail_write(text):
                write(text[:5])
                raise OSError("simulated write error")

            stream.write = fail_write
            return stream

        monkeypatch.setattr(target["tempfile"], "NamedTemporaryFile", create_with_failed_write)

    with pytest.raises(OSError, match="simulated"):
        target["_save_mode"](state_file, "SAFE")

    # Also call main: a failed state write must return code 2 and explain the
    # error on stderr, without printing an observation on stdout.
    stdout = SimpleNamespace(buffer=BytesIO())
    stderr = StringIO()
    with monkeypatch.context() as process:
        process.setattr(sys, "argv", _argv(state_file, fail_after_commit=fail_after_commit)[3:])
        process.setattr(sys, "stdin", SimpleNamespace(buffer=BytesIO(SAFE_COMMAND)))
        process.setattr(sys, "stdout", stdout)
        process.setattr(sys, "stderr", stderr)
        status = target["main"]()

    assert status == 2
    assert stdout.buffer.getvalue() == b""
    assert "stateful target: simulated" in stderr.getvalue()
    assert "after state commit" not in stderr.getvalue()
    assert state_file.read_bytes() == before
    assert list(state_file.parent.iterdir()) == [state_file]
