import type { ExpenseInput, ExpenseItemsDoc } from '../data/types';
import { payInput, type PayInput } from './expenseForm';
import { formatAmount } from './money';
import { readDraft, type ReadDraft } from './receiptDraft';
import { splitPeopleOf, type FlowState, type Step } from './receiptFlow';
import { guestLabel } from './receiptPeople';
import { splitReceipt, splitWholeEqually, type SplitResult } from './receiptSplit';
import { todayInTz } from './time';

/** `fix`: a button next to the reason. check: back to Cek hasil scan; spread: discounts for everyone; total: use the printed total. */
export type Gate = { ok: true } | { ok: false; reason: string; fix?: 'check' | 'spread' | 'total' };

/** The split as Bagi menu would save it right now. */
export function currentSplit(s: FlowState): { read: ReadDraft | null; people: string[]; result: SplitResult | null } {
  const people = splitPeopleOf(s);
  if (!s.draft) return { read: null, people, result: null };
  const read = readDraft(s.draft);
  if (!read.ok || read.totalMinor === null) return { read, people, result: null };
  const result = splitReceipt({
    lines: read.lines,
    assignments: Object.values(s.assignments),
    adjustments: read.adjustments,
    totalMinor: read.totalMinor,
    people,
  });
  return { read, people, result };
}

const list = (xs: string[]) => xs.join(', ');

const mismatchText = (diff: number, currency: string) =>
  `Item, pajak, servis, dan diskon ${diff > 0 ? 'lebih' : 'kurang'} ${formatAmount(Math.abs(diff), currency)} dari total struk.`;

/**
 * Whether a step may be left forward, and if not, why, in words the person can act on. `labelOf` names
 * people (members by name; guests default to "<name> (tamu)").
 */
export function stepGate(s: FlowState, step: Step, labelOf?: (id: string) => string): Gate {
  const label = (id: string) => {
    const g = s.guests.find((x) => x.id === id);
    return g ? guestLabel(g.name) : labelOf ? labelOf(id) : id;
  };
  if (step === 'photo') return { ok: true };
  if (step === 'people') {
    if (splitPeopleOf(s).length === 0) return { ok: false, reason: 'Pilih minimal satu orang.' };
    if (!s.payerUid) return { ok: false, reason: 'Pilih yang bayar.' };
    return { ok: true };
  }
  if (!s.draft) return { ok: false, reason: 'Isi item atau total dulu.' };
  const read = readDraft(s.draft);
  if (step === 'check' || !read.ok) {
    if (read.totalBad) return { ok: false, reason: 'Isi total sesuai struk.', fix: 'check' };
    if (!read.ok) return { ok: false, reason: 'Ada item yang belum lengkap. Cek yang ditandai.', fix: 'check' };
    if (step === 'check') return { ok: true };
  }
  const split = s.wholeEqual ? equalGate(s, read) : itemGate(s, read, label);
  if (!split.ok) return split;
  if (step === 'review' && !s.title.trim()) return { ok: false, reason: 'Isi nama pengeluaran.' };
  return { ok: true };
}

/**
 * Bagi rata semua splits the total, and keeps the checked lines for the record. Lines that add up to
 * something else are not saved quietly: the person fixes them or says the printed total is right.
 */
function equalGate(s: FlowState, read: ReadDraft): Gate {
  if (splitPeopleOf(s).length === 0) return { ok: false, reason: 'Pilih minimal satu orang.' };
  if (read.lines.length > 0 && read.diff !== null && read.diff !== 0 && !s.totalConfirmed && s.draft) {
    const total = formatAmount(read.totalMinor ?? 0, s.draft.currency);
    return { ok: false, reason: `${mismatchText(read.diff, s.draft.currency)} Cek lagi di Cek hasil scan, atau bagi rata total struk ${total}.`, fix: 'total' };
  }
  return { ok: true };
}

