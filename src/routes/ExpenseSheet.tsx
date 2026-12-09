import { useEffect, useRef, useState, type FormEvent } from 'react';
import { createExpense, EditConflict, updateExpense, type ExpenseEditExtras } from '../data/contrib';
import { useExpensePay } from '../data/hooks';
import { useReceipt } from '../data/media';
import type { Expense, WithId } from '../data/types';
import {
  accountToSend,
  amountExample,
  buildExpense,
  canReadPrivate,
  equalPreview,
  formFromExpense,
  guestRows,
  shareCheck,
  shareMismatchText,
  type ExpenseFormState,
} from '../lib/expenseForm';
import { amountToInput, CURRENCIES, formatAmount } from '../lib/money';
import type { PayLoadStatus } from '../lib/prep';
import { safeHttpUrl } from '../lib/links';
import { todayInTz } from '../lib/time';
import { explainError, SaveLabel, useQueuedWrite, useToast } from '../ui/feedback';
import { usePanelSwap } from '../ui/motion';
import { PhotoField, type PhotoValue } from '../ui/PhotoField';
import { Segmented } from '../ui/Segmented';
import { Sheet } from '../ui/Sheet';
import { useTripCtx } from './TripShell';

const FORM_ID = 'expense-form';

/**
 * The total and shares of an item split (Foto struk), guests included, as saved. Read-only here so a
 * guest's share can never shift onto a member.
 */
function LockedSplit({ lock }: { lock: NonNullable<ExpenseFormState['locked']> }) {
  const { nameOf } = useTripCtx();
  const rows = [
    ...lock.participants.filter((uid) => lock.shares[uid] !== undefined).map((uid) => ({ id: uid, name: nameOf(uid), amountMinor: lock.shares[uid] })),
    ...guestRows(lock),
  ];
  return (
    <div className="field">
      <span className="label">Jumlah</span>
      <p className="detail-amount nums">{formatAmount(lock.amountMinor, lock.currency)}</p>
      <ul className="share-list" aria-label="Bagian tiap orang">
        {rows.map((r) => (
          <li key={r.id}>
            <span className="grow">{r.name}</span>
            <span className="nums">{formatAmount(r.amountMinor, lock.currency)}</span>
          </li>
        ))}
      </ul>
      <span className="hint">Jumlah dan pembagian ikut struk. Untuk mengubahnya, hapus lalu catat ulang.</span>
    </div>
  );
}

type Photo = PhotoValue | 'keep' | null;

