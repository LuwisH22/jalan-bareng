import { useId } from 'react';

/**
 * Label and count (e.g. "Persiapan 3/5", or "3/5 lunas" with a suffix) beside a native progress bar
 * that reads the same text.
 */
export function Progress({ value, max, label, suffix }: { value: number; max: number; label?: string; suffix?: string }) {
  const id = useId();
  const safeMax = max > 0 ? max : 1;
  const safeValue = Math.min(Math.max(value, 0), safeMax);
  return (
    <div className="meter">
      <span className="meter-text" id={id}>
        {label && <span>{label}</span>}
        <span>
          <span className="nums">
            {value}/{max}
          </span>
          {suffix && ` ${suffix}`}
        </span>
      </span>
      <progress className="meter-bar" value={max > 0 ? safeValue : 0} max={safeMax} aria-labelledby={id} />
    </div>
  );
}
