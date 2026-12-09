"""Recorded Mars Express observations and strict snapshot validation."""

import hashlib
import json
from pathlib import Path

import pytest

from orbirig.mars_express import dataset
from orbirig.mars_express.dataset import (
    SNAPSHOT_FILENAME,
    WINDOW_END_MS,
    WINDOW_START_MS,
    SnapshotError,
    bundled_snapshot_sha256,
    canonical_json,
    load_bundled_snapshot,
    parse_snapshot,
)


def test_bundled_snapshot_preserves_samples_in_the_selected_utc_day() -> None:
    snapshot = load_bundled_snapshot()
    currents = [row for row in snapshot.currents if WINDOW_START_MS <= row[0] < WINDOW_END_MS]
    angles = [row for row in snapshot.angles if WINDOW_START_MS <= row[0] < WINDOW_END_MS]
    assert len(currents) == 2693
    assert len(angles) == 1440
    assert currents[:2] == [
        (1239753608454, (0.001821, 0.159668, 0.201381)),
        (1239753864438, (0.001821, 0.159668, 0.221519)),
    ]
    assert currents[-1] == (1239839976432, (0.373872, 0.159668, 0.201381))
    assert angles[0] == (1239753611000, (0.12, 21.5, 89.9, 68.5))
    assert snapshot.commands[0] == (1239754009000, "ASSSF06A0")
    assert snapshot.pointings[-1] == (1239835990000, 1239844635000, "EARTH", False)
    assert snapshot.daily_context is not None
    assert snapshot.daily_context[0] == 1239753600000
    assert snapshot.daily_context[1][-2] == 40.0666666666667
    assert hashlib.sha256(canonical_json(snapshot.document())).hexdigest() == bundled_snapshot_sha256()


def test_snapshot_retains_the_four_recorded_eclipses_in_source_order() -> None:
    snapshot = load_bundled_snapshot()
    eclipse_events = [
        (time, label)
        for time, label in snapshot.events
        if WINDOW_START_MS <= time < WINDOW_END_MS and label.startswith(("MAR_PENUMBRA_", "MAR_UMBRA_"))
    ]
    assert eclipse_events == [
        (1239756177000, "MAR_PENUMBRA_START"),
        (1239756199000, "MAR_UMBRA_START"),
        (1239758570000, "MAR_UMBRA_END"),
        (1239758581000, "MAR_PENUMBRA_END"),
        (1239781010000, "MAR_PENUMBRA_START"),
        (1239781032000, "MAR_UMBRA_START"),
        (1239783393000, "MAR_UMBRA_END"),
        (1239783404000, "MAR_PENUMBRA_END"),
        (1239805842000, "MAR_PENUMBRA_START"),
        (1239805864000, "MAR_UMBRA_START"),
        (1239808214000, "MAR_UMBRA_END"),
        (1239808226000, "MAR_PENUMBRA_END"),
        (1239830675000, "MAR_PENUMBRA_START"),
        (1239830697000, "MAR_UMBRA_START"),
        (1239833037000, "MAR_UMBRA_END"),
        (1239833049000, "MAR_PENUMBRA_END"),
    ]


@pytest.mark.parametrize(("checksum_matches", "message"), [
    (False, "checksum"),
    (True, "invalid Mars Express snapshot JSON"),
])
def test_bundled_snapshot_rejects_replaced_json(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, checksum_matches: bool, message: str,
) -> None:
    raw = b'{"source":{"version":"1.0.0","version":"2.0.0"}}'
    checksum = hashlib.sha256(raw).hexdigest() if checksum_matches else bundled_snapshot_sha256()
    data = tmp_path / "data"
    data.mkdir()
    (data / SNAPSHOT_FILENAME).write_bytes(raw)
    (data / f"{SNAPSHOT_FILENAME}.sha256").write_text(checksum + "\n", encoding="ascii")
    monkeypatch.setattr(dataset, "files", lambda _package: tmp_path)
    with pytest.raises(SnapshotError, match=message):
        load_bundled_snapshot()


def _edited(path: tuple[object, ...], value: object) -> dict:
    document = json.loads(canonical_json(load_bundled_snapshot().document()))
    target = document
    for key in path[:-1]:
        target = target[key]
    target[path[-1]] = value
    return document


@pytest.mark.parametrize(("path", "value", "message"), [
    (("extra",), 1, "snapshot fields"),
    (("snapshot_version",), 2, "snapshot version"),
    (("window_ms",), [True, WINDOW_END_MS], "observation day"),
    (("window_ms",), [WINDOW_START_MS, WINDOW_END_MS + 1], "observation day"),
    (("source", "doi"), "10.0000/other", "source metadata"),
    (("currents", 0), [WINDOW_START_MS, 1.0, 2.0], "shape or count"),
    (("currents", 0, 0), WINDOW_START_MS - 600_001, "permitted window"),
    (("currents", 0, 1), 10**400, "numerical precision"),
    (("currents", 0, 1), "0.1", "finite numbers or null"),
    (("events", 0, 1), "", "text is invalid"),
    (("events", 0, 1), "X" * 161, "text is invalid"),
    (("pointings", 0, 0), 1239755407000, "pointing interval"),
    (("pointings", 0, 3), "TRUE", "communications flag"),
    (("daily_context",), [WINDOW_START_MS, 1.0, 2.0, 3.0, 4.0, None, 0.0], "finite values"),
    (("daily_context",), [WINDOW_START_MS, 1.0], "invalid columns"),
])
def test_snapshot_reader_rejects_untrusted_values(path: tuple[object, ...], value: object, message: str) -> None:
    with pytest.raises(SnapshotError, match=message):
        parse_snapshot(_edited(path, value))
