import { useState } from 'react';
import { Link } from 'react-router-dom';
import { usePayAccounts } from '../data/hooks';
import { setPaid, setPaidMany } from '../data/prep';
import type { Booking, WithId } from '../data/types';
import { formatAmount } from '../lib/money';
import { accountKey, payGroups, type AccountInfo, type PayGroup } from '../lib/payGroups';
import { obligations, requiredBookings, type Obligation } from '../lib/prep';
import { bookingRecapText, type RecapGroup } from '../lib/waMessage';
import { StateBlock, useAction } from '../ui/feedback';
import { Icon } from '../ui/Icon';
import { Progress } from '../ui/Progress';
import { Segmented } from '../ui/Segmented';
import { ShareSheet } from '../ui/ShareSheet';
import { ShareStatusLine, useShareCopy } from '../ui/shareStatus';
import { Sheet } from '../ui/Sheet';
import { useTripCtx } from './TripShell';

/*
 * Booking payments, shared by Persiapan, Home and Booking. A member's shares to the same payer, in the
 * same currency and to the same account form one transfer: one total, one Bayar button, the bookings
 * folded under Rincian. Owners and trip admins mark a whole transfer Lunas at once, or one share at a
 * time for a partial payment. Everything is derived from the live bookings, so totals follow each mark.
 */

const TYPE_ICON = { flight: 'plane', hotel: 'bed', ferry: 'ticket', rental: 'ticket', ticket: 'ticket' } as const;

/** The members in a stable order (by name), the order obligations are listed in. */
export function useMemberUids(): string[] {
  const { members } = useTripCtx();
  return [...members].sort((a, b) => a.displayName.localeCompare(b.displayName, 'id')).map((m) => m.uid);
}

/**
 * Obligations and transfer groups of these bookings. Account numbers are read only for bookings the
 * viewer may open (payer, a share, or a manager); the others group by payer and currency.
 */
function usePayGroups(bookings: WithId<Booking>[]) {
  const { tripId, me, isManager } = useTripCtx();
  const uids = useMemberUids();
  const obs = obligations(bookings, uids);
  const byId = new Map(bookings.map((b) => [b.id, b]));
  const owed = new Set(obs.map((o) => o.bookingId));
  const readable = bookings.filter(
    (b) => owed.has(b.id) && (isManager || b.payerUid === me.uid || (b.shares !== undefined && me.uid in b.shares)),
  );
  const accounts = usePayAccounts(tripId, readable);
  const payerOf = (id: string) => byId.get(id)?.payerUid ?? null;
  const groups = payGroups(obs, uids, payerOf, (id) => accounts.get(id));
  return { obs, groups, accounts, byId };
}

/** Looks a group up again in the live list: by key, or (once its account is known) by member, payer and currency. */
function findGroup(groups: PayGroup[], pick: PayGroup | null): PayGroup | null {
  if (!pick) return null;
  return (
    groups.find((g) => g.key === pick.key) ??
    groups.find((g) => g.uid === pick.uid && g.payerUid === pick.payerUid && g.currency === pick.currency) ??
    null
  );
}

function recapOf(groups: PayGroup[], nameOf: (uid: string | null | undefined) => string): RecapGroup[] {
  return groups
    .filter((g) => g.unpaid.length > 0)
    .map((g) => ({
      from: nameOf(g.uid),
      to: nameOf(g.payerUid),
      currency: g.currency,
      items: g.unpaid.map((o) => ({ title: o.title, amountMinor: o.amountMinor })),
    }));
}

function PaidState({ paid }: { paid: boolean }) {
  return <span className={paid ? 'prep-state is-paid' : 'prep-state'}>{paid ? 'Lunas' : 'Belum'}</span>;
}

/**
 * Marks or unmarks one share; `label` is what the row shows (a name, or a booking title). A ticket row
 * in Per booking; a plain line inside a transfer's Rincian, which already sits on a ticket.
 */
