# EPS eclipse simulator

OrbiRig runs a separate electrical power subsystem (EPS) simulator and checks its readings against independent requirements for the selected eclipse scenario. Choose `eps_eclipse` (model 1) for an immediate switch between sunlight and full shadow. Choose `eps_eclipse_partial_shadow` (model 2) to see how reduced solar generation on entry and exit affects stored energy and when the simulated spacecraft enters SAFE, its protective mode.

With no fault, the simulated spacecraft enters SAFE at 43:00 in `eps_eclipse_partial_shadow` and at 40:00 in `eps_eclipse` (minutes:seconds). At 60:00, the battery in the partial-shadow run holds 139,200 J, which is 7,200 J (2 Wh) more than in `eps_eclipse`.

## Model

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

At the start of each 60 s interval, the simulator uses the solar power and loads at time `t` to compute stored energy at `t + 60`. These power values apply over `[t, t + 60)`. The final reading at 3,600 s has no following interval.

```text
E(t + 60) = clamp(E(t) + 60 * (P_solar(t) - P_base(t) - P_payload(t)), 0, 360000)
```

Time is in seconds, power in watts and stored energy in joules. A watt-second is a joule. Charging and discharging use an ideal, lossless balance with fixed generation and loads within each interval. The clamp discards surplus above capacity and limits stored energy to zero during an energy shortfall. The specified timeline stays within the limits.

At the zero-energy floor, the energy balance still uses the configured load demand. The model does not calculate how much power the equipment actually receives during a shortfall or simulate equipment shutdown. The timeline advances in simulation steps independently of wall-clock time. Mode and power changes occur at sampling boundaries.

## Solar generation and stored energy

Both scenarios start in sunlight. The table gives the power held from each listed time up to the next change. The final report at 3,600 s still shows 60 W.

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

## Assumptions and limitations

The model is a simplified, deterministic test target, not a high-fidelity or flight-qualified power simulation, and OrbiRig's checks are not a standards-compliant verification process.

- The battery is an ideal energy store with no charge or discharge losses, voltage, current, temperature or ageing. State of charge is stored energy divided by the fixed capacity.
- The schedule and power levels are prescribed. The simulator does not calculate orbital geometry, the fraction of the Sun in view, spacecraft attitude or solar array degradation.
- Generation and loads are constant within each 60 s interval. Mode and payload changes, including SAFE entry, happen only at sample times, so the threshold is compared with the energy sampled at those times.
- Telemetry uses integer values. The stale telemetry fault reports a complete earlier measurement again. It does not model partial, corrupted or out-of-order delivery.

## Fault profiles

| Profile | Effect |
| --- | --- |
| `none` | The simulator takes and reports a measurement at each scheduled time. The payload switches off on entering SAFE. |
| `payload_stuck_on` | The payload continues drawing 12 W in SAFE. In `eps_eclipse` this leaves 94,800 J at eclipse exit. In `eps_eclipse_partial_shadow` the extra 12 W for 1,020 s in SAFE costs 12,240 J, leaving 126,960 J at the end of the run. |
| `stale_telemetry` | The three reports after SAFE entry repeat the first SAFE measurement at ages of 60, 120 and 180 s. In `eps_eclipse` they repeat the 2,400 s reading at 2,460, 2,520 and 2,580 s. In `eps_eclipse_partial_shadow` they repeat the 2,580 s reading at 2,640, 2,700 and 2,760 s. Stored energy continues to change as in the no-fault run. The next fresh reading shows 105,600 J at 2,640 s or 2,820 s respectively. |

## Process interface

From the checkout root, install the project and send a single request to the module on standard input.

```sh
uv sync --locked
printf '%s\n' '{"scenario_id":"eps_eclipse","fault_profile":"none"}' \
  | uv run --no-sync python -m orbirig_eps_target
```

An installed package also supports `python -I -m orbirig_eps_target < request.json > telemetry.json` from any directory. Each invocation reads one UTF-8 JSON object through end of input. The request can occupy up to 1,024 bytes and must contain exactly two unique fields, both strings. Use `eps_eclipse` or `eps_eclipse_partial_shadow` for `scenario_id` and one of the profiles above for `fault_profile`. Use standard input for the entire request.

Success exits with status 0 and writes one UTF-8 JSON document followed by a newline to standard output. Invalid or unsupported requests exit with status 2, a diagnostic on standard error and empty standard output.

The response has exactly three fields. `telemetry_format_version` is the integer `1`. `scenario_id` must match the request. `samples` is an array in delivery order.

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
