# Recorded Mars Express telemetry

The European Space Agency's [Mars Express orbiter](https://www.esa.int/articles/about-us/directorates/science/mars-express/mars-express-orbiter-instruments)
carries instruments that study the surface, subsurface and atmosphere of Mars.
OrbiRig uses archived engineering telemetry from the spacecraft. The bundled
case covers four eclipses on 15 April 2009 UTC.

ESA's [Mars Express Power Challenge dataset, version 1.0.0](https://doi.org/10.5281/zenodo.6327379)
contains electrical current measurements for [33 thermal power lines](https://kelvins.esa.int/mars-express-power-challenge/data/).
The bundled case includes readings in amperes (A) from three of these lines.
These readings alone cannot establish the spacecraft's total power consumption
or the battery's state of charge.

[Figure 6.1 of Osojnik's dissertation](https://kt.ijs.si/wp-content/uploads/2021/11/phd_aljaz_osojnik.pdf#page=127)
groups NPWD2372 under AEXT and both NPWD2721 and NPWD2771 under BEXT.
The excerpt also includes solar aspect angles in degrees, eclipse events,
pointing intervals and command entries with their original identifiers.

When you first open an investigation, the browser shows **Comparison** if a
complete Mars penumbra interval overlaps the UTC day. Otherwise, it shows
**Day timeline**. Reloading the same observations keeps your current view.
In **Day timeline** or an individual eclipse you can step
through current rows and solar-angle rows independently on the shared UTC scale.
See the [Telemetry investigation workflow](web-interface.md#telemetry-investigation).
The sections below explain how to reproduce the excerpt and recheck saved evidence offline.

## Observation window

The JSON includes the exact member filenames, selection and attribution. The
day starts at 00:00 UTC on 15 April and ends just before 00:00 UTC on 16 April.
The excerpt includes ten minutes of current readings, thirty seconds of angles
and two hours of event records on each side. Pointing intervals are included
when they overlap the day. The excerpt keeps the original Unix millisecond
timestamps and record order. Missing measurements are stored as JSON `null`.

The source files and their fields are described in the
[ESA file guide](https://kelvins.esa.int/mars-express-power-challenge/data/).

## Load the bundled excerpt

The installed Python package reads the excerpt offline and checks its SHA-256
and JSON structure before returning the observations.

```python
from orbirig.mars_express.dataset import load_bundled_snapshot

snapshot = load_bundled_snapshot()
```

The [packaged data notice](../src/orbirig/mars_express/data/LICENCE.txt)
credits Marcus Märtens, Dario Izzo and ESA and describes the selection and
conversion. The excerpt is shared under the
[CC BY 4.0 licence](https://creativecommons.org/licenses/by/4.0/).

## Reproduce the excerpt

Save the original ZIP as `build/mars-express-power-3years.zip` in a development
checkout. The `build/` directory is ignored by Git. Run these commands from the
repository root after setting up the [development environment](../CONTRIBUTING.md#python-environment).

```bash
uv run --no-sync python scripts/prepare_mars_express.py build/mars-express-power-3years.zip build/mars-express
cmp build/mars-express/mars-express-2009-04-15.json src/orbirig/mars_express/data/mars-express-2009-04-15.json
cmp build/mars-express/mars-express-2009-04-15.json.sha256 src/orbirig/mars_express/data/mars-express-2009-04-15.json.sha256
```

The script checks the publisher's MD5 and a pinned SHA-256 before reading the
original CSV files directly from the ZIP. Both `cmp` commands succeed when the
generated JSON and checksum match the bundled files byte for byte.

## Analyse the recorded eclipses

`analyse(snapshot)` in `orbirig.mars_express.analysis` compares electrical
currents around Mars eclipses in the snapshot. It pairs the EVTF start and end
records for the partial shadow (penumbra) and full shadow (umbra) of each
body in source order. A full-shadow interval must fit between the paired
penumbra boundaries of the same body. The time from penumbra entry to exit
includes any full shadow within those boundaries. An incomplete pair leaves
insufficient context. Repeated starts and contradictory boundaries are
reported as inconsistencies.

ESA describes the LTDATA eclipse duration as a daily total under **Context data**
in the [dataset field guide](https://kelvins.esa.int/mars-express-power-challenge/data/).
On 15 April 2009, LTDATA records 40 minutes 4 seconds. The four complete Mars
penumbrae in EVTF total 159 minutes 16 seconds within the UTC day. The first
EVTF interval has the same duration as the LTDATA value. The reason for the
difference between the daily values is unknown. The analysis reports them
separately and uses the EVTF boundaries to place the current readings.

### Compare current readings

The analysis compares the ten minutes before penumbra entry, full shadow and
the ten minutes after penumbra exit. Each interval includes its start and
excludes its end. For each channel, the sample count, mean, median, minimum
and maximum use the available readings in amperes. The arithmetic mean gives
each available reading equal weight, regardless of the interval between samples.
The row count includes rows with missing readings. Each channel's statistics
exclude its missing values. A channel with no readings has a count of zero
and `null` statistics.

Gap detection uses every current row's timestamp, even when all three
readings are missing. The analysis reports a gap only when consecutive
rows are more than 70 seconds apart. This threshold allows the usual
30- or 60-second spacing described in the [ESA file guide](https://kelvins.esa.int/mars-express-power-challenge/data/).

Coverage is unavailable when all three channels lack readings. Otherwise,
coverage is partial if a value is missing, a window extends beyond the
excerpt or a gap overlaps a window. Coverage is also partial if a window
contains no rows or the first or last row lies more than 70 seconds from
the corresponding boundary.

### Check and align Sun angles

The squared cosines of the three spacecraft-axis angles (`sx`, `sy` and
`sz`) sum to one for a consistent Sun direction. Rounding each angle to the
nearest hundredth of a degree can change its squared cosine by at most
0.005 degrees expressed in radians. The check allows about 0.000262 for the
three angles combined.

The analysis reports missing panel-normal angles (`sa`) and values outside
0–180° separately. Neither affects the spacecraft-axis check. In **Recorded
data checks**, each panel-angle finding links to its first affected record.
The spacecraft-axis check links to the earliest record supporting its overall
result when such a record is available.

For each current row in the UTC day, even if all three readings are missing,
the analysis looks for the nearest solar-angle record with at least one
measured angle within 30 seconds in either direction.
A tie uses the earlier record. The result keeps both source timestamps and the
signed offset in milliseconds, calculated as the angle time minus the current
time. Unmatched rows are identified explicitly.

The angle row count includes every source angle record in the day. Gap
detection uses timestamps with measured angles.

These results describe the recorded observations and their internal
consistency. The command records and pointing intervals provide context for
reviewing changes in current.

## Save and recheck an investigation

The installed Python package can generate and reopen investigation JSON
offline. The saved file contains the observations, their source, analysis
settings and results. The file format, embedded snapshot and analysis rules
have their own versions, independent of the OrbiRig package version.

| Top-level field | Meaning |
| --- | --- |
| `schema_version` | Integer `1`, the investigation file format. |
| `document_type` | `mars_express_investigation`. |
| `analysis_version` | Integer `1`, the analysis rules. |
| `configuration` | Analysis settings, including comparison windows, time-matching and data-gap thresholds. |
| `snapshot` | The observations, source metadata and selection window, with `snapshot_version` set to integer `1`. |
| `snapshot_sha256` | SHA-256 digest of the canonical snapshot JSON. |
| `matches_bundled_snapshot` | Boolean recording whether that digest matches the packaged checksum. |
| `results` | Calculated eclipse statistics, coverage, alignment and recorded data checks. |

For each eclipse, analysis version 1 selects the start of the first paired
Mars umbra fully enclosed by the penumbra. If there is no such umbra, it
uses penumbra entry. The `pointing_at_entry` field lists the zero-based
indices in `snapshot.pointings` of all pointing intervals covering that
instant. Each interval includes its start and excludes its end. The comparison
windows before and after the eclipse always use the penumbra boundaries.

```python
from pathlib import Path

from orbirig.mars_express.evidence import example_evidence, inspect_investigation

saved_file = Path("mars-express-investigation.json")
saved_file.write_bytes(example_evidence())
reopened = inspect_investigation(saved_file.read_bytes())
```

On reopening, Python validates the file and calculates the SHA-256 of the
canonical snapshot JSON. It recalculates the findings and statistics from
the embedded observations and checks the entire saved document against the
rebuilt result. Valid evidence can contain inconsistent or incomplete
observations. Malformed files and results that disagree with the recalculation
raise `InvestigationEvidenceError`.

The [investigation architecture](architecture.md#recorded-mars-express-investigations)
shows both the bundled example and the saved evidence reconstruction paths.

The `matches_bundled_snapshot` field reports a separate comparison between the
recomputed SHA-256 and the packaged checksum. A match identifies the bundled
observations by content. The [data notice](../src/orbirig/mars_express/data/LICENCE.txt)
and archive checks describe where those observations came from.

## Use the HTTP endpoints

The optional FastAPI server provides two operations for this evidence.

- `GET /api/telemetry/mars-express/example` returns the bundled investigation
  as JSON.
- `POST /api/telemetry/mars-express/inspect` accepts the saved UTF-8 JSON in
  the request body with `Content-Type: application/json`. It returns the
  recalculated investigation as canonical JSON.

The inspection request can contain up to 512 KiB. An unsupported content
type returns HTTP 415, a larger body returns HTTP 413, and invalid evidence
returns HTTP 422. A valid file with findings of inconsistency still returns
the investigation.
