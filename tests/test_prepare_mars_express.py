"""Reproducible extraction from the pinned Kelvins archive format."""

import hashlib
import json
from io import BytesIO
from pathlib import Path
from zipfile import ZipFile

import pytest

from orbirig.mars_express.dataset import source_members
from scripts import prepare_mars_express


def test_extraction_preserves_source_values_and_keeps_context_at_the_boundaries() -> None:
    start, end = 1239753600000, 1239840000000
    source_rows = {
        "power": f"ut_ms,NPWD2771,NPWD2721,NPWD2372\n"
                 f"{start - 600001},1,2,3\n{start - 600000},1,,3\n{end},0.12,0.2,0.37\n"
                 f"{end + 600000},0,0,0\n",
        "saaf": f"ut_ms,sa,sx,sy,sz\n"
                f"{start - 30001},0,0,0,0\n{start - 30000},18,0,90,90\n"
                f"{end + 29999},19,0,90,90\n{end + 30000},0,0,0,0\n",
        "evtf": f"ut_ms,description\n"
                f"{start - 7200001},EXCLUDED\n{start - 7200000},MAR_PENUMBRA_START\n"
                f"{end + 7199999},MAR_PENUMBRA_END\n{end + 7200000},EXCLUDED\n",
        "dmop": f"ut_ms,subsystem\n{start - 1},EXCLUDED\n{start},ASSSF06A0\n{end},EXCLUDED\n",
        "ftl": f"utb_ms,ute_ms,type,flagcomms\n"
               f"{start - 1200},{start},EXCLUDED,FALSE\n"
               f"{start - 1100},{start + 1100},EARTH,TRUE\n"
               f"{end - 1100},{end + 1100},EARTH,FALSE\n"
               f"{end},{end + 1200},EXCLUDED,FALSE\n",
        "ltdata": "ut_ms,sunmars_km,earthmars_km,sunmarsearthangle_deg,solarconstantmars,"
                  f"eclipseduration_min,occultationduration_min\n{start},1,2,3,4,0,0\n",
    }
    contents = BytesIO()
    with ZipFile(contents, "w") as archive:
        for kind, filename in source_members().items():
            archive.writestr(filename, source_rows[kind])
    with ZipFile(contents) as archive:
        raw = prepare_mars_express.extract_snapshot(archive)
        assert prepare_mars_express.extract_snapshot(archive) == raw
    document = json.loads(raw)
    assert document["currents"] == [[start - 600000, 3.0, None, 1.0], [end, 0.37, 0.2, 0.12]]
    assert document["angles"] == [
        [start - 30000, 18.0, 0.0, 90.0, 90.0],
        [end + 29999, 19.0, 0.0, 90.0, 90.0],
    ]
    assert document["events"] == [
        [start - 7200000, "MAR_PENUMBRA_START"],
        [end + 7199999, "MAR_PENUMBRA_END"],
    ]
    assert document["commands"] == [[start, "ASSSF06A0"]]
    assert document["pointings"] == [
        [start - 1100, start + 1100, "EARTH", True],
        [end - 1100, end + 1100, "EARTH", False],
    ]
    assert document["daily_context"] == [start, 1.0, 2.0, 3.0, 4.0, 0.0, 0.0]


@pytest.mark.parametrize("mismatched_checksum", ["ARCHIVE_MD5", "ARCHIVE_SHA256"])
def test_preparation_refuses_either_checksum_mismatch(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, mismatched_checksum: str,
) -> None:
    archive = tmp_path / "mars-express-power-3years.zip"
    raw = b"fixture archive contents"
    archive.write_bytes(raw)
    md5 = hashlib.md5(raw, usedforsecurity=False).hexdigest()
    sha256 = hashlib.sha256(raw).hexdigest()
    monkeypatch.setattr(prepare_mars_express, "ARCHIVE_MD5", md5)
    monkeypatch.setattr(prepare_mars_express, "ARCHIVE_SHA256", sha256)
    monkeypatch.setattr(prepare_mars_express, mismatched_checksum, "different")
    with pytest.raises(ValueError, match="archive checksums differ"):
        prepare_mars_express.check_archive(archive)
