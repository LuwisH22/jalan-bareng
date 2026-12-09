import { useEffect, useReducer, useRef, useState, type ReactNode } from 'react';
import { createExpense } from '../data/contrib';
import { compressImage, PhotoError } from '../lib/image';
import { guessTitle } from '../lib/receiptDraft';
import { flowReducer, initialFlow, ocrLangs, STEPS, type FlowState, type Step } from '../lib/receiptFlow';
import { buildReceiptExpense, stepGate } from '../lib/receiptSave';
import { parseReceipt } from '../lib/receiptParse';
import { guestLabel } from '../lib/receiptPeople';
import { createScanRuns } from '../lib/scanRuns';
import { todayInTz } from '../lib/time';
import { renderEdits, type Rotation } from '../lib/photoEdit';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { explainError, useQueuedWrite, useToast } from '../ui/feedback';
import type { PhotoValue } from '../ui/PhotoField';
import { Sheet } from '../ui/Sheet';
import { CheckStep } from './receipt/CheckStep';
import { PeopleStep } from './receipt/PeopleStep';
import { PhotoStep, type PhotoDraft } from './receipt/PhotoStep';
import { ReviewStep } from './receipt/ReviewStep';
import { SplitStep } from './receipt/SplitStep';
import { useTripCtx } from './TripShell';

const TITLES: Record<Step, string> = { photo: 'Foto struk', people: 'Pilih member', check: 'Cek hasil scan', split: 'Bagi menu', review: 'Review' };

/** The currency the scan is read in before the person confirms one. */
function scanCurrency(s: FlowState): string {
  if (s.draft) return s.draft.currency;
  if (s.thai) return 'THB';
  return s.currency === 'THB' ? 'IDR' : s.currency;
}

/**
 * Foto struk: photo, people, scan check, item split, review, save, share. Everything stays in this sheet
 * until Simpan; closing with progress asks first. OCR runs on this device after Pakai foto ini, in the
 * background while people are picked. Saves one batch: the expense with its guests, the private items,
 * the compressed receipt and the payer's account.
 */
