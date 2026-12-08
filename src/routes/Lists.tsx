import { useEffect, useState, type FormEvent } from 'react';
import { useLocation } from 'react-router-dom';
import { useItems, usePacking, usePolls, useTasks, useVotes, useWishes } from '../data/hooks';
import {
  addPacking,
  addTask,
  addWish,
  closePoll,
  createPoll,
  deletePacking,
  deletePoll,
  deleteTask,
  deleteWish,
  insertWinner,
  setTaskDone,
  setVote,
  togglePacking,
} from '../data/contrib';
import type { Poll, WithId } from '../data/types';
import { mapsHref } from '../lib/links';
import { orderBetween } from '../lib/order';
import { dateRange, formatDateLong, formatDateShort } from '../lib/time';
import { StateBlock, useAction } from '../ui/feedback';
import { Icon } from '../ui/Icon';
import { Sheet } from '../ui/Sheet';
import { useTripCtx } from './TripShell';

function Packing() {
  const { tripId, me } = useTripCtx();
  const packing = usePacking(tripId, me.uid);
  const [title, setTitle] = useState('');
  const add = useAction(() => addPacking(tripId, me.uid, title));
  const list = packing.data ?? [];
  const done = list.filter((p) => p.done).length;
  return (
    <section aria-labelledby="pack-h">
      <div className="section-head">
        <h2 id="pack-h">Barang bawaan</h2>
        <span className="small nums">{list.length ? `${done}/${list.length}` : ''}</span>
      </div>
      <p className="small muted" style={{ marginBottom: 12 }}>Daftar pribadi. Teman tidak bisa melihatnya.</p>
      <StateBlock status={packing.status} empty={list.length === 0} emptyText="Belum ada barang. Mulai dari paspor, charger, obat pribadi.">
        <ul className="rows">
          {list.map((p) => (
            <li key={p.id}>
              <div className="row-main">
                <label className="check grow">
                  <input type="checkbox" checked={p.done} onChange={(e) => togglePacking(tripId, p.id, e.target.checked)} />
                  <span style={p.done ? { textDecoration: 'line-through', color: 'var(--ink-soft)' } : undefined}>{p.title}</span>
                </label>
                <button className="icon-btn" aria-label={`Hapus ${p.title}`} onClick={() => deletePacking(tripId, p.id)}><Icon name="close" size={20} /></button>
              </div>
            </li>
          ))}
        </ul>
      </StateBlock>
      <form className="row-main" style={{ marginTop: 12 }} onSubmit={async (e) => { e.preventDefault(); if (title.trim() && (await add.run())) setTitle(''); }}>
        <label htmlFor="pack-new" className="visually-hidden">Barang baru</label>
        <input id="pack-new" className="grow" value={title} maxLength={80} onChange={(e) => setTitle(e.target.value)} placeholder="Tambah barang" />
        <button className="btn" disabled={!title.trim() || add.busy}>Tambah</button>
      </form>
    </section>
  );
}

