"""Independent consistency checks and sample statistics for the recorded case."""

import math
import re
from bisect import bisect_left
from dataclasses import dataclass
from itertools import pairwise
from statistics import mean
from typing import Literal, TypedDict

from orbirig.mars_express.dataset import (
    CHANNELS,
    CURRENT_MARGIN_MS,
    WINDOW_END_MS,
    WINDOW_START_MS,
    Events,
    Samples,
    Snapshot,
)

ANALYSIS_VERSION = 1
ALIGNMENT_TOLERANCE_MS = 30_000
GAP_THRESHOLD_MS = 70_000
PHASE_BASELINE_MS = 600_000
# Each axis angle is given to hundredths of a degree. For rounding to the
# nearest hundredth, the change in cos² is at most 0.005 degrees in radians
# per angle, since the absolute derivative of cos² is at most one.
AXIS_ROUNDING_DEG = 0.005
AXIS_RESIDUAL_LIMIT = 3 * math.radians(AXIS_ROUNDING_DEG)
_FLOAT_ERROR = 1e-12
_ECLIPSE_MARKER = re.compile(r"(MAR|PHO|DEI)_(PENUMBRA|UMBRA)_(START|END)")

type Status = Literal["consistent", "inconsistent", "insufficient"]
type Span = tuple[int, int]
type AngleMatch = tuple[int, int | None, int | None]
type _PhaseKey = tuple[str, str]
type _IssueStatus = Literal["inconsistent", "insufficient"]
type _AxisOutcome = Literal["out_of_range", "missing", "inconsistent", "consistent"]


@dataclass(frozen=True, slots=True)
class EclipsePhase:
    body: str
    phase: str
    span: Span
    marker_indices: tuple[int, int]


class EclipseIssue(TypedDict):
    status: Literal["inconsistent", "insufficient"]
    code: str
    body: str
    phase: str
    marker_indices: list[int]


class ChannelSummary(TypedDict):
    count: int
    mean_a: float | None
    median_a: float | None
    min_a: float | None
    max_a: float | None


class GeometryResult(TypedDict):
    status: Status
    evaluated: int
    missing_ms: list[int]
    out_of_range_ms: list[int]
    inconsistent_ms: list[int]
    supported_at_ms: int | None
    panel_missing_ms: list[int]
    panel_out_of_range_ms: list[int]


def analysis_configuration() -> dict[str, int | float]:
    return {
        "nearest_angle_ms": ALIGNMENT_TOLERANCE_MS,
        "display_gap_after_ms": GAP_THRESHOLD_MS,
        "before_and_after_ms": PHASE_BASELINE_MS,
        "axis_rounding_deg": AXIS_ROUNDING_DEG,
        "axis_residual_limit": AXIS_RESIDUAL_LIMIT,
    }


