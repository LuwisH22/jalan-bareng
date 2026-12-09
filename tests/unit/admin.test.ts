import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  collectTripDocPaths,
  planDeletionBatches,
  tripDeletionPaths,
  type DeletionNode,
} from '../../src/lib/tripDeletion';

type RulesMatch = { path: string[]; body: string };

/**
 * Every `match` block nested under /trips/{tripId} in firestore.rules, as the chain of collection
 * names below the trip (e.g. ['expenses', 'private']) plus the text of its block.
 */
function tripMatches(rules: string): RulesMatch[] {
  // Comments start a line or follow a space; the `//` inside a URL pattern is not one.
  const src = rules.replace(/(^|\s)\/\/[^\n]*/g, '$1');
  const found: RulesMatch[] = [];
  // `own` collects the block's text without its nested match blocks.
  const stack: { path: string[]; depth: number; own: string }[] = [];
  let depth = 0;
  let i = 0;
  const append = (s: string) => {
    const top = stack[stack.length - 1];
    if (top) top.own += s;
  };
  while (i < src.length) {
    const ch = src[i];
    if (ch === "'" || ch === '"') {
      const end = src.indexOf(ch, i + 1);
      if (end < 0) throw new Error(`unclosed string at ${i}`);
      append(src.slice(i, end + 1));
      i = end + 1;
      continue;
    }
    const m = /^match\s+(\S+)\s*\{/.exec(src.slice(i, i + 200));
    if (m && /\W/.test(src[i - 1] ?? ' ')) {
      const segments = m[1].split('/').filter(Boolean);
      const collections = segments.filter((s) => !s.startsWith('{'));
      const parent = stack[stack.length - 1]?.path ?? [];
      depth++;
      stack.push({ path: [...parent, ...collections], depth, own: '' });
      i += m[0].length;
      continue;
    }
    if (ch === '{') depth++;
    if (ch === '}') {
      const top = stack[stack.length - 1];
      if (top && top.depth === depth) {
        stack.pop();
        found.push({ path: top.path, body: top.own });
        depth--;
        i++;
        continue;
      }
      depth--;
    }
    append(ch);
    i++;
  }
  // Keep only blocks below the trip doc, relative to it.
  return found
    .filter((f) => f.path[0] === 'databases' && f.path.includes('trips'))
    .map((f) => ({ path: f.path.slice(f.path.indexOf('trips') + 1), body: f.body }))
    .filter((f) => f.path.length > 0);
}

function flatten(nodes: readonly DeletionNode[], parent: string[] = []): { path: string[]; node: DeletionNode }[] {
  return nodes.flatMap((n) => [{ path: [...parent, n.name], node: n }, ...flatten(n.children ?? [], [...parent, n.name])]);
}

/** Doc ids a block names literally (docId == 'cover', docId in ['pay', 'receipt']). */
function namedIds(body: string): string[] {
  const ids = new Set<string>();
  for (const m of body.matchAll(/docId\s*==\s*'([^']+)'/g)) ids.add(m[1]);
  for (const m of body.matchAll(/docId\s+in\s+\[([^\]]*)\]/g)) {
    for (const s of m[1].matchAll(/'([^']+)'/g)) ids.add(s[1]);
  }
  return [...ids];
}

const rules = readFileSync('firestore.rules', 'utf8');
const key = (p: string[]) => p.join('/');

describe('tripDeletionPaths', () => {
  it('reads the match blocks of firestore.rules', () => {
    const paths = tripMatches(rules).map((m) => key(m.path));
    expect(paths).toContain('members');
    expect(paths).toContain('items/comments');
    expect(paths).toContain('expenses/private');
    expect(paths).toContain('bookings/private');
  });

  it('covers every subcollection the Rules allow under /trips/{tripId}', () => {
    const covered = new Set(flatten(tripDeletionPaths()).map((f) => key(f.path)));
    const missing = tripMatches(rules)
      .map((m) => key(m.path))
      .filter((p) => !covered.has(p));
    expect(missing).toEqual([]);
  });

  it('walks nothing the Rules do not know', () => {
    const inRules = new Set(tripMatches(rules).map((m) => key(m.path)));
    const extra = flatten(tripDeletionPaths())
      .map((f) => key(f.path))
      .filter((p) => !inRules.has(p));
    expect(extra).toEqual([]);
  });

  it('deletes known-id collections by every id the Rules name, without listing them', () => {
    const tree = new Map(flatten(tripDeletionPaths()).map((f) => [key(f.path), f.node]));
    for (const m of tripMatches(rules)) {
      const ids = namedIds(m.body);
      if (ids.length === 0) continue;
      const node = tree.get(key(m.path));
      expect(node?.knownIds, key(m.path)).toBeDefined();
      for (const id of ids) expect(node!.knownIds, `${key(m.path)}/${id}`).toContain(id);
    }
    // private/items is written by the item split; it goes with its expense even before it exists.
    expect(tree.get('expenses/private')?.knownIds).toEqual(expect.arrayContaining(['pay', 'receipt', 'items']));
    expect(tree.get('bookings/private')?.knownIds).toEqual(['pay']);
    expect(tree.get('media')?.knownIds).toEqual(['cover']);
  });
});

/** In-memory trip: collection path to the ids in it. */
function fakeLister(data: Record<string, string[]>) {
  const asked: string[] = [];
  const list = async (collectionPath: string) => {
    asked.push(collectionPath);
    if (/\/(private|media)$/.test(collectionPath)) throw new Error(`listed a private collection: ${collectionPath}`);
    return data[collectionPath] ?? [];
  };
  return { list, asked };
}

