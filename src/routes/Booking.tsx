import { useState, type FormEvent } from 'react';
import { useBookings } from '../data/hooks';
import { deleteBooking, saveBooking, toTimestamp, type BookingInput } from '../data/contrib';
import type { Booking as BookingT, WithId } from '../data/types';
import { isDriveUrl, mapsHref, safeHttpUrl } from '../lib/links';
import { formatStub, zonedParts } from '../lib/time';
import { StateBlock, useAction, useToast } from '../ui/feedback';
import { Icon } from '../ui/Icon';
import { Sheet } from '../ui/Sheet';
import { TimeZoneSelect } from '../ui/TimeZoneSelect';
import { useTripCtx } from './TripShell';

export const BOOKING_TYPE: Record<BookingT['type'], string> = {
  flight: 'Pesawat',
  hotel: 'Penginapan',
  ferry: 'Kapal',
  rental: 'Sewa kendaraan',
  ticket: 'Tiket',
};

const START_LABEL: Record<BookingT['type'], string> = {
  flight: 'Berangkat',
  hotel: 'Check-in',
  ferry: 'Berangkat',
  rental: 'Ambil',
  ticket: 'Mulai',
};

type FormState = {
  type: BookingT['type'];
  title: string;
  ref: string;
  startDate: string;
  startTime: string;
  endDate: string;
  endTime: string;
  checkDate: string;
  checkTime: string;
  tz: string;
  address: string;
  mapsUrl: string;
  driveUrl: string;
  notes: string;
  forUids: string[];
};

function split(ts: BookingT['startAt'], tz: string): [string, string] {
  if (!ts) return ['', ''];
  const p = zonedParts(ts.toDate(), tz);
  return [p.date, p.time];
}

function toForm(b: WithId<BookingT> | null, defaults: { tz: string; date: string; me: string }): FormState {
  if (!b) {
    return {
      type: 'flight', title: '', ref: '', startDate: defaults.date, startTime: '', endDate: '', endTime: '',
      checkDate: '', checkTime: '', tz: defaults.tz, address: '', mapsUrl: '', driveUrl: '', notes: '', forUids: [defaults.me],
    };
  }
  const [startDate, startTime] = split(b.startAt, b.tz);
  const [endDate, endTime] = split(b.endAt, b.tz);
  const [checkDate, checkTime] = split(b.checkInAt, b.tz);
  return { type: b.type, title: b.title, ref: b.ref, startDate, startTime, endDate, endTime, checkDate, checkTime, tz: b.tz, address: b.address, mapsUrl: b.mapsUrl, driveUrl: b.driveUrl, notes: b.notes, forUids: b.forUids };
}

