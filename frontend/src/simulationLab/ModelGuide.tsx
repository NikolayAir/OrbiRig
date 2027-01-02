import { ContextualGuide } from "../ContextualGuide";
import { DocLink } from "../DocLink";
import { OutlineIcon } from "../OutlineIcon";
import { LINKS } from "../workflowContent";
import type { ScenarioConfiguration } from "./contract";
import { formatJ, formatS, formatW, formatWh, timeLabel } from "./format";
import { PARTIAL_SHADOW_V3 } from "./solarSchedule";

const stepList = new Intl.ListFormat("en-GB");
const entrySteps = stepList.format(PARTIAL_SHADOW_V3.entryW.map(String));
const exitSteps = stepList.format(PARTIAL_SHADOW_V3.exitW.map(String));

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

function IntervalExample() {
  // Illustrative readings from the bundled No fault scenario, independent of the selected run.
  return (
    <figure className="lab-model-figure">
      <figcaption>Example from the bundled No&nbsp;fault run</figcaption>
      <p>
        A 30&nbsp;W surplus during the first 10 minutes raises stored energy from 40.0&nbsp;Wh to its peak of
        {" "}45.0&nbsp;Wh. At 10:00, solar generation drops from 60&nbsp;W to 0&nbsp;W while the load stays at 30&nbsp;W.
      </p>
      <ol className="lab-model-flow" role="list">
        <li>
          <span>10:00</span>
          <strong>45.0&nbsp;Wh</strong>
          <span>162,000&nbsp;J stored</span>
          <span className="lab-model-arrow" aria-hidden="true">→</span>
        </li>
        <li>
          <span>Following interval</span>
          <strong>−30&nbsp;W ×&nbsp;60&nbsp;s</strong>
          <span>Change −1,800&nbsp;J (−0.5&nbsp;Wh)</span>
          <span className="lab-model-arrow" aria-hidden="true">→</span>
        </li>
        <li>
          <span>11:00</span>
          <strong>44.5&nbsp;Wh</strong>
          <span>160,200&nbsp;J stored</span>
        </li>
      </ol>
    </figure>
  );
}

