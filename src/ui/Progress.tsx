import { useId } from 'react';
import { clampProgress } from '../lib/progress';

/**
 * Label and count (e.g. "Persiapan 3/5", or "3/5 lunas" with a suffix) beside a native progress bar
 * that reads the same text. The count is clamped to the total (see clampProgress).
 */
export function Progress({ value, max, label, suffix }: { value: number; max: number; label?: string; suffix?: string }) {
  const id = useId();
  const { shown, total } = clampProgress(value, max);
  return (
    <div className="meter">
      <span className="meter-text" id={id}>
        {label && <span>{label}</span>}
        <span>
          <span className="nums">
            {shown}/{total}
          </span>
          {suffix && ` ${suffix}`}
        </span>
      </span>
      <progress className="meter-bar" value={total > 0 ? shown : 0} max={total > 0 ? total : 1} aria-labelledby={id} />
    </div>
  );
}
