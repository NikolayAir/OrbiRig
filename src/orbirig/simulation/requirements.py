"""Independent requirements for the EPS eclipse observations."""

from dataclasses import dataclass
from enum import StrEnum
from itertools import pairwise
from typing import TypeGuard

from orbirig.models import OperatingMode
from orbirig.simulation.circular import prescribed_input_uj, prescribed_power_w
from orbirig.simulation.scenario import (
    BATTERY_CAPACITY_J,
    CIRCULAR_ID,
    ECLIPSE_END_S,
    ECLIPSE_START_S,
    EPS_SCENARIO_ID,
    INITIAL_ENERGY_J,
    MAX_TELEMETRY_AGE_S,
    NOMINAL_BASE_LOAD_W,
    NOMINAL_PAYLOAD_POWER_W,
    PARTIAL_SHADOW_ID,
    SAFE_BASE_LOAD_W,
    SAFE_THRESHOLD_J,
    SAMPLE_PERIOD_S,
    SUNLIGHT_SOLAR_POWER_W,
    UJ_PER_J,
    UMBRA_END_S,
    UMBRA_START_S,
)
from orbirig.simulation.telemetry import (
    CircularTelemetrySample,
    Sample,
    TelemetrySample,
    TelemetryValidationError,
    validate_delivery_times,
)

REQUIREMENTS_VERSION = 2
PARTIAL_SHADOW_REQUIREMENTS_VERSION = 3
CIRCULAR_REQUIREMENTS_VERSION = 4


def is_supported_requirements_version(
    value: object, *, scenario_id: str = EPS_SCENARIO_ID,
) -> TypeGuard[int]:
    if type(scenario_id) is not str or type(value) is not int:
        return False
    if scenario_id == EPS_SCENARIO_ID:
        return value in (1, REQUIREMENTS_VERSION)
    if scenario_id == CIRCULAR_ID:
        return value == CIRCULAR_REQUIREMENTS_VERSION
    return scenario_id == PARTIAL_SHADOW_ID and value == PARTIAL_SHADOW_REQUIREMENTS_VERSION


class CheckOutcome(StrEnum):
    PASS = "PASS"
    FAIL = "FAIL"
    UNAVAILABLE = "UNAVAILABLE"


class SimulationVerdict(StrEnum):
    PASS = "PASS"
    FAIL = "FAIL"
    INCONCLUSIVE = "INCONCLUSIVE"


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


def _energy_requirement(solar_expectation: str) -> _Requirement:
    return _Requirement(
        "PWR-001",
        "Eclipse power and energy balance",
        f"Stored energy starts at {INITIAL_ENERGY_J} J, stays within 0 to {BATTERY_CAPACITY_J} J and follows "
        f"the clamped interval power balance. {solar_expectation} "
        f"NOMINAL draws {NOMINAL_BASE_LOAD_W} W base and {NOMINAL_PAYLOAD_POWER_W} W payload, "
        f"and SAFE draws {SAFE_BASE_LOAD_W} W base.",
    )


_ENERGY = _energy_requirement(
    f"Eclipse and sunlight deliver 0 W and {SUNLIGHT_SOLAR_POWER_W} W of solar power.",
)
_PARTIAL_ENERGY = _energy_requirement(
    "Solar power is 60 W in sunlight and 0 W in full shadow. During partial shadow, "
    "generation steps through 50, 30 and 10 W on entry and 10, 30 and 50 W on exit. Each step lasts 60 s.",
)
_CIRCULAR_ENERGY = _energy_requirement(
    "Point readings follow the circular eclipse. Each interval uses prescribed solar input "
    "and the loads reported at its start.",
)
_SAFE = _Requirement(
    "PWR-002",
    "SAFE entry and latch",
    f"Start in NOMINAL. Enter SAFE upon reaching {SAFE_THRESHOLD_J} J or lower or by the next sample. "
    "Once entered, SAFE remains latched.",
)
_AGE = _Requirement(
    "PWR-003",
    "Telemetry age",
    f"Every delivery has a measurement age of {MAX_TELEMETRY_AGE_S} s or less.",
)
_PAYLOAD = _Requirement(
    "PWR-004",
    "Payload shutdown in SAFE",
    "Every SAFE measurement reports 0 W of payload consumption.",
)
_REQUIREMENT_IDS = frozenset(requirement.id for requirement in (_ENERGY, _SAFE, _AGE, _PAYLOAD))


