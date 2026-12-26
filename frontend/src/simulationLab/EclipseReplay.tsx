import { useId } from "react";

import { OutlineIcon } from "../OutlineIcon";
import type { ScenarioConfiguration, TelemetrySample } from "./contract";
import { ageS, formatS, formatSigned, formatW, formatWh, isFresh, netPowerW, timeLabel } from "./format";
import { illuminationSegments, payloadState } from "./spacecraftState";
import "./eclipseReplay.css";

interface EclipseReplayProps {
  configuration: ScenarioConfiguration;
  sample: TelemetrySample;
}

function Spacecraft({ progress }: { progress: number }) {
  // The curve's control point is halfway across, so x stays proportional to
  // elapsed time. Only the illustrative height follows the quadratic path.
  const left = `${progress * 100}%`;
  const top = `${(2 * progress - 1) ** 2 * 100}%`;
  return (
    <svg className="lab-spacecraft" style={{ left, top }} viewBox="0 0 48 27"
      fill="var(--surface)" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round">
      <path d="M12 13h24M24 7V2m-3 0h6" />
      <rect x="17" y="6" width="14" height="15" rx="3" />
      <circle cx="24" cy="13.5" r="3" />
      <path fill="var(--secondary-surface)" d="M1 8h12v10H1zM35 8h12v10H35z" />
      <path d="M7 8v10m34-10v10M1 13h12m22 0h12" strokeWidth="1.2" />
    </svg>
  );
}

export function EclipseReplay({ configuration, sample }: EclipseReplayProps) {
  const titleId = useId();
  const { duration_s, eclipse_start_s, eclipse_end_s, max_telemetry_age_s } = configuration;
  const time = sample.t_s;
  // A repeated reading leaves the state unknown, even within the age limit.
  // The scenario still determines illumination at delivery, including at the final record.
  const inEclipse = time >= eclipse_start_s && time < eclipse_end_s;
  const fresh = isFresh(sample);
  const age = ageS(sample);
  const final = time === duration_s;

  return (
    <figure className="lab-eclipse-replay" aria-labelledby={titleId}>
      <figcaption>
        <div className="lab-path-row">
          <h4 id={titleId}>Eclipse replay</h4>
          <strong>
            <span className="visually-hidden">Simulation time </span>
            {timeLabel(time)} / {timeLabel(duration_s)}<span className="visually-hidden"> min:s</span>
          </strong>
        </div>
        <div className="lab-path-row">
          <span>Schematic · Not to scale</span>
          <strong>{inEclipse ? "In eclipse" : "In sunlight"}</strong>
        </div>
      </figcaption>
      <div className="lab-scene" aria-hidden="true">
        <div className="lab-path">
          {illuminationSegments(configuration).map(({ start, end, state }) => (
            <span key={start} data-phase={state} style={{ width: `${(end - start) / duration_s * 100}%` }}>
              <OutlineIcon name={state === "eclipse" ? "eclipse" : "sun"} />
            </span>
          ))}
          <div className="lab-arc">
            <svg viewBox="0 0 100 1" preserveAspectRatio="none">
              <path d="M0 1 Q50 -1 100 1" fill="none" stroke="currentColor" strokeWidth="1.6"
                strokeDasharray="5 4" vectorEffect="non-scaling-stroke" />
            </svg>
            <Spacecraft progress={time / duration_s} />
          </div>
        </div>
      </div>
      <div className="lab-path-row">
        <span>Scenario eclipse</span>
        <span>{timeLabel(eclipse_start_s)}–{timeLabel(eclipse_end_s)}</span>
      </div>
      <div className="lab-path-readings">
        <div className="lab-path-row">
          <strong>Selected run</strong>
          <strong>{fresh ? sample.mode : "Stale reading"}</strong>
        </div>
        {fresh ? (
          <>
            <div className="lab-path-row">
              <span>Payload <b>{payloadState(sample.payload_power_w).label}</b></span>
              <span>Solar {formatW(sample.solar_power_w)}</span>
            </div>
            <div className="lab-path-row">
              <span>Battery {formatWh(sample.battery_energy_j)}</span>
              <span>{final ? "No next interval" : `Net ${formatSigned(netPowerW(sample), "W")}`}</span>
            </div>
          </>
        ) : (
          <>
            <div className="lab-path-row">
              <span>Measured {timeLabel(sample.sampled_at_s)}</span>
              <span>Age {formatS(age)}</span>
            </div>
            <div className="lab-path-row">
              <span>{final ? "No next interval" : "No fresh state"}</span>
              <span>{age > max_telemetry_age_s ? "Over age limit" : "Within age limit"}</span>
            </div>
          </>
        )}
      </div>
    </figure>
  );
}
