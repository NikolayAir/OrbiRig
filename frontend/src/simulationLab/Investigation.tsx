import { useEffect, useId, useRef, useState } from "react";

import { FAULT_PROFILES, type CompletedRun, type RequirementResult, type TelemetrySample } from "./contract";
import { UTC_TIME } from "./RunDetails";
import { type ChartSeries, TelemetryChart } from "./TelemetryChart";

export type RunSource = "simulation" | "saved";

interface InvestigationProps {
  run: CompletedRun;
  baseline: CompletedRun | null;
  source: RunSource;
  active: boolean;
}

const NUMBER = new Intl.NumberFormat("en-GB");
const REPLAY_STEP_MS = 200;

const energyWh = (sample: TelemetrySample) => sample.battery_energy_j / 3_600;
const batteryPercent = (sample: TelemetrySample, capacityJ: number) =>
  `${(sample.battery_energy_j / capacityJ * 100).toFixed(1)}%`;

function timeLabel(seconds: number) {
  const minutes = Math.floor(seconds / 60);
  return `${String(minutes).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
}

function elapsedText(seconds: number) {
  const minutes = seconds / 60;
  return `${minutes} ${minutes === 1 ? "minute" : "minutes"} elapsed (${NUMBER.format(seconds)} seconds)`;
}

function measuredModeChanges(samples: readonly TelemetrySample[]) {
  const changes: TelemetrySample[] = [];
  let mode: TelemetrySample["mode"] | undefined;
  for (const sample of samples) {
    if (sample.sampled_at_s !== sample.t_s) continue;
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

function compatibleRuns(baseline: CompletedRun, run: CompletedRun) {
  const settings = Object.entries(run.configuration);
  return baseline.scenario_id === run.scenario_id
    && baseline.schema_version === run.schema_version
    && baseline.target.id === run.target.id
    && baseline.target.model_version === run.target.model_version
    && baseline.target.telemetry_schema_version === run.target.telemetry_schema_version
    && baseline.requirements_version === run.requirements_version
    && settings.length === Object.keys(baseline.configuration).length
    && settings.every(([key, value]) => Object.hasOwn(baseline.configuration, key)
      && baseline.configuration[key as keyof CompletedRun["configuration"]] === value);
}

export function Investigation({ run, baseline, source, active }: InvestigationProps) {
  const headingId = useId();
  const sliderId = useId();
  const requirementsId = useId();
  const slider = useRef<HTMLInputElement>(null);
  const { sample_period_s: intervalS, duration_s: durationS, battery_capacity_j: capacityJ,
    safe_threshold_j: safeThresholdJ, eclipse_start_s: eclipseStartS, eclipse_end_s: eclipseEndS } = run.configuration;
  const [time, setTime] = useState(durationS);
  const [playing, setPlaying] = useState(false);
  const [selectedCheck, setSelectedCheck] = useState<RequirementResult | null>(null);
  const [showBaseline, setShowBaseline] = useState(true);
  const faultRun = run.fault_profile !== "none";
  const comparable = faultRun && baseline !== null && compatibleRuns(baseline, run);
  const comparison = comparable && showBaseline ? baseline : null;
  const sample = run.samples[time / intervalS];
  const baselineSample = comparison?.samples.find(value => value.t_s === time);
  const held = sample.sampled_at_s !== sample.t_s;
  const age = sample.t_s - sample.sampled_at_s;
  const heldTimes = run.samples.filter(value => value.sampled_at_s !== value.t_s).map(value => value.t_s);
  const changes = measuredModeChanges(run.samples);
  const evidenceTimes = selectedCheck?.evidence_times_s ?? [];
  const energySeries: ChartSeries[] = [
    { label: "Selected run", tone: "current", samples: run.samples, value: energyWh },
  ];
  if (comparison) {
    energySeries.unshift({ label: "Baseline", tone: "baseline", samples: comparison.samples, value: energyWh });
  }
  const powerSeries: ChartSeries[] = [
    { label: "Solar", tone: "solar", samples: run.samples, value: value => value.solar_power_w, stepped: true },
    { label: "Total load", tone: "load", samples: run.samples,
      value: value => value.base_load_w + value.payload_power_w, stepped: true },
    { label: "Payload", tone: "payload", samples: run.samples, value: value => value.payload_power_w, stepped: true },
  ];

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
        {comparable && (
          <button type="button" className="secondary-action lab-compare-button" aria-pressed={showBaseline}
            onClick={() => setShowBaseline(shown => !shown)}>
            Compare with baseline
          </button>
        )}
      </header>
      {faultRun && !comparable && (
        <p className="lab-muted lab-message">
          {baseline
            ? "Use a passing baseline with the same scenario configuration, model and requirements."
            : "Run with No fault or open a passing baseline to compare."}
        </p>
      )}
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
        {held && (
          <p className="lab-held-note">
            Held measurement from <strong>{timeLabel(sample.sampled_at_s)}</strong> · Age {age} s at delivery
          </p>
        )}
        <dl className="lab-metrics" aria-label={held ? "Held telemetry values" : "Current sample telemetry"}>
          <div>
            <dt>Battery</dt>
            <dd>{batteryPercent(sample, capacityJ)}</dd>
            <dd>{NUMBER.format(sample.battery_energy_j)} J</dd>
            {baselineSample && <dd>Baseline {NUMBER.format(baselineSample.battery_energy_j)} J</dd>}
          </div>
          <div>
            <dt>Operating mode</dt>
            <dd>{sample.mode}</dd>
            {baselineSample && <dd>Baseline {baselineSample.mode}</dd>}
          </div>
          <div>
            <dt>Payload</dt>
            <dd>{sample.payload_power_w} W</dd>
            {baselineSample && <dd>Baseline {baselineSample.payload_power_w} W</dd>}
          </div>
          <div>
            <dt>Solar generation</dt>
            <dd>{sample.solar_power_w} W</dd>
            {baselineSample && <dd>Baseline {baselineSample.solar_power_w} W</dd>}
          </div>
          <div>
            <dt>Base load</dt>
            <dd>{sample.base_load_w} W</dd>
            {baselineSample && <dd>Baseline {baselineSample.base_load_w} W</dd>}
          </div>
        </dl>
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
            {heldTimes.length > 0 && <li><span className="lab-held-key" aria-hidden="true" />Held deliveries</li>}
            {evidenceTimes.length > 0 && <li><span className="lab-evidence-key" aria-hidden="true" />Supporting samples</li>}
          </ul>
          <TelemetryChart {...chartProps} title="Battery energy" unit="Wh" minimumCeiling={50}
            series={energySeries} reference={{ value: safeThresholdJ / 3_600, label: "SAFE threshold" }} />
          <TelemetryChart {...chartProps} title="Generated and consumed power" unit="W"
            minimumCeiling={60} series={powerSeries} />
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
    </section>
  );
}
