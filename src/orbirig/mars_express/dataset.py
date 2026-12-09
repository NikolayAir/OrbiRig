"""The recorded Mars Express case and its versioned input contract."""

import hashlib
import json
import math
from dataclasses import dataclass
from importlib.resources import files
from itertools import pairwise

from orbirig._strict_json import _load_strict_json, _StrictJSONError

DAY_MS = 86_400_000
WINDOW_START_MS = 1_239_753_600_000  # 15 April 2009, 00:00 UTC
WINDOW_END_MS = WINDOW_START_MS + DAY_MS
CURRENT_MARGIN_MS = 600_000
ANGLES_MARGIN_MS = 30_000
EVENT_MARGIN_MS = 7_200_000
SNAPSHOT_MAX_BYTES = 320 * 1024
SNAPSHOT_VERSION = 1
SNAPSHOT_FILENAME = "mars-express-2009-04-15.json"
ARCHIVE_NAME = "mars-express-power-3years.zip"
ARCHIVE_MD5 = "6ec708bfb25a124d8333f3e9f21a05a3"
ARCHIVE_SHA256 = "290b2053dbb336922ad13d9e159140a3141e51d0b481b5f1adffc33c03066e60"
CHANNELS = ("NPWD2372", "NPWD2721", "NPWD2771")
CHANNEL_GROUPS = ("AEXT", "BEXT", "BEXT")
ANGLE_NAMES = ("sa", "sx", "sy", "sz")
LTDATA_COLUMNS = (
    "ut_ms", "sunmars_km", "earthmars_km", "sunmarsearthangle_deg", "solarconstantmars",
    "eclipseduration_min", "occultationduration_min",
)

_MEMBER_ROOT = "mars-express-power-3years/train_set"
_PERIOD = "2008-08-22_2010-07-10"

type Value = float | None
type Samples = tuple[tuple[int, tuple[Value, ...]], ...]
type Events = tuple[tuple[int, str], ...]
type Pointings = tuple[tuple[int, int, str, bool], ...]
type DailyContext = tuple[int, tuple[float, ...]]


class SnapshotError(ValueError):
    """The recorded case cannot be read as a Mars Express snapshot."""


def source_members() -> dict[str, str]:
    return {
        "power": f"{_MEMBER_ROOT}/power--{_PERIOD}.csv",
        **{kind: f"{_MEMBER_ROOT}/context--{_PERIOD}--{kind}.csv"
           for kind in ("saaf", "evtf", "dmop", "ftl", "ltdata")},
    }


def source_metadata() -> dict[str, object]:
    return {
        "mission": "Mars Express",
        "dataset": "Mars Express Power Challenge dataset",
        "version": "1.0.0",
        "doi": "10.5281/zenodo.6327379",
        "archive": {"name": ARCHIVE_NAME, "publisher_md5": ARCHIVE_MD5, "sha256": ARCHIVE_SHA256},
        "members": source_members(),
        "attribution": "Marcus Märtens and Dario Izzo, European Space Agency (ESA)",
        "licence": "https://creativecommons.org/licenses/by/4.0/",
        "changes": "UTC window and channel selection with surrounding context. CSV converted to JSON.",
        "channel_group_reference": "https://kt.ijs.si/wp-content/uploads/2021/11/phd_aljaz_osojnik.pdf#page=127",
        "channels": [
            {"id": channel, "unit": "A", "group": group}
            for channel, group in zip(CHANNELS, CHANNEL_GROUPS, strict=True)
        ],
        "angles": {"unit": "deg", "columns": list(ANGLE_NAMES)},
        "selection": {
            "utc_date": "2009-04-15",
            "current_margin_ms": CURRENT_MARGIN_MS,
            "angles_margin_ms": ANGLES_MARGIN_MS,
            "event_margin_ms": EVENT_MARGIN_MS,
            "pointing": "intervals overlapping the UTC day",
        },
    }


def canonical_json(document: object) -> bytes:
    return (json.dumps(document, sort_keys=True, ensure_ascii=False, allow_nan=False, separators=(",", ":"))
            + "\n").encode("utf-8")


@dataclass(frozen=True, slots=True)
class Snapshot:
    currents: Samples
    angles: Samples
    events: Events
    commands: Events
    pointings: Pointings
    daily_context: DailyContext | None

    def document(self) -> dict[str, object]:
        daily_context = None
        if self.daily_context is not None:
            time, values = self.daily_context
            daily_context = [time, *values]

        return {
            "snapshot_version": SNAPSHOT_VERSION,
            "source": source_metadata(),
            "window_ms": [WINDOW_START_MS, WINDOW_END_MS],
            "currents": [[time, *values] for time, values in self.currents],
            "angles": [[time, *values] for time, values in self.angles],
            "events": [list(row) for row in self.events],
            "commands": [list(row) for row in self.commands],
            "pointings": [list(row) for row in self.pointings],
            "daily_context": daily_context,
        }


def _rows(value: object, width: int, maximum: int, field: str) -> list:
    if type(value) is not list or len(value) > maximum or any(type(row) is not list or len(row) != width for row in value):
        raise SnapshotError(f"{field} rows have an invalid shape or count")
    return value


def _time(value: object, start: int, end: int) -> int:
    if type(value) is not int or not start <= value < end:
        raise SnapshotError("a timestamp is outside its permitted window")
    return value


