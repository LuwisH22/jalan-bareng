import { useMemo, useState, type FormEvent } from 'react';
import { useBudget, useExpenses, useSettlements } from '../data/hooks';
import {
  addBudget,
  confirmSettlement,
  createExpense,
  deleteBudget,
  deleteExpense,
  deleteSettlement,
  EditConflict,
  recordSettlement,
  updateExpense,
  type ExpenseInput,
} from '../data/contrib';
import { setFxRate } from '../data/trips';
import type { Expense, WithId } from '../data/types';
import { safeHttpUrl } from '../lib/links';
import {
  amountToInput,
  balances,
  convertToIdr,
  CURRENCIES,
  formatAmount,
  formatRate,
  parseAmount,
  parseRate,
  splitEqual,
  suggestTransfers,
  validateShares,
} from '../lib/money';
import { formatDateShort, todayInTz } from '../lib/time';
import { explainError, StateBlock, useAction, useQueuedWrite, useToast } from '../ui/feedback';
import { Icon } from '../ui/Icon';
import { Sheet } from '../ui/Sheet';
import { useTripCtx } from './TripShell';

const CATEGORIES = ['Makan', 'Transport', 'Penginapan', 'Tiket & masuk', 'Belanja', 'Lainnya'];

function ExpenseForm({ expense, onDone }: { expense: WithId<Expense> | null; onDone: () => void }) {
  const { tripId, trip, members, me, actor, nameOf } = useTripCtx();
  const going = members.filter((m) => m.rsvp !== 'tidak').map((m) => m.uid);
  const [title, setTitle] = useState(expense?.title ?? '');
  const [category, setCategory] = useState(expense?.category ?? 'Makan');
  const [currency, setCurrency] = useState(expense?.currency ?? 'IDR');
  const [amountText, setAmountText] = useState(expense ? amountToInput(expense.amountMinor, expense.currency) : '');
  const [date, setDate] = useState(expense?.date ?? todayInTz(new Date(), trip.tz));
  const [payer, setPayer] = useState(expense?.payerUid ?? me.uid);
  const [participants, setParticipants] = useState<string[]>(expense?.participants ?? going);
  const [mode, setMode] = useState<'equal' | 'custom'>(expense?.splitMode ?? 'equal');
  const [custom, setCustom] = useState<Record<string, string>>(() =>
    expense ? Object.fromEntries(Object.entries(expense.shares).map(([u, v]) => [u, amountToInput(v, expense.currency)])) : {},
  );
  const [receipt, setReceipt] = useState(expense?.receiptUrl ?? '');
  const [conflict, setConflict] = useState<string | null>(null);
  const toast = useToast();
  const queued = useQueuedWrite();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const amount = parseAmount(amountText, currency);
  const shares = useMemo(() => {
    if (amount === null) return null;
    if (mode === 'equal') return splitEqual(amount, participants);
    const out: Record<string, number> = {};
    for (const uid of participants) {
      const v = parseAmount(custom[uid] ?? '', currency);
      if (v === null) return null;
      out[uid] = v;
    }
    return out;
  }, [amount, mode, participants, custom, currency]);
  const check = amount !== null && shares ? validateShares(amount, shares) : null;

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (!title.trim()) return setError('Isi untuk apa pengeluarannya.');
    if (amount === null || amount <= 0) return setError('Jumlah tidak valid. Contoh: 125.000 atau 45,50.');
    if (participants.length === 0) return setError('Pilih minimal satu orang yang ikut menanggung.');
    if (!shares || !check?.ok) return setError('Pembagian belum pas dengan total.');
    if (receipt && !safeHttpUrl(receipt)) return setError('Tautan struk tidak valid.');
    const input: ExpenseInput = {
      title: title.trim(),
      category,
      amountMinor: amount,
      currency,
      payerUid: payer,
      participants,
      splitMode: mode,
      shares,
      receiptUrl: receipt.trim(),
      date,
    };
    setBusy(true);
    try {
      if (expense) {
        // A transaction needs the server, so this one waits for a real answer.
        await updateExpense(tripId, expense.id, expense.version, input, actor);
        toast('Pengeluaran disimpan');
      } else if ((await queued(createExpense(tripId, input, actor))) === 'saved') {
        toast('Pengeluaran disimpan');
      }
      onDone();
    } catch (err) {
      if (err instanceof EditConflict) {
        setConflict(err.latestBy ? nameOf(err.latestBy) : 'orang lain');
      } else if ((err as { code?: string })?.code?.includes('unavailable')) {
        setError('Mengubah pengeluaran butuh sinyal, supaya tidak menimpa perubahan orang lain. Coba lagi saat online.');
      } else setError(explainError(err));
    } finally {
      setBusy(false);
    }
  }

  if (conflict) {
    return (
      <div className="form" role="alert">
        <p className="notice is-error">
          Pengeluaran ini baru saja diubah oleh {conflict}. Perubahanmu belum disimpan supaya tidak menimpa punya dia.
        </p>
        <button className="btn btn-primary" onClick={onDone}>Lihat versi terbaru</button>
      </div>
    );
  }

  const diffText = check && !check.ok && amount !== null
    ? check.diff > 0 ? `Kelebihan ${formatAmount(check.diff, currency)}` : `Kurang ${formatAmount(-check.diff, currency)}`
    : null;

  return (
    <form className="form" onSubmit={submit} noValidate>
      <div className="field">
        <label htmlFor="e-title">Untuk apa</label>
        <input id="e-title" value={title} maxLength={80} onChange={(e) => setTitle(e.target.value)} />
      </div>
      <div className="form-row">
        <div className="field">
          <label htmlFor="e-amount">Jumlah</label>
          <input id="e-amount" inputMode="decimal" value={amountText} onChange={(e) => setAmountText(e.target.value)} placeholder={currency === 'IDR' ? '125.000' : '45,50'} />
        </div>
        <div className="field">
          <label htmlFor="e-cur">Mata uang</label>
          <select id="e-cur" value={currency} onChange={(e) => setCurrency(e.target.value)}>
            {Object.entries(CURRENCIES).map(([c, i]) => <option key={c} value={c}>{c}, {i.label}</option>)}
          </select>
        </div>
      </div>
      <div className="form-row">
        <div className="field">
          <label htmlFor="e-cat">Kategori</label>
          <select id="e-cat" value={category} onChange={(e) => setCategory(e.target.value)}>
            {CATEGORIES.map((c) => <option key={c}>{c}</option>)}
          </select>
        </div>
        <div className="field">
          <label htmlFor="e-date">Tanggal</label>
          <input id="e-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </div>
      </div>
      <div className="field">
        <label htmlFor="e-payer">Yang bayar</label>
        <select id="e-payer" value={payer} onChange={(e) => setPayer(e.target.value)}>
          {members.map((m) => <option key={m.uid} value={m.uid}>{m.displayName}</option>)}
        </select>
      </div>
      <div className="field">
        <span className="label" id="split-l">Cara bagi</span>
        <div className="seg" role="group" aria-labelledby="split-l">
          <button type="button" aria-pressed={mode === 'equal'} onClick={() => setMode('equal')}>Rata</button>
          <button type="button" aria-pressed={mode === 'custom'} onClick={() => setMode('custom')}>Atur sendiri</button>
        </div>
      </div>
      <fieldset className="field" style={{ border: 0, padding: 0, margin: 0 }}>
        <legend className="label">Ditanggung oleh</legend>
        {members.map((m) => {
          const on = participants.includes(m.uid);
          return (
            <div key={m.uid} className="row-main">
              <label className="check grow">
                <input
                  type="checkbox"
                  checked={on}
                  onChange={(e) => setParticipants(e.target.checked ? [...participants, m.uid] : participants.filter((u) => u !== m.uid))}
                />
                {m.displayName}
              </label>
              {on && mode === 'equal' && shares && <span className="nums small">{formatAmount(shares[m.uid] ?? 0, currency)}</span>}
              {on && mode === 'custom' && (
                <>
                  <label className="visually-hidden" htmlFor={`share-${m.uid}`}>Bagian {m.displayName}</label>
                  <input id={`share-${m.uid}`} inputMode="decimal" style={{ width: 130 }} value={custom[m.uid] ?? ''} onChange={(e) => setCustom({ ...custom, [m.uid]: e.target.value })} />
                </>
              )}
            </div>
          );
        })}
      </fieldset>
      {mode === 'custom' && diffText && <p className="error-text" aria-live="polite">{diffText}</p>}
      {mode === 'equal' && amount !== null && participants.length > 1 && amount % participants.length !== 0 && (
        <p className="small muted">Sisa pembagian {formatAmount(amount % participants.length, currency)} dibebankan satu per satu ke beberapa orang pertama, supaya totalnya pas.</p>
      )}
      <div className="field">
        <label htmlFor="e-receipt">Tautan struk (opsional)</label>
        <input id="e-receipt" type="url" value={receipt} onChange={(e) => setReceipt(e.target.value)} placeholder="Tautan Drive atau foto" />
      </div>
      {error && <p className="error-text" role="alert">{error}</p>}
      <div className="chips">
        <button className="btn btn-primary" disabled={busy}>{busy ? 'Menyimpan…' : 'Simpan'}</button>
        <button type="button" className="btn" onClick={onDone}>Batal</button>
      </div>
    </form>
  );
}

