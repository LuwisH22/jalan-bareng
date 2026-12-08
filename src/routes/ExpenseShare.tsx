import { useExpense, useExpenseItems, useExpensePay } from '../data/hooks';
import type { Expense, WithId } from '../data/types';
import { canReadPrivate } from '../lib/expenseForm';
import { expenseMessages } from '../lib/waMessage';
import { ShareSheet } from '../ui/ShareSheet';
import { ShareStatusLine, useShareCopy } from '../ui/shareStatus';
import { useTripCtx } from './TripShell';

/**
 * The second message: the saved account number alone, so it lands as its own bubble. Its own
 * Bagikan and Salin, never joined with the summary.
 */
function AccountMessage({ payload }: { payload: string }) {
  const { status, canShare, share, copy } = useShareCopy();
  return (
    <section className="wa-message" aria-label="Nomor rekening">
      <h3 className="detail-sub">Nomor rekening</h3>
      <p className="wa-preview nums">{payload}</p>
      <p className="small muted">Kirim sebagai pesan kedua, supaya gampang disalin dari chat.</p>
      <div className="share-fallbacks">
        {canShare && (
          <button type="button" className="btn" onClick={() => void share(payload)}>
            Bagikan nomor rekening
          </button>
        )}
        <button type="button" className="btn" onClick={() => void copy(payload)}>
          Salin nomor rekening
        </button>
      </div>
      <ShareStatusLine status={status} noun="nomor" />
    </section>
  );
}

/**
 * WhatsApp messages of one expense, built from what the server has: the expense must have no pending
 * local writes, and its pay doc is read only then (again for each new version). Readers of the pay
 * detail get the transfer line and, when both bank and account are saved, the number as a second
 * message. `edited` heads the summary PENGELUARAN DIUBAH.
 */
export function ExpenseShareSheet({
  expense,
  edited = false,
  onClose,
}: {
  expense: WithId<Expense> | null;
  edited?: boolean;
  onClose: () => void;
}) {
  const { tripId, trip, me, isManager, nameOf } = useTripCtx();
  const live = useExpense(tripId, expense?.id ?? null);
  const checking = live.status === 'loading';
  // A cached copy without pending writes came from the server; 'pending' is this device's unsent save.
  const saved = live.status === 'live' || live.status === 'cache';
  const mayRead = expense !== null && canReadPrivate(expense, me.uid, isManager);
  const needPay = mayRead && expense.hasAccount === true;
  const pay = useExpensePay(tripId, expense?.id ?? null, needPay && saved, expense?.version);
  // An item split lists each person's items, from the saved breakdown, for those who may read it.
  const needItems = mayRead && expense.splitMode === 'items';
  const items = useExpenseItems(tripId, expense?.id ?? null, needItems && saved, expense?.version);
  const waiting = live.status === 'pending' || (needPay && pay.pending) || (needItems && items.pending === true);
  const loading = checking || (needPay && saved && pay.status === 'loading') || (needItems && saved && items.status === 'loading');
  const msg = expense
    ? expenseMessages({
        tripName: trip.name,
        expense,
        nameOf,
        pay: pay.status === 'ok' && !pay.pending ? pay : null,
        mayRead,
        saved: saved && !waiting,
        edited,
        items: items.status === 'ok' ? items.data : null,
      })
    : null;

  return (
    <ShareSheet
      open={expense !== null}
      onClose={onClose}
      title="Bagikan ke WhatsApp"
      text={msg?.summary ?? ''}
      groupUrl={trip.whatsappUrl}
      previewLabel="Ringkasan"
      shareLabel="Bagikan ringkasan"
      copyLabel="Salin ringkasan"
      pending={loading || waiting}
    >
      {loading && <p className="loading-line">Memuat…</p>}
      {waiting && <p className="notice">Menunggu tersimpan. Pesannya bisa dibagikan setelah pengeluaran ini sampai di server.</p>}
      {needPay && saved && pay.status === 'denied' && (
        <p className="error-text">Nomor rekening hanya bisa dilihat yang ikut patungan.</p>
      )}
      {needPay && saved && pay.status === 'error' && (
        <p className="error-text">Bank dan nomor rekening gagal dimuat, jadi belum ikut. Coba lagi saat online.</p>
      )}
      {needItems && saved && items.status === 'error' && (
        <p className="error-text">Rincian item gagal dimuat, jadi belum ikut. Coba lagi saat online.</p>
      )}
      {expense && !loading && msg?.account && <AccountMessage key={`${expense.id}:${expense.version}`} payload={msg.account} />}
    </ShareSheet>
  );
}