class _MarkerPairing:
    """Pair START and END markers per body and phase, in the supplied event order."""

    def __init__(self, events: Events) -> None:
        self.events = events
        self.pending: dict[_PhaseKey, tuple[int, bool]] = {}
        self.seen: set[_PhaseKey] = set()
        self.phases: list[EclipsePhase] = []
        self.issues: list[EclipseIssue] = []
        # Boundaries whose counterpart lies outside the retained events.
        self.open_boundaries: dict[_PhaseKey, list[tuple[int, str]]] = {}

    def record(self, status: _IssueStatus, code: str, key: _PhaseKey, *indices: int) -> None:
        self.issues.append({"status": status, "code": code, "body": key[0], "phase": key[1],
                            "marker_indices": list(indices)})

    def add(self, index: int, key: _PhaseKey, edge: str) -> None:
        if edge == "START":
            self._start(index, key)
        elif key in self.pending:
            self._close(index, key)
        elif key in self.seen:
            self.record("inconsistent", "unexpected_end", key, index)
        else:
            self.record("insufficient", "starting_boundary_missing", key, index)
            self.open_boundaries.setdefault(key, []).append((self.events[index][0], "END"))
        self.seen.add(key)

    def _start(self, index: int, key: _PhaseKey) -> None:
        opening = self.pending.get(key)
        if opening is None:
            self.pending[key] = (index, False)
            return
        # A repeated start makes the eventual interval ambiguous.
        self.record("inconsistent", "repeated_start", key, opening[0], index)
        self.pending[key] = (opening[0], True)

    def _close(self, index: int, key: _PhaseKey) -> None:
        start_index, ambiguous = self.pending.pop(key)
        if ambiguous:
            return
        span = (self.events[start_index][0], self.events[index][0])
        if span[0] < span[1]:
            self.phases.append(EclipsePhase(key[0], key[1], span, (start_index, index)))
        else:
            self.record("inconsistent", "nonpositive_duration", key, start_index, index)

    def finish(self) -> None:
        for key, (index, ambiguous) in self.pending.items():
            if not ambiguous:
                self.record("insufficient", "ending_boundary_missing", key, index)
                self.open_boundaries.setdefault(key, []).append((self.events[index][0], "START"))

    def check_enclosure(self, ordered: tuple[EclipsePhase, ...]) -> None:
        penumbrae = tuple(phase for phase in ordered if phase.phase == "PENUMBRA")
        for shade in ordered:
            if shade.phase != "UMBRA" or any(_contains(outer, shade) for outer in penumbrae):
                continue
            if self._open_penumbra_may_enclose(shade):
                self.record("insufficient", "enclosing_penumbra_missing", (shade.body, shade.phase),
                            *shade.marker_indices)
            else:
                self.record("inconsistent", "umbra_outside_penumbra", (shade.body, shade.phase),
                            *shade.marker_indices)

    def _open_penumbra_may_enclose(self, shade: EclipsePhase) -> bool:
        start, end = shade.span
        return any(
            time >= end if edge == "END" else time <= start
            for time, edge in self.open_boundaries.get((shade.body, "PENUMBRA"), ())
        )


def eclipse_phases(events: Events) -> tuple[tuple[EclipsePhase, ...], list[EclipseIssue]]:
    """Pair markers in supplied order, retaining incomplete and ambiguous boundaries."""
    pairing = _MarkerPairing(events)
    for index, (_, label) in enumerate(events):
        marker = _ECLIPSE_MARKER.fullmatch(label)
        if marker is not None:
            pairing.add(index, (marker[1], marker[2]), marker[3])
    pairing.finish()
    # Derived intervals use the positions of their original entry markers.
    ordered = tuple(sorted(pairing.phases, key=lambda phase: phase.marker_indices[0]))
    pairing.check_enclosure(ordered)
    return ordered, pairing.issues


def _contains(outer: EclipsePhase, inner: EclipsePhase) -> bool:
    return outer.body == inner.body and outer.span[0] <= inner.span[0] < inner.span[1] <= outer.span[1]


def _in_day(time: int) -> bool:
    return WINDOW_START_MS <= time < WINDOW_END_MS


def _check_status(evaluated: int, inconsistent: bool, incomplete: bool) -> Status:
    if inconsistent:
        return "inconsistent"
    return "insufficient" if incomplete or not evaluated else "consistent"


def _axis_outcome(axes: tuple[float | None, ...]) -> _AxisOutcome:
    present = [angle for angle in axes if angle is not None]
    if any(not 0 <= angle <= 180 for angle in present):
        return "out_of_range"
    if len(present) != 3:
        return "missing"
    residual = abs(math.fsum(math.cos(math.radians(angle)) ** 2 for angle in present) - 1)
    return "inconsistent" if residual > AXIS_RESIDUAL_LIMIT + _FLOAT_ERROR else "consistent"