function RateEditor({ currency }: { currency: string }) {
  const { trip, tripId, canEdit } = useTripCtx();
  const stored = trip.fxRates?.[currency] ?? '';
  const [value, setValue] = useState(stored ? formatRate(stored) : '');
  const parsed = parseRate(value);
  const save = useAction((rate: string) => setFxRate(tripId, currency, rate), 'Kurs disimpan');
  if (!canEdit) {
    return <p className="small muted">1 {currency} = {stored ? `${formatRate(stored)} IDR` : 'kurs belum diisi editor'}</p>;
  }
  const typed = value.trim() !== '';
  const hintId = `fx-${currency}-hint`;
  return (
    <form onSubmit={(e) => { e.preventDefault(); if (parsed) save.run(parsed); }} noValidate>
      <div className="row-main">
        <label htmlFor={`fx-${currency}`} className="grow small">Kurs 1 {currency} dalam rupiah</label>
        <input
          id={`fx-${currency}`}
          inputMode="decimal"
          style={{ width: 120 }}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder="16.250"
          aria-invalid={typed && !parsed}
          aria-describedby={typed ? hintId : undefined}
        />
        <button className="btn btn-sm" disabled={save.busy || !parsed || parsed === stored}>Simpan</button>
      </div>
      {typed && (parsed
        ? <p id={hintId} className="small muted">Terbaca: 1 {currency} = {formatRate(parsed)} IDR</p>
        : <p id={hintId} className="error-text">Kurs harus angka lebih dari 0, misalnya 16.250 atau 445,50.</p>)}
      {save.error && <p className="error-text" role="alert">{save.error}</p>}
    </form>
  );
}

