import { useState } from 'react';
import { Link } from 'react-router-dom';
import { usePayDetail } from '../data/hooks';
import { setPaid } from '../data/prep';
import type { Booking, WithId } from '../data/types';
import { formatAmount } from '../lib/money';
import { obligations, requiredBookings, type Obligation } from '../lib/prep';
import { StateBlock, useAction } from '../ui/feedback';
import { Icon } from '../ui/Icon';
import { Progress } from '../ui/Progress';
import { ShareStatusLine, useShareCopy } from '../ui/shareStatus';
import { Sheet } from '../ui/Sheet';
import { useTripCtx } from './TripShell';

/*
 * Booking payments, shared by Persiapan, Home and Booking: what I owe and to whom (with the account
 * number to copy), and per booking who has paid, which owners and trip admins mark Lunas.
 */

const TYPE_ICON = { flight: 'plane', hotel: 'bed', ferry: 'ticket', rental: 'ticket', ticket: 'ticket' } as const;

/** The members in a stable order (by name), the order obligations are listed in. */
export function useMemberUids(): string[] {
  const { members } = useTripCtx();
  return [...members].sort((a, b) => a.displayName.localeCompare(b.displayName, 'id')).map((m) => m.uid);
}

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

export function BookingGroup({ b, list, onEdit }: { b: WithId<Booking>; list: Obligation[]; onEdit: (() => void) | null }) {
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

/** Where to send one share: the amount, the payer, and their account number to copy. */
function PaySheet({ ob, payerUid, onClose }: { ob: Obligation | null; payerUid: string | null; onClose: () => void }) {
  const { tripId, nameOf } = useTripCtx();
  const pay = usePayDetail(tripId, ob?.bookingId ?? null, ob !== null);
  const copier = useShareCopy();
  const payer = nameOf(payerUid);
  const close = () => {
    copier.reset();
    onClose();
  };

  return (
    <Sheet open={ob !== null} title={`Bayar ke ${payer}`} onClose={close}>
      {ob && (
        <div className="form">
          <p>
            Transfer <strong className="nums">{formatAmount(ob.amountMinor, ob.currency)}</strong> ke <strong>{payer}</strong> untuk {ob.title}.
          </p>
          {pay.status === 'loading' && <p className="loading-line">Memuat…</p>}
          {pay.status === 'missing' && <p className="muted">Nomor rekening belum diisi. Tanya {payer}.</p>}
          {pay.status === 'denied' && <p className="notice is-error">Kamu tidak punya akses ke nomor rekening ini.</p>}
          {pay.status === 'error' && <p className="notice is-error">Nomor rekening gagal dimuat. Coba lagi saat online.</p>}
          {pay.status === 'ok' && pay.data && (
            <>
              {pay.data.account && (
                <div className="field">
                  <span className="label">Nomor rekening {payer}</span>
                  <span className="pay-account nums">{pay.data.account}</span>
                  <button type="button" className="btn btn-sm" style={{ justifySelf: 'start' }} onClick={() => void copier.copy(pay.data!.account.replace(/\s/g, ''))}>
                    <Icon name="copy" size={18} /> Salin nomor
                  </button>
                </div>
              )}
              {pay.data.note && <p style={{ whiteSpace: 'pre-wrap' }}>{pay.data.note}</p>}
            </>
          )}
          <ShareStatusLine status={copier.status} noun="nomor" />
          <p className="small muted">Setelah transfer, {payer} atau admin trip menandai bagianmu Lunas.</p>
        </div>
      )}
    </Sheet>
  );
}

/** Sums per currency, so a trip that mixes Rupiah and Baht never adds them together. */
function totals(list: Obligation[]): string {
  const by = new Map<string, number>();
  for (const o of list) by.set(o.currency, (by.get(o.currency) ?? 0) + o.amountMinor);
  return [...by].map(([c, n]) => formatAmount(n, c)).join(' + ');
}

/**
 * What I owe for bookings: the total, what is already Lunas, and per booking a Bayar button naming
 * the payer and the amount, which opens their account number. Nothing renders when I owe nothing.
 */
export function MyDues({ bookings, headingLevel = 2 }: { bookings: WithId<Booking>[]; headingLevel?: 2 | 3 }) {
  const { me, nameOf } = useTripCtx();
  const uids = useMemberUids();
  const [open, setOpen] = useState<Obligation | null>(null);
  const mine = obligations(bookings, uids).filter((o) => o.uid === me.uid);
  if (mine.length === 0) return null;
  const payerOf = (id: string) => bookings.find((b) => b.id === id)?.payerUid ?? null;
  const unpaid = mine.filter((o) => !o.paid);
  const H = headingLevel === 2 ? 'h2' : 'h3';
  return (
    <section className="section card dues" aria-labelledby="dues-h">
      <H id="dues-h" style={{ fontSize: 20 }}>Yang harus kamu bayar</H>
      <p className="dues-total">
        <span className="nums">{totals(mine)}</span>
        <span className="small muted">
          {unpaid.length === 0 ? 'Semua sudah lunas' : unpaid.length === mine.length ? 'Belum ada yang lunas' : `Belum lunas: ${totals(unpaid)}`}
        </span>
      </p>
      <ul className="rows">
        {mine.map((o) => {
          const payer = nameOf(payerOf(o.bookingId));
          return (
            <li key={o.bookingId}>
              <div className="row-main prep-due">
                <span className="grow">
                  <strong>{o.title}</strong>
                  <span className="small muted" style={{ display: 'block' }}>
                    <span className="nums nowrap">{formatAmount(o.amountMinor, o.currency)}</span> ke {payer}
                  </span>
                </span>
                <span className={o.paid ? 'prep-state is-paid' : 'prep-state'}>{o.paid ? 'Lunas' : 'Belum'}</span>
                {!o.paid && (
                  <button className="btn btn-sm btn-primary dues-pay" aria-haspopup="dialog" onClick={() => setOpen(o)}>
                    Bayar ke {payer} · <span className="nums nowrap">{formatAmount(o.amountMinor, o.currency)}</span>
                  </button>
                )}
              </div>
            </li>
          );
        })}
      </ul>
      <PaySheet ob={open} payerUid={open ? payerOf(open.bookingId) : null} onClose={() => setOpen(null)} />
    </section>
  );
}

/**
 * Every booking that has to be paid, with who has paid. Everyone sees it; owners and trip admins mark
 * each share Lunas right here. `onEdit` (Persiapan) adds an Ubah button per booking; elsewhere managers
 * get a link to Persiapan to add or change bookings.
 */
export function BookingPayments({
  bookings,
  status,
  onEdit,
  manageLink = false,
}: {
  bookings: WithId<Booking>[] | undefined;
  status: Parameters<typeof StateBlock>[0]['status'];
  onEdit?: (id: string) => void;
  manageLink?: boolean;
}) {
  const { tripId, isManager } = useTripCtx();
  const uids = useMemberUids();
  const all = bookings ?? [];
  const required = requiredBookings(all);
  const obs = obligations(all, uids);
  const paid = obs.filter((o) => o.paid).length;
  return (
    <section className="section" aria-labelledby="pay-h">
      <div className="section-head">
        <h2 id="pay-h">Pembayaran booking</h2>
        {manageLink && isManager && <Link to={`/t/${tripId}/persiapan`}>Kelola</Link>}
      </div>
      {required.length > 0 && obs.length > 0 && <Progress value={paid} max={obs.length} suffix="lunas" />}
      <StateBlock status={status} empty={required.length === 0} emptyText="Belum ada booking yang perlu dibayar.">
        {required.map((b) => (
          <BookingGroup
            key={b.id}
            b={b}
            list={obs.filter((o) => o.bookingId === b.id)}
            onEdit={onEdit && isManager ? () => onEdit(b.id) : null}
          />
        ))}
      </StateBlock>
    </section>
  );
}
