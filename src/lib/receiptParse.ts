import { currencyExp } from './money';
import { receiptDiff } from './receiptSplit';

export type ReceiptLine = { id: string; name: string; qty: number | null; amountMinor: number; flagged: boolean };
/** Discount amounts are positive and subtract. */
export type Adjustment = {
  id: string;
  kind: 'discount' | 'tax' | 'service';
  amountMinor: number;
  mode: 'proportional' | 'included' | { lineId: string };
};
export type DraftFlag = 'no-total' | 'total-mismatch' | 'no-lines' | 'currency-guess';
export type ReceiptDraft = {
  currency: string;
  lines: ReceiptLine[];
  adjustments: Adjustment[];
  totalMinor: number | null;
  flags: DraftFlag[];
};

const MARKS: [string, RegExp][] = [
  ['IDR', /(?<![\p{L}])Rp\.?(?=\s*\d)|\bIDR\b/giu],
  ['THB', /฿|\bTHB\b|บาท/gi],
];
const PERCENT = /\d+(?:[.,]\d+)?\s*%/g;
const OP = /^[xX×@]$/;
const NUMISH = /^[-(]?[\d.,?'*]*\d[\d.,?'*]*[-)]?$/;

const KW = {
  subtotal: /\bsub\s*-?\s*total\b|รวมย่อย/i,
  startsTotal: /^(?:grand\s*)?total\b|^jumlah\b|^tagihan\b|^(?:ยอด)?รวม/i,
  total: /\b(?:grand\s*total|total|jumlah|tagihan|amount\s*due)\b/i,
  count: /\b(?:items?|qty|pcs)\b/i,
  cashier: /\b(?:tunai|cash|kembali(?:an)?|change|kartu|card)\b/i,
  payment:
    /\b(?:tunai|cash|kembali(?:an)?|change|kartu|card|debit|kredit|credit|qris|ovo|gopay|edc|tendered|bayar|dibayar|payment)\b|เงินสด|เงินทอน|บัตร/i,
  discount: /\b(?:diskon|disc|discount|potongan|promo|voucher)\b|ส่วนลด/i,
  tax: /\b(?:pajak|pb\s?1|ppn|tax|vat)\b|ภาษี/i,
  service: /\b(?:service|servis|srv|svc|s\/c)\b|ค่าบริการ/i,
  included: /\b(?:incl\.?|including|included|termasuk|sudah)\b|แล้ว/i,
  info: /^(?:jl|jln|jalan|alamat|telp?|phone|hp|wa|npwp|no|meja|table|kasir|cashier|pelayan|server|order|invoice|struk|receipt|bill|tgl|tanggal|date|jam|time|pax|terima\s+kasih|thank|wifi)\b|^(?:โต๊ะ|พนักงาน|ใบเสร็จ|ขอบคุณ|วันที่|เลขที่|โทร)|\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}|\b\d{1,2}:\d{2}\b/i,
};
type Kind = 'item' | 'subtotal' | 'total' | 'payment' | 'info' | 'skip' | Adjustment['kind'];

function detectCurrency(text: string): string | null {
  return MARKS.find(([, re]) => text.search(re) >= 0)?.[0] ?? null;
}

/**
 * Reads one printed amount into minor units: the last separator followed by two digits (one for currencies
 * with decimals) is the decimal point, the rest must group thousands by three with one character.
 * Bare one or two digit numbers are quantities or table numbers, never amounts.
 */
function toMinor(raw: string, exp: number): number | null {
  if (!/^\d+(?:[.,]\d+)*$/.test(raw) || /^\d{1,2}$/.test(raw)) return null;
  const parts = raw.split(/[.,]/);
  const seps = raw.match(/[.,]/g) ?? [];
  let frac = '';
  let decSep: string | undefined;
  const last = parts[parts.length - 1];
  if (seps.length && (last.length === 2 || (last.length === 1 && exp > 0))) {
    frac = parts.pop() as string;
    decSep = seps.pop();
  }
  if (parts.length > 1) {
    if (new Set(seps).size !== 1 || seps[0] === decSep) return null;
    if (!/^\d{1,3}$/.test(parts[0]) || parts.slice(1).some((p) => p.length !== 3)) return null;
  }
  if (frac.length > exp) {
    if (!/^0+$/.test(frac)) return null;
    frac = '';
  }
  const minor = Number(parts.join('')) * 10 ** exp + Number(frac.padEnd(exp, '0') || 0);
  return Number.isSafeInteger(minor) ? minor : null;
}

