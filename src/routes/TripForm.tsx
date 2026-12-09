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
import { removeCover, saveCover, useCoverPhoto } from '../data/media';
import type { Trip } from '../data/types';
import { zonedParts } from '../lib/time';
import { safeHttpUrl } from '../lib/links';
import { defaultTripZone, validateTripForm, whatsappLinkError } from '../lib/tripForm';
import { normalizeWhatsappGroupUrl } from '../lib/waMessage';
import { explainError, SaveLabel, useQueuedWrite, useToast } from '../ui/feedback';
import { useIsAppAdmin, useOrganizer } from '../data/hooks';
import { PhotoField, type PhotoValue } from '../ui/PhotoField';
import { TimeZoneSelect } from '../ui/TimeZoneSelect';
import { useTripCtx } from './TripShell';
import { ExtraCountdownEditor } from './ExtraCountdowns';
import { DeleteTripSheet } from './DeleteTrip';

const COVER_MAX_EDGE = 1600;

function initialTarget(trip?: Trip): TargetInput {
  if (!trip) {
    return { kind: 'meetup', date: '', time: '07:00', tz: defaultTripZone(), label: 'Titik kumpul', place: '', mapsUrl: '' };
  }
  const p = zonedParts(trip.target.at.toDate(), trip.target.tz);
  return { kind: trip.target.kind, date: p.date, time: p.time, tz: trip.target.tz, label: trip.target.label, place: trip.target.place, mapsUrl: trip.target.mapsUrl };
}

type CoverValue = PhotoValue | 'keep' | null;