describe('collectTripDocPaths', () => {
  const data = {
    'trips/t/items': ['i1', 'i2'],
    'trips/t/items/i1/comments': ['c1'],
    'trips/t/polls': ['p1'],
    'trips/t/polls/p1/votes': ['u1', 'u2'],
    'trips/t/expenses': ['e1'],
    'trips/t/bookings': ['b1'],
    'trips/t/members': ['owner', 'u1'],
  };

  it('puts every child before its parent and never lists private docs', async () => {
    const { list, asked } = fakeLister(data);
    const paths = await collectTripDocPaths('t', list);
    const at = (p: string) => paths.indexOf(p);
    expect(at('trips/t/items/i1/comments/c1')).toBeLessThan(at('trips/t/items/i1'));
    expect(at('trips/t/polls/p1/votes/u2')).toBeLessThan(at('trips/t/polls/p1'));
    for (const id of ['pay', 'receipt', 'items']) {
      expect(at(`trips/t/expenses/e1/private/${id}`)).toBeGreaterThan(-1);
      expect(at(`trips/t/expenses/e1/private/${id}`)).toBeLessThan(at('trips/t/expenses/e1'));
    }
    expect(at('trips/t/bookings/b1/private/pay')).toBeLessThan(at('trips/t/bookings/b1'));
    expect(paths).toContain('trips/t/media/cover');
    expect(paths).not.toContain('trips/t');
    expect(asked.some((p) => p.endsWith('/private') || p.endsWith('/media'))).toBe(false);
  });
});

/**
 * A lister whose answers arrive in rounds, like server round trips: every call made before a round
 * is answered together. Lists done one after another need one round each; lists sent together share one.
 */
function roundLister(data: Record<string, string[]>) {
  let pending: (() => void)[] = [];
  const list = (path: string) => new Promise<string[]>((resolve) => pending.push(() => resolve(data[path] ?? [])));
  const tick = () => new Promise((r) => setTimeout(r, 0));
  async function rounds<T>(work: Promise<T>): Promise<{ result: T; rounds: number }> {
    let result: T | undefined;
    let done = false;
    void work.then((r) => { result = r; done = true; });
    let n = 0;
    while (!done) {
      await tick();
      if (pending.length === 0) continue;
      const now = pending;
      pending = [];
      now.forEach((answer) => answer());
      n++;
    }
    return { result: result as T, rounds: n };
  }
  return { list, rounds };
}

describe('collectTripDocPaths speed', () => {
  // A trip with 20 jadwal items that all have comments and 3 polls that all have votes.
  const data: Record<string, string[]> = { 'trips/t/members': ['owner', 'u1'], 'trips/t/polls': ['p1', 'p2', 'p3'] };
  data['trips/t/items'] = Array.from({ length: 20 }, (_, i) => `i${i}`);
  for (const id of data['trips/t/items']) data[`trips/t/items/${id}/comments`] = ['c1'];
  for (const id of data['trips/t/polls']) data[`trips/t/polls/${id}/votes`] = ['u1'];

  it('lists the whole trip in as many round trips as the tree is deep, not one per collection', async () => {
    const { list, rounds } = roundLister(data);
    const { result: paths, rounds: n } = await rounds(collectTripDocPaths('t', list));
    // Top-level collections together, then every item's comments and every poll's votes together.
    expect(n).toBeLessThanOrEqual(2);
    expect(paths).toContain('trips/t/items/i19/comments/c1');
    expect(paths).toContain('trips/t/polls/p3/votes/u1');
  });

  it('keeps the order: children before parents, members last', async () => {
    const { list, rounds } = roundLister(data);
    const { result: paths } = await rounds(collectTripDocPaths('t', list));
    const at = (p: string) => paths.indexOf(p);
    for (const id of data['trips/t/items']) expect(at(`trips/t/items/${id}/comments/c1`)).toBeLessThan(at(`trips/t/items/${id}`));
    expect(paths.slice(-2)).toEqual(['trips/t/members/owner', 'trips/t/members/u1']);
    expect(at('trips/t/items/i0')).toBeLessThan(at('trips/t/items/i1'));
  });
});

describe('planDeletionBatches', () => {
  const many = Array.from({ length: 1000 }, (_, i) => `trips/t/items/i${i}`);

  it('keeps every batch at 400 writes or fewer and deletes the trip doc last', () => {
    const batches = planDeletionBatches([...many, 'trips/t/members/u1'], 't', 'admin');
    expect(batches.every((b) => b.length > 0 && b.length <= 400)).toBe(true);
    expect(batches.flat()).toHaveLength(1002);
    expect(batches.flat().at(-1)).toBe('trips/t');
    expect(batches.at(-1)).toEqual(['trips/t']);
  });

  it("deletes the deleting owner's own membership together with the trip doc", () => {
    const batches = planDeletionBatches(['trips/t/members/owner', ...many, 'trips/t/members/u1'], 't', 'owner');
    expect(batches.at(-1)).toEqual(['trips/t/members/owner', 'trips/t']);
    expect(batches.slice(0, -1).flat()).not.toContain('trips/t/members/owner');
  });

  it('finishes with the trip doc alone when nothing else is left (a retry)', () => {
    expect(planDeletionBatches([], 't', 'owner')).toEqual([['trips/t']]);
  });
});
