export const QUEUE_GRACE_MS = 3000;

/**
 * Firestore resolves a write only when the server acknowledges it, which offline means never.
 * This waits up to graceMs: an answer in time gives 'saved' (or the rejection); after that the
 * write counts as accepted locally ('queued') and carries on in the background, and a later
 * rejection goes to onLateError.
 */
export function settleOrQueue(
  write: Promise<unknown>,
  onLateError: (e: unknown) => void,
  graceMs = QUEUE_GRACE_MS,
): Promise<'saved' | 'queued'> {
  return new Promise((resolve, reject) => {
    let late = false;
    const timer = setTimeout(() => {
      late = true;
      resolve('queued');
    }, graceMs);
    write.then(
      () => {
        if (late) return;
        clearTimeout(timer);
        resolve('saved');
      },
      (e: unknown) => {
        if (late) return onLateError(e);
        clearTimeout(timer);
        reject(e);
      },
    );
  });
}
