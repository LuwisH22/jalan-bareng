import { useState } from 'react';
import { deleteExpense } from '../data/contrib';
import { useExpenseItems, useExpensePay } from '../data/hooks';
import { useReceipt } from '../data/media';
import type { Expense, WithId } from '../data/types';
import { canReadPrivate, guestRows, itemsByPerson } from '../lib/expenseForm';
import { safeHttpUrl } from '../lib/links';
import { formatAmount } from '../lib/money';
import { formatDateShort } from '../lib/time';
import { useAction } from '../ui/feedback';
import { Icon } from '../ui/Icon';
import { Sheet } from '../ui/Sheet';
import { ShareStatusLine, useShareCopy } from '../ui/shareStatus';
import { ReceiptLines } from './receipt/ReceiptLines';
import { useTripCtx } from './TripShell';

/**
 * The payer's account of one expense, read once only after someone taps Lihat nomor rekening.
 * Shown only here and in a settlement row, never in lists, toasts or logs.
 */
export function AccountReveal({ expenseId, payerName }: { expenseId: string; payerName: string }) {
  const { tripId } = useTripCtx();
  const [show, setShow] = useState(false);
  const pay = useExpensePay(tripId, expenseId, show);
  const copier = useShareCopy();

  if (!show) {
    return (
      <button type="button" className="btn btn-sm" style={{ justifySelf: 'start' }} onClick={() => setShow(true)}>
        Lihat nomor rekening
      </button>
    );
  }
  return (
    <div className="field">
      <span className="label">Nomor rekening {payerName === 'Kamu' ? 'kamu' : payerName}</span>
      {pay.status === 'loading' && <p className="loading-line">Memuat…</p>}
      {pay.status === 'missing' && <p className="muted">Nomor rekening belum diisi.</p>}
      {pay.status === 'denied' && <p className="notice is-error">Kamu tidak punya akses ke nomor rekening ini.</p>}
      {pay.status === 'error' && <p className="notice is-error">Nomor rekening gagal dimuat. Coba lagi saat online.</p>}
      {pay.status === 'ok' && pay.account && (
        <>
          {pay.bank && <span className="muted">{pay.bank}</span>}
          <span className="pay-account nums">{pay.account}</span>
          <button type="button" className="btn btn-sm" style={{ justifySelf: 'start' }} onClick={() => void copier.copy(pay.account!.replace(/\s/g, ''))}>
            <Icon name="copy" size={18} /> Salin nomor
          </button>
        </>
      )}
      <ShareStatusLine status={copier.status} noun="nomor" />
    </div>
  );
}

/** The stored receipt photo, fetched only after Lihat struk. Never cropped; Perbesar doubles it and scrolls. */
function ReceiptView({ expense }: { expense: WithId<Expense> }) {
  const { tripId } = useTripCtx();
  const [show, setShow] = useState(false);
  const [zoom, setZoom] = useState(false);
  const receipt = useReceipt(tripId, expense.id, expense.receiptVersion, show);

  if (!show) {
    return (
      <button type="button" className="btn btn-sm" style={{ justifySelf: 'start' }} onClick={() => setShow(true)}>
        <Icon name="receipt" size={18} /> Lihat struk
      </button>
    );
  }
  return (
    <div className="field">
      <span className="label">Struk</span>
      {receipt.status === 'loading' && <p className="loading-line">Memuat struk…</p>}
      {receipt.status === 'missing' && <p className="muted">Struk tidak ditemukan.</p>}
      {receipt.status === 'error' && <p className="notice is-error">Struk gagal dimuat. Coba lagi saat online.</p>}
      {receipt.status === 'ready' && receipt.url && (
        <>
          <div className={zoom ? 'receipt-view is-zoomed' : 'receipt-view'} tabIndex={0} aria-label="Foto struk, bisa digeser">
            <img src={receipt.url} alt={`Struk ${expense.title}`} />
          </div>
          <button type="button" className="btn btn-sm chip-toggle" style={{ justifySelf: 'start' }} aria-pressed={zoom} onClick={() => setZoom(!zoom)}>
            Perbesar
          </button>
        </>
      )}
    </div>
  );
}

const SPLIT_LABEL: Record<Expense['splitMode'], string> = { equal: 'Rata', custom: 'Pembagian', items: 'Per item' };

/**
 * Every share of one expense: members by name, then guests marked (tamu). For an item split the
 * viewer may read, each person's items sit under their row.
 */
