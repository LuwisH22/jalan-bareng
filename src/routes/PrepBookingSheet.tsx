import { useRef, useState, type FormEvent } from 'react';
import { usePayDetail } from '../data/hooks';
import { toTimestamp } from '../data/contrib';
import { deletePrepBooking, savePrepBooking } from '../data/prep';
import type { Booking, PayDetail, WithId } from '../data/types';
import { safeHttpUrl } from '../lib/links';
import { amountToInput, CURRENCIES, parseAmount } from '../lib/money';
import { payEditable, payToSend, type BookingSave } from '../lib/prep';
import { zonedParts } from '../lib/time';
import { SaveLabel, useAction } from '../ui/feedback';
import { useRevealError } from '../ui/motion';
import { Sheet } from '../ui/Sheet';
import { TimeZoneSelect } from '../ui/TimeZoneSelect';
import { BOOKING_TYPE } from './Booking';
import { useTripCtx } from './TripShell';

const FORM_ID = 'prep-booking-form';

function sameAmount(shares: Record<string, number>): number | null {
  const values = Object.values(shares);
  return values.length > 0 && values.every((v) => v === values[0]) ? values[0] : null;
}

function BookingForm({
  booking,
  onDone,
  onSaved,
  onBusy,
}: {
  booking: WithId<Booking> | null;
  onDone: () => void;
  onSaved?: (required: boolean) => void;
  /** Tells the sheet when a save is on its way, for the Simpan button in its footer. */
  onBusy: (busy: boolean) => void;
}) {
  const { tripId, trip, me, members, actor } = useTripCtx();
  const people = [...members].sort((a, b) => a.displayName.localeCompare(b.displayName, 'id'));
  const shares0 = booking?.shares ?? {};
  const cur0 = booking?.currency ?? 'IDR';
  const start = booking?.startAt ? zonedParts(booking.startAt.toDate(), booking.tz) : null;
  const wasRequired = booking?.required === true;

  const [title, setTitle] = useState(booking?.title ?? '');
  const [type, setType] = useState<Booking['type']>(booking?.type ?? 'hotel');
  // New bookings start as Perlu dibayar; older and Booking lain entries open as they are stored.
  const [needsPay, setNeedsPay] = useState(booking ? wasRequired : true);
  const [payer, setPayer] = useState(booking?.payerUid ?? me.uid);
  // Members: who owes a share when Perlu dibayar, otherwise who the ticket is for (forUids).
  const [selected, setSelected] = useState<string[]>(() =>
    !booking ? people.map((m) => m.uid) : wasRequired ? Object.keys(shares0) : [...(booking.forUids ?? [])],
  );
  const [currency, setCurrency] = useState(cur0);
  const [amountAll, setAmountAll] = useState(() => {
    const same = sameAmount(shares0);
    return same === null ? '' : amountToInput(same, cur0);
  });
  const [amounts, setAmounts] = useState<Record<string, string>>(() =>
    Object.fromEntries(Object.entries(shares0).map(([uid, v]) => [uid, amountToInput(v, cur0)])),
  );
  // null until someone types in a pay field: an untouched edit leaves the stored pay detail alone.
  const [payEdit, setPayEdit] = useState<PayDetail | null>(null);
  const pay = usePayDetail(tripId, booking?.id ?? null, booking !== null);
  const payShown = payEdit ?? { account: pay.data?.account ?? '', note: pay.data?.note ?? '' };
  // On edit the fields stay locked until the stored detail is known; a failed load is never overwritten.
  const payLocked = !payEditable(booking !== null, pay.status);
  const payFailed = booking !== null && (pay.status === 'error' || pay.status === 'denied');

  const [ref, setRef] = useState(booking?.ref ?? '');
  const [date, setDate] = useState(start?.date ?? '');
  const [time, setTime] = useState(start?.time ?? '');
  const [tz, setTz] = useState(booking?.tz ?? trip.tz);
  const [driveUrl, setDriveUrl] = useState(booking?.driveUrl ?? '');

  const nameOf = (uid: string) => members.find((m) => m.uid === uid)?.displayName ?? 'Mantan anggota';
  const chosen = people.filter((m) => selected.includes(m.uid));
  // Someone who left stays listed on a ticket until a manager deselects them.
  const former = selected.filter((uid) => !members.some((m) => m.uid === uid));

  const save = useAction(
    (input: BookingSave, p: PayDetail | null) => savePrepBooking(tripId, booking, input, p, actor),
    'Booking tersimpan',
    { kind: 'saved' },
  );
  const remove = useAction(() => deletePrepBooking(tripId, booking!.id), 'Booking dihapus');
  // The reason sits mid-form, under the optional fields and far from the footer's Simpan: bring it into view.
  const failure = save.error || remove.error;
  const errorLine = useRef<HTMLParagraphElement>(null);
  useRevealError(errorLine, failure);

  function toggle(uid: string) {
    if (selected.includes(uid)) return setSelected(selected.filter((u) => u !== uid));
    setSelected([...selected, uid]);
    if (!amounts[uid]) setAmounts({ ...amounts, [uid]: amountAll });
  }

  function setAll(v: string) {
    setAmountAll(v);
    setAmounts({ ...amounts, ...Object.fromEntries(selected.map((uid) => [uid, v])) });
  }

  function editPay(field: keyof PayDetail, v: string) {
    setPayEdit({ ...payShown, [field]: v });
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (save.busy) return;
    if (!title.trim()) return save.setError('Isi judul booking.');
    if ((needsPay ? chosen.length : selected.length) === 0) return save.setError('Pilih minimal satu member.');
    const shares: Record<string, number> = {};
    if (needsPay) {
      for (const m of chosen) {
        const v = parseAmount(amounts[m.uid] ?? '', currency);
        if (v === null) return save.setError(`Jumlah untuk ${m.displayName} belum benar. Contoh: 125.000 atau 45,50.`);
        shares[m.uid] = v;
      }
    }
    if (driveUrl.trim() && !safeHttpUrl(driveUrl.trim())) return save.setError('Tautan Drive tidak valid.');
    // Taking a booking out of the paid checklist changes what Home waits for, so ask first.
    if (wasRequired && !needsPay && !confirm(`Jadikan "${title.trim()}" tidak perlu dibayar? Tagihannya tidak dihitung lagi di Persiapan.`)) return;
    const input: BookingSave = {
      type,
      title: title.trim(),
      ref: ref.trim(),
      startAt: toTimestamp(date, time, tz),
      endAt: booking?.endAt ?? null,
      checkInAt: booking?.checkInAt ?? null,
      tz,
      address: booking?.address ?? '',
      mapsUrl: booking?.mapsUrl ?? '',
      driveUrl: driveUrl.trim(),
      notes: booking?.notes ?? '',
      forUids: selected,
      split: needsPay ? { payerUid: payer, currency, shares } : null,
    };
    // New booking: send pay only when filled. Edit: send what was typed, even empty (that clears it),
    // and nothing at all when the stored detail could not be loaded. Booking lain has no pay detail.
    const p = needsPay ? payToSend(booking !== null, pay.status, payEdit) : null;
    onBusy(true);
    const ok = await save.run(input, p);
    onBusy(false);
    if (ok) {
      onSaved?.(needsPay);
      onDone();
    }
  }

  return (
    <form id={FORM_ID} className="form" onSubmit={submit} noValidate>
      <div className="field">
        <label htmlFor="pb-title">Judul</label>
        <input id="pb-title" value={title} maxLength={100} onChange={(e) => setTitle(e.target.value)} placeholder="Contoh: Villa Senggigi" />
      </div>
      <div className="field">
        <label htmlFor="pb-type">Jenis</label>
        <select id="pb-type" value={type} onChange={(e) => setType(e.target.value as Booking['type'])}>
          {Object.entries(BOOKING_TYPE).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
      </div>
      <label className="check">
        <input type="checkbox" checked={needsPay} onChange={(e) => setNeedsPay(e.target.checked)} />
        <span>
          Perlu dibayar
          <span className="small muted" style={{ display: 'block' }}>Ada yang bayar dulu dan tiap member transfer bagiannya.</span>
        </span>
      </label>
      {needsPay && (
        <div className="field">
          <label htmlFor="pb-payer">Yang bayar</label>
          <select id="pb-payer" value={payer} onChange={(e) => setPayer(e.target.value)}>
            {!members.some((m) => m.uid === payer) && <option value={payer}>{nameOf(payer)}</option>}
            {people.map((m) => <option key={m.uid} value={m.uid}>{m.displayName}</option>)}
          </select>
        </div>
      )}
      <div className="field">
        <span className="label" id="pb-members-l">Member</span>
        <div className="chips" role="group" aria-labelledby="pb-members-l">
          {people.map((m) => (
            <button key={m.uid} type="button" className="btn btn-sm chip-toggle" aria-pressed={selected.includes(m.uid)} onClick={() => toggle(m.uid)}>
              {m.displayName}
            </button>
          ))}
          {!needsPay && former.map((uid) => (
            <button key={uid} type="button" className="btn btn-sm chip-toggle" aria-pressed onClick={() => toggle(uid)}>
              {nameOf(uid)}
            </button>
          ))}
        </div>
      </div>
      {needsPay && (
        <>
          <div className="form-row">
            <div className="field">
              <label htmlFor="pb-amount">Jumlah per orang</label>
              <input id="pb-amount" inputMode="decimal" value={amountAll} onChange={(e) => setAll(e.target.value)} placeholder={currency === 'IDR' ? '500.000' : '45,50'} />
            </div>
            <div className="field">
              <label htmlFor="pb-cur">Mata uang</label>
              <select id="pb-cur" value={currency} onChange={(e) => setCurrency(e.target.value)}>
                {Object.entries(CURRENCIES).map(([c, i]) => <option key={c} value={c}>{c}, {i.label}</option>)}
              </select>
            </div>
          </div>
          {chosen.length > 0 && (
            <ul className="rows" aria-label="Jumlah tiap member">
              {chosen.map((m) => (
                <li key={m.uid}>
                  <div className="row-main">
                    <label className="grow" htmlFor={`pb-share-${m.uid}`}>
                      Jumlah {m.displayName}
                      {m.uid === payer && <span className="small muted" style={{ display: 'block' }}>Yang bayar, tidak ditagih</span>}
                    </label>
                    <input
                      id={`pb-share-${m.uid}`}
                      inputMode="decimal"
                      style={{ width: 140 }}
                      value={amounts[m.uid] ?? ''}
                      onChange={(e) => setAmounts({ ...amounts, [m.uid]: e.target.value })}
                    />
                  </div>
                </li>
              ))}
            </ul>
          )}
          <div className="field">
            <label htmlFor="pb-account">Nomor rekening</label>
            <input
              id="pb-account"
              autoComplete="off"
              value={payShown.account}
              disabled={payLocked}
              maxLength={64}
              onChange={(e) => editPay('account', e.target.value)}
              aria-describedby="pb-account-hint"
            />
            {payFailed ? (
              <span className="error-text" id="pb-account-hint">Cara bayar gagal dimuat, jadi tidak diubah. Coba lagi saat online.</span>
            ) : (
              <span className="hint" id="pb-account-hint">Hanya terlihat oleh yang bayar, member booking ini, dan admin.</span>
            )}
          </div>
          <div className="field">
            <label htmlFor="pb-note">Catatan cara bayar</label>
            <textarea id="pb-note" value={payShown.note ?? ''} disabled={payLocked} maxLength={500} onChange={(e) => editPay('note', e.target.value)} placeholder="Contoh: BCA a.n. Raka" />
          </div>
        </>
      )}
      <details>
        <summary className="label" style={{ display: 'flex', alignItems: 'center', minHeight: 44, cursor: 'pointer' }}>Detail tiket (opsional)</summary>
        <div className="form" style={{ marginTop: 8 }}>
          <div className="field">
            <label htmlFor="pb-ref">Kode booking</label>
            <input id="pb-ref" value={ref} onChange={(e) => setRef(e.target.value)} autoCapitalize="characters" maxLength={40} />
          </div>
          <div className="form-row">
            <div className="field">
              <label htmlFor="pb-date">Tanggal</label>
              <input id="pb-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
            </div>
            <div className="field">
              <label htmlFor="pb-time">Jam</label>
              <input id="pb-time" type="time" value={time} onChange={(e) => setTime(e.target.value)} />
            </div>
          </div>
          <div className="field">
            <label htmlFor="pb-tz">Zona waktu</label>
            <TimeZoneSelect id="pb-tz" value={tz} onChange={setTz} />
          </div>
          <div className="field">
            <label htmlFor="pb-drive">Tautan Google Drive</label>
            <input id="pb-drive" type="url" value={driveUrl} onChange={(e) => setDriveUrl(e.target.value)} placeholder="https://drive.google.com/…" />
          </div>
        </div>
      </details>
      {failure && <p ref={errorLine} className="error-text" role="alert">{failure}</p>}
      {booking && (
        <button
          type="button"
          className="btn btn-sm btn-danger"
          style={{ justifySelf: 'start' }}
          disabled={remove.busy}
          onClick={async () => {
            const lost = wasRequired ? ' Catatan lunasnya ikut terhapus.' : ' Tiketnya hilang dari tab Booking.';
            if (!confirm(`Hapus booking "${booking.title}"?${lost}`)) return;
            if (await remove.run()) onDone();
          }}
        >
          Hapus booking
        </button>
      )}
    </form>
  );
}

/**
 * + Booking, Ubah and Booking lain on Persiapan. Closes by itself when the person stops being a manager.
 * onSaved runs once a save went through (not on delete), before the sheet closes; `required` says
 * whether the saved booking is Perlu dibayar.
 */
export function PrepBookingSheet({
  open,
  booking,
  onClose,
  onSaved,
}: {
  open: boolean;
  booking: WithId<Booking> | null;
  onClose: () => void;
  onSaved?: (required: boolean) => void;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <Sheet
      open={open}
      title={booking ? 'Ubah booking' : 'Booking baru'}
      onClose={onClose}
      footer={
        <button className="btn btn-primary btn-wide" type="submit" form={FORM_ID} disabled={busy}>
          <SaveLabel busy={busy} idle="Simpan" />
        </button>
      }
    >
      {open && <BookingForm key={booking?.id ?? 'new'} booking={booking} onDone={onClose} onSaved={onSaved} onBusy={setBusy} />}
    </Sheet>
  );
}
