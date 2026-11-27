# EPS simulation verification

OrbiRig checks telemetry from the independent electrical power subsystem (EPS) simulator against the fixed eclipse scenario. The [target model and subprocess protocol](eps-simulator.md) describe the simplified model. Measurements use seconds, joules and watts. A delivery time describes when the target reports a measurement. Its measurement time may be earlier.

## Independent checks

The scenario defines the expectations. Every run supplies all 61 delivery slots in order. Time and measurement fields must be exact integers. Powers and energy must be exact JSON integers within ±(2⁵³ − 1). This permits physically incorrect values as observations for verification. The reader rejects missing deliveries and malformed telemetry.

The checks for power and energy use measurements taken in their delivery slots. A repeated measurement can meet the age limit while leaving the physical state at its delivery time unknown.

| Requirement | Evaluation |
| --- | --- |
| PWR-001 | Check starting energy of 144,000 J, energy within 0–360,000 J and the clamped balance between consecutive fresh measurements. Check solar generation against the eclipse schedule, base load against mode, and payload power in NOMINAL. |

A demonstrated violation produces `FAIL`. Missing fresh readings can leave a check `UNAVAILABLE`. A check passes when its expectations are fully observed.
