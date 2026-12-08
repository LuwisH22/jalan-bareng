import { describe, expect, it } from 'vitest';
import { splitEqual } from '../../src/lib/money';
import type { Adjustment, ReceiptLine } from '../../src/lib/receiptParse';
import { receiptDiff, splitReceipt, splitWholeEqually, type LineAssignment } from '../../src/lib/receiptSplit';

const line = (id: string, amountMinor: number, qty: number | null = null): ReceiptLine => ({
  id,
  name: id,
  qty,
  amountMinor,
  flagged: false,
});
const sum = (r: Record<string, number>) => Object.values(r).reduce((a, b) => a + b, 0);

function okSplit(i: Parameters<typeof splitReceipt>[0]) {
  const r = splitReceipt(i);
  if (!r.ok) throw new Error(`expected ok, got ${JSON.stringify(r)}`);
  return r;
}

describe('splitReceipt', () => {
  it('splits a shared dish equally, extra minor units going to the earlier people', () => {
    const r = okSplit({
      lines: [line('l1', 100000)],
      assignments: [{ lineId: 'l1', mode: 'equal', portions: { a: 1, b: 1, c: 1 } }],
      adjustments: [],
      totalMinor: 100000,
      people: ['a', 'b', 'c'],
    });
    expect(r.shares).toEqual({ a: 33334, b: 33333, c: 33333 });
    expect(r.items.a).toEqual([{ lineId: 'l1', amountMinor: 33334 }]);
  });

  it('charges unit counts of a multi-unit line', () => {
    const r = okSplit({
      lines: [line('sate', 60000, 3)],
      assignments: [{ lineId: 'sate', mode: 'units', portions: { a: 2, b: 1 } }],
      adjustments: [],
      totalMinor: 60000,
      people: ['a', 'b'],
    });
    expect(r.shares).toEqual({ a: 40000, b: 20000 });
  });

  it('applies tax and discount by item subtotal and sums exactly with a shared multi-unit line', () => {
    const adjustments: Adjustment[] = [
      { id: 'd', kind: 'discount', amountMinor: 10000, mode: 'proportional' },
      { id: 't', kind: 'tax', amountMinor: 9000, mode: 'proportional' },
    ];
    const r = okSplit({
      lines: [line('l1', 60000), line('l2', 40000)],
      assignments: [
        { lineId: 'l1', mode: 'equal', portions: { a: 1 } },
        { lineId: 'l2', mode: 'equal', portions: { b: 1 } },
      ],
      adjustments,
      totalMinor: 99000,
      people: ['a', 'b'],
    });
    expect(r.shares).toEqual({ a: 59400, b: 39600 });

    const odd = okSplit({
      lines: [line('kopi', 56000, 2), line('mie', 64000, 2), line('kentang', 35000)],
      assignments: [
        { lineId: 'kopi', mode: 'units', portions: { a: 1, c: 1 } },
        { lineId: 'mie', mode: 'units', portions: { b: 2 } },
        { lineId: 'kentang', mode: 'equal', portions: { a: 1, b: 1, c: 1 } },
      ],
      adjustments: [
        { id: 'd', kind: 'discount', amountMinor: 15500, mode: 'proportional' },
        { id: 's', kind: 'service', amountMinor: 6975, mode: 'proportional' },
        { id: 't', kind: 'tax', amountMinor: 14648, mode: 'proportional' },
      ],
      totalMinor: 161123,
      people: ['a', 'b', 'c'],
    });
    expect(sum(odd.shares)).toBe(161123);
  });

  it('applies an item-tied adjustment to that item holders only, and ignores included ones', () => {
    const r = okSplit({
      lines: [line('sate', 60000, 3), line('teh', 10000)],
      assignments: [
        { lineId: 'sate', mode: 'units', portions: { a: 2, b: 1 } },
        { lineId: 'teh', mode: 'equal', portions: { c: 1 } },
      ],
      adjustments: [
        { id: 'd', kind: 'discount', amountMinor: 6000, mode: { lineId: 'sate' } },
        { id: 'v', kind: 'tax', amountMinor: 4580, mode: 'included' },
      ],
      totalMinor: 64000,
      people: ['a', 'b', 'c'],
    });
    expect(r.shares).toEqual({ a: 36000, b: 18000, c: 10000 });
    expect(r.items.a).toEqual([{ lineId: 'sate', amountMinor: 40000 }]);
  });

  it('never lets units across people exceed the line quantity', () => {
    const base = { lines: [line('sate', 60000, 3)], adjustments: [], totalMinor: 60000, people: ['a', 'b'] };
    expect(splitReceipt({ ...base, assignments: [{ lineId: 'sate', mode: 'units', portions: { a: 2, b: 2 } }] })).toEqual({
      ok: false,
      reason: 'over-assigned',
      lineIds: ['sate'],
    });
    const twice: LineAssignment[] = [
      { lineId: 'sate', mode: 'units', portions: { a: 3 } },
      { lineId: 'sate', mode: 'equal', portions: { b: 1 } },
    ];
    expect(splitReceipt({ ...base, assignments: twice })).toEqual({ ok: false, reason: 'over-assigned', lineIds: ['sate'] });
    expect(splitReceipt({ ...base, assignments: [{ lineId: 'sate', mode: 'units', portions: { a: 1.5, b: 1.5 } }] })).toEqual({
      ok: false,
      reason: 'over-assigned',
      lineIds: ['sate'],
    });
  });

  it('blocks unassigned lines, including leftover units and people outside the split', () => {
    const r = splitReceipt({
      lines: [line('l1', 10000), line('l2', 30000, 3), line('l3', 5000), line('l4', 2000)],
      assignments: [
        { lineId: 'l1', mode: 'equal', portions: { a: 1 } },
        { lineId: 'l2', mode: 'units', portions: { a: 2 } },
        { lineId: 'l4', mode: 'equal', portions: { stranger: 1 } },
      ],
      adjustments: [],
      totalMinor: 47000,
      people: ['a'],
    });
    expect(r).toEqual({ ok: false, reason: 'unassigned', lineIds: ['l2', 'l3', 'l4'] });
  });

  it('reports a mismatch with the signed difference', () => {
    const i = {
      lines: [line('l1', 50000)],
      assignments: [{ lineId: 'l1', mode: 'equal' as const, portions: { a: 1 } }],
      adjustments: [{ id: 't', kind: 'tax' as const, amountMinor: 5000, mode: 'proportional' as const }],
      people: ['a'],
    };
    expect(splitReceipt({ ...i, totalMinor: 52000 })).toEqual({ ok: false, reason: 'mismatch', diff: 3000 });
    expect(splitReceipt({ ...i, totalMinor: 56000 })).toEqual({ ok: false, reason: 'mismatch', diff: -1000 });
    expect(receiptDiff(i.lines, i.adjustments, 55000)).toBe(0);
  });

  it('breaks rounding ties by people order', () => {
    const run = (people: string[]) =>
      okSplit({
        lines: [line('l1', 100)],
        assignments: [{ lineId: 'l1', mode: 'equal', portions: { a: 1, b: 1, c: 1 } }],
        adjustments: [],
        totalMinor: 100,
        people,
      }).shares;
    expect(run(['c', 'b', 'a'])).toEqual({ c: 34, b: 33, a: 33 });
    expect(run(['b', 'a', 'c'])).toEqual({ b: 34, a: 33, c: 33 });
    expect(run(['b', 'a', 'c'])).toEqual(run(['b', 'a', 'c']));
  });

  it('treats a guest id like any other person', () => {
    const r = okSplit({
      lines: [line('l1', 45000), line('l2', 30000, 2)],
      assignments: [
        { lineId: 'l1', mode: 'equal', portions: { g_x9k2: 1 } },
        { lineId: 'l2', mode: 'units', portions: { u_1: 1, g_x9k2: 1 } },
      ],
      adjustments: [{ id: 's', kind: 'service', amountMinor: 7500, mode: 'proportional' }],
      totalMinor: 82500,
      people: ['u_1', 'g_x9k2'],
    });
    expect(r.shares).toEqual({ u_1: 16500, g_x9k2: 66000 });
    expect(r.items.g_x9k2).toEqual([
      { lineId: 'l1', amountMinor: 45000 },
      { lineId: 'l2', amountMinor: 15000 },
    ]);
  });

  it('refuses a split that would leave someone below zero', () => {
    const two: LineAssignment[] = [
      { lineId: 'l1', mode: 'equal', portions: { a: 1 } },
      { lineId: 'l2', mode: 'equal', portions: { b: 1 } },
    ];
    expect(
      splitReceipt({
        lines: [line('l1', 45000), line('l2', 5000)],
        assignments: two,
        adjustments: [{ id: 'd', kind: 'discount', amountMinor: 20000, mode: { lineId: 'l2' } }],
        totalMinor: 30000,
        people: ['a', 'b'],
      }),
    ).toEqual({ ok: false, reason: 'negative', personIds: ['b'] });
    expect(
      splitReceipt({
        lines: [line('l1', 10000), line('l2', 5000)],
        assignments: two,
        adjustments: [{ id: 'd', kind: 'discount', amountMinor: 20000, mode: 'proportional' }],
        totalMinor: -5000,
        people: ['a', 'b'],
      }),
    ).toEqual({ ok: false, reason: 'negative', personIds: ['a', 'b'] });
  });

  it('gives people without items a zero share and an empty item list', () => {
    const r = okSplit({
      lines: [line('l1', 20000)],
      assignments: [{ lineId: 'l1', mode: 'equal', portions: { a: 1 } }],
      adjustments: [],
      totalMinor: 20000,
      people: ['a', 'b'],
    });
    expect(r.shares).toEqual({ a: 20000, b: 0 });
    expect(r.items.b).toEqual([]);
  });
});

