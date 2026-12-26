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
    <g className="lab-spacecraft" transform={`translate(${x} ${y}) translate(-24 -13.5)`}
      fill="var(--surface)" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round">
      <path d="M12 13h24M24 7V2m-3 0h6" />
      <rect x="17" y="6" width="14" height="15" rx="3" />
      <circle cx="24" cy="13.5" r="3" />
      <path fill="var(--secondary-surface)" d="M1 8h12v10H1zM35 8h12v10H35z" />
      <path d="M7 8v10m34-10v10M1 13h12m22 0h12" strokeWidth="1.2" />
    </g>
  );
}

export function EclipseScene(progress: PhaseProgress) {
  const id = useId();
  return (
    <svg className="lab-scene" viewBox="0 -90 360 180" aria-hidden="true" fill="none">
      <defs>
        <radialGradient id={`${id}-sun`}>
          <stop stopColor="#fff8d6" />
          <stop offset="1" stopColor="#ffce6c" />
        </radialGradient>
        <radialGradient id={`${id}-planet`} cx="12%" cy="35%" r="90%">
          <stop stopColor="#b6e4e6" />
          <stop offset="0.5" stopColor="#548faa" />
          <stop offset="1" stopColor="#273f61" />
        </radialGradient>
        <linearGradient id={`${id}-night`}>
          <stop stopColor="#122948" stopOpacity="0.4" />
          <stop offset="1" stopColor="#09162a" stopOpacity="0.9" />
        </linearGradient>
      </defs>
      <g className="lab-replay-sun" stroke="var(--lab-sunlight-ink)" strokeLinecap="round">
        <circle cx="35" r="17" fill={`url(#${id}-sun)`} strokeWidth="1.4" />
        {Array.from({ length: 12 }, (_, i) => (
          <path key={i} d="M35 -22v-6" transform={`rotate(${i * 30} 35 0)`} strokeWidth="2" />
        ))}
        {[-36, -18, 0, 18, 36].map(y => (
          <path key={y} d="M72 0h28m-5 -3 5 3 -5 3" transform={`translate(0 ${y})`} strokeWidth="1.4" />
        ))}
      </g>
      <rect className="lab-shadow" x="156" y={-RADIUS} width="204" height={2 * RADIUS} fill="var(--lab-eclipse)" />
      <path className="lab-shadow-edges" d={`M156 ${-RADIUS}H360 M156 ${RADIUS}H360`}
        stroke="var(--lab-reference-ink)" strokeDasharray="3 4" strokeWidth="1.3" />
      <g className="lab-planet" transform="translate(156 0)">
        <circle r={RADIUS} fill={`url(#${id}-planet)`} />
        <g stroke="#d3f8ff" opacity="0.25">
          <ellipse rx="21" ry={RADIUS} />
          <ellipse rx="39" ry={RADIUS} />
          <path d="M-48 0H48 M-44 -19Q0 -10 44 -19 M-44 19Q0 10 44 19 M-32 -35Q0 -26 32 -35 M-32 35Q0 26 32 35" />
        </g>
        <path d="M0 -48C-18 -35 -18 35 0 48A48 48 0 0 0 0 -48" fill={`url(#${id}-night)`} />
        <circle r={RADIUS} stroke="currentColor" strokeWidth="1.4" />
      </g>
      <path className="lab-arc"
        d={`M${END_X} ${-HALF_HEIGHT} Q${END_X + 2 * ARC_DEPTH} 0 ${END_X} ${HALF_HEIGHT}`}
        stroke="currentColor" strokeWidth="1.8" strokeDasharray="5 4" />
      <path d="M6 -7L0 0l9 1" transform={`translate(${END_X} ${HALF_HEIGHT})`}
        stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
      <Spacecraft {...progress} />
    </svg>
  );
}
