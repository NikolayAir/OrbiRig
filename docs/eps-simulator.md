# EPS eclipse simulator

OrbiRig runs a separate electrical power subsystem (EPS) simulator and checks its readings against independent requirements for the selected eclipse scenario. Choose `eps_eclipse` (model 1) for an immediate switch between sunlight and full shadow. Choose `eps_eclipse_partial_shadow` (model 2) to see how reduced solar generation on entry and exit affects stored energy and when the simulated spacecraft enters SAFE, its protective mode.

Choose `eps_eclipse_circular` (model 3) in the [CLI or HTTP API](simulation-verification.md#run-and-replay) to investigate a transition that takes place between reports. At 720 s the simulator reports 60 W and at 780 s it reports 0 W. Across those 60 s the model supplies 554.428535 J. Neither endpoint power alone gives that energy.

With no fault, the simulated spacecraft enters SAFE at 43:00 in `eps_eclipse_partial_shadow` and at 40:00 in `eps_eclipse` (minutes:seconds). At 60:00, the battery in the partial-shadow run holds 139,200 J, which is 7,200 J (2 Wh) more than in `eps_eclipse`.

## Model

All scenarios use the same battery, controller, loads and reporting times. The eclipse timing and solar power rows below describe models 1 and 2. Model 3 uses a [fixed circular track](#circular-eclipse).

| Quantity | Value |
| --- | --- |
| Battery capacity | 360,000 J (100 Wh) |
| Initial stored energy | 144,000 J (40 Wh) |
| Timeline | 0 to 3,600 s inclusive in 60 s steps (61 deliveries) |
| Eclipse | 600 s inclusive to 3,000 s exclusive |
| Solar generation | 60 W in sunlight, 0 W in full shadow and fixed steps in partial shadow |
| NOMINAL consumption | 18 W base and 12 W payload |
| SAFE consumption | 10 W base and 0 W payload in the baseline |
| SAFE entry threshold | 108,000 J (30% of capacity) |

The target starts in NOMINAL with the specified initial energy. At each later sample it carries forward energy from the preceding interval and enters SAFE if energy is at or below the threshold. SAFE remains latched through the final sample, including after charging raises energy above the threshold.

For models 1 and 2, at the start of each 60 s interval the simulator uses the solar power and loads at time `t` to compute stored energy at `t + 60`. These power values apply over `[t, t + 60)`. The final reading at 3,600 s has no following interval.

```text
E(t + 60) = clamp(E(t) + 60 * (P_solar(t) - P_base(t) - P_payload(t)), 0, 360000)
```

In this equation, time is in seconds, power in watts and stored energy in joules. A watt-second is a joule. Charging and discharging use an ideal, lossless balance with fixed generation and loads within each interval. The clamp discards surplus above capacity and limits stored energy to zero during an energy shortfall. The specified timeline stays within the limits.

At the zero-energy floor, the energy balance still uses the configured load demand. The model does not calculate how much power the equipment actually receives during a shortfall or simulate equipment shutdown. The timeline advances in simulation steps independently of wall-clock time. In models 1 and 2, both solar generation and loads change at sampling boundaries. In model 3, solar generation can also change between samples.

## Solar generation and stored energy

Models 1 and 2 start in sunlight. The table gives the power held from each listed time up to the next change. The final report at 3,600 s still shows 60 W.

| Start (s) | `eps_eclipse` (W) | `eps_eclipse_partial_shadow` (W) | Phase in the partial-shadow scenario |
| ---: | ---: | ---: | --- |
| 0 | 60 | 60 | Sunlight |
| 600 | 0 | 50 | Partial shadow on entry |
| 660 | 0 | 30 | Partial shadow on entry |
| 720 | 0 | 10 | Partial shadow on entry |
| 780 | 0 | 0 | Full shadow (umbra) |
| 2,820 | 0 | 10 | Partial shadow on exit |
| 2,880 | 0 | 30 | Partial shadow on exit |
| 2,940 | 0 | 50 | Partial shadow on exit |
| 3,000 | 60 | 60 | Sunlight |

With no fault, `eps_eclipse` gains 18,000 J in the first 600 s, reaches 162,000 J at eclipse entry and drains at 30 W until it reaches 108,000 J at 2,400 s. It then draws 10 W for the remaining 600 s of eclipse, leaving 102,000 J at 3,000 s. At 3,600 s it has 132,000 J and is still in SAFE.

In `eps_eclipse_partial_shadow`, the three entry intervals from 600 s to 780 s generate (50 + 30 + 10) W × 60 s = 5,400 J. This covers the 30 W load for 180 s, leaving 162,000 J at 780 s. After 1,800 s in full shadow, energy reaches 108,000 J at 2,580 s (43:00).

With no fault, the remaining 240 s of full shadow cost 2,400 J. Partial shadow on exit adds 5,400 J of generation against 1,800 J of demand. Energy reaches 109,200 J at 3,000 s and 139,200 J at 3,600 s.

The base load stands for every consumer other than the payload. It is 18 W in NOMINAL and 10 W in SAFE. In a **No fault** run, entering SAFE sheds the 12 W payload and 8 W of base load, so the total load falls from 30 W to 10 W. The model does not name the consumers behind the base load.

Tests check the energy budget independently of the simulator and verifier. For partial shadow, they subtract cumulative demand from the initial energy plus total generation at each reading.

## Circular eclipse

Model 3 prescribes a single central crossing of two apparent discs in an angular plane. The foreground disc is opaque. The Sun has uniform brightness. Fixed pointing and ideal linear conversion give instantaneous generation of 60 W times the visible fraction of the Sun.

| Fixed quantity | Value |
| --- | ---: |
| Solar angular radius `a` | 0.004650484023614977 rad |
| Foreground angular radius `b` | 1.1869481315048804 rad |
| Angular speed `v` | 0.0011085083315585426 rad/s |
| Central alignment | 1,800 s |

At time `t` in seconds the centre separation is `v × |t − 1800|`. At or beyond external contact (`b + a`) the Sun is fully visible. At or within internal contact (`b − a`) it is fully hidden. Between contacts the visible fraction is one minus the area of overlap divided by `πa²`. A contact starts the new phase. Power is continuous there.

| Transition | Start (s) | End (s) | Surrounding reports (s) |
| --- | ---: | ---: | ---: |
| Entry into shadow | 725.043158 | 733.433684 | 720 and 780 |
| Exit from shadow | 2,866.566316 | 2,874.956842 | 2,820 and 2,880 |

Both transitions last about 8.39 s. No report samples a partially visible Sun. The simulator splits each interval at the **unrounded** contact times. It integrates constant power exactly and evaluates each partial piece at the midpoints of 256 equal subdivisions. It rounds the summed interval input once to the nearest microjoule (µJ), with ties to even. Both intervals containing a transition yield 554,428,535 µJ.

At the next tick the model adds this interval input to the previous stored energy and subtracts 60,000,000 µJ per watt of load at the previous tick. The result is limited to 0–360,000,000,000 µJ at that endpoint. The calculation does not model saturation inside an interval. Neither bound is reached on this track.

The controller compares integer microjoules before selecting loads and measuring the state. Stored energy falls from 108,554.428535 J at 2,640 s to 106,754.428535 J at 2,700 s. The controller enters SAFE at 2,700 s and stays there through recharge. At 3,600 s the no-fault run has 141,508.857070 J. A stuck payload consumes another 12 W for 900 s, leaving 130,708.857070 J.

### Accuracy on the fixed track

The [geometry tests](../tests/test_eps_occultation.py) check both sides of each contact and compare the complete transition against a straight edge and a spherical foreground body projected onto a plane facing the Sun. These two alternatives serve as controls. The following values apply to one crossing without the adjoining full-sun portion.

| Model | Energy over one crossing (J) |
| --- | ---: |
| Straight edge, by symmetry | 251.715782 |
| Angular-plane discs | 251.839061 |
| Projected spherical reference | 251.774880 |

Across 4,097 positions the largest sampled difference between the planar and spherical visible fractions is about 0.00021643, or 0.013 W. The planar model gives about 0.06418 J more per crossing. This difference comes from the model assumption. It is separate from the numerical error of the planar calculation.

An independent integration sums the light received by horizontal strips of the solar disc. The simulator agrees with that calculation to within 0.1 µJ before rounding. Both calculations round each mixed interval to 554,428,535 µJ. Tests also compare parts of each crossing within 0.001 J to catch opposite errors that cancel over the whole transition. Contact times are checked within 1 µs. These comparisons apply to this manufactured track.

## Assumptions and limitations

The model is a simplified, deterministic test target, not a high-fidelity or flight-qualified power simulation, and OrbiRig's checks are not a standards-compliant verification process.

- The battery is an ideal energy store with no charge or discharge losses, voltage, current, temperature or ageing. State of charge is stored energy divided by the fixed capacity.
- The simulator uses prescribed power schedules or a fixed apparent track. It does not propagate an orbit, vary spacecraft attitude or model solar array degradation.
- Loads are constant within each 60 s interval. Only model 3 varies generation within an interval. Mode and payload changes, including SAFE entry, happen only at sample times, so the threshold is compared with the energy sampled at those times.
- Telemetry uses integer values. The stale telemetry fault reports a complete earlier measurement again. It does not model partial, corrupted or out-of-order delivery.

## Fault profiles

| Profile | Effect |
| --- | --- |
| `none` | The simulator takes and reports a measurement at each scheduled time. The payload switches off on entering SAFE. |
| `payload_stuck_on` | The payload continues drawing 12 W in SAFE. In `eps_eclipse` this leaves 94,800 J at eclipse exit. In `eps_eclipse_partial_shadow` the extra 12 W for 1,020 s in SAFE costs 12,240 J, leaving 126,960 J at the end of the run. |
| `stale_telemetry` | The three reports after SAFE entry repeat the first SAFE measurement at ages of 60, 120 and 180 s. In `eps_eclipse` they repeat the 2,400 s reading at 2,460, 2,520 and 2,580 s. In `eps_eclipse_partial_shadow` they repeat the 2,580 s reading at 2,640, 2,700 and 2,760 s. Stored energy continues to change as in the no-fault run. The next fresh reading shows 105,600 J at 2,640 s or 2,820 s respectively. |

In the circular eclipse, stale deliveries at 2,760, 2,820 and 2,880 s repeat the 2,700 s measurement. The last of these still reports 0 W even though the model has returned to full sunlight. The fresh reading at 2,940 s shows 108,508.857070 J.

## Process interface

From the checkout root, install the project and send a single request to the module on standard input.

```sh
uv sync --locked
printf '%s\n' '{"scenario_id":"eps_eclipse","fault_profile":"none"}' \
  | uv run --no-sync python -m orbirig_eps_target
```

An installed package also supports `python -I -m orbirig_eps_target < request.json > telemetry.json` from any directory. Each invocation reads one UTF-8 JSON object through end of input. The request can occupy up to 1,024 bytes and must contain exactly two unique fields, both strings. Use `eps_eclipse`, `eps_eclipse_partial_shadow` or `eps_eclipse_circular` for `scenario_id` and one of the profiles above for `fault_profile`. Use standard input for the entire request.

Success exits with status 0 and writes one UTF-8 JSON document followed by a newline to standard output. Invalid or unsupported requests exit with status 2, a diagnostic on standard error and empty standard output.

The response has exactly three fields. `telemetry_format_version` is the integer `1` for models 1 and 2 or `2` for model 3. `scenario_id` must match the request. `samples` is an array in delivery order.

| Sample field | Meaning |
| --- | --- |
| `t_s` | Delivery time, when the simulator reports the record, in whole seconds from the start of the simulation. |
| `sampled_at_s` | Measurement time, when the simulator takes the reading, in whole seconds from the same origin. |
| `battery_energy_j` | Format 1 only. Integer stored energy at measurement time in joules. |
| `battery_energy_uj` | Format 2 only. Integer stored energy at measurement time in microjoules. |
| `solar_power_w` | Integer solar power at measurement time in watts. |
| `base_load_w` | Integer base consumption at measurement time in watts. |
| `payload_power_w` | Integer payload consumption at measurement time in watts. |
| `mode` | `NOMINAL` or `SAFE` at measurement time. |

The process produces identical output bytes for equivalent requests. The calling workflow supplies run identity, UTC metadata and model provenance. Verification uses the raw measurements and their sampling times.

Use the [simulation verification guide](simulation-verification.md) to check these measurements and save the run evidence.