def check_geometry(angles: Samples) -> GeometryResult:
    axes: dict[_AxisOutcome, list[int]] = {
        "out_of_range": [], "missing": [], "inconsistent": [], "consistent": [],
    }
    panel_missing = []
    panel_out_of_range = []
    for time, (panel, *axis_angles) in angles:
        if not _in_day(time):
            continue
        if panel is None:
            panel_missing.append(time)
        elif not 0 <= panel <= 180:
            panel_out_of_range.append(time)
        axes[_axis_outcome(tuple(axis_angles))].append(time)

    evaluated = len(axes["inconsistent"]) + len(axes["consistent"])
    contradictions = axes["out_of_range"] + axes["inconsistent"]
    supporting = contradictions or axes["missing"] or axes["consistent"]
    return {
        "status": _check_status(evaluated, bool(contradictions), bool(axes["missing"])),
        "evaluated": evaluated, "missing_ms": axes["missing"], "out_of_range_ms": axes["out_of_range"],
        "inconsistent_ms": axes["inconsistent"], "supported_at_ms": min(supporting, default=None),
        "panel_missing_ms": panel_missing, "panel_out_of_range_ms": panel_out_of_range,
    }


def align_angles(current_ms: tuple[int, ...], angle_ms: tuple[int, ...]) -> list[AngleMatch]:
    """Match retrospectively by absolute distance, preferring the earlier sample on a tie."""
    matches = []
    for time in current_ms:
        index = bisect_left(angle_ms, time)
        neighbours = angle_ms[max(0, index - 1):index + 1]
        nearest = min(neighbours, key=lambda angle: (abs(angle - time), angle), default=None)
        if nearest is None or abs(nearest - time) > ALIGNMENT_TOLERANCE_MS:
            matches.append((time, None, None))
        else:
            matches.append((time, nearest, nearest - time))
    return matches


def measurement_gaps(times: tuple[int, ...]) -> list[Span]:
    return [(start, end) for start, end in pairwise(times) if end - start > GAP_THRESHOLD_MS]


def _channel_summary(values: list[float]) -> ChannelSummary:
    if not values:
        return {"count": 0, "mean_a": None, "median_a": None, "min_a": None, "max_a": None}
    ordered = sorted(values)
    lower = (len(ordered) - 1) // 2
    upper = len(ordered) // 2
    # mean keeps the average finite even when adding two finite samples would overflow.
    return {
        "count": len(values), "mean_a": mean(values), "median_a": mean(ordered[lower:upper + 1]),
        "min_a": ordered[0], "max_a": ordered[-1],
    }


def _span_partially_observed(span: Span, times: list[int], gaps: list[Span]) -> bool:
    start, end = span
    edges_unobserved = not times or times[0] - start > GAP_THRESHOLD_MS or end - times[-1] > GAP_THRESHOLD_MS
    outside_snapshot = start < WINDOW_START_MS - CURRENT_MARGIN_MS or end > WINDOW_END_MS + CURRENT_MARGIN_MS
    return edges_unobserved or outside_snapshot or any(a < end and b > start for a, b in gaps)


def _windows_partially_observed(
    spans: tuple[Span, ...], populated: list[list[tuple[int, tuple[float | None, ...]]]], gaps: list[Span],
) -> bool:
    return any(
        _span_partially_observed(span, [time for time, _ in part], gaps)
        for span, part in zip(spans, populated, strict=True)
    )


def phase_statistics(currents: Samples, spans: tuple[Span, ...], gaps: list[Span]) -> dict[str, object]:
    """Calculate sample-weighted statistics over the supplied half-open intervals."""
    populated = [[(time, values) for time, values in currents if start <= time < end] for start, end in spans]
    rows = [values for part in populated for _, values in part]
    channels = {
        channel: _channel_summary([value for row in rows if (value := row[index]) is not None])
        for index, channel in enumerate(CHANNELS)
    }
    if not any(item["count"] for item in channels.values()):
        coverage = "unavailable"
    elif any(item["count"] < len(rows) for item in channels.values()):
        coverage = "partial"
    else:
        coverage = "partial" if _windows_partially_observed(spans, populated, gaps) else "observed"
    return {
        "windows_ms": spans,
        "rows": len(rows),
        "coverage": coverage,
        "channels": channels,
    }


