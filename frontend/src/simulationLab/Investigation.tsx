import { useEffect, useId, useRef, useState } from "react";

import { OutlineIcon, StatusIcon } from "../OutlineIcon";
import {
  EPS_SCENARIOS, FAULT_PROFILES,
  type CompletedRun,
  type RequirementResult,
  type TelemetrySample,
} from "./contract";
import { EclipseReplay } from "./EclipseReplay";
import { NUMBER, ageS, energyWh, formatS, isFresh, timeLabel, totalLoadW } from "./format";
import { RequirementPanel } from "./RequirementPanel";
import { UTC_TIME } from "./RunDetails";
import { ScenarioParameters } from "./ScenarioParameters";
import type { Baseline } from "./SimulationLab";
import { prescribedSolarW } from "./solarSchedule";
import { shadowSegments } from "./spacecraftState";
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

// This is the pause between displayed records. Simulation time advances
// by the recorded sampling interval on each step.
const REPLAY_STEP_MS = 200;

const storedWh = (sample: TelemetrySample) => energyWh(sample.battery_energy_j);
const plottedLoadW = (sample: TelemetrySample) => Number(totalLoadW(sample));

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
    unavailable && `${unavailable} unavailable`,
    passed && `${passed} passed`,
  ].filter(Boolean);
  return `${parts.join(", ")}.`.replace(/^./, first => first.toUpperCase());
}

const shortRunId = (runId: string) => runId.slice(0, 8);

