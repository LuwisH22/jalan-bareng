import { countdownParts } from '../lib/time';

function Digits({ value, min = 2 }: { value: number; min?: number }) {
  return (
    <>
      {String(value)
        .padStart(min, '0')
        .split('')
        .map((d, i) => (
          <span key={i} className="cd-digit">
            {d}
          </span>
        ))}
    </>
  );
}

export function Countdown({ targetMs, nowMs }: { targetMs: number; nowMs: number }) {
  const p = countdownParts(targetMs, nowMs);
  if (p.done) return null;
  const units: [number, string, number][] = [
    [p.days, 'hari', 1],
    [p.hours, 'jam', 2],
    [p.minutes, 'menit', 2],
  ];
  // Seconds only matter when the meetup is close; otherwise they are noise.
  if (p.days === 0) units.push([p.seconds, 'detik', 2]);
  const spoken = `${p.days} hari ${p.hours} jam ${p.minutes} menit lagi`;
  return (
    <div className="countdown" role="timer" aria-label={spoken}>
      {units.map(([v, label, min]) => (
        <div className="cd-unit" key={label} aria-hidden="true">
          <span className="cd-num">
            <Digits value={v} min={min} />
          </span>
          <span className="cd-label">{label}</span>
        </div>
      ))}
    </div>
  );
}