def _eclipse_summary(
    outer: EclipsePhase, phases: tuple[EclipsePhase, ...], snapshot: Snapshot, gaps: list[Span],
) -> dict[str, object]:
    start, end = outer.span
    inner = tuple(phase for phase in phases if phase.phase == "UMBRA" and _contains(outer, phase))
    umbra_spans = tuple(phase.span for phase in inner)
    entry = umbra_spans[0][0] if umbra_spans else start
    return {
        "penumbra_ms": outer.span,
        "penumbra_markers": outer.marker_indices,
        "umbra_ms": umbra_spans,
        "umbra_markers": [phase.marker_indices for phase in inner],
        "pointing_at_entry": [index for index, (a, b, _, _) in enumerate(snapshot.pointings) if a <= entry < b],
        "before": phase_statistics(snapshot.currents, ((start - PHASE_BASELINE_MS, start),), gaps),
        "umbra": phase_statistics(snapshot.currents, umbra_spans, gaps),
        "after": phase_statistics(snapshot.currents, ((end, end + PHASE_BASELINE_MS),), gaps),
    }


def _coverage(snapshot: Snapshot, current_gaps: list[Span]) -> dict[str, object]:
    current_times = tuple(time for time, _ in snapshot.currents)
    measured_angle_times = tuple(
        time for time, angles in snapshot.angles if any(angle is not None for angle in angles)
    )
    day_times = tuple(time for time in current_times if _in_day(time))
    matches = align_angles(day_times, measured_angle_times)
    offsets = [abs(offset) for _, _, offset in matches if offset is not None]
    return {
        "day_current_rows": len(day_times),
        "day_angle_rows": sum(_in_day(time) for time, _ in snapshot.angles),
        "matched_current_rows": len(offsets),
        "largest_offset_ms": max(offsets, default=None),
        "alignment": matches,
        "current_gaps_ms": current_gaps,
        "angle_gaps_ms": measurement_gaps(measured_angle_times),
    }


def _eclipse_check(phases: tuple[EclipsePhase, ...], issues: list[EclipseIssue]) -> dict[str, object]:
    inconsistent = any(issue["status"] == "inconsistent" for issue in issues)
    insufficient = any(issue["status"] == "insufficient" for issue in issues)
    return {
        "status": _check_status(len(phases), inconsistent, insufficient),
        "paired_phases": len(phases),
        "issues": issues,
    }


def _is_mars_penumbra_in_day(phase: EclipsePhase) -> bool:
    is_mars_penumbra = phase.body == "MAR" and phase.phase == "PENUMBRA"
    return is_mars_penumbra and phase.span[0] < WINDOW_END_MS and phase.span[1] > WINDOW_START_MS


def analyse(snapshot: Snapshot) -> dict[str, object]:
    current_gaps = measurement_gaps(tuple(time for time, _ in snapshot.currents))
    phases, issues = eclipse_phases(snapshot.events)
    mars_penumbrae = [phase for phase in phases if _is_mars_penumbra_in_day(phase)]
    daily = snapshot.daily_context
    return {
        "eclipse_check": _eclipse_check(phases, issues),
        "geometry": check_geometry(snapshot.angles),
        "coverage": _coverage(snapshot, current_gaps),
        "eclipses": [
            _eclipse_summary(outer, phases, snapshot, current_gaps) for outer in mars_penumbrae
        ],
        "daily_eclipse_context": {
            "ltdata_minutes": daily[1][-2] if daily is not None else None,
            "evtf_mars_penumbra_ms_in_day": sum(
                min(outer.span[1], WINDOW_END_MS) - max(outer.span[0], WINDOW_START_MS)
                for outer in mars_penumbrae
            ),
        },
    }
