import { useState, type FormEvent } from 'react';
import { Timestamp } from 'firebase/firestore';
import { setExtraCountdowns } from '../data/trips';
import type { ExtraCountdown } from '../data/types';
import { countdownParts, formatStub, zonedToInstant } from '../lib/time';
import { useAction } from '../ui/feedback';
import { TimeZoneSelect } from '../ui/TimeZoneSelect';
import { useTripCtx } from './TripShell';

export const EXTRA_KIND: Record<ExtraCountdown['kind'], string> = {
  flight: 'Pesawat',
  ferry: 'Kapal',
  activity: 'Kegiatan',
};

const SHOW_PASSED_MS = 12 * 60 * 60 * 1000;

export function shortRemaining(targetMs: number, nowMs: number): string {
  const p = countdownParts(targetMs, nowMs);
  if (p.done) return 'sudah lewat';
  if (p.days > 0) return `${p.days} hari ${p.hours} jam lagi`;
  if (p.hours > 0) return `${p.hours} jam ${p.minutes} menit lagi`;
  return `${p.minutes} menit lagi`;
}

export function ExtraCountdownList({ nowMs }: { nowMs: number }) {
  const { trip } = useTripCtx();
  // Home keeps a passed countdown for half a day, then drops it; the editor still lists it.
  const list = (trip.extraCountdowns ?? [])
    .filter((c) => c.at.toMillis() > nowMs - SHOW_PASSED_MS)
    .sort((a, b) => a.at.toMillis() - b.at.toMillis());
  if (list.length === 0) return null;
  return (
    <section className="card extra-card" aria-labelledby="extra-h">
      <h2 id="extra-h">Hitung mundur lain</h2>
      <ul className="rows">
        {list.map((c) => (
          <li key={c.id}>
            <div className="row-main">
              <span className="grow">
                <strong>{EXTRA_KIND[c.kind]}: {c.label}</strong>
                <span className="small muted" style={{ display: 'block' }}>{formatStub(c.at.toDate(), c.tz)}</span>
              </span>
              <span className="person-state nums">{shortRemaining(c.at.toMillis(), nowMs)}</span>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function ExtraCountdownEditor() {
  const { trip, tripId, canEdit } = useTripCtx();
  const [kind, setKind] = useState<ExtraCountdown['kind']>('flight');
  const [label, setLabel] = useState('');
  const [date, setDate] = useState(trip.startDate);
  const [time, setTime] = useState('09:00');
  const [tz, setTz] = useState(trip.target.tz);
  const save = useAction((list: ExtraCountdown[]) => setExtraCountdowns(tripId, list), 'Hitung mundur disimpan');
  const list = trip.extraCountdowns ?? [];
  if (!canEdit) return null;

  async function add(e: FormEvent) {
    e.preventDefault();
    if (!label.trim() || !date || !time) return;
    const item: ExtraCountdown = {
      id: crypto.randomUUID().slice(0, 8),
      kind,
      label: label.trim(),
      at: Timestamp.fromDate(zonedToInstant(date, time, tz)),
      tz,
    };
    if (await save.run([...list, item])) setLabel('');
  }

  return (
    <section className="section" aria-labelledby="extra-edit-h">
      <h2 id="extra-edit-h">Hitung mundur tambahan</h2>
      {list.length > 0 && (
        <ul className="rows" style={{ margin: '12px 0 16px' }}>
          {list.map((c) => (
            <li key={c.id}>
              <div className="row-main">
                <span className="grow">
                  {EXTRA_KIND[c.kind]}: {c.label}
                  <span className="small muted" style={{ display: 'block' }}>{formatStub(c.at.toDate(), c.tz)}</span>
                </span>
                <button
                  className="btn btn-sm"
                  aria-label={`Hapus ${EXTRA_KIND[c.kind]}: ${c.label}`}
                  disabled={save.busy}
                  onClick={() => save.run(list.filter((x) => x.id !== c.id))}
                >
                  Hapus
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
      <form className="form" style={{ marginTop: 12 }} onSubmit={add}>
        <div className="form-row">
          <div className="field">
            <label htmlFor="x-kind">Jenis</label>
            <select id="x-kind" value={kind} onChange={(e) => setKind(e.target.value as ExtraCountdown['kind'])}>
              {Object.entries(EXTRA_KIND).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </select>
          </div>
          <div className="field">
            <label htmlFor="x-label">Judul</label>
            <input id="x-label" value={label} onChange={(e) => setLabel(e.target.value)} placeholder="CGK ke DMK" maxLength={60} />
          </div>
        </div>
        <div className="form-row">
          <div className="field">
            <label htmlFor="x-date">Tanggal</label>
            <input id="x-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="x-time">Jam</label>
            <input id="x-time" type="time" value={time} onChange={(e) => setTime(e.target.value)} />
          </div>
        </div>
        <div className="field">
          <label htmlFor="x-tz">Zona waktu</label>
          <TimeZoneSelect id="x-tz" value={tz} onChange={setTz} />
        </div>
        {save.error && <p className="error-text" role="alert">{save.error}</p>}
        <div className="field">
          <button className="btn" style={{ justifySelf: 'start' }} aria-describedby="x-hint" disabled={save.busy || !label.trim()}>Tambah hitung mundur</button>
          <span id="x-hint" className="hint">Tampil kecil di Home.</span>
        </div>
      </form>
    </section>
  );
}