function Tasks() {
  const { tripId, members, actor, canEdit, me, nameOf } = useTripCtx();
  const tasks = useTasks(tripId);
  const [title, setTitle] = useState('');
  const [assignee, setAssignee] = useState('');
  const [due, setDue] = useState('');
  const add = useAction(() => addTask(tripId, { title, assigneeUid: assignee || null, dueDate: due || null }, actor));
  const toggle = useAction((id: string, done: boolean) => setTaskDone(tripId, id, done, actor));
  const list = [...(tasks.data ?? [])].sort((a, b) => Number(a.done) - Number(b.done) || (a.dueDate ?? '9').localeCompare(b.dueDate ?? '9'));
  const done = list.filter((t) => t.done).length;

  return (
    <section className="section" aria-labelledby="task-h">
      <div className="section-head">
        <h2 id="task-h">Tugas bersama</h2>
        <span className="small nums">{list.length ? `${done} dari ${list.length} beres` : ''}</span>
      </div>
      {list.length > 0 && <div className="progress" style={{ marginBottom: 12 }} aria-hidden="true"><span style={{ width: `${(done / list.length) * 100}%` }} /></div>}
      <StateBlock status={tasks.status} empty={list.length === 0} emptyText="Belum ada tugas. Contoh: tukar uang, beli SIM card, cek visa.">
        <ul className="rows">
          {list.map((t) => {
            const mayToggle = canEdit || t.createdBy === me.uid || t.assigneeUid === me.uid;
            return (
              <li key={t.id}>
                <div className="row-main">
                  <label className="check grow">
                    <input type="checkbox" checked={t.done} disabled={!mayToggle} onChange={(e) => toggle.run(t.id, e.target.checked)} />
                    <span>
                      <span style={t.done ? { textDecoration: 'line-through', color: 'var(--ink-soft)' } : undefined}>{t.title}</span>
                      <span className="small muted" style={{ display: 'block' }}>
                        {t.assigneeUid ? nameOf(t.assigneeUid) : 'Siapa saja'}
                        {t.dueDate ? ` · paling lambat ${formatDateShort(t.dueDate)}` : ''}
                        {t.done && t.doneBy ? ` · dicentang ${nameOf(t.doneBy)}` : ''}
                      </span>
                    </span>
                  </label>
                  {(canEdit || t.createdBy === me.uid) && (
                    <button className="icon-btn" aria-label={`Hapus tugas ${t.title}`} onClick={() => deleteTask(tripId, t.id)}><Icon name="close" size={20} /></button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      </StateBlock>
      {toggle.error && <p className="error-text">{toggle.error}</p>}
      <form className="form" style={{ marginTop: 12 }} onSubmit={async (e) => { e.preventDefault(); if (title.trim() && (await add.run())) { setTitle(''); setDue(''); } }}>
        <div className="field">
          <label htmlFor="task-new">Tugas baru</label>
          <input id="task-new" value={title} maxLength={100} onChange={(e) => setTitle(e.target.value)} />
        </div>
        <div className="form-row">
          <div className="field">
            <label htmlFor="task-who">Untuk</label>
            <select id="task-who" value={assignee} onChange={(e) => setAssignee(e.target.value)}>
              <option value="">Siapa saja</option>
              {members.map((m) => <option key={m.uid} value={m.uid}>{m.displayName}</option>)}
            </select>
          </div>
          <div className="field">
            <label htmlFor="task-due">Tenggat</label>
            <input id="task-due" type="date" value={due} onChange={(e) => setDue(e.target.value)} />
          </div>
        </div>
        <button className="btn" disabled={!title.trim() || add.busy}>Tambah tugas</button>
      </form>
    </section>
  );
}

function Wishes() {
  const { tripId, actor, canEdit, me, nameOf } = useTripCtx();
  const wishes = useWishes(tripId);
  const [title, setTitle] = useState('');
  const [mapsUrl, setMapsUrl] = useState('');
  const add = useAction(() => addWish(tripId, { title, mapsUrl, note: '' }, actor));
  const list = wishes.data ?? [];
  return (
    <section className="section" aria-labelledby="wish-h">
      <h2 id="wish-h">Ide tempat & kegiatan</h2>
      <p className="small muted" style={{ margin: '8px 0 12px' }}>Simpan dulu di sini. Kalau perlu diputuskan bareng, buat voting.</p>
      <StateBlock status={wishes.status} empty={list.length === 0} emptyText="Belum ada ide.">
        <ul className="rows">
          {list.map((w) => {
            const maps = mapsHref(w.title, w.mapsUrl);
            return (
              <li key={w.id}>
                <div className="row-main">
                  <span className="grow">
                    {w.title}
                    <span className="small muted" style={{ display: 'block' }}>dari {nameOf(w.createdBy)}</span>
                  </span>
                  {maps && <a className="btn btn-sm" href={maps} target="_blank" rel="noreferrer">Maps</a>}
                  {(canEdit || w.createdBy === me.uid) && (
                    <button className="icon-btn" aria-label={`Hapus ide ${w.title}`} onClick={() => deleteWish(tripId, w.id)}><Icon name="close" size={20} /></button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      </StateBlock>
      <form className="form" style={{ marginTop: 12 }} onSubmit={async (e) => { e.preventDefault(); if (title.trim() && (await add.run())) { setTitle(''); setMapsUrl(''); } }}>
        <div className="field">
          <label htmlFor="wish-new">Ide baru</label>
          <input id="wish-new" value={title} maxLength={100} onChange={(e) => setTitle(e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="wish-maps">Tautan Maps (opsional)</label>
          <input id="wish-maps" type="url" value={mapsUrl} onChange={(e) => setMapsUrl(e.target.value)} />
        </div>
        <button className="btn" disabled={!title.trim() || add.busy}>Simpan ide</button>
      </form>
    </section>
  );
}

function PollCard({ poll, onRemove, removing }: { poll: WithId<Poll>; onRemove: (id: string) => Promise<boolean>; removing: boolean }) {
  const { tripId, me, canEdit, members, nameOf, trip, actor } = useTripCtx();
  const votes = useVotes(tripId, poll.id);
  const items = useItems(tripId);
  const close = useAction(() => closePoll(tripId, poll.id), 'Voting ditutup');
  const [inserting, setInserting] = useState<string | null>(null);
  const days = dateRange(trip.startDate, trip.endDate);
  const [day, setDay] = useState(days[0]);
  const [time, setTime] = useState('');
  const list = votes.data ?? [];
  const mine = list.find((v) => v.uid === me.uid)?.optionIds ?? [];
  const count = (id: string) => list.filter((v) => v.optionIds.includes(id));
  const top = Math.max(0, ...poll.options.map((o) => count(o.id).length));
  const vote = useAction((ids: string[]) => setVote(tripId, poll.id, me.uid, ids));
  const insert = useAction(async () => {
    const opt = poll.options.find((o) => o.id === inserting)!;
    const date = poll.kind === 'date' && opt.date && days.includes(opt.date) ? opt.date : day;
    const sameDay = (items.data ?? []).filter((i) => i.date === date);
    return insertWinner(tripId, poll.id, {
      title: poll.kind === 'date' ? poll.question : opt.label,
      date,
      startLocal: time || null,
      endLocal: null,
      tz: trip.tz,
      location: poll.kind === 'place' ? opt.label : '',
      mapsUrl: opt.mapsUrl ?? '',
      notes: `Hasil voting: ${poll.question}`,
      status: 'fix',
    }, orderBetween(sameDay.at(-1)?.order ?? null, null), actor);
  }, 'Masuk ke jadwal');
  const open = poll.status === 'open';

  return (
    <li className="stub" style={{ listStyle: 'none' }}>
      <h3>{poll.question}</h3>
      <p className="small muted">{open ? `Voting terbuka · ${list.length} dari ${members.length} sudah memilih · boleh pilih lebih dari satu` : poll.insertedItemId ? 'Selesai, sudah masuk jadwal' : 'Voting ditutup'}</p>
      <ul className="rows" style={{ marginTop: 12 }}>
        {poll.options.map((o) => {
          const voters = count(o.id);
          const leading = voters.length > 0 && voters.length === top;
          return (
            <li key={o.id}>
              <div className="row-main">
                <label className="check grow">
                  <input
                    type="checkbox"
                    disabled={!open || vote.busy}
                    checked={mine.includes(o.id)}
                    onChange={(e) => vote.run(e.target.checked ? [...mine, o.id] : mine.filter((x) => x !== o.id))}
                  />
                  <span>
                    {o.label}
                    <span className="small muted" style={{ display: 'block' }}>
                      {voters.length ? voters.map((v) => nameOf(v.uid)).join(', ') : 'belum ada'}
                    </span>
                  </span>
                </label>
                <strong className="nums" aria-label={`${voters.length} suara${leading ? ', terbanyak' : ''}`}>{voters.length}{leading ? ' ✓' : ''}</strong>
                {canEdit && !poll.insertedItemId && voters.length > 0 && (
                  <button className="btn btn-sm" onClick={() => setInserting(o.id)}>Masukkan</button>
                )}
              </div>
            </li>
          );
        })}
      </ul>
      {vote.error && <p className="error-text">{vote.error}</p>}
      {canEdit && (
        <div className="chips" style={{ marginTop: 12 }}>
          {open && (
            <button className="btn btn-sm" disabled={close.busy} onClick={() => close.run()}>
              {close.busy ? 'Menutup…' : 'Tutup voting'}
            </button>
          )}
          <button
            className="btn btn-sm btn-danger"
            disabled={removing}
            onClick={() => { if (confirm('Hapus voting ini?')) void onRemove(poll.id); }}
          >
            Hapus
          </button>
        </div>
      )}
      {close.error && <p className="error-text" role="alert">Voting belum bisa ditutup. {close.error}</p>}
      <Sheet open={inserting !== null} title="Masukkan ke jadwal" onClose={() => setInserting(null)}>
        <form className="form" onSubmit={async (e) => { e.preventDefault(); if (await insert.run()) setInserting(null); }}>
          <p>{poll.options.find((o) => o.id === inserting)?.label}</p>
          {!(poll.kind === 'date') && (
            <div className="field">
              <label htmlFor={`pd-${poll.id}`}>Hari</label>
              <select id={`pd-${poll.id}`} value={day} onChange={(e) => setDay(e.target.value)}>
                {days.map((d, i) => <option key={d} value={d}>Hari ke-{i + 1}, {formatDateLong(d)}</option>)}
              </select>
            </div>
          )}
          <div className="field">
            <label htmlFor={`pt-${poll.id}`}>Jam (opsional)</label>
            <input id={`pt-${poll.id}`} type="time" value={time} onChange={(e) => setTime(e.target.value)} />
          </div>
          {insert.error && <p className="error-text">{insert.error}</p>}
          <button className="btn btn-primary" disabled={insert.busy}>Masukkan dan tutup voting</button>
        </form>
      </Sheet>
    </li>
  );
}

function NewPoll({ onDone }: { onDone: () => void }) {
  const { tripId, actor } = useTripCtx();
  const [question, setQuestion] = useState('');
  const [kind, setKind] = useState<Poll['kind']>('place');
  const [options, setOptions] = useState('');
  const create = useAction(async () => {
    const opts = options.split('\n').map((s) => s.trim()).filter(Boolean).slice(0, 12)
      .map((label, i) => ({ id: `o${i}`, label, ...(kind === 'date' && /^\d{4}-\d{2}-\d{2}$/.test(label) ? { date: label } : {}) }));
    return createPoll(tripId, { question: question.trim(), kind, options: opts }, actor);
  }, 'Voting dibuat');
  const count = options.split('\n').filter((s) => s.trim()).length;
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!question.trim()) return create.setError('Tulis pertanyaannya.');
    if (count < 2) return create.setError('Butuh minimal dua pilihan.');
    if (await create.run()) onDone();
  }
  return (
    <form className="form" onSubmit={submit} noValidate>
      <div className="field">
        <label htmlFor="p-q">Pertanyaan</label>
        <input id="p-q" value={question} maxLength={120} onChange={(e) => setQuestion(e.target.value)} placeholder="Makan malam hari kedua di mana?" />
      </div>
      <div className="field">
        <label htmlFor="p-kind">Jenis</label>
        <select id="p-kind" value={kind} onChange={(e) => setKind(e.target.value as Poll['kind'])}>
          <option value="place">Tempat</option>
          <option value="plan">Rencana kegiatan</option>
          <option value="date">Tanggal</option>
        </select>
      </div>
      <div className="field">
        <label htmlFor="p-opts">Pilihan, satu per baris</label>
        <textarea id="p-opts" value={options} onChange={(e) => setOptions(e.target.value)} />
        {kind === 'date' && <span className="hint">Untuk tanggal, tulis dalam format 2027-01-17 supaya bisa langsung masuk ke hari yang tepat.</span>}
      </div>
      {create.error && <p className="error-text" role="alert">{create.error}</p>}
      <button className="btn btn-primary" disabled={create.busy}>Buat voting</button>
    </form>
  );
}

function Polls() {
  const { tripId, canEdit } = useTripCtx();
  const polls = usePolls(tripId);
  const [creating, setCreating] = useState(false);
  // Lives here, not in PollCard: a delete removes the card locally first, so a refused delete
  // brings back a fresh card that would have lost the error.
  const remove = useAction((id: string) => deletePoll(tripId, id), 'Voting dihapus');
  const list = [...(polls.data ?? [])].sort((a, b) => Number(a.status === 'closed') - Number(b.status === 'closed'));
  return (
    <section className="section" id="voting" aria-labelledby="poll-h">
      <div className="section-head">
        <h2 id="poll-h">Voting</h2>
        {canEdit && <button className="btn btn-sm" onClick={() => setCreating(true)}>Buat voting</button>}
      </div>
      <StateBlock status={polls.status} empty={list.length === 0} emptyText={canEdit ? 'Belum ada voting. Buat untuk memilih tanggal, tempat, atau rencana.' : 'Belum ada voting dari editor.'}>
        <ul style={{ display: 'grid', gap: 16, padding: 0, margin: 0 }}>
          {list.map((p) => <PollCard key={p.id} poll={p} onRemove={remove.run} removing={remove.busy} />)}
        </ul>
      </StateBlock>
      {remove.error && <p className="error-text" role="alert" style={{ marginTop: 12 }}>Voting belum bisa dihapus. {remove.error}</p>}
      <Sheet open={creating} title="Voting baru" onClose={() => setCreating(false)}>
        {creating && <NewPoll onDone={() => setCreating(false)} />}
      </Sheet>
    </section>
  );
}

export function Lists() {
  const location = useLocation();
  useEffect(() => {
    if (location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView();
  }, [location.hash]);
  return (
    <main className="app-main">
      <div className="page-head">
        <h1>Persiapan & voting</h1>
      </div>
      <div className="split-2">
        <div>
          <Tasks />
          <Polls />
        </div>
        <div>
          <Packing />
          <Wishes />
        </div>
      </div>
    </main>
  );
}
