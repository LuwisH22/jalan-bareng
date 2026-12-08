import type { ExpenseItemsDoc } from '../../data/types';
import { receiptLineRows } from '../../lib/expenseForm';
import { formatAmount } from '../../lib/money';

/** The checked receipt lines, for a receipt split equally: what was on it, without who had what. */
export function ReceiptLines({ items, currency, id }: { items: Pick<ExpenseItemsDoc, 'lines' | 'adjustments'>; currency: string; id: string }) {
  return (
    <section aria-labelledby={id}>
      <h3 id={id} className="detail-sub">Isi struk</h3>
      <ul className="share-list">
        {receiptLineRows(items).map((r, i) => (
          <li key={i}>
            <span className="grow">{r.label}</span>
            <span className="nums">{formatAmount(r.amountMinor, currency)}</span>
          </li>
        ))}
      </ul>
      <p className="small muted">Dibagi rata, jadi tidak ada pesanan per orang.</p>
    </section>
  );
}
