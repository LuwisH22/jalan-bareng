export const CURRENCIES: Record<string, { exp: number; label: string }> = {
  IDR: { exp: 0, label: 'Rupiah' },
  THB: { exp: 2, label: 'Baht Thailand' },
  SGD: { exp: 2, label: 'Dolar Singapura' },
  MYR: { exp: 2, label: 'Ringgit Malaysia' },
  USD: { exp: 2, label: 'Dolar AS' },
  EUR: { exp: 2, label: 'Euro' },
  JPY: { exp: 0, label: 'Yen Jepang' },
  KRW: { exp: 0, label: 'Won Korea' },
};

export type MoneyExpense = {
  amountMinor: number;
  currency: string;
  payerUid: string;
  shares: Record<string, number>;
  /** Shares of people outside the trip (item expenses). They hold no balance. */
  guests?: Record<string, GuestShare>;
};

export type GuestShare = { name: string; share: number };

/** Expense-local guest ids, `g_` plus 6 to 20 letters or digits. Firebase uids never contain `_`. */
export const GUEST_ID = /^g_[A-Za-z0-9]{6,20}$/;

export function isGuestId(id: string): boolean {
  return GUEST_ID.test(id);
}

/** What the guests of one expense owe the payer, 0 without guests. */
export function guestTotal(e: Pick<MoneyExpense, 'guests'>): number {
  return Object.values(e.guests ?? {}).reduce((s, g) => s + g.share, 0);
}

export type MoneySettlement = {
  fromUid: string;
  toUid: string;
  amountMinor: number;
  currency: string;
};

export type Transfer = { from: string; to: string; amount: number };

export function currencyExp(currency: string): number {
  return CURRENCIES[currency]?.exp ?? 2;
}

/** Parses user input into integer minor units. Returns null for anything ambiguous or invalid. */
export function parseAmount(input: string, currency: string): number | null {
  const exp = currencyExp(currency);
  const raw = input.replace(/rp|[a-z]{3}|\s/gi, '');
  if (!raw || !/^[0-9.,]+$/.test(raw)) return null;

  let intPart: string;
  let fracPart = '';
  if (exp === 0) {
    intPart = raw.replace(/[.,]/g, '');
  } else if (raw.includes(',')) {
    const pieces = raw.split(',');
    if (pieces.length !== 2) return null;
    intPart = pieces[0].replace(/\./g, '');
    fracPart = pieces[1];
  } else {
    const dots = raw.split('.');
    const last = dots[dots.length - 1];
    if (dots.length === 2 && last.length > 0 && last.length <= exp) {
      intPart = dots[0];
      fracPart = last;
    } else {
      intPart = raw.replace(/\./g, '');
    }
  }
  if (!/^\d+$/.test(intPart) || (fracPart && !/^\d+$/.test(fracPart)) || fracPart.length > exp) return null;
  const minor = Number(intPart) * 10 ** exp + Number(fracPart.padEnd(exp, '0') || 0);
  return Number.isSafeInteger(minor) ? minor : null;
}

export function formatAmount(minor: number, currency: string): string {
  const exp = currencyExp(currency);
  return new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency,
    currencyDisplay: currency === 'IDR' ? 'symbol' : 'code',
    minimumFractionDigits: exp,
    maximumFractionDigits: exp,
  }).format(minor / 10 ** exp);
}

/** Minor-unit amount as an editable string, e.g. 4550 THB -> "45,50". */
export function amountToInput(minor: number, currency: string): string {
  const exp = currencyExp(currency);
  if (exp === 0) return new Intl.NumberFormat('id-ID').format(minor);
  const whole = Math.trunc(minor / 10 ** exp);
  const frac = String(Math.abs(minor) % 10 ** exp).padStart(exp, '0');
  return `${new Intl.NumberFormat('id-ID').format(whole)},${frac}`;
}

export function splitEqual(amount: number, uids: string[]): Record<string, number> {
  const sorted = [...new Set(uids)].sort();
  if (sorted.length === 0) return {};
  const base = Math.floor(amount / sorted.length);
  let remainder = amount - base * sorted.length;
  const out: Record<string, number> = {};
  for (const uid of sorted) {
    out[uid] = base + (remainder > 0 ? 1 : 0);
    if (remainder > 0) remainder -= 1;
  }
  return out;
}

/**
 * Shares (and, for item expenses, guest shares) must be whole minor units, not negative, and add up
 * to the amount exactly. A guest id among the member shares is refused.
 */
export function validateShares(
  amount: number,
  shares: Record<string, number>,
  guests: Record<string, GuestShare> = {},
): { ok: boolean; diff: number } {
  const values = [...Object.values(shares), ...Object.values(guests).map((g) => g.share)];
  const sum = values.reduce((a, b) => a + b, 0);
  const wellFormed =
    values.length > 0 &&
    values.every((v) => Number.isSafeInteger(v) && v >= 0) &&
    !Object.keys(shares).some((id) => Object.hasOwn(guests, id));
  return { ok: wellFormed && sum === amount, diff: sum - amount };
}

