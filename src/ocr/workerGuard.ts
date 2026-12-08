/** Why a scan gave no text: the OCR files did not load (offline, first use), reading failed, or it was cancelled. */
export class OcrError extends Error {
  constructor(public kind: 'load' | 'read' | 'aborted') {
    super(kind);
    this.name = 'OcrError';
  }
}

/**
 * Loads the OCR worker unless the scan is cancelled. A worker that finishes loading after the cancel
 * (the sheet closed, or a retake started a newer scan) is stopped at once and never reads anything.
 */
export async function loadUnlessAborted<W extends { terminate: () => Promise<unknown> }>(load: () => Promise<W>, signal?: AbortSignal): Promise<W> {
  if (signal?.aborted) throw new OcrError('aborted');
  let worker: W;
  try {
    worker = await load();
  } catch {
    throw new OcrError(signal?.aborted ? 'aborted' : 'load');
  }
  if (signal?.aborted) {
    void worker.terminate().catch(() => undefined);
    throw new OcrError('aborted');
  }
  return worker;
}
