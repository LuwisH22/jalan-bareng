import { useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useComments, useItemHistory, useItems } from '../data/hooks';
import { addComment, createItem, deleteComment, deleteItem, moveItem, pick, updateItem, type ItemInput } from '../data/items';
import type { Item, ItemStatus, WithId } from '../data/types';
import { mapsHref } from '../lib/links';
import { orderBetween } from '../lib/order';
import { dateRange, dayIndex, formatClock, formatDateLong, formatDayChip, MAX_TRIP_DAYS, todayInTz, tzShortLabel, zonedToInstant } from '../lib/time';
import { SaveLabel, StateBlock, useAction, useToast } from '../ui/feedback';
import { Icon } from '../ui/Icon';
import { usePanelSwap } from '../ui/motion';
import { Segmented } from '../ui/Segmented';
import { Sheet } from '../ui/Sheet';
import { Skeleton } from '../ui/Skeleton';
import { TimeZoneSelect } from '../ui/TimeZoneSelect';
import { useNow } from '../ui/useNow';
import { useTripCtx } from './TripShell';

export const STATUS_LABEL: Record<ItemStatus, string> = { wacana: 'Wacana', fix: 'Fix', batal: 'Batal' };

function ItemForm({
  initial,
  days,
  onSave,
  onCancel,
  busy,
  error,
}: {
  initial: ItemInput;
  days: string[];
  onSave: (v: ItemInput) => void;
  onCancel: () => void;
  busy: boolean;
  error: string | null;
}) {
  const [v, setV] = useState(initial);
  const set = <K extends keyof ItemInput>(k: K, val: ItemInput[K]) => setV((p) => ({ ...p, [k]: val }));
  function submit(e: FormEvent) {
    e.preventDefault();
    if (!v.title.trim()) return;
    onSave({ ...v, startLocal: v.startLocal || null, endLocal: v.endLocal || null });
  }
  return (
    <form className="form" onSubmit={submit}>
      <div className="field">
        <label htmlFor="i-title">Kegiatan</label>
        <input id="i-title" value={v.title} maxLength={100} onChange={(e) => set('title', e.target.value)} required />
      </div>
      <div className="field">
        <label htmlFor="i-day">Hari</label>
        <select id="i-day" value={v.date} onChange={(e) => set('date', e.target.value)}>
          {days.map((d, i) => <option key={d} value={d}>Hari ke-{i + 1}, {formatDateLong(d)}</option>)}
        </select>
      </div>
      <div className="form-row">
        <div className="field">
          <label htmlFor="i-start">Mulai</label>
          <input id="i-start" type="time" value={v.startLocal ?? ''} onChange={(e) => set('startLocal', e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="i-end">Selesai</label>
          <input id="i-end" type="time" value={v.endLocal ?? ''} onChange={(e) => set('endLocal', e.target.value)} />
        </div>
      </div>
      <div className="field">
        <label htmlFor="i-tz">Jam di zona waktu</label>
        <TimeZoneSelect id="i-tz" value={v.tz} onChange={(tz) => set('tz', tz)} />
      </div>
      <div className="field">
        <span className="label" id="i-status-l">Status</span>
        <Segmented
          fit
          label="Status"
          value={v.status}
          options={(Object.keys(STATUS_LABEL) as ItemStatus[]).map((s) => ({ value: s, label: STATUS_LABEL[s] }))}
          onChange={(s) => set('status', s)}
        />
        <span className="hint">Wacana masih ide. Perubahan jam pada kegiatan Fix dikabarkan ke rombongan.</span>
      </div>
      <div className="field">
        <label htmlFor="i-loc">Lokasi</label>
        <input id="i-loc" value={v.location} maxLength={120} onChange={(e) => set('location', e.target.value)} />
      </div>
      <div className="field">
        <label htmlFor="i-maps">Tautan Maps (opsional)</label>
        <input id="i-maps" type="url" inputMode="url" value={v.mapsUrl} onChange={(e) => set('mapsUrl', e.target.value)} />
      </div>
      <div className="field">
        <label htmlFor="i-notes">Catatan</label>
        <textarea id="i-notes" value={v.notes} maxLength={2000} onChange={(e) => set('notes', e.target.value)} />
      </div>
      {error && <p className="error-text" role="alert">{error}</p>}
      <div className="chips sheet-actions">
        <button className="btn btn-primary" disabled={busy || !v.title.trim()}>
          <SaveLabel busy={busy} idle="Simpan" />
        </button>
        <button type="button" className="btn" onClick={onCancel}>Batal</button>
      </div>
    </form>
  );
}

function Comments({ itemId }: { itemId: string }) {
  const { tripId, actor, canEdit } = useTripCtx();
  const comments = useComments(tripId, itemId);
  const [text, setText] = useState('');
  const send = useAction(() => addComment(tripId, itemId, actor, text));
  const list = comments.data ?? [];
  return (
    <section className="section" aria-labelledby="c-h">
      <h3 id="c-h">Komentar</h3>
      <StateBlock status={comments.status} empty={list.length === 0} emptyText="Belum ada komentar.">
        <ul className="rows" style={{ marginTop: 8 }}>
          {list.map((c) => (
            <li key={c.id}>
              <div className="small"><strong>{c.authorName}</strong> <span className="muted">{c.at.toDate().toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' })}</span></div>
              <p>{c.text}</p>
              {(c.authorUid === actor.uid || canEdit) && (
                <button className="link-btn small" onClick={() => deleteComment(tripId, itemId, c.id)}>Hapus</button>
              )}
            </li>
          ))}
        </ul>
      </StateBlock>
      <form className="form" style={{ marginTop: 12 }} onSubmit={async (e) => { e.preventDefault(); if (text.trim() && (await send.run())) setText(''); }}>
        <div className="field">
          <label htmlFor="c-text">Tulis komentar</label>
          <textarea id="c-text" value={text} maxLength={1000} onChange={(e) => setText(e.target.value)} style={{ minHeight: 64 }} />
        </div>
        {send.error && <p className="error-text">{send.error}</p>}
        <button className="btn" disabled={send.busy || !text.trim()}>Kirim</button>
      </form>
    </section>
  );
}

function History({ itemId }: { itemId: string }) {
  const { tripId } = useTripCtx();
  const h = useItemHistory(tripId, itemId);
  const list = h.data ?? [];
  if (list.length === 0) return null;
  return (
    <details className="section">
      <summary style={{ minHeight: 44, display: 'flex', alignItems: 'center', fontWeight: 700 }}>Riwayat perubahan</summary>
      <ul className="rows">
        {list.map((a) => (
          <li key={a.id} className="small">
            {a.summary} <span className="muted">· {a.at.toDate().toLocaleString('id-ID', { dateStyle: 'short', timeStyle: 'short' })}</span>
          </li>
        ))}
      </ul>
    </details>
  );
}

function ItemDetail({
  item,
  days,
  onClose,
}: {
  item: WithId<Item>;
  days: string[];
  onClose: () => void;
}) {
  const { tripId, actor, canEdit, trip } = useTripCtx();
  const toast = useToast();
  const [editing, setEditing] = useState(false);
  // Diff against what the form started from, so fields someone else changed meanwhile are not overwritten.
  const [base, setBase] = useState(item);
  const save = useAction((v: ItemInput) => updateItem(tripId, { ...base, version: item.version }, v, actor), 'Kegiatan disimpan');
  const remove = useAction(() => deleteItem(tripId, item, actor));
  const maps = mapsHref(item.location, item.mapsUrl);

  if (editing) {
    return <ItemForm initial={pick(base)} days={days} onSave={async (v) => { if (await save.run(v)) setEditing(false); }} onCancel={() => setEditing(false)} busy={save.busy} error={save.error} />;
  }
  return (
    <div>
      <p className="stub-line">
        {formatDateLong(item.date)}
        {item.startLocal && ` · ${formatClock(item.startLocal)}${item.endLocal ? `–${formatClock(item.endLocal)}` : ''} ${tzShortLabel(item.tz, item.startAt?.toDate() ?? zonedToInstant(item.date, item.startLocal, item.tz))}`}
      </p>
      {item.tz !== trip.tz && <p className="small muted">Zona waktu {item.tz}</p>}
      <p className={`status-word ${item.status}`} style={{ marginTop: 4 }}>{STATUS_LABEL[item.status]}</p>
      {item.location && <p style={{ marginTop: 12 }}>{item.location}</p>}
      {item.notes && <p style={{ marginTop: 12, whiteSpace: 'pre-wrap' }}>{item.notes}</p>}
      <div className="chips" style={{ marginTop: 16 }}>
        {maps && <a className="btn btn-primary" href={maps} target="_blank" rel="noreferrer">Buka di Maps</a>}
        {canEdit && <button className="btn" onClick={() => { setBase(item); setEditing(true); }}>Ubah</button>}
        {canEdit && (
          <button
            className="btn btn-danger"
            onClick={async () => {
              if (!confirm(`Hapus "${item.title}" dari jadwal?`)) return;
              if (await remove.run()) {
                toast('Kegiatan dihapus');
                onClose();
              }
            }}
          >
            Hapus
          </button>
        )}
      </div>
      {remove.error && <p className="error-text">{remove.error}</p>}
      <Comments itemId={item.id} />
      <History itemId={item.id} />
    </div>
  );
}

function DayChips({ days, day, today, onPick }: { days: string[]; day: string; today: string; onPick: (d: string) => void }) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const selected = days.indexOf(day);

  useEffect(() => {
    refs.current[selected]?.scrollIntoView?.({ inline: 'center', block: 'nearest' });
  }, [selected]);

  function onKeyDown(e: KeyboardEvent<HTMLButtonElement>, i: number) {
    const last = days.length - 1;
    let next: number;
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') next = i === last ? 0 : i + 1;
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') next = i === 0 ? last : i - 1;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = last;
    else return;
    e.preventDefault();
    refs.current[next]?.focus();
    onPick(days[next]);
  }

  return (
    <div className="day-chips" role="tablist" aria-label="Pilih hari">
      {days.map((d, i) => (
        <button
          key={d}
          ref={(el) => {
            refs.current[i] = el;
          }}
          type="button"
          role="tab"
          aria-selected={d === day}
          aria-current={d === today ? 'date' : undefined}
          tabIndex={d === day ? 0 : -1}
          onClick={() => onPick(d)}
          onKeyDown={(e) => onKeyDown(e, i)}
        >
          {formatDayChip(d)}
        </button>
      ))}
    </div>
  );
}

export function Jadwal() {
  const { trip, tripId, canEdit, actor } = useTripCtx();
  const items = useItems(tripId);
  const nowMs = useNow(60000);
  const [params, setParams] = useSearchParams();
  const days = useMemo(() => dateRange(trip.startDate, trip.endDate), [trip.startDate, trip.endDate]);
  const today = todayInTz(new Date(nowMs), trip.tz);
  const day = params.get('hari') && days.includes(params.get('hari')!) ? params.get('hari')! : days.includes(today) ? today : days[0];
  // The day's list fades in when another day is picked; a snapshot for the same day replays nothing.
  const panel = usePanelSwap(day);
  const [openId, setOpenId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [arranging, setArranging] = useState(false);
  const toast = useToast();
  const all = items.data ?? [];
  const list = all.filter((i) => i.date === day);
  const open = all.find((i) => i.id === openId) ?? null;
  const create = useAction((v: ItemInput) => {
    const sameDay = all.filter((i) => i.date === v.date);
    return createItem(tripId, v, orderBetween(sameDay.at(-1)?.order ?? null, null), actor);
  }, 'Kegiatan ditambahkan');
  const move = useAction((item: WithId<Item>, date: string, order: number) => moveItem(tripId, item, date, order, actor));

  useEffect(() => {
    if (openId && items.data && !open) {
      setOpenId(null);
      toast('Kegiatan ini baru dihapus orang lain');
    }
  }, [openId, open, items.data, toast]);

  function shift(idx: number, dir: -1 | 1) {
    const item = list[idx];
    if (dir === -1) {
      const before = list[idx - 2]?.order ?? null;
      move.run(item, day, orderBetween(before, list[idx - 1].order));
    } else {
      const after = list[idx + 2]?.order ?? null;
      move.run(item, day, orderBetween(list[idx + 1].order, after));
    }
  }

  // Past: the item ended (or started, when it has no end), or its whole day is behind us.
  function isPast(i: WithId<Item>): boolean {
    if (i.status === 'batal') return false;
    if (i.date < today) return true;
    if (i.date > today || !i.startLocal) return false;
    const end = i.endLocal ? zonedToInstant(i.date, i.endLocal, i.tz) : (i.startAt?.toDate() ?? zonedToInstant(i.date, i.startLocal, i.tz));
    return end.getTime() < nowMs;
  }

  return (
    <main className="app-main">
      <div className="page-head">
        <h1>Jadwal</h1>
        <div className="chips">
          <Link className="btn btn-sm" to={`/t/${tripId}/daftar#voting`}>
            <Icon name="vote" size={20} /> Voting
          </Link>
          {canEdit && list.length > 1 && (
            <button className="btn btn-sm" aria-pressed={arranging} onClick={() => setArranging((a) => !a)}>
              {arranging ? 'Selesai mengatur' : 'Atur urutan'}
            </button>
          )}
        </div>
      </div>

      <DayChips days={days} day={day} today={today} onPick={(d) => setParams({ hari: d }, { replace: true })} />
      <p className="zone-line">
        {trip.destination} · {tzShortLabel(trip.tz, zonedToInstant(day, '12:00', trip.tz))}
      </p>

      {dayIndex(trip.startDate, trip.endDate) > MAX_TRIP_DAYS && (
        <p className="small muted" style={{ marginBottom: 12 }}>
          Trip ini lebih dari {MAX_TRIP_DAYS} hari. Jadwal hanya menampilkan {MAX_TRIP_DAYS} hari pertama.
        </p>
      )}

      <div key={panel.key} className={panel.className} data-panel>
        <StateBlock
          status={items.status}
          empty={list.length === 0}
          emptyText="Belum ada kegiatan di hari ini."
          illustration="route"
          skeleton={<Skeleton variant="list" rows={4} />}
        >
          <ol className="timeline">
            {list.map((i, idx) => {
              const past = isPast(i);
              return (
                <li key={i.id} className={`tl-entry is-${i.status}${past ? ' is-past' : ''}`}>
                  <button type="button" className="tl-row" onClick={() => setOpenId(i.id)}>
                    <span className="tl-time">
                      {i.startLocal ? formatClock(i.startLocal) : 'Bebas'}
                      {i.endLocal && <span className="tl-end">s/d {formatClock(i.endLocal)}</span>}
                    </span>
                    <span className="tl-body">
                      <span className="tl-title">{i.title}</span>
                      {i.location && <span className="tl-meta">{i.location}</span>}
                      {i.status !== 'fix' && <span className={`status-word ${i.status}`}>{STATUS_LABEL[i.status]}</span>}
                    </span>
                    {past && (
                      <span className="tl-check" role="img" aria-label="Sudah lewat">
                        <Icon name="check" size={20} />
                      </span>
                    )}
                  </button>
                  {arranging && (
                    <div className="tl-tools">
                      <button className="icon-btn" disabled={idx === 0 || move.busy} onClick={() => shift(idx, -1)} aria-label={`Naikkan ${i.title}`}>
                        <Icon name="up" />
                      </button>
                      <button className="icon-btn" disabled={idx === list.length - 1 || move.busy} onClick={() => shift(idx, 1)} aria-label={`Turunkan ${i.title}`}>
                        <Icon name="down" />
                      </button>
                      <label className="visually-hidden" htmlFor={`mv-${i.id}`}>Pindahkan {i.title} ke hari</label>
                      <select
                        id={`mv-${i.id}`}
                        value={i.date}
                        style={{ width: 'auto' }}
                        onChange={(e) => {
                          const target = all.filter((x) => x.date === e.target.value);
                          move.run(i, e.target.value, orderBetween(target.at(-1)?.order ?? null, null));
                        }}
                      >
                        {days.map((d, n) => <option key={d} value={d}>Pindah ke H{n + 1}</option>)}
                      </select>
                    </div>
                  )}
                </li>
              );
            })}
          </ol>
        </StateBlock>
      </div>
      {move.error && <p className="error-text" role="alert">{move.error}</p>}

      {canEdit && (
        <div className="fab-bar">
          <button className="btn btn-primary" onClick={() => setAdding(true)}>
            <Icon name="plus" size={20} /> Kegiatan
          </button>
        </div>
      )}

      <Sheet open={adding} title="Kegiatan baru" onClose={() => setAdding(false)}>
        <ItemForm
          initial={{ title: '', date: day, startLocal: null, endLocal: null, tz: trip.tz, location: '', mapsUrl: '', notes: '', status: 'wacana' }}
          days={days}
          onSave={async (v) => { if (await create.run(v)) setAdding(false); }}
          onCancel={() => setAdding(false)}
          busy={create.busy}
          error={create.error}
        />
      </Sheet>
      <Sheet open={Boolean(open)} title={open?.title ?? ''} onClose={() => setOpenId(null)}>
        {open && <ItemDetail key={open.id} item={open} days={days} onClose={() => setOpenId(null)} />}
      </Sheet>
    </main>
  );
}
