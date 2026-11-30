"""Run the EPS target or replay saved run evidence from the command line."""

import argparse
from pathlib import Path

from orbirig._cli_support import (
    ArgumentParser,
    error,
    internal_error,
    output_error,
    write_stdout,
)
from orbirig.simulation.evidence import (
    MAX_RUN_EVIDENCE_BYTES,
    SimulationEvidenceError,
    SimulationRun,
    deserialize_simulation_run,
    serialize_simulation_run,
)
from orbirig.simulation.execution import run_eps_simulation
from orbirig.simulation.requirements import SimulationVerdict
from orbirig.simulation.scenario import (
    EPS_SCENARIO_ID,
    FaultProfile,
    SimulationRequest,
)


def _parser() -> argparse.ArgumentParser:
    parser = ArgumentParser(
        prog="python -m orbirig.simulation",
        description="Run the EPS scenario or replay its saved evidence.",
        allow_abbrev=False,
    )
    commands = parser.add_subparsers(dest="command", required=True)

    run = commands.add_parser("run", help="run the bundled EPS target", allow_abbrev=False)
    run.add_argument("--scenario", choices=(EPS_SCENARIO_ID,), required=True)
    run.add_argument("--fault", choices=tuple(FaultProfile), required=True)

    inspect = commands.add_parser("inspect", help="replay a saved run", allow_abbrev=False)
    inspect.add_argument("file", metavar="FILE", type=Path)
    return parser


def _write_run(run: SimulationRun) -> int:
    payload = serialize_simulation_run(run).encode("utf-8")
    try:
        write_stdout(payload)
    except OSError as exc:
        return output_error(exc)
    return {
        SimulationVerdict.PASS: 0,
        SimulationVerdict.FAIL: 1,
        SimulationVerdict.INCONCLUSIVE: 5,
        None: 3,
    }[run.verdict]


def _run_command(args: argparse.Namespace) -> int:
    request = SimulationRequest(scenario_id=args.scenario, fault_profile=FaultProfile(args.fault))
    return _write_run(run_eps_simulation(request))


def _inspect_command(path: Path) -> int:
    try:
        with path.open("rb") as evidence_file:
            raw = evidence_file.read(MAX_RUN_EVIDENCE_BYTES + 1)
    except OSError as exc:
        return error(3, f"cannot read run evidence: {exc}")

    try:
        run = deserialize_simulation_run(raw)
    except SimulationEvidenceError as exc:
        return error(2, f"invalid run evidence: {exc}")
    return _write_run(run)


def main(argv: list[str] | None = None) -> int:
    try:
        try:
            args = _parser().parse_args(argv)
        except OSError as exc:
            return output_error(exc)

        if args.command == "run":
            return _run_command(args)
        return _inspect_command(args.file)
    except Exception:
        return internal_error()


if __name__ == "__main__":
    raise SystemExit(main())