function PaidRow({ b, o, label, line = false }: { b: WithId<Booking>; o: Obligation; label: string; line?: boolean }) {
  const { tripId, isManager, actor, nameOf } = useTripCtx();
  const toggle = useAction((paid: boolean) => setPaid(tripId, b.id, o.uid, paid, actor));
  const name = nameOf(o.uid);
  const content = (
    <>
      <div className="grow">
        <div style={{ fontWeight: 700 }}>{label}</div>
        <div className="small">
          <span className="nums nowrap">{formatAmount(o.amountMinor, o.currency)}</span>
          {' · '}
          <PaidState paid={o.paid} />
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
    </>
  );
  if (line) return <li className="pay-line">{content}</li>;
  return (
    <li className={o.paid ? 'ticket is-row' : 'ticket is-row is-open'}>
      <div className="ticket-stub" aria-hidden="true">
        <Icon name={o.paid ? 'check' : TYPE_ICON[b.type]} size={20} />
      </div>
      <div className="ticket-body">{content}</div>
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
          {list.map((o) => <PaidRow key={o.uid} b={b} o={o} label={nameOf(o.uid)} />)}
        </ul>
      )}
    </section>
  );
}

/** The bookings of one transfer, one per line with amount and state. */
function GroupItems({ g }: { g: PayGroup }) {
  return (
    <ul className="pay-items">
      {g.items.map((o) => (
        <li key={o.bookingId}>
          <span className="grow">{o.title}</span>
          <span className="nums nowrap">{formatAmount(o.amountMinor, o.currency)}</span>
          <PaidState paid={o.paid} />
        </li>
      ))}
    </ul>
  );
}

/** One account of a transfer: the number to copy and the payer's note, or why it is not shown. */
function AccountBlock({ info, payer, onCopy }: { info: AccountInfo | undefined; payer: string; onCopy: (n: string) => void }) {
  if (!info) return <p className="loading-line">Memuat nomor rekening…</p>;
  if (info.status === 'unknown') return <p className="notice is-error">Nomor rekening gagal dimuat. Coba lagi saat online.</p>;
  if (info.status === 'missing') return <p className="muted">Nomor rekening belum diisi. Tanya {payer}.</p>;
  return (
    <>
      {info.account ? (
        <div className="field">
          <span className="label">Nomor rekening {payer}</span>
          <span className="pay-account nums">{info.account}</span>
          <button type="button" className="btn btn-sm" style={{ justifySelf: 'start' }} onClick={() => onCopy(info.account.replace(/\s/g, ''))}>
            <Icon name="copy" size={18} /> Salin nomor
          </button>
        </div>
      ) : (
        <p className="muted">Nomor rekening belum diisi. Tanya {payer}.</p>
      )}
      {info.note && <p style={{ whiteSpace: 'pre-wrap' }}>{info.note}</p>}
    </>
  );
}

/** Where to send one transfer: the total, the bookings in it, and the payer's account number to copy. */
function PaySheet({ g, accounts, onClose }: { g: PayGroup | null; accounts: Map<string, AccountInfo>; onClose: () => void }) {
  const { nameOf } = useTripCtx();
  const copier = useShareCopy();
  const payer = nameOf(g?.payerUid);
  const close = () => {
    copier.reset();
    onClose();
  };
  // One block per distinct account; a group only holds more than one while some are still unknown.
  const blocks = new Map<string, { info: AccountInfo | undefined; titles: string[] }>();
  for (const o of g?.unpaid ?? []) {
    const info = accounts.get(o.bookingId);
    const k = info ? accountKey(info) : `?${o.bookingId}`;
    const blk = blocks.get(k) ?? { info, titles: [] };
    blk.titles.push(o.title);
    blocks.set(k, blk);
  }

  return (
    <Sheet open={g !== null} title={`Bayar ke ${payer}`} onClose={close}>
      {g && (
        <div className="form">
          {g.unpaid.length === 0 ? (
            <p>Semua sudah lunas. Tidak ada yang perlu ditransfer ke {payer}.</p>
          ) : (
            <>
              <p>
                Transfer <strong className="nums">{formatAmount(g.unpaidMinor, g.currency)}</strong> ke <strong>{payer}</strong>
                {g.unpaid.length === 1 ? <> untuk {g.unpaid[0].title}.</> : <> untuk {g.unpaid.length} booking:</>}
              </p>
              {g.unpaid.length > 1 && (
                <ul className="pay-items">
                  {g.unpaid.map((o) => (
                    <li key={o.bookingId}>
                      <span className="grow">{o.title}</span>
                      <span className="nums nowrap">{formatAmount(o.amountMinor, o.currency)}</span>
                    </li>
                  ))}
                </ul>
              )}
              {[...blocks.entries()].map(([k, blk]) => (
                <div key={k} className="pay-account-block">
                  {blocks.size > 1 && <p className="small muted">Untuk {blk.titles.join(', ')}</p>}
                  <AccountBlock info={blk.info} payer={payer} onCopy={(n) => void copier.copy(n)} />
                </div>
              ))}
            </>
          )}
          <ShareStatusLine status={copier.status} noun="nomor" />
          <p className="small muted">Setelah transfer, {payer} atau admin trip menandai bagianmu Lunas.</p>
        </div>
      )}
    </Sheet>
  );
}

