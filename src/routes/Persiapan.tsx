import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { useBookings } from '../data/hooks';
import { setRole, setWhatsappUrl } from '../data/trips';
import type { Booking, Member, WithId } from '../data/types';
import { prepStatus, requiredBookings } from '../lib/prep';
import { formatDateShort, formatStub } from '../lib/time';
import { whatsappLinkError } from '../lib/tripForm';
import { bookingUpdateBookings, bookingUpdateText, normalizeWhatsappGroupUrl } from '../lib/waMessage';
import { Avatar } from '../ui/Avatar';
import { useAction } from '../ui/feedback';
import { Icon } from '../ui/Icon';
import { ShareSheet } from '../ui/ShareSheet';
import { BOOKING_TYPE } from './Booking';
import { InviteForm, ROLE_LABEL } from './Orang';
import { BookingPayments, MyDues } from './Payments';
import { PrepBookingSheet } from './PrepBookingSheet';
import { useTripCtx } from './TripShell';

/** Bookings outside the paid checklist (older ones and Perlu dibayar off), for managers to edit or delete. */
function OtherBookings({ list, onOpen }: { list: WithId<Booking>[]; onOpen: (id: string) => void }) {
  return (
    <section className="section" aria-labelledby="prep-other-h">
      <h2 id="prep-other-h">Booking lain</h2>
      <ul className="rows" style={{ marginTop: 12 }}>
        {list.map((b) => (
          <li key={b.id}>
            <button type="button" className="row-tap" aria-haspopup="dialog" onClick={() => onOpen(b.id)}>
              <span className="grow">
                <strong>{b.title}</strong>
                <span className="small muted" style={{ display: 'block' }}>
                  {BOOKING_TYPE[b.type] ?? 'Booking'}
                  {b.startAt && <> · <span className="nums">{formatStub(b.startAt.toDate(), b.tz)}</span></>}
                </span>
              </span>
              <span className="small muted">Ubah</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** The trip's WhatsApp group: managers save, change or clear the link; everyone gets Buka grup once it is set. */
function GroupLink() {
  const { trip, tripId, isManager } = useTripCtx();
  const url = trip.whatsappUrl ? normalizeWhatsappGroupUrl(trip.whatsappUrl) : null;
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [fieldError, setFieldError] = useState<string | null>(null);
  const save = useAction((v: string | null) => setWhatsappUrl(tripId, v), 'Link grup disimpan');
  const clear = useAction(() => setWhatsappUrl(tripId, null), 'Link grup dihapus');
  // Closing the form (Batal, Simpan, Hapus link) puts focus back on Ubah or Tambah link.
  const editButton = useRef<HTMLButtonElement>(null);
  const focusBack = useRef(false);
  useEffect(() => {
    if (editing || !focusBack.current) return;
    focusBack.current = false;
    editButton.current?.focus();
  }, [editing]);
  const close = () => {
    focusBack.current = true;
    setEditing(false);
  };

  if (!url && !isManager) return null;

  function startEdit() {
    setDraft(url ?? '');
    setFieldError(null);
    setEditing(true);
  }

  // Someone who stops being a manager mid-edit drops back to the read-only card.
  if (!editing || !isManager) {
    const open = url && <a className="btn btn-sm" href={url} target="_blank" rel="noreferrer">Buka grup</a>;
    return (
      <section className="section card wa-card" aria-labelledby="wa-h">
        <div className="wa-head">
          <span className="grow">
            <h2 id="wa-h">Grup WhatsApp</h2>
            {!url && <span className="small muted" style={{ display: 'block' }}>Opsional</span>}
          </span>
          {isManager ? (
            <button
              ref={editButton}
              type="button"
              className="btn btn-sm btn-quiet"
              aria-label={url ? 'Ubah link grup WhatsApp' : undefined}
              onClick={startEdit}
            >
              {url ? 'Ubah' : 'Tambah link'}
            </button>
          ) : (
            open
          )}
        </div>
        {/* Managers get Ubah in the head, so Buka grup moves under it to fit a 360px phone. */}
        {isManager && open}
      </section>
    );
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (save.busy) return;
    const next = normalizeWhatsappGroupUrl(draft);
    const problem = draft.trim() ? whatsappLinkError(draft) : 'Isi link grupnya dulu.';
    setFieldError(problem);
    if (problem || !next) {
      document.getElementById('wa-url')?.focus();
      return;
    }
    if (await save.run(next)) close();
  }

  return (
    <section className="section card" aria-labelledby="wa-h">
      <h2 id="wa-h" style={{ fontSize: 20 }}>Grup WhatsApp</h2>
      <form className="form" style={{ marginTop: 12 }} onSubmit={submit} noValidate>
        <div className="field">
          <label htmlFor="wa-url">Link grup WhatsApp</label>
          <input
            id="wa-url"
            type="url"
            inputMode="url"
            autoComplete="off"
            value={draft}
            maxLength={200}
            placeholder="https://chat.whatsapp.com/…"
            autoFocus
            aria-invalid={fieldError ? true : undefined}
            aria-describedby="wa-url-hint"
            onChange={(e) => setDraft(e.target.value)}
          />
          {fieldError ? (
            <span className="error-text" id="wa-url-hint">{fieldError}</span>
          ) : (
            <span className="hint" id="wa-url-hint">Member bisa buka grup langsung dari aplikasi.</span>
          )}
        </div>
        {(save.error || clear.error) && <p className="error-text" role="alert">{save.error || clear.error}</p>}
        <div className="wa-actions">
          <button className="btn btn-sm" disabled={save.busy}>Simpan</button>
          {url && (
            <button
              type="button"
              className="btn btn-sm btn-quiet"
              disabled={clear.busy}
              onClick={async () => {
                if (!confirm('Hapus link grup WhatsApp? Member tidak lagi melihat Buka grup.')) return;
                if (await clear.run()) close();
              }}
            >
              Hapus link
            </button>
          )}
          <button type="button" className="btn btn-sm btn-quiet" onClick={close}>Batal</button>
        </div>
      </form>
    </section>
  );
}

function PersonRow({ m }: { m: WithId<Member> }) {
  const { tripId, isOwner, me } = useTripCtx();
  const role = useAction((r: 'admin' | 'member') => setRole(tripId, m.uid, r), 'Peran diubah');
  const canSet = isOwner && m.uid !== me.uid && m.role !== 'owner';
  return (
    <li>
      <div className="row-main prep-person">
        <Avatar name={m.displayName} />
        <span className="grow">
          <strong>{m.displayName}{m.uid === me.uid ? ' (kamu)' : ''}</strong>
          <span className="small muted" style={{ display: 'block' }}>{ROLE_LABEL[m.role]}</span>
        </span>
        {canSet && (
          // Plain pressed buttons, not a radiogroup: arrow keys would write a role change per keypress.
          <div className="seg" role="group" aria-label={`Peran ${m.displayName}`}>
            {(['admin', 'member'] as const).map((r) => (
              <button
                key={r}
                type="button"
                aria-pressed={m.role === r}
                disabled={role.busy}
                onClick={() => m.role !== r && void role.run(r)}
              >
                {r === 'admin' ? 'Admin trip' : 'Anggota'}
              </button>
            ))}
          </div>
        )}
      </div>
      {role.error && <p className="error-text" role="alert">{role.error}</p>}
    </li>
  );
}

function People() {
  const { members, tripId, isOwner } = useTripCtx();
  const sorted = [...members].sort((a, b) => (a.role === 'owner' ? -1 : b.role === 'owner' ? 1 : a.displayName.localeCompare(b.displayName, 'id')));
  return (
    <section className="section" aria-labelledby="prep-people-h">
      <div className="section-head">
        <h2 id="prep-people-h">Orang</h2>
        <Link to={`/t/${tripId}/orang`}>{isOwner ? 'Lihat undangan' : 'Lihat semua'}</Link>
      </div>
      {/* Help for the Admin trip choice on each row, above the rows it explains. */}
      {isOwner && members.length > 1 && <p className="hint prep-admin-hint">Admin trip ikut mengurus booking dan menandai lunas.</p>}
      <ul className="rows">
        {sorted.map((m) => <PersonRow key={m.uid} m={m} />)}
      </ul>
    </section>
  );
}

export function Persiapan() {
  const { trip, tripId, members, isManager, isOwner, nameOf } = useTripCtx();
  const bookings = useBookings(tripId);
  const [editingId, setEditingId] = useState<string | 'new' | null>(null);
  // After a booking save: offer the group update, built from the saved bookings when opened.
  const [offerShare, setOfferShare] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);

  const uids = [...members].sort((a, b) => a.displayName.localeCompare(b.displayName, 'id')).map((m) => m.uid);
  const all = bookings.data ?? [];
  const status = prepStatus(trip, bookings.data, uids);
  const required = requiredBookings(all);
  const others = all.filter((b) => b.required !== true).sort((a, b) => a.title.localeCompare(b.title, 'id'));
  const editing = editingId === 'new' ? null : all.find((b) => b.id === editingId) ?? null;
  // A revoked admin, or a booking deleted by someone else, closes the editor instead of breaking it.
  const editorOpen = isManager && (editingId === 'new' || editing !== null);
  const ready = !status.loading && status.complete;
  const t = trip.target;
  const updateText = shareOpen
    ? bookingUpdateText({
        tripName: trip.name,
        destination: trip.destination,
        dateRange: `${formatDateShort(trip.startDate)} sampai ${formatDateShort(trip.endDate)}`,
        meetup: `${formatStub(t.at.toDate(), t.tz)}${t.place ? ` di ${t.place}` : ''}`,
        bookings: bookingUpdateBookings(all, uids, nameOf),
      })
    : '';

  return (
    <main className="app-main">
      <div className="page-head">
        <h1 ref={heading} tabIndex={-1}>Persiapan</h1>
        {isManager && (
          <button className={ready ? 'btn' : 'btn btn-primary'} onClick={() => setEditingId('new')}>
            + Booking
          </button>
        )}
      </div>
      {isManager && offerShare && required.length > 0 && (
        <div className="card share-offer">
          <span className="grow">Kabari grup soal update booking?</span>
          <button className="btn btn-sm" aria-haspopup="dialog" onClick={() => setShareOpen(true)}>Bagikan update trip</button>
          <button type="button" className="icon-btn" aria-label="Tutup tawaran bagikan" onClick={() => {
              setOfferShare(false);
              heading.current?.focus();
            }}>
            <Icon name="close" />
          </button>
        </div>
      )}

      <MyDues bookings={all} />

      <BookingPayments bookings={bookings.data} status={bookings.status} onEdit={setEditingId} defaultView="booking" />

      {isManager && others.length > 0 && <OtherBookings list={others} onOpen={setEditingId} />}

      <GroupLink />

      <People />
      {isOwner && <InviteForm compact />}

      <PrepBookingSheet open={editorOpen} booking={editing} onClose={() => setEditingId(null)} onSaved={(required) => required && setOfferShare(true)} />
      <ShareSheet
        open={shareOpen}
        onClose={() => setShareOpen(false)}
        title="Bagikan update trip"
        text={updateText}
        groupUrl={trip.whatsappUrl}
      />
    </main>
  );
}
