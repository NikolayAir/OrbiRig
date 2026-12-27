const CIRCLE = <circle cx="12" cy="12" r="9" />;
const SHIELD = <path d="M12 22s7-3.5 7-10V5l-7-3-7 3v7c0 6.5 7 10 7 10Z" />;
const ECLIPSE_RAYS = "M12 1v1.6m0 18.8V23M1 12h1.6m18.8 0H23"
  + "M4.2 4.2l1.15 1.15M18.65 18.65l1.15 1.15M19.8 4.2l-1.15 1.15M5.35 18.65l-1.15 1.15";

const SUN_RADIUS = 5.15;
const SUN_RAYS = "M12 1.75V4m0 16v2.25M1.75 12H4m16 0h2.25M4.75 4.75l1.59 1.59m11.32 11.32 1.59 1.59m0-14.5-1.59 1.59M6.34 17.66l-1.59 1.59";

const ICONS = {
  activity: <path d="M2 12h5l3-7 4 14 3-7h5" />,
  "arrow-up": <path d="M12 20V4m-7 7 7-7 7 7" />,
  battery: <path d="M4 7h14a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2Zm18 4v2" />,
  "chart-combined": <path d="m3 14 5-5 4 3 7-7m-4 0h4v4M4 20v-2m5 2v-5m5 5v-4m5 4v-7" />,
  "circle-check": <>{CIRCLE}<path d="m8 12 3 3 5-6" /></>,
  "circle-minus": <>{CIRCLE}<path d="M8 12h8" /></>,
  "circle-x": <>{CIRCLE}<path d="m9 9 6 6m0-6-6 6" /></>,
  clock: <>{CIRCLE}<path d="M12 7v5l3 2" /></>,
  close: <path d="M6 6l12 12M18 6L6 18" />,
  comparison: <path d="M3 8h17m-4-4 4 4-4 4M21 16H4m4-4-4 4 4 4" />,
  cpu: <path d="M6 6h12v12H6zM9 9h6v6H9zM9 3v3m6-3v3m-6 12v3m6-3v3M3 9h3m-3 6h3m12-6h3m-3 6h3" />,
  crosshair: <>{CIRCLE}<path d="M12 3v5m0 8v5M3 12h5m8 0h5" /></>,
  // The header uses currentColor for every theme glyph. Sunlight has its own palette.
  "day-theme": <>
    <circle cx="12" cy="12" r={SUN_RADIUS} />
    <path d={SUN_RAYS} />
  </>,
  download: <path d="M12 3v12m-5-5 5 5 5-5M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2" />,
  eclipse: <>
    <circle cx="12" cy="12" r="5.25" fill="var(--eclipse-icon-disc)" stroke="none" />
    <circle cx="12" cy="12" r="5.9" stroke="var(--eclipse-icon-ring)" strokeWidth="1.1" />
    <circle cx="12" cy="12" r="8.15" stroke="var(--eclipse-icon-corona)" strokeWidth="0.75" />
    <path d={ECLIPSE_RAYS} stroke="var(--eclipse-icon-corona)" strokeWidth="0.9" />
  </>,
  "file-input": <path d="M14 3H6a1 1 0 0 0-1 1v3m0 10v3a1 1 0 0 0 1 1h13a1 1 0 0 0 1-1V9l-6-6Zm0 0v6h6M2 12h10m-3-3 3 3-3 3" />,
  info: <>{CIRCLE}<path d="M12 11v5m0-8h.01" /></>,
  layers: <path d="m12 3 9 5-9 5-9-5 9-5ZM3 12l9 5 9-5M3 16l9 5 9-5" />,
  monitor: <><rect x="3" y="4" width="18" height="12" rx="2" /><path d="M12 16v4m-4 0h8" /></>,
  moon: <path d="M20.9 13.3A9 9 0 0 1 10.7 3.1a9 9 0 1 0 10.2 10.2Z" />,
  lightning: <path d="M13 2 4 14h7l-1 8 10-12h-7l1-8Z" />,
  "list-checks": <path d="M12 7h9m-9 10h9M3 7l2 2 4-4M3 17l2 2 4-4" />,
  plug: <path d="M9 3v4m6-4v4M7 7h10v4a5 5 0 0 1-10 0V7Zm5 9v5" />,
  "settings-2": <>
    <path d="M4 7h8m4 0h4M4 17h4m4 0h8" />
    <circle cx="14" cy="7" r="2" /><circle cx="10" cy="17" r="2" />
  </>,
  shield: SHIELD,
  "shield-check": <>{SHIELD}<path d="m8.5 12 2.5 2.5 4.5-5" /></>,
  "shield-x": <>{SHIELD}<path d="m9.5 9.5 5 5m0-5-5 5" /></>,
  sliders: <path d="M3 6h6m4 0h8M11 3v6M3 12h2m4 0h12M7 9v6M3 18h12m4 0h2M17 15v6" />,
  sun: <>
    <circle cx="12" cy="12" r={SUN_RADIUS} fill="var(--sun-icon-disc)" stroke="var(--sun-icon-outline)" />
    <path d={SUN_RAYS} stroke="var(--sun-icon-rays, currentColor)" />
  </>,
  table: <path d="M4 4h16v16H4zM4 10h16M4 15h16m-9-5v10" />,
  timer: <>
    <circle cx="12" cy="14" r="7" />
    <path d="M10 3h4m-2 0v4m5.5 1.5 2-2M12 11v4" />
  </>,
  "triangle-alert": <path d="M12 3 2 20h20L12 3Zm0 6v4m0 3h.01" />,
} as const;

export type OutlineIconName = keyof typeof ICONS;

export function OutlineIcon({ name, className, batteryFraction }: {
  name: OutlineIconName;
  className?: string;
  batteryFraction?: number | null;
}) {
  return (
    <svg className={className} width="18" height="18" viewBox="0 0 24 24" fill="none"
      stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"
      aria-hidden="true" focusable="false">
      {ICONS[name]}
      {name === "battery" && (batteryFraction === null
        ? <path d="M8 12h6" />
        : batteryFraction !== undefined && (
          <rect x="4" y="9" width={14 * batteryFraction} height="6" fill="currentColor" stroke="none" />
        ))}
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
