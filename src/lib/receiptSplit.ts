import { splitEqual } from './money';
import type { Adjustment, ReceiptLine } from './receiptParse';

/** Units (units mode) or a share marker (equal mode: any value above 0 joins the split) per person id. */
export type Portions = Record<string /* personId */, number /* units or weight */>;
export type LineAssignment = { lineId: string; portions: Portions; mode: 'units' | 'equal' };

export type SplitInput = {
  lines: ReceiptLine[];
  assignments: LineAssignment[];
  adjustments: Adjustment[];
  totalMinor: number;
  people: string[];
};

export type SplitResult =
  | { ok: true; shares: Record<string, number>; items: Record<string, { lineId: string; amountMinor: number }[]> }
  | { ok: false; reason: 'unassigned'; lineIds: string[] }
  | { ok: false; reason: 'mismatch'; diff: number }
  | { ok: false; reason: 'over-assigned'; lineIds: string[] }
  | { ok: false; reason: 'negative'; personIds: string[] };

const signed = (a: Adjustment) => (a.kind === 'discount' ? -a.amountMinor : a.amountMinor);

/** Lines plus every adjustment not already in an item price, minus the total. 0 means the receipt adds up. */
export function receiptDiff(lines: ReceiptLine[], adjustments: Adjustment[], totalMinor: number): number {
  const items = lines.reduce((s, l) => s + l.amountMinor, 0);
  const adj = adjustments.reduce((s, a) => s + (a.mode === 'included' ? 0 : signed(a)), 0);
  return items + adj - totalMinor;
}

/** The explicit "Bagi rata semua" split of the whole receipt. */
export function splitWholeEqually(totalMinor: number, people: string[]): Record<string, number> {
  return splitEqual(totalMinor, people);
}

const floorDiv = (n: bigint, d: bigint) => (n % d !== 0n && n < 0n ? n / d - 1n : n / d);
const gcd = (a: bigint, b: bigint): bigint => (b === 0n ? a : gcd(b, a % b));

/**
 * Integers for exact values nums[k] / den (den > 0) that sum to `total`: everyone gets the floor, the
 * leftover minor units go to the largest remainders, ties to the earlier index.
 */
function largestRemainder(nums: bigint[], den: bigint, total: number): number[] {
  const floors = nums.map((n) => floorDiv(n, den));
  const rems = nums.map((n, k) => n - floors[k] * den);
  let left = BigInt(total) - floors.reduce((a, b) => a + b, 0n);
  const order = nums.map((_, k) => k).sort((a, b) => (rems[a] === rems[b] ? a - b : rems[a] > rems[b] ? -1 : 1));
  for (const k of order) {
    if (left <= 0n) break;
    floors[k] += 1n;
    left -= 1n;
  }
  return floors.map(Number);
}

type Plan = { line: ReceiptLine; weights: bigint[]; den: bigint };

/**
 * Item-by-item split. Units mode charges amount * units / qty (qty missing counts as 1) and the units may
 * not exceed qty; equal mode splits the line evenly between everyone with a portion above 0. Adjustments
 * tied to a line follow that line's holders; proportional ones follow each person's item subtotal (after
 * tied adjustments); included ones are already in the prices. Values stay exact until one final
 * largest-remainder rounding (ties by `people` order), so the shares sum to `totalMinor` exactly.
 * Portions for ids outside `people` are not charged, which leaves their units unassigned. A line whose
 * tied adjustments take it below 0, or any share below 0, is refused as 'negative'.
 */