/** "Bagikan ke WhatsApp" for a recap: a ShareSheet with the text built when it opens. */
function RecapShare({ groups, label = 'Bagikan ke WhatsApp' }: { groups: PayGroup[]; label?: string }) {
  const { trip, nameOf } = useTripCtx();
  const [open, setOpen] = useState(false);
  const recap = recapOf(groups, nameOf);
  if (recap.length === 0) return null;
  return (
    <>
      <button type="button" className="btn btn-sm" aria-haspopup="dialog" onClick={() => setOpen(true)}>
        <Icon name="share" size={18} /> {label}
      </button>
      <ShareSheet
        open={open}
        onClose={() => setOpen(false)}
        title="Rekap booking"
        text={open ? bookingRecapText(trip.name, recap) : ''}
        previewLabel="Pesan untuk grup"
        shareLabel="Bagikan ke WhatsApp"
        groupUrl={trip.whatsappUrl}
      />
    </>
  );
}

/**
 * What I owe for bookings: the total and what is still open, then one row per transfer (payer,
 * currency, account) with one Bayar button for its unpaid total and the bookings under Rincian.
 * Nothing renders when I owe nothing.
 */
export function MyDues({ bookings, headingLevel = 2 }: { bookings: WithId<Booking>[]; headingLevel?: 2 | 3 }) {
  const { me, nameOf } = useTripCtx();
  const { groups, accounts } = usePayGroups(bookings);
  const [picked, setPicked] = useState<PayGroup | null>(null);
  const mine = groups.filter((g) => g.uid === me.uid);
  if (mine.length === 0) return null;
  const all = mine.flatMap((g) => g.items);
  const unpaid = all.filter((o) => !o.paid);
  const H = headingLevel === 2 ? 'h2' : 'h3';
  return (
    <section className="section card dues" aria-labelledby="dues-h">
      <H id="dues-h" style={{ fontSize: 20 }}>Yang harus kamu bayar</H>
      <p className="dues-total">
        <span className="nums">{totals(all)}</span>
        <span className="small muted">
          {unpaid.length === 0 ? 'Semua sudah lunas' : unpaid.length === all.length ? 'Belum ada yang lunas' : `Belum lunas: ${totals(unpaid)}`}
        </span>
      </p>
      <ul className="rows">
        {mine.map((g) => {
          const payer = nameOf(g.payerUid);
          const partial = g.unpaid.length > 0 && g.unpaid.length < g.items.length;
          return (
            <li key={g.key} className="dues-group">
              <div className="row-main prep-due">
                <span className="grow">
                  <strong>Ke {payer}</strong>
                  <span className="small muted" style={{ display: 'block' }}>
                    <span className="nums nowrap">{formatAmount(g.totalMinor, g.currency)}</span>
                    {' · '}{g.items.length} booking
                    {partial && <> · sisa <span className="nums nowrap">{formatAmount(g.unpaidMinor, g.currency)}</span></>}
                  </span>
                </span>
                <PaidState paid={g.unpaid.length === 0} />
                {g.unpaid.length > 0 && (
                  <button className="btn btn-sm btn-primary dues-pay" aria-haspopup="dialog" onClick={() => setPicked(g)}>
                    Bayar ke {payer} · <span className="nums nowrap">{formatAmount(g.unpaidMinor, g.currency)}</span>
                  </button>
                )}
              </div>
              <details className="settle-more dues-more">
                <summary>Rincian {g.items.length} booking</summary>
                <GroupItems g={g} />
              </details>
            </li>
          );
        })}
      </ul>
      <div className="dues-actions">
        <RecapShare groups={mine} />
      </div>
      <PaySheet g={findGroup(groups, picked)} accounts={accounts} onClose={() => setPicked(null)} />
    </section>
  );
}

