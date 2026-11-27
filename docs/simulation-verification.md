# EPS simulation verification

OrbiRig checks telemetry from the independent electrical power subsystem (EPS) simulator against the fixed eclipse scenario. The [target model and subprocess protocol](eps-simulator.md) describe the simplified model. Measurements use seconds, joules and watts. A delivery time describes when the target reports a measurement. Its measurement time may be earlier.

## Telemetry validation

The reader requires all 61 delivery slots in their original order. Times must be exact integers on the scenario timeline. A measurement time can be earlier than its delivery time. Power and energy must be exact JSON integers within ±(2⁵³ − 1). The reader rejects missing deliveries and malformed telemetry.
