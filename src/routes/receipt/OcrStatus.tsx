import type { OcrState } from '../../lib/receiptFlow';

export const OCR_FAILED: Record<NonNullable<OcrState['reason']>, string> = {
  load: 'Pembaca struk belum bisa dimuat. Cek sinyal lalu foto ulang, atau isi item sendiri.',
  read: 'Struk tidak terbaca. Foto ulang lebih dekat dan terang, atau isi item sendiri.',
};

/** Where the on-device reading is: a progress bar while it runs, a short line once it ends. */
export function OcrStatus({ ocr, quietWhenDone = false }: { ocr: OcrState; quietWhenDone?: boolean }) {
  if (ocr.status === 'idle' || (quietWhenDone && ocr.status === 'done')) return null;
  if (ocr.status === 'running') {
    const pct = Math.round(ocr.progress * 100);
    return (
      <div className="rf-ocr" role="status">
        <span className="small">Membaca struk di HP ini… <span className="nums">{pct}%</span></span>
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
