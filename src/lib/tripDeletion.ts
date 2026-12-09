import { collection, doc, getDocFromServer, getDocsFromServer, updateDoc, writeBatch, type Firestore } from 'firebase/firestore';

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

/**
 * The doc paths under `base`, children before their parent, in tree order. Every list at one depth is
 * sent together, so a trip costs as many round trips as the tree is deep rather than one per collection.
 */
async function walk(base: string, nodes: readonly DeletionNode[], list: ListIds): Promise<string[]> {
  const perNode = await Promise.all(
    nodes.map(async (node) => {
      const col = `${base}/${node.name}`;
      const ids = node.knownIds ?? (await list(col));
      const perDoc = await Promise.all(
        ids.map(async (id) => {
          const path = `${col}/${id}`;
          // A parent goes after its children, so a retry can still find the children through it.
          const children = node.children ? await walk(path, node.children, list) : [];
          return [...children, path];
        }),
      );
      return perDoc.flat();
    }),
  );
  return perNode.flat();
}

/** Every doc path under the trip, children before parents. The trip doc itself is not included. */
export function collectTripDocPaths(tripId: string, list: ListIds): Promise<string[]> {
  return walk(`trips/${tripId}`, TRIP_TREE, list);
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
 * Deletes a trip and everything under it, as an app admin or the trip owner. First marks the trip
 * `deleting: true`: the Rules only allow the broad list and delete while that marker is set. Reads
 * the ids from the server, never the cache, so nothing is missed. Safe to run again after a failure:
 * the marker stays until the trip doc goes in the last batch, and a rerun lists what is left.
 * Before that last batch the trip is listed again: a member's write that landed during the walk (an
 * offline-queued expense, an activity entry) goes first, since nobody could remove it once the trip is gone.
 * `onProgress` is awaited when it returns a promise.
 */
export async function runTripDeletion(
  db: Firestore,
  tripId: string,
  uid: string,
  opts: { batchSize?: number; onProgress?: (p: DeletionProgress) => unknown } = {},
): Promise<void> {
  const tripRef = doc(db, 'trips', tripId);
  // A server read first, so an offline start fails at once instead of queueing the marker.
  const trip = await getDocFromServer(tripRef);
  if (!trip.exists()) return;
  if (trip.get('deleting') !== true) await updateDoc(tripRef, { deleting: true });
  const list: ListIds = async (path) => (await getDocsFromServer(collection(db, path))).docs.map((d) => d.id);
  const paths = await collectTripDocPaths(tripId, list);
  const batches = planDeletionBatches(paths, tripId, uid, opts.batchSize);
  const last = batches.pop()!;
  let total = batches.reduce((n, b) => n + b.length, 0) + last.length;
  let done = 0;
  const commit = async (ops: string[]) => {
    const batch = writeBatch(db);
    for (const p of ops) batch.delete(doc(db, p));
    await batch.commit();
    done += ops.length;
    await opts.onProgress?.({ done, total });
  };
  await opts.onProgress?.({ done, total });
  for (const ops of batches) await commit(ops);
  // Anything the second walk finds that the first did not was written in the meantime.
  const seen = new Set(paths);
  const late = (await collectTripDocPaths(tripId, list)).filter((p) => !seen.has(p));
  total += late.length;
  const size = opts.batchSize ?? DELETE_BATCH;
  for (let i = 0; i < late.length; i += size) await commit(late.slice(i, i + size));
  await commit(last);
}
