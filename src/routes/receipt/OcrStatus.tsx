import { useState } from 'react';
import type { OcrState } from '../../lib/receiptFlow';
import { ReceiptArt } from '../../ui/art';

export const OCR_FAILED: Record<NonNullable<OcrState['reason']>, string> = {
  load: 'Pembaca struk belum bisa dimuat. Cek sinyal lalu foto ulang, atau isi item sendiri.',
  read: 'Struk tidak terbaca. Foto ulang lebih dekat dan terang, atau isi item sendiri.',
};

/** Steps of the announced percentage: the polite line changes at most once per this many points. */
const SAY_EVERY = 10;

/**
 * Where the on-device reading is: a progress bar while it runs, a short line once it ends. With `scan`
 * (Cek hasil scan only), a receipt drawing with a line sweeping over it while the reading runs.
 */
export function OcrStatus({ ocr, quietWhenDone = false, scan = false }: { ocr: OcrState; quietWhenDone?: boolean; scan?: boolean }) {
  const pct = Math.round(ocr.progress * 100);
  // The text line is the live region, so it only moves forward, in steps of 10 points or more, and always to
  // the real value at that moment; the bar shows every value. A new run starts over from its own value.
  const [said, setSaid] = useState({ run: ocr.run, pct });
  if (said.run !== ocr.run || pct >= said.pct + SAY_EVERY) setSaid({ run: ocr.run, pct });

  if (ocr.status === 'idle' || (quietWhenDone && ocr.status === 'done')) return null;
  if (ocr.status === 'running') {
    return (
      <div className="rf-ocr">
        {scan && (
          <div className="rf-scan" aria-hidden="true">
            <ReceiptArt size={96} />
            <span className="rf-scan-paper">
              <span className="scan-line" />
            </span>
          </div>
        )}
        <p className="small" role="status">
          Membaca struk… <span className="nums">{said.pct}%</span>
        </p>
        <progress className="meter-bar" value={pct} max={100} aria-label="Membaca struk" />
      </div>
    );
  }
  if (ocr.status === 'failed') {
    return (
      <p className="notice is-error" role="status">
        {OCR_FAILED[ocr.reason ?? 'read']}
      </p>
    );
  }
  return <p className="small muted" role="status">Struk sudah dibaca. Cek hasilnya setelah ini.</p>;
}
