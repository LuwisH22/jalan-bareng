import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import type { User } from 'firebase/auth';
import {
  createTrip,
  setArchived,
  updateCover,
  updateTarget,
  updateTripInfo,
  type TargetInput,
  type TripInput,
} from '../data/trips';
import type { Trip } from '../data/types';
import { zonedParts } from '../lib/time';
import { isDriveUrl } from '../lib/links';
import { explainError, useQueuedWrite, useToast } from '../ui/feedback';
import { useOrganizer } from '../data/hooks';
import { TimeZoneSelect } from '../ui/TimeZoneSelect';
import { useTripCtx } from './TripShell';
import { ExtraCountdownEditor } from './ExtraCountdowns';

const KIND_LABEL: Record<TargetInput['kind'], string> = {
  meetup: 'Kumpul sebelum berangkat',
  departure: 'Jam berangkat',
  arrival_meetup: 'Kumpul di tujuan',
};

function initialTarget(trip?: Trip): TargetInput {
  if (!trip) return { kind: 'meetup', date: '', time: '07:00', tz: 'Asia/Jakarta', label: 'Kumpul', place: '', mapsUrl: '' };
  const p = zonedParts(trip.target.at.toDate(), trip.target.tz);
  return { kind: trip.target.kind, date: p.date, time: p.time, tz: trip.target.tz, label: trip.target.label, place: trip.target.place, mapsUrl: trip.target.mapsUrl };
}

