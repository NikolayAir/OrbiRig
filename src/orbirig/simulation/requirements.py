"""Independent requirements for the EPS eclipse observations."""

from dataclasses import dataclass
from enum import StrEnum
from itertools import pairwise

from orbirig.models import OperatingMode
from orbirig.simulation.scenario import (
    BATTERY_CAPACITY_J,
    ECLIPSE_END_S,
    ECLIPSE_START_S,
    SAMPLE_PERIOD_S,
)
from orbirig.simulation.telemetry import TelemetrySample

_INITIAL_ENERGY_J = 144_000


class CheckOutcome(StrEnum):
    PASS = "PASS"
    FAIL = "FAIL"
    UNAVAILABLE = "UNAVAILABLE"


@dataclass(frozen=True, slots=True)
class CheckResult:
    requirement_id: str
    title: str
    outcome: CheckOutcome
    expected: str
    actual: str
    evidence_times_s: tuple[int, ...] = ()


@dataclass(frozen=True, slots=True)
class _Requirement:
    id: str
    title: str
    expected: str

    def result(
        self, outcome: CheckOutcome, actual: str, times: tuple[int, ...] = (),
    ) -> CheckResult:
        return CheckResult(self.id, self.title, outcome, self.expected, actual, times)


_ENERGY = _Requirement(
    "PWR-001",
    "Eclipse power and energy balance",
    "Stored energy starts at 144000 J, stays within 0 to 360000 J and follows "
    "the clamped interval power balance. Eclipse and sunlight deliver 0 W and 60 W of solar power. "
    "NOMINAL draws 18 W base and 12 W payload, and SAFE draws 10 W base.",
)

def _energy_balance(
    samples: tuple[TelemetrySample, ...], stale_times: tuple[int, ...],
) -> CheckResult:
    for sample in samples:
        if sample.is_fresh and not 0 <= sample.battery_energy_j <= BATTERY_CAPACITY_J:
            return _ENERGY.result(
                CheckOutcome.FAIL,
                f"Stored energy was {sample.battery_energy_j} J at {sample.t_s} s.",
                (sample.t_s,),
            )

    for previous, current in pairwise(samples):
        if not (previous.is_fresh and current.is_fresh):
            continue
        net_power_w = previous.solar_power_w - previous.base_load_w - previous.payload_power_w
        expected_energy_j = min(
            BATTERY_CAPACITY_J, max(0, previous.battery_energy_j + net_power_w * SAMPLE_PERIOD_S),
        )
        if current.battery_energy_j != expected_energy_j:
            return _ENERGY.result(
                CheckOutcome.FAIL,
                f"At {current.t_s} s, stored energy was {current.battery_energy_j} J. "
                f"The interval balance gives {expected_energy_j} J.",
                (previous.t_s, current.t_s),
            )

    initial = samples[0]
    if initial.battery_energy_j != _INITIAL_ENERGY_J:
        return _ENERGY.result(
            CheckOutcome.FAIL, f"Initial stored energy was {initial.battery_energy_j} J.", (0,),
        )
    for sample in samples:
        if not sample.is_fresh:
            continue
        solar_w = 0 if ECLIPSE_START_S <= sample.t_s < ECLIPSE_END_S else 60
        if sample.solar_power_w != solar_w:
            return _ENERGY.result(
                CheckOutcome.FAIL,
                f"Solar generation was {sample.solar_power_w} W at {sample.t_s} s. "
                f"The scenario calls for {solar_w} W.",
                (sample.t_s,),
            )
        base_w = 18 if sample.mode is OperatingMode.NOMINAL else 10
        if sample.base_load_w != base_w:
            return _ENERGY.result(
                CheckOutcome.FAIL, f"{sample.mode} base load was {sample.base_load_w} W at {sample.t_s} s.",
                (sample.t_s,),
            )
        if sample.mode is OperatingMode.NOMINAL and sample.payload_power_w != 12:
            return _ENERGY.result(
                CheckOutcome.FAIL, f"NOMINAL payload drew {sample.payload_power_w} W at {sample.t_s} s.",
                (sample.t_s,),
            )

    if stale_times:
        return _ENERGY.result(
            CheckOutcome.UNAVAILABLE,
            "Stale deliveries leave some powers, energies and intervals unobserved.",
            stale_times,
        )
    return _ENERGY.result(CheckOutcome.PASS, "All measured powers and energies agree with the scenario and interval balance.")


def evaluate_eps_requirements(
    samples: tuple[TelemetrySample, ...],
) -> tuple[CheckResult, ...]:
    """Check measured power and energy on a validated timeline."""
    stale_times = tuple(sample.t_s for sample in samples if not sample.is_fresh)
    return (
        _energy_balance(samples, stale_times),
    )
