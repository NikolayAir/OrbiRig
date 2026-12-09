"""Extract the pinned Mars Express observation window from the original Kelvins ZIP."""

import argparse
import csv
import hashlib
from collections.abc import Callable
from io import TextIOWrapper
from pathlib import Path
from zipfile import ZipFile

from orbirig.mars_express.dataset import (
    ANGLE_NAMES,
    ANGLES_MARGIN_MS,
    ARCHIVE_MD5,
    ARCHIVE_SHA256,
    CHANNELS,
    CURRENT_MARGIN_MS,
    EVENT_MARGIN_MS,
    LTDATA_COLUMNS,
    SNAPSHOT_FILENAME,
    SNAPSHOT_VERSION,
    WINDOW_END_MS,
    WINDOW_START_MS,
    canonical_json,
    parse_snapshot,
    source_members,
    source_metadata,
)


def check_archive(archive: Path) -> None:
    md5 = hashlib.md5(usedforsecurity=False)
    sha256 = hashlib.sha256()
    with archive.open("rb") as file:
        while chunk := file.read(1024 * 1024):
            md5.update(chunk)
            sha256.update(chunk)
    if md5.hexdigest() != ARCHIVE_MD5 or sha256.hexdigest() != ARCHIVE_SHA256:
        raise ValueError("archive checksums differ from the pinned Mars Express release")


def read_window(
    archive: ZipFile,
    member: str,
    *,
    margin: int,
    columns: tuple[str, ...],
    convert: Callable[[list[str]], list],
    end_index: int = 0,
) -> list[list]:
    """Read the selected columns in source order using half-open bounds."""
    result = []
    start = WINDOW_START_MS - margin
    stop = WINDOW_END_MS + margin
    with TextIOWrapper(archive.open(member), encoding="utf-8-sig", newline="") as file:
        rows = csv.reader(file)
        header = next(rows)
        if len(set(header)) != len(header) or header[0] != columns[0]:
            raise ValueError(f"{member} has an unexpected header")
        indices = [header.index(column) for column in columns]
        for row in rows:
            begin = int(row[0])
            if begin >= stop:
                break
            if (end_index > 0 and int(row[end_index]) > start) or (end_index == 0 and begin >= start):
                result.append(convert([row[index] for index in indices]))
    return result


def numeric_row(row: list[str]) -> list:
    return [int(row[0]), *[float(value) if value else None for value in row[1:]]]


def event_row(row: list[str]) -> list:
    return [int(row[0]), row[1]]


def pointing_row(row: list[str]) -> list:
    if row[3] not in ("TRUE", "FALSE"):
        raise ValueError("unexpected communications flag")
    return [int(row[0]), int(row[1]), row[2], row[3] == "TRUE"]


def extract_snapshot(archive: ZipFile) -> bytes:
    members = source_members()

    def measurements(kind: str, margin: int, columns: tuple[str, ...]) -> list[list]:
        return read_window(archive, members[kind], margin=margin, columns=columns, convert=numeric_row)

    daily_rows = measurements("ltdata", 0, LTDATA_COLUMNS)
    if len(daily_rows) != 1 or daily_rows[0][0] != WINDOW_START_MS:
        raise ValueError("unexpected LTDATA records for the selected day")
    document = {
        "snapshot_version": SNAPSHOT_VERSION,
        "source": source_metadata(),
        "window_ms": [WINDOW_START_MS, WINDOW_END_MS],
        "currents": measurements("power", CURRENT_MARGIN_MS, ("ut_ms", *CHANNELS)),
        "angles": measurements("saaf", ANGLES_MARGIN_MS, ("ut_ms", *ANGLE_NAMES)),
        "events": read_window(
            archive, members["evtf"], margin=EVENT_MARGIN_MS, columns=("ut_ms", "description"), convert=event_row,
        ),
        "commands": read_window(
            archive, members["dmop"], margin=0, columns=("ut_ms", "subsystem"), convert=event_row,
        ),
        "pointings": read_window(
            archive, members["ftl"], margin=0, columns=("utb_ms", "ute_ms", "type", "flagcomms"),
            convert=pointing_row, end_index=1,
        ),
        "daily_context": daily_rows[0],
    }
    return canonical_json(parse_snapshot(document).document())


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive", type=Path)
    parser.add_argument("output_directory", type=Path)
    args = parser.parse_args()
    check_archive(args.archive)
    with ZipFile(args.archive) as archive:
        raw = extract_snapshot(archive)
    args.output_directory.mkdir(parents=True, exist_ok=True)
    (args.output_directory / SNAPSHOT_FILENAME).write_bytes(raw)
    digest = hashlib.sha256(raw).hexdigest()
    (args.output_directory / (SNAPSHOT_FILENAME + ".sha256")).write_text(
        digest + "\n", encoding="ascii", newline="\n",
    )
    print(f"{SNAPSHOT_FILENAME} ({len(raw):,} bytes), SHA-256 {digest}")


if __name__ == "__main__":
    main()