def _measurement(value: object) -> Value:
    if value is None:
        return None
    if type(value) is not int and type(value) is not float:
        raise SnapshotError("measurements must be finite numbers or null")
    try:
        measurement = float(value)
    except OverflowError as error:
        raise SnapshotError("a measurement exceeds numerical precision") from error
    if not math.isfinite(measurement):
        raise SnapshotError("measurements must be finite numbers or null")
    return measurement


def _label(value: object) -> str:
    if type(value) is not str or not value or len(value) > 160:
        raise SnapshotError("event or pointing text is invalid")
    return value


def _ordered(times: tuple[int, ...], *, unique: bool = True) -> None:
    if any(b < a or (unique and b == a) for a, b in pairwise(times)):
        raise SnapshotError("timestamps are out of order or repeat within a measurement stream")


def _samples(value: object, names: tuple[str, ...], margin: int, maximum: int, field: str) -> Samples:
    observations = tuple(
        (_time(row[0], WINDOW_START_MS - margin, WINDOW_END_MS + margin), tuple(map(_measurement, row[1:])))
        for row in _rows(value, 1 + len(names), maximum, field)
    )
    _ordered(tuple(time for time, _ in observations))
    return observations


def _events(value: object, margin: int, maximum: int, field: str) -> Events:
    events = tuple(
        (_time(time, WINDOW_START_MS - margin, WINDOW_END_MS + margin), _label(label))
        for time, label in _rows(value, 2, maximum, field)
    )
    _ordered(tuple(time for time, _ in events), unique=False)
    return events


def _pointings(value: object) -> Pointings:
    pointings = []
    for begin, end, label, comms in _rows(value, 4, 256, "pointing"):
        start_ms = _time(begin, WINDOW_START_MS - DAY_MS, WINDOW_END_MS)
        end_ms = _time(end, WINDOW_START_MS + 1, WINDOW_END_MS + DAY_MS + 1)
        if end_ms <= start_ms or type(comms) is not bool:
            raise SnapshotError("pointing interval or communications flag is invalid")
        pointings.append((start_ms, end_ms, _label(label), comms))
    _ordered(tuple(row[0] for row in pointings), unique=False)
    return tuple(pointings)


def _daily_context(value: object) -> DailyContext | None:
    if value is None:
        return None
    if type(value) is not list or len(value) != len(LTDATA_COLUMNS):
        raise SnapshotError("daily context has invalid columns")
    time = _time(value[0], WINDOW_START_MS, WINDOW_START_MS + 1)
    measures = tuple(map(_measurement, value[1:]))
    if any(measure is None for measure in measures):
        raise SnapshotError("daily context must contain finite values")
    return time, tuple(measure for measure in measures if measure is not None)


def _check_source(source: object) -> None:
    try:
        source_matches = canonical_json(source) == canonical_json(source_metadata())
    except (ValueError, RecursionError) as error:
        raise SnapshotError("invalid Mars Express source metadata") from error
    if not source_matches:
        raise SnapshotError("unsupported Mars Express source metadata")


def _snapshot_fields(value: object) -> dict:
    if type(value) is not dict or value.keys() != {
        "snapshot_version", "source", "window_ms", "currents", "angles", "events", "commands", "pointings", "daily_context",
    }:
        raise SnapshotError("unsupported Mars Express snapshot fields")
    if type(value["snapshot_version"]) is not int or value["snapshot_version"] != SNAPSHOT_VERSION:
        raise SnapshotError("unsupported Mars Express snapshot version")
    window = value["window_ms"]
    # Compare types too, because True == 1 and 1.0 == 1 in Python.
    if type(window) is not list or [type(time) for time in window] != [int, int]:
        raise SnapshotError("unsupported Mars Express observation day")
    if window != [WINDOW_START_MS, WINDOW_END_MS]:
        raise SnapshotError("unsupported Mars Express observation day")
    _check_source(value["source"])
    return value


def parse_snapshot(value: object) -> Snapshot:
    value = _snapshot_fields(value)
    return Snapshot(
        _samples(value["currents"], CHANNELS, CURRENT_MARGIN_MS, 4_000, "current"),
        _samples(value["angles"], ANGLE_NAMES, ANGLES_MARGIN_MS, 4_000, "angle"),
        _events(value["events"], EVENT_MARGIN_MS, 1_000, "event"),
        _events(value["commands"], 0, 2_000, "command"),
        _pointings(value["pointings"]),
        _daily_context(value["daily_context"]),
    )


def bundled_snapshot_sha256() -> str:
    return files("orbirig.mars_express").joinpath("data", SNAPSHOT_FILENAME + ".sha256").read_text(
        encoding="ascii",
    ).strip()


def load_bundled_snapshot() -> Snapshot:
    snapshot_file = files("orbirig.mars_express").joinpath("data", SNAPSHOT_FILENAME)
    with snapshot_file.open("rb") as stream:
        raw = stream.read(SNAPSHOT_MAX_BYTES + 1)
    if len(raw) > SNAPSHOT_MAX_BYTES or hashlib.sha256(raw).hexdigest() != bundled_snapshot_sha256():
        raise SnapshotError("the bundled Mars Express snapshot has an unexpected size or checksum")
    try:
        document = _load_strict_json(raw.decode("utf-8"), invalid_json_message="invalid Mars Express snapshot JSON")
        return parse_snapshot(document)
    except (UnicodeDecodeError, _StrictJSONError) as error:
        raise SnapshotError("invalid Mars Express snapshot JSON") from error
