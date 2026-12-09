import { Fragment, useRef, useState, type Dispatch, type KeyboardEvent } from 'react';
import { formatAmount } from '../../lib/money';
import { itemTotals, lineState } from '../../lib/receiptAssign';
import { readDraft } from '../../lib/receiptDraft';
import { modeOf, splitPeopleOf, type FlowAction, type FlowState } from '../../lib/receiptFlow';
import { currentSplit } from '../../lib/receiptSave';
import { splitWholeEqually } from '../../lib/receiptSplit';
import { Icon } from '../../ui/Icon';

/** A person's share: tinted briefly (amount-changed) each time its value changes, never on its first render. */
function Share({ value, currency }: { value: number; currency: string }) {
  const [seen, setSeen] = useState({ value, changes: 0 });
  if (seen.value !== value) setSeen({ value, changes: seen.changes + 1 });
  // A new key per change restarts the tint when the value changes again within it.
  return (
    <span key={seen.changes} className={seen.changes ? 'nums person-total amount-changed' : 'nums person-total'}>
      {formatAmount(value, currency)}
    </span>
  );
}

/**
 * Step 4, Bagi menu: pick a person at the top, then tap what they had. Single items are shared equally
 * by everyone who tapped them; lines with a quantity get a units stepper that stops at the quantity.
 * Chips show each person's running total; lines nobody has yet are marked.
 */