type Read = { name: string; qty: number | null; amount: number | null; negative: boolean; flagged: boolean; numeric: boolean };

/** Splits a line into a name and the numbers printed after it (quantity, unit price, line amount). */
function readLine(line: string, exp: number): Read {
  let flagged = false;
  const s = line
    .replace(PERCENT, ' ')
    .replace(MARKS[0][1], ' ')
    .replace(MARKS[1][1], ' ')
    .replace(/(\d)([.,]) (\d{3})(?!\d)/g, '$1$2$3')
    .replace(/(\d)\s*([xX×@])\s*(?=\d)/g, '$1 $2 ')
    .replace(/(^|\s)([xX×@])(?=\d)/g, '$1$2 ')
    .replace(/(\d)([xX×])(?=\s|$)/g, '$1 $2');
  const tokens = s
    .trim()
    .split(/\s+/)
    .map((t) => {
      // OCR reads 0 as O and 1 as l or I inside amounts: fix only tokens that are otherwise numbers.
      if (!/^[-(]?[\dOoIl.,]+[-)]?$/.test(t) || (t.match(/\d/g) ?? []).length < 2 || !/[OoIl]/.test(t)) return t;
      flagged = true;
      return t.replace(/[Oo]/g, '0').replace(/[Il]/g, '1');
    });
  let i = tokens.length;
  while (i > 0 && (NUMISH.test(tokens[i - 1]) || OP.test(tokens[i - 1]))) i--;
  const tail = tokens.slice(i).map((t) => (OP.test(t) ? '@' : t));
  let nameTokens = tokens.slice(0, i);

  const negative = tail.some((t) => /^-|^\(|-$|\)$/.test(t) && /\d/.test(t));
  const k = tail.map((t) => t.replace(/^[-(]|[-)]$/g, '')).join(' ');
  let qty: number | null = null;
  let unit: string | undefined;
  let amt: string | undefined;
  let m: RegExpExecArray | null;
  if ((m = /^(\d{1,2}) @ (\S+)(?: (\S+))?$/.exec(k))) [qty, unit, amt] = [Number(m[1]), m[2], m[3]];
  else if ((m = /^@ (\d{1,2})(?: (\S+))?$/.exec(k))) [qty, amt] = [Number(m[1]), m[2]];
  else if ((m = /^(\d{1,2}) (\S+)(?: (\S+))?$/.exec(k))) [qty, unit, amt] = m[3] ? [Number(m[1]), m[2], m[3]] : [Number(m[1]), undefined, m[2]];
  else if (/^\S+$/.test(k) && k !== '@') amt = k;
  else if (k) {
    amt = tail.filter((t) => t !== '@').pop()?.replace(/^[-(]|[-)]$/g, '');
    flagged = true;
  }
  const unitMinor = unit === undefined ? null : toMinor(unit, exp);
  let amount = amt === undefined ? null : toMinor(amt, exp);
  if (amount === null && amt === undefined && qty !== null && unitMinor !== null) amount = qty * unitMinor;
  if (unit !== undefined && (unitMinor === null || (amount !== null && qty !== null && qty * unitMinor !== amount))) flagged = true;

  const lead = /^\d{1,2}$/.test(nameTokens[0] ?? '') ? (OP.test(nameTokens[1] ?? '') ? 2 : 1) : 0;
  if (lead && /\p{L}/u.test(nameTokens[lead] ?? '')) {
    qty ??= Number(nameTokens[0]);
    nameTokens = nameTokens.slice(lead);
  }
  const name = nameTokens.join(' ').replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}\p{M})]+$/gu, '');
  return { name: /\p{L}/u.test(name) ? name : '', qty, amount, negative, flagged, numeric: tail.length > 0 };
}

function classify(line: string): Kind {
  if (KW.subtotal.test(line)) return 'subtotal';
  const adjustment = KW.discount.test(line) || KW.tax.test(line) || KW.service.test(line);
  if (KW.startsTotal.test(line) && !KW.cashier.test(line) && (!adjustment || KW.included.test(line))) {
    return KW.count.test(line) ? 'skip' : 'total';
  }
  if (KW.payment.test(line)) return 'payment';
  if (KW.discount.test(line)) return 'discount';
  if (KW.tax.test(line)) return 'tax';
  if (KW.service.test(line)) return 'service';
  if (KW.total.test(line)) return KW.count.test(line) ? 'skip' : 'total';
  if (KW.info.test(line)) return 'info';
  return 'item';
}