function Balances({ expenses }: { expenses: WithId<Expense>[] }) {
  const { tripId, trip, me, nameOf, actor } = useTripCtx();
  const settlements = useSettlements(tripId);
  const [inIdr, setInIdr] = useState(false);
  const record = useAction((s: { fromUid: string; toUid: string; amountMinor: number; currency: string }) => recordSettlement(tripId, s, actor), 'Transfer dicatat');
  const confirm = useAction((id: string) => confirmSettlement(tripId, id), 'Transfer dikonfirmasi');
  const remove = useAction((id: string) => deleteSettlement(tripId, id), 'Catatan transfer dihapus');
  const sList = settlements.data ?? [];
  const bal = balances(expenses, sList);
  const currencies = Object.keys(bal).sort();
  const foreign = currencies.filter((c) => c !== 'IDR');
  const rates = trip.fxRates ?? {};
  const missing = foreign.filter((c) => convertToIdr(1, c, rates) === null);

  let groups: { currency: string; balance: Record<string, number> }[] = currencies.map((c) => ({ currency: c, balance: bal[c] }));
  if (inIdr && missing.length === 0) {
    const merged: Record<string, number> = {};
    for (const c of currencies) {
      for (const [uid, v] of Object.entries(bal[c])) merged[uid] = (merged[uid] ?? 0) + (convertToIdr(v, c, rates) ?? 0);
    }
    groups = [{ currency: 'IDR', balance: merged }];
  }

  return (
    <section aria-labelledby="bal-h">
      <div className="section-head">
        <h2 id="bal-h">Siapa transfer ke siapa</h2>
      </div>
      {foreign.length > 0 && (
        <div className="form" style={{ marginBottom: 16 }}>
          <label className="check">
            <input type="checkbox" checked={inIdr} onChange={(e) => setInIdr(e.target.checked)} />
            Gabungkan semua dalam IDR (pakai kurs di bawah)
          </label>
          {foreign.map((c) => <RateEditor key={c} currency={c} />)}
          {inIdr && missing.length > 0 && <p className="error-text">Kurs {missing.join(', ')} belum diisi, jadi tampilan tetap per mata uang.</p>}
        </div>
      )}
      <StateBlock status={settlements.status} empty={expenses.length === 0} emptyText="Belum ada pengeluaran, jadi belum ada utang.">
        {groups.map(({ currency, balance }) => {
          const transfers = suggestTransfers(balance);
          return (
            <div key={currency} style={{ marginBottom: 24 }}>
              {groups.length > 1 && <h3>{currency}</h3>}
              {transfers.length === 0 ? (
                <p className="muted" style={{ marginTop: 8 }}>Semua sudah impas.</p>
              ) : (
                <ul className="rows" style={{ marginTop: 8 }}>
                  {transfers.map((t) => {
                    const mineToAct = t.from === me.uid || t.to === me.uid;
                    return (
                      <li key={`${t.from}-${t.to}`}>
                        <div className="row-main" style={{ flexWrap: 'wrap' }}>
                          <span className="grow">
                            <strong>{nameOf(t.from)}</strong> transfer ke <strong>{nameOf(t.to)}</strong>
                          </span>
                          <strong className="nums">{formatAmount(t.amount, currency)}</strong>
                          {mineToAct && (
                            <button
                              className="btn btn-sm"
                              disabled={record.busy}
                              onClick={() => record.run({ fromUid: t.from, toUid: t.to, amountMinor: t.amount, currency })}
                            >
                              Catat sudah transfer
                            </button>
                          )}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
              {inIdr && <p className="small muted" style={{ marginTop: 8 }}>Perkiraan berdasarkan kurs yang diisi. Transfer sesuai kesepakatan kalian.</p>}
            </div>
          );
        })}
      </StateBlock>
      {(record.error || confirm.error || remove.error) && <p className="error-text" role="alert">{record.error || confirm.error || remove.error}</p>}
      {sList.length > 0 && (
        <details className="section">
          <summary style={{ minHeight: 44, display: 'flex', alignItems: 'center', fontWeight: 700 }}>Riwayat transfer ({sList.length})</summary>
          <ul className="rows">
            {[...sList].sort((a, b) => b.createdAt.toMillis() - a.createdAt.toMillis()).map((s) => (
              <li key={s.id}>
                <div className="row-main" style={{ flexWrap: 'wrap' }}>
                  <span className="grow small">
                    {nameOf(s.fromUid)} ke {nameOf(s.toUid)}: <strong className="nums">{formatAmount(s.amountMinor, s.currency)}</strong>
                    <span className="muted" style={{ display: 'block' }}>{s.status === 'dikonfirmasi' ? 'Diterima' : 'Dicatat, menunggu konfirmasi penerima'}</span>
                  </span>
                  {s.status === 'dicatat' && s.toUid === me.uid && (
                    <button className="btn btn-sm" onClick={() => confirm.run(s.id)}>Konfirmasi diterima</button>
                  )}
                  {/* Same condition as the Rules: only whoever recorded it, while it is unconfirmed. */}
                  {s.status === 'dicatat' && s.createdBy === me.uid && (
                    <button className="btn btn-sm btn-danger" disabled={remove.busy} onClick={() => remove.run(s.id)}>Hapus</button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}

function BudgetSection({ expenses }: { expenses: WithId<Expense>[] }) {
  const { tripId, canEdit, me, nameOf } = useTripCtx();
  const budget = useBudget(tripId);
  const [category, setCategory] = useState(CATEGORIES[0]);
  const [amount, setAmount] = useState('');
  const [forAll, setForAll] = useState(false);
  const add = useAction(async () => {
    const minor = parseAmount(amount, 'IDR');
    if (minor === null) throw new Error('invalid');
    return addBudget(tripId, { uid: forAll && canEdit ? null : me.uid, category, amountMinor: minor, currency: 'IDR' });
  });
  const removeLine = useAction((id: string) => deleteBudget(tripId, id), 'Anggaran dihapus');
  const lines = budget.data ?? [];
  const spentMine =(cat: string) => expenses.filter((e) => e.currency === 'IDR' && e.category === cat).reduce((s, e) => s + (e.shares[me.uid] ?? 0), 0);

  return (
    <section className="section" aria-labelledby="budget-h">
      <h2 id="budget-h">Perkiraan anggaran</h2>
      <p className="small muted" style={{ margin: '8px 0 12px' }}>Perkiraan per orang dan kategori, dalam IDR. Bagianmu yang sudah terpakai dihitung dari pengeluaran IDR.</p>
      <StateBlock status={budget.status} empty={lines.length === 0} emptyText="Belum ada perkiraan anggaran.">
        <ul className="rows">
          {lines.map((l) => (
            <li key={l.id}>
              <div className="row-main">
                <span className="grow">
                  {l.category} · {l.uid ? nameOf(l.uid) : 'per orang, semua'}
                  {(l.uid === me.uid || l.uid === null) && (
                    <span className="small muted" style={{ display: 'block' }}>Bagianmu terpakai {formatAmount(spentMine(l.category), 'IDR')}</span>
                  )}
                </span>
                <strong className="nums">{formatAmount(l.amountMinor, l.currency)}</strong>
                {(canEdit || l.uid === me.uid) && (
                  <button
                    className="icon-btn"
                    aria-label={`Hapus anggaran ${l.category}`}
                    disabled={removeLine.busy}
                    onClick={() => void removeLine.run(l.id)}
                  >
                    <Icon name="close" size={20} />
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      </StateBlock>
      {removeLine.error && <p className="error-text" role="alert" style={{ marginTop: 12 }}>Anggaran belum bisa dihapus. {removeLine.error}</p>}
      <form className="form" style={{ marginTop: 12 }} onSubmit={async (e) => { e.preventDefault(); if (await add.run()) setAmount(''); }}>
        <div className="form-row">
          <div className="field">
            <label htmlFor="bg-cat">Kategori</label>
            <select id="bg-cat" value={category} onChange={(e) => setCategory(e.target.value)}>
              {CATEGORIES.map((c) => <option key={c}>{c}</option>)}
            </select>
          </div>
          <div className="field">
            <label htmlFor="bg-amt">Perkiraan (IDR)</label>
            <input id="bg-amt" inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value)} />
          </div>
        </div>
        {canEdit && (
          <label className="check"><input type="checkbox" checked={forAll} onChange={(e) => setForAll(e.target.checked)} /> Berlaku untuk tiap orang</label>
        )}
        {add.error && <p className="error-text">Jumlah tidak valid.</p>}
        <button className="btn" disabled={add.busy || parseAmount(amount, 'IDR') === null}>Tambah perkiraan</button>
      </form>
    </section>
  );
}

export function Patungan() {
  const { tripId, me, canEdit, nameOf } = useTripCtx();
  const expenses = useExpenses(tripId);
  const removeExpense = useAction((id: string) => deleteExpense(tripId, id), 'Pengeluaran dihapus');
  const [editing, setEditing] = useState<WithId<Expense> | 'new' | null>(null);
  const list = expenses.data ?? [];
  const totals = list.reduce<Record<string, number>>((acc, e) => ({ ...acc, [e.currency]: (acc[e.currency] ?? 0) + e.amountMinor }), {});

  return (
    <main className="app-main">
      <div className="page-head">
        <h1>Patungan</h1>
        <button className="btn btn-primary" onClick={() => setEditing('new')}><Icon name="plus" size={20} /> Catat pengeluaran</button>
      </div>
      <div className="split-2">
        <div>
          <Balances expenses={list} />
          <section className="section" aria-labelledby="exp-h">
            <div className="section-head">
              <h2 id="exp-h">Pengeluaran</h2>
              <span className="small nums">{Object.entries(totals).map(([c, v]) => formatAmount(v, c)).join(' + ')}</span>
            </div>
            <StateBlock status={expenses.status} empty={list.length === 0} emptyText="Belum ada pengeluaran. Catat yang pertama, misalnya makan malam atau tiket kereta.">
              <ul className="rows">
                {list.map((e) => {
                  const mayEdit = canEdit || e.createdBy === me.uid || e.payerUid === me.uid;
                  const receipt = safeHttpUrl(e.receiptUrl);
                  return (
                    <li key={e.id}>
                      <div className="row-main" style={{ flexWrap: 'wrap' }}>
                        <span className="grow">
                          <strong>{e.title}</strong>
                          <span className="small muted" style={{ display: 'block' }}>
                            {formatDateShort(e.date)} · {e.category} · dibayar {nameOf(e.payerUid)} · {e.participants.length} orang{e.splitMode === 'custom' ? ', dibagi manual' : ''}
                          </span>
                          {e.shares[me.uid] !== undefined && (
                            <span className="small" style={{ display: 'block' }}>Bagianmu {formatAmount(e.shares[me.uid], e.currency)}</span>
                          )}
                        </span>
                        <strong className="nums">{formatAmount(e.amountMinor, e.currency)}</strong>
                      </div>
                      <div className="chips" style={{ marginTop: 4 }}>
                        {receipt && <a className="small tap-link" href={receipt} target="_blank" rel="noreferrer">Struk</a>}
                        {mayEdit && <button className="link-btn small" onClick={() => setEditing(e)}>Ubah</button>}
                        {mayEdit && (
                          <button
                            className="link-btn small"
                            disabled={removeExpense.busy}
                            onClick={() => {
                              if (confirm(`Hapus "${e.title}"?`)) void removeExpense.run(e.id);
                            }}
                          >
                            Hapus
                          </button>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            </StateBlock>
            {removeExpense.error && <p className="error-text" role="alert">{removeExpense.error}</p>}
          </section>
        </div>
        <BudgetSection expenses={list} />
      </div>
      <Sheet open={editing !== null} title={editing === 'new' ? 'Pengeluaran baru' : 'Ubah pengeluaran'} onClose={() => setEditing(null)}>
        {editing && <ExpenseForm key={editing === 'new' ? 'new' : editing.id} expense={editing === 'new' ? null : editing} onDone={() => setEditing(null)} />}
      </Sheet>
    </main>
  );
}