/** Same fields for a new trip and for Atur trip; the photo is held by the caller. */
function TripFields({
  value,
  onChange,
  cover,
  onCover,
  existingCoverUrl,
}: {
  value: TripInput;
  onChange: (v: TripInput) => void;
  cover: CoverValue;
  onCover: (v: CoverValue) => void;
  existingCoverUrl: string | null;
}) {
  const set = <K extends keyof TripInput>(k: K, v: TripInput[K]) => onChange({ ...value, [k]: v });
  const setT = <K extends keyof TargetInput>(k: K, v: TargetInput[K]) => onChange({ ...value, target: { ...value.target, [k]: v } });

  // The meetup follows Hari pertama and Zona trip until the organizer sets its own.
  function setStart(startDate: string) {
    const follows = !value.target.date || value.target.date === value.startDate;
    onChange({ ...value, startDate, target: follows ? { ...value.target, date: startDate } : value.target });
  }
  function setZone(tz: string) {
    const follows = value.target.tz === value.tz;
    onChange({ ...value, tz, target: follows ? { ...value.target, tz } : value.target });
  }

  return (
    <>
      <div className="field">
        <label htmlFor="t-name">Nama trip</label>
        <input id="t-name" value={value.name} onChange={(e) => set('name', e.target.value)} maxLength={80} autoComplete="off" />
      </div>
      <div className="field">
        <label htmlFor="t-dest">Tujuan trip</label>
        <input id="t-dest" value={value.destination} onChange={(e) => set('destination', e.target.value)} maxLength={80} autoComplete="off" />
      </div>
      <div className="field">
        <label htmlFor="t-tz">Zona trip</label>
        <TimeZoneSelect id="t-tz" value={value.tz} onChange={setZone} />
        <span className="hint">Jadwal dan titik kumpul mengikuti zona ini.</span>
      </div>
      <div className="form-row">
        <div className="field">
          <label htmlFor="t-start">Hari pertama</label>
          <input id="t-start" type="date" value={value.startDate} onChange={(e) => setStart(e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="t-end">Hari terakhir</label>
          <input id="t-end" type="date" value={value.endDate} min={value.startDate} onChange={(e) => set('endDate', e.target.value)} />
        </div>
      </div>

      <fieldset className="form-group">
        <legend>Titik kumpul</legend>
        <div className="field">
          <label htmlFor="g-place">Nama tempat titik kumpul</label>
          <input
            id="g-place"
            value={value.target.place}
            onChange={(e) => setT('place', e.target.value)}
            maxLength={120}
            placeholder="Terminal 3 Soekarno-Hatta"
            autoComplete="off"
          />
          <span className="hint">Tombol Buka peta mencari nama ini di Google Maps.</span>
        </div>
        <div className="field" role="group" aria-labelledby="g-when">
          <span id="g-when" className="label">Waktu titik kumpul</span>
          <div className="form-row">
            <input type="date" aria-label="Tanggal titik kumpul" value={value.target.date} onChange={(e) => setT('date', e.target.value)} />
            <input type="time" aria-label="Jam titik kumpul" value={value.target.time} onChange={(e) => setT('time', e.target.value)} />
          </div>
        </div>
      </fieldset>

      <PhotoField
        label="Foto trip"
        value={cover}
        onChange={onCover}
        maxEdge={COVER_MAX_EDGE}
        existingUrl={existingCoverUrl}
      />
    </>
  );
}

/** The error and the one primary action, pinned to the bottom of the screen. */
function FormFooter({ error, busy, idle, busyText }: { error: string | null; busy: boolean; idle: string; busyText: string }) {
  return (
    <div className="form-footer">
      {error && <p className="error-text" role="alert">{error}</p>}
      <button className="btn btn-primary btn-wide" disabled={busy}>
        <SaveLabel busy={busy} idle={idle} busyText={busyText} />
      </button>
    </div>
  );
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
  const [value, setValue] = useState<TripInput>(() => {
    const tz = defaultTripZone();
    return {
      name: '',
      destination: '',
      tz,
      startDate: '',
      endDate: '',
      target: { ...initialTarget(), tz },
      cover: null,
    };
  });
  const [photo, setPhoto] = useState<CoverValue>(null);
  const [wa, setWa] = useState('');
  const [waError, setWaError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    // The link sits next to its own message, not in the footer; checked every time so a fixed link clears.
    const waProblem = whatsappLinkError(wa);
    setWaError(waProblem);
    const problem = validateTripForm(value);
    if (problem) return setError(problem);
    if (waProblem) {
      setError(null);
      document.getElementById('t-wa')?.focus();
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const input = { ...value, whatsappUrl: normalizeWhatsappGroupUrl(wa) };
      const id = await createTrip(input, user, photo && photo !== 'keep' ? photo : null);
      navigate(`/t/${id}/persiapan`, { replace: true });
    } catch (err) {
      setError(explainError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="app-main no-nav">
      <div className="page-head">
        <h1>Trip baru</h1>
        <Link to="/?pilih=1">Batal</Link>
      </div>
      <form className="form" onSubmit={submit} noValidate>
        <TripFields value={value} onChange={setValue} cover={photo} onCover={setPhoto} existingCoverUrl={null} />
        <div className="field">
          <label htmlFor="t-wa">Link grup WhatsApp</label>
          <input
            id="t-wa"
            type="url"
            inputMode="url"
            autoComplete="off"
            value={wa}
            maxLength={200}
            placeholder="https://chat.whatsapp.com/…"
            aria-invalid={waError ? true : undefined}
            aria-describedby="t-wa-hint"
            onChange={(e) => setWa(e.target.value)}
          />
          {waError ? (
            <span className="error-text" id="t-wa-hint">{waError}</span>
          ) : (
            <span className="hint" id="t-wa-hint">Opsional. Bisa diisi nanti di Persiapan.</span>
          )}
        </div>
        <FormFooter error={error} busy={busy} idle="Buat trip" busyText="Membuat…" />
      </form>
    </main>
  );
}

export function TripSettings() {
  const { trip, tripId, isOwner, actor, user } = useTripCtx();
  const appAdmin = useIsAppAdmin(user.uid);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const toast = useToast();
  const queued = useQueuedWrite();
  const navigate = useNavigate();
  const stored = useCoverPhoto(tripId, trip.coverPhoto?.version);
  const legacyUrl = safeHttpUrl(trip.cover?.url);
  const hasCover = Boolean(trip.coverPhoto) || Boolean(legacyUrl);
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
  const [photo, setPhoto] = useState<CoverValue>(hasCover ? 'keep' : null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    // A changed place name drops a stored Maps link, so Buka peta follows the new name.
    const placeChanged = value.target.place.trim() !== original.target.place.trim();
    const target: TargetInput = placeChanged ? { ...value.target, mapsUrl: '' } : value.target;
    const targetChanged = JSON.stringify(target) !== JSON.stringify(original.target);
    const datesChanged = value.startDate !== original.startDate || value.endDate !== original.endDate;
    const problem = validateTripForm({ ...value, target }, { meetupWindow: targetChanged || datesChanged });
    if (problem) return setError(problem);
    setBusy(true);
    setError(null);
    try {
      const infoKeys = ['name', 'destination', 'tz', 'startDate', 'endDate'] as const;
      const writes: Promise<unknown>[] = [];
      if (infoKeys.some((k) => value[k] !== original[k])) writes.push(updateTripInfo(tripId, { name: value.name, destination: value.destination, tz: value.tz, startDate: value.startDate, endDate: value.endDate }));
      if (targetChanged) writes.push(updateTarget(tripId, target, original.target, actor));
      if (photo && photo !== 'keep') writes.push(saveCover(tripId, photo, actor));
      else if (photo === null && trip.coverPhoto) writes.push(removeCover(tripId));
      else if (photo === null && legacyUrl) writes.push(updateCover(tripId, null));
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
        <TripFields
          value={value}
          onChange={setValue}
          cover={photo}
          onCover={setPhoto}
          existingCoverUrl={trip.coverPhoto ? stored.url : legacyUrl}
        />
        <FormFooter error={error} busy={busy} idle="Simpan perubahan" busyText="Menyimpan…" />
      </form>
      <ExtraCountdownEditor />
      {isOwner && (
        <section className="section">
          <h2>Arsip</h2>
          <div className="field" style={{ marginTop: 12 }}>
            <button
              className="btn"
              style={{ justifySelf: 'start' }}
              aria-describedby="archive-hint"
              onClick={async () => {
                await setArchived(tripId, !trip.archived);
                toast(trip.archived ? 'Trip dikembalikan dari arsip' : 'Trip diarsipkan');
              }}
            >
              {trip.archived ? 'Keluarkan dari arsip' : 'Arsipkan trip'}
            </button>
            <span id="archive-hint" className="hint">Pindah ke Arsip di daftar trip, tetap bisa dibuka untuk rekap.</span>
          </div>
        </section>
      )}
      {(isOwner || appAdmin) && (
        <section className="section">
          <h2>Hapus trip</h2>
          <div className="field" style={{ marginTop: 12 }}>
            <button
              type="button"
              className="btn btn-danger"
              style={{ justifySelf: 'start' }}
              aria-describedby="delete-hint"
              onClick={() => setDeleteOpen(true)}
            >
              Hapus trip
            </button>
            <span id="delete-hint" className="hint">Trip dan semua isinya hilang untuk semua orang.</span>
          </div>
          <DeleteTripSheet open={deleteOpen} onClose={() => setDeleteOpen(false)} tripId={tripId} tripName={trip.name} />
        </section>
      )}
    </main>
  );
}