/** Sums per currency, so a trip that mixes Rupiah and Baht never adds them together. */
function totals(list: Obligation[]): string {
  const by = new Map<string, number>();
  for (const o of list) by.set(o.currency, (by.get(o.currency) ?? 0) + o.amountMinor);
  return [...by].map(([c, n]) => formatAmount(n, c)).join(' + ');
}

/**
 * Marks every unpaid share of one transfer Lunas after showing exactly which bookings and the total.
 * The list is live: a share someone marks meanwhile drops out before the confirm.
 */
function BulkPaidSheet({ g, onClose }: { g: PayGroup | null; onClose: () => void }) {
  const { tripId, actor, nameOf } = useTripCtx();
  const mark = useAction(
    (items: Obligation[]) => setPaidMany(tripId, items.map((o) => ({ bookingId: o.bookingId, uid: o.uid })), actor),
    'Ditandai lunas',
  );
  const n = g?.unpaid.length ?? 0;
  return (
    <Sheet
      open={g !== null}
      title="Tandai lunas sekaligus"
      onClose={onClose}
      footer={
        g && (
          <button
            type="button"
            className="btn btn-primary btn-wide"
            disabled={mark.busy || n === 0}
            onClick={async () => {
              if (await mark.run(g.unpaid)) onClose();
            }}
          >
            {n === 1 ? 'Tandai 1 booking lunas' : `Tandai ${n} booking lunas`}
          </button>
        )
      }
    >
      {g && (
        <div className="form">
          <p>
            Transfer <strong>{nameOf(g.uid)}</strong> ke <strong>{nameOf(g.payerUid)}</strong>. Yang ditandai lunas:
          </p>
          {n === 0 ? (
            <p className="muted">Semua sudah lunas.</p>
          ) : (
            <>
              <ul className="pay-items">
                {g.unpaid.map((o) => (
                  <li key={o.bookingId}>
                    <span className="grow">{o.title}</span>
                    <span className="nums nowrap">{formatAmount(o.amountMinor, o.currency)}</span>
                  </li>
                ))}
              </ul>
              <p className="pay-items-total">
                <span className="grow">Total</span>
                <strong className="nums nowrap">{formatAmount(g.unpaidMinor, g.currency)}</strong>
              </p>
            </>
          )}
          {g.items.length > n && n > 0 && <p className="small muted">Booking yang sudah lunas tidak ikut diubah.</p>}
          {mark.error && <p className="error-text" role="alert">{mark.error}</p>}
        </div>
      )}
    </Sheet>
  );
}

