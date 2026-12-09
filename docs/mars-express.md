# Recorded Mars Express telemetry

The recorded case covers 15 April 2009 UTC from the European Space Agency's
[Mars Express Power Challenge dataset, version 1.0.0](https://doi.org/10.5281/zenodo.6327379).
It includes measured currents for NPWD2372, NPWD2721 and NPWD2771 in amperes,
solar aspect angles in degrees, eclipse events, pointing intervals and command
entries. The source command identifiers are preserved. The published channel
hierarchy places NPWD2372 in AEXT and the other two lines in BEXT in
[Figure 6.1 of Osojnik's dissertation](https://kt.ijs.si/wp-content/uploads/2021/11/phd_aljaz_osojnik.pdf#page=127).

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