function BookingForm({ booking, onDone }: { booking: WithId<BookingT> | null; onDone: () => void }) {
  const { tripId, trip, actor, canEdit, members, me } = useTripCtx();
  const [f, setF] = useState(() => toForm(booking, { tz: trip.tz, date: trip.startDate, me: me.uid }));
  const set = <K extends keyof FormState>(k: K, v: FormState[K]) => setF((p) => ({ ...p, [k]: v }));
  const save = useAction(async () => {
    const input: BookingInput = {
      type: f.type,
      title: f.title.trim(),
      ref: f.ref.trim(),
      startAt: toTimestamp(f.startDate, f.startTime, f.tz),
      endAt: toTimestamp(f.endDate, f.endTime, f.tz),
      checkInAt: toTimestamp(f.checkDate, f.checkTime, f.tz),
      tz: f.tz,
      address: f.address.trim(),
      mapsUrl: f.mapsUrl.trim(),
      driveUrl: f.driveUrl.trim(),
      notes: f.notes.trim(),
      forUids: canEdit ? f.forUids : [me.uid],
    };
    return saveBooking(tripId, booking?.id ?? null, input, actor);
  }, 'Booking disimpan');

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!f.title.trim()) return save.setError('Isi nama booking.');
    if (f.driveUrl && !safeHttpUrl(f.driveUrl)) return save.setError('Tautan Drive tidak valid.');
    if (canEdit && f.forUids.length === 0) return save.setError('Pilih minimal satu orang.');
    if (await save.run()) onDone();
  }

  return (
    <form className="form" onSubmit={submit} noValidate>
      <div className="form-row">
        <div className="field">
          <label htmlFor="b-type">Jenis</label>
          <select id="b-type" value={f.type} onChange={(e) => set('type', e.target.value as BookingT['type'])}>
            {Object.entries(BOOKING_TYPE).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
        </div>
        <div className="field">
          <label htmlFor="b-ref">Kode booking</label>
          <input id="b-ref" value={f.ref} onChange={(e) => set('ref', e.target.value)} autoCapitalize="characters" maxLength={40} />
        </div>
      </div>
      <div className="field">
        <label htmlFor="b-title">Nama</label>
        <input id="b-title" value={f.title} maxLength={100} onChange={(e) => set('title', e.target.value)} placeholder="Contoh: CGK ke DMK, atau nama hotel" />
      </div>
      <div className="form-row">
        <div className="field">
          <label htmlFor="b-sd">{START_LABEL[f.type]}: tanggal</label>
          <input id="b-sd" type="date" value={f.startDate} onChange={(e) => set('startDate', e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="b-st">Jam</label>
          <input id="b-st" type="time" value={f.startTime} onChange={(e) => set('startTime', e.target.value)} />
        </div>
      </div>
      <div className="form-row">
        <div className="field">
          <label htmlFor="b-ed">{f.type === 'hotel' ? 'Check-out' : 'Selesai/tiba'}: tanggal</label>
          <input id="b-ed" type="date" value={f.endDate} onChange={(e) => set('endDate', e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="b-et">Jam</label>
          <input id="b-et" type="time" value={f.endTime} onChange={(e) => set('endTime', e.target.value)} />
        </div>
      </div>
      {f.type !== 'hotel' && (
        <div className="form-row">
          <div className="field">
            <label htmlFor="b-cd">Check-in/boarding: tanggal</label>
            <input id="b-cd" type="date" value={f.checkDate} onChange={(e) => set('checkDate', e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="b-ct">Jam</label>
            <input id="b-ct" type="time" value={f.checkTime} onChange={(e) => set('checkTime', e.target.value)} />
          </div>
        </div>
      )}
      <div className="field">
        <label htmlFor="b-tz">Zona waktu jam di atas</label>
        <TimeZoneSelect id="b-tz" value={f.tz} onChange={(tz) => set('tz', tz)} />
      </div>
      <div className="field">
        <label htmlFor="b-addr">Alamat</label>
        <input id="b-addr" value={f.address} maxLength={200} onChange={(e) => set('address', e.target.value)} />
      </div>
      <div className="field">
        <label htmlFor="b-maps">Tautan Maps (opsional)</label>
        <input id="b-maps" type="url" value={f.mapsUrl} onChange={(e) => set('mapsUrl', e.target.value)} />
      </div>
      <div className="field">
        <label htmlFor="b-drive">Tautan Google Drive (opsional)</label>
        <input id="b-drive" type="url" value={f.driveUrl} onChange={(e) => set('driveUrl', e.target.value)} placeholder="https://drive.google.com/…" />
        <span className="hint">Unggah tiket atau PDF ke Drive milikmu, atur akses “Dibatasi”, lalu bagikan ke email teman yang perlu. Aplikasi ini tidak memberi akses Drive.</span>
      </div>
      {canEdit ? (
        <fieldset className="field" style={{ border: 0, padding: 0, margin: 0 }}>
          <legend className="label">Untuk siapa</legend>
          {members.map((m) => (
            <label key={m.uid} className="check">
              <input
                type="checkbox"
                checked={f.forUids.includes(m.uid)}
                onChange={(e) => set('forUids', e.target.checked ? [...f.forUids, m.uid] : f.forUids.filter((u) => u !== m.uid))}
              />
              {m.displayName}
            </label>
          ))}
        </fieldset>
      ) : (
        <p className="small muted">Booking ini dicatat untukmu sendiri.</p>
      )}
      <div className="field">
        <label htmlFor="b-notes">Catatan</label>
        <textarea id="b-notes" value={f.notes} maxLength={1000} onChange={(e) => set('notes', e.target.value)} />
      </div>
      {save.error && <p className="error-text" role="alert">{save.error}</p>}
      <div className="chips">
        <button className="btn btn-primary" disabled={save.busy}>{save.busy ? 'Menyimpan…' : 'Simpan booking'}</button>
        <button type="button" className="btn" onClick={onDone}>Batal</button>
      </div>
    </form>
  );
}

function BookingStub({ b, onEdit }: { b: WithId<BookingT>; onEdit: (() => void) | null }) {
  const { tripId, nameOf, members } = useTripCtx();
  const toast = useToast();
  const remove = useAction(() => deleteBooking(tripId, b.id));
  const maps = mapsHref(b.address, b.mapsUrl);
  const drive = safeHttpUrl(b.driveUrl);
  const everyone = b.forUids.length >= members.length;
  return (
    <li className="stub" style={{ listStyle: 'none' }}>
      <div className="small muted" style={{ fontWeight: 700 }}>{BOOKING_TYPE[b.type]}</div>
      <h3 style={{ fontSize: 20 }}>{b.title}</h3>
      {b.ref && (
        <p style={{ marginTop: 4 }}>
          Kode <strong className="nums" style={{ fontSize: 20, letterSpacing: '0.04em' }}>{b.ref}</strong>
        </p>
      )}
      <div className="stub-perf" aria-hidden="true" />
      {b.startAt && <p className="stub-line">{START_LABEL[b.type]}: {formatStub(b.startAt.toDate(), b.tz)}</p>}
      {b.checkInAt && <p className="stub-line">Check-in/boarding: {formatStub(b.checkInAt.toDate(), b.tz)}</p>}
      {b.endAt && <p className="stub-line">{b.type === 'hotel' ? 'Check-out' : 'Selesai'}: {formatStub(b.endAt.toDate(), b.tz)}</p>}
      {b.address && <p style={{ marginTop: 8 }}>{b.address}</p>}
      <p className="small muted" style={{ marginTop: 8 }}>
        Untuk: {everyone ? 'semua' : b.forUids.map(nameOf).join(', ')}
      </p>
      {b.notes && <p className="small" style={{ marginTop: 8, whiteSpace: 'pre-wrap' }}>{b.notes}</p>}
      <div className="chips" style={{ marginTop: 12 }}>
        {maps && <a className="btn btn-sm" href={maps} target="_blank" rel="noreferrer"><Icon name="pin" size={18} /> Maps</a>}
        {drive && (
          <a className="btn btn-sm" href={drive} target="_blank" rel="noreferrer">
            {isDriveUrl(drive) ? 'Buka di Drive' : 'Buka lampiran'}
          </a>
        )}
        {onEdit && <button className="btn btn-sm" onClick={onEdit}>Ubah</button>}
        {onEdit && (
          <button
            className="btn btn-sm btn-danger"
            onClick={async () => {
              if (!confirm(`Hapus booking "${b.title}"?`)) return;
              if (await remove.run()) toast('Booking dihapus');
            }}
          >
            Hapus
          </button>
        )}
      </div>
      {drive && isDriveUrl(drive) && (
        <p className="small muted" style={{ marginTop: 8 }}>Tidak bisa dibuka? Minta akses di Drive ke orang yang menyimpan filenya.</p>
      )}
      {remove.error && <p className="error-text">{remove.error}</p>}
    </li>
  );
}

export function Booking() {
  const { tripId, canEdit, me } = useTripCtx();
  const bookings = useBookings(tripId);
  const [mine, setMine] = useState(false);
  const [editing, setEditing] = useState<WithId<BookingT> | 'new' | null>(null);
  const all = [...(bookings.data ?? [])].sort((a, b) => (a.startAt?.toMillis() ?? Infinity) - (b.startAt?.toMillis() ?? Infinity));
  const list = mine ? all.filter((b) => b.forUids.includes(me.uid)) : all;

  return (
    <main className="app-main">
      <div className="page-head">
        <h1>Booking</h1>
        <button className="btn btn-primary" onClick={() => setEditing('new')}><Icon name="plus" size={20} /> Tambah</button>
      </div>
      <div className="seg" role="group" aria-label="Tampilkan" style={{ marginBottom: 16 }}>
        <button aria-pressed={!mine} onClick={() => setMine(false)}>Semua</button>
        <button aria-pressed={mine} onClick={() => setMine(true)}>Punyaku</button>
      </div>
      <div className="split-2">
        <StateBlock
          status={bookings.status}
          empty={list.length === 0}
          emptyText={mine ? 'Belum ada booking atas namamu.' : 'Belum ada booking. Catat tiket pesawat, hotel, kapal, sewa, atau tiket masuk di sini.'}
        >
          <ul style={{ display: 'grid', gap: 16, padding: 0, margin: 0 }}>
            {list.map((b) => (
              <BookingStub key={b.id} b={b} onEdit={canEdit || b.createdBy === me.uid ? () => setEditing(b) : null} />
            ))}
          </ul>
        </StateBlock>
        <aside>
          <h2>Tiket di Google Drive</h2>
          <div className="form small" style={{ marginTop: 12 }}>
            <p>File tetap di Drive pemiliknya. Siapa yang bisa membuka ditentukan oleh pengaturan berbagi di Drive, bukan oleh keanggotaan trip.</p>
            <p><strong>Supaya bisa dibuka tanpa sinyal:</strong> di aplikasi Google Drive, buka file, ketuk ⋮, lalu pilih “Sediakan offline”. Lakukan di HP masing-masing sebelum berangkat.</p>
            <p>Aplikasi ini tidak menyimpan salinan tiket di perangkat.</p>
          </div>
        </aside>
      </div>
      <Sheet open={editing !== null} title={editing === 'new' ? 'Booking baru' : 'Ubah booking'} onClose={() => setEditing(null)}>
        {editing && <BookingForm booking={editing === 'new' ? null : editing} onDone={() => setEditing(null)} />}
      </Sheet>
    </main>
  );
}
