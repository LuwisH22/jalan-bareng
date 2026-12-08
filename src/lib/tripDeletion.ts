import { collection, doc, getDocsFromServer, writeBatch, type Firestore } from 'firebase/firestore';

/**
 * A subcollection under a trip. `knownIds` collections are deleted by id without being read:
 * private docs (account numbers, receipts, item breakdowns) and photo bytes.
 */
export type DeletionNode = { name: string; knownIds?: readonly string[]; children?: readonly DeletionNode[] };

// Must cover every `match` under /trips/{tripId} in firestore.rules (tests/unit/admin.test.ts checks).
// Members go last, so the trip stays readable to its people until the end.
const TRIP_TREE: readonly DeletionNode[] = [
  { name: 'items', children: [{ name: 'comments' }] },
  { name: 'activity' },
  { name: 'notices' },
  { name: 'polls', children: [{ name: 'votes' }] },
  { name: 'wishes' },
  { name: 'bookings', children: [{ name: 'private', knownIds: ['pay'] }] },
  { name: 'tasks' },
  { name: 'budget' },
  { name: 'expenses', children: [{ name: 'private', knownIds: ['pay', 'receipt', 'items'] }] },
  { name: 'settlements' },
  { name: 'albums' },
  { name: 'highlights' },
  { name: 'media', knownIds: ['cover'] },
  { name: 'packing' },
  { name: 'testSends' },
  { name: 'invites' },
  { name: 'members' },
];

export function tripDeletionPaths(): readonly DeletionNode[] {
  return TRIP_TREE;
}

/** Lists the doc ids in one collection, by its full path. */
export type ListIds = (collectionPath: string) => Promise<string[]>;

async function walk(base: string, nodes: readonly DeletionNode[], list: ListIds, out: string[]): Promise<void> {
  for (const node of nodes) {
    const col = `${base}/${node.name}`;
    const ids = node.knownIds ?? (await list(col));
    for (const id of ids) {
      const path = `${col}/${id}`;
      // A parent goes after its children, so a retry can still find the children through it.
      if (node.children) await walk(path, node.children, list, out);
      out.push(path);
    }
  }
}

/** Every doc path under the trip, children before parents. The trip doc itself is not included. */
export async function collectTripDocPaths(tripId: string, list: ListIds): Promise<string[]> {
  const out: string[] = [];
  await walk(`trips/${tripId}`, TRIP_TREE, list, out);
  return out;
}

export const DELETE_BATCH = 400;

/**
 * Batches in commit order. The trip doc goes in the last batch, with the deleting owner's own
 * membership: the owner's rights rest on that doc, and the Rules only let both go together.
 */
export function planDeletionBatches(paths: string[], tripId: string, uid: string, size = DELETE_BATCH): string[][] {
  const own = `trips/${tripId}/members/${uid}`;
  const body = paths.filter((p) => p !== own);
  const batches: string[][] = [];
  for (let i = 0; i < body.length; i += size) batches.push(body.slice(i, i + size));
  batches.push([...(paths.includes(own) ? [own] : []), `trips/${tripId}`]);
  return batches;
}

export type DeletionProgress = { done: number; total: number };

/**
 * Deletes a trip and everything under it, as an app admin or the trip owner. Reads the ids from the
 * server, never the cache, so nothing is missed. Safe to run again after a failure: it lists what is
 * left and finishes the job.
 */
export async function runTripDeletion(
  db: Firestore,
  tripId: string,
  uid: string,
  opts: { batchSize?: number; onProgress?: (p: DeletionProgress) => void } = {},
): Promise<void> {
  const list: ListIds = async (path) => (await getDocsFromServer(collection(db, path))).docs.map((d) => d.id);
  const paths = await collectTripDocPaths(tripId, list);
  const batches = planDeletionBatches(paths, tripId, uid, opts.batchSize);
  const total = batches.reduce((n, b) => n + b.length, 0);
  let done = 0;
  opts.onProgress?.({ done, total });
  for (const ops of batches) {
    const batch = writeBatch(db);
    for (const p of ops) batch.delete(doc(db, p));
    await batch.commit();
    done += ops.length;
    opts.onProgress?.({ done, total });
  }
}