/** One member's transfers: per payer the total, Tandai semua lunas for managers, and each share under Rincian. */
function MemberTransfers({
  uid,
  groups,
  byId,
  onBulk,
}: {
  uid: string;
  groups: PayGroup[];
  byId: Map<string, WithId<Booking>>;
  onBulk: (g: PayGroup) => void;
}) {
  const { isManager, nameOf } = useTripCtx();
  const name = nameOf(uid);
  return (
    <section className="prep-group" aria-label={name}>
      <h3 style={{ fontSize: 18 }}>{name}</h3>
      <ul className="prep-list">
        {groups.map((g) => {
          const payer = nameOf(g.payerUid);
          const done = g.unpaid.length === 0;
          const partial = !done && g.unpaid.length < g.items.length;
          return (
            <li key={g.key} className={done ? 'ticket is-row pay-transfer' : 'ticket is-row is-open pay-transfer'}>
              <div className="ticket-stub" aria-hidden="true">
                <Icon name={done ? 'check' : 'wallet'} size={20} />
              </div>
              <div className="ticket-body">
                <div className="grow">
                  <div style={{ fontWeight: 700 }}>Ke {payer}</div>
                  <div className="small">
                    <span className="nums nowrap">{formatAmount(g.totalMinor, g.currency)}</span>
                    {' · '}{g.items.length} booking{' · '}
                    {partial ? (
                      <span className="prep-state">Sisa <span className="nums nowrap">{formatAmount(g.unpaidMinor, g.currency)}</span></span>
                    ) : (
                      <PaidState paid={done} />
                    )}
                  </div>
                </div>
                {isManager && !done && (
                  <button className="btn btn-sm" aria-haspopup="dialog" aria-label={`Tandai semua lunas: ${name} ke ${payer}`} onClick={() => onBulk(g)}>
                    Tandai semua lunas
                  </button>
                )}
                <details className="settle-more pay-more">
                  <summary>Rincian {g.items.length} booking</summary>
                  <ul className="pay-lines">
                    {g.items.map((o) => {
                      const b = byId.get(o.bookingId);
                      return b ? <PaidRow key={o.bookingId} b={b} o={o} label={o.title} line /> : null;
                    })}
                  </ul>
                </details>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

type PayView = 'orang' | 'booking';

/**
 * Every booking that has to be paid, with who has paid. Everyone sees it. Per orang (the default)
 * shows each member's transfers, which owners and trip admins mark Lunas in one go or share by share;
 * Per booking lists each booking's shares (Persiapan's default). `onEdit` (Persiapan) adds Ubah per booking; elsewhere
 * managers get a link to Persiapan to add or change bookings.
 */
export function BookingPayments({
  bookings,
  status,
  onEdit,
  manageLink = false,
  defaultView = 'orang',
}: {
  bookings: WithId<Booking>[] | undefined;
  status: Parameters<typeof StateBlock>[0]['status'];
  onEdit?: (id: string) => void;
  manageLink?: boolean;
  /** Persiapan opens on Per booking, where each booking has Ubah. */
  defaultView?: PayView;
}) {
  const { tripId, isManager } = useTripCtx();
  const uids = useMemberUids();
  const [view, setView] = useState<PayView>(defaultView);
  const [bulk, setBulk] = useState<PayGroup | null>(null);
  const all = bookings ?? [];
  const required = requiredBookings(all);
  const { obs, groups, byId } = usePayGroups(all);
  const paid = obs.filter((o) => o.paid).length;
  const people = uids.filter((uid) => groups.some((g) => g.uid === uid));
  return (
    <section className="section" aria-labelledby="pay-h">
      <div className="section-head">
        <h2 id="pay-h">Pembayaran booking</h2>
        {manageLink && isManager && <Link to={`/t/${tripId}/persiapan`}>Kelola</Link>}
      </div>
      {required.length > 0 && obs.length > 0 && <Progress value={paid} max={obs.length} suffix="lunas" />}
      {required.length > 0 && (
        <div className="pay-toolbar">
          <Segmented
            label="Lihat pembayaran"
            fit
            value={view}
            options={[
              { value: 'orang', label: 'Per orang' },
              { value: 'booking', label: 'Per booking' },
            ]}
            onChange={setView}
          />
          <RecapShare groups={groups} />
        </div>
      )}
      <StateBlock status={status} empty={required.length === 0} emptyText="Belum ada booking yang perlu dibayar.">
        {view === 'booking' ? (
          required.map((b) => (
            <BookingGroup
              key={b.id}
              b={b}
              list={obs.filter((o) => o.bookingId === b.id)}
              onEdit={onEdit && isManager ? () => onEdit(b.id) : null}
            />
          ))
        ) : people.length === 0 ? (
          <p className="small muted">Tidak ada yang perlu transfer.</p>
        ) : (
          people.map((uid) => (
            <MemberTransfers key={uid} uid={uid} groups={groups.filter((g) => g.uid === uid)} byId={byId} onBulk={setBulk} />
          ))
        )}
      </StateBlock>
      <BulkPaidSheet g={isManager ? findGroup(groups, bulk) : null} onClose={() => setBulk(null)} />
    </section>
  );
}