def _expected_solar_w(t_s: int, partial_shadow: bool) -> int:
    # Sharing the target's schedule would hide errors in its solar power profile.
    if not ECLIPSE_START_S <= t_s < ECLIPSE_END_S:
        return SUNLIGHT_SOLAR_POWER_W
    if not partial_shadow or UMBRA_START_S <= t_s < UMBRA_END_S:
        return 0
    if t_s < UMBRA_START_S:
        return (50, 30, 10)[(t_s - ECLIPSE_START_S) // SAMPLE_PERIOD_S]
    return (10, 30, 50)[(t_s - UMBRA_END_S) // SAMPLE_PERIOD_S]


def _energy_balance(
    samples: tuple[Sample, ...], stale_times: tuple[int, ...], scenario_id: str,
) -> CheckResult:
    partial_shadow = scenario_id == PARTIAL_SHADOW_ID
    circular = scenario_id == CIRCULAR_ID
    energy_requirement = _PARTIAL_ENERGY if partial_shadow else _ENERGY
    if circular:
        energy_requirement = _CIRCULAR_ENERGY

    def energy_text(energy_uj: int) -> str:
        return f"{energy_uj} µJ" if circular else f"{energy_uj // UJ_PER_J} J"

    capacity_uj = BATTERY_CAPACITY_J * UJ_PER_J
    for sample in samples:
        if sample.is_fresh and not 0 <= sample.battery_energy_uj <= capacity_uj:
            return energy_requirement.result(
                CheckOutcome.FAIL,
                f"Stored energy was {energy_text(sample.battery_energy_uj)} at {sample.t_s} s.",
                (sample.t_s,),
            )

    for previous, current in pairwise(samples):
        if not (previous.is_fresh and current.is_fresh):
            continue
        # For historical scenarios, the balance holds the reported solar power
        # through the interval. Circular eclipse uses a prescribed solar integral.
        solar_uj = (
            prescribed_input_uj(previous.t_s) if circular
            else previous.solar_power_w * SAMPLE_PERIOD_S * UJ_PER_J
        )
        load_uj = (previous.base_load_w + previous.payload_power_w) * SAMPLE_PERIOD_S * UJ_PER_J
        expected_uj = min(capacity_uj, max(0, previous.battery_energy_uj + solar_uj - load_uj))
        if current.battery_energy_uj != expected_uj:
            return energy_requirement.result(
                CheckOutcome.FAIL,
                f"At {current.t_s} s, stored energy was {energy_text(current.battery_energy_uj)}. "
                f"The interval balance gives {energy_text(expected_uj)}.",
                (previous.t_s, current.t_s),
            )

    initial = samples[0]
    if initial.battery_energy_uj != INITIAL_ENERGY_J * UJ_PER_J:
        return energy_requirement.result(
            CheckOutcome.FAIL, f"Initial stored energy was {energy_text(initial.battery_energy_uj)}.", (0,),
        )
    for sample in samples:
        if not sample.is_fresh:
            continue
        solar_w = prescribed_power_w(sample.t_s) if circular else _expected_solar_w(sample.t_s, partial_shadow)
        if sample.solar_power_w != solar_w:
            return energy_requirement.result(
                CheckOutcome.FAIL,
                f"Solar generation was {sample.solar_power_w} W at {sample.t_s} s. "
                f"The scenario calls for {solar_w} W.",
                (sample.t_s,),
            )
        base_w = NOMINAL_BASE_LOAD_W if sample.mode is OperatingMode.NOMINAL else SAFE_BASE_LOAD_W
        if sample.base_load_w != base_w:
            return energy_requirement.result(
                CheckOutcome.FAIL, f"{sample.mode} base load was {sample.base_load_w} W at {sample.t_s} s.",
                (sample.t_s,),
            )
        if sample.mode is OperatingMode.NOMINAL and sample.payload_power_w != NOMINAL_PAYLOAD_POWER_W:
            return energy_requirement.result(
                CheckOutcome.FAIL, f"NOMINAL payload drew {sample.payload_power_w} W at {sample.t_s} s.",
                (sample.t_s,),
            )

    if stale_times:
        return energy_requirement.result(
            CheckOutcome.UNAVAILABLE,
            "Stale deliveries leave some powers, energies and intervals unobserved.",
            stale_times,
        )
    umbra = (UMBRA_START_S, UMBRA_END_S) if partial_shadow else ()
    boundaries = (720, 780, 2_820, 2_880) if circular else (ECLIPSE_START_S, *umbra, ECLIPSE_END_S)
    return energy_requirement.result(
        CheckOutcome.PASS,
        "All measured powers and energies agree with the scenario and interval balance.",
        (initial.t_s, *boundaries, samples[-1].t_s),
    )


def _safe_transition(
    samples: tuple[Sample, ...], stale_times: tuple[int, ...],
    requirements_version: int,
) -> CheckResult:
    if samples[0].mode is not OperatingMode.NOMINAL:
        return _SAFE.result(CheckOutcome.FAIL, "The first sample was already SAFE.", (0,))
    safe_since_s = None
    threshold_at_s = None
    gap_may_explain_entry = False

    for sample in samples:
        if not sample.is_fresh:
            gap_may_explain_entry = True
            continue
        if sample.mode is OperatingMode.SAFE:
            if safe_since_s is not None:
                continue
            if (
                threshold_at_s is None
                and sample.battery_energy_uj > SAFE_THRESHOLD_J * UJ_PER_J
                and not gap_may_explain_entry
            ):
                # Version 1 cited only SAFE. Include the preceding fresh
                # NOMINAL reading in new evidence of premature entry.
                times = (sample.t_s,) if requirements_version == 1 else (sample.t_s - SAMPLE_PERIOD_S, sample.t_s)
                return _SAFE.result(
                    CheckOutcome.FAIL,
                    f"SAFE began at {sample.t_s} s with energy still above the threshold.",
                    times,
                )
            safe_since_s = sample.t_s
            continue
        if safe_since_s is not None:
            return _SAFE.result(
                CheckOutcome.FAIL,
                f"SAFE was observed at {safe_since_s} s and NOMINAL at {sample.t_s} s.",
                (safe_since_s, sample.t_s),
            )
        if threshold_at_s is not None:
            deadline_s = threshold_at_s + SAMPLE_PERIOD_S
            return _SAFE.result(
                CheckOutcome.FAIL,
                f"SAFE was due by {deadline_s} s after the threshold at {threshold_at_s} s. "
                f"NOMINAL was observed at {sample.t_s} s.",
                (threshold_at_s, sample.t_s),
            )
        if sample.battery_energy_uj <= SAFE_THRESHOLD_J * UJ_PER_J:
            threshold_at_s = sample.t_s
        # A crossing hidden in an earlier slot would require SAFE by this
        # fresh NOMINAL slot. Version 1 still considered any earlier gap.
        if requirements_version != 1:
            gap_may_explain_entry = False

    if stale_times:
        return _SAFE.result(
            CheckOutcome.UNAVAILABLE,
            "Stale deliveries leave SAFE entry or latch persistence unobserved.",
            stale_times,
        )
    if safe_since_s is not None:
        times = (safe_since_s,) if threshold_at_s is None else (threshold_at_s, safe_since_s)
        return _SAFE.result(
            CheckOutcome.PASS, f"SAFE remained latched from {safe_since_s} s.", times,
        )
    if threshold_at_s is not None:
        return _SAFE.result(
            CheckOutcome.UNAVAILABLE,
            "The threshold was reached at the final sample with the mode still NOMINAL.",
            (threshold_at_s,),
        )
    return _SAFE.result(CheckOutcome.PASS, "Energy stayed above the SAFE threshold.")


def _telemetry_age(samples: tuple[Sample, ...]) -> CheckResult:
    oldest = max(samples, key=lambda sample: sample.age_s)
    overdue_times = tuple(sample.t_s for sample in samples if sample.age_s > MAX_TELEMETRY_AGE_S)
    return _AGE.result(
        CheckOutcome.FAIL if overdue_times else CheckOutcome.PASS,
        f"The maximum telemetry age was {oldest.age_s} s.",
        overdue_times or (oldest.t_s,),
    )


def _payload_shutdown(
    samples: tuple[Sample, ...], stale_times: tuple[int, ...],
) -> CheckResult:
    safe_times = []
    for sample in samples:
        if sample.is_fresh and sample.mode is OperatingMode.SAFE:
            if sample.payload_power_w != 0:
                return _PAYLOAD.result(
                    CheckOutcome.FAIL,
                    f"Payload consumed {sample.payload_power_w} W in SAFE at {sample.t_s} s.",
                    (sample.t_s,),
                )
            safe_times.append(sample.t_s)

    if stale_times:
        return _PAYLOAD.result(
            CheckOutcome.UNAVAILABLE,
            "Stale deliveries leave mode and payload consumption unobserved.",
            stale_times,
        )
    if safe_times:
        return _PAYLOAD.result(
            CheckOutcome.PASS, "All SAFE samples reported 0 W payload consumption.",
            (safe_times[0],),
        )
    return _PAYLOAD.result(CheckOutcome.PASS, "Every sample was NOMINAL.")


def evaluate_eps_requirements(
    samples: tuple[Sample, ...], *, scenario_id: str = EPS_SCENARIO_ID,
    requirements_version: int = REQUIREMENTS_VERSION,
) -> tuple[CheckResult, ...]:
    """Evaluate the four requirements over a complete, ordered EPS telemetry timeline."""
    if not is_supported_requirements_version(requirements_version, scenario_id=scenario_id):
        raise ValueError("unsupported requirements_version")
    sample_type = CircularTelemetrySample if scenario_id == CIRCULAR_ID else TelemetrySample
    if any(not isinstance(sample, sample_type) for sample in samples):
        raise TelemetryValidationError("energy units must match the EPS scenario")
    validate_delivery_times(samples)
    stale_times = tuple(sample.t_s for sample in samples if not sample.is_fresh)
    return (
        _energy_balance(samples, stale_times, scenario_id),
        _safe_transition(samples, stale_times, requirements_version),
        _telemetry_age(samples),
        _payload_shutdown(samples, stale_times),
    )


def verification_verdict(checks: tuple[CheckResult, ...]) -> SimulationVerdict:
    """Aggregate one result for each EPS requirement."""
    if (
        len(checks) != len(_REQUIREMENT_IDS)
        or {check.requirement_id for check in checks} != _REQUIREMENT_IDS
    ):
        raise ValueError("expected one result for each EPS requirement")
    if any(not isinstance(check.outcome, CheckOutcome) for check in checks):
        raise ValueError("unsupported EPS check outcome")

    outcomes = {check.outcome for check in checks}
    if CheckOutcome.FAIL in outcomes:
        return SimulationVerdict.FAIL
    if CheckOutcome.UNAVAILABLE in outcomes:
        return SimulationVerdict.INCONCLUSIVE
    return SimulationVerdict.PASS
