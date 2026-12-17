# PWR-002 evidence from requirements version 1

The [original writer](https://github.com/NikolayAir/OrbiRig/commit/0cafa8fff479f01e66c2514f854d010ab051f522) produced these two files before the SAFE entry correction. Both contain synthetic observations with a first SAFE measurement at 180 s and one stale delivery. The IDs and execution time are fixed for reproducibility.

- `gap-60s.json` has a fresh NOMINAL reading at 120 s. A threshold crossing at 60 s would require SAFE by 120 s.
- `gap-120s.json` leaves the measurement immediately before SAFE unknown.

Version 1 returned UNAVAILABLE for PWR-002 and INCONCLUSIVE for both runs. The tests read the original bytes. To check their provenance, run the following from the repository root in a POSIX shell with Git, tar and Python 3.12 or later available as `python`. The command extracts the original revision into a temporary directory and compares both files byte for byte.

```sh
sh <<'SH'
set -eu
old=$(mktemp -d "${TMPDIR:-/tmp}/orbirig-eps-v1.XXXXXX")
trap 'rm -rf -- "$old"' 0
trap 'exit 1' HUP INT TERM

git archive --format=tar --output="$old/source.tar" 0cafa8fff479f01e66c2514f854d010ab051f522 -- src
tar -xf "$old/source.tar" -C "$old"
PYTHONPATH="$old/src" python -P -S - <<'PY'
from dataclasses import replace
from datetime import UTC, datetime
from pathlib import Path

from orbirig.models import OperatingMode
from orbirig.simulation.evidence import SimulationRun, serialize_simulation_run
from orbirig.simulation.scenario import FaultProfile, SimulationRequest
from orbirig.simulation.telemetry import TelemetrySample

request = SimulationRequest("eps_eclipse", FaultProfile.NONE)
for gap in (60, 120):
    samples = []
    energy = 144_000
    for t in range(0, 3601, 60):
        solar = 0 if 600 <= t < 3000 else 60
        if t < 180:
            mode, base, payload = OperatingMode.NOMINAL, 18, 12
        else:
            mode, base, payload = OperatingMode.SAFE, 10, 0
        sample = TelemetrySample(t, t, energy, solar, base, payload, mode)
        samples.append(replace(samples[-1], t_s=t) if t == gap else sample)
        energy += (solar - base - payload) * 60

    run = SimulationRun(
        f"00000000-0000-4000-8000-{gap:012d}", datetime(2026, 12, 17, tzinfo=UTC),
        request, samples=tuple(samples),
    )
    raw = serialize_simulation_run(run).encode("utf-8")
    fixture = Path(f"tests/fixtures/eps-v1/gap-{gap}s.json")
    if fixture.read_bytes() != raw:
        raise SystemExit(f"Fixture differs from the original writer's output: {fixture}")
    print(fixture, run.verdict)
PY
SH
```