export function splitReceipt(i: SplitInput): SplitResult {
  const people = [...new Set(i.people)];
  const lineIds = new Set(i.lines.map((l) => l.id));
  const byLine = new Map<string, LineAssignment>();
  const over = new Set<string>();
  for (const a of i.assignments) {
    if (!lineIds.has(a.lineId)) continue;
    if (byLine.has(a.lineId)) over.add(a.lineId);
    else byLine.set(a.lineId, a);
  }

  const plans: Plan[] = [];
  const unassigned: string[] = [];
  for (const line of i.lines) {
    const a = byLine.get(line.id);
    if (!a) {
      unassigned.push(line.id);
      continue;
    }
    const raw = people.map((p) => a.portions[p] ?? 0);
    if (a.mode === 'units') {
      const qty = line.qty !== null && Number.isInteger(line.qty) && line.qty > 0 ? line.qty : 1;
      const used = raw.reduce((s, v) => s + v, 0);
      if (raw.some((v) => !Number.isInteger(v) || v < 0) || used > qty) over.add(line.id);
      else if (used < qty) unassigned.push(line.id);
      else plans.push({ line, weights: raw.map(BigInt), den: BigInt(qty) });
    } else {
      const weights = raw.map((v): bigint => (v > 0 ? 1n : 0n));
      const holders = weights.reduce((s, w) => s + w, 0n);
      if (holders === 0n) unassigned.push(line.id);
      else plans.push({ line, weights, den: holders });
    }
  }
  if (over.size) return { ok: false, reason: 'over-assigned', lineIds: i.lines.map((l) => l.id).filter((id) => over.has(id)) };
  // With nobody picked, an amount (even adjustments alone) has no one to land on.
  if (unassigned.length || (!people.length && i.totalMinor !== 0)) return { ok: false, reason: 'unassigned', lineIds: unassigned };
  const diff = receiptDiff(i.lines, i.adjustments, i.totalMinor);
  if (diff !== 0) return { ok: false, reason: 'mismatch', diff };

  const tied = new Map<string, number>();
  let proportional = 0;
  for (const adj of i.adjustments) {
    if (adj.mode === 'included') continue;
    if (typeof adj.mode === 'object' && lineIds.has(adj.mode.lineId)) {
      tied.set(adj.mode.lineId, (tied.get(adj.mode.lineId) ?? 0) + signed(adj));
    } else proportional += signed(adj);
  }

  // Each person's item subtotal (tied adjustments included) is net[k] / L.
  const L = plans.reduce((acc, p) => (acc * p.den) / gcd(acc, p.den), 1n);
  const net = people.map(() => 0n);
  const items: Record<string, { lineId: string; amountMinor: number }[]> = Object.fromEntries(people.map((p) => [p, []]));
  const negative = new Set<number>();
  for (const p of plans) {
    const amount = BigInt(p.line.amountMinor + (tied.get(p.line.id) ?? 0));
    p.weights.forEach((w, k) => {
      net[k] += amount * w * (L / p.den);
      if (amount < 0n && w > 0n) negative.add(k);
    });
    const parts = largestRemainder(
      p.weights.map((w) => BigInt(p.line.amountMinor) * w),
      p.den,
      p.line.amountMinor,
    );
    p.weights.forEach((w, k) => w > 0n && items[people[k]].push({ lineId: p.line.id, amountMinor: parts[k] }));
  }

  // Exact share k is nums[k] / den: net[k] / L plus its part of the proportional adjustments.
  const T = net.reduce((a, b) => a + b, 0n);
  const prop = BigInt(proportional);
  let nums = net;
  let den = L;
  if (prop !== 0n && T > 0n) {
    nums = net.map((n) => n * (T + prop * L));
    den = L * T;
  } else if (prop !== 0n && people.length) {
    // Nothing to weigh by: spread the adjustments evenly.
    const n = BigInt(people.length);
    nums = net.map((x) => x * n + prop * L);
    den = L * n;
  }
  const rounded = largestRemainder(nums, den, i.totalMinor);
  // A discount bigger than what someone ordered would make them owed money: the user must fix it.
  rounded.forEach((v, k) => v < 0 && negative.add(k));
  if (negative.size) return { ok: false, reason: 'negative', personIds: people.filter((_, k) => negative.has(k)) };
  return { ok: true, shares: Object.fromEntries(people.map((p, k) => [p, rounded[k]])), items };
}
