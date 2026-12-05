import { OutlineIcon, type OutlineIconName } from "../OutlineIcon";
import type { ScenarioConfiguration, TelemetrySample } from "./contract";
import {
  ageS, formatEnergyDifference, formatJ, formatPercent, formatSigned, formatW, formatWh, isFresh,
  netPowerW, timeLabel, totalLoadW,
} from "./format";

interface TelemetrySummaryProps {
  sample: TelemetrySample;
  baselineSample: TelemetrySample | undefined;
  configuration: ScenarioConfiguration;
}

interface Metric {
  label: string;
  icon: OutlineIconName;
  value: string;
  detail?: string;
  baseline?: string;
  // Selected minus baseline; omitted for categories such as the operating mode.
  difference?: { value: bigint; text: string };
}

function netDirection(netW: bigint) {
  if (netW > 0n) return "Charging";
  return netW < 0n ? "Discharging" : "Balanced";
}

function powerDifference(value: bigint) {
  return { value, text: formatSigned(value, "W") };
}

export function TelemetrySummary({ sample, baselineSample, configuration }: TelemetrySummaryProps) {
  const fresh = isFresh(sample);
  const age = ageS(sample);
  const limitS = configuration.max_telemetry_age_s;
  // Compare only two measurements taken at the same simulation time.
  const comparable = baselineSample !== undefined && fresh && isFresh(baselineSample);
  const base = baselineSample;
  const energyDifferenceJ = base && BigInt(sample.battery_energy_j) - BigInt(base.battery_energy_j);
  const load = totalLoadW(sample);
  const net = netPowerW(sample);
  const metrics: Metric[] = [
    {
      label: "Battery energy",
      icon: "battery",
      value: formatWh(sample.battery_energy_j),
      detail: `${formatJ(sample.battery_energy_j)} · ${formatPercent(sample.battery_energy_j, configuration.battery_capacity_j)} of capacity`,
      baseline: base && formatWh(base.battery_energy_j),
      difference: energyDifferenceJ === undefined ? undefined : {
        value: energyDifferenceJ,
        text: formatEnergyDifference(energyDifferenceJ),
      },
    },
    {
      label: "Operating mode",
      icon: "shield",
      value: sample.mode,
      baseline: base?.mode,
    },
    {
      label: "Solar generation",
      icon: "sun",
      value: formatW(sample.solar_power_w),
      baseline: base && formatW(base.solar_power_w),
      difference: base && powerDifference(BigInt(sample.solar_power_w) - BigInt(base.solar_power_w)),
    },
    {
      label: "Total load",
      icon: "plug",
      value: formatW(load),
      detail: `Base ${formatW(sample.base_load_w)} + payload ${formatW(sample.payload_power_w)}`,
      baseline: base && `${formatW(totalLoadW(base))} (payload ${formatW(base.payload_power_w)})`,
      difference: base && powerDifference(load - totalLoadW(base)),
    },
    {
      label: "Net power",
      icon: "lightning",
      value: formatSigned(net, "W"),
      detail: netDirection(net),
      baseline: base && formatSigned(netPowerW(base), "W"),
      difference: base && powerDifference(net - netPowerW(base)),
    },
  ];

  return (
    <>
      {fresh ? (
        <p className="lab-sample-status">
          Measured and delivered at {timeLabel(sample.t_s)}.{" "}
          {sample.t_s === configuration.duration_s ? "Final sample of this run." : "Net power applies until the next sample."}
        </p>
      ) : (
        <p className="lab-held-note">
          <strong>Stale delivery.</strong> The delivery at {timeLabel(sample.t_s)} repeats the measurement taken
          at <strong>{timeLabel(sample.sampled_at_s)}</strong>. Age {age} s at delivery,{" "}
          {age > limitS ? `above the ${limitS} s limit` : `within the ${limitS} s limit`}. No new values were
          observed at {timeLabel(sample.t_s)}.
        </p>
      )}
      <dl className="lab-metrics" data-state={fresh ? "fresh" : "stale"}
        aria-label={fresh
          ? `Telemetry measured at ${timeLabel(sample.t_s)}`
          : `Repeated telemetry from ${timeLabel(sample.sampled_at_s)}, delivered at ${timeLabel(sample.t_s)}`}>
        {metrics.map(metric => (
          <div key={metric.label}>
            <dt>
              <OutlineIcon name={metric.icon} className="lab-metric-icon" />
              {metric.label}
            </dt>
            <dd className="lab-metric-value">
              {metric.value}
              {!fresh && <span className="lab-metric-flag">Repeated</span>}
            </dd>
            {metric.detail && <dd>{metric.detail}</dd>}
            {metric.baseline !== undefined && (
              <dd className="lab-metric-baseline">
                Baseline {metric.baseline}
                {metric.difference && (comparable
                  ? <> · {metric.difference.value ? `Δ ${metric.difference.text}` : "no difference"}</>
                  : <> · difference unavailable</>)}
              </dd>
            )}
          </div>
        ))}
      </dl>
    </>
  );
}
