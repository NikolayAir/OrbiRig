# EPS eclipse simulator

The independent EPS target produces deterministic measurements for the simplified `eps_eclipse` scenario. It uses illustrative engineering values and the Python standard library. This guide describes target model version 1.

## Model

| Quantity | Value |
| --- | --- |
| Battery capacity | 360,000 J (100 Wh) |
| Initial stored energy | 144,000 J (40 Wh) |
| Timeline | 0 to 3,600 s inclusive in 60 s steps (61 deliveries) |
| Eclipse | 600 s inclusive to 3,000 s exclusive |
| Solar generation | 0 W in eclipse and 60 W in sunlight |
| NOMINAL consumption | 18 W base and 12 W payload |
| SAFE consumption | 10 W base and 0 W payload in the baseline |
| SAFE entry threshold | 108,000 J (30% of capacity) |

The target starts in NOMINAL with the specified initial energy. At each later sample it carries forward energy from the preceding interval and enters SAFE if energy is at or below the threshold. SAFE remains latched through the final sample, including after charging raises energy above the threshold.

At the start of each 60 s interval, the simulator uses the solar power and loads at time `t` to compute stored energy at `t + 60`. These power values apply over `[t, t + 60)`. The final reading at 3,600 s has no following interval.

```text
E(t + 60) = clamp(E(t) + 60 * (P_solar(t) - P_base(t) - P_payload(t)), 0, 360000)
```

Time is in seconds, power in watts and stored energy in joules. A watt-second is a joule. Charging and discharging use an ideal, lossless balance with fixed generation and loads within each interval. The clamp discards surplus above capacity and limits stored energy to zero during an energy shortfall. The specified timeline stays within the limits.

At the zero-energy floor, the energy balance still uses the configured load demand. The model does not calculate how much power the equipment actually receives during a shortfall or simulate equipment shutdown. The timeline advances in simulation steps independently of wall-clock time. Mode and power changes occur at sampling boundaries.

The baseline gains 18,000 J in the first 600 s, reaches 162,000 J at eclipse entry and drains at 30 W until it reaches 108,000 J at 2,400 s. It then draws 10 W for the remaining 600 s of eclipse, leaving 102,000 J at 3,000 s. At 3,600 s it has 132,000 J and is still in SAFE.

The base load stands for every consumer other than the payload. It is 18 W in NOMINAL and 10 W in SAFE. In a **No fault** run, entering SAFE sheds the 12 W payload and 8 W of base load, so the total load falls from 30 W to 10 W. The model does not name the consumers behind the base load.

The test suite derives the checkpoint energies in closed form from the parameters recorded in run evidence, integrating each constant-power phase once. This is independent of both the target's 60 s loop and the verifier's interval check.

## Assumptions and limitations

The model is a simplified, deterministic test target, not a high-fidelity or flight-qualified power simulation, and OrbiRig's checks are not a standards-compliant verification process.

- The battery is an ideal energy store with no charge or discharge losses, voltage, current, temperature or ageing. State of charge is stored energy divided by the fixed capacity.
- Eclipse is a fixed interval with an instant change between 0 W and 60 W. There is no orbit geometry, penumbra, attitude or degradation in solar generation.
- Generation and loads are constant within each 60 s interval. Mode and payload changes, including SAFE entry, happen only at sample times, so the threshold is compared with the energy sampled at those times.
- Telemetry uses integer values. The stale telemetry fault reports a complete earlier measurement again. It does not model partial, corrupted or out-of-order delivery.

## Fault profiles

| Profile | Effect |
| --- | --- |
| `none` | The simulator takes and reports a measurement at each scheduled time. The payload switches off on entering SAFE. |
| `payload_stuck_on` | The payload continues drawing 12 W in SAFE. The energy balance includes this load, so energy at the end of eclipse is 94,800 J. |
| `stale_telemetry` | The records at 2,460, 2,520 and 2,580 s repeat the complete first SAFE measurement from 2,400 s. Their measurement ages are 60, 120 and 180 s. The simulator continues to update stored energy as in the no-fault run. A fresh measurement at 2,640 s reports 105,600 J. |

## Process interface

From the checkout root, install the project and send a single request to the module on standard input.

```sh
uv sync --locked
printf '%s\n' '{"scenario_id":"eps_eclipse","fault_profile":"none"}' \
  | uv run --no-sync python -m orbirig_eps_target
```

An installed package also supports `python -I -m orbirig_eps_target < request.json > telemetry.json` from any directory. Each invocation reads one UTF-8 JSON object through end of input. The request can occupy up to 1,024 bytes and must contain exactly two unique fields, both strings. Use `eps_eclipse` for `scenario_id` and one of the profiles above for `fault_profile`. Use standard input for the entire request.

Success exits with status 0 and writes one UTF-8 JSON document followed by a newline to standard output. Invalid or unsupported requests exit with status 2, a diagnostic on standard error and empty standard output.

The response has exactly three fields. `telemetry_format_version` is the integer `1`. `scenario_id` is `eps_eclipse`. `samples` is an array in delivery order.

| Sample field | Meaning |
| --- | --- |
| `t_s` | Delivery time, when the simulator reports the record, in whole seconds from the start of the simulation. |
| `sampled_at_s` | Measurement time, when the simulator takes the reading, in whole seconds from the same origin. |
| `battery_energy_j` | Integer stored energy at measurement time in joules. |
| `solar_power_w` | Integer solar power at measurement time in watts. |
| `base_load_w` | Integer base consumption at measurement time in watts. |
| `payload_power_w` | Integer payload consumption at measurement time in watts. |
| `mode` | `NOMINAL` or `SAFE` at measurement time. |

The process produces identical output bytes for equivalent requests. The calling workflow supplies run identity, UTC metadata and model provenance. Verification uses the raw measurements and their sampling times.

Use the [simulation verification guide](simulation-verification.md) to check these measurements and save the run evidence.