function itemGate(s: FlowState, read: ReadDraft, label: (id: string) => string): Gate {
  if (read.lines.length === 0) return { ok: false, reason: 'Belum ada item. Pakai Bagi rata semua, atau tambah item di Cek hasil scan.', fix: 'check' };
  const { result } = currentSplit(s);
  if (!result) return { ok: false, reason: 'Isi item atau total dulu.', fix: 'check' };
  const names = (ids: string[]) => list(ids.map((id) => read.lines.find((l) => l.id === id)?.name ?? id));
  if (!result.ok) {
    switch (result.reason) {
      case 'unassigned':
        return { ok: false, reason: `${result.lineIds.length} item belum ada yang punya: ${names(result.lineIds)}.` };
      case 'over-assigned':
        return { ok: false, reason: `Unit ${names(result.lineIds)} lebih dari jumlahnya. Kurangi unitnya.` };
      case 'mismatch':
        return { ok: false, reason: `${mismatchText(result.diff, s.draft!.currency)} Cek lagi di Cek hasil scan.`, fix: 'check' };
      case 'negative':
        return {
          ok: false,
          reason: `Diskon bikin bagian ${list(result.personIds.map(label))} jadi minus. Bagi diskonnya ke semua orang, atau ubah diskonnya.`,
          fix: 'spread',
        };
    }
  }
  return { ok: true };
}

/**
 * The expense as createExpense writes it, from a finished flow: `participants` and `shares` hold member
 * uids only, guests sit in `guests` with their exact share, and every share adds up to the total.
 * The private items doc keeps the checked lines: with who had what for an item split, and with no
 * assignments for Bagi rata semua (none when nothing was itemised). Bank and Nomor rekening count only
 * when I am the payer; what I typed before handing the payment to someone else is dropped.
 */
export function buildReceiptExpense(
  s: FlowState,
  tz: string,
  now: Date = new Date(),
): { ok: true; input: ExpenseInput; items: ExpenseItemsDoc | null; account: PayInput | null } | { ok: false; error: string } {
  const title = s.title.trim().replace(/\s+/g, ' ');
  if (!title) return { ok: false, error: 'Isi nama pengeluaran.' };
  const mine = s.payerUid === s.me;
  if (mine && s.bank.trim() && !s.account.trim()) return { ok: false, error: 'Isi juga nomor rekeningnya, atau kosongkan Bank.' };
  const gate = stepGate(s, 'split');
  if (!gate.ok) return { ok: false, error: gate.reason };
  const { read, people, result } = currentSplit(s);
  if (!read || read.totalMinor === null) return { ok: false, error: 'Isi total sesuai struk.' };
  const total = read.totalMinor;

  let all: Record<string, number>;
  let items: ExpenseItemsDoc | null = null;
  const guestNames = Object.fromEntries(s.guests.map((g) => [g.id, g.name]));
  if (s.wholeEqual) {
    all = splitWholeEqually(total, people);
    if (read.lines.length > 0) items = { lines: read.lines, adjustments: read.adjustments, assignments: [], guests: guestNames };
  } else {
    if (!result?.ok) return { ok: false, error: 'Pembagian belum selesai.' };
    all = result.shares;
    const lineIds = new Set(read.lines.map((l) => l.id));
    items = {
      lines: read.lines,
      adjustments: read.adjustments,
      assignments: Object.values(s.assignments)
        .filter((x) => lineIds.has(x.lineId))
        .map((x) => ({
          lineId: x.lineId,
          mode: x.mode,
          portions: Object.fromEntries(Object.entries(x.portions).filter(([p, v]) => v > 0 && people.includes(p))),
        })),
      guests: guestNames,
    };
  }
  const shares = Object.fromEntries(s.members.map((u) => [u, all[u] ?? 0]));
  const guests = Object.fromEntries(s.guests.map((g) => [g.id, { name: g.name, share: all[g.id] ?? 0 }]));
  const sum = Object.values(shares).reduce((a, b) => a + b, 0) + Object.values(guests).reduce((a, g) => a + g.share, 0);
  if (sum !== total) return { ok: false, error: 'Pembagian tidak pas dengan totalnya.' };

  const input: ExpenseInput = {
    title,
    category: s.category.trim() || 'Lainnya',
    amountMinor: total,
    currency: s.draft!.currency,
    payerUid: s.payerUid,
    participants: [...s.members],
    splitMode: s.wholeEqual ? 'equal' : 'items',
    shares,
    receiptUrl: '',
    date: /^\d{4}-\d{2}-\d{2}$/.test(s.date) ? s.date : todayInTz(now, tz),
    ...(s.guests.length > 0 ? { guests } : {}),
  };
  return { ok: true, input, items, account: mine ? payInput(s.account, s.bank) : null };
}
