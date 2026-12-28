import { useId } from "react";

import type { PhaseProgress } from "./spacecraftState";

// The planet stays the same size for every schedule. Map each phase onto
// its section of the arc so the centre crosses the shadow at the recorded times.
const RADIUS = 48;
const HALF_HEIGHT = 72;
const END_X = 224;
const ARC_DEPTH = 90;
const sections = {
  before: [-HALF_HEIGHT, -RADIUS],
  eclipse: [-RADIUS, RADIUS],
  after: [RADIUS, HALF_HEIGHT],
};

function Spacecraft({ phase, fraction }: PhaseProgress) {
  const [start, end] = sections[phase];
  const y = start + (end - start) * fraction;
  // The Bézier control point is halfway down and twice as far out as
  // the crest. This makes y linear within each phase and x quadratic.
  const x = END_X + ARC_DEPTH * (1 - (y / HALF_HEIGHT) ** 2);
  return (
    <g className="lab-spacecraft" transform={`translate(${x} ${y})`}
      fill="var(--surface)" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round">
      <path d="M-10 0H10M0 -7V-11m-3 0h6" />
      <rect x="-7" y="-7" width="14" height="14" rx="2" />
      <circle r="2.4" fill="currentColor" />
      <path fill="var(--secondary-surface)" d="M-21 -5h11v10h-11zM10 -5h11v10H10z" />
      <path d="M-15.5 -5v10M15.5 -5v10" />
    </g>
  );
}

export function EclipseScene(progress: PhaseProgress) {
  const id = useId();
  return (
    <svg className="lab-scene" viewBox="0 -90 360 180" aria-hidden="true" fill="none">
      <defs>
        <linearGradient id={`${id}-planet`}>
          <stop stopColor="#dceaf2" />
          <stop offset="0.6" stopColor="#9bb9cd" />
        </linearGradient>
      </defs>
      <g className="lab-replay-sun" stroke="var(--lab-sunlight-ink)" strokeLinecap="round">
        <circle cx="31" r="11" strokeWidth="1.6" />
        {Array.from({ length: 8 }, (_, i) => (
          <path key={i} d="M31 -16v-5" transform={`rotate(${i * 45} 31 0)`} strokeWidth="1.6" />
        ))}
        {[-26, 0, 26].map(y => (
          <path key={y} d="M65 0h34m-5 -3 5 3 -5 3" transform={`translate(0 ${y})`} strokeWidth="1.25" />
        ))}
      </g>
      <rect className="lab-shadow" x="156" y={-RADIUS} width="204" height={2 * RADIUS} fill="var(--lab-eclipse)" />
      <path className="lab-shadow-edges" d={`M156 ${-RADIUS}H360 M156 ${RADIUS}H360`}
        stroke="var(--lab-reference-ink)" strokeDasharray="3 4" strokeWidth="1.3" />
      <g className="lab-planet" transform="translate(156 0)">
        <circle r={RADIUS} fill={`url(#${id}-planet)`} />
        <path d="M0 -48C-12 -35 -12 35 0 48A48 48 0 0 0 0 -48" fill="#435e76" />
        <circle r={RADIUS} stroke="var(--lab-reference-ink)" strokeWidth="1.25" />
      </g>
      <path className="lab-arc"
        d={`M${END_X} ${-HALF_HEIGHT} Q${END_X + 2 * ARC_DEPTH} 0 ${END_X} ${HALF_HEIGHT}`}
        stroke="var(--lab-reference-ink)" strokeWidth="1.4" strokeDasharray="5 4" />
      <path d="M6 -7L0 0l9 1" transform={`translate(${END_X} ${HALF_HEIGHT})`}
        stroke="var(--lab-reference-ink)" strokeWidth="1.4" strokeLinejoin="round" />
      <Spacecraft {...progress} />
    </svg>
  );
}
