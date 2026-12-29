import { useId } from "react";

import type { PhaseProgress } from "./spacecraftState";

const PLANET_X = 170;
const RADIUS = 48;
// The drawing uses arbitrary SVG units. The planet's radius sets the band's
// half-height, and twice that radius gives the path room beside the planet.
const ORBIT_RADIUS = 2 * RADIUS;
// End the path short of the top and bottom so the whole symbol fits.
const HALF_HEIGHT = 72;
const END_ANGLE = Math.asin(HALF_HEIGHT / ORBIT_RADIUS);
// Rotate a right-pointing arrow so it follows the direction of the curve at its end.
const TANGENT_ANGLE = 90 + END_ANGLE * 180 / Math.PI;
const DASH = 5;
const GAP = 4;
const HALF_ARC_LENGTH = ORBIT_RADIUS * END_ANGLE;

function orbitX(y: number) {
  // Every point on the arc is the same distance from the planet's centre.
  // Pythagoras gives the horizontal offset from the chosen vertical offset.
  return PLANET_X + Math.sqrt(ORBIT_RADIUS ** 2 - y ** 2);
}

const END_X = orbitX(HALF_HEIGHT);

// The selected simulation time and eclipse boundaries give the phase and
// the fraction elapsed in it. At entry the eclipse section begins at
// -RADIUS, the top edge of the shadow. At exit sunlight resumes at +RADIUS.
const sections = {
  before: [-HALF_HEIGHT, -RADIUS],
  eclipse: [-RADIUS, RADIUS],
  after: [RADIUS, HALF_HEIGHT],
};

function Spacecraft({ phase, fraction }: PhaseProgress) {
  const [start, end] = sections[phase];
  const y = start + (end - start) * fraction;
  return (
    <g className="lab-spacecraft" transform={`translate(${orbitX(y)} ${y})`}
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
          <path key={y} d="M65 0h46m-5 -3 5 3 -5 3" transform={`translate(0 ${y})`} strokeWidth="1.25" />
        ))}
      </g>
      <rect className="lab-shadow" x={PLANET_X} y={-RADIUS} width={360 - PLANET_X} height={2 * RADIUS} fill="var(--lab-eclipse)" />
      <path className="lab-shadow-edges" d={`M${PLANET_X} ${-RADIUS}H360 M${PLANET_X} ${RADIUS}H360`}
        stroke="var(--lab-reference-ink)" strokeDasharray="3 4" strokeWidth="1.3" />
      <g className="lab-planet" transform={`translate(${PLANET_X} 0)`}>
        <circle r={RADIUS} fill={`url(#${id}-planet)`} />
        <path d="M0 -48C-12 -35 -12 35 0 48A48 48 0 0 0 0 -48" fill="#435e76" />
        <circle r={RADIUS} stroke="var(--lab-reference-ink)" strokeWidth="1.25" />
      </g>
      {/* Centre a dash on the horizontal axis so the pattern mirrors as well as the arc. */}
      <path className="lab-arc"
        d={`M${END_X} ${-HALF_HEIGHT} A${ORBIT_RADIUS} ${ORBIT_RADIUS} 0 0 1 ${END_X} ${HALF_HEIGHT}`}
        stroke="var(--lab-reference-ink)" strokeWidth="1.4"
        strokeDasharray={`${DASH} ${GAP}`} strokeDashoffset={DASH / 2 - HALF_ARC_LENGTH} />
      <path d="M-9 -4L0 0l-9 4" transform={`translate(${END_X} ${HALF_HEIGHT}) rotate(${TANGENT_ANGLE})`}
        stroke="var(--lab-reference-ink)" strokeWidth="1.4" strokeLinejoin="round" />
      <Spacecraft {...progress} />
    </svg>
  );
}
