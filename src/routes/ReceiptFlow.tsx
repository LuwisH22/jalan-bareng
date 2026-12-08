import { useEffect, useReducer, useRef, useState } from 'react';
import { createExpense } from '../data/contrib';
import { compressImage, PhotoError } from '../lib/image';
import { guessTitle } from '../lib/receiptDraft';
import { flowReducer, initialFlow, ocrLangs, STEPS, type FlowState, type Step } from '../lib/receiptFlow';
import { buildReceiptExpense, stepGate } from '../lib/receiptSave';
import { parseReceipt } from '../lib/receiptParse';
import { guestLabel } from '../lib/receiptPeople';
import { todayInTz } from '../lib/time';
import { renderEdits, type Rotation } from '../lib/photoEdit';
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
  categories,
  defaultCurrency,
  onClose,
  onSaved,
  onShare,
}: {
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
  const run = useRef(0);
  const abort = useRef<AbortController | null>(null);
  const stepLine = useRef<HTMLParagraphElement>(null);
  const firstStep = useRef(true);
  const queued = useQueuedWrite();
  const toast = useToast();

  useEffect(() => () => abort.current?.abort(), []);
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

  /** Reads `blob` on this device; a newer scan or closing the sheet stops this one. */
  function scan(blob: Blob, state: FlowState) {
    abort.current?.abort();
    const ctrl = new AbortController();
    abort.current = ctrl;
    const id = ++run.current;
    dispatch({ type: 'accept-photo', run: id });
    const langs = ocrLangs(state);
    const currency = scanCurrency(state);
    void (async () => {
      // The OCR modules (and through them tesseract.js and its files) load only now.
      let ocr: typeof import('../ocr/runOcr');
      let prep: typeof import('../ocr/prepare');
      try {
        [ocr, prep] = await Promise.all([import('../ocr/runOcr'), import('../ocr/prepare')]);
      } catch {
        if (!ctrl.signal.aborted) dispatch({ type: 'ocr-failed', run: id, reason: 'load' });
        return;
      }
      try {
        const prepared = await prep.prepareForOcr(blob);
        const text = await ocr.runOcr(prepared, langs, (p) => dispatch({ type: 'ocr-progress', run: id, progress: p }), ctrl.signal);
        if (!ctrl.signal.aborted) dispatch({ type: 'ocr-done', run: id, scan: parseReceipt(text, currency), title: guessTitle(text) });
      } catch (e) {
        if (!ctrl.signal.aborted) dispatch({ type: 'ocr-failed', run: id, reason: e instanceof ocr.OcrError && e.kind === 'load' ? 'load' : 'read' });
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
        toast('Pengeluaran disimpan');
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
  const back = () => {
    if (index === 0) {
      if (!dirty() || confirmDiscard()) onClose();
    } else dispatch({ type: 'go', step: STEPS[index - 1] });
  };
  const dirty = () => photo !== null || s.draft !== null;
  const confirmDiscard = () => window.confirm('Buang struk ini? Foto, item, dan pembagian yang belum disimpan akan hilang.');
  const gate = stepGate(s, s.step, labelOf);
  const thaiRescan =
    edited && s.draft?.currency === 'THB' && !s.ocr.langs.includes('tha') && s.ocr.status !== 'running'
      ? () => {
          dispatch({ type: 'set-thai', on: true });
          scan(edited, { ...s, thai: true });
        }
      : null;

  let primary: { label: string; disabled: boolean; run: () => void } | null = null;
  if (s.step === 'photo' && photo) primary = { label: accepting ? 'Menyiapkan…' : 'Pakai foto ini', disabled: accepting, run: () => void accept() };
  else if (s.step === 'review') primary = { label: saving ? 'Menyimpan…' : storing ? 'Mengecilkan foto…' : 'Simpan', disabled: saving || storing || !gate.ok, run: () => void save() };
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
          {reason.fix === 'check' && s.step !== 'check' && (
            <button type="button" className="btn btn-sm" onClick={() => dispatch({ type: 'go', step: 'check' })}>Ke Cek hasil scan</button>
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
      open
      title={done ? 'Tersimpan' : TITLES[s.step]}
      onClose={onClose}
      confirmClose={() => done !== null || !dirty() || confirmDiscard()}
      footer={footer}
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