describe('splitWholeEqually', () => {
  it('reuses splitEqual and sums to the total', () => {
    const shares = splitWholeEqually(100000, ['u_b', 'g_a1', 'u_c']);
    expect(shares).toEqual(splitEqual(100000, ['u_b', 'g_a1', 'u_c']));
    expect(sum(shares)).toBe(100000);
  });
});

/** mulberry32: small seeded generator so the property cases are the same on every run. */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Independent floating-point model of the split rules, used to check why a split was refused. */
function reference(lines: ReceiptLine[], assignments: LineAssignment[], adjustments: Adjustment[], people: string[]) {
  const signedAmount = (a: Adjustment) => (a.kind === 'discount' ? -a.amountMinor : a.amountMinor);
  const tied: Record<string, number> = {};
  let prop = 0;
  for (const a of adjustments) {
    if (a.mode === 'included') continue;
    if (typeof a.mode === 'object') tied[a.mode.lineId] = (tied[a.mode.lineId] ?? 0) + signedAmount(a);
    else prop += signedAmount(a);
  }
  const net: Record<string, number> = Object.fromEntries(people.map((p) => [p, 0]));
  const negativeHolders = new Set<string>();
  for (const l of lines) {
    const a = assignments.find((x) => x.lineId === l.id) as LineAssignment;
    const amount = l.amountMinor + (tied[l.id] ?? 0);
    const holders = people.filter((p) => (a.portions[p] ?? 0) > 0);
    for (const p of holders) {
      net[p] += a.mode === 'units' ? (amount * a.portions[p]) / (l.qty ?? 1) : amount / holders.length;
      if (amount < 0) negativeHolders.add(p);
    }
  }
  const T = Object.values(net).reduce((x, y) => x + y, 0);
  const exact = Object.fromEntries(people.map((p) => [p, net[p] + (T > 0 ? (prop * net[p]) / T : prop / people.length)]));
  return { negativeHolders, exact };
}

