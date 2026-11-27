"""Run the EPS target or replay saved run evidence from the command line."""

import argparse
import traceback
from pathlib import Path

from orbirig.cli import _ArgumentParser, _error, _output_error, _write_stdout
from orbirig.simulation.evidence import (
    MAX_RUN_EVIDENCE_BYTES,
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
    parser = _ArgumentParser(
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


def main(argv: list[str] | None = None) -> int:
    try:
        try:
            args = _parser().parse_args(argv)
        except OSError as exc:
            return _output_error(exc)

        if args.command == "run":
            request = SimulationRequest(scenario_id=args.scenario, fault_profile=FaultProfile(args.fault))
            run = run_eps_simulation(request)
        else:
            try:
                with args.file.open("rb") as evidence_file:
                    raw = evidence_file.read(MAX_RUN_EVIDENCE_BYTES + 1)
            except OSError as exc:
                return _error(3, f"cannot read run evidence: {exc}")
            try:
                run = deserialize_simulation_run(raw)
            except ValueError as exc:
                return _error(2, f"invalid run evidence: {exc}")

        try:
            _write_stdout(serialize_simulation_run(run).encode("utf-8"))
        except OSError as exc:
            return _output_error(exc)
        return {
            SimulationVerdict.PASS: 0,
            SimulationVerdict.FAIL: 1,
            SimulationVerdict.INCONCLUSIVE: 5,
            None: 3,
        }[run.verdict]
    except Exception:
        _error(4, "unexpected internal error")
        traceback.print_exc()
        return 4


if __name__ == "__main__":
    raise SystemExit(main())
