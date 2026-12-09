import { describe, expect, it } from 'vitest';
import { elapsedSince, loaderPhase, nextActiveSince, SHOW_AFTER_MS, SLOW_AFTER_MS } from '../../src/lib/loaderPhase';

describe('loaderPhase', () => {
  it('stays hidden for the first 400 ms, then shows, then says the connection is slow at 12 s', () => {
    expect(loaderPhase(0)).toBe('hidden');
    expect(loaderPhase(399)).toBe('hidden');
    expect(loaderPhase(400)).toBe('shown');
    expect(loaderPhase(11999)).toBe('shown');
    expect(loaderPhase(12000)).toBe('slow');
  });

  it('uses the agreed delays', () => {
    expect(SHOW_AFTER_MS).toBe(400);
    expect(SLOW_AFTER_MS).toBe(12000);
  });
});

describe('elapsedSince', () => {
  it('is zero while not active, and the time since the wait began otherwise', () => {
    expect(elapsedSince(null, 5000)).toBe(0);
    expect(elapsedSince(1000, 1000)).toBe(0);
    expect(elapsedSince(1000, 1450)).toBe(450);
  });

  it('never goes negative when the clock read is older than the start', () => {
    expect(elapsedSince(2000, 1500)).toBe(0);
  });
});

describe('nextActiveSince (Review Focus 3)', () => {
  it('starts the wait when checking begins', () => {
    expect(nextActiveSince(null, true, 1000)).toBe(1000);
  });

  it('re-renders while still checking keep the original start, so the loader does not restart its delay', () => {
    let since = nextActiveSince(null, true, 1000);
    for (const now of [1100, 1300, 1399, 1800]) since = nextActiveSince(since, true, now);
    expect(since).toBe(1000);
    expect(loaderPhase(elapsedSince(since, 1800))).toBe('shown');
  });

  it('only a real return to checking (false, then true) restarts the 400 ms delay', () => {
    let since = nextActiveSince(null, true, 1000);
    since = nextActiveSince(since, false, 1500);
    expect(since).toBeNull();
    since = nextActiveSince(since, true, 1600);
    expect(since).toBe(1600);
    expect(loaderPhase(elapsedSince(since, 1700))).toBe('hidden');
  });
});
