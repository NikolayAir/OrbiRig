import { EPS_SCENARIOS, FAULT_PROFILES, type RunEvidence } from "./contract";

export const UTC_TIME = new Intl.DateTimeFormat("en-GB", {
  dateStyle: "medium",
  timeStyle: "medium",
  timeZone: "UTC",
});

export function RunDetails({ run }: { run: RunEvidence }) {
  return (
    <p className="lab-muted lab-run-meta">
      {FAULT_PROFILES[run.fault_profile].label} · {EPS_SCENARIOS[run.scenario_id]} · Requirements v{run.requirements_version} ·{" "}
      <time dateTime={run.executed_at}>{UTC_TIME.format(new Date(run.executed_at))} UTC</time>
    </p>
  );
}
