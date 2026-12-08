import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { useBookings, usePayDetail } from '../data/hooks';
import { setPaid, setPrepRequired } from '../data/prep';
import { setRole, setWhatsappUrl } from '../data/trips';
import type { Booking, Member, WithId } from '../data/types';
import { formatAmount } from '../lib/money';
import { obligations, prepStatus, requiredBookings, type Obligation } from '../lib/prep';
import { formatDateShort, formatStub } from '../lib/time';
import { whatsappLinkError } from '../lib/tripForm';
import { bookingUpdateBookings, bookingUpdateText, normalizeWhatsappGroupUrl } from '../lib/waMessage';
import { Avatar } from '../ui/Avatar';
import { StateBlock, useAction } from '../ui/feedback';
import { Icon } from '../ui/Icon';
import { Progress } from '../ui/Progress';
import { ShareSheet } from '../ui/ShareSheet';
import { Sheet } from '../ui/Sheet';
import { BOOKING_TYPE } from './Booking';
import { InviteForm, ROLE_LABEL } from './Orang';
import { PrepBookingSheet } from './PrepBookingSheet';
import { useTripCtx } from './TripShell';

const TYPE_ICON = { flight: 'plane', hotel: 'bed', ferry: 'ticket', rental: 'ticket', ticket: 'ticket' } as const;

function PaidRow({ b, o }: { b: WithId<Booking>; o: Obligation }) {
  const { tripId, isManager, actor, nameOf } = useTripCtx();
  const toggle = useAction((paid: boolean) => setPaid(tripId, b.id, o.uid, paid, actor));
  const name = nameOf(o.uid);
  return (
    <li className={o.paid ? 'ticket is-row' : 'ticket is-row is-open'}>
      <div className="ticket-stub" aria-hidden="true">
        <Icon name={o.paid ? 'check' : TYPE_ICON[b.type]} size={20} />
      </div>
      <div className="ticket-body">
        <div className="grow">
          <div style={{ fontWeight: 700 }}>{name}</div>
          <div className="small">
            <span className="nums nowrap">{formatAmount(o.amountMinor, o.currency)}</span>
            {' · '}
            <span className={o.paid ? 'prep-state is-paid' : 'prep-state'}>{o.paid ? 'Lunas' : 'Belum'}</span>
          </div>
        </div>
        {isManager && (
          <button
            className={o.paid ? 'btn btn-sm btn-quiet' : 'btn btn-sm'}
            disabled={toggle.busy}
            aria-label={`${o.paid ? 'Batalkan lunas' : 'Tandai lunas'}: ${name}, ${b.title}`}
            onClick={() => {
              if (o.paid && !confirm(`Batalkan lunas ${name} untuk ${b.title}? Statusnya kembali Belum.`)) return;
              void toggle.run(!o.paid);
            }}
          >
            {o.paid ? 'Batalkan lunas' : 'Tandai lunas'}
          </button>
        )}
        {toggle.error && <p className="error-text" role="alert" style={{ flexBasis: '100%' }}>{toggle.error}</p>}
      </div>
    </li>
  );
}

function BookingGroup({ b, list, onEdit }: { b: WithId<Booking>; list: Obligation[]; onEdit: (() => void) | null }) {
  const { nameOf } = useTripCtx();
  return (
    <section className="prep-group" aria-label={b.title}>
      <div className="section-head" style={{ marginBottom: 0 }}>
        <div style={{ minWidth: 0 }}>
          <h3 style={{ fontSize: 18 }}>{b.title}</h3>
          <p className="small muted">Dibayar {nameOf(b.payerUid)}</p>
        </div>
        {onEdit && (
          <button className="btn btn-sm btn-quiet" onClick={onEdit} aria-label={`Ubah ${b.title}`}>Ubah</button>
        )}
      </div>
      {list.length === 0 ? (
        <p className="small muted" style={{ marginTop: 8 }}>Tidak ada yang perlu transfer.</p>
      ) : (
        <ul className="prep-list">
          {list.map((o) => <PaidRow key={o.uid} b={b} o={o} />)}
        </ul>
      )}
    </section>
  );
}

function PaySheet({ ob, payerUid, onClose }: { ob: Obligation | null; payerUid: string | null; onClose: () => void }) {
  const { tripId, nameOf } = useTripCtx();
  const pay = usePayDetail(tripId, ob?.bookingId ?? null, ob !== null);
  const [copied, setCopied] = useState<'ok' | 'fail' | null>(null);
  const payer = nameOf(payerUid);
  const close = () => {
    setCopied(null);
    onClose();
  };

  async function copy(account: string) {
    try {
      await navigator.clipboard.writeText(account.replace(/\s/g, ''));
      setCopied('ok');
    } catch {
      setCopied('fail');
    }
  }

  return (
    <Sheet open={ob !== null} title="Cara bayar" onClose={close}>
      {ob && (
        <div className="form">
          <p>
            Transfer <strong className="nums">{formatAmount(ob.amountMinor, ob.currency)}</strong> ke <strong>{payer}</strong> untuk {ob.title}.
          </p>
          {pay.status === 'loading' && <p className="loading-line">Memuat…</p>}
          {pay.status === 'missing' && <p className="muted">Cara bayar belum diisi. Tanya {payer}.</p>}
          {pay.status === 'denied' && <p className="notice is-error">Kamu tidak punya akses ke cara bayar ini.</p>}
          {pay.status === 'error' && <p className="notice is-error">Cara bayar gagal dimuat. Coba lagi saat online.</p>}
          {pay.status === 'ok' && pay.data && (
            <>
              {pay.data.account && (
                <div className="field">
                  <span className="label">Nomor rekening</span>
                  <span className="pay-account nums">{pay.data.account}</span>
                  <button type="button" className="btn btn-sm" style={{ justifySelf: 'start' }} onClick={() => copy(pay.data!.account)}>
                    <Icon name="copy" size={18} /> Salin nomor
                  </button>
                </div>
              )}
              {pay.data.note && <p style={{ whiteSpace: 'pre-wrap' }}>{pay.data.note}</p>}
            </>
          )}
          <p className={copied === 'fail' ? 'error-text' : 'small'} role="status">
            {copied === 'ok' ? 'Nomor disalin.' : copied === 'fail' ? 'Tidak bisa menyalin otomatis. Tekan lama nomornya untuk menyalin.' : ''}
          </p>
        </div>
      )}
    </Sheet>
  );
}

