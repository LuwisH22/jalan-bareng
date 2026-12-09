import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { useBudget, useExpenses, useSettlements } from '../data/hooks';
import { addBudget, confirmSettlement, deleteBudget, deleteSettlement, recordSettlement } from '../data/contrib';
import { setFxRate } from '../data/trips';
import type { Expense, WithId } from '../data/types';
import { accountSource, EXPENSE_CATEGORIES, myShare } from '../lib/expenseForm';
import { balances, convertToIdr, formatAmount, formatRate, parseAmount, parseRate, suggestTransfers, type Transfer } from '../lib/money';
import { formatDateShort } from '../lib/time';
import { StateBlock, useAction } from '../ui/feedback';
import { Icon } from '../ui/Icon';
import { usePanelSwap } from '../ui/motion';
import { Segmented } from '../ui/Segmented';
import { SHEET_CLOSE_FALLBACK_MS } from '../ui/Sheet';
import { Skeleton } from '../ui/Skeleton';
import { AccountReveal, ExpenseDetail } from './ExpenseDetail';
import { ExpenseShareSheet } from './ExpenseShare';
import { ExpenseSheet } from './ExpenseSheet';
import { AddExpenseSheet } from './receipt/AddExpenseSheet';
import { useTripCtx } from './TripShell';

// Foto struk loads only when someone opens it; its OCR code loads later still, after Pakai foto ini.
const ReceiptFlow = lazy(() => import('./ReceiptFlow'));

