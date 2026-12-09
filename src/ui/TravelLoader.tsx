import { useEffect, useState } from 'react';
import { elapsedSince, loaderPhase, nextActiveSince, SHOW_AFTER_MS, SLOW_AFTER_MS } from '../lib/loaderPhase';
import { PlaneRoute } from './art';

type Props = {
  /** The line under the drawing; only ever what is really pending. */
  status: string;
  /** True while the wait is on. The delays count from when it last became true. */
  active: boolean;
  /** Shown at once with the plane parked and Coba lagi, instead of the status. */
  failed?: string | null;
  /** Without it there is no slow line and no Coba lagi (auth loading, route chunks). */
  onRetry?: () => void;
  title?: string;
};

/**
 * The travel loader: nothing visible for the first 400 ms (the space is kept, so nothing jumps),
 * then the flying plane with the status line, then after 12 s a slow-connection line with Coba lagi.
 * Content never waits for it: the caller unmounts it the moment the wait is over.
 */
export function TravelLoader({ status, active, failed, onRetry, title }: Props) {
  const [since, setSince] = useState<number | null>(() => nextActiveSince(null, active, Date.now()));
  const [wasActive, setWasActive] = useState(active);
  const [now, setNow] = useState(() => Date.now());
  if (active !== wasActive) {
    setWasActive(active);
    setSince(nextActiveSince(active ? null : since, active, Date.now()));
  }

  useEffect(() => {
    if (since === null) return;
    const spent = elapsedSince(since, Date.now());
    const timers = [SHOW_AFTER_MS, ...(onRetry ? [SLOW_AFTER_MS] : [])]
      .filter((at) => at > spent)
      .map((at) => setTimeout(() => setNow(Date.now()), at - spent));
    return () => timers.forEach(clearTimeout);
  }, [since, onRetry]);

  let phase = loaderPhase(elapsedSince(since, now));
  if (phase === 'slow' && !onRetry) phase = 'shown';
  const shown = failed ? 'failed' : phase;
  const line = failed ?? (phase === 'slow' ? 'Koneksi lambat. Masih mengecek…' : status);

  function retry() {
    // The check starts over but the loader stays on screen, flying, with the normal line.
    setWasActive(true);
    setSince(Date.now() - SHOW_AFTER_MS);
    setNow(Date.now());
    onRetry?.();
  }

  return (
    <div className="loader-area">
      {title && (
        <div className="page-head">
          <h1>{title}</h1>
        </div>
      )}
      <div className="loader-room">
        <div className="travel-loader" data-phase={shown}>
          <div className="travel-loader-status" role="status" aria-live="polite">
            <PlaneRoute className={shown === 'shown' || shown === 'slow' ? 'is-flying' : undefined} />
            <p className="travel-loader-line">{line}</p>
          </div>
          {onRetry && (shown === 'slow' || shown === 'failed') && (
            <button className="btn btn-primary" onClick={retry}>
              Coba lagi
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
