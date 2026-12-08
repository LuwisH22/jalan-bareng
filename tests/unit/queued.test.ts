import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { settleOrQueue } from '../../src/lib/queued';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

function deferred() {
  let resolve!: () => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<void>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('settleOrQueue', () => {
  it('reports saved when the server answers within the grace period', async () => {
    const w = deferred();
    const r = settleOrQueue(w.promise, () => undefined);
    await vi.advanceTimersByTimeAsync(500);
    w.resolve();
    await expect(r).resolves.toBe('saved');
  });
  it('passes on a rejection that arrives within the grace period', async () => {
    const w = deferred();
    const r = settleOrQueue(w.promise, () => undefined);
    const caught = r.catch((e) => e);
    w.reject(new Error('permission-denied'));
    expect(String(await caught)).toContain('permission-denied');
  });
  it('treats a write with no answer after three seconds as queued on the device', async () => {
    const w = deferred();
    const r = settleOrQueue(w.promise, () => undefined);
    await vi.advanceTimersByTimeAsync(2999);
    let done = false;
    void r.then(() => (done = true));
    await Promise.resolve();
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await expect(r).resolves.toBe('queued');
  });
  it('reports a later rejection through the callback', async () => {
    const w = deferred();
    const late = vi.fn();
    const r = settleOrQueue(w.promise, late);
    await vi.advanceTimersByTimeAsync(3000);
    await expect(r).resolves.toBe('queued');
    w.reject(new Error('ditolak'));
    await vi.advanceTimersByTimeAsync(0);
    expect(late).toHaveBeenCalledOnce();
  });
});
