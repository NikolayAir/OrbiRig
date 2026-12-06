"""Argument, history and exit-status rules of the optional Allure runner."""

import importlib.util
import json
import shutil
import subprocess
from pathlib import Path

import pytest

CHECKOUT = Path(__file__).resolve().parents[1]
_SPEC = importlib.util.spec_from_file_location("run_allure", CHECKOUT / "scripts/run_allure.py")
assert _SPEC is not None and _SPEC.loader is not None
runner = importlib.util.module_from_spec(_SPEC)
_SPEC.loader.exec_module(runner)

ENVIRONMENT = {"Python": "3.12.0", "Selection SHA-256": "0" * 64}


@pytest.mark.parametrize(("argv", "expected"), [
    ([], (None, [])),
    (["--", "-k", "simulation"], (None, ["-k", "simulation"])),
    (["--previous-run", "run-abc", "--", "tests/test_simulation.py"], ("run-abc", ["tests/test_simulation.py"])),
])
def test_runner_passes_pytest_arguments_after_the_separator(argv, expected) -> None:
    assert runner.parse_arguments(argv) == expected


@pytest.mark.parametrize("argv", [
    ["--", "--alluredir=other"],
    ["--", "--clean-alluredir"],
    ["--", "tests", "--", "more"],
])
def test_runner_keeps_control_of_the_result_directory(argv, capsys) -> None:
    with pytest.raises(SystemExit) as exit_info:
        runner.parse_arguments(argv)
    assert exit_info.value.code == 2
    assert "manages the Allure result directory" in capsys.readouterr().err


def _previous_run(root: Path, environment: dict[str, str], *, history: bool = True) -> None:
    run = root / "run-previous"
    run.mkdir(parents=True)
    (run / "launch.json").write_text(json.dumps(environment), encoding="utf-8")
    if history:
        (run / "history.jsonl").write_text("{}\n", encoding="utf-8")
        (run / "report").mkdir()
        (run / "report" / "index.html").write_text("report", encoding="utf-8")


def test_history_requires_a_comparable_completed_run(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(runner, "REPORT_ROOT", tmp_path)
    _previous_run(tmp_path, ENVIRONMENT)
    assert runner.previous_history("run-previous", ENVIRONMENT) == tmp_path / "run-previous" / "history.jsonl"
    for name in ("previous", "../run-previous", "run-previous/launch.json"):
        with pytest.raises(ValueError, match="name of a previous run"):
            runner.previous_history(name, ENVIRONMENT)
    with pytest.raises(ValueError, match="different environment"):
        runner.previous_history("run-previous", {**ENVIRONMENT, "Python": "3.13.0"})
    (tmp_path / "run-previous" / "history.jsonl").unlink()
    with pytest.raises(ValueError, match="no completed Allure history"):
        runner.previous_history("run-previous", ENVIRONMENT)


def test_local_host_and_thread_labels_are_removed(tmp_path: Path) -> None:
    result = tmp_path / "a-result.json"
    result.write_text(json.dumps({"labels": [
        {"name": "host", "value": "laptop"}, {"name": "thread", "value": "1"}, {"name": "suite", "value": "OrbiRig"},
    ]}), encoding="utf-8")
    runner.prepare_report_results(tmp_path)
    assert json.loads(result.read_text(encoding="utf-8"))["labels"] == [{"name": "suite", "value": "OrbiRig"}]


def test_report_results_preserve_distinct_pytest_cases(tmp_path: Path) -> None:
    payload_parameter = {"name": "payload", "value": "<class 'bytes'>"}
    for history_id in ("first", "second"):
        (tmp_path / f"{history_id}-result.json").write_text(json.dumps({
            "labels": [], "historyId": history_id, "parameters": [payload_parameter],
        }), encoding="utf-8")

    runner.prepare_report_results(tmp_path)

    for history_id in ("first", "second"):
        result = json.loads((tmp_path / f"{history_id}-result.json").read_text(encoding="utf-8"))
        assert result["parameters"] == [
            payload_parameter, {"name": "pytest history ID", "value": history_id, "mode": "hidden"},
        ]


def test_unusable_report_directory_is_a_preparation_error(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str],
) -> None:
    report_root = tmp_path / "allure"
    report_root.write_text("existing file", encoding="utf-8")
    monkeypatch.setattr(runner, "REPORT_ROOT", report_root)
    monkeypatch.setattr(runner, "inspect_launch", lambda *_: runner.Launch(ENVIRONMENT, None, "abc123", False))

    assert runner.main([]) == 2
    assert "Cannot prepare an Allure run" in capsys.readouterr().err
    assert report_root.read_text(encoding="utf-8") == "existing file"


@pytest.mark.parametrize(("pytest_code", "generator_code", "writes_report", "expected"), [
    (0, 0, True, 0),
    (1, 0, True, 1),
    (1, 1, False, 1),
    (0, 0, False, 2),
    (0, 1, True, 2),
])
def test_report_is_generated_for_failed_tests_and_pytest_status_is_kept(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, pytest_code: int,
    generator_code: int, writes_report: bool, expected: int,
) -> None:
    report_root = tmp_path / "Allure reports"
    allure_cli = tmp_path / "Allure tools" / "node_modules" / "allure" / "cli.js"
    monkeypatch.setattr(runner, "REPORT_ROOT", report_root)
    monkeypatch.setattr(runner, "ALLURE_CLI", allure_cli)
    previous_history = tmp_path / "previous.jsonl"
    previous_history.write_text("{}\n", encoding="utf-8")
    monkeypatch.setattr(
        runner, "inspect_launch", lambda *_: runner.Launch(ENVIRONMENT, previous_history, "abc123", False),
    )
    calls: list[str] = []

    def fake_run(command: list[str], **options: object) -> subprocess.CompletedProcess[bytes]:
        if command[0] == "node":
            calls.append("report")
            (run,) = report_root.glob("run-*")
            config_file = run / "allurerc.json"
            assert command == ["node", str(allure_cli), "generate", str(run / "results"), "--config", str(config_file)]
            assert options["cwd"] == runner.ROOT
            assert not options.get("shell")
            config = json.loads(config_file.read_text(encoding="utf-8"))
            history = Path(config["historyPath"])
            assert history.read_text(encoding="utf-8") == "{}\n"
            properties = (run / "results" / "environment.properties").read_text(encoding="utf-8")
            assert "Revision=abc123\n" in properties
            assert "Scope=Pytest with explicit options\n" in properties
            if writes_report:
                Path(config["output"]).mkdir(parents=True)
                (Path(config["output"]) / "index.html").write_text("report", encoding="utf-8")
                history.write_text('{"new": true}\n', encoding="utf-8")
            return subprocess.CompletedProcess(command, generator_code)
        calls.append("pytest")
        (run,) = report_root.glob("run-*")
        results = run / "results"
        # The Allure adapter can clear the results directory before collection.
        shutil.rmtree(results)
        results.mkdir()
        return subprocess.CompletedProcess(command, pytest_code)

    monkeypatch.setattr(runner.subprocess, "run", fake_run)
    assert runner.main(["--", "tests/test_simulation.py"]) == expected
    assert calls == ["pytest", "report"]
    (run,) = report_root.glob("run-*")
    assert json.loads((run / "launch.json").read_text(encoding="utf-8")) == ENVIRONMENT
    if writes_report and generator_code == 0:
        history = runner.previous_history(run.name, ENVIRONMENT)
        assert history.read_text(encoding="utf-8") == '{"new": true}\n'
    else:
        with pytest.raises(ValueError, match="no completed Allure history"):
            runner.previous_history(run.name, ENVIRONMENT)