function ExpenseForm({
  expense,
  categories,
  busy,
  setBusy,
  onConflict,
  onDone,
  onSaved,
}: {
  expense: WithId<Expense> | null;
  categories: string[];
  busy: boolean;
  setBusy: (b: boolean) => void;
  onConflict: (by: string) => void;
  onDone: () => void;
  onSaved: (id: string, edited: boolean) => void;
}) {
  const { tripId, trip, members, me, actor, nameOf, isManager } = useTripCtx();
  const people = [...members].sort((a, b) => a.displayName.localeCompare(b.displayName, 'id'));
  const isEdit = expense !== null;
  const [f, setF] = useState<ExpenseFormState>(() =>
    expense
      ? formFromExpense(expense)
      : {
          title: '',
          amount: '',
          currency: 'IDR',
          category: '',
          date: todayInTz(new Date(), trip.tz),
          payerUid: me.uid,
          mode: 'equal',
          account: '',
          bank: '',
          members: people.filter((m) => m.rsvp !== 'tidak').map((m) => m.uid),
          custom: {},
          receiptUrl: '',
        },
  );
  const set = (patch: Partial<ExpenseFormState>) => setF((prev) => ({ ...prev, ...patch }));
  const [error, setError] = useState<string | null>(null);
  const errorLine = useRef<HTMLParagraphElement>(null);
  // The reason sits at the end of the form, right above Simpan: bring it into view when it appears.
  useEffect(() => {
    if (!error) return;
    const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    errorLine.current?.scrollIntoView({ block: 'nearest', behavior: still ? 'auto' : 'smooth' });
  }, [error]);
  const toast = useToast();
  const queued = useQueuedWrite();

  // Bank and Nomor rekening are the payer's own: only the selected payer sets them (the Rules agree).
  const mayAccount = f.payerUid === me.uid;
  // null until someone types in either field, so an untouched edit leaves the stored pay doc alone.
  const [payTyped, setPayTyped] = useState<{ account: string; bank: string } | null>(null);
  const pay = useExpensePay(
    tripId,
    expense?.id ?? null,
    // Read only by the stored payer while they are still the payer: nobody else may edit it.
    isEdit && expense.hasAccount === true && expense.payerUid === me.uid && mayAccount,
    expense?.version,
  );
  const payStatus: PayLoadStatus = !isEdit ? 'idle' : expense.hasAccount ? pay.status : 'missing';
  const payerChanged = isEdit && f.payerUid !== expense.payerUid;
  // On edit the field opens once the stored number is known, or right away for a new payer (it is not theirs).
  const accountLoaded = !isEdit || payerChanged || payStatus === 'ok' || payStatus === 'missing';
  const payShown = payTyped ?? { account: pay.account ?? '', bank: pay.bank ?? '' };
  const accountFailed = mayAccount && !accountLoaded && (payStatus === 'error' || payStatus === 'denied');

  const [receipt, setReceipt] = useState<Photo>(expense?.hasReceipt ? 'keep' : null);
  const stored = useReceipt(
    tripId,
    expense?.id ?? '',
    expense?.receiptVersion,
    isEdit && expense.hasReceipt === true && receipt === 'keep' && canReadPrivate(expense, me.uid, isManager),
  );
  // Free the preview of a picked photo when the sheet closes.
  const latest = useRef<Photo>(receipt);
  latest.current = receipt;
  useEffect(
    () => () => {
      const v = latest.current;
      if (v && v !== 'keep') URL.revokeObjectURL(v.previewUrl);
    },
    [],
  );

  const chips = [
    ...people.map((m) => ({ uid: m.uid, name: m.displayName })),
    ...f.members.filter((u) => !members.some((m) => m.uid === u)).map((u) => ({ uid: u, name: nameOf(u) })),
  ];
  const selected = chips.filter((c) => f.members.includes(c.uid));
  const preview = f.mode === 'equal' ? equalPreview(f) : null;
  // Rata and Pembagian swap the list below; it fades in on a change of mode only, never on typing.
  const splitPanel = usePanelSwap(f.mode);
  const check = f.mode === 'custom' ? shareCheck(f) : null;
  const mismatch = check ? shareMismatchText(check, f.currency) : null;

  function setPayer(uid: string) {
    set({ payerUid: uid });
    // Back to the stored payer restores the stored bank and account; anyone else starts empty.
    setPayTyped(isEdit && uid === expense.payerUid ? null : { account: '', bank: '' });
  }

  function setMode(mode: ExpenseFormState['mode']) {
    if (mode === 'custom') {
      // Start Pembagian from the equal split so only the differences need typing.
      const eq = equalPreview(f) ?? {};
      const custom = { ...f.custom };
      for (const uid of f.members) if (!custom[uid] && eq[uid] !== undefined) custom[uid] = amountToInput(eq[uid], f.currency);
      set({ mode, custom });
    } else set({ mode });
  }

  function toggle(uid: string) {
    set({ members: f.members.includes(uid) ? f.members.filter((u) => u !== uid) : [...f.members, uid] });
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setError(null);
    const built = buildExpense({ ...f, ...(mayAccount ? payShown : { account: '', bank: '' }) }, trip.tz);
    if (!built.ok) return setError(built.error);
    const account = accountToSend({
      isEdit,
      status: payStatus,
      typed: mayAccount && accountLoaded ? payTyped : null,
      payerChanged,
    });
    setBusy(true);
    try {
      if (isEdit) {
        const photo: ExpenseEditExtras['receipt'] = receipt === 'keep' ? 'keep' : receipt ?? (expense.hasReceipt ? null : 'keep');
        // A transaction needs the server, so this one waits for a real answer.
        // A receipt split equally keeps its checked lines; a new amount, currency or split makes them wrong, so they go.
        const changed = built.input.amountMinor !== expense.amountMinor || built.input.currency !== expense.currency || built.input.splitMode !== 'equal';
        const items = expense.splitMode === 'equal' && changed ? null : 'keep';
        await updateExpense(tripId, expense.id, expense.version, built.input, actor, { account, receipt: photo, items });
        toast('Pengeluaran tersimpan', { kind: 'saved' });
        onSaved(expense.id, true);
      } else {
        const created = createExpense(tripId, built.input, actor, {
          // The creator typed it for themselves only if they are still the payer.
          account: mayAccount ? built.account : null,
          receipt: receipt && receipt !== 'keep' ? receipt : null,
        });
        // Offer the WhatsApp messages only once the server has the expense, never for a queued one.
        if ((await queued(created.write)) === 'saved') {
          toast('Pengeluaran tersimpan', { kind: 'saved' });
          onSaved(created.id, false);
        }
      }
      onDone();
    } catch (err) {
      if (err instanceof EditConflict) onConflict(err.latestBy ? nameOf(err.latestBy) : 'orang lain');
      else if ((err as { code?: string })?.code?.includes('unavailable')) {
        setError('Mengubah pengeluaran butuh sinyal, supaya tidak menimpa perubahan orang lain. Coba lagi saat online.');
      } else setError(explainError(err));
    } finally {
      setBusy(false);
    }
  }

  const legacyLink = safeHttpUrl(f.receiptUrl ?? '');

  return (
    <form id={FORM_ID} className="form" onSubmit={submit} noValidate>
      <div className="field">
        <label htmlFor="e-title">Nama pengeluaran</label>
        <input id="e-title" value={f.title} maxLength={80} onChange={(e) => set({ title: e.target.value })} placeholder="Contoh: Taksi bandara" />
      </div>
      {!f.locked && (<div className="field">
        <label htmlFor="e-amount">Jumlah</label>
        <input
          id="e-amount"
          className="amount-input nums"
          inputMode="decimal"
          autoComplete="off"
          value={f.amount}
          onChange={(e) => set({ amount: e.target.value })}
          placeholder={amountExample(f.currency)}
        />
      </div>)}
      <div className="form-row">
        <div className="field">
          <label htmlFor="e-cur">Mata uang</label>
          <select id="e-cur" value={f.currency} disabled={f.locked !== undefined} onChange={(e) => set({ currency: e.target.value })}>
            {!CURRENCIES[f.currency] && <option value={f.currency}>{f.currency}</option>}
            {Object.keys(CURRENCIES).map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        </div>
        <div className="field">
          <label htmlFor="e-cat">Kategori</label>
          <input id="e-cat" list="e-cat-list" value={f.category} maxLength={40} onChange={(e) => set({ category: e.target.value })} placeholder="Lainnya" />
          <datalist id="e-cat-list">
            {categories.map((c) => <option key={c} value={c} />)}
          </datalist>
        </div>
      </div>
      <div className="form-row">
        <div className="field">
          <label htmlFor="e-date">Tanggal</label>
          <input id="e-date" type="date" value={f.date} onChange={(e) => set({ date: e.target.value })} />
        </div>
        <div className="field">
          <label htmlFor="e-payer">Yang bayar</label>
          <select id="e-payer" value={f.payerUid} onChange={(e) => setPayer(e.target.value)}>
            {!members.some((m) => m.uid === f.payerUid) && <option value={f.payerUid}>{nameOf(f.payerUid)}</option>}
            {people.map((m) => <option key={m.uid} value={m.uid}>{m.uid === me.uid ? `${m.displayName} (kamu)` : m.displayName}</option>)}
          </select>
        </div>
      </div>

      {f.locked ? (
        <LockedSplit lock={f.locked} />
      ) : (<div className="field">
        <span className="label" aria-hidden="true">Cara bagi</span>
        <Segmented
          label="Cara bagi"
          value={f.mode}
          options={[{ value: 'equal', label: 'Rata' }, { value: 'custom', label: 'Pembagian' }]}
          onChange={setMode}
        />
        <div key={splitPanel.key} className={['split-panel', splitPanel.className].filter(Boolean).join(' ')} data-panel="split">
          {selected.length === 0 ? (
            <span className="hint">Pilih member di bawah.</span>
          ) : f.mode === 'equal' ? (
            preview ? (
              <ul className="share-list" aria-label="Bagian tiap member">
                {selected.map((c) => (
                  <li key={c.uid}>
                    <span className="grow">{c.name}</span>
                    <span className="nums">{formatAmount(preview[c.uid] ?? 0, f.currency)}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <span className="hint">Isi jumlah untuk melihat bagian tiap member.</span>
            )
          ) : (
            <>
              <ul className="share-list" aria-label="Bagian tiap member">
                {selected.map((c) => (
                  <li key={c.uid}>
                    <label className="grow" htmlFor={`share-${c.uid}`}>Bagian {c.name}</label>
                    <input
                      id={`share-${c.uid}`}
                      className="nums share-input"
                      inputMode="decimal"
                      autoComplete="off"
                      value={f.custom[c.uid] ?? ''}
                      onChange={(e) => set({ custom: { ...f.custom, [c.uid]: e.target.value } })}
                    />
                  </li>
                ))}
              </ul>
              <span className={mismatch ? 'error-text' : 'hint'} aria-live="polite">
                {mismatch ?? (check?.kind === 'ok' ? 'Pas dengan jumlah.' : 'Isi bagian tiap member yang dipilih.')}
              </span>
            </>
          )}
        </div>
      </div>)}

      <div className="field">
        <div className="form-row">
          <div className="field">
            <label htmlFor="e-bank">Bank</label>
            <input
              id="e-bank"
              type="text"
              autoComplete="off"
              maxLength={40}
              value={mayAccount ? payShown.bank : ''}
              disabled={!mayAccount || !accountLoaded}
              onChange={(e) => setPayTyped({ ...payShown, bank: e.target.value })}
              aria-describedby="e-account-hint"
              placeholder={mayAccount ? 'Contoh: BCA' : undefined}
            />
          </div>
          <div className="field">
            <label htmlFor="e-account">Nomor rekening</label>
            <input
              id="e-account"
              type="text"
              inputMode="numeric"
              autoComplete="off"
              maxLength={60}
              value={mayAccount ? payShown.account : ''}
              disabled={!mayAccount || !accountLoaded}
              onChange={(e) => setPayTyped({ ...payShown, account: e.target.value })}
              aria-describedby="e-account-hint"
              placeholder={mayAccount ? 'Opsional' : undefined}
            />
          </div>
        </div>
        {!mayAccount ? (
          <span className="hint" id="e-account-hint">Hanya yang bayar yang bisa isi bank dan nomor rekening.</span>
        ) : accountFailed ? (
          <span className="error-text" id="e-account-hint">Bank dan nomor rekening gagal dimuat, jadi tidak diubah. Coba lagi saat online.</span>
        ) : (
          <span className="hint" id="e-account-hint">Terlihat oleh yang bayar, pencatat, member pengeluaran ini, dan admin.</span>
        )}
      </div>

      {!f.locked && (<div className="field">
        <span className="label" id="e-members-l">Member</span>
        <div className="chips" role="group" aria-labelledby="e-members-l">
          {chips.map((c) => (
            <button key={c.uid} type="button" className="btn btn-sm chip-toggle" aria-pressed={f.members.includes(c.uid)} onClick={() => toggle(c.uid)}>
              {c.name}
            </button>
          ))}
        </div>
      </div>)}

      <PhotoField
        label="Foto struk"
        value={receipt}
        onChange={setReceipt}
        maxEdge={2000}
        fit="contain"
        existingUrl={stored.url}
        help={receipt === 'keep' ? (stored.status === 'ready' ? 'Struk tersimpan.' : stored.status === 'loading' ? 'Memuat struk…' : undefined) : undefined}
      />
      {receipt === 'keep' && (stored.status === 'error' || stored.status === 'missing') && (
        <p className="error-text" role="status">
          {stored.status === 'missing' ? 'Struk tidak ditemukan.' : 'Struk gagal dimuat. Coba lagi saat online.'}
        </p>
      )}
      {f.receiptUrl && (
        <div className="row-main legacy-receipt">
          <span className="grow small">
            Tautan struk lama{legacyLink && <> · <a className="tap-link" href={legacyLink} target="_blank" rel="noreferrer noopener">Buka struk</a></>}
          </span>
          <button type="button" className="btn btn-sm btn-quiet" onClick={() => set({ receiptUrl: '' })}>Hapus tautan</button>
        </div>
      )}

      {error && <p ref={errorLine} className="error-text" role="alert">{error}</p>}
    </form>
  );
}

/** The one place an expense is created or edited. Opened by + Pengeluaran and by Ubah in the detail sheet. */
export function ExpenseSheet({
  open,
  expense,
  categories,
  onClose,
  onSaved,
}: {
  open: boolean;
  expense: WithId<Expense> | null;
  categories: string[];
  onClose: () => void;
  /** Called with the expense id once the server has the save; `edited` for an existing expense. */
  onSaved: (id: string, edited: boolean) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [conflict, setConflict] = useState<string | null>(null);
  const close = () => {
    setConflict(null);
    onClose();
  };

  return (
    <Sheet
      open={open}
      title={expense ? 'Ubah pengeluaran' : 'Catat pengeluaran'}
      onClose={close}
      footer={
        conflict ? (
          <button type="button" className="btn btn-primary btn-wide" onClick={close}>Lihat versi terbaru</button>
        ) : (
          <button className="btn btn-primary btn-wide" type="submit" form={FORM_ID} disabled={busy}>
            <SaveLabel busy={busy} idle="Simpan" />
          </button>
        )
      }
    >
      {open && conflict && (
        <p className="notice is-error" role="alert">
          Pengeluaran ini baru saja diubah oleh {conflict}. Perubahanmu belum disimpan supaya tidak menimpa punya dia.
        </p>
      )}
      {open && !conflict && (
        <ExpenseForm
          key={expense?.id ?? 'new'}
          expense={expense}
          categories={categories}
          busy={busy}
          setBusy={setBusy}
          onConflict={setConflict}
          onDone={close}
          onSaved={onSaved}
        />
      )}
    </Sheet>
  );
}