/** Bagianmu: my share of every expense, in IDR where the trip has a rate, the rest per currency. */
function ShareHero({ expenses, loading }: { expenses: WithId<Expense>[]; loading: boolean }) {
  const { trip, me } = useTripCtx();
  const mine = myShare(expenses, me.uid, trip.fxRates ?? {});
  const other = Object.entries(mine.other).sort(([a], [b]) => (a < b ? -1 : 1));
  return (
    <section className="hero share-hero" aria-labelledby="share-h">
      <h2 id="share-h" className="share-label">Bagianmu</h2>
      <p className="share-total nums">{loading ? '…' : formatAmount(mine.idr, 'IDR')}</p>
      {other.map(([c, v]) => (
        <p key={c} className="share-other nums">+ {formatAmount(v, c)}</p>
      ))}
      {mine.converted.length > 0 && <p className="small muted">{mine.converted.join(', ')} dihitung pakai kurs trip.</p>}
    </section>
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

type Group = { currency: string; transfers: Transfer[] };

function SettlementRow({ t, currency, merged, expenses }: { t: Transfer; currency: string; merged: boolean; expenses: WithId<Expense>[] }) {
  const { tripId, me, isManager, nameOf, actor } = useTripCtx();
  const [open, setOpen] = useState(false);
  const record = useAction(
    (s: { fromUid: string; toUid: string; amountMinor: number; currency: string }) => recordSettlement(tripId, s, actor),
    'Transfer dicatat',
  );
  const who = (uid: string) => (uid === me.uid ? 'Kamu' : nameOf(uid));
  const mineToAct = t.from === me.uid || t.to === me.uid;
  const source = accountSource(expenses, t, merged ? null : currency, me.uid, isManager);
  const expandable = mineToAct || source !== null;
  const panelId = `settle-${t.from}-${t.to}-${currency}`;
  const line = (
    <>
      <span className="grow settle-who">
        {who(t.from)} <span aria-hidden="true">→</span>
        <span className="visually-hidden"> transfer ke </span> {who(t.to)}
      </span>
      <strong className="nums">{formatAmount(t.amount, currency)}</strong>
    </>
  );
  return (
    <li className="settle-row">
      {expandable ? (
        <button type="button" className="settle-btn" aria-expanded={open} aria-controls={panelId} onClick={() => setOpen(!open)}>
          {line}
          <span className={open ? 'chev is-open' : 'chev'}><Icon name="chevronDown" size={20} /></span>
        </button>
      ) : (
        <div className="settle-btn is-static">{line}</div>
      )}
      {expandable && open && (
        <div id={panelId} className="settle-panel">
          {mineToAct && (
            <button
              type="button"
              className="btn btn-sm"
              style={{ justifySelf: 'start' }}
              disabled={record.busy}
              onClick={() => record.run({ fromUid: t.from, toUid: t.to, amountMinor: t.amount, currency })}
            >
              Catat sudah transfer
            </button>
          )}
          {record.error && <p className="error-text" role="alert">{record.error}</p>}
          {source && <AccountReveal key={source.id} expenseId={source.id} payerName={who(t.to)} />}
        </div>
      )}
    </li>
  );
}

/** `loading`: the expenses are still on their way, so the balances are not known yet either. */
function Settlements({ expenses, loading }: { expenses: WithId<Expense>[]; loading: boolean }) {
  const { tripId, trip, me, nameOf } = useTripCtx();
  const settlements = useSettlements(tripId);
  const [inIdr, setInIdr] = useState(false);
  const confirm = useAction((id: string) => confirmSettlement(tripId, id), 'Transfer dikonfirmasi');
  const remove = useAction((id: string) => deleteSettlement(tripId, id), 'Catatan transfer dihapus');
  const sList = settlements.data ?? [];
  const bal = balances(expenses, sList);
  const currencies = Object.keys(bal).sort();
  const foreign = currencies.filter((c) => c !== 'IDR');
  const rates = trip.fxRates ?? {};
  const missing = foreign.filter((c) => convertToIdr(1, c, rates) === null);
  const merged = inIdr && missing.length === 0;

  let groups: Group[] = currencies.map((c) => ({ currency: c, transfers: suggestTransfers(bal[c]) }));
  if (merged) {
    const sum: Record<string, number> = {};
    for (const c of currencies) {
      for (const [uid, v] of Object.entries(bal[c])) sum[uid] = (sum[uid] ?? 0) + (convertToIdr(v, c, rates) ?? 0);
    }
    groups = [{ currency: 'IDR', transfers: suggestTransfers(sum) }];
  }
  const any = groups.some((g) => g.transfers.length > 0);

  return (
    <section className="section settle" aria-labelledby="settle-h">
      <h2 id="settle-h" className="visually-hidden">Siapa transfer ke siapa</h2>
      <StateBlock status={loading ? 'loading' : settlements.status} empty={false} emptyText="" skeleton={<Skeleton variant="card" rows={1} />}>
        {!any ? (
          expenses.length > 0 && <p className="muted">Semua sudah impas.</p>
        ) : (
          groups.map(({ currency, transfers }) =>
            transfers.length === 0 ? null : (
              <ul key={currency} className="settle-list" aria-label={groups.length > 1 ? `Transfer ${currency}` : undefined}>
                {transfers.map((t) => (
                  <SettlementRow key={`${t.from}-${t.to}`} t={t} currency={currency} merged={merged} expenses={expenses} />
                ))}
              </ul>
            ),
          )
        )}
        {merged && any && <p className="small muted">Perkiraan berdasarkan kurs trip. Transfer sesuai kesepakatan kalian.</p>}
      </StateBlock>
      {foreign.length > 0 && (
        <details className="settle-more">
          <summary>Kurs mata uang</summary>
          <div className="form">
            <label className="check">
              <input type="checkbox" checked={inIdr} onChange={(e) => setInIdr(e.target.checked)} />
              <span>Gabungkan transfer dalam IDR</span>
            </label>
            {foreign.map((c) => <RateEditor key={c} currency={c} />)}
            {inIdr && missing.length > 0 && <p className="error-text">Kurs {missing.join(', ')} belum diisi, jadi transfer tetap per mata uang.</p>}
          </div>
        </details>
      )}
      {(confirm.error || remove.error) && <p className="error-text" role="alert">{confirm.error || remove.error}</p>}
      {sList.length > 0 && (
        <details className="settle-more">
          <summary>Riwayat transfer ({sList.length})</summary>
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
  const [category, setCategory] = useState(EXPENSE_CATEGORIES[0]);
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
              {EXPENSE_CATEGORIES.map((c) => <option key={c}>{c}</option>)}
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
  const { tripId, me, nameOf } = useTripCtx();
  const expenses = useExpenses(tripId);
  const [tab, setTab] = useState<'list' | 'budget'>('list');
  const panel = usePanelSwap(tab);
  const [detailId, setDetailId] = useState<string | null>(null);
  // A snapshot: the version the sheet opened with is what the edit checks against.
  const [editing, setEditing] = useState<WithId<Expense> | 'new' | null>(null);
  const [adding, setAdding] = useState(false);
  // Foto struk: `open` drives its sheet; the flow stays mounted a moment after closing so the sheet can slide
  // away, and each opening gets a new key, so the next scan starts fresh.
  const [scan, setScan] = useState<{ key: number; open: boolean } | null>(null);
  const setScanning = (open: boolean) => setScan((v) => (open ? { key: (v?.key ?? 0) + 1, open } : v && { ...v, open }));
  useEffect(() => {
    if (!scan || scan.open) return;
    const t = setTimeout(() => setScan((v) => (v && !v.open ? null : v)), SHEET_CLOSE_FALLBACK_MS + 100);
    return () => clearTimeout(t);
  }, [scan]);
  // After a save: offer the WhatsApp messages of that expense, read live from the saved records.
  type ShareTarget = { id: string; edited: boolean };
  const [offerFor, setOfferFor] = useState<ShareTarget | null>(null);
  const [sharingFor, setSharingFor] = useState<ShareTarget | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const list = expenses.data ?? [];
  const detail = detailId ? list.find((e) => e.id === detailId) ?? null : null;
  const offer = offerFor ? list.find((e) => e.id === offerFor.id) ?? null : null;
  const sharing = sharingFor ? list.find((e) => e.id === sharingFor.id) ?? null : null;
  const categories = [...new Set([...EXPENSE_CATEGORIES, ...list.map((e) => e.category).filter(Boolean)])];

  return (
    <main className="app-main">
      <div className="page-head">
        <h1 ref={heading} tabIndex={-1}>Patungan</h1>
      </div>
      {offer && (
        <div className="card share-offer">
          <span className="grow">Kabari grup soal {offer.title}?</span>
          <button className="btn btn-sm" aria-haspopup="dialog" onClick={() => setSharingFor(offerFor)}>Bagikan ke WhatsApp</button>
          <button
            type="button"
            className="icon-btn"
            aria-label="Tutup tawaran bagikan"
            onClick={() => {
              setOfferFor(null);
              heading.current?.focus();
            }}
          >
            <Icon name="close" />
          </button>
        </div>
      )}
      <ShareHero expenses={list} loading={expenses.status === 'loading'} />
      <Settlements expenses={list} loading={expenses.status === 'loading'} />

      <div className="section">
        <Segmented
          label="Tampilan Patungan"
          value={tab}
          options={[{ value: 'list', label: 'Pengeluaran' }, { value: 'budget', label: 'Anggaran' }]}
          onChange={setTab}
        />
      </div>

      <div key={panel.key} className={panel.className} data-panel>
        {tab === 'list' ? (
          <section className="section-tight" aria-label="Pengeluaran">
            <StateBlock
              status={expenses.status}
              empty={list.length === 0}
              emptyText="Belum ada pengeluaran."
              illustration="receipt"
              skeleton={<Skeleton variant="list" rows={6} />}
            >
              <ul className="rows expense-rows">
                {list.map((e) => (
                  <li key={e.id}>
                    <button type="button" className="expense-row" onClick={() => setDetailId(e.id)}>
                      <Icon name="receipt" size={24} />
                      <span className="grow">
                        <span className="expense-title">{e.title}</span>
                        <span className="small muted">{formatDateShort(e.date)} · {e.payerUid === me.uid ? 'Kamu' : nameOf(e.payerUid)}</span>
                      </span>
                      <strong className="nums">{formatAmount(e.amountMinor, e.currency)}</strong>
                    </button>
                  </li>
                ))}
              </ul>
            </StateBlock>
          </section>
        ) : (
          <BudgetSection expenses={list} />
        )}
      </div>

      <div className="fab-bar">
        <button className="btn btn-primary" aria-label="Tambah pengeluaran" aria-haspopup="dialog" onClick={() => setAdding(true)}>
          <Icon name="plus" size={20} /> Pengeluaran
        </button>
      </div>

      <ExpenseDetail
        expense={detail}
        onClose={() => setDetailId(null)}
        onEdit={(e) => {
          setDetailId(null);
          setEditing(e);
        }}
        onShare={(e) => {
          setDetailId(null);
          setSharingFor({ id: e.id, edited: false });
        }}
      />
      <ExpenseSheet
        open={editing !== null}
        expense={editing === 'new' ? null : editing}
        categories={categories}
        onClose={() => setEditing(null)}
        onSaved={(id, edited) => setOfferFor({ id, edited })}
      />
      <AddExpenseSheet
        open={adding}
        onClose={() => setAdding(false)}
        onManual={() => {
          setAdding(false);
          setEditing('new');
        }}
        onPhoto={() => {
          setAdding(false);
          setScanning(true);
        }}
      />
      {scan && (
        <Suspense fallback={null}>
          <ReceiptFlow
            key={scan.key}
            open={scan.open}
            categories={categories}
            defaultCurrency={list[0]?.currency ?? 'IDR'}
            onClose={() => setScanning(false)}
            onSaved={(id) => setOfferFor({ id, edited: false })}
            onShare={(id) => {
              setScanning(false);
              setSharingFor({ id, edited: false });
            }}
          />
        </Suspense>
      )}
      <ExpenseShareSheet expense={sharing} edited={sharingFor?.edited} onClose={() => setSharingFor(null)} />
    </main>
  );
}
