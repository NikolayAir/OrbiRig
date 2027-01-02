import type { ReactNode } from "react";

import { OutlineIcon, type OutlineIconName } from "../OutlineIcon";
import type { ScenarioConfiguration, TelemetrySample } from "./contract";
import {
  ageS, formatEnergyDifference, formatJ, formatPercent, formatS, formatSigned, formatW, formatWh, isFresh,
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
  batteryFraction?: number | null;
  comparisonTarget?: true;
  value: string;
  detail?: ReactNode;
  baseline?: ReactNode;
  // Selected minus baseline; omitted for categories such as the operating mode.
  difference?: { value: bigint; text: string };
}

function powerBalanceLabel(netW: bigint) {
  // A positive balance can leave stored energy unchanged at full capacity.
  if (netW > 0n) return "Power surplus";
  return netW < 0n ? "Power deficit" : "Balanced";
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
  const batteryFraction = sample.battery_energy_j / configuration.battery_capacity_j;
  // Out-of-range diagnostic readings cannot be represented as a physical fill.
  const batteryFill = batteryFraction >= 0 && batteryFraction <= 1 ? batteryFraction : null;
  const batteryDetail = batteryFill === null
    ? batteryFraction < 0 ? "Below zero energy" : "Above battery capacity"
    : `${formatPercent(sample.battery_energy_j, configuration.battery_capacity_j)} of capacity`;
  const metrics: Metric[] = [
    {
      label: "Battery energy",
      icon: "battery",
      batteryFraction: batteryFill,
      comparisonTarget: true,
      value: formatWh(sample.battery_energy_j),
      detail: <>
        {formatJ(sample.battery_energy_j)} ·{" "}
        <span className="lab-reading-part">
          {batteryDetail}
        </span>
      </>,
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
      detail: <>
        <span className="lab-reading-part">Base {formatW(sample.base_load_w)}</span>{" "}
        <span className="lab-reading-part">+ payload {formatW(sample.payload_power_w)}</span>
      </>,
      baseline: base && <>
        {formatW(totalLoadW(base))}{" "}
        <span className="lab-reading-part">{`(payload ${formatW(base.payload_power_w)})`}</span>
      </>,
      difference: base && powerDifference(load - totalLoadW(base)),
    },
    {
      label: "Net power",
      icon: "lightning",
      value: formatSigned(net, "W"),
      detail: powerBalanceLabel(net),
      baseline: base && formatSigned(netPowerW(base), "W"),
      difference: base && powerDifference(net - netPowerW(base)),
    },
  ];

  return (
    <>
      {fresh ? (
        <p className="lab-sample-status">
          <span>Measured and reported at {timeLabel(sample.t_s)}.</span>{" "}
          <span>{sample.t_s === configuration.duration_s
            ? "Final record of this run."
            : `Net power applies until ${timeLabel(sample.t_s + configuration.sample_period_s)}.`}</span>
        </p>
      ) : (
        <p className="lab-held-note">
          <strong>Stale reading</strong> from <strong>{timeLabel(sample.sampled_at_s)}</strong>
          {base && isFresh(base) ? ". Report and baseline at " : ", reported at "}
          {timeLabel(sample.t_s)}. Age {formatS(age)},{" "}
          {age > limitS ? "above" : "within"} the {formatS(limitS)} limit.
        </p>
      )}
      {base && !isFresh(base) && (
        <p className="lab-held-note">
          <strong>Stale baseline</strong> measured at {timeLabel(base.sampled_at_s)}, reported at {timeLabel(base.t_s)}.
          Age {formatS(ageS(base))}.
        </p>
      )}
      <dl className="lab-metrics" tabIndex={-1} data-state={fresh ? "fresh" : "stale"}
        aria-label={fresh
          ? `Telemetry measured at ${timeLabel(sample.t_s)}`
          : `Stale telemetry measured at ${timeLabel(sample.sampled_at_s)}, delivered at ${timeLabel(sample.t_s)}`}>
        {metrics.map(metric => (
          <div key={metric.label} data-comparison-target={metric.comparisonTarget}>
            <dt>
              <OutlineIcon name={metric.icon} className="lab-metric-icon" batteryFraction={metric.batteryFraction} />
              {metric.label}
            </dt>
            <dd className="lab-metric-value">
              {metric.value}
              {!fresh && <span className="lab-metric-flag">Stale</span>}
            </dd>
            {metric.detail && <dd>{metric.detail}</dd>}
            {metric.comparisonTarget && base && (
              <dd className="lab-comparison-time">
                {fresh ? <>Simulation time {timeLabel(sample.t_s)}</> : (
                  <>Measured {timeLabel(sample.sampled_at_s)}<br />Reported {timeLabel(sample.t_s)}</>
                )}
              </dd>
            )}
            {metric.baseline !== undefined && (
              <dd className="lab-metric-baseline">
                <span>
                  Baseline {metric.baseline}
                  {metric.difference && (!comparable || !metric.difference.value) && ","}
                </span>
                {metric.difference && (comparable && metric.difference.value
                  ? <> <span className="lab-metric-delta">{`Δ\u00a0${metric.difference.text}`}</span></>
                  : <> <span>{comparable ? "no difference" : "difference unavailable"}</span></>)}
              </dd>
            )}
          </div>
        ))}
      </dl>
    </>
  );
}
