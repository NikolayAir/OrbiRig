import type { KeyboardEvent } from "react";

import { revealOpenedDisclosure } from "../disclosureScroll";
import { OutlineIcon, StatusIcon } from "../OutlineIcon";
import type { ScenarioConfiguration, TelemetrySample } from "./contract";
import { NUMBER, ageS, formatSigned, formatWhValue, isFresh, netPowerW, timeLabel, totalLoadW } from "./format";

interface TelemetryTableProps {
  configuration: ScenarioConfiguration;
  samples: readonly TelemetrySample[];
  selectedTime: number;
  evidenceTimes: readonly number[];
  onSeek: (time: number) => void;
}

function scrollDeliveries(event: KeyboardEvent<HTMLDivElement>) {
  const { currentTarget, target, key } = event;
  if (target !== currentTarget || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  if (key !== "ArrowLeft" && key !== "ArrowRight") return;
  if (currentTarget.scrollWidth <= currentTarget.clientWidth) return;

  // Some browsers do not scroll a focused region horizontally with arrow keys.
  event.preventDefault();
  const direction = key === "ArrowLeft" ? -1 : 1;
  currentTarget.scrollLeft += direction * currentTarget.clientWidth / 3;
}

export function TelemetryTable({ configuration, samples, selectedTime, evidenceTimes, onSeek }: TelemetryTableProps) {
  const limitS = configuration.max_telemetry_age_s;
  const stale = samples.filter(sample => !isFresh(sample)).length;

  return (
    <details className="lab-parameters lab-telemetry-table">
      <summary onClick={revealOpenedDisclosure}>
        <OutlineIcon name="table" className="lab-section-icon" />
        Telemetry samples ({samples.length} deliveries{stale > 0 ? `, ${stale} stale` : ""})
      </summary>
      <p className="lab-muted">
        <strong>Delivered</strong> shows when the record was reported. <strong>Measured</strong> shows when the
        reading was taken. <strong>Age (s)</strong> is the difference.
      </p>
      <div className="lab-table-scroll" role="region" aria-label="Telemetry deliveries" tabIndex={0}
        onKeyDown={scrollDeliveries}>
        <table>
          <thead>
            <tr>
              <th scope="col">Delivered</th>
              <th scope="col">Measured</th>
              <th scope="col">Age (s)</th>
              <th scope="col">Status</th>
              <th scope="col"><OutlineIcon name="shield" className="lab-table-heading-icon" />Mode</th>
              <th scope="col"><OutlineIcon name="battery" className="lab-table-heading-icon" />Energy (Wh)</th>
              <th scope="col">Energy (J)</th>
              <th scope="col"><OutlineIcon name="sun" className="lab-table-heading-icon" />Solar (W)</th>
              <th scope="col">Base (W)</th>
              <th scope="col"><OutlineIcon name="cpu" className="lab-table-heading-icon" />Payload (W)</th>
              <th scope="col">Total load (W)</th>
              <th scope="col"><OutlineIcon name="lightning" className="lab-table-heading-icon" />Net (W)</th>
            </tr>
          </thead>
          <tbody>
            {samples.map(sample => {
              const age = ageS(sample);
              const fresh = isFresh(sample);
              const overLimit = age > limitS;
              const delivered = timeLabel(sample.t_s);
              return (
                <tr key={sample.t_s} data-fresh={fresh}
                  data-evidence={evidenceTimes.includes(sample.t_s) || undefined}
                  aria-current={sample.t_s === selectedTime ? "true" : undefined}>
                  <th scope="row">
                    <button type="button" className="lab-table-time" onClick={() => onSeek(sample.t_s)}
                      aria-label={`Show ${delivered} in the plots`}>
                      {delivered}
                    </button>
                  </th>
                  <td>{timeLabel(sample.sampled_at_s)}</td>
                  <td>{age}</td>
                  <td data-over-limit={overLimit || undefined}>
                    {fresh ? "Fresh" : overLimit
                      ? <><StatusIcon status="WARNING" />Stale, over age limit</>
                      : <><OutlineIcon name="clock" className="status-icon" />Stale, within age limit</>}
                  </td>
                  <td>{sample.mode}</td>
                  <td>{formatWhValue(sample.battery_energy_j)}</td>
                  <td>{NUMBER.format(sample.battery_energy_j)}</td>
                  <td>{sample.solar_power_w}</td>
                  <td>{sample.base_load_w}</td>
                  <td>{sample.payload_power_w}</td>
                  <td>{totalLoadW(sample).toString()}</td>
                  <td>{formatSigned(netPowerW(sample), "").trim()}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </details>
  );
}
