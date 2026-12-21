import { ContextualGuide } from "../ContextualGuide";
import type { ScenarioConfiguration } from "./contract";
import { formatS, formatW, timeLabel } from "./format";

export function ModelGuide({ configuration, onClose }: {
  configuration: ScenarioConfiguration;
  onClose: () => void;
}) {
  const categories = [
    {
      id: "eclipses",
      label: "Eclipses",
      content: <>
        <h3>Eclipse transitions</h3>
        <p>
          Solar generation switches instantly from {formatW(configuration.sunlight_solar_power_w)} to {formatW(0)}
          {" "}and back at the fixed eclipse times. The eclipse runs from {timeLabel(configuration.eclipse_start_s)}
          {" "}to {timeLabel(configuration.eclipse_end_s)} (min:s). The model omits partial shadow and orbital geometry.
        </p>
        <p>Power is constant within each interval. Operating mode and payload power change only at sample times.</p>
      </>,
    },
    {
      id: "balance",
      label: "Power & energy",
      content: <>
        <h3>Power and energy</h3>
        <p>
          <strong>Net power</strong> in watts (W) is solar generation minus total load.
          The <strong>Power surplus</strong>, <strong>Power deficit</strong> and <strong>Balanced</strong> labels
          describe generation relative to consumption.
        </p>
        <p>
          <strong>Battery energy</strong> in watt‑hours (Wh) and joules (J) reflects the initial stored energy
          and the energy balance over preceding intervals.
          A surplus (positive net power) adds energy up to battery capacity.
          A deficit (negative net power) reduces energy to a minimum of zero.
        </p>
        <p>
          Stored energy stays unchanged at full capacity during a surplus, at zero during a deficit,
          or when generation matches the load (zero net power).
        </p>
      </>,
    },
    {
      id: "timing",
      label: "Timing",
      content: <>
        <h3>Measurement timing</h3>
        <p>
          Net power at measurement time determines the change over the next {formatS(configuration.sample_period_s)}.
          No interval follows the final simulation time. A stale record reports an earlier measurement.
        </p>
      </>,
    },
    {
      id: "limits",
      label: "Model limits",
      content: <>
        <h3>Model limits</h3>
        <p>
          The battery is ideal and lossless and has fixed capacity. At zero stored energy, the model still
          applies the selected loads without simulating the effects of insufficient power.
          This simplified model is not for flight use.
        </p>
      </>,
    },
  ] as const;

  return <ContextualGuide title="Model assumptions and limitations"
    categories={categories} initialCategory="eclipses" onClose={onClose} className="lab-model-guide" />;
}
