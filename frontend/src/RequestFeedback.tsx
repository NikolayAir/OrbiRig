import type { ReactNode } from "react";
import { StatusIcon } from "./OutlineIcon";

export function RequestError({ title, guidance, children, status = "WARNING" }: {
  title: string;
  guidance?: string;
  children: ReactNode;
  status?: "WARNING" | "INVALID";
}) {
  return (
    <p role="alert" tabIndex={-1}>
      <strong className="feedback-label"><StatusIcon status={status} />{title}</strong>
      <span>{children}</span>
      {guidance && <small className="feedback-guidance">{guidance}</small>}
    </p>
  );
}

export function EvidenceRequestSizeError() {
  return (
    <RequestError title="Request too large">
      The HTTP request body (the data sent for checking) has a 4 MiB limit.
      Use a smaller evidence document and try again.
    </RequestError>
  );
}
