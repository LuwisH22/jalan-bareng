/**
 * One receipt scan at a time. `start` cancels the run before it (a retake or a Thai re-read) and returns
 * the new run's id and signal; `stop` cancels the current run (the sheet closed). Results of a run that is
 * no longer current are dropped.
 */
export function createScanRuns() {
  let last = 0;
  let ctrl: AbortController | null = null;
  return {
    start(): { id: number; signal: AbortSignal } {
      ctrl?.abort();
      ctrl = new AbortController();
      return { id: ++last, signal: ctrl.signal };
    },
    stop(): void {
      ctrl?.abort();
      ctrl = null;
    },
    isCurrent(id: number): boolean {
      return id === last && ctrl !== null && !ctrl.signal.aborted;
    },
  };
}
