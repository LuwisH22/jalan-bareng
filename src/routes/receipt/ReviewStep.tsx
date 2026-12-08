import type { Dispatch } from 'react';
import { guestRows, itemsByPerson, shareRows } from '../../lib/expenseForm';
import { formatAmount } from '../../lib/money';
import type { FlowAction, FlowState } from '../../lib/receiptFlow';
import { buildReceiptExpense } from '../../lib/receiptSave';
import type { PhotoValue } from '../../ui/PhotoField';
import { ReceiptLines } from './ReceiptLines';

/**
 * Step 5: what will be saved. Payer, currency, total, and each person's items and share (guests
 * included), the same rows the saved detail shows. Bank and Nomor rekening stay optional and only the
 * payer may fill them, like the manual form.
 */
export function ReviewStep({
  s,
  dispatch,
  tz,
  me,
  nameOf,
  categories,
  photo,
  photoNote,
}: {
  s: FlowState;
  dispatch: Dispatch<FlowAction>;
  tz: string;
  me: string;
  nameOf: (uid: string) => string;
  categories: string[];
  photo: PhotoValue | null;
  photoNote: string | null;
}) {
  // Built with a placeholder title so the rows show while the title is still empty.
  const built = buildReceiptExpense({ ...s, title: s.title.trim() || 'x', bank: '', account: '' }, tz);
  const mayAccount = s.payerUid === me;
  const set = (field: 'title' | 'category' | 'date' | 'bank' | 'account', value: string) => dispatch({ type: 'set-field', field, value });

  // The same rows, in the same order, as the saved detail and the WhatsApp recap.
  const rows = built.ok
    ? (() => {
        const e = built.input;
        const people = [...e.participants, ...guestRows(e).map((g) => g.id)];
        const items = built.items ? itemsByPerson(built.items, e.amountMinor, people) : null;
        return shareRows(e, nameOf).map((r) => ({ ...r, items: items?.[r.id] ?? [] }));
      })()
    : [];
  const perItem = built.ok && built.input.splitMode === 'items';

  return (
    <div className="form">
      <div className="field">
        <label htmlFor="rf-title">Nama pengeluaran</label>
        <input id="rf-title" value={s.title} maxLength={80} placeholder="Contoh: Makan malam" onChange={(e) => set('title', e.target.value)} />
      </div>
      <div className="form-row">
        <div className="field">
          <label htmlFor="rf-cat">Kategori</label>
          <input id="rf-cat" list="rf-cat-list" value={s.category} maxLength={40} onChange={(e) => set('category', e.target.value)} />
          <datalist id="rf-cat-list">
            {categories.map((c) => <option key={c} value={c} />)}
          </datalist>
        </div>
        <div className="field">
          <label htmlFor="rf-date">Tanggal</label>
          <input id="rf-date" type="date" value={s.date} onChange={(e) => set('date', e.target.value)} />
        </div>
      </div>

      {built.ok ? (
        <>
          <p className="detail-amount nums">{formatAmount(built.input.amountMinor, built.input.currency)}</p>
          <dl className="detail-facts">
            <div><dt>Yang bayar</dt><dd>{s.payerUid === me ? 'Kamu' : nameOf(s.payerUid)}</dd></div>
            <div><dt>Mata uang</dt><dd>{built.input.currency}</dd></div>
            <div><dt>Cara bagi</dt><dd>{built.input.splitMode === 'items' ? 'Per item' : 'Rata'}</dd></div>
          </dl>
          <section aria-labelledby="rf-rows-h">
            <h3 id="rf-rows-h" className="detail-sub">Bagian tiap orang</h3>
            <ul className="share-list">
              {rows.map((r) => (
                <li key={r.id} className={r.items.length > 0 ? 'has-items' : undefined}>
                  <span className="grow">{r.name}</span>
                  <span className="nums">{formatAmount(r.amountMinor, built.input.currency)}</span>
                  {r.items.length > 0 && (
                    <ul className="share-items" aria-label={`Pesanan ${r.name}`}>
                      {r.items.map((it, i) => (
                        <li key={i}>
                          <span className="grow">{it.label}</span>
                          <span className="nums">{formatAmount(it.amountMinor, built.input.currency)}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </li>
              ))}
            </ul>
            {perItem && <p className="small muted">Harga item sebelum pajak, servis, dan diskon.</p>}
          </section>
          {!perItem && built.items && <ReceiptLines items={built.items} currency={built.input.currency} id="rf-lines-h" />}
        </>
      ) : (
        <p className="error-text" role="alert">{built.error}</p>
      )}

      <div className="field">
        <div className="form-row">
          <div className="field">
            <label htmlFor="rf-bank">Bank</label>
            <input id="rf-bank" type="text" autoComplete="off" maxLength={40} value={mayAccount ? s.bank : ''} disabled={!mayAccount} aria-describedby="rf-account-hint" placeholder={mayAccount ? 'Contoh: BCA' : undefined} onChange={(e) => set('bank', e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="rf-account">Nomor rekening</label>
            <input id="rf-account" type="text" inputMode="numeric" autoComplete="off" maxLength={60} value={mayAccount ? s.account : ''} disabled={!mayAccount} aria-describedby="rf-account-hint" placeholder={mayAccount ? 'Opsional' : undefined} onChange={(e) => set('account', e.target.value)} />
          </div>
        </div>
        {mayAccount ? (
          <span className="hint" id="rf-account-hint">Terlihat oleh yang bayar, pencatat, member pengeluaran ini, dan admin.</span>
        ) : (
          <span className="hint" id="rf-account-hint">Hanya yang bayar yang bisa isi bank dan nomor rekening.</span>
        )}
      </div>

      <div className="field">
        <span className="label">Foto struk</span>
        {photo ? (
          <img className="photo-preview is-whole" src={photo.previewUrl} width={photo.width} height={photo.height} alt="" />
        ) : null}
        <span className="hint">{photoNote ?? 'Disimpan privat bersama pengeluaran ini.'}</span>
      </div>
    </div>
  );
}
