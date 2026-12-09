import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useBookings } from '../data/hooks';
import type { Booking as BookingT, WithId } from '../data/types';
import { isMine, ownPayState } from '../lib/bookingView';
import { formatAmount } from '../lib/money';
import { isDriveUrl, mapsHref, safeHttpUrl } from '../lib/links';
import { formatStub } from '../lib/time';
import { StateBlock } from '../ui/feedback';
import { Icon } from '../ui/Icon';
import { usePanelSwap } from '../ui/motion';
import { Segmented } from '../ui/Segmented';
import { Sheet } from '../ui/Sheet';
import { Skeleton } from '../ui/Skeleton';
import { MyDues } from './Payments';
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

const TYPE_ICON = { flight: 'plane', hotel: 'bed', ferry: 'ticket', rental: 'ticket', ticket: 'ticket' } as const;

type Filter = 'semua' | 'punyaku';

/** My own share and whether it is paid, e.g. "Rp 450.000 · Belum". */
function PayChip({ state, b }: { state: 'Lunas' | 'Belum'; b: WithId<BookingT> }) {
  const { me } = useTripCtx();
  const amount = b.shares?.[me.uid];
  return (
    <span className={state === 'Lunas' ? 'booking-chip is-paid' : 'booking-chip'}>
      {amount ? <><span className="nums">{formatAmount(amount, b.currency ?? 'IDR')}</span> · </> : null}
      {state}
    </span>
  );
}

function TicketLink({ href, title }: { href: string; title: string }) {
  return (
    <a className="btn btn-sm booking-open" href={href} target="_blank" rel="noopener noreferrer" aria-label={`Buka tiket: ${title}`}>
      Buka tiket
    </a>
  );
}

function BookingRow({ b, onOpen }: { b: WithId<BookingT>; onOpen: () => void }) {
  const { me } = useTripCtx();
  const drive = safeHttpUrl(b.driveUrl);
  const pay = ownPayState(b, me.uid);
  return (
    <li className="ticket booking-ticket">
      <div className="ticket-stub" aria-hidden="true">
        <Icon name={TYPE_ICON[b.type]} size={22} />
      </div>
      <div className="ticket-body booking-body">
        <button type="button" className="booking-main" onClick={onOpen} aria-haspopup="dialog">
          <span className="booking-title">{b.title}</span>
          <span className="small muted booking-line">
            {BOOKING_TYPE[b.type]}
            {b.startAt && <> · <span className="nums">{formatStub(b.startAt.toDate(), b.tz)}</span></>}
          </span>
          {pay && <PayChip state={pay} b={b} />}
        </button>
        {drive && <TicketLink href={drive} title={b.title} />}
      </div>
    </li>
  );
}

function Line({ label, value }: { label: string; value: string }) {
  return (
    <div className="booking-fact">
      <dt className="small muted">{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}

function BookingDetail({ b, onClose }: { b: WithId<BookingT> | null; onClose: () => void }) {
  const { trip, members, nameOf, me } = useTripCtx();
  const drive = b ? safeHttpUrl(b.driveUrl) : null;
  const maps = b ? mapsHref(b.address, b.mapsUrl, trip.destination) : null;
  const everyone = b ? b.forUids.length >= members.length : false;
  const pay = b ? ownPayState(b, me.uid) : null;
  return (
    <Sheet open={b !== null} title={b?.title ?? 'Booking'} onClose={onClose}>
      {b && (
        <div className="booking-detail">
          <p className="small muted">{BOOKING_TYPE[b.type]}{pay && <> · <PayChip state={pay} b={b} /></>}</p>
          <dl className="booking-facts">
            {b.ref && (
              <div className="booking-fact">
                <dt className="small muted">Kode booking</dt>
                <dd><strong className="nums booking-ref">{b.ref}</strong></dd>
              </div>
            )}
            {b.startAt && <Line label={START_LABEL[b.type]} value={formatStub(b.startAt.toDate(), b.tz)} />}
            {b.checkInAt && <Line label="Check-in/boarding" value={formatStub(b.checkInAt.toDate(), b.tz)} />}
            {b.endAt && <Line label={b.type === 'hotel' ? 'Check-out' : 'Selesai'} value={formatStub(b.endAt.toDate(), b.tz)} />}
            {b.address && <Line label="Alamat" value={b.address} />}
            <Line label="Untuk" value={everyone ? 'Semua' : b.forUids.map(nameOf).join(', ')} />
            {b.notes && (
              <div className="booking-fact">
                <dt className="small muted">Catatan</dt>
                <dd style={{ whiteSpace: 'pre-wrap' }}>{b.notes}</dd>
              </div>
            )}
          </dl>
          {(maps || drive) && (
            <div className="chips">
              {drive && <TicketLink href={drive} title={b.title} />}
              {maps && (
                <a className="btn btn-sm" href={maps} target="_blank" rel="noopener noreferrer">
                  <Icon name="pin" size={18} /> Buka peta
                </a>
              )}
            </div>
          )}
          {drive && isDriveUrl(drive) && (
            <p className="small muted">Tiket ada di Google Drive. Kalau diminta izin, minta akses ke pengunggah.</p>
          )}
        </div>
      )}
    </Sheet>
  );
}

export function Booking() {
  const { tripId, isManager, me } = useTripCtx();
  const bookings = useBookings(tripId);
  const [filter, setFilter] = useState<Filter>('semua');
  const panel = usePanelSwap(filter);
  const [openId, setOpenId] = useState<string | null>(null);
  const all = [...(bookings.data ?? [])].sort((a, b) => (a.startAt?.toMillis() ?? Infinity) - (b.startAt?.toMillis() ?? Infinity));
  // Looked up in the live list, so the sheet follows edits and paid marks and closes if the booking is deleted.
  const open = openId ? all.find((b) => b.id === openId) ?? null : null;
  const mine = filter === 'punyaku';
  const list = mine ? all.filter((b) => isMine(b, me.uid)) : all;
  const noneAtAll = all.length === 0;

  return (
    <main className="app-main">
      <div className="page-head">
        <h1>Booking</h1>
      </div>
      {/* Shown while loading too, so the list below does not jump when the bookings arrive. */}
      {(!noneAtAll || bookings.status === 'loading') && (
        <div style={{ marginBottom: 'var(--s4)' }}>
          <Segmented
            label="Tampilkan"
            value={filter}
            options={[
              { value: 'semua', label: 'Semua' },
              { value: 'punyaku', label: 'Punyaku' },
            ]}
            onChange={setFilter}
          />
        </div>
      )}
      <MyDues bookings={all} />
      <div key={panel.key} className={panel.className} data-panel>
        <StateBlock
          status={bookings.status}
          empty={list.length === 0}
          emptyText={noneAtAll ? 'Belum ada booking.' : 'Belum ada booking untukmu.'}
          illustration="ticket"
          skeleton={<Skeleton variant="card" rows={4} />}
          emptyAction={noneAtAll && isManager ? <Link className="btn" to={`/t/${tripId}/persiapan`}>Kelola di Persiapan</Link> : undefined}
        >
          <ul className="booking-list">
            {list.map((b) => (
              <BookingRow key={b.id} b={b} onOpen={() => setOpenId(b.id)} />
            ))}
          </ul>
        </StateBlock>
      </div>
      <BookingDetail b={open} onClose={() => setOpenId(null)} />
    </main>
  );
}
