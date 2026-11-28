import { useEffect, useId, useRef, useState } from "react";

import {
  FAULT_PROFILES,
  type CompletedRun,
  type RequirementResult,
  type TelemetrySample,
} from "./contract";
import { NUMBER, ageS, energyWh, isFresh, timeLabel, totalLoadW } from "./format";
import { UTC_TIME } from "./RunDetails";
import { ScenarioParameters } from "./ScenarioParameters";
import type { Baseline } from "./SimulationLab";
import { StateTimeline } from "./StateTimeline";
import { type ChartSeries, TelemetryChart } from "./TelemetryChart";
import { TelemetrySummary } from "./TelemetrySummary";
import { TelemetryTable } from "./TelemetryTable";

export type RunSource = "simulation" | "saved";

interface InvestigationProps {
  run: CompletedRun;
  source: RunSource;
  // A compatible passing No fault run while comparison is switched on.
  baseline: Baseline | null;
  // Why a fault run cannot be compared, when it cannot.
  baselineHint: string | null;
  active: boolean;
}

const REPLAY_STEP_MS = 200;

const storedWh = (sample: TelemetrySample) => energyWh(sample.battery_energy_j);

function elapsedText(seconds: number) {
  const minutes = seconds / 60;
  return `${minutes} ${minutes === 1 ? "minute" : "minutes"} elapsed (${NUMBER.format(seconds)} seconds)`;
}

function measuredModeChanges(samples: readonly TelemetrySample[]) {
  const changes: TelemetrySample[] = [];
  let mode: TelemetrySample["mode"] | undefined;
  for (const sample of samples) {
    if (!isFresh(sample)) continue;
    if (mode !== sample.mode && (mode !== undefined || sample.mode === "SAFE")) changes.push(sample);
    mode = sample.mode;
  }
  return changes;
}

function outcomeCounts(checks: readonly RequirementResult[]) {
  const count = (outcome: RequirementResult["outcome"]) => checks.filter(check => check.outcome === outcome).length;
  return { passed: count("PASS"), failed: count("FAIL"), unavailable: count("UNAVAILABLE"), total: checks.length };
}

function verificationSummary(checks: readonly RequirementResult[]) {
  const { passed, failed, unavailable, total } = outcomeCounts(checks);
  if (passed === total) return `${passed} of ${total} requirements passed.`;
  const parts = [
    failed && `${failed} of ${total} failed`,
    unavailable && `${unavailable} could not be decided from the telemetry`,
    passed && `${passed} passed`,
  ].filter(Boolean);
  return `${parts.join(", ")}.`.replace(/^./, first => first.toUpperCase());
}

const shortRunId = (runId: string) => runId.slice(0, 8);