function TripFields({
  value,
  onChange,
}: {
  value: TripInput;
  onChange: (v: TripInput) => void;
}) {
  const set = <K extends keyof TripInput>(k: K, v: TripInput[K]) => onChange({ ...value, [k]: v });
  const setT = <K extends keyof TargetInput>(k: K, v: TargetInput[K]) => onChange({ ...value, target: { ...value.target, [k]: v } });
  const cover = value.cover ?? { url: '', credit: '', creditUrl: '' };
  const setCover = (k: keyof typeof cover, v: string) => onChange({ ...value, cover: { ...cover, [k]: v } });

  return (
    <>
      <fieldset className="form" style={{ border: 0, padding: 0, margin: 0 }}>
        <legend className="visually-hidden">Info trip</legend>
        <div className="field">
          <label htmlFor="t-name">Nama trip</label>
          <input id="t-name" value={value.name} onChange={(e) => set('name', e.target.value)} maxLength={80} required />
        </div>
        <div className="field">
          <label htmlFor="t-dest">Tujuan</label>
          <input id="t-dest" value={value.destination} onChange={(e) => set('destination', e.target.value)} maxLength={80} required />
        </div>
        <div className="field">
          <label htmlFor="t-tz">Zona waktu tujuan</label>
          <TimeZoneSelect id="t-tz" value={value.tz} onChange={(tz) => set('tz', tz)} />
          <span className="hint">“Hari ini” dan jadwal mengikuti jam di tujuan, bukan jam di HP.</span>
        </div>
        <div className="form-row">
          <div className="field">
            <label htmlFor="t-start">Hari pertama</label>
            <input id="t-start" type="date" value={value.startDate} onChange={(e) => set('startDate', e.target.value)} required />
          </div>
          <div className="field">
            <label htmlFor="t-end">Hari terakhir</label>
            <input id="t-end" type="date" value={value.endDate} min={value.startDate} onChange={(e) => set('endDate', e.target.value)} required />
          </div>
        </div>
      </fieldset>

      <fieldset className="form section" style={{ border: 0, padding: 0 }}>
        <legend><h2 style={{ marginBottom: 12 }}>Hitung mundur utama</h2></legend>
        <div className="field">
          <label htmlFor="g-kind">Hitung mundur ke</label>
          <select id="g-kind" value={value.target.kind} onChange={(e) => setT('kind', e.target.value as TargetInput['kind'])}>
            {Object.entries(KIND_LABEL).map(([k, l]) => (
              <option key={k} value={k}>{l}</option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="g-label">Judul singkat</label>
          <input id="g-label" value={value.target.label} onChange={(e) => setT('label', e.target.value)} maxLength={60} placeholder="Kumpul di Terminal 3" />
        </div>
        <div className="form-row">
          <div className="field">
            <label htmlFor="g-date">Tanggal</label>
            <input id="g-date" type="date" value={value.target.date} onChange={(e) => setT('date', e.target.value)} required />
          </div>
          <div className="field">
            <label htmlFor="g-time">Jam</label>
            <input id="g-time" type="time" value={value.target.time} onChange={(e) => setT('time', e.target.value)} required />
          </div>
        </div>
        <div className="field">
          <label htmlFor="g-tz">Zona waktu titik kumpul</label>
          <TimeZoneSelect id="g-tz" value={value.target.tz} onChange={(tz) => setT('tz', tz)} />
        </div>
        <div className="field">
          <label htmlFor="g-place">Titik kumpul</label>
          <input id="g-place" value={value.target.place} onChange={(e) => setT('place', e.target.value)} maxLength={120} placeholder="Nama tempat" />
        </div>
        <div className="field">
          <label htmlFor="g-maps">Tautan Google Maps (opsional)</label>
          <input id="g-maps" type="url" inputMode="url" value={value.target.mapsUrl} onChange={(e) => setT('mapsUrl', e.target.value)} placeholder="https://maps.app.goo.gl/…" />
          <span className="hint">Kosongkan untuk mencari nama tempat di Maps.</span>
        </div>
      </fieldset>

      <fieldset className="form section" style={{ border: 0, padding: 0 }}>
        <legend><h2 style={{ marginBottom: 12 }}>Foto sampul</h2></legend>
        <div className="field">
          <label htmlFor="c-url">Alamat gambar (opsional)</label>
          <input id="c-url" type="url" inputMode="url" value={cover.url} onChange={(e) => setCover('url', e.target.value)} placeholder="https://upload.wikimedia.org/…" />
          <span className="hint">Pakai foto milikmu atau foto berlisensi bebas (misalnya Wikimedia Commons). Tautan Google Drive tidak bisa jadi sampul.</span>
          {isDriveUrl(cover.url) && <span className="error-text">Tautan Drive tidak bisa ditampilkan sebagai gambar.</span>}
        </div>
        <div className="form-row">
          <div className="field">
            <label htmlFor="c-credit">Kredit foto</label>
            <input id="c-credit" value={cover.credit} onChange={(e) => setCover('credit', e.target.value)} placeholder="Nama fotografer, lisensi" />
          </div>
          <div className="field">
            <label htmlFor="c-credit-url">Tautan sumber</label>
            <input id="c-credit-url" type="url" value={cover.creditUrl} onChange={(e) => setCover('creditUrl', e.target.value)} />
          </div>
        </div>
      </fieldset>
    </>
  );
}

function normalizedCover(c: Trip['cover']): Trip['cover'] {
  return c && c.url.trim() && !isDriveUrl(c.url) ? { url: c.url.trim(), credit: c.credit.trim(), creditUrl: c.creditUrl.trim() } : null;
}

function validate(v: TripInput): string | null {
  if (!v.name.trim() || !v.destination.trim()) return 'Isi nama trip dan tujuan.';
  if (!v.startDate || !v.endDate) return 'Isi tanggal hari pertama dan terakhir.';
  if (v.endDate < v.startDate) return 'Hari terakhir tidak boleh sebelum hari pertama.';
  if (!v.target.date || !v.target.time) return 'Isi tanggal dan jam hitung mundur.';
  return null;
}

export function TripNew({ user }: { user: User }) {
  const organizer = useOrganizer(user.uid);
  if (organizer.status !== 'loading' && !organizer.data) return <NotOrganizer email={user.email} />;
  return <NewTripForm user={user} />;
}

function NotOrganizer({ email }: { email: string | null }) {
  return (
    <main className="app-main" style={{ paddingBottom: 48 }}>
      <div className="page-head">
        <h1>Trip baru</h1>
      </div>
      <p>Akun ini belum bisa membuat trip. Hanya penyelenggara yang terdaftar yang bisa memulai trip baru.</p>
      <p className="muted" style={{ marginTop: 12 }}>
        Mau ikut trip teman? Minta mereka mengundang {email ?? 'email akunmu'}. Undangannya akan muncul di daftar tripmu.
      </p>
      <Link className="btn" style={{ marginTop: 24 }} to="/?pilih=1">Kembali ke daftar trip</Link>
    </main>
  );
}

function NewTripForm({ user }: { user: User }) {
  const navigate = useNavigate();
  const [value, setValue] = useState<TripInput>({
    name: '',
    destination: '',
    tz: 'Asia/Bangkok',
    startDate: '',
    endDate: '',
    target: initialTarget(),
    cover: null,
  });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const problem = validate(value);
    if (problem) return setError(problem);
    setBusy(true);
    setError(null);
    try {
      const id = await createTrip({ ...value, cover: normalizedCover(value.cover) }, user);
      navigate(`/t/${id}`, { replace: true });
    } catch (err) {
      setError(explainError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="app-main" style={{ paddingBottom: 48 }}>
      <div className="page-head">
        <h1>Trip baru</h1>
        <Link to="/?pilih=1">Batal</Link>
      </div>
      <form className="form" onSubmit={submit} noValidate>
        <TripFields value={value} onChange={setValue} />
        {error && <p className="error-text" role="alert">{error}</p>}
        <button className="btn btn-primary btn-wide" disabled={busy}>
          {busy ? 'Membuat…' : 'Buat trip'}
        </button>
      </form>
    </main>
  );
}

export function TripSettings() {
  const { trip, tripId, isOwner, actor } = useTripCtx();
  const toast = useToast();
  const queued = useQueuedWrite();
  const navigate = useNavigate();
  const original: TripInput = {
    name: trip.name,
    destination: trip.destination,
    tz: trip.tz,
    startDate: trip.startDate,
    endDate: trip.endDate,
    target: initialTarget(trip),
    cover: trip.cover,
  };
  const [value, setValue] = useState<TripInput>(original);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const problem = validate(value);
    if (problem) return setError(problem);
    setBusy(true);
    setError(null);
    try {
      const infoKeys = ['name', 'destination', 'tz', 'startDate', 'endDate'] as const;
      const writes: Promise<unknown>[] = [];
      if (infoKeys.some((k) => value[k] !== original[k])) writes.push(updateTripInfo(tripId, value));
      if (JSON.stringify(value.target) !== JSON.stringify(original.target)) writes.push(updateTarget(tripId, value.target, original.target, actor));
      if (JSON.stringify(normalizedCover(value.cover)) !== JSON.stringify(original.cover)) writes.push(updateCover(tripId, normalizedCover(value.cover)));
      if ((await queued(Promise.all(writes))) === 'saved') toast('Trip disimpan');
      navigate(`/t/${tripId}`);
    } catch (err) {
      setError(explainError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="app-main">
      <div className="page-head">
        <h1>Atur trip</h1>
        <Link to={`/t/${tripId}`}>Kembali</Link>
      </div>
      <form className="form" onSubmit={submit} noValidate>
        <TripFields value={value} onChange={setValue} />
        {error && <p className="error-text" role="alert">{error}</p>}
        <button className="btn btn-primary btn-wide" disabled={busy}>
          {busy ? 'Menyimpan…' : 'Simpan perubahan'}
        </button>
      </form>
      <ExtraCountdownEditor />
      {isOwner && (
        <section className="section">
          <h2>Arsip</h2>
          <p className="muted" style={{ margin: '8px 0 12px' }}>
            Trip yang diarsipkan pindah ke bagian arsip dan tetap bisa dibuka untuk rekap.
          </p>
          <button
            className="btn"
            onClick={async () => {
              await setArchived(tripId, !trip.archived);
              toast(trip.archived ? 'Trip dikembalikan dari arsip' : 'Trip diarsipkan');
            }}
          >
            {trip.archived ? 'Keluarkan dari arsip' : 'Arsipkan trip'}
          </button>
        </section>
      )}
    </main>
  );
}
