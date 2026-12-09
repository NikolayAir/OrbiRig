"""Pair the recorded Mars Express eclipse markers."""

import re
from dataclasses import dataclass
from typing import Literal, TypedDict

from orbirig.mars_express.dataset import Events

_ECLIPSE_MARKER = re.compile(r"(MAR|PHO|DEI)_(PENUMBRA|UMBRA)_(START|END)")

type Span = tuple[int, int]
type _PhaseKey = tuple[str, str]
type _IssueStatus = Literal["inconsistent", "insufficient"]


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
