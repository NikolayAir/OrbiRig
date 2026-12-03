import { FAULT_PROFILES, type RunEvidence } from "./contract";

export const UTC_TIME = new Intl.DateTimeFormat("en-GB", {
  dateStyle: "medium",
  timeStyle: "medium",
  timeZone: "UTC",
});

export function RunDetails({ run }: { run: Pick<RunEvidence, "fault_profile" | "executed_at"> }) {
  return (
    <p className="lab-muted lab-run-meta">
      {FAULT_PROFILES[run.fault_profile].label} ·{" "}
      <time dateTime={run.executed_at}>{UTC_TIME.format(new Date(run.executed_at))} UTC</time>
    </p>
  );
}
