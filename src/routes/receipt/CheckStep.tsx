import { useState, type Dispatch } from 'react';
import { amountToInput, CURRENCIES, formatAmount } from '../../lib/money';
import { readDraft, type EditAdjustment } from '../../lib/receiptDraft';
import type { FlowAction, FlowState } from '../../lib/receiptFlow';
import type { DraftFlag } from '../../lib/receiptParse';
import { Icon } from '../../ui/Icon';
import { Segmented } from '../../ui/Segmented';
import { OcrStatus } from './OcrStatus';

const FLAG_TEXT: Record<Exclude<DraftFlag, 'total-mismatch' | 'tax-included-guess'>, string> = {
  'no-total': 'Total tidak terbaca. Isi total sesuai struk.',
  'no-lines': 'Tidak ada item yang terbaca. Tambah item satu per satu.',
  'currency-guess': 'Mata uang dibaca dari struk. Ganti kalau salah.',
};

const KIND_LABEL: Record<EditAdjustment['kind'], string> = { discount: 'Diskon', tax: 'Pajak', service: 'Servis' };

/** How an adjustment counts. Tax and service: added on top or already in the prices; a discount may also belong to one item. */
function AdjustmentRow({ a, lines, dispatch, bad }: { a: EditAdjustment; lines: { id: string; name: string }[]; dispatch: Dispatch<FlowAction>; bad: boolean }) {
  const id = `rf-adj-${a.id}`;
  const modeValue = typeof a.mode === 'object' ? `line:${a.mode.lineId}` : a.mode;
  return (
    <li className={a.flagged ? 'rf-line is-flagged' : 'rf-line'}>
      <div className="rf-line-row">
        <div className="field">
          <label htmlFor={`${id}-k`}>Jenis</label>
          <select id={`${id}-k`} value={a.kind} onChange={(e) => dispatch({ type: 'edit-adj', id: a.id, patch: { kind: e.target.value as EditAdjustment['kind'], mode: 'proportional' } })}>
            {Object.entries(KIND_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
        </div>
        <div className="field">
          <label htmlFor={`${id}-a`}>Jumlah</label>
          <input id={`${id}-a`} className="nums" inputMode="decimal" autoComplete="off" value={a.amount} aria-invalid={bad} onChange={(e) => dispatch({ type: 'edit-adj', id: a.id, patch: { amount: e.target.value } })} />
        </div>
        <button type="button" className="icon-btn rf-del" aria-label={`Hapus ${KIND_LABEL[a.kind].toLowerCase()} ${a.amount}`} onClick={() => dispatch({ type: 'remove-adj', id: a.id })}>
          <Icon name="close" size={20} />
        </button>
      </div>
      {a.kind === 'discount' ? (
        <div className="field">
          <label htmlFor={`${id}-m`}>Diskon untuk</label>
          <select
            id={`${id}-m`}
            value={modeValue}
            onChange={(e) => {
              const v = e.target.value;
              dispatch({ type: 'edit-adj', id: a.id, patch: { mode: v.startsWith('line:') ? { lineId: v.slice(5) } : (v as 'proportional' | 'included') } });
            }}
          >
            <option value="proportional">Semua, sesuai pesanan</option>
            <option value="included">Sudah dipotong di harga item</option>
            {lines.map((l) => <option key={l.id} value={`line:${l.id}`}>Hanya {l.name || 'item tanpa nama'}</option>)}
          </select>
        </div>
      ) : (
        <Segmented
          label={`${KIND_LABEL[a.kind]} ${a.amount}`}
          value={a.mode === 'included' ? 'included' : 'proportional'}
          options={[{ value: 'proportional', label: 'Ditambahkan' }, { value: 'included', label: 'Sudah termasuk' }]}
          onChange={(v) => dispatch({ type: 'edit-adj', id: a.id, patch: { mode: v } })}
        />
      )}
      {a.flagged && <span className="hint">Pajak ini sepertinya sudah termasuk di harga item, karena totalnya pas tanpa pajak. Ubah kalau salah.</span>}
      {bad && <span className="error-text">Jumlahnya belum benar.</span>}
    </li>
  );
}

/**
 * Step 3: the draft from the scan, every value editable. Flags say what the scan was unsure about; lines
 * and adjustments can be added and removed; nothing is saved here.
 */
export function CheckStep({
  s,
  dispatch,
  onRetake,
  onRescanThai,
}: {
  s: FlowState;
  dispatch: Dispatch<FlowAction>;
  onRetake: () => void;
  onRescanThai: (() => void) | null;
}) {
  const d = s.draft;
  // The scanned lines fade in once (result-in), keyed by the scan run, when this step watched that run to the
  // end and shows its lines: `watched` is the run seen running here, `shown` the run whose lines faded in.
  // Per mount, so edits and coming back to this step never replay it; a later scan watched here (a retake,
  // the Thai re-read, or its held-back result taken with Pakai hasil baru) brings new lines and fades again.
  const [reveal, setReveal] = useState({ watched: 0, shown: 0 });
  if (s.ocr.status === 'running' && reveal.watched !== s.ocr.run) setReveal({ ...reveal, watched: s.ocr.run });
  else if (d && s.ocr.status === 'done' && !s.pendingScan && reveal.watched === s.ocr.run && reveal.shown !== s.ocr.run) {
    setReveal({ ...reveal, shown: s.ocr.run });
  }

  if (!d) {
    return (
      <div className="form">
        <OcrStatus ocr={s.ocr} scan />
        {s.ocr.status === 'running' && <p className="muted">Bisa isi item sendiri sambil menunggu.</p>}
        <div className="rf-pick">
          <button type="button" className="btn btn-primary btn-wide" onClick={() => dispatch({ type: 'manual-draft' })}>Isi item sendiri</button>
          <button type="button" className="btn btn-wide" onClick={onRetake}>Foto ulang</button>
        </div>
      </div>
    );
  }
  const read = readDraft(d);
  const lineNames = d.lines.map((l) => ({ id: l.id, name: l.name.trim() }));
  const sumParts = read.lines.reduce((t, l) => t + l.amountMinor, 0) + read.adjustments.reduce((t, a) => t + (a.mode === 'included' ? 0 : a.kind === 'discount' ? -a.amountMinor : a.amountMinor), 0);
  const partsOk = Object.keys(read.bad).length === 0 && read.badAdjustments.length === 0;

  return (
    <div className="form">
      <OcrStatus ocr={s.ocr} quietWhenDone scan />
      {/* Always present, so the notice is announced when a newer scan arrives. */}
      <div aria-live="polite">
        {s.pendingScan && (
          <div className="notice rf-notice">
            <span>
              {s.ocr.source === 'rescan' ? 'Hasil baca ulang dengan huruf Thai sudah siap.' : 'Hasil scan foto baru sudah siap.'} Ganti item dan
              pembagian di bawah dengan hasil baru?
            </span>
            <button type="button" className="btn btn-sm" onClick={() => dispatch({ type: 'use-pending' })}>Pakai hasil baru</button>
          </div>
        )}
      </div>
      <div key={reveal.shown} className={reveal.shown ? 'form result-in' : 'form'}>
        {d.flags.filter((f): f is keyof typeof FLAG_TEXT => f in FLAG_TEXT && (f !== 'no-lines' || d.lines.length === 0)).map((f) => (
          <p key={f} className="notice">{FLAG_TEXT[f]}</p>
        ))}

        <div className="form-row">
          <div className="field">
            <label htmlFor="rf-cur">Mata uang</label>
            <select id="rf-cur" value={d.currency} onChange={(e) => dispatch({ type: 'set-currency', currency: e.target.value })}>
              {!CURRENCIES[d.currency] && <option value={d.currency}>{d.currency}</option>}
              {Object.keys(CURRENCIES).map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </div>
          <div className="field">
            <label htmlFor="rf-total">Total di struk</label>
            <input id="rf-total" className="nums" inputMode="decimal" autoComplete="off" value={d.total} aria-invalid={read.totalBad && d.total !== ''} onChange={(e) => dispatch({ type: 'set-total', value: e.target.value })} />
          </div>
        </div>
        {onRescanThai && (
          <button type="button" className="btn btn-sm" style={{ justifySelf: 'start' }} onClick={onRescanThai}>Baca ulang dengan huruf Thai</button>
        )}

        <section aria-labelledby="rf-items-h" className="field">
          <h3 id="rf-items-h" className="detail-sub">Item ({d.lines.length})</h3>
          <ul className="rf-lines">
            {d.lines.map((l, i) => {
              const bad = read.bad[l.id] ?? [];
              const id = `rf-l-${l.id}`;
              return (
                <li key={l.id} className={l.flagged ? 'rf-line is-flagged' : 'rf-line'}>
                  <div className="field">
                    <label htmlFor={`${id}-n`}>Nama item {i + 1}{l.flagged && <span className="flag-word"> · Cek lagi</span>}</label>
                    <input id={`${id}-n`} value={l.name} maxLength={80} autoComplete="off" aria-invalid={bad.includes('name')} onChange={(e) => dispatch({ type: 'edit-line', id: l.id, patch: { name: e.target.value } })} />
                  </div>
                  <div className="rf-line-row">
                    <div className="field rf-qty">
                      <label htmlFor={`${id}-q`}>Jumlah</label>
                      <input id={`${id}-q`} className="nums" inputMode="numeric" autoComplete="off" placeholder="1" value={l.qty} aria-invalid={bad.includes('qty')} onChange={(e) => dispatch({ type: 'edit-line', id: l.id, patch: { qty: e.target.value } })} />
                    </div>
                    <div className="field">
                      <label htmlFor={`${id}-a`}>Harga</label>
                      <input id={`${id}-a`} className="nums" inputMode="decimal" autoComplete="off" value={l.amount} aria-invalid={bad.includes('amount')} onChange={(e) => dispatch({ type: 'edit-line', id: l.id, patch: { amount: e.target.value } })} />
                    </div>
                    <button type="button" className="icon-btn rf-del" aria-label={`Hapus ${l.name.trim() || `item ${i + 1}`}`} onClick={() => dispatch({ type: 'remove-line', id: l.id })}>
                      <Icon name="close" size={20} />
                    </button>
                  </div>
                  {bad.length > 0 && (
                    <span className="error-text">
                      {bad.includes('name') ? 'Isi nama item. ' : ''}
                      {bad.includes('qty') ? 'Jumlah 1 sampai 99, atau kosongkan. ' : ''}
                      {bad.includes('amount') ? 'Isi harga total baris ini.' : ''}
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
          <button type="button" className="btn btn-sm btn-quiet" style={{ justifySelf: 'start' }} onClick={() => dispatch({ type: 'add-line' })}>
            <Icon name="plus" size={18} /> Tambah item
          </button>
        </section>

        <section aria-labelledby="rf-adj-h" className="field">
          <h3 id="rf-adj-h" className="detail-sub">Diskon, pajak, servis</h3>
          {d.adjustments.length > 0 && (
            <ul className="rf-lines">
              {d.adjustments.map((a) => (
                <AdjustmentRow key={a.id} a={a} lines={lineNames} dispatch={dispatch} bad={read.badAdjustments.includes(a.id)} />
              ))}
            </ul>
          )}
          <button type="button" className="btn btn-sm btn-quiet" style={{ justifySelf: 'start' }} onClick={() => dispatch({ type: 'add-adj' })}>
            <Icon name="plus" size={18} /> Tambah diskon, pajak, atau servis
          </button>
        </section>

        <div className="rf-sum" aria-live="polite">
          {!partsOk ? (
            <span className="hint">Lengkapi yang ditandai untuk melihat jumlahnya.</span>
          ) : read.totalMinor === null ? (
            <>
              <span>Jumlah item dan biaya: <strong className="nums">{formatAmount(sumParts, d.currency)}</strong></span>
              {sumParts > 0 && (
                <button type="button" className="btn btn-sm" onClick={() => dispatch({ type: 'set-total', value: amountToInput(sumParts, d.currency) })}>
                  Pakai sebagai total
                </button>
              )}
            </>
          ) : read.diff === 0 ? (
            <span>Pas dengan total <strong className="nums">{formatAmount(read.totalMinor, d.currency)}</strong>.</span>
          ) : (
            <span className="error-text">
              Item dan biaya {formatAmount(sumParts, d.currency)}, {read.diff! > 0 ? 'lebih' : 'kurang'} {formatAmount(Math.abs(read.diff!), d.currency)} dari total.
            </span>
          )}
        </div>
        <button type="button" className="btn btn-sm btn-quiet" style={{ justifySelf: 'start' }} onClick={onRetake}>
          <Icon name="camera" size={18} /> Foto ulang
        </button>
      </div>
    </div>
  );
}
