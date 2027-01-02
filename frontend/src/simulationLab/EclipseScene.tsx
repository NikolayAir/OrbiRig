import { useEffect, useId, useLayoutEffect, useRef, type PointerEvent } from "react";

import { ARC_HALF_HEIGHT, PLANET_RADIUS as RADIUS, UMBRA_HALF_HEIGHT } from "./eclipsePath";
import { PartialShadowPattern } from "./PartialShadowPattern";

const PLANET_X = 170;
const SCENE_WIDTH = 360;
const ORBIT_RADIUS = 2 * RADIUS;
const END_ANGLE = Math.asin(ARC_HALF_HEIGHT / ORBIT_RADIUS);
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

const END_X = orbitX(ARC_HALF_HEIGHT);

const ARC = `M${END_X} ${-ARC_HALF_HEIGHT} A${ORBIT_RADIUS} ${ORBIT_RADIUS} 0 0 1 ${END_X} ${ARC_HALF_HEIGHT}`;

// Start the two edges together behind the planet. Extend each through
// its prescribed crossing on the arc. These slopes illustrate the shadow
// without using the Sun symbol's size or position to calculate a phase.
const ORIGIN_Y = (RADIUS + UMBRA_HALF_HEIGHT) / 2;

function rightEdgeY(crossing: number) {
  const slope = (crossing - ORIGIN_Y) / (orbitX(crossing) - PLANET_X);
  return ORIGIN_Y + slope * (SCENE_WIDTH - PLANET_X);
}

const OUTER_Y = rightEdgeY(RADIUS);
const INNER_Y = rightEdgeY(UMBRA_HALF_HEIGHT);

function PartialShadow({ patternId }: { patternId: string }) {
  return (
    <>
      <polygon className="lab-shadow" fill="var(--lab-eclipse)"
        points={`${PLANET_X},${-ORIGIN_Y} ${SCENE_WIDTH},${-INNER_Y} ${SCENE_WIDTH},${INNER_Y} ${PLANET_X},${ORIGIN_Y}`} />
      {[-1, 1].map(side => (
        <g key={side}>
          <polygon className="lab-partial-band" fill={`url(#${patternId})`}
            points={`${PLANET_X},${side * ORIGIN_Y} ${SCENE_WIDTH},${side * OUTER_Y} ${SCENE_WIDTH},${side * INNER_Y}`} />
          <line className="lab-shadow-edges" x1={PLANET_X} y1={side * ORIGIN_Y} x2={SCENE_WIDTH} y2={side * OUTER_Y}
            stroke="var(--lab-reference-ink)" strokeDasharray="3 4" strokeWidth="1.3" />
          <line className="lab-umbra-edge" x1={PLANET_X} y1={side * ORIGIN_Y} x2={SCENE_WIDTH} y2={side * INNER_Y}
            stroke="var(--lab-reference-ink)" />
        </g>
      ))}
    </>
  );
}

