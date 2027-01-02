import { useId } from "react";

import { formatW } from "./format";

// A straight cut at one sixth of the diameter would light too little area.
// For a unit circle, acos(d) - d√(1 - d²) = π/6 at this distance from the centre.
// The two off-centre steps in v3 are mirror images.
const SIXTH_AREA_OFFSET = 0.5532927123;

function litWidth(fraction: number) {
  if (fraction === 0 || fraction === 0.5 || fraction === 1) return 36 * fraction;
  return 18 * (1 + (fraction < 0.5 ? -SIXTH_AREA_OFFSET : SIXTH_AREA_OFFSET));
}

export function SolarDisc({ watts, fullSunW }: { watts: number; fullSunW: number }) {
  const id = useId();
  const fraction = watts / fullSunW;
  const width = litWidth(fraction);
  const percent = 100 * fraction;
  const share = Number.isInteger(percent) ? `${percent}%` : `about ${Math.round(percent)}%`;

  return (
    <div className="lab-solar-disc">
      <svg viewBox="0 0 40 40" width="36" height="36" aria-hidden="true">
        <defs>
          <pattern id={id} width="5" height="5" patternUnits="userSpaceOnUse">
            <path d="M-1 1L1 -1M0 5L5 0M4 6L6 4" stroke="currentColor" strokeWidth="1.2" />
          </pattern>
          <clipPath id={`${id}-disc`}><circle cx="20" cy="20" r="18" /></clipPath>
        </defs>
        <g clipPath={`url(#${id}-disc)`}>
          <circle cx="20" cy="20" r="18" fill="var(--lab-eclipse)" />
          <circle cx="20" cy="20" r="18" fill={`url(#${id})`} />
          <rect x="2" y="2" width={width} height="36" fill="var(--disc-light)" />
          {fraction > 0 && fraction < 1 && <path d={`M${2 + width} 2v36`} stroke="currentColor" strokeWidth="1.5" />}
        </g>
        <circle cx="20" cy="20" r="18" stroke="currentColor" strokeWidth="1.5" fill="none" />
      </svg>
      <div>
        <strong>Prescribed solar power</strong>
        <div>{formatW(watts)} of {formatW(fullSunW)} <span className="lab-solar-share">({share})</span></div>
        <span className="visually-hidden">The lit area illustrates this share of full-sun power.</span>
      </div>
    </div>
  );
}
