"""Analytical reference cases independent of the recorded mission fixture."""

import pytest

from orbirig.mars_express.analysis import (
    AXIS_RESIDUAL_LIMIT,
    align_angles,
    analyse,
    check_geometry,
    eclipse_phases,
    measurement_gaps,
    phase_statistics,
)
from orbirig.mars_express.dataset import (
    WINDOW_START_MS,
    Events,
    Snapshot,
    load_bundled_snapshot,
)

T = WINDOW_START_MS


@pytest.mark.parametrize(
    ("angles", "status"),
    [
        ((180, 0, 90, 90), "consistent"),
        ((0, 90, 180, 90), "consistent"),
        ((90, 54.74, 54.74, 54.74), "consistent"),
        ((90, 54.73, 54.73, 54.73), "inconsistent"),
        ((90, 60, 60, 60), "inconsistent"),
        ((90, 0, 90, 181), "inconsistent"),
        ((90, None, 90, 90), "insufficient"),
    ],
)
def test_independent_axis_geometries(angles, status: str) -> None:
    result = check_geometry(((T + 10, angles),))
    assert result["status"] == status
    assert result["supported_at_ms"] == T + 10
    assert AXIS_RESIDUAL_LIMIT == pytest.approx(0.0002617993877991494)


def test_panel_angle_is_a_separate_range_check_and_missing_axes_are_visible() -> None:
    result = check_geometry(((T, (181, 90, 90, 0)), (T + 1, (None, 0, 90, None))))
    assert result["evaluated"] == 1
    assert result["status"] == "insufficient"
    assert result["missing_ms"] == [T + 1]
    assert result["panel_out_of_range_ms"] == [T]
    assert result["panel_missing_ms"] == [T + 1]


def test_geometry_points_to_the_earliest_observation_supporting_the_result() -> None:
    result = check_geometry((
        (T, (90, None, 90, 90)),
        (T + 1, (90, 60, 60, 60)),
        (T + 2, (90, 181, 90, 90)),
    ))
    assert result["status"] == "inconsistent"
    assert result["supported_at_ms"] == T + 1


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


def test_nearest_match_is_bounded_and_prefers_earlier_on_a_tie() -> None:
    assert align_angles((T, T + 3, T + 20, T + 30040, T + 30041), (T - 20, T + 20, T + 40)) == [
        (T, T - 20, -20),
        (T + 3, T + 20, 17),
        (T + 20, T + 20, 0),
        (T + 30040, T + 40, -30000),
        (T + 30041, None, None),
    ]
    assert align_angles((T,), ()) == [(T, None, None)]


def test_alignment_uses_angle_rows_with_measurements() -> None:
    snapshot = Snapshot(
        currents=(
            (T, (1.0, 2.0, 3.0)),
            (T + 80_000, (1.0, 2.0, 3.0)),
            (T + 125_000, (1.0, 2.0, 3.0)),
        ),
        angles=(
            (T, (None, None, None, None)),
            (T + 15_000, (90.0, None, None, None)),
            (T + 80_000, (None, None, None, None)),
            (T + 125_000, (None, 0.0, 90.0, 90.0)),
        ),
        events=(),
        commands=(),
        pointings=(),
        daily_context=None,
    )
    coverage = analyse(snapshot)["coverage"]
    assert isinstance(coverage, dict)
    assert coverage["day_angle_rows"] == 4
    assert coverage["alignment"] == [
        (T, T + 15_000, 15_000),
        (T + 80_000, None, None),
        (T + 125_000, T + 125_000, 0),
    ]
    assert coverage["matched_current_rows"] == 2
    assert coverage["largest_offset_ms"] == 15_000
    assert coverage["angle_gaps_ms"] == [(T + 15_000, T + 125_000)]


def test_current_gaps_require_more_than_70_seconds_even_for_empty_rows() -> None:
    snapshot = Snapshot(
        currents=(
            (T, (0.0, None, 1.0)),
            (T + 70_000, (None, None, None)),
            (T + 140_001, (4.0, None, None)),
        ),
        angles=((T + 70_000, (90.0, None, None, None)),),
        events=((T + 150_000, "MAR_PENUMBRA_START"), (T + 180_000, "MAR_PENUMBRA_END")),
        commands=(),
        pointings=(),
        daily_context=None,
    )
    result = analyse(snapshot)
    coverage = result["coverage"]
    assert isinstance(coverage, dict)
    assert coverage["current_gaps_ms"] == [(T + 70_000, T + 140_001)]
    assert coverage["day_current_rows"] == 3
    assert coverage["matched_current_rows"] == 1
    assert coverage["alignment"] == [
        (T, None, None), (T + 70_000, T + 70_000, 0), (T + 140_001, None, None),
    ]
    eclipses = result["eclipses"]
    assert isinstance(eclipses, list)
    before = eclipses[0]["before"]
    assert before["rows"] == 3
    assert before["coverage"] == "partial"
    assert before["channels"] == {
        "NPWD2372": {"count": 2, "mean_a": 2.0, "median_a": 2.0, "min_a": 0.0, "max_a": 4.0},
        "NPWD2721": {"count": 0, "mean_a": None, "median_a": None, "min_a": None, "max_a": None},
        "NPWD2771": {"count": 1, "mean_a": 1.0, "median_a": 1.0, "min_a": 1.0, "max_a": 1.0},
    }