function MyDues({ list, bookings }: { list: Obligation[]; bookings: WithId<Booking>[] }) {
  const { nameOf } = useTripCtx();
  const [open, setOpen] = useState<Obligation | null>(null);
  const payerOf = (id: string) => bookings.find((b) => b.id === id)?.payerUid ?? null;
  return (
    <section className="section card" aria-labelledby="dues-h">
      <h2 id="dues-h" style={{ fontSize: 20 }}>Yang harus kamu bayar</h2>
      <ul className="rows">
        {list.map((o) => (
          <li key={o.bookingId}>
            <div className="row-main prep-due">
              <span className="grow">
                <strong>{o.title}</strong>
                <span className="small muted" style={{ display: 'block' }}>
                  <span className="nums nowrap">{formatAmount(o.amountMinor, o.currency)}</span> ke {nameOf(payerOf(o.bookingId))}
                </span>
              </span>
              <span className={o.paid ? 'prep-state is-paid' : 'prep-state'}>{o.paid ? 'Lunas' : 'Belum'}</span>
              {!o.paid && (
                <button className="btn btn-sm" onClick={() => setOpen(o)} aria-label={`Lihat cara bayar ${o.title}`}>
                  Lihat cara bayar
                </button>
              )}
            </div>
          </li>
        ))}
      </ul>
      <PaySheet ob={open} payerUid={open ? payerOf(open.bookingId) : null} onClose={() => setOpen(null)} />
    </section>
  );
}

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
  const { trip, tripId, members, me, isManager, isOwner, nameOf } = useTripCtx();
  const bookings = useBookings(tripId);
  const [editingId, setEditingId] = useState<string | 'new' | null>(null);
  // After a booking save: offer the group update, built from the saved bookings when opened.
  const [offerShare, setOfferShare] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const flow = useAction((on: boolean) => setPrepRequired(tripId, on));

  const uids = [...members].sort((a, b) => a.displayName.localeCompare(b.displayName, 'id')).map((m) => m.uid);
  const all = bookings.data ?? [];
  const status = prepStatus(trip, bookings.data, uids);
  const required = requiredBookings(all);
  const others = all.filter((b) => b.required !== true).sort((a, b) => a.title.localeCompare(b.title, 'id'));
  const obs = obligations(all, uids);
  const mine = obs.filter((o) => o.uid === me.uid);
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
      {required.length > 0 && !status.loading && <Progress value={status.paid} max={status.total} suffix="lunas" />}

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

      {mine.length > 0 && <MyDues list={mine} bookings={required} />}

      <section className="section" aria-label="Booking">
        <StateBlock
          status={bookings.status}
          empty={required.length === 0}
          emptyText="Belum ada booking yang perlu dibayar."
        >
          {required.map((b) => (
            <BookingGroup
              key={b.id}
              b={b}
              list={obs.filter((o) => o.bookingId === b.id)}
              onEdit={isManager ? () => setEditingId(b.id) : null}
            />
          ))}
        </StateBlock>
      </section>

      {isManager && others.length > 0 && <OtherBookings list={others} onOpen={setEditingId} />}

      <GroupLink />

      <People />
      {isOwner && <InviteForm compact />}

      {isOwner && !status.applies && (
        <section className="section field">
          <button
            className="btn"
            style={{ justifySelf: 'start' }}
            aria-describedby="prep-flow-hint"
            disabled={flow.busy}
            onClick={() => {
              if (confirm('Pakai alur persiapan? Sebelum berangkat, Home tertutup untuk semua orang sampai semua booking di sini lunas.')) void flow.run(true);
            }}
          >
            Pakai alur persiapan
          </button>
          <span id="prep-flow-hint" className="hint">Sebelum berangkat, Home baru terbuka setelah semua booking di sini lunas.</span>
        </section>
      )}
      {isOwner && status.applies && (
        <section className="section">
          <button
            className="btn btn-quiet btn-sm"
            disabled={flow.busy}
            onClick={() => {
              if (confirm('Matikan alur persiapan? Home langsung terbuka untuk semua orang.')) void flow.run(false);
            }}
          >
            Matikan alur persiapan
          </button>
        </section>
      )}
      {flow.error && <p className="error-text" role="alert">{flow.error}</p>}

      {ready && (
        <div className="fab-bar">
          <Link className="btn btn-primary" to={`/t/${tripId}`}>Buka Home</Link>
        </div>
      )}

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
