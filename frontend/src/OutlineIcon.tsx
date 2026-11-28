const CIRCLE = <circle cx="12" cy="12" r="9" />;
const SHIELD = <path d="M12 22s7-3.5 7-10V5l-7-3-7 3v7c0 6.5 7 10 7 10Z" />;

const ICONS = {
  "circle-check": <>{CIRCLE}<path d="m8 12 3 3 5-6" /></>,
  "circle-minus": <>{CIRCLE}<path d="M8 12h8" /></>,
  "circle-x": <>{CIRCLE}<path d="m9 9 6 6m0-6-6 6" /></>,
  info: <>{CIRCLE}<path d="M12 11v5m0-8h.01" /></>,
  "shield-check": <>{SHIELD}<path d="m8.5 12 2.5 2.5 4.5-5" /></>,
  "shield-x": <>{SHIELD}<path d="m9.5 9.5 5 5m0-5-5 5" /></>,
  "triangle-alert": <path d="M12 3 2 20h20L12 3Zm0 6v4m0 3h.01" />,
} as const;

export type OutlineIconName = keyof typeof ICONS;

export function OutlineIcon({ name, className }: { name: OutlineIconName; className?: string }) {
  return (
    <svg className={className} width="18" height="18" viewBox="0 0 24 24" fill="none"
      stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"
      aria-hidden="true" focusable="false">
      {ICONS[name]}
    </svg>
  );
}

const STATUS_ICONS = {
  PASS: "circle-check",
  FAIL: "circle-x",
  UNAVAILABLE: "circle-minus",
  VALID: "shield-check",
  INVALID: "shield-x",
  WARNING: "triangle-alert",
  INFO: "info",
  INCONCLUSIVE: "info",
} as const;

export function StatusIcon({ status }: { status: keyof typeof STATUS_ICONS }) {
  return <OutlineIcon name={STATUS_ICONS[status]} className="status-icon" />;
}