export function Investigation({ run, source, baseline, baselineHint, active }: InvestigationProps) {
  const headingId = useId();
  const sliderId = useId();
  const phaseId = useId();
  const requirementsId = useId();
  const legacySafeEntryNoticeId = useId();
  const slider = useRef<HTMLInputElement>(null);
  const { sample_period_s: intervalS, duration_s: durationS, safe_threshold_j: safeThresholdJ,
    max_telemetry_age_s: ageLimitS } = run.configuration;
  const [time, setTime] = useState(durationS);
  const [playing, setPlaying] = useState(false);
  const [selectedCheck, setSelectedCheck] = useState<RequirementResult | null>(null);
  const comparison = baseline?.evidence ?? null;
  // Evidence contains one record for each scheduled time, in order. The
  // schematic and plots share this selection even during comparison.
  const sample = run.samples[time / intervalS];
  const baselineSample = comparison?.samples.find(value => value.t_s === time);
  const heldTimes = run.samples.filter(value => !isFresh(value)).map(value => value.t_s);
  const showLegacySafeEntryNotice = run.requirements_version === 1 && heldTimes.length > 0
    && run.checks.some(check => check.requirement_id === "PWR-002" && check.outcome === "UNAVAILABLE");
  const changes = measuredModeChanges(run.samples);
  const evidenceTimes = selectedCheck?.evidence_times_s ?? [];
  const energySeries: ChartSeries[] = [
    { kind: "line", label: "Selected run", tone: "current", samples: run.samples, value: storedWh },
  ];
  if (comparison) {
    energySeries.unshift({ kind: "line", label: "Baseline", tone: "baseline", samples: comparison.samples, value: storedWh });
  }
  // Stack the payload on the base load so the bands add up to the total load line.
  const powerSeries: ChartSeries[] = [
    { kind: "band", label: "Base load", tone: "base", samples: run.samples, value: value => value.base_load_w,
      lowerValue: () => 0 },
    { kind: "band", label: "Payload", tone: "payload", samples: run.samples, value: plottedLoadW,
      lowerValue: value => value.base_load_w },
    { kind: "line", label: "Solar generation", tone: "solar", samples: run.samples, value: value => value.solar_power_w,
      stepped: true },
    { kind: "line", label: "Total load", tone: "load", samples: run.samples, value: plottedLoadW, stepped: true },
  ];
  if (comparison) {
    powerSeries.push({ kind: "line", label: "Baseline total load", tone: "baseline-load", samples: comparison.samples,
      value: plottedLoadW, stepped: true });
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
          <h3 id={headingId} tabIndex={-1}>{source === "saved" ? "Reopened run" : "Run result"}</h3>
          <a className="lab-status lab-outcome-link" data-status={run.verdict} href={`#${requirementsId}`}
            aria-describedby={showLegacySafeEntryNotice ? legacySafeEntryNoticeId : undefined}>
            <StatusIcon status={run.verdict} />Verification {run.verdict}
          </a>
        </div>
        <dl className="lab-run-identity" aria-label="Displayed run">
          <div>
            <dt><OutlineIcon name="eclipse" className="lab-meta-icon" />Scenario</dt>
            <dd>{EPS_SCENARIOS[run.scenario_id]}</dd>
          </div>
          <div>
            <dt><OutlineIcon name="settings-2" className="lab-meta-icon" />Fault profile</dt>
            <dd>{FAULT_PROFILES[run.fault_profile].label}</dd>
          </div>
          <div>
            <dt><OutlineIcon name="file-input" className="lab-meta-icon" />Source</dt>
            <dd>{source === "saved" ? "Opened from a file and rechecked" : "Run in this session"}</dd>
          </div>
          <div>
            <dt><OutlineIcon name="clock" className="lab-meta-icon" />Executed</dt>
            <dd>
              <time dateTime={run.executed_at}>{UTC_TIME.format(new Date(run.executed_at))}&nbsp;UTC</time>
              <span className="lab-run-reference">Run <span className="lab-run-id">{shortRunId(run.run_id)}</span></span>
            </dd>
          </div>
          <div>
            <dt><OutlineIcon name="activity" className="lab-meta-icon" />Simulation</dt>
            <dd>Completed · {run.samples.length}&nbsp;telemetry records</dd>
          </div>
          <div>
            <dt><OutlineIcon name="list-checks" className="lab-meta-icon" />Verification</dt>
            <dd>Requirements v{run.requirements_version} · {verificationSummary(run.checks)}</dd>
          </div>
        </dl>
        {showLegacySafeEntryNotice && (
          <p id={legacySafeEntryNoticeId} className="lab-muted">
            PWR-002 is unresolved. Requirements v1 could miss premature SAFE entry after a telemetry gap.
          </p>
        )}
        {baseline && (
          <p className="lab-baseline-note">
            <OutlineIcon name="comparison" className="lab-annotation-icon" />
            Baseline: {FAULT_PROFILES[baseline.evidence.fault_profile].label} ·{" "}
            <time dateTime={baseline.evidence.executed_at}>
              {UTC_TIME.format(new Date(baseline.evidence.executed_at))}&nbsp;UTC
            </time>{" "}· run <span className="lab-run-id">{shortRunId(baseline.evidence.run_id)}</span>{" "}·{" "}
            {baseline.source === "saved" ? "saved file, rechecked" : "this session"}.
            {" "}Differences require fresh readings from both runs at the selected time.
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
          value={time} aria-valuetext={elapsedText(time)} aria-describedby={phaseId}
          onChange={event => seek(Number(event.currentTarget.value))} />
        <TelemetrySummary sample={sample} baselineSample={baselineSample} configuration={run.configuration} />
      </div>
      <div className="lab-evidence-layout">
        <div className="lab-plots">
          <ul className="lab-timeline-key" aria-label="Timeline markers">
            {shadowSegments(run.configuration).map(segment => (
              <li key={segment.start}>
                {segment.state === "partial"
                  ? <span className="lab-partial-key" aria-hidden="true" />
                  : <OutlineIcon name="eclipse" className="lab-eclipse-icon" />}
                {segment.label} {timeLabel(segment.start)}–{timeLabel(segment.end)}
              </li>
            ))}
            {changes.map(change => (
              <li key={change.t_s}>
                <button type="button" className="lab-marker-button" onClick={() => seek(change.t_s)}>
                  <span className="lab-legend-line lab-mode-key" aria-hidden="true" />
                  <span>{change.mode} observed at {timeLabel(change.t_s)}</span>
                </button>
              </li>
            ))}
            <li><span className="lab-legend-line lab-cursor-key" aria-hidden="true" />Selected time</li>
            {heldTimes.length > 0 && (
              <li><span className="lab-held-key" aria-hidden="true" />Stale records</li>
            )}
            {evidenceTimes.length > 0 && <li><span className="lab-evidence-key" aria-hidden="true" />Supporting records</li>}
          </ul>
          <StateTimeline configuration={run.configuration} samples={run.samples} selectedTime={time}
            evidenceTimes={evidenceTimes} onSeek={seek} />
          <TelemetryChart {...chartProps} title="Battery energy" titleIcon="battery" unit="Wh" minimumCeiling={50}
            series={energySeries} reference={{ value: energyWh(safeThresholdJ), label: "SAFE threshold" }}
            description="Gaps mark stale records. Isolated fresh readings appear as points. Use the Simulation time slider for energy in joules." />
          <TelemetryChart {...chartProps} title="Generated and consumed power" titleIcon="chart-combined" unit="W"
            minimumCeiling={60} series={powerSeries}
            description="Base load and payload bands add up to the total load. Use the Simulation time slider for values in watts." />
          {heldTimes.length > 0 && (
            <TelemetryChart {...chartProps} title="Telemetry age at delivery" titleIcon="clock" unit="s"
              minimumCeiling={ageLimitS * 2}
              series={[{ kind: "bars", label: "Within the limit", tone: "age", samples: run.samples, value: ageS }]}
              reference={{ value: ageLimitS, label: `${formatS(ageLimitS)} limit` }}
              description={`Each bar shows the age of a stale reading when reported. Ages above ${ageLimitS} s exceed the limit.`} />
          )}
        </div>
        <div className="lab-run-sidebar">
          {/* Remove the pointer targets when leaving the Lab or loading a run.
              A drag from the previous view cannot select a time on return. */}
          <EclipseReplay configuration={run.configuration} sample={sample} phaseId={phaseId}
            prescribedW={prescribedSolarW(run, sample.t_s)} onSeek={active ? seek : undefined} />
          <RequirementPanel run={run} headingId={requirementsId} selected={selectedCheck} onSelect={selectCheck}
            onShowDelivery={deliveryTime => {
              seek(deliveryTime);
              slider.current?.focus();
            }} />
        </div>
      </div>
      <TelemetryTable configuration={run.configuration} samples={run.samples} selectedTime={time}
        evidenceTimes={evidenceTimes} onSeek={seek} />
    </section>
  );
}
