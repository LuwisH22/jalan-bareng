import { useRef, type KeyboardEvent } from 'react';
import { useSlidingMark } from './motion';

export type SegmentedOption<T extends string> = { value: T; label: string };

/**
 * One choice out of a few, as a radiogroup: Tab reaches the chosen option, arrow keys move and select,
 * the way native radio buttons behave. `value` may be null when nothing is chosen yet.
 * The green behind the chosen option is one pill (.seg-pill, decoration only) that slides to the new choice.
 */
export function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
  disabled = false,
  fit = false,
}: {
  label: string;
  value: T | null;
  options: SegmentedOption<T>[];
  onChange: (value: T) => void;
  disabled?: boolean;
  /** Content-width group for a few short options; the default fills its row. */
  fit?: boolean;
}) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const group = useRef<HTMLDivElement>(null);
  const pill = useRef<HTMLSpanElement>(null);
  const checkedIndex = options.findIndex((o) => o.value === value);
  const tabIndexAt = checkedIndex === -1 ? 0 : checkedIndex;

  function onKeyDown(e: KeyboardEvent<HTMLButtonElement>, index: number) {
    const last = options.length - 1;
    let next: number;
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') next = index === last ? 0 : index + 1;
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') next = index === 0 ? last : index - 1;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = last;
    else return;
    e.preventDefault();
    refs.current[next]?.focus();
    onChange(options[next].value);
  }

  useSlidingMark(group, pill, '[role="radio"][aria-checked="true"]', value);

  return (
    <div ref={group} className={fit ? 'segmented seg-fit' : 'segmented'} role="radiogroup" aria-label={label} aria-disabled={disabled || undefined}>
      <span ref={pill} className="seg-pill" aria-hidden="true" />
      {options.map((o, i) => (
        <button
          key={o.value}
          ref={(el) => {
            refs.current[i] = el;
          }}
          type="button"
          role="radio"
          aria-checked={o.value === value}
          tabIndex={i === tabIndexAt ? 0 : -1}
          disabled={disabled}
          onClick={() => o.value !== value && onChange(o.value)}
          onKeyDown={(e) => onKeyDown(e, i)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
