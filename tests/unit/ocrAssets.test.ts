import { describe, expect, it, vi } from 'vitest';
import { formatMb, isCacheableOcrResponse, OCR_CACHE, OCR_SIZES, ocrDownloadBytes } from '../../src/lib/ocrAssets';
import { createScanRuns } from '../../src/lib/scanRuns';
import { loadUnlessAborted, OcrError } from '../../src/ocr/workerGuard';

const SIZES = {
  'worker.min.js': 100,
  'core/a.wasm.js': 3000,
  'core/b.wasm.js': 3500,
  'lang/ind.traineddata.gz': 1000,
  'lang/eng.traineddata.gz': 2000,
  'lang/tha.traineddata.gz': 900,
};

describe('OCR download size', () => {
  it('counts the worker, the largest core and each language not yet stored', () => {
    expect(ocrDownloadBytes(['ind', 'eng'], new Set(), SIZES)).toBe(100 + 3500 + 1000 + 2000);
    const afterIndonesian = new Set(['worker.min.js', 'core/a.wasm.js', 'lang/ind.traineddata.gz', 'lang/eng.traineddata.gz']);
    expect(ocrDownloadBytes(['ind', 'eng'], afterIndonesian, SIZES)).toBe(0);
    expect(ocrDownloadBytes(['tha', 'eng'], afterIndonesian, SIZES)).toBe(900);
  });

  it('comes from the installed files at build time', () => {
    expect(OCR_CACHE).toMatch(/^ocr-tesseract-\d+\.\d+\.\d+(-\d+\.\d+\.\d+){4}$/);
    expect(Object.keys(OCR_SIZES).sort()).toEqual([
      'core/tesseract-core-lstm.wasm.js',
      'core/tesseract-core-relaxedsimd-lstm.wasm.js',
      'core/tesseract-core-simd-lstm.wasm.js',
      'lang/eng.traineddata.gz',
      'lang/ind.traineddata.gz',
      'lang/tha.traineddata.gz',
      'worker.min.js',
    ]);
    // A first Indonesian scan is several megabytes, not "about 1 MB".
    expect(ocrDownloadBytes(['ind', 'eng'], new Set())).toBeGreaterThan(5 * 1048576);
  });

  it('reads as Indonesian megabytes', () => {
    expect(formatMb(8180000)).toBe('7,8 MB');
    expect(formatMb(896631)).toBe('0,9 MB');
  });
});

describe('scan runs', () => {
  it('cancels the earlier scan when a new one starts, and all of them on close', () => {
    const runs = createScanRuns();
    const a = runs.start();
    const b = runs.start();
    expect(a.signal.aborted).toBe(true);
    expect(runs.isCurrent(a.id)).toBe(false);
    expect(runs.isCurrent(b.id)).toBe(true);
    runs.stop();
    expect(b.signal.aborted).toBe(true);
    expect(runs.isCurrent(b.id)).toBe(false);
  });
});

describe('loading the OCR worker', () => {
  it('stops a worker that finishes loading after the scan was cancelled', async () => {
    const ctrl = new AbortController();
    const worker = { terminate: vi.fn(() => Promise.resolve()) };
    let resolve!: (w: typeof worker) => void;
    const loading = loadUnlessAborted(() => new Promise<typeof worker>((r) => (resolve = r)), ctrl.signal);
    ctrl.abort();
    resolve(worker);
    await expect(loading).rejects.toEqual(new OcrError('aborted'));
    expect(worker.terminate).toHaveBeenCalledOnce();
  });

  it('does not start loading for a scan already cancelled, and reports a failed load', async () => {
    const ctrl = new AbortController();
    ctrl.abort();
    const load = vi.fn(() => Promise.resolve({ terminate: () => Promise.resolve() }));
    await expect(loadUnlessAborted(load, ctrl.signal)).rejects.toMatchObject({ kind: 'aborted' });
    expect(load).not.toHaveBeenCalled();
    await expect(loadUnlessAborted(() => Promise.reject(new Error('offline')))).rejects.toMatchObject({ kind: 'load' });
  });
});

describe('isCacheableOcrResponse', () => {
  const res = (status: number, type: string | null) => new Response('x', { status, headers: type ? { 'content-type': type } : {} });

  it('keeps a real OCR file', () => {
    expect(isCacheableOcrResponse(res(200, 'application/javascript'))).toBe(true);
    expect(isCacheableOcrResponse(res(200, 'application/wasm'))).toBe(true);
    expect(isCacheableOcrResponse(res(200, 'application/gzip'))).toBe(true);
    expect(isCacheableOcrResponse(res(200, 'application/octet-stream'))).toBe(true);
    expect(isCacheableOcrResponse(res(200, null))).toBe(true);
  });

  it('refuses the app page Hosting serves with 200 for a missing file', () => {
    expect(isCacheableOcrResponse(res(200, 'text/html'))).toBe(false);
    expect(isCacheableOcrResponse(res(200, 'text/html; charset=utf-8'))).toBe(false);
    expect(isCacheableOcrResponse(res(200, 'TEXT/HTML'))).toBe(false);
  });

  it('refuses anything but a plain 200', () => {
    expect(isCacheableOcrResponse(res(404, 'application/javascript'))).toBe(false);
    expect(isCacheableOcrResponse(res(206, 'application/javascript'))).toBe(false);
    expect(isCacheableOcrResponse(res(500, null))).toBe(false);
  });
});
