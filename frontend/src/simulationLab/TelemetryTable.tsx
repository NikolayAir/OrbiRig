import type { KeyboardEvent } from "react";

import { OutlineIcon } from "../OutlineIcon";
import type { ScenarioConfiguration, TelemetrySample } from "./contract";
import { NUMBER, ageS, energyWh, formatSigned, isFresh, netPowerW, timeLabel, totalLoadW } from "./format";

interface TelemetryTableProps {
  configuration: ScenarioConfiguration;
  samples: readonly TelemetrySample[];
  selectedTime: number;
  evidenceTimes: readonly number[];
  onSeek: (time: number) => void;
}

const ONE_DECIMAL = new Intl.NumberFormat("en-GB", { minimumFractionDigits: 1, maximumFractionDigits: 1 });

function deliveryStatus(sample: TelemetrySample, limitS: number) {
  if (isFresh(sample)) return "Fresh";
  return ageS(sample) > limitS ? "Stale, over age limit" : "Stale, within age limit";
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
      <summary>
        <OutlineIcon name="table" className="lab-section-icon" />
        Telemetry samples ({samples.length} deliveries{stale > 0 ? `, ${stale} stale` : ""})
      </summary>
      <p className="lab-muted">
        Each row is one delivery in the order received. A stale row repeats the values measured at an earlier time.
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
              <th scope="col">Mode</th>
              <th scope="col">Energy (Wh)</th>
              <th scope="col">Energy (J)</th>
              <th scope="col">Solar (W)</th>
              <th scope="col">Base (W)</th>
              <th scope="col">Payload (W)</th>
              <th scope="col">Total load (W)</th>
              <th scope="col">Net (W)</th>
            </tr>
          </thead>
          <tbody>
            {samples.map(sample => (
              <tr key={sample.t_s} data-fresh={isFresh(sample)}
                data-evidence={evidenceTimes.includes(sample.t_s) || undefined}
                aria-current={sample.t_s === selectedTime ? "true" : undefined}>
                <th scope="row">
                  <button type="button" className="lab-table-time" onClick={() => onSeek(sample.t_s)}
                    aria-label={`Show ${timeLabel(sample.t_s)} in the plots`}>
                    {timeLabel(sample.t_s)}
                  </button>
                </th>
                <td>{timeLabel(sample.sampled_at_s)}</td>
                <td>{ageS(sample)}</td>
                <td>{deliveryStatus(sample, limitS)}</td>
                <td>{sample.mode}</td>
                <td>{ONE_DECIMAL.format(energyWh(sample.battery_energy_j))}</td>
                <td>{NUMBER.format(sample.battery_energy_j)}</td>
                <td>{sample.solar_power_w}</td>
                <td>{sample.base_load_w}</td>
                <td>{sample.payload_power_w}</td>
                <td>{totalLoadW(sample)}</td>
                <td>{formatSigned(netPowerW(sample), "").trim()}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}