function Spacecraft({ y }: { y: number }) {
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

interface SceneProps {
  y: number;
  onSelectY?: (y: number) => void;
}

function PathControls({ y, onSelectY }: Required<SceneProps>) {
  const controls = useRef<SVGGElement>(null);
  const drag = useRef<{ pointerId: number; grabOffsetY: number; centreClientY: number } | null>(null);

  useEffect(() => {
    // A browser can start scrolling mid-drag even with touch-action on
    // SVG shapes. Only intercept touches that start on the symbol or arc.
    const group = controls.current!;
    function preventTouchScroll(event: TouchEvent) {
      if (event.cancelable && event.touches.length === 1) event.preventDefault();
    }
    group.addEventListener("touchstart", preventTouchScroll, { passive: false });
    return () => group.removeEventListener("touchstart", preventTouchScroll);
  }, []);

  useLayoutEffect(() => {
    // A stale reading can add rows above the arc. Scroll by the distance
    // the arc moved so it stays under the pointer as the readings change.
    if (!drag.current) return;
    const transform = controls.current?.getScreenCTM();
    if (!transform) return;
    const shift = transform.f - drag.current.centreClientY;
    if (Math.abs(shift) >= 0.5) window.scrollBy({ top: shift, behavior: "instant" });
  }, [y]);

  function startDrag(event: PointerEvent<SVGGElement>) {
    if (drag.current || !event.isPrimary || event.button !== 0) return;
    const transform = event.currentTarget.getScreenCTM();
    if (!transform?.d) return;
    // The scene scales without rotation. Subtract the planet's centre
    // position in the viewport (f), then divide by the pixels per SVG unit (d).
    const pointerY = (event.clientY - transform.f) / transform.d;

    // Remember how far above or below the symbol's centre the drag began.
    // Pressing a solar panel must pause replay without changing the time.
    const onSymbol = (event.target as Element).closest(".lab-spacecraft");
    drag.current = {
      pointerId: event.pointerId,
      grabOffsetY: onSymbol ? pointerY - y : 0,
      centreClientY: transform.f,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
    onSelectY(onSymbol ? y : pointerY);
  }

  function updateDrag(event: PointerEvent<SVGGElement>) {
    const current = drag.current;
    if (current?.pointerId !== event.pointerId) return;
    // If another button is still down, releasing the primary button
    // sends pointermove. Waiting for pointerup would keep dragging.
    if (event.pointerType === "mouse" && !(event.buttons & 1)) {
      endDrag(event);
      return;
    }
    const transform = event.currentTarget.getScreenCTM();
    if (!transform?.d) return;
    // Measure from the original centre even if the page has yet to scroll.
    const pointerY = (event.clientY - current.centreClientY) / transform.d;
    onSelectY(pointerY - current.grabOffsetY);
  }

  function endDrag(event: PointerEvent<SVGGElement>) {
    if (drag.current?.pointerId === event.pointerId) drag.current = null;
  }

  return (
    <g ref={controls} className="lab-path-controls" onPointerDown={startDrag} onPointerMove={updateDrag}
      onPointerUp={endDrag} onPointerCancel={endDrag} onLostPointerCapture={endDrag}>
      {/* The transparent stroke covers the gaps between dashes.
          Keep it 32 CSS pixels wide even when the drawing shrinks. */}
      <path d={ARC} stroke="transparent" strokeWidth="32" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
      <Spacecraft y={y} />
    </g>
  );
}

export function EclipseScene({ y, onSelectY, partial }: SceneProps & { partial: boolean }) {
  const id = useId();
  return (
    <svg className="lab-scene" viewBox={`0 -90 ${SCENE_WIDTH} 180`} aria-hidden="true" fill="none">
      <defs>
        {partial && <PartialShadowPattern id={`${id}-partial`} />}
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
      {partial ? <PartialShadow patternId={`${id}-partial`} /> : (
        <>
          <rect className="lab-shadow" x={PLANET_X} y={-RADIUS} width={SCENE_WIDTH - PLANET_X} height={2 * RADIUS}
            fill="var(--lab-eclipse)" />
          <path className="lab-shadow-edges" d={`M${PLANET_X} ${-RADIUS}H${SCENE_WIDTH} M${PLANET_X} ${RADIUS}H${SCENE_WIDTH}`}
            stroke="var(--lab-reference-ink)" strokeDasharray="3 4" strokeWidth="1.3" />
        </>
      )}
      <g className="lab-planet" transform={`translate(${PLANET_X} 0)`}>
        <circle r={RADIUS} fill={`url(#${id}-planet)`} />
        <path d="M0 -48C-12 -35 -12 35 0 48A48 48 0 0 0 0 -48" fill="#435e76" />
        <circle r={RADIUS} stroke="var(--lab-reference-ink)" strokeWidth="1.25" />
      </g>
      {/* Centre a dash on the horizontal axis so the pattern mirrors as well as the arc. */}
      <path className="lab-arc" d={ARC}
        stroke="var(--lab-reference-ink)" strokeWidth="1.4"
        strokeDasharray={`${DASH} ${GAP}`} strokeDashoffset={DASH / 2 - HALF_ARC_LENGTH} />
      <path d="M-9 -4L0 0l-9 4" transform={`translate(${END_X} ${ARC_HALF_HEIGHT}) rotate(${TANGENT_ANGLE})`}
        stroke="var(--lab-reference-ink)" strokeWidth="1.4" strokeLinejoin="round" />
      {onSelectY ? <PathControls y={y} onSelectY={onSelectY} /> : <Spacecraft y={y} />}
    </svg>
  );
}
