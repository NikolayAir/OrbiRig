import { revealOpenedDisclosure } from "../disclosureScroll";
import { OutlineIcon, type OutlineIconName } from "../OutlineIcon";
import type { ScenarioConfiguration } from "./contract";
import { NUMBER, formatJ, formatPercent, formatW, formatWh, timeLabel } from "./format";

const formatS = (seconds: number) => `${NUMBER.format(seconds)}\u00a0s`;

export function ScenarioParameters({ configuration }: { configuration: ScenarioConfiguration }) {
  const {
    duration_s: durationS, sample_period_s: periodS, eclipse_start_s: eclipseStartS, eclipse_end_s: eclipseEndS,
    battery_capacity_j: capacityJ, initial_energy_j: initialJ, safe_threshold_j: thresholdJ,
    sunlight_solar_power_w: sunlightW, nominal_base_load_w: nominalBaseW, safe_base_load_w: safeBaseW,
    nominal_payload_power_w: payloadW, max_telemetry_age_s: maxAgeS,
  } = configuration;
  const shedBaseW = nominalBaseW - safeBaseW;
  const parameters: { label: string; icon: OutlineIconName; value: string; detail?: string }[] = [
    {
      label: "Duration", icon: "timer", value: `${NUMBER.format(durationS / 60)}\u00a0min`,
      detail: `${formatS(durationS)} · one delivery every ${formatS(periodS)} (${durationS / periodS + 1} deliveries)`,
    },
    {
      label: "Eclipse", icon: "eclipse", value: `${timeLabel(eclipseStartS)}–${timeLabel(eclipseEndS)}`,
      detail: `${NUMBER.format(eclipseStartS)}–${formatS(eclipseEndS)} · ${formatW(0)} solar generation`,
    },
    { label: "Solar generation in sunlight", icon: "sun", value: formatW(sunlightW) },
    { label: "Battery capacity", icon: "battery", value: formatWh(capacityJ), detail: formatJ(capacityJ) },
    {
      label: "Initial energy", icon: "battery", value: formatWh(initialJ),
      detail: `${formatJ(initialJ)} · ${formatPercent(initialJ, capacityJ)} of capacity`,
    },
    {
      label: "SAFE threshold", icon: "shield", value: formatWh(thresholdJ),
      detail: `${formatJ(thresholdJ)} · ${formatPercent(thresholdJ, capacityJ)} of capacity. `
        + "Once a sample shows energy at or below this threshold, SAFE must begin by the next sample and remain latched.",
    },
    {
      label: "NOMINAL load", icon: "plug", value: formatW(nominalBaseW + payloadW),
      detail: `Base ${formatW(nominalBaseW)} and payload ${formatW(payloadW)}`,
    },
    {
      label: "SAFE load", icon: "plug", value: formatW(safeBaseW),
      detail: `Base ${formatW(safeBaseW)} with the payload off. `
        + `In a no-fault run, entering SAFE sheds the ${formatW(payloadW)} payload`
        + (shedBaseW > 0 ? ` and ${formatW(shedBaseW)} of base load.` : "."),
    },
    {
      label: "Telemetry age limit", icon: "clock", value: formatS(maxAgeS), detail: "From measurement to delivery",
    },
  ];

  return (
    <details className="lab-parameters">
      <summary onClick={revealOpenedDisclosure}>
        <OutlineIcon name="sliders" className="lab-section-icon" />Scenario parameters
      </summary>
      <p className="lab-muted">
        These values are recorded in the run evidence. The requirements check the telemetry against them.
      </p>
      <dl className="lab-parameter-list">
        {parameters.map(({ label, icon, value, detail }) => (
          <div key={label}>
            <dt><OutlineIcon name={icon} className="lab-parameter-icon" />{label}</dt>
            <dd>
              <strong className="lab-parameter-value">{value}</strong>
              {detail && <> <span className="lab-parameter-detail">{detail}</span></>}
            </dd>
          </div>
        ))}
      </dl>
      <div className="lab-model-notes">
        <h4><OutlineIcon name="info" className="lab-parameter-icon" />Model assumptions and limitations</h4>
        <p className="lab-muted">
          The battery has no losses, power stays constant within each {formatS(periodS)} interval and modes change only
          at sample times. It is not a high-fidelity or flight power model.
        </p>
      </div>
    </details>
  );
}
