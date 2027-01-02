import { Fragment, useId } from "react";

import type { ScenarioConfiguration, TelemetrySample } from "./contract";
import { EclipseScene } from "./EclipseScene";
import { NUMBER, ageS, formatJ, formatS, formatSigned, formatWh, isFresh, netPowerW, timeLabel } from "./format";
import { nearestReportTime, replayPosition } from "./eclipsePath";
import { SolarDisc } from "./SolarDisc";
import { payloadState, shadowSegments } from "./spacecraftState";
import "./eclipseReplay.css";

interface EclipseReplayProps {
  configuration: ScenarioConfiguration;
  sample: TelemetrySample;
  prescribedW?: number;
  phaseId?: string;
  onSeek?: (time: number) => void;
}

// Keep readings together when they fit. Permit breaks between digit groups
// on narrow cards without changing the value or separating it from its unit.
function groupedReading(reading: string) {
  const [first, ...groups] = reading.split(",");
  if (groups.length === 0) return reading;
  return (
    <span className="lab-reading-part">
      {first}
      {groups.map((group, index) => <Fragment key={index}>,<wbr />{group}</Fragment>)}
    </span>
  );
}

export function EclipseReplay({ configuration, sample, prescribedW, phaseId, onSeek }: EclipseReplayProps) {
  const titleId = useId();
  const { duration_s, max_telemetry_age_s } = configuration;
  const time = sample.t_s;
  // Use the time the simulator reported this record for illumination.
  // A stale record can repeat a measurement taken in a different phase.
  const { y, phase } = replayPosition(configuration, time);
  const partial = configuration.umbra_start_s !== undefined;
  const phaseLabel = partial ? phase.label : phase.state === "eclipse" ? "In eclipse" : "In sunlight";
  // An old reading can meet the age limit and still describe an earlier state.
  const fresh = isFresh(sample);
  const age = ageS(sample);
  // The model uses fresh power readings at the start of each interval.
  // The last reading has no following interval in this run.
  const final = time === duration_s;
  const energyJ = sample.battery_energy_j;
  const outsideCapacity = energyJ < 0 || energyJ > configuration.battery_capacity_j;

  return (
    <figure className="lab-eclipse-replay" aria-labelledby={titleId}>
      <figcaption>
        <h4 id={titleId}>Eclipse replay</h4>
        <div className="lab-replay-status">
          <strong className="lab-replay-time">
            <span className="visually-hidden">Simulation time </span>
            {timeLabel(time)} / {timeLabel(duration_s)}<span className="visually-hidden"> min:s</span>
          </strong>
          <strong id={phaseId} className="lab-replay-phase">{phaseLabel}</strong>
        </div>
        <span className="lab-replay-subtitle">Idealised schematic, not to scale</span>
      </figcaption>
      <span className="visually-hidden">
        Sunlight comes from the left. The spacecraft crosses a planet’s shadow from top to bottom.
        The recorded scenario sets the eclipse times.
      </span>
      <EclipseScene y={y} partial={partial} onSelectY={onSeek && (pointerY => onSeek(nearestReportTime(configuration, pointerY)))} />
      <div className="lab-shadow-times">
        {shadowSegments(configuration).map(segment => (
          <div className="lab-path-row" key={segment.start}>
            <span className={segment.state === "partial" ? "lab-partial-key" : "lab-shadow-key"}>
              {partial ? segment.label : "Full shadow"}
            </span>
            <span>{timeLabel(segment.start)}–{timeLabel(segment.end)}</span>
          </div>
        ))}
      </div>
      <div className="lab-replay-notes">
        {!partial && <p className="lab-shadow-note">Partial shadow (penumbra) is not modelled.</p>}
        {onSeek && <p>Drag the spacecraft or tap the arc.</p>}
      </div>
      <div className="lab-path-readings">
        <div className="lab-path-row">
          <strong>Selected run</strong>
          <strong>{fresh ? sample.mode : "Stale reading"}</strong>
        </div>
        {fresh ? (
          <>
            <div className="lab-path-row">
              <span>Payload <b>{groupedReading(payloadState(sample.payload_power_w).label)}</b></span>
              <span>Solar {groupedReading(`${NUMBER.format(sample.solar_power_w)}\u00a0W`)}</span>
            </div>
            <div className="lab-path-row">
              <span>Battery {outsideCapacity ? groupedReading(formatJ(energyJ)) : formatWh(energyJ)}</span>
              <span>{final ? "No next interval" : <>Net {groupedReading(formatSigned(netPowerW(sample), "W"))}</>}</span>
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
        {prescribedW !== undefined && (
          <SolarDisc watts={prescribedW} fullSunW={configuration.sunlight_solar_power_w} />
        )}
      </div>
    </figure>
  );
}