export function Investigation({ run, source, baseline, baselineHint, active }: InvestigationProps) {
  const headingId = useId();
  const sliderId = useId();
  const requirementsId = useId();
  const slider = useRef<HTMLInputElement>(null);
  const { sample_period_s: intervalS, duration_s: durationS, safe_threshold_j: safeThresholdJ,
    eclipse_start_s: eclipseStartS, eclipse_end_s: eclipseEndS } = run.configuration;
  const [time, setTime] = useState(durationS);
  const [playing, setPlaying] = useState(false);
  const [selectedCheck, setSelectedCheck] = useState<RequirementResult | null>(null);
  const comparison = baseline?.evidence ?? null;
  const sample = run.samples[time / intervalS];
  const baselineSample = comparison?.samples.find(value => value.t_s === time);
  const heldTimes = run.samples.filter(value => !isFresh(value)).map(value => value.t_s);
  const changes = measuredModeChanges(run.samples);
  const evidenceTimes = selectedCheck?.evidence_times_s ?? [];
  const energySeries: ChartSeries[] = [
    { label: "Selected run", tone: "current", samples: run.samples, value: storedWh },
  ];
  if (comparison) {
    energySeries.unshift({ label: "Baseline", tone: "baseline", samples: comparison.samples, value: storedWh });
  }
  // Stack the payload on the base load so the bands add up to the total load line.
  const powerSeries: ChartSeries[] = [
    { label: "Base load", tone: "base", samples: run.samples, value: value => value.base_load_w,
      areaFrom: () => 0, stepped: true },
    { label: "Payload", tone: "payload", samples: run.samples, value: totalLoadW,
      areaFrom: value => value.base_load_w, stepped: true },
    { label: "Solar generation", tone: "solar", samples: run.samples, value: value => value.solar_power_w,
      stepped: true },
    { label: "Total load", tone: "load", samples: run.samples, value: totalLoadW, stepped: true },
  ];
  if (comparison) {
    powerSeries.push({ label: "Baseline total load", tone: "baseline-load", samples: comparison.samples,
      value: totalLoadW, stepped: true });
  }

  useEffect(() => {
    if (!playing || !active) return;
    const timeout = window.setTimeout(() => {
      const next = Math.min(time + intervalS, durationS);
      setTime(next);
      if (next === durationS) setPlaying(false);
    }, REPLAY_STEP_MS);
    return () => window.clearTimeout(timeout);
  }, [active, playing, time, intervalS, durationS]);

  function seek(next: number) {
    setPlaying(false);
    setTime(next);
  }

  function toggleReplay() {
    if (!playing && time === durationS) setTime(0);
    setPlaying(!playing);
  }

  function selectCheck(check: RequirementResult) {
    if (check === selectedCheck) {
      setSelectedCheck(null);
      return;
    }
    setSelectedCheck(check);
    if (check.evidence_times_s.length > 0) seek(Math.min(...check.evidence_times_s));
    else setPlaying(false);
  }

  const chartProps = {
    configuration: run.configuration,
    selectedTime: time,
    heldTimes,
    modeTimes: changes.map(change => change.t_s),
    evidenceTimes,
    onSeek: seek,
  };

  return (
    <section className="lab-investigation" aria-labelledby={headingId}>
      <header className="lab-result-header">
        <div className="lab-result-title">
          <h3 id={headingId}>{source === "saved" ? "Reopened run" : "Run result"}</h3>
          <a className="lab-status lab-outcome-link" data-status={run.verdict} href={`#${requirementsId}`}>
            Verification {run.verdict}
          </a>
        </div>
        <dl className="lab-run-identity" aria-label="Displayed run">
          <div>
            <dt>Fault profile</dt>
            <dd>{FAULT_PROFILES[run.fault_profile].label}</dd>
          </div>
          <div>
            <dt>Source</dt>
            <dd>{source === "saved" ? "Opened from a file and rechecked" : "Run in this session"}</dd>
          </div>
          <div>
            <dt>Executed</dt>
            <dd>
              <time dateTime={run.executed_at}>{UTC_TIME.format(new Date(run.executed_at))} UTC</time>
              {" · "}run <span className="lab-run-id">{shortRunId(run.run_id)}</span>
            </dd>
          </div>
          <div>
            <dt>Simulation</dt>
            <dd>Completed with {run.samples.length} telemetry deliveries</dd>
          </div>
          <div>
            <dt>Verification</dt>
            <dd>{verificationSummary(run.checks)}</dd>
          </div>
        </dl>
        {baseline && (
          <p className="lab-baseline-note">
            <span className="lab-legend-line" data-series="baseline" aria-hidden="true" />
            Compared with the No fault baseline {baseline.source === "saved" ? "opened from a file" : "simulated"} at{" "}
            <time dateTime={baseline.evidence.executed_at}>
              {UTC_TIME.format(new Date(baseline.evidence.executed_at))} UTC
            </time>{" "}
            (run <span className="lab-run-id">{shortRunId(baseline.evidence.run_id)}</span>).
          </p>
        )}
        {baselineHint && <p className="lab-muted lab-baseline-note">{baselineHint}</p>}
      </header>
      <ScenarioParameters configuration={run.configuration} />
      <div className="lab-telemetry-section">
        <div className="lab-time-row">
          <div className="lab-time-readout">
            <label htmlFor={sliderId}>Simulation time</label>
            <span>{timeLabel(time)} <small>/ {timeLabel(durationS)} min:s</small></span>
          </div>
          <div className="lab-replay">
            <button type="button" className="secondary-action" onClick={toggleReplay}>
              {playing ? "Pause replay" : "Play replay"}
            </button>
            <button type="button" className="secondary-action lab-step" aria-label="Previous sample"
              disabled={time === 0} onClick={() => seek(time - intervalS)}>←</button>
            <button type="button" className="secondary-action lab-step" aria-label="Next sample"
              disabled={time === durationS} onClick={() => seek(time + intervalS)}>→</button>
          </div>
        </div>
        <input ref={slider} id={sliderId} className="lab-scrubber" type="range" min={0} max={durationS} step={intervalS}
          value={time} aria-valuetext={elapsedText(time)}
          onChange={event => seek(Number(event.currentTarget.value))} />
        <TelemetrySummary sample={sample} baselineSample={baselineSample} configuration={run.configuration} />
      </div>
      <div className="lab-evidence-layout">
        <div className="lab-plots">
          <ul className="lab-timeline-key" aria-label="Timeline markers">
            <li><span className="lab-eclipse-key" aria-hidden="true" />Eclipse {timeLabel(eclipseStartS)}–{timeLabel(eclipseEndS)}</li>
            {changes.map(change => (
              <li key={change.t_s}>
                <button type="button" className="lab-marker-button" onClick={() => seek(change.t_s)}>
                  {change.mode} observed at {timeLabel(change.t_s)}
                </button>
              </li>
            ))}
            {heldTimes.length > 0 && (
              <li><span className="lab-held-key" aria-hidden="true" />Stale deliveries (repeated measurements)</li>
            )}
            {evidenceTimes.length > 0 && <li><span className="lab-evidence-key" aria-hidden="true" />Supporting samples</li>}
          </ul>
          <StateTimeline configuration={run.configuration} samples={run.samples} selectedTime={time}
            evidenceTimes={evidenceTimes} onSeek={seek} />
          <TelemetryChart {...chartProps} title="Battery energy" unit="Wh" minimumCeiling={50}
            series={energySeries} reference={{ value: energyWh(safeThresholdJ), label: "SAFE threshold" }}
            description="Gaps mark deliveries without a new measurement. Use the simulation time slider for exact values." />
          <TelemetryChart {...chartProps} title="Generated and consumed power" unit="W"
            minimumCeiling={60} series={powerSeries}
            description="Base load and payload bands add up to the total load. Use the simulation time slider for exact values." />
          {heldTimes.length > 0 && (
            <TelemetryChart {...chartProps} title="Telemetry age at delivery" unit="s"
              minimumCeiling={run.configuration.max_telemetry_age_s * 2}
              series={[{ label: "Measurement age", tone: "age", samples: run.samples, value: ageS, bars: true }]}
              reference={{ value: run.configuration.max_telemetry_age_s, label: "Age limit" }}
              description={`Each bar is the time from measurement to delivery. Deliveries above ${run.configuration.max_telemetry_age_s} s exceed the age limit.`} />
          )}
        </div>
        <section className="lab-requirements" aria-labelledby={requirementsId}>
          <h4 id={requirementsId} tabIndex={-1}>Verification requirements</h4>
          <ul className="lab-checks">
            {run.checks.map(check => (
              <li key={check.requirement_id}>
                <button type="button" className="lab-check" aria-pressed={selectedCheck === check}
                  onClick={() => selectCheck(check)}>
                  <span><small>{check.requirement_id}</small><strong>{check.title}</strong></span>
                  <span className="lab-status" data-status={check.outcome}>{check.outcome}</span>
                </button>
              </li>
            ))}
          </ul>
          {selectedCheck ? (
            <div className="lab-check-details" aria-label="Selected requirement evidence">
              <dl>
                <div><dt>Expected</dt><dd>{selectedCheck.expected}</dd></div>
                <div><dt>Observed</dt><dd>{selectedCheck.actual}</dd></div>
              </dl>
              {evidenceTimes.length > 0 && (
                <ul className="lab-sample-links" aria-label="Supporting delivery times">
                  {evidenceTimes.map(deliveryTime => (
                    <li key={deliveryTime}>
                      <button type="button" className="lab-marker-button" onClick={() => {
                        seek(deliveryTime);
                        slider.current?.focus();
                      }}>
                        Go to {NUMBER.format(deliveryTime)} s
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ) : (
            <p className="lab-muted lab-check-hint">Select a requirement to see its expected and observed values.</p>
          )}
        </section>
      </div>
      <TelemetryTable configuration={run.configuration} samples={run.samples} selectedTime={time}
        evidenceTimes={evidenceTimes} onSeek={seek} />
    </section>
  );
}
