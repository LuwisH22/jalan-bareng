import { OCR_DIR, type OcrLang } from './paths';

export type { OcrLang };

/** Why a scan gave no text: the OCR files did not load (offline, first use) or reading failed. */
export class OcrError extends Error {
  constructor(public kind: 'load' | 'read' | 'aborted') {
    super(kind);
    this.name = 'OcrError';
  }
}

/** Absolute URL of a file under /ocr/ on this origin; workers resolve paths against their own URL. */
function ocrUrl(path: string): string {
  return new URL(`${import.meta.env.BASE_URL}${OCR_DIR}${path}`, window.location.origin).href;
}

/**
 * Reads the text of a receipt photo on this device. Tesseract.js runs in a browser worker; the library is
 * imported only now, and its worker, core and language data come from our own /ocr/ files, never a CDN.
 * The image and the text stay in this tab. `onProgress` gets 0..1 (loading counts as the first fifth).
 */
export async function runOcr(
  image: Blob,
  langs: OcrLang[],
  onProgress?: (fraction: number) => void,
  signal?: AbortSignal,
): Promise<string> {
  if (signal?.aborted) throw new OcrError('aborted');
  let worker: { recognize: (i: Blob) => Promise<{ data: { text: string } }>; terminate: () => Promise<unknown> } | null = null;
  const stop = () => void worker?.terminate().catch(() => undefined);
  signal?.addEventListener('abort', stop, { once: true });
  try {
    try {
      const { createWorker, OEM } = await import('tesseract.js');
      worker = await createWorker(langs, OEM.LSTM_ONLY, {
        workerPath: ocrUrl('worker.min.js'),
        corePath: ocrUrl('core/'),
        langPath: ocrUrl('lang'),
        gzip: true,
        workerBlobURL: false,
        // The service worker keeps the files; no second copy in IndexedDB.
        cacheMethod: 'none',
        logger: (m: { status: string; progress: number }) => {
          if (!onProgress) return;
          onProgress(m.status === 'recognizing text' ? 0.2 + 0.8 * m.progress : 0.2 * Math.min(1, m.progress));
        },
      });
    } catch {
      throw new OcrError(signal?.aborted ? 'aborted' : 'load');
    }
    if (signal?.aborted) throw new OcrError('aborted');
    try {
      const { data } = await worker.recognize(image);
      return data.text;
    } catch {
      throw new OcrError(signal?.aborted ? 'aborted' : 'read');
    }
  } finally {
    signal?.removeEventListener('abort', stop);
    stop();
  }
}