@pytest.mark.parametrize(
    ("umbra_events", "expected_pointing", "umbra_rows", "umbra_mean_a"),
    [
        pytest.param(
            (
                (T + 20_000, "MAR_UMBRA_START"), (T + 30_000, "MAR_UMBRA_END"),
                (T + 40_000, "MAR_UMBRA_START"), (T + 50_000, "MAR_UMBRA_END"),
            ),
            [1, 2], 2, 3.0, id="first-of-two-umbrae",
        ),
        pytest.param((), [0], 0, None, id="penumbra-only"),
    ],
)
def test_pointing_uses_first_umbra_or_penumbra_entry_without_moving_the_windows(
    umbra_events: Events, expected_pointing: list[int], umbra_rows: int, umbra_mean_a: float | None,
) -> None:
    # Each window has a reading at its start and 99 A exactly at its excluded end.
    snapshot = Snapshot(
        currents=(
            (T - 590_000, (1.0, 0.0, 0.0)), (T + 10_000, (99.0, 0.0, 0.0)),
            (T + 20_000, (2.0, 0.0, 0.0)), (T + 30_000, (99.0, 0.0, 0.0)),
            (T + 40_000, (4.0, 0.0, 0.0)), (T + 50_000, (99.0, 0.0, 0.0)),
            (T + 60_000, (5.0, 0.0, 0.0)), (T + 660_000, (99.0, 0.0, 0.0)),
        ),
        angles=(),
        events=((T + 10_000, "MAR_PENUMBRA_START"), *umbra_events, (T + 60_000, "MAR_PENUMBRA_END")),
        commands=(),
        pointings=(
            (T + 10_000, T + 20_000, "SLEW", False),
            (T + 15_000, T + 25_000, "NADIR", False),
            (T + 20_000, T + 40_000, "EARTH", True),
            (T + 40_000, T + 60_000, "INERTIAL", False),
        ),
        daily_context=None,
    )
    eclipses = analyse(snapshot)["eclipses"]
    assert isinstance(eclipses, list)
    assert len(eclipses) == 1
    eclipse = eclipses[0]
    assert eclipse["pointing_at_entry"] == expected_pointing
    assert eclipse["before"]["windows_ms"] == ((T - 590_000, T + 10_000),)
    assert eclipse["after"]["windows_ms"] == ((T + 60_000, T + 660_000),)
    assert eclipse["before"]["channels"]["NPWD2372"]["mean_a"] == 1.0
    assert eclipse["after"]["channels"]["NPWD2372"]["mean_a"] == 5.0
    assert eclipse["umbra"]["rows"] == umbra_rows
    assert eclipse["umbra"]["channels"]["NPWD2372"]["mean_a"] == umbra_mean_a


def test_utc_day_selects_overlapping_penumbrae_and_preserves_source_indices() -> None:
    end = T + 86_400_000
    snapshot = Snapshot(
        currents=(
            (T - 1, (1.0, 2.0, 3.0)), (T, (1.0, 2.0, 3.0)),
            (end - 1, (1.0, 2.0, 3.0)), (end, (1.0, 2.0, 3.0)),
        ),
        angles=(), commands=(), pointings=(), daily_context=None,
        events=(
            (T - 1_000, "MAR_PENUMBRA_START"), (T, "MAR_PENUMBRA_END"),
            (end - 1, "MAR_PENUMBRA_START"), (end + 1, "MAR_PENUMBRA_END"),
        ),
    )
    result = analyse(snapshot)
    coverage = result["coverage"]
    assert isinstance(coverage, dict)
    assert coverage["alignment"] == [(T, None, None), (end - 1, None, None)]
    assert result["eclipse_check"] == {"status": "consistent", "paired_phases": 2, "issues": []}
    eclipses = result["eclipses"]
    assert isinstance(eclipses, list)
    assert [e["penumbra_ms"] for e in eclipses] == [(end - 1, end + 1)]
    assert eclipses[0]["penumbra_markers"] == (2, 3)