export default function ReceiptFlow({
  open,
  categories,
  defaultCurrency,
  onClose,
  onSaved,
  onShare,
}: {
  /** False while the sheet slides away after closing; the parent unmounts the flow shortly after. */
  open: boolean;
  categories: string[];
  defaultCurrency: string;
  onClose: () => void;
  onSaved: (id: string) => void;
  onShare: (id: string) => void;
}) {
  const { tripId, trip, members, me, actor, nameOf } = useTripCtx();
  const people = [...members].sort((a, b) => a.displayName.localeCompare(b.displayName, 'id'));
  const [s, dispatch] = useReducer(flowReducer, undefined, () =>
    initialFlow({ me: me.uid, currency: defaultCurrency, today: todayInTz(new Date(), trip.tz) }),
  );
  const [photo, setPhoto] = useState<PhotoDraft | null>(null);
  const [accepting, setAccepting] = useState(false);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const [stored, setStored] = useState<PhotoValue | null>(null);
  const [storing, setStoring] = useState(false);
  const [storeNote, setStoreNote] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [done, setDone] = useState<{ id: string; queued: boolean } | null>(null);
  // The accepted photo as turned and cropped: read again for Baca ulang dengan huruf Thai.
  const [edited, setEdited] = useState<Blob | null>(null);
  const [asking, setAsking] = useState(false);
  const [runs] = useState(createScanRuns);
  const stepLine = useRef<HTMLParagraphElement>(null);
  const firstStep = useRef(true);
  const queued = useQueuedWrite();
  const toast = useToast();

  // Closing the sheet stops a scan in progress, also one whose worker is still loading.
  useEffect(() => () => runs.stop(), [runs]);
  useEffect(() => {
    if (!open) runs.stop();
  }, [open, runs]);
  useEffect(() => () => void (stored && URL.revokeObjectURL(stored.previewUrl)), [stored]);
  // A new step is announced: focus moves to its first line, not left on the button that was pressed.
  useEffect(() => {
    if (firstStep.current) {
      firstStep.current = false;
      return;
    }
    stepLine.current?.focus();
  }, [s.step, done]);

  const labelOf = (id: string) => {
    const g = s.guests.find((x) => x.id === id);
    return g ? guestLabel(g.name) : nameOf(id);
  };

  /** Reads `blob` on this device. A newer scan cancels this one, so only one ever runs. */
  function scan(blob: Blob, state: FlowState, rescan = false) {
    const { id, signal } = runs.start();
    dispatch({ type: 'accept-photo', run: id, rescan });
    const langs = ocrLangs(state);
    const currency = scanCurrency(state);
    void (async () => {
      // The OCR modules (and through them tesseract.js and its files) load only now.
      let ocr: typeof import('../ocr/runOcr');
      let prep: typeof import('../ocr/prepare');
      try {
        [ocr, prep] = await Promise.all([import('../ocr/runOcr'), import('../ocr/prepare')]);
      } catch {
        if (runs.isCurrent(id)) dispatch({ type: 'ocr-failed', run: id, reason: 'load' });
        return;
      }
      try {
        if (signal.aborted) return;
        const prepared = await prep.prepareForOcr(blob);
        if (signal.aborted) return;
        const text = await ocr.runOcr(prepared, langs, (p) => runs.isCurrent(id) && dispatch({ type: 'ocr-progress', run: id, progress: p }), signal);
        if (runs.isCurrent(id)) dispatch({ type: 'ocr-done', run: id, scan: parseReceipt(text, currency), title: guessTitle(text) });
      } catch (e) {
        if (runs.isCurrent(id)) dispatch({ type: 'ocr-failed', run: id, reason: e instanceof ocr.OcrError && e.kind === 'load' ? 'load' : 'read' });
      }
    })();
  }

  async function accept() {
    if (!photo || accepting) return;
    setAccepting(true);
    setPhotoError(null);
    try {
      const blob = await renderEdits(photo.file, photo.rotation, photo.crop);
      setEdited(blob);
      scan(blob, s);
      // Only this compressed copy is ever stored (privately, with the expense).
      setStoring(true);
      setStoreNote(null);
      compressImage(blob, { maxEdge: 2000 })
        .then((out) => setStored({ ...out, previewUrl: URL.createObjectURL(new Blob([out.bytes as BlobPart], { type: out.mime })) }))
        .catch((e) => {
          setStored(null);
          setStoreNote(`${e instanceof PhotoError ? e.message : new PhotoError('decode').message} Pengeluaran tetap bisa disimpan tanpa foto.`);
        })
        .finally(() => setStoring(false));
    } catch {
      setPhotoError(new PhotoError('decode').message);
    } finally {
      setAccepting(false);
    }
  }

  async function save() {
    if (saving || storing) return;
    setSaveError(null);
    const built = buildReceiptExpense(s, trip.tz);
    if (!built.ok) return setSaveError(built.error);
    setSaving(true);
    try {
      const created = createExpense(tripId, built.input, actor, {
        // Bank and Nomor rekening are the payer's own (the Rules agree).
        account: s.payerUid === me.uid ? built.account : null,
        receipt: stored,
        items: built.items,
      });
      const r = await queued(created.write);
      if (r === 'saved') {
        toast('Pengeluaran tersimpan', { kind: 'saved' });
        onSaved(created.id);
      }
      setDone({ id: created.id, queued: r === 'queued' });
    } catch (e) {
      setSaveError(explainError(e));
    } finally {
      setSaving(false);
    }
  }

  const index = STEPS.indexOf(s.step);
  const dirty = () => photo !== null || s.draft !== null;
  /** True when the sheet may close now; otherwise asks first (ConfirmDialog below). */
  const mayClose = () => {
    if (done !== null || !dirty()) return true;
    setAsking(true);
    return false;
  };
  const back = () => {
    if (index > 0) dispatch({ type: 'go', step: STEPS[index - 1] });
    else if (mayClose()) onClose();
  };
  const gate = stepGate(s, s.step, labelOf);
  const thaiRescan =
    edited && s.draft?.currency === 'THB' && !s.ocr.langs.includes('tha') && s.ocr.status !== 'running'
      ? () => {
          dispatch({ type: 'set-thai', on: true });
          scan(edited, { ...s, thai: true }, true);
        }
      : null;

  let primary: { label: ReactNode; disabled: boolean; run: () => void } | null = null;
  if (s.step === 'photo' && photo) primary = { label: accepting ? 'Menyiapkan…' : 'Pakai foto ini', disabled: accepting, run: () => void accept() };
  else if (s.step === 'review') {
    // The footer's second column has a fixed share of the width, so the spinner does not resize the button.
    const label = saving ? (
      <>
        <span className="btn-spin" aria-hidden="true" />
        Menyimpan…
      </>
    ) : storing ? 'Mengecilkan foto…' : 'Simpan';
    primary = { label, disabled: saving || storing || !gate.ok, run: () => void save() };
  }
  else if (s.step !== 'photo' && (s.step !== 'check' || s.draft)) primary = { label: 'Lanjut', disabled: !gate.ok, run: () => dispatch({ type: 'go', step: STEPS[index + 1] }) };
  const reason = !gate.ok && primary && s.step !== 'photo' ? gate : null;

  const footer = done ? (
    <div className="rf-foot">
      <button type="button" className="btn" onClick={onClose}>Selesai</button>
      {!done.queued && (
        <button type="button" className="btn btn-primary" aria-haspopup="dialog" onClick={() => onShare(done.id)}>Bagikan ke WhatsApp</button>
      )}
    </div>
  ) : (
    <>
      {reason && !reason.ok && (
        <div className="rf-reason" aria-live="polite">
          <span className="small">{reason.reason}</span>
          {(reason.fix === 'check' || reason.fix === 'total') && s.step !== 'check' && (
            <button type="button" className="btn btn-sm" onClick={() => dispatch({ type: 'go', step: 'check' })}>Ke Cek hasil scan</button>
          )}
          {reason.fix === 'total' && (
            <button type="button" className="btn btn-sm" onClick={() => dispatch({ type: 'confirm-total' })}>Pakai total struk</button>
          )}
          {reason.fix === 'spread' && (
            <button type="button" className="btn btn-sm" onClick={() => dispatch({ type: 'spread-discounts' })}>Bagi diskon ke semua</button>
          )}
        </div>
      )}
      {saveError && <p className="error-text" role="alert">{saveError}</p>}
      <div className="rf-foot">
        <button type="button" className="btn" onClick={back}>Kembali</button>
        {primary && (
          <button type="button" className="btn btn-primary" disabled={primary.disabled} onClick={primary.run}>
            {primary.label}
          </button>
        )}
      </div>
    </>
  );

  return (
    <Sheet
      open={open}
      title={done ? 'Tersimpan' : TITLES[s.step]}
      onClose={onClose}
      confirmClose={mayClose}
      footer={footer}
      overlay={
        asking ? (
          <ConfirmDialog
            title="Buang struk ini?"
            message="Foto, item, dan pembagian yang belum disimpan akan hilang."
            confirmLabel="Buang"
            onConfirm={() => {
              setAsking(false);
              onClose();
            }}
            onCancel={() => setAsking(false)}
          />
        ) : null
      }
    >
      <p ref={stepLine} className="rf-step" tabIndex={-1}>
        {done ? 'Selesai' : `Langkah ${index + 1} dari ${STEPS.length}`}
      </p>
      {done ? (
        <div className="form">
          <p>{done.queued ? 'Tersimpan di HP ini, terkirim saat online.' : 'Pengeluaran tersimpan.'}</p>
          <p className="small muted">
            {done.queued ? 'Bagikan ke WhatsApp dari detail pengeluaran setelah terkirim.' : 'Kirim rinciannya ke grup supaya semua tahu bagiannya.'}
          </p>
        </div>
      ) : s.step === 'photo' ? (
        <>
          <PhotoStep
            photo={photo}
            onPick={(file) => setPhoto({ file, rotation: 0, crop: { top: 0, right: 0, bottom: 0, left: 0 } })}
            onClear={() => setPhoto(null)}
            onRotate={() => setPhoto((p) => (p ? { ...p, rotation: (((p.rotation + 90) % 360) as Rotation) } : p))}
            onCrop={(crop) => setPhoto((p) => (p ? { ...p, crop } : p))}
            thai={s.thai}
            langs={ocrLangs(s)}
            onThai={(on) => dispatch({ type: 'set-thai', on })}
            retake={s.peopleDone}
          />
          {photoError && <p className="error-text" role="alert">{photoError}</p>}
        </>
      ) : s.step === 'people' ? (
        <PeopleStep s={s} dispatch={dispatch} people={people} me={me.uid} />
      ) : s.step === 'check' ? (
        <CheckStep s={s} dispatch={dispatch} onRetake={() => dispatch({ type: 'go', step: 'photo' })} onRescanThai={thaiRescan} />
      ) : s.step === 'split' ? (
        <SplitStep s={s} dispatch={dispatch} labelOf={labelOf} />
      ) : (
        <ReviewStep s={s} dispatch={dispatch} tz={trip.tz} me={me.uid} nameOf={nameOf} categories={categories} photo={stored} photoNote={storing ? 'Mengecilkan foto…' : storeNote} />
      )}
    </Sheet>
  );
}
