import { useState } from 'react';
import { deleteExpense } from '../data/contrib';
import { useExpensePay } from '../data/hooks';
import { useReceipt } from '../data/media';
import type { Expense, WithId } from '../data/types';
import { canReadPrivate } from '../lib/expenseForm';
import { safeHttpUrl } from '../lib/links';
import { formatAmount } from '../lib/money';
import { copyText, shareText } from '../lib/share';
import { formatDateShort } from '../lib/time';
import { expenseMessages } from '../lib/waMessage';
import { useAction } from '../ui/feedback';
import { Icon } from '../ui/Icon';
import { Sheet } from '../ui/Sheet';
import { ShareSheet } from '../ui/ShareSheet';
import { useTripCtx } from './TripShell';

/**
 * The payer's account of one expense, read once only after someone taps Lihat nomor rekening.
 * Shown only here and in a settlement row, never in lists, toasts or logs.
 */
export function AccountReveal({ expenseId, payerName }: { expenseId: string; payerName: string }) {
  const { tripId } = useTripCtx();
  const [show, setShow] = useState(false);
  const pay = useExpensePay(tripId, expenseId, show);
  const [copied, setCopied] = useState<'ok' | 'fail' | null>(null);

  async function copy(account: string) {
    try {
      await navigator.clipboard.writeText(account.replace(/\s/g, ''));
      setCopied('ok');
    } catch {
      setCopied('fail');
    }
  }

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
          <button type="button" className="btn btn-sm" style={{ justifySelf: 'start' }} onClick={() => copy(pay.account!)}>
            <Icon name="copy" size={18} /> Salin nomor
          </button>
        </>
      )}
      <p className={copied === 'fail' ? 'error-text' : 'small'} role="status">
        {copied === 'ok' ? 'Nomor disalin.' : copied === 'fail' ? 'Tidak bisa menyalin otomatis. Tekan lama nomornya untuk menyalin.' : ''}
      </p>
    </div>
  );
}

type AccountStatus = 'copied' | 'copy-failed' | 'no-share' | null;

const ACCOUNT_STATUS: Record<Exclude<AccountStatus, null>, string> = {
  copied: 'Nomor tersalin',
  'copy-failed': 'Tidak bisa menyalin otomatis. Tekan lama nomornya untuk menyalin.',
  'no-share': 'Menu bagikan tidak terbuka. Salin nomornya, lalu tempel di grup.',
};

/**
 * The second message: the saved account number alone, so it lands as its own bubble. Its own
 * Bagikan and Salin, never joined with the summary.
 */
function AccountMessage({ account }: { account: string }) {
  const [status, setStatus] = useState<AccountStatus>(null);
  const canShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';

  async function share() {
    setStatus(null);
    if ((await shareText(account)) === 'unsupported') setStatus('no-share');
  }

  async function copy() {
    setStatus((await copyText(account)) ? 'copied' : 'copy-failed');
  }

  return (
    <section className="wa-message" aria-label="Nomor rekening">
      <h3 className="detail-sub">Nomor rekening</h3>
      <p className="wa-preview nums">{account}</p>
      <p className="small muted">Kirim sebagai pesan kedua, supaya gampang disalin dari chat.</p>
      <div className="share-fallbacks">
        {canShare && (
          <button type="button" className="btn" onClick={() => void share()}>
            Bagikan nomor rekening
          </button>
        )}
        <button type="button" className="btn" onClick={() => void copy()}>
          Salin nomor rekening
        </button>
      </div>
      <p className={status === 'copied' || status === null ? 'small' : 'error-text'} role="status">
        {status ? ACCOUNT_STATUS[status] : ''}
      </p>
    </section>
  );
}

/**
 * WhatsApp messages of one saved expense, read from the live expense and its saved pay doc (fetched
 * again for each new version), never from a form. Readers of the pay detail get the transfer line and,
 * when both bank and account are saved, the number as a second message.
 */
export function ExpenseShareSheet({ expense, onClose }: { expense: WithId<Expense> | null; onClose: () => void }) {
  const { tripId, trip, me, isManager, nameOf } = useTripCtx();
  const mayRead = expense !== null && canReadPrivate(expense, me.uid, isManager);
  const needPay = mayRead && expense.hasAccount === true;
  const pay = useExpensePay(tripId, expense?.id ?? null, needPay, expense?.version);
  const pending = needPay && pay.status === 'loading';
  const msg = expense
    ? expenseMessages({ tripName: trip.name, expense, nameOf, pay: pay.status === 'ok' ? pay : null, mayRead })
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
      pending={pending}
    >
      {pending && <p className="loading-line">Memuat…</p>}
      {needPay && (pay.status === 'error' || pay.status === 'denied') && (
        <p className="error-text">Bank dan nomor rekening gagal dimuat, jadi belum ikut. Coba lagi saat online.</p>
      )}
      {expense && msg?.account && <AccountMessage key={`${expense.id}:${expense.version}`} account={msg.account} />}
    </ShareSheet>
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
            <div><dt>Cara bagi</dt><dd>{expense.splitMode === 'custom' ? 'Pembagian' : 'Rata'}</dd></div>
          </dl>
          <section aria-labelledby="ed-shares-h">
            <h3 id="ed-shares-h" className="detail-sub">Bagian tiap member</h3>
            <ul className="share-list">
              {Object.entries(expense.shares)
                .sort(([a], [b]) => who(a).localeCompare(who(b), 'id'))
                .map(([uid, v]) => (
                  <li key={uid}>
                    <span className="grow">{who(uid)}</span>
                    <span className="nums">{formatAmount(v, expense.currency)}</span>
                  </li>
                ))}
            </ul>
          </section>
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
                if (!confirm(`Hapus "${expense.title}"? Struk dan nomor rekeningnya ikut terhapus.`)) return;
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