/**
 * Turns OCR text into an editable draft. Lines before the first priced item are the header and lines
 * after the total are payment and footer; in between, a line that looks like an item but has no
 * readable price is kept as a flagged line with amount 0. Nothing here is saved without the user's review.
 */
export function parseReceipt(text: string, currency: string): ReceiptDraft {
  const detected = detectCurrency(text);
  const cur = detected ?? currency;
  const exp = currencyExp(cur);
  const lines: ReceiptLine[] = [];
  const adjustments: Adjustment[] = [];
  const tieCandidates: Adjustment[] = [];
  let totalMinor: number | null = null;
  let sawTotal = false;
  let taxIncluded = false;
  let lastItem: string | null = null;
  let pending: { read: Read; raw: string; kind: Kind } | null = null;

  const pushLine = (name: string, qty: number | null, amount: number | null, flagged: boolean) => {
    lines.push({ id: `l${lines.length + 1}`, name, qty, amountMinor: amount ?? 0, flagged: flagged || !amount || !name });
    lastItem = lines[lines.length - 1].id;
  };
  const dispatch = (printed: Kind, raw: string, r: Read) => {
    // A minus amount without a keyword ("Member Hemat -3.000") is still a discount.
    const kind = printed === 'item' && r.negative && r.amount !== null ? 'discount' : printed;
    const wasItem = lastItem;
    lastItem = null;
    if (kind === 'subtotal') {
      tieCandidates.length = 0; // a subtotal below confirms the discounts tied so far
    } else if (kind === 'total') {
      if (r.amount !== null) totalMinor = r.amount;
      if (KW.included.test(raw) && KW.tax.test(raw)) taxIncluded = true;
      sawTotal = true;
    } else if (kind === 'discount' || kind === 'tax' || kind === 'service') {
      const included = KW.included.test(raw);
      if (included && kind === 'tax') taxIncluded = true;
      if (r.amount === null) {
        if (!included && lines.length && !sawTotal) pushLine(r.name, null, null, true);
        return;
      }
      const adj: Adjustment = { id: `a${adjustments.length + 1}`, kind, amountMinor: r.amount, mode: included ? 'included' : 'proportional' };
      if (kind === 'discount' && wasItem && !sawTotal) {
        adj.mode = { lineId: wasItem };
        tieCandidates.push(adj);
      }
      adjustments.push(adj);
    } else if (kind === 'item' && !sawTotal && (lines.length || (r.amount !== null && r.name))) {
      pushLine(r.name, r.qty, r.amount, r.flagged);
    }
  };
  const flush = () => {
    if (pending?.kind === 'item' && lines.length && !sawTotal) pushLine(pending.read.name, pending.read.qty, null, true);
    pending = null;
  };

  const digits = text.replace(/[๐-๙]/g, (d) => String(d.charCodeAt(0) - 0x0e50));
  for (const rawLine of digits.split(/\r?\n/)) {
    const raw = rawLine.trim();
    if ((raw.match(/[\p{L}\p{N}]/gu) ?? []).length < 2) continue;
    const r = readLine(raw, exp);
    if (!r.numeric) {
      flush();
      pending = { read: r, raw, kind: r.name ? classify(raw) : 'skip' };
      if (pending.kind === 'subtotal') dispatch('subtotal', raw, r);
    } else if (!r.name && pending) {
      const p: { read: Read; raw: string; kind: Kind } = pending;
      pending = null;
      dispatch(p.kind, `${p.raw} ${raw}`, { ...r, name: p.read.name, qty: r.qty ?? p.read.qty });
    } else {
      flush();
      dispatch(r.name ? classify(raw) : 'item', raw, r);
    }
  }
  flush();

  // A discount under an item counts for that item only when a subtotal follows it.
  for (const adj of tieCandidates) adj.mode = 'proportional';
  const taxes = adjustments.filter((a) => a.kind === 'tax' && a.mode === 'proportional');
  if (totalMinor !== null && taxes.length) {
    const diff = receiptDiff(lines, adjustments, totalMinor);
    if (taxIncluded || (diff !== 0 && diff === taxes.reduce((s, a) => s + a.amountMinor, 0))) {
      for (const t of taxes) t.mode = 'included';
    }
  }

  const flags: DraftFlag[] = [];
  if (totalMinor === null) flags.push('no-total');
  else if (receiptDiff(lines, adjustments, totalMinor) !== 0) flags.push('total-mismatch');
  if (!lines.length) flags.push('no-lines');
  if (detected && detected !== currency) flags.push('currency-guess');
  return { currency: cur, lines, adjustments, totalMinor, flags };
}