export function balances(
  expenses: MoneyExpense[],
  settlements: MoneySettlement[],
): Record<string, Record<string, number>> {
  const out: Record<string, Record<string, number>> = {};
  const add = (currency: string, uid: string, delta: number) => {
    out[currency] ??= {};
    out[currency][uid] = (out[currency][uid] ?? 0) + delta;
  };
  for (const e of expenses) {
    // The payer is owed what the members ate; what the guests ate is settled outside the app.
    add(e.currency, e.payerUid, e.amountMinor - guestTotal(e));
    for (const [uid, share] of Object.entries(e.shares)) add(e.currency, uid, -share);
  }
  for (const s of settlements) {
    add(s.currency, s.fromUid, s.amountMinor);
    add(s.currency, s.toUid, -s.amountMinor);
  }
  for (const cur of Object.keys(out)) {
    out[cur] = Object.fromEntries(Object.entries(out[cur]).sort(([a], [b]) => (a < b ? -1 : 1)));
  }
  return out;
}

/** Greedy matching, largest debtor to largest creditor, ties broken by uid. */
export function suggestTransfers(balance: Record<string, number>): Transfer[] {
  const order = (a: [string, number], b: [string, number]) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1);
  const creditors = Object.entries(balance).filter(([, v]) => v > 0).sort(order);
  const debtors = Object.entries(balance)
    .filter(([, v]) => v < 0)
    .map(([k, v]) => [k, -v] as [string, number])
    .sort(order);
  const out: Transfer[] = [];
  let i = 0;
  let j = 0;
  while (i < debtors.length && j < creditors.length) {
    const amount = Math.min(debtors[i][1], creditors[j][1]);
    if (amount > 0) out.push({ from: debtors[i][0], to: creditors[j][0], amount });
    debtors[i][1] -= amount;
    creditors[j][1] -= amount;
    if (debtors[i][1] === 0) i++;
    if (creditors[j][1] === 0) j++;
  }
  return out;
}

const RATE_DECIMALS = 6;

/**
 * Reads a typed exchange rate the Indonesian way: dots group thousands, a comma starts the
 * decimals ("16.250,5"). Without a comma, a single dot followed by anything other than three
 * digits is taken as a decimal point ("445.50"). Returns the stored form ("16250.5"), or null
 * for anything malformed, zero or negative.
 */
export function parseRate(input: string): string | null {
  const raw = input.replace(/\s/g, '');
  if (!raw || !/^[0-9.,]+$/.test(raw)) return null;
  let intPart: string;
  let frac = '';
  const commas = raw.split(',');
  if (commas.length > 2) return null;
  if (commas.length === 2) {
    if (!/^\d{1,3}(\.\d{3})*$|^\d+$/.test(commas[0])) return null;
    intPart = commas[0].replace(/\./g, '');
    frac = commas[1];
  } else if (/^\d{1,3}(\.\d{3})+$/.test(raw)) {
    intPart = raw.replace(/\./g, '');
  } else {
    const dots = raw.split('.');
    if (dots.length > 2) return null;
    intPart = dots[0];
    frac = dots[1] ?? '';
  }
  if (!/^\d+$/.test(intPart) || (frac && !/^\d+$/.test(frac)) || frac.length > RATE_DECIMALS) return null;
  intPart = intPart.replace(/^0+(?=\d)/, '');
  frac = frac.replace(/0+$/, '');
  if (/^0+$/.test(intPart) && !frac) return null;
  return frac ? `${intPart}.${frac}` : intPart;
}

/** A stored rate ("16250.5") as Indonesians write it ("16.250,5"). */
export function formatRate(stored: string): string {
  const [intPart, frac = ''] = stored.split('.');
  const whole = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  const trimmed = frac.replace(/0+$/, '');
  return trimmed ? `${whole},${trimmed}` : whole;
}

/** Rate is IDR per one major unit as a decimal string ("445.50"). Rounds half away from zero. */
export function convertToIdr(minor: number, currency: string, rates: Record<string, string>): number | null {
  if (currency === 'IDR') return minor;
  const rate = rates[currency];
  if (!rate || !/^\d+(\.\d{1,6})?$/.test(rate)) return null;
  const [intPart, frac = ''] = rate.split('.');
  const scaled = BigInt(intPart + frac);
  const divisor = 10n ** BigInt(currencyExp(currency) + frac.length);
  const product = BigInt(Math.abs(minor)) * scaled;
  let q = product / divisor;
  if ((product % divisor) * 2n >= divisor) q += 1n;
  const result = Number(q);
  return minor < 0 ? -result : result;
}