export function ModelGuide({ configuration, onClose }: {
  configuration: ScenarioConfiguration;
  onClose: () => void;
}) {
  const partial = configuration.umbra_start_s !== undefined;
  const categories = [
    {
      id: "eclipses",
      label: "Eclipses",
      content: <>
        <h3>Eclipse transitions</h3>
        {partial ? (
          <>
            <p>
              The scenario prescribes solar generation in steps. Each step includes its start and ends
              when the next one begins. The replay shows the reported watts for fresh readings.
            </p>
            <ul>
              <li>
                Sunlight before {timeLabel(configuration.eclipse_start_s)} and from {timeLabel(configuration.eclipse_end_s)}
                {" "}provides {formatW(configuration.sunlight_solar_power_w)}.
              </li>
              <li>
                In partial shadow (penumbra), generation falls to {entrySteps}&nbsp;W
                in successive {formatS(configuration.sample_period_s)} intervals.
              </li>
              <li>
                Full shadow (umbra) lasts from {timeLabel(configuration.umbra_start_s)}
                {" "}until {timeLabel(configuration.umbra_end_s)}. Generation is {formatW(PARTIAL_SHADOW_V3.fullShadowW)}.
              </li>
              <li>In partial shadow on exit, generation rises to {exitSteps}&nbsp;W.</li>
            </ul>
          </>
        ) : (
          <>
            <p>
              The recorded scenario sets the eclipse times. The model assumes full sunlight or full shadow
              (umbra). Partial shadow (penumbra) is not modelled.
            </p>
            <EclipsePhases configuration={configuration} />
            <p>
              Solar generation switches instantly between the configured sunlight power and zero.
              The entry time is included in eclipse, and sunlight generation resumes at the exit time.
            </p>
          </>
        )}
        <p>
          The Sun disc shows the power prescribed for the selected report time as a share of the power
          in full sunlight.
          Its lit area assumes a uniformly bright Sun and generation proportional to visible area
          with other conditions fixed. Actual visibility requires the geometry seen from the spacecraft.
        </p>
        <p>
          In Eclipse replay, the spacecraft symbol follows the curve from top to bottom.
          Its centre crosses the shadow edges at the recorded eclipse times.
          The model does not calculate spacecraft position, orbital velocity, orbital period,
          attitude or shadow geometry.
        </p>
        <p>
          Power is constant within each simulation interval. Eclipse boundaries coincide with sample times.
          Operating mode and payload power change only at sample times.
        </p>
        {!partial && (
          <p>
            See <strong>Timing</strong> for an example of why battery energy peaks at eclipse entry
            in the bundled <strong>No&nbsp;fault</strong> run.
          </p>
        )}
      </>,
    },
    {
      id: "balance",
      label: "Power & energy",
      content: <>
        <h3>Power and energy</h3>
        <p>
          <strong>Net power</strong> in watts (W) is solar generation minus total load.
          Total load is the sum of base load and payload power.
        </p>
        <div className="lab-model-equation" role="math"
          aria-label="Net power equals solar generation minus total load">
          <span><var>P<sub>net</sub></var></span>{" "}
          <span>= <var>P<sub>solar</sub></var></span>{" "}
          <span>− <var>P<sub>load</sub></var></span>
        </div>
        <p>
          <strong>Battery energy</strong> in watt‑hours (Wh) and joules (J) reflects the initial stored energy
          and the energy balance over preceding intervals.
        </p>
        <div className="lab-model-equation" role="math"
          aria-label="Stored energy at the next sample equals current stored energy plus net power times the interval, bounded by zero and battery capacity.">
          <span><var>E</var>(<var>t</var> + <var>Δt</var>)</span>{" "}
          <span>= clamp(<var>E</var>(<var>t</var>)</span>{" "}
          <span>+ <var>P<sub>net</sub></var>(<var>t</var>)</span>{" "}
          <span>× <var>Δt</var>,</span>{" "}
          <span>0, <var>E<sub>cap</sub></var>)</span>
        </div>
        <ul className="lab-model-balance-rules">
          <li><strong>Power surplus</strong> (positive net power) — generation exceeds the load.
            {" "}Stored energy increases unless the battery is already full.</li>
          <li><strong>Power deficit</strong> (negative net power) — the load exceeds generation.
            {" "}Stored energy decreases unless it is already zero.</li>
          <li><strong>Balanced</strong> (zero net power) — generation matches the load and stored energy stays unchanged.</li>
        </ul>
        <details className="workflow-help-reference">
          <summary>Equation details and units</summary>
          <p>
            <var>E</var>(<var>t</var>) is the stored energy in joules at time <var>t</var> in seconds.
            Multiplying net power at the start of the interval by its duration <var>Δt</var>
            {" "}({formatS(configuration.sample_period_s)} in this run) gives the net energy balance.
            One watt‑second is one joule.
            One watt‑hour equals 3,600&nbsp;J.
          </p>
          <p>
            The clamp function limits stored energy to the range from zero to the battery capacity
            {" "}<var>E<sub>cap</sub></var> ({formatJ(configuration.battery_capacity_j)} or {formatWh(configuration.battery_capacity_j)}).
            The actual energy gained or lost is limited by the remaining capacity when charging
            and the energy available when discharging.
            To find the percentage, divide stored energy by capacity, both in joules, and multiply by 100.
          </p>
        </details>
      </>,
    },
    {
      id: "timing",
      label: "Timing",
      content: <>
        <h3>Measurement timing</h3>
        <p>
          Stored energy reflects the intervals before the measurement.
          Net power at measurement time applies over the following simulation interval
          {" "}({formatS(configuration.sample_period_s)} in this run).
          No interval follows the final simulation time.
        </p>
        {partial ? (
          <p>
            In the partial-shadow <strong>No&nbsp;fault</strong> run, solar generation falls
            to {formatW(PARTIAL_SHADOW_V3.entryW[0])} at {timeLabel(configuration.eclipse_start_s)}.
            With a 30&nbsp;W load, the battery still gains 1,200&nbsp;J over the next minute.
            At 11:00, generation matches the load and stored energy stays constant for one minute.
          </p>
        ) : <IntervalExample />}
        <p>
          A <strong>stale record</strong> reports an earlier measurement. The model continues to update stored energy,
          but the record gives no measurement of that energy at delivery time.
        </p>
      </>,
    },
    {
      id: "limits",
      label: "Model limits",
      content: <>
        <h3>Model limits</h3>
        <p>
          <strong>Ideal battery.</strong> The battery is ideal and lossless, with fixed capacity.
          The model sets no separate limits on charging or discharging power.
          The model omits battery voltage, current, temperature and ageing.
        </p>
        <p>
          <strong>Insufficient energy.</strong> At zero stored energy, the energy balance still uses the configured
          load demand even if generation cannot meet it. The model does not calculate how much power
          the equipment actually receives during a shortfall or simulate equipment shutdown.
        </p>
        <div className="lab-model-source"><DocLink href={LINKS.epsModel}>EPS simulator guide</DocLink></div>
        <p>This simplified model is not for flight use.</p>
      </>,
    },
  ] as const;

  return <ContextualGuide title="Model assumptions and limitations"
    categories={categories} initialCategory="eclipses" onClose={onClose} className="lab-model-guide" />;
}
