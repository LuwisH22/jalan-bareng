import { amountToInput, parseAmount } from './money';
import type { Adjustment, DraftFlag, ReceiptDraft, ReceiptLine } from './receiptParse';
import { receiptDiff } from './receiptSplit';

/** A receipt line as typed in Cek hasil scan: text until it is read back with readDraft. */
export type EditLine = { id: string; name: string; qty: string; amount: string; flagged: boolean };
export type EditAdjustment = { id: string; kind: Adjustment['kind']; amount: string; mode: Adjustment['mode']; flagged: boolean };
export type Draft = {
  currency: string;
  lines: EditLine[];
  adjustments: EditAdjustment[];
  total: string;
  /** What the scan could not settle; shown until the person fixes or dismisses the part. */
  flags: DraftFlag[];
};

export type LineField = 'name' | 'qty' | 'amount';

/**
 * A parsed scan as editable text. Ids get the scan's prefix, so lines of a later scan never pick up
 * taps made on an earlier one.
 */
export function draftFromScan(d: ReceiptDraft, prefix: string): Draft {
  const id = (x: string) => `${prefix}-${x}`;
  const guessedTax = d.flags.includes('tax-included-guess');
  return {
    currency: d.currency,
    lines: d.lines.map((l) => ({
      id: id(l.id),
      name: l.name,
      qty: l.qty === null ? '' : String(l.qty),
      amount: l.amountMinor || !l.flagged ? amountToInput(l.amountMinor, d.currency) : '',
      flagged: l.flagged,
    })),
    adjustments: d.adjustments.map((a) => ({
      id: id(a.id),
      kind: a.kind,
      amount: amountToInput(a.amountMinor, d.currency),
      mode: typeof a.mode === 'object' ? { lineId: id(a.mode.lineId) } : a.mode,
      // The parser moves only the taxes it guessed into the prices; a tax still added on top is not a guess.
      flagged: guessedTax && a.kind === 'tax' && a.mode === 'included',
    })),
    total: d.totalMinor === null ? '' : amountToInput(d.totalMinor, d.currency),
    flags: d.flags.filter((f) => f !== 'total-mismatch'),
  };
}

/** Manual entry: one empty line to start typing into. */
export function emptyDraft(currency: string, lineId: string): Draft {
  return { currency, lines: [{ id: lineId, name: '', qty: '', amount: '', flagged: false }], adjustments: [], total: '', flags: [] };
}

export type ReadDraft = {
  lines: ReceiptLine[];
  adjustments: Adjustment[];
  totalMinor: number | null;
  /** Fields that do not read as a valid value, per line id. */
  bad: Record<string, LineField[]>;
  badAdjustments: string[];
  totalBad: boolean;
  ok: boolean;
  /** Lines plus adjustments minus the total (0 adds up), or null while something does not read. */
  diff: number | null;
};

/**
 * Reads the typed draft back into minor units. Names are required, a quantity is empty or a whole
 * number from 1 to 99, amounts are zero or more, the total is above zero. Nothing is guessed: a value
 * that does not read lands in `bad`.
 */
export function readDraft(d: Draft): ReadDraft {
  const bad: Record<string, LineField[]> = {};
  const lines: ReceiptLine[] = d.lines.map((l) => {
    const errs: LineField[] = [];
    const name = l.name.trim().replace(/\s+/g, ' ');
    if (!name) errs.push('name');
    const q = l.qty.trim();
    const qty = q === '' ? null : /^\d{1,2}$/.test(q) && Number(q) >= 1 ? Number(q) : NaN;
    if (Number.isNaN(qty)) errs.push('qty');
    const amount = l.amount.trim() === '' ? null : parseAmount(l.amount, d.currency);
    if (amount === null || amount < 0) errs.push('amount');
    if (errs.length) bad[l.id] = errs;
    return { id: l.id, name, qty: Number.isNaN(qty) ? null : qty, amountMinor: amount ?? 0, flagged: l.flagged };
  });
  const lineIds = new Set(d.lines.map((l) => l.id));
  const badAdjustments: string[] = [];
  const adjustments: Adjustment[] = d.adjustments.map((a) => {
    const amount = parseAmount(a.amount, d.currency);
    if (amount === null || amount < 0) badAdjustments.push(a.id);
    // A discount tied to a line that is gone counts for everyone.
    const mode = typeof a.mode === 'object' && !lineIds.has(a.mode.lineId) ? 'proportional' : a.mode;
    return { id: a.id, kind: a.kind, amountMinor: amount ?? 0, mode };
  });
  const total = parseAmount(d.total, d.currency);
  const totalBad = total === null || total <= 0;
  const ok = Object.keys(bad).length === 0 && badAdjustments.length === 0 && !totalBad;
  return {
    lines,
    adjustments,
    totalMinor: totalBad ? null : total,
    bad,
    badAdjustments,
    totalBad,
    ok,
    diff: ok && total !== null ? receiptDiff(lines, adjustments, total) : null,
  };
}

/**
 * A title from the scan: the first header line with real words, before any priced line (usually the
 * place's name). Empty when nothing fits; the person types one in Review anyway.
 */
export function guessTitle(text: string): string {
  for (const raw of text.split(/\r?\n/).slice(0, 6)) {
    const line = raw.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N})]+$/gu, '').trim();
    if (/\d[.,]\d{3}\b|\d{1,2}[/.:-]\d{1,2}/.test(line)) {
      if (/\p{L}{3,}.*\d[.,]\d{3}\b/u.test(line)) return '';
      continue;
    }
    if ((line.match(/\p{L}/gu) ?? []).length >= 3) return line.slice(0, 40).trim();
  }
  return '';
}