function ShareRows({ expense, reader, who }: { expense: WithId<Expense>; reader: boolean; who: (uid: string) => string }) {
  const { tripId } = useTripCtx();
  const isItems = expense.splitMode === 'items';
  // A receipt split with Bagi rata semua keeps its checked lines too (with no assignments).
  const items = useExpenseItems(tripId, expense.id, (isItems || expense.splitMode === 'equal') && reader, expense.version);
  const equalLines = expense.splitMode === 'equal' && items.status === 'ok' && items.data && items.data.assignments.length === 0 && items.data.lines.length > 0 ? items.data : null;
  const guests = guestRows(expense);
  const people = [...expense.participants, ...guests.map((g) => g.id)];
  const byPerson = isItems && items.status === 'ok' && items.data ? itemsByPerson(items.data, expense.amountMinor, people) : null;
  const rows = [
    ...Object.entries(expense.shares)
      .sort(([a], [b]) => who(a).localeCompare(who(b), 'id'))
      .map(([uid, v]) => ({ id: uid, name: who(uid), amountMinor: v })),
    ...guests,
  ];
  return (
    <section aria-labelledby="ed-shares-h">
      <h3 id="ed-shares-h" className="detail-sub">{guests.length > 0 ? 'Bagian tiap orang' : 'Bagian tiap member'}</h3>
      <ul className="share-list">
        {rows.map((r) => {
          const mine = byPerson?.[r.id] ?? [];
          return (
            <li key={r.id} className={mine.length > 0 ? 'has-items' : undefined}>
              <span className="grow">{r.name}</span>
              <span className="nums">{formatAmount(r.amountMinor, expense.currency)}</span>
              {mine.length > 0 && (
                <ul className="share-items" aria-label={`Pesanan ${r.name}`}>
                  {mine.map((it, i) => (
                    <li key={i}>
                      <span className="grow">{it.label}</span>
                      <span className="nums">{formatAmount(it.amountMinor, expense.currency)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </li>
          );
        })}
      </ul>
      {isItems && reader && items.status === 'loading' && <p className="loading-line">Memuat rincian item…</p>}
      {isItems && reader && items.status === 'error' && <p className="small muted">Rincian item gagal dimuat. Coba lagi saat online.</p>}
      {isItems && byPerson && <p className="small muted">Harga item sebelum pajak, servis, dan diskon.</p>}
      {equalLines && <ReceiptLines items={equalLines} currency={expense.currency} id="ed-lines-h" />}
    </section>
  );
}

/** Tapping an expense row: who paid, the split, and the receipt and account on request. */
export function ExpenseDetail({
  expense,
  onClose,
  onEdit,
  onShare,
}: {
  expense: WithId<Expense> | null;
  onClose: () => void;
  onEdit: (e: WithId<Expense>) => void;
  onShare: (e: WithId<Expense>) => void;
}) {
  const { tripId, me, canEdit, isManager, nameOf } = useTripCtx();
  const remove = useAction((id: string) => deleteExpense(tripId, id), 'Pengeluaran dihapus');
  const mayEdit = expense !== null && (canEdit || expense.createdBy === me.uid || expense.payerUid === me.uid);
  // Same as the Rules: editors and the creator delete.
  const mayDelete = expense !== null && (canEdit || expense.createdBy === me.uid);
  const reader = expense !== null && canReadPrivate(expense, me.uid, isManager);
  const legacy = expense ? safeHttpUrl(expense.receiptUrl ?? '') : null;
  const who = (uid: string) => (uid === me.uid ? 'Kamu' : nameOf(uid));

  return (
    <Sheet
      open={expense !== null}
      title={expense?.title ?? 'Pengeluaran'}
      onClose={onClose}
      footer={mayEdit && expense ? <button type="button" className="btn btn-primary btn-wide" onClick={() => onEdit(expense)}>Ubah</button> : undefined}
    >
      {expense && (
        <div className="form" key={expense.id}>
          <p className="detail-amount nums">{formatAmount(expense.amountMinor, expense.currency)}</p>
          <dl className="detail-facts">
            <div><dt>Yang bayar</dt><dd>{who(expense.payerUid)}</dd></div>
            <div><dt>Tanggal</dt><dd>{formatDateShort(expense.date)}</dd></div>
            <div><dt>Kategori</dt><dd>{expense.category}</dd></div>
            <div><dt>Cara bagi</dt><dd>{SPLIT_LABEL[expense.splitMode] ?? 'Rata'}</dd></div>
          </dl>
          <ShareRows expense={expense} reader={reader} who={who} />
          <button type="button" className="btn btn-sm" style={{ justifySelf: 'start' }} aria-haspopup="dialog" onClick={() => onShare(expense)}>
            Bagikan ke WhatsApp
          </button>
          {expense.hasReceipt && reader && <ReceiptView expense={expense} />}
          {legacy && (
            <a className="btn btn-sm" style={{ justifySelf: 'start' }} href={legacy} target="_blank" rel="noreferrer noopener">
              Buka struk
            </a>
          )}
          {expense.hasAccount && reader && <AccountReveal expenseId={expense.id} payerName={who(expense.payerUid)} />}
          {remove.error && <p className="error-text" role="alert">{remove.error}</p>}
          {mayDelete && (
            <button
              type="button"
              className="btn btn-sm btn-quiet btn-danger"
              style={{ justifySelf: 'start' }}
              disabled={remove.busy}
              onClick={async () => {
                if (!confirm(`Hapus "${expense.title}"? Struk, rincian item, dan nomor rekeningnya ikut terhapus.`)) return;
                if (await remove.run(expense.id)) onClose();
              }}
            >
              Hapus pengeluaran
            </button>
          )}
        </div>
      )}
    </Sheet>
  );
}