def test_phase_statistics_use_observed_values_and_half_open_bounds() -> None:
    points = ((T - 1, (99.0, None, 1.0)), (T, (1.0, None, 3.0)),
              (T + 50000, (5.0, 7.0, 3.0)), (T + 160000, (99.0, 2.0, 3.0)))
    gaps = measurement_gaps(tuple(t for t, _ in points))
    assert gaps == [(T + 50000, T + 160000)]
    result = phase_statistics(points, ((T, T + 160000),), gaps)
    assert result["rows"] == 2
    assert result["coverage"] == "partial"
    assert result["channels"] == {
        "NPWD2372": {"count": 2, "mean_a": 3.0, "median_a": 3.0, "min_a": 1.0, "max_a": 5.0},
        "NPWD2721": {"count": 1, "mean_a": 7.0, "median_a": 7.0, "min_a": 7.0, "max_a": 7.0},
        "NPWD2771": {"count": 2, "mean_a": 3.0, "median_a": 3.0, "min_a": 3.0, "max_a": 3.0},
    }
    empty = phase_statistics(points, ((T + 1, T + 2),), gaps)
    assert empty["coverage"] == "unavailable"
    assert empty["rows"] == 0


@pytest.mark.parametrize(
    ("offset_ms", "coverage"),
    [(69_999, "partial"), (70_000, "observed"), (70_001, "partial")],
)
def test_phase_statistics_check_both_edges_without_an_internal_gap(
    offset_ms: int, coverage: str,
) -> None:
    points = ((T + offset_ms, (2.0, 3.0, 4.0)),)
    result = phase_statistics(points, ((T, T + 140_000),), [])
    assert result["rows"] == 1
    assert result["coverage"] == coverage


@pytest.mark.parametrize(
    ("readings", "coverage"),
    [
        ((1.0, 2.0, 3.0), "observed"),
        ((1.0, None, 3.0), "partial"),
        ((None, None, None), "unavailable"),
    ],
)
def test_missing_values_affect_coverage_even_with_a_sample_on_the_boundary(
    readings: tuple[float | None, ...], coverage: str,
) -> None:
    result = phase_statistics(((T, readings),), ((T, T + 70_000),), [])
    assert result["rows"] == 1
    assert result["coverage"] == coverage


def test_phase_statistics_keep_finite_averages_for_large_readings() -> None:
    result = phase_statistics(
        ((T, (1e308, -1e308, 1e308)), (T + 1, (1e308, -1e308, -1e308))),
        ((T, T + 2),), [],
    )
    assert result["channels"] == {
        "NPWD2372": {"count": 2, "mean_a": 1e308, "median_a": 1e308, "min_a": 1e308, "max_a": 1e308},
        "NPWD2721": {"count": 2, "mean_a": -1e308, "median_a": -1e308, "min_a": -1e308, "max_a": -1e308},
        "NPWD2771": {"count": 2, "mean_a": 0.0, "median_a": 0.0, "min_a": -1e308, "max_a": 1e308},
    }


def test_recorded_eclipses_and_statistics_match_the_source_csv() -> None:
    # Reference intervals and statistics read directly from the EVTF and POWER CSVs.
    result = analyse(load_bundled_snapshot())
    assert result["eclipse_check"] == {"status": "consistent", "paired_phases": 8, "issues": []}
    eclipses = result["eclipses"]
    assert isinstance(eclipses, list)
    assert [eclipse["penumbra_ms"] for eclipse in eclipses] == [
        (1239756177000, 1239758581000),
        (1239781010000, 1239783404000),
        (1239805842000, 1239808226000),
        (1239830675000, 1239833049000),
    ]
    assert [eclipse["umbra_ms"] for eclipse in eclipses] == [
        ((1239756199000, 1239758570000),),
        ((1239781032000, 1239783393000),),
        ((1239805864000, 1239808214000),),
        ((1239830697000, 1239833037000),),
    ]
    umbra = [eclipse["umbra"]["channels"]["NPWD2372"] for eclipse in eclipses]
    assert [channel["count"] for channel in umbra] == [75, 74, 74, 73]
    assert [channel["mean_a"] for channel in umbra] == pytest.approx(
        [0.159806464, 0.177273421622, 0.202377551351, 0.093402115068], abs=1e-12,
    )
    assert [channel["median_a"] for channel in umbra] == [0.0021852, 0.0021852, 0.368583, 0.001821]
    assert eclipses[0]["before"]["channels"]["NPWD2721"]["mean_a"] == pytest.approx(0.326967421053)
    assert eclipses[1]["after"]["channels"]["NPWD2771"]["count"] == 18
    assert eclipses[1]["after"]["channels"]["NPWD2771"]["max_a"] == 0.201381
    assert result["daily_eclipse_context"] == {
        "ltdata_minutes": 40.0666666666667,
        "evtf_mars_penumbra_ms_in_day": 9_556_000,
    }
