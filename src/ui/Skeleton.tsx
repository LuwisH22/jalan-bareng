import { useEffect, useState, type AnimationEvent } from 'react';
import { homeEntrance, markAppeared } from './motion';

// Skeletons whose blocks are on screen right now. One that takes over from a shown skeleton (the trip shell's,
// then the page's own) is shown from its first frame, so the blocks never blink out for the 200 ms delay.
let onScreen = 0;

/**
 * Placeholder blocks shaped like the list or cards being fetched, so the screen keeps its layout while it loads.
 * `list`: rows like the expense, Jadwal and admin rows. `card`: rounded blocks like booking tickets and Home's cards.
 * The blocks fade in only after 200 ms (CSS), so a quick or cached load shows nothing extra; screen readers get
 * the busy region and one Memuat… line instead of the blocks.
 * `holds`: the entrance key (useFirstAppearance) of the content this stands in for. Once the blocks have shown,
 * that content opens still: content replaces a skeleton with no entrance.
 */
export function Skeleton({ variant, rows = 3, holds }: { variant: 'card' | 'list'; rows?: number; holds?: string }) {
  const [atOnce] = useState(() => onScreen > 0);
  const [shown, setShown] = useState(atOnce);
  useEffect(() => {
    if (!shown) return;
    onScreen++;
    if (holds) markAppeared(holds);
    return () => {
      onScreen--;
    };
  }, [shown, holds]);
  // The blocks' fade starts when the 200 ms delay is over: from then on they are on screen.
  const onAnimationStart = (e: AnimationEvent<HTMLDivElement>) => {
    if (!shown && e.animationName === 'fade-in' && (e.target as Element).classList.contains('skeleton')) setShown(true);
  };
  const keys = Array.from({ length: rows }, (_, i) => i);
  return (
    <div className={`skel is-${variant}${atOnce ? ' is-now' : ''}`} aria-busy="true" onAnimationStart={onAnimationStart}>
      <span className="visually-hidden">Memuat…</span>
      <div aria-hidden="true" className="skel-blocks">
        {variant === 'list'
          ? keys.map((i) => (
              <div key={i} className="skel-row">
                <span className="skeleton skel-lead" />
                <span className="skel-lines">
                  <span className="skeleton skel-line" />
                  <span className="skeleton skel-line is-short" />
                </span>
                <span className="skeleton skel-end" />
              </div>
            ))
          : keys.map((i) => <span key={i} className="skeleton skel-card" />)}
      </div>
    </div>
  );
}

/**
 * Home while the trip or its bookings load: the cover (taller with its photo) and the two cards under it, as Home
 * will lay them out. Holds Home's entrance, so cards that follow a shown skeleton do not rise.
 */
export function HomeSkeleton({ tripId, photo = false }: { tripId: string; photo?: boolean }) {
  return (
    <div className={photo ? 'home-skel has-photo' : 'home-skel'}>
      <Skeleton variant="card" rows={3} holds={homeEntrance(tripId)} />
    </div>
  );
}
