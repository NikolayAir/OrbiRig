import { OutlineIcon } from "../OutlineIcon";
import type { ScenarioConfiguration } from "./contract";
import { NUMBER, formatJ, formatPercent, formatWh, timeLabel } from "./format";

export function ScenarioParameters({ configuration }: { configuration: ScenarioConfiguration }) {
  const {
    duration_s: durationS, sample_period_s: periodS, eclipse_start_s: eclipseStartS, eclipse_end_s: eclipseEndS,
    battery_capacity_j: capacityJ, initial_energy_j: initialJ, safe_threshold_j: thresholdJ,
    sunlight_solar_power_w: sunlightW, nominal_base_load_w: nominalBaseW, safe_base_load_w: safeBaseW,
    nominal_payload_power_w: payloadW, max_telemetry_age_s: maxAgeS,
  } = configuration;
  const shedBaseW = nominalBaseW - safeBaseW;

  return (
    <details className="lab-parameters">
      <summary><OutlineIcon name="sliders" className="lab-section-icon" />Scenario parameters</summary>
      <p className="lab-muted">
        These values are recorded in the run evidence. The requirements check the telemetry against them.
      </p>
      <dl className="lab-parameter-list">
        <div>
          <dt>Duration</dt>
          <dd>
            {timeLabel(durationS)} ({NUMBER.format(durationS)} s), one delivery every {periodS} s
            ({durationS / periodS + 1} deliveries)
          </dd>
        </div>
        <div>
          <dt>Eclipse</dt>
          <dd>
            {timeLabel(eclipseStartS)} to {timeLabel(eclipseEndS)} ({NUMBER.format(eclipseStartS)}–
            {NUMBER.format(eclipseEndS)} s) with 0 W solar generation
          </dd>
        </div>
        <div>
          <dt>Solar generation in sunlight</dt>
          <dd>{sunlightW} W</dd>
        </div>
        <div>
          <dt>Battery capacity</dt>
          <dd>{formatWh(capacityJ)} ({formatJ(capacityJ)})</dd>
        </div>
        <div>
          <dt>Initial energy</dt>
          <dd>{formatWh(initialJ)} ({formatJ(initialJ)}), {formatPercent(initialJ, capacityJ)} of capacity</dd>
        </div>
        <div>
          <dt>SAFE threshold</dt>
          <dd>
            {formatWh(thresholdJ)} ({formatJ(thresholdJ)}), {formatPercent(thresholdJ, capacityJ)} of capacity.
            Once a sample shows energy at or below this threshold, SAFE must begin by the next sample and remain latched.
          </dd>
        </div>
        <div>
          <dt>NOMINAL load</dt>
          <dd>{nominalBaseW + payloadW} W: base {nominalBaseW} W and payload {payloadW} W</dd>
        </div>
        <div>
          <dt>SAFE load</dt>
          <dd>
            {safeBaseW} W: base {safeBaseW} W with the payload off.
            In a no-fault run, entering SAFE sheds the {payloadW} W payload
            {shedBaseW > 0 && <> and {shedBaseW} W of base load</>}.
          </dd>
        </div>
        <div>
          <dt>Telemetry age limit</dt>
          <dd>{maxAgeS} s from measurement to delivery</dd>
        </div>
      </dl>
      <p className="lab-muted">
        The model is simplified: the battery has no losses, power stays constant within each {periodS} s interval
        and modes change only at sample times. It is not a high-fidelity or flight power model.
      </p>
    </details>
  );
}