export function SplitStep({ s, dispatch, labelOf }: { s: FlowState; dispatch: Dispatch<FlowAction>; labelOf: (id: string) => string }) {
  const d = s.draft!;
  const read = readDraft(d);
  const people = splitPeopleOf(s);
  const active = s.active && people.includes(s.active) ? s.active : people[0] ?? null;
  const { result } = currentSplit(s);
  const final = !s.wholeEqual && result?.ok ? result.shares : null;
  const equal = s.wholeEqual && read.totalMinor !== null ? splitWholeEqually(read.totalMinor, people) : null;
  const totals = equal ?? final ?? itemTotals(read.lines, s.assignments, people);
  const cur = d.currency;
  const open = read.lines.filter((l) => !lineState(l, s.assignments[l.id], people).assigned).length;
  const chips = useRef<HTMLDivElement>(null);
  // Who has each line, as chips. Chips already there when Bagi menu opened stay still; a chip that appears
  // after (a person added to the line) pops in (chip-in). A chip taken off just goes, and pops in again
  // if its person comes back.
  const holding = new Set(read.lines.flatMap((l) => lineState(l, s.assignments[l.id], people).holders.map((p) => `${l.id} ${p}`)));
  const [still, setStill] = useState(() => holding);
  if ([...still].some((k) => !holding.has(k))) setStill(new Set([...still].filter((k) => holding.has(k))));
  // One person at a time: a radio group. Arrow keys (and Home, End) move and select, like native radios.
  const onChipKey = (e: KeyboardEvent<HTMLButtonElement>) => {
    const i = people.indexOf(active ?? '');
    const to = { ArrowRight: i + 1, ArrowDown: i + 1, ArrowLeft: i - 1, ArrowUp: i - 1, Home: 0, End: people.length - 1 }[e.key];
    if (to === undefined || people.length === 0) return;
    e.preventDefault();
    const next = (to + people.length) % people.length;
    dispatch({ type: 'set-active', person: people[next] });
    chips.current?.querySelectorAll<HTMLButtonElement>('[role="radio"]')[next]?.focus();
  };

  return (
    <div className="form">
      <button
        type="button"
        className="btn btn-sm chip-toggle"
        style={{ justifySelf: 'start' }}
        aria-pressed={s.wholeEqual}
        onClick={() => dispatch({ type: 'whole-equal', on: !s.wholeEqual })}
      >
        Bagi rata semua
      </button>
      {s.wholeEqual ? (
        <>
          <p className="hint">Total struk dibagi rata ke {people.length} orang. Pilihan per item diabaikan.</p>
          <ul className="share-list" aria-label="Bagian tiap orang">
            {people.map((p) => (
              <li key={p}>
                <span className="grow">{labelOf(p)}</span>
                <span className="nums">{formatAmount(totals[p] ?? 0, cur)}</span>
              </li>
            ))}
          </ul>
        </>
      ) : (
        <>
          <div className="person-bar">
            <div ref={chips} className="chips" role="radiogroup" aria-label="Pilih orang, lalu ketuk pesanannya">
              {people.map((p) => (
                <button
                  key={p}
                  type="button"
                  role="radio"
                  className="btn btn-sm chip-toggle person-chip"
                  aria-checked={p === active}
                  tabIndex={p === active ? 0 : -1}
                  onKeyDown={onChipKey}
                  onClick={() => dispatch({ type: 'set-active', person: p })}
                >
                  <span>{labelOf(p)}</span>
                  <Share value={totals[p] ?? 0} currency={cur} />
                </button>
              ))}
            </div>
            <p className="small" aria-live="polite">
              {active && (
                <>
                  Pesanan <strong>{labelOf(active)}</strong>: <span className="nums">{formatAmount(totals[active] ?? 0, cur)}</span>
                  {final ? ' (sudah termasuk pajak, servis, dan diskon)' : ''}.
                </>
              )}
              {open > 0 ? ` ${open} item belum dibagi.` : ''}
            </p>
          </div>
          <ul className="split-items">
            {read.lines.map((l) => {
              const x = s.assignments[l.id];
              const st = lineState(l, x, people);
              const mode = modeOf(s, l);
              const mine = x?.portions[active ?? ''] ?? 0;
              // Read as "Raka, Dewi" (the commas are for screen readers and copy; the chips separate them on screen).
              const holders = st.holders.map((p, i) => (
                <Fragment key={p}>
                  {i > 0 && <span className="visually-hidden">, </span>}
                  <span className={still.has(`${l.id} ${p}`) ? 'holder-chip' : 'holder-chip chip-in'}>
                    {mode === 'units' && x?.mode === 'units' ? `${labelOf(p)} ${x.portions[p]}` : labelOf(p)}
                  </span>
                </Fragment>
              ));
              const status = st.assigned ? (
                holders
              ) : st.used > 0 && mode === 'units' ? (
                <>
                  {holders} · sisa {st.qty - st.used} dari {st.qty}
                </>
              ) : (
                'Belum ada yang punya'
              );
              const head = (
                <>
                  <span className="grow">
                    <span className="split-name">{st.qty > 1 ? `${st.qty}× ` : ''}{l.name}</span>
                    <span className={st.assigned ? 'small muted split-status' : 'small split-open split-status'}>{status}</span>
                  </span>
                  <span className="nums">{formatAmount(l.amountMinor, cur)}</span>
                </>
              );
              return (
                <li key={l.id} className={st.assigned ? 'split-item' : 'split-item is-open'}>
                  {mode === 'equal' || st.qty === 1 ? (
                    <button
                      type="button"
                      className="split-tap"
                      aria-pressed={mine > 0}
                      disabled={!active}
                      onClick={() => active && dispatch({ type: 'tap-line', lineId: l.id, person: active })}
                    >
                      {head}
                      <span className="split-check" aria-hidden="true">{mine > 0 && <Icon name="check" size={20} />}</span>
                    </button>
                  ) : (
                    <div className="split-units">
                      <div className="split-head">{head}</div>
                      <div className="stepper" role="group" aria-label={`Unit ${l.name} untuk ${active ? labelOf(active) : ''}`}>
                        <button type="button" className="btn btn-sm" aria-label={`Kurangi ${l.name} untuk ${active ? labelOf(active) : ''}`} disabled={!active || mine === 0} onClick={() => active && dispatch({ type: 'step-units', lineId: l.id, person: active, delta: -1 })}>−</button>
                        <output className="nums" aria-live="polite">{mine}</output>
                        <button type="button" className="btn btn-sm" aria-label={`Tambah ${l.name} untuk ${active ? labelOf(active) : ''}`} disabled={!active || st.used >= st.qty} onClick={() => active && dispatch({ type: 'step-units', lineId: l.id, person: active, delta: 1 })}>+</button>
                      </div>
                    </div>
                  )}
                  {st.qty > 1 && (
                    <button
                      type="button"
                      className="link-btn small"
                      onClick={() => dispatch({ type: 'set-line-mode', lineId: l.id, mode: mode === 'equal' ? 'units' : 'equal' })}
                    >
                      {mode === 'equal' ? 'Hitung per unit' : 'Bagi rata item ini'}
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        </>
      )}
    </div>
  );
}
