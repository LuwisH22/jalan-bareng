// Small line drawings made for Jalan Bareng (see docs/ASSETS.md). Deep green strokes, one lime accent,
// cream fills; colours come from app.css classes so only the palette tokens are used.
// Every drawing renders finished by default. `draw` strokes the outlines in once over --dur-draw:
// outlines that draw carry pathLength={1}; fills sit underneath in a fading layer so a lime or cream
// shape never shows before its outline.

import type { ReactNode } from 'react';

type ArtProps = { size?: number; draw?: boolean; className?: string };

function classes(base: string, draw: boolean | undefined, extra: string | undefined): string {
  return ['art', base, draw ? 'draw' : '', extra ?? ''].filter(Boolean).join(' ');
}

/** A filled shape with its outline drawn over it: the fill fades in while the outline strokes in. */
function Shape({ d, fill }: { d: string; fill: 'cream' | 'lime' }) {
  return (
    <>
      <path className={`a-fill a-${fill}`} d={d} />
      <path d={d} pathLength={1} />
    </>
  );
}

function Svg64({ size = 64, draw, className, base, children }: ArtProps & { base: string; children: ReactNode }) {
  return (
    <svg className={classes(base, draw, className)} width={size} height={size} viewBox="0 0 64 64" aria-hidden="true" focusable="false">
      {children}
    </svg>
  );
}

const TICKET =
  'M11 18H53A3 3 0 0 1 56 21V28A4 4 0 0 0 56 36V43A3 3 0 0 1 53 46H11A3 3 0 0 1 8 43V36A4 4 0 0 0 8 28V21A3 3 0 0 1 11 18Z';
// The stub: the ticket's right end, from the perforation to the notched edge.
const STUB = 'M42 18H53A3 3 0 0 1 56 21V28A4 4 0 0 0 56 36V43A3 3 0 0 1 53 46H42Z';

/** A travel ticket with a lime stub: no trips, no bookings. */
export function TicketArt(props: ArtProps) {
  return (
    <Svg64 {...props} base="art-ticket">
      <path className="a-fill a-cream" d={TICKET} />
      <path className="a-fill a-lime" d={STUB} />
      <path d={TICKET} pathLength={1} />
      <path className="a-perf a-fade" d="M42 21V43" />
      <path d="M15 27H33M15 33H29M15 39H32" pathLength={1} />
    </Svg64>
  );
}

const PIN = 'M46 35C46 35 38 27.5 38 21A8 8 0 0 1 54 21C54 27.5 46 35 46 35Z';
const PIN_DOT = 'M46 18A3 3 0 1 1 46 24A3 3 0 1 1 46 18Z';
const START = 'M14 46A4 4 0 1 1 14 54A4 4 0 1 1 14 46Z';

/** A winding route from a start dot to a lime map pin: an empty day in Jadwal. */
export function RouteArt(props: ArtProps) {
  return (
    <Svg64 {...props} base="art-route">
      <path d="M18 50C30 50 22 39 33 40C41 40.7 41 45 46 38" pathLength={1} />
      <Shape d={START} fill="cream" />
      <Shape d={PIN} fill="lime" />
      <Shape d={PIN_DOT} fill="cream" />
    </Svg64>
  );
}

const RECEIPT = 'M20 10H44A2 2 0 0 1 46 12V54L42 50L38 54L34 50L30 54L26 50L22 54L18 50V12A2 2 0 0 1 20 10Z';

/** A receipt with a lime highlight on the total: no expenses yet. */
export function ReceiptArt(props: ArtProps) {
  return (
    <Svg64 {...props} base="art-receipt">
      <Shape d={RECEIPT} fill="cream" />
      <rect className="a-fill a-lime" x="22" y="38" width="20" height="8" rx="4" />
      <path d="M24 19H40M24 25H36M24 31H38M26 42H38" pathLength={1} />
    </Svg64>
  );
}

// Three overlapping circles on a flat base (centres 21,36 r8; 33,29 r11; 44,35 r9).
const CLOUD = 'M21 44A8 8 0 0 1 22.04 28.06A11 11 0 0 1 43.58 26.02A9 9 0 0 1 44 44Z';

/** A lime cloud with a slash: offline, a load error or no access. */
export function CloudOffArt(props: ArtProps) {
  return (
    <Svg64 {...props} base="art-cloud-off">
      <Shape d={CLOUD} fill="lime" />
      <path className="a-cut" d="M14 14L50 50" />
      <path d="M14 14L50 50" pathLength={1} />
    </Svg64>
  );
}

const CHECK_RING = 'M12 2A10 10 0 1 1 12 22A10 10 0 1 1 12 2Z';

/** A lime disc whose checkmark strokes in once when `draw` is set. Default 24 px. */
export function CheckDraw({ size = 24, draw, className }: ArtProps) {
  return (
    <svg className={classes('art-check', draw, className)} width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path className="a-fill a-lime" d={CHECK_RING} />
      <path d={CHECK_RING} />
      <path d="M7.5 12.5L10.5 15.5L16.5 9" pathLength={1} />
    </svg>
  );
}

// The flight arc is part of a circle centred at (64, 92), radius 56: rotating the plane group about
// that centre moves the plane exactly along the route and keeps its nose on the tangent.
const PLANE =
  'M11 0C11-1.2 10-1.8 8.5-1.8H3L-3-10H-6L-2.5-1.8H-7.5L-9.5-5H-11.5L-10 0L-11.5 5H-9.5L-7.5 1.8H-2.5L-6 10H-3L3 1.8H8.5C10 1.8 11 1.2 11 0Z';
const CLOUD_SMALL = 'M52 80H76A4.5 4.5 0 0 0 75 71.2A7 7 0 0 0 61.6 70A5 5 0 0 0 52 80Z';
const ORIGIN = 'M16 59A4 4 0 1 1 16 67A4 4 0 1 1 16 59Z';
const DESTINATION = 'M112 58A5 5 0 1 1 112 68A5 5 0 1 1 112 58Z';

/**
 * The travel loader drawing: a dotted flight route with a small plane parked mid-route. Add the
 * class `is-flying` (via className) to fly the plane along the route in a loop. Default 128 px wide.
 */
export function PlaneRoute({ size = 128, className }: Omit<ArtProps, 'draw'>) {
  return (
    <svg
      className={classes('art-plane', false, className)}
      width={size}
      height={(size * 96) / 128}
      viewBox="0 0 128 96"
      aria-hidden="true"
      focusable="false"
    >
      <path className="a-dots a-fade" d="M16 63.2A56 56 0 0 1 112 63.2" />
      <Shape d={CLOUD_SMALL} fill="cream" />
      <Shape d={ORIGIN} fill="cream" />
      <Shape d={DESTINATION} fill="lime" />
      <g className="a-plane">
        <path className="a-plane-body" transform="translate(64 36)" d={PLANE} />
      </g>
    </svg>
  );
}