describe('splitReceipt properties (seeded)', () => {
  const rand = rng(20261208);
  const int = (lo: number, hi: number) => lo + Math.floor(rand() * (hi - lo + 1));
  const pick = <T,>(xs: T[]) => xs[int(0, xs.length - 1)];

  it('sums exactly to the total, never charges a unit twice and never goes below zero', () => {
    let okCases = 0;
    let negativeCases = 0;
    for (let n = 0; n < 500; n++) {
      const people = ['u_a', 'u_b', 'g_c1', 'u_d', 'g_e2'].slice(0, int(1, 5));
      const lines = Array.from({ length: int(1, 7) }, (_, k) => line(`l${k}`, int(0, pick([20000, 400000])), pick([null, 1, 2, 3, 4, 7])));
      const assignments: LineAssignment[] = lines.map((l) => {
        const qty = l.qty ?? 1;
        if (rand() < 0.5) {
          const portions: Record<string, number> = {};
          for (let u = 0; u < qty; u++) {
            const p = pick(people);
            portions[p] = (portions[p] ?? 0) + 1;
          }
          return { lineId: l.id, mode: 'units', portions };
        }
        const holders = people.filter(() => rand() < 0.6);
        return { lineId: l.id, mode: 'equal', portions: Object.fromEntries((holders.length ? holders : [people[0]]).map((p) => [p, 1])) };
      });
      const adjustments: Adjustment[] = Array.from({ length: int(0, 4) }, (_, k) => ({
        id: `a${k}`,
        kind: pick(['discount', 'tax', 'service'] as const),
        amountMinor: int(0, 30000),
        mode: pick<Adjustment['mode']>(['proportional', 'proportional', 'included', { lineId: pick(lines).id }]),
      }));
      const totalMinor = receiptDiff(lines, adjustments, 0);
      const r = splitReceipt({ lines, assignments, adjustments, totalMinor, people });
      const ref = reference(lines, assignments, adjustments, people);
      if (!r.ok && r.reason === 'negative') {
        negativeCases++;
        expect(r.personIds.length).toBeGreaterThan(0);
        // Every refused person holds a line pushed below zero or has an exact share below zero.
        for (const p of r.personIds) expect(ref.negativeHolders.has(p) || ref.exact[p] < 1e-6).toBe(true);
      } else {
        if (!r.ok) throw new Error(`case ${n}: ${JSON.stringify(r)}`);
        okCases++;
        expect(ref.negativeHolders.size).toBe(0);
        expect(sum(r.shares)).toBe(totalMinor);
        expect(Object.values(r.shares).every((v) => Number.isSafeInteger(v) && v >= 0)).toBe(true);
        for (const l of lines) {
          const perPerson = people.map((p) => r.items[p].filter((it) => it.lineId === l.id));
          expect(perPerson.every((xs) => xs.length <= 1)).toBe(true);
          expect(perPerson.flat().reduce((a, it) => a + it.amountMinor, 0)).toBe(l.amountMinor);
        }
      }

      const overLine = pick(lines);
      const overQty = overLine.qty ?? 1;
      const over = assignments.map((a) =>
        a.lineId === overLine.id ? { lineId: a.lineId, mode: 'units' as const, portions: { [people[0]]: overQty + int(1, 3) } } : a,
      );
      expect(splitReceipt({ lines, assignments: over, adjustments, totalMinor, people })).toEqual({
        ok: false,
        reason: 'over-assigned',
        lineIds: [overLine.id],
      });

      const diff = int(1, 5000) * pick([1, -1]);
      expect(splitReceipt({ lines, assignments, adjustments, totalMinor: totalMinor - diff, people })).toEqual({
        ok: false,
        reason: 'mismatch',
        diff,
      });
    }
    expect(okCases).toBeGreaterThan(300);
    expect(negativeCases).toBeGreaterThan(10);
  });
});
