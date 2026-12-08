import { useState, type Dispatch, type FormEvent } from 'react';
import type { Member, WithId } from '../../data/types';
import type { FlowAction, FlowState } from '../../lib/receiptFlow';
import { clashingGuests, GUEST_NAME_MAX, guestLabel, MAX_GUESTS, newGuestId } from '../../lib/receiptPeople';
import { Icon } from '../../ui/Icon';
import { OcrStatus } from './OcrStatus';

/**
 * Step 2: who was there. Trip members as toggle chips, guests by display name (this receipt only, no
 * account or membership), and the payer, who is always a member.
 */
export function PeopleStep({
  s,
  dispatch,
  people,
  me,
}: {
  s: FlowState;
  dispatch: Dispatch<FlowAction>;
  people: WithId<Member>[];
  me: string;
}) {
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const memberNames = people.map((m) => m.displayName);
  const clash = clashingGuests(s.guests, memberNames);

  function add(e: FormEvent) {
    e.preventDefault();
    const before = s.guests.length;
    dispatch({ type: 'add-guest', name, id: newGuestId(), memberNames });
    if (name.trim() && before < MAX_GUESTS) {
      setName('');
      setAdding(false);
    }
  }

  return (
    <div className="form">
      <OcrStatus ocr={s.ocr} />
      <div className="field">
        <span className="label" id="rf-people-l">Siapa saja yang ikut?</span>
        <div className="chips" role="group" aria-labelledby="rf-people-l">
          {people.map((m) => (
            <button
              key={m.uid}
              type="button"
              className="btn btn-sm chip-toggle"
              aria-pressed={s.members.includes(m.uid)}
              onClick={() => dispatch({ type: 'toggle-member', uid: m.uid })}
            >
              {m.uid === me ? `${m.displayName} (kamu)` : m.displayName}
            </button>
          ))}
          {s.guests.map((g) => (
            <span key={g.id} className={clash.has(g.id) ? 'guest-chip is-clash' : 'guest-chip'}>
              <span>{guestLabel(g.name)}</span>
              <button type="button" className="icon-btn" aria-label={`Hapus tamu ${g.name}`} onClick={() => dispatch({ type: 'remove-guest', id: g.id })}>
                <Icon name="close" size={18} />
              </button>
            </span>
          ))}
        </div>
      </div>

      {adding ? (
        <form className="guest-add" onSubmit={add}>
          <div className="field grow">
            <label htmlFor="rf-guest">Nama tamu</label>
            <input id="rf-guest" value={name} maxLength={GUEST_NAME_MAX} autoComplete="off" autoFocus onChange={(e) => setName(e.target.value)} />
          </div>
          <button type="submit" className="btn">Tambah</button>
        </form>
      ) : (
        <button type="button" className="btn btn-sm btn-quiet" style={{ justifySelf: 'start' }} onClick={() => setAdding(true)}>
          <Icon name="plus" size={18} /> Tambah tamu
        </button>
      )}
      <p className={s.guestMsg?.kind === 'error' ? 'error-text' : 'hint'} aria-live="polite">
        {s.guestMsg?.text ?? (s.guests.length > 0 ? 'Tamu hanya ada di struk ini. Tidak dapat akun, undangan, atau notifikasi.' : '')}
      </p>
      {clash.size > 0 && !s.guestMsg && <p className="hint">Ada tamu yang namanya sama dengan member, jadi ditandai (tamu).</p>}

      <div className="field">
        <label htmlFor="rf-payer">Yang bayar</label>
        <select id="rf-payer" value={s.payerUid} onChange={(e) => dispatch({ type: 'set-payer', uid: e.target.value })}>
          {people.map((m) => (
            <option key={m.uid} value={m.uid}>{m.uid === me ? `${m.displayName} (kamu)` : m.displayName}</option>
          ))}
        </select>
      </div>
    </div>
  );
}
