import { tzShortLabel } from '../lib/time';

const COMMON = [
  'Asia/Jakarta',
  'Asia/Makassar',
  'Asia/Jayapura',
  'Asia/Bangkok',
  'Asia/Singapore',
  'Asia/Kuala_Lumpur',
  'Asia/Ho_Chi_Minh',
  'Asia/Manila',
  'Asia/Hong_Kong',
  'Asia/Tokyo',
  'Asia/Seoul',
  'Australia/Sydney',
  'Europe/Amsterdam',
];

function allZones(): string[] {
  const intl = Intl as unknown as { supportedValuesOf?: (k: string) => string[] };
  return intl.supportedValuesOf ? intl.supportedValuesOf('timeZone') : COMMON;
}

function label(tz: string): string {
  const short = tzShortLabel(tz, new Date());
  return `${tz.replaceAll('_', ' ')} (${short})`;
}

export function TimeZoneSelect({ id, value, onChange }: { id: string; value: string; onChange: (tz: string) => void }) {
  const rest = allZones().filter((z) => !COMMON.includes(z));
  return (
    <select id={id} value={value} onChange={(e) => onChange(e.target.value)}>
      <optgroup label="Sering dipakai">
        {COMMON.map((z) => (
          <option key={z} value={z}>{label(z)}</option>
        ))}
      </optgroup>
      <optgroup label="Semua zona waktu">
        {rest.map((z) => (
          <option key={z} value={z}>{z.replaceAll('_', ' ')}</option>
        ))}
      </optgroup>
    </select>
  );
}
