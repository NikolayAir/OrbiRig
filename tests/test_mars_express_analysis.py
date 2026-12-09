"""Independent checks of recorded eclipse phase pairing."""

from orbirig.mars_express.analysis import eclipse_phases
from orbirig.mars_express.dataset import WINDOW_START_MS, Events

T = WINDOW_START_MS


def test_pairs_a_boundary_crossing_penumbra_and_a_partial_eclipse_by_body() -> None:
    events: Events = (
        (T - 10, "MAR_PENUMBRA_START"),
        (T - 3, "MAR_UMBRA_START"),
        (T + 20, "PHO_PENUMBRA_START"),
        (T + 30, "MAR_UMBRA_END"),
        (T + 50, "MAR_PENUMBRA_END"),
        (T + 90, "PHO_PENUMBRA_END"),
    )
    phases, issues = eclipse_phases(events)
    assert not issues
    assert [(p.body, p.phase, p.span, p.marker_indices) for p in phases] == [
        ("MAR", "PENUMBRA", (T - 10, T + 50), (0, 4)),
        ("MAR", "UMBRA", (T - 3, T + 30), (1, 3)),
        ("PHO", "PENUMBRA", (T + 20, T + 90), (2, 5)),
    ]


def test_open_boundary_is_insufficient_and_keeps_real_markers() -> None:
    phases, issues = eclipse_phases((
        (T + 10, "MAR_UMBRA_START"),
        (T + 20, "MAR_UMBRA_END"),
        (T + 25, "MAR_PENUMBRA_END"),
        (T + 100, "PHO_PENUMBRA_START"),
    ))
    assert [(p.phase, p.span) for p in phases] == [("UMBRA", (T + 10, T + 20))]
    assert [(i["status"], i["code"], i["marker_indices"]) for i in issues] == [
        ("insufficient", "starting_boundary_missing", [2]),
        ("insufficient", "ending_boundary_missing", [3]),
        ("insufficient", "enclosing_penumbra_missing", [0, 1]),
    ]


def test_repeated_and_cross_body_markers_cannot_create_valid_intervals() -> None:
    phases, issues = eclipse_phases((
        (T, "MAR_PENUMBRA_START"),
        (T + 5, "MAR_PENUMBRA_START"),
        (T + 10, "PHO_PENUMBRA_START"),
        (T + 20, "MAR_UMBRA_START"),
        (T + 30, "MAR_UMBRA_END"),
        (T + 40, "MAR_PENUMBRA_END"),
        (T + 50, "PHO_PENUMBRA_END"),
    ))
    assert not any(p.body == "MAR" and p.phase == "PENUMBRA" for p in phases)
    assert [(i["status"], i["code"]) for i in issues] == [
        ("inconsistent", "repeated_start"),
        ("inconsistent", "umbra_outside_penumbra"),
    ]


def test_zero_duration_and_a_second_end_are_inconsistent() -> None:
    _, issues = eclipse_phases((
        (T, "MAR_UMBRA_START"), (T, "MAR_UMBRA_END"), (T + 1, "MAR_UMBRA_END"),
    ))
    assert [i["code"] for i in issues] == ["nonpositive_duration", "unexpected_end"]
