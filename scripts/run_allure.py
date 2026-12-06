"""Run pytest and generate a local Allure report in an isolated directory."""

import argparse
import hashlib
import json
import os
import platform
import shutil
import subprocess
import sys
import tempfile
import tomllib
from dataclasses import dataclass
from importlib.metadata import PackageNotFoundError, version
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
REPORT_ROOT = ROOT / "build" / "allure"
ALLURE_CLI = ROOT / "scripts" / "allure" / "node_modules" / "allure" / "cli.js"
ENVIRONMENT_PROPERTIES = "environment.properties"
PENDING_HISTORY = "pending-history.jsonl"


def read_command(*command: str) -> str:
    return subprocess.run(command, cwd=ROOT, capture_output=True, check=True, text=True).stdout.strip()


def launch_environment(pytest_args: list[str], env: dict[str, str]) -> dict[str, str]:
    with (ROOT / "pyproject.toml").open("rb") as project_file:
        pytest_config = tomllib.load(project_file)["tool"]["pytest"]["ini_options"]
    selection = json.dumps(
        [pytest_args, pytest_config, env.get("PYTEST_ADDOPTS", ""), env.get("PYTEST_DISABLE_PLUGIN_AUTOLOAD", "")],
        sort_keys=True,
    )
    return {
        "Python": platform.python_version(),
        "OS": f"{platform.system()} {platform.release()} ({platform.machine()})",
        "Node.js": read_command("node", "--version"),
        "pytest": version("pytest"),
        "allure-pytest": version("allure-pytest"),
        ".NET SDK": read_command("dotnet", "--version") if env.get("ORBIRIG_TEST_DOTNET") == "1" else "disabled",
        "Selection SHA-256": hashlib.sha256(selection.encode()).hexdigest(),
    }


def previous_history(name: str, environment: dict[str, str]) -> Path:
    if Path(name).name != name or not name.startswith("run-"):
        raise ValueError("Give the name of a previous run directory in build/allure.")
    previous = REPORT_ROOT / name
    if json.loads((previous / "launch.json").read_text(encoding="utf-8")) != environment:
        raise ValueError("The previous run used a different environment or pytest selection.")
    history = previous / "history.jsonl"
    if not history.is_file() or not (previous / "report" / "index.html").is_file():
        raise ValueError("The previous run has no completed Allure history.")
    return history


def prepare_report_results(results: Path) -> None:
    """Keep pytest's case identity and remove machine-specific labels."""
    for result_file in results.glob("*-result.json"):
        result = json.loads(result_file.read_text(encoding="utf-8"))
        result["labels"] = [label for label in result["labels"] if label["name"] not in {"host", "thread"}]
        # Allure Report groups retries by displayed parameters. Distinct
        # pytest inputs, such as byte strings, can share a display value.
        parameters = result.get("parameters", [])
        history_id = result.get("historyId")
        if parameters and history_id:
            parameters.append({"name": "pytest history ID", "value": history_id, "mode": "hidden"})
        result_file.write_text(json.dumps(result, ensure_ascii=False) + "\n", encoding="utf-8")


def _manages_results(item: str) -> bool:
    return item.split("=")[0] in {"--alluredir", "--clean-alluredir"}


def parse_arguments(argv: list[str] | None = None) -> tuple[str | None, list[str]]:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--previous-run", help="name of a comparable run in build/allure")
    parser.add_argument("pytest_args", nargs=argparse.REMAINDER, help="pytest arguments after --")
    args = parser.parse_args(argv)
    pytest_args = args.pytest_args[1:] if args.pytest_args[:1] == ["--"] else args.pytest_args
    if "--" in pytest_args or any(_manages_results(item) for item in pytest_args):
        parser.error("The runner manages the Allure result directory. Pass pytest selectors and test options after --.")
    return args.previous_run, pytest_args


@dataclass(frozen=True)
class Launch:
    environment: dict[str, str]
    history: Path | None
    revision: str
    modified: bool


def inspect_launch(previous_run: str | None, pytest_args: list[str], env: dict[str, str]) -> Launch:
    environment = launch_environment(pytest_args, env)
    return Launch(
        environment,
        previous_history(previous_run, environment) if previous_run else None,
        read_command("git", "rev-parse", "HEAD"),
        bool(read_command("git", "status", "--porcelain", "--untracked-files=no")),
    )


def create_run(launch: Launch, scope: str) -> Path:
    """Create a new run directory with its environment, history and Allure configuration."""
    REPORT_ROOT.mkdir(parents=True, exist_ok=True)
    run = Path(tempfile.mkdtemp(prefix="run-", dir=REPORT_ROOT))
    results = run / "results"
    results.mkdir()
    (run / "launch.json").write_text(json.dumps(launch.environment, indent=2) + "\n", encoding="utf-8")
    properties = {**launch.environment, "Revision": launch.revision,
                  "Tracked changes": "yes" if launch.modified else "no", "Scope": scope}
    # The Allure adapter may clear the results directory before collection.
    (run / ENVIRONMENT_PROPERTIES).write_text(
        "".join(f"{key.replace(' ', r'\ ')}={value}\n" for key, value in properties.items()),
        encoding="utf-8",
    )
    history = run / PENDING_HISTORY
    if launch.history is not None:
        shutil.copyfile(launch.history, history)
    (run / "allurerc.json").write_text(json.dumps({
        "name": "OrbiRig test report",
        "output": str(run / "report"),
        "historyPath": str(history),
        "historyLimit": 20,
    }) + "\n", encoding="utf-8")
    return run


def generate_report(run: Path) -> int:
    """Return 0 only when Allure wrote the report for this run."""
    results = run / "results"
    try:
        (run / ENVIRONMENT_PROPERTIES).replace(results / ENVIRONMENT_PROPERTIES)
        prepare_report_results(results)
        report = subprocess.run(
            ["node", str(ALLURE_CLI), "generate", str(results), "--config", str(run / "allurerc.json")],
            cwd=ROOT, check=False,
        )
        if report.returncode or not (run / "report" / "index.html").is_file():
            print(f"Allure report generation did not complete (exit {report.returncode}). Results: {results}",
                  file=sys.stderr)
            return 2
        history = run / PENDING_HISTORY
        if history.is_file():
            history.replace(run / "history.jsonl")
    except (OSError, ValueError, KeyError) as error:
        print(f"Cannot generate the Allure report: {error}. Results: {results}", file=sys.stderr)
        return 2
    print(f"Report: {run / 'report' / 'index.html'}")
    return 0


def main(argv: list[str] | None = None) -> int:
    previous_run, pytest_args = parse_arguments(argv)
    env = os.environ.copy()
    scope = "Pytest with explicit options" if pytest_args else "Project pytest suite"
    try:
        launch = inspect_launch(previous_run, pytest_args, env)
        run = create_run(launch, scope)
    except (OSError, ValueError, subprocess.CalledProcessError, PackageNotFoundError) as error:
        print(f"Cannot prepare an Allure run: {error}", file=sys.stderr)
        return 2

    print(f"Allure run: {run}", flush=True)
    tests = subprocess.run(
        [sys.executable, "-m", "pytest", *pytest_args, "--allure-no-capture", "--alluredir", str(run / "results")],
        cwd=ROOT, env=env, check=False,
    )
    # Generate the report for failed tests too, but keep pytest's exit status.
    report_code = generate_report(run)
    return tests.returncode or report_code


if __name__ == "__main__":
    raise SystemExit(main())
