/**
 * Placeholder blocks shaped like the list or cards being fetched, so the screen keeps its layout while it loads.
 * `list`: rows like the expense, Jadwal and admin rows. `card`: rounded blocks like booking tickets and Home's cards.
 * The blocks fade in only after 200 ms (CSS), so a quick or cached load shows nothing extra; screen readers get
 * the busy region and one Memuat… line instead of the blocks.
 */
export function Skeleton({ variant, rows = 3 }: { variant: 'card' | 'list'; rows?: number }) {
  const keys = Array.from({ length: rows }, (_, i) => i);
  return (
    <div className={`skel is-${variant}`} aria-busy="true">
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
