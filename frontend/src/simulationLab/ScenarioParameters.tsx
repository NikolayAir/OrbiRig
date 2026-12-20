import { revealOpenedDisclosure } from "../disclosureScroll";
import { OutlineIcon, type OutlineIconName } from "../OutlineIcon";
import type { ScenarioConfiguration } from "./contract";
import { NUMBER, formatJ, formatPercent, formatS, formatW, formatWh, timeLabel } from "./format";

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
      detail: `${formatS(durationS)} · ${durationS / periodS + 1} telemetry records, one every ${formatS(periodS)}`,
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
        + `Once energy falls to this level or below, SAFE must start within ${formatS(periodS)} and remain active.`,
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
      label: "Telemetry age limit", icon: "clock", value: formatS(maxAgeS), detail: "Time between measurement and report",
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
          <strong>Solar generation</strong> switches instantly from {formatW(sunlightW)} to {formatW(0)} and back
          at the fixed eclipse times. The model omits partial shadow and orbital geometry.
          Power is constant within each interval. Operating mode and payload power change only at sample times.
        </p>
        <p className="lab-muted">
          <strong>Net power</strong> in watts (W) is solar generation minus total load. A surplus (positive net power)
          adds energy up to battery capacity. A deficit (negative net power) reduces energy to a minimum of zero.
          Stored energy stays unchanged at full capacity during a surplus, at zero during a deficit,
          or when generation matches the load (zero net power).
        </p>
        <p className="lab-muted">
          <strong>Battery energy</strong> in watt‑hours (Wh) and joules (J) reflects the initial stored energy
          and the energy balance over preceding intervals.
          Net power at measurement time determines the change over the next {formatS(periodS)}.
          No interval follows the final simulation time. A stale record reports an earlier measurement.
        </p>
        <p className="lab-muted">
          <strong>Model limits.</strong> The battery is ideal and lossless. At zero stored energy, the model still
          applies the selected loads without simulating the effects of insufficient power.
          This simplified model is not for flight use.
        </p>
      </div>
    </details>
  );
}
