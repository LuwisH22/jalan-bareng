import { useId } from 'react';

/** Label and count (e.g. "Persiapan 3/5") beside a native progress bar that reads the same text. */
export function Progress({ value, max, label }: { value: number; max: number; label: string }) {
  const id = useId();
  const safeMax = max > 0 ? max : 1;
  const safeValue = Math.min(Math.max(value, 0), safeMax);
  return (
    <div className="meter">
      <span className="meter-text" id={id}>
        <span>{label}</span>
        <span className="nums">
          {value}/{max}
        </span>
      </span>
      <progress className="meter-bar" value={max > 0 ? safeValue : 0} max={safeMax} aria-labelledby={id} />
    </div>
  );
}
