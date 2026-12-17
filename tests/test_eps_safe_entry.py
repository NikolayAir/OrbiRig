"""Check the initial mode and exhaust the final six slots of PWR-002."""

from collections import Counter
from dataclasses import replace
from itertools import product

from orbirig.models import OperatingMode
from orbirig.simulation.requirements import evaluate_eps_requirements
from orbirig.simulation.telemetry import TelemetrySample

# N/S denote NOMINAL/SAFE. + is above the threshold, = is exactly at it.
FRESH = ("N+", "N=", "S+", "S=")
GAP = "-"


def _legal_history(slots: tuple[str, ...]) -> bool:
    """Check a fully observed suffix following fresh NOMINAL above the threshold."""
    crossing = next((i for i, slot in enumerate(slots) if slot[1] == "="), None)
    entry = next((i for i, slot in enumerate(slots) if slot[0] == "S"), None)
    if entry is None:
        return crossing is None or crossing == len(slots) - 1
    if crossing is None or entry not in (crossing, crossing + 1):
        return False
    return all(slot[0] == "S" for slot in slots[entry:])


def _possible_observations() -> set[tuple[str, ...]]:
    # Hide any subset of a legal history. Absence from the resulting set
    # proves a violation regardless of the values hidden by stale deliveries.
    possible = set()
    for history in product(FRESH, repeat=6):
        if _legal_history(history):
            possible.update(product(*[(slot, GAP) for slot in history]))
    return possible


def _reading(time_s: int, slot: str) -> TelemetrySample:
    nominal = slot[0] == "N"
    return TelemetrySample(
        time_s, time_s, 108_001 if slot[1] == "+" else 108_000, 60,
        18 if nominal else 10, 12 if nominal else 0,
        OperatingMode.NOMINAL if nominal else OperatingMode.SAFE,
    )


def test_safe_at_the_threshold_still_violates_the_initial_mode() -> None:
    # SAFE at the threshold is legal later in the run, but never at 0 s.
    samples = tuple(_reading(t, "S=") for t in range(0, 3601, 60))
    for version in (1, 2):
        check = evaluate_eps_requirements(samples, requirements_version=version)[1]
        assert check.outcome == "FAIL", version
        assert check.evidence_times_s == (0,), version


def test_safe_entry_for_every_six_slot_suffix() -> None:
    possible = _possible_observations()
    prefix = [_reading(t, "N+") for t in range(0, 3300, 60)]
    suffix_times = range(3300, 3601, 60)
    outcomes = Counter()
    missed_in_v1 = 0
    for slots in product((*FRESH, GAP), repeat=6):
        gap_times = tuple(t for t, slot in zip(suffix_times, slots, strict=True) if slot == GAP)
        if slots not in possible:
            expected = "FAIL"
        elif gap_times or slots[-1] == "N=":
            expected = "UNAVAILABLE"
        else:
            expected = "PASS"

        samples = prefix.copy()
        for t, slot in zip(suffix_times, slots, strict=True):
            samples.append(replace(samples[-1], t_s=t) if slot == GAP else _reading(t, slot))
        timeline = tuple(samples)
        current = evaluate_eps_requirements(timeline)
        original = evaluate_eps_requirements(timeline, requirements_version=1)
        context = f"3300–3600 s in 60 s steps after 55 N+ deliveries: {slots}"
        assert current[1].outcome == expected, context
        if expected == "FAIL":
            # Hide uncited readings. The cited pair must still rule out
            # every legal history, even across consecutive stale slots.
            times = current[1].evidence_times_s
            assert len(times) == 2, (context, times)
            cited = tuple(
                slot if t in times else GAP for t, slot in zip(suffix_times, slots, strict=True)
            )
            assert cited not in possible, (context, times)
            # Masking the suffix cannot hide the preceding NOMINAL at 3240 s.
            if slots[0] == "S+":
                assert times == (3240, 3300), context
        elif expected == "UNAVAILABLE":
            assert current[1].evidence_times_s == (gap_times or (3600,)), context
        assert current[0] == original[0], context
        assert current[2:] == original[2:], context
        outcomes[expected] += 1
        if original[1].outcome != expected:
            assert (original[1].outcome, expected) == ("UNAVAILABLE", "FAIL"), context
            missed_in_v1 += 1

    assert outcomes == {"PASS": 126, "FAIL": 14_020, "UNAVAILABLE": 1_479}
    assert missed_in_v1 == 90
