import { ContextualGuide } from "../ContextualGuide";
import { OutlineIcon } from "../OutlineIcon";
import type { ScenarioConfiguration } from "./contract";
import { formatS, formatW, timeLabel } from "./format";

function EclipsePhases({ configuration }: { configuration: ScenarioConfiguration }) {
  const { eclipse_start_s, eclipse_end_s, sunlight_solar_power_w } = configuration;
  return (
    <figure className="lab-model-figure">
      <figcaption>Solar generation by phase (schematic, elapsed min:s)</figcaption>
      <ol className="lab-model-flow" role="list">
        <li>
          <span className="lab-model-phase-label"><OutlineIcon name="sun" /><span>Sunlight</span></span>
          <strong>{formatW(sunlight_solar_power_w)}</strong>
          <span>Before {timeLabel(eclipse_start_s)}</span>
          <span className="lab-model-arrow" aria-hidden="true">→</span>
        </li>
        <li className="lab-model-eclipse">
          <span className="lab-model-phase-label"><OutlineIcon name="eclipse" /><span>Eclipse</span></span>
          <strong>{formatW(0)}</strong>
          <span>{timeLabel(eclipse_start_s)}–{timeLabel(eclipse_end_s)}</span>
          <span className="lab-model-arrow" aria-hidden="true">→</span>
        </li>
        <li>
          <span className="lab-model-phase-label"><OutlineIcon name="sun" /><span>Sunlight</span></span>
          <strong>{formatW(sunlight_solar_power_w)}</strong>
          <span>From {timeLabel(eclipse_end_s)}</span>
        </li>
      </ol>
    </figure>
  );
}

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
          Solar generation switches instantly between the configured sunlight power and zero
          at the fixed eclipse boundaries. Sunlight returns at the end of the eclipse.
          The model omits partial shadow and orbital geometry.
        </p>
        <EclipsePhases configuration={configuration} />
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
