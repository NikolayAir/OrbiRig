import { useId, useRef, useState } from "react";

import { revealOpenedDisclosure } from "../disclosureScroll";
import { restoreButtonFocus } from "../formHelpers";
import { OutlineIcon, type OutlineIconName } from "../OutlineIcon";
import type { ScenarioConfiguration } from "./contract";
import { NUMBER, formatJ, formatPercent, formatS, formatW, formatWh, timeLabel } from "./format";
import { shadowSegments } from "./spacecraftState";
import { ModelGuide } from "./ModelGuide";

export function ScenarioParameters({ configuration }: { configuration: ScenarioConfiguration }) {
  const [guideOpen, setGuideOpen] = useState(false);
  const guideTrigger = useRef<HTMLButtonElement>(null);
  const noticeId = useId();
  const {
    duration_s: durationS, sample_period_s: periodS,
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
    ...shadowSegments(configuration).map(({ label, state, start, end }) => ({
      label, icon: "eclipse" as const, value: `${timeLabel(start)}–${timeLabel(end)}`,
      detail: state === "partial"
        ? `${NUMBER.format(start)}–${formatS(end)} · reduced solar generation`
        : `${NUMBER.format(start)}–${formatS(end)} · ${formatW(0)} solar generation`,
    })),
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

  // Keep guidance before the parameter content in reading order,
  // regardless of browser support for the shared grid.
  const sharedGrid = globalThis.CSS?.supports?.("selector(details::details-content)")
    && CSS.supports("grid-template-rows", "subgrid");
  const guide = (
    <div className="lab-model-access">
      <button ref={guideTrigger} type="button" className="lab-model-trigger" aria-haspopup="dialog"
        aria-describedby={noticeId} onClick={() => setGuideOpen(true)}>
        <OutlineIcon name="info" /> <span>Model guidance</span>
      </button>
      <p id={noticeId} className="lab-muted">Simplified power model. Not for flight use.</p>
    </div>
  );

  return (
    <div className={sharedGrid ? "lab-scenario lab-scenario-grid" : "lab-scenario"}>
      {guide}
      <details className="lab-parameters lab-scenario-parameters">
        <summary onClick={revealOpenedDisclosure}>
          <OutlineIcon name="sliders" className="lab-section-icon" />Scenario parameters
        </summary>
        <p className="lab-muted">
          These values are recorded in the run evidence. The requirements check the telemetry against them.
        </p>
        <dl className="lab-parameter-list">
          {parameters.map(({ label, icon, value, detail }) => (
            <div key={label + value}>
              <dt><OutlineIcon name={icon} className="lab-parameter-icon" />{label}</dt>
              <dd>
                <strong className="lab-parameter-value">{value}</strong>
                {detail && <> <span className="lab-parameter-detail">{detail}</span></>}
              </dd>
            </div>
          ))}
        </dl>
      </details>
      {guideOpen && <ModelGuide configuration={configuration} onClose={() => {
        setGuideOpen(false);
        restoreButtonFocus(guideTrigger.current);
      }} />}
    </div>
  );
}
